module main

import db.sqlite
import json2
import os
import time
import uuid

// Durable interactive approvals for installed-CLI tool calls (#691).
// When a CLI turn runs in interactive mode, each can_use_tool request
// becomes a pending row here; the turn polls until a client (TUI via
// the HTTP API) approves or denies it, or the approval deadline expires
// it. Nothing is ever auto-approved: expiry and absence of a decider
// both mean deny (fail closed).

pub struct CliToolApproval {
pub:
	id         string
	session_id string
	request_id string
	tool_name  string
	input_json string
	status     string // pending|approved|denied|expired
	created_at string
	updated_at string
}

pub struct ToolApprovalRule {
pub:
	id         string
	scope_kind string @[json: 'scope_kind']
	scope_id   string @[json: 'scope_id']
	tool_name  string @[json: 'tool_name']
	created_at string @[json: 'created_at']
}

pub struct CliApprovalRespondInput {
pub:
	decision  string
	scope     string @[omitempty]
	tool_name string @[json: 'tool_name'; omitempty]
}

pub struct CliApprovalRespondResponse {
pub:
	ok       bool
	approval CliToolApproval
	rule     ?ToolApprovalRule @[omitempty]
}

pub struct ToolApprovalRulesResponse {
pub:
	ok    bool
	rules []ToolApprovalRule
}

fn (mut store Store) ensure_approval_rules_tables_unlocked() ! {
	store.db.exec("CREATE TABLE IF NOT EXISTS tool_approval_rules (
		id TEXT PRIMARY KEY NOT NULL,
		scope_kind TEXT NOT NULL CHECK (scope_kind IN ('session', 'project')),
		scope_id TEXT NOT NULL,
		tool_name TEXT NOT NULL,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE(scope_kind, scope_id, tool_name)
	)")!
	store.db.exec('CREATE INDEX IF NOT EXISTS tool_approval_rules_scope_idx ON tool_approval_rules (scope_kind, scope_id, tool_name)')!
}

fn tool_approval_rule_from_row(row sqlite.Row) ToolApprovalRule {
	return ToolApprovalRule{
		id:         row.val(0)
		scope_kind: row.val(1)
		scope_id:   row.val(2)
		tool_name:  row.val(3)
		created_at: row.val(4)
	}
}

fn (mut store Store) resolve_approval_project_scope_id_unlocked(session_dir string) string {
	trimmed := session_dir.trim_space()
	if trimmed.len == 0 {
		return ''
	}
	canon := if os.is_dir(trimmed) { os.real_path(trimmed) } else { trimmed }
	rows := store.db.exec_param_many('SELECT id FROM projects WHERE target = ? OR target = ? ORDER BY updated_at DESC LIMIT 1',
		[canon, trimmed]) or { []sqlite.Row{} }
	if rows.len > 0 {
		return rows[0].val(0)
	}
	return canon
}

fn (mut store Store) is_tool_approved_by_rule_unlocked(session_id string, session_dir string,
	permission_mode string, tool_name string) bool {
	if permission_mode == 'bypass' {
		return false
	}
	clean_tool := tool_name.trim_space()
	if clean_tool.len == 0 || clean_tool == '*' {
		return false
	}
	store.ensure_approval_rules_tables_unlocked() or { return false }
	s_rows := store.db.exec_param_many("SELECT id FROM tool_approval_rules WHERE scope_kind = 'session' AND scope_id = ? AND tool_name = ? LIMIT 1",
		[session_id, clean_tool]) or { []sqlite.Row{} }
	if s_rows.len == 1 {
		return true
	}
	proj_scope := store.resolve_approval_project_scope_id_unlocked(session_dir)
	if proj_scope.len > 0 {
		p_rows := store.db.exec_param_many("SELECT id FROM tool_approval_rules WHERE scope_kind = 'project' AND scope_id = ? AND tool_name = ? LIMIT 1",
			[proj_scope, clean_tool]) or { []sqlite.Row{} }
		if p_rows.len == 1 {
			return true
		}
	}
	return false
}

fn cli_tool_approval_from_row(row sqlite.Row) CliToolApproval {
	return CliToolApproval{
		id:         row.val(0)
		session_id: row.val(1)
		request_id: row.val(2)
		tool_name:  row.val(3)
		input_json: row.val(4)
		status:     row.val(5)
		created_at: row.val(6)
		updated_at: row.val(7)
	}
}

