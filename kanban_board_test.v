module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct KanbanBoardHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut app KanbanBoardHTTPServer) init_server(server &veb.Server) {
	app.server_ready <- server
}

@['/v1/board/issues'; get]
pub fn (mut app KanbanBoardHTTPServer) list_board_issues(mut ctx Context) veb.Result {
	return app.app.list_board_issues(mut ctx)
}

@['/v1/board/issues'; post]
pub fn (mut app KanbanBoardHTTPServer) create_board_issue(mut ctx Context) veb.Result {
	return app.app.create_board_issue(mut ctx)
}

@['/v1/board/wakeups/due'; get]
pub fn (mut app KanbanBoardHTTPServer) list_due_board_wakeups(mut ctx Context) veb.Result {
	return app.app.list_due_board_wakeups(mut ctx)
}

@['/v1/board/issues/:id'; get]
pub fn (mut app KanbanBoardHTTPServer) get_board_issue(mut ctx Context, id string) veb.Result {
	return app.app.get_board_issue(mut ctx, id)
}

@['/v1/board/issues/:id'; patch]
pub fn (mut app KanbanBoardHTTPServer) patch_board_issue(mut ctx Context, id string) veb.Result {
	return app.app.patch_board_issue(mut ctx, id)
}

@['/v1/board/issues/:id'; delete]
pub fn (mut app KanbanBoardHTTPServer) delete_board_issue(mut ctx Context, id string) veb.Result {
	return app.app.delete_board_issue(mut ctx, id)
}

@['/v1/board/issues/:id/comments'; get]
pub fn (mut app KanbanBoardHTTPServer) list_board_issue_comments(mut ctx Context, id string) veb.Result {
	return app.app.list_board_issue_comments(mut ctx, id)
}

@['/v1/board/issues/:id/comments'; post]
pub fn (mut app KanbanBoardHTTPServer) create_board_issue_comment(mut ctx Context, id string) veb.Result {
	return app.app.create_board_issue_comment(mut ctx, id)
}

@['/v1/board/issues/:id/wakeup'; post]
pub fn (mut app KanbanBoardHTTPServer) schedule_board_issue_wakeup(mut ctx Context, id string) veb.Result {
	return app.app.schedule_board_issue_wakeup(mut ctx, id)
}

@['/v1/board/workflows/:project_id'; get]
pub fn (mut app KanbanBoardHTTPServer) get_board_workflow(mut ctx Context, project_id string) veb.Result {
	return app.app.get_board_workflow(mut ctx, project_id)
}

@['/v1/board/workflows/:project_id'; put]
pub fn (mut app KanbanBoardHTTPServer) put_board_workflow(mut ctx Context, project_id string) veb.Result {
	return app.app.put_board_workflow(mut ctx, project_id)
}

@['/v1/board/issues/:id/transition'; post]
pub fn (mut app KanbanBoardHTTPServer) transition_board_issue(mut ctx Context, id string) veb.Result {
	return app.app.transition_board_issue(mut ctx, id)
}

@['/v1/board/issues/:id/trigger-preview'; post]
pub fn (mut app KanbanBoardHTTPServer) preview_board_issue_triggers(mut ctx Context, id string) veb.Result {
	return app.app.preview_board_issue_triggers(mut ctx, id)
}

@['/v1/board/issues/:id/comments/:comment_id/read'; post]
pub fn (mut app KanbanBoardHTTPServer) mark_board_issue_comment_read(mut ctx Context, id string, comment_id string) veb.Result {
	return app.app.mark_board_issue_comment_read(mut ctx, id, comment_id)
}

fn run_kanban_board_http_test_server(mut app KanbanBoardHTTPServer) {
	veb.run_at[KanbanBoardHTTPServer, Context](mut app,
		host:   '127.0.0.1'
		family: .ip
		port:   app.port
	) or { panic(err) }
}

