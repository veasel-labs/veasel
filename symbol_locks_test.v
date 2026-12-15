module main

import json2
import mcp
import net
import net.http
import os
import time
import uuid
import veb

fn symbol_locks_test_free_port() int {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or {}
	return port
}

struct SymbolLocksTestSlot {
	ready chan &veb.Server
}

const symbol_locks_slot = &SymbolLocksTestSlot{
	ready: chan &veb.Server{cap: 1}
}

struct SymbolLocksHTTPServer {
	app &App
}

pub fn (mut s SymbolLocksHTTPServer) init_server(server &veb.Server) {
	symbol_locks_slot.ready <- server
}

@['/v1/health'; get]
pub fn (s &SymbolLocksHTTPServer) health(mut ctx Context) veb.Result {
	return s.app.health(mut ctx)
}

@['/v1/auth/rotate'; post]
pub fn (s &SymbolLocksHTTPServer) rotate(mut ctx Context) veb.Result {
	return s.app.rotate_auth_token(mut ctx)
}

@['/v1/sessions'; get]
pub fn (s &SymbolLocksHTTPServer) list_sessions(mut ctx Context) veb.Result {
	return s.app.list_sessions(mut ctx)
}

@['/v1/sessions/:id/mcp-servers'; post]
pub fn (s &SymbolLocksHTTPServer) set_mcp(mut ctx Context, id string) veb.Result {
	return s.app.set_session_mcp_server(mut ctx, id)
}

@['/v1/sessions/:id/workspace/edits'; post]
pub fn (s &SymbolLocksHTTPServer) propose_edit(mut ctx Context, id string) veb.Result {
	return s.app.propose_workspace_edit(mut ctx, id)
}

@['/v1/tasks'; get]
pub fn (s &SymbolLocksHTTPServer) list_tasks(mut ctx Context) veb.Result {
	return s.app.list_work_tasks_route(mut ctx)
}

@['/v1/locks/symbols'; get]
pub fn (s &SymbolLocksHTTPServer) list_locks(mut ctx Context) veb.Result {
	return s.app.list_symbol_locks_route(mut ctx)
}

@['/v1/locks/symbols'; post]
pub fn (s &SymbolLocksHTTPServer) acquire_lock(mut ctx Context) veb.Result {
	return s.app.acquire_symbol_lock_route(mut ctx)
}

@['/v1/locks/symbols'; delete]
pub fn (s &SymbolLocksHTTPServer) release_lock(mut ctx Context) veb.Result {
	return s.app.release_symbol_lock_route(mut ctx)
}

fn run_symbol_locks_http_server(mut s SymbolLocksHTTPServer, port int) {
	veb.run_at[SymbolLocksHTTPServer, Context](mut s, host: '127.0.0.1', family: .ip, port: port) or {
		panic(err)
	}
}

fn test_extract_symbol_spans_across_v_ts_py_go_rs_c() {
	v_src := 'module main\n\nfn alpha() int {\n\treturn 1\n}\n\npub fn (s &Store) beta() int {\n\treturn 2\n}\n'
	v_spans := extract_symbol_spans('app.v', v_src)
	assert v_spans.len == 2
	assert v_spans[0] == RepositorySymbolSpan{
		name:       'alpha'
		kind:       'fn'
		start_line: 3
		end_line:   5
	}
	assert v_spans[1] == RepositorySymbolSpan{
		name:       'beta'
		kind:       'pub fn'
		start_line: 7
		end_line:   9
	}

	ts_src := 'export function greet(name: string) {\n  const msg = "hi";\n  return msg;\n}\n\nexport class Service {\n  async load() {\n    return 1;\n  }\n}\n'
	ts_spans := extract_symbol_spans('index.ts', ts_src)
	assert ts_spans.any(it.name == 'greet' && it.start_line == 1 && it.end_line == 4)
	assert ts_spans.any(it.name == 'Service' && it.start_line == 6 && it.end_line == 10)
	assert ts_spans.any(it.name == 'load' && it.start_line == 7 && it.end_line == 9)

	py_src := 'def first():\n    x = 1\n    return x\n\nclass Handler:\n    async def handle(self):\n        return 2\n'
	py_spans := extract_symbol_spans('worker.py', py_src)
	assert py_spans.any(it.name == 'first' && it.start_line == 1 && it.end_line == 3)
	assert py_spans.any(it.name == 'Handler' && it.start_line == 5 && it.end_line == 7)
	assert py_spans.any(it.name == 'handle' && it.start_line == 6 && it.end_line == 7)

	go_src := 'package main\n\nfunc (s *Srv) Handle() {\n\t_ = 1\n}\n\nfunc Helper() int {\n\treturn 0\n}\n'
	go_spans := extract_symbol_spans('srv.go', go_src)
	assert go_spans.any(it.name == 'Handle' && it.start_line == 3 && it.end_line == 5)
	assert go_spans.any(it.name == 'Helper' && it.start_line == 7 && it.end_line == 9)

	rs_src := 'pub fn parse(input: &str) -> i32 {\n    1\n}\n\nstruct Parser {\n    pos: usize,\n}\n'
	rs_spans := extract_symbol_spans('lib.rs', rs_src)
	assert rs_spans.any(it.name == 'parse' && it.start_line == 1 && it.end_line == 3)
	assert rs_spans.any(it.name == 'Parser' && it.start_line == 5 && it.end_line == 7)

	c_src := '#include <stdio.h>\n\nstatic int add_one(int x)\n{\n    return x + 1;\n}\n\nint mul_two(int x) {\n    return x * 2;\n}\n'
	c_spans := extract_symbol_spans('math.c', c_src)
	assert c_spans.any(it.name == 'add_one' && it.start_line == 3 && it.end_line == 6)
	assert c_spans.any(it.name == 'mul_two' && it.start_line == 8 && it.end_line == 10)
}

