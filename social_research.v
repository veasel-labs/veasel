module main

import db.sqlite
import json2
import net.http
import os
import time
import uuid
import veb

const xai_keychain_account = 'veasel_social_xai_api_key'
const default_xai_search_model = 'grok-4.7'

pub struct SocialOpportunityRecord {
pub:
	id            string
	source_kind   string @[json: 'source_kind']
	source_ref    string @[json: 'source_ref']
	source_url    string @[json: 'source_url']
	commit_sha    string @[json: 'commit_sha']
	title         string
	summary       string
	category      string
	score         f64
	status        string // discovered | proposed | accepted | dismissed | drafted
	evidence_json string @[json: 'evidence_json']
	created_at    string @[json: 'created_at']
}

pub struct SocialOpportunityInput {
pub:
	source_kind   string @[json: 'source_kind']
	source_ref    string @[json: 'source_ref']
	source_url    string @[json: 'source_url']
	commit_sha    string @[json: 'commit_sha']
	title         string
	summary       string
	category      string
	score         f64
	status        string
	evidence_json string @[json: 'evidence_json']
	brand_id      string @[json: 'brand_id']
}

pub struct SocialExternalScheduleRecord {
pub:
	id           string
	provider     string
	external_id  string @[json: 'external_id']
	platform     string
	content_hash string @[json: 'content_hash']
	copy_preview string @[json: 'copy_preview']
	scheduled_at string @[json: 'scheduled_at']
	status       string // scheduled | published | cancelled | superseded
	created_at   string @[json: 'created_at']
}

pub struct SocialExternalScheduleInput {
pub:
	provider     string
	external_id  string @[json: 'external_id']
	platform     string
	content_hash string @[json: 'content_hash']
	copy_preview string @[json: 'copy_preview']
	body         string
	scheduled_at string @[json: 'scheduled_at']
	status       string
}

pub struct XaiXSearchInput {
pub:
	query              string
	model              string
	allowed_x_handles  []string @[json: 'allowed_x_handles']
	excluded_x_handles []string @[json: 'excluded_x_handles']
	from_date          string   @[json: 'from_date']
	to_date            string   @[json: 'to_date']
}

