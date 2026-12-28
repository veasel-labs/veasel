module main

import crypto.sha256
import db.sqlite
import json2
import net.http
import os
import time
import uuid
import veb

const valid_social_campaign_statuses = ['discovered', 'proposed', 'draft', 'review_pending', 'approved',
	'scheduled', 'dispatching', 'publishing', 'published', 'exported', 'simulated', 'rejected',
	'cancelled', 'failed', 'uncertain', 'missed_window']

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
	status                      string // discovered | proposed | draft | review_pending | approved | scheduled | dispatching | publishing | published | exported | simulated | rejected | cancelled | failed | uncertain | missed_window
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
	delivery_receipt_json       string   @[json: 'delivery_receipt_json'; omitempty]
	provider_adapter            string   @[json: 'provider_adapter'; omitempty]
	retry_count                 int      @[json: 'retry_count']
	next_retry_at               i64      @[json: 'next_retry_at']
	source_urls                 []string @[json: 'source_urls']
	content_category            string   @[json: 'content_category'; omitempty]
	workspace                   string   @[omitempty]
}

pub struct SocialCampaignCreateMeta {
pub:
	provider_adapter string
	source_urls      []string
	content_category string
	visibility       string
}

const social_campaigns_create_table_sql = "CREATE TABLE IF NOT EXISTS social_campaigns (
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
	idempotency_key TEXT NOT NULL,
	status TEXT NOT NULL CHECK (status IN ('discovered', 'proposed', 'draft', 'review_pending', 'approved', 'scheduled', 'dispatching', 'publishing', 'published', 'exported', 'simulated', 'rejected', 'cancelled', 'failed', 'uncertain', 'missed_window')),
	scheduled_at TEXT NOT NULL DEFAULT '',
	published_at TEXT NOT NULL DEFAULT '',
	external_post_id TEXT NOT NULL DEFAULT '',
	external_url TEXT NOT NULL DEFAULT '',
	lint_warnings_json TEXT NOT NULL DEFAULT '[]',
	cost_estimate_usd REAL NOT NULL DEFAULT 0,
	error TEXT NOT NULL DEFAULT '',
	created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
	approval_revision_hash TEXT NOT NULL DEFAULT '',
	approval_invalidated_reason TEXT NOT NULL DEFAULT '',
	youtube_video_id TEXT NOT NULL DEFAULT '',
	upload_session_uri TEXT NOT NULL DEFAULT '',
	bytes_uploaded INTEGER NOT NULL DEFAULT 0,
	checkpoints_json TEXT NOT NULL DEFAULT '{}',
	thumbnail_path TEXT NOT NULL DEFAULT '',
	captions_json TEXT NOT NULL DEFAULT '[]',
	tags_json TEXT NOT NULL DEFAULT '[]',
	visibility TEXT NOT NULL DEFAULT 'private',
	delivery_receipt_json TEXT NOT NULL DEFAULT '{}',
	provider_adapter TEXT NOT NULL DEFAULT '',
	retry_count INTEGER NOT NULL DEFAULT 0,
	next_retry_at INTEGER NOT NULL DEFAULT 0,
	source_urls_json TEXT NOT NULL DEFAULT '[]',
	content_category TEXT NOT NULL DEFAULT '',
	workspace TEXT NOT NULL DEFAULT ''
)"

const social_campaigns_all_columns = [
	'id',
	'platform',
	'account_id',
	'brand_id',
	'intent_id',
	'creative_project_id',
	'title',
	'body',
	'media_paths_json',
	'content_hash',
	'idempotency_key',
	'status',
	'scheduled_at',
	'published_at',
	'external_post_id',
	'external_url',
	'lint_warnings_json',
	'cost_estimate_usd',
	'error',
	'created_at',
	'updated_at',
	'approval_revision_hash',
	'approval_invalidated_reason',
	'youtube_video_id',
	'upload_session_uri',
	'bytes_uploaded',
	'checkpoints_json',
	'thumbnail_path',
	'captions_json',
	'tags_json',
	'visibility',
	'delivery_receipt_json',
	'provider_adapter',
	'retry_count',
	'next_retry_at',
	'source_urls_json',
	'content_category',
	'workspace',
]

fn ensure_social_campaigns_schema(mut db sqlite.DB) ! {
	rows := db.exec("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'social_campaigns'")!
	if rows.len == 0 {
		db.begin()!
		defer { db.rollback() or {} }
		db.exec(social_campaigns_create_table_sql)!
		db.exec('CREATE INDEX IF NOT EXISTS social_campaigns_status ON social_campaigns (status, scheduled_at, created_at DESC)')!
		db.exec('CREATE INDEX IF NOT EXISTS social_campaigns_hash ON social_campaigns (content_hash, created_at DESC)')!
		db.exec('CREATE INDEX IF NOT EXISTS social_campaigns_due ON social_campaigns (status, scheduled_at, next_retry_at)')!
		db.exec("CREATE UNIQUE INDEX IF NOT EXISTS social_campaigns_active_idem ON social_campaigns (idempotency_key) WHERE status NOT IN ('cancelled', 'rejected')")!
		db.commit()!
		return
	}
	table_sql := rows[0].val(0)
	needs_rebuild := !table_sql.contains("'simulated'") || !table_sql.contains("'exported'")
		|| !table_sql.contains("'dispatching'")
		|| table_sql.contains('idempotency_key TEXT NOT NULL UNIQUE')
	if needs_rebuild {
		info_rows := db.exec('PRAGMA table_info(social_campaigns)')!
		mut existing_cols := map[string]bool{}
		for r in info_rows {
			if r.vals.len > 1 {
				existing_cols[r.val(1)] = true
			}
		}
		mut copy_cols := []string{}
		for col in social_campaigns_all_columns {
			if existing_cols[col] {
				copy_cols << col
			}
		}
		db.begin()!
		defer { db.rollback() or {} }
		db.exec('DROP TABLE IF EXISTS social_campaigns_legacy_mig')!
		db.exec('ALTER TABLE social_campaigns RENAME TO social_campaigns_legacy_mig')!
		db.exec(social_campaigns_create_table_sql)!
		if copy_cols.len > 0 {
			cols_csv := copy_cols.join(', ')
			db.exec('INSERT INTO social_campaigns (${cols_csv}) SELECT ${cols_csv} FROM social_campaigns_legacy_mig')!
		}
		db.exec('DROP TABLE social_campaigns_legacy_mig')!
		db.exec('CREATE INDEX IF NOT EXISTS social_campaigns_status ON social_campaigns (status, scheduled_at, created_at DESC)')!
		db.exec('CREATE INDEX IF NOT EXISTS social_campaigns_hash ON social_campaigns (content_hash, created_at DESC)')!
		db.exec('CREATE INDEX IF NOT EXISTS social_campaigns_due ON social_campaigns (status, scheduled_at, next_retry_at)')!
		db.exec("CREATE UNIQUE INDEX IF NOT EXISTS social_campaigns_active_idem ON social_campaigns (idempotency_key) WHERE status NOT IN ('cancelled', 'rejected')")!
		db.commit()!
	}
	// Ensure any newly introduced columns exist even when table CHECK was already current.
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
		['delivery_receipt_json', "TEXT NOT NULL DEFAULT '{}'"],
		['provider_adapter', "TEXT NOT NULL DEFAULT ''"],
		['retry_count', 'INTEGER NOT NULL DEFAULT 0'],
		['next_retry_at', 'INTEGER NOT NULL DEFAULT 0'],
		['source_urls_json', "TEXT NOT NULL DEFAULT '[]'"],
		['content_category', "TEXT NOT NULL DEFAULT ''"],
		['workspace', "TEXT NOT NULL DEFAULT ''"],
	] {
		add_column_if_missing(db, 'social_campaigns', col[0], col[1])!
	}
	db.exec('CREATE INDEX IF NOT EXISTS social_campaigns_due ON social_campaigns (status, scheduled_at, next_retry_at)')!
	db.exec("CREATE UNIQUE INDEX IF NOT EXISTS social_campaigns_active_idem ON social_campaigns (idempotency_key) WHERE status NOT IN ('cancelled', 'rejected')")!
}