const cli_tool_approval_columns = 'id, session_id, request_id, tool_name, input_json, status, created_at, updated_at'

fn (mut store Store) create_cli_tool_approval(session_id string, request_id string,
	tool_name string, input_json string) !CliToolApproval {
	session := store.get_session(session_id) or {
		return error('session not found')
	}
	id := uuid.new_v4().str()
	store.mu.lock()
	auto_approved := store.is_tool_approved_by_rule_unlocked(session_id, session.directory,
		session.permission_mode, tool_name)
	initial_status := if auto_approved { 'approved' } else { 'pending' }
	store.db.begin() or {
		store.mu.unlock()
		return error('unable to begin CLI tool approval transaction')
	}
	_ = store.db.exec_param_many('INSERT INTO cli_tool_approvals (${cli_tool_approval_columns}) VALUES (?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP, CURRENT_TIMESTAMP)',
		[id, session_id, request_id, tool_name, input_json, initial_status]) or {
		store.db.rollback() or {}
		store.mu.unlock()
		return error('unable to record CLI tool approval')
	}
	if !auto_approved {
		_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
			'session.needs_you',
			session_id,
			json2.encode[EventData](EventData{
				operation_id: id
				status:       'pending'
				outcome:      'cli_tool_approval'
			}),
		]) or {
			store.db.rollback() or {}
			store.mu.unlock()
			return error('unable to record CLI tool approval attention event')
		}
	}
	store.db.commit() or {
		store.db.rollback() or {}
		store.mu.unlock()
		return error('unable to commit CLI tool approval')
	}
	approval := store.get_cli_tool_approval_unlocked(id) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	if !auto_approved {
		store.notify_events_published()
	}
	return approval
}

fn (mut store Store) get_cli_tool_approval(id string) !CliToolApproval {
	store.mu.lock()
	defer { store.mu.unlock() }
	return store.get_cli_tool_approval_unlocked(id)
}

fn (mut store Store) get_cli_tool_approval_unlocked(id string) !CliToolApproval {
	rows := store.db.exec_param_many('SELECT ${cli_tool_approval_columns} FROM cli_tool_approvals WHERE id = ?',
		[id]) or { return error('unable to read CLI tool approval') }
	if rows.len == 0 {
		return error('CLI tool approval not found')
	}
	return cli_tool_approval_from_row(rows[0])
}

fn (mut store Store) list_pending_cli_tool_approvals(session_id string) ![]CliToolApproval {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many('SELECT ${cli_tool_approval_columns} FROM cli_tool_approvals WHERE session_id = ? AND status = ? ORDER BY created_at ASC',
		[session_id, 'pending']) or {
		return error('unable to list CLI tool approvals')
	}
	mut approvals := []CliToolApproval{cap: rows.len}
	for row in rows {
		approvals << cli_tool_approval_from_row(row)
	}
	return approvals
}

// decide_cli_tool_approval records an explicit human decision. Only a
// pending approval can be decided; deciding twice is an error so a
// stale client can never flip a settled approval.
fn (mut store Store) decide_cli_tool_approval(session_id string, id string,
	approved bool) !CliToolApproval {
	store.mu.lock()
	defer { store.mu.unlock() }
	current := store.get_cli_tool_approval_unlocked(id) or {
		return error('CLI tool approval not found')
	}
	if current.session_id != session_id {
		return error('CLI tool approval not found')
	}
	if current.status != 'pending' {
		return error('CLI tool approval is already ${current.status}')
	}
	status := if approved { 'approved' } else { 'denied' }
	_ = store.db.exec_param_many('UPDATE cli_tool_approvals SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?',
		[status, id, 'pending']) or {
		return error('unable to decide CLI tool approval')
	}
	if store.db.get_affected_rows_count() != 1 {
		return error('CLI tool approval is already decided')
	}
	return store.get_cli_tool_approval_unlocked(id)!
}

fn (mut store Store) expire_cli_tool_approval(id string) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('UPDATE cli_tool_approvals SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?',
		['expired', id, 'pending']) or {
		return error('unable to expire CLI tool approval')
	}
	return
}

