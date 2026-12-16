module main

import db.sqlite
import json2
import os
import time
import veb

pub struct SocialAdapterCapabilities {
pub:
	read_mentions       bool   @[json: 'read_mentions']
	read_metrics        bool   @[json: 'read_metrics']
	publish_text        bool   @[json: 'publish_text']
	publish_media       bool   @[json: 'publish_media']
	publish_thread      bool   @[json: 'publish_thread']
	schedule_native     bool   @[json: 'schedule_native']
	delete_post         bool   @[json: 'delete_post']
	auth_mode           string @[json: 'auth_mode']
	cost_model          string @[json: 'cost_model']
	draft_only_fallback bool   @[json: 'draft_only_fallback']
}

pub struct SocialPlatformAdapter {
pub:
	id           string
	name         string
	tier         int // 1 = full implementation, 2 = extensible registry
	available    bool
	capabilities SocialAdapterCapabilities
	notes        string
}

pub struct SocialCostEstimateInput {
pub:
	platform         string = 'x'
	action           string = 'publish_post' // publish_post | publish_thread | listening_sweep | summoned_reply
	text             string
	post_count       int = 1
	post_reads       int
	user_reads       int
	has_external_url bool @[json: 'has_external_url']
	draft_only       bool @[json: 'draft_only']
}

pub struct SocialCostEstimateResult {
pub:
	ok                 bool
	platform           string
	draft_only         bool @[json: 'draft_only']
	estimated_cost_usd f64  @[json: 'estimated_cost_usd']
	has_url            bool @[json: 'has_url']
	warnings           []string
	breakdown          []string
	subscription_truth string @[json: 'subscription_truth']
}

pub struct SocialAccount {
pub:
	id                 string
	platform           string
	handle             string
	user_id            string @[json: 'user_id'; omitempty]
	verified           bool
	identity_label     string @[json: 'identity_label'] // '@handle (Verified)' | 'Unverified / Draft-Only'
	auth_mode          string @[json: 'auth_mode']      // xurl-oauth2 | gh-cli | draft-only
	status             string // active | draft-only | unauthorized | paused
	paused             bool
	auto_reply_enabled bool   @[json: 'auto_reply_enabled']
	updated_at         string @[json: 'updated_at']
}

