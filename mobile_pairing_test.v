module main

import crypto.aes
import crypto.ecdsa
import crypto.hkdf
import crypto.rand
import crypto.sha256
import encoding.base64
import json2
import net
import net.http
import os
import time
import uuid
import veb

fn mobile_test_free_port() int {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or {}
	return port
}

fn client_encrypt_for_server(client_seed []u8, server_pub_b64u string, device_id string, purpose string,
	plaintext []u8) !MobileEncryptedEnvelope {
	priv_key := ecdsa.new_key_from_seed(client_seed, nid: .prime256v1, fixed_size: true)!
	defer {
		priv_key.free()
	}
	server_pub := decode_p256_public_key_b64u(server_pub_b64u)!
	defer {
		server_pub.free()
	}
	shared := priv_key.derive_shared_secret(server_pub)!
	salt := rand.bytes(16)!
	nonce := rand.bytes(12)!
	info := 'veasel-mobile-e2e-v1|${purpose}'
	aes_key := hkdf.key(sha256.new, shared, salt, info, 32)!
	aad := 'veasel-mobile-e2e-v1:${purpose}:${device_id}'.bytes()
	gcm := aes.new_aes_gcm(aes_key)!
	ct := gcm.encrypt(plaintext, nonce, aad)!
	return MobileEncryptedEnvelope{
		v:          mobile_e2e_version
		device_id:  device_id
		salt:       base64.url_encode(salt)
		nonce:      base64.url_encode(nonce)
		ciphertext: base64.url_encode(ct)
	}
}

fn client_decrypt_from_server(client_seed []u8, server_pub_b64u string, env MobileEncryptedEnvelope,
	purpose string) ![]u8 {
	priv_key := ecdsa.new_key_from_seed(client_seed, nid: .prime256v1, fixed_size: true)!
	defer {
		priv_key.free()
	}
	server_pub := decode_p256_public_key_b64u(server_pub_b64u)!
	defer {
		server_pub.free()
	}
	shared := priv_key.derive_shared_secret(server_pub)!
	salt := base64.url_decode(env.salt)
	nonce := base64.url_decode(env.nonce)
	ct := base64.url_decode(env.ciphertext)
	info := 'veasel-mobile-e2e-v1|${purpose}'
	aes_key := hkdf.key(sha256.new, shared, salt, info, 32)!
	aad := 'veasel-mobile-e2e-v1:${purpose}:${env.device_id}'.bytes()
	gcm := aes.new_aes_gcm(aes_key)!
	return gcm.decrypt(ct, nonce, aad)
}

fn test_serve_options_default_loopback_and_fail_closed_validation() {
	def := parse_serve_options([]) or { panic(err) }
	assert def.bind_ip == '127.0.0.1'
	assert !def.pair_qr
	assert def.pair_ttl == 300

	// Non-loopback bind without --pair-qr must fail closed.
	if _ := parse_serve_options(['--bind', '192.168.1.50']) {
		assert false, 'non-loopback --bind without --pair-qr must fail closed'
	}
	if _ := parse_serve_options(['--bind', '100.64.0.1']) {
		assert false, 'Tailscale --bind without --pair-qr must fail closed'
	}
	// With --pair-qr it succeeds.
	opt := parse_serve_options(['--pair-qr', '--bind', '100.64.0.1', '--notify-webhook',
		'https://hooks.example.test/veasel']) or { panic(err) }
	assert opt.pair_qr
	assert opt.bind_ip == '100.64.0.1'
	assert opt.notify_webhooks == ['https://hooks.example.test/veasel']

	// Partial TLS flags must fail closed.
	if _ := parse_serve_options(['--pair-qr', '--tls-cert', '/tmp/cert.pem']) {
		assert false, 'partial --tls-cert without --tls-key must fail'
	}
	// Invalid notification URLs must fail closed.
	if _ := parse_serve_options(['--notify-webhook', 'ftp://example.test/hook']) {
		assert false, 'non-http notification URL must fail'
	}
	if _ := parse_serve_options(['--ntfy-topic', 'https://user:pass@ntfy.sh/topic']) {
		assert false, 'notification URL with embedded credentials must fail'
	}
}