fn recover_interrupted_social_campaigns(mut db sqlite.DB) ! {
	if !sqlite_table_exists(db, 'social_campaigns') {
		return
	}
	db.begin()!
	defer { db.rollback() or {} }
	_ = db.exec("UPDATE social_campaigns SET status = 'uncertain', error = 'Recovered interrupted dispatch on server restart; reconcile before retrying', updated_at = CURRENT_TIMESTAMP WHERE status IN ('dispatching', 'publishing')")!
	db.commit()!
}

fn migrate_social_growth_runtime(mut db sqlite.DB) ! {
	ensure_social_campaigns_schema(mut db)!
	ensure_social_research_schema(mut db)!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (73)')!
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
	db.exec(social_campaigns_create_table_sql)!
	db.exec('CREATE INDEX IF NOT EXISTS social_campaigns_status ON social_campaigns (status, scheduled_at, created_at DESC)')!
	db.exec('CREATE INDEX IF NOT EXISTS social_campaigns_hash ON social_campaigns (content_hash, created_at DESC)')!
	db.exec('CREATE INDEX IF NOT EXISTS social_campaigns_due ON social_campaigns (status, scheduled_at, next_retry_at)')!
	db.exec("CREATE UNIQUE INDEX IF NOT EXISTS social_campaigns_active_idem ON social_campaigns (idempotency_key) WHERE status NOT IN ('cancelled', 'rejected')")!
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

const social_campaign_select = 'SELECT id, platform, account_id, brand_id, intent_id, creative_project_id, title, body, media_paths_json, content_hash, idempotency_key, status, scheduled_at, published_at, external_post_id, external_url, lint_warnings_json, cost_estimate_usd, error, created_at, updated_at, approval_revision_hash, approval_invalidated_reason, youtube_video_id, upload_session_uri, bytes_uploaded, checkpoints_json, thumbnail_path, captions_json, tags_json, visibility, delivery_receipt_json, provider_adapter, retry_count, next_retry_at, source_urls_json, content_category, workspace FROM social_campaigns'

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
	src_urls := if row.vals.len > 35 {
		json2.decode[[]string](row.val(35)) or { []string{} }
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
		delivery_receipt_json:       if row.vals.len > 31 { row.val(31) } else { '{}' }
		provider_adapter:            if row.vals.len > 32 { row.val(32) } else { '' }
		retry_count:                 if row.vals.len > 33 { row.val(33).int() } else { 0 }
		next_retry_at:               if row.vals.len > 34 { row.val(34).i64() } else { 0 }
		source_urls:                 src_urls
		content_category:            if row.vals.len > 36 { row.val(36) } else { '' }
		workspace:                   if row.vals.len > 37 { row.val(37) } else { '' }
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
	eff_ws := if workspace.trim_space().len > 0 { workspace.trim_space() } else { cur.workspace }
	live_hash := store.compute_campaign_revision_hash(eff_ws, cur)
	if expected_revision_hash.trim_space().len > 0
		&& expected_revision_hash.trim_space() != live_hash {
		return error('revision conflict: campaign changed since render (expected=${expected_revision_hash}, current=${live_hash})')
	}
	now := time.utc().format_rfc3339()
	store.mu.lock()
	_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'approved', approval_revision_hash = ?, approval_invalidated_reason = '', error = '', updated_at = ? WHERE id = ?",
		[live_hash, now, id]) or {
		store.mu.unlock()
		return err
	}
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
	eff_ws := if workspace.trim_space().len > 0 { workspace.trim_space() } else { cur.workspace }
	live_hash := store.compute_campaign_revision_hash(eff_ws, cur)
	if live_hash != cur.approval_revision_hash {
		now := time.utc().format_rfc3339()
		store.mu.lock()
		_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'review_pending', approval_revision_hash = ?, approval_invalidated_reason = 'artifact_modified_on_disk', error = 'Approved artifact or metadata changed on disk after approval; re-approval required', updated_at = ? WHERE id = ?",
			[live_hash, now, id]) or {
			store.mu.unlock()
			return err
		}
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
	rows := store.db.exec('SELECT paused, pause_reason, updated_at FROM social_global_state WHERE id = 1') or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	mut global_paused := false
	mut reason := ''
	mut updated_at := ''
	if rows.len == 1 {
		global_paused = rows[0].val(0).int() == 1
		reason = rows[0].val(1)
		updated_at = rows[0].val(2)
	}
	policy_paused := if pol := store.get_social_policy() { pol.paused } else { false }
	if !global_paused && policy_paused && reason.len == 0 {
		reason = 'social_policy pause is active'
	}
	return SocialPauseStatus{
		ok:           true
		paused:       global_paused || policy_paused
		pause_reason: reason
		updated_at:   updated_at
	}
}

fn (mut store Store) set_social_global_pause(paused bool, reason string) !SocialPauseStatus {
	now := time.utc().format_rfc3339()
	p_flag := if paused { '1' } else { '0' }
	store.mu.lock()
	_ = store.db.exec_param_many('UPDATE social_global_state SET paused = ?, pause_reason = ?, updated_at = ? WHERE id = 1',
		[p_flag, reason.trim_space(), now]) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	store.publish_system_event('social.paused', EventData{
		status: if paused { 'paused' } else { 'active' }
	})
	return store.get_social_global_pause()
}

fn (mut store Store) check_social_dispatch_allowed(account_id string) ! {
	store.mu.lock()
	rows := store.db.exec('SELECT paused, pause_reason FROM social_global_state WHERE id = 1') or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	if rows.len == 1 && rows[0].val(0).int() == 1 {
		return error('social dispatch blocked: global social pause is active (${rows[0].val(1)})')
	}
	if policy := store.get_social_policy() {
		if policy.paused {
			return error('social dispatch blocked: social_policy pause is active')
		}
	}
	if account_id.trim_space().len > 0 {
		acc := store.get_social_account(account_id)!
		if acc.paused {
			return error('social dispatch blocked: account ${account_id} is paused')
		}
	}
}

