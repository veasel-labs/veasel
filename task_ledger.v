module main

import db.sqlite
import json2
import time
import uuid
import veb

const default_work_task_lease_seconds = 600
const max_work_task_lease_seconds = 86_400
const max_work_task_title_bytes = 256
const max_work_task_desc_bytes = 16_384

pub struct WorkTask {
pub:
	id               string
	goal_id          string @[json: 'goal_id'; omitempty]
	team_id          string @[json: 'team_id'; omitempty]
	title            string
	description      string
	status           string
	owner_session_id string   @[json: 'owner_session_id'; omitempty]
	owner_worker_id  string   @[json: 'owner_worker_id'; omitempty]
	lease_expires_at string   @[json: 'lease_expires_at'; omitempty]
	owned_paths      []string @[json: 'owned_paths']
	owned_symbols    []string @[json: 'owned_symbols']
	depends_on       []string @[json: 'depends_on']
	created_at       string   @[json: 'created_at']
	updated_at       string   @[json: 'updated_at']
}

pub struct WorkTaskEdge {
pub:
	task_id            string @[json: 'task_id']
	depends_on_task_id string @[json: 'depends_on_task_id']
}

pub struct WorkTaskGraph {
pub:
	tasks     []WorkTask     @[json: 'tasks']
	edges     []WorkTaskEdge @[json: 'edges']
	ready_ids []string       @[json: 'ready_ids']
}

pub struct WorkTaskCreateInput {
pub:
	id            string @[omitempty]
	goal_id       string @[json: 'goal_id'; omitempty]
	team_id       string @[json: 'team_id'; omitempty]
	title         string
	description   string   @[omitempty]
	owned_paths   []string @[json: 'owned_paths'; omitempty]
	owned_symbols []string @[json: 'owned_symbols'; omitempty]
	depends_on    []string @[json: 'depends_on'; omitempty]
}

pub struct WorkTaskEdgeInput {
pub:
	depends_on_task_id string @[json: 'depends_on_task_id']
}

pub struct WorkTaskClaimInput {
pub:
	session_id    string @[json: 'session_id'; omitempty]
	worker_id     string @[json: 'worker_id']
	lease_seconds int    @[json: 'lease_seconds'; omitempty]
}

pub struct WorkTaskHeartbeatInput {
pub:
	worker_id     string @[json: 'worker_id'; omitempty]
	lease_seconds int    @[json: 'lease_seconds'; omitempty]
}

pub struct WorkTaskBlockInput {
pub:
	reason string @[omitempty]
}

pub struct WorkTaskDoneInput {
pub:
	worker_id string @[json: 'worker_id'; omitempty]
}

