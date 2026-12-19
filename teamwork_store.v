module main

import db.sqlite
import json2
import uuid

fn migrate_teamwork(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS teamwork_runs (
		id TEXT PRIMARY KEY,
		request_id TEXT NOT NULL,
		session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
		goal TEXT NOT NULL,
		refined_brief TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL CHECK (status IN ('interviewing', 'planning', 'running', 'verifying', 'completed', 'failed', 'cancelled')),
		phase_label TEXT NOT NULL DEFAULT '',
		phase_index INTEGER NOT NULL DEFAULT 0,
		phase_total INTEGER NOT NULL DEFAULT 4,
		skip_interview INTEGER NOT NULL DEFAULT 0 CHECK (skip_interview IN (0, 1)),
		execution_policy TEXT NOT NULL DEFAULT 'ask',
		target_provider TEXT NOT NULL DEFAULT '',
		target_model TEXT NOT NULL DEFAULT '',
		interview_generating INTEGER NOT NULL DEFAULT 0 CHECK (interview_generating IN (0, 1)),
		interview_round INTEGER NOT NULL DEFAULT 0,
		interview_ready_to_launch INTEGER NOT NULL DEFAULT 0 CHECK (interview_ready_to_launch IN (0, 1)),
		interview_questions_json TEXT NOT NULL DEFAULT '[]',
		interview_answers_json TEXT NOT NULL DEFAULT '[]',
		interview_error TEXT NOT NULL DEFAULT '',
		summary TEXT NOT NULL DEFAULT '',
		error TEXT NOT NULL DEFAULT '',
		cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)),
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE (session_id, request_id)
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS teamwork_runs_session_created ON teamwork_runs (session_id, created_at DESC, id)')!
	db.exec("CREATE TABLE IF NOT EXISTS teamwork_members (
		id TEXT PRIMARY KEY,
		team_id TEXT NOT NULL REFERENCES teamwork_runs(id) ON DELETE CASCADE,
		name TEXT NOT NULL,
		role TEXT NOT NULL CHECK (role IN ('coordinator', 'explorer', 'implementer', 'reviewer')),
		agent_id TEXT NOT NULL DEFAULT '',
		subagent_run_id TEXT NOT NULL DEFAULT '',
		task_id TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL CHECK (status IN ('queued', 'working', 'waiting', 'completed', 'failed', 'cancelled', 'uncertain')),
		activity TEXT NOT NULL DEFAULT '',
		owned_paths_json TEXT NOT NULL DEFAULT '[]',
		provider TEXT NOT NULL DEFAULT '',
		model TEXT NOT NULL DEFAULT '',
		result_summary TEXT NOT NULL DEFAULT '',
		error TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE (team_id, name)
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS teamwork_members_team ON teamwork_members (team_id, created_at, id)')!
	db.exec("CREATE TABLE IF NOT EXISTS teamwork_tasks (
		id TEXT PRIMARY KEY,
		team_id TEXT NOT NULL REFERENCES teamwork_runs(id) ON DELETE CASCADE,
		seq INTEGER NOT NULL,
		title TEXT NOT NULL,
		description TEXT NOT NULL,
		role TEXT NOT NULL CHECK (role IN ('explorer', 'implementer', 'reviewer')),
		assigned_member TEXT NOT NULL DEFAULT '',
		subagent_run_id TEXT NOT NULL DEFAULT '',
		owned_paths_json TEXT NOT NULL DEFAULT '[]',
		depends_on_json TEXT NOT NULL DEFAULT '[]',
		status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'verifying', 'completed', 'failed', 'cancelled', 'skipped')),
		note TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE (team_id, seq)
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS teamwork_tasks_team_seq ON teamwork_tasks (team_id, seq)')!
	db.exec("CREATE TABLE IF NOT EXISTS teamwork_board_posts (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		team_id TEXT NOT NULL REFERENCES teamwork_runs(id) ON DELETE CASCADE,
		seq INTEGER NOT NULL,
		author TEXT NOT NULL,
		kind TEXT NOT NULL CHECK (kind IN ('brief', 'status', 'checkpoint', 'done', 'review', 'stall', 'system', 'interview', 'answer')),
		body TEXT NOT NULL,
		refs_json TEXT NOT NULL DEFAULT '[]',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE (team_id, seq)
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS teamwork_board_posts_team_seq ON teamwork_board_posts (team_id, seq)')!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (46)')!
	db.commit()!
}

