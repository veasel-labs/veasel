module main

import db.sqlite
import json2
import time
import uuid

pub const valid_budget_scope_kinds = ['global', 'project', 'preset', 'session']
pub const valid_breaker_actions = ['escalate_ask', 'pause', 'abort']

pub struct BudgetPolicy {
pub:
	id                       string
	scope_kind               string @[json: 'scope_kind']
	scope_id                 string @[json: 'scope_id']
	max_tokens               i64    @[json: 'max_tokens']
	max_usd_cents            i64    @[json: 'max_usd_cents']
	max_consecutive_errors   int    @[json: 'max_consecutive_errors']
	max_identical_tool_calls int    @[json: 'max_identical_tool_calls']
	action_on_trip           string @[json: 'action_on_trip']
	enabled                  bool
	updated_at               string @[json: 'updated_at']
}

pub struct BudgetPolicyInput {
pub:
	id                       string @[omitempty]
	scope_kind               string @[json: 'scope_kind']
	scope_id                 string @[json: 'scope_id'; omitempty]
	max_tokens               i64    @[json: 'max_tokens'; omitempty]
	max_usd_cents            i64    @[json: 'max_usd_cents'; omitempty]
	max_consecutive_errors   int    @[json: 'max_consecutive_errors'; omitempty]
	max_identical_tool_calls int    @[json: 'max_identical_tool_calls'; omitempty]
	action_on_trip           string @[json: 'action_on_trip'; omitempty]
	enabled                  ?bool  @[omitempty]
}

pub struct BudgetPolicyDeleteInput {
pub:
	id string
}

pub struct CircuitBreakerEvent {
pub:
	id           string
	session_id   string @[json: 'session_id']
	project_id   string @[json: 'project_id']
	preset_id    string @[json: 'preset_id']
	reason       string
	detail       string
	action_taken string @[json: 'action_taken']
	resolved     bool
	created_at   string @[json: 'created_at']
}

pub struct CircuitBreakerState {
pub:
	session_id           string @[json: 'session_id']
	project_id           string @[json: 'project_id']
	preset_id            string @[json: 'preset_id']
	tokens_used          i64    @[json: 'tokens_used']
	usd_cents_used       i64    @[json: 'usd_cents_used']
	consecutive_errors   int    @[json: 'consecutive_errors']
	identical_tool_calls int    @[json: 'identical_tool_calls']
	last_tool_signature  string @[json: 'last_tool_signature']
}

pub struct CircuitBreakerDecision {
pub:
	tripped   bool
	reason    string
	detail    string
	action    string
	policy_id string @[json: 'policy_id']
}

pub struct GovernanceBudgetsResponse {
pub:
	ok       bool
	policies []BudgetPolicy
}

pub struct GovernanceBudgetResponse {
pub:
	ok     bool
	policy BudgetPolicy
}

pub struct GovernanceBudgetDeleteResponse {
pub:
	ok      bool
	deleted bool
	id      string
}

pub struct GovernanceBreakersResponse {
pub:
	ok     bool
	events []CircuitBreakerEvent
}

pub struct GovernanceBreakerEventResponse {
pub:
	ok    bool
	event CircuitBreakerEvent
}

fn normalize_budget_scope_kind(raw string) !string {
	kind := raw.trim_space().to_lower()
	if kind !in valid_budget_scope_kinds {
		return error('scope_kind must be one of global, project, preset, session')
	}
	return kind
}

fn normalize_breaker_action(raw string) !string {
	trimmed := raw.trim_space().to_lower()
	if trimmed.len == 0 {
		return 'escalate_ask'
	}
	if trimmed !in valid_breaker_actions {
		return error('action_on_trip must be one of escalate_ask, pause, abort')
	}
	return trimmed
}

fn breaker_action_severity(action string) int {
	return match action {
		'abort' { 3 }
		'pause' { 2 }
		'escalate_ask' { 1 }
		else { 0 }
	}
}

