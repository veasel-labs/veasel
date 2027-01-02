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

@['/v1/assistant/sessions'; get]
pub fn (mut s AssistantHTTPTestServer) list_assistant_sessions(mut ctx Context) veb.Result {
	return s.app.list_assistant_sessions(mut ctx)
}

@['/v1/assistant/sessions'; post]
pub fn (mut s AssistantHTTPTestServer) create_assistant_session_endpoint(mut ctx Context) veb.Result {
	return s.app.create_assistant_session_endpoint(mut ctx)
}

@['/v1/assistant/sessions/:id'; patch]
pub fn (mut s AssistantHTTPTestServer) patch_assistant_session(mut ctx Context, id string) veb.Result {
	return s.app.patch_assistant_session(mut ctx, id)
}

@['/v1/assistant/sessions/:id'; delete]
pub fn (mut s AssistantHTTPTestServer) delete_assistant_session(mut ctx Context, id string) veb.Result {
	return s.app.delete_assistant_session(mut ctx, id)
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

	// System prompt contains strict refusal contract and cross-project control plane tools.
	assert req.messages.len >= 2
	assert req.messages[0].role == 'system'
	assert req.messages[0].content.contains('/focus')
	assert req.messages[0].content.contains('/code')
	assert req.messages[0].content.contains('NOT a general coding')
	assert req.messages[0].content.contains('veasel_inspect_path')
	assert req.messages[0].content.contains('veasel_github_inspect')
	assert req.messages[0].content.contains('veasel_dispatch_session')
	assert req.messages[0].content.contains('veasel_list_social_opportunities')
	assert req.messages[0].content.contains('veasel_create_social_campaign')
	assert req.messages[0].content.contains('veasel_reconcile_social')

	// Tool schema contains ONLY the 31 veasel_* tools (14 readonly + 17 write) and ZERO workspace_*/subagent_*/agent_skill_* tools.
	expected_names := veasel_assistant_tool_names()
	assert veasel_assistant_readonly_tool_names().len == 14
	assert veasel_assistant_write_tool_names().len == 17
	assert expected_names.len == 31
	actual_names := req.tools.map(it.function.name)
	assert actual_names.len == 31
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
		'mcp__veasel_assistant.veasel_overview', 'mcp__veasel_assistant.veasel_list_projects',
		'mcp__veasel_assistant.veasel_list_social_opportunities',
		'mcp__veasel_assistant.veasel_create_social_campaign',
		'mcp__veasel-assistant.veasel_reconcile_social', 'veasel_assistant.veasel_list_social_campaigns',
		'veasel-assistant.veasel_create_social_opportunity', 'mcp_veasel_assistant.veasel_overview',
		'mcp_veasel-assistant.veasel_upsert_project', 'veasel-assistant/veasel_sync_manifest',
		'veasel-assistant:veasel_delete_project'] {
		assert decide_edit('req-1', allowed_name, '{}'), 'expected ${allowed_name} allowed in edit mode'
	}
	for denied_name in ['Bash', 'Edit', 'Write', 'Read', 'run_command', 'workspace_propose_file_edit',
		'mcp__other__tool', 'mcp__veasel_assistant.Bash', 'mcp__other.veasel_overview'] {
		assert !decide_edit('req-2', denied_name, '{}'), 'expected ${denied_name} denied'
	}

	facts_plan := new_turn_facts(true)
	decide_plan := env.app.assistant_cli_approval_decider(true, facts_plan)
	assert decide_plan('req-3', 'veasel_overview', '{}')
	assert decide_plan('req-4', 'mcp__veasel-assistant__veasel_list_projects', '{}')
	assert decide_plan('req-4b', 'mcp__veasel_assistant.veasel_overview', '{}')
	assert decide_plan('req-4c', 'mcp__veasel_assistant.veasel_list_social_opportunities', '{}')
	assert decide_plan('req-4d', 'mcp__veasel-assistant.veasel_reconcile_social', '{}')
	assert decide_plan('req-4e', 'veasel_assistant.veasel_list_social_campaigns', '{}')
	assert !decide_plan('req-5', 'veasel_upsert_project', '{}')
	assert !decide_plan('req-6', 'mcp__veasel-assistant__veasel_upsert_project', '{}')
	assert !decide_plan('req-6b', 'mcp__veasel_assistant.veasel_upsert_project', '{}')
	assert !decide_plan('req-6c', 'mcp__veasel_assistant.veasel_create_social_campaign', '{}')
	assert !decide_plan('req-6d', 'mcp_veasel-assistant.veasel_create_social_opportunity', '{}')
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

	// tools/list returns all 31 veasel_* tools
	list_resp, list_send := handle_assistant_mcp_frame('{"jsonrpc":"2.0","id":2,"method":"tools/list"}',
		executor)
	assert list_send
	list_map := json2.decode[map[string]json2.Any](list_resp) or { panic(err) }
	list_res := (list_map['result'] or { panic('missing result') }).as_map()
	tools_arr := (list_res['tools'] or { panic('missing tools') }).as_array()
	assert tools_arr.len == 31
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