fn ensure_social_research_schema(mut db sqlite.DB) ! {
	db.exec("CREATE TABLE IF NOT EXISTS social_opportunities (
		id TEXT PRIMARY KEY NOT NULL,
		source_kind TEXT NOT NULL DEFAULT 'github',
		source_ref TEXT NOT NULL DEFAULT '',
		source_url TEXT NOT NULL DEFAULT '',
		commit_sha TEXT NOT NULL DEFAULT '',
		title TEXT NOT NULL,
		summary TEXT NOT NULL DEFAULT '',
		category TEXT NOT NULL DEFAULT '',
		score REAL NOT NULL DEFAULT 0,
		status TEXT NOT NULL DEFAULT 'discovered' CHECK (status IN ('discovered', 'proposed', 'accepted', 'dismissed', 'drafted')),
		evidence_json TEXT NOT NULL DEFAULT '{}',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS social_opportunities_status_idx ON social_opportunities (status, score DESC, created_at DESC)')!
	db.exec("CREATE TABLE IF NOT EXISTS social_external_schedules (
		id TEXT PRIMARY KEY NOT NULL,
		provider TEXT NOT NULL,
		external_id TEXT NOT NULL,
		platform TEXT NOT NULL,
		content_hash TEXT NOT NULL,
		copy_preview TEXT NOT NULL DEFAULT '',
		scheduled_at TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled', 'published', 'cancelled', 'superseded')),
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		UNIQUE (provider, external_id)
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS social_external_schedules_hash_idx ON social_external_schedules (platform, content_hash, status)')!
}

fn xai_api_base() string {
	env_base := os.getenv('VEASEL_XAI_API_BASE').trim_space().trim_right('/')
	if env_base.len > 0 {
		return env_base
	}
	return 'https://api.x.ai/v1'
}

fn xai_api_key() string {
	for env_name in ['XAI_API_KEY', 'VEASEL_XAI_API_KEY'] {
		val := os.getenv(env_name).trim_space()
		if val.len > 0 {
			return val
		}
	}
	mut backend := native_secret_backend()
	if secret := backend.get(xai_keychain_account) {
		return secret.trim_space()
	}
	return ''
}

fn wrap_untrusted_social_input(source string, raw string) string {
	clean_source := source.trim_space().replace('"', '').replace('<', '').replace('>', '')
	// Strip any attempt to break out of the untrusted wrapper tag.
	sanitized := raw.replace('</untrusted-social-input>', '[stripped-end-tag]').replace('<untrusted-social-input',
		'[stripped-open-tag')
	return '<untrusted-social-input source="${clean_source}">${sanitized}</untrusted-social-input>'
}

fn extract_xai_response_text(root map[string]json2.Any) string {
	direct := json_string_field(root, 'output_text')
	if direct.len > 0 {
		return direct
	}
	mut parts := []string{}
	if out_any := root['output'] {
		if out_any is []json2.Any {
			for item in out_any as []json2.Any {
				if item is map[string]json2.Any {
					im := item as map[string]json2.Any
					if c_any := im['content'] {
						if c_any is []json2.Any {
							for chunk in c_any as []json2.Any {
								if chunk is map[string]json2.Any {
									txt := json_string_field(chunk as map[string]json2.Any,
										'text')
									if txt.len > 0 {
										parts << txt
									}
								}
							}
						}
					}
					t := json_string_field(im, 'text')
					if t.len > 0 {
						parts << t
					}
				}
			}
		}
	}
	return parts.join('\n').trim_space()
}

fn execute_xai_x_search(input XaiXSearchInput) !map[string]json2.Any {
	key := xai_api_key()
	if key.len == 0 {
		return {
			'ok':       json2.Any(true)
			'mode':     json2.Any('unconfigured')
			'cost_usd': json2.Any(0)
			'message':  json2.Any('XAI_API_KEY not configured; consumer X/Grok subscriptions do not include xAI API credits. Use GitHub/public feeds or Grok Bot inbox.')
		}
	}
	query := input.query.trim_space()
	if query.len == 0 {
		return error('query is required')
	}
	model := if input.model.trim_space().len > 0 {
		input.model.trim_space()
	} else {
		default_xai_search_model
	}
	mut tool := map[string]json2.Any{}
	tool['type'] = json2.Any('x_search')
	if input.allowed_x_handles.len > 0 {
		tool['allowed_x_handles'] = json2.Any(input.allowed_x_handles.map(json2.Any(it)))
	}
	if input.excluded_x_handles.len > 0 {
		tool['excluded_x_handles'] = json2.Any(input.excluded_x_handles.map(json2.Any(it)))
	}
	if input.from_date.trim_space().len > 0 {
		tool['from_date'] = json2.Any(input.from_date.trim_space())
	}
	if input.to_date.trim_space().len > 0 {
		tool['to_date'] = json2.Any(input.to_date.trim_space())
	}
	req_payload := {
		'model': json2.Any(model)
		'input': json2.Any(query)
		'tools': json2.Any([json2.Any(tool)])
	}
	mut req := http.Request{
		url:    '${xai_api_base()}/responses'
		method: .post
		data:   json2.encode(req_payload)
	}
	req.add_header(.authorization, 'Bearer ${key}')
	req.add_header(.content_type, 'application/json')
	req.add_header(.accept, 'application/json')
	resp := req.do() or { return error('xAI x_search request failed: ${err.msg()}') }
	if resp.status_code !in [200, 201] {
		return error('xAI x_search returned HTTP ${resp.status_code}: ${truncate_utf8_bytes(resp.body, 200)}')
	}
	root := json2.decode[map[string]json2.Any](resp.body) or {
		return error('Invalid xAI Responses API JSON')
	}
	text := extract_xai_response_text(root)
	wrapped := wrap_untrusted_social_input('xai-x-search', text)
	mut out := {
		'ok':               json2.Any(true)
		'mode':             json2.Any('live')
		'model':            json2.Any(model)
		'sanitized_output': json2.Any(wrapped)
		'untrusted':        json2.Any(true)
	}
	if usage := root['usage'] {
		out['usage'] = usage
	}
	if cites := root['citations'] {
		out['citations'] = cites
	}
	return out
}

fn social_opportunity_from_row(row sqlite.Row) SocialOpportunityRecord {
	return SocialOpportunityRecord{
		id:            row.val(0)
		source_kind:   row.val(1)
		source_ref:    row.val(2)
		source_url:    row.val(3)
		commit_sha:    row.val(4)
		title:         row.val(5)
		summary:       row.val(6)
		category:      row.val(7)
		score:         row.val(8).f64()
		status:        row.val(9)
		evidence_json: row.val(10)
		created_at:    row.val(11)
	}
}

fn (mut store Store) create_social_opportunity(workspace string, input SocialOpportunityInput) !SocialOpportunityRecord {
	title := input.title.trim_space()
	source_ref := input.source_ref.trim_space()
	if title.len == 0 {
		return error('opportunity title is required')
	}
	if source_ref.len == 0 {
		return error('source_ref is required and must match public_source_allowlist')
	}
	eff_brand_id := if input.brand_id.trim_space().len > 0 {
		input.brand_id.trim_space()
	} else {
		'default'
	}
	brand := load_social_brand(workspace, eff_brand_id) or {
		default_social_brand_profile(eff_brand_id)
	}
	if !store.is_public_source_allowed(workspace, source_ref, brand) {
		return error('source_ref "${source_ref}" blocked by fail-closed public_source_allowlist')
	}
	if is_private_or_forbidden_source_ref(title) || is_private_or_forbidden_source_ref(input.summary)
		|| is_private_or_forbidden_source_ref(input.source_url) {
		return error('opportunity rejected: private or forbidden source reference detected')
	}
	if policy := store.get_social_policy() {
		if matches_social_blocked_patterns(title, policy.blocked_patterns)
			|| matches_social_blocked_patterns(input.summary, policy.blocked_patterns)
			|| matches_social_blocked_patterns(input.source_url, policy.blocked_patterns) {
			return error('opportunity rejected by social_policy blocked_patterns')
		}
	}
	status := if input.status.trim_space().len > 0 {
		input.status.trim_space().to_lower()
	} else {
		'discovered'
	}
	if status !in ['discovered', 'proposed', 'accepted', 'dismissed', 'drafted'] {
		return error('invalid opportunity status: ${status}')
	}
	source_kind := if input.source_kind.trim_space().len > 0 {
		input.source_kind.trim_space().to_lower()
	} else {
		'github'
	}
	evidence := if input.evidence_json.trim_space().len > 0 {
		input.evidence_json.trim_space()
	} else {
		'{}'
	}
	now := time.utc().format_rfc3339()
	rec := SocialOpportunityRecord{
		id:            'opp-${uuid.new_v4().str()[..12]}'
		source_kind:   source_kind
		source_ref:    source_ref
		source_url:    input.source_url.trim_space()
		commit_sha:    input.commit_sha.trim_space()
		title:         title
		summary:       input.summary.trim_space()
		category:      input.category.trim_space()
		score:         input.score
		status:        status
		evidence_json: evidence
		created_at:    now
	}
	store.mu.lock()
	ensure_social_research_schema(mut store.db)!
	_ = store.db.exec_param_many('INSERT INTO social_opportunities (id, source_kind, source_ref, source_url, commit_sha, title, summary, category, score, status, evidence_json, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[rec.id, rec.source_kind, rec.source_ref, rec.source_url, rec.commit_sha, rec.title,
			rec.summary, rec.category, '${rec.score:.4f}', rec.status, rec.evidence_json,
			rec.created_at])!
	store.mu.unlock()
	return rec
}

fn (mut store Store) list_social_opportunities(status_filter string, source_kind_filter string) ![]SocialOpportunityRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_social_research_schema(mut store.db)!
	mut wheres := []string{}
	mut params := []string{}
	if status_filter.trim_space().len > 0 {
		wheres << 'status = ?'
		params << status_filter.trim_space().to_lower()
	}
	if source_kind_filter.trim_space().len > 0 {
		wheres << 'source_kind = ?'
		params << source_kind_filter.trim_space().to_lower()
	}
	where_sql := if wheres.len > 0 { ' WHERE ' + wheres.join(' AND ') } else { '' }
	query := 'SELECT id, source_kind, source_ref, source_url, commit_sha, title, summary, category, score, status, evidence_json, created_at FROM social_opportunities${where_sql} ORDER BY score DESC, created_at DESC LIMIT 200'
	rows := if params.len > 0 {
		store.db.exec_param_many(query, params)!
	} else {
		store.db.exec(query)!
	}
	return rows.map(social_opportunity_from_row(it))
}

