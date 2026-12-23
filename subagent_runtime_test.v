module main

import context as vcontext
import json2
import net
import net.http
import db.sqlite
import os
import runtime
import sync
import time
import uuid

struct SubagentProviderFixture {
mut:
	mu                          sync.Mutex
	hits                        int
	parent_hits                 int
	child_hits                  int
	fail_child                  bool
	plain_child_response        bool
	pause_child_until_released  bool
	pause_parent_until_released bool
	child_request_started       chan bool
	release_child_request       chan bool
	parent_request_started      chan bool
	release_parent_request      chan bool
	request_bodies              []string
}

fn subagent_test_chunk(hit int) OpenAIStreamChunk {
	delta := match hit {
		1 {
			OpenAIStreamDelta{
				tool_calls: [OpenAIStreamToolCallDelta{
					index:    0
					id:       'call-delegate'
					type:     'function'
					function: OpenAIStreamFunctionDelta{
						name:      'subagent_run'
						arguments: '{"agent_id":"explorer","task":"Read README.md and report the marker."}'
					}
				}]
			}
		}
		2 {
			OpenAIStreamDelta{
				tool_calls: [OpenAIStreamToolCallDelta{
					index:    0
					id:       'call-read'
					type:     'function'
					function: OpenAIStreamFunctionDelta{
						name:      'workspace_read_file'
						arguments: '{"path":"README.md"}'
					}
				}]
			}
		}
		3 { OpenAIStreamDelta{ content: 'The README marker is BLUE-MOON.' } }
		else {
			OpenAIStreamDelta{ content: 'The delegated explorer found BLUE-MOON in README.md.' }
		}
	}
	return OpenAIStreamChunk{
		choices: [OpenAIStreamChoice{
			delta: delta
		}]
		usage:   OpenAIUsage{
			prompt_tokens:     10
			completion_tokens: 3
			total_tokens:      13
		}
	}
}

fn test_subagent_truncation_respects_utf8_byte_limits() {
	assert truncate_utf8_bytes('A🙂B', 4) == 'A'
	assert truncate_utf8_bytes('A🙂B', 5) == 'A🙂'
	assert truncate_utf8_bytes('A🙂B', 0) == ''
	profile := builtin_subagent_profile('explorer') or { panic(err) }
	assert subagent_title(profile, '🙂'.repeat(200)).len <= 512
}

fn (mut fixture SubagentProviderFixture) handle(request http.Request) http.Response {
	fixture.mu.lock()
	fixture.hits++
	is_child := request.data.contains('You are a read-only Veasel Code')
	mut hit := 0
	if is_child {
		fixture.child_hits++
		hit = fixture.child_hits
	} else {
		fixture.parent_hits++
		hit = fixture.parent_hits
	}
	fixture.request_bodies << request.data
	pause_child := fixture.pause_child_until_released && is_child && hit == 1
	pause_parent := fixture.pause_parent_until_released && !is_child && hit == 2
	fail_child := fixture.fail_child && is_child
	plain_child_response := fixture.plain_child_response && is_child
	fixture.mu.unlock()
	if pause_child {
		fixture.child_request_started <- true
		_ := <-fixture.release_child_request
	}
	if pause_parent {
		fixture.parent_request_started <- true
		_ := <-fixture.release_parent_request
	}
	if fail_child {
		mut response := http.Response{}
		response.set_status(.internal_server_error)
		response.body = 'fixture child provider failure'
		return response
	}
	if plain_child_response {
		chunk := OpenAIStreamChunk{
			choices: [OpenAIStreamChoice{
				delta: OpenAIStreamDelta{ content: 'Reviewer inspected the committed candidate.' }
			}]
			usage:   OpenAIUsage{
				prompt_tokens:     10
				completion_tokens: 3
				total_tokens:      13
			}
		}
		mut response := http.Response{}
		response.set_status(.ok)
		response.header.set(.content_type, 'text/event-stream')
		response.body = 'data: ${json2.encode(chunk)}\n\ndata: [DONE]\n\n'
		return response
	}
	chunk := if is_child && hit == 1 {
		subagent_test_chunk(2)
	} else if is_child {
		subagent_test_chunk(3)
	} else if hit == 1 {
		subagent_test_chunk(1)
	} else {
		OpenAIStreamChunk{
			choices: [OpenAIStreamChoice{
				delta: OpenAIStreamDelta{ content: 'The parent started a delegated investigation.' }
			}]
		}
	}
	mut response := http.Response{}
	response.set_status(.ok)
	response.header.set(.content_type, 'text/event-stream')
	response.body = 'data: ${json2.encode(chunk)}\n\ndata: [DONE]\n\n'
	return response
}

fn init_subagent_runtime_test_repo(root string) string {
	repo := os.join_path(root, 'workspace')
	os.mkdir_all(repo) or { panic(err) }
	_ := run_workspace_git_command(repo, ['init', '-b', 'main']) or { panic(err) }
	_ := run_workspace_git_command(repo, ['config', 'user.email', 'veasel@example.com']) or {
		panic(err)
	}
	_ := run_workspace_git_command(repo, ['config', 'user.name', 'Veasel']) or { panic(err) }
	os.write_file(os.join_path(repo, 'README.md'), 'base\n') or { panic(err) }
	_ := run_workspace_git_command(repo, ['add', 'README.md']) or { panic(err) }
	_ := run_workspace_git_command(repo, ['commit', '-m', 'base']) or { panic(err) }
	return repo
}

