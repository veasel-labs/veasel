module main

import context as vcontext
import json2
import net
import net.http
import os
import sync
import time
import uuid
import veb

struct ContextHandoffProviderFixture {
mut:
	mu            sync.Mutex
	requests      []string
	parent_a_hits int
	parent_b_hits int
	child_b_hits  int
}

fn (mut fixture ContextHandoffProviderFixture) handle(request http.Request) http.Response {
	fixture.mu.lock()
	fixture.requests << '${request.url}\n${request.data}'
	is_child := request.data.contains('You are a read-only Veasel Code')
	mut parent_a_hit := 0
	if is_child {
		fixture.child_b_hits++
	} else if request.data.contains('"model":"model-a-default"') {
		fixture.parent_a_hits++
		parent_a_hit = fixture.parent_a_hits
	} else if request.data.contains('"model":"model-b"') {
		fixture.parent_b_hits++
	}
	fixture.mu.unlock()
	mut delta := OpenAIStreamDelta{}
	if !is_child && parent_a_hit == 1 {
		delta = OpenAIStreamDelta{
			tool_calls: [OpenAIStreamToolCallDelta{
				index:    0
				id:       'call-child-b'
				type:     'function'
				function: OpenAIStreamFunctionDelta{
					name:      'subagent_run'
					arguments: '{"agent_id":"explorer","task":"Read README.md and summarize its contents.","provider":"deepseek","model":"model-b"}'
				}
			}]
		}
	} else {
		answer := if is_child {
			'Child B reports the README marker: BLUE-MOON.'
		} else if request.data.contains('"model":"model-a-default"') {
			'Parent A answer includes the child B result: BLUE-MOON.'
		} else if request.data.contains('"model":"model-b"') {
			'Parent B continued the same conversation.'
		} else {
			'Parent C received the continued conversation.'
		}
		delta = OpenAIStreamDelta{ content: answer }
	}
	chunk := OpenAIStreamChunk{
		choices: [OpenAIStreamChoice{ delta: delta }]
		usage:   OpenAIUsage{
			prompt_tokens:     i64(10)
			completion_tokens: i64(3)
			total_tokens:      i64(13)
		}
	}
	mut response := http.Response{}
	response.set_status(.ok)
	response.header.set(.content_type, 'text/event-stream')
	response.body = 'data: ${json2.encode(chunk)}\n\ndata: [DONE]\n\n'
	return response
}