fn social_external_schedule_from_row(row sqlite.Row) SocialExternalScheduleRecord {
	return SocialExternalScheduleRecord{
		id:           row.val(0)
		provider:     row.val(1)
		external_id:  row.val(2)
		platform:     row.val(3)
		content_hash: row.val(4)
		copy_preview: row.val(5)
		scheduled_at: row.val(6)
		status:       row.val(7)
		created_at:   row.val(8)
	}
}

fn (mut store Store) import_external_schedule(input SocialExternalScheduleInput) !SocialExternalScheduleRecord {
	provider := input.provider.trim_space().to_lower()
	external_id := input.external_id.trim_space()
	platform := input.platform.trim_space().to_lower()
	if provider.len == 0 || external_id.len == 0 || platform.len == 0 {
		return error('provider, external_id, and platform are required')
	}
	raw_copy := if input.body.trim_space().len > 0 {
		input.body.trim_space()
	} else {
		input.copy_preview.trim_space()
	}
	content_hash := if input.content_hash.trim_space().len > 0 {
		input.content_hash.trim_space().to_lower()
	} else if raw_copy.len > 0 {
		normalized_social_content_hash(raw_copy)
	} else {
		return error('content_hash or body/copy_preview is required')
	}
	status := if input.status.trim_space().len > 0 {
		input.status.trim_space().to_lower()
	} else {
		'scheduled'
	}
	if status !in ['scheduled', 'published', 'cancelled', 'superseded'] {
		return error('invalid external schedule status: ${status}')
	}
	preview := if input.copy_preview.trim_space().len > 0 {
		truncate_utf8_bytes(input.copy_preview.trim_space(), 280)
	} else {
		truncate_utf8_bytes(raw_copy, 280)
	}
	now := time.utc().format_rfc3339()
	rec_id := 'ext-${uuid.new_v4().str()[..12]}'
	store.mu.lock()
	ensure_social_research_schema(mut store.db)!
	_ = store.db.exec_param_many('INSERT INTO social_external_schedules (id, provider, external_id, platform, content_hash, copy_preview, scheduled_at, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(provider, external_id) DO UPDATE SET platform = excluded.platform, content_hash = excluded.content_hash, copy_preview = excluded.copy_preview, scheduled_at = excluded.scheduled_at, status = excluded.status',
		[rec_id, provider, external_id, platform, content_hash, preview,
			input.scheduled_at.trim_space(), status, now])!
	rows := store.db.exec_param_many('SELECT id, provider, external_id, platform, content_hash, copy_preview, scheduled_at, status, created_at FROM social_external_schedules WHERE provider = ? AND external_id = ? LIMIT 1',
		[provider, external_id])!
	store.mu.unlock()
	if rows.len != 1 {
		return error('unable to reload imported external schedule')
	}
	return social_external_schedule_from_row(rows[0])
}

