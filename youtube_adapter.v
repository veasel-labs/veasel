module main

import crypto.sha256
import json2
import net.http
import os
import time
import veb

pub const youtube_daily_quota_limit = 10_000
pub const youtube_cost_videos_insert = 1_600
pub const youtube_cost_thumbnails_set = 50
pub const youtube_cost_captions_insert = 400
pub const youtube_cost_playlist_insert = 50
pub const youtube_cost_videos_list = 1
pub const youtube_oauth_token_account = 'veasel-youtube-oauth-token'

pub struct YouTubeQuotaEstimateInput {
pub:
	include_video     bool = true @[json: 'include_video']
	include_thumbnail bool = true @[json: 'include_thumbnail']
	caption_tracks    int  = 1    @[json: 'caption_tracks']
	include_playlist  bool = true @[json: 'include_playlist']
	status_poll_calls int  = 2    @[json: 'status_poll_calls']
	daily_used_units  int         @[json: 'daily_used_units']
}

pub struct YouTubeQuotaEstimateResult {
pub:
	ok                   bool
	total_units          int @[json: 'total_units']
	daily_limit_units    int @[json: 'daily_limit_units']
	remaining_after_run  int @[json: 'remaining_after_run']
	max_full_uploads_day int @[json: 'max_full_uploads_day']
	breakdown            []string
	warnings             []string
}

pub struct YouTubeUploadCheckpoints {
pub mut:
	upload_session_uri     string   @[json: 'upload_session_uri']
	bytes_uploaded         i64      @[json: 'bytes_uploaded']
	total_bytes            i64      @[json: 'total_bytes']
	youtube_video_id       string   @[json: 'youtube_video_id']
	thumbnail_done         bool     @[json: 'thumbnail_done']
	captions_done          []string @[json: 'captions_done']
	playlist_done          bool     @[json: 'playlist_done']
	processing_status      string   @[json: 'processing_status']
	verified_privacy       string   @[json: 'verified_privacy']
	unverified_app_private bool     @[json: 'unverified_app_private']
}

pub struct YouTubeDiagnostics {
pub:
	ok                    bool
	oauth_configured      bool   @[json: 'oauth_configured']
	auth_mode             string @[json: 'auth_mode']
	unverified_app_notice string @[json: 'unverified_app_notice']
	effective_visibility  string @[json: 'effective_visibility']
	daily_quota_limit     int    @[json: 'daily_quota_limit']
}

fn has_youtube_oauth_credentials() bool {
	if os.getenv('VEASEL_YOUTUBE_ACCESS_TOKEN').trim_space().len > 0 {
		return true
	}
	mut backend := native_secret_backend()
	if secret := backend.get(youtube_oauth_token_account) {
		return secret.trim_space().len > 0
	}
	return false
}

fn youtube_oauth_access_token() string {
	env_tok := os.getenv('VEASEL_YOUTUBE_ACCESS_TOKEN').trim_space()
	if env_tok.len > 0 {
		return env_tok
	}
	mut backend := native_secret_backend()
	if secret := backend.get(youtube_oauth_token_account) {
		return secret.trim_space()
	}
	return ''
}

fn youtube_unverified_app_enforced() bool {
	return os.getenv('VEASEL_YOUTUBE_APP_VERIFIED').trim_space() != '1'
}

fn diagnose_youtube_account(acc_status string) YouTubeDiagnostics {
	has_creds := has_youtube_oauth_credentials()
	unverified_app := youtube_unverified_app_enforced()
	return YouTubeDiagnostics{
		ok:                    true
		oauth_configured:      has_creds
		auth_mode:             if has_creds { 'oauth2-pkce' } else { 'draft-only' }
		unverified_app_notice: if unverified_app {
			'Unverified Google OAuth projects lock uploaded videos to private visibility until Google app verification completes.'
		} else {
			'Verified Google OAuth project: public/unlisted/private visibility available.'
		}
		effective_visibility:  if unverified_app { 'private' } else { acc_status }
		daily_quota_limit:     youtube_daily_quota_limit
	}
}