fn start_context_handoff_provider_fixture(mut fixture ContextHandoffProviderFixture) !(&http.Server, thread) {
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

fn test_context_handoff_a_to_b_to_c_routes_parent_turns_and_keeps_context_identity() {
	root := os.join_path(os.temp_dir(), 'veasel-context-handoff-runtime-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_context_handoff_runtime_repo(root)
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	mut fixture := &ContextHandoffProviderFixture{}
	mut server, server_thread := start_context_handoff_provider_fixture(mut fixture) or {
		panic(err)
	}
	defer {
		server.stop()
		server_thread.wait()
	}
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	base_url := 'http://${server.addr}/v1'
	app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'model-a-default'
		base_url: base_url
		api_key:  'fixture-key'
	}) or { panic(err) }
	for profile in [
		ModelSettingsInput{ provider: 'deepseek', model: 'model-b', base_url: base_url, api_key: 'fixture-key' },
		ModelSettingsInput{ provider: 'openai', model: 'model-c', base_url: base_url, api_key: 'fixture-key' },
	] {
		app.model_settings.update(profile) or { panic(err) }
	}
	// Updating provider profiles does not change the active default; restore A
	// as the default that omitted targets inherit.
	app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'model-a-default'
		base_url: base_url
		api_key:  'fixture-key'
	}) or { panic(err) }
	parent := store.create_session(SessionInput{ title: 'Cross-provider parent', directory: workspace }) or {
		panic(err)
	}
	policy_input := fn (content string) ChatMessageInput {
		return ChatMessageInput{
			content:          content
			execution_policy: 'ask'
		}
	}
	op_a := uuid.new_v4().str()
	exchange_a := run_context_handoff_test_turn(mut app, parent, op_a,
		policy_input('Question asked on A')) or { panic(err) }
	assert exchange_a.provider == 'openai-compatible'
	assert exchange_a.model == 'model-a-default'
	child_rows := store.db.exec_param_many('SELECT id, child_session_id FROM subagent_runs WHERE parent_session_id = ? AND parent_operation_id = ?',
		[parent.id, op_a]) or { panic(err) }
	assert child_rows.len == 1
	child_run := wait_for_context_handoff_child(mut store, child_rows[0].val(0))
	assert child_run.status == 'completed'
	assert child_run.provider == 'deepseek'
	assert child_run.model == 'model-b'
	assert child_run.result == 'Child B reports the README marker: BLUE-MOON.'
	child_operations := store.list_session_operations(child_rows[0].val(1)) or { panic(err) }
	assert child_operations.len == 1
	assert child_operations[0].provider == 'deepseek'
	assert child_operations[0].model == 'model-b'
	op_b := uuid.new_v4().str()
	exchange_b := run_context_handoff_test_turn(mut app, parent, op_b, ChatMessageInput{
		content:          'Continue this conversation on B'
		provider:         'deepseek'
		model:            'model-b'
		execution_policy: 'ask'
	}) or { panic(err) }
	assert exchange_b.provider == 'deepseek'
	assert exchange_b.model == 'model-b'
	op_c := uuid.new_v4().str()
	exchange_c := run_context_handoff_test_turn(mut app, parent, op_c, ChatMessageInput{
		content:          'Continue the same conversation on C'
		provider:         'openai'
		model:            'model-c'
		execution_policy: 'ask'
	}) or { panic(err) }
	assert exchange_c.provider == 'openai'
	assert exchange_c.model == 'model-c'
	assert app.model_config() or { panic(err) }.provider == 'openai-compatible'
	assert app.model_config() or { panic(err) }.model == 'model-a-default'
	operations := store.list_session_operations(parent.id) or { panic(err) }
	assert operations.len == 3
	assert operations[0].provider == 'openai-compatible'
	assert operations[0].model == 'model-a-default'
	assert operations[1].provider == 'deepseek'
	assert operations[1].model == 'model-b'
	assert operations[2].provider == 'openai'
	assert operations[2].model == 'model-c'
	handoffs := store.list_retained_context_handoffs(parent.id) or { panic(err) }
	assert handoffs.len == 2
	assert handoffs[0].session_id == parent.id
	assert handoffs[0].source_operation_id == op_a
	assert handoffs[0].next_operation_id == op_b
	assert handoffs[0].source_provider == 'openai-compatible'
	assert handoffs[0].target_provider == 'deepseek'
	assert handoffs[0].context_mode == 'full'
	assert handoffs[0].transcript.any(it.content == 'Question asked on A')
	assert handoffs[0].transcript.any(it.content.contains('child B result: BLUE-MOON'))
	assert handoffs[0].permission_policy_mode == 'ask'
	assert handoffs[1].source_operation_id == op_b
	assert handoffs[1].next_operation_id == op_c
	assert handoffs[1].source_provider == 'deepseek'
	assert handoffs[1].target_provider == 'openai'
	assert handoffs[1].context_mode == 'delta'
	assert handoffs[1].transcript.any(it.content == 'Continue this conversation on B')
	assert handoffs.all(!it.hidden_reasoning_transferred && it.permissions_inherited)
	assert fixture.requests.len == 5
	assert fixture.requests[0].contains('"model":"model-a-default"')
	assert fixture.requests.any(it.contains('"model":"model-b"') && it.contains('read-only Veasel Code'))
	assert fixture.requests.any(it.contains('"model":"model-b"') && !it.contains('read-only Veasel Code'))
	assert fixture.requests.any(it.contains('"model":"model-c"'))
	// The handoff artifact is a durable checkpoint; model requests still use the
	// canonical bounded session history assembled by the runtime. Verify the
	// actual C request carries both earlier parent turns and the delivered child
	// result, rather than treating artifact contents as proof of dispatch.
	c_requests := fixture.requests.filter(it.contains('"model":"model-c"'))
	assert c_requests.len == 1
	c_request := c_requests[0]
	assert c_request.contains('Question asked on A')
	assert c_request.contains('Parent A answer includes the child B result: BLUE-MOON.')
	assert c_request.contains('Continue this conversation on B')
	assert c_request.contains('Parent B continued the same conversation.')
	assert c_request.contains('Continue the same conversation on C')
	assert fixture.child_b_hits == 1
	assert fixture.parent_b_hits == 1
	store.session_events_retention_limit = 1
	prune_context_handoff_test_events(mut store, parent.id)
	event_rows := store.db.exec_param_many('SELECT id FROM events WHERE session_id = ? AND type = ?',
		[parent.id, context_handoff_event_type]) or { panic(err) }
	assert event_rows.len == 0
	retained := store.list_retained_context_handoffs(parent.id) or { panic(err) }
	assert retained.map(it.artifact_id) == handoffs.map(it.artifact_id)
}