fn test_mobile_auth_state_loopback_default_vs_opt_in_host_origin_and_rate_limit() {
	mut mobile := MobileAuthState{}
	// Default: loopback-only, pairing disabled.
	assert !mobile.is_pairing_enabled()
	assert mobile.is_allowed_host('127.0.0.1:4097')
	assert mobile.is_allowed_host('localhost:4097')
	assert !mobile.is_allowed_host('100.64.1.2:4097')
	assert !mobile.is_allowed_host('evil.example')
	assert mobile.is_allowed_origin('http://127.0.0.1:4097')
	assert !mobile.is_allowed_origin('http://100.64.1.2:4097')
	assert !mobile.is_pairing_exempt_request(.get, '/mobile')
	assert !mobile.is_pairing_exempt_request(.get, '/mobile/manifest.webmanifest')
	assert !mobile.is_pairing_exempt_request(.get, '/mobile/sw.js')
	assert !mobile.is_pairing_exempt_request(.post, '/v1/mobile/pair/complete')

	// Opt-in pairing on Tailscale IP.
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	seed, pub_b64u := generate_ephemeral_mobile_server_key() or { panic(err) }
	mobile.configure_pairing('100.64.1.2', 4097, 'http', store, seed, pub_b64u)
	assert mobile.is_pairing_enabled()
	assert mobile.is_allowed_host('100.64.1.2:4097')
	assert mobile.is_allowed_host('100.64.1.2')
	assert !mobile.is_allowed_host('evil.example')
	assert mobile.is_allowed_origin('http://100.64.1.2:4097')
	assert !mobile.is_allowed_origin('https://evil.example')
	assert !mobile.is_allowed_origin('null')
	assert mobile.is_pairing_exempt_request(.get, '/mobile')
	assert mobile.is_pairing_exempt_request(.get, '/mobile/manifest.webmanifest')
	assert mobile.is_pairing_exempt_request(.get, '/mobile/sw.js')
	assert mobile.is_pairing_exempt_request(.post, '/v1/mobile/pair/complete')
	assert is_mobile_device_allowed_route(.get, '/mobile/manifest.webmanifest')
	assert is_mobile_device_allowed_route(.get, '/mobile/sw.js')
	assert !mobile.is_pairing_exempt_request(.get, '/v1/mobile/triage')
	assert !mobile.is_pairing_exempt_request(.post, '/v1/mobile/encrypted')

	// Bounded rate limiter locks out after 5 failures.
	now := i64(1_700_000_000)
	for i in 0 .. mobile_pairing_max_failures - 1 {
		locked, _ := mobile.record_pairing_failure('100.64.1.9', now)
		assert !locked, 'failure ${i} should not lock yet'
	}
	locked, retry_secs := mobile.record_pairing_failure('100.64.1.9', now)
	assert locked
	assert retry_secs == mobile_pairing_lockout_seconds
	allowed, rem := mobile.check_pairing_rate_limit('100.64.1.9', now + 10)
	assert !allowed
	assert rem == 50
	allowed_after, _ := mobile.check_pairing_rate_limit('100.64.1.9', now + 61)
	assert allowed_after

	mobile.reset()
	assert !mobile.is_pairing_enabled()
	assert !mobile.is_allowed_host('100.64.1.2:4097')
}

