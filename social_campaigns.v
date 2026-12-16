module main

import crypto.sha256
import db.sqlite
import json2
import os
import time
import uuid
import veb

pub struct SocialCampaignItem {
pub:
	id                          string
	platform                    string
	account_id                  string @[json: 'account_id']
	brand_id                    string @[json: 'brand_id']
	intent_id                   string @[json: 'intent_id'; omitempty]
	creative_project_id         string @[json: 'creative_project_id'; omitempty]
	title                       string
	body                        string
	media_paths                 []string @[json: 'media_paths']
	content_hash                string   @[json: 'content_hash']
	idempotency_key             string   @[json: 'idempotency_key']
	status                      string // draft | review_pending | approved | scheduled | publishing | published | uncertain | cancelled | failed | missed_window
	scheduled_at                string   @[json: 'scheduled_at'; omitempty]
	published_at                string   @[json: 'published_at'; omitempty]
	external_post_id            string   @[json: 'external_post_id'; omitempty]
	external_url                string   @[json: 'external_url'; omitempty]
	lint_warnings               []string @[json: 'lint_warnings']
	cost_estimate_usd           f64      @[json: 'cost_estimate_usd']
	approval_revision_hash      string   @[json: 'approval_revision_hash'; omitempty]
	approval_invalidated_reason string   @[json: 'approval_invalidated_reason'; omitempty]
	youtube_video_id            string   @[json: 'youtube_video_id'; omitempty]
	upload_session_uri          string   @[json: 'upload_session_uri'; omitempty]
	bytes_uploaded              i64      @[json: 'bytes_uploaded'; omitempty]
	checkpoints_json            string   @[json: 'checkpoints_json'; omitempty]
	thumbnail_path              string   @[json: 'thumbnail_path'; omitempty]
	captions_paths              []string @[json: 'captions_paths'; omitempty]
	tags                        []string @[json: 'tags'; omitempty]
	visibility                  string   @[omitempty]
	error                       string   @[omitempty]
	created_at                  string   @[json: 'created_at']
	updated_at                  string   @[json: 'updated_at']
}

fn migrate_youtube_and_revision_approvals(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	for col in [
		['approval_revision_hash', "TEXT NOT NULL DEFAULT ''"],
		['approval_invalidated_reason', "TEXT NOT NULL DEFAULT ''"],
		['youtube_video_id', "TEXT NOT NULL DEFAULT ''"],
		['upload_session_uri', "TEXT NOT NULL DEFAULT ''"],
		['bytes_uploaded', 'INTEGER NOT NULL DEFAULT 0'],
		['checkpoints_json', "TEXT NOT NULL DEFAULT '{}'"],
		['thumbnail_path', "TEXT NOT NULL DEFAULT ''"],
		['captions_json', "TEXT NOT NULL DEFAULT '[]'"],
		['tags_json', "TEXT NOT NULL DEFAULT '[]'"],
		['visibility', "TEXT NOT NULL DEFAULT 'private'"],
	] {
		add_column_if_missing(db, 'social_campaigns', col[0], col[1])!
	}
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (60)')!
	db.commit()!
}

pub struct SocialPauseStatus {
pub:
	ok           bool
	paused       bool
	pause_reason string @[json: 'pause_reason'; omitempty]
	updated_at   string @[json: 'updated_at']
}

