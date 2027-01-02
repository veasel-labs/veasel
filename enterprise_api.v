module main

import encoding.base64
import json2
import net
import net.http
import os
import time
import uuid
import veb

// --- RBAC & Intersection Least-Privilege Helpers ---

fn enterprise_role_rank(role string) int {
	return match role {
		'owner' { 4 }
		'admin' { 3 }
		'member' { 2 }
		'viewer' { 1 }
		'guest' { 0 }
		else { -1 }
	}
}

fn min_enterprise_role(a string, b string) string {
	return if enterprise_role_rank(a) <= enterprise_role_rank(b) { a } else { b }
}

fn execution_policy_rank(policy string) int {
	return match policy {
		'sandbox-auto' { 2 }
		'auto-edit' { 1 }
		'ask' { 0 }
		else { 0 }
	}
}

fn min_execution_policy(policies []string) string {
	mut best := 'sandbox-auto'
	mut best_rank := 2
	for p in policies {
		norm := if p.trim_space().len > 0 { p.trim_space().to_lower() } else { 'ask' }
		r := execution_policy_rank(norm)
		if r < best_rank {
			best_rank = r
			best = norm
		}
	}
	return best
}

fn (app &App) server_execution_policy_ceiling() string {
	if app.autonomous_allowed() {
		return 'sandbox-auto'
	}
	if app.auto_edit_allowed() {
		return 'auto-edit'
	}
	return 'ask'
}

fn (app &App) resolve_org_access(ctx &Context, org_id string) (bool, string) {
	if ctx.is_instance_admin && ctx.org_id == '' {
		return true, 'owner'
	}
	if org_id.len == 0 {
		return false, ''
	}
	if ctx.org_id.len > 0 {
		if ctx.org_id != org_id {
			return false, ''
		}
		if ctx.org_role.len > 0 {
			return true, ctx.org_role
		}
		if ctx.user_id.len > 0 {
			mut store := app.store
			if member := store.get_org_member(org_id, ctx.user_id) {
				if member.status == 'active' {
					return true, member.role
				}
			}
		}
	}
	return false, ''
}

fn (app &App) resolve_target_org_id(ctx &Context, requested string) string {
	if requested.trim_space().len > 0 {
		mut store := app.store
		if org := store.get_organization(requested.trim_space()) {
			return org.id
		}
		return requested.trim_space()
	}
	if ctx.org_id.len > 0 {
		return ctx.org_id
	}
	mut store := app.store
	orgs := store.list_organizations() or { return '' }
	if orgs.len == 1 {
		return orgs[0].id
	}
	return ''
}

fn (app &App) can_view_project_with_role(ctx &Context, proj UniversalProject, share ?ProjectShare) (bool, string) {
	if !enterprise_auth_state().is_self_hosted() || (ctx.is_instance_admin && ctx.org_id == '') {
		return true, 'owner'
	}
	mut store := app.store
	if s := share {
		if ctx.org_id.len > 0 && s.org_id != ctx.org_id {
			if s.visibility == 'public' && ctx.org_role != 'guest' {
				base_role := if ctx.org_role.len > 0 { ctx.org_role } else { 'viewer' }
				return true, min_enterprise_role(base_role, s.share_role)
			}
			return false, ''
		}
		if s.owner_user_id.len > 0 && s.owner_user_id == ctx.user_id {
			eff := if ctx.org_role.len > 0 { ctx.org_role } else { 'owner' }
			return true, eff
		}
		user_teams := if s.org_id.len > 0 && ctx.user_id.len > 0 {
			store.list_user_team_ids(s.org_id, ctx.user_id)
		} else {
			[]string{}
		}
		mut explicitly_shared := ctx.user_id.len > 0 && ctx.user_id in s.shared_user_ids
		if !explicitly_shared {
			for tid in user_teams {
				if tid in s.shared_team_ids {
					explicitly_shared = true
					break
				}
			}
		}
		if explicitly_shared {
			base_role := if ctx.org_role.len > 0 { ctx.org_role } else { 'member' }
			return true, min_enterprise_role(base_role, s.share_role)
		}
		match s.visibility {
			'private' {
				return false, ''
			}
			'team' {
				if ctx.org_id == s.org_id && ctx.org_role in ['owner', 'admin'] {
					return true, min_enterprise_role(ctx.org_role, s.share_role)
				}
				return false, ''
			}
			'org', 'public' {
				if ctx.org_role == 'guest' {
					return false, ''
				}
				if s.org_id == '' || ctx.org_id == s.org_id || s.visibility == 'public' {
					base_role := if ctx.org_role.len > 0 { ctx.org_role } else { 'viewer' }
					return true, min_enterprise_role(base_role, s.share_role)
				}
				return false, ''
			}
			else {
				return false, ''
			}
		}
	}
	if proj.public_visibility == 'public' && ctx.org_role != 'guest' {
		base_role := if ctx.org_role.len > 0 { ctx.org_role } else { 'viewer' }
		return true, min_enterprise_role(base_role, 'member')
	}
	return false, ''
}

fn (app &App) can_view_shared_fleet(ctx &Context, fleet SharedFleet) bool {
	if ctx.is_instance_admin {
		return true
	}
	ok, role := app.resolve_org_access(ctx, fleet.org_id)
	if !ok || role == 'guest' {
		return false
	}
	if fleet.created_by.len > 0 && fleet.created_by == ctx.user_id {
		return true
	}
	match fleet.visibility {
		'private' {
			return false
		}
		'team' {
			if role in ['owner', 'admin'] {
				return true
			}
			mut store := app.store
			user_teams := store.list_user_team_ids(fleet.org_id, ctx.user_id)
			for tid in user_teams {
				if tid in fleet.shared_team_ids {
					return true
				}
			}
			return false
		}
		'org' {
			return true
		}
		else {
			return false
		}
	}
}

fn json_forbidden(mut ctx Context, message string) veb.Result {
	ctx.res.set_status(.forbidden)
	return ctx.json(APIError{
		error: message
	})
}

fn json_not_found(mut ctx Context, message string) veb.Result {
	ctx.res.set_status(.not_found)
	return ctx.json(APIError{
		error: message
	})
}

// --- Static SPA Web UI Serving (strictly gated on --self-hosted + --web-dir) ---

fn static_mime_for_path(path string) string {
	ext := os.file_ext(path).to_lower()
	return match ext {
		'.html' { 'text/html; charset=utf-8' }
		'.js', '.mjs' { 'application/javascript; charset=utf-8' }
		'.css' { 'text/css; charset=utf-8' }
		'.svg' { 'image/svg+xml' }
		'.png' { 'image/png' }
		'.jpg', '.jpeg' { 'image/jpeg' }
		'.webp' { 'image/webp' }
		'.ico' { 'image/x-icon' }
		'.woff' { 'font/woff' }
		'.woff2' { 'font/woff2' }
		'.ttf' { 'font/ttf' }
		'.json', '.map' { 'application/json; charset=utf-8' }
		'.txt' { 'text/plain; charset=utf-8' }
		else { 'application/octet-stream' }
	}
}

fn (app &App) serve_web_dir_file(mut ctx Context, rel_path string) veb.Result {
	web_dir := enterprise_auth_state().web_dir_path()
	if web_dir.len == 0 || !os.is_dir(web_dir) {
		return ctx.not_found()
	}
	clean_rel := rel_path.trim_left('/').replace('\\', '/')
	if clean_rel.contains('..') || clean_rel.contains('\0') {
		return ctx.not_found()
	}
	candidate := os.join_path(web_dir, if clean_rel.len > 0 { clean_rel } else { 'index.html' })
	if !os.is_file(candidate) || os.is_link(candidate) {
		return ctx.not_found()
	}
	if !path_is_within(web_dir, candidate) {
		return ctx.not_found()
	}
	body := os.read_file(candidate) or { return ctx.not_found() }
	mime := static_mime_for_path(candidate)
	ctx.res.header.set_custom('X-Content-Type-Options', 'nosniff') or {}
	if clean_rel.starts_with('assets/') {
		ctx.res.header.set_custom('Cache-Control', 'public, max-age=31536000, immutable') or {}
	} else if clean_rel.starts_with('world/') || clean_rel.starts_with('world-art/')
		|| clean_rel == 'veasel-companion.png' {
		ctx.res.header.set_custom('Cache-Control', 'public, max-age=3600') or {}
	} else {
		ctx.res.header.set_custom('Cache-Control', 'no-cache') or {}
	}
	return ctx.send_response_to_client(mime, body)
}