fn start_subagent_provider_fixture(mut fixture SubagentProviderFixture) !(&http.Server, thread) {
	mut server := &http.Server{
		accept_timeout:       100 * time.millisecond
		handler:              fixture
		addr:                 '127.0.0.1:0'
		show_startup_message: false
		// Parent and child turns call the fixture concurrently. Never size the
		// worker pool from VJOBS (1 in CI): an idle pooled keep-alive connection
		// pins a worker for up to 30 s and starves the next connection.
		worker_num:           8
	}
	server_thread := spawn server.listen_and_serve()
	server.wait_till_running() or {
		server.stop()
		server_thread.wait()
		return error(err.msg())
	}
	return server, server_thread
}

// subagent_wait_diagnostics prints everything needed to understand a timeout
// from CI logs alone: the child run row, its session operation, the sandbox
// tooling visible to the test process and the runtime limits.
fn subagent_wait_diagnostics(mut store Store, run_id string) {
	eprintln('--- subagent wait diagnostics for ${run_id} ---')
	if run := store.get_subagent_run(run_id) {
		eprintln('run: status=${run.status} error=[${run.error}] result_len=${run.result.len} cancel_requested=${run.cancel_requested} outcome_claimed=${run.outcome_claimed} workspace_ready=${run.workspace_ready} workspace_started=${run.workspace_started} provider=${run.provider} model=${run.model}')
		ops := store.db.exec_param_many('SELECT id, status, error, created_at, updated_at FROM session_operations WHERE session_id = ?',
			[run.child_session_id]) or { []sqlite.Row{} }
		for row in ops {
			eprintln('child operation: id=${row.val(0)} status=${row.val(1)} error=[${row.val(2)}] created=${row.val(3)} updated=${row.val(4)}')
		}
		if ops.len == 0 {
			eprintln('child operation: none recorded for child session ${run.child_session_id}')
		}
	} else {
		eprintln('run row unreadable: ${err.msg()}')
	}
	bwrap := os.find_abs_path_of_executable('bwrap') or { '' }
	eprintln('bwrap=[${bwrap}] prlimit_available=${prlimit_available()} bwrap_available=${bubblewrap_available()}')
	if bwrap.len > 0 {
		version := os.execute('${bwrap} --version')
		probe := os.execute('${bwrap} --unshare-all --die-with-parent --new-session --ro-bind / / -- true')
		eprintln('bwrap version=[${version.output.trim_space()}] userns_probe_exit=${probe.exit_code} out=[${probe.output.trim_space()}]')
	}
	eprintln('unprivileged_userns_clone=[${(os.read_file('/proc/sys/kernel/unprivileged_userns_clone') or { 'n/a' }).trim_space()}] apparmor_userns=[${(os.read_file('/proc/sys/kernel/apparmor_restrict_unprivileged_userns') or { 'n/a' }).trim_space()}] max_user_namespaces=[${(os.read_file('/proc/sys/user/max_user_namespaces') or { 'n/a' }).trim_space()}]')
	eprintln('cpus=${runtime.nr_cpus()} VEASEL_SECRET_STORE=[${os.getenv('VEASEL_SECRET_STORE')}] VEASEL_SHELL_SANDBOX=[${os.getenv('VEASEL_SHELL_SANDBOX')}]')
	eprintln('--- end diagnostics ---')
}

fn wait_for_subagent_terminal(mut store Store, run_id string) SubagentRun {
	deadline := time.sys_mono_now() + u64(10 * time.second)
	for time.sys_mono_now() < deadline {
		run := store.get_subagent_run(run_id) or { panic(err) }
		if run.status in ['completed', 'failed', 'cancelled', 'uncertain'] {
			return run
		}
		time.sleep(10 * time.millisecond)
	}
	subagent_wait_diagnostics(mut store, run_id)
	panic('timed out waiting for child run ${run_id}')
}

fn wait_for_subagent_outcome_claimed(mut store Store, run_id string) SubagentRun {
	deadline := time.sys_mono_now() + u64(10 * time.second)
	for time.sys_mono_now() < deadline {
		run := store.get_subagent_run(run_id) or { panic(err) }
		if run.outcome_claimed {
			return run
		}
		time.sleep(10 * time.millisecond)
	}
	subagent_wait_diagnostics(mut store, run_id)
	panic('timed out waiting for child outcome ${run_id}')
}