fn wait_for_context_handoff_child(mut store Store, run_id string) SubagentRun {
	deadline := time.sys_mono_now() + u64(10 * time.second)
	for time.sys_mono_now() < deadline {
		run := store.get_subagent_run(run_id) or { panic(err) }
		if run.status in ['completed', 'failed', 'cancelled', 'uncertain'] {
			return run
		}
		time.sleep(10 * time.millisecond)
	}
	panic('timed out waiting for child run ${run_id}')
}

fn prune_context_handoff_test_events(mut store Store, session_id string) {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'test.context_handoff_retention_probe',
		session_id,
		'{}',
	]) or { panic(err) }
	store.prune_session_events_unlocked(session_id)
}

fn run_context_handoff_test_turn(mut app App, parent Session, operation_id string,
	input ChatMessageInput) !ChatExchange {
	mut store := app.store
	_ := store.create_session_operation(parent.id, operation_id)!
	mut background := vcontext.background()
	mut turn_ctx, cancel := vcontext.with_timeout(mut background, 20 * time.second)
	defer { cancel() }
	return app.run_session_message(mut turn_ctx, parent.id, parent, input, operation_id,
		turn_ctx.deadline() or { return error('expected turn deadline') })
}

fn test_per_turn_route_requires_provider_and_model_and_validates_credentials_early() {
	previous_shared_key := os.getenv_opt('VEASEL_MODEL_API_KEY') or { '' }
	previous_anthropic_key := os.getenv_opt('ANTHROPIC_API_KEY') or { '' }
	os.setenv('VEASEL_MODEL_API_KEY', '', true)
	os.setenv('ANTHROPIC_API_KEY', '', true)
	defer {
		os.setenv('VEASEL_MODEL_API_KEY', previous_shared_key, true)
		os.setenv('ANTHROPIC_API_KEY', previous_anthropic_key, true)
	}
	root := os.join_path(os.temp_dir(), 'veasel-context-handoff-invalid-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	for input in [
		ChatMessageInput{ content: 'partial', provider: 'openai' },
		ChatMessageInput{ content: 'partial', model: 'gpt-test' },
	] {
		if _ := app.model_config_for_chat_input('session-id', input) {
			assert false, 'partial model targets must be rejected'
		} else {
			assert err.msg() == 'provider and model must be supplied together'
		}
	}
	if _ := app.model_config_for_chat_input('session-id', ChatMessageInput{
		content:  'unconfigured'
		provider: 'anthropic'
		model:    'claude-test'
	}) {
		assert false, 'missing provider credentials must be rejected before turn creation'
	} else {
		assert err.msg().contains('credentials are not configured')
	}
}

// A Focus user who picks an installed-CLI provider without choosing a model
// must run THAT provider (CLI default model), never silently inherit the
// global provider the UI is not showing.
fn test_provider_only_cli_target_executes_selected_provider_not_global_default() {
	previous_shared_key := os.getenv_opt('VEASEL_MODEL_API_KEY') or { '' }
	previous_model := os.getenv_opt('VEASEL_MODEL') or { '' }
	os.setenv('VEASEL_MODEL_API_KEY', 'test-key', true)
	os.setenv('VEASEL_MODEL', 'global-default-model', true)
	defer {
		os.setenv('VEASEL_MODEL_API_KEY', previous_shared_key, true)
		os.setenv('VEASEL_MODEL', previous_model, true)
	}
	root := os.join_path(os.temp_dir(), 'veasel-provider-only-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	global := app.model_config_for_chat_input('session-id', ChatMessageInput{ content: 'x' }) or {
		panic(err)
	}
	for spec in provider_cli_registry() {
		config := app.model_config_for_chat_input('session-id', ChatMessageInput{
			content:  'x'
			provider: spec.id
		}) or { panic('provider-only ${spec.id} must resolve: ${err.msg()}') }
		assert config.provider == spec.id
		assert config.provider != global.provider
		assert config.model == 'default'
	}
	// A model without a provider stays ambiguous and is still rejected.
	if _ := app.model_config_for_chat_input('session-id', ChatMessageInput{
		content: 'x'
		model:   'some-model'
	}) {
		assert false, 'model-only targets must be rejected'
	} else {
		assert err.msg() == 'provider and model must be supplied together'
	}
}

