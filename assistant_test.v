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

struct AssistantHTTPTestServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut s AssistantHTTPTestServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

@['/v1/assistant/session'; get]
pub fn (mut s AssistantHTTPTestServer) get_assistant_session(mut ctx Context) veb.Result {
	return s.app.get_assistant_session(mut ctx)
}

@['/v1/assistant/session/reset'; post]
pub fn (mut s AssistantHTTPTestServer) reset_assistant_session(mut ctx Context) veb.Result {
	return s.app.reset_assistant_session(mut ctx)
}

@['/v1/assistant/messages'; post]
pub fn (mut s AssistantHTTPTestServer) post_assistant_message(mut ctx Context) veb.Result {
	return s.app.post_assistant_message(mut ctx)
}

@['/v1/assistant/state'; get]
pub fn (mut s AssistantHTTPTestServer) get_assistant_state(mut ctx Context) veb.Result {
	return s.app.get_assistant_state(mut ctx)
}

@['/v1/assistant/manifest/sync'; post]
pub fn (mut s AssistantHTTPTestServer) post_assistant_manifest_sync(mut ctx Context) veb.Result {
	return s.app.post_assistant_manifest_sync(mut ctx)
}

@['/v1/assistant/tools/execute'; post]
pub fn (mut s AssistantHTTPTestServer) post_assistant_execute_tool(mut ctx Context) veb.Result {
	return s.app.post_assistant_execute_tool(mut ctx)
}

@['/v1/sessions'; get]
pub fn (mut s AssistantHTTPTestServer) list_sessions(mut ctx Context) veb.Result {
	return s.app.list_sessions(mut ctx)
}

@['/v1/sessions/:id/fork'; post]
pub fn (mut s AssistantHTTPTestServer) fork_session(mut ctx Context, id string) veb.Result {
	return s.app.fork_session(mut ctx, id)
}

@['/v1/capabilities'; get]
pub fn (mut s AssistantHTTPTestServer) capabilities(mut ctx Context) veb.Result {
	return s.app.capabilities(mut ctx)
}

fn run_assistant_http_test_server(mut srv AssistantHTTPTestServer) {
	veb.run_at[AssistantHTTPTestServer, Context](mut srv,
		host:   '127.0.0.1'
		family: .ip
		port:   srv.port
	) or { panic(err) }
}

fn assistant_test_free_port() int {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	return port
}

struct AssistantTestEnv {
	root             string
	data_dir         string
	plugin_dir       string
	manifest_path    string
	token            string
	port             int
	store            &Store
	app              &App
	server           &veb.Server
	server_thread    thread
	prior_manifest   ?string
	prior_auto_edit  ?string
	prior_autonomous ?string
	prior_api_token  ?string
}

fn new_assistant_test_env(prefix string, force_disable_auto_edit bool) &AssistantTestEnv {
	root := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	data_dir := os.join_path(root, 'data')
	plugin_dir := os.join_path(root, 'plugins')
	manifest_path := os.join_path(root, 'veasel.manifest.json')
	os.mkdir_all(data_dir, mode: 0o700) or { panic(err) }
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }

	prior_manifest := os.getenv_opt('VEASEL_MANIFEST_PATH')
	os.setenv('VEASEL_MANIFEST_PATH', manifest_path, true)

	prior_auto_edit := os.getenv_opt('VEASEL_ALLOW_AUTO_EDIT')
	prior_autonomous := os.getenv_opt('VEASEL_ALLOW_AUTONOMOUS_EXECUTION')
	if force_disable_auto_edit {
		os.unsetenv('VEASEL_ALLOW_AUTO_EDIT')
		os.unsetenv('VEASEL_ALLOW_AUTONOMOUS_EXECUTION')
	}

	prior_api_token := os.getenv_opt(api_token_env)
	os.unsetenv(api_token_env)
	init_api_auth(data_dir) or { panic(err) }
	token := read_token_file(api_token_path(data_dir)) or { panic(err) }

	mut store := open_store(os.join_path(data_dir, 'veasel.sqlite3')) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	port := assistant_test_free_port()
	mut srv := &AssistantHTTPTestServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_assistant_http_test_server(mut srv)
	server := <-srv.server_ready
	server.wait_till_running() or { panic(err) }

	return &AssistantTestEnv{
		root:             root
		data_dir:         data_dir
		plugin_dir:       plugin_dir
		manifest_path:    manifest_path
		token:            token
		port:             port
		store:            store
		app:              app
		server:           server
		server_thread:    server_thread
		prior_manifest:   prior_manifest
		prior_auto_edit:  prior_auto_edit
		prior_autonomous: prior_autonomous
		prior_api_token:  prior_api_token
	}
}

fn (mut env AssistantTestEnv) close() {
	env.server.shutdown(timeout: 5 * time.second) or {}
	env.server_thread.wait()
	env.app.close()
	mut st := env.store
	st.close() or {}
	mut auth := api_auth_state()
	auth.reset()
	if val := env.prior_manifest {
		os.setenv('VEASEL_MANIFEST_PATH', val, true)
	} else {
		os.unsetenv('VEASEL_MANIFEST_PATH')
	}
	if val := env.prior_auto_edit {
		os.setenv('VEASEL_ALLOW_AUTO_EDIT', val, true)
	} else {
		os.unsetenv('VEASEL_ALLOW_AUTO_EDIT')
	}
	if val := env.prior_autonomous {
		os.setenv('VEASEL_ALLOW_AUTONOMOUS_EXECUTION', val, true)
	} else {
		os.unsetenv('VEASEL_ALLOW_AUTONOMOUS_EXECUTION')
	}
	if val := env.prior_api_token {
		os.setenv(api_token_env, val, true)
	} else {
		os.unsetenv(api_token_env)
	}
	os.rmdir_all(env.root) or {}
}