fn (mut store Store) enforce_social_intent_constraints(intent_id string, platform string, source_ref string, exclude_campaign_id string) ! {
	clean_intent := intent_id.trim_space()
	if clean_intent.len == 0 {
		return
	}
	intent := store.get_intent(clean_intent)!
	if intent.status != 'active' {
		return error('linked intent "${intent.id}" is not active (status: ${intent.status})')
	}
	norm_plat := platform.trim_space().to_lower()
	for ex in intent.constraints.channel_exclusions {
		if ex.trim_space().to_lower() == norm_plat {
			return error('platform "${norm_plat}" is excluded by intent "${intent.id}"')
		}
	}
	if intent.constraints.public_source_allowlist.len > 0 {
		clean_ref := source_ref.trim_space()
		if clean_ref.len > 0 || exclude_campaign_id.len == 0 {
			if clean_ref.len == 0 {
				return error('source_ref is required by intent "${intent.id}" public_source_allowlist')
			}
			mut matched := false
			for allowed in intent.constraints.public_source_allowlist {
				if public_source_matches_allowlist_entry(clean_ref, allowed) {
					matched = true
					break
				}
			}
			if !matched {
				return error('source_ref "${clean_ref}" blocked by intent "${intent.id}" public_source_allowlist')
			}
		}
	}
	if intent.constraints.max_daily_posts > 0 {
		day_prefix := time.utc().format_ss()[..10]
		store.mu.lock()
		count_rows := store.db.exec_param_many("SELECT COUNT(*) FROM social_campaigns WHERE intent_id = ? AND status NOT IN ('cancelled', 'rejected', 'failed') AND substr(created_at, 1, 10) = ? AND id != ?",
			[clean_intent, day_prefix, exclude_campaign_id]) or {
			store.mu.unlock()
			return err
		}
		store.mu.unlock()
		today_count := if count_rows.len == 1 { count_rows[0].val(0).int() } else { 0 }
		if today_count >= intent.constraints.max_daily_posts {
			return error('intent "${intent.id}" max_daily_posts (${intent.constraints.max_daily_posts}) reached')
		}
	}
}

fn (mut store Store) list_social_campaigns() ![]SocialCampaignItem {
	return store.list_social_campaigns_filtered('')
}

fn (mut store Store) list_social_campaigns_filtered(status_filter string) ![]SocialCampaignItem {
	store.mu.lock()
	defer { store.mu.unlock() }
	clean_st := status_filter.trim_space().to_lower()
	rows := if clean_st.len > 0 {
		store.db.exec_param('${social_campaign_select} WHERE status = ? ORDER BY created_at DESC, id DESC LIMIT 200',
			clean_st)!
	} else {
		store.db.exec('${social_campaign_select} ORDER BY created_at DESC, id DESC LIMIT 200')!
	}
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
	return store.create_social_campaign_with_meta(workspace, platform, account_id, brand_id,
		intent_id, creative_project_id, title, body, media_paths, source_ref, idempotency_override,
		SocialCampaignCreateMeta{})
}

fn (mut store Store) create_social_campaign_with_meta(workspace string, platform string, account_id string,
	brand_id string, intent_id string, creative_project_id string, title string, body string,
	media_paths []string, source_ref string, idempotency_override string, meta SocialCampaignCreateMeta) !SocialCampaignItem {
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
	// Enforce social_policy blocked_patterns across title, body, source_ref, and source_urls.
	policy := store.get_social_policy() or { SocialPolicy{} }
	if matches_social_blocked_patterns(clean_title, policy.blocked_patterns)
		|| matches_social_blocked_patterns(clean_body, policy.blocked_patterns)
		|| matches_social_blocked_patterns(source_ref, policy.blocked_patterns) {
		return error('campaign blocked by social_policy blocked_patterns')
	}
	for u in meta.source_urls {
		clean_u := u.trim_space()
		if clean_u.len == 0 {
			continue
		}
		if is_private_or_forbidden_source_ref(clean_u)
			|| matches_social_blocked_patterns(clean_u, policy.blocked_patterns) {
			return error('source_url "${clean_u}" blocked by private/forbidden policy')
		}
	}
	clean_source_ref := source_ref.trim_space()
	// Fail-closed public-source allowlist enforcement.
	if clean_source_ref.len > 0 {
		if !store.is_public_source_allowed(workspace, clean_source_ref, brand) {
			return error('source_ref "${clean_source_ref}" blocked by public_source_allowlist')
		}
	} else if account_id.trim_space().len > 0 || creative_project_id.trim_space().len > 0 {
		return error('source_ref is required and must match public_source_allowlist for public campaigns')
	}
	// Enforce linked intent constraints (status, allowlist, channel exclusions, daily cap).
	store.enforce_social_intent_constraints(intent_id, norm_plat, clean_source_ref, '')!
	lint := lint_social_copy(clean_body, brand, clean_source_ref)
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
	// Direct SQL duplicate & 30-day window check (never bounded by a 200-row list limit).
	cutoff_30d := time.unix(time.utc().unix() - i64(30) * 86400).format_rfc3339()
	store.mu.lock()
	idem_rows := store.db.exec_param("SELECT id FROM social_campaigns WHERE idempotency_key = ? AND status NOT IN ('cancelled', 'rejected') LIMIT 1",
		idem_key) or {
		store.mu.unlock()
		return err
	}
	hash_rows := store.db.exec_param_many("SELECT id FROM social_campaigns WHERE platform = ? AND content_hash = ? AND status NOT IN ('cancelled', 'rejected') AND created_at >= ? LIMIT 1",
		[norm_plat, content_hash, cutoff_30d]) or {
		store.mu.unlock()
		return err
	}
	recent_rows := store.db.exec_param_many("SELECT id, body FROM social_campaigns WHERE platform = ? AND status NOT IN ('cancelled', 'rejected') AND created_at >= ? ORDER BY created_at DESC",
		[norm_plat, cutoff_30d]) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	if idem_rows.len > 0 {
		return error('duplicate campaign blocked by idempotency_key (${idem_rows[0].val(0)})')
	}
	if hash_rows.len > 0 {
		return error('duplicate social copy detected on ${norm_plat} (matches ${hash_rows[0].val(0)})')
	}
	for rr in recent_rows {
		if token_jaccard_similarity(rr.val(1), clean_body) >= 0.85 {
			return error('duplicate or near-duplicate social copy detected (matches ${rr.val(0)})')
		}
	}
	// Cross-provider duplicate guard against imported external schedules.
	if ext_dup := store.find_external_schedule_duplicate(norm_plat, content_hash, clean_body) {
		return error('duplicate conflict with external schedule (provider=${ext_dup.provider}, external_id=${ext_dup.external_id}, id=${ext_dup.id})')
	}
	cost := estimate_social_action_cost(SocialCostEstimateInput{
		platform:   norm_plat
		text:       clean_body
		post_count: 1
		draft_only: account_id.len == 0
	}) or { SocialCostEstimateResult{} }
	now := time.utc().format_rfc3339()
	eff_adapter := meta.provider_adapter.trim_space().to_lower()
	eff_vis := if meta.visibility.trim_space().len > 0 {
		meta.visibility.trim_space()
	} else {
		'private'
	}
	item := SocialCampaignItem{
		id:                    'cmp-${uuid.new_v4().str()[..12]}'
		platform:              norm_plat
		account_id:            account_id
		brand_id:              eff_brand_id
		intent_id:             intent_id
		creative_project_id:   creative_project_id
		title:                 clean_title
		body:                  clean_body
		media_paths:           media_paths
		content_hash:          content_hash
		idempotency_key:       idem_key
		status:                'draft'
		cost_estimate_usd:     cost.estimated_cost_usd
		visibility:            eff_vis
		created_at:            now
		updated_at:            now
		delivery_receipt_json: '{}'
		provider_adapter:      eff_adapter
		source_urls:           meta.source_urls
		content_category:      meta.content_category.trim_space()
		workspace:             workspace.trim_space()
	}
	store.mu.lock()
	_ = store.db.exec_param_many('INSERT INTO social_campaigns (id, platform, account_id, brand_id, intent_id, creative_project_id, title, body, media_paths_json, content_hash, idempotency_key, status, scheduled_at, published_at, external_post_id, external_url, lint_warnings_json, cost_estimate_usd, error, created_at, updated_at, visibility, delivery_receipt_json, provider_adapter, retry_count, next_retry_at, source_urls_json, content_category, workspace) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)',
		[item.id, item.platform, item.account_id, item.brand_id, item.intent_id,
			item.creative_project_id, item.title, item.body, json2.encode(item.media_paths),
			item.content_hash, item.idempotency_key, item.status, '', '', '', '',
			json2.encode(item.lint_warnings), '${item.cost_estimate_usd:.4f}', '', item.created_at,
			item.updated_at, item.visibility, item.delivery_receipt_json, item.provider_adapter,
			json2.encode(item.source_urls), item.content_category, item.workspace]) or {
		store.mu.unlock()
		return err
	}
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
		[next_status, next_sched, err_msg, now, id]) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	store.publish_system_event('social.campaign_updated', EventData{
		campaign_id: id
		status:      next_status
	})
	return store.get_social_campaign(id)
}

