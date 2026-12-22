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

struct SlashTeamworkProviderFixture {
mut:
	mu            sync.Mutex
	calls         int
	block_first   bool
	first_started chan bool
	first_release chan bool
}

fn (mut fixture SlashTeamworkProviderFixture) handle(request http.Request) http.Response {
	fixture.mu.lock()
	fixture.calls++
	call_num := fixture.calls
	block := fixture.block_first && call_num == 1
	fixture.mu.unlock()

	if block {
		fixture.first_started <- true
		_ := <-fixture.first_release
	}

	reply := if request.data.contains('Teamwork Lead Coordinator') {
		'{"topology":"single_direct","rationale":"single task","tasks":[{"key":"t1","title":"Audit","description":"Inspect README.md","role":"implementer","owned_paths":["README.md"],"depends_on":[]}]}'
	} else {
		'Audit completed cleanly.'
	}
	chunk := OpenAIStreamChunk{
		choices: [OpenAIStreamChoice{
			delta: OpenAIStreamDelta{
				content: reply
			}
		}]
		usage:   OpenAIUsage{
			prompt_tokens:     8
			completion_tokens: 4
			total_tokens:      12
		}
	}
	mut response := http.Response{}
	response.set_status(.ok)
	response.header.set(.content_type, 'text/event-stream')
	response.body = 'data: ${json2.encode(chunk)}\n\ndata: [DONE]\n\n'
	return response
}

fn start_slash_teamwork_provider_fixture(mut fixture SlashTeamworkProviderFixture) !(&http.Server, thread) {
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

struct SlashTeamworkHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut app SlashTeamworkHTTPServer) init_server(server &veb.Server) {
	app.server_ready <- server
}

@['/v1/sessions/:id/messages'; post]
pub fn (mut app SlashTeamworkHTTPServer) send_message(mut ctx Context, id string) veb.Result {
	return app.app.send_session_message(mut ctx, id)
}

@['/v1/sessions/:id/teamwork'; get]
pub fn (mut app SlashTeamworkHTTPServer) list_teamwork(mut ctx Context, id string) veb.Result {
	return app.app.list_session_teamwork(mut ctx, id)
}

@['/v1/sessions/:id/events'; get]
pub fn (mut app SlashTeamworkHTTPServer) history_events(mut ctx Context, id string) veb.Result {
	return app.app.get_session_history_events(mut ctx, id)
}

fn run_slash_teamwork_http_test_server(mut app SlashTeamworkHTTPServer) {
	veb.run_at[SlashTeamworkHTTPServer, Context](mut app,
		host:   '127.0.0.1'
		family: .ip
		port:   app.port
	) or { panic(err) }
}

fn slash_teamwork_auth_header(respond_async bool) http.Header {
	mut header := http.new_header()
	header.set(.authorization, 'Bearer cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc')
	if respond_async {
		header.add_custom('Prefer', 'respond-async') or {}
	}
	return header
}

