module main

import json2
import net
import net.http
import os
import time
import veb

struct StructuralSearchHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut app StructuralSearchHTTPServer) init_server(server &veb.Server) {
	app.server_ready <- server
}

@['/v1/capabilities'; get]
pub fn (mut app StructuralSearchHTTPServer) capabilities(mut ctx Context) veb.Result {
	return app.app.capabilities(mut ctx)
}

@['/v1/workspace/structural-search'; post]
pub fn (mut app StructuralSearchHTTPServer) post_workspace_structural_search(mut ctx Context) veb.Result {
	return app.app.post_workspace_structural_search(mut ctx)
}

fn start_structural_search_http_server(app &App) !(&veb.Server, thread, int) {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0')!
	port := listener.addr()!.port()!
	listener.close()!

	ready := chan &veb.Server{cap: 1}
	mut server_app := &StructuralSearchHTTPServer{
		app:          unsafe { app }
		port:         port
		server_ready: ready
	}
	server_thread := spawn fn (mut s StructuralSearchHTTPServer, p int) {
		veb.run_at[StructuralSearchHTTPServer, Context](mut s,
			host:   '127.0.0.1'
			family: .ip
			port:   p
		) or { panic(err) }
	}(mut server_app, port)
	server := <-ready
	server.wait_till_running()!
	return server, server_thread, port
}

fn structural_search_test_python() string {
	for candidate in ['python3', 'python'] {
		if found := os.find_abs_path_of_executable(candidate) {
			return found
		}
	}
	return ''
}

fn write_mock_ast_grep_wrapper(dir string, script_body string) !string {
	python := structural_search_test_python()
	if python.len == 0 {
		return error('python3 or python is required for mock ast-grep tests')
	}
	py_path := os.join_path(dir, 'mock_ast_grep.py')
	os.write_file(py_path, script_body)!
	$if windows {
		bat_path := os.join_path(dir, 'mock_ast_grep.bat')
		os.write_file(bat_path, '@echo off\r\n"${python}" "${py_path}" %*\r\n')!
		return bat_path
	} $else {
		sh_path := os.join_path(dir, 'mock_ast_grep.sh')
		os.write_file(sh_path, '#!/bin/sh\nexec "${python}" "${py_path}" "$@"\n')!
		os.chmod(sh_path, 0o755)!
		return sh_path
	}
}

fn create_structural_search_fixture_repo(tag string) !string {
	root := os.join_path(os.temp_dir(), 'veasel-struct-search-${tag}-${os.getpid()}-${time.now().unix_nano()}')
	os.mkdir_all(os.join_path(root, 'src'))!
	os.mkdir_all(os.join_path(root, '.git'))!
	os.mkdir_all(os.join_path(root, 'node_modules', 'pkg'))!
	os.mkdir_all(os.join_path(root, 'dist'))!

	os.write_file(os.join_path(root, 'src', 'math.v'), [
		'module math',
		'',
		'// fn ignored_comment(x int) int {',
		'const max_retries = 3',
		'',
		'fn add(a int, b int) int {',
		'\tmsg := "fn ignored_string(y int)"',
		'\tif a == b || c == c {',
		'\t\treturn a + b',
		'\t}',
		'\treturn a',
		'}',
		'',
		'pub fn empty() {',
		'}',
		'',
		'fn multi(',
		'\tx int,',
		'\ty string,',
		') {',
		'}',
	].join('\n') + '\n')!

	os.write_file(os.join_path(root, 'src', 'app.ts'), [
		'/* const ignoredComment = 1; */',
		'const apiKey = getConfig("key");',
		'const items = [1, 2, 3];',
		'const cfg = { a: 1, b: 2 };',
		'export class ClientController extends BaseController {',
		'  run() {}',
		'}',
	].join('\n') + '\n')!

	os.write_file(os.join_path(root, 'src', 'worker.py'), [
		'# class CommentedClass:',
		'"""',
		'class DocstringClass:',
		'"""',
		'class OrderService(BaseService):',
		'    def process(self, order_id: int, force: bool = False):',
		'        return order_id',
	].join('\n') + '\n')!

	os.write_file(os.join_path(root, 'src', 'server.go'), [
		'package server',
		'',
		'const defaultTimeout = 10 * time.Second',
		'',
		'func HandleRequest(ctx context.Context, req *Request) error {',
		'\treturn nil',
		'}',
		'',
		'func (s *Server) Start(port int) error {',
		'\treturn nil',
		'}',
	].join('\n') + '\n')!

	// Ignored directories that must never appear in search results.
	os.write_file(os.join_path(root, '.git', 'hooks_helper.v'), 'fn git_secret(x int) {}\n')!
	os.write_file(os.join_path(root, 'node_modules', 'pkg', 'index.ts'), 'const leaked = 1;\nclass LeakedPkg {}\n')!
	os.write_file(os.join_path(root, 'dist', 'bundle.ts'), 'const distVal = 99;\n')!

	return root
}

