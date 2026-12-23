module main

import json2
import net
import net.http
import os
import sync
import time
import uuid
import veb

struct TeamworkProviderFixture {
mut:
	mu             sync.Mutex
	calls          int
	block_first    bool
	first_started  chan bool
	first_release  chan bool
	interview_json string
	plan_json      string
	worker_text    string
}

fn (mut fixture TeamworkProviderFixture) handle(request http.Request) http.Response {
	fixture.mu.lock()
	fixture.calls++
	call_num := fixture.calls
	block := fixture.block_first && call_num == 1
	interview_json := fixture.interview_json
	plan_json := fixture.plan_json
	worker_text := fixture.worker_text
	fixture.mu.unlock()

	if block {
		fixture.first_started <- true
		_ := <-fixture.first_release
	}

	req_body := request.data
	if req_body.contains('Code implementer') {
		mut tool_name := ''
		mut tool_args := ''
		mut call_id := ''
		if !req_body.contains('call_search_1') {
			tool_name = 'workspace_search'
			tool_args = '{"query":"documentation"}'
			call_id = 'call_search_1'
		} else if !req_body.contains('call_read_1') {
			tool_name = 'workspace_read_file'
			tool_args = '{"path":"README.md"}'
			call_id = 'call_read_1'
		} else if !req_body.contains('call_propose_1') {
			tool_name = 'workspace_propose_file_content'
			tool_args = '{"path":"README.md","content":"updated by team\\n"}'
			call_id = 'call_propose_1'
		}
		if tool_name.len > 0 {
			tool_chunk := OpenAIStreamChunk{
				choices: [
					OpenAIStreamChoice{
						delta: OpenAIStreamDelta{
							tool_calls: [
								OpenAIStreamToolCallDelta{
									index:    0
									id:       call_id
									type:     'function'
									function: OpenAIStreamFunctionDelta{
										name:      tool_name
										arguments: tool_args
									}
								},
							]
						}
					},
				]
				usage:   OpenAIUsage{
					prompt_tokens:     10
					completion_tokens: 5
					total_tokens:      15
				}
			}
			encoded := json2.encode(tool_chunk)
			mut tool_resp := http.Response{}
			tool_resp.set_status(.ok)
			tool_resp.header.set(.content_type, 'text/event-stream')
			tool_resp.body = 'data: ${encoded}\n\ndata: [DONE]\n\n'
			return tool_resp
		}
	}
	mut reply := worker_text
	if req_body.contains('Teamwork Scoping Coordinator') {
		reply = interview_json
	} else if req_body.contains('Teamwork Lead Coordinator') {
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

fn start_teamwork_provider_fixture(mut fixture TeamworkProviderFixture) !(&http.Server, thread) {
	mut server := &http.Server{
		accept_timeout:       100 * time.millisecond
		handler:              fixture
		addr:                 '127.0.0.1:0'
		show_startup_message: false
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

struct TeamworkHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut app TeamworkHTTPServer) init_server(server &veb.Server) {
	app.server_ready <- server
}

@['/v1/capabilities'; get]
pub fn (mut app TeamworkHTTPServer) capabilities(mut ctx Context) veb.Result {
	return app.app.capabilities(mut ctx)
}

@['/v1/sessions/:id/teamwork'; post]
pub fn (mut app TeamworkHTTPServer) create_teamwork(mut ctx Context, id string) veb.Result {
	return app.app.create_session_teamwork(mut ctx, id)
}

@['/v1/sessions/:id/teamwork'; get]
pub fn (mut app TeamworkHTTPServer) list_teamwork(mut ctx Context, id string) veb.Result {
	return app.app.list_session_teamwork(mut ctx, id)
}

@['/v1/sessions/:id/teamwork/:team_id'; get]
pub fn (mut app TeamworkHTTPServer) get_teamwork(mut ctx Context, id string, team_id string) veb.Result {
	return app.app.get_session_teamwork(mut ctx, id, team_id)
}

@['/v1/sessions/:id/teamwork/:team_id/interview'; post]
pub fn (mut app TeamworkHTTPServer) answer_interview(mut ctx Context, id string, team_id string) veb.Result {
	return app.app.answer_session_teamwork_interview(mut ctx, id, team_id)
}

@['/v1/sessions/:id/teamwork/:team_id/cancel'; post]
pub fn (mut app TeamworkHTTPServer) cancel_teamwork(mut ctx Context, id string, team_id string) veb.Result {
	return app.app.cancel_session_teamwork(mut ctx, id, team_id)
}

@['/v1/sessions/:id/teamwork/:team_id/integrate'; post]
pub fn (mut app TeamworkHTTPServer) integrate_teamwork(mut ctx Context, id string, team_id string) veb.Result {
	return app.app.integrate_session_teamwork(mut ctx, id, team_id)
}

fn run_teamwork_http_test_server(mut app TeamworkHTTPServer) {
	veb.run_at[TeamworkHTTPServer, Context](mut app, host: '127.0.0.1', family: .ip, port: app.port) or {
		panic(err)
	}
}

fn teamwork_test_auth_header() http.Header {
	mut header := http.new_header()
	header.set(.authorization, 'Bearer bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
	return header
}

fn init_teamwork_test_repo(root string) string {
	workspace := os.join_path(root, 'workspace')
	os.mkdir_all(workspace) or { panic(err) }
	_ = run_workspace_git_command(workspace, ['init', '-b', 'main']) or { panic(err) }
	_ = run_workspace_git_command(workspace, ['config', 'user.email', 'veasel@example.com']) or {
		panic(err)
	}
	_ = run_workspace_git_command(workspace, ['config', 'user.name', 'Veasel']) or { panic(err) }
	os.write_file(os.join_path(workspace, 'README.md'), '# README\ndocumentation initial\n') or { panic(err) }
	_ = run_workspace_git_command(workspace, ['add', 'README.md']) or { panic(err) }
	_ = run_workspace_git_command(workspace, ['commit', '-m', 'init']) or { panic(err) }
	return workspace
}

fn wait_for_teamwork_snapshot(base_url string, header http.Header, pred fn (TeamworkRunSnapshot) bool) TeamworkRunSnapshot {
	deadline := time.sys_mono_now() + u64(15 * time.second)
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

fn test_parse_teamwork_slash_command() {
	assert parse_teamwork_slash_command('/teamwork')? == TeamworkSlashCommand{
		kind:           'launch'
		skip_interview: false
		prompt:         ''
	}
	assert parse_teamwork_slash_command('  /teamwork   status ')? == TeamworkSlashCommand{
		kind:           'status'
		skip_interview: false
		prompt:         ''
	}
	assert parse_teamwork_slash_command('/teamwork cancel')? == TeamworkSlashCommand{
		kind:           'cancel'
		skip_interview: false
		prompt:         ''
	}
	assert parse_teamwork_slash_command('/teamwork stop')? == TeamworkSlashCommand{
		kind:           'cancel'
		skip_interview: false
		prompt:         ''
	}
	assert parse_teamwork_slash_command('/teamwork --skip-interview')? == TeamworkSlashCommand{
		kind:           'launch'
		skip_interview: true
		prompt:         ''
	}
	assert parse_teamwork_slash_command('/teamwork --fast --no-interview build auth')? == TeamworkSlashCommand{
		kind:           'launch'
		skip_interview: true
		prompt:         'build auth'
	}
	assert parse_teamwork_slash_command('/teamwork build auth')? == TeamworkSlashCommand{
		kind:           'launch'
		skip_interview: false
		prompt:         'build auth'
	}
	assert parse_teamwork_slash_command('/teamworkfoo') == none
	assert parse_teamwork_slash_command('hello /teamwork') == none
}

fn test_normalize_teamwork_plan_maps_uuids_breaks_cycles_serializes_overlaps_and_adds_reviewer() {
	drafts := [
		TeamworkPlanDraftTask{
			key:         'a'
			title:       'Impl A'
			description: 'Edit src/a.v'
			role:        'implementer'
			owned_paths: ['src']
			depends_on:  ['b', 'missing-key']
		},
		TeamworkPlanDraftTask{
			key:         'b'
			title:       'Impl B'
			description: 'Edit src/a.v too'
			role:        'implementer'
			owned_paths: ['src/sub']
			depends_on:  ['a']
		},
		TeamworkPlanDraftTask{
			key:         'c'
			title:       'Impl C'
			description: 'Edit docs/x.md'
			role:        'implementer'
			owned_paths: ['docs/x.md']
			depends_on:  []string{}
		},
	]
	tasks, members := normalize_teamwork_plan('team-1', drafts, 'openai', 'gpt-test')
	assert tasks.len == 4
	assert members.len == 4
	assert tasks[tasks.len - 1].role == 'reviewer'
	// Verify every depends_on is a valid UUID of another task and acyclic.
	mut idx_by_id := map[string]int{}
	for i, t in tasks {
		_ := canonical_operation_id(t.id) or { panic(err) }
		idx_by_id[t.id] = i
		assert t.seq == i + 1
	}
	for i, t in tasks {
		for dep_id in t.depends_on {
			dep_idx := idx_by_id[dep_id] or { panic('unknown dep_id ${dep_id}') }
			assert dep_idx < i, 'topological order violated: ${dep_idx} >= ${i}'
		}
	}
	// Overlapping implementers (src and src/sub) must have a dependency edge between them.
	impl_a := tasks.filter(it.title == 'Impl A')[0]
	impl_b := tasks.filter(it.title == 'Impl B')[0]
	assert (impl_a.id in impl_b.depends_on) || (impl_b.id in impl_a.depends_on)
	// Auto-appended reviewer must depend on all 3 implementers.
	reviewer := tasks[tasks.len - 1]
	assert reviewer.depends_on.len == 3
}

fn test_teamwork_store_migration_v46_and_startup_recovery() {
	root := os.join_path(os.temp_dir(), 'veasel-teamwork-recovery-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_teamwork_test_repo(root)
	db_path := os.join_path(root, 'veasel.sqlite3')
	mut store := open_store(db_path) or { panic(err) }
	assert store.db.q_int('SELECT MAX(version) FROM schema_migrations') or { panic(err) } == latest_schema_version
	session := store.create_session(SessionInput{ title: 'Recovery', directory: workspace }) or {
		panic(err)
	}
	snap_running, _ := store.create_teamwork_run(session.id, 'req-run', 'Goal 1', true, 'ask',
		'openai', 'gpt-test') or { panic(err) }
	_ = store.upsert_teamwork_member(snap_running.run.id, session.id, 'coordinator', 'coordinator',
		'', 'working', 'Running', []string{}, 'openai', 'gpt-test') or { panic(err) }
	_ = store.db.exec_param_many("UPDATE teamwork_runs SET status = 'running' WHERE id = ?", [
		snap_running.run.id,
	]) or { panic(err) }
	// Create a second session for an interviewing run interrupted while generating.
	session2 := store.create_session(SessionInput{ title: 'Recovery 2', directory: workspace }) or {
		panic(err)
	}
	snap_interview, _ := store.create_teamwork_run(session2.id, 'req-int', 'Goal 2', false, 'ask',
		'openai', 'gpt-test') or { panic(err) }
	store.close() or { panic(err) }

	mut reopened := open_store(db_path) or { panic(err) }
	defer { reopened.close() or {} }
	recovered_run := reopened.get_teamwork_snapshot(session.id, snap_running.run.id) or {
		panic(err)
	}
	assert recovered_run.run.status == 'failed'
	assert recovered_run.run.error.contains('server restarted')
	assert recovered_run.members[0].status == 'uncertain'

	recovered_int := reopened.get_teamwork_snapshot(session2.id, snap_interview.run.id) or {
		panic(err)
	}
	assert recovered_int.run.status == 'interviewing'
	assert !recovered_int.interview.generating
	assert recovered_int.interview.error.contains('interrupted by server restart')
}

fn test_teamwork_http_lifecycle_interview_skip_cancel_and_integrate() {
	root := os.join_path(os.temp_dir(), 'veasel-teamwork-http-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_teamwork_test_repo(root)

	mut fixture := TeamworkProviderFixture{
		first_started:  chan bool{cap: 1}
		first_release:  chan bool{cap: 1}
		interview_json: '{"ready_to_launch":false,"questions":[{"id":"q1","header":"Scope","question":"Which file?","options":[{"label":"README.md","description":"Update README"}],"allow_other":true}]}'
		plan_json:      '{"headline":"Update README safely","tasks":[{"key":"t1","title":"Explore repo","description":"Read README.md","role":"explorer","owned_paths":["README.md"],"depends_on":[]},{"key":"t2","title":"Update README","description":"Edit README.md","role":"implementer","owned_paths":["README.md"],"depends_on":["t1"]}]}'
		worker_text:    'Verified and completed.'
	}
	mut provider_server, provider_thread := start_teamwork_provider_fixture(mut fixture) or {
		panic(err)
	}
	defer {
		select {
			fixture.first_release <- true {
			}
			else {
			}
		}
		provider_server.stop()
		provider_thread.wait()
	}

	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }
	api_auth_state().configure('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', '',
		true)
	defer { api_auth_state().reset() }

	session := store.create_session(SessionInput{
		title:     'Teamwork E2E'
		directory: workspace
	}) or { panic(err) }

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut api_app := &TeamworkHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	api_thread := spawn run_teamwork_http_test_server(mut api_app)
	api_server := <-api_app.server_ready
	api_server.wait_till_running() or { panic(err) }
	defer {
		api_server.shutdown(timeout: 5 * time.second) or {}
		api_thread.wait()
	}
	base := 'http://127.0.0.1:${port}'
	headers := teamwork_test_auth_header()

	// 1. Capabilities include sessions.teamwork.
	caps_resp := http.fetch(url: '${base}/v1/capabilities', header: headers) or { panic(err) }
	assert caps_resp.status_code == 200
	caps := json2.decode[Capabilities](caps_resp.body) or { panic(err) }
	assert 'sessions.teamwork' in caps.features

	// 2. Unconfigured model returns 503.
	unconfigured_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork'
		method: .post
		header: headers
		data:   '{"prompt":"Do work"}'
	) or { panic(err) }
	assert unconfigured_resp.status_code == 503

	// Configure provider.
	mut settings := app.model_settings
	settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'teamwork-fixture'
		base_url: 'http://${provider_server.addr}/v1'
		api_key:  'fixture-only-key'
	}) or { panic(err) }

	// Verify CLI provider resolution supports empty preferred_model.
	cli_session := store.create_session(SessionInput{
		title:              'CLI Pref'
		directory:          workspace
		preferred_provider: 'claude-code'
		preferred_model:    ''
	}) or { panic(err) }
	cli_cfg := app.resolve_teamwork_model_config(cli_session, '', '') or { panic(err) }
	assert cli_cfg.provider == 'claude-code'
	assert cli_cfg.model == 'default'

	// 3. Invalid execution_policy -> 400; disallowed auto-edit -> 403.
	bad_policy := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork'
		method: .post
		header: headers
		data:   '{"prompt":"Do work","execution_policy":"bogus"}'
	) or { panic(err) }
	assert bad_policy.status_code == 400
	forbidden_policy := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork'
		method: .post
		header: headers
		data:   '{"prompt":"Do work","execution_policy":"auto-edit"}'
	) or { panic(err) }
	assert forbidden_policy.status_code == 403

	// 4. Start teamwork with interview (round 1).
	create_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork'
		method: .post
		header: headers
		data:   '{"request_id":"req-1","prompt":"Update documentation in README"}'
	) or { panic(err) }
	assert create_resp.status_code == 202
	created := json2.decode[TeamworkRunSnapshot](create_resp.body) or { panic(err) }
	team_id := created.run.id
	assert created.run.status == 'interviewing'

	// Idempotent replay -> 200; mismatch -> 409; second active run -> 409.
	replay_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork'
		method: .post
		header: headers
		data:   '{"request_id":"req-1","prompt":"Update documentation in README"}'
	) or { panic(err) }
	assert replay_resp.status_code == 200
	conflict_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork'
		method: .post
		header: headers
		data:   '{"request_id":"req-2","prompt":"Different work"}'
	) or { panic(err) }
	assert conflict_resp.status_code == 409

	// Wait for interview round 1 questions.
	ready_snap := wait_for_teamwork_snapshot('${base}/v1/sessions/${session.id}/teamwork/${team_id}',
		headers, fn (s TeamworkRunSnapshot) bool {
			return !s.interview.generating && s.interview.questions.len == 1
		})
	assert ready_snap.interview.round == 1
	assert ready_snap.interview.questions[0].id == 'q1'

	// Integrate while non-terminal -> 409.
	early_int := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork/${team_id}/integrate'
		method: .post
		header: headers
	) or { panic(err) }
	assert early_int.status_code == 409, 'early_int -> ${early_int.status_code} ${early_int.body}'

	// Submit round 1 answer -> triggers round 2; also verify launch completes run.
	ans_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork/${team_id}/interview'
		method: .post
		header: headers
		data:   '{"action":"answer","answers":[{"question_id":"q1","answer":"README.md"}]}'
	) or { panic(err) }
	assert ans_resp.status_code == 202

	round2_snap := wait_for_teamwork_snapshot('${base}/v1/sessions/${session.id}/teamwork/${team_id}',
		headers, fn (s TeamworkRunSnapshot) bool {
			return !s.interview.generating && s.interview.round == 2
		})
	assert round2_snap.run.refined_brief.contains('README.md')

	launch_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork/${team_id}/interview'
		method: .post
		header: headers
		data:   '{"action":"launch","additional_notes":"Run tests"}'
	) or { panic(err) }
	assert launch_resp.status_code == 202

	// Wait for completion.
	done_snap := wait_for_teamwork_snapshot('${base}/v1/sessions/${session.id}/teamwork/${team_id}',
		headers, fn (s TeamworkRunSnapshot) bool {
			return s.run.status in ['completed', 'failed', 'cancelled']
		})
	assert done_snap.run.status == 'completed'
	assert done_snap.tasks.len == 3 // explorer, implementer, auto-appended reviewer
	assert done_snap.tasks.all(it.status == 'completed')
	assert done_snap.members.any(it.role == 'coordinator' && it.status == 'completed')
	assert done_snap.members.any(it.role == 'implementer' && it.subagent_run_id.len > 0)
	// No unpaired messages injected into parent session chat history!
	assert (store.messages_for_session(session.id, 50) or { panic(err) }).len == 0
	assert !app.session_has_active_turn(session.id)

	// Integrate implementer proposal into parent workspace edit proposals (parent checkout untouched).
	int_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork/${team_id}/integrate'
		method: .post
		header: headers
	) or { panic(err) }
	assert int_resp.status_code == 200
	integrated := json2.decode[TeamworkIntegrateResponse](int_resp.body) or { panic(err) }
	impl_member := done_snap.members.filter(it.role == 'implementer')[0]
	impl_sub := store.get_subagent_run(impl_member.subagent_run_id) or { panic(err) }
	child_edits := store.workspace_edits(impl_sub.child_session_id) or { []WorkspaceEditSummary{} }
	assert integrated.total_proposals == 1, 'int_resp=${int_resp.body} child_edits=${child_edits} impl_note=${done_snap.tasks[1].note}'
	assert integrated.total_conflicts == 0
	assert os.read_file(os.join_path(workspace, 'README.md')) or { panic(err) } == '# README\ndocumentation initial\n'

	// Idempotent cancel on terminal run returns 200.
	term_cancel := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork/${team_id}/cancel'
		method: .post
		header: headers
	) or { panic(err) }
	assert term_cancel.status_code == 200

	// 5. Async interview skip guard: block first provider call, skip while generating, then release.
	fixture.mu.lock()
	fixture.calls = 0
	fixture.block_first = true
	fixture.mu.unlock()
	skip_create := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork'
		method: .post
		header: headers
		data:   '{"prompt":"Skip while generating"}'
	) or { panic(err) }
	assert skip_create.status_code == 202
	skip_snap := json2.decode[TeamworkRunSnapshot](skip_create.body) or { panic(err) }
	_ = <-fixture.first_started
	// Answering while generating -> 409.
	busy_ans := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork/${skip_snap.run.id}/interview'
		method: .post
		header: headers
		data:   '{"action":"answer","additional_notes":"early"}'
	) or { panic(err) }
	assert busy_ans.status_code == 409
	// Skipping while generating -> 202, cancels interview, starts planning.
	skip_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork/${skip_snap.run.id}/interview'
		method: .post
		header: headers
		data:   '{"action":"skip"}'
	) or { panic(err) }
	assert skip_resp.status_code == 202
	fixture.first_release <- true
	fixture.mu.lock()
	fixture.block_first = false
	fixture.mu.unlock()

	// Cancel run while executing or after completion; wait for terminal state.
	_ = http.fetch(
		url:    '${base}/v1/sessions/${session.id}/teamwork/${skip_snap.run.id}/cancel'
		method: .post
		header: headers
	) or { http.Response{} }
	final_skip := wait_for_teamwork_snapshot('${base}/v1/sessions/${session.id}/teamwork/${skip_snap.run.id}',
		headers, fn (s TeamworkRunSnapshot) bool {
			return s.run.status in ['completed', 'failed', 'cancelled']
		})
	assert final_skip.run.status in ['completed', 'cancelled']

	// List endpoint returns runs newest first and active == none.
	list_resp := http.fetch(url: '${base}/v1/sessions/${session.id}/teamwork', header: headers) or {
		panic(err)
	}
	assert list_resp.status_code == 200
	listed := json2.decode[TeamworkListResponse](list_resp.body) or { panic(err) }
	assert listed.session_id == session.id
	assert listed.active == none
	assert listed.runs.len == 2
	assert listed.runs[0].id == skip_snap.run.id
}