fn social_platform_adapters() []SocialPlatformAdapter {
	xurl_avail := os.find_abs_path_of_executable('xurl') != none
	gh_avail := os.find_abs_path_of_executable('gh') != none
	return [
		SocialPlatformAdapter{
			id:           'x'
			name:         'X (Twitter)'
			tier:         1
			available:    xurl_avail
			capabilities: SocialAdapterCapabilities{
				read_mentions:       xurl_avail
				read_metrics:        xurl_avail
				publish_text:        xurl_avail
				publish_media:       xurl_avail
				publish_thread:      xurl_avail
				schedule_native:     false
				delete_post:         xurl_avail
				auth_mode:           if xurl_avail { 'xurl-oauth2-pkce' } else { 'draft-only' }
				cost_model:          'pay-per-use-api-v2-credits'
				draft_only_fallback: true
			}
			notes:        'Consumer X Basic/Premium subscriptions do NOT include API v2 credits. Uses xurl OAuth 2.0 PKCE or full $0 Draft-Only mode.'
		},
		SocialPlatformAdapter{
			id:           'github-discussions'
			name:         'GitHub Discussions'
			tier:         1
			available:    gh_avail
			capabilities: SocialAdapterCapabilities{
				read_mentions:       gh_avail
				read_metrics:        gh_avail
				publish_text:        gh_avail
				publish_media:       false
				publish_thread:      false
				schedule_native:     false
				delete_post:         gh_avail
				auth_mode:           if gh_avail { 'gh-cli' } else { 'draft-only' }
				cost_model:          'included-github-api'
				draft_only_fallback: true
			}
			notes:        'Reads/publishes public GitHub repository Discussions via gh CLI GraphQL.'
		},
		SocialPlatformAdapter{
			id:           'bluesky'
			name:         'Bluesky (ATProto)'
			tier:         2
			available:    false
			capabilities: SocialAdapterCapabilities{
				publish_text:        false
				publish_media:       false
				publish_thread:      false
				auth_mode:           'draft-only'
				cost_model:          'free-atproto'
				draft_only_fallback: true
			}
			notes:        'Tier 2 extensible adapter; operates in Draft-Only mode until ATProto app-password configured.'
		},
		SocialPlatformAdapter{
			id:           'mastodon'
			name:         'Mastodon (ActivityPub)'
			tier:         2
			available:    false
			capabilities: SocialAdapterCapabilities{
				auth_mode:           'draft-only'
				cost_model:          'free-instance-api'
				draft_only_fallback: true
			}
			notes:        'Tier 2 extensible adapter; Draft-Only mode.'
		},
		SocialPlatformAdapter{
			id:           'linkedin'
			name:         'LinkedIn'
			tier:         2
			available:    false
			capabilities: SocialAdapterCapabilities{
				auth_mode:           'draft-only'
				cost_model:          'oauth2-ugc'
				draft_only_fallback: true
			}
			notes:        'Tier 2 extensible adapter; Draft-Only mode.'
		},
		SocialPlatformAdapter{
			id:           'reddit'
			name:         'Reddit'
			tier:         2
			available:    false
			capabilities: SocialAdapterCapabilities{
				auth_mode:           'draft-only'
				cost_model:          'oauth2-script'
				draft_only_fallback: true
			}
			notes:        'Tier 2 extensible adapter; Draft-Only mode.'
		},
		SocialPlatformAdapter{
			id:           'discord'
			name:         'Discord'
			tier:         2
			available:    false
			capabilities: SocialAdapterCapabilities{
				auth_mode:           'draft-only'
				cost_model:          'webhook-or-bot'
				draft_only_fallback: true
			}
			notes:        'Tier 2 extensible adapter; Draft-Only mode.'
		},
		SocialPlatformAdapter{
			id:           'youtube'
			name:         'YouTube (Data API v3)'
			tier:         1
			available:    has_youtube_oauth_credentials()
			capabilities: SocialAdapterCapabilities{
				read_mentions:       true
				read_metrics:        true
				publish_text:        false
				publish_media:       true
				publish_thread:      false
				schedule_native:     true
				delete_post:         true
				auth_mode:           if has_youtube_oauth_credentials() {
					'oauth2-pkce'
				} else {
					'draft-only'
				}
				cost_model:          'youtube-data-api-v3-quota-10k-day'
				draft_only_fallback: true
			}
			notes:        'Tier 1 Official YouTube Data API v3: resumable upload checkpoints, 10k/day quota (videos.insert=1,600), unverified OAuth apps lock uploads to private; Draft-Only fallback at $0.'
		},
		SocialPlatformAdapter{
			id:           'instagram'
			name:         'Instagram'
			tier:         2
			available:    false
			capabilities: SocialAdapterCapabilities{
				auth_mode:           'draft-only'
				cost_model:          'meta-graph-api'
				draft_only_fallback: true
			}
			notes:        'Tier 2 extensible adapter; Draft-Only mode.'
		},
	]
}

fn find_social_adapter(platform string) ?SocialPlatformAdapter {
	low := platform.trim_space().to_lower()
	for a in social_platform_adapters() {
		if a.id == low {
			return a
		}
	}
	return none
}

fn text_contains_url(text string) bool {
	low := text.to_lower()
	return low.contains('https://') || low.contains('http://')
}

