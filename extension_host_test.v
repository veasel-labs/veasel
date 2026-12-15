module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct ExthostHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut app ExthostHTTPServer) init_server(server &veb.Server) {
	app.server_ready <- server
}

@['/v1/capabilities'; get]
pub fn (mut app ExthostHTTPServer) capabilities(mut ctx Context) veb.Result {
	return app.app.capabilities(mut ctx)
}

@['/v1/extensions'; get]
pub fn (mut app ExthostHTTPServer) list_extensions(mut ctx Context) veb.Result {
	return app.app.list_extensions(mut ctx)
}

@['/v1/extensions/host'; get]
pub fn (mut app ExthostHTTPServer) get_extension_host(mut ctx Context) veb.Result {
	return app.app.get_extension_host(mut ctx)
}

@['/v1/extensions/activate'; post]
pub fn (mut app ExthostHTTPServer) activate_extension_host(mut ctx Context) veb.Result {
	return app.app.activate_extension_host(mut ctx)
}

@['/v1/extensions/commands/execute'; post]
pub fn (mut app ExthostHTTPServer) execute_extension_command(mut ctx Context) veb.Result {
	return app.app.execute_extension_command(mut ctx)
}

@['/v1/extensions/host/restart'; post]
pub fn (mut app ExthostHTTPServer) restart_extension_host(mut ctx Context) veb.Result {
	return app.app.restart_extension_host(mut ctx)
}

@['/v1/extensions/host/stop'; post]
pub fn (mut app ExthostHTTPServer) stop_extension_host(mut ctx Context) veb.Result {
	return app.app.stop_extension_host(mut ctx)
}

@['/v1/editor/open'; post]
pub fn (mut app ExthostHTTPServer) editor_open(mut ctx Context) veb.Result {
	return app.app.editor_open(mut ctx)
}

@['/v1/editor/edit'; post]
pub fn (mut app ExthostHTTPServer) editor_edit(mut ctx Context) veb.Result {
	return app.app.editor_edit(mut ctx)
}

@['/v1/editor/undo'; post]
pub fn (mut app ExthostHTTPServer) editor_undo(mut ctx Context) veb.Result {
	return app.app.editor_undo(mut ctx)
}

@['/v1/editor/redo'; post]
pub fn (mut app ExthostHTTPServer) editor_redo(mut ctx Context) veb.Result {
	return app.app.editor_redo(mut ctx)
}

@['/v1/lsp/diagnostics'; get]
pub fn (mut app ExthostHTTPServer) get_lsp_diagnostics(mut ctx Context) veb.Result {
	return app.app.get_lsp_diagnostics(mut ctx)
}

fn start_exthost_http_server(app &App) !(&veb.Server, thread, int) {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0')!
	port := listener.addr()!.port()!
	listener.close()!

	ready := chan &veb.Server{cap: 1}
	mut server_app := &ExthostHTTPServer{
		app:          unsafe { app }
		port:         port
		server_ready: ready
	}
	server_thread := spawn fn (mut s ExthostHTTPServer, p int) {
		veb.run_at[ExthostHTTPServer, Context](mut s, host: '127.0.0.1', family: .ip, port: p) or {
			panic(err)
		}
	}(mut server_app, port)
	server := <-ready
	server.wait_till_running()!
	return server, server_thread, port
}

fn exthost_test_fixture_root() string {
	return os.join_path(os.dir(os.real_path(@FILE)), 'testdata', 'extensions')
}

fn exthost_test_bootstrap_path() string {
	return os.join_path(os.dir(os.real_path(@FILE)), 'extensions', 'exthost-bootstrap.mjs')
}