fn migrate_refinery_and_verification(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	for table in ['teamwork_runs', 'teamwork_tasks'] {
		for col in [
			['spec_review_status', "TEXT NOT NULL DEFAULT ''"],
			['spec_review_summary', "TEXT NOT NULL DEFAULT ''"],
			['quality_review_status', "TEXT NOT NULL DEFAULT ''"],
			['quality_review_summary', "TEXT NOT NULL DEFAULT ''"],
			['verification_stage', "TEXT NOT NULL DEFAULT ''"],
		] {
			add_column_if_missing(db, table, col[0], col[1])!
		}
	}
	db.exec("CREATE TABLE IF NOT EXISTS teamwork_merge_queue (
		id TEXT PRIMARY KEY,
		team_id TEXT NOT NULL,
		member_id TEXT NOT NULL,
		branch TEXT NOT NULL,
		worktree_path TEXT NOT NULL,
		position INTEGER NOT NULL,
		status TEXT NOT NULL CHECK (status IN ('queued', 'rebasing', 'verifying', 'merged', 'conflict', 'failed')),
		conflict_detail TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS teamwork_merge_queue_team_pos ON teamwork_merge_queue (team_id, position, created_at, id)')!
	db.exec("CREATE TABLE IF NOT EXISTS ci_remediation_runs (
		id TEXT PRIMARY KEY,
		team_id TEXT NOT NULL DEFAULT '',
		session_id TEXT NOT NULL DEFAULT '',
		pr_ref TEXT NOT NULL DEFAULT '',
		attempt INTEGER NOT NULL,
		max_attempts INTEGER NOT NULL,
		status TEXT NOT NULL,
		diagnostic_excerpt TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS ci_remediation_runs_team ON ci_remediation_runs (team_id, session_id, created_at DESC, id)')!
	db.exec("CREATE TABLE IF NOT EXISTS diff_comments (
		id TEXT PRIMARY KEY,
		session_id TEXT NOT NULL,
		team_id TEXT NOT NULL DEFAULT '',
		worker_id TEXT NOT NULL DEFAULT '',
		path TEXT NOT NULL,
		line INTEGER NOT NULL,
		hunk TEXT NOT NULL,
		comment TEXT NOT NULL,
		status TEXT NOT NULL,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS diff_comments_session ON diff_comments (session_id, created_at DESC, id)')!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (50)')!
	db.commit()!
}

fn migrate_adaptive_teamwork(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	add_column_if_missing(db, 'teamwork_runs', 'topology', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'teamwork_runs', 'parent_permission_ceiling_json', "TEXT NOT NULL DEFAULT '[]'")!
	add_column_if_missing(db, 'teamwork_members', 'specialty', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'teamwork_members', 'skills_json', "TEXT NOT NULL DEFAULT '[]'")!
	add_column_if_missing(db, 'teamwork_members', 'person_id', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'teamwork_members', 'ephemeral', 'INTEGER NOT NULL DEFAULT 1')!
	add_column_if_missing(db, 'teamwork_tasks', 'specialty', "TEXT NOT NULL DEFAULT ''")!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (58)')!
	db.commit()!
}

fn migrate_teamwork_scaling_and_holds(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	add_column_if_missing(db, 'teamwork_runs', 'max_concurrent_workers', 'INTEGER NOT NULL DEFAULT 0')!
	add_column_if_missing(db, 'teamwork_runs', 'runner_target', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'teamwork_tasks', 'held', 'INTEGER NOT NULL DEFAULT 0')!
	add_column_if_missing(db, 'teamwork_tasks', 'hold_reason', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'teamwork_tasks', 'held_by_task_id', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'teamwork_tasks', 'retry_count', 'INTEGER NOT NULL DEFAULT 0')!
	add_column_if_missing(db, 'teamwork_tasks', 'runner_target', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'teamwork_tasks', 'node_lease_id', "TEXT NOT NULL DEFAULT ''")!
	ddl_rows := db.exec("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'subagent_runs'")!
	if ddl_rows.len == 1 && ddl_rows[0].val(0).contains('BETWEEN 1 AND 2') {
		db.exec("CREATE TABLE subagent_runs_v71 (id TEXT PRIMARY KEY, request_id TEXT NOT NULL, parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, parent_operation_id TEXT NOT NULL, child_session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE, agent_id TEXT NOT NULL, requested_title TEXT NOT NULL, requested_directory TEXT NOT NULL, depth INTEGER NOT NULL CHECK (depth BETWEEN 1 AND 8), status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'uncertain')), result TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', outcome_claimed INTEGER NOT NULL DEFAULT 0 CHECK (outcome_claimed IN (0, 1)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)), workspace_ready INTEGER NOT NULL DEFAULT 1 CHECK (workspace_ready IN (0, 1)), workspace_started INTEGER NOT NULL DEFAULT 1 CHECK (workspace_started IN (0, 1)), workspace_base_commit TEXT NOT NULL DEFAULT '', target_provider TEXT NOT NULL DEFAULT '', target_model TEXT NOT NULL DEFAULT '', provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', task TEXT NOT NULL DEFAULT '', child_operation_id TEXT NOT NULL DEFAULT '', UNIQUE (parent_session_id, parent_operation_id, request_id))")!
		db.exec('INSERT INTO subagent_runs_v71 (id, request_id, parent_session_id, parent_operation_id, child_session_id, agent_id, requested_title, requested_directory, depth, status, result, error, outcome_claimed, created_at, updated_at, cancel_requested, workspace_ready, workspace_started, workspace_base_commit, target_provider, target_model, provider, model, task, child_operation_id) SELECT id, request_id, parent_session_id, parent_operation_id, child_session_id, agent_id, requested_title, requested_directory, depth, status, result, error, outcome_claimed, created_at, updated_at, cancel_requested, workspace_ready, workspace_started, workspace_base_commit, target_provider, target_model, provider, model, task, child_operation_id FROM subagent_runs')!
		db.exec('DROP TABLE subagent_runs')!
		db.exec('ALTER TABLE subagent_runs_v71 RENAME TO subagent_runs')!
		db.exec('CREATE INDEX IF NOT EXISTS subagent_runs_parent_status ON subagent_runs (parent_session_id, status, created_at)')!
		db.exec("CREATE INDEX IF NOT EXISTS subagent_runs_unclaimed_outcome ON subagent_runs (id, parent_session_id, parent_operation_id, status) WHERE outcome_claimed = 0 AND status IN ('completed', 'failed', 'cancelled', 'uncertain')")!
		db.exec("CREATE INDEX IF NOT EXISTS subagent_runs_delivered_workspace_cleanup ON subagent_runs (id) WHERE workspace_started = 1 AND workspace_ready = 1 AND outcome_claimed = 1 AND status IN ('completed', 'failed', 'cancelled', 'uncertain')")!
	}
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (71)')!
	db.commit()!
}

fn recover_interrupted_teamwork_runs_on_open(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	interrupted := db.exec("SELECT id, session_id, status, cancel_requested FROM teamwork_runs WHERE status IN ('planning', 'running', 'verifying')")!
	restart_error := 'The server restarted before this teamwork run completed.'
	for row in interrupted {
		team_id := row.val(0)
		session_id := row.val(1)
		status := row.val(2)
		cancel_requested := row.val(3).int() == 1
		task_rows := db.exec_param('SELECT COUNT(*) FROM teamwork_tasks WHERE team_id = ?',
			team_id)!
		task_count := if task_rows.len == 1 { task_rows[0].val(0).int() } else { 0 }
		// Runs with persisted DAG tasks (or still in planning) remain resumable by
		// recover_interrupted_teamwork_runs(mut app App) on server startup unless
		// cancellation was already requested or a running/verifying run has no tasks.
		if !cancel_requested && (status == 'planning' || task_count > 0) {
			continue
		}
		final_status := if cancel_requested { 'cancelled' } else { 'failed' }
		final_phase := if cancel_requested { 'Cancelled' } else { 'Failed' }
		member_status := if cancel_requested { 'cancelled' } else { 'uncertain' }
		task_status := if cancel_requested { 'cancelled' } else { 'failed' }
		event_type := if cancel_requested { 'teamwork.cancelled' } else { 'teamwork.failed' }
		_ = db.exec_param_many("UPDATE teamwork_runs SET status = ?, phase_label = ?, error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('planning', 'running', 'verifying')",
			[final_status, final_phase, restart_error, team_id])!
		_ = db.exec_param_many("UPDATE teamwork_members SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE team_id = ? AND status IN ('queued', 'working', 'waiting')",
			[member_status, team_id])!
		_ = db.exec_param_many("UPDATE teamwork_tasks SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE team_id = ? AND status IN ('queued', 'running', 'verifying')",
			[task_status, team_id])!
		insert_teamwork_event_unlocked(mut db, session_id, event_type, EventData{
			teamwork_id:     team_id
			teamwork_status: final_status
			teamwork_phase:  final_phase
			error:           restart_error
		})!
	}
	interrupted_interviews := db.exec("SELECT id, session_id FROM teamwork_runs WHERE status = 'interviewing' AND interview_generating = 1")!
	interview_restart_msg := 'Question generation was interrupted by server restart; retry or skip interview to launch.'
	for row in interrupted_interviews {
		team_id := row.val(0)
		session_id := row.val(1)
		_ = db.exec_param_many("UPDATE teamwork_runs SET interview_generating = 0, interview_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'interviewing' AND interview_generating = 1",
			[interview_restart_msg, team_id])!
		insert_teamwork_event_unlocked(mut db, session_id, 'teamwork.interview_ready', EventData{
			teamwork_id:     team_id
			teamwork_status: 'interviewing'
			teamwork_phase:  'Scoping Interview'
			error:           interview_restart_msg
		})!
	}
	db.commit()!
}

fn insert_teamwork_event_unlocked(mut db sqlite.DB, session_id string, event_type string, data EventData) ! {
	_ = db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		event_type,
		session_id,
		json2.encode[EventData](data),
	])!
}

const teamwork_run_select = 'SELECT id, request_id, session_id, goal, refined_brief, status, phase_label, phase_index, phase_total, skip_interview, execution_policy, target_provider, target_model, summary, error, cancel_requested, created_at, updated_at, interview_generating, interview_round, interview_ready_to_launch, interview_questions_json, interview_answers_json, interview_error, spec_review_status, spec_review_summary, quality_review_status, quality_review_summary, verification_stage, topology, parent_permission_ceiling_json, max_concurrent_workers, runner_target FROM teamwork_runs'