fn test_openapi_documents_teamwork_routes_and_schemas() {
	openapi := os.read_file('docs/openapi.yaml') or { panic(err) }
	for operation_id in ['listSessionTeamwork', 'createSessionTeamwork', 'getSessionTeamwork',
		'answerSessionTeamworkInterview', 'cancelSessionTeamwork', 'integrateSessionTeamwork'] {
		assert openapi.contains('operationId: ${operation_id}'), operation_id
	}
	for schema in ['TeamworkCreateInput', 'TeamworkInterviewInput', 'TeamworkInterviewState',
		'TeamworkMember', 'TeamworkTask', 'TeamworkBoardPost', 'TeamworkRun', 'TeamworkRunSnapshot',
		'TeamworkListResponse', 'TeamworkIntegrateResponse'] {
		assert openapi.contains('${schema}:'), schema
	}
}

fn test_teamwork_integrate_detects_cross_member_path_conflicts() {
	root := os.join_path(os.temp_dir(), 'veasel-teamwork-conflict-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_teamwork_test_repo(root)

	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }
	api_auth_state().configure('cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc', '',
		true)
	defer { api_auth_state().reset() }

	session := store.create_session(SessionInput{ title: 'Conflict Test', directory: workspace }) or {
		panic(err)
	}
	parent_op := store.ensure_subagent_parent_operation(session.id) or { panic(err) }
	sub1 := store.create_subagent_run(session.id, parent_op, 'conflict-1', 'implementer', 1,
		'Impl 1', workspace) or { panic(err) }
	_ = store.begin_subagent_run(sub1.id) or { panic(err) }
	_ = store.finish_subagent_run(sub1.id, 'completed', 'done 1', '') or { panic(err) }
	_ = store.claim_subagent_outcome(sub1.id) or { panic(err) }
	draft1 := prepare_workspace_edit(workspace, 'README.md', 'from impl 1\n') or { panic(err) }
	_ = store.create_workspace_edit(sub1.child_session_id, draft1) or { panic(err) }

	sub2 := store.create_subagent_run(session.id, parent_op, 'conflict-2', 'implementer', 1,
		'Impl 2', workspace) or { panic(err) }
	_ = store.begin_subagent_run(sub2.id) or { panic(err) }
	_ = store.finish_subagent_run(sub2.id, 'completed', 'done 2', '') or { panic(err) }
	_ = store.claim_subagent_outcome(sub2.id) or { panic(err) }
	draft2 := prepare_workspace_edit(workspace, 'README.md', 'from impl 2\n') or { panic(err) }
	_ = store.create_workspace_edit(sub2.child_session_id, draft2) or { panic(err) }

	snap, _ := store.create_teamwork_run(session.id, 'req-conflict', 'Conflict goal', true, 'ask',
		'', '') or { panic(err) }
	_ = store.upsert_teamwork_member(snap.run.id, session.id, 'implementer-1', 'implementer',
		'implementer', 'completed', 'Done', ['README.md'], 'openai', 'gpt') or { panic(err) }
	store.update_teamwork_member_state(snap.run.id, session.id, 'implementer-1', 'completed',
		'Done', sub1.id, '', 'openai', 'gpt', 'done 1', '') or { panic(err) }
	_ = store.upsert_teamwork_member(snap.run.id, session.id, 'implementer-2', 'implementer',
		'implementer', 'completed', 'Done', ['README.md'], 'openai', 'gpt') or { panic(err) }
	store.update_teamwork_member_state(snap.run.id, session.id, 'implementer-2', 'completed',
		'Done', sub2.id, '', 'openai', 'gpt', 'done 2', '') or { panic(err) }
	store.finish_teamwork_run(snap.run.id, session.id, 'completed', 'Completed', 'done', '') or {
		panic(err)
	}

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut api_app := &TeamworkHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	api_thread := spawn run_teamwork_http_test_server(mut api_app)
	api_server := <-api_app.server_ready
	api_server.wait_till_running() or { panic(err) }
	defer {
		api_server.shutdown(timeout: 5 * time.second) or {}
		api_thread.wait()
	}
	mut hdr := http.new_header()
	hdr.set(.authorization, 'Bearer cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc')
	resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/sessions/${session.id}/teamwork/${snap.run.id}/integrate'
		method: .post
		header: hdr
	) or { panic(err) }
	assert resp.status_code == 200
	integrated := json2.decode[TeamworkIntegrateResponse](resp.body) or { panic(err) }
	assert integrated.total_conflicts == 1
	assert integrated.results[1].conflicts[0].path == 'README.md'
	assert integrated.results[1].conflicts[0].reason.contains('Cross-member path conflict')
}

