module main

import db.sqlite
import os
import sync
import time
import uuid

const refinery_verify_timeout = 60 * time.second
const refinery_max_verify_output_bytes = 16 * 1024

pub struct RefineryQueueEntry {
pub:
	id              string
	team_id         string
	member_id       string
	branch          string
	worktree_path   string
	position        int
	status          string // 'queued' | 'rebasing' | 'verifying' | 'merged' | 'conflict' | 'failed'
	conflict_detail string @[omitempty]
	created_at      string
	updated_at      string
}

pub struct RefineryEnqueueInput {
pub:
	member_id     string
	branch        string
	worktree_path string @[omitempty]
}

pub struct RefineryProcessInput {
pub:
	target_repo    string @[omitempty]
	target_branch  string @[omitempty]
	verify_command string @[omitempty]
}

pub struct RefineryProcessResult {
pub:
	processed     bool
	entry         ?RefineryQueueEntry @[omitempty]
	target_branch string
	head_commit   string @[omitempty]
	verified      bool
	error         string @[omitempty]
}

pub struct RefineryQueueResponse {
pub:
	team_id string
	entries []RefineryQueueEntry
}

fn store_worktree_path(store_path string, run_id string) string {
	if store_path == ':memory:' || store_path.len == 0 || run_id.len == 0 {
		return ''
	}
	return os.join_path(os.dir(os.real_path(store_path)), 'subagent-worktrees', run_id)
}

fn (app &App) refinery_branch_lock(repo_root string, target_branch string) &sync.Mutex {
	canonical := os.real_path(repo_root).replace('\\', '/').trim_right('/')
	key := '${canonical}:${target_branch}'
	mut reg_mu := app.refinery_mutex
	reg_mu.lock()
	defer { reg_mu.unlock() }
	mut locks := unsafe { app.refinery_locks }
	if existing := locks[key] {
		return existing
	}
	created := sync.new_mutex()
	locks[key] = created
	return created
}

fn refinery_entry_from_sqlite_row(row sqlite.Row) RefineryQueueEntry {
	return RefineryQueueEntry{
		id:              row.val(0)
		team_id:         row.val(1)
		member_id:       row.val(2)
		branch:          row.val(3)
		worktree_path:   row.val(4)
		position:        row.val(5).int()
		status:          row.val(6)
		conflict_detail: row.val(7)
		created_at:      row.val(8)
		updated_at:      row.val(9)
	}
}

fn (mut store Store) list_refinery_queue_unlocked(team_id string) ![]RefineryQueueEntry {
	rows := store.db.exec_param('SELECT id, team_id, member_id, branch, worktree_path, position, status, conflict_detail, created_at, updated_at FROM teamwork_merge_queue WHERE team_id = ? ORDER BY position ASC, created_at ASC, id ASC',
		team_id)!
	mut entries := []RefineryQueueEntry{cap: rows.len}
	for row in rows {
		entries << refinery_entry_from_sqlite_row(row)
	}
	return entries
}

fn (mut store Store) list_refinery_queue(team_id string) ![]RefineryQueueEntry {
	store.mu.lock()
	defer { store.mu.unlock() }
	return store.list_refinery_queue_unlocked(team_id)
}

fn (mut store Store) get_refinery_entry_unlocked(entry_id string) !RefineryQueueEntry {
	rows := store.db.exec_param('SELECT id, team_id, member_id, branch, worktree_path, position, status, conflict_detail, created_at, updated_at FROM teamwork_merge_queue WHERE id = ?',
		entry_id)!
	if rows.len != 1 {
		return error('refinery queue entry not found')
	}
	row := rows[0]
	return RefineryQueueEntry{
		id:              row.val(0)
		team_id:         row.val(1)
		member_id:       row.val(2)
		branch:          row.val(3)
		worktree_path:   row.val(4)
		position:        row.val(5).int()
		status:          row.val(6)
		conflict_detail: row.val(7)
		created_at:      row.val(8)
		updated_at:      row.val(9)
	}
}