fn migrate_social_and_loops(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS social_global_state (
		id INTEGER PRIMARY KEY CHECK (id = 1),
		paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
		pause_reason TEXT NOT NULL DEFAULT '',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec("INSERT OR IGNORE INTO social_global_state (id, paused, pause_reason) VALUES (1, 0, '')")!
	db.exec("CREATE TABLE IF NOT EXISTS social_accounts (
		id TEXT PRIMARY KEY NOT NULL,
		platform TEXT NOT NULL,
		handle TEXT NOT NULL DEFAULT '',
		user_id TEXT NOT NULL DEFAULT '',
		verified INTEGER NOT NULL DEFAULT 0 CHECK (verified IN (0, 1)),
		auth_mode TEXT NOT NULL DEFAULT 'draft-only',
		status TEXT NOT NULL DEFAULT 'draft-only',
		paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
		auto_reply_enabled INTEGER NOT NULL DEFAULT 0 CHECK (auto_reply_enabled = 0 OR status = 'authorized'),
		metadata_json TEXT NOT NULL DEFAULT '{}',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS social_campaigns (
		id TEXT PRIMARY KEY NOT NULL,
		platform TEXT NOT NULL,
		account_id TEXT NOT NULL DEFAULT '',
		brand_id TEXT NOT NULL DEFAULT 'default',
		intent_id TEXT NOT NULL DEFAULT '',
		creative_project_id TEXT NOT NULL DEFAULT '',
		title TEXT NOT NULL,
		body TEXT NOT NULL,
		media_paths_json TEXT NOT NULL DEFAULT '[]',
		content_hash TEXT NOT NULL,
		idempotency_key TEXT NOT NULL UNIQUE,
		status TEXT NOT NULL CHECK (status IN ('draft', 'review_pending', 'approved', 'scheduled', 'publishing', 'published', 'uncertain', 'cancelled', 'failed', 'missed_window')),
		scheduled_at TEXT NOT NULL DEFAULT '',
		published_at TEXT NOT NULL DEFAULT '',
		external_post_id TEXT NOT NULL DEFAULT '',
		external_url TEXT NOT NULL DEFAULT '',
		lint_warnings_json TEXT NOT NULL DEFAULT '[]',
		cost_estimate_usd REAL NOT NULL DEFAULT 0,
		error TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS social_campaigns_status ON social_campaigns (status, scheduled_at, created_at DESC)')!
	db.exec('CREATE INDEX IF NOT EXISTS social_campaigns_hash ON social_campaigns (content_hash, created_at DESC)')!
	db.exec("CREATE TABLE IF NOT EXISTS social_metrics (
		id TEXT PRIMARY KEY NOT NULL,
		campaign_id TEXT NOT NULL DEFAULT '',
		platform TEXT NOT NULL,
		metric_name TEXT NOT NULL,
		metric_value REAL NOT NULL,
		source TEXT NOT NULL CHECK (source IN ('direct_api', 'estimate')),
		reported INTEGER NOT NULL CHECK (reported IN (0, 1)),
		window_label TEXT NOT NULL DEFAULT '',
		recorded_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS social_experiments (
		id TEXT PRIMARY KEY NOT NULL,
		hypothesis TEXT NOT NULL,
		variant_a TEXT NOT NULL,
		variant_b TEXT NOT NULL,
		metric_window TEXT NOT NULL DEFAULT '7d',
		sample_size INTEGER NOT NULL DEFAULT 0,
		outcome TEXT NOT NULL DEFAULT 'pending',
		reported INTEGER NOT NULL DEFAULT 0 CHECK (reported IN (0, 1)),
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS continuous_loops (
		id TEXT PRIMARY KEY NOT NULL,
		workspace TEXT NOT NULL DEFAULT '',
		name TEXT NOT NULL,
		cadence TEXT NOT NULL DEFAULT '1h',
		status TEXT NOT NULL CHECK (status IN ('idle', 'running', 'paused', 'fenced', 'missed_window', 'failed')),
		fencing_token INTEGER NOT NULL DEFAULT 0,
		last_run_wall INTEGER NOT NULL DEFAULT 0,
		next_due_wall INTEGER NOT NULL DEFAULT 0,
		last_heartbeat_wall INTEGER NOT NULL DEFAULT 0,
		last_heartbeat_mono_ns INTEGER NOT NULL DEFAULT 0,
		missed_windows INTEGER NOT NULL DEFAULT 0,
		checkpoint_json TEXT NOT NULL DEFAULT '{}',
		last_error TEXT NOT NULL DEFAULT '',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (55)')!
	db.commit()!
}

fn recover_interrupted_continuous_loops(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	_ = db.exec("UPDATE continuous_loops SET status = 'idle', last_error = 'Recovered from server restart', updated_at = CURRENT_TIMESTAMP WHERE status = 'running'")!
	db.commit()!
}

fn normalized_social_content_hash(body string) string {
	norm := body.trim_space().to_lower().fields().join(' ')
	return sha256.hexhash(norm)
}

fn compute_campaign_idempotency_key(platform string, account_id string, content_hash string, day_bucket string) string {
	return sha256.hexhash('${platform}|${account_id}|${content_hash}|${day_bucket}')
}

fn token_jaccard_similarity(a string, b string) f64 {
	mut sa := map[string]bool{}
	for tok in a.to_lower().fields() {
		sa[tok] = true
	}
	mut sb := map[string]bool{}
	for tok in b.to_lower().fields() {
		sb[tok] = true
	}
	if sa.len == 0 && sb.len == 0 {
		return 1.0
	}
	if sa.len == 0 || sb.len == 0 {
		return 0.0
	}
	mut inter := 0
	for k, _ in sa {
		if k in sb {
			inter++
		}
	}
	union_sz := sa.len + sb.len - inter
	return f64(inter) / f64(union_sz)
}

const social_campaign_select = 'SELECT id, platform, account_id, brand_id, intent_id, creative_project_id, title, body, media_paths_json, content_hash, idempotency_key, status, scheduled_at, published_at, external_post_id, external_url, lint_warnings_json, cost_estimate_usd, error, created_at, updated_at, approval_revision_hash, approval_invalidated_reason, youtube_video_id, upload_session_uri, bytes_uploaded, checkpoints_json, thumbnail_path, captions_json, tags_json, visibility FROM social_campaigns'

fn social_campaign_row(row sqlite.Row) SocialCampaignItem {
	media := json2.decode[[]string](row.val(8)) or { []string{} }
	warnings := json2.decode[[]string](row.val(16)) or { []string{} }
	caps := if row.vals.len > 28 {
		json2.decode[[]string](row.val(28)) or { []string{} }
	} else {
		[]string{}
	}
	tags := if row.vals.len > 29 {
		json2.decode[[]string](row.val(29)) or { []string{} }
	} else {
		[]string{}
	}
	return SocialCampaignItem{
		id:                          row.val(0)
		platform:                    row.val(1)
		account_id:                  row.val(2)
		brand_id:                    row.val(3)
		intent_id:                   row.val(4)
		creative_project_id:         row.val(5)
		title:                       row.val(6)
		body:                        row.val(7)
		media_paths:                 media
		content_hash:                row.val(9)
		idempotency_key:             row.val(10)
		status:                      row.val(11)
		scheduled_at:                row.val(12)
		published_at:                row.val(13)
		external_post_id:            row.val(14)
		external_url:                row.val(15)
		lint_warnings:               warnings
		cost_estimate_usd:           row.val(17).f64()
		error:                       row.val(18)
		created_at:                  row.val(19)
		updated_at:                  row.val(20)
		approval_revision_hash:      if row.vals.len > 21 { row.val(21) } else { '' }
		approval_invalidated_reason: if row.vals.len > 22 { row.val(22) } else { '' }
		youtube_video_id:            if row.vals.len > 23 { row.val(23) } else { '' }
		upload_session_uri:          if row.vals.len > 24 { row.val(24) } else { '' }
		bytes_uploaded:              if row.vals.len > 25 { row.val(25).i64() } else { 0 }
		checkpoints_json:            if row.vals.len > 26 { row.val(26) } else { '{}' }
		thumbnail_path:              if row.vals.len > 27 { row.val(27) } else { '' }
		captions_paths:              caps
		tags:                        tags
		visibility:                  if row.vals.len > 30 { row.val(30) } else { 'private' }
	}
}

fn hash_campaign_file_refs(base_root string, paths []string) string {
	if paths.len == 0 {
		return ''
	}
	mut digests := []string{cap: paths.len}
	for p in paths {
		clean := p.trim_space()
		if clean.len == 0 {
			continue
		}
		candidate := if os.is_abs_path(clean) {
			clean
		} else if base_root.len > 0 {
			os.join_path(base_root, clean)
		} else {
			clean
		}
		if os.is_file(candidate) && !os.is_link(candidate) {
			digests << (sha256_file_hex(candidate) or { 'unreadable:${clean}' })
		} else {
			digests << 'missing:${clean}'
		}
	}
	return sha256.hexhash(digests.join('|'))
}

fn (mut store Store) compute_campaign_revision_hash(workspace string, item SocialCampaignItem) string {
	mut base_root := workspace.trim_space()
	if base_root.len == 0 && item.creative_project_id.len > 0 {
		if cp := store.get_creative_project(item.creative_project_id) {
			base_root = cp.root_path
		}
	}
	artifact_sha := hash_campaign_file_refs(base_root, item.media_paths)
	thumb_sha := if item.thumbnail_path.len > 0 {
		hash_campaign_file_refs(base_root, [item.thumbnail_path])
	} else {
		''
	}
	captions_sha := hash_campaign_file_refs(base_root, item.captions_paths)
	vis := if item.visibility.len > 0 { item.visibility } else { 'private' }
	raw := [
		artifact_sha,
		item.account_id,
		item.title,
		item.body,
		item.tags.join(','),
		thumb_sha,
		captions_sha,
		vis,
		item.scheduled_at,
	].join('|')
	return sha256.hexhash(raw)
}

fn (mut store Store) approve_social_campaign_with_revision(workspace string, id string, expected_revision_hash string) !SocialCampaignItem {
	cur := store.get_social_campaign(id)!
	if cur.status !in ['draft', 'review_pending'] {
		return error('campaign cannot be approved from status ${cur.status}')
	}
	live_hash := store.compute_campaign_revision_hash(workspace, cur)
	if expected_revision_hash.trim_space().len > 0
		&& expected_revision_hash.trim_space() != live_hash {
		return error('revision conflict: campaign changed since render (expected=${expected_revision_hash}, current=${live_hash})')
	}
	now := time.utc().format_rfc3339()
	store.mu.lock()
	_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'approved', approval_revision_hash = ?, approval_invalidated_reason = '', error = '', updated_at = ? WHERE id = ?",
		[live_hash, now, id])!
	store.mu.unlock()
	store.publish_system_event('attention.updated', EventData{
		campaign_id:  id
		attention_id: 'social_publish:default:${id}'
		status:       'approved'
	})
	return store.get_social_campaign(id)
}

fn (mut store Store) verify_campaign_revision_before_dispatch(workspace string, id string) !SocialCampaignItem {
	cur := store.get_social_campaign(id)!
	if cur.approval_revision_hash.len == 0 {
		return cur
	}
	live_hash := store.compute_campaign_revision_hash(workspace, cur)
	if live_hash != cur.approval_revision_hash {
		now := time.utc().format_rfc3339()
		store.mu.lock()
		_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'review_pending', approval_revision_hash = ?, approval_invalidated_reason = 'artifact_modified_on_disk', error = 'Approved artifact or metadata changed on disk after approval; re-approval required', updated_at = ? WHERE id = ?",
			[live_hash, now, id])!
		store.mu.unlock()
		store.publish_system_event('attention.updated', EventData{
			campaign_id:  id
			attention_id: 'social_publish:default:${id}'
			status:       'review_pending'
		})
		return error('approval_invalidated_reason: artifact_modified_on_disk')
	}
	return cur
}

fn (mut store Store) get_social_global_pause() !SocialPauseStatus {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('SELECT paused, pause_reason, updated_at FROM social_global_state WHERE id = 1')!
	if rows.len != 1 {
		return SocialPauseStatus{
			ok:     true
			paused: false
		}
	}
	return SocialPauseStatus{
		ok:           true
		paused:       rows[0].val(0).int() == 1
		pause_reason: rows[0].val(1)
		updated_at:   rows[0].val(2)
	}
}

fn (mut store Store) set_social_global_pause(paused bool, reason string) !SocialPauseStatus {
	now := time.utc().format_rfc3339()
	p_flag := if paused { '1' } else { '0' }
	store.mu.lock()
	_ = store.db.exec_param_many('UPDATE social_global_state SET paused = ?, pause_reason = ?, updated_at = ? WHERE id = 1',
		[p_flag, reason.trim_space(), now])!
	store.mu.unlock()
	store.publish_system_event('social.paused', EventData{
		status: if paused { 'paused' } else { 'active' }
	})
	return store.get_social_global_pause()
}

fn (mut store Store) check_social_dispatch_allowed(account_id string) ! {
	global := store.get_social_global_pause()!
	if global.paused {
		return error('social dispatch blocked: global social pause is active (${global.pause_reason})')
	}
	if account_id.trim_space().len > 0 {
		acc := store.get_social_account(account_id)!
		if acc.paused {
			return error('social dispatch blocked: account ${account_id} is paused')
		}
	}
}

fn (mut store Store) list_social_campaigns() ![]SocialCampaignItem {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('${social_campaign_select} ORDER BY created_at DESC, id DESC LIMIT 200')!
	return rows.map(social_campaign_row(it))
}

fn (mut store Store) get_social_campaign(id string) !SocialCampaignItem {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('${social_campaign_select} WHERE id = ?', id)!
	if rows.len != 1 {
		return error('social campaign not found')
	}
	return social_campaign_row(rows[0])
}

fn (mut store Store) create_social_campaign(workspace string, platform string, account_id string,
	brand_id string, intent_id string, creative_project_id string, title string, body string,
	media_paths []string, source_ref string, idempotency_override string) !SocialCampaignItem {
	norm_plat := platform.trim_space().to_lower()
	_ := find_social_adapter(norm_plat) or { return error('unknown social platform: ${norm_plat}') }
	clean_title := title.trim_space()
	clean_body := body.trim_space()
	if clean_title.len == 0 || clean_body.len == 0 {
		return error('campaign title and body are required')
	}
	eff_brand_id := if brand_id.trim_space().len > 0 { brand_id.trim_space() } else { 'default' }
	brand := load_social_brand(workspace, eff_brand_id) or {
		default_social_brand_profile(eff_brand_id)
	}
	if source_ref.len > 0 && !is_public_source_allowed_in_workspace(workspace, source_ref, brand) {
		return error('source_ref "${source_ref}" blocked by public_source_allowlist')
	}
	lint := lint_social_copy(clean_body, brand, source_ref)
	if !lint.passed {
		reasons := lint.violations.map('${it.rule}: ${it.message}').join('; ')
		return error('editorial lint blocked draft: ${reasons}')
	}
	content_hash := normalized_social_content_hash(clean_body)
	day_bucket := time.utc().format_ss()[..10]
	idem_key := if idempotency_override.trim_space().len > 0 {
		idempotency_override.trim_space()
	} else {
		compute_campaign_idempotency_key(norm_plat, account_id, content_hash, day_bucket)
	}
	// Duplicate / similarity check against active/published items
	existing := store.list_social_campaigns()!
	for ex in existing {
		if ex.status == 'cancelled' {
			continue
		}
		if ex.idempotency_key == idem_key {
			return error('duplicate campaign blocked by idempotency_key (${ex.id})')
		}
		if ex.platform == norm_plat && ex.account_id == account_id {
			if ex.content_hash == content_hash || token_jaccard_similarity(ex.body, clean_body) >= 0.85 {
				return error('duplicate or near-duplicate social copy detected (matches ${ex.id})')
			}
		}
	}
	cost := estimate_social_action_cost(SocialCostEstimateInput{
		platform:   norm_plat
		text:       clean_body
		post_count: 1
		draft_only: account_id.len == 0
	}) or { SocialCostEstimateResult{} }
	now := time.utc().format_rfc3339()
	item := SocialCampaignItem{
		id:                  'cmp-${uuid.new_v4().str()[..12]}'
		platform:            norm_plat
		account_id:          account_id
		brand_id:            eff_brand_id
		intent_id:           intent_id
		creative_project_id: creative_project_id
		title:               clean_title
		body:                clean_body
		media_paths:         media_paths
		content_hash:        content_hash
		idempotency_key:     idem_key
		status:              'draft'
		cost_estimate_usd:   cost.estimated_cost_usd
		created_at:          now
		updated_at:          now
	}
	store.mu.lock()
	_ = store.db.exec_param_many('INSERT INTO social_campaigns (id, platform, account_id, brand_id, intent_id, creative_project_id, title, body, media_paths_json, content_hash, idempotency_key, status, scheduled_at, published_at, external_post_id, external_url, lint_warnings_json, cost_estimate_usd, error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[item.id, item.platform, item.account_id, item.brand_id, item.intent_id,
			item.creative_project_id, item.title, item.body, json2.encode(item.media_paths),
			item.content_hash, item.idempotency_key, item.status, '', '', '', '',
			json2.encode(item.lint_warnings), '${item.cost_estimate_usd:.4f}', '', item.created_at,
			item.updated_at])!
	store.mu.unlock()
	store.publish_system_event('social.campaign_updated', EventData{
		campaign_id: item.id
		status:      item.status
	})
	return item
}

fn (mut store Store) transition_social_campaign(id string, from_allowed []string, next_status string, scheduled_at string, err_msg string) !SocialCampaignItem {
	cur := store.get_social_campaign(id)!
	if cur.status !in from_allowed {
		return error('cannot transition campaign from ${cur.status} to ${next_status}')
	}
	now := time.utc().format_rfc3339()
	next_sched := if scheduled_at.len > 0 { scheduled_at } else { cur.scheduled_at }
	store.mu.lock()
	_ = store.db.exec_param_many('UPDATE social_campaigns SET status = ?, scheduled_at = ?, error = ?, updated_at = ? WHERE id = ?',
		[next_status, next_sched, err_msg, now, id])!
	store.mu.unlock()
	store.publish_system_event('social.campaign_updated', EventData{
		campaign_id: id
		status:      next_status
	})
	return store.get_social_campaign(id)
}

fn (mut store Store) cancel_social_campaign(id string) !SocialCampaignItem {
	cur := store.get_social_campaign(id)!
	if cur.status == 'publishing' {
		// Race with in-flight HTTP request: transition to uncertain for reconciliation!
		return store.transition_social_campaign(id, ['publishing'], 'uncertain', '',
			'Cancelled while external publish request was in flight; reconcile before retrying')
	}
	if cur.status in ['published', 'cancelled'] {
		return error('campaign is already terminal (${cur.status})')
	}
	return store.transition_social_campaign(id, ['draft', 'review_pending', 'approved', 'scheduled',
		'failed', 'missed_window', 'uncertain'], 'cancelled', '', 'Cancelled before dispatch')
}

fn (mut store Store) publish_social_campaign(workspace string, id string, dry_run bool) !SocialCampaignItem {
	cur := store.get_social_campaign(id)!
	if cur.status !in ['approved', 'scheduled'] {
		return error('campaign must be approved or scheduled before publish (current: ${cur.status})')
	}
	// Synchronous pause check immediately before any external write
	store.check_social_dispatch_allowed(cur.account_id)!
	// TOCTOU-safe disk re-hash check immediately before external write
	_ = store.verify_campaign_revision_before_dispatch(workspace, id)!
	// Re-run brand linter synchronously before publish
	brand := load_social_brand(workspace, cur.brand_id) or {
		default_social_brand_profile(cur.brand_id)
	}
	lint := lint_social_copy(cur.body, brand, '')
	if !lint.passed {
		return error('pre-publish editorial lint failed')
	}
	_ = store.transition_social_campaign(id, ['approved', 'scheduled'], 'publishing', '', '')!
	now := time.utc().format_rfc3339()
	if dry_run || cur.account_id.len == 0 {
		// Draft-Only / dry-run export: never fabricate external live post receipt
		store.mu.lock()
		_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'published', published_at = ?, external_post_id = ?, error = '', updated_at = ? WHERE id = ?",
			[now, 'draft-only:${cur.idempotency_key[..12]}', now, id])!
		store.mu.unlock()
		store.publish_system_event('social.campaign_updated', EventData{
			campaign_id: id
			status:      'published'
		})
		return store.get_social_campaign(id)
	}
	acc := store.get_social_account(cur.account_id)!
	if !acc.verified || acc.auth_mode == 'draft-only' {
		store.mu.lock()
		_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'published', published_at = ?, external_post_id = ?, error = 'Account unverified: exported in Draft-Only mode ($0)', updated_at = ? WHERE id = ?",
			[now, 'draft-only:${cur.idempotency_key[..12]}', now, id])!
		store.mu.unlock()
		return store.get_social_campaign(id)
	}
	// Live X API via xurl requires explicit non-dry-run verified account; fail closed if xurl absent
	xurl := os.find_abs_path_of_executable('xurl') or {
		return store.transition_social_campaign(id, ['publishing'], 'failed', '',
			'xurl not installed; use dry_run/draft-only mode')
	}
	payload := json2.encode({
		'text': cur.body
	})
	code, out := run_bounded_probe(xurl, ['-X', 'POST', '/2/tweets', '-d', payload]) or {
		return store.transition_social_campaign(id, ['publishing'], 'uncertain', '',
			'xurl invocation failed (${err.msg()}); status uncertain')
	}
	if code != 0 {
		return store.transition_social_campaign(id, ['publishing'], 'failed', '',
			'xurl returned exit ${code}: ${truncate_utf8_bytes(out, 240)}')
	}
	mut ext_id := 'x:${cur.idempotency_key[..12]}'
	if root := json2.decode[map[string]json2.Any](out) {
		if data_any := root['data'] {
			if data_any is map[string]json2.Any {
				parsed_id := json_string_field(data_any as map[string]json2.Any, 'id')
				if parsed_id.len > 0 {
					ext_id = parsed_id
				}
			}
		}
	}
	store.mu.lock()
	_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'published', published_at = ?, external_post_id = ?, updated_at = ? WHERE id = ?",
		[now, ext_id, now, id])!
	store.mu.unlock()
	return store.get_social_campaign(id)
}

