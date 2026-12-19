module main

import db.sqlite
import json2
import math
import os
import time
import uuid

pub const valid_budget_scope_kinds = ['global', 'org', 'team', 'project', 'person', 'preset', 'session']
pub const valid_budget_window_kinds = ['cumulative', 'calendar_month_utc', 'rolling_24h']
pub const default_budget_warn_percent = 80
pub const valid_breaker_actions = ['escalate_ask', 'pause', 'abort']
pub const valid_breaker_event_actions = ['steer', 'escalate_ask', 'pause', 'abort']
pub const valid_breaker_escalation_states = ['healthy', 'steering', 'constrained', 'paused']

pub struct BudgetPolicy {
pub:
	id                        string
	scope_kind                string                               @[json: 'scope_kind']
	scope_id                  string                               @[json: 'scope_id']
	max_tokens                i64                                  @[json: 'max_tokens']
	max_usd_cents             i64                                  @[json: 'max_usd_cents']
	max_consecutive_errors    int                                  @[json: 'max_consecutive_errors']
	max_identical_tool_calls  int                                  @[json: 'max_identical_tool_calls']
	max_output_tokens_per_min i64                                  @[json: 'max_output_tokens_per_min']
	no_progress_minutes       int                                  @[json: 'no_progress_minutes']
	steer_first               bool                                 @[json: 'steer_first']
	window_kind               string = 'cumulative'                @[json: 'window_kind']
	warn_percent              int    = default_budget_warn_percent @[json: 'warn_percent']
	action_on_trip            string @[json: 'action_on_trip']
	enabled                   bool
	updated_at                string @[json: 'updated_at']
}

pub struct BudgetPolicyInput {
pub:
	id                        string @[omitempty]
	scope_kind                string @[json: 'scope_kind']
	scope_id                  string @[json: 'scope_id'; omitempty]
	max_tokens                i64    @[json: 'max_tokens'; omitempty]
	max_usd_cents             i64    @[json: 'max_usd_cents'; omitempty]
	max_consecutive_errors    int    @[json: 'max_consecutive_errors'; omitempty]
	max_identical_tool_calls  int    @[json: 'max_identical_tool_calls'; omitempty]
	max_output_tokens_per_min i64    @[json: 'max_output_tokens_per_min'; omitempty]
	no_progress_minutes       int    @[json: 'no_progress_minutes'; omitempty]
	steer_first               ?bool  @[json: 'steer_first'; omitempty]
	window_kind               string @[json: 'window_kind'; omitempty]
	warn_percent              ?int   @[json: 'warn_percent'; omitempty]
	action_on_trip            string @[json: 'action_on_trip'; omitempty]
	enabled                   ?bool  @[omitempty]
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
	session_id            string             @[json: 'session_id']
	org_id                string             @[json: 'org_id']
	team_id               string             @[json: 'team_id']
	project_id            string             @[json: 'project_id']
	person_id             string             @[json: 'person_id']
	preset_id             string             @[json: 'preset_id']
	tokens_used           i64                @[json: 'tokens_used']
	usd_cents_used        i64                @[json: 'usd_cents_used']
	consecutive_errors    int                @[json: 'consecutive_errors']
	identical_tool_calls  int                @[json: 'identical_tool_calls']
	last_tool_signature   string             @[json: 'last_tool_signature']
	output_tokens_per_min i64                @[json: 'output_tokens_per_min']
	output_tokens_delta   i64                @[json: 'output_tokens_delta']
	elapsed_seconds       f64                @[json: 'elapsed_seconds']
	last_work_at_unix     i64                @[json: 'last_work_at_unix']
	now_unix              i64                @[json: 'now_unix']
	escalation_state      string = 'healthy' @[json: 'escalation_state']
	productive_progress   bool               @[json: 'productive_progress']
}

pub struct CircuitBreakerDecision {
pub:
	tripped           bool
	reason            string
	detail            string
	action            string
	policy_id         string             @[json: 'policy_id']
	escalation_state  string = 'healthy' @[json: 'escalation_state']
	previous_state    string = 'healthy' @[json: 'previous_state']
	steer_message     string             @[json: 'steer_message'; omitempty]
	de_escalated      bool               @[json: 'de_escalated'; omitempty]
	soft_alert        bool               @[json: 'soft_alert'; omitempty]
	soft_alert_reason string             @[json: 'soft_alert_reason'; omitempty]
	soft_alert_detail string             @[json: 'soft_alert_detail'; omitempty]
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
		return error('scope_kind must be one of global, org, team, project, person, preset, session')
	}
	return kind
}

fn normalize_budget_window_kind(raw string) !string {
	kind := raw.trim_space().to_lower()
	if kind.len == 0 {
		return 'cumulative'
	}
	if kind !in valid_budget_window_kinds {
		return error('window_kind must be one of cumulative, calendar_month_utc, rolling_24h')
	}
	return kind
}

fn window_kind_tightness(raw string) int {
	return match raw {
		'rolling_24h' { 3 }
		'calendar_month_utc' { 2 }
		else { 1 }
	}
}