fn test_teamwork_cli_permission_mode_respects_provider_capabilities() {
	claude_spec := provider_cli_by_id('claude-code') or { panic('missing claude-code') }
	codex_spec := provider_cli_by_id('codex') or { panic('missing codex') }
	opencode_spec := provider_cli_by_id('opencode') or { panic('missing opencode') }
	muse_spec := provider_cli_by_id('muse') or { panic('missing muse') }
	assert teamwork_cli_permission_mode(claude_spec) == 'plan'
	assert teamwork_cli_permission_mode(codex_spec) == 'plan'
	assert teamwork_cli_permission_mode(opencode_spec) == 'ask'
	assert teamwork_cli_permission_mode(muse_spec) == 'plan'
}

fn test_teamwork_cancel_registration_tokens_and_closing_guard() {
	root := os.join_path(os.temp_dir(), 'veasel-teamwork-tokens-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	team_id := uuid.new_v4().str()
	mut ctx1, cancel1, token1 := app.register_teamwork_cancel(team_id)
	mut ctx2, cancel2, token2 := app.register_teamwork_cancel(team_id)
	assert token1 != token2
	// Old registration was cancelled on replacement.
	assert turn_context_error(mut ctx1) != none
	assert turn_context_error(mut ctx2) == none

	// Stale token1 cannot remove token2's active registration.
	app.clear_teamwork_cancel(team_id, token1, cancel1)
	assert app.teamwork_cancels[team_id].token == token2
	assert turn_context_error(mut ctx2) == none

	// Explicit cancellation cancels ctx2 via token2's handle.
	app.cancel_teamwork_context(team_id)
	assert turn_context_error(mut ctx2) != none
	cancel2()

	// Closing guard: once cancel_all_teamwork_runs runs, new registrations immediately cancel.
	app.cancel_all_teamwork_runs()
	assert app.teamwork_closing
	mut ctx3, cancel3, _ := app.register_teamwork_cancel(team_id)
	assert turn_context_error(mut ctx3) != none
	assert team_id !in app.teamwork_cancels
	cancel3()
}

fn test_teamwork_duplicate_launch_and_skip_replay_regressions() {
	root := os.join_path(os.temp_dir(), 'veasel-teamwork-regressions-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_teamwork_test_repo(root)

	mut fixture := TeamworkProviderFixture{
		first_started:  chan bool{cap: 1}
		first_release:  chan bool{cap: 1}
		interview_json: '{"ready_to_launch":false,"questions":[{"id":"q1","header":"Scope","question":"Which file?","options":[{"label":"README.md","description":"Update README"}],"allow_other":true}]}'
		plan_json:      '{"headline":"Update README safely","tasks":[{"key":"t1","title":"Explore repo","description":"Read README.md","role":"explorer","owned_paths":["README.md"],"depends_on":[]}]}'
		worker_text:    'Verified and completed.'
	}
	mut provider_server, provider_thread := start_teamwork_provider_fixture(mut fixture) or {
		panic(err)
	}
	defer {
		select {
			fixture.first_release <- true {
			}
			else {
			}
		}
		provider_server.stop()
		provider_thread.wait()
	}

	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }
	api_auth_state().configure('dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd', '',
		true)
	defer { api_auth_state().reset() }
	mut settings := app.model_settings
	settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'teamwork-fixture'
		base_url: 'http://${provider_server.addr}/v1'
		api_key:  'fixture-only-key'
	}) or { panic(err) }

	session_a := store.create_session(SessionInput{ title: 'Dup Launch', directory: workspace }) or {
		panic(err)
	}
	session_b := store.create_session(SessionInput{ title: 'Skip Replay', directory: workspace }) or {
		panic(err)
	}

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut api_app := &TeamworkHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	api_thread := spawn run_teamwork_http_test_server(mut api_app)
	api_server := <-api_app.server_ready
	api_server.wait_till_running() or { panic(err) }
	defer {
		api_server.shutdown(timeout: 5 * time.second) or {}
		api_thread.wait()
	}
	base := 'http://127.0.0.1:${port}'
	mut headers := http.new_header()
	headers.set(.authorization, 'Bearer dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd')

	// 1. Duplicate launch must return 409 without cancelling the active orchestrator.
	create_a := http.fetch(
		url:    '${base}/v1/sessions/${session_a.id}/teamwork'
		method: .post
		header: headers
		data:   '{"request_id":"dup-launch-req","prompt":"Update documentation in README","skip_interview":false}'
	) or { panic(err) }
	assert create_a.status_code == 202
	snap_a := json2.decode[TeamworkRunSnapshot](create_a.body) or { panic(err) }
	_ = wait_for_teamwork_snapshot('${base}/v1/sessions/${session_a.id}/teamwork/${snap_a.run.id}',
		headers, fn (s TeamworkRunSnapshot) bool {
			return !s.interview.generating && s.interview.questions.len == 1
		})
	launch_1 := http.fetch(
		url:    '${base}/v1/sessions/${session_a.id}/teamwork/${snap_a.run.id}/interview'
		method: .post
		header: headers
		data:   '{"action":"launch"}'
	) or { panic(err) }
	assert launch_1.status_code == 202
	launch_2 := http.fetch(
		url:    '${base}/v1/sessions/${session_a.id}/teamwork/${snap_a.run.id}/interview'
		method: .post
		header: headers
		data:   '{"action":"launch"}'
	) or { panic(err) }
	assert launch_2.status_code == 409
	done_a := wait_for_teamwork_snapshot('${base}/v1/sessions/${session_a.id}/teamwork/${snap_a.run.id}',
		headers, fn (s TeamworkRunSnapshot) bool {
			return s.run.status in ['completed', 'failed', 'cancelled']
		})
	assert done_a.run.status == 'completed'
	assert !done_a.run.cancel_requested

	// 2. Replaying original create request_id after interview skip returns 200 OK; conflicting skip_interview returns 409.
	create_b := http.fetch(
		url:    '${base}/v1/sessions/${session_b.id}/teamwork'
		method: .post
		header: headers
		data:   '{"request_id":"skip-replay-req","prompt":"Update documentation in README","skip_interview":false}'
	) or { panic(err) }
	assert create_b.status_code == 202
	snap_b := json2.decode[TeamworkRunSnapshot](create_b.body) or { panic(err) }
	skip_b := http.fetch(
		url:    '${base}/v1/sessions/${session_b.id}/teamwork/${snap_b.run.id}/interview'
		method: .post
		header: headers
		data:   '{"action":"skip"}'
	) or { panic(err) }
	assert skip_b.status_code == 202
	replay_b := http.fetch(
		url:    '${base}/v1/sessions/${session_b.id}/teamwork'
		method: .post
		header: headers
		data:   '{"request_id":"skip-replay-req","prompt":"Update documentation in README","skip_interview":false}'
	) or { panic(err) }
	assert replay_b.status_code == 200
	replayed_snap := json2.decode[TeamworkRunSnapshot](replay_b.body) or { panic(err) }
	assert replayed_snap.run.id == snap_b.run.id
	mismatch_b := http.fetch(
		url:    '${base}/v1/sessions/${session_b.id}/teamwork'
		method: .post
		header: headers
		data:   '{"request_id":"skip-replay-req","prompt":"Update documentation in README","skip_interview":true}'
	) or { panic(err) }
	assert mismatch_b.status_code == 409
	_ = wait_for_teamwork_snapshot('${base}/v1/sessions/${session_b.id}/teamwork/${snap_b.run.id}',
		headers, fn (s TeamworkRunSnapshot) bool {
			return s.run.status in ['completed', 'failed', 'cancelled']
		})
}