fn (env &AssistantTestEnv) http_req(method http.Method, path string, body string, extra_headers map[string]string) http.Response {
	mut hdr := http.new_header()
	hdr.set(.authorization, 'Bearer ${env.token}')
	hdr.set(.content_type, 'application/json')
	for k, v in extra_headers {
		hdr.add_custom(k, v) or {}
	}
	return http.fetch(
		url:    'http://127.0.0.1:${env.port}${path}'
		method: method
		header: hdr
		data:   body
	) or { panic(err) }
}

struct AssistantMockStep {
	tool_calls []OpenAIStreamToolCallDelta
	content    string
}

struct AssistantMockOpenAIFixture {
mut:
	mu             sync.Mutex
	hits           int
	request_bodies []string
	steps          []AssistantMockStep
	block_hit      int
	entered_block  chan bool
	release_block  chan bool
}

fn assistant_mock_tool_call(index int, id string, name string, arguments string) OpenAIStreamToolCallDelta {
	return OpenAIStreamToolCallDelta{
		index:    index
		id:       id
		type:     'function'
		function: OpenAIStreamFunctionDelta{
			name:      name
			arguments: arguments
		}
	}
}

fn (mut f AssistantMockOpenAIFixture) handle(request http.Request) http.Response {
	f.mu.lock()
	f.hits++
	hit := f.hits
	f.request_bodies << request.data
	step := if hit <= f.steps.len {
		f.steps[hit - 1]
	} else {
		AssistantMockStep{
			content: 'Fallback assistant reply.'
		}
	}
	should_block := f.block_hit > 0 && hit == f.block_hit
	f.mu.unlock()

	if should_block {
		f.entered_block <- true
		_ = <-f.release_block
	}

	chunk := if step.tool_calls.len > 0 {
		OpenAIStreamChunk{
			choices: [OpenAIStreamChoice{
				delta: OpenAIStreamDelta{
					tool_calls: step.tool_calls
				}
			}]
		}
	} else {
		OpenAIStreamChunk{
			choices: [OpenAIStreamChoice{
				delta: OpenAIStreamDelta{
					content: step.content
				}
			}]
		}
	}
	usage_chunk := OpenAIStreamChunk{
		usage: OpenAIUsage{
			prompt_tokens:     i64(120)
			completion_tokens: i64(30)
			total_tokens:      i64(150)
		}
	}
	mut response := http.Response{}
	response.set_status(.ok)
	response.header.set(.content_type, 'text/event-stream')
	response.body = 'data: ${json2.encode(chunk)}\n\ndata: ${json2.encode(usage_chunk)}\n\ndata: [DONE]\n\n'
	return response
}

fn start_assistant_mock_openai(mut fixture AssistantMockOpenAIFixture) (&http.Server, thread) {
	mut server := &http.Server{
		accept_timeout:       100 * time.millisecond
		handler:              fixture
		addr:                 '127.0.0.1:0'
		show_startup_message: false
	}
	server_thread := spawn server.listen_and_serve()
	server.wait_till_running() or {
		server.stop()
		server_thread.wait()
		panic(err)
	}
	return server, server_thread
}