fn test_pure_v_structural_search_across_v_ts_python_go() {
	root := create_structural_search_fixture_repo('langs') or { panic(err) }
	defer {
		os.rmdir_all(root) or {}
	}

	// 1. V: `fn $NAME($$$ARGS)` across workspace (skipping comments, strings, .git).
	v_res := workspace_structural_search(root, StructuralSearchOptions{
		pattern: 'fn \$NAME(\$\$\$ARGS)'
		lang:    'v'
	}) or { panic(err) }
	assert !v_res.ast_grep_used
	assert v_res.engine == 'pure-v'
	assert v_res.matches.len == 3
	assert v_res.total_matches == 3
	assert !v_res.truncated

	assert v_res.matches[0].path == 'src/math.v'
	assert v_res.matches[0].line == 6
	assert v_res.matches[0].col == 1
	assert v_res.matches[0].language == 'v'
	assert v_res.matches[0].text == 'fn add(a int, b int)'
	assert v_res.matches[0].metavariables['NAME'] == 'add'
	assert v_res.matches[0].metavariables['ARGS'] == 'a int, b int'

	assert v_res.matches[1].line == 14
	assert v_res.matches[1].col == 5
	assert v_res.matches[1].metavariables['NAME'] == 'empty'
	assert v_res.matches[1].metavariables['ARGS'] == ''

	assert v_res.matches[2].line == 17
	assert v_res.matches[2].metavariables['NAME'] == 'multi'
	assert v_res.matches[2].metavariables['ARGS'].contains('x int')
	assert v_res.matches[2].metavariables['ARGS'].contains('y string')

	// 2. TypeScript: `const $VAR = $VAL` (ignores node_modules and dist).
	ts_res := workspace_structural_search(root, StructuralSearchOptions{
		pattern: 'const \$VAR = \$VAL'
		lang:    'ts'
	}) or { panic(err) }
	assert ts_res.matches.len == 3
	assert ts_res.matches.all(it.path == 'src/app.ts')
	assert ts_res.matches[0].line == 2
	assert ts_res.matches[0].metavariables['VAR'] == 'apiKey'
	assert ts_res.matches[0].metavariables['VAL'] == 'getConfig("key")'
	assert ts_res.matches[1].metavariables['VAR'] == 'items'
	assert ts_res.matches[1].metavariables['VAL'] == '[1, 2, 3]'
	assert ts_res.matches[2].metavariables['VAR'] == 'cfg'
	assert ts_res.matches[2].metavariables['VAL'] == '{ a: 1, b: 2 }'

	// 3. Python: `class $CLS` and `def $NAME($$$ARGS)` (ignores # comments and triple-quoted docstrings).
	py_cls := workspace_structural_search(root, StructuralSearchOptions{
		pattern: 'class \$CLS'
		lang:    'python'
	}) or { panic(err) }
	assert py_cls.matches.len == 1
	assert py_cls.matches[0].path == 'src/worker.py'
	assert py_cls.matches[0].line == 5
	assert py_cls.matches[0].col == 1
	assert py_cls.matches[0].metavariables['CLS'] == 'OrderService'

	py_def := workspace_structural_search(root, StructuralSearchOptions{
		pattern: 'def \$NAME(\$\$\$ARGS)'
		lang:    'py'
	}) or { panic(err) }
	assert py_def.matches.len == 1
	assert py_def.matches[0].line == 6
	assert py_def.matches[0].col == 5
	assert py_def.matches[0].metavariables['NAME'] == 'process'
	assert py_def.matches[0].metavariables['ARGS'] == 'self, order_id: int, force: bool = False'

	// 4. Go: `func $NAME($$$ARGS)`, `func ($RECV) $NAME($$$ARGS)`, and `const $VAR = $VAL`.
	go_fn := workspace_structural_search(root, StructuralSearchOptions{
		pattern: 'func \$NAME(\$\$\$ARGS)'
		lang:    'go'
	}) or { panic(err) }
	assert go_fn.matches.len == 1
	assert go_fn.matches[0].path == 'src/server.go'
	assert go_fn.matches[0].line == 5
	assert go_fn.matches[0].metavariables['NAME'] == 'HandleRequest'
	assert go_fn.matches[0].metavariables['ARGS'] == 'ctx context.Context, req *Request'

	go_method := workspace_structural_search(root, StructuralSearchOptions{
		pattern: 'func (\$RECV) \$NAME(\$\$\$ARGS)'
		lang:    'go'
	}) or { panic(err) }
	assert go_method.matches.len == 1
	assert go_method.matches[0].line == 9
	assert go_method.matches[0].metavariables['RECV'] == 's *Server'
	assert go_method.matches[0].metavariables['NAME'] == 'Start'
	assert go_method.matches[0].metavariables['ARGS'] == 'port int'

	go_const := workspace_structural_search(root, StructuralSearchOptions{
		pattern: 'const \$VAR = \$VAL'
		lang:    'go'
	}) or { panic(err) }
	assert go_const.matches.len == 1
	assert go_const.matches[0].metavariables['VAR'] == 'defaultTimeout'
	assert go_const.matches[0].metavariables['VAL'] == '10 * time.Second'

	// 5. Backreference equality: `$X == $X` matches `c == c`, rejects `a == b`.
	eq_res := workspace_structural_search(root, StructuralSearchOptions{
		pattern: '\$X == \$X'
		lang:    'v'
	}) or { panic(err) }
	assert eq_res.matches.len == 1
	assert eq_res.matches[0].text == 'c == c'
	assert eq_res.matches[0].metavariables['X'] == 'c'

	// 6. Cross-language `const $VAR = $VAL` with max_results cap.
	capped := workspace_structural_search(root, StructuralSearchOptions{
		pattern:     'const \$VAR = \$VAL'
		max_results: 2
	}) or { panic(err) }
	assert capped.matches.len == 2
	assert capped.truncated
}

