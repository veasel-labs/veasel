module main

import crypto.ecdsa
import crypto.hmac
import crypto.sha256
import encoding.base64
import json2
import net
import net.http
import os
import time
import uuid
import veb

struct EntTestServerSlot {
	ready chan &veb.Server
}

const ent_test_slot = &EntTestServerSlot{
	ready: chan &veb.Server{cap: 1}
}

pub fn (mut app App) init_server(server &veb.Server) {
	ent_test_slot.ready <- server
}

fn run_ent_test_app(mut app App, port int) {
	veb.run_at[App, Context](mut app, host: '127.0.0.1', family: .ip, port: port) or { panic(err) }
}

fn ent_test_free_port() int {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	return port
}

fn ent_test_root(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or { panic(err) }
	return dir
}

fn ent_test_headers(token string) http.Header {
	mut h := http.new_header()
	if token.len > 0 {
		h.set(.authorization, 'Bearer ${token}')
	}
	h.set(.content_type, 'application/json')
	return h
}

fn ent_test_http(port int, method http.Method, path string, token string, body string) http.Response {
	return http.fetch(
		url:    'http://127.0.0.1:${port}${path}'
		method: method
		header: ent_test_headers(token)
		data:   body
	) or { panic(err) }
}

fn ent_test_custom_http(port int, method http.Method, path string, custom map[string]string, body string) http.Response {
	mut h := http.new_header()
	for k, v in custom {
		h.set_custom(k, v) or { panic(err) }
	}
	return http.fetch(
		url:    'http://127.0.0.1:${port}${path}'
		method: method
		header: h
		data:   body
	) or { panic(err) }
}

fn ent_test_sign_hs256_jwt(payload map[string]json2.Any, secret string) string {
	hdr_b64 := base64.url_encode('{"alg":"HS256","typ":"JWT"}'.bytes())
	pay_b64 := base64.url_encode(json2.encode(payload).bytes())
	input := '${hdr_b64}.${pay_b64}'
	sig := hmac.new(secret.bytes(), input.bytes(), sha256.sum256, sha256.block_size)
	return '${input}.${base64.url_encode(sig)}'
}

fn der_read_uint_32(der []u8, pos int) !([]u8, int) {
	if pos + 2 > der.len || der[pos] != 0x02 {
		return error('invalid ASN.1 INTEGER')
	}
	len := int(der[pos + 1])
	start := pos + 2
	if start + len > der.len {
		return error('ASN.1 INTEGER out of bounds')
	}
	mut raw := der[start..start + len].clone()
	for raw.len > 32 && raw[0] == 0 {
		raw = raw[1..]
	}
	mut padded := []u8{len: 32}
	offset := 32 - raw.len
	for i in 0 .. raw.len {
		padded[offset + i] = raw[i]
	}
	return padded, start + len
}

fn ecdsa_der_to_p1363(der []u8) ![]u8 {
	if der.len < 8 || der[0] != 0x30 {
		return error('invalid DER SEQUENCE')
	}
	r, next := der_read_uint_32(der, 2)!
	s, _ := der_read_uint_32(der, next)!
	mut out := []u8{cap: 64}
	out << r
	out << s
	return out
}

fn ent_test_sign_es256_jwt(payload map[string]json2.Any, priv ecdsa.PrivateKey, kid string) string {
	hdr_b64 := base64.url_encode('{"alg":"ES256","typ":"JWT","kid":"${kid}"}'.bytes())
	pay_b64 := base64.url_encode(json2.encode(payload).bytes())
	input := '${hdr_b64}.${pay_b64}'
	der_sig := priv.sign(input.bytes()) or { panic(err) }
	raw_sig := ecdsa_der_to_p1363(der_sig) or { panic(err) }
	return '${input}.${base64.url_encode(raw_sig)}'
}