fn test_adaptive_teamwork_topology_and_permission_ceiling() {
	assert select_teamwork_topology('convert thumbnail.png to webp', false, false) == 'single_direct'
	assert select_teamwork_topology('normalize audio loudnorm -14 LUFS', false, false) == 'single_direct'
	assert select_teamwork_topology('capture footage then edit and render trailer pipeline',
		false, false) == 'sequential_pipeline'
	assert select_teamwork_topology('refactor auth and database across modules in parallel',
		true, false) == 'parallel_specialists'

	// Parent permission ceiling prevents worker escalation.
	enforce_parent_permission_ceiling(['workspace.read', 'creative.edit'], ['workspace.read']) or {
		assert false, err.msg()
		panic(err)
	}
	if _ := enforce_parent_permission_ceiling(['workspace.read', 'creative.edit'], [
		'social.publish',
	]) {
		assert false, 'worker exceeding parent_permission_ceiling must fail closed'
	}

	// Promote ephemeral specialist creates people/<id>.json atomically and rejects slug collisions.
	ws := os.join_path(os.temp_dir(), 'veasel-promote-${uuid.new_v4().str()}')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(ws) or {} }

	person := Person{
		spec:               person_spec_id
		id:                 'motion-specialist'
		name:               'Koda'
		role:               'motion-designer'
		goal:               'Create Blender intros cleanly'
		preferred_provider: 'anthropic'
		preferred_model:    'claude-sonnet'
		skills:             ['blender']
	}
	saved := save_workspace_person(ws, person, true) or {
		assert false, err.msg()
		panic(err)
	}
	assert saved.id == 'motion-specialist'
	if _ := save_workspace_person(ws, person, true) {
		assert false, 'duplicate slug promotion must return collision conflict'
	}

	// Non-git creative workspace simple prompt selects single_direct and create_teamwork_run leaves
	// topology unset ('') so run_teamwork_orchestrator never gets overridden by a SQLite 'dynamic_team' default.
	assert select_teamwork_topology('summarize trailer shots in folder', false, false) == 'single_direct'
	db_dir := os.join_path(ws, 'db')
	os.mkdir_all(db_dir, mode: 0o700) or { panic(err) }
	mut store := open_store(os.join_path(db_dir, 'veasel.db')) or { panic(err) }
	defer { store.close() or {} }
	sess := store.create_session(SessionInput{
		title:     'Non-git creative session'
		directory: ws
	}) or { panic(err) }
	snap, created := store.create_teamwork_run(sess.id, 'req-nongit-direct', 'summarize trailer shots in folder',
		true, 'ask', '', '') or {
		assert false, err.msg()
		panic(err)
	}
	assert created == true
	assert snap.run.topology == ''
	resolved_topo := if snap.run.topology.len > 0 && snap.run.topology != 'auto' {
		snap.run.topology
	} else {
		select_teamwork_topology(snap.run.goal, os_is_git_repo(sess.directory), false)
	}
	assert resolved_topo == 'single_direct'
}