fn validate_budget_policy_input(input BudgetPolicyInput) !BudgetPolicy {
	scope_kind := normalize_budget_scope_kind(input.scope_kind)!
	mut scope_id := input.scope_id.trim_space()
	if scope_kind == 'global' {
		scope_id = ''
	} else if scope_id.len == 0 {
		return error('scope_id is required for ${scope_kind} budget policy')
	}
	if input.max_tokens < 0 {
		return error('max_tokens must be >= 0')
	}
	if input.max_usd_cents < 0 {
		return error('max_usd_cents must be >= 0')
	}
	if input.max_consecutive_errors < 0 {
		return error('max_consecutive_errors must be >= 0')
	}
	if input.max_identical_tool_calls < 0 {
		return error('max_identical_tool_calls must be >= 0')
	}
	action := normalize_breaker_action(input.action_on_trip)!
	enabled := input.enabled or { true }
	return BudgetPolicy{
		id:                       input.id.trim_space()
		scope_kind:               scope_kind
		scope_id:                 scope_id
		max_tokens:               input.max_tokens
		max_usd_cents:            input.max_usd_cents
		max_consecutive_errors:   input.max_consecutive_errors
		max_identical_tool_calls: input.max_identical_tool_calls
		action_on_trip:           action
		enabled:                  enabled
		updated_at:               time.utc().format_rfc3339()
	}
}

fn validate_policy_narrowing(child BudgetPolicy, parent BudgetPolicy) ! {
	if !child.enabled || !parent.enabled {
		return
	}
	if parent.max_tokens > 0 && child.max_tokens > parent.max_tokens {
		return error('${child.scope_kind} max_tokens (${child.max_tokens}) cannot exceed ${parent.scope_kind} ceiling (${parent.max_tokens})')
	}
	if parent.max_usd_cents > 0 && child.max_usd_cents > parent.max_usd_cents {
		return error('${child.scope_kind} max_usd_cents (${child.max_usd_cents}) cannot exceed ${parent.scope_kind} ceiling (${parent.max_usd_cents})')
	}
	if parent.max_consecutive_errors > 0
		&& child.max_consecutive_errors > parent.max_consecutive_errors {
		return error('${child.scope_kind} max_consecutive_errors (${child.max_consecutive_errors}) cannot exceed ${parent.scope_kind} ceiling (${parent.max_consecutive_errors})')
	}
	if parent.max_identical_tool_calls > 0
		&& child.max_identical_tool_calls > parent.max_identical_tool_calls {
		return error('${child.scope_kind} max_identical_tool_calls (${child.max_identical_tool_calls}) cannot exceed ${parent.scope_kind} ceiling (${parent.max_identical_tool_calls})')
	}
}

fn narrow_positive_i64(current i64, candidate i64) i64 {
	if candidate <= 0 {
		return current
	}
	if current <= 0 || candidate < current {
		return candidate
	}
	return current
}

fn narrow_positive_int(current int, candidate int) int {
	if candidate <= 0 {
		return current
	}
	if current <= 0 || candidate < current {
		return candidate
	}
	return current
}

// resolve_effective_budget_policy narrows a list of hierarchical budget
// policies so child scopes can tighten ceilings but never widen them.
pub fn resolve_effective_budget_policy(policies []BudgetPolicy) BudgetPolicy {
	mut any_enabled := false
	mut effective_id := ''
	mut scope_kind := 'global'
	mut scope_id := ''
	mut max_tokens := i64(0)
	mut max_usd_cents := i64(0)
	mut max_consecutive_errors := 0
	mut max_identical_tool_calls := 0
	mut action_on_trip := 'escalate_ask'
	mut max_severity := 0
	mut updated_at := ''

	for policy in policies {
		if !policy.enabled {
			continue
		}
		any_enabled = true
		effective_id = policy.id
		scope_kind = policy.scope_kind
		scope_id = policy.scope_id
		max_tokens = narrow_positive_i64(max_tokens, policy.max_tokens)
		max_usd_cents = narrow_positive_i64(max_usd_cents, policy.max_usd_cents)
		max_consecutive_errors = narrow_positive_int(max_consecutive_errors,
			policy.max_consecutive_errors)
		max_identical_tool_calls = narrow_positive_int(max_identical_tool_calls,
			policy.max_identical_tool_calls)
		sev := breaker_action_severity(policy.action_on_trip)
		if sev > max_severity {
			max_severity = sev
			action_on_trip = policy.action_on_trip
		}
		if policy.updated_at > updated_at {
			updated_at = policy.updated_at
		}
	}
	if !any_enabled {
		return BudgetPolicy{
			scope_kind:     'global'
			action_on_trip: 'escalate_ask'
			enabled:        false
		}
	}
	return BudgetPolicy{
		id:                       effective_id
		scope_kind:               scope_kind
		scope_id:                 scope_id
		max_tokens:               max_tokens
		max_usd_cents:            max_usd_cents
		max_consecutive_errors:   max_consecutive_errors
		max_identical_tool_calls: max_identical_tool_calls
		action_on_trip:           action_on_trip
		enabled:                  true
		updated_at:               updated_at
	}
}