fn kanban_test_auth_header() http.Header {
	api_auth_state().configure('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
		'', true)
	mut header := http.new_header()
	header.set(.authorization, 'Bearer bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
	header.set(.content_type, 'application/json')
	return header
}

fn test_extract_board_mentions() {
	assert extract_board_mentions('Hello @Architect, please check with @qa-lead and @architect.') == [
		'architect',
		'qa-lead',
	]
	assert extract_board_mentions('Contact user@example.com for details, cc (@sec_ops)!') == [
		'sec_ops',
	]
	assert extract_board_mentions('No mentions here @ or @@') == []string{}
}

fn test_kanban_board_store_lifecycle_dispatch_and_wakeups() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }

	sub := store.subscribe_events(EventFilter{
		topic: 'board.*'
	})
	defer { store.unsubscribe_events(sub.id) }

	// Creating an assigned issue in backlog never triggers a dispatch wakeup.
	issue := store.create_board_issue(CreateBoardIssueInput{
		project_id:         'proj-alpha'
		title:              'Implement Kanban wakeup loop'
		body:               'Wire SQLite tables and HTTP endpoints'
		priority:           'p0'
		assignee_preset_id: 'backend-lead'
	}) or { panic(err) }
	assert issue.status == 'backlog'
	assert issue.priority == 'p0'
	assert issue.assignee_preset_id == 'backend-lead'
	assert issue.wakeup_at == ''
	assert issue.wakeup_reason == ''

	due_initial := store.list_due_board_wakeups(time.utc(), 'proj-alpha') or { panic(err) }
	assert due_initial.len == 0

	// Moving an assigned issue from backlog to todo records a dispatch wakeup event.
	moved := store.update_board_issue(issue.id, BoardIssuePatch{
		status: 'todo'
	}) or { panic(err) }
	assert moved.wakeup_triggered
	assert moved.issue.status == 'todo'
	assert moved.issue.wakeup_at.len > 0
	assert moved.issue.wakeup_reason == 'dispatch_todo:backend-lead'

	// Event bus should have received the dispatch wakeup event.
	mut received_dispatch := false
	select {
		ev := <-sub.ch {
			if ev.type == 'board.issue.wakeup_dispatched' {
				received_dispatch = true
			}
		}
		200 * time.millisecond {
		}
	}
	assert received_dispatch

	due_after_todo := store.list_due_board_wakeups(time.utc(), 'proj-alpha') or { panic(err) }
	assert due_after_todo.len == 1
	assert due_after_todo[0].id == issue.id

	// Comments without mentions do not trigger a wakeup.
	c1 := store.add_board_issue_comment(issue.id, CreateBoardIssueCommentInput{
		author_kind: 'human'
		author_id:   'ulises'
		body:        'Looks good to start.'
	}) or { panic(err) }
	assert !c1.wakeup_triggered
	assert c1.comment.mentions.len == 0

	// Comments with @preset mentions extract mentions and record a mention wakeup.
	c2 := store.add_board_issue_comment(issue.id, CreateBoardIssueCommentInput{
		author_kind: 'human'
		author_id:   'ulises'
		body:        'Please review @code-reviewer and @sec-auditor (ignore dev@example.com).'
	}) or { panic(err) }
	assert c2.wakeup_triggered
	assert c2.comment.mentions == ['code-reviewer', 'sec-auditor']

	comments := store.list_board_issue_comments(issue.id) or { panic(err) }
	assert comments.len == 2
	assert comments[1].mentions == ['code-reviewer', 'sec-auditor']

	// Scheduling a future declarative wakeup excludes it from current due list until as_of passes.
	future_time := time.utc().add(2 * time.hour).format_rfc3339()
	scheduled := store.schedule_board_issue_wakeup(issue.id, ScheduleBoardIssueWakeupInput{
		wakeup_at:     future_time
		wakeup_reason: 'on_ci_complete'
	}) or { panic(err) }
	assert scheduled.wakeup_reason == 'on_ci_complete'
	assert scheduled.wakeup_at == future_time

	due_now := store.list_due_board_wakeups(time.utc(), 'proj-alpha') or { panic(err) }
	assert due_now.len == 0

	due_later := store.list_due_board_wakeups(time.utc().add(3 * time.hour), 'proj-alpha') or {
		panic(err)
	}
	assert due_later.len == 1
	assert due_later[0].id == issue.id
	assert due_later[0].wakeup_reason == 'on_ci_complete'

	// Moving to done clears pending wakeups.
	done_res := store.update_board_issue(issue.id, BoardIssuePatch{
		status: 'done'
	}) or { panic(err) }
	assert !done_res.wakeup_triggered
	assert done_res.issue.wakeup_at == ''
	assert done_res.issue.wakeup_reason == ''

	// Delete removes the issue and its comments.
	store.delete_board_issue(issue.id) or { panic(err) }
	if _ := store.get_board_issue(issue.id) {
		assert false, 'expected deleted board issue to return not found'
	}
}

