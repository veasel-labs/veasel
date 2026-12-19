module main

import json2
import net
import net.http
import os
import sync
import time
import uuid
import veb

struct ScalingProviderFixture {
mut:
	mu                sync.Mutex
	calls             int
	concurrent_now    int
	peak_concurrent   int
	delay_ms          int
	target_concurrent int
	plan_json         string
	worker_text       string
}

fn (mut fixture ScalingProviderFixture) handle(request http.Request) http.Response {
	is_planner := request.data.contains('Teamwork Lead Coordinator')
	fixture.mu.lock()
	fixture.calls++
	if !is_planner {
		fixture.concurrent_now++
		if fixture.concurrent_now > fixture.peak_concurrent {
			fixture.peak_concurrent = fixture.concurrent_now
		}
	}
	delay := fixture.delay_ms
	target := fixture.target_concurrent
	plan_json := fixture.plan_json
	worker_text := fixture.worker_text
	fixture.mu.unlock()

	defer {
		if !is_planner {
			fixture.mu.lock()
			fixture.concurrent_now--
			fixture.mu.unlock()
		}
	}

	if target > 0 && !is_planner {
		deadline := time.sys_mono_now() + u64(5 * time.second)
		for time.sys_mono_now() < deadline {
			fixture.mu.lock()
			reached := fixture.peak_concurrent >= target
			fixture.mu.unlock()
			if reached {
				break
			}
			time.sleep(20 * time.millisecond)
		}
	} else if delay > 0 && !is_planner {
		time.sleep(delay * time.millisecond)
	}

	mut reply := worker_text
	if is_planner {
		reply = plan_json
	}

	chunk := OpenAIStreamChunk{
		choices: [OpenAIStreamChoice{
			delta: OpenAIStreamDelta{ content: reply }
		}]
		usage:   OpenAIUsage{
			prompt_tokens:     10
			completion_tokens: 5
			total_tokens:      15
		}
	}
	mut response := http.Response{}
	response.set_status(.ok)
	response.header.set(.content_type, 'text/event-stream')
	response.body = 'data: ${json2.encode(chunk)}\n\ndata: [DONE]\n\n'
	return response
}

fn start_scaling_provider_fixture(mut fixture ScalingProviderFixture) !(&http.Server, thread) {
	mut server := &http.Server{
		accept_timeout:       100 * time.millisecond
		handler:              fixture
		addr:                 '127.0.0.1:0'
		show_startup_message: false
		worker_num:           16
	}
	server_thread := spawn server.listen_and_serve()
	server.wait_till_running() or {
		server.stop()
		server_thread.wait()
		return error(err.msg())
	}
	return server, server_thread
}

struct ScalingHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut app ScalingHTTPServer) init_server(server &veb.Server) {
	app.server_ready <- server
}

@['/v1/sessions/:id/teamwork'; post]
pub fn (mut app ScalingHTTPServer) create_teamwork(mut ctx Context, id string) veb.Result {
	return app.app.create_session_teamwork(mut ctx, id)
}

@['/v1/sessions/:id/teamwork/:team_id'; get]
pub fn (mut app ScalingHTTPServer) get_teamwork(mut ctx Context, id string, team_id string) veb.Result {
	return app.app.get_session_teamwork(mut ctx, id, team_id)
}

@['/v1/sessions/:id/teamwork/:team_id/tasks/:task_id/hold'; post]
pub fn (mut app ScalingHTTPServer) hold_session_task(mut ctx Context, id string, team_id string, task_id string) veb.Result {
	return app.app.hold_session_teamwork_task(mut ctx, id, team_id, task_id)
}

@['/v1/sessions/:id/teamwork/:team_id/tasks/:task_id/release'; post]
pub fn (mut app ScalingHTTPServer) release_session_task(mut ctx Context, id string, team_id string, task_id string) veb.Result {
	return app.app.release_session_teamwork_task(mut ctx, id, team_id, task_id)
}

@['/api/v1/teamwork/runs/:id/tasks/:task_id/hold'; post]
pub fn (mut app ScalingHTTPServer) hold_run_task(mut ctx Context, id string, task_id string) veb.Result {
	return app.app.hold_teamwork_run_task(mut ctx, id, task_id)
}