fn teamwork_run_from_row(row sqlite.Row) TeamworkRun {
	ceiling := if row.vals.len > 30 {
		json2.decode[[]string](row.val(30)) or { []string{} }
	} else {
		[]string{}
	}
	return TeamworkRun{
		id:                        row.val(0)
		request_id:                row.val(1)
		session_id:                row.val(2)
		goal:                      row.val(3)
		refined_brief:             row.val(4)
		status:                    row.val(5)
		phase_label:               row.val(6)
		phase_index:               row.val(7).int()
		phase_total:               row.val(8).int()
		skip_interview:            row.val(9).int() == 1
		execution_policy:          row.val(10)
		target_provider:           row.val(11)
		target_model:              row.val(12)
		summary:                   row.val(13)
		error:                     row.val(14)
		cancel_requested:          row.val(15).int() == 1
		created_at:                row.val(16)
		updated_at:                row.val(17)
		spec_review_status:        row.val(24)
		spec_review_summary:       row.val(25)
		quality_review_status:     row.val(26)
		quality_review_summary:    row.val(27)
		verification_stage:        row.val(28)
		topology:                  if row.vals.len > 29 { row.val(29) } else { '' }
		parent_permission_ceiling: ceiling
		max_concurrent_workers:    if row.vals.len > 31 { row.val(31).int() } else { 0 }
		runner_target:             if row.vals.len > 32 { row.val(32) } else { '' }
	}
}

fn teamwork_interview_from_row(row sqlite.Row) TeamworkInterviewState {
	questions := json2.decode[[]TeamworkInterviewQuestion](row.val(21)) or {
		[]TeamworkInterviewQuestion{}
	}
	answers := json2.decode[[]TeamworkInterviewAnswer](row.val(22)) or {
		[]TeamworkInterviewAnswer{}
	}
	return TeamworkInterviewState{
		generating:      row.val(18).int() == 1
		round:           row.val(19).int()
		max_rounds:      max_teamwork_interview_rounds
		ready_to_launch: row.val(20).int() == 1
		questions:       questions
		answers:         answers
		error:           row.val(23)
	}
}

fn teamwork_member_from_row(row sqlite.Row) TeamworkMember {
	owned_paths := json2.decode[[]string](row.val(9)) or { []string{} }
	skills := if row.vals.len > 19 {
		json2.decode[[]string](row.val(19)) or { []string{} }
	} else {
		[]string{}
	}
	return TeamworkMember{
		id:              row.val(0)
		team_id:         row.val(1)
		name:            row.val(2)
		role:            row.val(3)
		agent_id:        row.val(4)
		subagent_run_id: row.val(5)
		task_id:         row.val(6)
		status:          row.val(7)
		activity:        row.val(8)
		owned_paths:     owned_paths
		provider:        row.val(10)
		model:           row.val(11)
		result_summary:  row.val(12)
		error:           row.val(13)
		created_at:      row.val(14)
		updated_at:      row.val(15)
		person_id:       if row.vals.len > 16 { row.val(16) } else { '' }
		ephemeral:       if row.vals.len > 17 { row.val(17).int() == 1 } else { true }
		specialty:       if row.vals.len > 18 { row.val(18) } else { '' }
		skills:          skills
	}
}

fn teamwork_task_from_row(row sqlite.Row) TeamworkTask {
	owned_paths := json2.decode[[]string](row.val(8)) or { []string{} }
	depends_on := json2.decode[[]string](row.val(9)) or { []string{} }
	return TeamworkTask{
		id:                     row.val(0)
		team_id:                row.val(1)
		seq:                    row.val(2).int()
		title:                  row.val(3)
		description:            row.val(4)
		role:                   row.val(5)
		assigned_member:        row.val(6)
		subagent_run_id:        row.val(7)
		owned_paths:            owned_paths
		depends_on:             depends_on
		status:                 row.val(10)
		note:                   row.val(11)
		created_at:             row.val(12)
		updated_at:             row.val(13)
		spec_review_status:     row.val(14)
		spec_review_summary:    row.val(15)
		quality_review_status:  row.val(16)
		quality_review_summary: row.val(17)
		verification_stage:     row.val(18)
		specialty:              if row.vals.len > 19 { row.val(19) } else { '' }
		held:                   if row.vals.len > 20 { row.val(20).int() == 1 } else { false }
		hold_reason:            if row.vals.len > 21 { row.val(21) } else { '' }
		held_by_task_id:        if row.vals.len > 22 { row.val(22) } else { '' }
		retry_count:            if row.vals.len > 23 { row.val(23).int() } else { 0 }
		runner_target:          if row.vals.len > 24 { row.val(24) } else { '' }
		node_lease_id:          if row.vals.len > 25 { row.val(25) } else { '' }
	}
}

fn teamwork_board_post_from_row(row sqlite.Row) TeamworkBoardPost {
	refs := json2.decode[[]string](row.val(6)) or { []string{} }
	return TeamworkBoardPost{
		id:         row.val(0).int()
		team_id:    row.val(1)
		seq:        row.val(2).int()
		author:     row.val(3)
		kind:       row.val(4)
		body:       row.val(5)
		refs:       refs
		created_at: row.val(7)
	}
}

const teamwork_task_select = 'SELECT id, team_id, seq, title, description, role, assigned_member, subagent_run_id, owned_paths_json, depends_on_json, status, note, created_at, updated_at, spec_review_status, spec_review_summary, quality_review_status, quality_review_summary, verification_stage, specialty, held, hold_reason, held_by_task_id, retry_count, runner_target, node_lease_id FROM teamwork_tasks'

fn (mut store Store) list_teamwork_tasks_unlocked(team_id string) ![]TeamworkTask {
	task_rows := store.db.exec_param_many('${teamwork_task_select} WHERE team_id = ? ORDER BY seq',
		[team_id])!
	mut tasks := []TeamworkTask{cap: task_rows.len}
	for row in task_rows {
		tasks << teamwork_task_from_row(row)
	}
	return tasks
}

fn (mut store Store) list_teamwork_tasks(team_id string) ![]TeamworkTask {
	store.mu.lock()
	defer { store.mu.unlock() }
	return store.list_teamwork_tasks_unlocked(team_id)
}

fn (mut store Store) get_teamwork_snapshot_unlocked(session_id string, team_id string) !TeamworkRunSnapshot {
	run_rows := store.db.exec_param_many('${teamwork_run_select} WHERE id = ? AND session_id = ?',
		[team_id, session_id])!
	if run_rows.len != 1 {
		return error('teamwork run not found')
	}
	run := teamwork_run_from_row(run_rows[0])
	interview := teamwork_interview_from_row(run_rows[0])
	member_rows := store.db.exec_param_many('SELECT id, team_id, name, role, agent_id, subagent_run_id, task_id, status, activity, owned_paths_json, provider, model, result_summary, error, created_at, updated_at, person_id, ephemeral, specialty, skills_json FROM teamwork_members WHERE team_id = ? ORDER BY created_at, rowid',
		[team_id])!
	mut members := []TeamworkMember{cap: member_rows.len}
	for row in member_rows {
		members << teamwork_member_from_row(row)
	}
	tasks := store.list_teamwork_tasks_unlocked(team_id)!
	board_rows := store.db.exec_param_many('SELECT id, team_id, seq, author, kind, body, refs_json, created_at FROM teamwork_board_posts WHERE team_id = ? ORDER BY seq',
		[team_id])!
	mut board := []TeamworkBoardPost{cap: board_rows.len}
	for row in board_rows {
		board << teamwork_board_post_from_row(row)
	}
	merge_queue := store.list_refinery_queue_unlocked(team_id)!
	ci_remediations := store.list_ci_remediation_runs_unlocked(team_id)!
	return TeamworkRunSnapshot{
		run:             run
		interview:       interview
		members:         members
		tasks:           tasks
		board:           board
		merge_queue:     merge_queue
		ci_remediations: ci_remediations
	}
}