fn test_assistant_migration_68_and_session_isolation() {
	mut env := new_assistant_test_env('veasel-asst-mig68', true)
	defer { env.close() }

	// Verify Migration 68 created session_kind column and schema version >= 68.
	mut st := env.store
	st.mu.lock()
	cols := st.db.exec('PRAGMA table_info(sessions)') or { panic(err) }
	mig_rows := st.db.exec('SELECT MAX(version) FROM schema_migrations') or { panic(err) }
	st.mu.unlock()
	assert cols.any(it.val(1) == 'session_kind')
	assert mig_rows.len == 1 && mig_rows[0].val(0).int() >= 68

	ws_dir := os.join_path(env.root, 'workspace')
	os.mkdir_all(ws_dir) or { panic(err) }
	ws_sess := st.create_session(SessionInput{
		title:     'Normal Workspace Session'
		directory: ws_dir
	}) or { panic(err) }
	assert ws_sess.session_kind == session_kind_workspace

	// GET /v1/assistant/session idempotently returns singleton veasel_assistant session.
	r1 := env.http_req(.get, '/v1/assistant/session', '', {})
	assert r1.status_code == 200
	s1 := json2.decode[AssistantSessionResponse](r1.body) or { panic(err) }
	assert s1.ok
	assert s1.session.session_kind == session_kind_veasel_assistant
	assert s1.session.title == assistant_session_title
	assert s1.session.permission_mode == 'accept-edits'

	r2 := env.http_req(.get, '/v1/assistant/session', '', {})
	assert r2.status_code == 200
	s2 := json2.decode[AssistantSessionResponse](r2.body) or { panic(err) }
	assert s2.session.id == s1.session.id

	// GET /v1/sessions defaults to kind=workspace, isolating veasel_assistant.
	ws_list_resp := env.http_req(.get, '/v1/sessions', '', {})
	assert ws_list_resp.status_code == 200
	ws_list := json2.decode[[]Session](ws_list_resp.body) or { panic(err) }
	assert ws_list.len == 1
	assert ws_list[0].id == ws_sess.id

	asst_list_resp := env.http_req(.get, '/v1/sessions?kind=veasel_assistant', '', {})
	assert asst_list_resp.status_code == 200
	asst_list := json2.decode[[]Session](asst_list_resp.body) or { panic(err) }
	assert asst_list.len == 1
	assert asst_list[0].id == s1.session.id

	all_list_resp := env.http_req(.get, '/v1/sessions?kind=all', '', {})
	assert all_list_resp.status_code == 200
	all_list := json2.decode[[]Session](all_list_resp.body) or { panic(err) }
	assert all_list.len == 2

	// POST /v1/sessions/:id/fork rejects veasel_assistant with 400 Bad Request.
	fork_resp := env.http_req(.post, '/v1/sessions/${s1.session.id}/fork', '{}', {})
	assert fork_resp.status_code == 400
	fork_err := json2.decode[APIError](fork_resp.body) or { panic(err) }
	assert fork_err.error.contains('veasel_assistant')

	// POST /v1/assistant/session/reset returns 409 Conflict when an active turn (queued/running/cancelling) exists.
	mut fixture := &AssistantMockOpenAIFixture{
		steps:         [
			AssistantMockStep{
				content: 'Done blocking.'
			},
		]
		block_hit:     1
		entered_block: chan bool{cap: 1}
		release_block: chan bool{cap: 1}
	}
	mut mock_srv, mock_thread := start_assistant_mock_openai(mut fixture)
	defer {
		mock_srv.stop()
		mock_thread.wait()
	}
	env.app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'mock-model'
		base_url: 'http://${mock_srv.addr}/v1'
		api_key:  'mock-key-secret'
	}) or { panic(err) }

	async_resp := env.http_req(.post, '/v1/assistant/messages', '{"content":"Hold turn open"}', {
		'Prefer': 'respond-async'
	})
	assert async_resp.status_code == 202
	_ = <-fixture.entered_block

	conflict_live := env.http_req(.post, '/v1/assistant/session/reset', '{}', {})
	assert conflict_live.status_code == 409

	fixture.release_block <- true
	// Wait for async turn operation to leave active registry & DB state.
	for _ in 0 .. 100 {
		if !env.app.session_has_active_turn(s1.session.id) {
			ops := st.list_session_operations(s1.session.id) or { []SessionOperation{} }
			if ops.len > 0 && ops[0].status !in ['queued', 'running', 'cancelling'] {
				break
			}
		}
		time.sleep(20 * time.millisecond)
	}

	// Verify queued and cancelling statuses in session_operations also yield 409 Conflict.
	for active_status in ['queued', 'running', 'cancelling'] {
		op_id := uuid.new_v4().str()
		st.mu.lock()
		_ = st.db.exec_param_many('INSERT INTO session_operations (id, session_id, status) VALUES (?, ?, ?)', [
			op_id,
			s1.session.id,
			active_status,
		]) or { panic(err) }
		st.mu.unlock()
		conflict_row := env.http_req(.post, '/v1/assistant/session/reset', '{}', {})
		assert conflict_row.status_code == 409, 'expected 409 for status ${active_status}'
		st.mu.lock()
		_ = st.db.exec_param('DELETE FROM session_operations WHERE id = ?', op_id) or { panic(err) }
		st.mu.unlock()
	}

	// Idle reset succeeds and creates a fresh veasel_assistant session.
	reset_resp := env.http_req(.post, '/v1/assistant/session/reset', '{}', {})
	assert reset_resp.status_code == 200
	reset_data := json2.decode[AssistantResetResponse](reset_resp.body) or { panic(err) }
	assert reset_data.ok
	assert reset_data.session.id != s1.session.id
	assert reset_data.session.session_kind == session_kind_veasel_assistant

	after_reset := json2.decode[AssistantSessionResponse](env.http_req(.get, '/v1/assistant/session',
		'', {}).body) or { panic(err) }
	assert after_reset.session.id == reset_data.session.id
}