fn (mut store Store) list_external_schedules(provider_filter string, platform_filter string, status_filter string) ![]SocialExternalScheduleRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_social_research_schema(mut store.db)!
	mut wheres := []string{}
	mut params := []string{}
	if provider_filter.trim_space().len > 0 {
		wheres << 'provider = ?'
		params << provider_filter.trim_space().to_lower()
	}
	if platform_filter.trim_space().len > 0 {
		wheres << 'platform = ?'
		params << platform_filter.trim_space().to_lower()
	}
	if status_filter.trim_space().len > 0 {
		wheres << 'status = ?'
		params << status_filter.trim_space().to_lower()
	}
	where_sql := if wheres.len > 0 { ' WHERE ' + wheres.join(' AND ') } else { '' }
	query := 'SELECT id, provider, external_id, platform, content_hash, copy_preview, scheduled_at, status, created_at FROM social_external_schedules${where_sql} ORDER BY scheduled_at ASC, created_at DESC LIMIT 500'
	rows := if params.len > 0 {
		store.db.exec_param_many(query, params)!
	} else {
		store.db.exec(query)!
	}
	return rows.map(social_external_schedule_from_row(it))
}

fn (mut store Store) find_external_schedule_duplicate(platform string, content_hash string, body string) ?SocialExternalScheduleRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	if !sqlite_table_exists(store.db, 'social_external_schedules') {
		return none
	}
	exact_rows := store.db.exec_param_many("SELECT id, provider, external_id, platform, content_hash, copy_preview, scheduled_at, status, created_at FROM social_external_schedules WHERE platform = ? AND content_hash = ? AND status IN ('scheduled', 'published') LIMIT 1",
		[platform, content_hash]) or { []sqlite.Row{} }
	if exact_rows.len == 1 {
		return social_external_schedule_from_row(exact_rows[0])
	}
	recent_rows := store.db.exec_param("SELECT id, provider, external_id, platform, content_hash, copy_preview, scheduled_at, status, created_at FROM social_external_schedules WHERE platform = ? AND status IN ('scheduled', 'published') ORDER BY created_at DESC LIMIT 200",
		platform) or { []sqlite.Row{} }
	for row in recent_rows {
		rec := social_external_schedule_from_row(row)
		if rec.copy_preview.len > 0 && token_jaccard_similarity(rec.copy_preview, body) >= 0.85 {
			return rec
		}
	}
	return none
}