fn test_model_callable_subagent_reads_in_isolated_workspace_and_persists_usage() {
	root := os.join_path(os.temp_dir(), 'veasel-subagent-provider-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_subagent_runtime_test_repo(root)
	os.write_file(os.join_path(workspace, 'README.md'), 'marker: BLUE-MOON\n') or { panic(err) }
	_ := run_workspace_git_command(workspace, ['add', 'README.md']) or { panic(err) }
	_ := run_workspace_git_command(workspace, ['commit', '-m', 'add marker fixture']) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	mut fixture := &SubagentProviderFixture{}
	mut server, server_thread := start_subagent_provider_fixture(mut fixture) or { panic(err) }
	defer {
		server.stop()
		server_thread.wait()
	}
	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'local-fixture'
		base_url: 'http://${server.addr}/v1'
		api_key:  'fixture-only'
	}) or { panic(err) }
	parent := store.create_session(SessionInput{
		title:     'Parent investigation'
		directory: workspace
	}) or { panic(err) }
	operation_id := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, operation_id) or { panic(err) }
	mut background := vcontext.background()
	mut turn_ctx, cancel := vcontext.with_timeout(mut background, 15 * time.second)
	defer { cancel() }
	exchange := app.run_session_message(mut turn_ctx, parent.id, parent, ChatMessageInput{
		content: 'Find the README marker. Delegate the focused file inspection.'
	}, operation_id, turn_ctx.deadline() or { panic('expected a turn deadline') }) or { panic(err) }
	assert exchange.messages.len == 2
	assert exchange.messages[1].content == 'The parent started a delegated investigation.'
	child_rows := store.db.exec_param_many('SELECT id, child_session_id, status, result, outcome_claimed FROM subagent_runs WHERE parent_session_id = ? AND parent_operation_id = ?',
		[parent.id, operation_id]) or { panic(err) }
	assert child_rows.len == 1
	completed_run := wait_for_subagent_terminal(mut store, child_rows[0].val(0))
	assert fixture.parent_hits == 2
	assert fixture.child_hits == 2
	assert completed_run.status == 'completed'
	assert completed_run.result == 'The README marker is BLUE-MOON.'
	assert completed_run.outcome_claimed
	mut wait_background := vcontext.background()
	mut wait_ctx, wait_cancel := vcontext.with_timeout(mut wait_background, 2 * time.second)
	defer { wait_cancel() }
	wait_json := app.execute_subagent_wait(mut wait_ctx, parent.id, operation_id, ProviderToolCall{
		function: ProviderFunctionCall{
			name:      'subagent_wait'
			arguments: '{"run_id":"${completed_run.id}","wait_ms":1000}'
		}
	}) or { panic(err) }
	wait_result := json2.decode[SubagentToolResult](wait_json) or { panic(err) }
	assert wait_result.status == 'completed'
	assert wait_result.result == completed_run.result
	assert wait_result.provider == completed_run.provider
	assert wait_result.model == completed_run.model
	assert wait_result.usage_reported == completed_run.usage_reported
	assert wait_result.input_tokens == completed_run.input_tokens
	assert wait_result.output_tokens == completed_run.output_tokens
	mut saw_child_request := false
	mut saw_workspace_read := false
	mut saw_marker_context := false
	for body in fixture.request_bodies {
		if body.contains('You are a read-only Veasel Code') {
			saw_child_request = true
		}
		if body.contains('workspace_read_file') {
			saw_workspace_read = true
		}
		if body.contains('marker: BLUE-MOON') {
			saw_marker_context = true
		}
	}
	assert saw_child_request
	assert saw_workspace_read
	assert saw_marker_context
	// The app cleanup may defer when the parent turn still owns the child's
	// striped session lock. Once the parent exchange has returned, startup's
	// durable cleanup path should reclaim this unchanged read-only worktree.
	worktree_path := os.join_path(root, 'data', 'subagent-worktrees', completed_run.id)
	assert completed_run.workspace_ready
	assert completed_run.workspace_started
	assert subagent_workspace_is_unchanged(workspace, worktree_path, completed_run.id,
		completed_run.workspace_base_commit)
	cleanup_deadline := time.sys_mono_now() + u64(3 * time.second)
	mut child_session := store.get_session(child_rows[0].val(1)) or { panic(err) }
	for (os.exists(worktree_path) || child_session.directory != workspace)
		&& time.sys_mono_now() < cleanup_deadline {
		store.cleanup_delivered_subagent_workspaces()
		child_session = store.get_session(child_rows[0].val(1)) or { panic(err) }
		time.sleep(50 * time.millisecond)
	}
	assert !os.exists(worktree_path)
	assert child_session.directory == workspace
	child_messages := store.messages_for_session(child_session.id, max_chat_messages) or { panic(err) }
	assert child_messages.len == 2
	assert child_messages[1].content == 'The README marker is BLUE-MOON.'
	child_operation := store.db.exec_param_many('SELECT input_tokens, output_tokens FROM session_operations WHERE session_id = ?',
		[child_session.id]) or { panic(err) }
	assert child_operation.len == 1
	assert child_operation[0].val(0).int() == 20
	assert child_operation[0].val(1).int() == 6
	assert os.read_file(os.join_path(workspace, 'README.md')) or { panic(err) } == 'marker: BLUE-MOON\n'
}

