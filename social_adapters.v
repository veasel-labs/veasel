module main

import db.sqlite
import json2
import net.http
import os
import time
import veb

const buffer_token_keychain_account = 'veasel_social_buffer_token'
const linkedin_token_keychain_account = 'veasel_social_linkedin_token'

pub struct SocialAdapterCapabilities {
pub:
	read_mentions       bool   @[json: 'read_mentions']
	read_metrics        bool   @[json: 'read_metrics']
	publish_text        bool   @[json: 'publish_text']
	publish_media       bool   @[json: 'publish_media']
	publish_links       bool   @[json: 'publish_links']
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

fn buffer_api_url() string {
	env_url := os.getenv('VEASEL_BUFFER_API_URL').trim_space().trim_right('/')
	if env_url.len > 0 {
		return env_url
	}
	return 'https://api.buffer.com'
}

fn buffer_api_token() string {
	for env_name in ['VEASEL_BUFFER_API_KEY', 'BUFFER_API_KEY'] {
		val := os.getenv(env_name).trim_space()
		if val.len > 0 {
			return val
		}
	}
	mut backend := native_secret_backend()
	if secret := backend.get(buffer_token_keychain_account) {
		return secret.trim_space()
	}
	return ''
}

fn has_buffer_api_token() bool {
	return buffer_api_token().len > 0
}

fn linkedin_api_base() string {
	env_url := os.getenv('VEASEL_LINKEDIN_API_BASE').trim_space().trim_right('/')
	if env_url.len > 0 {
		return env_url
	}
	return 'https://api.linkedin.com'
}

fn linkedin_access_token() string {
	for env_name in ['VEASEL_LINKEDIN_ACCESS_TOKEN', 'LINKEDIN_ACCESS_TOKEN'] {
		val := os.getenv(env_name).trim_space()
		if val.len > 0 {
			return val
		}
	}
	mut backend := native_secret_backend()
	if secret := backend.get(linkedin_token_keychain_account) {
		return secret.trim_space()
	}
	return ''
}

fn has_linkedin_access_token() bool {
	return linkedin_access_token().len > 0
}

fn linkedin_api_version() string {
	ver := os.getenv('LINKEDIN_API_VERSION').trim_space()
	if ver.len > 0 {
		return ver
	}
	return '202611'
}

fn buffer_graphql_post(query string, variables map[string]json2.Any) !http.Response {
	token := buffer_api_token()
	if token.len == 0 {
		return error('Buffer API token not configured')
	}
	mut payload := map[string]json2.Any{}
	payload['query'] = json2.Any(query)
	if variables.len > 0 {
		payload['variables'] = json2.Any(variables)
	}
	mut req := http.Request{
		url:    buffer_api_url()
		method: .post
		data:   json2.encode(payload)
	}
	req.add_header(.authorization, 'Bearer ${token}')
	req.add_header(.content_type, 'application/json')
	req.add_header(.accept, 'application/json')
	return req.do()
}

fn social_platform_adapters() []SocialPlatformAdapter {
	xurl_avail := os.getenv('VEASEL_XURL_BIN').trim_space().len > 0
		|| os.find_abs_path_of_executable('xurl') != none
	gh_avail := os.find_abs_path_of_executable('gh') != none
	buf_avail := has_buffer_api_token()
	li_avail := has_linkedin_access_token()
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
				publish_links:       xurl_avail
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
			id:           'buffer'
			name:         'Buffer (GraphQL)'
			tier:         1
			available:    buf_avail
			capabilities: SocialAdapterCapabilities{
				read_mentions:       false
				read_metrics:        false
				publish_text:        true
				publish_media:       true
				publish_links:       true
				publish_thread:      false
				schedule_native:     true
				delete_post:         false
				auth_mode:           if buf_avail { 'buffer-graphql' } else { 'draft-only' }
				cost_model:          'free-3-channels-10-queue'
				draft_only_fallback: true
			}
			notes:        'Tier 1 Buffer GraphQL API: schedules or publishes posts across connected Buffer channels (free tier supports 3 channels and 10 queued posts per channel) with Draft-Only fallback.'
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
				publish_links:       gh_avail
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
			name:         'LinkedIn (Posts API)'
			tier:         1
			available:    li_avail
			capabilities: SocialAdapterCapabilities{
				read_mentions:       false
				read_metrics:        false
				publish_text:        true
				publish_media:       false
				publish_links:       true
				publish_thread:      false
				schedule_native:     false
				delete_post:         false
				auth_mode:           if li_avail { 'linkedin-oauth2' } else { 'draft-only' }
				cost_model:          'free-self-serve-w_member_social'
				draft_only_fallback: true
			}
			notes:        'Tier 1 Official LinkedIn Posts API (POST /rest/posts with w_member_social OAuth2 + /v2/userinfo verification) and Draft-Only fallback.'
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
	match acc.platform {
		'x' {
			env_xurl := os.getenv('VEASEL_XURL_BIN').trim_space()
			xurl := if env_xurl.len > 0 {
				env_xurl
			} else {
				os.find_abs_path_of_executable('xurl') or { return acc }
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
				[uname, uid, now, id]) or {
				store.mu.unlock()
				return err
			}
			store.mu.unlock()
			return store.get_social_account(id)
		}
		'linkedin' {
			token := linkedin_access_token()
			if token.len == 0 {
				return acc
			}
			mut req := http.Request{
				url:    '${linkedin_api_base()}/v2/userinfo'
				method: .get
			}
			req.add_header(.authorization, 'Bearer ${token}')
			req.add_header(.accept, 'application/json')
			resp := req.do() or { return acc }
			if resp.status_code != 200 {
				return acc
			}
			root := json2.decode[map[string]json2.Any](resp.body) or { return acc }
			sub := json_string_field(root, 'sub')
			if sub.len == 0 {
				return acc
			}
			person_urn := if sub.starts_with('urn:li:person:') {
				sub
			} else {
				'urn:li:person:${sub}'
			}
			mut handle := json_string_field(root, 'preferred_username')
			if handle.len == 0 {
				handle = json_string_field(root, 'name')
			}
			if handle.len == 0 {
				handle = sub
			}
			now := time.utc().format_rfc3339()
			store.mu.lock()
			_ = store.db.exec_param_many("UPDATE social_accounts SET handle = ?, user_id = ?, verified = 1, auth_mode = 'linkedin-oauth2', status = 'active', updated_at = ? WHERE id = ?",
				[handle, person_urn, now, id]) or {
				store.mu.unlock()
				return err
			}
			store.mu.unlock()
			return store.get_social_account(id)
		}
		'buffer' {
			if !has_buffer_api_token() {
				return acc
			}
			resp := buffer_graphql_post('query { account { id organizations { id name } } }',
				map[string]json2.Any{}) or { return acc }
			if resp.status_code !in [200, 201] {
				return acc
			}
			root := json2.decode[map[string]json2.Any](resp.body) or { return acc }
			data_any := root['data'] or { return acc }
			if data_any !is map[string]json2.Any {
				return acc
			}
			acc_any := (data_any as map[string]json2.Any)['account'] or { return acc }
			if acc_any !is map[string]json2.Any {
				return acc
			}
			am := acc_any as map[string]json2.Any
			mut org_id := ''
			mut org_name := ''
			if orgs_any := am['organizations'] {
				if orgs_any is []json2.Any && (orgs_any as []json2.Any).len > 0 {
					first := (orgs_any as []json2.Any)[0]
					if first is map[string]json2.Any {
						fm := first as map[string]json2.Any
						org_id = json_string_field(fm, 'id')
						org_name = json_string_field(fm, 'name')
					}
				}
			}
			// Resolve real Buffer channelId (not organizationId) for createPost.
			mut channel_id := ''
			mut channel_name := ''
			if org_id.len > 0 {
				ch_query := 'query Channels(\$organizationId: OrganizationId!) { channels(input: { organizationId: \$organizationId }) { id name service serviceId } }'
				if ch_resp := buffer_graphql_post(ch_query, {
					'organizationId': json2.Any(org_id)
				})
				{
					if ch_resp.status_code in [200, 201] {
						if ch_root := json2.decode[map[string]json2.Any](ch_resp.body) {
							if cd := ch_root['data'] {
								if cd is map[string]json2.Any {
									if ch_any := (cd as map[string]json2.Any)['channels'] {
										if ch_any is []json2.Any {
											hint := '${acc.id} ${acc.handle}'.to_lower()
											mut want_service := ''
											if hint.contains('linkedin') {
												want_service = 'linkedin'
											} else if hint.contains('twitter')
												|| hint.contains('-x-')
												|| hint.contains('_x_')
												|| hint.starts_with('x-')
												|| hint.starts_with('buf-x')
												|| hint.starts_with('buffer-x') {
												want_service = 'twitter'
											} else if hint.contains('mastodon') {
												want_service = 'mastodon'
											} else if hint.contains('bluesky') {
												want_service = 'bluesky'
											} else if hint.contains('instagram') {
												want_service = 'instagram'
											} else if hint.contains('youtube') {
												want_service = 'youtube'
											}
											mut first_ch_id := ''
											mut first_ch_name := ''
											mut matched_ch_id := ''
											mut matched_ch_name := ''
											for item in ch_any as []json2.Any {
												if item !is map[string]json2.Any {
													continue
												}
												cm := item as map[string]json2.Any
												cid := json_string_field(cm, 'id').trim_space()
												cname := json_string_field(cm, 'name').trim_space()
												cservice := json_string_field(cm, 'service').to_lower()
												if cid.len == 0 {
													continue
												}
												if first_ch_id.len == 0 {
													first_ch_id = cid
													first_ch_name = cname
												}
												if acc.user_id.len > 0 && cid == acc.user_id {
													matched_ch_id = cid
													matched_ch_name = cname
													break
												}
												if want_service.len > 0 && cservice == want_service
													&& matched_ch_id.len == 0 {
													matched_ch_id = cid
													matched_ch_name = cname
												}
											}
											if matched_ch_id.len > 0 {
												channel_id = matched_ch_id
												channel_name = matched_ch_name
											} else if first_ch_id.len > 0 {
												channel_id = first_ch_id
												channel_name = first_ch_name
											}
										}
									}
								}
							}
						}
					}
				}
			}
			uid := if channel_id.len > 0 {
				channel_id
			} else if acc.user_id.len > 0 {
				acc.user_id
			} else if org_id.len > 0 {
				org_id
			} else {
				json_string_field(am, 'id')
			}
			if uid.len == 0 {
				return acc
			}
			handle := if acc.handle.len > 0 {
				acc.handle
			} else if channel_name.len > 0 {
				channel_name
			} else if org_name.len > 0 {
				org_name
			} else {
				uid
			}
			now := time.utc().format_rfc3339()
			store.mu.lock()
			_ = store.db.exec_param_many("UPDATE social_accounts SET handle = ?, user_id = ?, verified = 1, auth_mode = 'buffer-graphql', status = 'active', updated_at = ? WHERE id = ?",
				[handle, uid, now, id]) or {
				store.mu.unlock()
				return err
			}
			store.mu.unlock()
			return store.get_social_account(id)
		}
		else {
			return acc
		}
	}
}

fn (mut store Store) set_social_account_paused(id string, paused bool) !SocialAccount {
	_ = store.get_social_account(id)!
	now := time.utc().format_rfc3339()
	p_flag := if paused { '1' } else { '0' }
	store.mu.lock()
	_ = store.db.exec_param_many('UPDATE social_accounts SET paused = ?, updated_at = ? WHERE id = ?',
		[p_flag, now, id]) or {
		store.mu.unlock()
		return err
	}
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

fn fetch_buffer_channels_payload(org_filter string) !map[string]json2.Any {
	if !has_buffer_api_token() {
		return {
			'ok':            json2.Any(true)
			'mode':          json2.Any('draft-only')
			'configured':    json2.Any(false)
			'organizations': json2.Any([]json2.Any{})
			'channels':      json2.Any([]json2.Any{})
			'message':       json2.Any('Buffer API token not configured; operating in draft-only mode.')
		}
	}
	acct_resp := buffer_graphql_post('query { account { organizations { id name } } }',
		map[string]json2.Any{})!
	if acct_resp.status_code !in [200, 201] {
		return error('Buffer account query failed HTTP ${acct_resp.status_code}')
	}
	acct_root := json2.decode[map[string]json2.Any](acct_resp.body) or {
		return error('Invalid Buffer account GraphQL JSON')
	}
	mut orgs := []json2.Any{}
	mut org_ids := []string{}
	if data_any := acct_root['data'] {
		if data_any is map[string]json2.Any {
			if a_any := (data_any as map[string]json2.Any)['account'] {
				if a_any is map[string]json2.Any {
					if o_any := (a_any as map[string]json2.Any)['organizations'] {
						if o_any is []json2.Any {
							for item in o_any as []json2.Any {
								orgs << item
								if item is map[string]json2.Any {
									oid := json_string_field(item as map[string]json2.Any, 'id')
									if oid.len > 0 && (org_filter.len == 0 || org_filter == oid) {
										org_ids << oid
									}
								}
							}
						}
					}
				}
			}
		}
	}
	if org_filter.len > 0 && org_filter !in org_ids {
		org_ids << org_filter
	}
	mut channels := []json2.Any{}
	for oid in org_ids {
		ch_query := 'query Channels(\$organizationId: OrganizationId!) { channels(input: { organizationId: \$organizationId }) { id name service serviceId } }'
		ch_resp := buffer_graphql_post(ch_query, {
			'organizationId': json2.Any(oid)
		}) or { continue }
		if ch_resp.status_code !in [200, 201] {
			continue
		}
		if ch_root := json2.decode[map[string]json2.Any](ch_resp.body) {
			if cd := ch_root['data'] {
				if cd is map[string]json2.Any {
					if ch_any := (cd as map[string]json2.Any)['channels'] {
						if ch_any is []json2.Any {
							for ch in ch_any as []json2.Any {
								channels << ch
							}
						}
					}
				}
			}
		}
	}
	return {
		'ok':            json2.Any(true)
		'mode':          json2.Any('live')
		'configured':    json2.Any(true)
		'organizations': json2.Any(orgs)
		'channels':      json2.Any(channels)
	}
}

@['/v1/social/buffer/channels'; get]
pub fn (app &App) list_buffer_channels_route(mut ctx Context) veb.Result {
	org_id := (ctx.query['organization_id'] or { '' }).trim_space()
	payload := fetch_buffer_channels_payload(org_id) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(payload)
}