fn estimate_youtube_quota(input YouTubeQuotaEstimateInput) YouTubeQuotaEstimateResult {
	mut total := 0
	mut breakdown := []string{}
	mut warnings := []string{}
	if input.include_video {
		total += youtube_cost_videos_insert
		breakdown << 'videos.insert: ${youtube_cost_videos_insert} units'
	}
	if input.include_thumbnail {
		total += youtube_cost_thumbnails_set
		breakdown << 'thumbnails.set: ${youtube_cost_thumbnails_set} units'
	}
	if input.caption_tracks > 0 {
		cap_units := input.caption_tracks * youtube_cost_captions_insert
		total += cap_units
		breakdown << 'captions.insert x${input.caption_tracks}: ${cap_units} units'
	}
	if input.include_playlist {
		total += youtube_cost_playlist_insert
		breakdown << 'playlistItems.insert: ${youtube_cost_playlist_insert} units'
	}
	if input.status_poll_calls > 0 {
		poll_units := input.status_poll_calls * youtube_cost_videos_list
		total += poll_units
		breakdown << 'videos.list x${input.status_poll_calls}: ${poll_units} units'
	}
	remaining := youtube_daily_quota_limit - input.daily_used_units - total
	if remaining < 0 {
		warnings << 'Estimated quota exceeds default 10,000 units/day limit by ${-remaining} units.'
	}
	if youtube_unverified_app_enforced() {
		warnings << 'Unverified Google OAuth apps can only upload private videos; operator visibility switch happens after verification.'
	}
	return YouTubeQuotaEstimateResult{
		ok:                   true
		total_units:          total
		daily_limit_units:    youtube_daily_quota_limit
		remaining_after_run:  remaining
		max_full_uploads_day: youtube_daily_quota_limit / youtube_cost_videos_insert
		breakdown:            breakdown
		warnings:             warnings
	}
}

fn parse_youtube_308_range_end(range_hdr string) i64 {
	// Parses "bytes=0-1048575" -> 1048576 uploaded bytes
	trimmed := range_hdr.trim_space().to_lower()
	if !trimmed.starts_with('bytes=') {
		return 0
	}
	dash := trimmed.index('-') or { return 0 }
	end_byte := trimmed[dash + 1..].all_before(',').trim_space().i64()
	if end_byte < 0 {
		return 0
	}
	return end_byte + 1
}

fn decode_youtube_checkpoints(raw string) YouTubeUploadCheckpoints {
	if raw.trim_space().len == 0 || raw.trim_space() == '{}' {
		return YouTubeUploadCheckpoints{}
	}
	return json2.decode[YouTubeUploadCheckpoints](raw) or { YouTubeUploadCheckpoints{} }
}

fn (mut store Store) save_youtube_checkpoints(id string, cp YouTubeUploadCheckpoints, status string, ext_url string, err_msg string) !SocialCampaignItem {
	return store.save_youtube_checkpoints_with_receipt(id, cp, status, ext_url, '{}', err_msg)
}

fn safe_youtube_key_prefix(key string, n int) string {
	clean := key.trim_space()
	if clean.len >= n {
		return clean[..n]
	}
	return sha256.hexhash(clean)[..n]
}