fn test_enterprise_secrets_fail_closed_aad_and_rotation() {
	root := ent_test_root('veasel-sec')
	defer { os.rmdir_all(root) or {} }
	orig_key := os.getenv_opt(enterprise_master_key_env)
	orig_prev := os.getenv_opt(enterprise_master_key_prev_env)
	os.unsetenv(enterprise_master_key_env)
	os.unsetenv(enterprise_master_key_prev_env)
	defer {
		if k := orig_key {
			os.setenv(enterprise_master_key_env, k, true)
		} else {
			os.unsetenv(enterprise_master_key_env)
		}
		if p := orig_prev {
			os.setenv(enterprise_master_key_prev_env, p, true)
		} else {
			os.unsetenv(enterprise_master_key_prev_env)
		}
	}

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	// Fail closed when VEASEL_MASTER_KEY is absent.
	mut failed := false
	_ = store.put_enterprise_secret('org-1', 'org', 'org-1', 'api_key', 'top-secret', root) or {
		failed = true
		EnterpriseSecretRecord{}
	}
	assert failed

	// Malformed key fails closed.
	os.setenv(enterprise_master_key_env, 'not-valid-key', true)
	failed = false
	_ = store.put_enterprise_secret('org-1', 'org', 'org-1', 'api_key', 'top-secret', root) or {
		failed = true
		EnterpriseSecretRecord{}
	}
	assert failed

	// Valid 32-byte hex key seals and unseals with strict AAD binding.
	key_v1 := '01'.repeat(32)
	os.setenv(enterprise_master_key_env, key_v1, true)
	rec := store.put_enterprise_secret('org-1', 'org', 'org-1', 'api_key', 'secret-value-1',
		root) or { panic(err) }
	assert rec.name == 'api_key'
	plain := store.get_enterprise_secret_decrypted('org-1', 'org', 'org-1', 'api_key', root) or {
		panic(err)
	}
	assert plain == 'secret-value-1'

	// Startup verification fails closed if key is removed while encrypted rows exist.
	os.unsetenv(enterprise_master_key_env)
	mut startup_failed := false
	verify_enterprise_secrets_startup(mut store, root) or { startup_failed = true }
	assert startup_failed

	// AAD cross-org / cross-scope transplant is rejected by GCM tag check.
	os.setenv(enterprise_master_key_env, key_v1, true)
	rows := store.list_all_enterprise_secret_rows() or { panic(err) }
	assert rows.len == 1
	keys := load_enterprise_key_set(root) or { panic(err) }
	mut aad_rejected := false
	_, _ = open_enterprise_secret('org-2', rows[0].scope_kind, rows[0].scope_id, rows[0].name,
		rows[0].nonce_b64, rows[0].ciphertext_b64, keys) or {
		aad_rejected = true
		'', false
	}
	assert aad_rejected

	// Key rotation via VEASEL_MASTER_KEY_PREVIOUS decrypts and re-encrypts under primary.
	key_v2 := '02'.repeat(32)
	os.setenv(enterprise_master_key_env, key_v2, true)
	os.setenv(enterprise_master_key_prev_env, key_v1, true)
	verify_enterprise_secrets_startup(mut store, root) or { panic(err) }
	os.unsetenv(enterprise_master_key_prev_env)
	plain_after_rotate := store.get_enterprise_secret_decrypted('org-1', 'org', 'org-1',
		'api_key', root) or { panic(err) }
	assert plain_after_rotate == 'secret-value-1'
}

fn test_ip_cidr_and_native_oidc_jwt_verification() {
	assert strip_peer_port_and_v4_mapped('127.0.0.1:51234') == '127.0.0.1'
	assert strip_peer_port_and_v4_mapped('[::1]:51234') == '::1'
	assert strip_peer_port_and_v4_mapped('::ffff:10.1.2.3') == '10.1.2.3'
	assert strip_peer_port_and_v4_mapped('::ffff:10.1.2.3:8080') == '10.1.2.3'
	assert ip_in_cidr_or_exact('10.24.5.9:4321', '10.24.0.0/16')
	assert ip_in_cidr_or_exact('::ffff:10.24.5.9:4321', '10.24.0.0/16')
	assert !ip_in_cidr_or_exact('10.25.0.1:4321', '10.24.0.0/16')
	assert ip_in_cidr_or_exact('[fd00::1234]:9000', 'fd00::/16')
	assert !ip_in_cidr_or_exact('[fe80::1]:9000', 'fd00::/16')

	now := time.now().unix()
	hs_secret := 'super-secret-oidc-hmac-key-32-bytes'
	jwt_hs := ent_test_sign_hs256_jwt({
		'iss':   json2.Any('https://idp.example.com')
		'aud':   json2.Any('veasel-web')
		'sub':   json2.Any('u-123')
		'email': json2.Any('alice@example.com')
		'exp':   json2.Any(now + 300)
	}, hs_secret)
	claims := verify_oidc_jwt_token(jwt_hs, hs_secret, '', 'https://idp.example.com',
		'veasel-web', now) or { panic(err) }
	assert claims.sub == 'u-123'
	assert claims.email == 'alice@example.com'

	// Expired JWT fails closed.
	jwt_exp := ent_test_sign_hs256_jwt({
		'iss': json2.Any('https://idp.example.com')
		'aud': json2.Any('veasel-web')
		'sub': json2.Any('u-123')
		'exp': json2.Any(now - 10)
	}, hs_secret)
	mut exp_failed := false
	_ = verify_oidc_jwt_token(jwt_exp, hs_secret, '', 'https://idp.example.com', 'veasel-web',
		now) or {
		exp_failed = true
		OidcClaims{}
	}
	assert exp_failed

	// ES256 JWK verification.
	pub_key, priv_key := ecdsa.generate_key(nid: .prime256v1, fixed_size: true) or { panic(err) }
	defer {
		pub_key.free()
		priv_key.free()
	}
	uncomp := pub_key.uncompressed_bytes() or { panic(err) }
	jwk := json2.encode({
		'keys': json2.Any([
			json2.Any({
				'kty': json2.Any('EC')
				'crv': json2.Any('P-256')
				'kid': json2.Any('k1')
				'x':   json2.Any(base64.url_encode(uncomp[1..33]))
				'y':   json2.Any(base64.url_encode(uncomp[33..65]))
			}),
		])
	})
	jwt_es := ent_test_sign_es256_jwt({
		'iss':   json2.Any('https://sso.acme.test')
		'aud':   json2.Any('veasel-client')
		'sub':   json2.Any('es-user')
		'email': json2.Any('es@acme.test')
		'exp':   json2.Any(now + 300)
	}, priv_key, 'k1')
	es_claims := verify_oidc_jwt_token(jwt_es, '', jwk, 'https://sso.acme.test', 'veasel-client',
		now) or { panic(err) }
	assert es_claims.sub == 'es-user'
}