fn estimate_social_action_cost(input SocialCostEstimateInput) !SocialCostEstimateResult {
	platform := input.platform.trim_space().to_lower()
	_ := find_social_adapter(platform) or { return error('unknown social platform: ${platform}') }
	truth := 'X Consumer subscriptions (Basic / Premium / Premium+) do NOT include X Developer API v2 access. Live API calls require X Developer Console Pay-Per-Use prepaid credits. Draft-Only mode is always $0.00.'
	if input.draft_only || platform != 'x' {
		return SocialCostEstimateResult{
			ok:                 true
			platform:           platform
			draft_only:         true
			estimated_cost_usd: 0.0
			has_url:            input.has_external_url || text_contains_url(input.text)
			warnings:           if platform != 'x' {
				['No per-call X API fee applies on ${platform}']
			} else {
				['Draft-Only mode: $0.00 X API spend (export/copy package)']
			}
			breakdown:          ['Draft-Only / non-metered: $0.000']
			subscription_truth: truth
		}
	}
	has_url := input.has_external_url || text_contains_url(input.text)
	posts := if input.post_count > 0 { input.post_count } else { 1 }
	mut total := 0.0
	mut breakdown := []string{}
	mut warnings := []string{}

	match input.action {
		'listening_sweep' {
			p_reads := if input.post_reads > 0 { input.post_reads } else { 20 }
			u_reads := input.user_reads
			p_cost := f64(p_reads) * 0.005
			u_cost := f64(u_reads) * 0.010
			total = p_cost + u_cost
			breakdown << '${p_reads} post read(s) @ ~$0.005 = $${p_cost:.3f}'
			if u_reads > 0 {
				breakdown << '${u_reads} user read(s) @ ~$0.010 = $${u_cost:.3f}'
			}
		}
		'summoned_reply' {
			total = 0.010 * f64(posts)
			breakdown << '${posts} summoned reply(s) @ ~$0.010 = $${total:.3f}'
		}
		else {
			if has_url {
				first_cost := 0.200
				rest := if posts > 1 { f64(posts - 1) * 0.015 } else { 0.0 }
				total = first_cost + rest
				breakdown << '1 post with external URL @ ~$0.200 = $0.200'
				if posts > 1 {
					breakdown << '${posts - 1} thread follow-up post(s) @ ~$0.015 = $${rest:.3f}'
				}
				warnings << 'Posts containing an external URL incur ~$0.200 on X Pay-Per-Use; consider placing the link in a thread reply (~$0.015) or using Draft-Only mode.'
			} else {
				total = 0.015 * f64(posts)
				breakdown << '${posts} text/media post(s) @ ~$0.015 = $${total:.3f}'
			}
		}
	}
	return SocialCostEstimateResult{
		ok:                 true
		platform:           platform
		draft_only:         false
		estimated_cost_usd: total
		has_url:            has_url
		warnings:           warnings
		breakdown:          breakdown
		subscription_truth: truth
	}
}

fn social_account_from_row(row sqlite.Row) SocialAccount {
	verified := row.val(4).int() == 1
	handle := row.val(2)
	label := if verified && handle.len > 0 {
		'@${handle.trim_left('@')} (Verified)'
	} else {
		'Unverified / Draft-Only'
	}
	return SocialAccount{
		id:                 row.val(0)
		platform:           row.val(1)
		handle:             handle
		user_id:            row.val(3)
		verified:           verified
		identity_label:     label
		auth_mode:          row.val(5)
		status:             row.val(6)
		paused:             row.val(7).int() == 1
		auto_reply_enabled: row.val(8).int() == 1
		updated_at:         row.val(10)
	}
}

fn (mut store Store) list_social_accounts() ![]SocialAccount {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('SELECT id, platform, handle, user_id, verified, auth_mode, status, paused, auto_reply_enabled, metadata_json, updated_at FROM social_accounts ORDER BY platform ASC, id ASC')!
	return rows.map(social_account_from_row(it))
}

fn (mut store Store) get_social_account(id string) !SocialAccount {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, platform, handle, user_id, verified, auth_mode, status, paused, auto_reply_enabled, metadata_json, updated_at FROM social_accounts WHERE id = ?',
		id)!
	if rows.len != 1 {
		return error('social account not found')
	}
	return social_account_from_row(rows[0])
}

fn (mut store Store) upsert_social_account(id string, platform string, handle string, auto_reply bool) !SocialAccount {
	if !is_valid_person_slug(id) {
		return error('invalid social account id')
	}
	norm_plat := platform.trim_space().to_lower()
	_ := find_social_adapter(norm_plat) or { return error('unknown social platform: ${norm_plat}') }
	if auto_reply {
		return error('auto_reply_enabled is hard-disabled by default and cannot be enabled without explicit verified platform authorization')
	}
	clean_handle := handle.trim_space().trim_left('@')
	if clean_handle.contains('\0') || has_control_or_nul(clean_handle) {
		return error('invalid handle')
	}
	now := time.utc().format_rfc3339()
	// Never guess identity: newly added accounts start unverified / draft-only until live /2/users/me verification
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many("INSERT INTO social_accounts (id, platform, handle, user_id, verified, auth_mode, status, paused, auto_reply_enabled, metadata_json, updated_at) VALUES (?, ?, ?, '', 0, 'draft-only', 'draft-only', 0, 0, '{}', ?)
		ON CONFLICT(id) DO UPDATE SET platform = excluded.platform, handle = excluded.handle, verified = 0, user_id = '', auth_mode = 'draft-only', status = 'draft-only', updated_at = excluded.updated_at",
		[id, norm_plat, clean_handle, now])!
	return SocialAccount{
		id:                 id
		platform:           norm_plat
		handle:             clean_handle
		user_id:            ''
		verified:           false
		identity_label:     'Unverified / Draft-Only'
		auth_mode:          'draft-only'
		status:             'draft-only'
		paused:             false
		auto_reply_enabled: false
		updated_at:         now
	}
}

