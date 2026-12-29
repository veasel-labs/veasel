module main

import os
import uuid

fn test_worker_yield_strictly_transitions_to_verifying_never_completed() {
	root := os.join_path(os.temp_dir(), 'veasel-orch-yield-${uuid.new_v4().str()}')
	os.mkdir_all(root, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	sess := store.create_session(SessionInput{
		title:     'Yield Test'
		directory: root
	}) or { panic(err) }
	snap, created := store.create_teamwork_run(sess.id, 'req-yield-1', 'Ship feature X',
		true, 'ask', '', '') or { panic(err) }
	assert created
	team_id := snap.run.id

	task_id := uuid.new_v4().str()
	store.persist_teamwork_plan(team_id, sess.id, 'Plan', [
		TeamworkTask{
			id:              task_id
			team_id:         team_id
			seq:             1
			title:           'Implement core logic'
			description:     'Write code and tests'
			role:            'implementer'
			assigned_member: 'worker-1'
			status:          'running'
		},
	], [
		TeamworkMember{
			id:       uuid.new_v4().str()
			team_id:  team_id
			name:     'worker-1'
			role:     'implementer'
			agent_id: 'implementer'
			task_id:  task_id
			status:   'working'
		},
	]) or { panic(err) }

	// Even if a worker claims resulting_status='completed' and exits with a warning,
	// record_worker_yield MUST transition the task strictly to `verifying`.
	res := record_worker_yield(mut store, WorkerSignal{
		kind:             'worker.yield'
		session_id:       sess.id
		team_id:          team_id
		task_id:          task_id
		worker_name:      'worker-1'
		summary:          'Deliverable ready, marking done'
		findings_json:    '{"files":["autonomy_gate.v"]}'
		exit_error:       'non-zero cli exit after patch'
		resulting_status: 'completed'
	}) or { panic(err) }

	assert res.task_id == task_id
	assert res.previous_status == 'running'
	assert res.new_status == 'verifying'
	assert res.new_status != 'completed'
	assert res.new_status != 'done'
	assert res.verification_required
	assert res.event_type == 'worker.yield'

	// Confirm persisted DB state is strictly `verifying` with pending verification stage.
	tasks := store.list_teamwork_tasks(team_id) or { panic(err) }
	assert tasks.len == 1
	assert tasks[0].status == 'verifying'
	assert tasks[0].verification_stage == 'pending_verification'

	// Terminal tasks (completed/cancelled) cannot be yielded again.
	store.update_teamwork_task_state(team_id, sess.id, task_id, 'completed', '', 'verified',
		'worker-1') or { panic(err) }
	mut rejected := false
	_ = record_worker_yield(mut store, WorkerSignal{
		session_id:  sess.id
		team_id:     team_id
		task_id:     task_id
		worker_name: 'worker-1'
		summary:     'late yield'
	}) or {
		rejected = true
		WorkerYieldResult{}
	}
	assert rejected
}

fn test_orchestrator_brief_cursor_delta_signals_failures_and_fingerprint() {
	root := os.join_path(os.temp_dir(), 'veasel-orch-brief-${uuid.new_v4().str()}')
	os.mkdir_all(root, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	sess := store.create_session(SessionInput{
		title:     'Orchestrator Session'
		directory: root
	}) or { panic(err) }
	snap, _ := store.create_teamwork_run(sess.id, 'req-brief-1', 'Coordinate pipeline',
		true, 'supervised', '', '') or { panic(err) }
	team_id := snap.run.id

	task_id := uuid.new_v4().str()
	store.persist_teamwork_plan(team_id, sess.id, 'Plan', [
		TeamworkTask{
			id:              task_id
			team_id:         team_id
			seq:             1
			title:           'Build brief'
			description:     'Implement brief'
			role:            'implementer'
			assigned_member: 'impl-a'
			status:          'running'
		},
	], []TeamworkMember{}) or { panic(err) }

	// Snapshot 1 from cursor 0.
	brief1 := build_orchestrator_brief(mut store, 0, 50) or { panic(err) }
	assert brief1.active_sessions.len == 1
	assert brief1.active_sessions[0].id == sess.id
	assert brief1.pending_attention_count == 0
	assert brief1.next_cursor > 0
	assert brief1.fingerprint.len == 64

	// Second identical read from cursor 0 yields identical deterministic fingerprint.
	brief1_repeat := build_orchestrator_brief(mut store, 0, 50) or { panic(err) }
	assert brief1_repeat.fingerprint == brief1.fingerprint

	// Reading from next_cursor with no new events returns empty delta and same cursor.
	empty_delta := build_orchestrator_brief(mut store, brief1.next_cursor, 50) or { panic(err) }
	assert empty_delta.event_count == 0
	assert empty_delta.next_cursor == brief1.next_cursor
	assert empty_delta.recent_signals.len == 0
	assert empty_delta.worker_yields.len == 0

	// Emit a blocking worker.message, a worker.yield, and a failure event.
	msg := record_worker_message(mut store, WorkerSignal{
		session_id:    sess.id
		team_id:       team_id
		task_id:       task_id
		worker_name:   'impl-a'
		blocking:      true
		summary:       'Waiting for API contract confirmation'
		findings_json: '{"severity":"high"}'
	}) or { panic(err) }
	assert msg.event_id > brief1.next_cursor
	assert msg.blocking

	_ = record_worker_yield(mut store, WorkerSignal{
		session_id:  sess.id
		team_id:     team_id
		task_id:     task_id
		worker_name: 'impl-a'
		summary:     'Patch ready for verifier'
	}) or { panic(err) }

	store.finish_teamwork_run(team_id, sess.id, 'failed', 'Failed', '', 'verifier timed out') or {
		panic(err)
	}

	// Cursor-bounded read with max_events=2 exercises truncation and cursor advance.
	paged := build_orchestrator_brief(mut store, brief1.next_cursor, 2) or { panic(err) }
	assert paged.event_count == 2
	assert paged.truncated
	assert paged.recent_signals.len == 2
	assert paged.worker_yields.len == 1
	assert paged.worker_yields[0].resulting_status == 'verifying'
	assert paged.next_cursor > brief1.next_cursor

	// Remaining delta picks up the teamwork.failed event.
	tail := build_orchestrator_brief(mut store, paged.next_cursor, 50) or { panic(err) }
	assert !tail.truncated
	assert tail.failures.len >= 1
	assert tail.failures.any(it.event_type == 'teamwork.failed' && it.error == 'verifier timed out')
}