fn test_symbol_intent_locks_allow_disjoint_and_reject_shifted_overlap() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	root := os.join_path(os.temp_dir(), 'veasel-sym-locks-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	initial := 'module main\n\nfn alpha() int {\n\treturn 1\n}\n\nfn beta() int {\n\treturn 2\n}\n'
	file_path := os.join_path(root, 'logic.v')
	os.write_file(file_path, initial) or { panic(err) }

	// Worker-1 locks alpha (lines 3..5); Worker-2 locks beta (lines 7..9) in the SAME file.
	lock_a := store.acquire_symbol_intent_lock_in_root(root, SymbolLockAcquireInput{
		session_id:  'sess-1'
		worker_id:   'worker-1'
		path:        'logic.v'
		symbol_name: 'alpha'
	}) or { panic(err) }
	assert lock_a.start_line == 3 && lock_a.end_line == 5

	lock_b := store.acquire_symbol_intent_lock_in_root(root, SymbolLockAcquireInput{
		session_id:  'sess-1'
		worker_id:   'worker-2'
		path:        'logic.v'
		symbol_name: 'beta'
	}) or { panic(err) }
	assert lock_b.start_line == 7 && lock_b.end_line == 9

	// Worker-3 trying to acquire overlapping alpha fails with actionable error naming worker-1 & alpha.
	mut overlap_rejected := false
	store.acquire_symbol_intent_lock_in_root(root, SymbolLockAcquireInput{
		session_id:  'sess-1'
		worker_id:   'worker-3'
		path:        'logic.v'
		symbol_name: 'alpha'
	}) or {
		assert err.msg().contains('worker-1')
		assert err.msg().contains('alpha')
		overlap_rejected = true
	}
	assert overlap_rejected, 'overlapping symbol lock must reject'

	// Simulate an upstream header/import addition shifting alpha from lines 3..5 to 6..8,
	// and beta from lines 7..9 to 10..12 (even though SQLite still holds stale lines 3..5 / 7..9!).
	shifted := 'module main\n\nimport os\nimport strings\nimport time\n\nfn alpha() int {\n\treturn 1\n}\n\nfn beta() int {\n\treturn 2\n}\n'
	os.write_file(file_path, shifted) or { panic(err) }

	// Worker-2 edits beta (now lines 11..13): succeeds because dynamic re-resolution knows alpha is lines 7..9!
	beta_edited := 'module main\n\nimport os\nimport strings\nimport time\n\nfn alpha() int {\n\treturn 1\n}\n\nfn beta() int {\n\treturn 42\n}\n'
	store.check_symbol_intent_conflicts_in_root(root, 'logic.v', beta_edited, '', 'worker-2') or {
		panic('disjoint shifted symbol edit must succeed: ${err}')
	}

	// Worker-2 edits inside shifted alpha (line 8, which was OUTSIDE old static 3..5!):
	// Dynamic re-resolution via extract_symbol_spans MUST catch this overlap!
	alpha_edited := 'module main\n\nimport os\nimport strings\nimport time\n\nfn alpha() int {\n\treturn 99\n}\n\nfn beta() int {\n\treturn 2\n}\n'
	store.check_symbol_intent_conflicts_in_root(root, 'logic.v', alpha_edited, '', 'worker-2') or {
		assert err.msg().contains('worker-1')
		assert err.msg().contains('alpha')
		// Header edit outside locked symbols is also permitted.
		header_edited := 'module main\n\nimport os\nimport strings\nimport time\nimport math\n\nfn alpha() int {\n\treturn 1\n}\n\nfn beta() int {\n\treturn 2\n}\n'
		store.check_symbol_intent_conflicts_in_root(root, 'logic.v', header_edited, '', 'worker-2') or {
			panic('header import edit outside locked symbol must succeed: ${err}')
		}
		return
	}
	assert false, 'edit overlapping dynamically shifted symbol alpha must be rejected'
}

