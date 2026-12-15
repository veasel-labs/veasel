module main

import arrays.diff
import db.sqlite
import json2
import os
import time
import uuid
import veb

const default_symbol_lock_lease_seconds = 600

pub struct SymbolIntentLock {
pub:
	id          string
	session_id  string @[json: 'session_id']
	worker_id   string @[json: 'worker_id']
	path        string
	symbol_name string @[json: 'symbol_name']
	start_line  int    @[json: 'start_line']
	end_line    int    @[json: 'end_line']
	expires_at  string @[json: 'expires_at']
	created_at  string @[json: 'created_at']
}

pub struct SymbolLockAcquireInput {
pub:
	session_id    string @[json: 'session_id'; omitempty]
	worker_id     string @[json: 'worker_id']
	path          string
	symbol_name   string @[json: 'symbol_name']
	start_line    int    @[json: 'start_line'; omitempty]
	end_line      int    @[json: 'end_line'; omitempty]
	lease_seconds int    @[json: 'lease_seconds'; omitempty]
}

pub struct SymbolLockReleaseInput {
pub:
	id          string @[omitempty]
	session_id  string @[json: 'session_id'; omitempty]
	worker_id   string @[json: 'worker_id'; omitempty]
	path        string @[omitempty]
	symbol_name string @[json: 'symbol_name'; omitempty]
}

pub struct SymbolLockReleaseResult {
pub:
	released int
}

pub struct MCPWorkerAuditEntry {
pub:
	id              int
	worker_token_id string @[json: 'worker_token_id']
	session_id      string @[json: 'session_id']
	teamwork_run_id string @[json: 'teamwork_run_id']
	worker_id       string @[json: 'worker_id']
	server_name     string @[json: 'server_name']
	tool_name       string @[json: 'tool_name']
	allowed         bool
	created_at      string @[json: 'created_at']
}

fn normalize_symbol_lock_path(raw string) string {
	mut clean := raw.trim_space()
	if clean.contains('\\') || clean.starts_with('/') {
		return clean
	}
	for clean.starts_with('./') {
		clean = clean[2..]
	}
	for clean.len > 1 && clean.ends_with('/') {
		clean = clean[..clean.len - 1]
	}
	return clean
}

fn symbol_lock_from_row(row sqlite.Row) SymbolIntentLock {
	return SymbolIntentLock{
		id:          row.val(0)
		session_id:  row.val(1)
		worker_id:   row.val(2)
		path:        row.val(3)
		symbol_name: row.val(4)
		start_line:  row.val(5).int()
		end_line:    row.val(6).int()
		expires_at:  row.val(7)
		created_at:  row.val(8)
	}
}

fn resolve_symbol_span_in_content(path string, content string, symbol_name string,
	fallback_start int, fallback_end int) (int, int) {
	lines := content.split_into_lines()
	max_line := if lines.len > 0 { lines.len } else { 1 }
	sym := symbol_name.trim_space()
	if sym == '*' {
		return 1, max_line
	}
	spans := extract_symbol_spans(path, content)
	if sym == '<header>' {
		if spans.len == 0 {
			return 1, max_line
		}
		header_end := if spans[0].start_line > 1 { spans[0].start_line - 1 } else { 1 }
		return 1, header_end
	}
	if sym.len > 0 {
		for sp in spans {
			if sp.name == sym {
				return sp.start_line, sp.end_line
			}
		}
	}
	s := if fallback_start > 0 { fallback_start } else { 1 }
	e := if fallback_end >= s { fallback_end } else { s }
	return s, e
}

fn line_spans_overlap(a_start int, a_end int, b_start int, b_end int) bool {
	return a_start <= b_end && b_start <= a_end
}

fn read_symbol_lock_target_content(root string, relative_path string) ?string {
	if root.trim_space().len == 0 {
		return none
	}
	resolved := resolve_workspace_edit_target(root, relative_path) or { return none }
	if !os.exists(resolved) || !os.is_file(resolved) {
		return none
	}
	return read_workspace_text_file(resolved) or { return none }
}