fn (mut store Store) schedule_social_campaign(id string, scheduled_at string) !SocialCampaignItem {
	return store.schedule_social_campaign_in_workspace('', id, scheduled_at)
}

fn (mut store Store) schedule_social_campaign_in_workspace(workspace string, id string, scheduled_at string) !SocialCampaignItem {
	cur := store.get_social_campaign(id)!
	_ := time.parse_rfc3339(scheduled_at) or {
		return error('scheduled_at must be RFC 3339')
	}
	store.enforce_social_intent_constraints(cur.intent_id, cur.platform, '', cur.id)!
	if cur.status !in ['approved', 'missed_window'] {
		return error('cannot transition campaign from ${cur.status} to scheduled')
	}
	eff_ws := if workspace.trim_space().len > 0 { workspace.trim_space() } else { cur.workspace }
	// Verify disk/metadata integrity before accepting schedule, then re-bind approval hash to the scheduled slot.
	_ = store.verify_campaign_revision_before_dispatch(eff_ws, id)!
	next_hash := if cur.approval_revision_hash.len > 0 {
		store.compute_campaign_revision_hash(eff_ws, SocialCampaignItem{
			...cur
			scheduled_at: scheduled_at
		})
	} else {
		''
	}
	now := time.utc().format_rfc3339()
	store.mu.lock()
	_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'scheduled', scheduled_at = ?, approval_revision_hash = ?, retry_count = 0, next_retry_at = 0, error = '', updated_at = ? WHERE id = ?",
		[scheduled_at, next_hash, now, id]) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	store.publish_system_event('social.campaign_updated', EventData{
		campaign_id: id
		status:      'scheduled'
	})
	return store.get_social_campaign(id)
}

fn (mut store Store) cancel_social_campaign(id string) !SocialCampaignItem {
	cur := store.get_social_campaign(id)!
	if cur.status in ['publishing', 'dispatching'] {
		// Race with in-flight HTTP request: transition to uncertain for reconciliation!
		return store.transition_social_campaign(id, ['publishing', 'dispatching'], 'uncertain',
			'', 'Cancelled while external publish request was in flight; reconcile before retrying')
	}
	if cur.status in ['published', 'cancelled'] {
		return error('campaign is already terminal (${cur.status})')
	}
	return store.transition_social_campaign(id, ['discovered', 'proposed', 'draft', 'review_pending',
		'approved', 'scheduled', 'failed', 'missed_window', 'uncertain', 'simulated', 'exported',
		'rejected'], 'cancelled', '', 'Cancelled before dispatch')
}

fn (mut store Store) finalize_campaign_delivery(id string, status string, published_at string, external_post_id string, external_url string, receipt_json string, err_msg string) !SocialCampaignItem {
	now := time.utc().format_rfc3339()
	store.mu.lock()
	_ = store.db.exec_param_many('UPDATE social_campaigns SET status = ?, published_at = ?, external_post_id = ?, external_url = ?, delivery_receipt_json = ?, error = ?, updated_at = ? WHERE id = ?',
		[status, published_at, external_post_id, external_url, receipt_json, err_msg, now, id]) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	store.publish_system_event('social.campaign_updated', EventData{
		campaign_id: id
		status:      status
	})
	return store.get_social_campaign(id)
}

fn (mut store Store) dispatch_x_live_campaign(cur SocialCampaignItem, now_iso string) !SocialCampaignItem {
	env_xurl := os.getenv('VEASEL_XURL_BIN').trim_space()
	xurl := if env_xurl.len > 0 {
		env_xurl
	} else {
		os.find_abs_path_of_executable('xurl') or {
			receipt := json2.encode({
				'mode':     json2.Any('live')
				'provider': json2.Any('x')
				'verified': json2.Any(false)
				'reason':   json2.Any('xurl binary not installed')
			})
			return store.finalize_campaign_delivery(cur.id, 'failed', '', '', '', receipt,
				'xurl not installed; use dry_run/draft-only mode')
		}
	}
	payload := json2.encode({
		'text': cur.body
	})
	code, out := run_bounded_probe(xurl, ['-X', 'POST', '/2/tweets', '-d', payload]) or {
		receipt := json2.encode({
			'mode':     json2.Any('live')
			'provider': json2.Any('x')
			'verified': json2.Any(false)
			'reason':   json2.Any('xurl invocation error: ${err.msg()}')
		})
		return store.finalize_campaign_delivery(cur.id, 'uncertain', '', '', '', receipt,
			'xurl invocation failed (${err.msg()}); status uncertain')
	}
	if code != 0 {
		receipt := json2.encode({
			'mode':      json2.Any('live')
			'provider':  json2.Any('x')
			'verified':  json2.Any(false)
			'exit_code': json2.Any(code)
			'output':    json2.Any(truncate_utf8_bytes(out, 240))
		})
		return store.finalize_campaign_delivery(cur.id, 'failed', '', '', '', receipt,
			'xurl returned exit ${code}: ${truncate_utf8_bytes(out, 240)}')
	}
	// Never fabricate synthetic post IDs: require a real non-empty data.id from xurl JSON.
	mut ext_id := ''
	if root := json2.decode[map[string]json2.Any](out) {
		if data_any := root['data'] {
			if data_any is map[string]json2.Any {
				ext_id = json_string_field(data_any as map[string]json2.Any, 'id').trim_space()
			}
		}
	}
	if ext_id.len == 0 {
		receipt := json2.encode({
			'mode':        json2.Any('live')
			'provider':    json2.Any('x')
			'verified':    json2.Any(false)
			'reason':      json2.Any('xurl exited 0 without parseable non-empty data.id')
			'raw_preview': json2.Any(truncate_utf8_bytes(out, 240))
		})
		return store.finalize_campaign_delivery(cur.id, 'uncertain', '', '', '', receipt,
			'xurl exited 0 without parseable data.id; reconcile before retrying')
	}
	receipt := json2.encode({
		'mode':             json2.Any('live')
		'provider':         json2.Any('x')
		'verified':         json2.Any(true)
		'external_post_id': json2.Any(ext_id)
		'published_at':     json2.Any(now_iso)
	})
	return store.finalize_campaign_delivery(cur.id, 'published', now_iso, ext_id,
		'https://x.com/i/status/${ext_id}', receipt, '')
}

