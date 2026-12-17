module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct SteeringActivityHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut app SteeringActivityHTTPServer) init_server(server &veb.Server) {
	app.server_ready <- server
}

@['/v1/sessions/:id/steer'; post]
pub fn (mut app SteeringActivityHTTPServer) post_steer(mut ctx Context, id string) veb.Result {
	return app.app.post_session_steer(mut ctx, id)
}

@['/v1/sessions/:id/steer'; get]
pub fn (mut app SteeringActivityHTTPServer) get_steer(mut ctx Context, id string) veb.Result {
	return app.app.get_session_steer(mut ctx, id)
}

@['/v1/activity'; get]
pub fn (mut app SteeringActivityHTTPServer) get_activity(mut ctx Context) veb.Result {
	return app.app.get_activity_replay(mut ctx)
}

@['/v1/projects/:id/activity'; get]
pub fn (mut app SteeringActivityHTTPServer) get_project_activity(mut ctx Context, id string) veb.Result {
	return app.app.get_project_activity_replay(mut ctx, id)
}

fn run_steering_activity_http_test_server(mut app SteeringActivityHTTPServer) {
	veb.run_at[SteeringActivityHTTPServer, Context](mut app,
		host:   '127.0.0.1'
		family: .ip
		port:   app.port
	) or { panic(err) }
}

fn steering_test_temp_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir) or { panic(err) }
	return dir
}

fn test_steering_migration_65_and_idempotency() {
	root := steering_test_temp_dir('veasel-steer-m65')
	defer { os.rmdir_all(root) or {} }
	db_path := os.join_path(root, 'veasel.sqlite3')

	mut store := open_store(db_path) or { panic(err) }
	assert latest_schema_version >= 67
	assert store.db.q_int('SELECT MAX(version) FROM schema_migrations') or { panic(err) } == latest_schema_version
	assert sqlite_table_exists(&store.db, 'session_steering_queue')
	assert sqlite_table_exists(&store.db, 'activity_replay_log')

	// Remove migration 67 marker and reopen to verify idempotency.
	store.db.exec('DELETE FROM schema_migrations WHERE version = 67') or { panic(err) }
	store.close() or { panic(err) }

	mut reopened := open_store(db_path) or { panic(err) }
	defer { reopened.close() or {} }
	assert reopened.db.q_int('SELECT MAX(version) FROM schema_migrations') or { panic(err) } == latest_schema_version
	assert sqlite_table_exists(&reopened.db, 'session_steering_queue')
	assert sqlite_table_exists(&reopened.db, 'activity_replay_log')
}

fn test_steering_queue_priority_drain_sse_and_injection() {
	root := steering_test_temp_dir('veasel-steer-queue')
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	session := store.create_session(SessionInput{
		title:     'Live Steering Session'
		directory: root
		person_id: 'lead-dev'
	}) or { panic(err) }

	// Empty directive must be rejected.
	if _ := store.enqueue_session_steering(session.id, EnqueueSteeringInput{
		directive: '   '
	})
	{
		assert false, 'empty directive should fail'
	}

	// Enqueue normal, urgent, and high directives (including a secret to verify redaction).
	d_normal := store.enqueue_session_steering(session.id, EnqueueSteeringInput{
		directive:  'Keep tests concise'
		priority:   'normal'
		project_id: 'proj-952'
		issue_id:   '952'
	}) or { panic(err) }
	d_urgent := store.enqueue_session_steering(session.id, EnqueueSteeringInput{
		directive:  'Stop touching auth.v and use token sk-live-secret-token-1234567890 only via env'
		priority:   'urgent'
		author:     'ulises'
		project_id: 'proj-952'
		issue_id:   '952'
	}) or { panic(err) }
	d_high := store.enqueue_session_steering(session.id, EnqueueSteeringInput{
		message:    'Add pagination coverage'
		priority:   'high'
		project_id: 'proj-952'
		issue_id:   '952'
	}) or { panic(err) }

	assert d_normal.status == 'queued'
	assert d_urgent.status == 'queued'
	assert d_high.status == 'queued'
	assert d_urgent.delivery_channel == 'v_native'
	assert d_urgent.person_id == 'lead-dev'

	// Verify SSE events were recorded and redacted.
	events := store.events_after(0) or { panic(err) }
	mut queued_events := 0
	for ev in events {
		if ev.type == 'session.steering_queued' && ev.session_id == session.id {
			queued_events++
			assert !ev.data.delta.contains('sk-live-secret-token-1234567890')
		}
	}
	assert queued_events == 3

	// Inject mid-turn into messages + trace_steps (round > 0 => mid_turn=true).
	mut messages := [
		ChatMessage{
			role:    'user'
			content: 'Initial task'
		},
	]
	mut trace_steps := [
		ATIFStep{
			step_id: 1
			source:  'user'
			message: 'Initial task'
		},
	]
	app.inject_pending_session_steering(session.id, 'op-123', true, mut messages, mut trace_steps)
	assert messages.len == 2
	assert messages[1].role == 'user'
	assert messages[1].content.contains('<operator-steer')
	// Urgent must appear before high, and high before normal.
	idx_urgent := messages[1].content.index('Stop touching auth.v') or { -1 }
	idx_high := messages[1].content.index('Add pagination coverage') or { -1 }
	idx_normal := messages[1].content.index('Keep tests concise') or { -1 }
	assert idx_urgent >= 0 && idx_high > idx_urgent && idx_normal > idx_high
	assert trace_steps.len == 2

	// All directives should now be marked injected_mid_turn with applied_at set.
	remaining := store.list_session_steering(session.id, 'queued') or { panic(err) }
	assert remaining.len == 0
	applied := store.list_session_steering(session.id, 'injected_mid_turn') or { panic(err) }
	assert applied.len == 3
	for item in applied {
		assert item.applied_at.len > 0
		assert item.operation_id == 'op-123'
	}

	// Next-turn delivery status when mid_turn=false.
	_ = store.enqueue_session_steering(session.id, EnqueueSteeringInput{
		directive: 'Run v fmt before committing'
	}) or { panic(err) }
	next_turn := store.drain_pending_session_steering(session.id, 'op-124', false) or {
		panic(err)
	}
	assert next_turn.len == 1
	assert next_turn[0].status == 'delivered_next_turn'
}