@['/api/v1/teamwork/runs/:id/tasks/:task_id/release'; post]
pub fn (mut app ScalingHTTPServer) release_run_task(mut ctx Context, id string, task_id string) veb.Result {
	return app.app.release_teamwork_run_task(mut ctx, id, task_id)
}

fn run_scaling_http_server(mut srv ScalingHTTPServer) {
	veb.run_at[ScalingHTTPServer, Context](mut srv, host: '127.0.0.1', family: .ip, port: srv.port) or {
		panic(err)
	}
}

fn init_scaling_test_repo(root string) string {
	workspace := os.join_path(root, 'workspace')
	os.mkdir_all(workspace) or { panic(err) }
	_ = run_workspace_git_command(workspace, ['init', '-b', 'main']) or { panic(err) }
	_ = run_workspace_git_command(workspace, ['config', 'user.email', 'veasel@example.com']) or {
		panic(err)
	}
	_ = run_workspace_git_command(workspace, ['config', 'user.name', 'Veasel']) or { panic(err) }
	os.write_file(os.join_path(workspace, 'README.md'), '# README\ninitial\n') or { panic(err) }
	_ = run_workspace_git_command(workspace, ['add', 'README.md']) or { panic(err) }
	_ = run_workspace_git_command(workspace, ['commit', '-m', 'init']) or { panic(err) }
	return workspace
}

fn restore_env_var(key string, prev string, had_prev bool) {
	if had_prev {
		os.setenv(key, prev, true)
	} else {
		os.unsetenv(key)
	}
}

fn wait_for_scaling_snapshot(base_url string, header http.Header, pred fn (TeamworkRunSnapshot) bool) TeamworkRunSnapshot {
	deadline := time.sys_mono_now() + u64(20 * time.second)
	for time.sys_mono_now() < deadline {
		resp := http.fetch(url: base_url, header: header) or {
			time.sleep(25 * time.millisecond)
			continue
		}
		if resp.status_code == 200 {
			snap := json2.decode[TeamworkRunSnapshot](resp.body) or { panic(err) }
			if pred(snap) {
				return snap
			}
		}
		time.sleep(25 * time.millisecond)
	}
	panic('timed out waiting for teamwork snapshot at ${base_url}')
}

fn test_configurable_24_worker_cap_and_bounds_clamping() {
	prev_tw := os.getenv_opt('VEASEL_MAX_TEAMWORK_WORKERS')
	prev_sub := os.getenv_opt('VEASEL_MAX_SUBAGENTS_PER_PARENT')
	prev_tasks := os.getenv_opt('VEASEL_MAX_TEAMWORK_TASKS')
	defer {
		restore_env_var('VEASEL_MAX_TEAMWORK_WORKERS', prev_tw or { '' }, prev_tw != none)
		restore_env_var('VEASEL_MAX_SUBAGENTS_PER_PARENT', prev_sub or { '' }, prev_sub != none)
		restore_env_var('VEASEL_MAX_TEAMWORK_TASKS', prev_tasks or { '' }, prev_tasks != none)
	}
	os.unsetenv('VEASEL_MAX_TEAMWORK_WORKERS')
	os.unsetenv('VEASEL_MAX_SUBAGENTS_PER_PARENT')
	os.unsetenv('VEASEL_MAX_TEAMWORK_TASKS')

	// Safe defaults when unset.
	assert teamwork_max_concurrent_workers(0) == 3
	assert teamwork_max_concurrent_workers(-4) == 3
	assert teamwork_max_tasks_per_run(0) == 12
	assert subagent_max_active_per_parent() == 4

	// Explicit request scaling up to 24 and upper bounds clamping.
	assert teamwork_max_concurrent_workers(12) == 12
	assert teamwork_max_concurrent_workers(24) == 24
	assert teamwork_max_concurrent_workers(99) == 24
	assert teamwork_max_tasks_per_run(24) == 48

	// Env overrides and invalid/out-of-range handling.
	os.setenv('VEASEL_MAX_TEAMWORK_WORKERS', '24', true)
	assert teamwork_max_concurrent_workers(0) == 24
	os.setenv('VEASEL_MAX_TEAMWORK_WORKERS', '200', true)
	assert teamwork_max_concurrent_workers(0) == 24
	os.setenv('VEASEL_MAX_TEAMWORK_WORKERS', 'not-a-number', true)
	assert teamwork_max_concurrent_workers(0) == 3
	os.setenv('VEASEL_MAX_TEAMWORK_WORKERS', '-5', true)
	assert teamwork_max_concurrent_workers(0) == 3

	os.setenv('VEASEL_MAX_SUBAGENTS_PER_PARENT', '24', true)
	assert subagent_max_active_per_parent() == 24
	os.setenv('VEASEL_MAX_SUBAGENTS_PER_PARENT', '999', true)
	assert subagent_max_active_per_parent() == 24
	os.setenv('VEASEL_MAX_SUBAGENTS_PER_PARENT', '0', true)
	assert subagent_max_active_per_parent() == 4
}

