module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct ExecPolicySettingsHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut s ExecPolicySettingsHTTPServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

@['/v1/capabilities'; get]
pub fn (mut s ExecPolicySettingsHTTPServer) capabilities(mut ctx Context) veb.Result {
	return s.app.capabilities(mut ctx)
}

@['/v1/config/execution-policy'; get]
pub fn (mut s ExecPolicySettingsHTTPServer) get_execution_policy(mut ctx Context) veb.Result {
	return s.app.get_execution_policy_settings(mut ctx)
}

@['/v1/config/execution-policy'; post]
pub fn (mut s ExecPolicySettingsHTTPServer) update_execution_policy(mut ctx Context) veb.Result {
	return s.app.update_execution_policy_settings(mut ctx)
}

@['/v1/sessions/:id/teamwork'; post]
pub fn (mut s ExecPolicySettingsHTTPServer) create_teamwork(mut ctx Context, id string) veb.Result {
	return s.app.create_session_teamwork(mut ctx, id)
}

fn run_exec_policy_http_test_server(mut server ExecPolicySettingsHTTPServer) {
	veb.run_at[ExecPolicySettingsHTTPServer, Context](mut server,
		host:   '127.0.0.1'
		family: .ip
		port:   server.port
	) or { panic(err) }
}

fn test_execution_policy_settings_default_and_memory_store() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	assert store.execution_policy_settings_path() == ''

	mut state := new_execution_policy_settings_state('')
	initial := state.snapshot()
	assert !initial.allow_auto_edit
	assert !initial.allow_autonomous
	assert initial.default_policy == 'ask'

	updated := state.update(ExecutionPolicySettingsInput{
		allow_auto_edit: true
	}) or { panic(err) }
	assert updated.allow_auto_edit
	assert !updated.allow_autonomous
	assert updated.default_policy == 'ask'
}

