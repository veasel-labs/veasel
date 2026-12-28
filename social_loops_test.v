module main

import os
import uuid

fn social_test_temp_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or {
		assert false, err.msg()
		panic(err)
	}
	return dir
}

fn test_social_adapters_cost_estimator_and_auto_reply_default() {
	dir := social_test_temp_dir('veasel-social-adapters')
	defer { os.rmdir_all(dir) or {} }

	adapters := social_platform_adapters()
	assert adapters.len >= 9
	x_adapter := find_social_adapter('x') or {
		assert false, 'missing x adapter'
		panic('missing x adapter')
	}
	assert x_adapter.tier == 1
	assert x_adapter.capabilities.draft_only_fallback == true

	// Draft-only pre-flight cost is always $0.00.
	draft_est := estimate_social_action_cost(SocialCostEstimateInput{
		platform:   'x'
		action:     'publish_post'
		text:       'Shipping Veasel v0.5.0 today: https://github.com/veasel-labs/veasel'
		post_count: 1
		draft_only: true
	}) or {
		assert false, err.msg()
		panic(err)
	}
	assert draft_est.estimated_cost_usd == 0.0
	assert draft_est.warnings.len >= 1

	// Live X post containing external URL triggers ~$0.20 warning + Pay-Per-Use truth.
	url_est := estimate_social_action_cost(SocialCostEstimateInput{
		platform:   'x'
		action:     'publish_post'
		text:       'Shipping Veasel v0.5.0 today: https://github.com/veasel-labs/veasel'
		post_count: 2
		draft_only: false
	}) or {
		assert false, err.msg()
		panic(err)
	}
	assert url_est.has_url == true
	assert url_est.estimated_cost_usd > 0.20
	assert url_est.subscription_truth.contains('Pay-Per-Use')
	assert url_est.warnings.any(it.contains('$0.20'))

	mut store := open_store(os.join_path(dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	// Enabling auto_reply_enabled without authorization fails closed.
	if _ := store.upsert_social_account('x-main', 'x', '@ulisesjcf', true) {
		assert false, 'auto_reply_enabled=true must fail closed by default'
	}

	// Unverified account reports 'Unverified / Draft-Only' and keeps auto_reply_enabled = false.
	acc := store.upsert_social_account('x-main', 'x', '@ulisesjcf', false) or {
		assert false, err.msg()
		panic(err)
	}
	assert acc.verified == false
	assert acc.identity_label == 'Unverified / Draft-Only'
	assert acc.auto_reply_enabled == false
}

fn test_social_brand_linter_em_dash_hype_and_private_repo_block() {
	ws := social_test_temp_dir('veasel-social-brand')
	defer { os.rmdir_all(ws) or {} }

	saved := save_social_brand(ws, SocialBrandProfile{
		id:                      'founder'
		owner:                   'ulises'
		voice_traits:            ['technical', 'direct']
		languages:               ['en', 'es-AR']
		banned_phrases:          default_banned_hype_phrases.clone()
		ban_em_dashes:           true
		require_claim_links:     true
		public_source_allowlist: ['veasel-labs/veasel', 'ulises-jeremias/agent-toolkit']
	}) or {
		assert false, err.msg()
		panic(err)
	}
	assert saved.ban_em_dashes == true

	// Clean copy with link passes.
	clean_res := lint_social_copy('Veasel now validates creative project sources with SHA-256 before rendering. Repo: https://github.com/veasel-labs/veasel',
		saved, 'veasel-labs/veasel')
	assert clean_res.passed == true
	assert clean_res.violations.len == 0

	// Em dash (—) AND double hyphen (--) must be blocked.
	em_res := lint_social_copy('Veasel is fast — try it here: https://github.com/veasel-labs/veasel',
		saved, '')
	assert em_res.passed == false
	assert em_res.violations.any(it.rule == 'em_dash')

	dbl_res := lint_social_copy('Veasel is fast -- check https://github.com/veasel-labs/veasel',
		saved, '')
	assert dbl_res.passed == false
	assert dbl_res.violations.any(it.rule == 'double_hyphen_dash')

	// Generic AI hype phrases must be blocked.
	hype_res := lint_social_copy('Unlock the power of this game-changer: https://github.com/veasel-labs/veasel',
		saved, '')
	assert hype_res.passed == false
	assert hype_res.violations.any(it.rule == 'ai_hype')

	// Private / client repo names (nanlabs/*, skypiea, .audit-private) must always be blocked.
	leak_res := lint_social_copy('Ported pattern from nanlabs/skypiea to https://github.com/veasel-labs/veasel',
		saved, 'nanlabs/skypiea')
	assert leak_res.passed == false
	assert leak_res.violations.any(it.rule == 'private_source_leak')

	assert !is_public_source_allowed_in_workspace(ws, 'nanlabs/client-a', saved)
	assert !is_public_source_allowed_in_workspace(ws, '.audit-private/notes', saved)
	assert is_public_source_allowed_in_workspace(ws, 'veasel-labs/veasel', saved)
}

fn test_social_campaigns_inbox_dedup_cancel_race_pause_and_metrics() {
	ws := social_test_temp_dir('veasel-social-camp-ws')
	db_dir := social_test_temp_dir('veasel-social-camp-db')
	defer { os.rmdir_all(ws) or {} }
	defer { os.rmdir_all(db_dir) or {} }

	mut store := open_store(os.join_path(db_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	_ = save_social_brand(ws, SocialBrandProfile{
		id:                      'founder'
		owner:                   'founder'
		voice_traits:            ['technical', 'direct']
		languages:               ['en']
		banned_phrases:          default_banned_hype_phrases.clone()
		ban_em_dashes:           true
		require_claim_links:     true
		public_source_allowlist: ['veasel-labs/veasel']
	}) or { panic(err) }

	c1 := store.create_social_campaign(ws, 'x', '', 'founder', '', '', 'Veasel Studio Core',
		'Veasel Studio Core ships schema v2 manifests and FTS5 indexing: https://github.com/veasel-labs/veasel',
		[]string{}, 'veasel-labs/veasel', '') or {
		assert false, err.msg()
		panic(err)
	}
	assert c1.status == 'draft'

	// Near-duplicate / identical idempotency key copy is blocked.
	if _ := store.create_social_campaign(ws, 'x', '', 'founder', '', '', 'Duplicate',
		'Veasel Studio Core ships schema v2 manifests and FTS5 indexing: https://github.com/veasel-labs/veasel',
		[]string{}, 'veasel-labs/veasel', '') {
		assert false, 'duplicate social campaign must fail closed'
	}

	// Publishing without approval fails closed.
	if _ := store.publish_social_campaign(ws, c1.id, true) {
		assert false, 'draft campaign must require review & approval before publish'
	}

	_ = store.transition_social_campaign(c1.id, ['draft'], 'review_pending', '', '') or {
		panic(err)
	}
	_ = store.transition_social_campaign(c1.id, ['review_pending'], 'approved', '', '') or {
		panic(err)
	}

	// Global pause blocks dispatch synchronously right before publish.
	_ = store.set_social_global_pause(true, 'incident halt') or { panic(err) }
	if _ := store.publish_social_campaign(ws, c1.id, true) {
		assert false, 'global pause must block social campaign publish'
	}
	_ = store.set_social_global_pause(false, '') or { panic(err) }

	// Cancelling while status == 'publishing' marks 'uncertain' until explicitly reconciled.
	_ = store.transition_social_campaign(c1.id, ['approved'], 'publishing', '', '') or { panic(err) }
	unc := store.cancel_social_campaign(c1.id) or {
		assert false, err.msg()
		panic(err)
	}
	assert unc.status == 'uncertain'

	reconciled := store.reconcile_uncertain_campaign(c1.id, '') or {
		assert false, err.msg()
		panic(err)
	}
	assert reconciled.status == 'cancelled'

	// Metrics separate direct_api vs estimate honestly.
	m_api := store.record_social_metric(c1.id, 'x', 'impressions', 420.0, 'direct_api', '24h') or {
		panic(err)
	}
	m_est := store.record_social_metric(c1.id, 'x', 'impressions', 500.0, 'estimate', '24h') or {
		panic(err)
	}
	assert m_api.reported == true && m_api.source == 'direct_api'
	assert m_est.reported == false && m_est.source == 'estimate'
}

fn test_loops_lease_fencing_and_time_skew_safety() {
	ws := social_test_temp_dir('veasel-loops-ws')
	db_dir := social_test_temp_dir('veasel-loops-db')
	defer { os.rmdir_all(ws) or {} }
	defer { os.rmdir_all(db_dir) or {} }

	mut store := open_store(os.join_path(db_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	loop := store.create_continuous_loop('release-watch', ws, 'Release Watcher', '1h') or {
		assert false, err.msg()
		panic(err)
	}
	assert loop.status == 'idle'

	base_wall := loop.last_heartbeat_wall
	base_mono := loop.last_heartbeat_mono_ns

	// Tick 1 at +60s wall/+60s mono executes cleanly and acquires workspace lease.json.
	t1 := store.tick_continuous_loop_at(loop.id, '', base_wall + 60,
		base_mono + i64(60) * 1_000_000_000, true) or {
		assert false, err.msg()
		panic(err)
	}
	assert t1.action == 'executed'
	assert t1.loop.fencing_token == 1

	// Competing host lease in workspace prevents execution (fenced).
	lease_dir := loop_lease_dir(ws, loop.id) or { panic(err) }
	lease_path := os.join_path(lease_dir, 'lease.json')
	os.write_file(lease_path, '{"lease_id":"other","fencing_token":7,"host_id":"other-host","pid":999,"proc_start_ticks":"99","acquired_at_wall":${base_wall},"heartbeat_wall":${base_wall + 80},"heartbeat_monotonic_ns":0,"expires_at_wall":${base_wall + 99999}}\n') or {
		panic(err)
	}
	fenced := store.tick_continuous_loop_at(loop.id, '', base_wall + 100,
		base_mono + i64(100) * 1_000_000_000, true) or {
		assert false, err.msg()
		panic(err)
	}
	assert fenced.action == 'fenced'
	assert fenced.loop.status == 'fenced'
	os.rm(lease_path) or {}

	// Forward sleep skew (wall jumped +7200s while monotonic jumped only +10s) marks missed_window, never burst-replay.
	skew_fwd := store.tick_continuous_loop_at(loop.id, '', base_wall + 7200,
		base_mono + i64(70) * 1_000_000_000, true) or {
		assert false, err.msg()
		panic(err)
	}
	assert skew_fwd.action == 'missed_window'
	assert skew_fwd.missed_detected == true
	assert skew_fwd.loop.missed_windows == 1

	// Backward NTP clock jump marks missed_window safely.
	skew_back := store.tick_continuous_loop_at(loop.id, '', base_wall + 1000,
		base_mono + i64(80) * 1_000_000_000, true) or {
		assert false, err.msg()
		panic(err)
	}
	assert skew_back.action == 'missed_window'
	assert skew_back.loop.missed_windows == 2

	// Global social pause immediately pauses loop ticks without running.
	_ = store.set_social_global_pause(true, 'paused for maintenance') or { panic(err) }
	paused_tick := store.tick_continuous_loop_at(loop.id, '', base_wall + 7300,
		base_mono + i64(170) * 1_000_000_000, true) or {
		assert false, err.msg()
		panic(err)
	}
	assert paused_tick.action == 'paused'
}

fn test_public_source_allowlist_canonical_projects_yaml_formats() {
	ws := social_test_temp_dir('veasel-social-pyaml')
	defer { os.rmdir_all(ws) or {} }

	yaml_text := 'projects:
  - name: hornero
    source: github.com/HorneroOS/hornero
    visibility: public
    social_enabled: true
  - name: veasel
    source: github.com/veasel-labs/veasel
    public_visibility: public
    social_enabled: true
  - name: client-secret
    source: github.com/private/client-secret
    visibility: private
    social_enabled: false
'
	os.write_file(os.join_path(ws, 'projects.yaml'), yaml_text) or { panic(err) }

	brand := SocialBrandProfile{
		id:                      'open-brand'
		owner:                   'ulisesjcf'
		public_source_allowlist: []string{}
	}
	// Unlisted repo fails closed when projects.yaml has no matching public social_enabled entry.
	assert is_public_source_allowed_in_workspace(ws, 'HorneroOS/hornero', brand) == true
	assert is_public_source_allowed_in_workspace(ws, 'veasel-labs/veasel', brand) == true
	assert is_public_source_allowed_in_workspace(ws, 'private/client-secret', brand) == false
	assert is_public_source_allowed_in_workspace(ws, 'nanlabs/any', brand) == false
	assert is_public_source_allowed_in_workspace(ws, 'unknown/unlisted-repo', brand) == false
	assert is_public_source_allowed_in_workspace(ws, '', brand) == false
}