fn (mut store Store) reconcile_uncertain_campaign(id string, confirmed_external_id string) !SocialCampaignItem {
	cur := store.get_social_campaign(id)!
	if cur.status != 'uncertain' {
		return error('campaign is not uncertain (current: ${cur.status})')
	}
	now := time.utc().format_rfc3339()
	if confirmed_external_id.trim_space().len > 0 {
		store.mu.lock()
		_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'published', published_at = ?, external_post_id = ?, error = '', updated_at = ? WHERE id = ?",
			[now, confirmed_external_id.trim_space(), now, id])!
		store.mu.unlock()
	} else {
		store.mu.lock()
		_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'cancelled', error = 'Reconciled: external post not found', updated_at = ? WHERE id = ?",
			[now, id])!
		store.mu.unlock()
	}
	return store.get_social_campaign(id)
}

// --- HTTP Routes ---

@['/v1/social/status'; get]
pub fn (app &App) get_social_status_route(mut ctx Context) veb.Result {
	mut store := app.store
	st := store.get_social_global_pause() or {
		return json_server_error(mut ctx, 'Unable to read social status')
	}
	return ctx.json(st)
}

@['/v1/social/pause'; post]
pub fn (app &App) pause_social_global_route(mut ctx Context) veb.Result {
	mut reason := 'Operator global pause'
	if ctx.req.data.trim_space().len > 0 {
		if fields := json2.decode[map[string]json2.Any](ctx.req.data) {
			r := json_string_field(fields, 'reason')
			if r.len > 0 {
				reason = r
			}
		}
	}
	mut store := app.store
	st := store.set_social_global_pause(true, reason) or {
		return json_server_error(mut ctx, 'Unable to pause social runtime')
	}
	return ctx.json(st)
}