@['/'; get]
pub fn (app &App) web_index_root(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/index.html'; get]
pub fn (app &App) web_index_html(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/favicon.ico'; get]
pub fn (app &App) web_favicon(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'favicon.ico')
}

@['/veasel-companion.png'; get]
pub fn (app &App) web_companion_icon(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'veasel-companion.png')
}

@['/focus'; get]
pub fn (app &App) web_spa_focus(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/code'; get]
pub fn (app &App) web_spa_code(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/projects'; get]
pub fn (app &App) web_spa_projects(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/mission-control'; get]
pub fn (app &App) web_spa_mission_control(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/assistant'; get]
pub fn (app &App) web_spa_assistant(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/world'; get]
pub fn (app &App) web_spa_world(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/studios'; get]
pub fn (app &App) web_spa_studios(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/people'; get]
pub fn (app &App) web_spa_people(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/library'; get]
pub fn (app &App) web_spa_library(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/providers'; get]
pub fn (app &App) web_spa_providers(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/settings'; get]
pub fn (app &App) web_spa_settings(mut ctx Context) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'index.html')
}

@['/assets/:path...'; get]
pub fn (app &App) web_assets_file(mut ctx Context, path string) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'assets/' + path.trim_left('/'))
}

@['/world/:path...'; get]
pub fn (app &App) web_world_file(mut ctx Context, path string) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'world/' + path.trim_left('/'))
}

@['/world-art/:path...'; get]
pub fn (app &App) web_world_art_file(mut ctx Context, path string) veb.Result {
	return app.serve_web_dir_file(mut ctx, 'world-art/' + path.trim_left('/'))
}

// --- Self-Hosted Browser Session Cookie Endpoints ---

pub struct SessionAuthInfo {
pub:
	ok                bool
	authenticated     bool
	auth_kind         string @[json: 'auth_kind']
	actor_id          string @[json: 'actor_id']
	org_id            string @[json: 'org_id']
	user_id           string @[json: 'user_id']
	org_role          string @[json: 'org_role']
	is_instance_admin bool   @[json: 'is_instance_admin']
	self_hosted       bool   @[json: 'self_hosted']
}

@['/v1/auth/session'; post]
pub fn (app &App) create_browser_session(mut ctx Context) veb.Result {
	mut enterprise := enterprise_auth_state()
	if !enterprise.is_self_hosted() {
		return json_not_found(mut ctx, 'browser session auth is only enabled with --self-hosted')
	}
	mut claims := EnterpriseSessionClaims{}
	mut resolved := false
	if ctx.authenticated && ctx.auth_kind != 'runner_node' && ctx.auth_kind != 'mobile_device'
		&& ctx.auth_kind != 'worker' {
		claims = EnterpriseSessionClaims{
			actor_id:          ctx.actor_id
			org_id:            ctx.org_id
			user_id:           ctx.user_id
			org_role:          ctx.org_role
			is_instance_admin: ctx.is_instance_admin
			auth_kind:         ctx.auth_kind
			exp:               time.now().unix() + enterprise_session_ttl_seconds
		}
		resolved = true
	} else {
		fields := json2.decode[map[string]json2.Any](ctx.req.data) or { map[string]json2.Any{} }
		tok := json_any_string(fields, 'token')
		if tok.len > 0 {
			if api_auth_state().verify(tok) {
				claims = EnterpriseSessionClaims{
					actor_id:          'local-owner'
					org_id:            ''
					user_id:           'local-owner'
					org_role:          'owner'
					is_instance_admin: true
					auth_kind:         'local_owner'
					exp:               time.now().unix() + enterprise_session_ttl_seconds
				}
				resolved = true
			} else {
				res := enterprise.resolve_bearer(tok, ctx.req.header, .post, '/v1/auth/session')
				if res.matched && res.status_code == 0 && res.auth_kind != 'runner_node' {
					claims = EnterpriseSessionClaims{
						actor_id:          res.actor_id
						org_id:            res.org_id
						user_id:           res.user_id
						org_role:          res.org_role
						is_instance_admin: res.is_instance_admin
						auth_kind:         res.auth_kind
						exp:               time.now().unix() + enterprise_session_ttl_seconds
					}
					resolved = true
				}
			}
		}
	}
	if !resolved {
		reject_unauthenticated(mut ctx)
		return veb.no_result()
	}
	signed := enterprise.sign_session_cookie(claims) or {
		return json_server_error(mut ctx, 'unable to issue browser session cookie')
	}
	ctx.set_cookie(http.Cookie{
		name:      enterprise_session_cookie_name
		value:     signed
		path:      '/'
		http_only: true
		secure:    enterprise.cookie_is_secure(ctx.req)
		same_site: .same_site_lax_mode
		max_age:   int(enterprise_session_ttl_seconds)
	})
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	return ctx.json(SessionAuthInfo{
		ok:                true
		authenticated:     true
		auth_kind:         claims.auth_kind
		actor_id:          claims.actor_id
		org_id:            claims.org_id
		user_id:           claims.user_id
		org_role:          claims.org_role
		is_instance_admin: claims.is_instance_admin
		self_hosted:       true
	})
}

@['/v1/auth/session'; get]
pub fn (app &App) get_browser_session(mut ctx Context) veb.Result {
	if !enterprise_auth_state().is_self_hosted() {
		return json_not_found(mut ctx, 'browser session auth is only enabled with --self-hosted')
	}
	return ctx.json(SessionAuthInfo{
		ok:                true
		authenticated:     ctx.authenticated
		auth_kind:         ctx.auth_kind
		actor_id:          ctx.actor_id
		org_id:            ctx.org_id
		user_id:           ctx.user_id
		org_role:          ctx.org_role
		is_instance_admin: ctx.is_instance_admin
		self_hosted:       true
	})
}

@['/v1/auth/session'; delete]
pub fn (app &App) delete_browser_session(mut ctx Context) veb.Result {
	mut enterprise := enterprise_auth_state()
	if !enterprise.is_self_hosted() {
		return json_not_found(mut ctx, 'browser session auth is only enabled with --self-hosted')
	}
	ctx.set_cookie(http.Cookie{
		name:      enterprise_session_cookie_name
		value:     ''
		path:      '/'
		http_only: true
		secure:    enterprise.cookie_is_secure(ctx.req)
		same_site: .same_site_lax_mode
		max_age:   0
	})
	return ctx.json({
		'ok': json2.Any(true)
	})
}

fn send_magic_code_smtp(host string, port int, user string, pass string, from_addr string,
	to_addr string, code string) ! {
	mut conn := net.dial_tcp('${host}:${port}')!
	defer { conn.close() or {} }
	conn.set_read_timeout(5 * time.second)
	conn.set_write_timeout(5 * time.second)
	smtp_expect := fn (mut c net.TcpConn, expected_prefix string) ! {
		mut buf := []u8{len: 1024}
		n := c.read(mut buf) or { return error('SMTP read failed') }
		resp := buf[..n].bytestr()
		if !resp.starts_with(expected_prefix) {
			return error('SMTP error: ${resp.trim_space()}')
		}
	}
	smtp_expect(mut conn, '220')!
	conn.write_string('EHLO veasel.local\r\n')!
	smtp_expect(mut conn, '250')!
	if user.len > 0 {
		auth_raw := '\0${user}\0${pass}'
		conn.write_string('AUTH PLAIN ${base64.encode_str(auth_raw)}\r\n')!
		smtp_expect(mut conn, '235')!
	}
	conn.write_string('MAIL FROM:<${from_addr}>\r\n')!
	smtp_expect(mut conn, '250')!
	conn.write_string('RCPT TO:<${to_addr}>\r\n')!
	smtp_expect(mut conn, '250')!
	conn.write_string('DATA\r\n')!
	smtp_expect(mut conn, '354')!
	msg := 'From: ${from_addr}\r\nTo: ${to_addr}\r\nSubject: Your Veasel sign-in code\r\n\r\nYour 6-digit Veasel sign-in code is: ${code}\r\nIt expires in 10 minutes.\r\n.\r\n'
	conn.write_string(msg)!
	smtp_expect(mut conn, '250')!
	conn.write_string('QUIT\r\n') or {}
}

@['/v1/auth/magic-code/request'; post]
pub fn (app &App) request_magic_code_route(mut ctx Context) veb.Result {
	mut enterprise := enterprise_auth_state()
	if !enterprise.is_self_hosted() {
		return json_not_found(mut ctx, 'magic code auth is only enabled with --self-hosted')
	}
	if (os.getenv_opt('VEASEL_AUTH_MAGIC_CODE_ENABLED') or { '1' }).trim_space() == '0' {
		return json_forbidden(mut ctx, 'magic code authentication is disabled by configuration')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with email')
	}
	email := json_any_string(fields, 'email')
	mut store := app.store
	code, ttl := store.create_auth_magic_code(email) or {
		if err.msg().starts_with('rate_limited:') {
			ctx.res.set_status(.too_many_requests)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	smtp_host := (os.getenv_opt('VEASEL_SMTP_HOST') or { '' }).trim_space()
	mut delivery := 'stdout'
	if smtp_host.len > 0 {
		smtp_port := (os.getenv_opt('VEASEL_SMTP_PORT') or { '587' }).int()
		eff_port := if smtp_port > 0 && smtp_port <= 65535 { smtp_port } else { 587 }
		smtp_user := (os.getenv_opt('VEASEL_SMTP_USER') or { '' }).trim_space()
		smtp_pass := os.getenv_opt('VEASEL_SMTP_PASSWORD') or { '' }
		smtp_from := (os.getenv_opt('VEASEL_SMTP_FROM') or { 'veasel@localhost' }).trim_space()
		send_magic_code_smtp(smtp_host, eff_port, smtp_user, smtp_pass, smtp_from, email.trim_space().to_lower(),
			code) or {
			return json_server_error(mut ctx, 'unable to dispatch magic code email: ${err.msg()}')
		}
		delivery = 'smtp'
	} else {
		println('[veasel-auth] Magic code for ${email.trim_space().to_lower()}: ${code}')
	}
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	return ctx.json({
		'ok':                 json2.Any(true)
		'delivery':           json2.Any(delivery)
		'expires_in_seconds': json2.Any(ttl)
	})
}

@['/v1/auth/magic-code/verify'; post]
pub fn (app &App) verify_magic_code_route(mut ctx Context) veb.Result {
	mut enterprise := enterprise_auth_state()
	if !enterprise.is_self_hosted() {
		return json_not_found(mut ctx, 'magic code auth is only enabled with --self-hosted')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with email and code')
	}
	email := json_any_string(fields, 'email')
	code := json_any_string(fields, 'code')
	issue_cli_token := json_any_bool(fields, 'issue_cli_token', false)
	mut store := app.store
	member, cli_token := store.verify_auth_magic_code(email, code, enterprise.auto_provision_role_name(),
		issue_cli_token) or {
		ctx.res.set_status(.unauthorized)
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	claims := EnterpriseSessionClaims{
		actor_id:          member.user_id
		org_id:            member.org_id
		user_id:           member.user_id
		org_role:          member.role
		is_instance_admin: member.role == 'owner'
		auth_kind:         'magic_code'
		exp:               time.now().unix() + enterprise_session_ttl_seconds
	}
	signed := enterprise.sign_session_cookie(claims) or {
		return json_server_error(mut ctx, 'unable to issue browser session cookie')
	}
	ctx.set_cookie(http.Cookie{
		name:      enterprise_session_cookie_name
		value:     signed
		path:      '/'
		http_only: true
		secure:    enterprise.cookie_is_secure(ctx.req)
		same_site: .same_site_lax_mode
		max_age:   int(enterprise_session_ttl_seconds)
	})
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	mut resp := {
		'ok':                json2.Any(true)
		'authenticated':     json2.Any(true)
		'auth_kind':         json2.Any('magic_code')
		'actor_id':          json2.Any(claims.actor_id)
		'org_id':            json2.Any(claims.org_id)
		'user_id':           json2.Any(claims.user_id)
		'org_role':          json2.Any(claims.org_role)
		'is_instance_admin': json2.Any(claims.is_instance_admin)
		'self_hosted':       json2.Any(true)
	}
	if cli_token.len > 0 {
		resp['token'] = json2.Any(cli_token)
	}
	return ctx.json(resp)
}

@['/v1/auth/pkce/start'; post]
pub fn (app &App) start_pkce_auth_route(mut ctx Context) veb.Result {
	mut enterprise := enterprise_auth_state()
	if !enterprise.is_self_hosted() {
		return json_not_found(mut ctx, 'PKCE auth is only enabled with --self-hosted')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with code_challenge')
	}
	code_challenge := json_any_string(fields, 'code_challenge')
	mut store := app.store
	rec := store.create_pkce_challenge(code_challenge) or {
		return json_request_error(mut ctx, err.msg())
	}
	pub_base := enterprise.public_base_url()
	verification_url := if pub_base.len > 0 {
		'${pub_base}/?pkce_code=${rec.user_code}'
	} else {
		'/?pkce_code=${rec.user_code}'
	}
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	return ctx.json({
		'ok':                 json2.Any(true)
		'challenge_id':       json2.Any(rec.id)
		'user_code':          json2.Any(rec.user_code)
		'verification_url':   json2.Any(verification_url)
		'expires_in_seconds': json2.Any(pkce_challenge_ttl_seconds)
	})
}

@['/v1/auth/pkce/approve'; post]
pub fn (app &App) approve_pkce_auth_route(mut ctx Context) veb.Result {
	mut enterprise := enterprise_auth_state()
	if !enterprise.is_self_hosted() {
		return json_not_found(mut ctx, 'PKCE auth is only enabled with --self-hosted')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with user_code')
	}
	user_code := json_any_string(fields, 'user_code')
	mut store := app.store
	rec := store.approve_pkce_challenge(user_code, ctx.org_id, ctx.user_id, '') or {
		if err.msg().contains('not found') || err.msg().contains('expired') {
			return json_not_found(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':        json2.Any(true)
		'status':    json2.Any(rec.status)
		'user_code': json2.Any(rec.user_code)
		'org_id':    json2.Any(rec.org_id)
		'user_id':   json2.Any(rec.user_id)
	})
}

@['/v1/auth/pkce/exchange'; post]
pub fn (app &App) exchange_pkce_auth_route(mut ctx Context) veb.Result {
	mut enterprise := enterprise_auth_state()
	if !enterprise.is_self_hosted() {
		return json_not_found(mut ctx, 'PKCE auth is only enabled with --self-hosted')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with challenge_id and code_verifier')
	}
	challenge_id := json_any_string(fields, 'challenge_id')
	code_verifier := json_any_string(fields, 'code_verifier')
	mut store := app.store
	status, rec := store.exchange_pkce_challenge(challenge_id, code_verifier) or {
		if err.msg().contains('mismatch') {
			ctx.res.set_status(.unauthorized)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	if status == 'pending' {
		return ctx.json({
			'ok':     json2.Any(true)
			'status': json2.Any('pending')
		})
	}
	return ctx.json({
		'ok':       json2.Any(true)
		'status':   json2.Any('approved')
		'token':    json2.Any(rec.scoped_token)
		'org_id':   json2.Any(rec.org_id)
		'user_id':  json2.Any(rec.user_id)
		'org_role': json2.Any(rec.org_role)
	})
}

// --- Organizations, Members, Teams & Invites ---

@['/v1/orgs'; get]
pub fn (app &App) list_orgs_route(mut ctx Context) veb.Result {
	if ctx.org_role == 'guest' {
		return json_forbidden(mut ctx, 'guest members cannot list organizations')
	}
	mut store := app.store
	orgs := if ctx.is_instance_admin && ctx.org_id == '' {
		store.list_organizations() or { return json_server_error(mut ctx, err.msg()) }
	} else if ctx.org_id.len > 0 {
		if org := store.get_organization(ctx.org_id) {
			[org]
		} else {
			[]Organization{}
		}
	} else {
		[]Organization{}
	}
	return ctx.json({
		'ok':   json2.Any(true)
		'orgs': json2.Any(orgs.map(json2.decode[json2.Any](json2.encode(it)) or { json2.null }))
	})
}

@['/v1/orgs'; post]
pub fn (app &App) create_org_route(mut ctx Context) veb.Result {
	if !ctx.is_instance_admin && ctx.org_role !in ['owner', 'admin', 'member', ''] {
		return json_forbidden(mut ctx, 'caller is not permitted to create organizations')
	}
	if ctx.org_role in ['viewer', 'guest'] {
		return json_forbidden(mut ctx, 'viewer and guest accounts cannot create organizations')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected organization JSON')
	}
	name := json_any_string(fields, 'name')
	slug := json_any_string(fields, 'slug')
	sso_mode := json_any_string(fields, 'sso_mode')
	oidc_issuer := json_any_string(fields, 'oidc_issuer')
	oidc_client_id := json_any_string(fields, 'oidc_client_id')
	allow_member := json_any_bool(fields, 'allow_member_fleet_create', true)
	owner_email := json_any_string(fields, 'owner_email')
	owner_name := json_any_string(fields, 'owner_display_name')
	creator := if ctx.user_id.len > 0 { ctx.user_id } else { 'local-owner' }
	mut store := app.store
	org, owner_member, owner_token := store.create_organization(name, slug, sso_mode, oidc_issuer,
		oidc_client_id, allow_member, creator, owner_email, owner_name) or {
		if err.msg().contains('already exists') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':           json2.Any(true)
		'organization': json2.decode[json2.Any](json2.encode(org)) or { json2.null }
		'owner':        json2.decode[json2.Any](json2.encode(owner_member)) or { json2.null }
		'owner_token':  json2.Any(owner_token)
	})
}

@['/v1/orgs/:id'; get]
pub fn (app &App) get_org_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role == 'guest' {
		return json_forbidden(mut ctx, 'not authorized to inspect this organization')
	}
	return ctx.json({
		'ok':           json2.Any(true)
		'organization': json2.decode[json2.Any](json2.encode(org)) or { json2.null }
	})
}

@['/v1/orgs/:id'; patch]
pub fn (app &App) patch_org_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to update organization')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected organization patch JSON')
	}
	name := if 'name' in fields { ?string(json_any_string(fields, 'name')) } else { ?string(none) }
	sso := if 'sso_mode' in fields {
		?string(json_any_string(fields, 'sso_mode'))
	} else {
		?string(none)
	}
	iss := if 'oidc_issuer' in fields {
		?string(json_any_string(fields, 'oidc_issuer'))
	} else {
		?string(none)
	}
	cid := if 'oidc_client_id' in fields {
		?string(json_any_string(fields, 'oidc_client_id'))
	} else {
		?string(none)
	}
	allow := if 'allow_member_fleet_create' in fields {
		?bool(json_any_bool(fields, 'allow_member_fleet_create', org.allow_member_fleet_create))
	} else {
		?bool(none)
	}
	updated := store.update_organization(org.id, name, sso, iss, cid, allow) or {
		return json_request_error(mut ctx, err.msg())
	}
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'org.updated', 'org', org.id,
		{}) or {}
	return ctx.json({
		'ok':           json2.Any(true)
		'organization': json2.decode[json2.Any](json2.encode(updated)) or { json2.null }
	})
}

@['/v1/orgs/:id/members'; get]
pub fn (app &App) list_org_members_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role == 'guest' {
		return json_forbidden(mut ctx, 'not authorized to list organization members')
	}
	members := store.list_org_members(org.id) or { return json_server_error(mut ctx, err.msg()) }
	return ctx.json({
		'ok':      json2.Any(true)
		'members': json2.Any(members.map(json2.decode[json2.Any](json2.encode(it)) or { json2.null }))
	})
}

@['/v1/orgs/:id/members'; post]
pub fn (app &App) create_org_member_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to add members')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected member JSON')
	}
	uid := json_any_string(fields, 'user_id')
	email := json_any_string(fields, 'email')
	display_name := json_any_string(fields, 'display_name')
	member_role := if json_any_string(fields, 'role').len > 0 {
		json_any_string(fields, 'role').to_lower()
	} else {
		'member'
	}
	if member_role == 'owner' && role != 'owner' {
		return json_forbidden(mut ctx, 'only an owner can add another owner')
	}
	issue_token := json_any_bool(fields, 'issue_token', true)
	member, tok := store.create_org_member(org.id, uid, email, display_name, member_role,
		issue_token) or {
		if err.msg().contains('already exists') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'org.member_added', 'member',
		member.user_id, {
			'role': json2.Any(member.role)
		}) or {}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':     json2.Any(true)
		'member': json2.decode[json2.Any](json2.encode(member)) or { json2.null }
		'token':  json2.Any(tok)
	})
}