fn (mut store Store) acquire_symbol_intent_lock(input SymbolLockAcquireInput) !SymbolIntentLock {
	return store.acquire_symbol_intent_lock_in_root('', input)
}

fn (mut store Store) acquire_symbol_intent_lock_in_root(root string, input SymbolLockAcquireInput) !SymbolIntentLock {
	return store.acquire_symbol_intent_lock_at(root, input, time.utc())
}

fn (mut store Store) acquire_symbol_intent_lock_at(root string, input SymbolLockAcquireInput,
	now time.Time) !SymbolIntentLock {
	worker_id := input.worker_id.trim_space()
	if worker_id.len == 0 || worker_id.len > 128 {
		return error('worker_id is required')
	}
	raw_path := input.path.trim_space()
	if raw_path.len == 0 || raw_path.len > 4096 || raw_path.contains('\x00')
		|| raw_path.contains('\\') || raw_path.starts_with('/') || os.is_abs_path(raw_path)
		|| raw_path.split('/').any(it == '..') {
		return error('path must be a non-empty relative path')
	}
	rel_path := normalize_symbol_lock_path(raw_path)
	if rel_path.len == 0 || rel_path.len > 4096 || rel_path.starts_with('/')
		|| os.is_abs_path(rel_path) || rel_path.contains('\x00') {
		return error('path must be a non-empty relative path')
	}
	for seg in rel_path.split('/') {
		if seg in ['', '.', '..'] {
			return error('path contains an invalid segment')
		}
	}
	symbol_name := input.symbol_name.trim_space()
	if symbol_name.len == 0 || symbol_name.len > 256 {
		return error('symbol_name is required')
	}
	mut start_line := if input.start_line > 0 { input.start_line } else { 1 }
	mut end_line := if input.end_line >= start_line { input.end_line } else { start_line }
	file_content := read_symbol_lock_target_content(root, rel_path)
	if content := file_content {
		if input.start_line <= 0 || input.end_line <= 0 || symbol_name !in ['*', '<header>'] {
			start_line, end_line = resolve_symbol_span_in_content(rel_path, content, symbol_name,
				start_line, end_line)
		}
	}
	ttl := clamp_work_task_lease_seconds(input.lease_seconds)
	now_iso := now.format_rfc3339()
	expires_at := now.add(time.Duration(ttl) * time.second).format_rfc3339()
	session_id := input.session_id.trim_space()

	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	_ = store.db.exec_param('DELETE FROM symbol_intent_locks WHERE julianday(expires_at) <= julianday(?)',
		now_iso)!

	active_rows := store.db.exec_param_many('SELECT id, session_id, worker_id, path, symbol_name, start_line, end_line, expires_at, created_at FROM symbol_intent_locks WHERE path = ? AND julianday(expires_at) > julianday(?) ORDER BY created_at, id',
		[rel_path, now_iso])!

	mut reuse_id := ''
	for row in active_rows {
		existing := symbol_lock_from_row(row)
		if existing.worker_id == worker_id {
			if existing.symbol_name == symbol_name {
				reuse_id = existing.id
			}
			continue
		}
		mut ex_start := existing.start_line
		mut ex_end := existing.end_line
		if content := file_content {
			ex_start, ex_end = resolve_symbol_span_in_content(rel_path, content, existing.symbol_name,
				existing.start_line, existing.end_line)
		}
		same_symbol := existing.symbol_name == symbol_name || existing.symbol_name == '*'
			|| symbol_name == '*'
		overlaps := line_spans_overlap(start_line, end_line, ex_start, ex_end)
		if same_symbol || overlaps {
			return error("symbol_intent_conflict: ${rel_path} symbol '${symbol_name}' (lines ${start_line}..${end_line}) overlaps active lock held by worker '${existing.worker_id}' on symbol '${existing.symbol_name}' (lines ${ex_start}..${ex_end})")
		}
	}

	if reuse_id.len > 0 {
		_ = store.db.exec_param_many('UPDATE symbol_intent_locks SET start_line = ?, end_line = ?, expires_at = ?, session_id = ? WHERE id = ?',
			[start_line.str(), end_line.str(), expires_at, session_id, reuse_id])!
		updated := store.db.exec_param('SELECT id, session_id, worker_id, path, symbol_name, start_line, end_line, expires_at, created_at FROM symbol_intent_locks WHERE id = ?',
			reuse_id)!
		store.db.commit()!
		return symbol_lock_from_row(updated[0])
	}

	lock_id := uuid.new_v4().str()
	_ = store.db.exec_param_many('INSERT INTO symbol_intent_locks (id, session_id, worker_id, path, symbol_name, start_line, end_line, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
		[lock_id, session_id, worker_id, rel_path, symbol_name, start_line.str(), end_line.str(),
			expires_at])!
	inserted := store.db.exec_param('SELECT id, session_id, worker_id, path, symbol_name, start_line, end_line, expires_at, created_at FROM symbol_intent_locks WHERE id = ?',
		lock_id)!
	store.db.commit()!
	return symbol_lock_from_row(inserted[0])
}