fn (mut store Store) enqueue_refinery_merge(team_id string, member_id string, branch string,
	worktree_path string) !RefineryQueueEntry {
	clean_branch := branch.trim_space()
	if !is_valid_workspace_git_branch_name(clean_branch) {
		return error('refinery branch name is invalid')
	}
	clean_member := member_id.trim_space()
	if clean_member.len == 0 || clean_member.len > 128 {
		return error('refinery member_id is required')
	}
	clean_wt := worktree_path.trim_space()
	if clean_wt.contains('\0') || clean_wt.len > 4096 {
		return error('refinery worktree_path is invalid')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	run_rows := store.db.exec_param('SELECT session_id FROM teamwork_runs WHERE id = ?', team_id)!
	if run_rows.len != 1 {
		return error('teamwork run not found')
	}
	session_id := run_rows[0].val(0)
	existing := store.db.exec_param_many("SELECT id FROM teamwork_merge_queue WHERE team_id = ? AND branch = ? AND status IN ('queued', 'rebasing', 'verifying')",
		[team_id, clean_branch])!
	if existing.len > 0 {
		entry := store.get_refinery_entry_unlocked(existing[0].val(0))!
		store.db.commit()!
		return entry
	}
	pos_rows := store.db.exec_param('SELECT COALESCE(MAX(position), 0) + 1 FROM teamwork_merge_queue WHERE team_id = ?',
		team_id)!
	next_pos := if pos_rows.len == 1 { pos_rows[0].val(0).int() } else { 1 }
	id := uuid.new_v4().str()
	_ = store.db.exec_param_many("INSERT INTO teamwork_merge_queue (id, team_id, member_id, branch, worktree_path, position, status, conflict_detail) VALUES (?, ?, ?, ?, ?, ?, 'queued', '')",
		[id, team_id, clean_member, clean_branch, clean_wt, next_pos.str()])!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.refinery_updated', EventData{
		teamwork_id:     team_id
		teamwork_member: clean_member
		refinery_status: 'queued'
		refinery_branch: clean_branch
	})!
	entry := store.get_refinery_entry_unlocked(id)!
	store.db.commit()!
	store.notify_events_published()
	return entry
}

fn (mut store Store) claim_next_refinery_entry(team_id string, session_id string) !(bool, RefineryQueueEntry) {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	rows := store.db.exec_param("SELECT id FROM teamwork_merge_queue WHERE team_id = ? AND status = 'queued' ORDER BY position ASC, created_at ASC, id ASC LIMIT 1",
		team_id)!
	if rows.len != 1 {
		store.db.commit()!
		return false, RefineryQueueEntry{}
	}
	entry_id := rows[0].val(0)
	_ = store.db.exec_param_many("UPDATE teamwork_merge_queue SET status = 'rebasing', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'queued'",
		[entry_id])!
	if store.db.get_affected_rows_count() != 1 {
		store.db.commit()!
		return false, RefineryQueueEntry{}
	}
	entry := store.get_refinery_entry_unlocked(entry_id)!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.refinery_updated', EventData{
		teamwork_id:     team_id
		teamwork_member: entry.member_id
		refinery_status: 'rebasing'
		refinery_branch: entry.branch
	})!
	store.db.commit()!
	store.notify_events_published()
	return true, entry
}

fn (mut store Store) update_refinery_entry_status(entry_id string, session_id string, team_id string,
	status string, conflict_detail string) !RefineryQueueEntry {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	bounded := truncate_utf8_bytes(conflict_detail.trim_space(), 4096)
	_ = store.db.exec_param_many('UPDATE teamwork_merge_queue SET status = ?, conflict_detail = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
		[status, bounded, entry_id])!
	entry := store.get_refinery_entry_unlocked(entry_id)!
	insert_teamwork_event_unlocked(mut store.db, session_id, 'teamwork.refinery_updated', EventData{
		teamwork_id:     team_id
		teamwork_member: entry.member_id
		refinery_status: status
		refinery_branch: entry.branch
		error:           if status in ['conflict', 'failed'] { bounded } else { '' }
	})!
	store.db.commit()!
	store.notify_events_published()
	return entry
}

