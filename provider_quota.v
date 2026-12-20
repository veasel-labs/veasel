module main

import db.sqlite
import math
import os
import time
import x.json2

pub struct ProviderQuotaEntry {
pub:
	provider_id       string @[json: 'provider_id']
	window_5h_pct     ?f64   @[json: 'window_5h_pct'; omitempty]
	window_weekly_pct ?f64   @[json: 'window_weekly_pct'; omitempty]
	resets_at         string @[json: 'resets_at'; omitempty]
	source            string
	status            string // live|unavailable
}

pub struct ProviderQuotasResponse {
pub:
	quotas []ProviderQuotaEntry
}

pub struct AnalyticsErrorBucket {
pub:
	kind  string
	count int
}

pub struct AnalyticsDailyActivity {
pub:
	date   string
	runs   int
	tokens i64
}

pub struct AnalyticsSummaryResponse {
pub:
	window           string
	total_runs       int                      @[json: 'total_runs']
	total_tokens     i64                      @[json: 'total_tokens']
	total_cost_cents i64                      @[json: 'total_cost_cents']
	failed_runs      int                      @[json: 'failed_runs']
	error_buckets    []AnalyticsErrorBucket   @[json: 'error_buckets']
	daily_activity   []AnalyticsDailyActivity @[json: 'daily_activity']
}

fn clamp_quota_pct(raw f64) f64 {
	if raw < 0 {
		return 0
	}
	if raw > 100 {
		return 100
	}
	return math.round(raw * 10.0) / 10.0
}

fn expand_home_quota_path(raw string) string {
	trimmed := raw.trim_space()
	if trimmed.starts_with('~/') {
		return os.join_path(os.home_dir(), trimmed[2..])
	}
	return trimmed
}

fn is_forbidden_secret_quota_path(path string) bool {
	lower := path.to_lower()
	base := os.file_name(lower)
	return base in ['auth.json', 'credentials.json', 'oauth_creds.json', 'secrets.json',
		'antigravity-oauth-token'] || lower.contains('oauth-token')
}

fn json_float_candidate(m map[string]json2.Any, keys []string) ?f64 {
	for key in keys {
		if val := m[key] {
			match val {
				f64 { return val }
				i64 { return f64(val) }
				int { return f64(val) }
				u64 { return f64(val) }
				string {
					clean := val.trim_space().trim_right('%')
					if clean.len > 0 {
						parsed := clean.f64()
						if parsed > 0 || clean == '0' || clean == '0.0' {
							return parsed
						}
					}
				}
				else {}
			}
		}
	}
	return none
}

fn json_string_candidate(m map[string]json2.Any, keys []string) string {
	for key in keys {
		if val := m[key] {
			s := val.str().trim_space()
			if s.len > 0 && s != 'null' {
				return s
			}
		}
	}
	return ''
}

fn inspect_claude_quota() ProviderQuotaEntry {
	mut candidates := []string{}
	env_file := os.getenv('VEASEL_CLAUDE_QUOTA_FILE').trim_space()
	if env_file.len > 0 {
		candidates << env_file
	} else {
		candidates << expand_home_quota_path('~/.claude/statusline.json')
		candidates << expand_home_quota_path('~/.claude/usage.json')
		candidates << expand_home_quota_path('~/.claude/stats-cache.json')
	}
	for path in candidates {
		if path.len == 0 || is_forbidden_secret_quota_path(path) || !os.is_file(path)
			|| os.is_link(path) {
			continue
		}
		if os.file_size(path) > 512 * 1024 {
			continue
		}
		raw := os.read_file(path) or { continue }
		parsed := json2.decode[map[string]json2.Any](raw) or { continue }
		mut w5 := json_float_candidate(parsed, ['window_5h_pct', 'five_hour_pct', 'session_pct',
			'5h_pct'])
		mut ww := json_float_candidate(parsed, ['window_weekly_pct', 'weekly_pct', 'seven_day_pct'])
		mut resets := json_string_candidate(parsed, ['resets_at', 'reset_at'])
		if fh := parsed['five_hour'] {
			if fh is map[string]json2.Any {
				if w5 == none {
					w5 = json_float_candidate(fh, ['used_percent', 'utilization', 'pct'])
				}
				if resets.len == 0 {
					resets = json_string_candidate(fh, ['resets_at', 'reset_at'])
				}
			}
		}
		if sd := parsed['seven_day'] {
			if sd is map[string]json2.Any {
				if ww == none {
					ww = json_float_candidate(sd, ['used_percent', 'utilization', 'pct'])
				}
				if resets.len == 0 {
					resets = json_string_candidate(sd, ['resets_at', 'reset_at'])
				}
			}
		}
		if w5 != none || ww != none {
			return ProviderQuotaEntry{
				provider_id:       'claude-code'
				window_5h_pct:     if v := w5 { clamp_quota_pct(v) } else { none }
				window_weekly_pct: if v := ww { clamp_quota_pct(v) } else { none }
				resets_at:         resets
				source:            os.file_name(path)
				status:            'live'
			}
		}
	}
	return ProviderQuotaEntry{
		provider_id: 'claude-code'
		source:      'local-telemetry'
		status:      'unavailable'
	}
}