fn (mut store Store) get_teamwork_snapshot(session_id string, team_id string) !TeamworkRunSnapshot {
	store.mu.lock()
	defer { store.mu.unlock() }
	return store.get_teamwork_snapshot_unlocked(session_id, team_id)
}

fn (mut store Store) get_teamwork_run(session_id string, team_id string) !TeamworkRun {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many('${teamwork_run_select} WHERE id = ? AND session_id = ?', [
		team_id,
		session_id,
	])!
	if rows.len != 1 {
		return error('teamwork run not found')
	}
	return teamwork_run_from_row(rows[0])
}

fn (mut store Store) list_teamwork_runs(session_id string) ![]TeamworkRun {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many('${teamwork_run_select} WHERE session_id = ? ORDER BY created_at DESC, rowid DESC',
		[session_id])!
	mut runs := []TeamworkRun{cap: rows.len}
	for row in rows {
		runs << teamwork_run_from_row(row)
	}
	return runs
}

fn (mut store Store) get_active_teamwork_snapshot(session_id string) !(bool, TeamworkRunSnapshot) {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many("SELECT id FROM teamwork_runs WHERE session_id = ? AND status IN ('interviewing', 'planning', 'running', 'verifying') ORDER BY created_at DESC, rowid DESC LIMIT 1",
		[session_id])!
	if rows.len != 1 {
		return false, TeamworkRunSnapshot{}
	}
	snapshot := store.get_teamwork_snapshot_unlocked(session_id, rows[0].val(0))!
	return true, snapshot
}

fn (mut store Store) create_teamwork_run(session_id string, request_id string, goal string,
	skip_interview bool, execution_policy string, target_provider string, target_model string) !(TeamworkRunSnapshot, bool) {
	return store.create_teamwork_run_with_topology(session_id, request_id, goal, skip_interview,
		execution_policy, target_provider, target_model, '')
}

fn (mut store Store) create_teamwork_run_with_topology(session_id string, request_id string, goal string,
	skip_interview bool, execution_policy string, target_provider string, target_model string,
	requested_topology string) !(TeamworkRunSnapshot, bool) {
	return store.create_teamwork_run_with_options(session_id, request_id, goal, skip_interview,
		execution_policy, target_provider, target_model, requested_topology, 0, '')
}

fn (mut store Store) create_teamwork_run_with_options(session_id string, request_id string, goal string,
	skip_interview bool, execution_policy string, target_provider string, target_model string,
	requested_topology string, requested_workers int, runner_target string) !(TeamworkRunSnapshot, bool) {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	sessions := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', session_id)!
	if sessions.len != 1 {
		return error('session not found')
	}
	prior := store.db.exec_param_many('SELECT id, goal, skip_interview, execution_policy, target_provider, target_model FROM teamwork_runs WHERE session_id = ? AND request_id = ?',
		[session_id, request_id])!
	if prior.len == 1 {
		row := prior[0]
		if row.val(1) != goal || (row.val(2).int() == 1) != skip_interview
			|| row.val(3) != execution_policy || row.val(4) != target_provider
			|| row.val(5) != target_model {
			return error('teamwork_request_id_conflict')
		}
		snapshot := store.get_teamwork_snapshot_unlocked(session_id, row.val(0))!
		store.db.commit()!
		return snapshot, false
	}
	active := store.db.exec_param_many("SELECT id FROM teamwork_runs WHERE session_id = ? AND status IN ('interviewing', 'planning', 'running', 'verifying') LIMIT 1",
		[session_id])!
	if active.len > 0 {
		return error('teamwork_active_run_conflict')
	}
	team_id := uuid.new_v4().str()
	status := if skip_interview { 'planning' } else { 'interviewing' }
	phase_label := if skip_interview { 'Planning' } else { 'Scoping Interview' }
	phase_index := if skip_interview { 2 } else { 1 }
	interview_generating := if skip_interview { 0 } else { 1 }
	interview_ready := if skip_interview { 1 } else { 0 }
	skip_int := if skip_interview { 1 } else { 0 }
	eff_workers := if requested_workers > 0 {
		teamwork_max_concurrent_workers(requested_workers)
	} else {
		0
	}
	eff_runner := truncate_utf8_bytes(runner_target.trim_space(), 256)
	_ = store.db.exec_param_many('INSERT INTO teamwork_runs (id, request_id, session_id, goal, refined_brief, status, phase_label, phase_index, phase_total, skip_interview, execution_policy, target_provider, target_model, interview_generating, interview_round, interview_ready_to_launch, topology, max_concurrent_workers, runner_target) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 4, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)',
		[team_id, request_id, session_id, goal, goal, status, phase_label, phase_index.str(),
			skip_int.str(), execution_policy, target_provider, target_model,
			interview_generating.str(), interview_ready.str(), requested_topology.trim_space(),
			eff_workers.str(), eff_runner])!
	_ = store.db.exec_param_many("INSERT INTO teamwork_board_posts (team_id, seq, author, kind, body, refs_json) VALUES (?, 1, 'coordinator', 'brief', ?, '[]')",
		[team_id, goal])!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.started', EventData{
		teamwork_id:     team_id
		teamwork_status: status
		teamwork_phase:  phase_label
	})!
	snapshot := store.get_teamwork_snapshot_unlocked(session_id, team_id)!
	store.db.commit()!
	store.notify_events_published()
	return snapshot, true
}

fn (mut store Store) append_teamwork_board_post_unlocked(team_id string, session_id string, author string,
	kind string, body string, refs []string) !TeamworkBoardPost {
	seq_rows := store.db.exec_param('SELECT COALESCE(MAX(seq), 0) + 1 FROM teamwork_board_posts WHERE team_id = ?',
		team_id)!
	next_seq := if seq_rows.len == 1 { seq_rows[0].val(0).int() } else { 1 }
	refs_json := json2.encode(refs)
	bounded_body := truncate_utf8_bytes(body, 16 * 1024)
	_ = store.db.exec_param_many('INSERT INTO teamwork_board_posts (team_id, seq, author, kind, body, refs_json) VALUES (?, ?, ?, ?, ?, ?)',
		[team_id, next_seq.str(), author, kind, bounded_body, refs_json])!
	rows := store.db.exec_param_many('SELECT id, team_id, seq, author, kind, body, refs_json, created_at FROM teamwork_board_posts WHERE team_id = ? AND seq = ?',
		[team_id, next_seq.str()])!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.board_posted', EventData{
		teamwork_id:     team_id
		teamwork_member: author
	})!
	return teamwork_board_post_from_row(rows[0])
}

fn (mut store Store) append_teamwork_board_post(team_id string, session_id string, author string,
	kind string, body string, refs []string) !TeamworkBoardPost {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	post := store.append_teamwork_board_post_unlocked(team_id, session_id, author, kind, body,
		refs)!
	store.db.commit()!
	store.notify_events_published()
	return post
}

