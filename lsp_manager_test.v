module main

import json2
import os
import time

fn lsp_test_python_executable() string {
	for candidate in ['python3', 'python'] {
		if found := os.find_abs_path_of_executable(candidate) {
			return found
		}
	}
	return ''
}

fn write_mock_lsp_server_script(dir string) !string {
	script_path := os.join_path(dir, 'mock_lsp_server.py')
	script := [
		'import json, sys',
		'',
		'def send(obj):',
		'    raw = json.dumps(obj).encode("utf-8")',
		'    sys.stdout.buffer.write(f"Content-Length: {len(raw)}\\r\\n\\r\\n".encode("ascii") + raw)',
		'    sys.stdout.buffer.flush()',
		'',
		'def recv():',
		'    headers = {}',
		'    while True:',
		'        line = sys.stdin.buffer.readline()',
		'        if not line:',
		'            return None',
		'        if line in (b"\\r\\n", b"\\n"):',
		'            break',
		'        decoded = line.decode("ascii", errors="ignore").strip()',
		'        if ":" in decoded:',
		'            k, v = decoded.split(":", 1)',
		'            headers[k.strip().lower()] = v.strip()',
		'    length = int(headers.get("content-length", "0"))',
		'    if length <= 0:',
		'        return None',
		'    body = sys.stdin.buffer.read(length)',
		'    if len(body) < length:',
		'        return None',
		'    return json.loads(body.decode("utf-8"))',
		'',
		'docs = {}',
		'def publish_for(uri, text):',
		'    diags = []',
		'    for idx, line in enumerate(text.splitlines()):',
		'        col = line.find("BAD_TOKEN")',
		'        if col >= 0:',
		'            diags.append({',
		'                "range": {"start": {"line": idx, "character": col}, "end": {"line": idx, "character": col + 9}},',
		'                "severity": 1,',
		'                "code": "MOCK001",',
		'                "source": "mock-lsp",',
		'                "message": "unexpected BAD_TOKEN"',
		'            })',
		'    send({"jsonrpc": "2.0", "method": "textDocument/publishDiagnostics", "params": {"uri": uri, "diagnostics": diags}})',
		'',
		'while True:',
		'    msg = recv()',
		'    if msg is None:',
		'        break',
		'    method = msg.get("method", "")',
		'    msg_id = msg.get("id")',
		'    params = msg.get("params") or {}',
		'    if method == "initialize":',
		'        send({"jsonrpc": "2.0", "id": msg_id, "result": {"capabilities": {"textDocumentSync": 1, "hoverProvider": True, "definitionProvider": True}}})',
		'    elif method == "initialized":',
		'        pass',
		'    elif method == "textDocument/didOpen":',
		'        td = params.get("textDocument", {})',
		'        uri = td.get("uri", "")',
		'        text = td.get("text", "")',
		'        docs[uri] = text',
		'        publish_for(uri, text)',
		'    elif method == "textDocument/didChange":',
		'        td = params.get("textDocument", {})',
		'        uri = td.get("uri", "")',
		'        changes = params.get("contentChanges", [])',
		'        text = changes[-1].get("text", "") if changes else ""',
		'        docs[uri] = text',
		'        publish_for(uri, text)',
		'    elif method == "textDocument/hover":',
		'        # Emit a server-to-client request first to verify bidirectional handling.',
		'        send({"jsonrpc": "2.0", "id": 999, "method": "window/workDoneProgress/create", "params": {"token": "mock-1"}})',
		'        pos = params.get("position", {})',
		'        send({"jsonrpc": "2.0", "id": msg_id, "result": {"contents": {"kind": "markdown", "value": "mock hover symbol"}, "range": {"start": pos, "end": {"line": pos.get("line", 0), "character": pos.get("character", 0) + 4}}}})',
		'    elif method == "textDocument/definition":',
		'        uri = params.get("textDocument", {}).get("uri", "")',
		'        send({"jsonrpc": "2.0", "id": msg_id, "result": [{"uri": uri, "range": {"start": {"line": 0, "character": 0}, "end": {"line": 0, "character": 7}}}]})',
		'    elif method == "shutdown":',
		'        send({"jsonrpc": "2.0", "id": msg_id, "result": None})',
		'    elif method == "exit":',
		'        break',
	].join('\n')
	os.write_file(script_path, script)!
	return script_path
}