fn test_structural_search_enforces_workspace_confinement_and_ignores_symlinks() {
	base := os.join_path(os.temp_dir(), 'veasel-struct-confine-${os.getpid()}-${time.now().unix_nano()}')
	workspace := os.join_path(base, 'repo')
	outside := os.join_path(base, 'outside')
	os.mkdir_all(os.join_path(workspace, 'src')) or { panic(err) }
	os.mkdir_all(outside) or { panic(err) }
	defer {
		os.rmdir_all(base) or {}
	}

	os.write_file(os.join_path(workspace, 'src', 'safe.v'), 'fn safe_fn(x int) {}\n') or {
		panic(err)
	}
	outside_file := os.join_path(outside, 'secret.v')
	os.write_file(outside_file, 'fn leaked_outside(x int) {}\n') or { panic(err) }

	$if !windows {
		os.symlink(outside_file, os.join_path(workspace, 'src', 'link.v')) or { panic(err) }
		os.symlink(outside, os.join_path(workspace, 'linked_dir')) or { panic(err) }
	}

	res := workspace_structural_search(workspace, StructuralSearchOptions{
		pattern: 'fn \$NAME(\$\$\$ARGS)'
		lang:    'v'
	}) or { panic(err) }
	assert res.matches.len == 1
	assert res.matches[0].path == 'src/safe.v'
	assert res.matches[0].metavariables['NAME'] == 'safe_fn'

	for bad_path in ['../outside', '/etc', '.git', 'node_modules', 'dist', 'src/link.v', 'linked_dir'] {
		$if windows {
			if bad_path in ['src/link.v', 'linked_dir'] {
				continue
			}
		}
		if _ := workspace_structural_search(workspace, StructuralSearchOptions{
			pattern: 'fn \$NAME(\$\$\$ARGS)'
			path:    bad_path
		}) {
			assert false, 'expected confinement error for path "${bad_path}"'
		}
	}
}