fn test_exthost_runtime_discovery_and_secret_stripping() {
	assert parse_exthost_runtime_mode('') or { panic(err) } == .auto
	assert parse_exthost_runtime_mode('auto') or { panic(err) } == .auto
	assert parse_exthost_runtime_mode('BUN') or { panic(err) } == .bun
	assert parse_exthost_runtime_mode('node') or { panic(err) } == .node
	mut bad_mode := false
	parse_exthost_runtime_mode('deno') or { bad_mode = true }
	assert bad_mode

	// Node must be discoverable on CI and local dev machines.
	rt_kind, rt_path := discover_exthost_runtime(.node, '', '') or { panic(err) }
	assert rt_kind == 'node'
	assert rt_path.len > 0

	// Missing explicit bun path fails closed.
	mut missing_bun := false
	discover_exthost_runtime(.bun, '/nonexistent/veasel-missing-bun', '') or { missing_bun = true }
	assert missing_bun

	// Secret stripping removes Veasel and provider keys while keeping safe vars.
	raw := {
		'PATH':                    '/usr/bin:/bin'
		'HOME':                    '/home/tester'
		'VEASEL_EXTHOST_SAFE_VAR': 'safe-value'
		'VEASEL_API_TOKEN':        'veasel-secret'
		'VEASEL_PROXY_TOKEN':      'proxy-secret'
		'VEASEL_MODEL_API_KEY':    'model-secret'
		'MODEL_API_KEY':           'meta-secret'
		'ANTHROPIC_API_KEY':       'sk-ant-secret'
		'OPENAI_API_KEY':          'sk-openai-secret'
		'GEMINI_API_KEY':          'gem-secret'
		'GOOGLE_API_KEY':          'google-secret'
		'META_API_KEY':            'meta-secret'
		'OPENROUTER_API_KEY':      'or-secret'
		'AWS_SECRET_ACCESS_KEY':   'aws-secret'
		'GITHUB_TOKEN':            'ghp-secret'
	}
	sanitized := exthost_sanitized_environment(raw)
	assert sanitized['PATH'] == '/usr/bin:/bin'
	assert sanitized['HOME'] == '/home/tester'
	assert sanitized['VEASEL_EXTHOST_SAFE_VAR'] == 'safe-value'
	for secret_key in ['VEASEL_API_TOKEN', 'VEASEL_PROXY_TOKEN', 'VEASEL_MODEL_API_KEY', 'MODEL_API_KEY',
		'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'META_API_KEY',
		'OPENROUTER_API_KEY', 'AWS_SECRET_ACCESS_KEY', 'GITHUB_TOKEN'] {
		assert secret_key !in sanitized, '${secret_key} leaked into sanitized environment'
	}
}

fn test_utf16_utf8_coordinate_conversion_surrogate_pairs() {
	text := 'const 🚀 = "hi";\nline2'
	// 'const ' is 6 bytes / 6 UTF-16 units; '🚀' is 4 bytes / 2 UTF-16 units.
	u16_pt := utf8_point_to_utf16_point(text, 0, 10) or { panic(err) }
	assert u16_pt.line == 0
	assert u16_pt.col == 8

	u8_pt := utf16_point_to_utf8_point(text, 0, 8) or { panic(err) }
	assert u8_pt.line == 0
	assert u8_pt.byte_col == 10

	assert utf16_line_col_to_utf8_byte_col('a🚀b', 3) == 5
	assert utf8_line_byte_col_to_utf16_col('a🚀b', 5) == 3
}