fn test_kanban_board_validation_errors() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }

	if _ := store.create_board_issue(CreateBoardIssueInput{
		project_id: ''
		title:      'Missing project'
	}) {
		assert false, 'expected missing project_id error'
	}
	if _ := store.create_board_issue(CreateBoardIssueInput{
		project_id: 'proj-1'
		title:      'Bad status'
		status:     'invalid_col'
	}) {
		assert false, 'expected invalid status error'
	}
	if _ := store.create_board_issue(CreateBoardIssueInput{
		project_id: 'proj-1'
		title:      'Bad wakeup'
		wakeup_at:  'not-a-timestamp'
	}) {
		assert false, 'expected invalid wakeup_at error'
	}
}

fn test_kanban_board_http_api_end_to_end() {
	root := os.join_path(os.temp_dir(), 'veasel-kanban-api-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut server_app := &KanbanBoardHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_kanban_board_http_test_server(mut server_app)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	base := 'http://127.0.0.1:${port}'
	headers := kanban_test_auth_header()

	// 1. POST /v1/board/issues
	create_resp := http.fetch(
		url:    '${base}/v1/board/issues'
		method: .post
		header: headers
		data:   json2.encode(CreateBoardIssueInput{
			project_id:         'proj-web'
			title:              'Ship Kanban board API'
			body:               'Full SQLite + HTTP implementation'
			priority:           'high'
			assignee_preset_id: 'veasel-coder'
		})
	) or { panic(err) }
	assert create_resp.status_code == 201
	created := json2.decode[BoardIssueResponse](create_resp.body) or { panic(err) }
	assert created.ok
	assert created.issue.status == 'backlog'
	issue_id := created.issue.id

	// 2. GET /v1/board/issues?project_id=proj-web&status=backlog
	list_resp := http.fetch(
		url:    '${base}/v1/board/issues?project_id=proj-web&status=backlog'
		method: .get
		header: headers
	) or { panic(err) }
	assert list_resp.status_code == 200
	listed := json2.decode[BoardIssuesResponse](list_resp.body) or { panic(err) }
	assert listed.ok
	assert listed.issues.len == 1
	assert listed.issues[0].id == issue_id

	// 3. GET /v1/board/issues/:id
	get_resp := http.fetch(
		url:    '${base}/v1/board/issues/${issue_id}'
		method: .get
		header: headers
	) or { panic(err) }
	assert get_resp.status_code == 200
	got := json2.decode[BoardIssueResponse](get_resp.body) or { panic(err) }
	assert got.issue.title == 'Ship Kanban board API'

	// 4. PATCH /v1/board/issues/:id -> move to todo triggers dispatch wakeup
	patch_resp := http.fetch(
		url:    '${base}/v1/board/issues/${issue_id}'
		method: .patch
		header: headers
		data:   '{"status":"todo","linked_session_id":"sess-42"}'
	) or { panic(err) }
	assert patch_resp.status_code == 200
	patched := json2.decode[BoardIssueResponse](patch_resp.body) or { panic(err) }
	assert patched.ok
	assert patched.wakeup_triggered
	assert patched.issue.status == 'todo'
	assert patched.issue.linked_session_id == 'sess-42'
	assert patched.issue.wakeup_reason == 'dispatch_todo:veasel-coder'

	// 5. GET /v1/board/wakeups/due -> includes the dispatched issue
	due_resp := http.fetch(
		url:    '${base}/v1/board/wakeups/due?project_id=proj-web'
		method: .get
		header: headers
	) or { panic(err) }
	assert due_resp.status_code == 200
	due := json2.decode[BoardWakeupsResponse](due_resp.body) or { panic(err) }
	assert due.ok
	assert due.wakeups.len == 1
	assert due.wakeups[0].id == issue_id

	// 6. POST /v1/board/issues/:id/comments with @preset mention
	comment_resp := http.fetch(
		url:    '${base}/v1/board/issues/${issue_id}/comments'
		method: .post
		header: headers
		data:   json2.encode(CreateBoardIssueCommentInput{
			author_kind: 'human'
			author_id:   'operator'
			body:        'Looping in @reviewer-bot to verify the PR.'
		})
	) or { panic(err) }
	assert comment_resp.status_code == 201
	commented := json2.decode[BoardIssueCommentResponse](comment_resp.body) or { panic(err) }
	assert commented.ok
	assert commented.wakeup_triggered
	assert commented.comment.mentions == ['reviewer-bot']

	// 7. GET /v1/board/issues/:id/comments
	comments_resp := http.fetch(
		url:    '${base}/v1/board/issues/${issue_id}/comments'
		method: .get
		header: headers
	) or { panic(err) }
	assert comments_resp.status_code == 200
	comments := json2.decode[BoardIssueCommentsResponse](comments_resp.body) or { panic(err) }
	assert comments.ok
	assert comments.comments.len == 1
	assert comments.comments[0].mentions == ['reviewer-bot']

	// 8. POST /v1/board/issues/:id/wakeup -> trigger explicit wakeup
	wakeup_resp := http.fetch(
		url:    '${base}/v1/board/issues/${issue_id}/wakeup'
		method: .post
		header: headers
		data:   '{"wakeup_reason":"on_pr_review"}'
	) or { panic(err) }
	assert wakeup_resp.status_code == 200
	woke := json2.decode[BoardIssueResponse](wakeup_resp.body) or { panic(err) }
	assert woke.ok
	assert woke.wakeup_triggered
	assert woke.issue.wakeup_reason == 'on_pr_review'

	// 9. DELETE /v1/board/issues/:id
	del_resp := http.fetch(
		url:    '${base}/v1/board/issues/${issue_id}'
		method: .delete
		header: headers
	) or { panic(err) }
	assert del_resp.status_code == 200
	deleted := json2.decode[BoardIssueDeleteResponse](del_resp.body) or { panic(err) }
	assert deleted.ok
	assert deleted.deleted
	assert deleted.id == issue_id

	// Subsequent GET returns 404
	missing_resp := http.fetch(
		url:    '${base}/v1/board/issues/${issue_id}'
		method: .get
		header: headers
	) or { panic(err) }
	assert missing_resp.status_code == 404
}

fn test_kanban_workflows_rejection_loops_trigger_preview_and_steering() {
	root := os.join_path(os.temp_dir(), 'veasel-kanban-wf-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut server_app := &KanbanBoardHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_kanban_board_http_test_server(mut server_app)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	base := 'http://127.0.0.1:${port}'
	headers := kanban_test_auth_header()

	// 1. Configure project workflow with auto-handoff & QA rejection loop
	wf_put := http.fetch(
		url:    '${base}/v1/board/workflows/proj-wf'
		method: .put
		header: headers
		data:   '{"steps":[{"id":"impl","status":"in_progress","label":"Implement","auto_handoff_target":"coder-preset","target_kind":"preset","on_done_status":"in_review"},{"id":"qa","status":"in_review","label":"QA Review","auto_handoff_target":"qa-reviewer","target_kind":"preset","on_done_status":"done","on_reject_status":"in_progress"}]}'
	) or { panic(err) }
	assert wf_put.status_code == 200
	wf_get := http.fetch(
		url:    '${base}/v1/board/workflows/proj-wf'
		method: .get
		header: headers
	) or { panic(err) }
	assert wf_get.status_code == 200
	wf_decoded := json2.decode[BoardWorkflowResponse](wf_get.body) or { panic(err) }
	assert wf_decoded.workflow.steps.len == 2

	sess := store.create_session(SessionInput{
		title:     'wf-session'
		directory: root
	}) or { panic(err) }
	issue := store.create_board_issue(CreateBoardIssueInput{
		project_id:        'proj-wf'
		title:             'Feature X'
		status:            'in_progress'
		linked_session_id: sess.id
	}) or { panic(err) }

	// 2. Transition done from in_progress -> auto-routes to in_review & assigns qa-reviewer
	tr1 := http.fetch(
		url:    '${base}/v1/board/issues/${issue.id}/transition'
		method: .post
		header: headers
		data:   '{"outcome":"done"}'
	) or { panic(err) }
	assert tr1.status_code == 200
	tr1_res := json2.decode[BoardIssueTransitionResponse](tr1.body) or { panic(err) }
	assert tr1_res.issue.status == 'in_review'
	assert tr1_res.handoff_target == 'qa-reviewer'
	assert tr1_res.wakeup_triggered

	// 3. Rejection loops back to in_progress & increments ping_pong_rounds (up to 3 max)
	for round in 1 .. 4 {
		rej := http.fetch(
			url:    '${base}/v1/board/issues/${issue.id}/transition'
			method: .post
			header: headers
			data:   '{"outcome":"rejected","reason":"failing tests"}'
		) or { panic(err) }
		assert rej.status_code == 200
		rej_res := json2.decode[BoardIssueTransitionResponse](rej.body) or { panic(err) }
		assert rej_res.issue.status == 'in_progress'
		assert rej_res.ping_pong_rounds == round
		if round < 3 {
			back := http.fetch(
				url:    '${base}/v1/board/issues/${issue.id}/transition'
				method: .post
				header: headers
				data:   '{"outcome":"done"}'
			) or { panic(err) }
			assert back.status_code == 200
		}
	}
	// Move to in_review once more, then 4th rejection must return 409 Conflict
	_ = http.fetch(
		url:    '${base}/v1/board/issues/${issue.id}/transition'
		method: .post
		header: headers
		data:   '{"outcome":"done"}'
	) or { panic(err) }
	rej4 := http.fetch(
		url:    '${base}/v1/board/issues/${issue.id}/transition'
		method: .post
		header: headers
		data:   '{"outcome":"rejected"}'
	) or { panic(err) }
	assert rej4.status_code == 409

	// 4. Trigger preview (read-only) with suppressed target
	prev_resp := http.fetch(
		url:    '${base}/v1/board/issues/${issue.id}/trigger-preview'
		method: .post
		header: headers
		data:   '{"body":"Ping @qa-reviewer and @sec-ops","suppressed_targets":["sec-ops"]}'
	) or { panic(err) }
	assert prev_resp.status_code == 200
	prev := json2.decode[BoardTriggerPreviewResponse](prev_resp.body) or { panic(err) }
	assert prev.targets.len == 2
	assert prev.targets[0].id == 'qa-reviewer' && prev.targets[0].will_trigger
	assert prev.targets[1].id == 'sec-ops' && !prev.targets[1].will_trigger

	// 5. Comment with delivery_mode=add_to_run + suppress_targets + read receipt
	sub := store.subscribe_events(EventFilter{
		topic: 'board.*'
	})
	defer { store.unsubscribe_events(sub.id) }
	c_resp := http.fetch(
		url:    '${base}/v1/board/issues/${issue.id}/comments'
		method: .post
		header: headers
		data:   json2.encode(CreateBoardIssueCommentInput{
			author_kind:      'human'
			author_id:        'operator'
			body:             'Focus on edge cases @qa-reviewer @sec-ops'
			delivery_mode:    'add_to_run'
			suppress_targets: ['sec-ops']
		})
	) or { panic(err) }
	assert c_resp.status_code == 201
	c_res := json2.decode[BoardIssueCommentResponse](c_resp.body) or { panic(err) }
	assert c_res.comment.delivery_mode == 'add_to_run'
	assert c_res.comment.suppressed_targets == ['sec-ops']
	assert c_res.comment.read_by_agent_at == ''

	read_resp := http.fetch(
		url:    '${base}/v1/board/issues/${issue.id}/comments/${c_res.comment.id}/read'
		method: .post
		header: headers
		data:   '{}'
	) or { panic(err) }
	assert read_resp.status_code == 200
	read_res := json2.decode[BoardIssueCommentResponse](read_resp.body) or { panic(err) }
	assert read_res.comment.read_by_agent_at.len > 0

	mut saw_read_event := false
	for _ in 0 .. 10 {
		select {
			ev := <-sub.ch {
				if ev.type == 'board.comment.read' {
					saw_read_event = true
				}
			}
			50 * time.millisecond {
				break
			}
		}
		if saw_read_event {
			break
		}
	}
	assert saw_read_event
}
