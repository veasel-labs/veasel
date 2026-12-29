module main

import json2
import uuid

// Live Teamwork Pipeline Amendment (#1048).
// Atomically appends, reorders, or cancels pending (`queued`) stages on an
// active teamwork run without ever mutating completed, verifying, or running
// stages, and emits a `teamwork.pipeline_amended` event.

pub struct TeamworkStageAppendSpec {
pub:
	title           string
	description     string
	role            string // 'explorer' | 'implementer' | 'reviewer'
	specialty       string   @[omitempty]
	assigned_member string   @[omitempty]
	owned_paths     []string @[omitempty]
	depends_on      []string @[omitempty]
	runner_target   string   @[omitempty]
}

pub struct TeamworkPipelineAmendInput {
pub:
	append_stages []TeamworkStageAppendSpec @[omitempty]
	reorder_ids   []string                  @[omitempty]
	cancel_ids    []string                  @[omitempty]
	reason        string                    @[omitempty]
}

pub struct TeamworkPipelineAmendResult {
pub:
	team_id         string
	appended_ids    []string
	reordered_ids   []string
	cancelled_ids   []string
	preserved_count int
	tasks           []TeamworkTask
}

fn is_valid_teamwork_stage_role(role string) bool {
	return role in ['explorer', 'implementer', 'reviewer']
}