fn (mut store Store) list_symbol_intent_locks(path string, session_id string, worker_id string) ![]SymbolIntentLock {
	return store.list_symbol_intent_locks_at(path, session_id, worker_id, time.utc())
}

fn (mut store Store) list_symbol_intent_locks_at(path string, session_id string, worker_id string,
	now time.Time) ![]SymbolIntentLock {
	now_iso := now.format_rfc3339()
	store.mu.lock()
	defer { store.mu.unlock() }
	mut clauses := ['julianday(expires_at) > julianday(?)']
	mut params := [now_iso]
	norm_path := normalize_symbol_lock_path(path)
	if norm_path.len > 0 {
		clauses << 'path = ?'
		params << norm_path
	}
	if session_id.trim_space().len > 0 {
		clauses << 'session_id = ?'
		params << session_id.trim_space()
	}
	if worker_id.trim_space().len > 0 {
		clauses << 'worker_id = ?'
		params << worker_id.trim_space()
	}
	sql := 'SELECT id, session_id, worker_id, path, symbol_name, start_line, end_line, expires_at, created_at FROM symbol_intent_locks WHERE ' +
		clauses.join(' AND ') + ' ORDER BY path ASC, start_line ASC, id ASC'
	rows := store.db.exec_param_many(sql, params)!
	mut locks := []SymbolIntentLock{cap: rows.len}
	for row in rows {
		locks << symbol_lock_from_row(row)
	}
	return locks
}

fn (mut store Store) release_symbol_intent_locks(input SymbolLockReleaseInput) !int {
	store.mu.lock()
	defer { store.mu.unlock() }
	mut clauses := []string{}
	mut params := []string{}
	if input.id.trim_space().len > 0 {
		clauses << 'id = ?'
		params << input.id.trim_space()
	}
	if input.session_id.trim_space().len > 0 {
		clauses << 'session_id = ?'
		params << input.session_id.trim_space()
	}
	if input.worker_id.trim_space().len > 0 {
		clauses << 'worker_id = ?'
		params << input.worker_id.trim_space()
	}
	norm_path := normalize_symbol_lock_path(input.path)
	if norm_path.len > 0 {
		clauses << 'path = ?'
		params << norm_path
	}
	if input.symbol_name.trim_space().len > 0 {
		clauses << 'symbol_name = ?'
		params << input.symbol_name.trim_space()
	}
	if clauses.len == 0 {
		return error('release requires id, worker_id, session_id, or path')
	}
	sql := 'DELETE FROM symbol_intent_locks WHERE ' + clauses.join(' AND ')
	_ = store.db.exec_param_many(sql, params)!
	return store.db.get_affected_rows_count()
}