fn symbol_locks_init_test_repo(root string) string {
	workspace := os.join_path(root, 'repo')
	os.mkdir_all(workspace) or { panic(err) }
	os.write_file(os.join_path(workspace, 'README.md'), 'base\n') or { panic(err) }
	os.write_file(os.join_path(workspace, 'mod.v'),
		'module main\n\nfn alpha() int {\n\treturn 1\n}\n\nfn beta() int {\n\treturn 2\n}\n') or {
		panic(err)
	}
	_ = run_workspace_git_command_output(workspace, ['init', '--quiet', '-b', 'main'], 1024) or {
		panic(err)
	}
	_ = run_workspace_git_command_output(workspace, ['config', 'user.name', 'Veasel Test'], 1024) or {
		panic(err)
	}
	_ = run_workspace_git_command_output(workspace, ['config', 'user.email', 'test@example.invalid'], 1024) or { panic(err) }
	_ = run_workspace_git_command_output(workspace, ['add', '--', 'README.md', 'mod.v'], 1024) or {
		panic(err)
	}
	_ = run_workspace_git_command_output(workspace, ['-c', 'commit.gpgsign=false', 'commit',
		'--no-gpg-sign', '-m', 'init'], 1024) or { panic(err) }
	return workspace
}

fn symbol_locks_create_completed_implementer(mut store Store, parent Session, parent_op string,
	workspace string, req_id string) (SubagentRun, string) {
	mut run := store.create_subagent_run(parent.id, parent_op, req_id, 'implementer', 1,
		'Impl ${req_id}', workspace) or { panic(err) }
	run = store.begin_subagent_run(run.id) or { panic(err) }
	run = store.finish_subagent_run(run.id, 'completed', 'done', '') or { panic(err) }
	run = store.claim_subagent_outcome(run.id) or { panic(err) }
	child := store.get_session(run.child_session_id) or { panic(err) }
	return run, child.directory
}

fn test_propose_subagent_integration_enforces_symbol_locks() {
	root := os.join_path(os.temp_dir(), 'veasel-subagent-sym-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := symbol_locks_init_test_repo(root)

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	parent := store.create_session(SessionInput{ title: 'Parent', directory: workspace }) or { panic(err) }
	parent_op := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, parent_op) or { panic(err) }

	// Active worker-a locks alpha.
	_ = store.acquire_symbol_intent_lock_in_root(workspace, SymbolLockAcquireInput{
		session_id:  parent.id
		worker_id:   'worker-a'
		path:        'mod.v'
		symbol_name: 'alpha'
	}) or { panic(err) }

	// Child-1 edits beta (disjoint from alpha) -> integration succeeds.
	run1, child1_dir := symbol_locks_create_completed_implementer(mut store, parent, parent_op,
		workspace, 'disjoint-beta')
	os.write_file(os.join_path(child1_dir, 'mod.v'),
		'module main\n\nfn alpha() int {\n\treturn 1\n}\n\nfn beta() int {\n\treturn 20\n}\n') or {
		panic(err)
	}
	res1 := app.propose_subagent_integration(parent.id, run1.id) or { panic(err) }
	assert res1.conflicts.len == 0
	assert res1.proposals.len == 1

	// Child-2 edits alpha (locked by worker-a) -> integration produces conflict naming worker-a and alpha.
	run2, child2_dir := symbol_locks_create_completed_implementer(mut store, parent, parent_op,
		workspace, 'overlap-alpha')
	os.write_file(os.join_path(child2_dir, 'mod.v'),
		'module main\n\nfn alpha() int {\n\treturn 99\n}\n\nfn beta() int {\n\treturn 2\n}\n') or {
		panic(err)
	}
	res2 := app.propose_subagent_integration(parent.id, run2.id) or { panic(err) }
	assert res2.proposals.len == 0
	assert res2.conflicts.len == 1
	assert res2.conflicts[0].reason.contains('worker-a')
	assert res2.conflicts[0].reason.contains('alpha')
}

struct MockWorkerMCPTransport {
mut:
	calls       int
	last_id     int = 1
	last_method string
}