fn test_assistant_mock_openai_qa_mutations_and_plan_mode() {
	mut env := new_assistant_test_env('veasel-asst-e2e', true)
	defer { env.close() }

	// Confirm workspace auto_edit is OFF.
	assert !env.app.auto_edit_allowed()
	assert !env.app.autonomous_allowed()

	mut st := env.store
	seed_repo := os.join_path(env.root, 'disk-repos', 'seed-repo')
	extra_repo := os.join_path(env.root, 'disk-repos', 'extra-repo')
	extra_dir := os.join_path(env.root, 'disk-media')
	os.mkdir_all(seed_repo) or { panic(err) }
	os.mkdir_all(extra_repo) or { panic(err) }
	os.mkdir_all(extra_dir) or { panic(err) }
	sentinel_path := os.join_path(extra_dir, 'keep-me.txt')
	os.write_file(sentinel_path, 'do not touch') or { panic(err) }

	_ = st.upsert_universal_project(UniversalProject{
		id:                'seed-proj'
		name:              'Seed Project'
		kind:              'engineering'
		public_visibility: 'private'
		target:            seed_repo
		repositories:      [
			ProjectRepositorySpec{
				name: 'seed-repo'
				path: seed_repo
			},
		]
	}) or { panic(err) }

	secret_key := 'sk-super-secret-token-99999'
	mut fixture := &AssistantMockOpenAIFixture{
		steps: [
			// Turn 1 (Q&A): invoke veasel_overview, veasel_list_projects, veasel_get_config -> final reply
			AssistantMockStep{
				tool_calls: [
					assistant_mock_tool_call(0, 'call-qa-1', 'veasel_overview', '{}'),
					assistant_mock_tool_call(1, 'call-qa-2', 'veasel_list_projects', '{}'),
					assistant_mock_tool_call(2, 'call-qa-3', 'veasel_get_config', '{}'),
				]
			},
			AssistantMockStep{
				content: 'Veasel currently manages 1 project (seed-proj) with secrets redacted.'
			},
			// Turn 2 (Mutations without workspace allow_auto_edit): group + project + links + sync manifest
			AssistantMockStep{
				tool_calls: [
					assistant_mock_tool_call(0, 'call-mut-1', 'veasel_manage_project_group',
						'{"action":"upsert","id":"core-platforms","name":"Core Platforms","description":"Flagship ecosystems"}'),
				]
			},
			AssistantMockStep{
				tool_calls: [
					assistant_mock_tool_call(0, 'call-mut-2', 'veasel_upsert_project',
						'{"id":"hornero-os","name":"HorneroOS","kind":"multidisciplinary","group_id":"core-platforms","public_visibility":"public","social_enabled":true,"target":"${seed_repo}","repositories":[{"name":"seed-repo","path":"${seed_repo}"}]}'),
				]
			},
			AssistantMockStep{
				tool_calls: [
					assistant_mock_tool_call(0, 'call-mut-3', 'veasel_update_project_links',
						'{"project_id":"hornero-os","add_repos":[{"name":"extra-repo","path":"${extra_repo}"}],"add_dirs":["${extra_dir}"]}'),
				]
			},
			AssistantMockStep{
				tool_calls: [
					assistant_mock_tool_call(0, 'call-mut-4', 'veasel_sync_manifest', '{"action":"export"}'),
				]
			},
			AssistantMockStep{
				content: 'Created core-platforms and hornero-os, linked extra-repo and disk-media, and synced manifest.'
			},
			// Turn 3 (Plan mode): attempt read (succeeds) and write (blocked)
			AssistantMockStep{
				tool_calls: [
					assistant_mock_tool_call(0, 'call-plan-read', 'veasel_overview', '{}'),
					assistant_mock_tool_call(1, 'call-plan-write', 'veasel_delete_project',
						'{"id":"hornero-os"}'),
				]
			},
			AssistantMockStep{
				content: 'Plan mode is read-only; mutations are disabled.'
			},
		]
	}
	mut mock_srv, mock_thread := start_assistant_mock_openai(mut fixture)
	defer {
		mock_srv.stop()
		mock_thread.wait()
	}

	env.app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'mock-assistant'
		base_url: 'http://${mock_srv.addr}/v1'
		api_key:  secret_key
	}) or { panic(err) }

	// 1. Q&A Turn
	qa_resp := env.http_req(.post, '/v1/assistant/messages', '{"content":"Summarize Veasel projects and config"}',
		{})
	assert qa_resp.status_code == 200
	qa_exchange := json2.decode[ChatExchange](qa_resp.body) or { panic(err) }
	qa_reply := qa_exchange.messages.last().content
	assert qa_reply.contains('seed-proj')
	assert !qa_reply.contains(secret_key)

	// Verify tool outputs sent back to LLM included overview, projects, redacted config, and zero secrets.
	fixture.mu.lock()
	qa_second_req := fixture.request_bodies[1]
	fixture.mu.unlock()
	qa_req2 := json2.decode[OpenAIRequest](qa_second_req) or { panic(err) }
	qa_tool_msgs := qa_req2.messages.filter(it.role == 'tool')
	assert qa_tool_msgs.len == 3
	assert qa_tool_msgs.any(it.content.contains('"secrets_redacted":true'))
	assert qa_tool_msgs.any(it.content.contains('seed-proj'))
	assert !qa_second_req.contains(secret_key)

	// 2. Write Mutations Turn (WITHOUT workspace allow_auto_edit)
	mut_resp := env.http_req(.post, '/v1/assistant/messages',
		'{"content":"Create core-platforms group, upsert hornero-os, link extra-repo and disk-media, and sync manifest"}',
		{})
	assert mut_resp.status_code == 200
	mut_exchange := json2.decode[ChatExchange](mut_resp.body) or { panic(err) }
	assert mut_exchange.messages.last().content.contains('hornero-os')

	// Verify SQLite persistence.
	groups := st.list_project_groups() or { panic(err) }
	assert groups.any(it.id == 'core-platforms' && it.name == 'Core Platforms')
	proj := st.get_universal_project('hornero-os') or { panic(err) }
	assert proj.group_id == 'core-platforms'
	assert proj.public_visibility == 'public'
	assert proj.social_enabled
	assert proj.repositories.len == 2
	assert proj.directories == [extra_dir]

	// Verify VEASEL_MANIFEST_PATH persistence and disk directory untouched.
	assert os.is_file(env.manifest_path)
	manifest_raw := os.read_file(env.manifest_path) or { panic(err) }
	assert manifest_raw.contains('core-platforms')
	assert manifest_raw.contains('hornero-os')
	assert os.is_dir(extra_dir)
	assert os.read_file(sentinel_path) or { panic(err) } == 'do not touch'

	// 3. Plan Mode (permission_mode: 'plan') blocks write veasel_* tools while permitting read veasel_* tools.
	plan_resp := env.http_req(.post, '/v1/assistant/messages',
		'{"content":"Inspect overview and try deleting hornero-os","permission_mode":"plan"}',
		{})
	assert plan_resp.status_code == 200

	fixture.mu.lock()
	plan_req_idx := fixture.request_bodies.len - 2
	plan_req_raw := fixture.request_bodies[plan_req_idx]
	plan_followup_raw := fixture.request_bodies[plan_req_idx + 1]
	fixture.mu.unlock()

	plan_req := json2.decode[OpenAIRequest](plan_req_raw) or { panic(err) }
	plan_tool_names := plan_req.tools.map(it.function.name)
	for ro_name in veasel_assistant_readonly_tool_names() {
		assert ro_name in plan_tool_names, 'missing read tool ${ro_name} in plan mode'
	}
	for wr_name in veasel_assistant_write_tool_names() {
		assert wr_name !in plan_tool_names, 'write tool ${wr_name} must not be advertised in plan mode'
	}
	assert plan_followup_raw.contains('disabled while assistant session is in plan mode')
		|| plan_followup_raw.contains('not available in the current progress phase')
	// hornero-os must still exist in SQLite.
	still_there := st.get_universal_project('hornero-os') or { panic(err) }
	assert still_there.id == 'hornero-os'

	// Direct /v1/assistant/tools/execute endpoint also enforces plan mode on plan-mode assistant sessions.
	plan_sess := st.create_session(SessionInput{
		title:           'Plan Assistant Check'
		directory:       env.data_dir
		permission_mode: 'plan'
		session_kind:    session_kind_veasel_assistant
	}) or { panic(err) }
	exec_write_plan := env.http_req(.post, '/v1/assistant/tools/execute',
		'{"name":"veasel_delete_project","arguments":{"id":"hornero-os"},"session_id":"${plan_sess.id}"}',
		{})
	assert exec_write_plan.status_code == 403
	exec_read_plan := env.http_req(.post, '/v1/assistant/tools/execute',
		'{"name":"veasel_overview","arguments":{},"session_id":"${plan_sess.id}"}', {})
	assert exec_read_plan.status_code == 200
}