fn find_latest_codex_rollout_file() string {
	env_file := os.getenv('VEASEL_CODEX_QUOTA_FILE').trim_space()
	if env_file.len > 0 {
		return env_file
	}
	sessions_dir := expand_home_quota_path('~/.codex/sessions')
	if !os.is_dir(sessions_dir) || os.is_link(sessions_dir) {
		return ''
	}
	mut best_path := ''
	mut best_mtime := i64(-1)
	mut visited := 0
	mut stack := [sessions_dir]
	for stack.len > 0 && visited < 500 {
		dir := stack.pop()
		entries := os.ls(dir) or { continue }
		for entry in entries {
			if entry == '.' || entry == '..' {
				continue
			}
			visited++
			if visited > 500 {
				break
			}
			full := os.join_path(dir, entry)
			if os.is_link(full) {
				continue
			}
			if os.is_dir(full) {
				stack << full
			} else if entry.starts_with('rollout-') && entry.ends_with('.jsonl') {
				mt := os.file_last_mod_unix(full)
				if mt >= best_mtime {
					best_mtime = mt
					best_path = full
				}
			}
		}
	}
	return best_path
}

fn inspect_codex_quota() ProviderQuotaEntry {
	path := find_latest_codex_rollout_file()
	if path.len == 0 || is_forbidden_secret_quota_path(path) || !os.is_file(path)
		|| os.is_link(path) {
		return ProviderQuotaEntry{
			provider_id: 'codex'
			source:      'codex-rollout'
			status:      'unavailable'
		}
	}
	if os.file_size(path) > 4 * 1024 * 1024 {
		return ProviderQuotaEntry{
			provider_id: 'codex'
			source:      'codex-rollout'
			status:      'unavailable'
		}
	}
	raw := os.read_file(path) or {
		return ProviderQuotaEntry{
			provider_id: 'codex'
			source:      'codex-rollout'
			status:      'unavailable'
		}
	}
	lines := raw.split_into_lines()
	mut i := lines.len - 1
	mut checked := 0
	for i >= 0 && checked < 200 {
		line := lines[i].trim_space()
		i--
		if line.len == 0 || !line.contains('rate_limits') {
			continue
		}
		checked++
		obj := json2.decode[map[string]json2.Any](line) or { continue }
		mut rate_obj := obj.clone()
		if payload := obj['payload'] {
			if payload is map[string]json2.Any {
				if rl := payload['rate_limits'] {
					if rl is map[string]json2.Any {
						rate_obj = rl.clone()
					}
				} else {
					rate_obj = payload.clone()
				}
			}
		} else if rl := obj['rate_limits'] {
			if rl is map[string]json2.Any {
				rate_obj = rl.clone()
			}
		}
		mut w5 := json_float_candidate(rate_obj, ['window_5h_pct', 'primary_used_percent'])
		mut ww := json_float_candidate(rate_obj, ['window_weekly_pct', 'secondary_used_percent'])
		mut resets := json_string_candidate(rate_obj, ['resets_at'])
		if primary := rate_obj['primary'] {
			if primary is map[string]json2.Any {
				if w5 == none {
					w5 = json_float_candidate(primary, ['used_percent', 'pct'])
				}
				if resets.len == 0 {
					resets = json_string_candidate(primary, ['resets_at'])
				}
			}
		}
		if secondary := rate_obj['secondary'] {
			if secondary is map[string]json2.Any {
				if ww == none {
					ww = json_float_candidate(secondary, ['used_percent', 'pct'])
				}
				if resets.len == 0 {
					resets = json_string_candidate(secondary, ['resets_at'])
				}
			}
		}
		if w5 != none || ww != none {
			return ProviderQuotaEntry{
				provider_id:       'codex'
				window_5h_pct:     if v := w5 { clamp_quota_pct(v) } else { none }
				window_weekly_pct: if v := ww { clamp_quota_pct(v) } else { none }
				resets_at:         resets
				source:            'codex-rollout'
				status:            'live'
			}
		}
	}
	return ProviderQuotaEntry{
		provider_id: 'codex'
		source:      'codex-rollout'
		status:      'unavailable'
	}
}