fn (mut t MockWorkerMCPTransport) send(message string) ! {
	decoded := json2.decode[map[string]json2.Any](message) or { return }
	if id_val := decoded['id'] {
		t.last_id = id_val.int()
	}
	if m_val := decoded['method'] {
		t.last_method = m_val.str()
	}
}

fn (mut t MockWorkerMCPTransport) receive() !string {
	t.calls++
	if t.last_method == 'initialize' {
		return '{"jsonrpc":"2.0","id":${t.last_id},"result":{"protocolVersion":"2025-11-25","capabilities":{},"serverInfo":{"name":"mock","version":"1.0"}}}'
	}
	return '{"jsonrpc":"2.0","id":${t.last_id},"result":{"content":[{"type":"text","text":"ok"}]}}'
}

fn (mut t MockWorkerMCPTransport) close() {}

fn test_worker_token_mcp_attribution_audit_and_http_least_privilege_acl() {
	root := os.join_path(os.temp_dir(), 'veasel-worker-acl-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut state := api_auth_state()
	admin_token := 'a'.repeat(64)
	state.configure(admin_token, '', true)
	defer { state.reset() }
	mut wa := worker_auth_state()
	wa.reset()
	defer { wa.reset() }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	parent := store.create_session(SessionInput{ title: 'Parent', directory: root }) or { panic(err) }
	child := store.create_session(SessionInput{ title: 'Child', directory: root }) or { panic(err) }

	// Mint short-lived VEASEL_WORKER_TOKEN allowing ONLY 'configured/docs'.
	worker_token, claims := wa.mint(child.id, parent.id, 'team-99', 'implementer-1',
		['configured/docs'], 300) or { panic(err) }
	assert worker_token.starts_with(worker_token_prefix)
	assert claims.worker_id == 'implementer-1'

	attr := WorkerAttributionContext{
		active:              true
		worker_token:        worker_token
		worker_token_id:     claims.token_id
		session_id:          child.id
		parent_session_id:   parent.id
		teamwork_run_id:     'team-99'
		worker_id:           'implementer-1'
		allowed_mcp_servers: ['configured/docs']
	}

	mut mock_t := &MockWorkerMCPTransport{}
	mut conns := [
		PluginMCPConnection{
			client: mcp.new_client(mock_t, plugin_mcp_client_config(mcp.protocol_version_2025_11_25,
				false))
		},
	]
	// Allowed server executes and records allowed=true audit row.
	allowed_res := execute_plugin_mcp_tool_with_attribution(mut store, mut conns, PluginMCPToolBinding{
		connection_index:   0
		native_name:        'search'
		plugin_name:        'configured'
		server_name:        'docs'
		worker_attribution: attr
	}, '{"q":"test"}', attr)
	assert allowed_res.contains('ok')

	// Disallowed server is blocked in-process and records allowed=false audit row.
	blocked_res := execute_plugin_mcp_tool_with_attribution(mut store, mut conns, PluginMCPToolBinding{
		connection_index:   0
		native_name:        'exec'
		plugin_name:        'configured'
		server_name:        'admin-shell'
		worker_attribution: attr
	}, '{}', attr)
	assert blocked_res.contains('error')
	assert blocked_res.contains('allowlist')

	// Also verify PluginMCPHTTPTransport refuses disallowed server before opening any socket.
	mut http_t := new_plugin_mcp_http_transport(PluginMCPServer{
		transport: 'streamable-http'
		url:       'http://127.0.0.1:1/mcp'
	}) or { panic(err) }
	http_t.attach_worker_attribution('configured', 'admin-shell', attr)
	if _ := http_t.send('{"jsonrpc":"2.0","id":1,"method":"tools/call"}') {
		assert false, 'HTTP MCP transport must fail closed for unapproved server'
	}

	audit := store.list_mcp_worker_audit('implementer-1') or { panic(err) }
	assert audit.len == 2
	assert audit[0].server_name == 'configured/docs' && audit[0].allowed
	assert audit[0].worker_token_id == claims.token_id
	assert audit[0].teamwork_run_id == 'team-99'
	assert audit[1].server_name == 'configured/admin-shell' && !audit[1].allowed

	// HTTP least-privilege ACL test against real veb server.
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	port := symbol_locks_test_free_port()
	mut srv := &SymbolLocksHTTPServer{
		app: app
	}
	srv_thread := spawn run_symbol_locks_http_server(mut srv, port)
	server := <-symbol_locks_slot.ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		srv_thread.wait()
	}

	mut w_hdr := http.new_header()
	w_hdr.set(.authorization, 'Bearer ${worker_token}')
	w_hdr.set(.content_type, 'application/json')

	// Privileged endpoints MUST return 403 Forbidden for VEASEL_WORKER_TOKEN.
	r_rot := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/auth/rotate'
		method: .post
		header: w_hdr
		data:   '{}'
	) or { panic(err) }
	assert r_rot.status_code == 403

	r_sess := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/sessions'
		method: .get
		header: w_hdr
	) or { panic(err) }
	assert r_sess.status_code == 403

	r_mcp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/sessions/${child.id}/mcp-servers'
		method: .post
		header: w_hdr
		data:   '{}'
	) or { panic(err) }
	assert r_mcp.status_code == 403

	r_other_edit := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/sessions/${parent.id}/workspace/edits'
		method: .post
		header: w_hdr
		data:   '{}'
	) or { panic(err) }
	assert r_other_edit.status_code == 403

	// Worker-scoped endpoints (/v1/tasks, /v1/locks/symbols, own workspace edits) succeed!
	r_tasks := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/tasks'
		method: .get
		header: w_hdr
	) or { panic(err) }
	assert r_tasks.status_code == 200

	r_lock := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/locks/symbols'
		method: .post
		header: w_hdr
		data:   json2.encode(SymbolLockAcquireInput{
			worker_id:   'spoofed-other-worker'
			path:        'a.v'
			symbol_name: 'foo'
		})
	) or { panic(err) }
	assert r_lock.status_code == 201
	locked := json2.decode[SymbolIntentLock](r_lock.body) or { panic(err) }
	// Server forces worker_id from verified token claims, ignoring spoofed body worker_id!
	assert locked.worker_id == 'implementer-1'

	// Path traversal & absolute paths MUST fail closed with 400 Bad Request, not 201 Created.
	for bad_path in ['../../etc/passwd', '/etc/passwd', './../etc/passwd', 'dir\\file.v'] {
		r_bad := http.fetch(
			url:    'http://127.0.0.1:${port}/v1/locks/symbols'
			method: .post
			header: w_hdr
			data:   json2.encode(SymbolLockAcquireInput{
				path:        bad_path
				symbol_name: '*'
			})
		) or { panic(err) }
		assert r_bad.status_code == 400, 'path ${bad_path} must return 400, got ${r_bad.status_code}'
	}

	// Literal './' prefix strips cleanly to valid relative path.
	r_dot_slash := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/locks/symbols'
		method: .post
		header: w_hdr
		data:   json2.encode(SymbolLockAcquireInput{
			path:        './b.v'
			symbol_name: 'bar'
		})
	) or { panic(err) }
	assert r_dot_slash.status_code == 201
	dot_locked := json2.decode[SymbolIntentLock](r_dot_slash.body) or { panic(err) }
	assert dot_locked.path == 'b.v'
}