fn test_exthost_node_lifecycle_activation_commands_diagnostics_and_env_isolation() {
	tmp := os.join_path(os.temp_dir(), 'veasel-exthost-node-${uuid.new_v4().str()}')
	data_dir := os.join_path(tmp, 'data')
	plugin_dir := os.join_path(tmp, 'plugins')
	ws_dir := os.join_path(tmp, 'workspace')
	os.mkdir_all(data_dir) or { panic(err) }
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(ws_dir) or { panic(err) }
	defer {
		os.rmdir_all(tmp) or {}
	}

	ts_file := os.join_path(ws_dir, 'sample.ts')
	os.write_file(ts_file, 'const 🚀 = "SMOKE_WARN";\n') or { panic(err) }

	// Populate secrets in parent env to prove child extension host never inherits them.
	secret_keys := {
		'VEASEL_API_TOKEN':        'test-veasel-api-token-0123456789abcdef0123456789abcdef'
		'ANTHROPIC_API_KEY':       'sk-ant-smoke-secret'
		'OPENAI_API_KEY':          'sk-openai-smoke-secret'
		'GEMINI_API_KEY':          'gem-smoke-secret'
		'META_API_KEY':            'meta-smoke-secret'
		'OPENROUTER_API_KEY':      'or-smoke-secret'
		'VEASEL_EXTHOST_SAFE_VAR': 'preserved-safe-value'
	}
	mut saved_env := map[string]?string{}
	for k, v in secret_keys {
		saved_env[k] = os.getenv_opt(k)
		os.setenv(k, v, true)
	}
	defer {
		for k, prev in saved_env {
			if val := prev {
				os.setenv(k, val, true)
			} else {
				os.unsetenv(k)
			}
		}
	}

	editor_mgr := new_editor_session_manager()
	mut mgr := new_extension_host_manager_with_config(data_dir, plugin_dir, editor_mgr,
		ExtensionHostConfig{
			runtime_mode:    .node
			bootstrap_path:  exthost_test_bootstrap_path()
			extension_roots: [
				ExtensionScanRoot{
					path:   exthost_test_fixture_root()
					source: 'veasel'
				},
			]
		})
	defer {
		mgr.close()
	}

	initial_status := mgr.status()
	assert initial_status.available
	assert initial_status.runtime == 'node'
	assert initial_status.state == 'stopped'
	assert initial_status.loaded_count == 1

	// 1. Activate by event (and verify deduplication on repeat call).
	act1 := mgr.activate_by_event('onLanguage:typescript', ws_dir) or { panic(err) }
	assert act1.runtime == 'node'
	assert act1.state == 'running'
	assert !act1.deduplicated
	assert 'veasel.veasel-smoke-ext' in act1.activated
	assert 'veasel.veasel-smoke-ext' in act1.activated_ids

	running_status := mgr.status()
	assert running_status.state == 'running'
	assert running_status.pid > 0
	$if !windows {
		assert running_status.socket_path.len > 0
		assert os.exists(running_status.socket_path)
		assert (os.stat(running_status.socket_path) or { panic(err) }.mode & 0o777) == 0o600
	}

	act2 := mgr.activate_by_event('onLanguage:typescript', ws_dir) or { panic(err) }
	assert act2.deduplicated

	// 2. Execute contributed command and verify bidirectional RPC.
	ping_res := mgr.execute_command('veasel.smoke.ping', '["hello", 42]', ws_dir) or {
		panic(err)
	}
	assert ping_res.executed
	assert ping_res.runtime == 'node'
	ping_obj := json2.decode[map[string]json2.Any](ping_res.result_json) or { panic(err) }
	assert json_any_to_bool(ping_obj['pong'] or { json2.Any(false) })
	assert json_any_to_int(ping_obj['activationCount'] or { json2.Any(0) }) == 1
	assert json_any_to_int(ping_obj['workspaceCount'] or { json2.Any(0) }) == 1

	// 3. Verify child environment stripped all secret API keys/tokens.
	env_res := mgr.execute_command('veasel.smoke.checkEnv', '[]', ws_dir) or { panic(err) }
	env_obj := json2.decode[map[string]json2.Any](env_res.result_json) or { panic(err) }
	assert !json_any_to_bool(env_obj['hasVeaselToken'] or { json2.Any(true) })
	assert !json_any_to_bool(env_obj['hasAnthropic'] or { json2.Any(true) })
	assert !json_any_to_bool(env_obj['hasOpenAI'] or { json2.Any(true) })
	assert !json_any_to_bool(env_obj['hasGemini'] or { json2.Any(true) })
	assert !json_any_to_bool(env_obj['hasMeta'] or { json2.Any(true) })
	assert !json_any_to_bool(env_obj['hasOpenRouter'] or { json2.Any(true) })
	assert json_any_to_string(env_obj['safeVar'] or { json2.Any('') }) == 'preserved-safe-value'

	// 4. Document sync + MainThreadDiagnostics push + UTF-16 -> UTF-8 column conversion.
	ts_content := 'const 🚀 = "SMOKE_WARN";\n'
	mgr.notify_document_opened(ws_dir, ts_file, ts_content, 1)
	// Wait briefly for extension to push MainThreadDiagnostics.$changeMany.
	mut diags := []LSPDiagnosticItem{}
	for _ in 0 .. 40 {
		diags = mgr.diagnostics_for_workspace(ws_dir, 'sample.ts')
		if diags.len > 0 {
			break
		}
		time.sleep(25 * time.millisecond)
	}
	assert diags.len == 1
	assert diags[0].path == 'sample.ts'
	assert diags[0].line == 1
	// 'const 🚀 = "' = 6 + 4 + 4 = 14 UTF-8 bytes (vs 12 UTF-16 units) -> 1-based col = 15.
	assert diags[0].col == 15
	assert diags[0].severity == 'warning'
	assert diags[0].code == 'SMOKE001'

	// Editing out the marker clears diagnostics.
	mgr.notify_document_changed(ts_file, 'const clean = true;\n', 2, true)
	for _ in 0 .. 40 {
		diags = mgr.diagnostics_for_workspace(ws_dir, 'sample.ts')
		if diags.len == 0 {
			break
		}
		time.sleep(25 * time.millisecond)
	}
	assert diags.len == 0

	// 5. Cancellation of in-flight cancellable RPC request.
	cancel_ch := chan bool{cap: 1}
	spawn fn (ch chan bool) {
		time.sleep(60 * time.millisecond)
		ch <- true
	}(cancel_ch)
	started_cancel := time.now()
	mut got_cancelled := false
	cancel_res := mgr.execute_command_cancellable('veasel.smoke.slowCancellable', '[5000]',
		ws_dir, cancel_ch) or {
		got_cancelled = err.msg().contains('cancelled')
		ExtensionCommandResult{}
	}
	elapsed := time.since(started_cancel)
	assert elapsed < 2 * time.second
	if !got_cancelled {
		cancel_obj := json2.decode[map[string]json2.Any](cancel_res.result_json) or { panic(err) }
		assert json_any_to_bool(cancel_obj['cancelled'] or { json2.Any(false) })
	}

	// 6. Clean teardown removes socket file and resets state.
	sock_before_stop := running_status.socket_path
	mgr.stop()
	stopped_status := mgr.status()
	assert stopped_status.state == 'stopped'
	assert stopped_status.pid == 0
	if sock_before_stop.len > 0 {
		assert !os.exists(sock_before_stop)
	}
}