fn init_slash_teamwork_git_repo(root string) string {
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

fn test_post_messages_teamwork_slash_commands_sync_and_respond_async() {
	root := os.join_path(os.temp_dir(), 'veasel-teamwork-slash-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(root, 'data')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	workspace := init_slash_teamwork_git_repo(root)
	mut fixture := &SlashTeamworkProviderFixture{
		block_first:   true
		first_started: chan bool{cap: 1}
		first_release: chan bool{cap: 1}
	}
	mut provider_server, provider_thread := start_slash_teamwork_provider_fixture(mut fixture) or {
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
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	app.model_settings.update(ModelSettingsInput{
		provider: 'openai-compatible'
		model:    'teamwork-slash-fixture'
		base_url: 'http://${provider_server.addr}/v1'
		api_key:  'fixture-only-key'
	}) or { panic(err) }
	api_auth_state().configure('cccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccccc',
		'', true)
	defer { api_auth_state().reset() }

	session := store.create_session(SessionInput{
		title:     'Teamwork Slash Session'
		directory: workspace
	}) or { panic(err) }
	async_session := store.create_session(SessionInput{
		title:     'Teamwork Slash Async Session'
		directory: workspace
	}) or { panic(err) }

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut api_app := &SlashTeamworkHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	api_thread := spawn run_slash_teamwork_http_test_server(mut api_app)
	api_server := <-api_app.server_ready
	api_server.wait_till_running() or { panic(err) }
	defer {
		api_server.shutdown(timeout: 5 * time.second) or {}
		api_thread.wait()
	}
	base := 'http://127.0.0.1:${port}'
	sync_headers := slash_teamwork_auth_header(false)
	async_headers := slash_teamwork_auth_header(true)

	// 1. Bare /teamwork returns usage guidance without calling an LLM provider.
	usage_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/messages'
		method: .post
		header: sync_headers
		data:   '{"content":"/teamwork"}'
	) or { panic(err) }
	assert usage_resp.status_code == 200
	usage_ex := json2.decode[ChatExchange](usage_resp.body) or { panic(err) }
	assert usage_ex.provider == 'veasel'
	assert usage_ex.model == 'teamwork'
	assert usage_ex.messages[1].content.contains('Usage: /teamwork')
	fixture.mu.lock()
	calls_after_usage := fixture.calls
	fixture.mu.unlock()
	assert calls_after_usage == 0

	// 2. /teamwork --skip-interview Audit creates and launches a teamwork run.
	launch_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/messages'
		method: .post
		header: sync_headers
		data:   '{"content":"/teamwork --skip-interview Audit"}'
	) or { panic(err) }
	assert launch_resp.status_code == 200
	launch_ex := json2.decode[ChatExchange](launch_resp.body) or { panic(err) }
	assert launch_ex.model == 'teamwork'
	assert launch_ex.messages[1].content.contains('Started teamwork run')
	assert launch_ex.messages[1].content.contains('Audit')

	_ := <-fixture.first_started

	list_resp := http.fetch(url: '${base}/v1/sessions/${session.id}/teamwork', header: sync_headers) or {
		panic(err)
	}
	assert list_resp.status_code == 200
	listed := json2.decode[TeamworkListResponse](list_resp.body) or { panic(err) }
	assert listed.runs.len == 1
	assert listed.runs[0].goal == 'Audit'
	assert listed.runs[0].skip_interview

	// 3. /teamwork status works with Prefer: respond-async as well as sync.
	status_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/messages'
		method: .post
		header: async_headers
		data:   '{"content":"/teamwork status"}'
	) or { panic(err) }
	assert status_resp.status_code == 200
	status_ex := json2.decode[ChatExchange](status_resp.body) or { panic(err) }
	assert status_ex.model == 'teamwork'
	assert status_ex.messages[1].content.contains(listed.runs[0].id)
	assert status_ex.messages[1].content.contains('Goal: Audit')

	// 4. /teamwork cancel cancels the active teamwork run.
	cancel_resp := http.fetch(
		url:    '${base}/v1/sessions/${session.id}/messages'
		method: .post
		header: sync_headers
		data:   '{"content":"/teamwork cancel"}'
	) or { panic(err) }
	assert cancel_resp.status_code == 200
	cancel_ex := json2.decode[ChatExchange](cancel_resp.body) or { panic(err) }
	assert cancel_ex.model == 'teamwork'
	assert cancel_ex.messages[1].content.contains('Cancelled teamwork run ${listed.runs[0].id}')

	fixture.first_release <- true

	// 5. /teamwork --skip-interview with Prefer: respond-async returns 200 ChatExchange cleanly.
	async_launch_resp := http.fetch(
		url:    '${base}/v1/sessions/${async_session.id}/messages'
		method: .post
		header: async_headers
		data:   '{"content":"/teamwork --skip-interview Async Audit"}'
	) or { panic(err) }
	assert async_launch_resp.status_code == 200
	async_ex := json2.decode[ChatExchange](async_launch_resp.body) or { panic(err) }
	assert async_ex.model == 'teamwork'
	assert async_ex.messages[1].content.contains('Started teamwork run')

	// 6. Case-insensitive /Teamwork parsing preserves prompt casing.
	parsed_status := parse_teamwork_slash_command('/Teamwork Status') or {
		panic('expected status command')
	}
	assert parsed_status.kind == 'status'
	parsed_launch := parse_teamwork_slash_command('/TEAMWORK --Skip-Interview Audit Repo') or {
		panic('expected launch command')
	}
	assert parsed_launch.kind == 'launch'
	assert parsed_launch.skip_interview
	assert parsed_launch.prompt == 'Audit Repo'

	// 7. Rejects /teamwork launch with 403 in plan_mode, when subagent_run is denied,
	// or inside a veasel_assistant session.
	plan_resp := http.fetch(
		url:    '${base}/v1/sessions/${async_session.id}/messages'
		method: .post
		header: sync_headers
		data:   '{"content":"/teamwork Audit in plan","permission_mode":"plan"}'
	) or { panic(err) }
	assert plan_resp.status_code == 403
	assert plan_resp.body.contains('plan mode')

	deny_sub_resp := http.fetch(
		url:    '${base}/v1/sessions/${async_session.id}/messages'
		method: .post
		header: sync_headers
		data:   '{"content":"/teamwork Audit denied","deny_tools":["subagent_run"]}'
	) or { panic(err) }
	assert deny_sub_resp.status_code == 403
	assert deny_sub_resp.body.contains('execution policy')

	assistant_session := store.create_session(SessionInput{
		title:        'Assistant Session'
		directory:    workspace
		session_kind: session_kind_veasel_assistant
	}) or { panic(err) }
	assistant_resp := http.fetch(
		url:    '${base}/v1/sessions/${assistant_session.id}/messages'
		method: .post
		header: sync_headers
		data:   '{"content":"/teamwork Audit assistant"}'
	) or { panic(err) }
	assert assistant_resp.status_code == 403
	assert assistant_resp.body.contains('veasel_assistant')
}