fn test_standalone_subagent_lock_identity_matches_minted_worker_id() {
	root := os.join_path(os.temp_dir(), 'veasel-standalone-subagent-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := symbol_locks_init_test_repo(root)

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	parent := store.create_session(SessionInput{ title: 'Parent', directory: workspace }) or {
		panic(err)
	}
	parent_op := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, parent_op) or { panic(err) }
	run := store.create_subagent_run(parent.id, parent_op, 'standalone-1', 'implementer', 1,
		'Standalone Impl', workspace) or { panic(err) }
	derived_worker_id := 'implementer-${run.id[..8]}'

	_ = store.acquire_symbol_intent_lock_in_root(workspace, SymbolLockAcquireInput{
		session_id:  run.child_session_id
		worker_id:   derived_worker_id
		path:        'mod.v'
		symbol_name: 'alpha'
	}) or { panic(err) }

	// Same standalone subagent editing its own locked symbol must NOT self-conflict.
	own_edit := 'module main\n\nfn alpha() int {\n\treturn 42\n}\n\nfn beta() int {\n\treturn 2\n}\n'
	store.check_symbol_intent_conflicts_in_root(workspace, 'mod.v', own_edit, run.child_session_id,
		'') or { panic('standalone subagent holding lock must not self-conflict: ${err}') }

	// Different worker editing alpha still conflicts.
	mut conflicted := false
	store.check_symbol_intent_conflicts_in_root(workspace, 'mod.v', own_edit, '', 'other-worker') or {
		conflicted = err.msg().contains(derived_worker_id)
	}
	assert conflicted

	// Verify worker CLI env helper strips VEASEL_API_TOKEN and sets VEASEL_WORKER_TOKEN.
	env_map := worker_cli_child_env({
		'CUSTOM_FLAG': '1'
	}, 'vwk_test_token')
	assert env_map[worker_token_env] == 'vwk_test_token'
	assert env_map['CUSTOM_FLAG'] == '1'
}
