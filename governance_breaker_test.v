module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct GovernanceBreakerHTTPTestServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut s GovernanceBreakerHTTPTestServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

@['/v1/governance/budgets'; get]
pub fn (mut s GovernanceBreakerHTTPTestServer) list_budgets(mut ctx Context) veb.Result {
	return s.app.governance_list_budgets(mut ctx)
}

@['/v1/governance/budgets'; post]
pub fn (mut s GovernanceBreakerHTTPTestServer) create_budget(mut ctx Context) veb.Result {
	return s.app.governance_create_budget(mut ctx)
}

@['/v1/governance/budgets'; put]
pub fn (mut s GovernanceBreakerHTTPTestServer) update_budget(mut ctx Context) veb.Result {
	return s.app.governance_update_budget(mut ctx)
}

@['/v1/governance/budgets'; delete]
pub fn (mut s GovernanceBreakerHTTPTestServer) delete_budget(mut ctx Context) veb.Result {
	return s.app.governance_delete_budget(mut ctx)
}

@['/v1/governance/breakers'; get]
pub fn (mut s GovernanceBreakerHTTPTestServer) list_breakers(mut ctx Context) veb.Result {
	return s.app.governance_list_breakers(mut ctx)
}

@['/v1/governance/breakers/:id/resolve'; post]
pub fn (mut s GovernanceBreakerHTTPTestServer) resolve_breaker(mut ctx Context, id string) veb.Result {
	return s.app.governance_resolve_breaker(mut ctx, id)
}

fn run_governance_breaker_http_test_server(mut s GovernanceBreakerHTTPTestServer) {
	veb.run_at[GovernanceBreakerHTTPTestServer, Context](mut s,
		host:   '127.0.0.1'
		family: .ip
		port:   s.port
	) or { panic(err) }
}