pub fn budget_window_start_unix(window_kind string, now_unix i64) i64 {
	ts := if now_unix > 0 { now_unix } else { time.utc().unix() }
	return match window_kind.trim_space().to_lower() {
		'rolling_24h' {
			if ts > 86_400 {
				ts - 86_400
			} else {
				i64(0)
			}
		}
		'calendar_month_utc' {
			t := time.unix(ts).as_utc()
			t.unix() - i64(t.day - 1) * 86_400 - i64(t.hour) * 3_600 - i64(t.minute) * 60 - i64(t.second)
		}
		else {
			i64(0)
		}
	}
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

fn normalize_breaker_event_action(raw string) !string {
	trimmed := raw.trim_space().to_lower()
	if trimmed.len == 0 {
		return 'escalate_ask'
	}
	if trimmed !in valid_breaker_event_actions {
		return error('action_taken must be one of steer, escalate_ask, pause, abort')
	}
	return trimmed
}

fn normalize_breaker_escalation_state(raw string) string {
	trimmed := raw.trim_space().to_lower()
	if trimmed in valid_breaker_escalation_states {
		return trimmed
	}
	return 'healthy'
}

fn escalate_breaker_state(current string) string {
	return match normalize_breaker_escalation_state(current) {
		'healthy' { 'steering' }
		'steering' { 'constrained' }
		'constrained' { 'paused' }
		else { 'paused' }
	}
}

fn de_escalate_breaker_state(current string, productive bool) (string, bool) {
	norm := normalize_breaker_escalation_state(current)
	if norm == 'healthy' {
		return 'healthy', false
	}
	if productive {
		return 'healthy', true
	}
	next := match norm {
		'paused' { 'constrained' }
		'constrained' { 'steering' }
		'steering' { 'healthy' }
		else { 'healthy' }
	}
	return next, next != norm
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
	if input.max_output_tokens_per_min < 0 {
		return error('max_output_tokens_per_min must be >= 0')
	}
	if input.no_progress_minutes < 0 {
		return error('no_progress_minutes must be >= 0')
	}
	action := normalize_breaker_action(input.action_on_trip)!
	window_kind := normalize_budget_window_kind(input.window_kind)!
	warn_percent := input.warn_percent or { default_budget_warn_percent }
	if warn_percent < 0 || warn_percent > 100 {
		return error('warn_percent must be between 0 and 100')
	}
	enabled := input.enabled or { true }
	steer_first := input.steer_first or { false }
	return BudgetPolicy{
		id:                        input.id.trim_space()
		scope_kind:                scope_kind
		scope_id:                  scope_id
		max_tokens:                input.max_tokens
		max_usd_cents:             input.max_usd_cents
		max_consecutive_errors:    input.max_consecutive_errors
		max_identical_tool_calls:  input.max_identical_tool_calls
		max_output_tokens_per_min: input.max_output_tokens_per_min
		no_progress_minutes:       input.no_progress_minutes
		steer_first:               steer_first
		window_kind:               window_kind
		warn_percent:              warn_percent
		action_on_trip:            action
		enabled:                   enabled
		updated_at:                time.utc().format_rfc3339()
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
	if parent.max_output_tokens_per_min > 0
		&& child.max_output_tokens_per_min > parent.max_output_tokens_per_min {
		return error('${child.scope_kind} max_output_tokens_per_min (${child.max_output_tokens_per_min}) cannot exceed ${parent.scope_kind} ceiling (${parent.max_output_tokens_per_min})')
	}
	if parent.no_progress_minutes > 0 && child.no_progress_minutes > parent.no_progress_minutes {
		return error('${child.scope_kind} no_progress_minutes (${child.no_progress_minutes}) cannot exceed ${parent.scope_kind} ceiling (${parent.no_progress_minutes})')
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
	mut max_output_tokens_per_min := i64(0)
	mut no_progress_minutes := 0
	mut steer_first := false
	mut window_kind := 'cumulative'
	mut warn_percent := 0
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
		max_output_tokens_per_min = narrow_positive_i64(max_output_tokens_per_min,
			policy.max_output_tokens_per_min)
		no_progress_minutes = narrow_positive_int(no_progress_minutes, policy.no_progress_minutes)
		steer_first = steer_first || policy.steer_first
		pol_window := normalize_budget_window_kind(policy.window_kind) or { 'cumulative' }
		if window_kind_tightness(pol_window) > window_kind_tightness(window_kind) {
			window_kind = pol_window
		}
		warn_percent = narrow_positive_int(warn_percent, policy.warn_percent)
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
			window_kind:    'cumulative'
			warn_percent:   default_budget_warn_percent
			action_on_trip: 'escalate_ask'
			enabled:        false
		}
	}
	return BudgetPolicy{
		id:                        effective_id
		scope_kind:                scope_kind
		scope_id:                  scope_id
		max_tokens:                max_tokens
		max_usd_cents:             max_usd_cents
		max_consecutive_errors:    max_consecutive_errors
		max_identical_tool_calls:  max_identical_tool_calls
		max_output_tokens_per_min: max_output_tokens_per_min
		no_progress_minutes:       no_progress_minutes
		steer_first:               steer_first
		window_kind:               window_kind
		warn_percent:              warn_percent
		action_on_trip:            action_on_trip
		enabled:                   true
		updated_at:                updated_at
	}
}

pub fn probe_workspace_last_work_unix(workspace_dir string) i64 {
	if workspace_dir.trim_space().len == 0 || !os.is_dir(workspace_dir) {
		return 0
	}
	mut latest := i64(0)
	mut visited := 0
	mut queue := [workspace_dir]
	for queue.len > 0 && visited < 256 {
		dir := queue.pop()
		entries := os.ls(dir) or { continue }
		for entry in entries {
			if entry in ['.git', 'node_modules', 'target', 'dist', '.veasel'] {
				continue
			}
			full := os.join_path(dir, entry)
			if os.is_link(full) {
				continue
			}
			visited++
			if os.is_dir(full) {
				queue << full
			} else if os.is_file(full) {
				mtime := os.file_last_mod_unix(full)
				if mtime > latest {
					latest = mtime
				}
			}
			if visited >= 256 {
				break
			}
		}
	}
	return latest
}

fn effective_output_tokens_per_min(state CircuitBreakerState) i64 {
	if state.output_tokens_per_min > 0 {
		return state.output_tokens_per_min
	}
	if state.output_tokens_delta > 0 && state.elapsed_seconds > 0.0 {
		return i64(f64(state.output_tokens_delta) * 60.0 / state.elapsed_seconds)
	}
	return 0
}

fn detect_breaker_signal(state CircuitBreakerState, policy BudgetPolicy) (bool, string, string, string) {
	if policy.max_tokens > 0 && state.tokens_used > policy.max_tokens {
		return true, 'token_budget_exceeded', 'Token budget exceeded: used ${state.tokens_used} tokens (limit ${policy.max_tokens})', 'Summarize progress and request approval or budget increase before continuing.'
	}
	if policy.max_usd_cents > 0 && state.usd_cents_used > policy.max_usd_cents {
		return true, 'usd_budget_exceeded', 'USD budget exceeded: spent ${state.usd_cents_used} cents (limit ${policy.max_usd_cents} cents)', 'Stop expensive calls and request budget approval.'
	}
	velocity := effective_output_tokens_per_min(state)
	if policy.max_output_tokens_per_min > 0 && velocity > policy.max_output_tokens_per_min {
		return true, 'output_token_velocity_exceeded', 'Output token velocity ${velocity} tok/min exceeded limit (${policy.max_output_tokens_per_min} tok/min)', 'Slow down generation, emit concise diffs, and verify results before writing more output.'
	}
	if policy.no_progress_minutes > 0 && state.last_work_at_unix > 0 {
		now_ts := if state.now_unix > 0 { state.now_unix } else { time.utc().unix() }
		idle_seconds := now_ts - state.last_work_at_unix
		threshold_seconds := i64(policy.no_progress_minutes) * 60
		if idle_seconds >= threshold_seconds {
			idle_mins := idle_seconds / 60
			return true, 'workspace_no_progress', 'No workspace file progress for ${idle_mins}m (threshold ${policy.no_progress_minutes}m)', 'Stop exploring without edits; either apply a verified workspace change or report the exact blocker.'
		}
	}
	if policy.max_consecutive_errors > 0 && state.consecutive_errors >= policy.max_consecutive_errors {
		return true, 'consecutive_error_storm', 'Consecutive tool error storm: ${state.consecutive_errors} consecutive errors (limit ${policy.max_consecutive_errors})', 'Inspect the failing error root cause instead of retrying the same failing command.'
	}
	if policy.max_identical_tool_calls > 0
		&& state.identical_tool_calls >= policy.max_identical_tool_calls {
		sig := if state.last_tool_signature.len > 0 {
			' on ${state.last_tool_signature}'
		} else {
			''
		}
		return true, 'identical_tool_call_loop', 'Identical tool call loop detected${sig}: ${state.identical_tool_calls} repeated calls (limit ${policy.max_identical_tool_calls})', 'Break out of repeated read/tool loop${sig} and move to synthesis or an edit.'
	}
	return false, '', '', ''
}

fn detect_budget_soft_warning(state CircuitBreakerState, policy BudgetPolicy) (bool, string, string) {
	if !policy.enabled || policy.warn_percent <= 0 || policy.warn_percent > 100 {
		return false, '', ''
	}
	if policy.max_tokens > 0 && state.tokens_used > 0 && state.tokens_used <= policy.max_tokens {
		if f64(state.tokens_used) * 100.0 >= f64(policy.max_tokens) * f64(policy.warn_percent) {
			pct := int(f64(state.tokens_used) * 100.0 / f64(policy.max_tokens))
			return true, 'token_budget_soft_warning', 'Token budget at ${pct}%: used ${state.tokens_used}/${policy.max_tokens} tokens (warn threshold ${policy.warn_percent}%)'
		}
	}
	if policy.max_usd_cents > 0 && state.usd_cents_used > 0
		&& state.usd_cents_used <= policy.max_usd_cents {
		if f64(state.usd_cents_used) * 100.0 >= f64(policy.max_usd_cents) * f64(policy.warn_percent) {
			pct := int(f64(state.usd_cents_used) * 100.0 / f64(policy.max_usd_cents))
			return true, 'usd_budget_soft_warning', 'USD budget at ${pct}%: spent ${state.usd_cents_used}/${policy.max_usd_cents} cents (warn threshold ${policy.warn_percent}%)'
		}
	}
	return false, '', ''
}

// is_budget_soft_warning returns true when token or USD usage has reached
// policy.warn_percent without yet exceeding the hard ceiling.
pub fn is_budget_soft_warning(state CircuitBreakerState, policy BudgetPolicy) bool {
	warned, _, _ := detect_budget_soft_warning(state, policy)
	return warned
}

// evaluate_circuit_breaker checks runtime counters against a BudgetPolicy:
//   (a) token budget exceeded (tokens_used > max_tokens)
//   (b) USD budget exceeded (usd_cents_used > max_usd_cents)
//   (c) output token velocity exceeded (output_tokens_per_min > max_output_tokens_per_min)
//   (d) workspace mtime no-progress (now_unix - last_work_at_unix >= no_progress_minutes * 60)
//   (e) consecutive tool errors >= max_consecutive_errors
//   (f) identical repeated tool calls >= max_identical_tool_calls
// When `policy.steer_first` is enabled, trips graduate `healthy -> steering ->
// constrained -> paused` and automatically de-escalate on productive progress.
pub fn evaluate_circuit_breaker(state CircuitBreakerState, policy BudgetPolicy) CircuitBreakerDecision {
	prev := normalize_breaker_escalation_state(state.escalation_state)
	if !policy.enabled {
		return CircuitBreakerDecision{
			escalation_state: 'healthy'
			previous_state:   prev
		}
	}
	action := normalize_breaker_action(policy.action_on_trip) or { 'escalate_ask' }
	tripped, reason, detail, steer_hint := detect_breaker_signal(state, policy)
	if !tripped {
		soft_warned, soft_reason, soft_detail := detect_budget_soft_warning(state, policy)
		if policy.steer_first {
			next_state, de_esc := de_escalate_breaker_state(prev, state.productive_progress)
			return CircuitBreakerDecision{
				tripped:           false
				policy_id:         policy.id
				escalation_state:  next_state
				previous_state:    prev
				de_escalated:      de_esc
				soft_alert:        soft_warned
				soft_alert_reason: soft_reason
				soft_alert_detail: soft_detail
			}
		}
		return CircuitBreakerDecision{
			policy_id:         policy.id
			escalation_state:  'healthy'
			previous_state:    prev
			soft_alert:        soft_warned
			soft_alert_reason: soft_reason
			soft_alert_detail: soft_detail
		}
	}
	if !policy.steer_first {
		legacy_state := if action in ['pause', 'abort'] { 'paused' } else { 'constrained' }
		return CircuitBreakerDecision{
			tripped:          true
			reason:           reason
			detail:           detail
			action:           action
			policy_id:        policy.id
			escalation_state: legacy_state
			previous_state:   prev
		}
	}
	next_state := escalate_breaker_state(prev)
	graduated_action := match next_state {
		'steering' { 'steer' }
		'constrained' { 'escalate_ask' }
		else {
			if action == 'abort' { 'abort' } else { 'pause' }
		}
	}
	return CircuitBreakerDecision{
		tripped:          true
		reason:           reason
		detail:           detail
		action:           graduated_action
		policy_id:        policy.id
		escalation_state: next_state
		previous_state:   prev
		steer_message:    steer_hint
	}
}

fn ensure_governance_breaker_tables_locked(mut db sqlite.DB) ! {
	db.exec("CREATE TABLE IF NOT EXISTS budget_policies (
		id TEXT PRIMARY KEY,
		scope_kind TEXT NOT NULL CHECK (scope_kind IN ('global', 'org', 'team', 'project', 'person', 'preset', 'session')),
		scope_id TEXT NOT NULL DEFAULT '',
		max_tokens INTEGER NOT NULL DEFAULT 0,
		max_usd_cents INTEGER NOT NULL DEFAULT 0,
		max_consecutive_errors INTEGER NOT NULL DEFAULT 0,
		max_identical_tool_calls INTEGER NOT NULL DEFAULT 0,
		max_output_tokens_per_min INTEGER NOT NULL DEFAULT 0,
		no_progress_minutes INTEGER NOT NULL DEFAULT 0,
		steer_first INTEGER NOT NULL DEFAULT 0 CHECK (steer_first IN (0, 1)),
		action_on_trip TEXT NOT NULL DEFAULT 'escalate_ask' CHECK (action_on_trip IN ('escalate_ask', 'pause', 'abort')),
		enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		window_kind TEXT NOT NULL DEFAULT 'cumulative' CHECK (window_kind IN ('cumulative', 'calendar_month_utc', 'rolling_24h')),
		warn_percent INTEGER NOT NULL DEFAULT 80 CHECK (warn_percent >= 0 AND warn_percent <= 100),
		UNIQUE (scope_kind, scope_id)
	)")!
	add_column_if_missing(&db, 'budget_policies', 'max_output_tokens_per_min', 'INTEGER NOT NULL DEFAULT 0')!
	add_column_if_missing(&db, 'budget_policies', 'no_progress_minutes', 'INTEGER NOT NULL DEFAULT 0')!
	add_column_if_missing(&db, 'budget_policies', 'steer_first', 'INTEGER NOT NULL DEFAULT 0')!
	add_column_if_missing(&db, 'budget_policies', 'window_kind', "TEXT NOT NULL DEFAULT 'cumulative'")!
	add_column_if_missing(&db, 'budget_policies', 'warn_percent', 'INTEGER NOT NULL DEFAULT 80')!
	bp_schema_rows := db.exec_param("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
		'budget_policies') or { []sqlite.Row{} }
	if bp_schema_rows.len > 0 && (!bp_schema_rows[0].val(0).contains("'org'")
		|| !bp_schema_rows[0].val(0).contains("'rolling_24h'")) {
		db.begin()!
		db.exec("CREATE TABLE budget_policies_v2 (
			id TEXT PRIMARY KEY,
			scope_kind TEXT NOT NULL CHECK (scope_kind IN ('global', 'org', 'team', 'project', 'person', 'preset', 'session')),
			scope_id TEXT NOT NULL DEFAULT '',
			max_tokens INTEGER NOT NULL DEFAULT 0,
			max_usd_cents INTEGER NOT NULL DEFAULT 0,
			max_consecutive_errors INTEGER NOT NULL DEFAULT 0,
			max_identical_tool_calls INTEGER NOT NULL DEFAULT 0,
			max_output_tokens_per_min INTEGER NOT NULL DEFAULT 0,
			no_progress_minutes INTEGER NOT NULL DEFAULT 0,
			steer_first INTEGER NOT NULL DEFAULT 0 CHECK (steer_first IN (0, 1)),
			action_on_trip TEXT NOT NULL DEFAULT 'escalate_ask' CHECK (action_on_trip IN ('escalate_ask', 'pause', 'abort')),
			enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
			updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
			window_kind TEXT NOT NULL DEFAULT 'cumulative' CHECK (window_kind IN ('cumulative', 'calendar_month_utc', 'rolling_24h')),
			warn_percent INTEGER NOT NULL DEFAULT 80 CHECK (warn_percent >= 0 AND warn_percent <= 100),
			UNIQUE (scope_kind, scope_id)
		)") or {
			db.rollback() or {}
			return err
		}
		db.exec('INSERT INTO budget_policies_v2 (id, scope_kind, scope_id, max_tokens, max_usd_cents, max_consecutive_errors, max_identical_tool_calls, max_output_tokens_per_min, no_progress_minutes, steer_first, action_on_trip, enabled, updated_at, window_kind, warn_percent) SELECT id, scope_kind, scope_id, max_tokens, max_usd_cents, max_consecutive_errors, max_identical_tool_calls, max_output_tokens_per_min, no_progress_minutes, steer_first, action_on_trip, enabled, updated_at, window_kind, warn_percent FROM budget_policies') or {
			db.rollback() or {}
			return err
		}
		db.exec('DROP TABLE budget_policies') or {
			db.rollback() or {}
			return err
		}
		db.exec('ALTER TABLE budget_policies_v2 RENAME TO budget_policies') or {
			db.rollback() or {}
			return err
		}
		db.commit()!
	}
	db.exec('CREATE INDEX IF NOT EXISTS budget_policies_scope ON budget_policies (scope_kind, scope_id)')!
	db.exec("CREATE TABLE IF NOT EXISTS circuit_breaker_events (
		id TEXT PRIMARY KEY,
		session_id TEXT NOT NULL DEFAULT '',
		project_id TEXT NOT NULL DEFAULT '',
		preset_id TEXT NOT NULL DEFAULT '',
		reason TEXT NOT NULL,
		detail TEXT NOT NULL DEFAULT '',
		action_taken TEXT NOT NULL CHECK (action_taken IN ('steer', 'escalate_ask', 'pause', 'abort')),
		resolved INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	schema_rows := db.exec_param("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = ?",
		'circuit_breaker_events') or { []sqlite.Row{} }
	if schema_rows.len > 0 && !schema_rows[0].val(0).contains("'steer'") {
		db.begin()!
		db.exec("CREATE TABLE circuit_breaker_events_v2 (
			id TEXT PRIMARY KEY,
			session_id TEXT NOT NULL DEFAULT '',
			project_id TEXT NOT NULL DEFAULT '',
			preset_id TEXT NOT NULL DEFAULT '',
			reason TEXT NOT NULL,
			detail TEXT NOT NULL DEFAULT '',
			action_taken TEXT NOT NULL CHECK (action_taken IN ('steer', 'escalate_ask', 'pause', 'abort')),
			resolved INTEGER NOT NULL DEFAULT 0 CHECK (resolved IN (0, 1)),
			created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
		)") or {
			db.rollback() or {}
			return err
		}
		db.exec('INSERT INTO circuit_breaker_events_v2 (id, session_id, project_id, preset_id, reason, detail, action_taken, resolved, created_at) SELECT id, session_id, project_id, preset_id, reason, detail, action_taken, resolved, created_at FROM circuit_breaker_events') or {
			db.rollback() or {}
			return err
		}
		db.exec('DROP TABLE circuit_breaker_events') or {
			db.rollback() or {}
			return err
		}
		db.exec('ALTER TABLE circuit_breaker_events_v2 RENAME TO circuit_breaker_events') or {
			db.rollback() or {}
			return err
		}
		db.commit()!
	}
	db.exec('CREATE INDEX IF NOT EXISTS circuit_breaker_events_session ON circuit_breaker_events (session_id, resolved, created_at DESC)')!
}