fn test_subagent_targets_route_to_distinct_configured_provider_instances() {
	root := os.join_path(os.temp_dir(), 'veasel-subagent-cross-provider-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_subagent_runtime_test_repo(root)
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	mut provider_b := &SubagentProviderFixture{}
	mut provider_c := &SubagentProviderFixture{}
	mut server_b, thread_b := start_subagent_provider_fixture(mut provider_b) or { panic(err) }
	mut server_c, thread_c := start_subagent_provider_fixture(mut provider_c) or { panic(err) }
	defer {
		server_b.stop()
		server_c.stop()
		thread_b.wait()
		thread_c.wait()
	}
	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	app.model_settings.update(ModelSettingsInput{
		provider: 'openai'
		model:    'parent-model'
		base_url: 'http://${server_b.addr}/v1'
		api_key:  'fixture-only'
	}) or { panic(err) }
	app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'provider-c-default'
		base_url: 'http://${server_c.addr}/v1'
		api_key:  'fixture-only'
	}) or { panic(err) }
	parent := store.create_session(SessionInput{
		title:     'Cross provider parent'
		directory: workspace
	}) or { panic(err) }
	operation_id := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, operation_id) or { panic(err) }
	first := app.delegate_subagent_task(parent.id, operation_id, 'provider-b-child', 'explorer',
		'Inspect README using provider B.', 'openai', 'provider-b-model') or { panic(err) }
	second := app.delegate_subagent_task(parent.id, operation_id, 'provider-c-child', 'explorer',
		'Inspect README using provider C.', 'openai-compatible', 'provider-c-model') or { panic(err) }
	assert first.provider == 'openai'
	assert first.model == 'provider-b-model'
	assert second.provider == 'openai-compatible'
	assert second.model == 'provider-c-model'
	completed_b := wait_for_subagent_terminal(mut store, first.id)
	completed_c := wait_for_subagent_terminal(mut store, second.id)
	assert completed_b.status == 'completed'
	assert completed_c.status == 'completed'
	assert completed_b.provider == 'openai'
	assert completed_b.model == 'provider-b-model'
	assert completed_c.provider == 'openai-compatible'
	assert completed_c.model == 'provider-c-model'
	assert provider_b.child_hits == 2
	assert provider_c.child_hits == 2
	assert provider_b.request_bodies.any(it.contains('"model":"provider-b-model"'))
	assert provider_c.request_bodies.any(it.contains('"model":"provider-c-model"'))
	assert provider_b.request_bodies.all(!it.contains('provider-c-model'))
	assert provider_c.request_bodies.all(!it.contains('provider-b-model'))
}

fn test_prepared_reviewer_run_stays_queued_until_explicit_launch() {
	root := os.join_path(os.temp_dir(), 'veasel-subagent-prepared-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_subagent_runtime_test_repo(root)
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	mut fixture := &SubagentProviderFixture{
		plain_child_response: true
	}
	mut server, server_thread := start_subagent_provider_fixture(mut fixture) or { panic(err) }
	defer {
		server.stop()
		server_thread.wait()
	}
	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'local-fixture'
		base_url: 'http://${server.addr}/v1'
		api_key:  'fixture-only'
	}) or { panic(err) }
	parent := store.create_session(SessionInput{
		title:     'Prepared reviewer parent'
		directory: workspace
	}) or { panic(err) }
	operation_id := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, operation_id) or { panic(err) }
	prepared := app.prepare_subagent_task_with_policy(parent.id, operation_id, 'prepared-reviewer',
		'reviewer', 'Review the committed candidate read-only.', '', '',
		execution_policy_turn_from_input('', false, false), AgentToolPolicy{}) or { panic(err) }
	assert prepared.run.status == 'queued'
	assert prepared.run.workspace_ready
	assert !prepared.run.workspace_started
	assert prepared.run.agent_id == 'reviewer'
	assert fixture.child_hits == 0, 'preparation must not issue a provider request'
	reserved := store.get_subagent_run(prepared.run.id) or { panic(err) }
	assert reserved.status == 'queued'
	assert !reserved.workspace_started

	launched := app.launch_prepared_subagent_task(prepared) or { panic(err) }
	assert launched.id == prepared.run.id
	completed := wait_for_subagent_terminal(mut store, prepared.run.id)
	assert completed.status == 'completed'
	assert fixture.child_hits == 1
}

fn test_normal_subagent_delegation_still_launches_prepared_run() {
	root := os.join_path(os.temp_dir(), 'veasel-subagent-normal-launch-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_subagent_runtime_test_repo(root)
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	mut fixture := &SubagentProviderFixture{
		plain_child_response: true
	}
	mut server, server_thread := start_subagent_provider_fixture(mut fixture) or { panic(err) }
	defer {
		server.stop()
		server_thread.wait()
	}
	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'local-fixture'
		base_url: 'http://${server.addr}/v1'
		api_key:  'fixture-only'
	}) or { panic(err) }
	parent := store.create_session(SessionInput{
		title:     'Normal delegation parent'
		directory: workspace
	}) or { panic(err) }
	operation_id := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, operation_id) or { panic(err) }
	run := app.delegate_subagent_task(parent.id, operation_id, 'normal-launch', 'explorer',
		'Inspect the candidate and report.', '', '') or { panic(err) }
	assert run.status in ['running', 'completed']
	completed := wait_for_subagent_terminal(mut store, run.id)
	assert completed.status == 'completed'
	assert fixture.child_hits == 1, 'normal delegation must launch the prepared run'
}