fn (mut store Store) record_teamwork_interview_round(team_id string, session_id string, round int,
	ready_to_launch bool, questions []TeamworkInterviewQuestion) !bool {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	ready_int := if ready_to_launch || questions.len == 0 { 1 } else { 0 }
	questions_json := json2.encode(questions)
	_ = store.db.exec_param_many("UPDATE teamwork_runs SET interview_generating = 0, interview_round = ?, interview_ready_to_launch = ?, interview_questions_json = ?, interview_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'interviewing' AND interview_generating = 1",
		[round.str(), ready_int.str(), questions_json, team_id])!
	if store.db.get_affected_rows_count() != 1 {
		return false
	}
	if questions.len > 0 {
		mut lines := []string{cap: questions.len + 1}
		lines << 'Round ${round} scoping questions:'
		for q in questions {
			lines << '- ${q.header}: ${q.question}'
		}
		_ = store.append_teamwork_board_post_unlocked(team_id, session_id, 'coordinator',
			'interview', lines.join('\n'), []string{})!
	}
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.interview_ready', EventData{
		teamwork_id:     team_id
		teamwork_status: 'interviewing'
		teamwork_phase:  'Scoping Interview'
	})!
	store.db.commit()!
	store.notify_events_published()
	return true
}

fn (mut store Store) record_teamwork_interview_error(team_id string, session_id string, err_msg string) !bool {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	bounded := truncate_utf8_bytes(err_msg.trim_space(), 1024)
	_ = store.db.exec_param_many("UPDATE teamwork_runs SET interview_generating = 0, interview_error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'interviewing' AND interview_generating = 1",
		[bounded, team_id])!
	if store.db.get_affected_rows_count() != 1 {
		return false
	}
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.interview_ready', EventData{
		teamwork_id:     team_id
		teamwork_status: 'interviewing'
		teamwork_phase:  'Scoping Interview'
		error:           bounded
	})!
	store.db.commit()!
	store.notify_events_published()
	return true
}

fn (mut store Store) submit_teamwork_interview_answers(session_id string, team_id string,
	answers []TeamworkInterviewAnswer, additional_notes string) !(TeamworkRunSnapshot, bool) {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	rows := store.db.exec_param_many('${teamwork_run_select} WHERE id = ? AND session_id = ?', [
		team_id,
		session_id,
	])!
	if rows.len != 1 {
		return error('teamwork run not found')
	}
	run := teamwork_run_from_row(rows[0])
	interview := teamwork_interview_from_row(rows[0])
	if run.status != 'interviewing' {
		return error('teamwork_not_interviewing')
	}
	if interview.generating {
		return error('teamwork_interview_generating')
	}
	mut combined_answers := interview.answers.clone()
	mut added_lines := []string{}
	for ans in answers {
		trimmed := ans.answer.trim_space()
		if trimmed.len == 0 {
			continue
		}
		qid := ans.question_id.trim_space()
		combined_answers << TeamworkInterviewAnswer{
			question_id: qid
			answer:      trimmed
		}
		added_lines << '- ${qid}: ${trimmed}'
	}
	notes_trimmed := additional_notes.trim_space()
	if notes_trimmed.len > 0 {
		combined_answers << TeamworkInterviewAnswer{
			question_id: 'notes-r${interview.round}'
			answer:      notes_trimmed
		}
		added_lines << '- notes: ${notes_trimmed}'
	}
	if added_lines.len == 0 {
		return error('teamwork_empty_answers')
	}
	refined_brief := build_teamwork_refined_brief(run.goal, combined_answers)
	answers_json := json2.encode(combined_answers)
	next_generating := interview.round < max_teamwork_interview_rounds
	generating_int := if next_generating { 1 } else { 0 }
	ready_int := if next_generating { 0 } else { 1 }
	_ = store.db.exec_param_many("UPDATE teamwork_runs SET refined_brief = ?, interview_answers_json = ?, interview_generating = ?, interview_ready_to_launch = ?, interview_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'interviewing'",
		[refined_brief, answers_json, generating_int.str(), ready_int.str(), team_id])!
	_ = store.append_teamwork_board_post_unlocked(team_id, session_id, 'user', 'answer',
		added_lines.join('\n'), []string{})!
	if !next_generating {
		insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.interview_ready', EventData{
			teamwork_id:     team_id
			teamwork_status: 'interviewing'
			teamwork_phase:  'Scoping Interview'
		})!
	}
	snapshot := store.get_teamwork_snapshot_unlocked(session_id, team_id)!
	store.db.commit()!
	store.notify_events_published()
	return snapshot, next_generating
}

fn (mut store Store) transition_teamwork_interview_to_planning(session_id string, team_id string,
	answers []TeamworkInterviewAnswer, additional_notes string, is_skip bool) !TeamworkRunSnapshot {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	rows := store.db.exec_param_many('${teamwork_run_select} WHERE id = ? AND session_id = ?', [
		team_id,
		session_id,
	])!
	if rows.len != 1 {
		return error('teamwork run not found')
	}
	run := teamwork_run_from_row(rows[0])
	interview := teamwork_interview_from_row(rows[0])
	if run.status != 'interviewing' {
		return error('teamwork_not_interviewing')
	}
	mut combined_answers := interview.answers.clone()
	mut added_lines := []string{}
	for ans in answers {
		trimmed := ans.answer.trim_space()
		if trimmed.len == 0 {
			continue
		}
		qid := ans.question_id.trim_space()
		combined_answers << TeamworkInterviewAnswer{
			question_id: qid
			answer:      trimmed
		}
		added_lines << '- ${qid}: ${trimmed}'
	}
	notes_trimmed := additional_notes.trim_space()
	if notes_trimmed.len > 0 {
		combined_answers << TeamworkInterviewAnswer{
			question_id: 'notes'
			answer:      notes_trimmed
		}
		added_lines << '- notes: ${notes_trimmed}'
	}
	refined_brief := build_teamwork_refined_brief(run.goal, combined_answers)
	answers_json := json2.encode(combined_answers)
	_ = store.db.exec_param_many("UPDATE teamwork_runs SET status = 'planning', phase_label = 'Planning', phase_index = 2, refined_brief = ?, interview_answers_json = ?, interview_generating = 0, interview_ready_to_launch = 1, interview_error = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'interviewing'",
		[refined_brief, answers_json, team_id])!
	if store.db.get_affected_rows_count() != 1 {
		return error('teamwork_not_interviewing')
	}
	if added_lines.len > 0 {
		_ = store.append_teamwork_board_post_unlocked(team_id, session_id, 'user', 'answer',
			added_lines.join('\n'), []string{})!
	}
	msg := if is_skip {
		'Interview skipped; launching team.'
	} else {
		'Interview complete; launching team.'
	}
	_ = store.append_teamwork_board_post_unlocked(team_id, session_id, 'coordinator', 'system',
		msg, []string{})!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.phase_changed', EventData{
		teamwork_id:     team_id
		teamwork_status: 'planning'
		teamwork_phase:  'Planning'
	})!
	snapshot := store.get_teamwork_snapshot_unlocked(session_id, team_id)!
	store.db.commit()!
	store.notify_events_published()
	return snapshot
}