fn budget_policy_from_row(row sqlite.Row) BudgetPolicy {
	raw_window := row.val(13).trim_space().to_lower()
	window_kind := if raw_window in valid_budget_window_kinds { raw_window } else { 'cumulative' }
	raw_warn := row.val(14).trim_space()
	warn_percent := if raw_warn.len > 0 { raw_warn.int() } else { default_budget_warn_percent }
	return BudgetPolicy{
		id:                        row.val(0)
		scope_kind:                row.val(1)
		scope_id:                  row.val(2)
		max_tokens:                row.val(3).i64()
		max_usd_cents:             row.val(4).i64()
		max_consecutive_errors:    row.val(5).int()
		max_identical_tool_calls:  row.val(6).int()
		max_output_tokens_per_min: row.val(7).i64()
		no_progress_minutes:       row.val(8).int()
		steer_first:               row.val(9).int() == 1
		action_on_trip:            row.val(10)
		enabled:                   row.val(11).int() == 1
		updated_at:                row.val(12)
		window_kind:               window_kind
		warn_percent:              warn_percent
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

const budget_policy_columns = 'id, scope_kind, scope_id, max_tokens, max_usd_cents, max_consecutive_errors, max_identical_tool_calls, max_output_tokens_per_min, no_progress_minutes, steer_first, action_on_trip, enabled, updated_at, window_kind, warn_percent'
const circuit_breaker_event_columns = 'id, session_id, project_id, preset_id, reason, detail, action_taken, resolved, created_at'

fn (mut store Store) list_budget_policies(scope_kind string, scope_id string) ![]BudgetPolicy {
	sk := scope_kind.trim_space().to_lower()
	si := scope_id.trim_space()
	if sk.len > 0 && sk !in valid_budget_scope_kinds {
		return error('scope_kind must be one of global, org, team, project, person, preset, session')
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
		rows = store.db.exec("SELECT ${budget_policy_columns} FROM budget_policies ORDER BY CASE scope_kind WHEN 'global' THEN 0 WHEN 'org' THEN 1 WHEN 'team' THEN 2 WHEN 'project' THEN 3 WHEN 'person' THEN 4 WHEN 'preset' THEN 5 ELSE 6 END, scope_id, id")!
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
	_ = store.db.exec_param_many('INSERT INTO budget_policies (id, scope_kind, scope_id, max_tokens, max_usd_cents, max_consecutive_errors, max_identical_tool_calls, max_output_tokens_per_min, no_progress_minutes, steer_first, action_on_trip, enabled, updated_at, window_kind, warn_percent) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)', [
		policy.id,
		policy.scope_kind,
		policy.scope_id,
		policy.max_tokens.str(),
		policy.max_usd_cents.str(),
		policy.max_consecutive_errors.str(),
		policy.max_identical_tool_calls.str(),
		policy.max_output_tokens_per_min.str(),
		policy.no_progress_minutes.str(),
		if policy.steer_first { '1' } else { '0' },
		policy.action_on_trip,
		if policy.enabled { '1' } else { '0' },
		policy.updated_at,
		policy.window_kind,
		policy.warn_percent.str(),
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
	_ = store.db.exec_param_many('UPDATE budget_policies SET scope_kind = ?, scope_id = ?, max_tokens = ?, max_usd_cents = ?, max_consecutive_errors = ?, max_identical_tool_calls = ?, max_output_tokens_per_min = ?, no_progress_minutes = ?, steer_first = ?, action_on_trip = ?, enabled = ?, updated_at = ?, window_kind = ?, warn_percent = ? WHERE id = ?', [
		policy.scope_kind,
		policy.scope_id,
		policy.max_tokens.str(),
		policy.max_usd_cents.str(),
		policy.max_consecutive_errors.str(),
		policy.max_identical_tool_calls.str(),
		policy.max_output_tokens_per_min.str(),
		policy.no_progress_minutes.str(),
		if policy.steer_first { '1' } else { '0' },
		policy.action_on_trip,
		if policy.enabled { '1' } else { '0' },
		policy.updated_at,
		policy.window_kind,
		policy.warn_percent.str(),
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

fn (mut store Store) matching_budget_policies_locked(org_id string, team_id string, project_id string,
	person_id string, preset_id string, session_id string) ![]BudgetPolicy {
	mut matched := []BudgetPolicy{}
	scope_pairs := [
		['global', ''],
		['org', org_id.trim_space()],
		['team', team_id.trim_space()],
		['project', project_id.trim_space()],
		['person', person_id.trim_space()],
		['preset', preset_id.trim_space()],
		['session', session_id.trim_space()],
	]
	for pair in scope_pairs {
		sk := pair[0]
		si := pair[1]
		if sk != 'global' && si.len == 0 {
			continue
		}
		rows := if sk == 'global' {
			store.db.exec_param_many('SELECT ${budget_policy_columns} FROM budget_policies WHERE scope_kind = ? AND enabled = 1', [
				sk,
			])!
		} else {
			store.db.exec_param_many('SELECT ${budget_policy_columns} FROM budget_policies WHERE scope_kind = ? AND scope_id = ? AND enabled = 1', [
				sk,
				si,
			])!
		}
		for row in rows {
			matched << budget_policy_from_row(row)
		}
	}
	return matched
}

fn (mut store Store) effective_budget_policy_for_scopes(org_id string, team_id string,
	project_id string, person_id string, preset_id string, session_id string) !BudgetPolicy {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	ensure_governance_breaker_tables_locked(mut store.db)!
	matched := store.matching_budget_policies_locked(org_id, team_id, project_id, person_id,
		preset_id, session_id)!
	return resolve_effective_budget_policy(matched)
}

fn (mut store Store) effective_budget_policy(project_id string, preset_id string, session_id string) !BudgetPolicy {
	return store.effective_budget_policy_for_scopes('', '', project_id, '', preset_id, session_id)
}

fn (mut store Store) record_circuit_breaker_event(event CircuitBreakerEvent) !CircuitBreakerEvent {
	reason := event.reason.trim_space()
	if reason.len == 0 {
		return error('circuit breaker reason is required')
	}
	action_taken := normalize_breaker_event_action(event.action_taken)!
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

fn (mut store Store) publish_governance_decision_event(state CircuitBreakerState, decision CircuitBreakerDecision) {
	if decision.tripped {
		store.publish_scoped_system_event('governance.breaker_tripped', state.session_id,
			EventData{
				project_id: state.project_id
				person_id:  state.person_id
				status:     decision.escalation_state
				outcome:    decision.action
				error:      decision.detail
			})
	} else if decision.soft_alert {
		store.publish_scoped_system_event('governance.budget_soft_alert', state.session_id,
			EventData{
				project_id: state.project_id
				person_id:  state.person_id
				status:     'soft_warning'
				outcome:    decision.soft_alert_reason
				delta:      decision.soft_alert_detail
			})
	}
}

fn (mut store Store) evaluate_and_record_circuit_breaker(state CircuitBreakerState) !(CircuitBreakerDecision, ?CircuitBreakerEvent) {
	policy := store.effective_budget_policy_for_scopes(state.org_id, state.team_id, state.project_id,
		state.person_id, state.preset_id, state.session_id)!
	decision := evaluate_circuit_breaker(state, policy)
	if !decision.tripped {
		if decision.soft_alert {
			store.publish_governance_decision_event(state, decision)
		}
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
	store.publish_governance_decision_event(state, decision)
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

struct GovernanceSessionScope {
	org_id     string
	team_id    string
	project_id string
	person_id  string
	preset_id  string
	session_id string
}

fn (mut store Store) has_any_enabled_budget_policy() bool {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	if !sqlite_table_exists(store.db, 'budget_policies') {
		return false
	}
	rows := store.db.exec('SELECT 1 FROM budget_policies WHERE enabled = 1 LIMIT 1') or {
		return false
	}
	return rows.len > 0
}

fn (mut store Store) resolve_governance_session_scope_locked(session Session) GovernanceSessionScope {
	mut project_id := ''
	mut team_id := ''
	mut org_id := ''
	person_id := session.person_id.trim_space()
	sid := session.id.trim_space()
	if sid.len > 0 && sqlite_table_exists(store.db, 'project_links') {
		rows := store.db.exec_param_many("SELECT project_id FROM project_links WHERE link_kind = 'session' AND link_id = ? LIMIT 1", [
			sid,
		]) or { []sqlite.Row{} }
		if rows.len > 0 {
			project_id = rows[0].val(0)
		}
	}
	if project_id.len == 0 && session.directory.trim_space().len > 0
		&& sqlite_table_exists(store.db, 'projects') {
		clean_dir := if os.exists(session.directory) {
			os.real_path(session.directory)
		} else {
			session.directory.trim_space()
		}
		rows := store.db.exec_param_many('SELECT id FROM projects WHERE target = ? OR workspace = ? LIMIT 1', [
			clean_dir,
			clean_dir,
		]) or { []sqlite.Row{} }
		if rows.len > 0 {
			project_id = rows[0].val(0)
		}
	}
	if sid.len > 0 && sqlite_table_exists(store.db, 'teamwork_runs') {
		rows := store.db.exec_param('SELECT id FROM teamwork_runs WHERE session_id = ? LIMIT 1',
			sid) or { []sqlite.Row{} }
		if rows.len > 0 {
			team_id = rows[0].val(0)
		}
	}
	if team_id.len == 0 && sid.len > 0 && sqlite_table_exists(store.db, 'work_tasks') {
		rows := store.db.exec_param("SELECT team_id FROM work_tasks WHERE owner_session_id = ? AND team_id != '' LIMIT 1",
			sid) or { []sqlite.Row{} }
		if rows.len > 0 {
			team_id = rows[0].val(0)
		}
	}
	if team_id.len == 0 && person_id.len > 0 && sqlite_table_exists(store.db, 'org_team_members') {
		rows := store.db.exec_param('SELECT team_id FROM org_team_members WHERE user_id = ? LIMIT 1',
			person_id) or { []sqlite.Row{} }
		if rows.len > 0 {
			team_id = rows[0].val(0)
		}
	}
	if team_id.len > 0 && sqlite_table_exists(store.db, 'org_teams') {
		rows := store.db.exec_param('SELECT org_id FROM org_teams WHERE id = ? LIMIT 1', team_id) or {
			[]sqlite.Row{}
		}
		if rows.len > 0 {
			org_id = rows[0].val(0)
		}
	}
	if org_id.len == 0 && person_id.len > 0 && sqlite_table_exists(store.db, 'org_members') {
		rows := store.db.exec_param('SELECT org_id FROM org_members WHERE user_id = ? LIMIT 1',
			person_id) or { []sqlite.Row{} }
		if rows.len > 0 {
			org_id = rows[0].val(0)
		}
	}
	return GovernanceSessionScope{
		org_id:     org_id
		team_id:    team_id
		project_id: project_id
		person_id:  person_id
		preset_id:  person_id
		session_id: sid
	}
}

fn (mut store Store) governance_scope_usage_locked(scope_kind string, scope_id string,
	window_kind string, now_unix i64) (i64, i64) {
	if !sqlite_table_exists(store.db, 'session_operations') {
		return 0, 0
	}
	since_unix := budget_window_start_unix(window_kind, now_unix)
	mut clauses := ["o.status = 'completed'"]
	mut params := []string{}
	if since_unix > 0 {
		clauses << 'julianday(o.created_at) >= julianday(?)'
		params << time.unix(since_unix).as_utc().format_rfc3339()
	}
	match scope_kind {
		'global' {}
		'session' {
			clauses << 'o.session_id = ?'
			params << scope_id
		}
		'person', 'preset' {
			clauses << 'o.session_id IN (SELECT id FROM sessions WHERE person_id = ?)'
			params << scope_id
		}
		'project' {
			mut sub_unions := []string{}
			if sqlite_table_exists(store.db, 'projects') {
				sub_unions << 'SELECT s.id FROM sessions s JOIN projects p ON (p.target = s.directory OR p.workspace = s.directory) WHERE p.id = ?'
				params << scope_id
			}
			if sqlite_table_exists(store.db, 'project_links') {
				sub_unions << "SELECT link_id FROM project_links WHERE project_id = ? AND link_kind = 'session'"
				params << scope_id
			}
			if sub_unions.len == 0 {
				return 0, 0
			}
			clauses << 'o.session_id IN (' + sub_unions.join(' UNION ') + ')'
		}
		'team' {
			mut sub_unions := []string{}
			if sqlite_table_exists(store.db, 'teamwork_runs') {
				sub_unions << 'SELECT session_id FROM teamwork_runs WHERE id = ?'
				params << scope_id
			}
			if sqlite_table_exists(store.db, 'work_tasks') {
				sub_unions << 'SELECT owner_session_id FROM work_tasks WHERE team_id = ?'
				params << scope_id
			}
			if sqlite_table_exists(store.db, 'org_team_members') {
				sub_unions << 'SELECT s.id FROM sessions s JOIN org_team_members m ON m.user_id = s.person_id WHERE m.team_id = ?'
				params << scope_id
			}
			if sub_unions.len == 0 {
				return 0, 0
			}
			clauses << 'o.session_id IN (' + sub_unions.join(' UNION ') + ')'
		}
		'org' {
			if !sqlite_table_exists(store.db, 'org_members') {
				return 0, 0
			}
			clauses << 'o.session_id IN (SELECT s.id FROM sessions s JOIN org_members m ON m.user_id = s.person_id WHERE m.org_id = ?)'
			params << scope_id
		}
		else {
			return 0, 0
		}
	}
	sql := 'SELECT o.provider, o.model, o.input_tokens, o.output_tokens, o.usage_reported, o.cache_read_tokens, o.cache_creation_tokens, o.cache_reported, o.provider_cost_usd, o.provider_cost_reported FROM session_operations o WHERE ' +
		clauses.join(' AND ')
	rows := if params.len > 0 {
		store.db.exec_param_many(sql, params) or { return 0, 0 }
	} else {
		store.db.exec(sql) or { return 0, 0 }
	}
	schedule := active_cost_schedule()
	mut total_tokens := i64(0)
	mut total_usd := 0.0
	for row in rows {
		in_tok := row.val(2).i64()
		out_tok := row.val(3).i64()
		reported := row.val(4).int() == 1
		if reported {
			total_tokens += in_tok + out_tok
		}
		turn := CostScheduleTurn{
			provider:              row.val(0)
			model:                 row.val(1)
			input_tokens:          in_tok
			output_tokens:         out_tok
			usage_reported:        reported
			cache_read_tokens:     row.val(5).i64()
			cache_creation_tokens: row.val(6).i64()
			cache_reported:        row.val(7).int() == 1
			provider_cost_usd:     if row.val(9).int() == 1 {
				row.val(8).f64()
			} else {
				none
			}
		}
		if turn_usd := compute_turn_cost_usd(schedule, turn) {
			total_usd += turn_usd
		}
	}
	return total_tokens, i64(math.round(total_usd * 100.0))
}

fn compute_governance_usage_usd_cents(provider string, model string, usage ProviderUsage) i64 {
	if cost := usage.reported_cost_usd {
		if cost > 0 {
			return i64(math.round(cost * 100.0))
		}
	}
	if !usage.reported {
		return 0
	}
	turn := CostScheduleTurn{
		provider:              provider
		model:                 model
		input_tokens:          usage.input_tokens
		output_tokens:         usage.output_tokens
		usage_reported:        usage.reported
		cache_read_tokens:     usage.cache_read_tokens
		cache_creation_tokens: usage.cache_creation_tokens
		cache_reported:        usage.cache_reported
		provider_cost_usd:     usage.reported_cost_usd
	}
	usd := compute_turn_cost_usd(active_cost_schedule(), turn) or { return 0 }
	return i64(math.round(usd * 100.0))
}

fn (app &App) evaluate_live_governance_for_session(session Session, extra_tokens i64,
	extra_usd_cents i64, base_state CircuitBreakerState) !(CircuitBreakerDecision, ?CircuitBreakerEvent) {
	mut store := app.store
	if !store.has_any_enabled_budget_policy() {
		return CircuitBreakerDecision{}, none
	}
	now_unix := if base_state.now_unix > 0 { base_state.now_unix } else { time.utc().unix() }
	mut scope := GovernanceSessionScope{}
	mut matched := []BudgetPolicy{}
	mut scoped_tokens := []i64{}
	mut scoped_usd := []i64{}
	{
		store.mu.lock()
		defer {
			store.mu.unlock()
		}
		ensure_governance_breaker_tables_locked(mut store.db)!
		scope = store.resolve_governance_session_scope_locked(session)
		matched = store.matching_budget_policies_locked(scope.org_id, scope.team_id,
			scope.project_id, scope.person_id, scope.preset_id, scope.session_id)!
		if matched.len == 0 {
			return CircuitBreakerDecision{}, none
		}
		for pol in matched {
			if pol.max_tokens > 0 || pol.max_usd_cents > 0 {
				tok, cents := store.governance_scope_usage_locked(pol.scope_kind, pol.scope_id,
					pol.window_kind, now_unix)
				scoped_tokens << tok
				scoped_usd << cents
			} else {
				scoped_tokens << 0
				scoped_usd << 0
			}
		}
	}
	mut first_soft := ?CircuitBreakerDecision(none)
	mut first_soft_state := CircuitBreakerState{}
	for idx, pol in matched {
		state := CircuitBreakerState{
			...base_state
			session_id:     session.id
			org_id:         scope.org_id
			team_id:        scope.team_id
			project_id:     scope.project_id
			person_id:      scope.person_id
			preset_id:      scope.preset_id
			tokens_used:    scoped_tokens[idx] + extra_tokens
			usd_cents_used: scoped_usd[idx] + extra_usd_cents
			now_unix:       now_unix
		}
		decision := evaluate_circuit_breaker(state, pol)
		if decision.tripped {
			event := store.record_circuit_breaker_event(CircuitBreakerEvent{
				session_id:   session.id
				project_id:   scope.project_id
				preset_id:    scope.preset_id
				reason:       decision.reason
				detail:       decision.detail
				action_taken: decision.action
				resolved:     false
			})!
			store.publish_governance_decision_event(state, decision)
			return decision, event
		}
		if decision.soft_alert && first_soft == none {
			first_soft = decision
			first_soft_state = state
		}
	}
	if soft := first_soft {
		store.publish_governance_decision_event(first_soft_state, soft)
		return soft, none
	}
	return CircuitBreakerDecision{}, none
}