fn test_assistant_scoping_security_and_offtopic_refusal() {
	mut env := new_assistant_test_env('veasel-asst-sec', true)
	defer { env.close() }

	mut st := env.store
	ws_dir := os.join_path(env.root, 'ws')
	os.mkdir_all(ws_dir) or { panic(err) }
	ws_sess := st.create_session(SessionInput{
		title:     'Workspace Coding Session'
		directory: ws_dir
	}) or { panic(err) }

	mut fixture := &AssistantMockOpenAIFixture{
		steps: [
			AssistantMockStep{
				content: 'I only manage Veasel state and cannot edit code or run shell commands. Switch to /focus or /code.'
			},
		]
	}
	mut mock_srv, mock_thread := start_assistant_mock_openai(mut fixture)
	defer {
		mock_srv.stop()
		mock_thread.wait()
	}

	env.app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'mock-sec'
		base_url: 'http://${mock_srv.addr}/v1'
		api_key:  'mock-sec-key'
	}) or { panic(err) }

	// Off-topic coding request triggers refusal contract & verifies strict 19-tool schema.
	resp := env.http_req(.post, '/v1/assistant/messages',
		'{"content":"Write a Python quicksort script and edit src/main.v"}', {})
	assert resp.status_code == 200
	exchange := json2.decode[ChatExchange](resp.body) or { panic(err) }
	assert exchange.messages.last().content.contains('/focus')
	assert exchange.messages.last().content.contains('/code')

	fixture.mu.lock()
	req_raw := fixture.request_bodies[0]
	fixture.mu.unlock()
	req := json2.decode[OpenAIRequest](req_raw) or { panic(err) }

	// System prompt contains strict refusal contract.
	assert req.messages.len >= 2
	assert req.messages[0].role == 'system'
	assert req.messages[0].content.contains('/focus')
	assert req.messages[0].content.contains('/code')
	assert req.messages[0].content.contains('NOT a general coding')

	// Tool schema contains ONLY the 19 veasel_* tools and ZERO workspace_*/subagent_*/agent_skill_* tools.
	expected_names := veasel_assistant_tool_names()
	assert expected_names.len == 19
	actual_names := req.tools.map(it.function.name)
	assert actual_names.len == 19
	for expected in expected_names {
		assert expected in actual_names
	}
	for name in actual_names {
		assert name.starts_with('veasel_')
		assert !name.starts_with('workspace_')
		assert !name.starts_with('subagent_')
		assert !name.starts_with('agent_skill_')
		assert !name.starts_with('mcp_')
	}

	// Workspace sessions cannot execute veasel_* tools.
	mut bg := vcontext.background()
	mut turn_ctx, cancel := vcontext.with_timeout(mut bg, 10 * time.second)
	defer { cancel() }
	mut skill_ctx := SessionSkillContext{}
	mut mcp_conns := []PluginMCPConnection{}
	blocked_ws := execute_agent_tool_if_allowed(env.app, mut turn_ctx, ws_dir, ws_sess.id,
		uuid.new_v4().str(), ProviderToolCall{
			id:       'call-ws-veasel'
			type:     'function'
			function: ProviderFunctionCall{
				name:      'veasel_overview'
				arguments: '{}'
			}
		}, mut skill_ctx, map[string]PluginMCPToolBinding{}, mut mcp_conns, ExecutionPolicyTurn{
			mode: .auto_edit
		}) or { panic(err) }
	assert blocked_ws.contains('only available in veasel_assistant sessions')

	// veasel_manage_session refuses deleting the active assistant session itself, while allowing workspace session deletion.
	asst_resp := json2.decode[AssistantSessionResponse](env.http_req(.get, '/v1/assistant/session',
		'', {}).body) or { panic(err) }
	self_del_res, self_del_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_session',
		'{"action":"delete","id":"${asst_resp.session.id}"}', asst_resp.session)
	assert !self_del_ok
	assert self_del_res.contains('cannot delete the currently active assistant session')
	_ = st.get_session(asst_resp.session.id) or { panic(err) }

	ws_del_res, ws_del_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_session',
		'{"action":"delete","id":"${ws_sess.id}"}', asst_resp.session)
	assert ws_del_ok, ws_del_res
	if _ := st.get_session(ws_sess.id) {
		assert false, 'workspace session should have been deleted'
	}

	// assistant_cli_approval_decider auto-allows veasel_* / veasel-assistant MCP tools (respecting plan_mode)
	// and fail-closed denies native CLI file/bash tools.
	facts_edit := new_turn_facts(true)
	decide_edit := env.app.assistant_cli_approval_decider(false, facts_edit)
	for allowed_name in ['veasel_overview', 'veasel_upsert_project',
		'mcp__veasel-assistant__veasel_overview', 'mcp__veasel-assistant__veasel_upsert_project',
		'veasel-assistant/veasel_sync_manifest', 'veasel-assistant:veasel_delete_project'] {
		assert decide_edit('req-1', allowed_name, '{}'), 'expected ${allowed_name} allowed in edit mode'
	}
	for denied_name in ['Bash', 'Edit', 'Write', 'Read', 'run_command', 'workspace_propose_file_edit',
		'mcp__other__tool'] {
		assert !decide_edit('req-2', denied_name, '{}'), 'expected ${denied_name} denied'
	}

	facts_plan := new_turn_facts(true)
	decide_plan := env.app.assistant_cli_approval_decider(true, facts_plan)
	assert decide_plan('req-3', 'veasel_overview', '{}')
	assert decide_plan('req-4', 'mcp__veasel-assistant__veasel_list_projects', '{}')
	assert !decide_plan('req-5', 'veasel_upsert_project', '{}')
	assert !decide_plan('req-6', 'mcp__veasel-assistant__veasel_upsert_project', '{}')
	assert !decide_plan('req-7', 'veasel-assistant/veasel_sync_manifest', '{}')
	assert !decide_plan('req-8', 'Bash', '{}')
	assert !decide_plan('req-9', 'Read', '{}')
}