fn test_model_callable_subagent_delivers_child_provider_failure_to_parent() {
	root := os.join_path(os.temp_dir(), 'veasel-subagent-failure-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_subagent_runtime_test_repo(root)
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	mut fixture := &SubagentProviderFixture{
		fail_child: true
	}
	mut server, server_thread := start_subagent_provider_fixture(mut fixture) or { panic(err) }
	defer {
		server.stop()
		server_thread.wait()
	}
	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'local-fixture'
		base_url: 'http://${server.addr}/v1'
		api_key:  'fixture-only'
	}) or { panic(err) }
	parent := store.create_session(SessionInput{
		title:     'Parent failure investigation'
		directory: workspace
	}) or { panic(err) }
	operation_id := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, operation_id) or { panic(err) }
	mut background := vcontext.background()
	mut turn_ctx, cancel := vcontext.with_timeout(mut background, 15 * time.second)
	defer { cancel() }
	exchange := app.run_session_message(mut turn_ctx, parent.id, parent, ChatMessageInput{
		content: 'Investigate a failure in a delegated read-only investigation.'
	}, operation_id, turn_ctx.deadline() or { panic('expected a turn deadline') }) or { panic(err) }
	assert exchange.messages.len == 2
	assert exchange.messages[1].content == 'The parent started a delegated investigation.'
	child_rows := store.db.exec_param_many('SELECT id, child_session_id FROM subagent_runs WHERE parent_session_id = ? AND parent_operation_id = ?',
		[parent.id, operation_id]) or { panic(err) }
	assert child_rows.len == 1
	failed_run := wait_for_subagent_outcome_claimed(mut store, child_rows[0].val(0))
	assert fixture.parent_hits == 2
	assert fixture.child_hits >= 1
	assert fixture.child_hits <= 1 + provider_transient_retry_delays_ms.len
	assert failed_run.status == 'failed'
	assert failed_run.error == 'HTTP 500'
	assert failed_run.outcome_claimed
	for body in fixture.request_bodies {
		assert !body.contains('HTTP 500')
	}
	child_operation := store.db.exec_param_many('SELECT status, error FROM session_operations WHERE session_id = ?',
		[child_rows[0].val(1)]) or { panic(err) }
	assert child_operation.len == 1
	assert child_operation[0].val(0) == 'failed'
	assert child_operation[0].val(1) == 'HTTP 500'
}

fn test_model_callable_subagent_persists_parent_cancellation() {
	root := os.join_path(os.temp_dir(), 'veasel-subagent-cancel-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_subagent_runtime_test_repo(root)
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	mut fixture := &SubagentProviderFixture{}
	mut server, server_thread := start_subagent_provider_fixture(mut fixture) or { panic(err) }
	defer {
		server.stop()
		server_thread.wait()
	}
	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'local-fixture'
		base_url: 'http://${server.addr}/v1'
		api_key:  'fixture-only'
	}) or { panic(err) }
	parent := store.create_session(SessionInput{
		title:     'Parent cancellation investigation'
		directory: workspace
	}) or { panic(err) }
	operation_id := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, operation_id) or { panic(err) }
	mut background := vcontext.background()
	mut turn_ctx, cancel := vcontext.with_cancel(mut background)
	cancel()
	result := app.execute_subagent_run(mut turn_ctx, parent.id, operation_id,
		ProviderToolCall{
			id:       'call-cancel'
			function: ProviderFunctionCall{
				name:      'subagent_run'
				arguments: '{"agent_id":"explorer","task":"Read README.md."}'
			}
		}, execution_policy_turn_from_input('', false, false), AgentToolPolicy{}) or { panic(err) }
	assert result.contains('cancelled')
	assert fixture.hits == 0
	child_rows := store.db.exec_param_many('SELECT id, child_session_id, status, outcome_claimed, workspace_started, workspace_ready FROM subagent_runs WHERE parent_session_id = ? AND parent_operation_id = ?',
		[parent.id, operation_id]) or { panic(err) }
	assert child_rows.len == 0
}