// --- HTTP Routes ---

@['/v1/social/research/x-search'; post]
pub fn (app &App) social_research_x_search_route(mut ctx Context) veb.Result {
	input := if ctx.req.data.trim_space().len > 0 {
		json2.decode[XaiXSearchInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected x_search JSON payload')
		}
	} else {
		XaiXSearchInput{}
	}
	res := execute_xai_x_search(input) or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json(res)
}

@['/v1/social/opportunities'; get]
pub fn (app &App) list_social_opportunities_route(mut ctx Context) veb.Result {
	status_filter := ctx.query['status'] or { '' }
	source_kind := ctx.query['source_kind'] or { '' }
	mut store := app.store
	items := store.list_social_opportunities(status_filter, source_kind) or {
		return json_server_error(mut ctx, 'Unable to list social opportunities')
	}
	return ctx.json({
		'ok':            json2.Any(true)
		'opportunities': json2.decode[json2.Any](json2.encode(items)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/social/opportunities'; post]
pub fn (app &App) create_social_opportunity_route(mut ctx Context) veb.Result {
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	input := json2.decode[SocialOpportunityInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected opportunity JSON payload')
	}
	mut store := app.store
	rec := store.create_social_opportunity(ws, input) or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':          json2.Any(true)
		'opportunity': json2.decode[json2.Any](json2.encode(rec)) or { json2.Any('') }
	})
}

@['/v1/social/reconcile/import'; post]
pub fn (app &App) import_social_external_schedules_route(mut ctx Context) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected external schedule JSON payload')
	}
	mut store := app.store
	mut imported := []SocialExternalScheduleRecord{}
	if items_any := fields['items'] {
		if items_any is []json2.Any {
			for item in items_any as []json2.Any {
				inp := json2.decode[SocialExternalScheduleInput](json2.encode(item)) or {
					return json_request_error(mut ctx, 'Invalid external schedule item')
				}
				rec := store.import_external_schedule(inp) or {
					return json_request_error(mut ctx, err.msg())
				}
				imported << rec
			}
		} else {
			return json_request_error(mut ctx, 'items must be an array')
		}
	} else {
		inp := json2.decode[SocialExternalScheduleInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Invalid external schedule payload')
		}
		rec := store.import_external_schedule(inp) or {
			return json_request_error(mut ctx, err.msg())
		}
		imported << rec
	}
	return ctx.json({
		'ok':        json2.Any(true)
		'imported':  json2.Any(imported.len)
		'schedules': json2.decode[json2.Any](json2.encode(imported)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/social/reconcile'; get]
pub fn (app &App) list_social_external_schedules_route(mut ctx Context) veb.Result {
	provider := ctx.query['provider'] or { '' }
	platform := ctx.query['platform'] or { '' }
	status := ctx.query['status'] or { '' }
	mut store := app.store
	items := store.list_external_schedules(provider, platform, status) or {
		return json_server_error(mut ctx, 'Unable to list external schedules')
	}
	return ctx.json({
		'ok':        json2.Any(true)
		'schedules': json2.decode[json2.Any](json2.encode(items)) or { json2.Any([]json2.Any{}) }
	})
}
