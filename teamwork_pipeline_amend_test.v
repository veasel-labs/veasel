module main

import os
import uuid

fn test_amend_teamwork_pipeline_appends_reorders_cancels_and_preserves_completed_stages() {
	root := os.join_path(os.temp_dir(), 'veasel-amend-${uuid.new_v4().str()}')
	os.mkdir_all(root, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	sess := store.create_session(SessionInput{
		title:     'Amend Pipeline Test'
		directory: root
	}) or { panic(err) }
	snap, _ := store.create_teamwork_run(sess.id, 'req-amend-1', 'Upgrade pipeline', true,
		'supervised', '', '') or { panic(err) }
	team_id := snap.run.id

	t1 := uuid.new_v4().str()
	t2 := uuid.new_v4().str()
	t3 := uuid.new_v4().str()
	t4 := uuid.new_v4().str()

	store.persist_teamwork_plan(team_id, sess.id, 'Initial Plan', [
		TeamworkTask{
			id:          t1
			team_id:     team_id
			seq:         1
			title:       'Explore codebase'
			description: 'Map modules'
			role:        'explorer'
			status:      'completed'
		},
		TeamworkTask{
			id:          t2
			team_id:     team_id
			seq:         2
			title:       'Implement A'
			description: 'Code A'
			role:        'implementer'
			status:      'queued'
		},
		TeamworkTask{
			id:          t3
			team_id:     team_id
			seq:         3
			title:       'Implement B'
			description: 'Code B'
			role:        'implementer'
			status:      'queued'
		},
		TeamworkTask{
			id:          t4
			team_id:     team_id
			seq:         4
			title:       'Obsolete stage'
			description: 'To be cancelled'
			role:        'implementer'
			status:      'queued'
		},
	], []TeamworkMember{}) or { panic(err) }

	before_events := store.events_after(0) or { panic(err) }
	cursor := if before_events.len > 0 { before_events[before_events.len - 1].id } else { 0 }

	// Amend: cancel t4, reorder queued stages to [t3, t2], append a reviewer stage depending on t2.
	res := store.amend_teamwork_pipeline(sess.id, team_id, TeamworkPipelineAmendInput{
		cancel_ids:    [t4]
		reorder_ids:   [t3, t2]
		append_stages: [
			TeamworkStageAppendSpec{
				title:       'Final verification review'
				description: 'Audit changes across modules'
				role:        'reviewer'
				depends_on:  [t2]
			},
		]
		reason:        'Prioritize B before A and add reviewer gate'
	}) or { panic(err) }

	assert res.team_id == team_id
	assert res.preserved_count == 1
	assert res.cancelled_ids == [t4]
	assert res.reordered_ids == [t3, t2]
	assert res.appended_ids.len == 1

	// Completed stage t1 is completely untouched at seq 1.
	assert res.tasks[0].id == t1
	assert res.tasks[0].status == 'completed'
	assert res.tasks[0].seq == 1

	// Cancelled stage t4 has status cancelled.
	mut found_t4 := TeamworkTask{}
	mut seq_t2 := 0
	mut seq_t3 := 0
	mut appended_task := TeamworkTask{}
	for t in res.tasks {
		if t.id == t4 {
			found_t4 = t
		} else if t.id == t2 {
			seq_t2 = t.seq
		} else if t.id == t3 {
			seq_t3 = t.seq
		} else if t.id == res.appended_ids[0] {
			appended_task = t
		}
	}
	assert found_t4.status == 'cancelled'
	assert seq_t3 < seq_t2, 'expected t3 (seq=${seq_t3}) to precede t2 (seq=${seq_t2})'
	assert appended_task.role == 'reviewer'
	assert appended_task.status == 'queued'
	assert appended_task.depends_on == [t2]
	assert appended_task.seq > seq_t2

	// Confirm teamwork.pipeline_amended event was emitted.
	after_events := store.events_after(cursor) or { panic(err) }
	assert after_events.any(it.type == 'teamwork.pipeline_amended' && it.data.teamwork_id == team_id)
}

fn test_amend_teamwork_pipeline_rejects_mutating_completed_or_verifying_stages_atomically() {
	root := os.join_path(os.temp_dir(), 'veasel-amend-fail-${uuid.new_v4().str()}')
	os.mkdir_all(root, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	sess := store.create_session(SessionInput{
		title:     'Amend Guard Test'
		directory: root
	}) or { panic(err) }
	snap, _ := store.create_teamwork_run(sess.id, 'req-amend-2', 'Guard test', true, 'ask',
		'', '') or { panic(err) }
	team_id := snap.run.id

	t_done := uuid.new_v4().str()
	t_verify := uuid.new_v4().str()
	t_queued := uuid.new_v4().str()

	store.persist_teamwork_plan(team_id, sess.id, 'Plan', [
		TeamworkTask{
			id:      t_done
			team_id: team_id
			seq:     1
			title:   'Done stage'
			role:    'explorer'
			status:  'completed'
		},
		TeamworkTask{
			id:      t_verify
			team_id: team_id
			seq:     2
			title:   'Verifying stage'
			role:    'implementer'
			status:  'verifying'
		},
		TeamworkTask{
			id:      t_queued
			team_id: team_id
			seq:     3
			title:   'Queued stage'
			role:    'reviewer'
			status:  'queued'
		},
	], []TeamworkMember{}) or { panic(err) }

	// Attempting to cancel a completed stage MUST fail and roll back queued cancellations too.
	mut failed_cancel_done := false
	_ = store.amend_teamwork_pipeline(sess.id, team_id, TeamworkPipelineAmendInput{
		cancel_ids: [t_queued, t_done]
	}) or {
		failed_cancel_done = true
		TeamworkPipelineAmendResult{}
	}
	assert failed_cancel_done

	// Attempting to reorder a verifying stage MUST fail.
	mut failed_reorder_verify := false
	_ = store.amend_teamwork_pipeline(sess.id, team_id, TeamworkPipelineAmendInput{
		reorder_ids: [t_queued, t_verify]
	}) or {
		failed_reorder_verify = true
		TeamworkPipelineAmendResult{}
	}
	assert failed_reorder_verify

	// Verify rollback preserved original statuses completely.
	tasks := store.list_teamwork_tasks(team_id) or { panic(err) }
	assert tasks.len == 3
	assert tasks[0].status == 'completed'
	assert tasks[1].status == 'verifying'
	assert tasks[2].status == 'queued'
}