fn test_model_callable_subagent_child_cancellation_returns_while_http_is_waiting() {
	root := os.join_path(os.temp_dir(), 'veasel-subagent-inflight-cancel-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_subagent_runtime_test_repo(root)
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	mut fixture := &SubagentProviderFixture{
		pause_child_until_released: true
		child_request_started:      chan bool{cap: 1}
		release_child_request:      chan bool{cap: 1}
		parent_request_started:     chan bool{cap: 1}
		release_parent_request:     chan bool{cap: 1}
	}
	mut server, server_thread := start_subagent_provider_fixture(mut fixture) or { panic(err) }
	defer {
		server.stop()
		server_thread.wait()
	}
	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	defer {
		_ = fixture.release_child_request.try_push(true)
		_ = fixture.release_parent_request.try_push(true)
	}
	app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'local-fixture'
		base_url: 'http://${server.addr}/v1'
		api_key:  'fixture-only'
	}) or { panic(err) }
	parent := store.create_session(SessionInput{
		title:     'Parent in-flight cancellation'
		directory: workspace
	}) or { panic(err) }
	operation_id := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, operation_id) or { panic(err) }
	mut background := vcontext.background()
	mut turn_ctx, cancel := vcontext.with_timeout(mut background, 15 * time.second)
	result_chan := chan string{cap: 1}
	spawn fn (app &App, turn_ctx vcontext.Context, parent Session, operation_id string,
		result_chan chan string) {
		mut worker_ctx := turn_ctx
		_ = app.run_session_message(mut worker_ctx, parent.id, parent, ChatMessageInput{
			content: 'Delegate a focused investigation, then report its result.'
		}, operation_id, worker_ctx.deadline() or { panic('expected a turn deadline') }) or {
			result_chan <- err.msg()
			return
		}
		result_chan <- 'completed'
	}(app, turn_ctx, parent, operation_id, result_chan)
	mut child_request_started := false
	start_deadline := time.sys_mono_now() + u64(10 * time.second)
	for !child_request_started && time.sys_mono_now() < start_deadline {
		if fixture.child_request_started.try_pop(mut child_request_started) != .success {
			time.sleep(10 * time.millisecond)
		}
	}
	assert child_request_started, 'expected the delegated provider request to be in flight'
	child_id_rows := store.db.exec_param_many('SELECT id FROM subagent_runs WHERE parent_session_id = ? AND parent_operation_id = ?',
		[parent.id, operation_id]) or { panic(err) }
	assert child_id_rows.len == 1
	mut wait_background := vcontext.background()
	mut wait_ctx, wait_cancel := vcontext.with_timeout(mut wait_background, time.second)
	wait_json := app.execute_subagent_wait(mut wait_ctx, parent.id, operation_id, ProviderToolCall{
		function: ProviderFunctionCall{
			name:      'subagent_wait'
			arguments: '{"run_id":"${child_id_rows[0].val(0)}","wait_ms":0}'
		}
	}) or { panic(err) }
	wait_result := json2.decode[SubagentToolResult](wait_json) or { panic(err) }
	assert wait_result.status == 'running'
	assert wait_result.result == ''
	assert !wait_result.wait_interrupted
	wait_cancel()
	cancelled_child := app.cancel_subagent_run(parent.id, child_id_rows[0].val(0)) or { panic(err) }
	assert cancelled_child.cancel_requested
	fixture.release_child_request <- true
	fixture.release_parent_request <- true
	mut parent_result := ''
	result_deadline := time.sys_mono_now() + u64(2 * time.second)
	for parent_result.len == 0 && time.sys_mono_now() < result_deadline {
		if result_chan.try_pop(mut parent_result) != .success {
			time.sleep(10 * time.millisecond)
		}
	}
	assert parent_result == 'completed', 'parent should finish independently of the cancelled child'
	child_rows := store.db.exec_param_many('SELECT status, error, outcome_claimed, id FROM subagent_runs WHERE parent_session_id = ? AND parent_operation_id = ?', [
		parent.id,
		operation_id,
	]) or { panic(err) }
	assert child_rows.len == 1
	child_run := wait_for_subagent_outcome_claimed(mut store, child_rows[0].val(3))
	assert child_run.status == 'cancelled'
	assert child_run.cancel_requested
	assert child_run.outcome_claimed
}

fn test_subagent_provider_pool_reserves_parent_capacity_and_queues_excess_children() {
	root := os.join_path(os.temp_dir(), 'veasel-subagent-provider-pool-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_subagent_runtime_test_repo(root)
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	mut background := vcontext.background()
	mut turn_ctx, cancel := vcontext.with_timeout(mut background, 2 * time.second)
	defer { cancel() }
	for _ in 0 .. max_subagent_provider_concurrency {
		app.acquire_provider_slot(mut turn_ctx, .subagent) or { panic(err) }
	}
	assert app.try_provider_slot(.regular), 'child calls must leave one global provider slot for parent turns'
	mut provider_slots := app.provider_slots
	provider_slots.post()

	acquired_chan := chan bool{cap: 1}
	spawn fn (app &App, turn_ctx vcontext.Context, acquired_chan chan bool) {
		mut child_ctx := turn_ctx
		app.acquire_provider_slot(mut child_ctx, .subagent) or {
			acquired_chan <- false
			return
		}
		acquired_chan <- true
	}(app, turn_ctx, acquired_chan)
	mut acquired := false
	assert acquired_chan.try_pop(mut acquired) == .not_ready, 'excess child should wait for a child slot'
	mut child_slots := app.subagent_provider_slots
	child_slots.post()
	provider_slots.post()
	acquired = <-acquired_chan
	assert acquired, 'waiting child should acquire released capacity instead of failing provider_busy'
	for _ in 0 .. max_subagent_provider_concurrency {
		child_slots.post()
		provider_slots.post()
	}
}

fn test_app_shutdown_interrupting_child_is_persisted_as_uncertain() {
	root := os.join_path(os.temp_dir(), 'veasel-subagent-shutdown-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_subagent_runtime_test_repo(root)
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	mut fixture := &SubagentProviderFixture{
		pause_child_until_released: true
		child_request_started:      chan bool{cap: 1}
		release_child_request:      chan bool{cap: 1}
		parent_request_started:     chan bool{cap: 1}
		release_parent_request:     chan bool{cap: 1}
	}
	mut server, server_thread := start_subagent_provider_fixture(mut fixture) or { panic(err) }
	defer {
		server.stop()
		server_thread.wait()
	}
	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	defer { _ = fixture.release_child_request.try_push(true) }
	app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'local-fixture'
		base_url: 'http://${server.addr}/v1'
		api_key:  'fixture-only'
	}) or { panic(err) }
	parent := store.create_session(SessionInput{
		title:     'Shutdown interruption parent'
		directory: workspace
	}) or { panic(err) }
	operation_id := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, operation_id) or { panic(err) }
	run := app.delegate_subagent_task(parent.id, operation_id, 'shutdown-request', 'explorer',
		'Inspect README.md and report its marker.', '', '') or { panic(err) }
	mut child_request_started := false
	start_deadline := time.sys_mono_now() + u64(10 * time.second)
	for !child_request_started && time.sys_mono_now() < start_deadline {
		if fixture.child_request_started.try_pop(mut child_request_started) != .success {
			time.sleep(10 * time.millisecond)
		}
	}
	assert child_request_started, 'expected child provider request to be in flight before shutdown'
	app.cancel_all_turn_operations()
	fixture.release_child_request <- true
	app.wait_for_turn_operations()
	interrupted := store.get_subagent_run(run.id) or { panic(err) }
	assert interrupted.status == 'uncertain'
	assert !interrupted.cancel_requested
	assert interrupted.outcome_claimed
}