fn governance_test_auth_header() http.Header {
	api_auth_state().configure('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
		'', true)
	mut header := http.new_header()
	header.set(.authorization, 'Bearer bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
	header.set(.content_type, 'application/json')
	return header
}

fn test_evaluate_circuit_breaker_all_conditions() {
	policy := BudgetPolicy{
		id:                       'pol-1'
		scope_kind:               'session'
		scope_id:                 'sess-1'
		max_tokens:               1000
		max_usd_cents:            500
		max_consecutive_errors:   3
		max_identical_tool_calls: 4
		action_on_trip:           'pause'
		enabled:                  true
	}

	// Safe state at exact token/USD ceiling (not exceeded) and below error/loop thresholds.
	safe := evaluate_circuit_breaker(CircuitBreakerState{
		tokens_used:          1000
		usd_cents_used:       500
		consecutive_errors:   2
		identical_tool_calls: 3
	}, policy)
	assert !safe.tripped

	// (a) Token budget exceeded.
	tok := evaluate_circuit_breaker(CircuitBreakerState{
		tokens_used: 1001
	}, policy)
	assert tok.tripped
	assert tok.reason == 'token_budget_exceeded'
	assert tok.action == 'pause'
	assert tok.policy_id == 'pol-1'

	// (b) USD budget exceeded.
	usd := evaluate_circuit_breaker(CircuitBreakerState{
		tokens_used:    500
		usd_cents_used: 501
	}, policy)
	assert usd.tripped
	assert usd.reason == 'usd_budget_exceeded'
	assert usd.action == 'pause'

	// (c) Consecutive tool error storm (>= max_consecutive_errors).
	err_storm := evaluate_circuit_breaker(CircuitBreakerState{
		consecutive_errors: 3
	}, policy)
	assert err_storm.tripped
	assert err_storm.reason == 'consecutive_error_storm'
	assert err_storm.action == 'pause'

	// (d) Identical repeated tool call loop (>= max_identical_tool_calls).
	loop := evaluate_circuit_breaker(CircuitBreakerState{
		identical_tool_calls: 4
		last_tool_signature:  'shell:ls -la'
	}, policy)
	assert loop.tripped
	assert loop.reason == 'identical_tool_call_loop'
	assert loop.detail.contains('shell:ls -la')
	assert loop.action == 'pause'

	// Disabled policy never trips.
	disabled := evaluate_circuit_breaker(CircuitBreakerState{
		tokens_used:          999999
		usd_cents_used:       999999
		consecutive_errors:   99
		identical_tool_calls: 99
	}, BudgetPolicy{
		...policy
		enabled: false
	})
	assert !disabled.tripped
}

fn test_hierarchical_budget_narrowing_and_persistence() {
	root := os.join_path(os.temp_dir(), 'veasel-gov-store-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	// Create global ceiling.
	global_pol := store.create_budget_policy(BudgetPolicyInput{
		scope_kind:               'global'
		max_tokens:               100000
		max_usd_cents:            2000
		max_consecutive_errors:   5
		max_identical_tool_calls: 4
		action_on_trip:           'escalate_ask'
	}) or { panic(err) }
	assert global_pol.scope_kind == 'global'
	assert global_pol.scope_id == ''
	assert global_pol.enabled

	// Project attempting to widen global ceiling must fail.
	if _ := store.create_budget_policy(BudgetPolicyInput{
		scope_kind: 'project'
		scope_id:   'proj-alpha'
		max_tokens: 200000
	})
	{
		assert false, 'expected project policy widening global max_tokens to fail'
	}

	// Project narrowing global ceiling succeeds.
	proj_pol := store.create_budget_policy(BudgetPolicyInput{
		scope_kind:     'project'
		scope_id:       'proj-alpha'
		max_tokens:     50000
		max_usd_cents:  1000
		action_on_trip: 'pause'
	}) or { panic(err) }
	assert proj_pol.max_tokens == 50000

	// Preset narrows consecutive errors and escalates action to abort.
	_ = store.create_budget_policy(BudgetPolicyInput{
		scope_kind:             'preset'
		scope_id:               'preset-fast'
		max_consecutive_errors: 3
		action_on_trip:         'abort'
	}) or { panic(err) }

	// Effective policy combines all active levels with strictest caps and action.
	effective := store.effective_budget_policy('proj-alpha', 'preset-fast', 'sess-99') or {
		panic(err)
	}
	assert effective.enabled
	assert effective.max_tokens == 50000
	assert effective.max_usd_cents == 1000
	assert effective.max_consecutive_errors == 3
	assert effective.max_identical_tool_calls == 4
	assert effective.action_on_trip == 'abort'

	// Evaluate and persist a trip event.
	decision, maybe_event := store.evaluate_and_record_circuit_breaker(CircuitBreakerState{
		session_id:         'sess-99'
		project_id:         'proj-alpha'
		preset_id:          'preset-fast'
		consecutive_errors: 3
	}) or { panic(err) }
	assert decision.tripped
	assert decision.reason == 'consecutive_error_storm'
	assert decision.action == 'abort'
	ev := maybe_event or { panic('expected persisted circuit breaker event') }
	assert ev.session_id == 'sess-99'
	assert !ev.resolved

	unresolved := store.list_circuit_breaker_events('sess-99', false) or { panic(err) }
	assert unresolved.len == 1
	assert unresolved[0].id == ev.id

	resolved_ev := store.resolve_circuit_breaker_event(ev.id) or { panic(err) }
	assert resolved_ev.resolved

	after_resolve := store.list_circuit_breaker_events('sess-99', false) or { panic(err) }
	assert after_resolve.len == 0
	with_resolved := store.list_circuit_breaker_events('sess-99', true) or { panic(err) }
	assert with_resolved.len == 1
}

fn test_governance_http_endpoints_crud_and_breakers() {
	root := os.join_path(os.temp_dir(), 'veasel-gov-api-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut server_app := &GovernanceBreakerHTTPTestServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_governance_breaker_http_test_server(mut server_app)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	base := 'http://127.0.0.1:${port}'

	// 1. POST /v1/governance/budgets
	create_resp := http.fetch(
		url:    '${base}/v1/governance/budgets'
		method: .post
		header: governance_test_auth_header()
		data:   '{"scope_kind":"global","max_tokens":25000,"max_usd_cents":500,"max_consecutive_errors":4,"max_identical_tool_calls":3,"action_on_trip":"pause"}'
	) or { panic(err) }
	assert create_resp.status_code == 201, create_resp.body
	created := json2.decode[GovernanceBudgetResponse](create_resp.body) or { panic(err) }
	assert created.ok
	assert created.policy.scope_kind == 'global'
	assert created.policy.max_tokens == 25000
	policy_id := created.policy.id

	// 2. GET /v1/governance/budgets
	list_resp := http.fetch(
		url:    '${base}/v1/governance/budgets'
		method: .get
		header: governance_test_auth_header()
	) or { panic(err) }
	assert list_resp.status_code == 200, list_resp.body
	listed := json2.decode[GovernanceBudgetsResponse](list_resp.body) or { panic(err) }
	assert listed.ok
	assert listed.policies.len == 1
	assert listed.policies[0].id == policy_id

	// 3. PUT /v1/governance/budgets
	update_resp := http.fetch(
		url:    '${base}/v1/governance/budgets'
		method: .put
		header: governance_test_auth_header()
		data:   '{"id":"${policy_id}","scope_kind":"global","max_tokens":12000,"max_usd_cents":250,"max_consecutive_errors":2,"max_identical_tool_calls":2,"action_on_trip":"abort"}'
	) or { panic(err) }
	assert update_resp.status_code == 200, update_resp.body
	updated := json2.decode[GovernanceBudgetResponse](update_resp.body) or { panic(err) }
	assert updated.ok
	assert updated.policy.max_tokens == 12000
	assert updated.policy.action_on_trip == 'abort'

	// Record a breaker event for session s-http-1 and query via HTTP.
	_, ev_opt := store.evaluate_and_record_circuit_breaker(CircuitBreakerState{
		session_id:           's-http-1'
		identical_tool_calls: 2
		last_tool_signature:  'read_file:README.md'
	}) or { panic(err) }
	ev := ev_opt or { panic('expected breaker event') }

	// 4. GET /v1/governance/breakers?session_id=s-http-1
	breakers_resp := http.fetch(
		url:    '${base}/v1/governance/breakers?session_id=s-http-1'
		method: .get
		header: governance_test_auth_header()
	) or { panic(err) }
	assert breakers_resp.status_code == 200, breakers_resp.body
	breakers := json2.decode[GovernanceBreakersResponse](breakers_resp.body) or { panic(err) }
	assert breakers.ok
	assert breakers.events.len == 1
	assert breakers.events[0].id == ev.id
	assert breakers.events[0].reason == 'identical_tool_call_loop'

	// 5. POST /v1/governance/breakers/:id/resolve
	resolve_resp := http.fetch(
		url:    '${base}/v1/governance/breakers/${ev.id}/resolve'
		method: .post
		header: governance_test_auth_header()
		data:   '{}'
	) or { panic(err) }
	assert resolve_resp.status_code == 200, resolve_resp.body
	resolved := json2.decode[GovernanceBreakerEventResponse](resolve_resp.body) or { panic(err) }
	assert resolved.ok
	assert resolved.event.resolved

	// Verify unresolved list is now empty, include_resolved=true shows it.
	breakers_after := http.fetch(
		url:    '${base}/v1/governance/breakers?session_id=s-http-1'
		method: .get
		header: governance_test_auth_header()
	) or { panic(err) }
	assert breakers_after.status_code == 200, breakers_after.body
	parsed_after := json2.decode[GovernanceBreakersResponse](breakers_after.body) or { panic(err) }
	assert parsed_after.events.len == 0

	// 6. DELETE /v1/governance/budgets?id=...
	del_resp := http.fetch(
		url:    '${base}/v1/governance/budgets?id=${policy_id}'
		method: .delete
		header: governance_test_auth_header()
	) or { panic(err) }
	assert del_resp.status_code == 200, del_resp.body
	del_parsed := json2.decode[GovernanceBudgetDeleteResponse](del_resp.body) or { panic(err) }
	assert del_parsed.ok
	assert del_parsed.deleted
	assert del_parsed.id == policy_id
}

fn test_graduated_steer_first_velocity_mtime_and_deescalation() {
	policy := BudgetPolicy{
		id:                        'pol-steer'
		scope_kind:                'session'
		scope_id:                  'sess-steer'
		max_identical_tool_calls:  3
		max_output_tokens_per_min: 12000
		no_progress_minutes:       10
		steer_first:               true
		action_on_trip:            'pause'
		enabled:                   true
	}

	// Beat 1: identical read loop from healthy -> steering ('steer' action).
	beat1 := evaluate_circuit_breaker(CircuitBreakerState{
		identical_tool_calls: 3
		last_tool_signature:  'read_file:SPEC.md'
		escalation_state:     'healthy'
	}, policy)
	assert beat1.tripped
	assert beat1.reason == 'identical_tool_call_loop'
	assert beat1.previous_state == 'healthy'
	assert beat1.escalation_state == 'steering'
	assert beat1.action == 'steer'
	assert beat1.steer_message.len > 0

	// Beat 2: persistent loop escalates steering -> constrained ('escalate_ask').
	beat2 := evaluate_circuit_breaker(CircuitBreakerState{
		identical_tool_calls: 4
		last_tool_signature:  'read_file:SPEC.md'
		escalation_state:     beat1.escalation_state
	}, policy)
	assert beat2.tripped
	assert beat2.escalation_state == 'constrained'
	assert beat2.action == 'escalate_ask'

	// Beat 3: still looping escalates constrained -> paused ('pause').
	beat3 := evaluate_circuit_breaker(CircuitBreakerState{
		identical_tool_calls: 5
		last_tool_signature:  'read_file:SPEC.md'
		escalation_state:     beat2.escalation_state
	}, policy)
	assert beat3.tripped
	assert beat3.escalation_state == 'paused'
	assert beat3.action == 'pause'

	// Healthy beat without productive file write steps down one level (paused -> constrained).
	step_down := evaluate_circuit_breaker(CircuitBreakerState{
		identical_tool_calls: 0
		escalation_state:     'paused'
		productive_progress:  false
	}, policy)
	assert !step_down.tripped
	assert step_down.de_escalated
	assert step_down.escalation_state == 'constrained'

	// Productive file edit de-escalates directly back to healthy.
	recovered := evaluate_circuit_breaker(CircuitBreakerState{
		identical_tool_calls: 0
		escalation_state:     'constrained'
		productive_progress:  true
	}, policy)
	assert !recovered.tripped
	assert recovered.de_escalated
	assert recovered.escalation_state == 'healthy'

	// Output token velocity check (delta=4000 in 10s = 24000 tok/min > 12000 limit).
	vel_trip := evaluate_circuit_breaker(CircuitBreakerState{
		output_tokens_delta: 4000
		elapsed_seconds:     10.0
		escalation_state:    'healthy'
	}, policy)
	assert vel_trip.tripped
	assert vel_trip.reason == 'output_token_velocity_exceeded'
	assert vel_trip.escalation_state == 'steering'
	assert vel_trip.action == 'steer'

	// Workspace mtime no-progress check (15m idle >= 10m threshold).
	base_unix := i64(1_766_100_000)
	mtime_trip := evaluate_circuit_breaker(CircuitBreakerState{
		last_work_at_unix: base_unix
		now_unix:          base_unix + 900
		escalation_state:  'steering'
	}, policy)
	assert mtime_trip.tripped
	assert mtime_trip.reason == 'workspace_no_progress'
	assert mtime_trip.escalation_state == 'constrained'

	// Real workspace probe + store persistence with steer_first fields.
	root := os.join_path(os.temp_dir(), 'veasel-gov-steer-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	os.write_file(os.join_path(root, 'work.txt'), 'ok') or { panic(err) }
	assert probe_workspace_last_work_unix(root) > 0

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	created := store.create_budget_policy(BudgetPolicyInput{
		scope_kind:                'global'
		max_output_tokens_per_min: 15000
		no_progress_minutes:       15
		steer_first:               true
		action_on_trip:            'pause'
	}) or { panic(err) }
	assert created.steer_first
	assert created.max_output_tokens_per_min == 15000
	assert created.no_progress_minutes == 15
	dec, ev_opt := store.evaluate_and_record_circuit_breaker(CircuitBreakerState{
		session_id:            'sess-vel'
		output_tokens_per_min: 20000
		escalation_state:      'healthy'
	}) or { panic(err) }
	assert dec.tripped
	assert dec.action == 'steer'
	ev := ev_opt or { panic('expected steer breaker event') }
	assert ev.action_taken == 'steer'
}

fn test_org_team_person_scopes_window_kind_and_legacy_migration() {
	assert valid_budget_scope_kinds == ['global', 'org', 'team', 'project', 'person', 'preset',
		'session']
	assert valid_budget_window_kinds == ['cumulative', 'calendar_month_utc', 'rolling_24h']

	// Verify budget_window_start_unix for all three window kinds.
	// 2026-12-19T21:32:43Z
	sample_unix := i64(1_797_715_963)
	assert budget_window_start_unix('cumulative', sample_unix) == 0
	assert budget_window_start_unix('rolling_24h', sample_unix) == sample_unix - 86_400
	month_start := budget_window_start_unix('calendar_month_utc', sample_unix)
	month_t := time.unix(month_start).as_utc()
	sample_t := time.unix(sample_unix).as_utc()
	assert month_t.year == sample_t.year
	assert month_t.month == sample_t.month
	assert month_t.day == 1
	assert month_t.hour == 0
	assert month_t.minute == 0
	assert month_t.second == 0

	root := os.join_path(os.temp_dir(), 'veasel-gov-scopes-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	// Seed a legacy budget_policies table (without org/team/person, window_kind, warn_percent)
	// and verify additive + CHECK migration preserves existing rows cleanly.
	store.mu.lock()
	store.db.exec("CREATE TABLE budget_policies (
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
	)") or { panic(err) }
	store.db.exec("INSERT INTO budget_policies (id, scope_kind, scope_id, max_tokens, max_usd_cents, action_on_trip, enabled) VALUES ('legacy-global', 'global', '', 100000, 5000, 'escalate_ask', 1)") or {
		panic(err)
	}
	store.mu.unlock()

	listed_after_mig := store.list_budget_policies('', '') or { panic(err) }
	assert listed_after_mig.len == 1
	assert listed_after_mig[0].id == 'legacy-global'
	assert listed_after_mig[0].window_kind == 'cumulative'
	assert listed_after_mig[0].warn_percent == 80

	// Reject invalid window_kind or warn_percent.
	if _ := store.create_budget_policy(BudgetPolicyInput{
		scope_kind:  'org'
		scope_id:    'org-bad'
		window_kind: 'weekly_invalid'
	})
	{
		assert false, 'expected invalid window_kind to fail'
	}
	if _ := store.create_budget_policy(BudgetPolicyInput{
		scope_kind:   'org'
		scope_id:     'org-bad-warn'
		warn_percent: 120
	})
	{
		assert false, 'expected warn_percent > 100 to fail'
	}

	org_pol := store.create_budget_policy(BudgetPolicyInput{
		scope_kind:     'org'
		scope_id:       'org-acme'
		max_tokens:     80000
		max_usd_cents:  4000
		window_kind:    'calendar_month_utc'
		warn_percent:   75
		action_on_trip: 'escalate_ask'
	}) or { panic(err) }
	assert org_pol.scope_kind == 'org'
	assert org_pol.window_kind == 'calendar_month_utc'
	assert org_pol.warn_percent == 75

	team_pol := store.create_budget_policy(BudgetPolicyInput{
		scope_kind:    'team'
		scope_id:      'team-core'
		max_tokens:    40000
		max_usd_cents: 2000
	}) or { panic(err) }
	assert team_pol.scope_kind == 'team'
	assert team_pol.warn_percent == 80

	person_pol := store.create_budget_policy(BudgetPolicyInput{
		scope_kind:     'person'
		scope_id:       'alice'
		max_tokens:     20000
		window_kind:    'rolling_24h'
		warn_percent:   65
		action_on_trip: 'pause'
	}) or { panic(err) }
	assert person_pol.scope_kind == 'person'
	assert person_pol.window_kind == 'rolling_24h'
	assert person_pol.warn_percent == 65

	all_policies := store.list_budget_policies('', '') or { panic(err) }
	assert all_policies.map(it.scope_kind) == ['global', 'org', 'team', 'person']

	eff := store.effective_budget_policy_for_scopes('org-acme', 'team-core', '', 'alice', '',
		'') or { panic(err) }
	assert eff.enabled
	assert eff.max_tokens == 20000
	assert eff.max_usd_cents == 2000
	assert eff.window_kind == 'rolling_24h'
	assert eff.warn_percent == 65
	assert eff.action_on_trip == 'pause'
}

fn test_budget_soft_warning_and_event_bus_notifications() {
	policy := BudgetPolicy{
		id:             'pol-soft'
		scope_kind:     'org'
		scope_id:       'org-1'
		max_tokens:     1000
		max_usd_cents:  500
		warn_percent:   80
		window_kind:    'rolling_24h'
		action_on_trip: 'pause'
		enabled:        true
	}
	assert !is_budget_soft_warning(CircuitBreakerState{ tokens_used: 799 }, policy)
	assert is_budget_soft_warning(CircuitBreakerState{ tokens_used: 800 }, policy)
	assert is_budget_soft_warning(CircuitBreakerState{ tokens_used: 950 }, policy)
	assert !is_budget_soft_warning(CircuitBreakerState{ tokens_used: 1001 }, policy)
	assert is_budget_soft_warning(CircuitBreakerState{ usd_cents_used: 400 }, policy)

	soft_dec := evaluate_circuit_breaker(CircuitBreakerState{
		tokens_used: 850
	}, policy)
	assert !soft_dec.tripped
	assert soft_dec.soft_alert
	assert soft_dec.soft_alert_reason == 'token_budget_soft_warning'

	root := os.join_path(os.temp_dir(), 'veasel-gov-events-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	sub := store.subscribe_events(EventFilter{
		topic: 'governance.*'
	})
	defer { store.unsubscribe_events(sub.id) }

	_ = store.create_budget_policy(BudgetPolicyInput{
		scope_kind:     'person'
		scope_id:       'person-1'
		max_tokens:     1000
		warn_percent:   80
		action_on_trip: 'abort'
	}) or { panic(err) }

	// 85% triggers soft warning event on EventBus without tripping breaker.
	dec_soft, ev_soft := store.evaluate_and_record_circuit_breaker(CircuitBreakerState{
		session_id:  'sess-soft-1'
		person_id:   'person-1'
		tokens_used: 850
	}) or { panic(err) }
	assert !dec_soft.tripped
	assert dec_soft.soft_alert
	assert ev_soft == none
	mut soft_ev := Event{}
	assert sub.ch.try_pop(mut soft_ev) == .success
	assert soft_ev.type == 'governance.budget_soft_alert'
	assert soft_ev.session_id == 'sess-soft-1'
	assert soft_ev.data.person_id == 'person-1'

	// 105% trips breaker, persists circuit_breaker_events, and emits EventBus notification.
	dec_trip, ev_trip_opt := store.evaluate_and_record_circuit_breaker(CircuitBreakerState{
		session_id:  'sess-soft-1'
		person_id:   'person-1'
		tokens_used: 1050
	}) or { panic(err) }
	assert dec_trip.tripped
	assert dec_trip.action == 'abort'
	ev_trip := ev_trip_opt or { panic('expected persisted circuit breaker event') }
	assert ev_trip.reason == 'token_budget_exceeded'
	mut trip_ev := Event{}
	assert sub.ch.try_pop(mut trip_ev) == .success
	assert trip_ev.type == 'governance.breaker_tripped'
	assert trip_ev.session_id == 'sess-soft-1'
}

fn test_live_session_turn_governance_evaluation_and_no_policy_noop() {
	root := os.join_path(os.temp_dir(), 'veasel-gov-live-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	session := store.create_session(SessionInput{
		title:     'Live Gov Session'
		directory: root
		person_id: 'bob'
	}) or { panic(err) }

	// No policies configured -> fast no-op, never trips.
	noop_dec, noop_ev := app.evaluate_live_governance_for_session(session, 500_000, 10_000,
		CircuitBreakerState{
			session_id: session.id
		}) or { panic(err) }
	assert !noop_dec.tripped
	assert !noop_dec.soft_alert
	assert noop_ev == none

	// Link bob to org-1 and configure org (calendar_month_utc) + person (rolling_24h) policies.
	store.mu.lock()
	store.db.exec("INSERT INTO organizations (id, slug, name) VALUES ('org-1', 'org-1', 'Org One')") or {
		panic(err)
	}
	store.db.exec("INSERT INTO org_members (org_id, user_id, role, status) VALUES ('org-1', 'bob', 'member', 'active')") or {
		panic(err)
	}
	store.db.exec("INSERT INTO session_operations (id, session_id, status, provider, model, input_tokens, output_tokens, usage_reported) VALUES ('op-1', '${session.id}', 'completed', 'openai', 'gpt-4o', 300, 120, 1)") or {
		panic(err)
	}
	store.mu.unlock()

	_ = store.create_budget_policy(BudgetPolicyInput{
		scope_kind:     'org'
		scope_id:       'org-1'
		max_tokens:     1000
		window_kind:    'calendar_month_utc'
		warn_percent:   80
		action_on_trip: 'pause'
	}) or { panic(err) }
	_ = store.create_budget_policy(BudgetPolicyInput{
		scope_kind:     'person'
		scope_id:       'bob'
		max_tokens:     500
		window_kind:    'rolling_24h'
		warn_percent:   80
		action_on_trip: 'abort'
	}) or { panic(err) }

	sub := store.subscribe_events(EventFilter{
		topic: 'governance.*'
	})
	defer { store.unsubscribe_events(sub.id) }

	// Historical 420 tokens = 84% of bob's 500 token cap -> soft warning.
	soft_dec, soft_ev := app.evaluate_live_governance_for_session(session, 0, 0, CircuitBreakerState{
		session_id: session.id
	}) or { panic(err) }
	assert !soft_dec.tripped
	assert soft_dec.soft_alert
	assert soft_ev == none
	mut bus_soft := Event{}
	assert sub.ch.try_pop(mut bus_soft) == .success
	assert bus_soft.type == 'governance.budget_soft_alert'

	// Adding 100 in-flight tokens (420 + 100 = 520 > 500) trips bob's person policy.
	trip_dec, trip_ev_opt := app.evaluate_live_governance_for_session(session, 100, 0,
		CircuitBreakerState{
			session_id: session.id
		}) or { panic(err) }
	assert trip_dec.tripped
	assert trip_dec.reason == 'token_budget_exceeded'
	assert trip_dec.action == 'abort'
	trip_ev := trip_ev_opt or { panic('expected live breaker event') }
	assert trip_ev.session_id == session.id
	mut bus_trip := Event{}
	assert sub.ch.try_pop(mut bus_trip) == .success
	assert bus_trip.type == 'governance.breaker_tripped'

	persisted := store.list_circuit_breaker_events(session.id, false) or { panic(err) }
	assert persisted.len == 1
	assert persisted[0].id == trip_ev.id
}