@['/v1/social/resume'; post]
pub fn (app &App) resume_social_global_route(mut ctx Context) veb.Result {
	mut store := app.store
	st := store.set_social_global_pause(false, '') or {
		return json_server_error(mut ctx, 'Unable to resume social runtime')
	}
	return ctx.json(st)
}

@['/v1/social/campaigns'; get]
pub fn (app &App) list_social_campaigns_route(mut ctx Context) veb.Result {
	mut store := app.store
	items := store.list_social_campaigns() or {
		return json_server_error(mut ctx, 'Unable to list campaigns')
	}
	return ctx.json({
		'ok':        json2.Any(true)
		'campaigns': json2.decode[json2.Any](json2.encode(items)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/social/campaigns'; post]
pub fn (app &App) create_social_campaign_route(mut ctx Context) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected campaign JSON')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	platform := json_string_field(fields, 'platform')
	account_id := json_string_field(fields, 'account_id')
	brand_id := json_string_field(fields, 'brand_id')
	intent_id := json_string_field(fields, 'intent_id')
	creative_id := json_string_field(fields, 'creative_project_id')
	title := json_string_field(fields, 'title')
	body := json_string_field(fields, 'body')
	source_ref := json_string_field(fields, 'source_ref')
	idem := json_string_field(fields, 'idempotency_key')
	mut media := []string{}
	if mp := fields['media_paths'] {
		if mp is []json2.Any {
			for item in mp as []json2.Any {
				if item is string {
					media << item as string
				}
			}
		}
	}
	mut store := app.store
	created := store.create_social_campaign(ws, platform, account_id, brand_id, intent_id,
		creative_id, title, body, media, source_ref, idem) or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':       json2.Any(true)
		'campaign': json2.decode[json2.Any](json2.encode(created)) or { json2.Any('') }
	})
}

@['/v1/social/campaigns/from-creative'; post]
pub fn (app &App) create_campaign_from_creative_route(mut ctx Context) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with creative_project_id')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	creative_id := json_string_field(fields, 'creative_project_id')
	platform := json_string_field(fields, 'platform')
	account_id := json_string_field(fields, 'account_id')
	brand_id := json_string_field(fields, 'brand_id')
	body := json_string_field(fields, 'body')
	mut store := app.store
	proj := store.get_creative_project(creative_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'creative project not found'
		})
	}
	mut media := []string{}
	for art in proj.artifacts {
		if art.kind in ['export', 'thumbnail'] {
			media << art.rel_path
		}
	}
	created := store.create_social_campaign(ws, if platform.len > 0 { platform } else { 'x' },
		account_id, if brand_id.len > 0 { brand_id } else { proj.brand_id }, proj.intent_id,
		proj.id, 'Launch: ${proj.title}', if body.len > 0 {
			body
		} else {
			'Launching ${proj.title}.'
		}, media, '', '') or { return json_request_error(mut ctx, err.msg()) }
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':       json2.Any(true)
		'campaign': json2.decode[json2.Any](json2.encode(created)) or { json2.Any('') }
	})
}