// Regression for the CI-only "child makes no progress" timeout: the fixture
// server took its worker count from VJOBS (1 in CI), and V's server keeps a
// worker on an idle keep-alive connection for up to 30 s. An idle pooled
// connection therefore starved the next connection (the child's provider
// request) for ~30 s. Hold an idle connection open and require that a second
// request is still answered promptly.
fn test_provider_fixture_serves_new_connections_while_another_is_idle() {
	prior_vjobs := os.getenv_opt('VJOBS')
	os.setenv('VJOBS', '1', true)
	defer {
		if v := prior_vjobs {
			os.setenv('VJOBS', v, true)
		} else {
			os.unsetenv('VJOBS')
		}
	}
	mut fixture := &SubagentProviderFixture{}
	mut server, server_thread := start_subagent_provider_fixture(mut fixture) or { panic(err) }
	defer {
		server.stop()
		server_thread.wait()
	}
	mut idle := net.dial_tcp(server.addr) or { panic(err) }
	defer { idle.close() or {} }
	time.sleep(100 * time.millisecond)
	done := chan string{cap: 1}
	addr := server.addr
	spawn fn [addr, done] () {
		response := http.fetch(http.FetchConfig{
			url:    'http://${addr}/v1/chat/completions'
			method: .post
			data:   '{"model":"local-fixture","messages":[]}'
		}) or {
			done <- 'error: ${err.msg()}'
			return
		}
		done <- 'status ${response.status_code}'
	}()
	mut outcome := ''
	deadline := time.sys_mono_now() + u64(5 * time.second)
	for outcome.len == 0 && time.sys_mono_now() < deadline {
		if done.try_pop(mut outcome) != .success {
			time.sleep(10 * time.millisecond)
		}
	}
	assert outcome.starts_with('status'), 'second connection was not served while another sat idle: [${outcome}]'
}

fn test_delegation_preflight_distinguishes_failure_kinds() {
	// Missing credentials (HTTP provider without a resolved key).
	validate_delegation_target(ModelConfig{
		provider: 'anthropic'
		base_url: 'https://api.anthropic.com'
		model:    'claude-fixture'
	}) or {
		assert err.msg().contains('missing credentials'), err.msg()
		// Unsupported permission mode for an ask-only CLI provider.
		validate_delegation_target(ModelConfig{
			provider:        'opencode'
			model:           'fixture-model'
			permission_mode: 'bypass'
		}) or {
			assert err.msg().contains('unsupported capability'), err.msg()
			// Missing-executable kind: only assertable when the CLI is
			// actually absent on this host (developer machines may have it).
			spec := provider_cli_by_id('muse') or { panic('muse spec missing') }
			if !provider_cli_probe(spec).installed {
				validate_delegation_target(ModelConfig{
					provider: 'muse'
					model:    'fixture-model'
				}) or {
					assert err.msg().contains('missing executable'), err.msg()
					return
				}
				assert false, 'uninstalled CLI provider must be refused'
			}
			return
		}
		assert false, 'ask-only CLI provider must refuse bypass before reservation'
		return
	}
	assert false, 'HTTP provider without credentials must be refused before reservation'
}

fn test_subagent_child_prompt_matches_tool_plane() {
	explorer := builtin_subagent_profile('explorer') or { panic(err) }
	http_prompt := subagent_child_prompt(explorer, false)
	assert http_prompt.contains('provided list, read, and literal search tools')
	cli_prompt := subagent_child_prompt(explorer, true)
	assert cli_prompt.contains('your own native read-only')
	assert !cli_prompt.contains('provided list, read')
	implementer := builtin_subagent_profile('implementer') or { panic(err) }
	cli_impl := subagent_child_prompt(implementer, true)
	assert cli_impl.contains('your own native tools only inside this isolated child workspace')
	assert !cli_impl.contains('Use workspace_propose_file_edit')
	assert !cli_impl.contains('sealed snapshot of this workspace, no network')
	assert subagent_child_prompt(implementer, false).contains('You may edit only this isolated child workspace')
}