fn (mut store Store) dispatch_buffer_live_campaign(cur SocialCampaignItem, acc SocialAccount, now_iso string, buffer_mode_override string) !SocialCampaignItem {
	if !has_buffer_api_token() {
		receipt := json2.encode({
			'mode':     json2.Any('draft_only')
			'provider': json2.Any('buffer')
			'verified': json2.Any(false)
			'reason':   json2.Any('Buffer API token not configured ($0)')
		})
		return store.finalize_campaign_delivery(cur.id, 'exported', '', '', '', receipt,
			'Buffer API token not configured: exported in Draft-Only mode ($0)')
	}
	now_unix := time.utc().unix()
	mut mode := buffer_mode_override.trim_space()
	save_to_draft := mode.to_lower() in ['savetodraft', 'draft']
	if save_to_draft {
		mode = 'addToQueue'
	}
	mut due_at := ''
	if mode.len == 0 {
		if cur.scheduled_at.len > 0 {
			if sched_unix := parse_scheduler_timestamp_unix(cur.scheduled_at) {
				if sched_unix > now_unix {
					mode = 'customScheduled'
					due_at = cur.scheduled_at
				}
			}
		}
		if mode.len == 0 {
			mode = if cur.visibility == 'queue' { 'addToQueue' } else { 'shareNow' }
		}
	} else if mode == 'customScheduled' && cur.scheduled_at.len > 0 {
		due_at = cur.scheduled_at
	}
	channel_id := if acc.user_id.trim_space().len > 0 {
		acc.user_id.trim_space()
	} else {
		acc.id
	}
	mut input_obj := map[string]json2.Any{}
	input_obj['channelId'] = json2.Any(channel_id)
	input_obj['text'] = json2.Any(cur.body)
	input_obj['schedulingType'] = json2.Any('automatic')
	input_obj['mode'] = json2.Any(mode)
	if save_to_draft {
		input_obj['saveToDraft'] = json2.Any(true)
	}
	if due_at.len > 0 {
		input_obj['dueAt'] = json2.Any(due_at)
	}
	mutation := 'mutation CreatePost(\$input: CreatePostInput!) { createPost(input: \$input) { __typename ... on PostActionSuccess { post { id status } } ... on MutationError { message } } }'
	resp := buffer_graphql_post(mutation, {
		'input': json2.Any(input_obj)
	}) or {
		// Only pre-commit connection refusal is safe to retry; ambiguous mid-flight transport errors must become 'uncertain'.
		low_err := err.msg().to_lower()
		is_pre_commit := low_err.contains('connection refused')
		next_status := if is_pre_commit { 'failed' } else { 'uncertain' }
		err_prefix := if is_pre_commit {
			'transient_connection_refused'
		} else {
			'ambiguous_network_error'
		}
		receipt := json2.encode({
			'mode':     json2.Any('live')
			'provider': json2.Any('buffer')
			'verified': json2.Any(false)
			'reason':   json2.Any('network error: ${err.msg()}')
		})
		return store.finalize_campaign_delivery(cur.id, next_status, '', '', '', receipt,
			'${err_prefix}: Buffer GraphQL request failed (${err.msg()})')
	}
	if resp.status_code == 429 || resp.status_code >= 500 {
		receipt := json2.encode({
			'mode':        json2.Any('live')
			'provider':    json2.Any('buffer')
			'verified':    json2.Any(false)
			'status_code': json2.Any(resp.status_code)
		})
		return store.finalize_campaign_delivery(cur.id, 'failed', '', '', '', receipt,
			'transient_http_${resp.status_code}: Buffer GraphQL HTTP ${resp.status_code}')
	}
	if resp.status_code !in [200, 201] {
		receipt := json2.encode({
			'mode':        json2.Any('live')
			'provider':    json2.Any('buffer')
			'verified':    json2.Any(false)
			'status_code': json2.Any(resp.status_code)
			'body':        json2.Any(truncate_utf8_bytes(resp.body, 240))
		})
		return store.finalize_campaign_delivery(cur.id, 'failed', '', '', '', receipt,
			'Buffer GraphQL HTTP ${resp.status_code}: ${truncate_utf8_bytes(resp.body, 200)}')
	}
	root := json2.decode[map[string]json2.Any](resp.body) or {
		receipt := json2.encode({
			'mode':     json2.Any('live')
			'provider': json2.Any('buffer')
			'verified': json2.Any(false)
			'reason':   json2.Any('Buffer 2xx returned unparseable JSON')
		})
		return store.finalize_campaign_delivery(cur.id, 'uncertain', '', '', '', receipt,
			'Buffer HTTP 2xx returned invalid JSON; reconcile before retrying')
	}
	// Check top-level GraphQL errors.
	if errs_any := root['errors'] {
		if errs_any is []json2.Any && (errs_any as []json2.Any).len > 0 {
			mut msg := 'Buffer GraphQL error'
			first := (errs_any as []json2.Any)[0]
			if first is map[string]json2.Any {
				m := json_string_field(first as map[string]json2.Any, 'message')
				if m.len > 0 {
					msg = m
				}
			}
			receipt := json2.encode({
				'mode':     json2.Any('live')
				'provider': json2.Any('buffer')
				'verified': json2.Any(false)
				'error':    json2.Any(msg)
			})
			return store.finalize_campaign_delivery(cur.id, 'failed', '', '', '', receipt,
				'Buffer MutationError: ${msg}')
		}
	}
	mut post_id := ''
	mut mut_err := ''
	if data_any := root['data'] {
		if data_any is map[string]json2.Any {
			if cp_any := (data_any as map[string]json2.Any)['createPost'] {
				if cp_any is map[string]json2.Any {
					cpm := cp_any as map[string]json2.Any
					typename := json_string_field(cpm, '__typename')
					msg := json_string_field(cpm, 'message')
					if typename == 'MutationError' || msg.len > 0 {
						mut_err = if msg.len > 0 { msg } else { 'Buffer MutationError' }
					}
					if p_any := cpm['post'] {
						if p_any is map[string]json2.Any {
							post_id = json_string_field(p_any as map[string]json2.Any,
								'id').trim_space()
						}
					}
				}
			}
		}
	}
	if mut_err.len > 0 {
		receipt := json2.encode({
			'mode':     json2.Any('live')
			'provider': json2.Any('buffer')
			'verified': json2.Any(false)
			'error':    json2.Any(mut_err)
		})
		return store.finalize_campaign_delivery(cur.id, 'failed', '', '', '', receipt,
			'Buffer MutationError: ${mut_err}')
	}
	if post_id.len == 0 {
		receipt := json2.encode({
			'mode':        json2.Any('live')
			'provider':    json2.Any('buffer')
			'verified':    json2.Any(false)
			'reason':      json2.Any('Buffer 2xx omitted post.id and MutationError')
			'raw_preview': json2.Any(truncate_utf8_bytes(resp.body, 240))
		})
		return store.finalize_campaign_delivery(cur.id, 'uncertain', '', '', '', receipt,
			'Buffer HTTP 2xx lacked post.id and MutationError; reconcile before retrying')
	}
	if save_to_draft {
		receipt := json2.encode({
			'mode':               json2.Any('buffer_draft')
			'buffer_draft_id':    json2.Any(post_id)
			'buffer_mode':        json2.Any('saveToDraft')
			'channel_id':         json2.Any(channel_id)
			'provider':           json2.Any('buffer')
			'verified':           json2.Any(true)
			'published_publicly': json2.Any(false)
		})
		return store.finalize_campaign_delivery(cur.id, 'exported', '', '', '', receipt, '')
	}
	if mode in ['addToQueue', 'customScheduled'] {
		receipt := json2.encode({
			'mode':           json2.Any('buffer_queued')
			'buffer_post_id': json2.Any(post_id)
			'buffer_mode':    json2.Any(mode)
			'provider':       json2.Any('buffer')
			'verified':       json2.Any(true)
		})
		return store.finalize_campaign_delivery(cur.id, 'scheduled', '', post_id, '', receipt, '')
	}
	receipt := json2.encode({
		'mode':           json2.Any('live')
		'buffer_post_id': json2.Any(post_id)
		'buffer_mode':    json2.Any('shareNow')
		'provider':       json2.Any('buffer')
		'verified':       json2.Any(true)
		'published_at':   json2.Any(now_iso)
	})
	return store.finalize_campaign_delivery(cur.id, 'published', now_iso, post_id, '', receipt, '')
}