fn test_lsp_manager_e2e_mock_server_lifecycle() {
	python := lsp_test_python_executable()
	assert python.len > 0, 'python3 or python must be available for mock LSP server test'

	root := os.join_path(os.temp_dir(), 'veasel-lsp-e2e-${os.getpid()}-${time.now().unix_nano()}')
	os.mkdir_all(os.join_path(root, 'src')) or { panic(err) }
	defer {
		os.rmdir_all(root) or {}
	}

	script_path := write_mock_lsp_server_script(root) or { panic(err) }
	sample_file := os.join_path(root, 'src', 'app.mocklang')
	os.write_file(sample_file, 'fn main() {\n\tBAD_TOKEN\n}\n') or { panic(err) }

	mut manager := new_lsp_manager()
	manager.diagnostics_wait = 2 * time.second
	defer {
		manager.close()
	}
	manager.register_override(LSPServerSpec{
		language_id: 'mocklang'
		name:        'mock-lsp'
		command:     python
		args:        [script_path]
		extensions:  ['.mocklang']
	})

	// 1. Initial diagnostics via didOpen -> publishDiagnostics.
	diag1 := manager.diagnostics(root, 'src/app.mocklang') or { panic(err) }
	assert diag1.available
	assert diag1.server_name == 'mock-lsp'
	assert diag1.language_id == 'mocklang'
	assert diag1.diagnostics.len == 1
	assert diag1.diagnostics[0].path == 'src/app.mocklang'
	assert diag1.diagnostics[0].line == 2
	assert diag1.diagnostics[0].col == 2
	assert diag1.diagnostics[0].severity == 'error'
	assert diag1.diagnostics[0].code == 'MOCK001'
	assert diag1.diagnostics[0].source == 'mock-lsp'
	assert diag1.diagnostics[0].message == 'unexpected BAD_TOKEN'

	// 2. Workspace-wide cached diagnostics should include the published error.
	ws_diags := manager.diagnostics(root, '') or { panic(err) }
	assert ws_diags.available
	assert ws_diags.diagnostics.len == 1
	assert ws_diags.diagnostics[0].message == 'unexpected BAD_TOKEN'

	// 3. Hover and definition requests reuse the persistent server.
	hover := manager.hover(root, 'src/app.mocklang', 0, 3) or { panic(err) }
	assert hover.available
	assert hover.found
	assert hover.contents == 'mock hover symbol'

	def := manager.definition(root, 'src/app.mocklang', 1, 1) or { panic(err) }
	assert def.available
	assert def.locations.len == 1
	assert def.locations[0].path == 'src/app.mocklang'
	assert def.locations[0].line == 1
	assert def.locations[0].col == 1

	// 4. Fixing the file triggers didChange and clears diagnostics.
	os.write_file(sample_file, 'fn main() {\n\tprintln("ok")\n}\n') or { panic(err) }
	diag2 := manager.diagnostics(root, 'src/app.mocklang') or { panic(err) }
	assert diag2.available
	assert diag2.diagnostics.len == 0

	// 5. Status reports the running server.
	st := manager.status(root)
	assert st.active_servers.len == 1
	assert st.active_servers[0].server_name == 'mock-lsp'
	assert st.active_servers[0].alive
	assert st.active_servers[0].open_documents == 1
}

fn test_lsp_manager_degrades_cleanly_and_enforces_confinement() {
	root := os.join_path(os.temp_dir(), 'veasel-lsp-degrade-${os.getpid()}-${time.now().unix_nano()}')
	os.mkdir_all(root) or { panic(err) }
	defer {
		os.rmdir_all(root) or {}
	}
	os.write_file(os.join_path(root, 'notes.unknownext'), 'hello world\n') or { panic(err) }

	mut manager := new_lsp_manager()
	defer {
		manager.close()
	}

	res := manager.diagnostics(root, 'notes.unknownext') or { panic(err) }
	assert !res.available
	assert res.diagnostics.len == 0
	assert res.note.len > 0

	if _ := manager.diagnostics(root, '../escape.v') {
		assert false, 'path traversal must be rejected'
	}
}