fn test_delegation_to_cli_provider_passes_adapter_gate() {
	// Regression: installed-CLI provider ids (codex, claude-code, muse)
	// are not in the HTTP provider catalog, so the model-adapter gate used
	// to refuse every delegation to them with 'supported model adapter'.
	// The gate must accept them; the #638 preflight then decides based on
	// what is actually installed on this host.
	root := os.join_path(os.temp_dir(), 'veasel-cli-delegation-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_subagent_runtime_test_repo(root)
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	parent := store.create_session(SessionInput{
		title:     'CLI delegation parent'
		directory: workspace
	}) or { panic(err) }
	operation_id := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, operation_id) or { panic(err) }
	run := app.delegate_subagent_task(parent.id, operation_id, 'cli-child', 'explorer',
		'Inspect the repository.', 'codex', 'default') or {
		assert !err.msg().contains('supported model adapter'), err.msg()
		assert err.msg().contains('missing executable'), err.msg()
		return
	}
	assert run.target_provider == 'codex'
}

fn test_delegation_preflight_allows_verifiable_targets() {
	validate_delegation_target(ModelConfig{
		provider: 'anthropic'
		base_url: 'https://api.anthropic.com'
		model:    'claude-fixture'
		api_key:  'fixture-key'
	}) or { panic(err) }
	// Local no-key providers (catalog requires_api_key=false, e.g. Ollama
	// against a local fixture endpoint) must not be refused for a missing
	// key: the standalone TUI smoke delegates exactly this route.
	validate_delegation_target(ModelConfig{
		provider: 'ollama'
		base_url: 'http://127.0.0.1:11434/v1'
		model:    'smoke-model'
	}) or { panic(err) }
}

fn test_subagent_child_messages_and_parent_project_context_resolution() {
	root := os.join_path(os.temp_dir(), 'veasel-subagent-proj-ctx-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	repo_a := os.join_path(root, 'repo-a')
	repo_b := os.join_path(root, 'repo-b')
	child_worktree := os.join_path(root, 'isolated-worktree')
	os.mkdir_all(repo_a) or { panic(err) }
	os.mkdir_all(repo_b) or { panic(err) }
	os.mkdir_all(child_worktree) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }

	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }

	_ = store.upsert_universal_project(UniversalProject{
		id:           'multi-sub'
		name:         'Multi Subagent Suite'
		kind:         'engineering'
		workspace:    root
		target:       repo_a
		repositories: [
			ProjectRepositorySpec{
				name: 'repo-a'
				path: repo_a
			},
			ProjectRepositorySpec{
				name: 'repo-b'
				path: repo_b
			},
		]
	}) or { panic(err) }

	parent := store.create_session(SessionInput{
		title:     'Parent multi-repo session'
		directory: repo_a
	}) or { panic(err) }
	child := store.create_session(SessionInput{
		title:     'Child worktree session'
		directory: child_worktree
	}) or { panic(err) }

	// Child worktree is outside repo_a/repo_b, so parent fallback resolves the project context.
	ctx := app.resolve_subagent_project_context(child, parent.id)
	assert ctx.contains('<veasel_project_context>')
	assert ctx.contains('Multi Subagent Suite')
	assert ctx.contains('repo-b')

	profile := builtin_subagent_profile('explorer') or { panic(err) }
	msgs := build_subagent_child_messages(profile, false, 'Inspect API contracts', ctx)
	assert msgs[0].content.contains('<veasel_project_context>')
	assert msgs[0].content.contains('repo-b')

	// When task already carries <veasel_project_context> (e.g. Teamwork worker brief), avoid duplicating it.
	task_with_ctx := 'Inspect API contracts\n\n${ctx}'
	msgs_dedup := build_subagent_child_messages(profile, false, task_with_ctx, ctx)
	assert !msgs_dedup[0].content.contains('<veasel_project_context>')
	assert msgs_dedup[1].content.contains('<veasel_project_context>')
}

fn test_subagent_non_git_multirepo_workspace_runs_without_worktree() {
	root := os.join_path(os.temp_dir(), 'veasel-subagent-nongit-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	ws_root := os.join_path(root, 'workspaces', 'multi-project')
	os.mkdir_all(ws_root) or { panic(err) }
	os.write_file(os.join_path(ws_root, 'README.md'), 'multi-repo workspace\n') or { panic(err) }
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }

	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	parent := store.create_session(SessionInput{
		title:     'Multi-repo workspace parent'
		directory: ws_root
	}) or { panic(err) }
	operation_id := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, operation_id) or { panic(err) }

	run := store.create_subagent_run_with_task(parent.id, operation_id, 'nongit-req-1',
		'implementer', 1, 'Triage Org A', ws_root, 'Triage PRs across all sibling repos.') or {
		panic(err)
	}
	assert run.workspace_ready
	assert run.workspace_base_commit == ''
	req_dir := store.subagent_requested_directory(run.id) or { panic(err) }
	assert req_dir == ws_root

	child := store.get_session(run.child_session_id) or { panic(err) }
	assert os.real_path(child.directory) == os.real_path(ws_root)
	worktree_dir := os.join_path(root, 'data', 'subagent-worktrees', run.id)
	assert !os.exists(worktree_dir)

	// Completing and cleaning up a non-git child run must preserve the workspace directory.
	_ = store.begin_subagent_run(run.id) or { panic(err) }
	_ = store.finish_subagent_run(run.id, 'completed', 'Triage complete', '') or { panic(err) }
	_ = store.claim_subagent_outcome(run.id) or { panic(err) }
	store.cleanup_delivered_subagent_workspace(run.id)
	assert os.is_dir(ws_root)
	assert os.is_file(os.join_path(ws_root, 'README.md'))
}