fn test_execution_policy_settings_persist_reload_and_validation() {
	root := os.join_path(os.temp_dir(), 'veasel-exec-policy-${uuid.new_v4().str()}')
	os.mkdir_all(root, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	path := os.join_path(root, 'data', 'execution-policy.json')
	mut state := new_execution_policy_settings_state(path)
	state.update(ExecutionPolicySettingsInput{
		allow_auto_edit: true
		default_policy:  'auto-edit'
	}) or { panic(err) }
	assert os.is_file(path)
	$if !windows {
		assert (int(os.inode(path).bitmask()) & 0o777) == 0o600
	}

	// Partial update preserves existing allow_auto_edit and default_policy.
	state.update(ExecutionPolicySettingsInput{
		allow_autonomous: true
	}) or { panic(err) }
	snap := state.snapshot()
	assert snap.allow_auto_edit
	assert snap.allow_autonomous
	assert snap.default_policy == 'auto-edit'

	// Invalid default_policy is rejected without mutating state.
	mut rejected := false
	state.update(ExecutionPolicySettingsInput{
		default_policy: 'unsafe-mode'
	}) or {
		rejected = err.msg().contains('default_policy')
	}
	assert rejected
	assert state.snapshot().default_policy == 'auto-edit'

	// Reload from disk recovers persisted settings.
	mut reloaded := new_execution_policy_settings_state(path)
	reloaded_snap := reloaded.snapshot()
	assert reloaded_snap.allow_auto_edit
	assert reloaded_snap.allow_autonomous
	assert reloaded_snap.default_policy == 'auto-edit'
}

fn test_execution_policy_live_toggle_flips_forbidden_reason_and_http_routes() {
	prior_auto_edit := os.getenv_opt('VEASEL_ALLOW_AUTO_EDIT')
	prior_autonomous := os.getenv_opt('VEASEL_ALLOW_AUTONOMOUS_EXECUTION')
	os.unsetenv('VEASEL_ALLOW_AUTO_EDIT')
	os.unsetenv('VEASEL_ALLOW_AUTONOMOUS_EXECUTION')
	defer {
		if v := prior_auto_edit {
			os.setenv('VEASEL_ALLOW_AUTO_EDIT', v, true)
		}
		if v := prior_autonomous {
			os.setenv('VEASEL_ALLOW_AUTONOMOUS_EXECUTION', v, true)
		}
	}

	root := os.join_path(os.temp_dir(), 'veasel-exec-policy-http-${uuid.new_v4().str()}')
	data_dir := os.join_path(root, 'data')
	plugin_dir := os.join_path(root, 'plugins')
	workspace := os.join_path(root, 'ws')
	os.mkdir_all(data_dir, mode: 0o700) or { panic(err) }
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }
	os.mkdir_all(workspace, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(data_dir, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	token := 'cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc'
	api_auth_state().configure(token, '', true)
	defer { api_auth_state().reset() }

	session := store.create_session(SessionInput{
		title:     'Exec Policy Live Toggle'
		directory: workspace
	}) or { panic(err) }

	// Initially auto-edit and sandbox-auto are forbidden.
	assert !app.auto_edit_allowed()
	assert !app.autonomous_allowed()
	auto_reason := app.execution_policy_forbidden_reason(ExecutionPolicyTurn{ mode: .auto_edit }) or { '' }
	assert auto_reason.contains('Settings → Execution Policy')
	assert auto_reason.contains('VEASEL_ALLOW_AUTO_EDIT=1')
	sandbox_reason := app.execution_policy_forbidden_reason(ExecutionPolicyTurn{ mode: .sandbox_auto }) or {
		''
	}
	assert sandbox_reason.contains('Sandbox-auto / autonomous tool execution is disabled')
	assert sandbox_reason.contains('VEASEL_ALLOW_AUTONOMOUS_EXECUTION=1')

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }

	mut server_app := &ExecPolicySettingsHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_exec_policy_http_test_server(mut server_app)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	base := 'http://127.0.0.1:${port}'
	mut headers := http.new_header()
	headers.add(.authorization, 'Bearer ${token}')
	headers.add(.content_type, 'application/json')

	// GET initial settings.
	get_resp := http.fetch(url: '${base}/v1/config/execution-policy', header: headers) or { panic(err) }
	assert get_resp.status_code == 200
	initial_view := json2.decode[ExecutionPolicySettingsView](get_resp.body) or { panic(err) }
	assert !initial_view.allow_auto_edit
	assert !initial_view.allow_autonomous
	assert initial_view.default_policy == 'ask'
	assert !initial_view.effective_allow_auto_edit
	assert !initial_view.effective_allow_autonomous
	assert !initial_view.env_allow_auto_edit
	assert !initial_view.env_allow_autonomous

	// Teamwork with auto-edit returns 403 before enabling.
	forbidden_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork'
		method: .post
		header: headers
		data:   '{"prompt":"Do work","execution_policy":"auto-edit"}'
	) or { panic(err) }
	assert forbidden_resp.status_code == 403

	// Invalid default_policy via HTTP returns 400.
	bad_resp := http.fetch(
		url:    '${base}/v1/config/execution-policy'
		method: .post
		header: headers
		data:   '{"default_policy":"bogus"}'
	) or { panic(err) }
	assert bad_resp.status_code == 400

	// Enable allow_auto_edit live via POST without restart.
	enable_resp := http.fetch(
		url:    '${base}/v1/config/execution-policy'
		method: .post
		header: headers
		data:   '{"allow_auto_edit":true}'
	) or { panic(err) }
	assert enable_resp.status_code == 200
	enabled_view := json2.decode[ExecutionPolicySettingsView](enable_resp.body) or { panic(err) }
	assert enabled_view.allow_auto_edit
	assert enabled_view.effective_allow_auto_edit
	assert !enabled_view.effective_allow_autonomous
	assert enabled_view.default_policy == 'ask'

	// Forbidden reason flipped to none immediately.
	assert app.auto_edit_allowed()
	assert app.execution_policy_forbidden_reason(ExecutionPolicyTurn{ mode: .auto_edit }) == none
	assert app.execution_policy_forbidden_reason(ExecutionPolicyTurn{ mode: .sandbox_auto }) != none

	// Capabilities reflect live change immediately.
	caps_resp := http.fetch(url: '${base}/v1/capabilities', header: headers) or { panic(err) }
	assert caps_resp.status_code == 200
	caps := json2.decode[Capabilities](caps_resp.body) or { panic(err) }
	assert 'agent.execution_policy.auto_edit' in caps.features
	assert 'agent.execution_policy.sandbox_auto' !in caps.features

	// Teamwork with auto-edit passes the policy gate now (503 only because no model is configured).
	teamwork_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork'
		method: .post
		header: headers
		data:   '{"prompt":"Do work","execution_policy":"auto-edit"}'
	) or { panic(err) }
	assert teamwork_resp.status_code != 403
	assert teamwork_resp.status_code == 503

	// Enable autonomous live via POST; implies auto-edit and enables sandbox_auto.
	auto_resp := http.fetch(
		url:    '${base}/v1/config/execution-policy'
		method: .post
		header: headers
		data:   '{"allow_auto_edit":false,"allow_autonomous":true,"default_policy":"sandbox-auto"}'
	) or { panic(err) }
	assert auto_resp.status_code == 200
	auto_view := json2.decode[ExecutionPolicySettingsView](auto_resp.body) or { panic(err) }
	assert !auto_view.allow_auto_edit
	assert auto_view.allow_autonomous
	assert auto_view.default_policy == 'sandbox-auto'
	assert auto_view.effective_allow_auto_edit
	assert auto_view.effective_allow_autonomous
	assert app.execution_policy_forbidden_reason(ExecutionPolicyTurn{ mode: .auto_edit }) == none
	assert app.execution_policy_forbidden_reason(ExecutionPolicyTurn{ mode: .sandbox_auto }) == none
}