fn migrate_task_ledger_and_symbol_locks(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS work_tasks (
		id TEXT PRIMARY KEY,
		goal_id TEXT NOT NULL DEFAULT '',
		team_id TEXT NOT NULL DEFAULT '',
		title TEXT NOT NULL,
		description TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL CHECK (status IN ('open', 'claimed', 'blocked', 'done', 'cancelled')),
		owner_session_id TEXT NOT NULL DEFAULT '',
		owner_worker_id TEXT NOT NULL DEFAULT '',
		lease_expires_at TEXT NOT NULL DEFAULT '',
		owned_paths_json TEXT NOT NULL DEFAULT '[]',
		owned_symbols_json TEXT NOT NULL DEFAULT '[]',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS work_tasks_status_lease ON work_tasks (status, lease_expires_at)')!
	db.exec('CREATE INDEX IF NOT EXISTS work_tasks_goal_team ON work_tasks (goal_id, team_id)')!
	db.exec('CREATE TABLE IF NOT EXISTS work_task_edges (
		task_id TEXT NOT NULL REFERENCES work_tasks(id) ON DELETE CASCADE,
		depends_on_task_id TEXT NOT NULL REFERENCES work_tasks(id) ON DELETE CASCADE,
		PRIMARY KEY (task_id, depends_on_task_id)
	)')!
	db.exec('CREATE INDEX IF NOT EXISTS work_task_edges_dep ON work_task_edges (depends_on_task_id)')!
	db.exec("CREATE TABLE IF NOT EXISTS symbol_intent_locks (
		id TEXT PRIMARY KEY,
		session_id TEXT NOT NULL DEFAULT '',
		worker_id TEXT NOT NULL,
		path TEXT NOT NULL,
		symbol_name TEXT NOT NULL,
		start_line INTEGER NOT NULL,
		end_line INTEGER NOT NULL,
		expires_at TEXT NOT NULL,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS symbol_intent_locks_path_exp ON symbol_intent_locks (path, expires_at)')!
	db.exec("CREATE TABLE IF NOT EXISTS mcp_worker_audit (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		worker_token_id TEXT NOT NULL DEFAULT '',
		session_id TEXT NOT NULL DEFAULT '',
		teamwork_run_id TEXT NOT NULL DEFAULT '',
		worker_id TEXT NOT NULL DEFAULT '',
		server_name TEXT NOT NULL,
		tool_name TEXT NOT NULL,
		allowed INTEGER NOT NULL CHECK (allowed IN (0, 1)),
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS mcp_worker_audit_worker ON mcp_worker_audit (worker_id, created_at)')!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (49)')!
	db.commit()!
}

fn valid_work_task_id(value string) bool {
	if value.len == 0 || value.len > 128 || value in ['.', '..'] {
		return false
	}
	for ch in value {
		if !(ch >= `a` && ch <= `z`) && !(ch >= `A` && ch <= `Z`) && !(ch >= `0` && ch <= `9`)
			&& ch !in [`-`, `_`, `.`] {
			return false
		}
	}
	return true
}

fn clamp_work_task_lease_seconds(raw int) int {
	if raw <= 0 {
		return default_work_task_lease_seconds
	}
	if raw < 10 {
		return 10
	}
	if raw > max_work_task_lease_seconds {
		return max_work_task_lease_seconds
	}
	return raw
}

fn work_task_lease_expired_at(lease_expires_at string, now time.Time) bool {
	trimmed := lease_expires_at.trim_space()
	if trimmed.len == 0 {
		return true
	}
	parsed := time.parse_rfc3339(trimmed) or { return true }
	return parsed.unix() <= now.unix()
}

fn work_task_from_row(row sqlite.Row, depends_on []string) WorkTask {
	owned_paths := json2.decode[[]string](row.val(9)) or { []string{} }
	owned_symbols := json2.decode[[]string](row.val(10)) or { []string{} }
	return WorkTask{
		id:               row.val(0)
		goal_id:          row.val(1)
		team_id:          row.val(2)
		title:            row.val(3)
		description:      row.val(4)
		status:           row.val(5)
		owner_session_id: row.val(6)
		owner_worker_id:  row.val(7)
		lease_expires_at: row.val(8)
		owned_paths:      owned_paths
		owned_symbols:    owned_symbols
		depends_on:       depends_on
		created_at:       row.val(11)
		updated_at:       row.val(12)
	}
}

fn (mut store Store) work_task_deps_unlocked(task_id string) ![]string {
	rows := store.db.exec_param('SELECT depends_on_task_id FROM work_task_edges WHERE task_id = ? ORDER BY depends_on_task_id',
		task_id)!
	mut deps := []string{cap: rows.len}
	for row in rows {
		deps << row.val(0)
	}
	return deps
}

fn (mut store Store) get_work_task_unlocked(task_id string) !WorkTask {
	rows := store.db.exec_param('SELECT id, goal_id, team_id, title, description, status, owner_session_id, owner_worker_id, lease_expires_at, owned_paths_json, owned_symbols_json, created_at, updated_at FROM work_tasks WHERE id = ?',
		task_id)!
	if rows.len != 1 {
		return error('work task not found')
	}
	deps := store.work_task_deps_unlocked(task_id)!
	return work_task_from_row(rows[0], deps)
}

fn work_task_would_cycle_unlocked(mut db sqlite.DB, task_id string, depends_on_task_id string) !bool {
	if task_id == depends_on_task_id {
		return true
	}
	mut visited := map[string]bool{}
	mut stack := [depends_on_task_id]
	for stack.len > 0 {
		curr := stack.pop()
		if curr == task_id {
			return true
		}
		if visited[curr] {
			continue
		}
		visited[curr] = true
		rows := db.exec_param('SELECT depends_on_task_id FROM work_task_edges WHERE task_id = ?',
			curr)!
		for row in rows {
			nxt := row.val(0)
			if !visited[nxt] {
				stack << nxt
			}
		}
	}
	return false
}

fn (mut store Store) create_work_task(input WorkTaskCreateInput) !WorkTask {
	title := input.title.trim_space()
	if title.len == 0 || title.len > max_work_task_title_bytes {
		return error('task title must be 1 to ${max_work_task_title_bytes} bytes')
	}
	desc := truncate_utf8_bytes(input.description.trim_space(), max_work_task_desc_bytes)
	task_id := if input.id.trim_space().len > 0 {
		candidate := input.id.trim_space()
		if !valid_work_task_id(candidate) {
			return error('invalid task id')
		}
		candidate
	} else {
		uuid.new_v4().str()
	}
	goal_id := input.goal_id.trim_space()
	if goal_id.len > 0 && !valid_goal_id(goal_id) {
		return error('invalid goal_id')
	}
	team_id := input.team_id.trim_space()
	if team_id.len > 128 {
		return error('invalid team_id')
	}
	mut clean_paths := []string{}
	for p in input.owned_paths {
		cleaned := p.trim_space().replace('\\', '/').trim_left('./').trim_right('/')
		if cleaned.len > 0 && cleaned !in clean_paths {
			clean_paths << cleaned
		}
	}
	mut clean_symbols := []string{}
	for s in input.owned_symbols {
		cleaned := s.trim_space()
		if cleaned.len > 0 && cleaned !in clean_symbols {
			clean_symbols << cleaned
		}
	}
	mut clean_deps := []string{}
	for raw_dep in input.depends_on {
		dep := raw_dep.trim_space()
		if dep.len == 0 {
			continue
		}
		if !valid_work_task_id(dep) {
			return error('invalid dependency task id: ${dep}')
		}
		if dep == task_id {
			return error('dependency cycle detected: task ${task_id} cannot depend on itself')
		}
		if dep !in clean_deps {
			clean_deps << dep
		}
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	existing := store.db.exec_param('SELECT id FROM work_tasks WHERE id = ?', task_id)!
	if existing.len > 0 {
		return error('work_task_exists: task ${task_id} already exists')
	}
	for dep in clean_deps {
		dep_rows := store.db.exec_param('SELECT id FROM work_tasks WHERE id = ?', dep)!
		if dep_rows.len != 1 {
			return error('dependency task not found: ${dep}')
		}
	}
	paths_json := json2.encode(clean_paths)
	symbols_json := json2.encode(clean_symbols)
	_ = store.db.exec_param_many("INSERT INTO work_tasks (id, goal_id, team_id, title, description, status, owned_paths_json, owned_symbols_json) VALUES (?, ?, ?, ?, ?, 'open', ?, ?)",
		[task_id, goal_id, team_id, title, desc, paths_json, symbols_json])!
	for dep in clean_deps {
		if work_task_would_cycle_unlocked(mut store.db, task_id, dep)! {
			return error('dependency cycle detected: adding ${task_id} -> ${dep} forms a cycle')
		}
		_ = store.db.exec_param_many('INSERT INTO work_task_edges (task_id, depends_on_task_id) VALUES (?, ?)',
			[task_id, dep])!
	}
	task := store.get_work_task_unlocked(task_id)!
	store.db.commit()!
	return task
}

fn (mut store Store) add_work_task_edge(task_id string, depends_on_task_id string) !WorkTask {
	tid := task_id.trim_space()
	dep := depends_on_task_id.trim_space()
	if !valid_work_task_id(tid) || !valid_work_task_id(dep) {
		return error('invalid task id')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	if store.db.exec_param('SELECT id FROM work_tasks WHERE id = ?', tid)!.len != 1 {
		return error('work task not found')
	}
	if store.db.exec_param('SELECT id FROM work_tasks WHERE id = ?', dep)!.len != 1 {
		return error('dependency task not found: ${dep}')
	}
	if work_task_would_cycle_unlocked(mut store.db, tid, dep)! {
		return error('dependency cycle detected: adding ${tid} -> ${dep} forms a cycle')
	}
	_ = store.db.exec_param_many('INSERT OR IGNORE INTO work_task_edges (task_id, depends_on_task_id) VALUES (?, ?)',
		[tid, dep])!
	task := store.get_work_task_unlocked(tid)!
	store.db.commit()!
	return task
}

fn (mut store Store) get_work_task(task_id string) !WorkTask {
	store.mu.lock()
	defer { store.mu.unlock() }
	return store.get_work_task_unlocked(task_id.trim_space())
}

fn (mut store Store) list_work_tasks(status_filter string, goal_id string, team_id string) ![]WorkTask {
	store.mu.lock()
	defer { store.mu.unlock() }
	mut clauses := []string{}
	mut params := []string{}
	if status_filter.trim_space().len > 0 {
		clauses << 'status = ?'
		params << status_filter.trim_space()
	}
	if goal_id.trim_space().len > 0 {
		clauses << 'goal_id = ?'
		params << goal_id.trim_space()
	}
	if team_id.trim_space().len > 0 {
		clauses << 'team_id = ?'
		params << team_id.trim_space()
	}
	where_sql := if clauses.len > 0 { ' WHERE ' + clauses.join(' AND ') } else { '' }
	rows := store.db.exec_param_many('SELECT id, goal_id, team_id, title, description, status, owner_session_id, owner_worker_id, lease_expires_at, owned_paths_json, owned_symbols_json, created_at, updated_at FROM work_tasks${where_sql} ORDER BY created_at ASC, rowid ASC',
		params)!
	mut tasks := []WorkTask{cap: rows.len}
	for row in rows {
		tid := row.val(0)
		deps := store.work_task_deps_unlocked(tid)!
		tasks << work_task_from_row(row, deps)
	}
	return tasks
}

fn (mut store Store) list_ready_work_tasks(goal_id string, team_id string) ![]WorkTask {
	return store.list_ready_work_tasks_at(goal_id, team_id, time.utc())
}

fn (mut store Store) list_ready_work_tasks_at(goal_id string, team_id string, now time.Time) ![]WorkTask {
	now_iso := now.format_rfc3339()
	store.mu.lock()
	defer { store.mu.unlock() }
	mut clauses := [
		"(t.status = 'open' OR (t.status = 'claimed' AND t.lease_expires_at != '' AND julianday(t.lease_expires_at) <= julianday(?)))",
		"NOT EXISTS (SELECT 1 FROM work_task_edges e JOIN work_tasks u ON u.id = e.depends_on_task_id WHERE e.task_id = t.id AND u.status != 'done')",
	]
	mut params := [now_iso]
	if goal_id.trim_space().len > 0 {
		clauses << 't.goal_id = ?'
		params << goal_id.trim_space()
	}
	if team_id.trim_space().len > 0 {
		clauses << 't.team_id = ?'
		params << team_id.trim_space()
	}
	sql := 'SELECT t.id, t.goal_id, t.team_id, t.title, t.description, t.status, t.owner_session_id, t.owner_worker_id, t.lease_expires_at, t.owned_paths_json, t.owned_symbols_json, t.created_at, t.updated_at FROM work_tasks t WHERE ' +
		clauses.join(' AND ') + ' ORDER BY t.created_at ASC, t.rowid ASC'
	rows := store.db.exec_param_many(sql, params)!
	mut tasks := []WorkTask{cap: rows.len}
	for row in rows {
		tid := row.val(0)
		deps := store.work_task_deps_unlocked(tid)!
		tasks << work_task_from_row(row, deps)
	}
	return tasks
}

fn (mut store Store) get_work_task_graph(goal_id string, team_id string) !WorkTaskGraph {
	tasks := store.list_work_tasks('', goal_id, team_id)!
	ready := store.list_ready_work_tasks(goal_id, team_id)!
	mut task_set := map[string]bool{}
	for t in tasks {
		task_set[t.id] = true
	}
	store.mu.lock()
	edge_rows := store.db.exec('SELECT task_id, depends_on_task_id FROM work_task_edges ORDER BY task_id, depends_on_task_id') or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	mut edges := []WorkTaskEdge{}
	for row in edge_rows {
		tid := row.val(0)
		dep := row.val(1)
		if task_set[tid] && task_set[dep] {
			edges << WorkTaskEdge{
				task_id:            tid
				depends_on_task_id: dep
			}
		}
	}
	mut ready_ids := []string{cap: ready.len}
	for r in ready {
		ready_ids << r.id
	}
	return WorkTaskGraph{
		tasks:     tasks
		edges:     edges
		ready_ids: ready_ids
	}
}

fn (mut store Store) claim_work_task(task_id string, session_id string, worker_id string,
	lease_seconds int) !WorkTask {
	return store.claim_work_task_at(task_id, session_id, worker_id, lease_seconds, time.utc())
}

fn (mut store Store) claim_work_task_at(task_id string, session_id string, worker_id string,
	lease_seconds int, now time.Time) !WorkTask {
	tid := task_id.trim_space()
	wid := worker_id.trim_space()
	sid := session_id.trim_space()
	if !valid_work_task_id(tid) {
		return error('invalid task id')
	}
	if wid.len == 0 || wid.len > 128 {
		return error('worker_id is required')
	}
	ttl := clamp_work_task_lease_seconds(lease_seconds)
	expires_at := now.add(time.Duration(ttl) * time.second).format_rfc3339()
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	task := store.get_work_task_unlocked(tid)!
	if task.status in ['done', 'cancelled', 'blocked'] {
		return error('work_task_conflict: task ${tid} is ${task.status} and cannot be claimed')
	}
	incomplete := store.db.exec_param_many("SELECT e.depends_on_task_id, u.status FROM work_task_edges e JOIN work_tasks u ON u.id = e.depends_on_task_id WHERE e.task_id = ? AND u.status != 'done' LIMIT 1",
		[tid])!
	if incomplete.len > 0 {
		return error('work_task_conflict: upstream dependency ${incomplete[0].val(0)} is ${incomplete[0].val(1)} (must be done)')
	}
	if task.status == 'claimed' && !work_task_lease_expired_at(task.lease_expires_at, now)
		&& task.owner_worker_id != wid {
		return error('work_task_conflict: task ${tid} is already claimed by ${task.owner_worker_id}')
	}
	_ = store.db.exec_param_many("UPDATE work_tasks SET status = 'claimed', owner_session_id = ?, owner_worker_id = ?, lease_expires_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
		[sid, wid, expires_at, tid])!
	updated := store.get_work_task_unlocked(tid)!
	store.db.commit()!
	return updated
}

fn (mut store Store) heartbeat_work_task(task_id string, worker_id string, lease_seconds int) !WorkTask {
	return store.heartbeat_work_task_at(task_id, worker_id, lease_seconds, time.utc())
}

fn (mut store Store) heartbeat_work_task_at(task_id string, worker_id string, lease_seconds int,
	now time.Time) !WorkTask {
	tid := task_id.trim_space()
	wid := worker_id.trim_space()
	if !valid_work_task_id(tid) {
		return error('invalid task id')
	}
	ttl := clamp_work_task_lease_seconds(lease_seconds)
	expires_at := now.add(time.Duration(ttl) * time.second).format_rfc3339()
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	task := store.get_work_task_unlocked(tid)!
	if task.status != 'claimed' {
		return error('work_task_conflict: task ${tid} is ${task.status}, not claimed')
	}
	if wid.len > 0 && task.owner_worker_id != wid {
		return error('work_task_conflict: task ${tid} is owned by ${task.owner_worker_id}')
	}
	if work_task_lease_expired_at(task.lease_expires_at, now) {
		return error('work_task_conflict: task ${tid} lease has already expired')
	}
	_ = store.db.exec_param_many('UPDATE work_tasks SET lease_expires_at = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
		[expires_at, tid])!
	updated := store.get_work_task_unlocked(tid)!
	store.db.commit()!
	return updated
}

fn (mut store Store) block_work_task(task_id string, reason string) !WorkTask {
	tid := task_id.trim_space()
	if !valid_work_task_id(tid) {
		return error('invalid task id')
	}
	trimmed_reason := reason.trim_space()
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	task := store.get_work_task_unlocked(tid)!
	if task.status in ['done', 'cancelled'] {
		return error('work_task_conflict: task ${tid} is ${task.status}')
	}
	next_desc := if trimmed_reason.len > 0 {
		if task.description.len > 0 {
			truncate_utf8_bytes('${task.description}\n[blocked] ${trimmed_reason}',
				max_work_task_desc_bytes)
		} else {
			truncate_utf8_bytes('[blocked] ${trimmed_reason}', max_work_task_desc_bytes)
		}
	} else {
		task.description
	}
	_ = store.db.exec_param_many("UPDATE work_tasks SET status = 'blocked', description = ?, lease_expires_at = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
		[next_desc, tid])!
	updated := store.get_work_task_unlocked(tid)!
	store.db.commit()!
	return updated
}

fn (mut store Store) complete_work_task(task_id string, worker_id string) !WorkTask {
	return store.complete_work_task_at(task_id, worker_id, time.utc())
}

fn (mut store Store) complete_work_task_at(task_id string, worker_id string, now time.Time) !WorkTask {
	tid := task_id.trim_space()
	wid := worker_id.trim_space()
	if !valid_work_task_id(tid) {
		return error('invalid task id')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	task := store.get_work_task_unlocked(tid)!
	if task.status == 'done' {
		store.db.commit()!
		return task
	}
	if task.status == 'cancelled' {
		return error('work_task_conflict: cancelled task ${tid} cannot be marked done')
	}
	if task.status == 'claimed' && wid.len > 0 && task.owner_worker_id != wid
		&& !work_task_lease_expired_at(task.lease_expires_at, now) {
		return error('work_task_conflict: task ${tid} is claimed by ${task.owner_worker_id}')
	}
	_ = store.db.exec_param_many("UPDATE work_tasks SET status = 'done', lease_expires_at = '', updated_at = CURRENT_TIMESTAMP WHERE id = ?",
		[tid])!
	updated := store.get_work_task_unlocked(tid)!
	store.db.commit()!
	return updated
}

fn task_ledger_error_response(mut ctx Context, err_msg string) veb.Result {
	if err_msg == 'work task not found' {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: err_msg
		})
	}
	if err_msg.starts_with('work_task_conflict:') || err_msg.starts_with('work_task_exists:')
		|| err_msg.contains('dependency cycle detected') {
		return json_conflict_error(mut ctx, err_msg)
	}
	return json_request_error(mut ctx, err_msg)
}

@['/v1/tasks'; get]
pub fn (app &App) list_work_tasks_route(mut ctx Context) veb.Result {
	status := ctx.query['status'] or { '' }
	goal_id := ctx.query['goal_id'] or { '' }
	team_id := ctx.query['team_id'] or { '' }
	mut store := app.store
	tasks := store.list_work_tasks(status, goal_id, team_id) or {
		return json_server_error(mut ctx, 'Unable to list work tasks')
	}
	return ctx.json(tasks)
}

@['/v1/tasks'; post]
pub fn (app &App) create_work_task_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > 65_536 {
		return json_request_error(mut ctx, 'Task creation payload exceeds size limit')
	}
	input := json2.decode[WorkTaskCreateInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a valid JSON task object')
	}
	mut store := app.store
	task := store.create_work_task(input) or {
		return task_ledger_error_response(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(task)
}

@['/v1/tasks/ready'; get]
pub fn (app &App) list_ready_work_tasks_route(mut ctx Context) veb.Result {
	goal_id := ctx.query['goal_id'] or { '' }
	team_id := ctx.query['team_id'] or { '' }
	mut store := app.store
	tasks := store.list_ready_work_tasks(goal_id, team_id) or {
		return json_server_error(mut ctx, 'Unable to list ready work tasks')
	}
	return ctx.json(tasks)
}

@['/v1/tasks/graph'; get]
pub fn (app &App) get_work_task_graph_route(mut ctx Context) veb.Result {
	goal_id := ctx.query['goal_id'] or { '' }
	team_id := ctx.query['team_id'] or { '' }
	mut store := app.store
	graph := store.get_work_task_graph(goal_id, team_id) or {
		return json_server_error(mut ctx, 'Unable to read work task graph')
	}
	return ctx.json(graph)
}

@['/v1/tasks/:id/edges'; post]
pub fn (app &App) add_work_task_edge_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Edge payload exceeds size limit')
	}
	input := json2.decode[WorkTaskEdgeInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with depends_on_task_id')
	}
	mut store := app.store
	task := store.add_work_task_edge(id, input.depends_on_task_id) or {
		return task_ledger_error_response(mut ctx, err.msg())
	}
	return ctx.json(task)
}

@['/v1/tasks/:id/claim'; post]
pub fn (app &App) claim_work_task_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Claim payload exceeds size limit')
	}
	input := json2.decode[WorkTaskClaimInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with worker_id')
	}
	effective_worker := if ctx.worker_id.len > 0 { ctx.worker_id } else { input.worker_id }
	effective_session := if ctx.worker_session_id.len > 0 {
		ctx.worker_session_id
	} else {
		input.session_id
	}
	mut store := app.store
	task := store.claim_work_task(id, effective_session, effective_worker, input.lease_seconds) or {
		return task_ledger_error_response(mut ctx, err.msg())
	}
	return ctx.json(task)
}