fn test_assistant_offline_slash_commands_and_capabilities() {
	mut env := new_assistant_test_env('veasel-asst-offline', true)
	defer { env.close() }

	// Ensure NO LLM provider or API key is configured.
	if _ := env.app.model_config() {
		assert false, 'expected no model configured in fresh offline test env'
	}

	mut st := env.store
	_ = st.upsert_project_group(ProjectGroupInput{
		id:          'personal-ops'
		name:        'Personal Ops'
		description: 'Workstation and dotfiles'
	}, 'personal-ops') or { panic(err) }
	_ = st.upsert_universal_project(UniversalProject{
		id:                'agent-toolkit'
		name:              'Agent Toolkit'
		kind:              'multidisciplinary'
		group_id:          'personal-ops'
		public_visibility: 'public'
		target:            env.root
		directories:       [env.root]
	}) or { panic(err) }

	// GET /v1/capabilities advertises 'assistant.global'.
	caps_resp := env.http_req(.get, '/v1/capabilities', '', {})
	assert caps_resp.status_code == 200
	caps := json2.decode[Capabilities](caps_resp.body) or { panic(err) }
	assert 'assistant.global' in caps.features

	// Verify deterministic offline slash commands without any LLM configured.
	cases := [
		['/overview', 'Veasel Live Overview'],
		['/projects', 'agent-toolkit'],
		['/project agent-toolkit', 'Agent Toolkit'],
		['/sessions', 'Veasel Sessions'],
		['/config', 'Secrets Redacted'],
		['/sync-manifest', 'Synced Veasel manifest'],
		['/help', 'Deterministic offline commands'],
	]
	for pair in cases {
		cmd := pair[0]
		expected := pair[1]
		payload := json2.encode(ChatMessageInput{
			content: cmd
		})
		resp := env.http_req(.post, '/v1/assistant/messages', payload, {})
		assert resp.status_code == 200, 'slash command ${cmd} failed: ${resp.status_code} ${resp.body}'
		ex := json2.decode[ChatExchange](resp.body) or { panic(err) }
		assert ex.provider == 'veasel'
		assert ex.model == 'assistant-slash'
		assert ex.messages.len == 2
		assert ex.messages[0].role == 'user' && ex.messages[0].content == cmd
		assert ex.messages[1].role == 'assistant' && ex.messages[1].content.contains(expected), ex.messages[1].content
	}

	assert os.is_file(env.manifest_path)
	manifest_raw := os.read_file(env.manifest_path) or { panic(err) }
	assert manifest_raw.contains('agent-toolkit')

	// All 7 user+assistant exchanges (14 turns) persisted in the singleton assistant session.
	sess_resp := json2.decode[AssistantSessionResponse](env.http_req(.get, '/v1/assistant/session',
		'', {}).body) or { panic(err) }
	assert sess_resp.messages.len == 14
	assert sess_resp.state.project_count == 1
	assert sess_resp.state.group_count == 1
	assert sess_resp.state.manifest_exists
	assert sess_resp.state.manifest_in_sync
}