fn test_pairing_nonce_atomic_single_use_expiry_and_e2e_crypto_tamper_rejection() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	assert store.db.q_int('SELECT MAX(version) FROM schema_migrations') or { panic(err) } == latest_schema_version

	server_seed, server_pub := generate_ephemeral_mobile_server_key() or { panic(err) }
	client_seed, client_pub := generate_ephemeral_mobile_server_key() or { panic(err) }

	nonce := store.create_pairing_nonce(300) or { panic(err) }
	assert nonce.code.len >= 40
	// Raw pairing code is never stored in SQLite.
	stored_hash_count := store.db.q_int("SELECT COUNT(*) FROM pairing_nonces WHERE pairing_code_hash = '${nonce.code}'") or {
		panic(err)
	}
	assert stored_hash_count == 0

	// First consumption succeeds.
	device, device_token := store.complete_pairing_nonce(nonce.code, client_pub, server_pub,
		'Pixel 9') or { panic(err) }
	assert device.label == 'Pixel 9'
	assert device_token.len == 64

	// Replay of the exact same pairing code must fail closed.
	if _, _ := store.complete_pairing_nonce(nonce.code, client_pub, server_pub, 'Attacker') {
		assert false, 'replayed pairing code must be rejected'
	}

	// Expired pairing nonce must fail closed.
	expired_nonce := store.create_pairing_nonce(300) or { panic(err) }
	store.db.exec_param("UPDATE pairing_nonces SET expires_at = '2000-01-01T00:00:00Z' WHERE nonce = ?",
		expired_nonce.nonce) or { panic(err) }
	if _, _ := store.complete_pairing_nonce(expired_nonce.code, client_pub, server_pub, 'Late') {
		assert false, 'expired pairing code must be rejected'
	}

	// E2E encryption round-trip and tampered MAC/tag rejection.
	env := client_encrypt_for_server(client_seed, server_pub, device.id, 'req',
		'{"action":"get_triage"}'.bytes()) or { panic(err) }
	pt := mobile_decrypt_from_peer(server_seed, client_pub, env, 'req') or { panic(err) }
	assert pt.bytestr() == '{"action":"get_triage"}'

	// Tamper ciphertext/tag -> must fail closed.
	mut raw_ct := base64.url_decode(env.ciphertext)
	raw_ct[raw_ct.len - 1] ^= 0xff
	tampered := MobileEncryptedEnvelope{
		...env
		ciphertext: base64.url_encode(raw_ct)
	}
	if _ := mobile_decrypt_from_peer(server_seed, client_pub, tampered, 'req') {
		assert false, 'tampered ciphertext/GCM tag must fail authentication'
	}
	// Wrong purpose/AAD -> must fail closed.
	if _ := mobile_decrypt_from_peer(server_seed, client_pub, env, 'resp') {
		assert false, 'mismatched AAD purpose must fail authentication'
	}

	// QR terminal rendering succeeds on full pairing URL.
	url := mobile_pairing_url('https', '100.101.102.103', 4097, nonce.code, server_pub)
	assert url.starts_with('https://100.101.102.103:4097/mobile#pair=')
	qr := render_qr_terminal(url) or { panic(err) }
	assert qr.contains('█') || qr.contains('▀') || qr.contains('▄')
}