fn (mut store Store) request_teamwork_cancellation(session_id string, team_id string) !(TeamworkRunSnapshot, bool, []string) {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	rows := store.db.exec_param_many('${teamwork_run_select} WHERE id = ? AND session_id = ?', [
		team_id,
		session_id,
	])!
	if rows.len != 1 {
		return error('teamwork run not found')
	}
	run := teamwork_run_from_row(rows[0])
	if run.status in ['completed', 'failed', 'cancelled'] {
		snapshot := store.get_teamwork_snapshot_unlocked(session_id, team_id)!
		store.db.commit()!
		return snapshot, true, []string{}
	}
	if run.status == 'interviewing' {
		_ = store.db.exec_param_many("UPDATE teamwork_runs SET status = 'cancelled', phase_label = 'Cancelled', cancel_requested = 1, interview_generating = 0, error = 'Cancelled by user.', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'interviewing'",
			[team_id])!
		_ = store.append_teamwork_board_post_unlocked(team_id, session_id, 'coordinator',
			'system', 'Cancellation requested.', []string{})!
		insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.cancelled', EventData{
			teamwork_id:     team_id
			teamwork_status: 'cancelled'
			teamwork_phase:  'Cancelled'
			error:           'Cancelled by user.'
		})!
		snapshot := store.get_teamwork_snapshot_unlocked(session_id, team_id)!
		store.db.commit()!
		store.notify_events_published()
		return snapshot, false, []string{}
	}
	_ = store.db.exec_param_many('UPDATE teamwork_runs SET cancel_requested = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
		[team_id])!
	_ = store.append_teamwork_board_post_unlocked(team_id, session_id, 'coordinator', 'system',
		'Cancellation requested.', []string{})!
	member_rows := store.db.exec_param_many("SELECT subagent_run_id FROM teamwork_members WHERE team_id = ? AND subagent_run_id != '' AND status IN ('queued', 'working', 'waiting')",
		[team_id])!
	mut subagent_ids := []string{cap: member_rows.len}
	for row in member_rows {
		subagent_ids << row.val(0)
	}
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.cancelled', EventData{
		teamwork_id:     team_id
		teamwork_status: run.status
		teamwork_phase:  run.phase_label
	})!
	snapshot := store.get_teamwork_snapshot_unlocked(session_id, team_id)!
	store.db.commit()!
	store.notify_events_published()
	return snapshot, false, subagent_ids
}

fn (mut store Store) upsert_teamwork_member(team_id string, session_id string, name string, role string,
	agent_id string, status string, activity string, owned_paths []string, provider string,
	model string) !TeamworkMember {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	existing := store.db.exec_param_many('SELECT id FROM teamwork_members WHERE team_id = ? AND name = ?',
		[team_id, name])!
	owned_json := json2.encode(owned_paths)
	mut member_id := ''
	if existing.len == 1 {
		member_id = existing[0].val(0)
		_ = store.db.exec_param_many('UPDATE teamwork_members SET role = ?, agent_id = ?, status = ?, activity = ?, owned_paths_json = ?, provider = ?, model = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
			[role, agent_id, status, activity, owned_json, provider, model, member_id])!
	} else {
		member_id = uuid.new_v4().str()
		_ = store.db.exec_param_many('INSERT INTO teamwork_members (id, team_id, name, role, agent_id, status, activity, owned_paths_json, provider, model) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
			[member_id, team_id, name, role, agent_id, status, activity, owned_json, provider,
				model])!
	}
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.member_updated', EventData{
		teamwork_id:     team_id
		teamwork_member: name
		teamwork_status: status
	})!
	rows := store.db.exec_param_many('SELECT id, team_id, name, role, agent_id, subagent_run_id, task_id, status, activity, owned_paths_json, provider, model, result_summary, error, created_at, updated_at, person_id, ephemeral, specialty, skills_json FROM teamwork_members WHERE id = ?',
		[member_id])!
	store.db.commit()!
	store.notify_events_published()
	return teamwork_member_from_row(rows[0])
}

fn (mut store Store) set_teamwork_run_topology(team_id string, topology string, ceiling []string) ! {
	if topology !in ['single_direct', 'single_with_skills', 'parallel_specialists',
		'sequential_pipeline', 'dynamic_team'] {
		return error('invalid teamwork topology: ${topology}')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('UPDATE teamwork_runs SET topology = ?, parent_permission_ceiling_json = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
		[topology, json2.encode(ceiling), team_id])!
}

fn (mut store Store) update_teamwork_member_state(team_id string, session_id string, name string,
	status string, activity string, subagent_run_id string, task_id string, provider string,
	model string, result_summary string, err_msg string) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	_ = store.db.exec_param_many('UPDATE teamwork_members SET status = ?, activity = ?, subagent_run_id = ?, task_id = ?, provider = ?, model = ?, result_summary = ?, error = ?, updated_at = CURRENT_TIMESTAMP WHERE team_id = ? AND name = ?',
		[status, truncate_utf8_bytes(activity, 512), subagent_run_id, task_id, provider, model,
			truncate_utf8_bytes(result_summary, 4096), truncate_utf8_bytes(err_msg, 1024), team_id,
			name])!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.member_updated', EventData{
		teamwork_id:      team_id
		teamwork_member:  name
		teamwork_status:  status
		teamwork_task_id: task_id
	})!
	store.db.commit()!
	store.notify_events_published()
}

fn (mut store Store) persist_teamwork_plan(team_id string, session_id string, headline string,
	tasks []TeamworkTask, members []TeamworkMember) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	for member in members {
		owned_json := json2.encode(member.owned_paths)
		eph_flag := if member.ephemeral { '1' } else { '0' }
		_ = store.db.exec_param_many('INSERT INTO teamwork_members (id, team_id, name, role, agent_id, task_id, status, activity, owned_paths_json, provider, model, person_id, ephemeral) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
			[member.id, team_id, member.name, member.role, member.agent_id, member.task_id,
				member.status, member.activity, owned_json, member.provider, member.model,
				member.person_id, eph_flag])!
		insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.member_updated',
			EventData{
				teamwork_id:      team_id
				teamwork_member:  member.name
				teamwork_status:  member.status
				teamwork_task_id: member.task_id
			})!
	}
	mut plan_lines := []string{cap: tasks.len + 1}
	plan_lines << if headline.len > 0 { 'Plan: ${headline}' } else { 'Execution plan:' }
	for task in tasks {
		owned_json := json2.encode(task.owned_paths)
		deps_json := json2.encode(task.depends_on)
		_ = store.db.exec_param_many('INSERT INTO teamwork_tasks (id, team_id, seq, title, description, role, assigned_member, owned_paths_json, depends_on_json, status, note, specialty, runner_target) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
			[task.id, team_id, task.seq.str(), task.title, task.description, task.role,
				task.assigned_member, owned_json, deps_json, task.status, task.note, task.specialty,
				task.runner_target])!
		insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.task_updated', EventData{
			teamwork_id:      team_id
			teamwork_task_id: task.id
			teamwork_status:  task.status
			teamwork_member:  task.assigned_member
		})!
		paths_label := if task.owned_paths.len > 0 {
			' [${task.owned_paths.join(', ')}]'
		} else {
			''
		}
		plan_lines << '#${task.seq} (${task.role} -> ${task.assigned_member}): ${task.title}${paths_label}'
	}
	_ = store.append_teamwork_board_post_unlocked(team_id, session_id, 'coordinator', 'brief',
		plan_lines.join('\n'), []string{})!
	_ = store.db.exec_param_many("UPDATE teamwork_runs SET status = 'running', phase_label = 'Executing', phase_index = 3, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND cancel_requested = 0",
		[team_id])!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.phase_changed', EventData{
		teamwork_id:     team_id
		teamwork_status: 'running'
		teamwork_phase:  'Executing'
	})!
	store.db.commit()!
	store.notify_events_published()
}

fn (mut store Store) update_teamwork_phase(team_id string, session_id string, status string,
	phase_label string, phase_index int) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	_ = store.db.exec_param_many('UPDATE teamwork_runs SET status = ?, phase_label = ?, phase_index = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND cancel_requested = 0',
		[status, phase_label, phase_index.str(), team_id])!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.phase_changed', EventData{
		teamwork_id:     team_id
		teamwork_status: status
		teamwork_phase:  phase_label
	})!
	store.db.commit()!
	store.notify_events_published()
}