fn test_live_tool_and_subagent_events_and_session_history_replay() {
	root := os.join_path(os.temp_dir(), 'veasel-live-events-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	workspace := init_slash_teamwork_git_repo(root)

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }

	parent := store.create_session(SessionInput{
		title:     'Live Events Parent'
		directory: workspace
	}) or { panic(err) }
	op_id := uuid.new_v4().str()
	_ = store.create_session_operation(parent.id, op_id) or { panic(err) }

	// 1. agent_runtime tool execution emits tool.started and tool.finished events.
	mut turn_ctx := vcontext.background()
	mut skill_context := SessionSkillContext{}
	mut mcp_connections := []PluginMCPConnection{}
	mut read_paths := map[string]bool{}
	mut inspected_paths := map[string]bool{}
	calls := [
		ProviderToolCall{
			id:       'call-read-1'
			type:     'function'
			function: ProviderFunctionCall{
				name:      'workspace_read_file'
				arguments: '{"path":"README.md"}'
			}
		},
	]
	results := execute_agent_tool_batch(app, mut turn_ctx, workspace, parent.id, op_id,
		calls, mut skill_context, map[string]PluginMCPToolBinding{}, mut mcp_connections,
		ExecutionPolicyTurn{ mode: .ask }, mut read_paths, mut inspected_paths,
		map[string]string{}) or { panic(err) }
	assert results.len == 1

	// 2. subagents lifecycle emits subagent.updated on parent_session_id.
	sub := store.create_subagent_run(parent.id, op_id, 'sub-req-1', 'reviewer', 1, 'Review README',
		workspace) or { panic(err) }
	_ = store.begin_subagent_run(sub.id) or { panic(err) }
	_ = store.finish_subagent_run(sub.id, 'completed', 'Looks good', '') or { panic(err) }

	queued_sub := store.create_subagent_run(parent.id, op_id, 'sub-req-2', 'explorer',
		1, 'Queued child', workspace) or { panic(err) }
	_ = store.cancel_queued_subagent_run(queued_sub.id, 'cancelled in test') or { panic(err) }

	// 3. Record compaction, steering, teamwork, and an assistant.delta (which replay must exclude).
	store.record_assistant_delta(parent.id, op_id, 'partial stream') or { panic(err) }
	store.record_session_compaction(parent.id, op_id, SessionCompactionMeasurement{
		triggered:                    true
		reason:                       'message_pressure'
		bytes_before:                 80_000
		bytes_after:                  12_000
		estimated_token_bound_before: 20_000
		estimated_token_bound_after:  3_000
		summarized_message_count:     40
		kept_message_count:           16
	}, 'Compacted summary') or { panic(err) }
	_ = store.enqueue_session_steering(parent.id, EnqueueSteeringInput{
		directive: 'focus on tests'
		author:    'operator'
		priority:  'high'
	}) or { panic(err) }
	_ = store.drain_pending_session_steering(parent.id, op_id, true) or { panic(err) }
	insert_teamwork_event_unlocked(mut store.db, parent.id, 'teamwork.started', EventData{
		teamwork_id:     uuid.new_v4().str()
		teamwork_status: 'running'
		teamwork_phase:  'Planning'
	}) or { panic(err) }

	history := store.session_history_events(parent.id) or { panic(err) }
	types := history.map(it.type)
	assert 'tool.started' in types
	assert 'tool.finished' in types
	assert 'subagent.updated' in types
	assert 'session.compaction' in types
	assert 'session.steering_queued' in types
	assert 'session.steering_applied' in types
	assert 'teamwork.started' in types
	assert 'assistant.delta' !in types

	// Verify tool.started and tool.finished metadata and subagent.updated parent scoping.
	started_ev := history.filter(it.type == 'tool.started')[0]
	assert started_ev.data.tool_call_id == 'call-read-1'
	assert started_ev.data.tool_name == 'workspace_read_file'
	assert started_ev.data.tool_kind == 'read'
	finished_ev := history.filter(it.type == 'tool.finished')[0]
	assert finished_ev.data.tool_call_id == 'call-read-1'
	assert finished_ev.data.tool_ok

	sub_events := history.filter(it.type == 'subagent.updated')
	assert sub_events.len >= 3
	assert sub_events.all(it.session_id == parent.id)
	assert sub_events.any(it.data.subagent_run_id == sub.id && it.data.subagent_status == 'running')
	assert sub_events.any(it.data.subagent_run_id == sub.id && it.data.subagent_status == 'completed')
	assert sub_events.any(it.data.subagent_run_id == queued_sub.id
		&& it.data.subagent_status == 'cancelled')
}

