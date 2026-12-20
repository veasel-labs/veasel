module main

import os
import uuid

fn test_provider_quotas_reads_non_secret_telemetry_and_skips_secrets() {
	tmp := os.join_path(os.temp_dir(), 'veasel-quota-${uuid.new_v4().str()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	claude_file := os.join_path(tmp, 'claude-statusline.json')
	os.write_file(claude_file, '{"five_hour":{"used_percent":42.5,"resets_at":"2026-12-19T08:00:00Z"},"seven_day":{"used_percent":18.0}}') or {
		panic(err)
	}
	codex_file := os.join_path(tmp, 'rollout-001.jsonl')
	os.write_file(codex_file, '{"type":"event_msg","payload":{"type":"token_count","rate_limits":{"primary":{"used_percent":65.0,"resets_at":"2026-12-19T07:00:00Z"},"secondary":{"used_percent":22.0}}}}\n') or {
		panic(err)
	}
	agy_file := os.join_path(tmp, 'usage_cache.json')
	os.write_file(agy_file, '{"window_5h_pct":12.3,"window_weekly_pct":4.5,"resets_at":"2026-12-19T09:00:00Z"}') or {
		panic(err)
	}

	os.setenv('VEASEL_CLAUDE_QUOTA_FILE', claude_file, true)
	os.setenv('VEASEL_CODEX_QUOTA_FILE', codex_file, true)
	os.setenv('VEASEL_AGY_QUOTA_FILE', agy_file, true)
	defer {
		os.unsetenv('VEASEL_CLAUDE_QUOTA_FILE')
		os.unsetenv('VEASEL_CODEX_QUOTA_FILE')
		os.unsetenv('VEASEL_AGY_QUOTA_FILE')
	}

	res := get_provider_cli_quotas()
	assert res.quotas.len == provider_cli_registry().len
	mut seen := map[string]ProviderQuotaEntry{}
	for q in res.quotas {
		seen[q.provider_id] = q
	}
	claude := seen['claude-code'] or { panic('missing claude-code') }
	assert claude.status == 'live'
	assert (claude.window_5h_pct or { -1 }) == 42.5
	assert (claude.window_weekly_pct or { -1 }) == 18.0

	codex := seen['codex'] or { panic('missing codex') }
	assert codex.status == 'live'
	assert (codex.window_5h_pct or { -1 }) == 65.0
	assert (codex.window_weekly_pct or { -1 }) == 22.0

	agy := seen['agy'] or { panic('missing agy') }
	assert agy.status == 'live'
	assert (agy.window_5h_pct or { -1 }) == 12.3

	muse_file := os.join_path(tmp, 'muse_usage.json')
	os.write_file(muse_file, '{"window_5h_pct":31.5,"window_weekly_pct":9.0}') or { panic(err) }
	os.setenv('VEASEL_MUSE_QUOTA_FILE', muse_file, true)
	defer { os.unsetenv('VEASEL_MUSE_QUOTA_FILE') }
	muse_live := inspect_muse_quota()
	assert muse_live.status == 'live'
	assert (muse_live.window_5h_pct or { -1 }) == 31.5

	amp := seen['amp'] or { panic('missing amp') }
	assert amp.status == 'unavailable'

	// Secret filenames are explicitly refused even if pointed at via override.
	secret_auth := os.join_path(tmp, 'auth.json')
	os.write_file(secret_auth, '{"window_5h_pct":99}') or { panic(err) }
	os.setenv('VEASEL_CLAUDE_QUOTA_FILE', secret_auth, true)
	blocked := inspect_claude_quota()
	assert blocked.status == 'unavailable'
}

fn test_analytics_summary_aggregates_operations_autopilots_and_cost() {
	tmp := os.join_path(os.temp_dir(), 'veasel-analytics-${uuid.new_v4().str()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	mut store := open_store(os.join_path(tmp, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	session := store.create_session(SessionInput{
		directory: tmp
		title:     'Analytics'
	}) or { panic(err) }

	op_ok := uuid.new_v4().str()
	op_fail := uuid.new_v4().str()
	_ = store.create_session_operation(session.id, op_ok) or { panic(err) }
	_ = store.db.exec_param_many('UPDATE session_operations SET status = ?, provider = ?, model = ?, input_tokens = ?, output_tokens = ? WHERE id = ?',
		['completed', 'claude-code', 'sonnet', '1200', '300', op_ok]) or { panic(err) }
	_ = store.create_session_operation(session.id, op_fail) or { panic(err) }
	_ = store.db.exec_param_many('UPDATE session_operations SET status = ?, provider = ?, model = ?, error = ?, input_tokens = ?, output_tokens = ? WHERE id = ?',
		['failed', 'codex', 'gpt-5', 'sandbox permission denied', '400', '50', op_fail]) or {
		panic(err)
	}

	def, _ := store.create_autopilot(AutopilotCreateInput{
		name:         'Nightly CI'
		trigger_kind: 'manual'
		prompt:       'check ci'
		preset_id:    'default'
		enabled:      true
	}) or { panic(err) }
	_, run, rate_limited := store.record_autopilot_trigger_attempt(def.id, 'manual', 'manual run',
		'') or { panic(err) }
	assert !rate_limited
	_ = store.finish_autopilot_run(run.id, 'failed') or { panic(err) }

	store.db.exec_param_many("INSERT INTO agent_token_budget_reservations (id, root_session_id, session_id, reserved_tokens, accounted_tokens, status, actual_tokens, usage_reported, reported_cost_usd, cost_reported) VALUES (?, ?, ?, 1000, 1000, 'settled', 1000, 1, 1.25, 1)",
		['res-1', session.id, session.id]) or { panic(err) }

	summary := store.analytics_summary('7d') or { panic(err) }
	assert summary.window == '7d'
	assert summary.total_runs == 3
	assert summary.failed_runs == 2
	assert summary.total_tokens == 1950
	assert summary.total_cost_cents == 125
	assert summary.daily_activity.len == 1
	assert summary.daily_activity[0].runs == 3
	assert summary.daily_activity[0].tokens == 1950
	assert summary.error_buckets.any(it.kind == 'sandbox' && it.count == 1)
	assert summary.error_buckets.any(it.kind == 'autopilot_failed' && it.count == 1)

	summary_30 := store.analytics_summary('30d') or { panic(err) }
	assert summary_30.window == '30d'
	assert summary_30.total_runs == 3
}