fn inspect_agy_quota() ProviderQuotaEntry {
	mut candidates := []string{}
	env_file := os.getenv('VEASEL_AGY_QUOTA_FILE').trim_space()
	if env_file.len > 0 {
		candidates << env_file
	} else {
		candidates << expand_home_quota_path('~/.gemini/antigravity/usage_cache.json')
		candidates << expand_home_quota_path('~/.config/antigravity/usage_cache.json')
	}
	for path in candidates {
		if path.len == 0 || is_forbidden_secret_quota_path(path) || !os.is_file(path)
			|| os.is_link(path) {
			continue
		}
		if os.file_size(path) > 512 * 1024 {
			continue
		}
		raw := os.read_file(path) or { continue }
		parsed := json2.decode[map[string]json2.Any](raw) or { continue }
		w5 := json_float_candidate(parsed, ['window_5h_pct', 'five_hour_pct', 'used_percent'])
		ww := json_float_candidate(parsed, ['window_weekly_pct', 'weekly_pct'])
		resets := json_string_candidate(parsed, ['resets_at', 'reset_at'])
		if w5 != none || ww != none {
			return ProviderQuotaEntry{
				provider_id:       'agy'
				window_5h_pct:     if v := w5 { clamp_quota_pct(v) } else { none }
				window_weekly_pct: if v := ww { clamp_quota_pct(v) } else { none }
				resets_at:         resets
				source:            'antigravity-cache'
				status:            'live'
			}
		}
	}
	return ProviderQuotaEntry{
		provider_id: 'agy'
		source:      'antigravity-cache'
		status:      'unavailable'
	}
}

fn inspect_muse_quota() ProviderQuotaEntry {
	env_file := os.getenv('VEASEL_MUSE_QUOTA_FILE').trim_space()
	if env_file.len > 0 && !is_forbidden_secret_quota_path(env_file) && os.is_file(env_file)
		&& !os.is_link(env_file) && os.file_size(env_file) <= 512 * 1024 {
		raw := os.read_file(env_file) or { '' }
		if parsed := json2.decode[map[string]json2.Any](raw) {
			w5 := json_float_candidate(parsed, ['window_5h_pct', 'five_hour_pct', 'used_percent'])
			ww := json_float_candidate(parsed, ['window_weekly_pct', 'weekly_pct'])
			resets := json_string_candidate(parsed, ['resets_at', 'reset_at'])
			if w5 != none || ww != none {
				return ProviderQuotaEntry{
					provider_id:       'muse'
					window_5h_pct:     if v := w5 { clamp_quota_pct(v) } else { none }
					window_weekly_pct: if v := ww { clamp_quota_pct(v) } else { none }
					resets_at:         resets
					source:            os.file_name(env_file)
					status:            'live'
				}
			}
		}
	}
	return ProviderQuotaEntry{
		provider_id: 'muse'
		source:      'muse-usage'
		status:      'unavailable'
	}
}

pub fn get_provider_cli_quotas() ProviderQuotasResponse {
	mut out := []ProviderQuotaEntry{}
	for spec in provider_cli_registry() {
		match spec.id {
			'claude-code' { out << inspect_claude_quota() }
			'codex' { out << inspect_codex_quota() }
			'agy' { out << inspect_agy_quota() }
			'muse' { out << inspect_muse_quota() }
			else {
				out << ProviderQuotaEntry{
					provider_id: spec.id
					source:      'none'
					status:      'unavailable'
				}
			}
		}
	}
	return ProviderQuotasResponse{
		quotas: out
	}
}

fn sqlite_table_exists_unlocked(mut db sqlite.DB, table_name string) bool {
	rows := db.exec_param("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
		table_name) or { return false }
	return rows.len > 0
}

fn classify_analytics_error_kind(raw_err string) string {
	lower := raw_err.trim_space().to_lower()
	if lower.len == 0 {
		return ''
	}
	if lower.contains('timeout') || lower.contains('deadline') {
		return 'timeout'
	}
	if lower.contains('sandbox') || lower.contains('bwrap') || lower.contains('permission') {
		return 'sandbox'
	}
	if lower.contains('auth') || lower.contains('token') || lower.contains('401')
		|| lower.contains('403') {
		return 'auth'
	}
	if lower.contains('budget') || lower.contains('quota') || lower.contains('rate')
		|| lower.contains('429') {
		return 'rate_limit'
	}
	return 'runtime_error'
}