fn test_exthost_bun_runtime_when_installed() {
	_ := exthost_resolve_bun_executable('') or {
		// CI v-extra-tests installs node without bun; skip bun-specific leg cleanly.
		return
	}
	tmp := os.join_path(os.temp_dir(), 'veasel-exthost-bun-${uuid.new_v4().str()}')
	data_dir := os.join_path(tmp, 'data')
	plugin_dir := os.join_path(tmp, 'plugins')
	ws_dir := os.join_path(tmp, 'workspace')
	os.mkdir_all(data_dir) or { panic(err) }
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(ws_dir) or { panic(err) }
	defer {
		os.rmdir_all(tmp) or {}
	}

	editor_mgr := new_editor_session_manager()
	mut mgr := new_extension_host_manager_with_config(data_dir, plugin_dir, editor_mgr,
		ExtensionHostConfig{
			runtime_mode:    .bun
			bootstrap_path:  exthost_test_bootstrap_path()
			extension_roots: [
				ExtensionScanRoot{
					path:   exthost_test_fixture_root()
					source: 'veasel'
				},
			]
		})
	defer {
		mgr.close()
	}

	act := mgr.activate_by_event('onLanguage:typescript', ws_dir) or { panic(err) }
	assert act.runtime == 'bun'
	assert act.state == 'running'
	assert 'veasel.veasel-smoke-ext' in act.activated_ids

	ping := mgr.execute_command('veasel.smoke.ping', '["bun-ok"]', ws_dir) or { panic(err) }
	assert ping.runtime == 'bun'
	assert ping.result_json.contains('"bun-ok"')
	mgr.stop()
}