fn test_teamwork_prompts_include_multirepo_project_context_and_omit_single_repo() {
	multi_proj := UniversalProject{
		id:           'platform-suite'
		name:         'Platform Suite'
		kind:         'engineering'
		repositories: [
			ProjectRepositorySpec{
				name:           'backend-api'
				path:           '/tmp/platform/backend-api'
				default_branch: 'main'
			},
			ProjectRepositorySpec{
				name:           'web-app'
				path:           '/tmp/platform/web-app'
				default_branch: 'main'
			},
		]
	}
	single_proj := UniversalProject{
		id:           'solo-repo'
		name:         'Solo Repo'
		kind:         'engineering'
		repositories: [
			ProjectRepositorySpec{
				name: 'solo-repo'
				path: '/tmp/solo-repo'
			},
		]
	}
	multi_ctx := format_universal_project_context(multi_proj, '/tmp/platform/backend-api')
	single_ctx := format_universal_project_context(single_proj, '/tmp/solo-repo')
	assert multi_ctx.contains('<veasel_project_context>')
	assert single_ctx == ''

	// 1. Interview prompt
	interview_multi := build_teamwork_interview_messages(1, 'Sync API schema with frontend',
		multi_ctx)
	assert interview_multi[0].content.contains('<veasel_project_context>')
	assert interview_multi[0].content.contains('/tmp/platform/web-app')
	interview_single := build_teamwork_interview_messages(1, 'Fix typo', single_ctx)
	assert !interview_single[0].content.contains('<veasel_project_context>')

	// 2. Direct topology router prompt
	direct_multi := build_teamwork_direct_messages('/tmp/platform/backend-api',
		'Check API and UI versions', multi_ctx)
	assert direct_multi[0].content.contains('<veasel_project_context>')
	assert direct_multi[0].content.contains('web-app')
	direct_single := build_teamwork_direct_messages('/tmp/solo-repo', 'Summarize README',
		single_ctx)
	assert !direct_single[0].content.contains('<veasel_project_context>')

	// 3. Planner prompt
	planner_multi := build_teamwork_planner_messages('/tmp/platform/backend-api',
		'Add health endpoint and UI badge', multi_ctx)
	assert planner_multi[0].content.contains('<veasel_project_context>')
	assert planner_multi[0].content.contains('/tmp/platform/web-app')
	planner_single := build_teamwork_planner_messages('/tmp/solo-repo', 'Refactor parser',
		single_ctx)
	assert !planner_single[0].content.contains('<veasel_project_context>')

	// 4. Worker brief
	task := TeamworkTask{
		id:          't1'
		seq:         1
		title:       'Inspect sibling repos'
		description: 'Compare shared types across repos'
		owned_paths: ['src/']
	}
	brief_multi := build_teamwork_worker_brief_with_project_context('Align shared types',
		task, [task], map[string]string{}, multi_ctx)
	assert brief_multi.contains('<veasel_project_context>')
	assert brief_multi.contains('/tmp/platform/web-app')
	brief_single := build_teamwork_worker_brief_with_project_context('Align shared types',
		task, [task], map[string]string{}, single_ctx)
	assert !brief_single.contains('<veasel_project_context>')
}