fn test_assistant_project_status_and_inspect_path_security() {
	mut env := new_assistant_test_env('veasel-asst-inspect', true)
	defer { env.close() }

	sess_resp := json2.decode[AssistantSessionResponse](env.http_req(.get, '/v1/assistant/session',
		'', {}).body) or { panic(err) }
	sess := sess_resp.session

	repo_dir := os.join_path(env.root, 'proj-repo')
	outside_dir := os.join_path(env.root, 'outside-dir')
	fake_home := os.join_path(env.root, 'fake-home')
	dotfiles_dir := os.join_path(fake_home, '.dotfiles')
	ai_ws_dir := os.join_path(fake_home, '.ai-workspace')
	cfg_veasel_dir := os.join_path(fake_home, '.config', 'veasel')
	for d in [repo_dir, outside_dir, dotfiles_dir, ai_ws_dir, cfg_veasel_dir] {
		os.mkdir_all(d) or { panic(err) }
	}
	os.write_file(os.join_path(repo_dir, 'README.md'), 'Hello Veasel\nLine 2') or { panic(err) }
	os.write_file(os.join_path(repo_dir, 'large.txt'), 'A'.repeat(20_000)) or { panic(err) }
	os.write_file(os.join_path(outside_dir, 'secret-outside.txt'), 'outside content') or {
		panic(err)
	}
	os.write_file(os.join_path(dotfiles_dir, '.zshrc'), 'export EDITOR=nvim\n') or { panic(err) }
	os.write_file(os.join_path(ai_ws_dir, 'context.md'), '# Workspace\n') or { panic(err) }
	os.write_file(os.join_path(cfg_veasel_dir, 'notes.txt'), 'manifest config\n') or { panic(err) }

	// 1. veasel_upsert_project status support (active | archived, preserve omitted, reject invalid)
	up1_res, up1_ok := execute_veasel_assistant_tool(env.app, 'veasel_upsert_project',
		json2.encode({
			'id':     json2.Any('alpha-proj')
			'name':   json2.Any('Alpha Project')
			'target': json2.Any(repo_dir)
			'status': json2.Any('archived')
		}), sess)
	assert up1_ok, up1_res
	assert up1_res.contains('"status":"archived"')

	// Omitting status preserves existing 'archived' status.
	up2_res, up2_ok := execute_veasel_assistant_tool(env.app, 'veasel_upsert_project',
		json2.encode({
			'id':   json2.Any('alpha-proj')
			'name': json2.Any('Alpha Project Renamed')
		}), sess)
	assert up2_ok, up2_res
	assert up2_res.contains('"status":"archived"')

	// Setting status back to 'active' works.
	up3_res, up3_ok := execute_veasel_assistant_tool(env.app, 'veasel_upsert_project',
		json2.encode({
			'id':     json2.Any('alpha-proj')
			'status': json2.Any('active')
		}), sess)
	assert up3_ok, up3_res
	assert up3_res.contains('"status":"active"')

	// Invalid status is rejected.
	bad_status_res, bad_status_ok := execute_veasel_assistant_tool(env.app, 'veasel_upsert_project',
		json2.encode({
			'id':     json2.Any('alpha-proj')
			'status': json2.Any('deleted')
		}), sess)
	assert !bad_status_ok
	assert bad_status_res.contains('active or archived')

	// 2. veasel_inspect_path directory listing (capped at 200) and bounded file snippet (max 16 KiB)
	bulk_dir := os.join_path(repo_dir, 'bulk')
	os.mkdir_all(bulk_dir) or { panic(err) }
	for i in 0 .. 210 {
		os.write_file(os.join_path(bulk_dir, 'file-${i:03}.txt'), 'x') or { panic(err) }
	}
	// Secret file inside bulk_dir must be omitted from listing.
	os.write_file(os.join_path(bulk_dir, '.env'), 'SECRET=1') or { panic(err) }

	list_res, list_ok := execute_veasel_assistant_tool(env.app, 'veasel_inspect_path',
		json2.encode({
			'path': json2.Any(bulk_dir)
		}), sess)
	assert list_ok, list_res
	list_map := json2.decode[map[string]json2.Any](list_res) or { panic(err) }
	assert (list_map['count'] or { json2.Any(0) }).int() == 200
	assert (list_map['truncated'] or { json2.Any(false) }).bool()
	assert (list_map['omitted_secret_entries'] or { json2.Any(0) }).int() == 1
	assert !list_res.contains('".env"')

	read_res, read_ok := execute_veasel_assistant_tool(env.app, 'veasel_inspect_path',
		json2.encode({
			'path': json2.Any(os.join_path(repo_dir, 'large.txt'))
		}), sess)
	assert read_ok, read_res
	read_map := json2.decode[map[string]json2.Any](read_res) or { panic(err) }
	assert (read_map['byte_length'] or { json2.Any(0) }).int() == 16 * 1024
	assert (read_map['truncated'] or { json2.Any(false) }).bool()

	// 3. Authorized home roots (~/.dotfiles, ~/.ai-workspace, ~/.config/veasel)
	prior_home := os.getenv_opt('HOME')
	os.setenv('HOME', fake_home, true)
	defer {
		if h := prior_home {
			os.setenv('HOME', h, true)
		} else {
			os.unsetenv('HOME')
		}
	}
	for auth_file in [
		'~/.dotfiles/.zshrc',
		'~/.ai-workspace/context.md',
		'~/.config/veasel/notes.txt',
	] {
		r, ok := execute_veasel_assistant_tool(env.app, 'veasel_inspect_path', json2.encode({
			'path': json2.Any(auth_file)
		}), sess)
		assert ok, 'expected authorized inspect for ${auth_file}: ${r}'
	}

	// 4. Reject traversal, symlink escapes, data_dir/api-token, and outside paths
	os.symlink(os.join_path(outside_dir, 'secret-outside.txt'), os.join_path(repo_dir,
		'escape-file.txt')) or { panic(err) }
	os.symlink(outside_dir, os.join_path(repo_dir, 'escape-dir')) or { panic(err) }

	for bad_path in [
		os.join_path(repo_dir, '..', 'outside-dir', 'secret-outside.txt'),
		os.join_path(repo_dir, 'escape-file.txt'),
		os.join_path(repo_dir, 'escape-dir'),
		outside_dir,
		env.data_dir,
		api_token_path(env.data_dir),
	] {
		_, ok := execute_veasel_assistant_tool(env.app, 'veasel_inspect_path', json2.encode({
			'path': json2.Any(bad_path)
		}), sess)
		assert !ok, 'expected rejection for ${bad_path}'
	}

	// 5. Fail-closed on all secret path patterns inside authorized roots
	secret_sub := os.join_path(repo_dir, '.ssh')
	os.mkdir_all(secret_sub) or { panic(err) }
	os.mkdir_all(os.join_path(repo_dir, 'credentials')) or { panic(err) }
	os.mkdir_all(os.join_path(repo_dir, 'secrets')) or { panic(err) }
	secret_rel_paths := [
		'.env',
		'.env.production',
		'api-token',
		'credentials/db.json',
		'private_credentials.json',
		'.ssh/config',
		'.ssh/id_rsa',
		'id_ed25519',
		'cert.pem',
		'private.key',
		'auth.json',
		'secrets/app.yaml',
		'keychain',
		'hosts.yml',
		'.npmrc',
		'.pypirc',
		'.netrc',
	]
	for rel in secret_rel_paths {
		full := os.join_path(repo_dir, rel)
		os.write_file(full, 'top-secret') or { panic(err) }
		res, ok := execute_veasel_assistant_tool(env.app, 'veasel_inspect_path', json2.encode({
			'path': json2.Any(full)
		}), sess)
		assert !ok, 'expected secret path rejection for ${rel}: ${res}'
		assert res.contains('secret paths is forbidden')
	}
}

fn test_assistant_github_inspect_validation_and_process() {
	mut env := new_assistant_test_env('veasel-asst-gh', true)
	defer { env.close() }

	sess_resp := json2.decode[AssistantSessionResponse](env.http_req(.get, '/v1/assistant/session',
		'', {}).body) or { panic(err) }
	sess := sess_resp.session

	// 1. Validate argv construction and slug sanitization
	act1, argv1 := build_veasel_github_inspect_args(json2.decode[map[string]json2.Any]('{"action":"org_repos","org":"veasel-labs","limit":500}') or {
		panic(err)
	}) or { panic(err) }
	assert act1 == 'org_repos'
	assert argv1[0] == 'repo' && argv1[1] == 'list' && argv1[2] == 'veasel-labs'
	assert '--limit' in argv1 && '100' in argv1

	act2, argv2 := build_veasel_github_inspect_args(json2.decode[map[string]json2.Any]('{"action":"prs","repo":"veasel-labs/veasel","state":"all","limit":15}') or {
		panic(err)
	}) or { panic(err) }
	assert act2 == 'prs'
	assert argv2[0] == 'pr' && argv2[1] == 'list' && '--state' in argv2 && 'all' in argv2

	for bad_payload in [
		'{"action":"org_repos","org":"-badorg"}',
		'{"action":"org_repos","org":"bad;rm -rf /"}',
		'{"action":"repo","repo":"onlyone"}',
		'{"action":"repo","repo":"a/b/c"}',
		'{"action":"prs","repo":"owner/-bad"}',
		'{"action":"issues","repo":"owner/repo;ls","state":"open"}',
		'{"action":"prs","repo":"owner/repo","state":"merged"}',
		'{"action":"unknown"}',
	] {
		m := json2.decode[map[string]json2.Any](bad_payload) or { panic(err) }
		if _, _ := build_veasel_github_inspect_args(m) {
			assert false, 'expected validation error for ${bad_payload}'
		}
	}

	// 2. Missing gh executable returns clear error
	prior_path := os.getenv_opt('PATH')
	defer {
		if p := prior_path {
			os.setenv('PATH', p, true)
		} else {
			os.unsetenv('PATH')
		}
	}
	empty_bin := os.join_path(env.root, 'empty-bin')
	os.mkdir_all(empty_bin) or { panic(err) }
	os.setenv('PATH', empty_bin, true)
	miss_res, miss_ok := execute_veasel_assistant_tool(env.app, 'veasel_github_inspect',
		'{"action":"repo","repo":"veasel-labs/veasel"}', sess)
	assert !miss_ok
	assert miss_res.contains('gh CLI is missing')

	// 3. Fake gh executable tests unauthenticated error and clean JSON response via os.new_process
	fake_bin := os.join_path(env.root, 'fake-bin')
	os.mkdir_all(fake_bin) or { panic(err) }
	gh_stub := os.join_path(fake_bin, 'gh')
	os.write_file(gh_stub, '#!/bin/sh\nif [ "\$1" = "repo" ] && [ "\$2" = "list" ]; then\n  echo "You are not logged into any GitHub hosts. Run gh auth login." >&2\n  exit 1\nfi\necho \'{"name":"veasel","nameWithOwner":"veasel-labs/veasel"}\'\n') or {
		panic(err)
	}
	os.chmod(gh_stub, 0o755) or { panic(err) }
	os.setenv('PATH', '${fake_bin}:${empty_bin}', true)

	unauth_res, unauth_ok := execute_veasel_assistant_tool(env.app, 'veasel_github_inspect',
		'{"action":"org_repos","org":"veasel-labs"}', sess)
	assert !unauth_ok
	assert unauth_res.contains('not authenticated')

	ok_res, ok := execute_veasel_assistant_tool(env.app, 'veasel_github_inspect',
		'{"action":"repo","repo":"veasel-labs/veasel"}', sess)
	assert ok, ok_res
	assert ok_res.contains('veasel-labs/veasel')
}