fn test_provider_mid_run_steer_capability_flags() {
	assert provider_supports_mid_run_steer('')
	assert provider_supports_mid_run_steer('veasel')
	assert provider_supports_mid_run_steer('claude-code')
	assert provider_supports_mid_run_steer('codex')
	assert provider_supports_mid_run_steer('opencode')
	assert provider_supports_mid_run_steer('muse')
	assert !provider_supports_mid_run_steer('aider')
	assert !provider_supports_mid_run_steer('pi')

	ch_claude, ok_claude := session_steering_delivery_channel(Session{
		harness: 'claude-code'
	})
	assert ch_claude == 'cli_native' && ok_claude

	ch_aider, ok_aider := session_steering_delivery_channel(Session{
		harness: 'aider'
	})
	assert ch_aider == 'next_turn_fallback' && !ok_aider
}

fn test_activity_replay_feed_filters_redaction_and_pagination() {
	root := steering_test_temp_dir('veasel-activity-feed')
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	s1 := store.create_session(SessionInput{
		title:     'Session A'
		directory: root
		person_id: 'alice'
	}) or { panic(err) }
	s2 := store.create_session(SessionInput{
		title:     'Session B'
		directory: root
		person_id: 'bob'
	}) or { panic(err) }

	e1 := store.record_activity_entry(ActivityReplayInput{
		project_id:   'proj-alpha'
		session_id:   s1.id
		operation_id: 'op-1'
		issue_id:     '952'
		event_kind:   'tool'
		title:        'Read config'
		summary:      'Found api_key=ghp_1234567890abcdef1234567890abcdef1234'
		detail:       'Authorization: Bearer sk-ant-secret-99999999999999'
	}) or { panic(err) }
	e2 := store.record_activity_entry(ActivityReplayInput{
		project_id:   'proj-alpha'
		session_id:   s1.id
		operation_id: 'op-1'
		issue_id:     '952'
		event_kind:   'diff'
		title:        'Edited steering_activity.v'
		summary:      '+42 -3 lines'
	}) or { panic(err) }
	e3 := store.record_activity_entry(ActivityReplayInput{
		project_id:    'proj-alpha'
		session_id:    s2.id
		operation_id:  'op-2'
		issue_id:      '953'
		event_kind:    'usage'
		title:         'Turn completed'
		summary:       'claude-sonnet'
		input_tokens:  1200
		output_tokens: 340
		cost_usd:      0.0125
	}) or { panic(err) }
	_ = store.record_activity_entry(ActivityReplayInput{
		project_id: 'proj-beta'
		session_id: s2.id
		event_kind: 'error'
		title:      'Build failed'
		summary:    'exit 1'
	}) or { panic(err) }

	// Redaction check.
	assert !e1.summary.contains('ghp_1234567890')
	assert e1.summary.contains('[REDACTED]')
	assert !e1.detail.contains('sk-ant-secret')
	assert e1.person_id == 'alice'

	// Filter by project_id.
	alpha := store.query_activity_replay(ActivityReplayQuery{
		project_id: 'proj-alpha'
	}) or { panic(err) }
	assert alpha.ok
	assert alpha.items.len == 3
	assert alpha.items[0].id == e1.id
	assert alpha.items[1].id == e2.id
	assert alpha.items[2].id == e3.id
	assert !alpha.has_more

	// Filter by person_id + event_kind.
	alice_diffs := store.query_activity_replay(ActivityReplayQuery{
		project_id: 'proj-alpha'
		person_id:  'alice'
		event_kind: 'diff'
	}) or { panic(err) }
	assert alice_diffs.items.len == 1
	assert alice_diffs.items[0].id == e2.id

	// Filter by issue_id.
	issue_953 := store.query_activity_replay(ActivityReplayQuery{
		project_id: 'proj-alpha'
		issue_id:   '953'
	}) or { panic(err) }
	assert issue_953.items.len == 1
	assert issue_953.items[0].input_tokens == 1200
	assert issue_953.items[0].output_tokens == 340

	// Pagination with limit & before_id maintains chronological order.
	page1 := store.query_activity_replay(ActivityReplayQuery{
		project_id: 'proj-alpha'
		limit:      2
	}) or { panic(err) }
	assert page1.items.len == 2
	assert page1.has_more
	assert page1.items[0].id == e1.id
	assert page1.items[1].id == e2.id

	page_before := store.query_activity_replay(ActivityReplayQuery{
		project_id: 'proj-alpha'
		before_id:  e3.id
		limit:      2
	}) or { panic(err) }
	assert page_before.items.len == 2
	assert page_before.items[0].id == e1.id
	assert page_before.items[1].id == e2.id
}