fn edit_touches_symbol_span(path string, old_content string, new_content string,
	changes []diff.DiffChange, symbol_name string, fallback_start int, fallback_end int) (bool, int, int) {
	if symbol_name == '*' {
		return changes.len > 0, 1, if old_content.len > 0 {
			old_content.split_into_lines().len
		} else {
			1
		}
	}
	old_start, old_end := resolve_symbol_span_in_content(path, old_content, symbol_name,
		fallback_start, fallback_end)
	new_spans := extract_symbol_spans(path, new_content)
	mut has_new_span := false
	mut new_start := 0
	mut new_end := 0
	if symbol_name == '<header>' {
		has_new_span = true
		new_start = 1
		new_end = if new_spans.len > 0 && new_spans[0].start_line > 1 {
			new_spans[0].start_line - 1
		} else if new_spans.len > 0 {
			1
		} else {
			new_content.split_into_lines().len
		}
	} else {
		for sp in new_spans {
			if sp.name == symbol_name {
				has_new_span = true
				new_start = sp.start_line
				new_end = sp.end_line
				break
			}
		}
	}

	for ch in changes {
		if ch.del > 0 {
			del_start := ch.a + 1
			del_end := ch.a + ch.del
			if line_spans_overlap(del_start, del_end, old_start, old_end) {
				return true, old_start, old_end
			}
		}
		if ch.ins > 0 {
			if ch.del == 0 {
				// Pure insertion inside old symbol body (strictly between start_line and end_line).
				if old_start <= ch.a && ch.a < old_end {
					return true, old_start, old_end
				}
				// Or inserted lines parsed inside the same symbol in new_content (e.g. Python trailing body line).
				if has_new_span {
					ins_start := ch.b + 1
					ins_end := ch.b + ch.ins
					if line_spans_overlap(ins_start, ins_end, new_start, new_end) {
						// Exclude pure header insertions placed before the first symbol when the symbol shifted down.
						if !(symbol_name != '<header>' && ch.a < old_start && ins_end < new_start) {
							return true, old_start, old_end
						}
					}
				}
			} else if has_new_span {
				ins_start := ch.b + 1
				ins_end := ch.b + ch.ins
				if line_spans_overlap(ins_start, ins_end, new_start, new_end) {
					return true, old_start, old_end
				}
			}
		}
	}
	return false, old_start, old_end
}

fn (mut store Store) resolve_actor_worker_identity_unlocked(session_id string) (string, string) {
	if session_id.trim_space().len == 0 {
		return '', ''
	}
	rows := store.db.exec_param_many('SELECT id, parent_session_id, agent_id FROM subagent_runs WHERE child_session_id = ? LIMIT 1',
		[session_id]) or { return session_id, '' }
	if rows.len != 1 {
		return '', session_id
	}
	run_id := rows[0].val(0)
	parent_sid := rows[0].val(1)
	agent_id := rows[0].val(2).trim_space()
	fallback_worker := if agent_id.len > 0 && run_id.len >= 8 {
		'${agent_id}-${run_id[..8]}'
	} else {
		run_id
	}
	m_rows := store.db.exec_param_many('SELECT name FROM teamwork_members WHERE subagent_run_id = ? LIMIT 1',
		[run_id]) or { return fallback_worker, parent_sid }
	if m_rows.len == 1 {
		return m_rows[0].val(0), parent_sid
	}
	return fallback_worker, parent_sid
}