fn test_mobile_http_pairing_triage_encrypted_actions_and_immediate_revocation() {
	prior := os.getenv_opt(api_token_env)
	os.unsetenv(api_token_env)
	defer {
		if value := prior {
			os.setenv(api_token_env, value, true)
		}
	}
	root := os.join_path(os.temp_dir(), 'veasel-mobile-http-${uuid.new_v4().str()}')
	workspace := os.join_path(root, 'workspace')
	data := os.join_path(root, 'data')
	plugin_dir := os.join_path(data, 'plugins')
	os.mkdir_all(workspace) or { panic(err) }
	os.mkdir_all(plugin_dir) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	target_file := os.join_path(workspace, 'hello.txt')
	os.write_file(target_file, 'before\n') or { panic(err) }

	init_api_auth(data) or { panic(err) }
	mut state := api_auth_state()
	defer { state.reset() }
	mut mobile := mobile_auth_state()
	defer { mobile.reset() }

	mut store := open_store(os.join_path(data, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	server_seed, server_pub := load_or_create_mobile_server_key(data) or { panic(err) }

	mut app := new_app(store, plugin_dir)
	defer { app.close() }
	port := mobile_test_free_port()
	mobile.configure_pairing('127.0.0.1', port, 'http', store, server_seed, server_pub)

	server_thread := spawn fn (mut a App, p int) {
		veb.run_at[App, Context](mut a, host: '127.0.0.1', family: .ip, port: p) or { panic(err) }
	}(mut app, port)
	// Reuse auth_test_slot? App.init_server is only compiled in api_auth_test; wait for health instead.
	base := 'http://127.0.0.1:${port}'
	mut healthy := false
	for _ in 0 .. 100 {
		if resp := http.get('${base}/v1/health') {
			if resp.status_code == 200 {
				healthy = true
				break
			}
		}
		time.sleep(20 * time.millisecond)
	}
	assert healthy
	_ = server_thread

	// 1. GET /mobile serves Obsidian HTML with zero embedded secrets, plus PWA manifest/SW + offline queue.
	page_resp := http.get('${base}/mobile') or { panic(err) }
	assert page_resp.status_code == 200
	assert page_resp.body.contains('Veasel Mobile Triage')
	assert page_resp.body.contains('pureJsP256Ecdh')
	assert page_resp.body.contains('/mobile/manifest.webmanifest')
	assert page_resp.body.contains('/mobile/sw.js')
	assert page_resp.body.contains('veasel_mobile_offline_queue_v1')

	// 1b. GET /mobile/manifest.webmanifest and GET /mobile/sw.js serve static PWA assets cleanly.
	manifest_resp := http.get('${base}/mobile/manifest.webmanifest') or { panic(err) }
	assert manifest_resp.status_code == 200
	manifest_ct := manifest_resp.header.get_custom('Content-Type', exact: false) or { '' }
	assert manifest_ct.contains('application/manifest+json')
	assert manifest_resp.body.contains('"start_url": "/mobile"')
	assert manifest_resp.body.contains('"display": "standalone"')

	sw_resp := http.get('${base}/mobile/sw.js') or { panic(err) }
	assert sw_resp.status_code == 200
	sw_ct := sw_resp.header.get_custom('Content-Type', exact: false) or { '' }
	assert sw_ct.contains('application/javascript')
	sw_scope := sw_resp.header.get_custom('Service-Worker-Allowed', exact: false) or { '' }
	assert sw_scope == '/mobile'
	assert sw_resp.body.contains('veasel-mobile-shell-v1')

	// 2. Create session and pending workspace edit + shell command + CLI approval.
	session := store.create_session(SessionInput{
		title:     'Mobile Session'
		directory: workspace
	}) or { panic(err) }
	draft := prepare_workspace_edit(workspace, 'hello.txt', 'after\n') or { panic(err) }
	edit := store.create_workspace_edit(session.id, draft) or { panic(err) }
	cmd := store.create_shell_command(session.id, ShellCommandDraft{
		command:         'echo hi'
		cwd:             workspace
		timeout_seconds: 10
	}) or { panic(err) }
	cli := store.create_cli_tool_approval(session.id, 'req-1', 'Bash', '{"command":"ls"}') or {
		panic(err)
	}

	// 3. Complete pairing as mobile client.
	nonce := store.create_pairing_nonce(300) or { panic(err) }
	client_seed, client_pub := generate_ephemeral_mobile_server_key() or { panic(err) }
	pair_resp := http.post_json('${base}/v1/mobile/pair/complete', json2.encode(MobilePairCompleteInput{
		code:          nonce.code
		client_pubkey: client_pub
		label:         'Test Phone'
	})) or { panic(err) }
	assert pair_resp.status_code == 200
	pair_body := json2.decode[MobilePairCompleteResponse](pair_resp.body) or { panic(err) }
	creds_bytes := client_decrypt_from_server(client_seed, pair_body.server_pubkey,
		pair_body.encrypted_credentials, 'pair') or { panic(err) }
	creds := json2.decode[MobilePairCredentials](creds_bytes.bytestr()) or { panic(err) }
	assert creds.device_id == pair_body.device_id
	assert creds.device_token.len == 64

	// 4. Mobile device token cannot access arbitrary non-mobile API routes (403).
	mut dev_hdr := http.new_header()
	dev_hdr.set(.authorization, 'Bearer ${creds.device_token}')
	dev_hdr.set(.content_type, 'application/json')
	scoped_resp := http.fetch(
		url:    '${base}/v1/sessions'
		method: .get
		header: dev_hdr
	) or { panic(err) }
	assert scoped_resp.status_code == 403

	// 4b. GET /v1/mobile/triage without ?encrypted=1 MUST fail closed (400) for mobile device tokens.
	plain_resp := http.fetch(
		url:    '${base}/v1/mobile/triage'
		method: .get
		header: dev_hdr
	) or { panic(err) }
	assert plain_resp.status_code == 400
	assert !plain_resp.body.contains('hello.txt')
	assert !plain_resp.body.contains('echo hi')

	// 5. GET /v1/mobile/triage?encrypted=1 returns encrypted snapshot.
	triage_resp := http.fetch(
		url:    '${base}/v1/mobile/triage?encrypted=1'
		method: .get
		header: dev_hdr
	) or { panic(err) }
	assert triage_resp.status_code == 200
	enc_triage := json2.decode[MobileEncryptedTriageResponse](triage_resp.body) or { panic(err) }
	triage_pt := client_decrypt_from_server(client_seed, pair_body.server_pubkey,
		enc_triage.encrypted, 'resp') or { panic(err) }
	snap := json2.decode[MobileTriageSnapshot](triage_pt.bytestr()) or { panic(err) }
	assert snap.needs_you_count == 3
	assert snap.pending_workspace_edits.len == 1
	assert snap.pending_workspace_edits[0].id == edit.id
	assert snap.pending_shell_commands.len == 1
	assert snap.pending_cli_approvals.len == 1

	// 6. Approve workspace edit via POST /v1/mobile/encrypted.
	approve_env := client_encrypt_for_server(client_seed, pair_body.server_pubkey,
		creds.device_id, 'req', json2.encode(MobileEncryptedAction{
			action:     'approve_edit'
			session_id: session.id
			target_id:  edit.id
		}).bytes()) or { panic(err) }
	act_resp := http.fetch(
		url:    '${base}/v1/mobile/encrypted'
		method: .post
		header: dev_hdr
		data:   json2.encode(approve_env)
	) or { panic(err) }
	assert act_resp.status_code == 200
	act_env := json2.decode[MobileEncryptedEnvelope](act_resp.body) or { panic(err) }
	act_pt := client_decrypt_from_server(client_seed, pair_body.server_pubkey, act_env, 'resp') or {
		panic(err)
	}
	act_res := json2.decode[MobileEncryptedActionResult](act_pt.bytestr()) or { panic(err) }
	assert act_res.ok
	assert act_res.status == 'applied'
	assert (os.read_file(target_file) or { panic(err) }) == 'after\n'

	// 7. Reject shell command & approve CLI approval via E2E encrypted endpoint.
	for action in [MobileEncryptedAction{
		action:     'reject_shell'
		session_id: session.id
		target_id:  cmd.id
	}, MobileEncryptedAction{
		action:     'approve_cli'
		session_id: session.id
		target_id:  cli.id
	}] {
		env := client_encrypt_for_server(client_seed, pair_body.server_pubkey, creds.device_id,
			'req', json2.encode(action).bytes()) or { panic(err) }
		r := http.fetch(
			url:    '${base}/v1/mobile/encrypted'
			method: .post
			header: dev_hdr
			data:   json2.encode(env)
		) or { panic(err) }
		assert r.status_code == 200
	}
	assert (store.list_pending_cli_tool_approvals(session.id) or { panic(err) }).len == 0

	// 8. Revoke device -> immediate 401 on subsequent requests.
	mut rev_hdr := http.new_header()
	rev_hdr.set(.authorization, 'Bearer ${creds.device_token}')
	rev_resp := http.fetch(
		url:    '${base}/v1/mobile/devices/${creds.device_id}/revoke'
		method: .post
		header: rev_hdr
		data:   ''
	) or { panic(err) }
	assert rev_resp.status_code == 200, 'revoke failed: ${rev_resp.status_code} ${rev_resp.body}'
	after_rev := http.fetch(
		url:    '${base}/v1/mobile/triage'
		method: .get
		header: dev_hdr
	) or { panic(err) }
	assert after_rev.status_code == 401
}

fn test_mobile_pairing_rate_limit_eviction_and_https_create_url() {
	root := os.join_path(os.temp_dir(), 'veasel-mobile-ratelimit-${uuid.new_v4().str()}')
	data := os.join_path(root, 'data')
	plugin_dir := os.join_path(data, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(data, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	server_seed, server_pub := load_or_create_mobile_server_key(data) or { panic(err) }

	mut state := api_auth_state()
	admin_token := 'b'.repeat(64)
	state.configure(admin_token, '', true)
	defer { state.reset() }
	mut mobile := mobile_auth_state()
	mobile.reset()
	defer { mobile.reset() }

	// 1. Unit check: rotating keys past mobile_pairing_rate_limit_max_buckets must NOT wipe active lockouts.
	now := i64(1_700_000_000)
	for _ in 0 .. mobile_pairing_max_failures {
		_, _ = mobile.record_pairing_failure('locked-peer', now)
	}
	allowed_before, _ := mobile.check_pairing_rate_limit('locked-peer', now + 1)
	assert !allowed_before
	for i in 0 .. (mobile_pairing_rate_limit_max_buckets + 16) {
		_, _ = mobile.record_pairing_failure('rotator-${i}', now + 2)
	}
	allowed_after, retry_left := mobile.check_pairing_rate_limit('locked-peer', now + 3)
	assert !allowed_after && retry_left > 0, 'active lockout must survive bucket eviction'
	mobile.reset()

	// 2. HTTPS scheme preservation in POST /v1/mobile/pair/create & X-Forwarded-For bypass prevention on HTTP /pair/complete.
	mut app := new_app(store, plugin_dir)
	defer { app.close() }
	port := mobile_test_free_port()
	mobile.configure_pairing('127.0.0.1', port, 'https', store, server_seed, server_pub)
	server_thread := spawn fn (mut a App, p int) {
		veb.run_at[App, Context](mut a, host: '127.0.0.1', family: .ip, port: p) or { panic(err) }
	}(mut app, port)
	base := 'http://127.0.0.1:${port}'
	mut healthy := false
	for _ in 0 .. 100 {
		if resp := http.get('${base}/v1/health') {
			if resp.status_code == 200 {
				healthy = true
				break
			}
		}
		time.sleep(20 * time.millisecond)
	}
	assert healthy
	_ = server_thread

	mut admin_hdr := http.new_header()
	admin_hdr.set(.authorization, 'Bearer ${admin_token}')
	admin_hdr.set(.content_type, 'application/json')
	create_resp := http.fetch(
		url:    '${base}/v1/mobile/pair/create'
		method: .post
		header: admin_hdr
		data:   '{"ttl_seconds":300}'
	) or { panic(err) }
	assert create_resp.status_code == 200, create_resp.body
	created := json2.decode[MobilePairCreateResponse](create_resp.body) or { panic(err) }
	assert created.pair_url.starts_with('https://'), 'expected https:// pair_url, got ${created.pair_url}'

	// 3. Repeated bad pairing attempts with rotating X-Forwarded-For MUST still hit 429 lockout by peer IP.
	_, client_pub := generate_ephemeral_mobile_server_key() or { panic(err) }
	payload := json2.encode(MobilePairCompleteInput{
		code:          'invalid-code'
		client_pubkey: client_pub
		label:         'Brute'
	})
	mut got_429 := false
	for attempt in 0 .. (mobile_pairing_max_failures + 2) {
		mut hdr := http.new_header()
		hdr.set(.content_type, 'application/json')
		hdr.set_custom('X-Forwarded-For', '203.0.113.${attempt + 1}') or { panic(err) }
		r := http.fetch(
			url:    '${base}/v1/mobile/pair/complete'
			method: .post
			header: hdr
			data:   payload
		) or { panic(err) }
		if r.status_code == 429 {
			got_429 = true
			retry_hdr := r.header.get_custom('Retry-After', exact: false) or { '' }
			assert retry_hdr.int() > 0
			break
		}
		assert r.status_code == 401
	}
	assert got_429, 'rotating X-Forwarded-For must not bypass peer-IP pairing rate limit'
}

fn test_mobile_triage_extended_attention_parity_breakers_and_board_issues() {
	root := os.join_path(os.temp_dir(), 'veasel-mobile-parity-${uuid.new_v4().str()}')
	data := os.join_path(root, 'data')
	plugin_dir := os.join_path(data, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(data, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	server_seed, server_pub := load_or_create_mobile_server_key(data) or { panic(err) }

	// Seed an open circuit breaker event and a resolved one (resolved should not appear).
	open_ev := store.record_circuit_breaker_event(CircuitBreakerEvent{
		session_id:   'sess-cb-1'
		project_id:   'proj-alpha'
		preset_id:    'implementer'
		reason:       'consecutive_error_storm'
		detail:       '3 tool errors in a row'
		action_taken: 'pause'
		resolved:     false
	}) or { panic(err) }
	resolved_ev := store.record_circuit_breaker_event(CircuitBreakerEvent{
		session_id:   'sess-cb-2'
		project_id:   'proj-alpha'
		preset_id:    'implementer'
		reason:       'token_cap_exceeded'
		detail:       'already handled'
		action_taken: 'abort'
		resolved:     true
	}) or { panic(err) }
	_ = resolved_ev

	// Seed board issues: in_review, blocked via wakeup_reason, urgent todo, vs ignored backlog/done.
	review_issue := store.create_board_issue(CreateBoardIssueInput{
		project_id: 'proj-alpha'
		title:      'Review auth patch'
		status:     'in_review'
		priority:   'high'
	}) or { panic(err) }
	blocked_issue := store.create_board_issue(CreateBoardIssueInput{
		project_id:    'proj-alpha'
		title:         'Deploy staging'
		status:        'in_progress'
		priority:      'medium'
		wakeup_reason: 'blocked on secret rotation'
	}) or { panic(err) }
	_ = store.create_board_issue(CreateBoardIssueInput{
		project_id: 'proj-alpha'
		title:      'Routine backlog cleanup'
		status:     'backlog'
		priority:   'medium'
	}) or { panic(err) }
	_ = store.create_board_issue(CreateBoardIssueInput{
		project_id: 'proj-alpha'
		title:      'Finished urgent task'
		status:     'done'
		priority:   'urgent'
	}) or { panic(err) }

	snap := store.collect_mobile_triage_snapshot() or { panic(err) }
	assert snap.circuit_breaker_events.len == 1
	assert snap.circuit_breaker_events[0].id == open_ev.id
	assert snap.circuit_breaker_events[0].reason == 'consecutive_error_storm'
	assert snap.board_issues.len == 2
	issue_ids := snap.board_issues.map(it.id)
	assert review_issue.id in issue_ids
	assert blocked_issue.id in issue_ids
	assert snap.needs_you_count == 3

	// Verify encrypted mobile actions can acknowledge breaker and approve in_review board issue.
	mut app := new_app(store, plugin_dir)
	defer { app.close() }
	mut mobile := mobile_auth_state()
	defer { mobile.reset() }
	mobile.configure_pairing('127.0.0.1', 4097, 'http', store, server_seed, server_pub)

	res_cb := app.execute_mobile_action(MobileEncryptedAction{
		action:    'resolve_breaker'
		target_id: open_ev.id
	}) or { panic(err) }
	assert res_cb.ok
	assert res_cb.status == 'resolved'

	res_bi := app.execute_mobile_action(MobileEncryptedAction{
		action:    'approve_board_issue'
		target_id: review_issue.id
	}) or { panic(err) }
	assert res_bi.ok
	assert res_bi.status == 'done'

	after_snap := store.collect_mobile_triage_snapshot() or { panic(err) }
	assert after_snap.circuit_breaker_events.len == 0
	assert after_snap.board_issues.len == 1
	assert after_snap.board_issues[0].id == blocked_issue.id
	assert after_snap.needs_you_count == 1
}