@['/v1/tasks/:id/heartbeat'; post]
pub fn (app &App) heartbeat_work_task_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Heartbeat payload exceeds size limit')
	}
	input := if ctx.req.data.trim_space().len > 0 {
		json2.decode[WorkTaskHeartbeatInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected a valid JSON heartbeat object')
		}
	} else {
		WorkTaskHeartbeatInput{}
	}
	effective_worker := if ctx.worker_id.len > 0 { ctx.worker_id } else { input.worker_id }
	mut store := app.store
	task := store.heartbeat_work_task(id, effective_worker, input.lease_seconds) or {
		return task_ledger_error_response(mut ctx, err.msg())
	}
	return ctx.json(task)
}

@['/v1/tasks/:id/block'; post]
pub fn (app &App) block_work_task_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 8_192 {
		return json_request_error(mut ctx, 'Block payload exceeds size limit')
	}
	input := if ctx.req.data.trim_space().len > 0 {
		json2.decode[WorkTaskBlockInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected a valid JSON block object')
		}
	} else {
		WorkTaskBlockInput{}
	}
	mut store := app.store
	task := store.block_work_task(id, input.reason) or {
		return task_ledger_error_response(mut ctx, err.msg())
	}
	return ctx.json(task)
}

@['/v1/tasks/:id/done'; post]
pub fn (app &App) complete_work_task_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Done payload exceeds size limit')
	}
	input := if ctx.req.data.trim_space().len > 0 {
		json2.decode[WorkTaskDoneInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected a valid JSON done object')
		}
	} else {
		WorkTaskDoneInput{}
	}
	effective_worker := if ctx.worker_id.len > 0 { ctx.worker_id } else { input.worker_id }
	mut store := app.store
	task := store.complete_work_task(id, effective_worker) or {
		return task_ledger_error_response(mut ctx, err.msg())
	}
	return ctx.json(task)
}