@['/v1/orgs/:id/members/:uid'; patch]
pub fn (app &App) patch_org_member_route(mut ctx Context, id string, uid string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to update members')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected member patch JSON')
	}
	next_role := if 'role' in fields {
		r := json_any_string(fields, 'role').to_lower()
		if r == 'owner' && role != 'owner' {
			return json_forbidden(mut ctx, 'only an owner can promote to owner')
		}
		?string(r)
	} else {
		?string(none)
	}
	next_status := if 'status' in fields {
		?string(json_any_string(fields, 'status').to_lower())
	} else {
		?string(none)
	}
	next_name := if 'display_name' in fields {
		?string(json_any_string(fields, 'display_name'))
	} else {
		?string(none)
	}
	rotate := json_any_bool(fields, 'rotate_token', false)
	member, new_tok := store.update_org_member(org.id, uid, next_role, next_status, next_name,
		rotate) or {
		if err.msg().contains('not found') {
			return json_not_found(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'org.member_updated', 'member',
		uid, {
			'role':   json2.Any(member.role)
			'status': json2.Any(member.status)
		}) or {}
	return ctx.json({
		'ok':     json2.Any(true)
		'member': json2.decode[json2.Any](json2.encode(member)) or { json2.null }
		'token':  json2.Any(new_tok)
	})
}

@['/v1/orgs/:id/members/:uid'; delete]
pub fn (app &App) delete_org_member_route(mut ctx Context, id string, uid string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to remove members')
	}
	deleted := store.delete_org_member(org.id, uid) or {
		return json_server_error(mut ctx, err.msg())
	}
	if !deleted {
		return json_not_found(mut ctx, 'organization member not found')
	}
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'org.member_removed', 'member',
		uid, {}) or {}
	return ctx.json({
		'ok':      json2.Any(true)
		'deleted': json2.Any(uid)
	})
}