pub fn (mut store Store) analytics_summary(raw_window string) !AnalyticsSummaryResponse {
	window := if raw_window.trim_space() == '30d' { '30d' } else { '7d' }
	days := if window == '30d' { 30 } else { 7 }
	cutoff_time := time.utc().add_days(-days)
	cutoff_sqlite := cutoff_time.custom_format('YYYY-MM-DD HH:mm:ss')
	cutoff_iso := cutoff_time.format_rfc3339()

	mut total_runs := 0
	mut total_tokens := i64(0)
	mut total_cost_cents := i64(0)
	mut failed_runs := 0
	mut error_counts := map[string]int{}
	mut daily_runs := map[string]int{}
	mut daily_tokens := map[string]i64{}

	store.mu.@lock()
	defer {
		store.mu.unlock()
	}

	if sqlite_table_exists_unlocked(mut store.db, 'session_operations') {
		rows := store.db.exec_param('SELECT status, error, input_tokens, output_tokens, substr(created_at, 1, 10) FROM session_operations WHERE created_at >= ?',
			cutoff_sqlite) or { []sqlite.Row{} }
		for row in rows {
			if row.vals.len < 5 {
				continue
			}
			status := row.vals[0]
			err_text := row.vals[1]
			in_tok := row.vals[2].i64()
			out_tok := row.vals[3].i64()
			day := row.vals[4]
			toks := in_tok + out_tok
			total_runs++
			total_tokens += toks
			if day.len == 10 {
				daily_runs[day] = (daily_runs[day] or { 0 }) + 1
				daily_tokens[day] = (daily_tokens[day] or { i64(0) }) + toks
			}
			if status in ['failed', 'uncertain'] {
				failed_runs++
				kind := classify_analytics_error_kind(err_text)
				err_key := if kind.len > 0 { kind } else { status }
				error_counts[err_key] = (error_counts[err_key] or { 0 }) + 1
			}
		}
	}

	if sqlite_table_exists_unlocked(mut store.db, 'autopilot_runs') {
		ap_rows := store.db.exec_param("SELECT status, substr(started_at, 1, 10) FROM autopilot_runs WHERE status != 'filtered' AND started_at >= ?",
			cutoff_iso) or { []sqlite.Row{} }
		for row in ap_rows {
			if row.vals.len < 2 {
				continue
			}
			status := row.vals[0]
			day := row.vals[1]
			total_runs++
			if day.len == 10 {
				daily_runs[day] = (daily_runs[day] or { 0 }) + 1
			}
			if status == 'failed' {
				failed_runs++
				error_counts['autopilot_failed'] = (error_counts['autopilot_failed'] or { 0 }) + 1
			}
		}
	}

	if sqlite_table_exists_unlocked(mut store.db, 'agent_token_budget_reservations') {
		cost_rows := store.db.exec_param('SELECT COALESCE(SUM(ROUND(reported_cost_usd * 100.0)), 0) FROM agent_token_budget_reservations WHERE created_at >= ?',
			cutoff_sqlite) or { []sqlite.Row{} }
		if cost_rows.len > 0 && cost_rows[0].vals.len > 0 {
			total_cost_cents = cost_rows[0].vals[0].i64()
		}
	}

	if sqlite_table_exists_unlocked(mut store.db, 'circuit_breaker_events') {
		cb_rows := store.db.exec_param('SELECT event_type, COUNT(*) FROM circuit_breaker_events WHERE created_at >= ? GROUP BY event_type',
			cutoff_sqlite) or { []sqlite.Row{} }
		for row in cb_rows {
			if row.vals.len < 2 {
				continue
			}
			kind := 'breaker_' + row.vals[0]
			cnt := row.vals[1].int()
			if cnt > 0 {
				error_counts[kind] = (error_counts[kind] or { 0 }) + cnt
			}
		}
	}

	mut buckets := []AnalyticsErrorBucket{}
	for kind, count in error_counts {
		buckets << AnalyticsErrorBucket{
			kind:  kind
			count: count
		}
	}
	buckets.sort(a.count > b.count)

	mut day_keys := daily_runs.keys()
	for dk, _ in daily_tokens {
		if dk !in daily_runs {
			day_keys << dk
		}
	}
	day_keys.sort()
	mut daily := []AnalyticsDailyActivity{cap: day_keys.len}
	for dk in day_keys {
		daily << AnalyticsDailyActivity{
			date:   dk
			runs:   daily_runs[dk] or { 0 }
			tokens: daily_tokens[dk] or { i64(0) }
		}
	}

	return AnalyticsSummaryResponse{
		window:           window
		total_runs:       total_runs
		total_tokens:     total_tokens
		total_cost_cents: total_cost_cents
		failed_runs:      failed_runs
		error_buckets:    buckets
		daily_activity:   daily
	}
}