fn (mut store Store) dispatch_linkedin_live_campaign(cur SocialCampaignItem, acc SocialAccount, now_iso string) !SocialCampaignItem {
	token := linkedin_access_token()
	if token.len == 0 {
		receipt := json2.encode({
			'mode':     json2.Any('draft_only')
			'provider': json2.Any('linkedin')
			'verified': json2.Any(false)
			'reason':   json2.Any('LinkedIn access token not configured ($0)')
		})
		return store.finalize_campaign_delivery(cur.id, 'exported', '', '', '', receipt,
			'LinkedIn access token not configured: exported in Draft-Only mode ($0)')
	}
	author_urn := if acc.user_id.starts_with('urn:li:') {
		acc.user_id
	} else if acc.user_id.trim_space().len > 0 {
		'urn:li:person:${acc.user_id.trim_space()}'
	} else {
		''
	}
	if author_urn.len == 0 {
		receipt := json2.encode({
			'mode':     json2.Any('live')
			'provider': json2.Any('linkedin')
			'verified': json2.Any(false)
			'reason':   json2.Any('LinkedIn account missing verified person URN')
		})
		return store.finalize_campaign_delivery(cur.id, 'failed', '', '', '', receipt,
			'LinkedIn account missing verified person URN; run verify first')
	}
	payload := {
		'author':                    json2.Any(author_urn)
		'commentary':                json2.Any(cur.body)
		'visibility':                json2.Any('PUBLIC')
		'distribution':              json2.Any({
			'feedDistribution':               json2.Any('MAIN_FEED')
			'targetEntities':                 json2.Any([]json2.Any{})
			'thirdPartyDistributionChannels': json2.Any([]json2.Any{})
		})
		'lifecycleState':            json2.Any('PUBLISHED')
		'isReshareDisabledByAuthor': json2.Any(false)
	}
	mut req := http.Request{
		url:    '${linkedin_api_base()}/rest/posts'
		method: .post
		data:   json2.encode(payload)
	}
	req.add_header(.authorization, 'Bearer ${token}')
	req.add_header(.content_type, 'application/json')
	req.add_custom_header('Linkedin-Version', linkedin_api_version()) or {}
	req.add_custom_header('X-Restli-Protocol-Version', '2.0.0') or {}
	resp := req.do() or {
		low_err := err.msg().to_lower()
		is_pre_commit := low_err.contains('connection refused')
		next_status := if is_pre_commit { 'failed' } else { 'uncertain' }
		err_prefix := if is_pre_commit {
			'transient_connection_refused'
		} else {
			'ambiguous_network_error'
		}
		receipt := json2.encode({
			'mode':     json2.Any('live')
			'provider': json2.Any('linkedin')
			'verified': json2.Any(false)
			'reason':   json2.Any('network error: ${err.msg()}')
		})
		return store.finalize_campaign_delivery(cur.id, next_status, '', '', '', receipt,
			'${err_prefix}: LinkedIn Posts API request failed (${err.msg()})')
	}
	if resp.status_code == 429 || resp.status_code >= 500 {
		receipt := json2.encode({
			'mode':        json2.Any('live')
			'provider':    json2.Any('linkedin')
			'verified':    json2.Any(false)
			'status_code': json2.Any(resp.status_code)
		})
		return store.finalize_campaign_delivery(cur.id, 'failed', '', '', '', receipt,
			'transient_http_${resp.status_code}: LinkedIn Posts API HTTP ${resp.status_code}')
	}
	if resp.status_code !in [200, 201] {
		receipt := json2.encode({
			'mode':        json2.Any('live')
			'provider':    json2.Any('linkedin')
			'verified':    json2.Any(false)
			'status_code': json2.Any(resp.status_code)
			'body':        json2.Any(truncate_utf8_bytes(resp.body, 240))
		})
		return store.finalize_campaign_delivery(cur.id, 'failed', '', '', '', receipt,
			'LinkedIn Posts API HTTP ${resp.status_code}: ${truncate_utf8_bytes(resp.body, 200)}')
	}
	mut post_urn := resp.header.get_custom('x-restli-id', exact: false) or { '' }
	if post_urn.trim_space().len == 0 {
		post_urn = resp.header.get_custom('x-linkedin-id', exact: false) or { '' }
	}
	if post_urn.trim_space().len == 0 && resp.body.trim_space().len > 0 {
		if body_map := json2.decode[map[string]json2.Any](resp.body) {
			post_urn = json_string_field(body_map, 'id')
		}
	}
	post_urn = post_urn.trim_space()
	if post_urn.len == 0 {
		receipt := json2.encode({
			'mode':        json2.Any('live')
			'provider':    json2.Any('linkedin')
			'verified':    json2.Any(false)
			'status_code': json2.Any(resp.status_code)
			'reason':      json2.Any('LinkedIn 2xx response omitted x-restli-id, x-linkedin-id, and JSON id')
		})
		return store.finalize_campaign_delivery(cur.id, 'uncertain', '', '', '', receipt,
			'LinkedIn HTTP 2xx omitted post URN; reconcile before retrying')
	}
	receipt := json2.encode({
		'mode':         json2.Any('live')
		'provider':     json2.Any('linkedin')
		'post_urn':     json2.Any(post_urn)
		'verified':     json2.Any(true)
		'published_at': json2.Any(now_iso)
	})
	return store.finalize_campaign_delivery(cur.id, 'published', now_iso, post_urn,
		'https://www.linkedin.com/feed/update/${post_urn}', receipt, '')
}