// expire_pending_cli_tool_approvals settles every still-pending approval of a
// session as expired. Called when a turn ends (cancel, deadline, error) so no
// approval outlives the CLI process it belonged to.
fn (mut store Store) expire_pending_cli_tool_approvals(session_id string) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('UPDATE cli_tool_approvals SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND status = ?',
		['expired', session_id, 'pending']) or {
		return error('unable to expire pending CLI tool approvals')
	}
}

pub fn (mut store Store) respond_cli_tool_approval(session_id string, approval_id string,
	raw_decision string, raw_scope string, raw_tool_name string) !(CliToolApproval, ?ToolApprovalRule) {
	dec := raw_decision.trim_space().to_lower()
	approved := match dec {
		'approve', 'allow' { true }
		'reject', 'deny' { false }
		else { return error('decision must be approve or reject') }
	}
	scope := if raw_scope.trim_space().len > 0 {
		raw_scope.trim_space().to_lower()
	} else {
		'once'
	}
	if scope !in ['once', 'session', 'project'] {
		return error('scope must be once, session, or project')
	}
	session := store.get_session(session_id) or { return error('session not found') }
	if approved && scope in ['session', 'project'] && session.permission_mode == 'bypass' {
		return error('scoped approval rules cannot widen bypass permission mode')
	}
	approval := store.decide_cli_tool_approval(session_id, approval_id, approved)!
	if !approved || scope == 'once' {
		return approval, ?ToolApprovalRule(none)
	}
	tool_name := if raw_tool_name.trim_space().len > 0 {
		raw_tool_name.trim_space()
	} else {
		approval.tool_name.trim_space()
	}
	if tool_name.len == 0 || tool_name == '*' || tool_name.len > 128 || tool_name.contains('\0') {
		return error('tool_name is invalid for scoped approval rule')
	}
	scope_id := if scope == 'session' {
		session_id
	} else {
		store.mu.lock()
		pid := store.resolve_approval_project_scope_id_unlocked(session.directory)
		store.mu.unlock()
		if pid.len == 0 {
			return error('unable to resolve project scope for approval rule')
		}
		pid
	}
	rule_id := uuid.new_v4().str()
	now := time.utc().format_rfc3339()
	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_approval_rules_tables_unlocked()!
	_ = store.db.exec_param_many('INSERT OR IGNORE INTO tool_approval_rules (id, scope_kind, scope_id, tool_name, created_at) VALUES (?, ?, ?, ?, ?)',
		[rule_id, scope, scope_id, tool_name, now])!
	rows := store.db.exec_param_many('SELECT id, scope_kind, scope_id, tool_name, created_at FROM tool_approval_rules WHERE scope_kind = ? AND scope_id = ? AND tool_name = ? LIMIT 1',
		[scope, scope_id, tool_name])!
	if rows.len != 1 {
		return error('unable to load persisted tool approval rule')
	}
	return approval, ?ToolApprovalRule(tool_approval_rule_from_row(rows[0]))
}

pub fn (mut store Store) list_tool_approval_rules(session_id string) ![]ToolApprovalRule {
	session := store.get_session(session_id) or { return error('session not found') }
	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_approval_rules_tables_unlocked()!
	proj_scope := store.resolve_approval_project_scope_id_unlocked(session.directory)
	rows := if proj_scope.len > 0 {
		store.db.exec_param_many("SELECT id, scope_kind, scope_id, tool_name, created_at FROM tool_approval_rules WHERE (scope_kind = 'session' AND scope_id = ?) OR (scope_kind = 'project' AND scope_id = ?) ORDER BY created_at ASC, id ASC",
			[session_id, proj_scope])!
	} else {
		store.db.exec_param("SELECT id, scope_kind, scope_id, tool_name, created_at FROM tool_approval_rules WHERE scope_kind = 'session' AND scope_id = ? ORDER BY created_at ASC, id ASC",
			session_id)!
	}
	mut out := []ToolApprovalRule{cap: rows.len}
	for row in rows {
		out << tool_approval_rule_from_row(row)
	}
	return out
}

pub fn (mut store Store) delete_tool_approval_rule(rule_id string) !bool {
	clean_id := rule_id.trim_space()
	if clean_id.len == 0 {
		return error('rule_id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	store.ensure_approval_rules_tables_unlocked()!
	_ = store.db.exec_param('DELETE FROM tool_approval_rules WHERE id = ?', clean_id)!
	return store.db.get_affected_rows_count() > 0
}