@['/v1/orgs/:id/teams'; get]
pub fn (app &App) list_org_teams_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role == 'guest' {
		return json_forbidden(mut ctx, 'not authorized to list teams')
	}
	teams := store.list_org_teams(org.id) or { return json_server_error(mut ctx, err.msg()) }
	return ctx.json({
		'ok':    json2.Any(true)
		'teams': json2.Any(teams.map(json2.decode[json2.Any](json2.encode(it)) or { json2.null }))
	})
}

@['/v1/orgs/:id/teams'; post]
pub fn (app &App) create_org_team_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to create teams')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected team JSON')
	}
	team := store.create_org_team(org.id, json_any_string(fields, 'name'), json_any_string(fields,
		'slug'), json_any_string(fields, 'description')) or {
		if err.msg().contains('already exists') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'org.team_created', 'team',
		team.id, {
			'slug': json2.Any(team.slug)
		}) or {}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':   json2.Any(true)
		'team': json2.decode[json2.Any](json2.encode(team)) or { json2.null }
	})
}

@['/v1/orgs/:id/teams/:tid/members'; post]
pub fn (app &App) add_org_team_member_route(mut ctx Context, id string, tid string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to manage team membership')
	}
	team := store.get_org_team(org.id, tid) or { return json_not_found(mut ctx, 'team not found') }
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected team member JSON')
	}
	uid := json_any_string(fields, 'user_id')
	trole := json_any_string(fields, 'role')
	tm := store.add_org_team_member(org.id, team.id, uid, trole) or {
		return json_request_error(mut ctx, err.msg())
	}
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'org.team_member_added',
		'team', team.id, {
			'user_id': json2.Any(uid)
		}) or {}
	return ctx.json({
		'ok':          json2.Any(true)
		'team_member': json2.decode[json2.Any](json2.encode(tm)) or { json2.null }
	})
}