fn (mut store Store) dispatch_discord_live_campaign(cur SocialCampaignItem, now_iso string) !SocialCampaignItem {
	webhook_url := os.getenv('VEASEL_DISCORD_WEBHOOK_URL').trim_space()
	if webhook_url.len == 0 {
		receipt := json2.encode({
			'mode':     json2.Any('draft_only')
			'provider': json2.Any('discord')
			'verified': json2.Any(false)
			'reason':   json2.Any('Discord webhook URL not configured ($0)')
		})
		return store.finalize_campaign_delivery(cur.id, 'exported', '', '', '', receipt,
			'Discord webhook not configured: exported in Draft-Only mode ($0)')
	}
	req_url := if webhook_url.contains('wait=true') {
		webhook_url
	} else if webhook_url.contains('?') {
		'${webhook_url}&wait=true'
	} else {
		'${webhook_url}?wait=true'
	}
	mut req := http.Request{
		url:    req_url
		method: .post
		data:   json2.encode({
			'content': cur.body
		})
	}
	req.add_header(.content_type, 'application/json')
	resp := req.do() or {
		safe_err := err.msg().replace(req_url, '[REDACTED_WEBHOOK]').replace(webhook_url,
			'[REDACTED_WEBHOOK]')
		low_err := safe_err.to_lower()
		is_pre_commit := low_err.contains('connection refused')
		next_status := if is_pre_commit { 'failed' } else { 'uncertain' }
		err_prefix := if is_pre_commit {
			'transient_connection_refused'
		} else {
			'ambiguous_network_error'
		}
		receipt := json2.encode({
			'mode':     json2.Any('live')
			'provider': json2.Any('discord')
			'verified': json2.Any(false)
			'reason':   json2.Any('network error: ${safe_err}')
		})
		return store.finalize_campaign_delivery(cur.id, next_status, '', '', '', receipt,
			'${err_prefix}: Discord webhook failed (${safe_err})')
	}
	if resp.status_code == 429 || resp.status_code >= 500 {
		receipt := json2.encode({
			'mode':        json2.Any('live')
			'provider':    json2.Any('discord')
			'verified':    json2.Any(false)
			'status_code': json2.Any(resp.status_code)
		})
		return store.finalize_campaign_delivery(cur.id, 'failed', '', '', '', receipt,
			'transient_http_${resp.status_code}: Discord webhook HTTP ${resp.status_code}')
	}
	if resp.status_code !in [200, 201, 204] {
		receipt := json2.encode({
			'mode':        json2.Any('live')
			'provider':    json2.Any('discord')
			'verified':    json2.Any(false)
			'status_code': json2.Any(resp.status_code)
		})
		return store.finalize_campaign_delivery(cur.id, 'failed', '', '', '', receipt,
			'Discord webhook HTTP ${resp.status_code}')
	}
	mut msg_id := ''
	if resp.body.trim_space().len > 0 {
		if dm := json2.decode[map[string]json2.Any](resp.body) {
			msg_id = json_string_field(dm, 'id').trim_space()
		}
	}
	if msg_id.len == 0 {
		receipt := json2.encode({
			'mode':        json2.Any('live')
			'provider':    json2.Any('discord')
			'verified':    json2.Any(false)
			'status_code': json2.Any(resp.status_code)
			'reason':      json2.Any('Discord webhook 2xx omitted JSON message id')
		})
		return store.finalize_campaign_delivery(cur.id, 'uncertain', '', '', '', receipt,
			'Discord webhook HTTP ${resp.status_code} omitted message id; reconcile before retrying')
	}
	receipt := json2.encode({
		'mode':         json2.Any('live')
		'provider':     json2.Any('discord')
		'verified':     json2.Any(true)
		'message_id':   json2.Any(msg_id)
		'published_at': json2.Any(now_iso)
	})
	return store.finalize_campaign_delivery(cur.id, 'published', now_iso, msg_id, '', receipt, '')
}

fn (mut store Store) publish_social_campaign(workspace string, id string, dry_run bool) !SocialCampaignItem {
	return store.publish_social_campaign_with_mode(workspace, id, dry_run, '')
}

fn (mut store Store) publish_social_campaign_with_mode(workspace string, id string, dry_run bool, buffer_mode_override string) !SocialCampaignItem {
	cur := store.get_social_campaign(id)!
	if cur.status !in ['approved', 'scheduled', 'dispatching'] {
		return error('campaign must be approved or scheduled before publish (current: ${cur.status})')
	}
	if !dry_run && cur.external_post_id.trim_space().len > 0 {
		return error('campaign already has external_post_id (${cur.external_post_id}); refusing duplicate live dispatch')
	}
	eff_ws := if workspace.trim_space().len > 0 { workspace.trim_space() } else { cur.workspace }
	// Synchronous unified pause check immediately before any external write.
	store.check_social_dispatch_allowed(cur.account_id)!
	// Fetch and validate account BEFORE transitioning to 'publishing' so missing account never strands row in 'publishing'.
	mut resolved_acc := ?SocialAccount(none)
	if !dry_run && cur.account_id.trim_space().len > 0 {
		resolved_acc = store.get_social_account(cur.account_id)!
	}
	// TOCTOU-safe disk re-hash check immediately before external write.
	_ = store.verify_campaign_revision_before_dispatch(eff_ws, id)!
	// Enforce linked intent constraints synchronously before external write.
	store.enforce_social_intent_constraints(cur.intent_id, cur.platform, '', cur.id)!
	// Re-run brand linter and social_policy blocked patterns synchronously before publish.
	if policy := store.get_social_policy() {
		if matches_social_blocked_patterns(cur.title, policy.blocked_patterns)
			|| matches_social_blocked_patterns(cur.body, policy.blocked_patterns) {
			return error('pre-publish social_policy blocked_patterns check failed')
		}
	}
	brand := load_social_brand(eff_ws, cur.brand_id) or {
		default_social_brand_profile(cur.brand_id)
	}
	lint := lint_social_copy(cur.body, brand, '')
	if !lint.passed {
		return error('pre-publish editorial lint failed')
	}
	effective_provider := if cur.provider_adapter.trim_space().len > 0 {
		cur.provider_adapter.trim_space().to_lower()
	} else {
		cur.platform.trim_space().to_lower()
	}
	_ = store.transition_social_campaign(id, ['approved', 'scheduled', 'dispatching'], 'publishing',
		'', '')!
	now_utc := time.utc()
	now_iso := now_utc.format_rfc3339()
	if dry_run {
		receipt := json2.encode({
			'mode':         json2.Any('simulated')
			'verified':     json2.Any(false)
			'provider':     json2.Any(effective_provider)
			'simulated_at': json2.Any(now_utc.unix())
		})
		return store.finalize_campaign_delivery(id, 'simulated', '', '', '', receipt, '')
	}
	acc := resolved_acc or {
		receipt := json2.encode({
			'mode':     json2.Any('draft_only')
			'verified': json2.Any(false)
			'provider': json2.Any(effective_provider)
			'reason':   json2.Any('Account unverified or draft-only ($0)')
		})
		return store.finalize_campaign_delivery(id, 'exported', '', '', '', receipt,
			'Account unverified or draft-only ($0)')
	}
	if !acc.verified || acc.auth_mode == 'draft-only' {
		receipt := json2.encode({
			'mode':     json2.Any('draft_only')
			'verified': json2.Any(false)
			'provider': json2.Any(effective_provider)
			'reason':   json2.Any('Account unverified or draft-only ($0)')
		})
		return store.finalize_campaign_delivery(id, 'exported', '', '', '', receipt,
			'Account unverified or draft-only ($0)')
	}
	// Route live dispatch strictly by effective_provider; never invoke xurl for non-X platforms.
	match effective_provider {
		'x' {
			return store.dispatch_x_live_campaign(cur, now_iso)
		}
		'buffer' {
			return store.dispatch_buffer_live_campaign(cur, acc, now_iso, buffer_mode_override)
		}
		'linkedin' {
			return store.dispatch_linkedin_live_campaign(cur, acc, now_iso)
		}
		'youtube' {
			return store.execute_youtube_resumable_launch(eff_ws, id, false)
		}
		'discord' {
			return store.dispatch_discord_live_campaign(cur, now_iso)
		}
		'github-discussions' {
			receipt := json2.encode({
				'mode':     json2.Any('draft_only')
				'provider': json2.Any('github-discussions')
				'verified': json2.Any(false)
				'reason':   json2.Any('GitHub Discussions requires repository target; exported as Draft-Only ($0)')
			})
			return store.finalize_campaign_delivery(id, 'exported', '', '', '', receipt,
				'GitHub Discussions exported in Draft-Only mode ($0)')
		}
		else {
			receipt := json2.encode({
				'mode':     json2.Any('draft_only')
				'provider': json2.Any(effective_provider)
				'verified': json2.Any(false)
				'reason':   json2.Any('Adapter ${effective_provider} operates in Draft-Only mode ($0)')
			})
			return store.finalize_campaign_delivery(id, 'exported', '', '', '', receipt,
				'Adapter ${effective_provider} exported in Draft-Only mode ($0)')
		}
	}
}