fn test_long_session_pagination_compaction_and_trim_bounds() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	session := store.create_session(SessionInput{
		title:     'Long Session'
		directory: '/tmp/long-session'
	}) or { panic(err) }

	// Persist 65 exchanges = 130 messages (> max_session_history_page_size = 100).
	for i in 0 .. 65 {
		_ = store.append_exchange(session.id, '', 'user-msg-${i}', 'assistant-msg-${i}',
			'openai-compatible', 'fixture', '', ProviderUsage{}) or { panic(err) }
	}
	paginated := store.messages_for_session_paginated(session.id, 200) or { panic(err) }
	assert paginated.len == 130
	assert paginated[0].content == 'user-msg-0'
	assert paginated[1].content == 'assistant-msg-0'
	assert paginated[128].content == 'user-msg-64'
	assert paginated[129].content == 'assistant-msg-64'

	// Build 120+ message ChatMessage transcripts under message_pressure, byte_pressure, and token_pressure.
	for reason in ['message_pressure', 'byte_pressure', 'token_pressure'] {
		mut msgs := [
			ChatMessage{
				role:    'system'
				content: 'You are Veasel Code.'
			},
		]
		payload := if reason == 'byte_pressure' || reason == 'token_pressure' {
			'z'.repeat(2_000)
		} else {
			'short-turn'
		}
		for i in 0 .. 60 {
			msgs << ChatMessage{
				role:    'user'
				content: 'turn-${i}: ${payload}'
			}
			msgs << ChatMessage{
				role:    'assistant'
				content: 'reply-${i}: ${payload}'
			}
		}
		// Add a trailing tool-call pair to verify pair preservation.
		msgs << ChatMessage{
			role:       'assistant'
			tool_calls: [
				ProviderToolCall{
					id:       'call-tail-${reason}'
					type:     'function'
					function: ProviderFunctionCall{
						name:      'workspace_read_file'
						arguments: '{"path":"main.v"}'
					}
				},
			]
		}
		msgs << ChatMessage{
			role:         'tool'
			name:         'workspace_read_file'
			tool_call_id: 'call-tail-${reason}'
			content:      'fn main() {}'
		}
		assert msgs.len == 123
		cut := find_compaction_cut(msgs, 512_000, reason)
		assert cut >= msgs.len - compaction_keep_recent_messages
		compacted := compact_session_messages(msgs, 32_000, 4_000)
		assert compacted.measurement.triggered
		assert compacted.messages.len <= max_chat_messages
		assert compaction_preserves_tool_call_pairs(compacted.messages)

		// Also verify apply_session_compaction_if_due + trim_messages_to_max_chat_messages bounds.
		mut app_messages := msgs.clone()
		root := os.join_path(os.temp_dir(), 'veasel-compact-${uuid.new_v4().str()}')
		os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
		defer { os.rmdir_all(root) or {} }
		mut app := new_app(store, os.join_path(root, 'plugins'))
		defer { app.close() }
		mut ctx := vcontext.background()
		app.apply_session_compaction_if_due(mut ctx, mut app_messages, session.id, uuid.new_v4().str(),
			time.now().add(5 * time.second), .regular, none) or { panic(err) }
		trimmed := trim_messages_to_max_chat_messages(app_messages)
		assert trimmed.len <= max_chat_messages
		assert compaction_preserves_tool_call_pairs(trimmed)
	}

	// Verify trim_messages_to_max_chat_messages on >64 messages with tool-call pairs near the cut.
	mut raw_over_limit := [
		ChatMessage{
			role:    'system'
			content: 'sys'
		},
	]
	for i in 0 .. 40 {
		raw_over_limit << ChatMessage{
			role:       'assistant'
			tool_calls: [
				ProviderToolCall{
					id:       'c-${i}'
					type:     'function'
					function: ProviderFunctionCall{
						name:      'workspace_read_file'
						arguments: '{}'
					}
				},
			]
		}
		raw_over_limit << ChatMessage{
			role:         'tool'
			tool_call_id: 'c-${i}'
			content:      'ok'
		}
	}
	assert raw_over_limit.len == 81
	trimmed_pairs := trim_messages_to_max_chat_messages(raw_over_limit)
	assert trimmed_pairs.len <= max_chat_messages
	assert compaction_preserves_tool_call_pairs(trimmed_pairs)

	// Verify trailing batch > 62 tool results truncates cleanly while preserving pairs.
	mut big_batch_calls := []ProviderToolCall{cap: 65}
	mut big_batch_msgs := [
		ChatMessage{
			role:    'system'
			content: 'sys'
		},
		ChatMessage{
			role:    'user'
			content: 'run batch'
		},
	]
	for i in 0 .. 65 {
		big_batch_calls << ProviderToolCall{
			id:       'big-${i}'
			type:     'function'
			function: ProviderFunctionCall{
				name:      'workspace_read_file'
				arguments: '{}'
			}
		}
	}
	big_batch_msgs << ChatMessage{
		role:       'assistant'
		tool_calls: big_batch_calls
	}
	for i in 0 .. 65 {
		big_batch_msgs << ChatMessage{
			role:         'tool'
			name:         'workspace_read_file'
			tool_call_id: 'big-${i}'
			content:      'ok-${i}'
		}
	}
	trimmed_big_batch := trim_messages_to_max_chat_messages(big_batch_msgs)
	assert trimmed_big_batch.len <= max_chat_messages
	assert trimmed_big_batch.len > 2
	assert compaction_preserves_tool_call_pairs(trimmed_big_batch)

	// Verify compaction_accepts_candidate under byte_pressure when messages_before > 64
	// accepts message-count reduction even when bytes_after >= bytes_before.
	candidate_reduced := [
		ChatMessage{
			role:    'system'
			content: 'sys'
		},
		ChatMessage{
			role:    'user'
			content: 'summary'
		},
		ChatMessage{
			role:    'assistant'
			content: 'x'.repeat(12_000)
		},
	]
	assert compaction_accepts_candidate('byte_pressure', 10_000, 70, candidate_reduced)
}