fn test_classify_teamwork_interview_provider_error() {
	quota_msg := classify_teamwork_interview_provider_error("You've hit your usage limit for today. Upgrade to continue.")
	assert quota_msg.contains('quota or rate limit')
	assert quota_msg.contains('Skip & Launch')
	assert !quota_msg.contains('invalid JSON')

	rate_msg := classify_teamwork_interview_provider_error('HTTP 429 Too Many Requests: rate limit exceeded')
	assert rate_msg.contains('quota or rate limit')
	assert rate_msg.contains('429')

	billing_msg := classify_teamwork_interview_provider_error('Error: insufficient_quota, please check your credit balance')
	assert billing_msg.contains('quota or rate limit')

	auth_msg := classify_teamwork_interview_provider_error('Error: Not authenticated. Please sign in again.')
	assert auth_msg.contains('authentication failed')
	assert auth_msg.contains('Skip & Launch')

	// Normal non-JSON prose must not be misclassified as a provider quota/auth error.
	assert classify_teamwork_interview_provider_error('Here are three clarifying questions about your project.') == ''
	assert classify_teamwork_interview_provider_error('') == ''
}

fn test_select_teamwork_topology_spanish_and_multirepo_never_single_direct() {
	spanish_goal := 'quiero que analices tooooodas las issues abiertas, todos los PRs, y te hagas cargo de todo!!! no pares hasta dejar todo en main! con el CI 100% verde en todo!'
	assert select_teamwork_topology(spanish_goal, false, false) == 'parallel_specialists'
	assert select_teamwork_topology(spanish_goal, true, false) == 'parallel_specialists'
	assert select_teamwork_topology('triage open issues and PRs', false, false) == 'dynamic_team'
	// Simple deterministic non-git tasks keep single_direct.
	assert select_teamwork_topology('convert thumbnail.png to webp', false, false) == 'single_direct'
}