@['/v1/orgs/:id/teams/:tid/members/:uid'; delete]
pub fn (app &App) remove_org_team_member_route(mut ctx Context, id string, tid string, uid string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to manage team membership')
	}
	team := store.get_org_team(org.id, tid) or { return json_not_found(mut ctx, 'team not found') }
	removed := store.remove_org_team_member(org.id, team.id, uid) or {
		return json_server_error(mut ctx, err.msg())
	}
	if !removed {
		return json_not_found(mut ctx, 'team member not found')
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'removed': json2.Any(uid)
	})
}

@['/v1/orgs/:id/invites'; get]
pub fn (app &App) list_org_invites_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to view invites')
	}
	invites := store.list_org_invites(org.id) or { return json_server_error(mut ctx, err.msg()) }
	return ctx.json({
		'ok':      json2.Any(true)
		'invites': json2.Any(invites.map(json2.decode[json2.Any](json2.encode(it)) or { json2.null }))
	})
}

@['/v1/orgs/:id/invites'; post]
pub fn (app &App) create_org_invite_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to create invites')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected invite JSON')
	}
	email := json_any_string(fields, 'email')
	inv_role := if json_any_string(fields, 'role').len > 0 {
		json_any_string(fields, 'role').to_lower()
	} else {
		'member'
	}
	if inv_role == 'owner' && role != 'owner' {
		return json_forbidden(mut ctx, 'only an owner can invite another owner')
	}
	mut team_ids := []string{}
	if t_any := fields['team_ids'] {
		team_ids = json_any_string_list(t_any)
	}
	ttl := json_number_i64(fields, 'ttl_seconds') or { i64(7 * 86_400) }
	inv, code := store.create_org_invite(org.id, email, inv_role, team_ids, ctx.actor_id,
		ttl) or { return json_request_error(mut ctx, err.msg()) }
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'org.invite_created', 'invite',
		inv.id, {
			'email': json2.Any(email)
			'role':  json2.Any(inv_role)
		}) or {}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':     json2.Any(true)
		'invite': json2.decode[json2.Any](json2.encode(inv)) or { json2.null }
		'code':   json2.Any(code)
	})
}

@['/v1/orgs/invites/:code/accept'; post]
pub fn (app &App) accept_org_invite_route(mut ctx Context, code string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or { map[string]json2.Any{} }
	uid := if json_any_string(fields, 'user_id').len > 0 {
		json_any_string(fields, 'user_id')
	} else if ctx.user_id.len > 0 && ctx.user_id != 'local-owner' {
		ctx.user_id
	} else {
		''
	}
	display_name := json_any_string(fields, 'display_name')
	mut store := app.store
	member, tok := store.accept_org_invite(code, uid, display_name) or {
		if err.msg().contains('not found') {
			return json_not_found(mut ctx, err.msg())
		}
		if err.msg().contains('accepted') || err.msg().contains('revoked')
			|| err.msg().contains('expired') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':     json2.Any(true)
		'member': json2.decode[json2.Any](json2.encode(member)) or { json2.null }
		'token':  json2.Any(tok)
	})
}

@['/v1/orgs/:id/invites/:inv_id/revoke'; post]
pub fn (app &App) revoke_org_invite_route(mut ctx Context, id string, inv_id string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to revoke invites')
	}
	revoked := store.revoke_org_invite(org.id, inv_id) or {
		return json_server_error(mut ctx, err.msg())
	}
	if !revoked {
		return json_not_found(mut ctx, 'invite not found or already closed')
	}
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'org.invite_revoked', 'invite',
		inv_id, {}) or {}
	return ctx.json({
		'ok':      json2.Any(true)
		'revoked': json2.Any(inv_id)
	})
}

// --- Shared Fleets & Squads ---

@['/v1/fleets'; get]
pub fn (app &App) list_fleets_route(mut ctx Context) veb.Result {
	if ctx.org_role == 'guest' {
		return json_forbidden(mut ctx, 'guest accounts cannot list shared fleets')
	}
	req_org := app.resolve_target_org_id(ctx, ctx.query['org_id'] or { '' })
	if !(ctx.is_instance_admin && ctx.org_id == '') {
		ok, _ := app.resolve_org_access(ctx, req_org)
		if !ok {
			return json_forbidden(mut ctx, 'not authorized to list fleets for this organization')
		}
	}
	mut store := app.store
	all := store.list_shared_fleets(req_org) or { return json_server_error(mut ctx, err.msg()) }
	visible := all.filter(app.can_view_shared_fleet(ctx, it))
	return ctx.json({
		'ok':     json2.Any(true)
		'fleets': json2.Any(visible.map(json2.decode[json2.Any](json2.encode(it)) or { json2.null }))
	})
}

@['/v1/fleets'; post]
pub fn (app &App) create_fleet_route(mut ctx Context) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected shared fleet JSON')
	}
	org_id := app.resolve_target_org_id(ctx, json_any_string(fields, 'org_id'))
	if org_id.len == 0 {
		return json_request_error(mut ctx, 'org_id is required')
	}
	mut store := app.store
	org := store.get_organization(org_id) or {
		return json_not_found(mut ctx, 'organization not found')
	}
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role in ['viewer', 'guest'] {
		return json_forbidden(mut ctx, 'caller is not permitted to create shared fleets')
	}
	if role == 'member' && !org.allow_member_fleet_create {
		return json_forbidden(mut ctx, 'organization disables member fleet creation')
	}
	members := if m_any := fields['members'] {
		json2.decode[[]SharedFleetMember](json2.encode(m_any)) or { []SharedFleetMember{} }
	} else {
		[]SharedFleetMember{}
	}
	shared_teams := if t_any := fields['shared_team_ids'] {
		json_any_string_list(t_any)
	} else {
		[]string{}
	}
	max_rounds := int(json_number_i64(fields, 'max_handoff_rounds') or { 3 })
	creator := if ctx.user_id.len > 0 { ctx.user_id } else { ctx.actor_id }
	fleet := store.create_shared_fleet(org.id, json_any_string(fields, 'name'), json_any_string(fields,
		'slug'), json_any_string(fields, 'description'), json_any_string(fields, 'leader_preset_id'),
		json_any_string(fields, 'handoff_mode'), max_rounds, json_any_string(fields,
			'execution_policy'), members, json_any_string(fields, 'workflow_template'), json_any_string(fields,
			'visibility'), shared_teams, creator) or {
		if err.msg().contains('already exists') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'fleet.created', 'fleet',
		fleet.id, {
			'slug': json2.Any(fleet.slug)
		}) or {}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':    json2.Any(true)
		'fleet': json2.decode[json2.Any](json2.encode(fleet)) or { json2.null }
	})
}