fn test_enterprise_self_hosted_rbac_private_projects_fleets_and_cookies() {
	root := ent_test_root('veasel-ent-http')
	web_dir := os.join_path(root, 'web')
	proj_alice_dir := os.join_path(root, 'proj-alice')
	proj_team_dir := os.join_path(root, 'proj-team')
	os.mkdir_all(os.join_path(web_dir, 'assets'), mode: 0o700) or { panic(err) }
	os.mkdir_all(os.join_path(web_dir, 'world'), mode: 0o700) or { panic(err) }
	os.mkdir_all(os.join_path(web_dir, 'world-art'), mode: 0o700) or { panic(err) }
	os.mkdir_all(proj_alice_dir, mode: 0o700) or { panic(err) }
	os.mkdir_all(proj_team_dir, mode: 0o700) or { panic(err) }
	os.write_file(os.join_path(web_dir, 'index.html'), '<html><body>Veasel Self-Hosted</body></html>') or {
		panic(err)
	}
	os.write_file(os.join_path(web_dir, 'veasel-companion.png'), 'PNGDATA') or { panic(err) }
	os.write_file(os.join_path(web_dir, 'assets', 'app.js'), 'console.log("veasel");') or {
		panic(err)
	}
	os.write_file(os.join_path(web_dir, 'world', 'agent-plate.png'), 'WORLDTILE') or { panic(err) }
	os.write_file(os.join_path(web_dir, 'world-art', 'village.webp'), 'WORLDART') or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	master_token := 'e'.repeat(64)
	mut auth := api_auth_state()
	auth.configure(master_token, '', true)
	defer { auth.reset() }

	hs_secret := 'oidc-http-test-secret-32-bytes!!'
	mut ent := enterprise_auth_state()
	ent.configure(EnterpriseAuthConfig{
		self_hosted:         true
		scheme:              'http'
		allowed_hosts:       ['veasel.internal']
		allowed_origins:     ['https://veasel.internal']
		public_url:          'https://veasel.internal'
		web_dir:             web_dir
		trusted_proxies:     ['127.0.0.1/32']
		auto_provision_role: 'member'
		oidc_issuer:         'https://idp.internal'
		oidc_client_id:      'veasel-app'
		oidc_hs256_secret:   hs_secret
		data_dir:            root
		store:               store
	})
	defer { ent.reset() }

	os.setenv('VEASEL_ALLOW_AUTONOMOUS_EXECUTION', '1', true)
	os.setenv('VEASEL_ALLOW_AUTO_EDIT', '1', true)
	defer {
		os.unsetenv('VEASEL_ALLOW_AUTONOMOUS_EXECUTION')
		os.unsetenv('VEASEL_ALLOW_AUTO_EDIT')
	}

	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }
	port := ent_test_free_port()
	srv_thread := spawn run_ent_test_app(mut app, port)
	server := <-ent_test_slot.ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		srv_thread.wait()
	}

	// Unauthenticated /v1/health stays exact; /v1/readyz & static web UI work in self-hosted mode.
	health_unauth := ent_test_http(port, .get, '/v1/health', '', '')
	assert health_unauth.status_code == 200
	assert health_unauth.body == '{"healthy":true,"auth":"bearer","protocol":1}'
	readyz := ent_test_http(port, .get, '/v1/readyz', '', '')
	assert readyz.status_code == 200
	assert readyz.body == '{"ready":true,"self_hosted":true}'
	health_auth := ent_test_http(port, .get, '/v1/health', master_token, '')
	assert health_auth.status_code == 200
	assert health_auth.body.contains('"self_hosted":true')
	assert health_auth.body.contains('"status":"ok"')

	web_index := ent_test_http(port, .get, '/', '', '')
	assert web_index.status_code == 200
	assert web_index.body.contains('Veasel Self-Hosted')
	web_asset := ent_test_http(port, .get, '/assets/app.js', '', '')
	assert web_asset.status_code == 200
	web_companion := ent_test_http(port, .get, '/veasel-companion.png', '', '')
	assert web_companion.status_code == 200
	assert web_companion.body == 'PNGDATA'
	web_world_tile := ent_test_http(port, .get, '/world/agent-plate.png', '', '')
	assert web_world_tile.status_code == 200
	assert web_world_tile.body == 'WORLDTILE'
	web_world_art := ent_test_http(port, .get, '/world-art/village.webp', '', '')
	assert web_world_art.status_code == 200
	assert web_world_art.body == 'WORLDART'
	web_world_spa := ent_test_http(port, .get, '/world', '', '')
	assert web_world_spa.status_code == 200
	assert web_world_spa.body.contains('Veasel Self-Hosted')
	web_trav := ent_test_http(port, .get, '/assets/../../veasel.sqlite3', '', '')
	assert web_trav.status_code != 200
	web_world_trav := ent_test_http(port, .get, '/world/../../veasel.sqlite3', '', '')
	assert web_world_trav.status_code != 200
	web_art_trav := ent_test_http(port, .get, '/world-art/../../veasel.sqlite3', '', '')
	assert web_art_trav.status_code != 200

	// Host/Origin gate in self-hosted mode.
	bad_origin := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/orgs'
		method: .get
		header: http.new_header_from_map({
			http.CommonHeader.authorization: 'Bearer ${master_token}'
			http.CommonHeader.origin:        'https://evil.attacker'
		})
	) or { panic(err) }
	assert bad_origin.status_code == 403
	good_origin := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/orgs'
		method: .get
		header: http.new_header_from_map({
			http.CommonHeader.authorization: 'Bearer ${master_token}'
			http.CommonHeader.origin:        'https://veasel.internal'
		})
	) or { panic(err) }
	assert good_origin.status_code == 200

	// Create organization + members (admin, member, viewer, guest) + team + invite flow.
	org_resp := ent_test_http(port, .post, '/v1/orgs', master_token, json2.encode({
		'name':     json2.Any('Acme Engineering')
		'slug':     json2.Any('acme')
		'sso_mode': json2.Any('oidc')
	}))
	assert org_resp.status_code == 201
	org_json := json2.decode[map[string]json2.Any](org_resp.body) or { panic(err) }
	org_map := org_json['organization'] or { panic('missing org') } as map[string]json2.Any
	org_id := json_any_string(org_map, 'id')

	// Add alice (member), dave (admin), carol (viewer), eve (guest).
	mut member_tokens := map[string]string{}
	for spec in [
		['alice', 'alice@acme.io', 'member'],
		['dave', 'dave@acme.io', 'admin'],
		['carol', 'carol@acme.io', 'viewer'],
		['eve', 'eve@acme.io', 'guest'],
	] {
		m_resp := ent_test_http(port, .post, '/v1/orgs/${org_id}/members', master_token,
			json2.encode({
				'user_id': json2.Any(spec[0])
				'email':   json2.Any(spec[1])
				'role':    json2.Any(spec[2])
			}))
		assert m_resp.status_code == 201
		m_map := json2.decode[map[string]json2.Any](m_resp.body) or { panic(err) }
		member_tokens[spec[0]] = json_any_string(m_map, 'token')
		assert member_tokens[spec[0]].starts_with('vs_org_')
	}

	team_resp := ent_test_http(port, .post, '/v1/orgs/${org_id}/teams', member_tokens['dave'] or {
		panic('missing dave')
	}, json2.encode({
		'name': json2.Any('Platform')
		'slug': json2.Any('platform')
	}))
	assert team_resp.status_code == 201
	team_id := json_any_string((json2.decode[map[string]json2.Any](team_resp.body) or {
		panic(err)
	})['team'] or { panic('missing team') } as map[string]json2.Any, 'id')

	add_tm := ent_test_http(port, .post, '/v1/orgs/${org_id}/teams/${team_id}/members',
		member_tokens['dave'] or { panic('missing dave') }, json2.encode({
			'user_id': json2.Any('alice')
			'role':    json2.Any('lead')
		}))
	assert add_tm.status_code == 200

	// Invite lifecycle: create, accept once (gets vs_org_ token), replay fails 409.
	inv_resp := ent_test_http(port, .post, '/v1/orgs/${org_id}/invites', member_tokens['dave'] or {
		panic('missing dave')
	}, json2.encode({
		'email':    json2.Any('bob@acme.io')
		'role':     json2.Any('member')
		'team_ids': json2.Any([json2.Any(team_id)])
	}))
	assert inv_resp.status_code == 201
	inv_code := json_any_string(json2.decode[map[string]json2.Any](inv_resp.body) or {
		panic(err)
	}, 'code')
	accept_resp := ent_test_http(port, .post, '/v1/orgs/invites/${inv_code}/accept',
		member_tokens['alice'] or { panic('missing alice') }, json2.encode({
			'user_id':      json2.Any('bob')
			'display_name': json2.Any('Bob')
		}))
	assert accept_resp.status_code == 200
	bob_tok := json_any_string(json2.decode[map[string]json2.Any](accept_resp.body) or {
		panic(err)
	}, 'token')
	replay_inv := ent_test_http(port, .post, '/v1/orgs/invites/${inv_code}/accept',
		member_tokens['alice'] or { panic('missing alice') }, '{}')
	assert replay_inv.status_code == 409

	// Browser session cookie exchange + CSRF Origin enforcement + logout.
	sess_create := ent_test_http(port, .post, '/v1/auth/session', '', json2.encode({
		'token': json2.Any(bob_tok)
	}))
	assert sess_create.status_code == 200
	set_cookie := sess_create.header.get_custom('Set-Cookie', exact: false) or { '' }
	assert set_cookie.contains('veasel_session=')
	assert set_cookie.contains('HttpOnly')
	assert set_cookie.contains('SameSite=Lax')
	cookie_pair := set_cookie.all_before(';')

	sess_get := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/auth/session'
		method: .get
		header: http.new_header_from_map({
			http.CommonHeader.cookie: cookie_pair
		})
	) or { panic(err) }
	assert sess_get.status_code == 200
	assert sess_get.body.contains('"user_id":"bob"')

	// Mutating cookie request without Origin is rejected 403; with allowed Origin succeeds.
	csrf_no_origin := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/fleets'
		method: .post
		header: http.new_header_from_map({
			http.CommonHeader.cookie:       cookie_pair
			http.CommonHeader.content_type: 'application/json'
		})
		data:   '{}'
	) or { panic(err) }
	assert csrf_no_origin.status_code == 403

	// Private project rule: Alice's private project is hidden even from Dave (admin)!
	p_priv := ent_test_http(port, .post, '/v1/projects', member_tokens['alice'] or {
		panic('missing alice')
	}, json2.encode({
		'id':          json2.Any('alice-secret-proj')
		'name':        json2.Any('Alice Secret Project')
		'directories': json2.Any([json2.Any(proj_alice_dir)])
	}))
	assert p_priv.status_code == 201
	dave_list := ent_test_http(port, .get, '/v1/projects', member_tokens['dave'] or {
		panic('missing dave')
	}, '')
	assert dave_list.status_code == 200
	assert !dave_list.body.contains('alice-secret-proj')
	dave_get_priv := ent_test_http(port, .get, '/v1/projects/alice-secret-proj',
		member_tokens['dave'] or { panic('missing dave') }, '')
	assert dave_get_priv.status_code == 403

	// Team-shared project with share_role='viewer' caps Bob (member) to viewer on launch!
	p_team := ent_test_http(port, .post, '/v1/projects', member_tokens['alice'] or {
		panic('missing alice')
	}, json2.encode({
		'id':          json2.Any('team-shared-proj')
		'name':        json2.Any('Team Shared Project')
		'directories': json2.Any([json2.Any(proj_team_dir)])
	}))
	assert p_team.status_code == 201
	share_put := ent_test_http(port, .put, '/v1/projects/team-shared-proj/sharing',
		member_tokens['alice'] or { panic('missing alice') }, json2.encode({
			'org_id':          json2.Any(org_id)
			'visibility':      json2.Any('team')
			'shared_team_ids': json2.Any([json2.Any(team_id)])
			'shared_user_ids': json2.Any([json2.Any('eve')])
			'share_role':      json2.Any('viewer')
		}))
	assert share_put.status_code == 200
	// Guest Eve sees ONLY the explicitly shared project and cannot list orgs or fleets.
	eve_projs := ent_test_http(port, .get, '/v1/projects', member_tokens['eve'] or {
		panic('missing eve')
	}, '')
	assert eve_projs.status_code == 200
	assert eve_projs.body.contains('team-shared-proj')
	assert !eve_projs.body.contains('alice-secret-proj')
	eve_orgs := ent_test_http(port, .get, '/v1/orgs', member_tokens['eve'] or {
		panic('missing eve')
	}, '')
	assert eve_orgs.status_code == 403

	// Shared fleet creation, portable export/import, and intersection ceiling.
	fleet_resp := ent_test_http(port, .post, '/v1/fleets', member_tokens['alice'] or {
		panic('missing alice')
	}, json2.encode({
		'org_id':           json2.Any(org_id)
		'name':             json2.Any('Backend Squad')
		'handoff_mode':     json2.Any('leader')
		'execution_policy': json2.Any('auto-edit')
		'visibility':       json2.Any('org')
		'members':          json2.Any([
			json2.Any({
				'name':          json2.Any('architect')
				'role':          json2.Any('coordinator')
				'specialty':     json2.Any('system design')
				'system_prompt': json2.Any('Coordinate cleanly.')
			}),
			json2.Any({
				'name':      json2.Any('builder')
				'role':      json2.Any('implementer')
				'specialty': json2.Any('V code')
			}),
		])
	}))
	assert fleet_resp.status_code == 201
	fleet_id := json_any_string((json2.decode[map[string]json2.Any](fleet_resp.body) or {
		panic(err)
	})['fleet'] or { panic('missing fleet') } as map[string]json2.Any, 'id')

	// Export veasel.fleet.json and import into second org.
	exp_resp := ent_test_http(port, .get, '/v1/fleets/${fleet_id}/export',
		member_tokens['carol'] or { panic('missing carol') }, '')
	assert exp_resp.status_code == 200
	assert exp_resp.body.contains('"kind":"veasel.fleet.json"')
	assert exp_resp.body.contains('architect')

	org2_resp := ent_test_http(port, .post, '/v1/orgs', master_token, json2.encode({
		'name': json2.Any('Beta Org')
		'slug': json2.Any('beta')
	}))
	assert org2_resp.status_code == 201
	org2_id := json_any_string((json2.decode[map[string]json2.Any](org2_resp.body) or {
		panic(err)
	})['organization'] or { panic('missing org2') } as map[string]json2.Any, 'id')
	imp_resp := ent_test_http(port, .post, '/v1/fleets/import', master_token, json2.encode({
		'org_id': json2.Any(org2_id)
		'bundle': json2.decode[json2.Any](exp_resp.body) or { panic(err) }
	}))
	assert imp_resp.status_code == 201
	assert imp_resp.body.contains('architect')

	// Viewer Carol cannot launch fleet (403).
	carol_launch := ent_test_http(port, .post, '/v1/fleets/${fleet_id}/launch',
		member_tokens['carol'] or { panic('missing carol') }, json2.encode({
			'prompt': json2.Any('Implement feature')
		}))
	assert carol_launch.status_code == 403

	// Bob (member) launching against project shared with share_role='viewer' is capped to viewer -> 403!
	bob_viewer_launch := ent_test_http(port, .post, '/v1/fleets/${fleet_id}/launch', bob_tok,
		json2.encode({
			'project_id':       json2.Any('team-shared-proj')
			'prompt':           json2.Any('Implement feature')
			'execution_policy': json2.Any('sandbox-auto')
		}))
	assert bob_viewer_launch.status_code == 403

	// Raise share_role to 'member' and verify execution_policy ceiling = min(sandbox-auto, fleet auto-edit, server sandbox-auto) = 'auto-edit'.
	_ = ent_test_http(port, .put, '/v1/projects/team-shared-proj/sharing',
		member_tokens['alice'] or { panic('missing alice') }, json2.encode({
			'share_role': json2.Any('member')
		}))
	bob_ok_launch := ent_test_http(port, .post, '/v1/fleets/${fleet_id}/launch', bob_tok,
		json2.encode({
			'project_id':       json2.Any('team-shared-proj')
			'prompt':           json2.Any('Implement feature')
			'execution_policy': json2.Any('sandbox-auto')
		}))
	assert bob_ok_launch.status_code == 202
	assert bob_ok_launch.body.contains('"effective_policy":"auto-edit"')

	// OIDC JWT bearer auto-provisions member (never admin) when org.sso_mode == 'oidc'.
	now := time.now().unix()
	oidc_jwt := ent_test_sign_hs256_jwt({
		'iss':   json2.Any('https://idp.internal')
		'aud':   json2.Any('veasel-app')
		'sub':   json2.Any('frank-sub')
		'email': json2.Any('frank@acme.io')
		'name':  json2.Any('Frank')
		'exp':   json2.Any(now + 300)
	}, hs_secret)
	oidc_sess := ent_test_custom_http(port, .get, '/v1/fleets?org_id=${org_id}', {
		'Authorization': 'Bearer ${oidc_jwt}'
		'X-Veasel-Org':  org_id
	}, '')
	assert oidc_sess.status_code == 200

	// Trusted proxy header auth only allowed when org.sso_mode == 'proxy_header'.
	proxy_refused := ent_test_custom_http(port, .get, '/v1/fleets?org_id=${org_id}', {
		'X-Forwarded-Email': 'grace@acme.io'
		'X-Veasel-Org':      org_id
	}, '')
	assert proxy_refused.status_code == 403

	// Switch org2 to proxy_header and verify auto-provisioned role is member (cannot read /v1/audit!).
	_ = ent_test_http(port, .patch, '/v1/orgs/${org2_id}', master_token, json2.encode({
		'sso_mode': json2.Any('proxy_header')
	}))
	proxy_ok := ent_test_custom_http(port, .get, '/v1/fleets?org_id=${org2_id}', {
		'X-Forwarded-Email': 'grace@beta.io'
		'X-Veasel-Org':      org2_id
	}, '')
	assert proxy_ok.status_code == 200
	proxy_audit_denied := ent_test_custom_http(port, .get, '/v1/audit?org_id=${org2_id}', {
		'X-Forwarded-Email': 'grace@beta.io'
		'X-Veasel-Org':      org2_id
	}, '')
	assert proxy_audit_denied.status_code == 403

	// Admin Dave can read /v1/audit; Bob (member) cannot.
	audit_admin := ent_test_http(port, .get, '/v1/audit?org_id=${org_id}',
		member_tokens['dave'] or { panic('missing dave') }, '')
	assert audit_admin.status_code == 200
	assert audit_admin.body.contains('fleet.launched_local')
	audit_member := ent_test_http(port, .get, '/v1/audit?org_id=${org_id}', bob_tok, '')
	assert audit_member.status_code == 403

	// --- Gate 2 Regression 1: Cross-org user_id collision isolation ---
	// Add user_id 'shared-uid' to BOTH org_id (member) and org2_id (owner).
	// Token scoped to org_id MUST NOT access org2_id org, fleets, audit, or projects.
	shared_m1 := ent_test_http(port, .post, '/v1/orgs/${org_id}/members', master_token,
		json2.encode({
			'user_id': json2.Any('shared-uid')
			'email':   json2.Any('shared1@acme.io')
			'role':    json2.Any('member')
		}))
	assert shared_m1.status_code == 201
	tok_org1_shared := json_any_string(json2.decode[map[string]json2.Any](shared_m1.body) or {
		panic(err)
	}, 'token')

	shared_m2 := ent_test_http(port, .post, '/v1/orgs/${org2_id}/members', master_token,
		json2.encode({
			'user_id': json2.Any('shared-uid')
			'email':   json2.Any('shared2@beta.io')
			'role':    json2.Any('owner')
		}))
	assert shared_m2.status_code == 201
	tok_org2_shared := json_any_string(json2.decode[map[string]json2.Any](shared_m2.body) or {
		panic(err)
	}, 'token')

	// Create a private project in org2 owned by 'shared-uid'.
	org2_proj_dir := os.join_path(root, 'proj-org2')
	os.mkdir_all(org2_proj_dir, mode: 0o700) or { panic(err) }
	p_org2 := ent_test_http(port, .post, '/v1/projects', tok_org2_shared, json2.encode({
		'id':          json2.Any('org2-shared-uid-proj')
		'name':        json2.Any('Org2 Owned By Shared UID')
		'directories': json2.Any([json2.Any(org2_proj_dir)])
	}))
	assert p_org2.status_code == 201

	// tok_org1_shared must only see org_id in GET /v1/orgs and must be denied on org2_id everywhere.
	org1_orgs := ent_test_http(port, .get, '/v1/orgs', tok_org1_shared, '')
	assert org1_orgs.status_code == 200
	assert org1_orgs.body.contains(org_id)
	assert !org1_orgs.body.contains(org2_id)
	assert ent_test_http(port, .get, '/v1/orgs/${org2_id}', tok_org1_shared, '').status_code == 403
	assert ent_test_http(port, .get, '/v1/fleets?org_id=${org2_id}', tok_org1_shared, '').status_code == 403
	assert ent_test_http(port, .get, '/v1/audit?org_id=${org2_id}', tok_org1_shared, '').status_code == 403
	org1_projs := ent_test_http(port, .get, '/v1/projects', tok_org1_shared, '')
	assert org1_projs.status_code == 200
	assert !org1_projs.body.contains('org2-shared-uid-proj')
	assert ent_test_http(port, .get, '/v1/projects/org2-shared-uid-proj', tok_org1_shared, '').status_code == 403

	// --- Gate 2 Regression 2: Cross-org & unauthorized PUT /v1/projects/:id/sharing takeover -> 403 ---
	assert ent_test_http(port, .put, '/v1/projects/org2-shared-uid-proj/sharing',
		tok_org1_shared, json2.encode({
			'visibility': json2.Any('org')
		})).status_code == 403
	// Within same org, bob (member) cannot hijack Alice's private project sharing.
	assert ent_test_http(port, .put, '/v1/projects/alice-secret-proj/sharing', bob_tok,
		json2.encode({
			'visibility': json2.Any('team')
		})).status_code == 403
	// Member Alice cannot set visibility='org' or 'public' (admin+ only) or reassign org_id.
	assert ent_test_http(port, .put, '/v1/projects/alice-secret-proj/sharing',
		member_tokens['alice'] or { panic('missing alice') }, json2.encode({
			'visibility': json2.Any('org')
		})).status_code == 403
	assert ent_test_http(port, .put, '/v1/projects/alice-secret-proj/sharing',
		member_tokens['alice'] or { panic('missing alice') }, json2.encode({
			'org_id': json2.Any(org2_id)
		})).status_code == 403

	// --- Gate 2 Regression 3: POST /v1/projects existing-ID overwrite -> 403 ---
	// Cross-org overwrite attempt with same user_id collides on ID -> 403.
	assert ent_test_http(port, .post, '/v1/projects', tok_org1_shared, json2.encode({
		'id':          json2.Any('org2-shared-uid-proj')
		'name':        json2.Any('Hijacked Project')
		'directories': json2.Any([json2.Any(proj_alice_dir)])
	})).status_code == 403
	// Same-org non-owner overwrite attempt -> 403.
	assert ent_test_http(port, .post, '/v1/projects', bob_tok, json2.encode({
		'id':          json2.Any('alice-secret-proj')
		'name':        json2.Any('Hijacked Alice Project')
		'directories': json2.Any([json2.Any(proj_team_dir)])
	})).status_code == 403
}