fn test_configurable_subagent_ancestry_depth() {
	prev_depth := os.getenv_opt('VEASEL_MAX_SUBAGENT_DEPTH')
	defer {
		restore_env_var('VEASEL_MAX_SUBAGENT_DEPTH', prev_depth or { '' }, prev_depth != none)
	}
	os.unsetenv('VEASEL_MAX_SUBAGENT_DEPTH')
	assert subagent_max_depth() == 2

	os.setenv('VEASEL_MAX_SUBAGENT_DEPTH', '5', true)
	assert subagent_max_depth() == 5
	os.setenv('VEASEL_MAX_SUBAGENT_DEPTH', '99', true)
	assert subagent_max_depth() == max_subagent_depth_ceiling

	root := os.join_path(os.temp_dir(), 'veasel-depth-scaling-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_scaling_test_repo(root)
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	// Restore default depth 2 first: depth 3 must fail.
	os.unsetenv('VEASEL_MAX_SUBAGENT_DEPTH')
	s0 := store.create_session(SessionInput{ title: 'Root', directory: workspace }) or { panic(err) }
	op0 := uuid.new_v4().str()
	_ = store.create_session_operation(s0.id, op0) or { panic(err) }
	c1 := store.create_subagent_run(s0.id, op0, 'd1', 'explorer', 1, 'Depth 1', workspace) or {
		panic(err)
	}
	_ = store.create_session_operation(c1.child_session_id, c1.child_operation_id) or { panic(err) }
	c2 := store.create_subagent_run(c1.child_session_id, c1.child_operation_id, 'd2', 'explorer',
		2, 'Depth 2', workspace) or { panic(err) }
	_ = store.create_session_operation(c2.child_session_id, c2.child_operation_id) or { panic(err) }
	if _ := store.create_subagent_run(c2.child_session_id, c2.child_operation_id, 'd3-blocked',
		'explorer', 3, 'Depth 3 blocked', workspace) {
		assert false, 'depth 3 should fail when default depth limit is 2'
	}

	// Raise depth limit to 4 and verify depth 3 and depth 4 succeed while depth 5 fails.
	os.setenv('VEASEL_MAX_SUBAGENT_DEPTH', '4', true)
	c3 := store.create_subagent_run(c2.child_session_id, c2.child_operation_id, 'd3', 'explorer',
		3, 'Depth 3', workspace) or { panic(err) }
	_ = store.create_session_operation(c3.child_session_id, c3.child_operation_id) or { panic(err) }
	c4 := store.create_subagent_run(c3.child_session_id, c3.child_operation_id, 'd4', 'explorer',
		4, 'Depth 4', workspace) or { panic(err) }
	_ = store.create_session_operation(c4.child_session_id, c4.child_operation_id) or { panic(err) }
	if _ := store.create_subagent_run(c4.child_session_id, c4.child_operation_id, 'd5-blocked',
		'explorer', 5, 'Depth 5 blocked', workspace) {
		assert false, 'depth 5 should fail when VEASEL_MAX_SUBAGENT_DEPTH=4'
	}
}

fn test_teamwork_crash_recovery_requeues_stale_tasks_and_resumes_cleanly() {
	root := os.join_path(os.temp_dir(), 'veasel-tw-crash-recovery-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_scaling_test_repo(root)

	mut fixture := ScalingProviderFixture{
		plan_json:   '{"headline":"unused","tasks":[]}'
		worker_text: 'Recovered task completed cleanly.'
	}
	mut provider_server, provider_thread := start_scaling_provider_fixture(mut fixture) or {
		panic(err)
	}
	defer {
		provider_server.stop()
		provider_thread.wait()
	}

	db_path := os.join_path(root, 'data', 'veasel.sqlite3')
	mut store := open_store(db_path) or { panic(err) }
	session := store.create_session(SessionInput{ title: 'Crash Recovery', directory: workspace }) or {
		panic(err)
	}
	snap, _ := store.create_teamwork_run_with_options(session.id, 'req-crash-1', 'Recover interrupted DAG',
		true, 'ask', 'openai-compatible', 'scaling-fixture', 'parallel_specialists', 6, '') or {
		panic(err)
	}
	run_id := snap.run.id
	t1_id := uuid.new_v4().str()
	t2_id := uuid.new_v4().str()
	t3_id := uuid.new_v4().str()
	members := [
		TeamworkMember{
			id:       uuid.new_v4().str()
			team_id:  run_id
			name:     'explorer-1'
			role:     'explorer'
			agent_id: 'explorer'
			task_id:  t1_id
			status:   'completed'
			activity: 'Done'
			provider: 'openai-compatible'
			model:    'scaling-fixture'
		},
		TeamworkMember{
			id:       uuid.new_v4().str()
			team_id:  run_id
			name:     'explorer-2'
			role:     'explorer'
			agent_id: 'explorer'
			task_id:  t2_id
			status:   'working'
			activity: 'In flight before crash'
			provider: 'openai-compatible'
			model:    'scaling-fixture'
		},
		TeamworkMember{
			id:       uuid.new_v4().str()
			team_id:  run_id
			name:     'reviewer-1'
			role:     'reviewer'
			agent_id: 'reviewer'
			task_id:  t3_id
			status:   'queued'
			activity: 'Waiting on explorer-2'
			provider: 'openai-compatible'
			model:    'scaling-fixture'
		},
	]
	tasks := [
		TeamworkTask{
			id:              t1_id
			team_id:         run_id
			seq:             1
			title:           'Already completed sibling'
			description:     'Finished before crash'
			role:            'explorer'
			assigned_member: 'explorer-1'
			status:          'completed'
			note:            'Done before crash'
		},
		TeamworkTask{
			id:              t2_id
			team_id:         run_id
			seq:             2
			title:           'In-flight interrupted task'
			description:     'Was running at restart'
			role:            'explorer'
			assigned_member: 'explorer-2'
			status:          'running'
		},
		TeamworkTask{
			id:              t3_id
			team_id:         run_id
			seq:             3
			title:           'Downstream reviewer'
			description:     'Depends on t1 and t2'
			role:            'reviewer'
			assigned_member: 'reviewer-1'
			depends_on:      [t1_id, t2_id]
			status:          'queued'
		},
	]
	store.persist_teamwork_plan(run_id, session.id, 'Crash test plan', tasks, members) or {
		panic(err)
	}
	// Simulate an in-flight subagent + symbol lock left running when server stopped.
	parent_op := store.ensure_subagent_parent_operation(session.id) or { panic(err) }
	sub2 := store.create_subagent_run(session.id, parent_op, 'tw-${run_id}-2', 'explorer', 1,
		'Interrupted explorer-2', workspace) or { panic(err) }
	_ = store.begin_subagent_run(sub2.id) or { panic(err) }
	store.update_teamwork_task_state(run_id, session.id, t2_id, 'running', sub2.id, '', 'explorer-2') or {
		panic(err)
	}
	_ = store.acquire_symbol_intent_lock_in_root(workspace, SymbolLockAcquireInput{
		session_id:    session.id
		worker_id:     'explorer-2'
		path:          'README.md'
		symbol_name:   '*'
		lease_seconds: 300
	}) or { panic(err) }
	store.close() or { panic(err) }

	// Reopen store after simulated crash: taskful running teamwork_run stays resumable.
	mut reopened := open_store(db_path) or { panic(err) }
	defer { reopened.close() or {} }
	pre_snap := reopened.get_teamwork_snapshot(session.id, run_id) or { panic(err) }
	assert pre_snap.run.status == 'running'
	assert (reopened.get_subagent_run(sub2.id) or { panic(err) }).status == 'uncertain'

	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(reopened, plugin_dir)
	defer { app.close() }
	mut settings := app.model_settings
	settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'scaling-fixture'
		base_url: 'http://${provider_server.addr}/v1'
		api_key:  'fixture-only-key'
	}) or { panic(err) }

	recovered_count := recover_interrupted_teamwork_runs(mut app) or { panic(err) }
	assert recovered_count == 1

	// Wait for resumed orchestrator to complete task 2 (retried with -r1) and task 3.
	deadline := time.sys_mono_now() + u64(15 * time.second)
	mut done_snap := TeamworkRunSnapshot{}
	for time.sys_mono_now() < deadline {
		done_snap = reopened.get_teamwork_snapshot(session.id, run_id) or { panic(err) }
		if done_snap.run.status in ['completed', 'failed', 'cancelled'] {
			break
		}
		time.sleep(25 * time.millisecond)
	}
	assert done_snap.run.status == 'completed', 'expected completed after recovery, got ${done_snap.run.status}: ${done_snap.run.error}'
	assert done_snap.tasks[0].status == 'completed'
	assert done_snap.tasks[1].status == 'completed'
	assert done_snap.tasks[1].retry_count == 1
	assert done_snap.tasks[2].status == 'completed'
	assert done_snap.board.any(it.kind == 'system' && it.body.contains('[recovery]'))
	// Stale symbol lock was released during recovery.
	locks := reopened.list_symbol_intent_locks('', session.id, '') or { panic(err) }
	assert locks.len == 0
}