fn steering_test_auth_header() http.Header {
	api_auth_state().configure('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
		'', true)
	mut header := http.new_header(key: .content_type, value: 'application/json')
	header.set(.authorization, 'Bearer bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
	return header
}

fn test_steering_and_activity_http_endpoints() {
	root := steering_test_temp_dir('veasel-steer-http')
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	session := store.create_session(SessionInput{
		title:     'HTTP Steering Session'
		directory: root
		person_id: 'operator-bot'
	}) or { panic(err) }

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut server_app := &SteeringActivityHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_steering_activity_http_test_server(mut server_app)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	auth := steering_test_auth_header()

	// POST /v1/sessions/:id/steer
	post_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/sessions/${session.id}/steer'
		method: .post
		header: auth
		data:   '{"directive":"Focus on SQLite indexes","priority":"urgent","project_id":"proj-http","issue_id":"952"}'
	) or { panic(err) }
	assert post_resp.status_code == 202
	post_body := json2.decode[SteeringQueueResponse](post_resp.body) or { panic(err) }
	assert post_body.ok
	assert post_body.session_id == session.id
	assert post_body.supports_mid_run_steer
	assert post_body.pending_count == 1
	if d := post_body.directive {
		assert d.priority == 'urgent'
		assert d.status == 'queued'
	} else {
		assert false, 'expected directive in POST response'
	}

	// GET /v1/sessions/:id/steer
	get_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/sessions/${session.id}/steer'
		method: .get
		header: auth
	) or { panic(err) }
	assert get_resp.status_code == 200
	get_body := json2.decode[SteeringQueueResponse](get_resp.body) or { panic(err) }
	assert get_body.ok
	assert get_body.directives.len == 1
	assert get_body.pending_count == 1

	// GET /v1/activity?project_id=proj-http&session_id=...&limit=10
	act_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/activity?project_id=proj-http&session_id=${session.id}&limit=10'
		method: .get
		header: auth
	) or { panic(err) }
	assert act_resp.status_code == 200
	act_body := json2.decode[ActivityReplayPage](act_resp.body) or { panic(err) }
	assert act_body.ok
	assert act_body.project_id == 'proj-http'
	assert act_body.items.len == 1
	assert act_body.items[0].event_kind == 'steer'

	// GET /v1/projects/:id/activity
	proj_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/projects/proj-http/activity?event_kind=steer&limit=5'
		method: .get
		header: auth
	) or { panic(err) }
	assert proj_resp.status_code == 200
	proj_body := json2.decode[ActivityReplayPage](proj_resp.body) or { panic(err) }
	assert proj_body.ok
	assert proj_body.items.len == 1
	assert proj_body.items[0].issue_id == '952'

	// Invalid session returns 404.
	missing_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/sessions/does-not-exist/steer'
		method: .get
		header: auth
	) or { panic(err) }
	assert missing_resp.status_code == 404
}