fn test_provider_concurrency_defaults_and_env_override() {
	old_conc := os.getenv_opt('VEASEL_MAX_PROVIDER_CONCURRENCY')
	defer {
		if val := old_conc {
			os.setenv('VEASEL_MAX_PROVIDER_CONCURRENCY', val, true)
		} else {
			os.unsetenv('VEASEL_MAX_PROVIDER_CONCURRENCY')
		}
	}

	os.unsetenv('VEASEL_MAX_PROVIDER_CONCURRENCY')
	assert max_provider_concurrency == 8
	assert max_subagent_provider_concurrency == 7
	assert configured_max_provider_concurrency() == 8

	os.setenv('VEASEL_MAX_PROVIDER_CONCURRENCY', '12', true)
	assert configured_max_provider_concurrency() == 12

	os.setenv('VEASEL_MAX_PROVIDER_CONCURRENCY', '2', true)
	assert configured_max_provider_concurrency() == 4

	os.setenv('VEASEL_MAX_PROVIDER_CONCURRENCY', '99', true)
	assert configured_max_provider_concurrency() == 32

	os.setenv('VEASEL_MAX_PROVIDER_CONCURRENCY', '10', true)
	root := os.join_path(os.temp_dir(), 'veasel-conc-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }

	for _ in 0 .. 10 {
		assert app.try_provider_slot(.regular)
	}
	assert !app.try_provider_slot(.regular)
	mut slots := app.provider_slots
	for _ in 0 .. 10 {
		slots.post()
	}
	for _ in 0 .. 9 {
		assert app.try_provider_slot(.subagent)
	}
	assert !app.try_provider_slot(.subagent)
	mut sub_slots := app.subagent_provider_slots
	for _ in 0 .. 9 {
		sub_slots.post()
		slots.post()
	}
}