fn run_refinery_verify_command(workdir string, command string) !string {
	shell := if os.user_os() == 'windows' {
		os.find_abs_path_of_executable('cmd') or { return error('cmd shell is unavailable') }
	} else {
		'/bin/sh'
	}
	mut process := os.new_process(shell)
	if os.user_os() == 'windows' {
		process.set_args(['/c', command])
	} else {
		process.set_args(['-c', command])
	}
	process.set_work_folder(workdir)
	process.set_redirect_stdio()
	process.run()
	started := time.now()
	mut stdout_buf := []u8{}
	for process.is_alive() {
		chunk := process.stdout_read()
		if chunk.len > 0 && stdout_buf.len < refinery_max_verify_output_bytes {
			stdout_buf << chunk.bytes()
		}
		if time.since(started) > refinery_verify_timeout {
			process.signal_kill()
			process.wait()
			process.close()
			return error('post-rebase verification command timed out')
		}
		time.sleep(10 * time.millisecond)
	}
	process.wait()
	tail := process.stdout_slurp()
	if tail.len > 0 && stdout_buf.len < refinery_max_verify_output_bytes {
		stdout_buf << tail.bytes()
	}
	stderr := process.stderr_slurp().trim_space()
	code := process.code
	process.close()
	combined := (stdout_buf.bytestr() + '\n' + stderr).trim_space()
	if code != 0 {
		return error('post-rebase verification failed (exit ${code}): ${truncate_utf8_bytes(combined, 1024)}')
	}
	return truncate_utf8_bytes(combined, 1024)
}

fn resolve_refinery_target_branch(repo_root string, requested string) !string {
	trimmed := requested.trim_space()
	if trimmed.len > 0 {
		if !is_valid_workspace_git_branch_name(trimmed) {
			return error('target_branch name is invalid')
		}
		return trimmed
	}
	if sym := run_workspace_git_command(repo_root, ['symbolic-ref', '--short', 'HEAD']) {
		if sym.len > 0 {
			return sym
		}
	}
	return 'main'
}

