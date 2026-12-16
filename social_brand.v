module main

import json2
import os
import time
import veb

const default_banned_hype_phrases = ['delve', 'game-changer', 'game changer', 'revolutionize',
	'tapestry', 'unlock the power', 'paradigm shift', 'supercharge', 'synergy', 'elevate your',
	'unleash the', 'reimagine', 'next-generation ai']

pub struct SocialBrandFeedback {
pub:
	original  string
	edited    string
	reason    string
	timestamp string
}

pub struct SocialBrandProfile {
pub:
	id                      string
	owner                   string
	voice_traits            []string @[json: 'voice_traits']
	languages               []string
	banned_phrases          []string              @[json: 'banned_phrases']
	ban_em_dashes           bool = true           @[json: 'ban_em_dashes']
	require_claim_links     bool = true           @[json: 'require_claim_links']
	public_source_allowlist []string              @[json: 'public_source_allowlist']
	feedback_log            []SocialBrandFeedback @[json: 'feedback_log']
}

pub struct SocialLintViolation {
pub:
	rule       string // em_dash | double_hyphen_dash | ai_hype | unlinked_claim | private_source_leak
	message    string
	match_text string @[json: 'match_text'; omitempty]
}

pub struct SocialLintResult {
pub:
	ok         bool
	passed     bool
	violations []SocialLintViolation
}

fn default_social_brand_profile(id string) SocialBrandProfile {
	return SocialBrandProfile{
		id:                      id
		owner:                   id
		voice_traits:            ['technical', 'concise', 'direct', 'no-hype']
		languages:               ['en', 'es-AR']
		banned_phrases:          default_banned_hype_phrases.clone()
		ban_em_dashes:           true
		require_claim_links:     true
		public_source_allowlist: []string{}
		feedback_log:            []SocialBrandFeedback{}
	}
}

fn brands_dir_in_workspace(workspace string) !string {
	ws := canonical_workspace_root(workspace)!
	dir := os.join_path(ws, 'brands')
	if os.is_link(dir) {
		return error('brands directory must not be a symlink')
	}
	ensure_directory(dir)!
	return dir
}

fn parse_brand_yaml(id string, raw string) SocialBrandProfile {
	mut prof := default_social_brand_profile(id)
	mut current_list := ''
	for raw_line in raw.split_into_lines() {
		line := raw_line.trim_right('\r')
		trimmed := line.trim_space()
		if trimmed.len == 0 || trimmed.starts_with('#') {
			continue
		}
		if trimmed.starts_with('- ') && current_list.len > 0 {
			item := trimmed[2..].trim_space().trim('\'"')
			match current_list {
				'voice_traits' {
					if item !in prof.voice_traits {
						mut vt := prof.voice_traits.clone()
						vt << item
						prof = SocialBrandProfile{
							...prof
							voice_traits: vt
						}
					}
				}
				'languages' {
					if item !in prof.languages {
						mut ls := prof.languages.clone()
						ls << item
						prof = SocialBrandProfile{
							...prof
							languages: ls
						}
					}
				}
				'banned_phrases' {
					if item !in prof.banned_phrases {
						mut bp := prof.banned_phrases.clone()
						bp << item
						prof = SocialBrandProfile{
							...prof
							banned_phrases: bp
						}
					}
				}
				'public_source_allowlist' {
					if !is_private_or_forbidden_source_ref(item)
						&& item !in prof.public_source_allowlist {
						mut psa := prof.public_source_allowlist.clone()
						psa << item
						prof = SocialBrandProfile{
							...prof
							public_source_allowlist: psa
						}
					}
				}
				else {}
			}
			continue
		}
		colon := trimmed.index(':') or { continue }
		key := trimmed[..colon].trim_space()
		val := trimmed[colon + 1..].trim_space().trim('\'"')
		current_list = ''
		match key {
			'owner' {
				if val.len > 0 {
					prof = SocialBrandProfile{
						...prof
						owner: val
					}
				}
			}
			'ban_em_dashes' {
				prof = SocialBrandProfile{
					...prof
					ban_em_dashes: val != 'false'
				}
			}
			'require_claim_links' {
				prof = SocialBrandProfile{
					...prof
					require_claim_links: val != 'false'
				}
			}
			'voice_traits', 'languages', 'banned_phrases', 'public_source_allowlist' {
				current_list = key
				if key == 'voice_traits' {
					prof = SocialBrandProfile{
						...prof
						voice_traits: []string{}
					}
				} else if key == 'languages' {
					prof = SocialBrandProfile{
						...prof
						languages: []string{}
					}
				} else if key == 'banned_phrases' {
					prof = SocialBrandProfile{
						...prof
						banned_phrases: default_banned_hype_phrases.clone()
					}
				} else if key == 'public_source_allowlist' {
					prof = SocialBrandProfile{
						...prof
						public_source_allowlist: []string{}
					}
				}
			}
			else {}
		}
	}
	return prof
}