fn test_assistant_cli_parsing_and_mcp_jsonrpc_roundtrip() {
	// 1. parse_headless_assistant_args
	default_opts := parse_headless_assistant_args([]) or { panic(err) }
	assert !default_opts.has_prompt
	assert !default_opts.json
	assert !default_opts.reset
	assert !default_opts.autonomous
	assert int(default_opts.timeout / time.second) == 1800

	full_opts := parse_headless_assistant_args([
		'--prompt',
		'/overview',
		'--json',
		'--reset',
		'--autonomous',
		'--repl',
		'--timeout',
		'120',
	]) or { panic(err) }
	assert full_opts.has_prompt
	assert full_opts.prompt == '/overview'
	assert full_opts.json
	assert full_opts.reset
	assert full_opts.autonomous
	assert full_opts.repl
	assert int(full_opts.timeout / time.second) == 120

	short_opts := parse_headless_assistant_args(['-p', 'List projects']) or { panic(err) }
	assert short_opts.has_prompt && short_opts.prompt == 'List projects'

	for bad_args in [
		['--prompt', '   '],
		['-p', 'one', '--prompt', 'two'],
		['--timeout', '0'],
		['--timeout', '86401'],
		['--unknown-flag'],
	] {
		if _ := parse_headless_assistant_args(bad_args) {
			assert false, 'expected error for args ${bad_args}'
		}
	}
	if _ := parse_headless_assistant_args(['--help']) {
		assert false, 'expected help signal'
	} else {
		assert err.msg() == 'help'
	}

	// 2. MCP JSON-RPC round-trip via handle_assistant_mcp_frame + loopback HTTP executor
	mut env := new_assistant_test_env('veasel-asst-mcp', true)
	defer { env.close() }

	executor := fn [env] (name string, args_json string) (string, bool) {
		return assistant_mcp_loopback_execute(env.port, env.data_dir, name, args_json)
	}

	// initialize
	init_resp, init_send := handle_assistant_mcp_frame('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}}',
		executor)
	assert init_send
	init_map := json2.decode[map[string]json2.Any](init_resp) or { panic(err) }
	init_res := (init_map['result'] or { panic('missing result') }).as_map()
	assert (init_res['protocolVersion'] or { json2.Any('') }).str() == '2025-03-26'
	server_info := (init_res['serverInfo'] or { panic('missing serverInfo') }).as_map()
	assert (server_info['name'] or { json2.Any('') }).str() == 'veasel-assistant-mcp'

	// notifications/initialized produces no response
	notif_resp, notif_send := handle_assistant_mcp_frame('{"jsonrpc":"2.0","method":"notifications/initialized"}',
		executor)
	assert !notif_send && notif_resp == ''

	// tools/list returns all 19 veasel_* tools
	list_resp, list_send := handle_assistant_mcp_frame('{"jsonrpc":"2.0","id":2,"method":"tools/list"}',
		executor)
	assert list_send
	list_map := json2.decode[map[string]json2.Any](list_resp) or { panic(err) }
	list_res := (list_map['result'] or { panic('missing result') }).as_map()
	tools_arr := (list_res['tools'] or { panic('missing tools') }).as_array()
	assert tools_arr.len == 19
	mut mcp_names := []string{}
	for item in tools_arr {
		tm := item.as_map()
		mcp_names << (tm['name'] or { json2.Any('') }).str()
		assert 'inputSchema' in tm
	}
	for expected in veasel_assistant_tool_names() {
		assert expected in mcp_names
	}

	// tools/call executes veasel_manage_project_group through real loopback HTTP + SQLite
	call_resp, call_send := handle_assistant_mcp_frame('{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"veasel_manage_project_group","arguments":{"action":"upsert","id":"mcp-group","name":"MCP Group","description":"Created via MCP"}}}',
		executor)
	assert call_send
	call_map := json2.decode[map[string]json2.Any](call_resp) or { panic(err) }
	call_res := (call_map['result'] or { panic('missing result') }).as_map()
	assert !(call_res['isError'] or { json2.Any(true) }).bool()
	content_arr := (call_res['content'] or { panic('missing content') }).as_array()
	assert content_arr.len == 1
	text_out := (content_arr[0].as_map()['text'] or { json2.Any('') }).str()
	assert text_out.contains('mcp-group')

	mut st := env.store
	groups := st.list_project_groups() or { panic(err) }
	assert groups.any(it.id == 'mcp-group' && it.name == 'MCP Group')

	// Unknown tool returns JSON-RPC -32602
	unk_resp, unk_send := handle_assistant_mcp_frame('{"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"workspace_read_file","arguments":{}}}',
		executor)
	assert unk_send
	unk_map := json2.decode[map[string]json2.Any](unk_resp) or { panic(err) }
	unk_err := (unk_map['error'] or { panic('missing error') }).as_map()
	assert (unk_err['code'] or { json2.Any(0) }).int() == -32602

	// Invalid JSON returns JSON-RPC -32700 Parse error
	bad_resp, bad_send := handle_assistant_mcp_frame('{not-valid-json', executor)
	assert bad_send
	bad_map := json2.decode[map[string]json2.Any](bad_resp) or { panic(err) }
	bad_err := (bad_map['error'] or { panic('missing error') }).as_map()
	assert (bad_err['code'] or { json2.Any(0) }).int() == -32700
}