// evaluate_circuit_breaker is a pure evaluator that checks runtime counters
// against a BudgetPolicy and trips on:
//   (a) token budget exceeded (tokens_used > max_tokens)
//   (b) USD budget exceeded (usd_cents_used > max_usd_cents)
//   (c) consecutive tool errors >= max_consecutive_errors
//   (d) identical repeated tool calls >= max_identical_tool_calls
pub fn evaluate_circuit_breaker(state CircuitBreakerState, policy BudgetPolicy) CircuitBreakerDecision {
	if !policy.enabled {
		return CircuitBreakerDecision{}
	}
	action := normalize_breaker_action(policy.action_on_trip) or { 'escalate_ask' }
	if policy.max_tokens > 0 && state.tokens_used > policy.max_tokens {
		return CircuitBreakerDecision{
			tripped:   true
			reason:    'token_budget_exceeded'
			detail:    'Token budget exceeded: used ${state.tokens_used} tokens (limit ${policy.max_tokens})'
			action:    action
			policy_id: policy.id
		}
	}
	if policy.max_usd_cents > 0 && state.usd_cents_used > policy.max_usd_cents {
		return CircuitBreakerDecision{
			tripped:   true
			reason:    'usd_budget_exceeded'
			detail:    'USD budget exceeded: spent ${state.usd_cents_used} cents (limit ${policy.max_usd_cents} cents)'
			action:    action
			policy_id: policy.id
		}
	}
	if policy.max_consecutive_errors > 0 && state.consecutive_errors >= policy.max_consecutive_errors {
		return CircuitBreakerDecision{
			tripped:   true
			reason:    'consecutive_error_storm'
			detail:    'Consecutive tool error storm: ${state.consecutive_errors} consecutive errors (limit ${policy.max_consecutive_errors})'
			action:    action
			policy_id: policy.id
		}
	}
	if policy.max_identical_tool_calls > 0
		&& state.identical_tool_calls >= policy.max_identical_tool_calls {
		sig := if state.last_tool_signature.len > 0 {
			' on ${state.last_tool_signature}'
		} else {
			''
		}
		return CircuitBreakerDecision{
			tripped:   true
			reason:    'identical_tool_call_loop'
			detail:    'Identical tool call loop detected${sig}: ${state.identical_tool_calls} repeated calls (limit ${policy.max_identical_tool_calls})'
			action:    action
			policy_id: policy.id
		}
	}
	return CircuitBreakerDecision{}
}