fn serialize_brand_yaml(prof SocialBrandProfile) string {
	mut lines := [
		'id: ${prof.id}',
		'owner: ${prof.owner}',
		'ban_em_dashes: ${prof.ban_em_dashes}',
		'require_claim_links: ${prof.require_claim_links}',
		'voice_traits:',
	]
	for t in prof.voice_traits {
		lines << '  - ${t}'
	}
	lines << 'languages:'
	for l in prof.languages {
		lines << '  - ${l}'
	}
	lines << 'banned_phrases:'
	for b in prof.banned_phrases {
		lines << '  - "${b}"'
	}
	lines << 'public_source_allowlist:'
	for s in prof.public_source_allowlist {
		if !is_private_or_forbidden_source_ref(s) {
			lines << '  - ${s}'
		}
	}
	return lines.join('\n') + '\n'
}

fn load_social_brand(workspace string, id string) !SocialBrandProfile {
	if !is_valid_person_slug(id) {
		return error('invalid brand id')
	}
	if workspace.trim_space().len == 0 {
		return default_social_brand_profile(id)
	}
	dir := brands_dir_in_workspace(workspace)!
	path := os.join_path(dir, '${id}.yaml')
	if !os.exists(path) {
		return default_social_brand_profile(id)
	}
	if os.is_link(path) {
		return error('brand file must not be a symlink')
	}
	raw := os.read_file(path)!
	mut prof := parse_brand_yaml(id, raw)
	fb_path := os.join_path(dir, '${id}.feedback.json')
	if os.is_file(fb_path) && !os.is_link(fb_path) {
		if fb_raw := os.read_file(fb_path) {
			if fb := json2.decode[[]SocialBrandFeedback](fb_raw) {
				prof = SocialBrandProfile{
					...prof
					feedback_log: fb
				}
			}
		}
	}
	return prof
}

fn save_social_brand(workspace string, prof SocialBrandProfile) !SocialBrandProfile {
	if !is_valid_person_slug(prof.id) {
		return error('invalid brand id')
	}
	for s in prof.public_source_allowlist {
		if is_private_or_forbidden_source_ref(s) {
			return error('private/client source ${s} cannot be placed in brand public_source_allowlist')
		}
	}
	dir := brands_dir_in_workspace(workspace)!
	yaml_path := os.join_path(dir, '${prof.id}.yaml')
	if os.is_link(yaml_path) {
		return error('brand file must not be a symlink')
	}
	write_private_file_atomic(yaml_path, serialize_brand_yaml(prof))!
	return prof
}