fn (mut store Store) check_symbol_intent_conflicts_for_edit(relative_path string, old_content string,
	new_content string, actor_session_id string, actor_worker_id string) ! {
	norm_path := normalize_symbol_lock_path(relative_path)
	if norm_path.len == 0 {
		return
	}
	now_iso := time.utc().format_rfc3339()
	store.mu.lock()
	resolved_worker, parent_sid := if actor_worker_id.trim_space().len > 0 {
		actor_worker_id.trim_space(), actor_session_id.trim_space()
	} else {
		store.resolve_actor_worker_identity_unlocked(actor_session_id)
	}
	lock_rows := store.db.exec_param_many('SELECT id, session_id, worker_id, path, symbol_name, start_line, end_line, expires_at, created_at FROM symbol_intent_locks WHERE path = ? AND julianday(expires_at) > julianday(?) ORDER BY created_at, id',
		[norm_path, now_iso]) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	if lock_rows.len == 0 {
		return
	}
	old_lines := old_content.split_into_lines()
	new_lines := new_content.split_into_lines()
	mut ctx := diff.diff[string](old_lines, new_lines)
	changes := ctx.changes
	if changes.len == 0 {
		return
	}
	for row in lock_rows {
		sym_lock := symbol_lock_from_row(row)
		if resolved_worker.len > 0 && sym_lock.worker_id == resolved_worker {
			continue
		}
		if resolved_worker.len == 0 && actor_session_id.len > 0
			&& sym_lock.session_id == actor_session_id && sym_lock.worker_id == '' {
			continue
		}
		_ = parent_sid
		if old_content.len == 0 {
			// New file creation conflicts if any active lock targets whole file or a symbol present in new_content.
			new_spans := extract_symbol_spans(norm_path, new_content)
			if sym_lock.symbol_name == '*' || new_spans.any(it.name == sym_lock.symbol_name) {
				return error("symbol_intent_conflict: ${norm_path} symbol '${sym_lock.symbol_name}' is locked by worker '${sym_lock.worker_id}'")
			}
			continue
		}
		touches, resolved_start, resolved_end := edit_touches_symbol_span(norm_path, old_content,
			new_content, changes, sym_lock.symbol_name, sym_lock.start_line, sym_lock.end_line)
		if touches {
			return error("symbol_intent_conflict: ${norm_path} edit overlaps symbol '${sym_lock.symbol_name}' (lines ${resolved_start}..${resolved_end}) locked by worker '${sym_lock.worker_id}'")
		}
	}
}

fn (mut store Store) check_symbol_intent_conflicts_in_root(root string, relative_path string,
	new_content string, actor_session_id string, actor_worker_id string) ! {
	old_content := read_symbol_lock_target_content(root, relative_path) or { '' }
	store.check_symbol_intent_conflicts_for_edit(relative_path, old_content, new_content,
		actor_session_id, actor_worker_id)!
}

fn (mut store Store) peek_pending_workspace_edit(session_id string, id string) ?StoredWorkspaceEdit {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many("SELECT id, session_id, path, expected_hash, content, diff, create_file, status, COALESCE(reviewed_at, '') FROM workspace_edits WHERE id = ? AND session_id = ? AND status = 'pending'",
		[id, session_id]) or { return none }
	if rows.len != 1 || rows[0].val(8).len == 0 {
		return none
	}
	row := rows[0]
	return StoredWorkspaceEdit{
		id:            row.val(0)
		session_id:    row.val(1)
		path:          row.val(2)
		expected_hash: row.val(3)
		content:       row.val(4)
		diff:          row.val(5)
		create_file:   row.val(6).int() == 1
		status:        row.val(7)
	}
}

fn (mut store Store) record_mcp_worker_audit(worker_token_id string, session_id string,
	teamwork_run_id string, worker_id string, server_name string, tool_name string, allowed bool) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	allowed_int := if allowed { '1' } else { '0' }
	_ = store.db.exec_param_many('INSERT INTO mcp_worker_audit (worker_token_id, session_id, teamwork_run_id, worker_id, server_name, tool_name, allowed) VALUES (?, ?, ?, ?, ?, ?, ?)',
		[worker_token_id, session_id, teamwork_run_id, worker_id, server_name, tool_name, allowed_int])!
}