fn (mut store Store) update_teamwork_task_state(team_id string, session_id string, task_id string,
	status string, subagent_run_id string, note string, member_name string) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	_ = store.db.exec_param_many('UPDATE teamwork_tasks SET status = ?, subagent_run_id = ?, note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND team_id = ?',
		[status, subagent_run_id, truncate_utf8_bytes(note, 4096), task_id, team_id])!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.task_updated', EventData{
		teamwork_id:      team_id
		teamwork_task_id: task_id
		teamwork_status:  status
		teamwork_member:  member_name
	})!
	store.db.commit()!
	store.notify_events_published()
}

fn (mut store Store) finish_teamwork_run(team_id string, session_id string, status string,
	phase_label string, summary string, err_msg string) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	bounded_summary := truncate_utf8_bytes(summary, 16 * 1024)
	bounded_error := truncate_utf8_bytes(err_msg, 2048)
	_ = store.db.exec_param_many('UPDATE teamwork_runs SET status = ?, phase_label = ?, summary = ?, error = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
		[status, phase_label, bounded_summary, bounded_error, team_id])!
	coord_status := match status {
		'completed' { 'completed' }
		'cancelled' { 'cancelled' }
		else { 'failed' }
	}
	_ = store.db.exec_param_many("UPDATE teamwork_members SET status = ?, activity = ?, result_summary = ?, error = ?, updated_at = CURRENT_TIMESTAMP WHERE team_id = ? AND name = 'coordinator'",
		[coord_status, phase_label, bounded_summary, bounded_error, team_id])!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.member_updated', EventData{
		teamwork_id:     team_id
		teamwork_member: 'coordinator'
		teamwork_status: coord_status
	})!
	post_kind := if status == 'completed' { 'done' } else { 'system' }
	post_body := if bounded_summary.len > 0 {
		bounded_summary
	} else if bounded_error.len > 0 {
		bounded_error
	} else {
		'Teamwork run finished with status ${status}.'
	}
	_ = store.append_teamwork_board_post_unlocked(team_id, session_id, 'coordinator', post_kind,
		post_body, []string{})!
	event_type := match status {
		'completed' { 'teamwork.completed' }
		'cancelled' { 'teamwork.cancelled' }
		else { 'teamwork.failed' }
	}
	insert_teamwork_event_unlocked(mut store.db, session_id, event_type, EventData{
		teamwork_id:     team_id
		teamwork_status: status
		teamwork_phase:  phase_label
		error:           bounded_error
	})!
	if status == 'completed' {
		insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.ready_to_merge',
			EventData{
				teamwork_id:     team_id
				teamwork_status: 'ready_to_merge'
				teamwork_phase:  phase_label
			})!
	}
	store.db.commit()!
	store.notify_events_published()
}

fn (mut store Store) total_subagent_run_count(parent_session_id string) int {
	store.mu.lock()
	defer { store.mu.unlock() }
	_, total_limit := store.effective_subagent_limits_unlocked(parent_session_id)
	rows := store.db.exec_param_many('SELECT COUNT(*) FROM subagent_runs WHERE parent_session_id = ?',
		[parent_session_id]) or { return total_limit }
	if rows.len != 1 {
		return total_limit
	}
	return rows[0].val(0).int()
}

fn (mut store Store) set_teamwork_task_node_lease(team_id string, session_id string, task_id string,
	status string, node_lease_id string, note string, member_name string) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	_ = store.db.exec_param_many('UPDATE teamwork_tasks SET status = ?, node_lease_id = ?, note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND team_id = ?',
		[status, node_lease_id, truncate_utf8_bytes(note, 4096), task_id, team_id])!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.task_updated', EventData{
		teamwork_id:      team_id
		teamwork_task_id: task_id
		teamwork_status:  status
		teamwork_member:  member_name
	})!
	store.db.commit()!
	store.notify_events_published()
}

fn teamwork_collect_downstream_subtree(tasks []TeamworkTask, root_task_id string) (bool, TeamworkTask, map[string]bool) {
	mut by_id := map[string]TeamworkTask{}
	mut dependents := map[string][]string{}
	for t in tasks {
		by_id[t.id] = t
		for dep in t.depends_on {
			dependents[dep] << t.id
		}
	}
	root_task := by_id[root_task_id] or { return false, TeamworkTask{}, map[string]bool{} }
	mut visited := map[string]bool{}
	mut queue := [root_task_id]
	for queue.len > 0 {
		curr := queue[0]
		queue.delete(0)
		if visited[curr] {
			continue
		}
		visited[curr] = true
		for child_id in dependents[curr] {
			if !visited[child_id] {
				queue << child_id
			}
		}
	}
	return true, root_task, visited
}

fn (mut store Store) hold_teamwork_subtree(run_id string, task_id string, reason string) ![]TeamworkTask {
	clean_run := run_id.trim_space()
	clean_task := task_id.trim_space()
	if clean_run.len == 0 || clean_task.len == 0 {
		return error('teamwork run_id and task_id are required')
	}
	eff_reason := if reason.trim_space().len > 0 {
		truncate_utf8_bytes(reason.trim_space(), 512)
	} else {
		'Paused by subtree hold.'
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	run_rows := store.db.exec_param('SELECT session_id FROM teamwork_runs WHERE id = ?', clean_run)!
	if run_rows.len != 1 {
		return error('teamwork run not found')
	}
	session_id := run_rows[0].val(0)
	tasks := store.list_teamwork_tasks_unlocked(clean_run)!
	found, root_task, subtree := teamwork_collect_downstream_subtree(tasks, clean_task)
	if !found {
		return error('teamwork task not found')
	}
	mut held_ids := []string{}
	for t in tasks {
		if !subtree[t.id] || t.status !in ['queued', 'running', 'verifying'] {
			continue
		}
		_ = store.db.exec_param_many('UPDATE teamwork_tasks SET held = 1, hold_reason = ?, held_by_task_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND team_id = ?',
			[eff_reason, clean_task, t.id, clean_run])!
		if t.assigned_member.len > 0 && t.status == 'queued' {
			_ = store.db.exec_param_many("UPDATE teamwork_members SET status = 'waiting', activity = ?, updated_at = CURRENT_TIMESTAMP WHERE team_id = ? AND name = ? AND status = 'queued'",
				['Held: ${eff_reason}', clean_run, t.assigned_member])!
		}
		held_ids << t.id
	}
	_ = store.append_teamwork_board_post_unlocked(clean_run, session_id, 'coordinator', 'system',
		'[hold] Paused subtree from #${root_task.seq} (${root_task.title}): ${eff_reason}',
		held_ids)!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.task_updated', EventData{
		teamwork_id:      clean_run
		teamwork_task_id: clean_task
		teamwork_status:  'held'
	})!
	updated := store.list_teamwork_tasks_unlocked(clean_run)!
	store.db.commit()!
	store.notify_events_published()
	return updated
}