fn is_public_source_allowed_in_workspace(workspace string, source_ref string, brand SocialBrandProfile) bool {
	if is_private_or_forbidden_source_ref(source_ref) {
		return false
	}
	if brand.public_source_allowlist.len > 0 {
		for allowed in brand.public_source_allowlist {
			if source_ref == allowed || source_ref.contains(allowed) {
				return true
			}
		}
		return false
	}
	if workspace.trim_space().len == 0 {
		return true
	}
	pyaml := os.join_path(workspace, 'projects.yaml')
	if !os.is_file(pyaml) || os.is_link(pyaml) {
		return true
	}
	lines := os.read_lines(pyaml) or { return true }
	mut cur_name := ''
	mut cur_source := ''
	mut cur_pub := false
	mut cur_social := false
	mut matched := false
	for line in lines {
		t := line.trim_space()
		if t.starts_with('- ') {
			if matched {
				return cur_pub && cur_social
			}
			rest := t[2..].trim_space()
			cur_name = if rest.starts_with('name:') {
				rest['name:'.len..].trim_space().trim('\'"')
			} else {
				''
			}
			cur_source = ''
			cur_pub = false
			cur_social = false
			matched = cur_name.len > 0 && cur_name == source_ref
		} else if t.starts_with('name:') {
			cur_name = t['name:'.len..].trim_space().trim('\'"')
			if cur_name == source_ref {
				matched = true
			}
		} else if t.starts_with('source:') {
			cur_source = t['source:'.len..].trim_space().trim('\'"')
			if cur_source == source_ref || cur_source.ends_with('/' + source_ref) {
				matched = true
			}
		} else if t.starts_with('visibility:') {
			v := t['visibility:'.len..].trim_space().trim('\'"').to_lower()
			if v in ['public', 'true'] {
				cur_pub = true
			} else if v in ['private', 'false'] {
				cur_pub = false
			}
		} else if t.starts_with('public_visibility:') {
			v := t['public_visibility:'.len..].trim_space().trim('\'"').to_lower()
			if v in ['public', 'true'] {
				cur_pub = true
			} else if v in ['private', 'false'] {
				cur_pub = false
			}
		} else if t.starts_with('social_enabled:') {
			if t['social_enabled:'.len..].trim_space().trim('\'"').to_lower() == 'true' {
				cur_social = true
			}
		} else if t.starts_with('social_allowlist:') {
			if t['social_allowlist:'.len..].trim_space().trim('\'"').to_lower() == 'true' {
				cur_social = true
			}
		}
	}
	if matched {
		return cur_pub && cur_social
	}
	return true
}

fn lint_social_copy(text string, brand SocialBrandProfile, source_ref string) SocialLintResult {
	mut violations := []SocialLintViolation{}
	if brand.ban_em_dashes {
		if text.contains('—') {
			violations << SocialLintViolation{
				rule:       'em_dash'
				message:    'Em dashes (—) are forbidden in personal social copy; use a comma, period, colon, or parentheses.'
				match_text: '—'
			}
		}
		if text.contains(' -- ') || text.contains('-- ') || text.contains(' --') {
			violations << SocialLintViolation{
				rule:       'double_hyphen_dash'
				message:    'Double-hyphen em-dash substitutes (--) are forbidden in personal social copy.'
				match_text: '--'
			}
		}
	}
	low := text.to_lower()
	for phrase in default_banned_hype_phrases {
		if low.contains(phrase) {
			violations << SocialLintViolation{
				rule:       'ai_hype'
				message:    'Generic AI hype phrase "${phrase}" is blocked by editorial guidelines.'
				match_text: phrase
			}
		}
	}
	for phrase in brand.banned_phrases {
		p_low := phrase.trim_space().to_lower()
		if p_low.len > 0 && p_low !in default_banned_hype_phrases && low.contains(p_low) {
			violations << SocialLintViolation{
				rule:       'ai_hype'
				message:    'Brand banned phrase "${phrase}" is blocked.'
				match_text: phrase
			}
		}
	}
	// Hard-deny private/client repo references in copy
	for forbidden in ['nanlabs', 'skypiea', '.audit-private'] {
		if low.contains(forbidden) {
			violations << SocialLintViolation{
				rule:       'private_source_leak'
				message:    'Private/client identifier "${forbidden}" is strictly forbidden in social copy.'
				match_text: forbidden
			}
		}
	}
	if source_ref.trim_space().len > 0 && is_private_or_forbidden_source_ref(source_ref) {
		violations << SocialLintViolation{
			rule:       'private_source_leak'
			message:    'Source "${source_ref}" is blocked by public_source_allowlist.'
			match_text: source_ref
		}
	}
	if brand.require_claim_links {
		has_claim := low.contains('benchmark') || low.contains('speedup') || low.contains('faster than')
			|| low.contains('latency') || low.contains('throughput') || low.contains('100%')
		has_evidence := low.contains('https://') || low.contains('http://')
			|| low.contains('github.com/') || low.contains('commit ') || low.contains('pr #')
		if has_claim && !has_evidence {
			violations << SocialLintViolation{
				rule:    'unlinked_claim'
				message: 'Technical/benchmark claim requires a link to a verified repo artifact, commit, or PR.'
			}
		}
	}
	return SocialLintResult{
		ok:         true
		passed:     violations.len == 0
		violations: violations
	}
}