fn test_subtree_hold_and_release_pauses_downstream_while_siblings_run() {
	root := os.join_path(os.temp_dir(), 'veasel-tw-holds-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_scaling_test_repo(root)

	mut fixture := ScalingProviderFixture{
		delay_ms:    40
		plan_json:   '{"headline":"Subtree hold plan","tasks":[]}'
		worker_text: 'Task finished cleanly.'
	}
	mut provider_server, provider_thread := start_scaling_provider_fixture(mut fixture) or {
		panic(err)
	}
	defer {
		provider_server.stop()
		provider_thread.wait()
	}

	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }
	api_auth_state().configure('eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee', '',
		true)
	defer { api_auth_state().reset() }
	mut settings := app.model_settings
	settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'scaling-fixture'
		base_url: 'http://${provider_server.addr}/v1'
		api_key:  'fixture-only-key'
	}) or { panic(err) }

	session := store.create_session(SessionInput{ title: 'Subtree Holds', directory: workspace }) or {
		panic(err)
	}
	snap, _ := store.create_teamwork_run_with_options(session.id, 'req-hold-1', 'Hold subtree test',
		true, 'ask', 'openai-compatible', 'scaling-fixture', 'parallel_specialists', 6, '') or {
		panic(err)
	}
	run_id := snap.run.id
	sibling_id := uuid.new_v4().str()
	branch_root_id := uuid.new_v4().str()
	branch_child_id := uuid.new_v4().str()
	reviewer_id := uuid.new_v4().str()

	members := [
		TeamworkMember{
			id:       uuid.new_v4().str()
			team_id:  run_id
			name:     'explorer-1'
			role:     'explorer'
			agent_id: 'explorer'
			task_id:  sibling_id
			status:   'queued'
			provider: 'openai-compatible'
			model:    'scaling-fixture'
		},
		TeamworkMember{
			id:       uuid.new_v4().str()
			team_id:  run_id
			name:     'explorer-2'
			role:     'explorer'
			agent_id: 'explorer'
			task_id:  branch_root_id
			status:   'queued'
			provider: 'openai-compatible'
			model:    'scaling-fixture'
		},
		TeamworkMember{
			id:       uuid.new_v4().str()
			team_id:  run_id
			name:     'explorer-3'
			role:     'explorer'
			agent_id: 'explorer'
			task_id:  branch_child_id
			status:   'queued'
			provider: 'openai-compatible'
			model:    'scaling-fixture'
		},
		TeamworkMember{
			id:       uuid.new_v4().str()
			team_id:  run_id
			name:     'reviewer-1'
			role:     'reviewer'
			agent_id: 'reviewer'
			task_id:  reviewer_id
			status:   'queued'
			provider: 'openai-compatible'
			model:    'scaling-fixture'
		},
	]
	tasks := [
		TeamworkTask{
			id:              sibling_id
			team_id:         run_id
			seq:             1
			title:           'Independent sibling'
			description:     'Runs without waiting on held branch'
			role:            'explorer'
			assigned_member: 'explorer-1'
			status:          'queued'
		},
		TeamworkTask{
			id:              branch_root_id
			team_id:         run_id
			seq:             2
			title:           'Held branch root'
			description:     'Paused via subtree hold'
			role:            'explorer'
			assigned_member: 'explorer-2'
			status:          'queued'
		},
		TeamworkTask{
			id:              branch_child_id
			team_id:         run_id
			seq:             3
			title:           'Held downstream child'
			description:     'Depends on branch root'
			role:            'explorer'
			assigned_member: 'explorer-3'
			depends_on:      [branch_root_id]
			status:          'queued'
		},
		TeamworkTask{
			id:              reviewer_id
			team_id:         run_id
			seq:             4
			title:           'Final reviewer'
			description:     'Depends on sibling and held child'
			role:            'reviewer'
			assigned_member: 'reviewer-1'
			depends_on:      [sibling_id, branch_child_id]
			status:          'queued'
		},
	]
	store.persist_teamwork_plan(run_id, session.id, 'Hold DAG', tasks, members) or { panic(err) }

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut api_app := &ScalingHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	api_thread := spawn run_scaling_http_server(mut api_app)
	api_server := <-api_app.server_ready
	api_server.wait_till_running() or { panic(err) }
	defer {
		api_server.shutdown(timeout: 5 * time.second) or {}
		api_thread.wait()
	}
	base := 'http://127.0.0.1:${port}'
	mut hdr := http.new_header()
	hdr.set(.authorization, 'Bearer eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee')

	// Hold branch_root via /api/v1/teamwork/runs/:id/tasks/:task_id/hold.
	hold_resp := http.fetch(
		url:    '${base}/api/v1/teamwork/runs/${run_id}/tasks/${branch_root_id}/hold'
		method: .post
		header: hdr
		data:   '{"reason":"awaiting approval"}'
	) or { panic(err) }
	assert hold_resp.status_code == 200
	held_snap := json2.decode[TeamworkRunSnapshot](hold_resp.body) or { panic(err) }
	assert !held_snap.tasks[0].held
	assert held_snap.tasks[1].held && held_snap.tasks[1].hold_reason == 'awaiting approval'
	assert held_snap.tasks[2].held && held_snap.tasks[2].held_by_task_id == branch_root_id
	assert held_snap.tasks[3].held

	// Spawn orchestrator: independent sibling must complete while held subtree stays queued.
	app.spawn_teamwork_orchestrator(session, held_snap.run) or { panic(err) }
	mid_snap := wait_for_scaling_snapshot('${base}/v1/sessions/${session.id}/teamwork/${run_id}',
		hdr, fn (s TeamworkRunSnapshot) bool {
			return s.tasks[0].status == 'completed'
		})
	assert mid_snap.run.status == 'running'
	assert mid_snap.tasks[1].status == 'queued' && mid_snap.tasks[1].held
	assert mid_snap.tasks[2].status == 'queued' && mid_snap.tasks[2].held
	assert mid_snap.tasks[3].status == 'queued' && mid_snap.tasks[3].held

	// Release branch_root via /v1/sessions/:id/teamwork/:team_id/tasks/:task_id/release.
	rel_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork/${run_id}/tasks/${branch_root_id}/release'
		method: .post
		header: hdr
		data:   '{}'
	) or { panic(err) }
	assert rel_resp.status_code == 200
	done_snap := wait_for_scaling_snapshot('${base}/v1/sessions/${session.id}/teamwork/${run_id}',
		hdr, fn (s TeamworkRunSnapshot) bool {
			return s.run.status in ['completed', 'failed', 'cancelled']
		})
	assert done_snap.run.status == 'completed'
	assert done_snap.tasks.all(it.status == 'completed' && !it.held)
}