fn test_structural_search_sanitizes_secret_env_and_executes_ast_grep_discrete_argv() {
	base := os.join_path(os.temp_dir(), 'veasel-struct-ag-${os.getpid()}-${time.now().unix_nano()}')
	workspace := os.join_path(base, 'repo')
	os.mkdir_all(os.join_path(workspace, 'src')) or { panic(err) }
	os.mkdir_all(os.join_path(workspace, '.git')) or { panic(err) }
	defer {
		os.rmdir_all(base) or {}
	}

	os.write_file(os.join_path(workspace, 'src', 'index.ts'), 'const answer = add(1, 2);\n') or {
		panic(err)
	}
	os.write_file(os.join_path(workspace, '.git', 'secret.ts'), 'const bad = 1;\n') or { panic(err) }

	// Verify secret environment redaction directly.
	raw_env := {
		'PATH':                  '/usr/bin:/bin'
		'HOME':                  '/home/tester'
		'VEASEL_API_TOKEN':      'tok-1'
		'VEASEL_PROXY_TOKEN':    'tok-2'
		'OPENAI_API_KEY':        'sk-1'
		'ANTHROPIC_API_KEY':     'sk-2'
		'GITHUB_TOKEN':          'ghp-1'
		'AWS_SECRET_ACCESS_KEY': 'aws-1'
		'DB_PASSWORD':           'pw-1'
		'SERVICE_CREDENTIAL':    'cred-1'
		'CUSTOM_PRIVATE_KEY':    'pem-1'
	}
	sanitized := structural_search_sanitized_environment(raw_env)
	assert sanitized['PATH'] == '/usr/bin:/bin'
	assert sanitized['HOME'] == '/home/tester'
	for secret_key in ['VEASEL_API_TOKEN', 'VEASEL_PROXY_TOKEN', 'OPENAI_API_KEY', 'ANTHROPIC_API_KEY',
		'GITHUB_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'DB_PASSWORD', 'SERVICE_CREDENTIAL',
		'CUSTOM_PRIVATE_KEY'] {
		assert secret_key !in sanitized
	}

	// Set a sensitive env var in current process and confirm mock ast-grep never sees it.
	os.setenv('VEASEL_API_TOKEN', 'must-not-leak-to-ast-grep', true)
	os.setenv('OPENAI_API_KEY', 'must-not-leak-openai', true)
	defer {
		os.unsetenv('VEASEL_API_TOKEN')
		os.unsetenv('OPENAI_API_KEY')
	}

	mock_script := [
		'import json, os, sys',
		'args = sys.argv[1:]',
		'assert args[0] == "run", args',
		'assert "--json=stream" in args, args',
		'assert "--pattern" in args, args',
		'assert "--lang" in args, args',
		'assert "typescript" in args, args',
		'assert "VEASEL_API_TOKEN" not in os.environ',
		'assert "OPENAI_API_KEY" not in os.environ',
		'# Emit a confined match, an escaping match, and an ignored .git match.',
		'print(json.dumps({',
		'    "file": "src/index.ts",',
		'    "text": "const answer = add(1, 2);",',
		'    "language": "typescript",',
		'    "range": {"start": {"line": 0, "column": 0}, "end": {"line": 0, "column": 24}},',
		'    "metaVariables": {',
		'        "single": {"VAR": {"text": "answer"}},',
		'        "multi": {"ARGS": [{"text": "1"}, {"text": "2"}]}',
		'    }',
		'}))',
		'print(json.dumps({',
		'    "file": "../outside.ts",',
		'    "text": "const escaped = 1;",',
		'    "range": {"start": {"line": 0, "column": 0}, "end": {"line": 0, "column": 18}}',
		'}))',
		'print(json.dumps({',
		'    "file": ".git/secret.ts",',
		'    "text": "const bad = 1;",',
		'    "range": {"start": {"line": 0, "column": 0}, "end": {"line": 0, "column": 14}}',
		'}))',
	].join('\n')
	mock_bin := write_mock_ast_grep_wrapper(base, mock_script) or { panic(err) }

	res := workspace_structural_search(workspace, StructuralSearchOptions{
		pattern:         'const \$VAR = add(\$\$\$ARGS)'
		lang:            'ts'
		path:            'src'
		ast_grep_binary: mock_bin
	}) or { panic(err) }
	assert res.ast_grep_used
	assert res.engine == 'ast-grep'
	assert res.language == 'typescript'
	assert res.path == 'src'
	assert res.matches.len == 1
	assert res.matches[0].path == 'src/index.ts'
	assert res.matches[0].line == 1
	assert res.matches[0].col == 1
	assert res.matches[0].metavariables['VAR'] == 'answer'
	assert res.matches[0].metavariables['ARGS'] == '1, 2'
}