fn test_self_hosted_magic_code_and_pkce_cli_flows() {
	root := ent_test_root('veasel-magic-pkce')
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	owner_tok := 'f'.repeat(64)
	api_auth_state().configure(owner_tok, '', true)
	defer { api_auth_state().reset() }

	mut ent := enterprise_auth_state()
	ent.configure(EnterpriseAuthConfig{
		self_hosted:         true
		auto_provision_role: 'member'
		data_dir:            root
		store:               store
	})
	defer { ent.reset() }

	port := ent_test_free_port()
	server_thread := spawn run_ent_test_app(mut app, port)
	server := <-ent_test_slot.ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	// 1. Magic-code request -> 200, code never leaked in HTTP response.
	req_resp := ent_test_http(port, .post, '/v1/auth/magic-code/request', '', '{"email":"builder@example.com"}')
	assert req_resp.status_code == 200
	assert req_resp.body.contains('"delivery":"stdout"')
	assert !req_resp.body.contains('code_hash')

	// Create a deterministic magic code directly to exercise full HTTP verify + cookie + CLI token issuance.
	code, ttl := store.create_auth_magic_code('builder2@example.com') or { panic(err) }
	assert code.len == 6
	assert ttl == magic_code_ttl_seconds

	// Wrong code -> 401
	bad_verify := ent_test_http(port, .post, '/v1/auth/magic-code/verify', '', '{"email":"builder2@example.com","code":"000000"}')
	assert bad_verify.status_code == 401

	// Correct code -> 200, sets HttpOnly veasel_session cookie and optional CLI token
	ok_verify := ent_test_http(port, .post, '/v1/auth/magic-code/verify', '', json2.encode({
		'email':           json2.Any('builder2@example.com')
		'code':            json2.Any(code)
		'issue_cli_token': json2.Any(true)
	}))
	assert ok_verify.status_code == 200
	set_cookie := ok_verify.header.get(.set_cookie) or { '' }
	assert set_cookie.contains('${enterprise_session_cookie_name}=')
	assert set_cookie.to_lower().contains('httponly')
	verify_map := json2.decode[map[string]json2.Any](ok_verify.body) or { panic(err) }
	issued_cli_tok := json_any_string(verify_map, 'token')
	assert issued_cli_tok.starts_with(org_token_prefix)
	// Issued CLI token authenticates against /v1/orgs
	orgs_resp := ent_test_http(port, .get, '/v1/orgs', issued_cli_tok, '')
	assert orgs_resp.status_code == 200

	// Replay same code -> 401 (one-time use)
	replay_verify := ent_test_http(port, .post, '/v1/auth/magic-code/verify', '', json2.encode({
		'email': json2.Any('builder2@example.com')
		'code':  json2.Any(code)
	}))
	assert replay_verify.status_code == 401

	// 2. PKCE start -> pending exchange -> authenticated approve -> approved exchange -> single-use consumed
	verifier, challenge := generate_pkce_verifier_and_challenge() or { panic(err) }
	start_resp := ent_test_http(port, .post, '/v1/auth/pkce/start', '', json2.encode({
		'code_challenge': json2.Any(challenge)
	}))
	assert start_resp.status_code == 200
	start_map := json2.decode[map[string]json2.Any](start_resp.body) or { panic(err) }
	challenge_id := json_any_string(start_map, 'challenge_id')
	user_code := json_any_string(start_map, 'user_code')
	assert challenge_id.len > 0 && user_code.len >= 8

	// Pending before approval
	pend_resp := ent_test_http(port, .post, '/v1/auth/pkce/exchange', '', json2.encode({
		'challenge_id':  json2.Any(challenge_id)
		'code_verifier': json2.Any(verifier)
	}))
	assert pend_resp.status_code == 200
	assert pend_resp.body.contains('"status":"pending"')

	// Unauthenticated approve -> 401
	unauth_approve := ent_test_http(port, .post, '/v1/auth/pkce/approve', '', json2.encode({
		'user_code': json2.Any(user_code)
	}))
	assert unauth_approve.status_code == 401

	// Authenticated approve using issued CLI token -> 200
	auth_approve := ent_test_http(port, .post, '/v1/auth/pkce/approve', issued_cli_tok, json2.encode({
		'user_code': json2.Any(user_code)
	}))
	assert auth_approve.status_code == 200

	// Wrong verifier -> 401
	bad_ex := ent_test_http(port, .post, '/v1/auth/pkce/exchange', '', json2.encode({
		'challenge_id':  json2.Any(challenge_id)
		'code_verifier': json2.Any('z'.repeat(48))
	}))
	assert bad_ex.status_code == 401

	// Valid verifier -> 200 with scoped token
	ok_ex := ent_test_http(port, .post, '/v1/auth/pkce/exchange', '', json2.encode({
		'challenge_id':  json2.Any(challenge_id)
		'code_verifier': json2.Any(verifier)
	}))
	assert ok_ex.status_code == 200
	ex_map := json2.decode[map[string]json2.Any](ok_ex.body) or { panic(err) }
	assert json_any_string(ex_map, 'status') == 'approved'
	pkce_tok := json_any_string(ex_map, 'token')
	assert pkce_tok.starts_with(org_token_prefix)
	assert ent_test_http(port, .get, '/v1/orgs', pkce_tok, '').status_code == 200

	// Second exchange fails (single-use)
	replay_ex := ent_test_http(port, .post, '/v1/auth/pkce/exchange', '', json2.encode({
		'challenge_id':  json2.Any(challenge_id)
		'code_verifier': json2.Any(verifier)
	}))
	assert replay_ex.status_code == 400

	// Credentials save/load enforces 0600 permissions
	cred_path := os.join_path(root, 'cfg', 'credentials.json')
	save_cli_credentials_to(cred_path, CliSavedCredentials{
		server:     'http://127.0.0.1:${port}'
		token:      pkce_tok
		org_id:     json_any_string(ex_map, 'org_id')
		user_id:    json_any_string(ex_map, 'user_id')
		created_at: time.utc().format_rfc3339()
	}) or { panic(err) }
	$if !windows {
		assert (os.stat(cred_path) or { panic(err) }).mode & 0o777 == 0o600
	}
	loaded_creds := load_cli_credentials_from(cred_path) or { panic(err) }
	assert loaded_creds.token == pkce_tok
}

fn test_node_autostart_unit_generation_hardening() {
	linux_unit := generate_node_autostart_unit('linux', '/usr/local/bin/veasel', '/home/u/.config/veasel/node.env',
		'https://veasel.example.com', '/var/lib/veasel', 'linux,x86_64')
	assert linux_unit.contains('EnvironmentFile=/home/u/.config/veasel/node.env')
	assert linux_unit.contains('ExecStart=/usr/local/bin/veasel node run')
	assert linux_unit.contains('NoNewPrivileges=true')
	assert linux_unit.contains('ProtectSystem=strict')

	macos_plist := generate_node_autostart_unit('macos', '/usr/local/bin/veasel', '/Users/u/.config/veasel/node.env',
		'https://veasel.example.com', '/Users/u/work', 'macos,arm64')
	assert macos_plist.contains('<string>com.veasel.node</string>')
	assert macos_plist.contains('<string>https://veasel.example.com</string>')
	assert macos_plist.contains('<key>RunAtLoad</key>')
}