fn test_runner_node_selection_dispatch_and_refinery_enqueue() {
	nodes := [
		RunnerNode{
			id:                  'node-offline'
			org_id:              'org-1'
			name:                'offline-gpu'
			labels:              ['gpu', 'linux']
			status:              'offline'
			active_runs:         0
			max_concurrent_runs: 4
		},
		RunnerNode{
			id:                  'node-busy'
			org_id:              'org-1'
			name:                'full-gpu'
			labels:              ['gpu', 'linux']
			status:              'online'
			active_runs:         2
			max_concurrent_runs: 2
		},
		RunnerNode{
			id:                  'node-cpu'
			org_id:              'org-1'
			name:                'cpu-1'
			labels:              ['cpu', 'linux']
			status:              'online'
			active_runs:         0
			max_concurrent_runs: 8
		},
		RunnerNode{
			id:                  'node-gpu-1'
			org_id:              'org-1'
			name:                'gpu-1'
			labels:              ['gpu', 'linux']
			status:              'online'
			active_runs:         2
			max_concurrent_runs: 4
		},
		RunnerNode{
			id:                  'node-gpu-2'
			org_id:              'org-1'
			name:                'gpu-2'
			labels:              ['gpu', 'linux']
			status:              'online'
			active_runs:         0
			max_concurrent_runs: 6
		},
	]

	assert select_teamwork_runner_node(nodes, TeamworkTask{ runner_target: '' }) == none
	assert select_teamwork_runner_node(nodes, TeamworkTask{ runner_target: 'local' }) == none

	// 'auto' selects online node with highest available capacity (node-cpu has 8 free).
	auto_pick := select_teamwork_runner_node(nodes, TeamworkTask{ runner_target: 'auto' }) or {
		panic('expected auto runner node')
	}
	assert auto_pick.id == 'node-cpu'

	// Label selector matches 'gpu,linux' and prefers node-gpu-2 (6 free vs 2 free).
	gpu_pick := select_teamwork_runner_node(nodes, TeamworkTask{ runner_target: 'gpu,linux' }) or {
		panic('expected gpu runner node')
	}
	assert gpu_pick.id == 'node-gpu-2'

	// Exact ID selector picks node-gpu-1 directly.
	id_pick := select_teamwork_runner_node(nodes, TeamworkTask{ runner_target: 'node-gpu-1' }) or {
		panic('expected explicit id runner node')
	}
	assert id_pick.id == 'node-gpu-1'

	// Missing label returns none.
	assert select_teamwork_runner_node(nodes, TeamworkTask{ runner_target: 'tpu' }) == none

	// Store integration: enqueue lease, claim by node, complete with branch, verify refinery queue.
	root := os.join_path(os.temp_dir(), 'veasel-tw-runner-node-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_scaling_test_repo(root)
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	org, _, _ := store.create_organization('Runner Org', 'runner-org', 'token', '', '', true,
		'owner-1', 'owner@example.com', 'Owner') or { panic(err) }
	node, _ := store.register_runner_node(org.id, 'gpu-runner', 'gpu-host', 'linux', 'amd64',
		['gpu', 'linux'], ['git'], ['openai-compatible'], 4) or { panic(err) }
	session := store.create_session(SessionInput{ title: 'Remote DAG', directory: workspace }) or {
		panic(err)
	}
	snap, _ := store.create_teamwork_run_with_options(session.id, 'req-remote-1', 'Run on GPU node',
		true, 'ask', '', '', 'parallel_specialists', 24, 'gpu,linux') or { panic(err) }
	assert snap.run.max_concurrent_workers == 24
	assert snap.run.runner_target == 'gpu,linux'

	task_id := uuid.new_v4().str()
	task := TeamworkTask{
		id:              task_id
		team_id:         snap.run.id
		seq:             1
		title:           'Remote impl'
		description:     'Run GPU job'
		role:            'implementer'
		assigned_member: 'implementer-1'
		status:          'queued'
		runner_target:   'gpu,linux'
	}
	member := TeamworkMember{
		id:       uuid.new_v4().str()
		team_id:  snap.run.id
		name:     'implementer-1'
		role:     'implementer'
		agent_id: 'implementer'
		task_id:  task_id
		status:   'queued'
	}
	store.persist_teamwork_plan(snap.run.id, session.id, 'Remote plan', [task], [member]) or {
		panic(err)
	}

	listed_nodes := store.list_runner_nodes(org.id) or { panic(err) }
	selected := select_teamwork_runner_node(listed_nodes, task) or {
		panic('expected registered runner node')
	}
	assert selected.id == node.id

	lease := enqueue_teamwork_task_runner_lease(mut store, snap.run, task, selected, org.id,
		'Execute remote task') or { panic(err) }
	assert lease.task_type == 'teamwork_task'
	assert lease.node_id == node.id

	claimed, claimed_lease := store.claim_node_dispatch_lease(node.id, org.id) or { panic(err) }
	assert claimed
	assert claimed_lease.id == lease.id

	res_json := json2.encode(TeamworkNodeTaskResult{
		summary:       'Implemented kernel on remote GPU node'
		branch:        'veasel/teamwork/remote-impl-1'
		worktree_path: '/tmp/remote-wt-1'
		artifacts:     ['bench.json']
	})
	_ = store.complete_node_dispatch_lease(node.id, org.id, lease.id, 'completed', res_json, '') or {
		panic(err)
	}

	updated_task := (store.list_teamwork_tasks(snap.run.id) or { panic(err) })[0]
	assert updated_task.node_lease_id == lease.id
	done, status, note := reconcile_teamwork_node_lease(mut store, snap.run, updated_task) or {
		panic(err)
	}
	assert done
	assert status == 'completed'
	assert note.contains('veasel/teamwork/remote-impl-1')

	queue := store.list_refinery_queue(snap.run.id) or { panic(err) }
	assert queue.len == 1
	assert queue[0].branch == 'veasel/teamwork/remote-impl-1'
	assert queue[0].member_id == 'implementer-1'
}

fn test_teamwork_6_concurrent_workers_exceeds_legacy_cap_of_3() {
	prev_tw := os.getenv_opt('VEASEL_MAX_TEAMWORK_WORKERS')
	prev_sub := os.getenv_opt('VEASEL_MAX_SUBAGENTS_PER_PARENT')
	defer {
		restore_env_var('VEASEL_MAX_TEAMWORK_WORKERS', prev_tw or { '' }, prev_tw != none)
		restore_env_var('VEASEL_MAX_SUBAGENTS_PER_PARENT', prev_sub or { '' }, prev_sub != none)
	}
	os.unsetenv('VEASEL_MAX_SUBAGENTS_PER_PARENT')
	os.setenv('VEASEL_MAX_TEAMWORK_WORKERS', '24', true)

	root := os.join_path(os.temp_dir(), 'veasel-tw-concurrent-6-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_scaling_test_repo(root)

	mut fixture := ScalingProviderFixture{
		target_concurrent: 4
		plan_json:         '{"headline":"6 parallel explorers","tasks":[{"key":"e1","title":"E1","description":"Explore 1","role":"explorer","owned_paths":[],"depends_on":[]},{"key":"e2","title":"E2","description":"Explore 2","role":"explorer","owned_paths":[],"depends_on":[]},{"key":"e3","title":"E3","description":"Explore 3","role":"explorer","owned_paths":[],"depends_on":[]},{"key":"e4","title":"E4","description":"Explore 4","role":"explorer","owned_paths":[],"depends_on":[]},{"key":"e5","title":"E5","description":"Explore 5","role":"explorer","owned_paths":[],"depends_on":[]},{"key":"e6","title":"E6","description":"Explore 6","role":"explorer","owned_paths":[],"depends_on":[]}]}'
		worker_text:       'Explored.'
	}
	mut provider_server, provider_thread := start_scaling_provider_fixture(mut fixture) or {
		panic(err)
	}
	defer {
		provider_server.stop()
		provider_thread.wait()
	}

	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }
	mut settings := app.model_settings
	settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'scaling-fixture'
		base_url: 'http://${provider_server.addr}/v1'
		api_key:  'fixture-only-key'
	}) or { panic(err) }

	session := store.create_session(SessionInput{ title: '6-worker scaling', directory: workspace }) or {
		panic(err)
	}
	snap, _ := store.create_teamwork_run_with_options(session.id, 'req-scale-6', 'Explore 6 modules in parallel',
		true, 'ask', 'openai-compatible', 'scaling-fixture', 'parallel_specialists', 24, '') or {
		panic(err)
	}
	app.spawn_teamwork_orchestrator(session, snap.run) or { panic(err) }

	deadline := time.sys_mono_now() + u64(20 * time.second)
	mut done_snap := TeamworkRunSnapshot{}
	for time.sys_mono_now() < deadline {
		done_snap = store.get_teamwork_snapshot(session.id, snap.run.id) or { panic(err) }
		if done_snap.run.status in ['completed', 'failed', 'cancelled'] {
			break
		}
		time.sleep(25 * time.millisecond)
	}
	assert done_snap.run.status == 'completed'
	assert done_snap.tasks.len == 6
	assert done_snap.tasks.all(it.status == 'completed')
	fixture.mu.lock()
	peak := fixture.peak_concurrent
	fixture.mu.unlock()
	assert peak >= 4, 'expected > 3 concurrent workers, observed peak=${peak}'
}