@['/v1/fleets/:id'; get]
pub fn (app &App) get_fleet_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	fleet := store.get_shared_fleet(id) or { return json_not_found(mut ctx, 'shared fleet not found') }
	if !app.can_view_shared_fleet(ctx, fleet) {
		return json_forbidden(mut ctx, 'not authorized to view this fleet')
	}
	return ctx.json({
		'ok':    json2.Any(true)
		'fleet': json2.decode[json2.Any](json2.encode(fleet)) or { json2.null }
	})
}

@['/v1/fleets/:id'; patch]
pub fn (app &App) patch_fleet_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	existing := store.get_shared_fleet(id) or {
		return json_not_found(mut ctx, 'shared fleet not found')
	}
	ok, role := app.resolve_org_access(ctx, existing.org_id)
	if !ok || role in ['viewer', 'guest'] {
		return json_forbidden(mut ctx, 'not authorized to edit this fleet')
	}
	if role == 'member' && existing.created_by != ctx.user_id {
		return json_forbidden(mut ctx, 'members can only edit fleets they created')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected fleet patch JSON')
	}
	name := if 'name' in fields { ?string(json_any_string(fields, 'name')) } else { ?string(none) }
	desc := if 'description' in fields {
		?string(json_any_string(fields, 'description'))
	} else {
		?string(none)
	}
	leader := if 'leader_preset_id' in fields {
		?string(json_any_string(fields, 'leader_preset_id'))
	} else {
		?string(none)
	}
	handoff := if 'handoff_mode' in fields {
		?string(json_any_string(fields, 'handoff_mode'))
	} else {
		?string(none)
	}
	rounds := if 'max_handoff_rounds' in fields {
		?int(int(json_number_i64(fields, 'max_handoff_rounds') or { 3 }))
	} else {
		?int(none)
	}
	policy := if 'execution_policy' in fields {
		?string(json_any_string(fields, 'execution_policy'))
	} else {
		?string(none)
	}
	wf := if 'workflow_template' in fields {
		?string(json_any_string(fields, 'workflow_template'))
	} else {
		?string(none)
	}
	vis := if 'visibility' in fields {
		?string(json_any_string(fields, 'visibility'))
	} else {
		?string(none)
	}
	members := if m_any := fields['members'] {
		decoded := json2.decode[[]SharedFleetMember](json2.encode(m_any)) or {
			return json_request_error(mut ctx, 'invalid members array')
		}
		?[]SharedFleetMember(decoded)
	} else {
		?[]SharedFleetMember(none)
	}
	teams := if t_any := fields['shared_team_ids'] {
		?[]string(json_any_string_list(t_any))
	} else {
		?[]string(none)
	}
	updated := store.update_shared_fleet(existing.id, name, desc, leader, handoff, rounds,
		policy, members, wf, vis, teams) or { return json_request_error(mut ctx, err.msg()) }
	store.append_enterprise_audit(existing.org_id, ctx.actor_id, role, 'fleet.updated',
		'fleet', existing.id, {}) or {}
	return ctx.json({
		'ok':    json2.Any(true)
		'fleet': json2.decode[json2.Any](json2.encode(updated)) or { json2.null }
	})
}

@['/v1/fleets/:id'; delete]
pub fn (app &App) delete_fleet_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	existing := store.get_shared_fleet(id) or {
		return json_not_found(mut ctx, 'shared fleet not found')
	}
	ok, role := app.resolve_org_access(ctx, existing.org_id)
	if !ok || role in ['viewer', 'guest'] {
		return json_forbidden(mut ctx, 'not authorized to delete this fleet')
	}
	if role == 'member' && existing.created_by != ctx.user_id {
		return json_forbidden(mut ctx, 'members can only delete fleets they created')
	}
	deleted := store.delete_shared_fleet(existing.id) or {
		return json_server_error(mut ctx, err.msg())
	}
	if !deleted {
		return json_not_found(mut ctx, 'shared fleet not found')
	}
	store.append_enterprise_audit(existing.org_id, ctx.actor_id, role, 'fleet.deleted',
		'fleet', existing.id, {}) or {}
	return ctx.json({
		'ok':      json2.Any(true)
		'deleted': json2.Any(existing.id)
	})
}

@['/v1/fleets/:id/share'; post]
pub fn (app &App) share_fleet_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	existing := store.get_shared_fleet(id) or {
		return json_not_found(mut ctx, 'shared fleet not found')
	}
	ok, role := app.resolve_org_access(ctx, existing.org_id)
	if !ok || role in ['viewer', 'guest'] {
		return json_forbidden(mut ctx, 'not authorized to share this fleet')
	}
	if role == 'member' && existing.created_by != ctx.user_id {
		return json_forbidden(mut ctx, 'members can only share fleets they created')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected fleet share JSON')
	}
	vis := if 'visibility' in fields {
		?string(json_any_string(fields, 'visibility'))
	} else {
		?string(none)
	}
	teams := if t_any := fields['shared_team_ids'] {
		?[]string(json_any_string_list(t_any))
	} else {
		?[]string(none)
	}
	updated := store.update_shared_fleet(existing.id, none, none, none, none, none, none,
		none, none, vis, teams) or { return json_request_error(mut ctx, err.msg()) }
	store.append_enterprise_audit(existing.org_id, ctx.actor_id, role, 'fleet.shared',
		'fleet', existing.id, {
			'visibility': json2.Any(updated.visibility)
		}) or {}
	return ctx.json({
		'ok':    json2.Any(true)
		'fleet': json2.decode[json2.Any](json2.encode(updated)) or { json2.null }
	})
}

@['/v1/fleets/:id/export'; get]
pub fn (app &App) export_fleet_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	fleet := store.get_shared_fleet(id) or { return json_not_found(mut ctx, 'shared fleet not found') }
	if !app.can_view_shared_fleet(ctx, fleet) {
		return json_forbidden(mut ctx, 'not authorized to export this fleet')
	}
	return ctx.json(fleet_to_portable_bundle(fleet))
}

@['/v1/fleets/import'; post]
pub fn (app &App) import_fleet_route(mut ctx Context) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected veasel.fleet.json payload')
	}
	org_id := app.resolve_target_org_id(ctx, json_any_string(fields, 'org_id'))
	if org_id.len == 0 {
		return json_request_error(mut ctx, 'org_id is required')
	}
	mut store := app.store
	org := store.get_organization(org_id) or {
		return json_not_found(mut ctx, 'organization not found')
	}
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role in ['viewer', 'guest'] {
		return json_forbidden(mut ctx, 'not authorized to import fleets')
	}
	if role == 'member' && !org.allow_member_fleet_create {
		return json_forbidden(mut ctx, 'organization disables member fleet creation')
	}
	bundle_any := fields['bundle'] or { fields['fleet'] or { json2.Any(fields) } }
	bundle := json2.decode[PortableFleetBundle](json2.encode(bundle_any)) or {
		return json_request_error(mut ctx, 'invalid veasel.fleet.json bundle')
	}
	if bundle.schema_version != 0 && bundle.schema_version != 1 {
		return json_request_error(mut ctx, 'unsupported veasel.fleet.json schema_version')
	}
	vis := if json_any_string(fields, 'visibility').len > 0 {
		json_any_string(fields, 'visibility')
	} else {
		'org'
	}
	teams := if t_any := fields['shared_team_ids'] {
		json_any_string_list(t_any)
	} else {
		[]string{}
	}
	creator := if ctx.user_id.len > 0 { ctx.user_id } else { ctx.actor_id }
	fleet := store.create_shared_fleet(org.id, bundle.name, bundle.slug, bundle.description,
		bundle.leader_preset_id, bundle.handoff_mode, bundle.max_handoff_rounds,
		bundle.execution_policy, bundle.members, bundle.workflow_template, vis, teams,
		creator) or {
		if err.msg().contains('already exists') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'fleet.imported', 'fleet',
		fleet.id, {
			'slug': json2.Any(fleet.slug)
		}) or {}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':    json2.Any(true)
		'fleet': json2.decode[json2.Any](json2.encode(fleet)) or { json2.null }
	})
}