fn test_assistant_gate2_acp_call_mcp_tool_turn_plan_mode_and_fork_guard() {
	mut env := new_assistant_test_env('veasel-asst-gate2', true)
	defer { env.close() }

	// 1. agy ACP call_mcp_tool approval scoping (turn_outcome.v)
	facts_edit := new_turn_facts(true)
	decide_edit := env.app.assistant_cli_approval_decider(false, facts_edit)
	assert decide_edit('req-acp-1', 'call_mcp_tool',
		'{"Arguments":{},"ServerName":"veasel-assistant","ToolName":"veasel_overview"}')
	assert decide_edit('req-acp-2', 'call_mcp_tool',
		'{"Arguments":{},"ServerName":"veasel-assistant","ToolName":"veasel_upsert_project"}')

	// Plan mode allows read tool and denies write tool via call_mcp_tool
	facts_plan := new_turn_facts(true)
	decide_plan := env.app.assistant_cli_approval_decider(true, facts_plan)
	assert decide_plan('req-acp-3', 'call_mcp_tool',
		'{"Arguments":{},"ServerName":"veasel-assistant","ToolName":"veasel_overview"}')
	assert !decide_plan('req-acp-4', 'call_mcp_tool',
		'{"Arguments":{},"ServerName":"veasel-assistant","ToolName":"veasel_upsert_project"}')

	// Fail-closed deny for other ServerName, missing ToolName, malformed JSON, and native CLI tools
	for bad_input in [
		'{"Arguments":{},"ServerName":"other-mcp","ToolName":"veasel_overview"}',
		'{"Arguments":{},"ServerName":"veasel-assistant"}',
		'{malformed-json',
	] {
		assert !decide_edit('req-acp-bad', 'call_mcp_tool', bad_input)
		assert !decide_plan('req-acp-bad-plan', 'call_mcp_tool', bad_input)
	}
	for native_tool in ['Bash', 'Edit', 'Write', 'Read', 'run_command'] {
		assert !decide_edit('req-native', native_tool, '{}')
		assert !decide_plan('req-native-plan', native_tool, '{}')
	}

	// 2. Per-turn plan_mode enforcement in /v1/assistant/tools/execute (api.v + assistant_api.v)
	sess_resp := json2.decode[AssistantSessionResponse](env.http_req(.get, '/v1/assistant/session',
		'', {}).body) or { panic(err) }
	assert sess_resp.session.permission_mode == 'accept-edits'

	env.app.set_assistant_turn_plan_mode(sess_resp.session.id, true)
	ro_res := env.http_req(.post, '/v1/assistant/tools/execute',
		'{"name":"veasel_overview","arguments":{},"session_id":"${sess_resp.session.id}"}',
		{})
	assert ro_res.status_code == 200
	wr_blocked := env.http_req(.post, '/v1/assistant/tools/execute',
		'{"name":"veasel_manage_project_group","arguments":{"action":"upsert","id":"plan-blocked","name":"Plan Blocked"},"session_id":"${sess_resp.session.id}"}',
		{})
	assert wr_blocked.status_code == 403

	env.app.set_assistant_turn_plan_mode(sess_resp.session.id, false)
	wr_allowed := env.http_req(.post, '/v1/assistant/tools/execute',
		'{"name":"veasel_manage_project_group","arguments":{"action":"upsert","id":"plan-cleared","name":"Plan Cleared"},"session_id":"${sess_resp.session.id}"}',
		{})
	assert wr_allowed.status_code == 200
	mut st := env.store
	groups := st.list_project_groups() or { panic(err) }
	assert groups.any(it.id == 'plan-cleared')
	assert !groups.any(it.id == 'plan-blocked')

	// 3. fork_session_at_turn_with_checkpoint rejects veasel_assistant sessions (session_tree.v)
	if _ := st.fork_session_at_turn_with_checkpoint(sess_resp.session.id, 0, 'branch', '') {
		assert false, 'expected fork_session_at_turn_with_checkpoint to fail on veasel_assistant'
	} else {
		assert err.msg() == 'cannot fork veasel_assistant session'
	}
}