fn test_per_turn_permission_mode_validates_and_stamps_config() {
	previous_shared_key := os.getenv_opt('VEASEL_MODEL_API_KEY') or { '' }
	previous_model := os.getenv_opt('VEASEL_MODEL') or { '' }
	os.setenv('VEASEL_MODEL_API_KEY', 'test-key', true)
	os.setenv('VEASEL_MODEL', 'test-model', true)
	defer {
		os.setenv('VEASEL_MODEL_API_KEY', previous_shared_key, true)
		os.setenv('VEASEL_MODEL', previous_model, true)
	}
	root := os.join_path(os.temp_dir(), 'veasel-permission-mode-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	// Unknown modes are rejected before any provider work happens.
	if _ := app.model_config_for_chat_input('session-id', ChatMessageInput{
		content:         'x'
		permission_mode: 'yolo-everything'
	}) {
		assert false, 'unknown permission modes must be rejected'
	} else {
		assert err.msg() == 'permission_mode is invalid'
	}
	// A valid mode is stamped onto the resolved config (inherited default
	// route here), so the CLI runner can honor it per turn.
	config := app.model_config_for_chat_input('session-id', ChatMessageInput{
		content:         'x'
		permission_mode: 'accept-edits'
	}) or { panic(err) }
	assert config.permission_mode == 'accept-edits'
	// Omitted mode stays empty: runner falls back to env or 'ask'.
	default_config := app.model_config_for_chat_input('session-id', ChatMessageInput{
		content: 'x'
	}) or { panic(err) }
	assert default_config.permission_mode == ''
}

fn test_context_handoff_migration_copies_legacy_event_artifacts_into_retained_table() {
	root := os.join_path(os.temp_dir(), 'veasel-context-handoff-migration-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_context_handoff_runtime_repo(root)
	database := os.join_path(root, 'veasel.sqlite3')
	mut store := open_store(database) or { panic(err) }
	parent := store.create_session(SessionInput{ title: 'Legacy handoff', directory: workspace }) or {
		panic(err)
	}
	op_a := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, op_a) or { panic(err) }
	_ = store.append_exchange(parent.id, op_a, 'Legacy question', 'Legacy answer', 'anthropic',
		'claude-test', '', ProviderUsage{}) or { panic(err) }
	op_b := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, op_b) or { panic(err) }
	legacy := store.persist_context_handoff(parent.id, op_b, 'google', 'gemini-test',
		ExecutionPolicyTurn{ mode: .ask, interactive: true }, 'parent_turn') or { panic(err) }
	store.db.exec('DROP TABLE context_handoffs') or { panic(err) }
	store.db.exec('DROP TABLE agent_token_budget_reservations') or { panic(err) }
	store.db.exec('DROP TABLE session_cli_resume') or { panic(err) }
	store.db.exec('DROP TABLE cli_tool_approvals') or { panic(err) }
	// Simulate a pre-27 store: forget EVERY migration from 27 on (not a fixed list), so
	// open_store re-runs them all and the test keeps working as migrations are added.
	store.db.exec('DELETE FROM schema_migrations WHERE version >= 27') or { panic(err) }
	store.close() or { panic(err) }
	mut migrated := open_store(database) or { panic(err) }
	defer { migrated.close() or {} }
	recovered := migrated.list_retained_context_handoffs(parent.id) or { panic(err) }
	assert recovered.len == 1
	assert recovered[0].artifact_id == legacy.artifact_id
	assert recovered[0].source_provider == 'anthropic'
	assert recovered[0].target_provider == 'google'
}