fn test_teamwork_direct_cli_permission_mode_preserves_writable_modes() {
	codex_spec := provider_cli_by_id('codex') or { panic('expected codex spec') }
	assert teamwork_direct_cli_permission_mode(codex_spec, 'sandbox-auto', 'ask') == 'bypass'
	assert teamwork_direct_cli_permission_mode(codex_spec, 'ask', 'bypass') == 'bypass'
	assert teamwork_direct_cli_permission_mode(codex_spec, 'auto-edit', 'ask') == 'accept-edits'
	assert teamwork_direct_cli_permission_mode(codex_spec, 'ask', 'accept-edits') == 'accept-edits'
	assert teamwork_direct_cli_permission_mode(codex_spec, 'ask', 'ask') == 'ask'
	assert teamwork_direct_cli_permission_mode(codex_spec, 'ask', 'plan') == 'plan'
}

fn test_teamwork_runner_lease_populates_fleet_spec_and_resolves_project_slug_dir() {
	root := os.join_path(os.temp_dir(), 'veasel-tw-runner-lease-${uuid.new_v4().str()}')
	ws_root := os.join_path(root, 'workspaces')
	proj_ws := os.join_path(ws_root, 'create-awesome-app')
	os.mkdir_all(proj_ws) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	org, _, _ := store.create_organization('Test Org', 'test-org', 'token', '', '', true,
		'owner-1', 'owner@example.com', 'Owner') or { panic(err) }
	node, _ := store.register_runner_node(org.id, 'colibri', 'colibri', 'linux', 'x86_64',
		['hub', 'colibri'], [], [], 4) or { panic(err) }
	sess := store.create_session(SessionInput{
		title:     'Multi-repo session'
		directory: proj_ws
	}) or { panic(err) }
	snap, _ := store.create_teamwork_run_with_options(sess.id, 'req-runner-1',
		'Triage all PRs across repos', true, 'auto-edit', 'codex', 'gpt-6-sol', 'dynamic_team', 4,
		'colibri') or { panic(err) }
	task := TeamworkTask{
		id:              'task-1'
		team_id:         snap.run.id
		seq:             1
		title:           'Triage Create-Node-App'
		role:            'implementer'
		assigned_member: 'implementer-1'
		runner_target:   'colibri'
	}
	lease := enqueue_teamwork_task_runner_lease_with_context(mut store, snap.run, task, node,
		org.id, 'Triage PRs', 'create-awesome-app', 'create-awesome-app', 'codex', 'gpt-6-sol') or {
		panic(err)
	}
	payload := json2.decode[NodeDispatchPayload](lease.payload_json) or { panic(err) }
	assert payload.project_slug == 'create-awesome-app'
	assert payload.fleet_spec.members.len == 1
	assert payload.fleet_spec.members[0].provider == 'codex'
	assert payload.fleet_spec.members[0].model == 'gpt-6-sol'
	resolved_dir := resolve_confined_node_lease_dir(ws_root, lease, map[string]string{}) or {
		panic(err)
	}
	assert os.real_path(resolved_dir) == os.real_path(proj_ws)
}