@['/v1/social/campaigns/:id/submit-review'; post]
pub fn (app &App) submit_campaign_review_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	updated := store.transition_social_campaign(id, ['draft'], 'review_pending', '', '') or {
		if err.msg() == 'social campaign not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':       json2.Any(true)
		'campaign': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/social/campaigns/:id/approve'; post]
pub fn (app &App) approve_campaign_route(mut ctx Context, id string) veb.Result {
	mut expected_hash := ''
	if ctx.req.data.trim_space().len > 0 {
		if fields := json2.decode[map[string]json2.Any](ctx.req.data) {
			expected_hash = json_string_field(fields, 'expected_revision_hash')
		}
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	mut store := app.store
	updated := store.approve_social_campaign_with_revision(ws, id, expected_hash) or {
		if err.msg() == 'social campaign not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		if err.msg().starts_with('revision conflict:') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':       json2.Any(true)
		'campaign': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/social/campaigns/:id/schedule'; post]
pub fn (app &App) schedule_campaign_route(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with scheduled_at')
	}
	sched := json_string_field(fields, 'scheduled_at')
	if sched.len == 0 {
		return json_request_error(mut ctx, 'scheduled_at is required')
	}
	_ := time.parse_rfc3339(sched) or {
		return json_request_error(mut ctx, 'scheduled_at must be RFC 3339')
	}
	mut store := app.store
	updated := store.transition_social_campaign(id, ['approved', 'missed_window'], 'scheduled',
		sched, '') or {
		if err.msg() == 'social campaign not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':       json2.Any(true)
		'campaign': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/social/campaigns/:id/publish'; post]
pub fn (app &App) publish_campaign_route(mut ctx Context, id string) veb.Result {
	mut dry_run := true
	mut ws := ''
	if ctx.req.data.trim_space().len > 0 {
		if fields := json2.decode[map[string]json2.Any](ctx.req.data) {
			if dr := fields['dry_run'] {
				if dr is bool {
					dry_run = dr as bool
				}
			}
			ws = extract_workspace_from_query_or_body(ctx, ctx.req.data)
		}
	}
	mut store := app.store
	updated := store.publish_social_campaign(ws, id, dry_run) or {
		if err.msg() == 'social campaign not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':       json2.Any(true)
		'campaign': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/social/campaigns/:id/cancel'; post]
pub fn (app &App) cancel_campaign_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	updated := store.cancel_social_campaign(id) or {
		if err.msg() == 'social campaign not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':       json2.Any(true)
		'campaign': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/social/campaigns/:id/reconcile'; post]
pub fn (app &App) reconcile_campaign_route(mut ctx Context, id string) veb.Result {
	mut ext_id := ''
	if ctx.req.data.trim_space().len > 0 {
		if fields := json2.decode[map[string]json2.Any](ctx.req.data) {
			ext_id = json_string_field(fields, 'external_post_id')
		}
	}
	mut store := app.store
	updated := store.reconcile_uncertain_campaign(id, ext_id) or {
		if err.msg() == 'social campaign not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':       json2.Any(true)
		'campaign': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}