fn map_fleet_role_to_teamwork_role(role string) string {
	return match role.to_lower() {
		'coordinator', 'leader', 'lead' { 'coordinator' }
		'explorer', 'researcher' { 'explorer' }
		'reviewer', 'qa' { 'reviewer' }
		else { 'implementer' }
	}
}

@['/v1/fleets/:id/launch'; post]
pub fn (app &App) launch_fleet_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	fleet := store.get_shared_fleet(id) or { return json_not_found(mut ctx, 'shared fleet not found') }
	if !app.can_view_shared_fleet(ctx, fleet) {
		return json_forbidden(mut ctx, 'not authorized to launch this fleet')
	}
	ok, caller_role := app.resolve_org_access(ctx, fleet.org_id)
	if !ok || caller_role in ['viewer', 'guest'] {
		return json_forbidden(mut ctx, 'viewer and guest roles cannot launch fleets')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected launch JSON')
	}
	prompt := json_any_string(fields, 'prompt')
	if prompt.len == 0 {
		return json_request_error(mut ctx, 'prompt is required to launch a fleet')
	}
	project_id := json_any_string(fields, 'project_id')
	mut effective_role := caller_role
	mut proj := UniversalProject{}
	mut has_project := false
	if project_id.len > 0 {
		proj = store.get_universal_project(project_id) or {
			return json_not_found(mut ctx, 'project not found')
		}
		has_project = true
		share := store.get_project_share(proj.id)
		can_view, proj_role := app.can_view_project_with_role(ctx, proj, share)
		if !can_view {
			return json_forbidden(mut ctx, 'not authorized to access project ${proj.id}')
		}
		effective_role = min_enterprise_role(caller_role, proj_role)
		if effective_role in ['viewer', 'guest'] {
			return json_forbidden(mut ctx, 'effective role (${effective_role}) on project ${proj.id} cannot launch runs')
		}
	}
	requested_policy := if json_any_string(fields, 'execution_policy').len > 0 {
		json_any_string(fields, 'execution_policy').to_lower()
	} else {
		fleet.execution_policy
	}
	if requested_policy !in ['ask', 'auto-edit', 'sandbox-auto'] {
		return json_request_error(mut ctx, 'execution_policy must be ask, auto-edit, or sandbox-auto')
	}
	server_ceiling := app.server_execution_policy_ceiling()
	effective_policy := min_execution_policy([requested_policy, fleet.execution_policy, server_ceiling])
	node_id := json_any_string(fields, 'node_id')
	node_labels := if l_any := fields['node_labels'] {
		json_any_string_list(l_any)
	} else {
		[]string{}
	}
	target_mode := json_any_string(fields, 'target').to_lower()
	if node_id.len > 0 || node_labels.len > 0 || target_mode == 'remote' {
		if node_id.len > 0 {
			node := store.get_runner_node(node_id) or {
				return json_not_found(mut ctx, 'runner node not found')
			}
			if node.org_id != fleet.org_id {
				return json_forbidden(mut ctx, 'runner node belongs to a different organization')
			}
		}
		mut repo_url := ''
		mut branch := ''
		if has_project && proj.repositories.len > 0 {
			repo_url = proj.repositories[0].remote_url
			branch = proj.repositories[0].default_branch
		}
		payload := NodeDispatchPayload{
			project_slug:     if has_project { proj.id } else { '' }
			repo_url:         repo_url
			branch:           branch
			fleet_spec:       fleet_to_portable_bundle(fleet)
			prompt:           prompt
			execution_policy: effective_policy
			node_labels:      node_labels
		}
		lease := store.enqueue_node_dispatch_lease(fleet.org_id, node_id, if has_project {
			proj.id
		} else {
			''
		}, fleet.id, json_any_string(fields, 'session_id'), 'fleet_launch', payload, ctx.actor_id) or {
			return json_server_error(mut ctx, err.msg())
		}
		store.append_enterprise_audit(fleet.org_id, ctx.actor_id, effective_role, 'fleet.launched_remote',
			'lease', lease.id, {
				'fleet_id':         json2.Any(fleet.id)
				'effective_policy': json2.Any(effective_policy)
			}) or {}
		ctx.res.set_status(.accepted)
		return ctx.json({
			'ok':               json2.Any(true)
			'mode':             json2.Any('remote')
			'effective_role':   json2.Any(effective_role)
			'effective_policy': json2.Any(effective_policy)
			'lease':            json2.decode[json2.Any](json2.encode(lease)) or { json2.null }
		})
	}
	mut session_id := json_any_string(fields, 'session_id')
	if session_id.len == 0 {
		dir := if has_project && proj.target.len > 0 && os.is_dir(proj.target) {
			proj.target
		} else if has_project && proj.workspace.len > 0 && os.is_dir(proj.workspace) {
			proj.workspace
		} else {
			os.getwd()
		}
		session := store.create_session(SessionInput{
			title:     '${fleet.name}: ${headless_session_title(prompt)}'
			directory: dir
		}) or { return json_server_error(mut ctx, 'unable to create session: ${err.msg()}') }
		session_id = session.id
	} else {
		_ = store.get_session(session_id) or {
			return json_not_found(mut ctx, 'session not found')
		}
	}
	req_id := uuid.new_v4().str()
	snapshot, _ := store.create_teamwork_run_with_topology(session_id, req_id, prompt,
		true, effective_policy, '', '', 'parallel_specialists') or {
		return json_request_error(mut ctx, err.msg())
	}
	for m in fleet.members {
		tw_role := map_fleet_role_to_teamwork_role(m.role)
		_ = store.upsert_teamwork_member(snapshot.run.id, session_id, m.name, tw_role,
			m.preset_id, 'queued', m.specialty, []string{}, m.provider, m.model) or {
			TeamworkMember{}
		}
	}
	final_snap := store.get_teamwork_snapshot(session_id, snapshot.run.id) or { snapshot }
	if _ := app.configured_model() {
		session_obj := store.get_session(session_id) or { Session{} }
		if session_obj.id.len > 0 {
			app.spawn_teamwork_orchestrator(session_obj, final_snap.run) or {}
		}
	}
	store.append_enterprise_audit(fleet.org_id, ctx.actor_id, effective_role, 'fleet.launched_local',
		'teamwork_run', final_snap.run.id, {
			'fleet_id':         json2.Any(fleet.id)
			'effective_policy': json2.Any(effective_policy)
		}) or {}
	ctx.res.set_status(.accepted)
	return ctx.json({
		'ok':               json2.Any(true)
		'mode':             json2.Any('local')
		'session_id':       json2.Any(session_id)
		'effective_role':   json2.Any(effective_role)
		'effective_policy': json2.Any(effective_policy)
		'teamwork':         json2.decode[json2.Any](json2.encode(final_snap)) or { json2.null }
	})
}

// --- Project Sharing ---

@['/v1/projects/:id/sharing'; get]
pub fn (app &App) get_project_sharing_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	proj := store.get_universal_project(id) or {
		return json_not_found(mut ctx, 'project not found')
	}
	share := store.get_project_share(proj.id)
	allowed, _ := app.can_view_project_with_role(ctx, proj, share)
	if !allowed {
		return json_forbidden(mut ctx, 'not authorized to inspect project sharing')
	}
	eff_share := share or {
		ProjectShare{
			project_id: proj.id
			visibility: if proj.public_visibility == 'public' { 'public' } else { 'private' }
			share_role: 'member'
		}
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'sharing': json2.decode[json2.Any](json2.encode(eff_share)) or { json2.null }
	})
}