fn test_incomplete_previous_handoff_forces_bounded_full_context_fallback() {
	root := os.join_path(os.temp_dir(), 'veasel-context-handoff-incomplete-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_context_handoff_runtime_repo(root)
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	parent := store.create_session(SessionInput{ title: 'Incomplete checkpoint', directory: workspace }) or {
		panic(err)
	}
	op_a := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, op_a) or { panic(err) }
	_ = store.append_exchange(parent.id, op_a, 'Question on A', 'Answer from A', 'provider-a',
		'model-a', '', ProviderUsage{}) or { panic(err) }
	op_b := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, op_b) or { panic(err) }
	policy := ExecutionPolicyTurn{ mode: .ask, interactive: true }
	first := store.persist_context_handoff_retained(parent.id, op_b, 'provider-b', 'model-b',
		policy, 'parent_turn') or { panic(err) }
	_ = store.append_exchange(parent.id, op_b, 'Question on B', 'Answer from B', 'provider-b',
		'model-b', '', ProviderUsage{}) or { panic(err) }
	incomplete := store.retained_context_handoff_for_operation(parent.id, op_b) or { panic(err) }
	encoded := json2.encode(incomplete).replace('"transcript_complete":true',
		'"transcript_complete":false')
	assert encoded.contains('"transcript_complete":false')
	_ = store.db.exec_param_many('UPDATE context_handoffs SET artifact_json = ? WHERE session_id = ? AND next_operation_id = ?', [
		encoded,
		parent.id,
		op_b,
	]) or { panic(err) }
	op_c := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, op_c) or { panic(err) }
	second := store.persist_context_handoff_retained(parent.id, op_c, 'provider-c', 'model-c', policy,
		'parent_turn') or { panic(err) }
	assert first.context_mode == 'full'
	assert second.context_mode == 'full'
	assert second.fallback_reason == 'previous handoff checkpoint was incomplete; using a bounded full-context snapshot'
	assert second.transcript.any(it.content == 'Question on A')
	assert second.transcript.any(it.content == 'Answer from A')
	assert second.transcript.any(it.content == 'Question on B')
	assert second.transcript.any(it.content == 'Answer from B')
}