// amend_teamwork_pipeline transactionally appends, reorders, and/or cancels
// pending (`queued`) stages on an active teamwork run. Any attempt to cancel
// or reorder a non-queued stage (completed, verifying, running, failed,
// cancelled, skipped) fails closed and rolls back the entire transaction.
pub fn (mut store Store) amend_teamwork_pipeline(session_id string, team_id string, input TeamworkPipelineAmendInput) !TeamworkPipelineAmendResult {
	if input.append_stages.len == 0 && input.reorder_ids.len == 0 && input.cancel_ids.len == 0 {
		return error('pipeline amendment requires at least one append, reorder, or cancel operation')
	}

	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }

	run_rows := store.db.exec_param_many('${teamwork_run_select} WHERE id = ? AND session_id = ?',
		[team_id, session_id])!
	if run_rows.len != 1 {
		return error('teamwork run not found')
	}
	run := teamwork_run_from_row(run_rows[0])
	if run.status !in ['planning', 'running', 'verifying'] {
		return error('cannot amend teamwork run in status ${run.status}')
	}

	existing := store.list_teamwork_tasks_unlocked(team_id)!
	mut by_id := map[string]TeamworkTask{}
	mut max_seq := 0
	mut preserved_count := 0
	for t in existing {
		by_id[t.id] = t
		if t.seq > max_seq {
			max_seq = t.seq
		}
		if t.status != 'queued' {
			preserved_count++
		}
	}

	// 1. Validate and apply cancellations (strictly pending `queued` stages only).
	mut cancel_set := map[string]bool{}
	mut cancelled_ids := []string{}
	cancel_note := if input.reason.trim_space().len > 0 {
		truncate_utf8_bytes('Cancelled via pipeline amendment: ${input.reason.trim_space()}',
			1024)
	} else {
		'Cancelled via pipeline amendment.'
	}
	for raw_id in input.cancel_ids {
		cid := raw_id.trim_space()
		if cid.len == 0 || cid in cancel_set {
			continue
		}
		task := by_id[cid] or { return error('cannot cancel unknown teamwork stage ${cid}') }
		if task.status != 'queued' {
			return error('cannot cancel non-pending teamwork stage ${cid} in status ${task.status}')
		}
		cancel_set[cid] = true
		_ = store.db.exec_param_many("UPDATE teamwork_tasks SET status = 'cancelled', note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND team_id = ? AND status = 'queued'",
			[cancel_note, cid, team_id])!
		if store.db.get_affected_rows_count() != 1 {
			return error('teamwork stage ${cid} is no longer queued')
		}
		cancelled_ids << cid
	}

	// 2. Validate and apply reordering of remaining pending (`queued`) stages.
	mut reordered_ids := []string{}
	if input.reorder_ids.len > 0 {
		mut seen_reorder := map[string]bool{}
		mut pending_order := []string{cap: input.reorder_ids.len}
		for raw_id in input.reorder_ids {
			rid := raw_id.trim_space()
			if rid.len == 0 {
				return error('reorder_ids contains empty stage id')
			}
			if rid in seen_reorder {
				return error('duplicate stage id ${rid} in reorder_ids')
			}
			if rid in cancel_set {
				return error('cannot reorder stage ${rid} that is being cancelled')
			}
			task := by_id[rid] or { return error('cannot reorder unknown teamwork stage ${rid}') }
			if task.status != 'queued' {
				return error('cannot reorder non-pending teamwork stage ${rid} in status ${task.status}')
			}
			seen_reorder[rid] = true
			pending_order << rid
		}
		// Append any remaining non-cancelled queued stages in their existing seq order.
		for t in existing {
			if t.status == 'queued' && t.id !in cancel_set && t.id !in seen_reorder {
				pending_order << t.id
			}
		}

		// Two-phase seq update to avoid UNIQUE(team_id, seq) collisions.
		temp_base := max_seq + 10000
		for idx, rid in pending_order {
			_ = store.db.exec_param_many("UPDATE teamwork_tasks SET seq = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND team_id = ? AND status = 'queued'",
				[(temp_base + idx + 1).str(), rid, team_id])!
		}
		mut next_seq := 0
		for t in existing {
			if (t.status != 'queued' || t.id in cancel_set) && t.seq > next_seq {
				next_seq = t.seq
			}
		}
		for rid in pending_order {
			next_seq++
			_ = store.db.exec_param_many("UPDATE teamwork_tasks SET seq = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND team_id = ? AND status = 'queued'",
				[next_seq.str(), rid, team_id])!
		}
		if next_seq > max_seq {
			max_seq = next_seq
		}
		reordered_ids = pending_order.clone()
	}

	// 3. Validate and append new pending (`queued`) stages.
	mut known_active_ids := map[string]bool{}
	for t in existing {
		if t.id !in cancel_set && t.status != 'cancelled' {
			known_active_ids[t.id] = true
		}
	}
	mut appended_ids := []string{cap: input.append_stages.len}
	mut seq_cursor := max_seq
	for spec in input.append_stages {
		title := truncate_utf8_bytes(spec.title.trim_space(), 256)
		if title.len == 0 {
			return error('appended teamwork stage requires a non-empty title')
		}
		role := spec.role.trim_space().to_lower()
		if !is_valid_teamwork_stage_role(role) {
			return error('invalid teamwork stage role: ${spec.role}')
		}
		for dep in spec.depends_on {
			if dep !in known_active_ids {
				return error('appended stage depends_on unknown or cancelled stage ${dep}')
			}
		}
		seq_cursor++
		new_id := uuid.new_v4().str()
		desc := truncate_utf8_bytes(spec.description.trim_space(), 4096)
		_ = store.db.exec_param_many("INSERT INTO teamwork_tasks (id, team_id, seq, title, description, role, assigned_member, owned_paths_json, depends_on_json, status, note, specialty, runner_target) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', '', ?, ?)",
			[new_id, team_id, seq_cursor.str(), title, desc, role, spec.assigned_member.trim_space(),
				json2.encode(spec.owned_paths), json2.encode(spec.depends_on),
				spec.specialty.trim_space(), truncate_utf8_bytes(spec.runner_target.trim_space(),
					256)])!
		known_active_ids[new_id] = true
		appended_ids << new_id
	}

	summary := 'Pipeline amended: appended=${appended_ids.len}, reordered=${reordered_ids.len}, cancelled=${cancelled_ids.len}'
	_ = store.append_teamwork_board_post_unlocked(team_id, session_id, 'coordinator', 'system',
		summary, []string{})!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.pipeline_amended',
		EventData{
			teamwork_id:     team_id
			teamwork_status: run.status
			teamwork_phase:  run.phase_label
			outcome:         summary
		})!

	updated_tasks := store.list_teamwork_tasks_unlocked(team_id)!
	store.db.commit()!
	store.notify_events_published()

	return TeamworkPipelineAmendResult{
		team_id:         team_id
		appended_ids:    appended_ids
		reordered_ids:   reordered_ids
		cancelled_ids:   cancelled_ids
		preserved_count: preserved_count
		tasks:           updated_tasks
	}
}