@['/v1/projects/:id/sharing'; put]
pub fn (app &App) put_project_sharing_route(mut ctx Context, id string) veb.Result {
	auth_ok, auth_err := app.authorize_project_access(mut ctx, id, true)
	if !auth_ok {
		return auth_err
	}
	mut store := app.store
	proj := store.get_universal_project(id) or {
		return json_not_found(mut ctx, 'project not found')
	}
	existing := store.get_project_share(proj.id)
	is_global_admin := ctx.is_instance_admin && ctx.org_id == ''
	if enterprise_auth_state().is_self_hosted() && !is_global_admin {
		if ctx.org_role in ['viewer', 'guest'] {
			return json_forbidden(mut ctx, 'caller cannot update project sharing')
		}
		if s := existing {
			if ctx.org_id.len > 0 && s.org_id.len > 0 && s.org_id != ctx.org_id {
				return json_forbidden(mut ctx, 'cannot modify sharing for a project in another organization')
			}
			if s.visibility == 'private' && s.owner_user_id.len > 0
				&& s.owner_user_id != ctx.user_id {
				return json_forbidden(mut ctx, 'private projects can only be shared by their owner')
			}
			if ctx.org_role == 'member' && s.owner_user_id.len > 0
				&& s.owner_user_id != ctx.user_id {
				return json_forbidden(mut ctx, 'only project owner or org admin can modify sharing')
			}
		}
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected project sharing JSON')
	}
	org_id := if json_any_string(fields, 'org_id').len > 0 {
		app.resolve_target_org_id(ctx, json_any_string(fields, 'org_id'))
	} else if s := existing {
		if s.org_id.len > 0 { s.org_id } else { app.resolve_target_org_id(ctx, '') }
	} else {
		app.resolve_target_org_id(ctx, '')
	}
	visibility := if json_any_string(fields, 'visibility').len > 0 {
		json_any_string(fields, 'visibility').to_lower()
	} else if s := existing {
		s.visibility
	} else {
		'private'
	}
	if enterprise_auth_state().is_self_hosted() && !is_global_admin {
		if s := existing {
			if s.org_id.len > 0 && org_id != s.org_id {
				return json_forbidden(mut ctx, 'cannot reassign project to another organization')
			}
		}
		org_ok, target_org_role := app.resolve_org_access(ctx, org_id)
		if !org_ok || target_org_role !in ['owner', 'admin', 'member'] {
			return json_forbidden(mut ctx, 'member or higher access in target organization is required')
		}
		if visibility in ['org', 'public'] && target_org_role !in ['owner', 'admin'] {
			return json_forbidden(mut ctx, 'owner or admin role is required to set org or public project visibility')
		}
	}
	teams := if t_any := fields['shared_team_ids'] {
		json_any_string_list(t_any)
	} else if s := existing {
		s.shared_team_ids
	} else {
		[]string{}
	}
	users := if u_any := fields['shared_user_ids'] {
		json_any_string_list(u_any)
	} else if s := existing {
		s.shared_user_ids
	} else {
		[]string{}
	}
	default_fleet_id := if 'default_fleet_id' in fields {
		json_any_string(fields, 'default_fleet_id')
	} else if s := existing {
		s.default_fleet_id
	} else {
		''
	}
	owner_user_id := if json_any_string(fields, 'owner_user_id').len > 0 {
		json_any_string(fields, 'owner_user_id')
	} else if s := existing {
		if s.owner_user_id.len > 0 { s.owner_user_id } else { ctx.user_id }
	} else {
		ctx.user_id
	}
	share_role := if json_any_string(fields, 'share_role').len > 0 {
		json_any_string(fields, 'share_role')
	} else if s := existing {
		s.share_role
	} else {
		'member'
	}
	saved := store.upsert_project_share(proj.id, org_id, visibility, teams, users, default_fleet_id,
		owner_user_id, share_role) or { return json_request_error(mut ctx, err.msg()) }
	if org_id.len > 0 {
		store.append_enterprise_audit(org_id, ctx.actor_id, ctx.org_role, 'project.sharing_updated',
			'project', proj.id, {
				'visibility': json2.Any(saved.visibility)
			}) or {}
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'sharing': json2.decode[json2.Any](json2.encode(saved)) or { json2.null }
	})
}

// --- Audit Log & Sealed Enterprise Secrets ---

@['/v1/audit'; get]
pub fn (app &App) list_audit_route(mut ctx Context) veb.Result {
	org_id := app.resolve_target_org_id(ctx, ctx.query['org_id'] or { '' })
	if !ctx.is_instance_admin {
		ok, role := app.resolve_org_access(ctx, org_id)
		if !ok || role !in ['owner', 'admin'] {
			return json_forbidden(mut ctx, 'owner or admin role required to view audit log')
		}
	}
	limit := (ctx.query['limit'] or { '100' }).int()
	mut store := app.store
	entries := store.list_enterprise_audit(org_id, limit) or {
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'entries': json2.Any(entries.map(json2.decode[json2.Any](json2.encode(it)) or { json2.null }))
	})
}

@['/v1/orgs/:id/secrets'; get]
pub fn (app &App) list_org_secrets_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to list sealed secrets')
	}
	records := store.list_enterprise_secrets(org.id) or {
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'secrets': json2.Any(records.map(json2.decode[json2.Any](json2.encode(it)) or { json2.null }))
	})
}

@['/v1/orgs/:id/secrets'; post]
pub fn (app &App) put_org_secret_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to manage sealed secrets')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected sealed secret JSON')
	}
	scope_kind := if json_any_string(fields, 'scope_kind').len > 0 {
		json_any_string(fields, 'scope_kind').to_lower()
	} else {
		'org'
	}
	scope_id := if json_any_string(fields, 'scope_id').len > 0 {
		json_any_string(fields, 'scope_id')
	} else {
		org.id
	}
	name := json_any_string(fields, 'name')
	value := json_any_string(fields, 'value')
	if value.len == 0 {
		return json_request_error(mut ctx, 'secret value is required')
	}
	data_dir := if store.path != ':memory:' && store.path.len > 0 {
		os.dir(store.path)
	} else {
		''
	}
	rec := store.put_enterprise_secret(org.id, scope_kind, scope_id, name, value, data_dir) or {
		return json_request_error(mut ctx, err.msg())
	}
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'secret.upserted', 'secret',
		rec.id, {
			'scope_kind': json2.Any(scope_kind)
			'name':       json2.Any(name)
		}) or {}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':     json2.Any(true)
		'secret': json2.decode[json2.Any](json2.encode(rec)) or { json2.null }
	})
}

@['/v1/orgs/:id/secrets/:secret_id'; delete]
pub fn (app &App) delete_org_secret_route(mut ctx Context, id string, secret_id string) veb.Result {
	mut store := app.store
	org := store.get_organization(id) or { return json_not_found(mut ctx, 'organization not found') }
	ok, role := app.resolve_org_access(ctx, org.id)
	if !ok || role !in ['owner', 'admin'] {
		return json_forbidden(mut ctx, 'owner or admin role required to delete sealed secrets')
	}
	deleted := store.delete_enterprise_secret(org.id, secret_id) or {
		return json_server_error(mut ctx, err.msg())
	}
	if !deleted {
		return json_not_found(mut ctx, 'sealed secret not found')
	}
	store.append_enterprise_audit(org.id, ctx.actor_id, role, 'secret.deleted', 'secret',
		secret_id, {}) or {}
	return ctx.json({
		'ok':      json2.Any(true)
		'deleted': json2.Any(secret_id)
	})
}