fn test_workspace_diagnostics_agent_tool_execution() {
	python := lsp_test_python_executable()
	assert python.len > 0

	base := os.join_path(os.temp_dir(), 'veasel-lsp-tool-${os.getpid()}-${time.now().unix_nano()}')
	workspace := os.join_path(base, 'repo')
	plugins := os.join_path(base, 'plugins')
	os.mkdir_all(workspace) or { panic(err) }
	os.mkdir_all(plugins) or { panic(err) }
	defer {
		os.rmdir_all(base) or {}
	}

	script_path := write_mock_lsp_server_script(base) or { panic(err) }
	os.write_file(os.join_path(workspace, 'broken.mocklang'), 'BAD_TOKEN\n') or { panic(err) }

	mut store := open_store(os.join_path(base, 'veasel.db')) or { panic(err) }
	defer {
		store.close() or {}
	}
	mut app := new_app(store, plugins)
	defer {
		app.close()
	}
	mut lsp := app.lsp_manager
	lsp.diagnostics_wait = 2 * time.second
	lsp.register_override(LSPServerSpec{
		language_id: 'mocklang'
		name:        'mock-lsp'
		command:     python
		args:        [script_path]
		extensions:  ['.mocklang']
	})

	call := ProviderToolCall{
		id:       'call-diag-1'
		function: ProviderFunctionCall{
			name:      'workspace_diagnostics'
			arguments: '{"path":"broken.mocklang"}'
		}
	}
	raw_result := execute_workspace_agent_tool(app, workspace, 'sess-1', call)
	decoded := json2.decode[LSPDiagnosticsResponse](raw_result) or { panic(err) }
	assert decoded.available
	assert decoded.diagnostics.len == 1
	assert decoded.diagnostics[0].path == 'broken.mocklang'
	assert decoded.diagnostics[0].line == 1
	assert decoded.diagnostics[0].severity == 'error'
	assert decoded.diagnostics[0].message == 'unexpected BAD_TOKEN'
}

fn test_lsp_sanitized_environment_strips_secrets() {
	raw := {
		'PATH':               '/usr/bin:/bin'
		'HOME':               '/home/tester'
		'LANG':               'en_US.UTF-8'
		'VEASEL_API_TOKEN':   'secret-veasel-token'
		'VEASEL_PROXY_TOKEN': 'secret-proxy-token'
		'OPENAI_API_KEY':     'sk-test-123'
		'ANTHROPIC_API_KEY':  'sk-ant-123'
		'GITHUB_TOKEN':       'ghp_test'
		'GH_TOKEN':           'gho_test'
		'MY_SERVICE_SECRET':  'top-secret'
		'DB_PASSWORD':        'hunter2'
		'SSH_PRIVATE_KEY':    'pem-data'
	}
	sanitized := lsp_sanitized_environment(raw)
	assert sanitized['PATH'] == '/usr/bin:/bin'
	assert sanitized['HOME'] == '/home/tester'
	assert sanitized['LANG'] == 'en_US.UTF-8'
	assert 'VEASEL_API_TOKEN' !in sanitized
	assert 'VEASEL_PROXY_TOKEN' !in sanitized
	assert 'OPENAI_API_KEY' !in sanitized
	assert 'ANTHROPIC_API_KEY' !in sanitized
	assert 'GITHUB_TOKEN' !in sanitized
	assert 'GH_TOKEN' !in sanitized
	assert 'MY_SERVICE_SECRET' !in sanitized
	assert 'DB_PASSWORD' !in sanitized
	assert 'SSH_PRIVATE_KEY' !in sanitized
}

fn test_resolve_lsp_workspace_root_requires_registered_session() {
	base := os.join_path(os.temp_dir(), 'veasel-lsp-scope-${os.getpid()}-${time.now().unix_nano()}')
	registered := os.join_path(base, 'registered')
	unregistered := os.join_path(base, 'unregistered')
	plugins := os.join_path(base, 'plugins')
	os.mkdir_all(registered) or { panic(err) }
	os.mkdir_all(unregistered) or { panic(err) }
	os.mkdir_all(plugins) or { panic(err) }
	defer {
		os.rmdir_all(base) or {}
	}

	mut store := open_store(os.join_path(base, 'veasel.db')) or { panic(err) }
	defer {
		store.close() or {}
	}
	session := store.create_session(SessionInput{
		title:     'LSP Scoped Session'
		directory: registered
	}) or { panic(err) }
	mut app := new_app(store, plugins)
	defer {
		app.close()
	}

	// Unregistered directory must be rejected.
	if _, _ := app.resolve_lsp_workspace_root('', unregistered) {
		assert false, 'unregistered directory must be rejected'
	}
	// Registered session by session_id is allowed.
	by_id, _ := app.resolve_lsp_workspace_root(session.id, '') or { panic(err) }
	assert os.real_path(by_id) == os.real_path(registered)
	// Registered session workspace by directory is allowed.
	by_dir, _ := app.resolve_lsp_workspace_root('', registered) or { panic(err) }
	assert os.real_path(by_dir) == os.real_path(registered)
}