fn init_context_handoff_runtime_repo(root string) string {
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

struct HandoffHTTPTestServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut s HandoffHTTPTestServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

@['/v1/sessions/:id/handoff'; post]
pub fn (mut s HandoffHTTPTestServer) handoff_session(mut ctx Context, id string) veb.Result {
	return s.app.create_session_handoff(mut ctx, id)
}

@['/v1/sessions/:id/messages'; post]
pub fn (mut s HandoffHTTPTestServer) send_message(mut ctx Context, id string) veb.Result {
	return s.app.send_session_message(mut ctx, id)
}

fn run_handoff_http_test_server(mut s HandoffHTTPTestServer) {
	veb.run_at[HandoffHTTPTestServer, Context](mut s,
		host:   '127.0.0.1'
		family: .ip
		port:   s.port
	) or { panic(err) }
}

fn find_free_handoff_test_port() !int {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0')!
	addr := listener.addr()!
	port := addr.port()!
	listener.close()!
	return port
}

fn handoff_test_auth_header() http.Header {
	api_auth_state().configure('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
		'', true)
	mut header := http.new_header()
	header.set(.authorization, 'Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa')
	header.set(.content_type, 'application/json')
	return header
}

fn test_session_handoff_endpoint_and_slash_command_create_seeded_child_sessions() {
	defer {
		api_auth_state().reset()
	}
	root := os.join_path(os.temp_dir(), 'veasel-handoff-endpoint-${uuid.new_v4().str()}')
	repo := init_context_handoff_runtime_repo(root)
	defer {
		os.rmdir_all(root) or {}
	}
	os.write_file(os.join_path(repo, 'README.md'), 'base\nupdated line\n') or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer {
		store.close() or {}
	}

	parent := store.create_session(SessionInput{
		title:              'Implement handoff endpoint'
		directory:          repo
		preferred_provider: 'openai'
		preferred_model:    'gpt-5-mini'
	}) or { panic(err) }
	op_1 := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, op_1) or { panic(err) }
	_ = store.append_exchange(parent.id, op_1, 'Implement POST /v1/sessions/:id/handoff and /handoff.',
		'Updated README.md and verified build.', 'openai', 'gpt-5-mini', '', ProviderUsage{}) or {
		panic(err)
	}
	draft := prepare_shell_command(repo, 'echo handoff-ok', '.', 10) or { panic(err) }
	cmd := store.create_shell_command(parent.id, draft) or { panic(err) }
	_ = store.review_shell_command(parent.id, cmd.id) or { panic(err) }
	_ = store.begin_shell_command(parent.id, cmd.id) or { panic(err) }
	store.finish_shell_command(parent.id, cmd.id, ShellCommandResult{
		status:    'succeeded'
		exit_code: 0
		output:    'handoff-ok\n'
	}) or { panic(err) }

	mut app := new_app(store, plugin_dir)
	defer { app.close() }
	port := find_free_handoff_test_port() or { panic(err) }
	mut server_app := &HandoffHTTPTestServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_handoff_http_test_server(mut server_app)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/sessions/${parent.id}/handoff'
		method: .post
		header: handoff_test_auth_header()
		data:   '{"title":"API Handoff","goal":"Ship crisp session handoff","note":"Run CI and merge PR"}'
	) or { panic(err) }
	assert resp.status_code == 201
	created := json2.decode[SessionHandoffCreateResponse](resp.body) or { panic(err) }
	assert created.source_session_id == parent.id
	assert created.target_session.id != parent.id
	assert created.target_session.title == 'API Handoff'
	assert created.target_session.directory == parent.directory
	assert created.target_session.preferred_provider == 'openai'
	assert created.target_session.preferred_model == 'gpt-5-mini'
	assert created.target_session.permission_mode == 'ask'
	assert created.goal == 'Ship crisp session handoff'
	assert created.git_branch == 'main'
	assert created.git_head.len >= 7
	assert 'README.md' in created.touched_files
	assert created.verified_receipts.any(it.contains('echo handoff-ok'))
	assert created.remaining_tasks.any(it.contains('Run CI and merge PR'))
	assert created.summary.contains('Ship crisp session handoff')
	assert created.seeded_message_id > 0

	seeded_msgs := store.messages_for_session(created.target_session.id, 10) or { panic(err) }
	assert seeded_msgs.len == 1
	assert seeded_msgs[0].id == created.seeded_message_id
	assert seeded_msgs[0].role == 'user'
	assert seeded_msgs[0].content == created.summary

	missing_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/sessions/nonexistent-session/handoff'
		method: .post
		header: handoff_test_auth_header()
		data:   '{}'
	) or { panic(err) }
	assert missing_resp.status_code == 404

	bad_title_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/sessions/${parent.id}/handoff'
		method: .post
		header: handoff_test_auth_header()
		data:   '{"title":"bad\\u0007title"}'
	) or { panic(err) }
	assert bad_title_resp.status_code == 400

	slash_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/sessions/${parent.id}/messages'
		method: .post
		header: handoff_test_auth_header()
		data:   '{"content":"/handoff Focus only on release checks"}'
	) or { panic(err) }
	assert slash_resp.status_code == 200
	slash_exchange := json2.decode[ChatExchange](slash_resp.body) or { panic(err) }
	assert slash_exchange.provider == 'veasel'
	assert slash_exchange.model == 'handoff'
	assert slash_exchange.messages.len == 2
	assert slash_exchange.messages[0].content == '/handoff Focus only on release checks'
	assert slash_exchange.messages[1].content.contains('Created linked handoff session')

	sessions := store.list_sessions() or { panic(err) }
	assert sessions.len == 3
	mut slash_child_id := ''
	for sess in sessions {
		if sess.id != parent.id && sess.id != created.target_session.id {
			slash_child_id = sess.id
		}
	}
	assert slash_child_id.len > 0
	slash_msgs := store.messages_for_session(slash_child_id, 10) or { panic(err) }
	assert slash_msgs.len == 1
	assert slash_msgs[0].role == 'user'
	assert slash_msgs[0].content.contains('Focus only on release checks')
}