fn (app &App) process_next_refinery_merge(session_id string, team_id string,
	input RefineryProcessInput) !RefineryProcessResult {
	mut store := app.store
	session := store.get_session(session_id)!
	snap := store.get_teamwork_snapshot(session_id, team_id)!
	if snap.run.spec_review_status != 'passed' || snap.run.quality_review_status != 'passed' {
		return error('refinery_verification_required: two-stage verification (spec_review and quality_review) must pass before merging')
	}
	repo_root := if input.target_repo.trim_space().len > 0 {
		input.target_repo.trim_space()
	} else {
		session.directory
	}
	if !os.is_dir(repo_root) {
		return error('target repository directory does not exist')
	}
	main_checkout := workspace_git_main_checkout(repo_root)!
	target_branch := resolve_refinery_target_branch(main_checkout, input.target_branch)!

	mut branch_lock := app.refinery_branch_lock(main_checkout, target_branch)
	branch_lock.lock()
	defer { branch_lock.unlock() }

	claimed, entry := store.claim_next_refinery_entry(team_id, session_id)!
	if !claimed {
		return RefineryProcessResult{
			processed:     false
			target_branch: target_branch
		}
	}

	target_head := run_workspace_git_command(main_checkout, ['rev-parse', '--verify',
		'refs/heads/${target_branch}']) or {
		msg := 'target branch refs/heads/${target_branch} could not be resolved: ${err.msg()}'
		updated := store.update_refinery_entry_status(entry.id, session_id, team_id, 'failed',
			msg)!
		return RefineryProcessResult{
			processed:     true
			entry:         updated
			target_branch: target_branch
			verified:      false
			error:         msg
		}
	}

	branch_head := run_workspace_git_command(main_checkout, ['rev-parse', '--verify',
		'refs/heads/${entry.branch}']) or {
		msg := 'worker branch refs/heads/${entry.branch} could not be resolved: ${err.msg()}'
		updated := store.update_refinery_entry_status(entry.id, session_id, team_id, 'failed',
			msg)!
		return RefineryProcessResult{
			processed:     true
			entry:         updated
			target_branch: target_branch
			verified:      false
			error:         msg
		}
	}

	tmp_wt := os.join_path(os.temp_dir(), 'veasel-refinery-${uuid.new_v4().str()}')
	_ = run_workspace_git_command(main_checkout, ['worktree', 'add', '--detach', tmp_wt, branch_head]) or {
		msg := 'unable to create isolated rebase worktree: ${err.msg()}'
		updated := store.update_refinery_entry_status(entry.id, session_id, team_id, 'failed',
			msg)!
		return RefineryProcessResult{
			processed:     true
			entry:         updated
			target_branch: target_branch
			verified:      false
			error:         msg
		}
	}
	defer {
		_ = run_workspace_git_command(main_checkout, ['worktree', 'remove', '--force', tmp_wt]) or {
			''
		}
		os.rmdir_all(tmp_wt) or {}
	}

	// Ensure git author/committer identity exists inside isolated rebase if repo lacks user.name/email.
	_ = run_workspace_git_command(tmp_wt, ['config', 'user.name']) or {
		_ = run_workspace_git_command(tmp_wt, ['config', 'user.name', 'Veasel Refinery']) or { '' }
		''
	}
	_ = run_workspace_git_command(tmp_wt, ['config', 'user.email']) or {
		_ = run_workspace_git_command(tmp_wt, ['config', 'user.email', 'refinery@veasel.local']) or {
			''
		}
		''
	}

	_ = run_workspace_git_command(tmp_wt, ['rebase', target_head]) or {
		conflict_files := run_workspace_git_command_output(tmp_wt, ['diff', '--name-only',
			'--diff-filter=U'], 8192) or { '' }
		_ = run_workspace_git_command(tmp_wt, ['rebase', '--abort']) or { '' }
		detail := if conflict_files.trim_space().len > 0 {
			'Rebase conflict on ${entry.branch} against ${target_branch}: ${conflict_files.trim_space().replace('\n', ', ')}'
		} else {
			'Rebase conflict on ${entry.branch} against ${target_branch}: ${err.msg()}'
		}
		updated := store.update_refinery_entry_status(entry.id, session_id, team_id, 'conflict',
			detail)!
		_ = store.append_teamwork_board_post(team_id, session_id, 'coordinator', 'system',
			'[refinery] ${detail}', [entry.member_id]) or { TeamworkBoardPost{} }
		return RefineryProcessResult{
			processed:     true
			entry:         updated
			target_branch: target_branch
			verified:      false
			error:         detail
		}
	}

	rebased_sha := run_workspace_git_command(tmp_wt, ['rev-parse', '--verify', 'HEAD']) or {
		msg := 'unable to resolve rebased HEAD: ${err.msg()}'
		updated := store.update_refinery_entry_status(entry.id, session_id, team_id, 'failed',
			msg)!
		return RefineryProcessResult{
			processed:     true
			entry:         updated
			target_branch: target_branch
			verified:      false
			error:         msg
		}
	}

	_ = store.update_refinery_entry_status(entry.id, session_id, team_id, 'verifying', '')!

	// Post-rebase verification inside the isolated rebased worktree.
	_ = run_workspace_git_command_output(tmp_wt, ['diff', '--check', target_head, 'HEAD'],
		16 * 1024) or {
		msg := 'post-rebase diff check failed: ${err.msg()}'
		updated := store.update_refinery_entry_status(entry.id, session_id, team_id, 'failed',
			msg)!
		return RefineryProcessResult{
			processed:     true
			entry:         updated
			target_branch: target_branch
			verified:      false
			error:         msg
		}
	}

	verify_cmd := input.verify_command.trim_space()
	if verify_cmd.len > 0 {
		_ = run_refinery_verify_command(tmp_wt, verify_cmd) or {
			msg := err.msg()
			updated := store.update_refinery_entry_status(entry.id, session_id, team_id, 'failed',
				msg)!
			_ = store.append_teamwork_board_post(team_id, session_id, 'coordinator', 'system',
				'[refinery] Post-rebase verification failed for ${entry.branch}: ${msg}',
				[entry.member_id]) or { TeamworkBoardPost{} }
			return RefineryProcessResult{
				processed:     true
				entry:         updated
				target_branch: target_branch
				verified:      false
				error:         msg
			}
		}
	}

	// Verify strict fast-forward ancestry before advancing target branch.
	_ = run_workspace_git_command(main_checkout, ['merge-base', '--is-ancestor', target_head,
		rebased_sha]) or {
		msg := 'rebased commit ${rebased_sha} is not a fast-forward descendant of ${target_branch}'
		updated := store.update_refinery_entry_status(entry.id, session_id, team_id, 'failed',
			msg)!
		return RefineryProcessResult{
			processed:     true
			entry:         updated
			target_branch: target_branch
			verified:      false
			error:         msg
		}
	}

	checked_out_branch := run_workspace_git_command(main_checkout, ['symbolic-ref', '--short',
		'HEAD']) or { '' }
	if checked_out_branch == target_branch {
		dirty := run_workspace_git_command_output(main_checkout, ['status', '--porcelain'],
			16 * 1024) or { '' }
		if dirty.trim_space().len > 0 {
			msg := 'target checkout ${target_branch} has uncommitted changes; failing closed without force'
			updated := store.update_refinery_entry_status(entry.id, session_id, team_id, 'failed',
				msg)!
			return RefineryProcessResult{
				processed:     true
				entry:         updated
				target_branch: target_branch
				verified:      false
				error:         msg
			}
		}
		_ = run_workspace_git_command(main_checkout, ['merge', '--ff-only', rebased_sha]) or {
			msg := 'fast-forward merge into ${target_branch} failed: ${err.msg()}'
			updated := store.update_refinery_entry_status(entry.id, session_id, team_id, 'failed',
				msg)!
			return RefineryProcessResult{
				processed:     true
				entry:         updated
				target_branch: target_branch
				verified:      false
				error:         msg
			}
		}
	} else {
		_ = run_workspace_git_command(main_checkout, ['update-ref', 'refs/heads/${target_branch}',
			rebased_sha, target_head]) or {
			msg := 'atomic fast-forward update of ${target_branch} failed: ${err.msg()}'
			updated := store.update_refinery_entry_status(entry.id, session_id, team_id, 'failed',
				msg)!
			return RefineryProcessResult{
				processed:     true
				entry:         updated
				target_branch: target_branch
				verified:      false
				error:         msg
			}
		}
	}

	// Best-effort update of worker branch ref to rebased SHA if not checked out dirty elsewhere.
	_ = run_workspace_git_command(main_checkout, ['update-ref', 'refs/heads/${entry.branch}',
		rebased_sha, branch_head]) or { '' }

	merged_entry := store.update_refinery_entry_status(entry.id, session_id, team_id, 'merged',
		'')!
	_ = store.append_teamwork_board_post(team_id, session_id, 'coordinator', 'done',
		'[refinery] Merged ${entry.branch} onto ${target_branch} (${rebased_sha[..8]}).',
		[entry.member_id]) or { TeamworkBoardPost{} }
	return RefineryProcessResult{
		processed:     true
		entry:         merged_entry
		target_branch: target_branch
		head_commit:   rebased_sha
		verified:      true
	}
}