fn (mut store Store) save_youtube_checkpoints_with_receipt(id string, cp YouTubeUploadCheckpoints, status string, ext_url string, receipt_json string, err_msg string) !SocialCampaignItem {
	now := time.utc().format_rfc3339()
	cp_json := json2.encode(cp)
	is_non_live := status in ['simulated', 'exported']
	eff_ext_id := if !is_non_live && cp.youtube_video_id.len > 0
		&& !cp.youtube_video_id.starts_with('draft-') {
		'yt:${cp.youtube_video_id}'
	} else {
		''
	}
	eff_pub_at := if status == 'published' { now } else { '' }
	store.mu.lock()
	_ = store.db.exec_param_many('UPDATE social_campaigns SET youtube_video_id = ?, upload_session_uri = ?, bytes_uploaded = ?, checkpoints_json = ?, status = ?, published_at = ?, external_post_id = ?, external_url = ?, delivery_receipt_json = ?, error = ?, updated_at = ? WHERE id = ?',
		[if is_non_live { '' } else { cp.youtube_video_id }, cp.upload_session_uri,
			cp.bytes_uploaded.str(), cp_json, status, eff_pub_at, eff_ext_id, ext_url, receipt_json,
			err_msg, now, id]) or {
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

fn resolve_youtube_campaign_file_path(mut store Store, workspace string, item SocialCampaignItem, raw_path string) !string {
	clean := raw_path.trim_space()
	if clean.len == 0 || clean.contains('\0') {
		return error('YouTube media path is empty or invalid')
	}
	mut base_root := ''
	if item.creative_project_id.len > 0 {
		if cp_proj := store.get_creative_project(item.creative_project_id) {
			base_root = cp_proj.root_path.trim_space()
		}
	}
	if base_root.len == 0 {
		base_root = workspace.trim_space()
	}
	candidate := if os.is_abs_path(clean) {
		clean
	} else if base_root.len > 0 {
		os.join_path(base_root, clean)
	} else {
		clean
	}
	if os.is_link(candidate) || !os.is_file(candidate) {
		return error('YouTube media file not found or symlink rejected: ${candidate}')
	}
	resolved := os.real_path(candidate)
	if !os.is_abs_path(clean) && base_root.len > 0 && os.exists(base_root) {
		canon_base := os.real_path(base_root).trim_right('/')
		if resolved != canon_base && !resolved.starts_with(canon_base + '/') {
			return error('YouTube relative media path escapes project root: ${clean}')
		}
	}
	return resolved
}

// execute_youtube_resumable_launch advances a YouTube campaign idempotently using
// persisted per-step checkpoints. Never uploads a duplicate video if youtube_video_id
// is already set, verifies TOCTOU disk hashes before starting, and falls back cleanly
// in dry_run / Draft-Only mode when OAuth tokens are absent.
fn (mut store Store) execute_youtube_resumable_launch(workspace string, id string, dry_run bool) !SocialCampaignItem {
	cur := store.get_social_campaign(id)!
	if cur.status !in ['approved', 'scheduled', 'uncertain', 'failed', 'publishing'] {
		return error('YouTube campaign must be approved or scheduled before upload (current: ${cur.status})')
	}
	eff_ws := if workspace.trim_space().len > 0 { workspace.trim_space() } else { cur.workspace }
	store.check_social_dispatch_allowed(cur.account_id)!
	_ = store.verify_campaign_revision_before_dispatch(eff_ws, id)!
	store.enforce_social_intent_constraints(cur.intent_id, cur.platform, '', cur.id)!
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

	mut cp := decode_youtube_checkpoints(cur.checkpoints_json)
	if cur.youtube_video_id.len > 0 && cp.youtube_video_id.len == 0 {
		cp.youtube_video_id = cur.youtube_video_id
	}
	if cur.upload_session_uri.len > 0 && cp.upload_session_uri.len == 0 {
		cp.upload_session_uri = cur.upload_session_uri
	}
	if cur.bytes_uploaded > cp.bytes_uploaded {
		cp.bytes_uploaded = cur.bytes_uploaded
	}
	cp.unverified_app_private = youtube_unverified_app_enforced()
	effective_vis := if cp.unverified_app_private {
		'private'
	} else if cur.visibility.len > 0 {
		cur.visibility
	} else {
		'private'
	}
	cp.verified_privacy = effective_vis

	idem_prefix_12 := safe_youtube_key_prefix(cur.idempotency_key, 12)
	idem_prefix_8 := safe_youtube_key_prefix(cur.idempotency_key, 8)
	token := youtube_oauth_access_token()
	if dry_run {
		// Deterministic dry-run simulation: never fabricate published status or yt:draft-* external_post_id.
		if cp.upload_session_uri.len == 0 {
			cp.upload_session_uri = 'simulated://youtube/resumable/${idem_prefix_12}'
		}
		cp.youtube_video_id = ''
		if cur.thumbnail_path.len > 0 {
			cp.thumbnail_done = true
		}
		for cap_path in cur.captions_paths {
			if cap_path !in cp.captions_done {
				cp.captions_done << cap_path
			}
		}
		cp.playlist_done = true
		cp.processing_status = 'simulated'
		receipt := json2.encode({
			'mode':         json2.Any('simulated')
			'verified':     json2.Any(false)
			'provider':     json2.Any('youtube')
			'simulated_at': json2.Any(time.utc().unix())
		})
		return store.save_youtube_checkpoints_with_receipt(id, cp, 'simulated', '', receipt, '')
	}
	mut account_live_ok := false
	if cur.account_id.trim_space().len > 0 {
		acc := store.get_social_account(cur.account_id)!
		account_live_ok = acc.verified && acc.auth_mode != 'draft-only'
	}
	if token.len == 0 || !account_live_ok {
		// Draft-Only export when no live OAuth token or verified live account is configured ($0, never published).
		if cp.upload_session_uri.len == 0 {
			cp.upload_session_uri = 'draft-only://youtube/resumable/${idem_prefix_12}'
		}
		cp.youtube_video_id = ''
		if cur.thumbnail_path.len > 0 {
			cp.thumbnail_done = true
		}
		for cap_path in cur.captions_paths {
			if cap_path !in cp.captions_done {
				cp.captions_done << cap_path
			}
		}
		cp.playlist_done = true
		cp.processing_status = 'draft-only'
		reason := if token.len == 0 {
			'YouTube OAuth token not configured ($0)'
		} else {
			'Account unverified or draft-only ($0)'
		}
		receipt := json2.encode({
			'mode':     json2.Any('draft_only')
			'verified': json2.Any(false)
			'provider': json2.Any('youtube')
			'reason':   json2.Any(reason)
		})
		return store.save_youtube_checkpoints_with_receipt(id, cp, 'exported', '', receipt,
			'${reason}: exported Draft-Only resumable checkpoint plan ($0)')
	}

	// Real YouTube Data API v3 Resumable Upload & Post-Upload Steps
	if cp.youtube_video_id.len == 0 {
		if cur.media_paths.len == 0 {
			return error('YouTube upload requires a local video path in media_paths')
		}
		video_path := resolve_youtube_campaign_file_path(mut store, eff_ws, cur, cur.media_paths[0])!
		total_bytes := i64(os.lstat(video_path)!.size)
		cp.total_bytes = total_bytes
		if cp.upload_session_uri.len == 0 {
			meta := json2.encode({
				'snippet': json2.Any({
					'title':       json2.Any(cur.title)
					'description': json2.Any(cur.body)
					'tags':        json2.Any(cur.tags.map(json2.Any(it)))
				})
				'status':  json2.Any({
					'privacyStatus': json2.Any(effective_vis)
				})
			})
			mut init_req := http.Request{
				url:    'https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status'
				method: .post
				data:   meta
			}
			init_req.add_header(.authorization, 'Bearer ${token}')
			init_req.add_header(.content_type, 'application/json; charset=UTF-8')
			init_req.add_custom_header('X-Upload-Content-Length', total_bytes.str()) or {}
			init_resp := init_req.do() or {
				return store.save_youtube_checkpoints(id, cp, 'uncertain', '',
					'YouTube resumable init network error: ${err.msg()}')
			}
			if init_resp.status_code !in [200, 201] {
				return store.save_youtube_checkpoints(id, cp, 'failed', '',
					'YouTube resumable init failed HTTP ${init_resp.status_code}')
			}
			loc := init_resp.header.get(.location) or { '' }
			if loc.len == 0 {
				return store.save_youtube_checkpoints(id, cp, 'failed', '',
					'YouTube resumable init omitted Location header')
			}
			cp.upload_session_uri = loc
			_ = store.save_youtube_checkpoints(id, cp, 'publishing', '', '')!
		}
		// Upload remaining bytes from cp.bytes_uploaded cleanly
		video_bytes := os.read_file(video_path)!
		chunk := video_bytes[int(cp.bytes_uploaded)..]
		mut up_req := http.Request{
			url:    cp.upload_session_uri
			method: .put
			data:   chunk
		}
		up_req.add_header(.authorization, 'Bearer ${token}')
		up_req.add_custom_header('Content-Range', 'bytes ${cp.bytes_uploaded}-${total_bytes - 1}/${total_bytes}') or {}
		up_resp := up_req.do() or {
			return store.save_youtube_checkpoints(id, cp, 'uncertain', '',
				'YouTube chunk PUT interrupted: ${err.msg()}')
		}
		if up_resp.status_code == 308 {
			range_hdr := up_resp.header.get(.range) or { '' }
			cp.bytes_uploaded = parse_youtube_308_range_end(range_hdr)
			return store.save_youtube_checkpoints(id, cp, 'publishing', '',
				'308 Resume Incomplete at ${cp.bytes_uploaded}/${total_bytes} bytes')
		}
		if up_resp.status_code !in [200, 201] {
			return store.save_youtube_checkpoints(id, cp, 'failed', '',
				'YouTube video upload failed HTTP ${up_resp.status_code}')
		}
		up_body := json2.decode[map[string]json2.Any](up_resp.body) or { map[string]json2.Any{} }
		vid := json_string_field(up_body, 'id')
		if vid.len == 0 {
			return store.save_youtube_checkpoints(id, cp, 'uncertain', '',
				'YouTube response omitted video id')
		}
		cp.youtube_video_id = vid
		cp.bytes_uploaded = total_bytes
		_ = store.save_youtube_checkpoints(id, cp, 'publishing',
			'https://www.youtube.com/watch?v=${vid}', '')!
	}

	// Post-upload idempotent checkpoints: thumbnail -> captions -> playlist -> processing status poll
	ext_watch_url := 'https://www.youtube.com/watch?v=${cp.youtube_video_id}'
	if cur.thumbnail_path.len > 0 && !cp.thumbnail_done {
		thumb_path := resolve_youtube_campaign_file_path(mut store, eff_ws, cur, cur.thumbnail_path) or {
			return store.save_youtube_checkpoints(id, cp, 'failed', ext_watch_url,
				'Thumbnail resolution failed: ${err.msg()}')
		}
		thumb_bytes := os.read_file(thumb_path)!
		mut t_req := http.Request{
			url:    'https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${cp.youtube_video_id}'
			method: .post
			data:   thumb_bytes
		}
		t_req.add_header(.authorization, 'Bearer ${token}')
		t_resp := t_req.do() or {
			return store.save_youtube_checkpoints(id, cp, 'failed', ext_watch_url,
				'Thumbnail upload failed: ${err.msg()}')
		}
		if t_resp.status_code !in [200, 201] {
			return store.save_youtube_checkpoints(id, cp, 'failed', ext_watch_url,
				'Thumbnail upload HTTP ${t_resp.status_code}')
		}
		cp.thumbnail_done = true
	}
	for cap_path in cur.captions_paths {
		if cap_path in cp.captions_done {
			continue
		}
		resolved_cap := resolve_youtube_campaign_file_path(mut store, eff_ws, cur, cap_path) or {
			return store.save_youtube_checkpoints(id, cp, 'failed', ext_watch_url,
				'Caption file resolution failed: ${err.msg()}')
		}
		cap_bytes := os.read_file(resolved_cap)!
		cap_meta := json2.encode({
			'snippet': json2.Any({
				'videoId':  json2.Any(cp.youtube_video_id)
				'language': json2.Any('en')
				'name':     json2.Any(os.file_name(resolved_cap))
			})
		})
		boundary := 'veasel_yt_cap_${idem_prefix_8}'
		multipart := '--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${cap_meta}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n${cap_bytes}\r\n--${boundary}--\r\n'
		mut cap_req := http.Request{
			url:    'https://www.googleapis.com/upload/youtube/v3/captions?part=snippet&uploadType=multipart'
			method: .post
			data:   multipart
		}
		cap_req.add_header(.authorization, 'Bearer ${token}')
		cap_req.add_header(.content_type, 'multipart/related; boundary=${boundary}')
		cap_resp := cap_req.do() or {
			return store.save_youtube_checkpoints(id, cp, 'failed', ext_watch_url,
				'Caption upload failed (${cap_path}): ${err.msg()}')
		}
		if cap_resp.status_code !in [200, 201] {
			return store.save_youtube_checkpoints(id, cp, 'failed', ext_watch_url,
				'Caption upload HTTP ${cap_resp.status_code} (${cap_path})')
		}
		cp.captions_done << cap_path
	}
	// Do not fabricate playlist_done in live mode when no playlistItems.insert call was made.
	cp.playlist_done = false
	// Poll YouTube Data API v3 videos.list processingDetails before reporting processing_status = 'succeeded'.
	mut poll_req := http.Request{
		url:    'https://www.googleapis.com/youtube/v3/videos?part=processingDetails,status&id=${cp.youtube_video_id}'
		method: .get
	}
	poll_req.add_header(.authorization, 'Bearer ${token}')
	poll_resp := poll_req.do() or {
		cp.processing_status = 'unknown'
		return store.save_youtube_checkpoints(id, cp, 'uncertain', ext_watch_url,
			'YouTube videos.list processing poll failed: ${err.msg()}')
	}
	if poll_resp.status_code != 200 {
		cp.processing_status = 'unknown'
		return store.save_youtube_checkpoints(id, cp, 'uncertain', ext_watch_url,
			'YouTube videos.list processing poll HTTP ${poll_resp.status_code}')
	}
	mut proc_status := 'processing'
	if poll_map := json2.decode[map[string]json2.Any](poll_resp.body) {
		if items_any := poll_map['items'] {
			if items_any is []json2.Any && (items_any as []json2.Any).len > 0 {
				first := (items_any as []json2.Any)[0]
				if first is map[string]json2.Any {
					if pd := (first as map[string]json2.Any)['processingDetails'] {
						if pd is map[string]json2.Any {
							ps := json_string_field(pd as map[string]json2.Any, 'processingStatus')
							if ps.len > 0 {
								proc_status = ps
							}
						}
					}
				}
			}
		}
	}
	cp.processing_status = proc_status
	final_status := match proc_status {
		'succeeded' { 'published' }
		'failed', 'terminated' { 'failed' }
		else { 'publishing' }
	}
	live_receipt := json2.encode({
		'mode':              json2.Any('live')
		'provider':          json2.Any('youtube')
		'youtube_video_id':  json2.Any(cp.youtube_video_id)
		'processing_status': json2.Any(proc_status)
		'verified':          json2.Any(final_status == 'published')
		'verified_privacy':  json2.Any(cp.verified_privacy)
	})
	return store.save_youtube_checkpoints_with_receipt(id, cp, final_status, ext_watch_url,
		live_receipt, '')
}

// --- HTTP Routes ---

@['/v1/social/youtube/quota-estimate'; post]
pub fn (app &App) youtube_quota_estimate_route(mut ctx Context) veb.Result {
	input := if ctx.req.data.trim_space().len > 0 {
		json2.decode[YouTubeQuotaEstimateInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected YouTube quota estimate JSON')
		}
	} else {
		YouTubeQuotaEstimateInput{}
	}
	return ctx.json(estimate_youtube_quota(input))
}

@['/v1/social/youtube/accounts/:id/diagnostics'; get]
pub fn (app &App) youtube_account_diagnostics_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	acc := store.get_social_account(id) or {
		return ctx.json(diagnose_youtube_account('private'))
	}
	return ctx.json(diagnose_youtube_account(acc.status))
}

@['/v1/social/youtube/campaigns/:id/upload'; post]
pub fn (app &App) youtube_upload_campaign_route(mut ctx Context, id string) veb.Result {
	mut dry_run := true
	if ctx.req.data.trim_space().len > 0 {
		if fields := json2.decode[map[string]json2.Any](ctx.req.data) {
			if dr := fields['dry_run'] {
				if dr is bool {
					dry_run = dr as bool
				}
			}
		}
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	mut store := app.store
	updated := store.execute_youtube_resumable_launch(ws, id, dry_run) or {
		if err.msg().contains('artifact_modified_on_disk') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':       json2.Any(true)
		'campaign': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/social/youtube/campaigns/:id/ingest-comments'; post]
pub fn (app &App) youtube_ingest_comments_route(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected comments JSON payload')
	}
	project_id := json_string_field(fields, 'project_id')
	mut ingested := []FeedbackItemRecord{}
	mut store := app.store
	if c_any := fields['comments'] {
		if c_any is []json2.Any {
			for item in c_any as []json2.Any {
				if item is map[string]json2.Any {
					cm := item as map[string]json2.Any
					author := json_string_field(cm, 'author')
					ext_id := json_string_field(cm, 'id')
					text := json_string_field(cm, 'text')
					if text.trim_space().len > 0 {
						fb := store.ingest_community_feedback(project_id, 'youtube_comment:${id}',
							ext_id, author, text) or { continue }
						ingested << fb
					}
				}
			}
		}
	}
	return ctx.json({
		'ok':       json2.Any(true)
		'ingested': json2.decode[json2.Any](json2.encode(ingested)) or { json2.Any([]json2.Any{}) }
	})
}