fn test_exthost_http_api_and_editor_open_integration() {
	prior_ext_dir := os.getenv_opt('VEASEL_EXTENSIONS_DIR')
	prior_rt := os.getenv_opt('VEASEL_EXTHOST_RUNTIME')
	prior_token := os.getenv_opt(api_token_env)
	os.setenv('VEASEL_EXTENSIONS_DIR', exthost_test_fixture_root(), true)
	os.setenv('VEASEL_EXTHOST_RUNTIME', 'node', true)
	os.unsetenv(api_token_env)
	defer {
		if v := prior_ext_dir {
			os.setenv('VEASEL_EXTENSIONS_DIR', v, true)
		} else {
			os.unsetenv('VEASEL_EXTENSIONS_DIR')
		}
		if v := prior_rt {
			os.setenv('VEASEL_EXTHOST_RUNTIME', v, true)
		} else {
			os.unsetenv('VEASEL_EXTHOST_RUNTIME')
		}
		if v := prior_token {
			os.setenv(api_token_env, v, true)
		} else {
			os.unsetenv(api_token_env)
		}
	}

	tmp := os.join_path(os.temp_dir(), 'veasel-exthost-http-${uuid.new_v4().str()}')
	data_dir := os.join_path(tmp, 'data')
	plugin_dir := os.join_path(data_dir, 'plugins')
	ws_dir := os.join_path(tmp, 'workspace')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(ws_dir) or { panic(err) }
	defer {
		os.rmdir_all(tmp) or {}
	}
	os.write_file(os.join_path(ws_dir, 'index.ts'), 'export const x = "SMOKE_WARN";\n') or {
		panic(err)
	}

	init_api_auth(data_dir) or { panic(err) }
	mut auth := api_auth_state()
	defer {
		auth.reset()
	}
	token := read_token_file(api_token_path(data_dir)) or { panic(err) }

	mut store := open_store(os.join_path(data_dir, 'veasel.sqlite3')) or { panic(err) }
	defer {
		store.close() or {}
	}
	session := store.create_session(SessionInput{
		title:     'exthost-http'
		directory: ws_dir
	}) or { panic(err) }

	mut app := new_app(store, plugin_dir)
	defer {
		app.close()
	}
	mut exthost := app.extension_host
	exthost.config.bootstrap_path = exthost_test_bootstrap_path()

	server, server_thread, port := start_exthost_http_server(app) or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	mut hdr := http.new_header()
	hdr.set(.authorization, 'Bearer ${token}')
	hdr.set(.content_type, 'application/json')

	// Capabilities advertise extensions.host.
	caps_resp := http.fetch(url: 'http://127.0.0.1:${port}/v1/capabilities', header: hdr) or {
		panic(err)
	}
	assert caps_resp.status_code == 200
	assert caps_resp.body.contains('"extensions.host"')

	// Opening a .ts file via /v1/editor/open automatically activates onLanguage:typescript.
	open_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/editor/open'
		method: .post
		header: hdr
		data:   json2.encode(EditorOpenInput{
			session_id: session.id
			path:       'index.ts'
		})
	) or { panic(err) }
	assert open_resp.status_code == 200, open_resp.body

	host_resp := http.fetch(url: 'http://127.0.0.1:${port}/v1/extensions/host', header: hdr) or {
		panic(err)
	}
	assert host_resp.status_code == 200
	host_status := json2.decode[ExtensionHostStatus](host_resp.body) or { panic(err) }
	assert host_status.state == 'running'
	assert host_status.runtime == 'node'
	assert 'veasel.veasel-smoke-ext' in host_status.activated_ids

	// GET /v1/extensions enriches catalog with host_status & activated_ids.
	list_resp := http.fetch(url: 'http://127.0.0.1:${port}/v1/extensions', header: hdr) or {
		panic(err)
	}
	assert list_resp.status_code == 200
	assert list_resp.body.contains('"host_status"')
	assert list_resp.body.contains('"veasel.veasel-smoke-ext"')

	// Execute command via HTTP API.
	cmd_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/extensions/commands/execute'
		method: .post
		header: hdr
		data:   '{"command":"veasel.smoke.ping","args":["via-http"],"session_id":"${session.id}"}'
	) or { panic(err) }
	assert cmd_resp.status_code == 200, cmd_resp.body
	cmd_decoded := json2.decode[ExtensionCommandResult](cmd_resp.body) or { panic(err) }
	assert cmd_decoded.executed
	assert cmd_decoded.result_json.contains('"args":["via-http"]')

	// Multi-arg command execution forwards flat arguments (not nested arrays).
	push_diag_target := os.join_path(ws_dir, 'push_diag.ts')
	os.write_file(push_diag_target, 'export const clean = 1;\n') or { panic(err) }
	push_payload := json2.encode(map[string]json2.Any{
		'command':    json2.Any('veasel.smoke.pushDiag')
		'session_id': json2.Any(session.id)
		'args':       json2.Any([
			json2.Any(push_diag_target),
			json2.Any(0),
			json2.Any(2),
			json2.Any(7),
			json2.Any('multi-arg-diag'),
		])
	})
	push_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/extensions/commands/execute'
		method: .post
		header: hdr
		data:   push_payload
	) or { panic(err) }
	assert push_resp.status_code == 200, push_resp.body
	push_decoded := json2.decode[ExtensionCommandResult](push_resp.body) or { panic(err) }
	assert push_decoded.executed
	assert push_decoded.result_json.contains('"pushed":true')

	mut found_push_diag := false
	for _ in 0 .. 40 {
		diag_resp := http.fetch(
			url:    'http://127.0.0.1:${port}/v1/lsp/diagnostics?session_id=${session.id}&path=push_diag.ts'
			header: hdr
		) or { panic(err) }
		assert diag_resp.status_code == 200
		if diag_resp.body.contains('SMOKE_CMD') && diag_resp.body.contains('multi-arg-diag') {
			found_push_diag = true
			break
		}
		time.sleep(25 * time.millisecond)
	}
	assert found_push_diag

	// Diagnostics pushed by extension surface on /v1/lsp/diagnostics.
	mut found_diag := false
	for _ in 0 .. 40 {
		diag_resp := http.fetch(
			url:    'http://127.0.0.1:${port}/v1/lsp/diagnostics?session_id=${session.id}&path=index.ts'
			header: hdr
		) or { panic(err) }
		assert diag_resp.status_code == 200
		if diag_resp.body.contains('SMOKE001') {
			found_diag = true
			break
		}
		time.sleep(25 * time.millisecond)
	}
	assert found_diag

	// Full-buffer (>2000 lines) edit, undo, and redo sync to extension host.
	mut long_lines := []string{cap: 2050}
	for i in 0 .. 2050 {
		long_lines << 'const line_${i} = ${i};'
	}
	long_initial := long_lines.join('\n') + '\n'
	os.write_file(os.join_path(ws_dir, 'long_doc.ts'), long_initial) or { panic(err) }
	long_open_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/editor/open'
		method: .post
		header: hdr
		data:   json2.encode(EditorOpenInput{
			session_id: session.id
			path:       'long_doc.ts'
		})
	) or { panic(err) }
	assert long_open_resp.status_code == 200, long_open_resp.body
	long_snap := json2.decode[EditorBufferSnapshot](long_open_resp.body) or { panic(err) }

	// Append SMOKE_WARN past line 2000 so truncated viewport sync would miss it.
	append_offset := long_initial.len
	edit_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/editor/edit'
		method: .post
		header: hdr
		data:   json2.encode(EditorEditInput{
			buffer_id:        long_snap.buffer_id
			expected_version: long_snap.version
			edits:            [
				TextEdit{
					start_byte: append_offset
					end_byte:   append_offset
					new_text:   'const tail = "SMOKE_WARN";\n'
				},
			]
		})
	) or { panic(err) }
	assert edit_resp.status_code == 200, edit_resp.body

	mut found_long_diag := false
	for _ in 0 .. 40 {
		diag_resp := http.fetch(
			url:    'http://127.0.0.1:${port}/v1/lsp/diagnostics?session_id=${session.id}&path=long_doc.ts'
			header: hdr
		) or { panic(err) }
		assert diag_resp.status_code == 200
		if diag_resp.body.contains('SMOKE001') {
			found_long_diag = true
			break
		}
		time.sleep(25 * time.millisecond)
	}
	assert found_long_diag

	// Undo clears the diagnostic via notify_document_changed.
	undo_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/editor/undo'
		method: .post
		header: hdr
		data:   json2.encode(EditorBufferIDInput{
			buffer_id: long_snap.buffer_id
		})
	) or { panic(err) }
	assert undo_resp.status_code == 200, undo_resp.body
	mut cleared_after_undo := false
	for _ in 0 .. 40 {
		diag_resp := http.fetch(
			url:    'http://127.0.0.1:${port}/v1/lsp/diagnostics?session_id=${session.id}&path=long_doc.ts'
			header: hdr
		) or { panic(err) }
		assert diag_resp.status_code == 200
		if !diag_resp.body.contains('SMOKE001') {
			cleared_after_undo = true
			break
		}
		time.sleep(25 * time.millisecond)
	}
	assert cleared_after_undo

	// Redo restores the diagnostic via notify_document_changed.
	redo_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/editor/redo'
		method: .post
		header: hdr
		data:   json2.encode(EditorBufferIDInput{
			buffer_id: long_snap.buffer_id
		})
	) or { panic(err) }
	assert redo_resp.status_code == 200, redo_resp.body
	mut restored_after_redo := false
	for _ in 0 .. 40 {
		diag_resp := http.fetch(
			url:    'http://127.0.0.1:${port}/v1/lsp/diagnostics?session_id=${session.id}&path=long_doc.ts'
			header: hdr
		) or { panic(err) }
		assert diag_resp.status_code == 200
		if diag_resp.body.contains('SMOKE001') {
			restored_after_redo = true
			break
		}
		time.sleep(25 * time.millisecond)
	}
	assert restored_after_redo

	// Restart & Stop endpoints work cleanly.
	restart_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/extensions/host/restart'
		method: .post
		header: hdr
		data:   '{"session_id":"${session.id}"}'
	) or { panic(err) }
	assert restart_resp.status_code == 200
	assert restart_resp.body.contains('"running"')

	stop_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/extensions/host/stop'
		method: .post
		header: hdr
		data:   '{}'
	) or { panic(err) }
	assert stop_resp.status_code == 200
	assert stop_resp.body.contains('"stopped"')
}