fn (mut store Store) verify_social_account_live(id string) !SocialAccount {
	acc := store.get_social_account(id)!
	if acc.platform != 'x' {
		return acc
	}
	xurl := os.find_abs_path_of_executable('xurl') or {
		return acc
	}
	code, out := run_bounded_probe(xurl, ['/2/users/me']) or { return acc }
	if code != 0 {
		return acc
	}
	root := json2.decode[map[string]json2.Any](out) or { return acc }
	data_any := root['data'] or { return acc }
	if data_any !is map[string]json2.Any {
		return acc
	}
	dm := data_any as map[string]json2.Any
	uid := json_string_field(dm, 'id')
	uname := json_string_field(dm, 'username')
	if uid.len == 0 || uname.len == 0 {
		return acc
	}
	now := time.utc().format_rfc3339()
	store.mu.lock()
	_ = store.db.exec_param_many("UPDATE social_accounts SET handle = ?, user_id = ?, verified = 1, auth_mode = 'xurl-oauth2', status = 'active', updated_at = ? WHERE id = ?",
		[uname, uid, now, id])!
	store.mu.unlock()
	return store.get_social_account(id)
}

fn (mut store Store) set_social_account_paused(id string, paused bool) !SocialAccount {
	_ = store.get_social_account(id)!
	now := time.utc().format_rfc3339()
	p_flag := if paused { '1' } else { '0' }
	store.mu.lock()
	_ = store.db.exec_param_many('UPDATE social_accounts SET paused = ?, updated_at = ? WHERE id = ?',
		[p_flag, now, id])!
	store.mu.unlock()
	store.publish_system_event('social.account_paused', EventData{
		status: if paused { 'paused' } else { 'resumed' }
	})
	return store.get_social_account(id)
}

// --- HTTP Routes ---

@['/v1/social/adapters'; get]
pub fn (app &App) list_social_adapters_route(mut ctx Context) veb.Result {
	adapters := social_platform_adapters()
	return ctx.json({
		'ok':       json2.Any(true)
		'adapters': json2.decode[json2.Any](json2.encode(adapters)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/social/accounts'; get]
pub fn (app &App) list_social_accounts_route(mut ctx Context) veb.Result {
	mut store := app.store
	accounts := store.list_social_accounts() or {
		return json_server_error(mut ctx, 'Unable to list social accounts')
	}
	return ctx.json({
		'ok':       json2.Any(true)
		'accounts': json2.decode[json2.Any](json2.encode(accounts)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/social/accounts'; post]
pub fn (app &App) upsert_social_account_route(mut ctx Context) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object')
	}
	id := json_string_field(fields, 'id')
	platform := json_string_field(fields, 'platform')
	handle := json_string_field(fields, 'handle')
	auto_reply := if ar := fields['auto_reply_enabled'] {
		if ar is bool { ar as bool } else { false }
	} else {
		false
	}
	mut store := app.store
	acc := store.upsert_social_account(id, platform, handle, auto_reply) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'account': json2.decode[json2.Any](json2.encode(acc)) or { json2.Any('') }
	})
}

@['/v1/social/accounts/:id/verify'; post]
pub fn (app &App) verify_social_account_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	acc := store.verify_social_account_live(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'account': json2.decode[json2.Any](json2.encode(acc)) or { json2.Any('') }
	})
}

@['/v1/social/accounts/:id/pause'; post]
pub fn (app &App) pause_social_account_route(mut ctx Context, id string) veb.Result {
	mut paused := true
	if ctx.req.data.trim_space().len > 0 {
		if fields := json2.decode[map[string]json2.Any](ctx.req.data) {
			if p := fields['paused'] {
				if p is bool {
					paused = p as bool
				}
			}
		}
	}
	mut store := app.store
	acc := store.set_social_account_paused(id, paused) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'account': json2.decode[json2.Any](json2.encode(acc)) or { json2.Any('') }
	})
}

@['/v1/social/cost-estimate'; post]
pub fn (app &App) estimate_social_cost_route(mut ctx Context) veb.Result {
	input := json2.decode[SocialCostEstimateInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected cost estimate JSON')
	}
	res := estimate_social_action_cost(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}