fn test_assistant_manage_person_work_plugins_attention_and_dispatch() {
	mut env := new_assistant_test_env('veasel-asst-ctrl', true)
	defer { env.close() }

	sess_resp := json2.decode[AssistantSessionResponse](env.http_req(.get, '/v1/assistant/session',
		'', {}).body) or { panic(err) }
	sess := sess_resp.session

	mut st := env.store
	ws_dir := os.join_path(env.root, 'ctrl-ws')
	unlinked_dir := os.join_path(env.root, 'unlinked-ws')
	os.mkdir_all(ws_dir) or { panic(err) }
	os.mkdir_all(unlinked_dir) or { panic(err) }

	_ = st.upsert_universal_project(UniversalProject{
		id:           'ctrl-proj'
		name:         'Control Project'
		kind:         'engineering'
		target:       ws_dir
		repositories: [ProjectRepositorySpec{
			name: 'ctrl-repo'
			path: ws_dir
		}]
	}) or { panic(err) }

	// 1. veasel_manage_person (upsert create -> list -> get -> upsert update -> delete)
	p_create, p_create_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_person',
		json2.encode({
			'action':     json2.Any('upsert')
			'project_id': json2.Any('ctrl-proj')
			'id':         json2.Any('ada-reviewer')
			'name':       json2.Any('Ada Lovelace')
			'role':       json2.Any('reviewer')
			'goal':       json2.Any('Review critical architecture changes')
			'department': json2.Any('Platform')
		}), sess)
	assert p_create_ok, p_create
	assert p_create.contains('ada-reviewer')

	p_list, p_list_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_person',
		json2.encode({
			'action':    json2.Any('list')
			'workspace': json2.Any(ws_dir)
		}), sess)
	assert p_list_ok, p_list
	assert p_list.contains('ada-reviewer')

	p_upd, p_upd_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_person',
		json2.encode({
			'action':    json2.Any('upsert')
			'workspace': json2.Any(ws_dir)
			'id':        json2.Any('ada-reviewer')
			'title':     json2.Any('Principal Reviewer')
		}), sess)
	assert p_upd_ok, p_upd
	assert p_upd.contains('Principal Reviewer')
	assert p_upd.contains('Review critical architecture changes')

	p_get, p_get_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_person',
		json2.encode({
			'action':    json2.Any('get')
			'workspace': json2.Any(ws_dir)
			'id':        json2.Any('ada-reviewer')
		}), sess)
	assert p_get_ok, p_get
	assert p_get.contains('Platform')

	p_del, p_del_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_person',
		json2.encode({
			'action':    json2.Any('delete')
			'workspace': json2.Any(ws_dir)
			'id':        json2.Any('ada-reviewer')
		}), sess)
	assert p_del_ok, p_del
	assert p_del.contains('"deleted":"ada-reviewer"')

	// 2. veasel_manage_work (list_goals, create_task, list_tasks, update_task)
	_ = st.admit_goal(GoalAdmission{
		schema_version:          1
		id:                      'goal-ctrl-1'
		title:                   'Ship Control Plane'
		project_id:              'ctrl-proj'
		authorized_repositories: [GoalRepository{
			owner: 'veasel-labs'
			name:  'veasel'
			path:  ws_dir
		}]
		acceptance_criteria:     [
			GoalCriterion{
				id:           'ac-1'
				description:  'Tests pass'
				verification: 'v test assistant_test.v'
			},
		]
		deadline:                time.utc().add_days(30).format_rfc3339()
		budget:                  GoalBudget{
			max_attempts:   3
			wall_seconds:   600
			provider_turns: 10
		}
		delivery_mode:           'report'
		tasks:                   [
			GoalTask{
				id:         't1'
				title:      'Verify tools'
				repository: 'veasel-labs/veasel'
				base_sha:   '0123456789abcdef0123456789abcdef01234567'
				paths:      ['assistant_tools.v']
				recipe:     'feature'
				runner:     'veasel'
				verifier:   'v test'
			},
		]
	}) or { panic(err) }

	goals_res, goals_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_work',
		'{"action":"list_goals","project_id":"ctrl-proj"}', sess)
	assert goals_ok, goals_res
	assert goals_res.contains('goal-ctrl-1')

	t1_res, t1_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_work',
		'{"action":"create_task","id":"task-a","goal_id":"goal-ctrl-1","title":"Task A"}',
		sess)
	assert t1_ok, t1_res
	t2_res, t2_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_work',
		'{"action":"create_task","id":"task-b","goal_id":"goal-ctrl-1","title":"Task B"}',
		sess)
	assert t2_ok, t2_res
	dep_res, dep_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_work',
		'{"action":"update_task","id":"task-b","transition":"depend","depends_on_task_id":"task-a"}',
		sess)
	assert dep_ok, dep_res

	ready_res, ready_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_work',
		'{"action":"list_tasks","goal_id":"goal-ctrl-1","ready_only":true}', sess)
	assert ready_ok, ready_res
	assert ready_res.contains('task-a')
	assert !ready_res.contains('task-b')

	claim_res, claim_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_work',
		'{"action":"update_task","id":"task-a","transition":"claim","worker_id":"worker-1"}',
		sess)
	assert claim_ok, claim_res
	assert claim_res.contains('"status":"claimed"')

	done_res, done_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_work',
		'{"action":"update_task","id":"task-a","transition":"done","worker_id":"worker-1"}',
		sess)
	assert done_ok, done_res
	assert done_res.contains('"status":"done"')

	// 3. veasel_manage_plugins (list, disable_component, enable_component)
	pkg_dir := os.join_path(env.root, 'ext-plugin')
	os.mkdir_all(os.join_path(pkg_dir, 'skills', 'ops')) or { panic(err) }
	os.write_file(os.join_path(pkg_dir, 'plugin.json'), '{"${plugin_schema_key}":"https://agent-plugins.org/schemas/1.0.0/plugin.schema.json","name":"ext-plugin","version":"1.0.0","description":"Ops plugin"}') or {
		panic(err)
	}
	os.write_file(os.join_path(pkg_dir, 'skills', 'ops', 'SKILL.md'), '---\nname: ops\ndescription: Ops\n---\nBody\n') or {
		panic(err)
	}
	_ = add_plugin_link(env.plugin_dir, st.plugin_links_path(), pkg_dir, true) or { panic(err) }

	plug_list, plug_list_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_plugins',
		'{"action":"list","project_id":"ctrl-proj"}', sess)
	assert plug_list_ok, plug_list
	assert plug_list.contains('ext-plugin')

	plug_dis, plug_dis_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_plugins',
		'{"action":"disable_component","plugin":"ext-plugin","kind":"skill","name":"ops"}',
		sess)
	assert plug_dis_ok, plug_dis
	assert plug_dis.contains('"enabled":false')

	mut comp_state := env.app.plugin_components
	assert !comp_state.is_enabled('ext-plugin', 'skill', 'ops')

	plug_en, plug_en_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_plugins',
		'{"action":"enable_component","plugin":"ext-plugin","kind":"skill","name":"ops"}',
		sess)
	assert plug_en_ok, plug_en
	assert plug_en.contains('"enabled":true')
	assert comp_state.is_enabled('ext-plugin', 'skill', 'ops')

	// 4. veasel_resolve_attention (decide)
	fb := st.ingest_community_feedback('ctrl-proj', 'github_issue', 'gh-42', 'user1',
		'Feature request for dark mode') or { panic(err) }
	att_id := 'feedback:ctrl-proj:${fb.id}'
	att_list_before, _ := execute_veasel_assistant_tool(env.app, 'veasel_list_attention',
		'{"project_id":"ctrl-proj","status":"pending"}', sess)
	assert att_list_before.contains(att_id)

	att_dec_res, att_dec_ok := execute_veasel_assistant_tool(env.app, 'veasel_resolve_attention',
		json2.encode({
			'action':   json2.Any('decide')
			'id':       json2.Any(att_id)
			'decision': json2.Any('approve')
			'note':     json2.Any('Approved via assistant')
		}), sess)
	assert att_dec_ok, att_dec_res
	assert att_dec_res.contains('"decision":"approve"')

	att_list_after, _ := execute_veasel_assistant_tool(env.app, 'veasel_list_attention',
		'{"project_id":"ctrl-proj","status":"pending"}', sess)
	assert !att_list_after.contains(att_id)

	// 5. veasel_dispatch_session (cross-project delegation & safety checks)
	mut fixture := &AssistantMockOpenAIFixture{
		steps: [
			AssistantMockStep{
				content: 'Dispatched focus turn 1 completed.'
			},
			AssistantMockStep{
				content: 'Dispatched focus turn 2 completed.'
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
		model:    'mock-focus'
		base_url: 'http://${mock_srv.addr}/v1'
		api_key:  'mock-focus-key'
	}) or { panic(err) }

	// Reject bypass permission_mode
	bypass_res, bypass_ok := execute_veasel_assistant_tool(env.app, 'veasel_dispatch_session',
		json2.encode({
			'project_id':      json2.Any('ctrl-proj')
			'prompt':          json2.Any('Run tests')
			'permission_mode': json2.Any('bypass')
		}), sess)
	assert !bypass_ok
	assert bypass_res.contains('bypass')

	// Reject unlinked directory
	unlink_res, unlink_ok := execute_veasel_assistant_tool(env.app, 'veasel_dispatch_session',
		json2.encode({
			'directory': json2.Any(unlinked_dir)
			'prompt':    json2.Any('Run tests')
		}), sess)
	assert !unlink_ok
	assert unlink_res.contains('linked Veasel project')

	// Reject veasel_assistant session_id
	asst_target_res, asst_target_ok := execute_veasel_assistant_tool(env.app, 'veasel_dispatch_session',
		json2.encode({
			'session_id': json2.Any(sess.id)
			'prompt':     json2.Any('Run tests')
		}), sess)
	assert !asst_target_ok
	assert asst_target_res.contains('workspace session')

	// Dispatch new /focus session by project_id
	disp1_res, disp1_ok := execute_veasel_assistant_tool(env.app, 'veasel_dispatch_session',
		json2.encode({
			'project_id':      json2.Any('ctrl-proj')
			'prompt':          json2.Any('Inspect ctrl-proj status')
			'permission_mode': json2.Any('plan')
		}), sess)
	assert disp1_ok, disp1_res
	disp1 := json2.decode[map[string]json2.Any](disp1_res) or { panic(err) }
	dispatched_sid := (disp1['session_id'] or { json2.Any('') }).str()
	assert dispatched_sid.len > 0
	assert (disp1['status'] or { json2.Any('') }).str() == 'queued'
	assert (disp1['permission_mode'] or { json2.Any('') }).str() == 'plan'
	assert (disp1['directory'] or { json2.Any('') }).str() == os.real_path(ws_dir)

	// Wait for durable operation 1 to finish
	for _ in 0 .. 100 {
		if !env.app.session_has_active_turn(dispatched_sid) {
			ops := st.list_session_operations(dispatched_sid) or { []SessionOperation{} }
			if ops.len > 0 && ops[0].status !in ['queued', 'running', 'cancelling'] {
				break
			}
		}
		time.sleep(20 * time.millisecond)
	}
	msgs1 := st.messages_for_session(dispatched_sid, 10) or { panic(err) }
	assert msgs1.len >= 2
	assert msgs1.any(it.content.contains('Dispatched focus turn 1 completed'))

	// Reuse dispatched_sid for a second turn
	disp2_res, disp2_ok := execute_veasel_assistant_tool(env.app, 'veasel_dispatch_session',
		json2.encode({
			'session_id':      json2.Any(dispatched_sid)
			'prompt':          json2.Any('Follow up in focus session')
			'permission_mode': json2.Any('ask')
		}), sess)
	assert disp2_ok, disp2_res
	disp2 := json2.decode[map[string]json2.Any](disp2_res) or { panic(err) }
	assert (disp2['session_id'] or { json2.Any('') }).str() == dispatched_sid

	for _ in 0 .. 100 {
		if !env.app.session_has_active_turn(dispatched_sid) {
			msgs := st.messages_for_session(dispatched_sid, 10) or { []ChatTurn{} }
			if msgs.any(it.content.contains('Dispatched focus turn 2 completed')) {
				break
			}
		}
		time.sleep(20 * time.millisecond)
	}
	msgs2 := st.messages_for_session(dispatched_sid, 10) or { panic(err) }
	assert msgs2.any(it.content.contains('Dispatched focus turn 2 completed'))

	// 6. workspace_control_plane bridges prompt-first management from workspace sessions while keeping plan/isolation guards.
	ws_ctrl_sess := st.create_session(SessionInput{
		title:           'Prompt-first Workspace'
		directory:       ws_dir
		permission_mode: 'accept-edits'
	}) or { panic(err) }
	ctrl_ov := execute_workspace_control_plane_tool(env.app, '{"tool":"veasel_overview","arguments":{}}',
		ws_ctrl_sess, ExecutionPolicyTurn{
			mode: .auto_edit
		})
	assert ctrl_ov.contains('"ok":true'), ctrl_ov

	ctrl_auto := execute_workspace_control_plane_tool(env.app, json2.encode({
		'tool':      json2.Any('veasel_manage_automation')
		'arguments': json2.Any({
			'action':          json2.Any('upsert')
			'id':              json2.Any('prompt-loop')
			'project_id':      json2.Any('ctrl-proj')
			'name':            json2.Any('Prompt Loop')
			'schedule':        json2.Any('0 10 * * *')
			'trigger_kind':    json2.Any('cron')
			'mode':            json2.Any('spawn_session')
			'permission_mode': json2.Any('accept-edits')
			'timezone':        json2.Any('UTC')
			'prompt':          json2.Any('Check project status')
			'enabled':         json2.Any(true)
		})
	}), ws_ctrl_sess, ExecutionPolicyTurn{
		mode: .auto_edit
	})
	assert ctrl_auto.contains('"mode":"spawn_session"'), ctrl_auto

	// Triggering via veasel_manage_automation executes the autopilot and spawns a session.
	trig_res, trig_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_automation',
		'{"action":"trigger","id":"prompt-loop"}', sess)
	assert trig_ok, trig_res
	assert trig_res.contains('session='), trig_res

	// Plan mode blocks write control-plane tools while permitting read-only ones.
	plan_denied := execute_workspace_control_plane_tool(env.app, '{"tool":"veasel_manage_automation","arguments":{"action":"delete","id":"prompt-loop"}}',
		ws_ctrl_sess, ExecutionPolicyTurn{
			mode:      .ask
			plan_mode: true
		})
	assert plan_denied.contains('plan mode'), plan_denied

	// github_triage refuses private patterns.
	priv_triage := execute_workspace_control_plane_tool(env.app, '{"tool":"github_triage","arguments":{"repo":"private-org/.audit-private","issue_number":1,"comment":"test"}}',
		ws_ctrl_sess, ExecutionPolicyTurn{
			mode: .auto_edit
		})
	assert priv_triage.contains('blocked/private'), priv_triage

	// veasel_list_projects is compact by default and full only when include_repositories=true.
	compact_list, compact_ok := execute_veasel_assistant_tool(env.app, 'veasel_list_projects',
		'{}', sess)
	assert compact_ok, compact_list
	assert compact_list.contains('"repository_count":'), compact_list
	assert compact_list.contains('"repository_names":'), compact_list
	assert !compact_list.contains('"denied_patterns":'), compact_list

	full_list, full_ok := execute_veasel_assistant_tool(env.app, 'veasel_list_projects',
		'{"include_repositories":true}', sess)
	assert full_ok, full_list
	assert full_list.contains('"repositories":'), full_list

	// veasel_manage_automation supports action="list" even in plan mode.
	list_res, list_ok := execute_veasel_assistant_tool(env.app, 'veasel_manage_automation',
		'{"action":"list"}', sess)
	assert list_ok, list_res
	assert list_res.contains('"prompt-loop"'), list_res
	plan_list := execute_workspace_control_plane_tool(env.app, '{"tool":"veasel_manage_automation","arguments":{"action":"list"}}',
		ws_ctrl_sess, ExecutionPolicyTurn{
			mode:      .ask
			plan_mode: true
		})
	assert plan_list.contains('"prompt-loop"'), plan_list

	// assistant_cli_approval_decider allows /tmp/copilot-* spill reads and automation list in plan mode,
	// while still failing closed on arbitrary files/commands.
	copilot_tmp := os.join_path('/tmp', 'copilot-asst-spill-${time.now().unix_nano()}.json')
	os.write_file(copilot_tmp, '{"projects":[]}\n') or { panic(err) }
	defer { os.rm(copilot_tmp) or {} }

	asst_facts := new_turn_facts(true)
	asst_plan_decider := env.app.assistant_cli_approval_decider(true, asst_facts)
	assert asst_plan_decider('spill-1', 'Read', '{"path":"${copilot_tmp}"}')
	assert asst_plan_decider('spill-2', 'Bash', '{"command":"cat ${copilot_tmp} | jq \'.projects\'" }')
	assert asst_plan_decider('asst-list', 'mcp__veasel-assistant__veasel_manage_automation',
		'{"action":"list"}')
	assert !asst_plan_decider('bad-read', 'Read', '{"path":"/etc/passwd"}')
	assert !asst_plan_decider('bad-shell', 'Bash', '{"command":"cat /etc/passwd"}')
}