fn ensure_governance_breaker_tables_locked(mut db sqlite.DB) ! {
	db.exec("CREATE TABLE IF NOT EXISTS budget_policies (
		id TEXT PRIMARY KEY,
		scope_kind TEXT NOT NULL CHECK (scope_kind IN ('global', 'project', 'preset', 'session')),
		scope_id TEXT NOT NULL DEFAULT '',
		max_tokens INTEGER NOT NULL DEFAULT 0,
		max_usd_cents INTEGER NOT NULL DEFAULT 0,
		max_consecutive_errors INTEGER NOT NULL DEFAULT 0,
		max_identical_tool_calls INTEGER NOT NULL DEFAULT 0,
		action_on_trip TEXT NOT NULL DEFAULT 'escalate_ask' CHECK (action_on_trip IN ('escalate_ask', 'pause', 'abort')),
		enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE (scope_kind, scope_id)
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS budget_policies_scope ON budget_policies (scope_kind, scope_id)')!
	db.exec("CREATE TABLE IF NOT EXISTS circuit_breaker_events (
		id TEXT PRIMARY KEY,
		session_id TEXT NOT NULL DEFAULT '',
		project_id TEXT NOT NULL DEFAULT '',
		preset_id TEXT NOT NULL DEFAULT '',
		reason TEXT NOT NULL,
		detail TEXT NOT NULL DEFAULT '',
		action_taken TEXT NOT NULL CHECK (action_taken IN ('escalate_ask', 'pause', 'abort')),
		resolved INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS circuit_breaker_events_session ON circuit_breaker_events (session_id, resolved, created_at DESC)')!
}

fn budget_policy_from_row(row sqlite.Row) BudgetPolicy {
	return BudgetPolicy{
		id:                       row.val(0)
		scope_kind:               row.val(1)
		scope_id:                 row.val(2)
		max_tokens:               row.val(3).i64()
		max_usd_cents:            row.val(4).i64()
		max_consecutive_errors:   row.val(5).int()
		max_identical_tool_calls: row.val(6).int()
		action_on_trip:           row.val(7)
		enabled:                  row.val(8).int() == 1
		updated_at:               row.val(9)
	}
}

fn circuit_breaker_event_from_row(row sqlite.Row) CircuitBreakerEvent {
	return CircuitBreakerEvent{
		id:           row.val(0)
		session_id:   row.val(1)
		project_id:   row.val(2)
		preset_id:    row.val(3)
		reason:       row.val(4)
		detail:       row.val(5)
		action_taken: row.val(6)
		resolved:     row.val(7).int() == 1
		created_at:   row.val(8)
	}
}

const budget_policy_columns = 'id, scope_kind, scope_id, max_tokens, max_usd_cents, max_consecutive_errors, max_identical_tool_calls, action_on_trip, enabled, updated_at'
const circuit_breaker_event_columns = 'id, session_id, project_id, preset_id, reason, detail, action_taken, resolved, created_at'

fn (mut store Store) list_budget_policies(scope_kind string, scope_id string) ![]BudgetPolicy {
	sk := scope_kind.trim_space().to_lower()
	si := scope_id.trim_space()
	if sk.len > 0 && sk !in valid_budget_scope_kinds {
		return error('scope_kind must be one of global, project, preset, session')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	ensure_governance_breaker_tables_locked(mut store.db)!
	mut rows := []sqlite.Row{}
	if sk.len > 0 && si.len > 0 {
		rows = store.db.exec_param_many('SELECT ${budget_policy_columns} FROM budget_policies WHERE scope_kind = ? AND scope_id = ? ORDER BY scope_kind, scope_id, id', [
			sk,
			si,
		])!
	} else if sk.len > 0 {
		rows = store.db.exec_param_many('SELECT ${budget_policy_columns} FROM budget_policies WHERE scope_kind = ? ORDER BY scope_kind, scope_id, id', [
			sk,
		])!
	} else {
		rows = store.db.exec("SELECT ${budget_policy_columns} FROM budget_policies ORDER BY CASE scope_kind WHEN 'global' THEN 0 WHEN 'project' THEN 1 WHEN 'preset' THEN 2 ELSE 3 END, scope_id, id")!
	}
	mut policies := []BudgetPolicy{cap: rows.len}
	for row in rows {
		policies << budget_policy_from_row(row)
	}
	return policies
}

fn (mut store Store) get_budget_policy(id string) !BudgetPolicy {
	trimmed := id.trim_space()
	if trimmed.len == 0 {
		return error('budget policy id is required')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	ensure_governance_breaker_tables_locked(mut store.db)!
	rows := store.db.exec_param_many('SELECT ${budget_policy_columns} FROM budget_policies WHERE id = ?', [
		trimmed,
	])!
	if rows.len == 0 {
		return error('budget policy not found')
	}
	return budget_policy_from_row(rows[0])
}

fn (mut store Store) check_global_narrowing_locked(policy BudgetPolicy) ! {
	if policy.scope_kind == 'global' || !policy.enabled {
		return
	}
	rows := store.db.exec_param_many('SELECT ${budget_policy_columns} FROM budget_policies WHERE scope_kind = ? AND enabled = 1 LIMIT 1', [
		'global',
	])!
	if rows.len > 0 {
		global_policy := budget_policy_from_row(rows[0])
		validate_policy_narrowing(policy, global_policy)!
	}
}

fn (mut store Store) create_budget_policy(input BudgetPolicyInput) !BudgetPolicy {
	validated := validate_budget_policy_input(input)!
	id := if validated.id.len > 0 { validated.id } else { uuid.new_v4().str() }
	policy := BudgetPolicy{
		...validated
		id: id
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	ensure_governance_breaker_tables_locked(mut store.db)!
	existing := store.db.exec_param_many('SELECT id FROM budget_policies WHERE scope_kind = ? AND scope_id = ?', [
		policy.scope_kind,
		policy.scope_id,
	])!
	if existing.len > 0 {
		return error('budget policy already exists for ${policy.scope_kind}:${policy.scope_id}')
	}
	store.check_global_narrowing_locked(policy)!
	_ = store.db.exec_param_many('INSERT INTO budget_policies (id, scope_kind, scope_id, max_tokens, max_usd_cents, max_consecutive_errors, max_identical_tool_calls, action_on_trip, enabled, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
		policy.id,
		policy.scope_kind,
		policy.scope_id,
		policy.max_tokens.str(),
		policy.max_usd_cents.str(),
		policy.max_consecutive_errors.str(),
		policy.max_identical_tool_calls.str(),
		policy.action_on_trip,
		if policy.enabled { '1' } else { '0' },
		policy.updated_at,
	])!
	return policy
}

fn (mut store Store) update_budget_policy(input BudgetPolicyInput) !BudgetPolicy {
	validated := validate_budget_policy_input(input)!
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	ensure_governance_breaker_tables_locked(mut store.db)!
	mut target_id := validated.id
	if target_id.len > 0 {
		rows := store.db.exec_param_many('SELECT id FROM budget_policies WHERE id = ?', [
			target_id,
		])!
		if rows.len == 0 {
			return error('budget policy not found')
		}
	} else {
		rows := store.db.exec_param_many('SELECT id FROM budget_policies WHERE scope_kind = ? AND scope_id = ?', [
			validated.scope_kind,
			validated.scope_id,
		])!
		if rows.len == 0 {
			return error('budget policy not found')
		}
		target_id = rows[0].val(0)
	}
	policy := BudgetPolicy{
		...validated
		id: target_id
	}
	store.check_global_narrowing_locked(policy)!
	_ = store.db.exec_param_many('UPDATE budget_policies SET scope_kind = ?, scope_id = ?, max_tokens = ?, max_usd_cents = ?, max_consecutive_errors = ?, max_identical_tool_calls = ?, action_on_trip = ?, enabled = ?, updated_at = ? WHERE id = ?', [
		policy.scope_kind,
		policy.scope_id,
		policy.max_tokens.str(),
		policy.max_usd_cents.str(),
		policy.max_consecutive_errors.str(),
		policy.max_identical_tool_calls.str(),
		policy.action_on_trip,
		if policy.enabled { '1' } else { '0' },
		policy.updated_at,
		policy.id,
	])!
	return policy
}

fn (mut store Store) delete_budget_policy(id string) !bool {
	trimmed := id.trim_space()
	if trimmed.len == 0 {
		return error('budget policy id is required')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	ensure_governance_breaker_tables_locked(mut store.db)!
	existing := store.db.exec_param_many('SELECT id FROM budget_policies WHERE id = ?', [
		trimmed,
	])!
	if existing.len == 0 {
		return false
	}
	_ = store.db.exec_param_many('DELETE FROM budget_policies WHERE id = ?', [trimmed])!
	return true
}

fn (mut store Store) effective_budget_policy(project_id string, preset_id string, session_id string) !BudgetPolicy {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	ensure_governance_breaker_tables_locked(mut store.db)!
	mut matched := []BudgetPolicy{}
	global_rows := store.db.exec_param_many('SELECT ${budget_policy_columns} FROM budget_policies WHERE scope_kind = ? AND enabled = 1', [
		'global',
	])!
	for row in global_rows {
		matched << budget_policy_from_row(row)
	}
	if project_id.trim_space().len > 0 {
		rows := store.db.exec_param_many('SELECT ${budget_policy_columns} FROM budget_policies WHERE scope_kind = ? AND scope_id = ? AND enabled = 1', [
			'project',
			project_id.trim_space(),
		])!
		for row in rows {
			matched << budget_policy_from_row(row)
		}
	}
	if preset_id.trim_space().len > 0 {
		rows := store.db.exec_param_many('SELECT ${budget_policy_columns} FROM budget_policies WHERE scope_kind = ? AND scope_id = ? AND enabled = 1', [
			'preset',
			preset_id.trim_space(),
		])!
		for row in rows {
			matched << budget_policy_from_row(row)
		}
	}
	if session_id.trim_space().len > 0 {
		rows := store.db.exec_param_many('SELECT ${budget_policy_columns} FROM budget_policies WHERE scope_kind = ? AND scope_id = ? AND enabled = 1', [
			'session',
			session_id.trim_space(),
		])!
		for row in rows {
			matched << budget_policy_from_row(row)
		}
	}
	return resolve_effective_budget_policy(matched)
}

fn (mut store Store) record_circuit_breaker_event(event CircuitBreakerEvent) !CircuitBreakerEvent {
	reason := event.reason.trim_space()
	if reason.len == 0 {
		return error('circuit breaker reason is required')
	}
	action_taken := normalize_breaker_action(event.action_taken)!
	saved := CircuitBreakerEvent{
		id:           if event.id.trim_space().len > 0 {
			event.id.trim_space()
		} else {
			uuid.new_v4().str()
		}
		session_id:   event.session_id.trim_space()
		project_id:   event.project_id.trim_space()
		preset_id:    event.preset_id.trim_space()
		reason:       reason
		detail:       event.detail.trim_space()
		action_taken: action_taken
		resolved:     event.resolved
		created_at:   if event.created_at.trim_space().len > 0 {
			event.created_at.trim_space()
		} else {
			time.utc().format_rfc3339()
		}
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	ensure_governance_breaker_tables_locked(mut store.db)!
	_ = store.db.exec_param_many('INSERT INTO circuit_breaker_events (id, session_id, project_id, preset_id, reason, detail, action_taken, resolved, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)', [
		saved.id,
		saved.session_id,
		saved.project_id,
		saved.preset_id,
		saved.reason,
		saved.detail,
		saved.action_taken,
		if saved.resolved { '1' } else { '0' },
		saved.created_at,
	])!
	return saved
}

fn (mut store Store) evaluate_and_record_circuit_breaker(state CircuitBreakerState) !(CircuitBreakerDecision, ?CircuitBreakerEvent) {
	policy := store.effective_budget_policy(state.project_id, state.preset_id, state.session_id)!
	decision := evaluate_circuit_breaker(state, policy)
	if !decision.tripped {
		return decision, none
	}
	event := store.record_circuit_breaker_event(CircuitBreakerEvent{
		session_id:   state.session_id
		project_id:   state.project_id
		preset_id:    state.preset_id
		reason:       decision.reason
		detail:       decision.detail
		action_taken: decision.action
		resolved:     false
	})!
	return decision, event
}

fn (mut store Store) list_circuit_breaker_events(session_id string, include_resolved bool) ![]CircuitBreakerEvent {
	sid := session_id.trim_space()
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	ensure_governance_breaker_tables_locked(mut store.db)!
	mut rows := []sqlite.Row{}
	if sid.len > 0 && include_resolved {
		rows = store.db.exec_param_many('SELECT ${circuit_breaker_event_columns} FROM circuit_breaker_events WHERE session_id = ? ORDER BY created_at DESC, id DESC', [
			sid,
		])!
	} else if sid.len > 0 {
		rows = store.db.exec_param_many('SELECT ${circuit_breaker_event_columns} FROM circuit_breaker_events WHERE session_id = ? AND resolved = 0 ORDER BY created_at DESC, id DESC', [
			sid,
		])!
	} else if include_resolved {
		rows = store.db.exec('SELECT ${circuit_breaker_event_columns} FROM circuit_breaker_events ORDER BY created_at DESC, id DESC')!
	} else {
		rows = store.db.exec('SELECT ${circuit_breaker_event_columns} FROM circuit_breaker_events WHERE resolved = 0 ORDER BY created_at DESC, id DESC')!
	}
	mut events := []CircuitBreakerEvent{cap: rows.len}
	for row in rows {
		events << circuit_breaker_event_from_row(row)
	}
	return events
}

fn (mut store Store) resolve_circuit_breaker_event(id string) !CircuitBreakerEvent {
	trimmed := id.trim_space()
	if trimmed.len == 0 {
		return error('circuit breaker event id is required')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	ensure_governance_breaker_tables_locked(mut store.db)!
	existing := store.db.exec_param_many('SELECT ${circuit_breaker_event_columns} FROM circuit_breaker_events WHERE id = ?', [
		trimmed,
	])!
	if existing.len == 0 {
		return error('circuit breaker event not found')
	}
	_ = store.db.exec_param_many('UPDATE circuit_breaker_events SET resolved = 1 WHERE id = ?', [
		trimmed,
	])!
	updated := store.db.exec_param_many('SELECT ${circuit_breaker_event_columns} FROM circuit_breaker_events WHERE id = ?', [
		trimmed,
	])!
	return circuit_breaker_event_from_row(updated[0])
}

fn decode_budget_policy_input(raw string) !BudgetPolicyInput {
	if raw.len > 32 * 1024 {
		return error('Budget policy request exceeds the size limit')
	}
	return json2.decode[BudgetPolicyInput](raw) or {
		return error('Expected a valid JSON budget policy payload')
	}
}