// --- HTTP Routes ---

@['/v1/social/brands'; get]
pub fn (app &App) list_social_brands_route(mut ctx Context) veb.Result {
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }.trim_space()
	mut brands := []SocialBrandProfile{}
	if ws.len > 0 {
		if dir := brands_dir_in_workspace(ws) {
			files := os.ls(dir) or { []string{} }
			for f in files {
				if f.ends_with('.yaml') {
					id := f[..f.len - '.yaml'.len]
					if b := load_social_brand(ws, id) {
						brands << b
					}
				}
			}
		}
	}
	if brands.len == 0 {
		brands << default_social_brand_profile('default')
	}
	return ctx.json({
		'ok':     json2.Any(true)
		'brands': json2.decode[json2.Any](json2.encode(brands)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/social/brands/:id'; put]
pub fn (app &App) put_social_brand_route(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected brand profile JSON')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace is required')
	}
	mut clean := map[string]json2.Any{}
	for k, v in fields {
		if k != 'workspace' && k != 'directory' {
			clean[k] = v
		}
	}
	clean['id'] = json2.Any(id)
	prof := json2.decode[SocialBrandProfile](json2.encode(clean)) or {
		return json_request_error(mut ctx, 'Invalid brand profile shape')
	}
	saved := save_social_brand(ws, prof) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':    json2.Any(true)
		'brand': json2.decode[json2.Any](json2.encode(saved)) or { json2.Any('') }
	})
}

@['/v1/social/brands/:id/lint'; post]
pub fn (app &App) lint_social_brand_route(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with text')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	text := json_string_field(fields, 'text')
	source_ref := json_string_field(fields, 'source_ref')
	brand := load_social_brand(ws, id) or { default_social_brand_profile(id) }
	if source_ref.len > 0 && !is_public_source_allowed_in_workspace(ws, source_ref, brand) {
		return ctx.json(SocialLintResult{
			ok:         true
			passed:     false
			violations: [
				SocialLintViolation{
					rule:       'private_source_leak'
					message:    'Source "${source_ref}" is not in public_source_allowlist'
					match_text: source_ref
				},
			]
		})
	}
	return ctx.json(lint_social_copy(text, brand, source_ref))
}

@['/v1/social/brands/:id/feedback'; post]
pub fn (app &App) record_social_brand_feedback_route(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON feedback')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace is required')
	}
	dir := brands_dir_in_workspace(ws) or { return json_request_error(mut ctx, err.msg()) }
	fb_path := os.join_path(dir, '${id}.feedback.json')
	mut existing := []SocialBrandFeedback{}
	if os.is_file(fb_path) && !os.is_link(fb_path) {
		if raw := os.read_file(fb_path) {
			existing = json2.decode[[]SocialBrandFeedback](raw) or { []SocialBrandFeedback{} }
		}
	}
	existing << SocialBrandFeedback{
		original:  json_string_field(fields, 'original')
		edited:    json_string_field(fields, 'edited')
		reason:    json_string_field(fields, 'reason')
		timestamp: time.utc().format_rfc3339()
	}
	write_private_file_atomic(fb_path, json2.encode(existing)) or {
		return json_server_error(mut ctx, 'Unable to store brand feedback')
	}
	return ctx.json({
		'ok':    json2.Any(true)
		'count': json2.Any(existing.len)
	})
}