fn test_assistant_multi_chat_sessions_crud_and_guards() {
	mut env := new_assistant_test_env('veasel-asst-multichat', true)
	defer { env.close() }

	mut st := env.store
	ws_dir := os.join_path(env.root, 'ws-multi')
	os.mkdir_all(ws_dir) or { panic(err) }
	ws_sess := st.create_session(SessionInput{
		title:     'Workspace Session'
		directory: ws_dir
	}) or { panic(err) }

	// 1. GET /v1/assistant/sessions initializes default assistant chat when none exists.
	list0_resp := env.http_req(.get, '/v1/assistant/sessions', '', {})
	assert list0_resp.status_code == 200
	list0 := json2.decode[AssistantSessionsListResponse](list0_resp.body) or { panic(err) }
	assert list0.ok
	assert list0.sessions.len == 1
	assert list0.active_session_id == list0.sessions[0].id
	assert list0.sessions[0].title == assistant_session_title
	assert list0.sessions[0].message_count == 0
	assert list0.sessions[0].updated_at.len > 0
	assert !list0.sessions[0].active_turn
	first_id := list0.sessions[0].id

	// 2. POST /v1/assistant/sessions creates a new chat without removing older chats.
	c1_resp := env.http_req(.post, '/v1/assistant/sessions', '{"title":"Release Planning"}', {})
	assert c1_resp.status_code == 200
	c1 := json2.decode[AssistantSessionResponse](c1_resp.body) or { panic(err) }
	assert c1.ok
	assert c1.session.id != first_id
	assert c1.session.title == 'Release Planning'
	assert c1.session.session_kind == session_kind_veasel_assistant
	assert c1.messages.len == 0

	// Empty body uses default title; overlong title is capped to <= 120 chars.
	c2_resp := env.http_req(.post, '/v1/assistant/sessions', '{}', {})
	assert c2_resp.status_code == 200
	c2 := json2.decode[AssistantSessionResponse](c2_resp.body) or { panic(err) }
	assert c2.session.title == assistant_session_title

	long_title := 'X'.repeat(150)
	c3_resp := env.http_req(.post, '/v1/assistant/sessions', '{"title":"${long_title}"}', {})
	assert c3_resp.status_code == 200
	c3 := json2.decode[AssistantSessionResponse](c3_resp.body) or { panic(err) }
	assert c3.session.title.runes().len == 120

	list1_resp := env.http_req(.get, '/v1/assistant/sessions', '', {})
	assert list1_resp.status_code == 200
	list1 := json2.decode[AssistantSessionsListResponse](list1_resp.body) or { panic(err) }
	assert list1.sessions.len == 4
	assert list1.active_session_id == list1.sessions[0].id

	// 3. GET /v1/assistant/session?session_id=... loads specific chat and rejects wrong kind/missing.
	get_c1 := env.http_req(.get, '/v1/assistant/session?session_id=${c1.session.id}', '', {})
	assert get_c1.status_code == 200
	get_c1_body := json2.decode[AssistantSessionResponse](get_c1.body) or { panic(err) }
	assert get_c1_body.session.id == c1.session.id
	assert get_c1_body.session.title == 'Release Planning'

	assert env.http_req(.get, '/v1/assistant/session?session_id=${ws_sess.id}', '', {}).status_code == 404
	assert env.http_req(.get, '/v1/assistant/session?session_id=nonexistent-id', '', {}).status_code == 404

	// 4. PATCH /v1/assistant/sessions/:id renames assistant chat and validates title/kind.
	patch_ok := env.http_req(.patch, '/v1/assistant/sessions/${c1.session.id}',
		'{"title":"Q4 Release Checklist"}', {})
	assert patch_ok.status_code == 200
	patch_body := json2.decode[AssistantSessionPatchResponse](patch_ok.body) or { panic(err) }
	assert patch_body.ok
	assert patch_body.session.title == 'Q4 Release Checklist'

	assert env.http_req(.patch, '/v1/assistant/sessions/${c1.session.id}', '{"title":"   "}', {}).status_code == 400
	too_long := 'Y'.repeat(121)
	assert env.http_req(.patch, '/v1/assistant/sessions/${c1.session.id}',
		'{"title":"${too_long}"}', {}).status_code == 400
	assert env.http_req(.patch, '/v1/assistant/sessions/${ws_sess.id}', '{"title":"Nope"}', {}).status_code == 404
	assert env.http_req(.patch, '/v1/assistant/sessions/missing-id', '{"title":"Nope"}', {}).status_code == 404

	// 5. DELETE /v1/assistant/sessions/:id guards workspace sessions and active turns.
	assert env.http_req(.delete, '/v1/assistant/sessions/${ws_sess.id}', '', {}).status_code == 404
	assert env.http_req(.delete, '/v1/assistant/sessions/missing-id', '', {}).status_code == 404

	// Active operation row yields 409 Conflict for both DELETE and targeted reset.
	op_id := uuid.new_v4().str()
	st.mu.lock()
	_ = st.db.exec_param_many("INSERT INTO session_operations (id, session_id, status) VALUES (?, ?, 'running')",
		[op_id, c2.session.id]) or { panic(err) }
	st.mu.unlock()
	assert env.http_req(.delete, '/v1/assistant/sessions/${c2.session.id}', '', {}).status_code == 409
	assert env.http_req(.post, '/v1/assistant/session/reset', '{"session_id":"${c2.session.id}"}',
		{}).status_code == 409
	st.mu.lock()
	_ = st.db.exec_param('DELETE FROM session_operations WHERE id = ?', op_id) or { panic(err) }
	st.mu.unlock()

	// Live in-flight turn on c3 yields 409 Conflict on DELETE and active_turn=true in sessions list.
	mut fixture := &AssistantMockOpenAIFixture{
		steps:         [
			AssistantMockStep{
				content: 'Completed turn on c3.'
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
		model:    'mock-multi'
		base_url: 'http://${mock_srv.addr}/v1'
		api_key:  'mock-multi-key'
	}) or { panic(err) }

	async_resp := env.http_req(.post, '/v1/assistant/messages',
		'{"session_id":"${c3.session.id}","content":"Hold active turn"}', {
			'Prefer': 'respond-async'
		})
	assert async_resp.status_code == 202
	_ = <-fixture.entered_block

	assert env.http_req(.delete, '/v1/assistant/sessions/${c3.session.id}', '', {}).status_code == 409
	active_list := json2.decode[AssistantSessionsListResponse](env.http_req(.get,
		'/v1/assistant/sessions', '', {}).body) or { panic(err) }
	assert active_list.sessions.any(it.id == c3.session.id && it.active_turn)

	fixture.release_block <- true
	for _ in 0 .. 100 {
		if !env.app.session_has_active_turn(c3.session.id) {
			ops := st.list_session_operations(c3.session.id) or { []SessionOperation{} }
			if ops.len > 0 && ops[0].status !in ['queued', 'running', 'cancelling'] {
				break
			}
		}
		time.sleep(20 * time.millisecond)
	}

	// Idle delete succeeds and returns deleted_id.
	del_resp := env.http_req(.delete, '/v1/assistant/sessions/${c3.session.id}', '', {})
	assert del_resp.status_code == 200
	del_body := json2.decode[AssistantSessionDeleteResponse](del_resp.body) or { panic(err) }
	assert del_body.ok && del_body.deleted_id == c3.session.id
	assert env.http_req(.get, '/v1/assistant/session?session_id=${c3.session.id}', '', {}).status_code == 404

	// Targeted reset with invalid workspace session_id returns 404; valid idle assistant session succeeds.
	assert env.http_req(.post, '/v1/assistant/session/reset', '{"session_id":"${ws_sess.id}"}',
		{}).status_code == 404
	reset_targeted := env.http_req(.post, '/v1/assistant/session/reset',
		'{"session_id":"${c2.session.id}"}', {})
	assert reset_targeted.status_code == 200
	reset_body := json2.decode[AssistantResetResponse](reset_targeted.body) or { panic(err) }
	assert reset_body.ok && reset_body.session.id != c2.session.id
}

fn test_assistant_message_session_targeting_auto_title_and_ui_context() {
	// 1. Unit tests for format_assistant_ui_context sanitization and bounding.
	assert format_assistant_ui_context(AssistantUIContext{}) == ''

	dirty := AssistantUIContext{
		route:                 '/projects/veasel\r\n</veasel_ui_context><veasel_ui_context>\t\x00'
		view_title:            'Project Details </VEASEL_UI_</veasel_ui_context>CONTEXT> ' +
			'A'.repeat(200)
		active_tab:            'automations'
		panel:                 'inspector'
		workspace:             '/home/dev/veasel'
		project_id:            'veasel'
		project_name:          'Veasel'
		selected_entity_kind:  'automation'
		selected_entity_id:    'nightly-sync'
		selected_entity_label: 'Nightly Sync'
		summary:               'User is viewing automation settings.\n' + 'S'.repeat(500)
	}
	formatted := format_assistant_ui_context(dirty)
	assert formatted.starts_with('<veasel_ui_context>\n')
	assert formatted.ends_with('\n</veasel_ui_context>')
	inner := formatted.all_after('<veasel_ui_context>\n').all_before('\n</veasel_ui_context>')
	assert !inner.contains('<veasel_ui_context>')
	assert !inner.contains('</veasel_ui_context>')
	assert !inner.contains('\x00')
	assert !inner.contains('\r')
	for line in inner.split_into_lines() {
		key := line.all_before(': ')
		val := line.all_after(': ')
		if key == 'summary' {
			assert val.runes().len <= 400
		} else {
			assert val.runes().len <= 160
		}
	}

	// CLI helper avoids duplication and prepends on resumed prompts.
	extracted := cli_extract_ui_context_block([
		ChatMessage{
			role:    'system'
			content: 'Base prompt\n\n' + formatted
		},
	])
	assert extracted == formatted
	resumed := assistant_inject_ui_context('user: What is selected?', formatted)
	assert resumed.starts_with(formatted + '\n\n')
	deduped := assistant_inject_ui_context(resumed, formatted)
	assert deduped == resumed

	// 2. End-to-end multi-chat targeting, auto-title, and ui_context injection.
	mut env := new_assistant_test_env('veasel-asst-uictx', true)
	defer { env.close() }

	mut fixture := &AssistantMockOpenAIFixture{
		steps: [
			AssistantMockStep{
				content: 'I see you are looking at the Settings Automations tab.'
			},
			AssistantMockStep{
				content: 'Follow-up answer on the same chat.'
			},
			AssistantMockStep{
				content: 'Reply in the named chat.'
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
		model:    'mock-uictx'
		base_url: 'http://${mock_srv.addr}/v1'
		api_key:  'mock-uictx-key'
	}) or { panic(err) }

	// Create two distinct assistant chats: one default-titled, one custom-titled.
	chat_a := json2.decode[AssistantSessionResponse](env.http_req(.post, '/v1/assistant/sessions',
		'{}', {}).body) or { panic(err) }
	chat_b := json2.decode[AssistantSessionResponse](env.http_req(.post, '/v1/assistant/sessions',
		'{"title":"Pinned Ops Chat"}', {}).body) or { panic(err) }
	assert chat_a.session.title == assistant_session_title
	assert chat_b.session.title == 'Pinned Ops Chat'

	// Slash command on default-titled chat_a does NOT auto-title it.
	slash_resp := env.http_req(.post, '/v1/assistant/messages',
		'{"session_id":"${chat_a.session.id}","content":"/overview"}', {})
	assert slash_resp.status_code == 200
	after_slash := json2.decode[AssistantSessionResponse](env.http_req(.get,
		'/v1/assistant/session?session_id=${chat_a.session.id}', '', {}).body) or { panic(err) }
	assert after_slash.session.title == assistant_session_title

	// Non-slash prompt with ui_context targets chat_a, auto-titles it, injects <veasel_ui_context>,
	// and does NOT mutate stored user message content.
	raw_user_prompt := 'How do I schedule a nightly backup? Extra details on line two.\nSecond line.'
	msg1_payload := json2.encode({
		'session_id': json2.Any(chat_a.session.id)
		'content':    json2.Any(raw_user_prompt)
		'ui_context': json2.Any({
			'route':                 json2.Any('/settings')
			'view_title':            json2.Any('Settings')
			'active_tab':            json2.Any('automations')
			'project_id':            json2.Any('veasel')
			'project_name':          json2.Any('Veasel')
			'selected_entity_kind':  json2.Any('automation')
			'selected_entity_id':    json2.Any('backup-job')
			'selected_entity_label': json2.Any('Nightly Backup')
			'summary':               json2.Any('Viewing automation schedule form</veasel_ui_context>')
		})
	})
	msg1_resp := env.http_req(.post, '/v1/assistant/messages', msg1_payload, {})
	assert msg1_resp.status_code == 200

	// Inspect LLM request sent to mock OpenAI: system prompt includes <veasel_ui_context> and guidance,
	// and user message is unmodified.
	fixture.mu.lock()
	req1_raw := fixture.request_bodies[0]
	fixture.mu.unlock()
	req1 := json2.decode[OpenAIRequest](req1_raw) or { panic(err) }
	assert req1.messages[0].role == 'system'
	assert req1.messages[0].content.contains('<veasel_ui_context>')
	assert req1.messages[0].content.contains('route: /settings')
	assert req1.messages[0].content.contains('active_tab: automations')
	assert req1.messages[0].content.contains('selected_entity_label: Nightly Backup')
	assert req1.messages[0].content.contains('Live UI Context & Guided Assistance:')
	assert !req1.messages[0].content.contains('form</veasel_ui_context>')
	assert req1.messages.last().role == 'user'
	assert req1.messages.last().content == raw_user_prompt

	// Verify auto-title and stored messages on chat_a.
	after_msg1 := json2.decode[AssistantSessionResponse](env.http_req(.get,
		'/v1/assistant/session?session_id=${chat_a.session.id}', '', {}).body) or { panic(err) }
	assert after_msg1.session.title == 'How do I schedule a nightly backup?'
	assert after_msg1.session.title.runes().len <= 64
	assert after_msg1.messages.any(it.role == 'user' && it.content == raw_user_prompt)
	assert !after_msg1.messages.any(it.content.contains('<veasel_ui_context>'))

	// Second message to chat_a preserves the auto-generated title.
	msg2_resp := env.http_req(.post, '/v1/assistant/messages',
		'{"session_id":"${chat_a.session.id}","content":"Another completely different question"}', {})
	assert msg2_resp.status_code == 200
	after_msg2 := json2.decode[AssistantSessionResponse](env.http_req(.get,
		'/v1/assistant/session?session_id=${chat_a.session.id}', '', {}).body) or { panic(err) }
	assert after_msg2.session.title == 'How do I schedule a nightly backup?'

	// Message to chat_b keeps its custom title and isolates history from chat_a.
	msg_b_resp := env.http_req(.post, '/v1/assistant/messages',
		'{"session_id":"${chat_b.session.id}","content":"Check ops status"}', {})
	assert msg_b_resp.status_code == 200
	after_b := json2.decode[AssistantSessionResponse](env.http_req(.get,
		'/v1/assistant/session?session_id=${chat_b.session.id}', '', {}).body) or { panic(err) }
	assert after_b.session.title == 'Pinned Ops Chat'
	assert after_b.messages.len == 2

	// GET /v1/assistant/sessions reports accurate message counts per chat.
	list_final := json2.decode[AssistantSessionsListResponse](env.http_req(.get,
		'/v1/assistant/sessions', '', {}).body) or { panic(err) }
	mut found_a := false
	mut found_b := false
	for s in list_final.sessions {
		if s.id == chat_a.session.id {
			found_a = true
			assert s.message_count == 6
		}
		if s.id == chat_b.session.id {
			found_b = true
			assert s.message_count == 2
		}
	}
	assert found_a && found_b

	// Targeting an unknown session_id on POST /v1/assistant/messages returns 404.
	bad_target := env.http_req(.post, '/v1/assistant/messages',
		'{"session_id":"missing-session","content":"Hello"}', {})
	assert bad_target.status_code == 404
}

fn test_assistant_social_studio_mcp_tools_and_review_gate() {
	mut env := new_assistant_test_env('veasel-asst-social', true)
	defer { env.close() }

	mut st := env.store
	ws_dir := os.join_path(env.root, 'social-ws')
	os.mkdir_all(ws_dir) or { panic(err) }

	// Seed a public social-enabled project so fail-closed allowlist permits veasel-labs/veasel.
	_ = st.upsert_universal_project(UniversalProject{
		id:                'veasel'
		name:              'Veasel'
		kind:              'engineering'
		public_visibility: 'public'
		social_enabled:    true
		target:            ws_dir
		repositories:      [
			ProjectRepositorySpec{
				name:       'veasel'
				owner:      'veasel-labs'
				path:       ws_dir
				remote_url: 'https://github.com/veasel-labs/veasel'
			},
		]
	}) or { panic(err) }

	sess_resp := json2.decode[AssistantSessionResponse](env.http_req(.get, '/v1/assistant/session',
		'', {}).body) or { panic(err) }
	sess := sess_resp.session

	// 1. veasel_create_social_opportunity enforces fail-closed allowlist and private URL blocks.
	_, bad_opp_ok := execute_veasel_assistant_tool(env.app, 'veasel_create_social_opportunity',
		json2.encode({
			'source_kind': json2.Any('github')
			'source_ref':  json2.Any('private-org/secret-repo')
			'title':       json2.Any('Unlisted repo work')
			'workspace':   json2.Any(ws_dir)
		}), sess)
	assert !bad_opp_ok

	_, bad_url_ok := execute_veasel_assistant_tool(env.app, 'veasel_create_social_opportunity',
		json2.encode({
			'source_kind': json2.Any('github')
			'source_ref':  json2.Any('veasel-labs/veasel')
			'title':       json2.Any('Clean title')
			'urls':        json2.Any([
				json2.Any('https://github.com/veasel-labs/veasel'),
				json2.Any('https://github.com/nanlabs/private-thing'),
			])
			'workspace':   json2.Any(ws_dir)
		}), sess)
	assert !bad_url_ok

	opp1_res, opp1_ok := execute_veasel_assistant_tool(env.app, 'veasel_create_social_opportunity',
		json2.encode({
			'source_kind':     json2.Any('github')
			'source_ref':      json2.Any('veasel-labs/veasel')
			'project_id':      json2.Any('veasel')
			'title':           json2.Any('Veasel ships review-gated Social MCP tools')
			'summary':         json2.Any('Added readonly and draft-only Social Studio tools.')
			'relevance_score': json2.Any(88.5)
			'urls':            json2.Any([
				json2.Any('https://github.com/veasel-labs/veasel/commit/abc123'),
			])
			'commit_sha':      json2.Any('abc123')
			'author':          json2.Any('ulisesjcf')
			'workspace':       json2.Any(ws_dir)
		}), sess)
	assert opp1_ok, opp1_res
	assert opp1_res.contains('"status":"discovered"')
	assert opp1_res.contains('abc123')

	opp2_res, opp2_ok := execute_veasel_assistant_tool(env.app, 'veasel_create_social_opportunity',
		json2.encode({
			'source_kind':     json2.Any('trend')
			'project_id':      json2.Any('veasel')
			'title':           json2.Any('Local-first agent workflows')
			'relevance_score': json2.Any(70.0)
			'workspace':       json2.Any(ws_dir)
		}), sess)
	assert opp2_ok, opp2_res

	// 2. veasel_list_social_opportunities filters by status/source_kind and honors limit.
	opp_list_res, opp_list_ok := execute_veasel_assistant_tool(env.app, 'veasel_list_social_opportunities',
		'{"status":"discovered","source_kind":"github","limit":10}', sess)
	assert opp_list_ok, opp_list_res
	assert opp_list_res.contains('"count":1')
	assert opp_list_res.contains('abc123')

	opp_lim_res, opp_lim_ok := execute_veasel_assistant_tool(env.app, 'veasel_list_social_opportunities',
		'{"limit":1}', sess)
	assert opp_lim_ok, opp_lim_res
	assert opp_lim_res.contains('"total":2')
	assert opp_lim_res.contains('"count":1')

	// 3. veasel_create_social_campaign enforces editorial lint, private checks, and strict review gate.
	em_dash := '\u2014'
	bad_em_res, bad_em_ok := execute_veasel_assistant_tool(env.app, 'veasel_create_social_campaign',
		json2.encode({
			'platform':    json2.Any('x')
			'title':       json2.Any('Bad em dash post')
			'body':        json2.Any('Veasel ships fast ' + em_dash + ' try it at https://github.com/veasel-labs/veasel')
			'source_urls': json2.Any([json2.Any('https://github.com/veasel-labs/veasel')])
			'workspace':   json2.Any(ws_dir)
		}), sess)
	assert !bad_em_ok
	assert bad_em_res.contains('em_dash')

	bad_priv_res, bad_priv_ok := execute_veasel_assistant_tool(env.app, 'veasel_create_social_campaign',
		json2.encode({
			'platform':    json2.Any('x')
			'title':       json2.Any('Leaked client mention')
			'body':        json2.Any('Built this at NaNLABS today.')
			'source_urls': json2.Any([json2.Any('https://github.com/veasel-labs/veasel')])
			'workspace':   json2.Any(ws_dir)
		}), sess)
	assert !bad_priv_ok
	assert bad_priv_res.contains('blocked') || bad_priv_res.contains('private_source_leak')

	// Invalid scheduled_at fails cleanly before persisting.
	_, bad_sched_ok := execute_veasel_assistant_tool(env.app, 'veasel_create_social_campaign',
		json2.encode({
			'platform':     json2.Any('x')
			'title':        json2.Any('Bad time')
			'body':         json2.Any('Clean update from https://github.com/veasel-labs/veasel')
			'scheduled_at': json2.Any('not-a-timestamp')
			'source_urls':  json2.Any([json2.Any('https://github.com/veasel-labs/veasel')])
			'workspace':    json2.Any(ws_dir)
		}), sess)
	assert !bad_sched_ok

	// Default submit_for_review=true transitions draft -> review_pending (even if status="published" is injected).
	cmp1_res, cmp1_ok := execute_veasel_assistant_tool(env.app, 'veasel_create_social_campaign',
		json2.encode({
			'platform':         json2.Any('x')
			'title':            json2.Any('Review-gated Social MCP launch')
			'body':             json2.Any('Veasel now exposes review-gated Social Studio MCP tools: https://github.com/veasel-labs/veasel')
			'scheduled_at':     json2.Any('2026-12-30T15:00:00Z')
			'provider_adapter': json2.Any('buffer')
			'source_urls':      json2.Any([json2.Any('https://github.com/veasel-labs/veasel')])
			'content_category': json2.Any('release')
			'status':           json2.Any('published')
			'workspace':        json2.Any(ws_dir)
		}), sess)
	assert cmp1_ok, cmp1_res
	assert cmp1_res.contains('"status":"review_pending"')
	assert cmp1_res.contains('"review_gated":true')
	assert cmp1_res.contains('"submitted_for_review":true')

	// Confirm the review_pending campaign is visible in Attention Center.
	att_res, att_ok := execute_veasel_assistant_tool(env.app, 'veasel_list_attention',
		'{"kind":"social_publish","status":"pending"}', sess)
	assert att_ok, att_res
	assert att_res.contains('Review-gated Social MCP launch')

	// submit_for_review=false keeps campaign strictly in draft.
	cmp2_res, cmp2_ok := execute_veasel_assistant_tool(env.app, 'veasel_create_social_campaign',
		json2.encode({
			'platform':          json2.Any('linkedin')
			'title':             json2.Any('LinkedIn engineering draft')
			'body':              json2.Any('Short technical note on ACP control-plane tooling: https://github.com/veasel-labs/veasel')
			'source_urls':       json2.Any([json2.Any('https://github.com/veasel-labs/veasel')])
			'submit_for_review': json2.Any(false)
			'workspace':         json2.Any(ws_dir)
		}), sess)
	assert cmp2_ok, cmp2_res
	assert cmp2_res.contains('"status":"draft"')
	assert cmp2_res.contains('"submitted_for_review":false')

	// 4. veasel_list_social_campaigns filters by status and respects limit.
	cmp_rp_res, cmp_rp_ok := execute_veasel_assistant_tool(env.app, 'veasel_list_social_campaigns',
		'{"status":"review_pending","limit":10}', sess)
	assert cmp_rp_ok, cmp_rp_res
	assert cmp_rp_res.contains('"count":1')
	assert cmp_rp_res.contains('Review-gated Social MCP launch')

	cmp_all_res, cmp_all_ok := execute_veasel_assistant_tool(env.app, 'veasel_list_social_campaigns',
		'{"limit":1}', sess)
	assert cmp_all_ok, cmp_all_res
	assert cmp_all_res.contains('"total":2')
	assert cmp_all_res.contains('"count":1')

	// 5. veasel_reconcile_social aggregates global_pause, accounts, external_schedules, and active campaigns.
	_ = st.upsert_social_account('x-main', 'x', 'ulisesjcf', false) or { panic(err) }
	_ = st.import_external_schedule(SocialExternalScheduleInput{
		provider:     'buffer'
		external_id:  'buf-post-1'
		platform:     'x'
		body:         'External scheduled post from Buffer.'
		scheduled_at: '2026-12-31T12:00:00Z'
		status:       'scheduled'
	}) or { panic(err) }

	rec_res, rec_ok := execute_veasel_assistant_tool(env.app, 'veasel_reconcile_social', '{}', sess)
	assert rec_ok, rec_res
	assert rec_res.contains('"global_pause":')
	assert rec_res.contains('"accounts":')
	assert rec_res.contains('x-main')
	assert rec_res.contains('"external_schedules":')
	assert rec_res.contains('buf-post-1')
	assert rec_res.contains('"scheduled_campaigns":')
	assert rec_res.contains('Review-gated Social MCP launch')
	assert rec_res.contains('LinkedIn engineering draft')
	assert !rec_res.contains('access_token')
	assert !rec_res.contains('api_key')

	// 6. Plan mode allows readonly social tools and blocks write social tools via /v1/assistant/tools/execute.
	env.app.set_assistant_turn_plan_mode(sess.id, true)
	defer { env.app.set_assistant_turn_plan_mode(sess.id, false) }
	for ro_social in ['veasel_list_social_opportunities', 'veasel_list_social_campaigns',
		'veasel_reconcile_social'] {
		r := env.http_req(.post, '/v1/assistant/tools/execute',
			'{"name":"${ro_social}","arguments":{},"session_id":"${sess.id}"}', {})
		assert r.status_code == 200, 'expected ${ro_social} allowed in plan mode: ${r.body}'
	}
	for wr_social in ['veasel_create_social_opportunity', 'veasel_create_social_campaign'] {
		r := env.http_req(.post, '/v1/assistant/tools/execute',
			'{"name":"${wr_social}","arguments":{},"session_id":"${sess.id}"}', {})
		assert r.status_code == 403, 'expected ${wr_social} blocked in plan mode: ${r.body}'
	}
}