fn (mut store Store) release_teamwork_subtree(run_id string, task_id string) ![]TeamworkTask {
	clean_run := run_id.trim_space()
	clean_task := task_id.trim_space()
	if clean_run.len == 0 || clean_task.len == 0 {
		return error('teamwork run_id and task_id are required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	run_rows := store.db.exec_param('SELECT session_id FROM teamwork_runs WHERE id = ?', clean_run)!
	if run_rows.len != 1 {
		return error('teamwork run not found')
	}
	session_id := run_rows[0].val(0)
	tasks := store.list_teamwork_tasks_unlocked(clean_run)!
	found, root_task, subtree := teamwork_collect_downstream_subtree(tasks, clean_task)
	if !found {
		return error('teamwork task not found')
	}
	mut released_ids := []string{}
	for t in tasks {
		if !subtree[t.id] || !t.held {
			continue
		}
		_ = store.db.exec_param_many("UPDATE teamwork_tasks SET held = 0, hold_reason = '', held_by_task_id = '', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND team_id = ?",
			[t.id, clean_run])!
		if t.assigned_member.len > 0 && t.status == 'queued' {
			_ = store.db.exec_param_many("UPDATE teamwork_members SET status = 'queued', activity = 'Released from hold', updated_at = CURRENT_TIMESTAMP WHERE team_id = ? AND name = ? AND status = 'waiting'",
				[clean_run, t.assigned_member])!
		}
		released_ids << t.id
	}
	_ = store.append_teamwork_board_post_unlocked(clean_run, session_id, 'coordinator', 'system',
		'[release] Released subtree from #${root_task.seq} (${root_task.title})', released_ids)!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.task_updated', EventData{
		teamwork_id:      clean_run
		teamwork_task_id: clean_task
		teamwork_status:  'released'
	})!
	updated := store.list_teamwork_tasks_unlocked(clean_run)!
	store.db.commit()!
	store.notify_events_published()
	return updated
}

fn (mut store Store) get_teamwork_run_session_id(team_id string) !string {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT session_id FROM teamwork_runs WHERE id = ? LIMIT 1',
		team_id)!
	if rows.len != 1 {
		return error('teamwork run not found')
	}
	return rows[0].val(0)
}

fn build_teamwork_refined_brief(goal string, answers []TeamworkInterviewAnswer) string {
	if answers.len == 0 {
		return truncate_utf8_bytes(goal.trim_space(), max_teamwork_prompt_bytes)
	}
	mut lines := [goal.trim_space(), '', 'Scoping Clarifications:']
	for ans in answers {
		if ans.answer.trim_space().len == 0 {
			continue
		}
		lines << '- ${ans.question_id}: ${ans.answer.trim_space()}'
	}
	return truncate_utf8_bytes(lines.join('\n'), max_teamwork_prompt_bytes)
}

fn (mut store Store) record_teamwork_spec_review(team_id string, session_id string, task_id string,
	passed bool, summary string) !TeamworkRunSnapshot {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	status := if passed { 'passed' } else { 'failed' }
	stage := if passed { 'spec_review' } else { 'failed' }
	bounded := truncate_utf8_bytes(summary.trim_space(), 4096)
	quality_reset := if passed { '' } else { 'skipped' }
	_ = store.db.exec_param_many('UPDATE teamwork_runs SET spec_review_status = ?, spec_review_summary = ?, quality_review_status = ?, quality_review_summary = ?, verification_stage = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ?',
		[status, bounded, quality_reset, '', stage, team_id, session_id])!
	if task_id.len > 0 {
		_ = store.db.exec_param_many('UPDATE teamwork_tasks SET spec_review_status = ?, spec_review_summary = ?, quality_review_status = ?, quality_review_summary = ?, verification_stage = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND team_id = ?',
			[status, bounded, quality_reset, '', stage, task_id, team_id])!
	}
	_ = store.append_teamwork_board_post_unlocked(team_id, session_id, 'coordinator', 'review',
		'[spec_review: ${status}] ${bounded}', if task_id.len > 0 { [task_id] } else { []string{} })!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.verification_updated',
		EventData{
			teamwork_id:      team_id
			teamwork_task_id: task_id
			teamwork_stage:   'spec_review'
			teamwork_status:  status
			error:            if passed { '' } else { bounded }
		})!
	snapshot := store.get_teamwork_snapshot_unlocked(session_id, team_id)!
	store.db.commit()!
	store.notify_events_published()
	return snapshot
}

fn (mut store Store) record_teamwork_quality_review(team_id string, session_id string, task_id string,
	passed bool, summary string) !TeamworkRunSnapshot {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	run_rows := store.db.exec_param_many('SELECT spec_review_status FROM teamwork_runs WHERE id = ? AND session_id = ?',
		[team_id, session_id])!
	if run_rows.len != 1 {
		return error('teamwork run not found')
	}
	if run_rows[0].val(0) != 'passed' {
		return error('spec_review_must_pass_first')
	}
	status := if passed { 'passed' } else { 'failed' }
	stage := if passed { 'verified' } else { 'failed' }
	bounded := truncate_utf8_bytes(summary.trim_space(), 4096)
	_ = store.db.exec_param_many('UPDATE teamwork_runs SET quality_review_status = ?, quality_review_summary = ?, verification_stage = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ?',
		[status, bounded, stage, team_id, session_id])!
	if task_id.len > 0 {
		_ = store.db.exec_param_many('UPDATE teamwork_tasks SET quality_review_status = ?, quality_review_summary = ?, verification_stage = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND team_id = ?',
			[status, bounded, stage, task_id, team_id])!
	}
	_ = store.append_teamwork_board_post_unlocked(team_id, session_id, 'coordinator', 'review',
		'[quality_review: ${status}] ${bounded}', if task_id.len > 0 {
			[task_id]
		} else {
			[]string{}
		})!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.verification_updated',
		EventData{
			teamwork_id:      team_id
			teamwork_task_id: task_id
			teamwork_stage:   'quality_review'
			teamwork_status:  status
			error:            if passed { '' } else { bounded }
		})!
	snapshot := store.get_teamwork_snapshot_unlocked(session_id, team_id)!
	store.db.commit()!
	store.notify_events_published()
	return snapshot
}

pub struct DiffComment {
pub:
	id                string
	session_id        string
	team_id           string @[omitempty]
	worker_id         string @[omitempty]
	path              string
	line              int
	hunk              string
	comment           string
	status            string
	created_at        string
	target_session_id string @[omitempty]
	dispatched        bool   @[omitempty]
}

fn diff_comment_from_row(row sqlite.Row) DiffComment {
	return DiffComment{
		id:         row.val(0)
		session_id: row.val(1)
		team_id:    row.val(2)
		worker_id:  row.val(3)
		path:       row.val(4)
		line:       row.val(5).int()
		hunk:       row.val(6)
		comment:    row.val(7)
		status:     row.val(8)
		created_at: row.val(9)
	}
}

fn (mut store Store) create_diff_comment(session_id string, team_id string, worker_id string,
	path string, line int, hunk string, comment string, status string) !DiffComment {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	id := uuid.new_v4().str()
	_ = store.db.exec_param_many('INSERT INTO diff_comments (id, session_id, team_id, worker_id, path, line, hunk, comment, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[id, session_id, team_id, worker_id, path, line.str(), truncate_utf8_bytes(hunk, 8192),
			truncate_utf8_bytes(comment, 4096), status])!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'diff.comment_created', EventData{
		diff_comment_id: id
		teamwork_id:     team_id
		teamwork_member: worker_id
		status:          status
	})!
	rows := store.db.exec_param('SELECT id, session_id, team_id, worker_id, path, line, hunk, comment, status, created_at FROM diff_comments WHERE id = ?',
		[id][0])!
	store.db.commit()!
	store.notify_events_published()
	return diff_comment_from_row(rows[0])
}

fn (mut store Store) list_diff_comments(session_id string) ![]DiffComment {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, session_id, team_id, worker_id, path, line, hunk, comment, status, created_at FROM diff_comments WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT 200',
		session_id)!
	mut out := []DiffComment{cap: rows.len}
	for row in rows {
		out << diff_comment_from_row(row)
	}
	return out
}