fn test_structural_search_ast_grep_timeout_kills_process_cleanly() {
	base := os.join_path(os.temp_dir(), 'veasel-struct-timeout-${os.getpid()}-${time.now().unix_nano()}')
	workspace := os.join_path(base, 'repo')
	os.mkdir_all(workspace) or { panic(err) }
	defer {
		os.rmdir_all(base) or {}
	}
	os.write_file(os.join_path(workspace, 'main.ts'), 'const x = 1;\n') or { panic(err) }

	slow_script := [
		'import time',
		'time.sleep(5)',
	].join('\n')
	slow_bin := write_mock_ast_grep_wrapper(base, slow_script) or { panic(err) }

	started := time.now()
	if _ := workspace_structural_search(workspace, StructuralSearchOptions{
		pattern:         'const \$VAR = \$VAL'
		lang:            'ts'
		ast_grep_binary: slow_bin
		timeout:         120 * time.millisecond
	}) {
		assert false, 'expected slow ast-grep process to time out'
	} else {
		assert err.msg().contains('timed out')
	}
	assert time.since(started) < 3 * time.second
}

fn test_structural_search_agent_tool_batch_policy_and_http_session_scoping() {
	base := os.join_path(os.temp_dir(), 'veasel-struct-http-${os.getpid()}-${time.now().unix_nano()}')
	workspace := os.join_path(base, 'repo')
	unregistered := os.join_path(base, 'unregistered')
	plugins := os.join_path(base, 'plugins')
	os.mkdir_all(os.join_path(workspace, 'src')) or { panic(err) }
	os.mkdir_all(unregistered) or { panic(err) }
	os.mkdir_all(plugins) or { panic(err) }
	defer {
		os.rmdir_all(base) or {}
	}

	os.write_file(os.join_path(workspace, 'src', 'handler.v'), 'fn handle_ping(req string) string {\n\treturn req\n}\n') or {
		panic(err)
	}
	os.write_file(os.join_path(unregistered, 'other.v'), 'fn secret_unregistered(x int) {}\n') or {
		panic(err)
	}

	// Execution policy & parallel read-only classification.
	assert execution_tool_class('workspace_structural_search') == 'read'
	assert agent_tool_allows_parallel_readonly('workspace_structural_search')
	assert agent_tool_is_readonly_exploration('workspace_structural_search')

	mut store := open_store(os.join_path(base, 'veasel.db')) or { panic(err) }
	defer {
		store.close() or {}
	}
	session := store.create_session(SessionInput{
		title:     'Structural Search Session'
		directory: workspace
	}) or { panic(err) }
	mut app := new_app(store, plugins)
	defer {
		app.close()
	}

	// 1. Agent tool execution.
	call := ProviderToolCall{
		id:       'call-struct-1'
		function: ProviderFunctionCall{
			name:      'workspace_structural_search'
			arguments: '{"pattern":"fn \$NAME(\$\$\$ARGS)","lang":"v"}'
		}
	}
	raw_tool := execute_workspace_agent_tool(app, workspace, session.id, call)
	tool_decoded := json2.decode[StructuralSearchResult](raw_tool) or { panic(err) }
	assert tool_decoded.matches.len == 1
	assert tool_decoded.matches[0].path == 'src/handler.v'
	assert tool_decoded.matches[0].metavariables['NAME'] == 'handle_ping'
	assert tool_decoded.matches[0].metavariables['ARGS'] == 'req string'

	// 2. batch_read_tools integration + policy deny enforcement.
	batch_res := execute_batch_read_tools(workspace, [
		BatchReadToolCall{
			id:        's1'
			tool:      'workspace_structural_search'
			arguments: {
				'pattern': json2.Any('fn \$NAME(\$\$\$ARGS)')
				'lang':    json2.Any('v')
			}
		},
	], ExecutionPolicyTurn{
		mode:        .ask
		interactive: false
	}) or { panic(err) }
	assert batch_res.succeeded_calls == 1
	assert batch_res.results[0].ok
	assert batch_res.results[0].output.contains('handle_ping')

	denied_batch := execute_batch_read_tools(workspace, [
		BatchReadToolCall{
			id:        's_denied'
			tool:      'workspace_structural_search'
			arguments: {
				'pattern': json2.Any('fn \$NAME(\$\$\$ARGS)')
				'path':    json2.Any('src/handler.v')
			}
		},
	], ExecutionPolicyTurn{
		mode:        .ask
		interactive: false
		deny_rules:  ['read(src/*)']
	}) or { panic(err) }
	assert denied_batch.failed_calls == 1
	assert !denied_batch.results[0].ok
	assert denied_batch.results[0].error.contains('denied by execution policy')

	// 3. HTTP routes: GET /v1/capabilities and session-scoped POST /v1/workspace/structural-search.
	data_dir := os.join_path(base, 'data')
	os.mkdir_all(data_dir) or { panic(err) }
	init_api_auth(data_dir) or { panic(err) }
	mut auth := api_auth_state()
	defer {
		auth.reset()
	}
	token := read_token_file(api_token_path(data_dir)) or { panic(err) }

	server, server_thread, port := start_structural_search_http_server(app) or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	mut hdr := http.new_header()
	hdr.set(.authorization, 'Bearer ${token}')
	hdr.set(.content_type, 'application/json')

	caps_resp := http.fetch(url: 'http://127.0.0.1:${port}/v1/capabilities', header: hdr) or {
		panic(err)
	}
	assert caps_resp.status_code == 200
	assert caps_resp.body.contains('"structural_search"')

	ok_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/workspace/structural-search'
		method: .post
		header: hdr
		data:   '{"session_id":"${session.id}","pattern":"fn \$NAME(\$\$\$ARGS)","lang":"v"}'
	) or { panic(err) }
	assert ok_resp.status_code == 200, ok_resp.body
	http_decoded := json2.decode[StructuralSearchResult](ok_resp.body) or { panic(err) }
	assert http_decoded.matches.len == 1
	assert http_decoded.matches[0].path == 'src/handler.v'
	assert http_decoded.matches[0].metavariables['NAME'] == 'handle_ping'

	// Unregistered directory must be rejected (session-scoped).
	unreg_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/workspace/structural-search'
		method: .post
		header: hdr
		data:   json2.encode(StructuralSearchInput{
			directory: unregistered
			pattern:   'fn \$NAME(\$\$\$ARGS)'
		})
	) or { panic(err) }
	assert unreg_resp.status_code == 400

	// Missing session_id and directory must be rejected.
	empty_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/workspace/structural-search'
		method: .post
		header: hdr
		data:   '{"pattern":"fn \$NAME(\$\$\$ARGS)"}'
	) or { panic(err) }
	assert empty_resp.status_code == 400

	// Unknown session_id must return 404.
	missing_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/workspace/structural-search'
		method: .post
		header: hdr
		data:   '{"session_id":"does-not-exist","pattern":"fn \$NAME(\$\$\$ARGS)"}'
	) or { panic(err) }
	assert missing_resp.status_code == 404
}