fn (mut store Store) reconcile_uncertain_campaign(id string, confirmed_external_id string) !SocialCampaignItem {
	cur := store.get_social_campaign(id)!
	if cur.status != 'uncertain' {
		return error('campaign is not uncertain (current: ${cur.status})')
	}
	now := time.utc().format_rfc3339()
	if confirmed_external_id.trim_space().len > 0 {
		receipt := json2.encode({
			'mode':             json2.Any('reconciled')
			'verified':         json2.Any(true)
			'external_post_id': json2.Any(confirmed_external_id.trim_space())
			'reconciled_at':    json2.Any(now)
		})
		store.mu.lock()
		_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'published', published_at = ?, external_post_id = ?, delivery_receipt_json = ?, error = '', updated_at = ? WHERE id = ?",
			[now, confirmed_external_id.trim_space(), receipt, now, id]) or {
			store.mu.unlock()
			return err
		}
		store.mu.unlock()
	} else {
		receipt := json2.encode({
			'mode':          json2.Any('reconciled_absent')
			'verified':      json2.Any(false)
			'reconciled_at': json2.Any(now)
		})
		store.mu.lock()
		_ = store.db.exec_param_many("UPDATE social_campaigns SET status = 'cancelled', delivery_receipt_json = ?, error = 'Reconciled: external post not found', updated_at = ? WHERE id = ?",
			[receipt, now, id]) or {
			store.mu.unlock()
			return err
		}
		store.mu.unlock()
	}
	return store.get_social_campaign(id)
}

fn (mut store Store) resolve_source_ref_for_creative_project(creative_id string) string {
	store.mu.lock()
	cp_rows := store.db.exec_param('SELECT project_id FROM creative_projects WHERE id = ? LIMIT 1',
		creative_id) or { []sqlite.Row{} }
	store.mu.unlock()
	mut lookup_id := creative_id
	if cp_rows.len == 1 && cp_rows[0].val(0).trim_space().len > 0 {
		lookup_id = cp_rows[0].val(0).trim_space()
	}
	store.mu.lock()
	p_rows := if sqlite_table_exists(store.db, 'projects') {
		store.db.exec_param("SELECT id, name, target, config_json FROM projects WHERE id = ? AND public_visibility = 'public' AND social_enabled = 1 LIMIT 1",
			lookup_id) or { []sqlite.Row{} }
	} else {
		[]sqlite.Row{}
	}
	store.mu.unlock()
	if p_rows.len == 1 {
		cfg_raw := p_rows[0].val(3)
		if cfg := json2.decode[map[string]json2.Any](cfg_raw) {
			if repos_any := cfg['repositories'] {
				if repos_any is []json2.Any && (repos_any as []json2.Any).len > 0 {
					first := (repos_any as []json2.Any)[0]
					if first is map[string]json2.Any {
						fm := first as map[string]json2.Any
						r_owner := json_string_field(fm, 'owner')
						r_name := json_string_field(fm, 'name')
						r_remote := json_string_field(fm, 'remote_url')
						if r_owner.len > 0 && r_name.len > 0 {
							return '${r_owner}/${r_name}'
						}
						if r_remote.len > 0 {
							return r_remote
						}
						if r_name.len > 0 {
							return r_name
						}
					} else if first is string && (first as string).len > 0 {
						return first as string
					}
				}
			}
		}
		return p_rows[0].val(0)
	}
	return lookup_id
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
	status_filter := ctx.query['status'] or { '' }
	mut store := app.store
	items := store.list_social_campaigns_filtered(status_filter) or {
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
	provider_adapter := json_string_field(fields, 'provider_adapter')
	content_category := json_string_field(fields, 'content_category')
	visibility := json_string_field(fields, 'visibility')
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
	mut source_urls := []string{}
	if su := fields['source_urls'] {
		if su is []json2.Any {
			for item in su as []json2.Any {
				if item is string {
					source_urls << item as string
				}
			}
		}
	}
	mut store := app.store
	created := store.create_social_campaign_with_meta(ws, platform, account_id, brand_id, intent_id,
		creative_id, title, body, media, source_ref, idem, SocialCampaignCreateMeta{
			provider_adapter: provider_adapter
			source_urls:      source_urls
			content_category: content_category
			visibility:       visibility
		}) or {
		if err.msg().starts_with('duplicate') {
			return json_conflict_error(mut ctx, err.msg())
		}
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
	explicit_source_ref := json_string_field(fields, 'source_ref')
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
	eff_source_ref := if explicit_source_ref.len > 0 {
		explicit_source_ref
	} else {
		store.resolve_source_ref_for_creative_project(proj.id)
	}
	created := store.create_social_campaign(ws, if platform.len > 0 { platform } else { 'x' },
		account_id, if brand_id.len > 0 { brand_id } else { proj.brand_id }, proj.intent_id,
		proj.id, 'Launch: ${proj.title}', if body.len > 0 {
			body
		} else {
			'Launching ${proj.title}.'
		}, media, eff_source_ref, '') or { return json_request_error(mut ctx, err.msg()) }
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':       json2.Any(true)
		'campaign': json2.decode[json2.Any](json2.encode(created)) or { json2.Any('') }
	})
}

@['/v1/social/campaigns/:id/submit-review'; post]
pub fn (app &App) submit_campaign_review_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	updated := store.transition_social_campaign(id, ['draft', 'proposed'], 'review_pending', '',
		'') or {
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
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	mut store := app.store
	updated := store.schedule_social_campaign_in_workspace(ws, id, sched) or {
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
	mut buffer_mode := ''
	if ctx.req.data.trim_space().len > 0 {
		if fields := json2.decode[map[string]json2.Any](ctx.req.data) {
			if dr := fields['dry_run'] {
				if dr is bool {
					dry_run = dr as bool
				}
			}
			buffer_mode = json_string_field(fields, 'mode')
			ws = extract_workspace_from_query_or_body(ctx, ctx.req.data)
		}
	}
	mut store := app.store
	updated := store.publish_social_campaign_with_mode(ws, id, dry_run, buffer_mode) or {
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