fn (mut store Store) list_mcp_worker_audit(worker_id string) ![]MCPWorkerAuditEntry {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := if worker_id.trim_space().len > 0 {
		store.db.exec_param_many('SELECT id, worker_token_id, session_id, teamwork_run_id, worker_id, server_name, tool_name, allowed, created_at FROM mcp_worker_audit WHERE worker_id = ? ORDER BY id ASC',
			[worker_id.trim_space()])!
	} else {
		store.db.exec('SELECT id, worker_token_id, session_id, teamwork_run_id, worker_id, server_name, tool_name, allowed, created_at FROM mcp_worker_audit ORDER BY id ASC')!
	}
	mut entries := []MCPWorkerAuditEntry{cap: rows.len}
	for row in rows {
		entries << MCPWorkerAuditEntry{
			id:              row.val(0).int()
			worker_token_id: row.val(1)
			session_id:      row.val(2)
			teamwork_run_id: row.val(3)
			worker_id:       row.val(4)
			server_name:     row.val(5)
			tool_name:       row.val(6)
			allowed:         row.val(7).int() == 1
			created_at:      row.val(8)
		}
	}
	return entries
}

@['/v1/locks/symbols'; get]
pub fn (app &App) list_symbol_locks_route(mut ctx Context) veb.Result {
	path := ctx.query['path'] or { '' }
	session_id := ctx.query['session_id'] or { '' }
	worker_id := ctx.query['worker_id'] or { '' }
	mut store := app.store
	locks := store.list_symbol_intent_locks(path, session_id, worker_id) or {
		return json_server_error(mut ctx, 'Unable to list symbol intent locks')
	}
	return ctx.json(locks)
}

@['/v1/locks/symbols'; post]
pub fn (app &App) acquire_symbol_lock_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > 8_192 {
		return json_request_error(mut ctx, 'Symbol lock payload exceeds size limit')
	}
	mut input := json2.decode[SymbolLockAcquireInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with worker_id, path, and symbol_name')
	}
	if ctx.worker_id.len > 0 {
		input = SymbolLockAcquireInput{
			...input
			worker_id:  ctx.worker_id
			session_id: if input.session_id.len > 0 {
				input.session_id
			} else {
				ctx.worker_session_id
			}
		}
	}
	mut root := ''
	if input.session_id.trim_space().len > 0 {
		if session := app.store.get_session(input.session_id.trim_space()) {
			root = session.directory
		}
	}
	mut store := app.store
	sym_lock := store.acquire_symbol_intent_lock_in_root(root, input) or {
		if err.msg().starts_with('symbol_intent_conflict:') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(sym_lock)
}

@['/v1/locks/symbols'; delete]
pub fn (app &App) release_symbol_lock_route(mut ctx Context) veb.Result {
	mut input := if ctx.req.data.trim_space().len > 0 && ctx.req.data.len <= 8_192 {
		json2.decode[SymbolLockReleaseInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected a valid JSON release object')
		}
	} else {
		SymbolLockReleaseInput{}
	}
	q_id := ctx.query['id'] or { '' }
	q_session := ctx.query['session_id'] or { '' }
	q_worker := ctx.query['worker_id'] or { '' }
	q_path := ctx.query['path'] or { '' }
	q_symbol := ctx.query['symbol_name'] or { '' }
	if q_id.len > 0 || q_session.len > 0 || q_worker.len > 0 || q_path.len > 0 || q_symbol.len > 0 {
		input = SymbolLockReleaseInput{
			id:          if q_id.len > 0 { q_id } else { input.id }
			session_id:  if q_session.len > 0 { q_session } else { input.session_id }
			worker_id:   if q_worker.len > 0 { q_worker } else { input.worker_id }
			path:        if q_path.len > 0 { q_path } else { input.path }
			symbol_name: if q_symbol.len > 0 { q_symbol } else { input.symbol_name }
		}
	}
	if ctx.worker_id.len > 0 {
		input = SymbolLockReleaseInput{
			...input
			worker_id: ctx.worker_id
		}
	}
	mut store := app.store
	released := store.release_symbol_intent_locks(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(SymbolLockReleaseResult{
		released: released
	})
}
