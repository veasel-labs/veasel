module main

import crypto.aes
import crypto.ecdsa
import crypto.hkdf
import crypto.rand
import crypto.sha256
import crypto.subtle
import context as vcontext
import db.sqlite
import encoding.base64
import json2
import os
import time
import uuid
import veb

const default_pairing_ttl_seconds = 300
const max_pairing_ttl_seconds = 3600
const mobile_server_key_file_name = 'mobile-p256.key'
const mobile_e2e_version = 1
const max_mobile_diff_bytes = 8192
const max_mobile_reply_bytes = 32768

pub struct PairedDevice {
pub:
	id            string
	label         string
	client_pubkey string
	server_pubkey string
	created_at    string
	last_seen_at  string
	revoked_at    string
}

pub struct MobilePairingNonce {
pub:
	nonce      string
	code       string
	expires_at string
}

pub struct MobileEncryptedEnvelope {
pub:
	v          int = mobile_e2e_version
	device_id  string @[json: 'device_id']
	salt       string
	nonce      string
	ciphertext string
}

struct MobilePairCreateInput {
pub:
	ttl_seconds int @[json: 'ttl_seconds'; omitempty]
}

struct MobilePairCreateResponse {
pub:
	nonce         string
	code          string
	expires_at    string @[json: 'expires_at']
	server_pubkey string @[json: 'server_pubkey']
	pair_url      string @[json: 'pair_url']
}

struct MobilePairCompleteInput {
pub:
	code          string
	client_pubkey string @[json: 'client_pubkey']
	label         string @[omitempty]
}

struct MobilePairCredentials {
pub:
	device_id    string @[json: 'device_id']
	device_token string @[json: 'device_token']
}

struct MobilePairCompleteResponse {
pub:
	device_id             string                  @[json: 'device_id']
	server_pubkey         string                  @[json: 'server_pubkey']
	encrypted_credentials MobileEncryptedEnvelope @[json: 'encrypted_credentials']
}

struct MobileDeviceRevokeResponse {
pub:
	id      string
	revoked bool
}

struct MobileEncryptedTriageResponse {
pub:
	encrypted MobileEncryptedEnvelope
}

struct MobileTriageWorkspaceEdit {
pub:
	id            string
	session_id    string @[json: 'session_id']
	session_title string @[json: 'session_title']
	path          string
	diff          string
	reviewed_at   string @[json: 'reviewed_at']
	created_at    string @[json: 'created_at']
}

struct MobileTriageShellCommand {
pub:
	id              string
	session_id      string @[json: 'session_id']
	session_title   string @[json: 'session_title']
	command         string
	cwd             string
	timeout_seconds int    @[json: 'timeout_seconds']
	reviewed_at     string @[json: 'reviewed_at']
	created_at      string @[json: 'created_at']
}

struct MobileTriageCliApproval {
pub:
	id            string
	session_id    string @[json: 'session_id']
	session_title string @[json: 'session_title']
	tool_name     string @[json: 'tool_name']
	input_json    string @[json: 'input_json']
	created_at    string @[json: 'created_at']
}

struct MobileTriageMcpCall {
pub:
	id             string
	session_id     string @[json: 'session_id']
	session_title  string @[json: 'session_title']
	plugin_name    string @[json: 'plugin_name']
	server_name    string @[json: 'server_name']
	tool_name      string @[json: 'tool_name']
	arguments_json string @[json: 'arguments_json']
	reviewed_at    string @[json: 'reviewed_at']
	created_at     string @[json: 'created_at']
}

struct MobileTriageTeamworkRun {
pub:
	id            string
	session_id    string @[json: 'session_id']
	session_title string @[json: 'session_title']
	goal          string
	status        string
	phase_label   string @[json: 'phase_label']
	phase_index   int    @[json: 'phase_index']
	phase_total   int    @[json: 'phase_total']
	summary       string
	error         string
	updated_at    string @[json: 'updated_at']
	members       []TeamworkMember
	tasks         []TeamworkTask
}

struct MobileTriageSessionSummary {
pub:
	id                  string
	title               string
	directory           string
	permission_mode     string @[json: 'permission_mode']
	active_operation_id string @[json: 'active_operation_id']
	active_status       string @[json: 'active_status']
	last_message        string @[json: 'last_message']
}

struct MobileTriageCircuitBreakerEvent {
pub:
	id           string
	session_id   string @[json: 'session_id']
	project_id   string @[json: 'project_id']
	preset_id    string @[json: 'preset_id']
	reason       string
	detail       string
	action_taken string @[json: 'action_taken']
	created_at   string @[json: 'created_at']
}

struct MobileTriageBoardIssue {
pub:
	id                 string
	project_id         string @[json: 'project_id']
	title              string
	status             string
	priority           string
	assignee_preset_id string @[json: 'assignee_preset_id']
	linked_session_id  string @[json: 'linked_session_id']
	wakeup_reason      string @[json: 'wakeup_reason']
	updated_at         string @[json: 'updated_at']
}

struct MobileTriageSnapshot {
pub:
	needs_you_count         int    @[json: 'needs_you_count']
	generated_at            string @[json: 'generated_at']
	sessions                []MobileTriageSessionSummary
	pending_workspace_edits []MobileTriageWorkspaceEdit       @[json: 'pending_workspace_edits']
	pending_shell_commands  []MobileTriageShellCommand        @[json: 'pending_shell_commands']
	pending_cli_approvals   []MobileTriageCliApproval         @[json: 'pending_cli_approvals']
	pending_mcp_calls       []MobileTriageMcpCall             @[json: 'pending_mcp_calls']
	teamwork_runs           []MobileTriageTeamworkRun         @[json: 'teamwork_runs']
	circuit_breaker_events  []MobileTriageCircuitBreakerEvent @[json: 'circuit_breaker_events']
	board_issues            []MobileTriageBoardIssue          @[json: 'board_issues']
}

struct MobileEncryptedAction {
pub:
	action     string
	session_id string @[json: 'session_id'; omitempty]
	target_id  string @[json: 'target_id'; omitempty]
	content    string @[omitempty]
}

struct MobileEncryptedActionResult {
pub:
	ok           bool
	action       string
	status       string                @[omitempty]
	operation_id string                @[json: 'operation_id'; omitempty]
	message      string                @[omitempty]
	triage       ?MobileTriageSnapshot @[omitempty]
}

fn migrate_mobile_control_plane(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS paired_devices (
		id TEXT PRIMARY KEY,
		label TEXT NOT NULL DEFAULT '',
		token_hash TEXT NOT NULL,
		client_pubkey TEXT NOT NULL,
		server_pubkey TEXT NOT NULL,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		last_seen_at TEXT NOT NULL DEFAULT '',
		revoked_at TEXT NOT NULL DEFAULT ''
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS paired_devices_token_hash ON paired_devices (token_hash)')!
	db.exec("CREATE TABLE IF NOT EXISTS pairing_nonces (
		nonce TEXT PRIMARY KEY,
		pairing_code_hash TEXT NOT NULL,
		expires_at TEXT NOT NULL,
		consumed_at TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS pairing_nonces_code_hash ON pairing_nonces (pairing_code_hash)')!
	db.exec("CREATE TABLE IF NOT EXISTS notification_targets (
		id TEXT PRIMARY KEY,
		kind TEXT NOT NULL CHECK (kind IN ('webhook', 'ntfy')),
		url TEXT NOT NULL,
		enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS notification_dispatches (
		dedup_key TEXT PRIMARY KEY,
		event_id INTEGER NOT NULL DEFAULT 0,
		session_id TEXT NOT NULL DEFAULT '',
		operation_id TEXT NOT NULL DEFAULT '',
		event_type TEXT NOT NULL,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (48)')!
	db.commit()!
}

fn generate_ephemeral_mobile_server_key() !([]u8, string) {
	pub_key, priv_key := ecdsa.generate_key(nid: .prime256v1, fixed_size: true)!
	defer {
		pub_key.free()
		priv_key.free()
	}
	seed := priv_key.bytes()!
	pub_bytes := pub_key.uncompressed_bytes()!
	return seed, base64.url_encode(pub_bytes)
}

fn mobile_server_key_path(data_dir string) string {
	return os.join_path(data_dir, mobile_server_key_file_name)
}

fn load_or_create_mobile_server_key(data_dir string) !([]u8, string) {
	if data_dir.len == 0 || data_dir == ':memory:' {
		return generate_ephemeral_mobile_server_key()
	}
	ensure_private_directory(data_dir)!
	path := mobile_server_key_path(data_dir)
	for _ in 0 .. 5 {
		if os.exists(path) || os.is_link(path) {
			verify_private_file(path)!
			raw_hex := os.read_file(path)!.trim_space()
			seed := hex_to_bytes(raw_hex) or {
				return error('${path} does not contain a valid P-256 key seed')
			}
			if seed.len != 32 {
				return error('${path} must contain a 32-byte P-256 private key seed')
			}
			priv_key := ecdsa.new_key_from_seed(seed, nid: .prime256v1, fixed_size: true)!
			defer {
				priv_key.free()
			}
			pub_key := priv_key.public_key()!
			defer {
				pub_key.free()
			}
			pub_bytes := pub_key.uncompressed_bytes()!
			return seed, base64.url_encode(pub_bytes)
		}
		seed, pub_b64u := generate_ephemeral_mobile_server_key()!
		suffix := rand.bytes(6)!.hex()
		tmp := os.join_path(data_dir, '${mobile_server_key_file_name}.tmp-${os.getpid()}-${suffix}')
		create_private_file_exclusive(tmp, seed.hex() + '\n')!
		os.link(tmp, path) or {
			os.rm(tmp) or {}
			if os.exists(path) {
				continue
			}
			$if windows {
				replace_file_atomic(tmp, path) or { return err }
				return seed, pub_b64u
			}
			return error('unable to install ${path}: ${err}')
		}
		os.rm(tmp) or {}
		return seed, pub_b64u
	}
	return error('unable to create ${path}')
}

fn hex_to_bytes(raw string) ![]u8 {
	if raw.len == 0 || raw.len % 2 != 0 {
		return error('invalid hex length')
	}
	mut out := []u8{len: raw.len / 2}
	for i := 0; i < raw.len; i += 2 {
		hi := hex_nibble(raw[i])!
		lo := hex_nibble(raw[i + 1])!
		out[i / 2] = (hi << 4) | lo
	}
	return out
}

fn hex_nibble(c u8) !u8 {
	if c >= `0` && c <= `9` {
		return c - `0`
	}
	if c >= `a` && c <= `f` {
		return c - `a` + 10
	}
	if c >= `A` && c <= `F` {
		return c - `A` + 10
	}
	return error('invalid hex byte')
}

fn decode_p256_public_key_b64u(pub_b64u string) !ecdsa.PublicKey {
	trimmed := pub_b64u.trim_space()
	if trimmed.len < 80 || trimmed.len > 120 {
		return error('invalid P-256 public key encoding')
	}
	raw := base64.url_decode(trimmed)
	if raw.len != 65 || raw[0] != 0x04 {
		return error('P-256 public key must be 65-byte uncompressed point')
	}
	return ecdsa.PublicKey.from_uncompressed_bytes(raw, nid: .prime256v1)
}

fn mobile_encrypt_for_peer(priv_seed []u8, peer_pub_b64u string, device_id string, purpose string,
	plaintext []u8) !MobileEncryptedEnvelope {
	if priv_seed.len != 32 {
		return error('invalid server P-256 private seed')
	}
	priv_key := ecdsa.new_key_from_seed(priv_seed, nid: .prime256v1, fixed_size: true)!
	defer {
		priv_key.free()
	}
	peer_pub := decode_p256_public_key_b64u(peer_pub_b64u)!
	defer {
		peer_pub.free()
	}
	shared := priv_key.derive_shared_secret(peer_pub)!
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

fn mobile_decrypt_from_peer(priv_seed []u8, peer_pub_b64u string, env MobileEncryptedEnvelope,
	purpose string) ![]u8 {
	if env.v != mobile_e2e_version {
		return error('unsupported E2E envelope version')
	}
	if priv_seed.len != 32 {
		return error('invalid server P-256 private seed')
	}
	salt := base64.url_decode(env.salt)
	nonce := base64.url_decode(env.nonce)
	ct := base64.url_decode(env.ciphertext)
	if salt.len != 16 || nonce.len != 12 || ct.len < aes.gcm_tag_size {
		return error('malformed E2E envelope fields')
	}
	priv_key := ecdsa.new_key_from_seed(priv_seed, nid: .prime256v1, fixed_size: true)!
	defer {
		priv_key.free()
	}
	peer_pub := decode_p256_public_key_b64u(peer_pub_b64u)!
	defer {
		peer_pub.free()
	}
	shared := priv_key.derive_shared_secret(peer_pub)!
	info := 'veasel-mobile-e2e-v1|${purpose}'
	aes_key := hkdf.key(sha256.new, shared, salt, info, 32)!
	aad := 'veasel-mobile-e2e-v1:${purpose}:${env.device_id}'.bytes()
	gcm := aes.new_aes_gcm(aes_key)!
	return gcm.decrypt(ct, nonce, aad)
}

fn mobile_pairing_url(scheme string, bind_ip string, port int, code string, server_pub_b64u string) string {
	eff_scheme := if scheme == 'https' { 'https' } else { 'http' }
	host_part := if bind_ip.contains(':') && !bind_ip.starts_with('[') {
		'[${bind_ip}]'
	} else {
		bind_ip
	}
	return '${eff_scheme}://${host_part}:${port}/mobile#pair=${code}&spk=${server_pub_b64u}'
}

fn sanitize_mobile_device_label(raw string) string {
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return 'Mobile Device'
	}
	mut out := []u8{cap: if trimmed.len > 80 { 80 } else { trimmed.len }}
	for b in trimmed.bytes() {
		if out.len >= 80 {
			break
		}
		if b >= 32 && b != 127 {
			out << b
		}
	}
	cleaned := out.bytestr().trim_space()
	return if cleaned.len > 0 { cleaned } else { 'Mobile Device' }
}

fn (mut store Store) create_pairing_nonce(ttl_seconds int) !MobilePairingNonce {
	effective_ttl := if ttl_seconds > 0 && ttl_seconds <= max_pairing_ttl_seconds {
		ttl_seconds
	} else {
		default_pairing_ttl_seconds
	}
	code_bytes := rand.bytes(32)!
	code := base64.url_encode(code_bytes)
	code_hash := sha256.sum256(code.bytes()).hex()
	nonce := uuid.new_v4().str()
	expires_at := time.utc().add(effective_ttl * time.second).format_rfc3339()
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many("INSERT INTO pairing_nonces (nonce, pairing_code_hash, expires_at, consumed_at) VALUES (?, ?, ?, '')",
		[nonce, code_hash, expires_at]) or {
		return error('unable to persist pairing nonce')
	}
	return MobilePairingNonce{
		nonce:      nonce
		code:       code
		expires_at: expires_at
	}
}

fn (mut store Store) complete_pairing_nonce(code string, client_pubkey_b64u string,
	server_pubkey_b64u string, label string) !(PairedDevice, string) {
	trimmed_code := code.trim_space()
	if trimmed_code.len < 16 || trimmed_code.len > 256 {
		return error('invalid pairing code')
	}
	peer_pub := decode_p256_public_key_b64u(client_pubkey_b64u) or {
		return error('invalid client P-256 public key')
	}
	peer_pub.free()
	code_hash := sha256.sum256(trimmed_code.bytes()).hex()
	now_iso := time.utc().format_rfc3339()
	device_id := uuid.new_v4().str()
	device_token := rand.bytes(32)!.hex()
	token_hash := sha256.sum256(device_token.bytes()).hex()
	clean_label := sanitize_mobile_device_label(label)

	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	_ = store.db.exec_param_many("UPDATE pairing_nonces SET consumed_at = ? WHERE pairing_code_hash = ? AND consumed_at = '' AND julianday(expires_at) > julianday(?)",
		[now_iso, code_hash, now_iso]) or {
		store.db.rollback() or {}
		return error('unable to consume pairing nonce')
	}
	if store.db.get_affected_rows_count() != 1 {
		store.db.rollback() or {}
		return error('pairing code is invalid, expired, or already used')
	}
	_ = store.db.exec_param_many("INSERT INTO paired_devices (id, label, token_hash, client_pubkey, server_pubkey, last_seen_at, revoked_at) VALUES (?, ?, ?, ?, ?, ?, '')",
		[device_id, clean_label, token_hash, client_pubkey_b64u.trim_space(), server_pubkey_b64u,
			now_iso]) or {
		store.db.rollback() or {}
		return error('unable to persist paired device')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit paired device')
	}
	rows := store.db.exec_param('SELECT id, label, client_pubkey, server_pubkey, created_at, last_seen_at, revoked_at FROM paired_devices WHERE id = ?',
		device_id)!
	if rows.len != 1 {
		return error('paired device could not be read')
	}
	return paired_device_from_row(rows[0]), device_token
}

fn (mut store Store) verify_paired_device_token(candidate string) (bool, string) {
	candidate_hash := sha256.sum256(candidate.bytes()).hex()
	candidate_bytes := candidate_hash.bytes()
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec("SELECT id, token_hash FROM paired_devices WHERE revoked_at = ''") or {
		return false, ''
	}
	mut matched_id := ''
	for row in rows {
		stored_hash := row.val(1).bytes()
		if stored_hash.len == candidate_bytes.len
			&& subtle.constant_time_compare(stored_hash, candidate_bytes) == 1 {
			matched_id = row.val(0)
		}
	}
	if matched_id.len == 0 {
		return false, ''
	}
	store.db.exec_param_many("UPDATE paired_devices SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ? AND revoked_at = ''",
		[matched_id]) or {}
	return true, matched_id
}

fn (mut store Store) list_paired_devices() ![]PairedDevice {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('SELECT id, label, client_pubkey, server_pubkey, created_at, last_seen_at, revoked_at FROM paired_devices ORDER BY created_at DESC, id DESC')!
	mut devices := []PairedDevice{cap: rows.len}
	for row in rows {
		devices << paired_device_from_row(row)
	}
	return devices
}

fn (mut store Store) get_active_paired_device(device_id string) !PairedDevice {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param("SELECT id, label, client_pubkey, server_pubkey, created_at, last_seen_at, revoked_at FROM paired_devices WHERE id = ? AND revoked_at = ''",
		device_id)!
	if rows.len != 1 {
		return error('paired device not found or revoked')
	}
	return paired_device_from_row(rows[0])
}

fn (mut store Store) revoke_paired_device(device_id string) ! {
	trimmed := device_id.trim_space()
	if trimmed.len == 0 {
		return error('device_id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	exists := store.db.exec_param('SELECT id FROM paired_devices WHERE id = ?', trimmed)!
	if exists.len != 1 {
		return error('paired device not found')
	}
	_ = store.db.exec_param("UPDATE paired_devices SET revoked_at = CURRENT_TIMESTAMP WHERE id = ? AND revoked_at = ''",
		trimmed)!
}

fn paired_device_from_row(row sqlite.Row) PairedDevice {
	return PairedDevice{
		id:            row.val(0)
		label:         row.val(1)
		client_pubkey: row.val(2)
		server_pubkey: row.val(3)
		created_at:    row.val(4)
		last_seen_at:  row.val(5)
		revoked_at:    row.val(6)
	}
}

fn (mut store Store) collect_mobile_triage_snapshot() !MobileTriageSnapshot {
	secrets := trace_secret_env_values()
	store.mu.lock()
	session_rows := store.db.exec("SELECT s.id, s.title, s.directory, s.permission_mode, COALESCE((SELECT o.id FROM session_operations o WHERE o.session_id = s.id AND o.status IN ('queued', 'running', 'cancelling') ORDER BY o.rowid DESC LIMIT 1), ''), COALESCE((SELECT o.status FROM session_operations o WHERE o.session_id = s.id AND o.status IN ('queued', 'running', 'cancelling') ORDER BY o.rowid DESC LIMIT 1), ''), COALESCE((SELECT m.content FROM messages m WHERE m.session_id = s.id ORDER BY m.id DESC LIMIT 1), '') FROM sessions s ORDER BY s.rowid DESC LIMIT 25")!
	mut sessions := []MobileTriageSessionSummary{cap: session_rows.len}
	for row in session_rows {
		sessions << MobileTriageSessionSummary{
			id:                  row.val(0)
			title:               row.val(1)
			directory:           row.val(2)
			permission_mode:     row.val(3)
			active_operation_id: row.val(4)
			active_status:       row.val(5)
			last_message:        truncate_utf8_bytes(redact_trace_text(row.val(6), secrets),
				512)
		}
	}

	edit_rows := store.db.exec("SELECT e.id, e.session_id, COALESCE(s.title, ''), e.path, e.diff, COALESCE(e.reviewed_at, ''), e.created_at FROM workspace_edits e LEFT JOIN sessions s ON s.id = e.session_id WHERE e.status = 'pending' ORDER BY e.created_at DESC, e.id DESC LIMIT 50")!
	mut edits := []MobileTriageWorkspaceEdit{cap: edit_rows.len}
	for row in edit_rows {
		edits << MobileTriageWorkspaceEdit{
			id:            row.val(0)
			session_id:    row.val(1)
			session_title: row.val(2)
			path:          row.val(3)
			diff:          truncate_utf8_bytes(redact_trace_text(row.val(4), secrets),
				max_mobile_diff_bytes)
			reviewed_at:   row.val(5)
			created_at:    row.val(6)
		}
	}

	cmd_rows := store.db.exec("SELECT c.id, c.session_id, COALESCE(s.title, ''), c.command, c.cwd, c.timeout_seconds, COALESCE(c.reviewed_at, ''), c.created_at FROM shell_commands c LEFT JOIN sessions s ON s.id = c.session_id WHERE c.status = 'pending' ORDER BY c.created_at DESC, c.id DESC LIMIT 50")!
	mut cmds := []MobileTriageShellCommand{cap: cmd_rows.len}
	for row in cmd_rows {
		cmds << MobileTriageShellCommand{
			id:              row.val(0)
			session_id:      row.val(1)
			session_title:   row.val(2)
			command:         redact_trace_text(row.val(3), secrets)
			cwd:             row.val(4)
			timeout_seconds: row.val(5).int()
			reviewed_at:     row.val(6)
			created_at:      row.val(7)
		}
	}

	cli_rows := store.db.exec("SELECT a.id, a.session_id, COALESCE(s.title, ''), a.tool_name, a.input_json, a.created_at FROM cli_tool_approvals a LEFT JOIN sessions s ON s.id = a.session_id WHERE a.status = 'pending' ORDER BY a.created_at ASC LIMIT 50")!
	mut clis := []MobileTriageCliApproval{cap: cli_rows.len}
	for row in cli_rows {
		clis << MobileTriageCliApproval{
			id:            row.val(0)
			session_id:    row.val(1)
			session_title: row.val(2)
			tool_name:     row.val(3)
			input_json:    truncate_utf8_bytes(redact_trace_text(row.val(4), secrets),
				2048)
			created_at:    row.val(5)
		}
	}

	mcp_rows := store.db.exec("SELECT m.id, m.session_id, COALESCE(s.title, ''), m.plugin_name, m.server_name, m.tool_name, m.arguments, COALESCE(m.reviewed_at, ''), m.created_at FROM plugin_mcp_tool_calls m LEFT JOIN sessions s ON s.id = m.session_id WHERE m.status = 'pending' ORDER BY m.created_at DESC, m.id DESC LIMIT 50")!
	mut mcps := []MobileTriageMcpCall{cap: mcp_rows.len}
	for row in mcp_rows {
		mcps << MobileTriageMcpCall{
			id:             row.val(0)
			session_id:     row.val(1)
			session_title:  row.val(2)
			plugin_name:    row.val(3)
			server_name:    row.val(4)
			tool_name:      row.val(5)
			arguments_json: truncate_utf8_bytes(redact_trace_text(row.val(6), secrets),
				2048)
			reviewed_at:    row.val(7)
			created_at:     row.val(8)
		}
	}

	tw_rows := store.db.exec("SELECT r.id, r.session_id, COALESCE(s.title, ''), r.goal, r.status, r.phase_label, r.phase_index, r.phase_total, r.summary, r.error, r.updated_at FROM teamwork_runs r LEFT JOIN sessions s ON s.id = r.session_id ORDER BY CASE WHEN r.status IN ('interviewing', 'planning', 'running', 'verifying') THEN 0 ELSE 1 END, r.updated_at DESC LIMIT 10")!
	mut team_ids := []string{cap: tw_rows.len}
	for row in tw_rows {
		team_ids << row.val(0)
	}
	mut members_by_team := map[string][]TeamworkMember{}
	mut tasks_by_team := map[string][]TeamworkTask{}
	for tid in team_ids {
		m_rows := store.db.exec_param('SELECT id, team_id, name, role, agent_id, subagent_run_id, task_id, status, activity, owned_paths_json, provider, model, result_summary, error, created_at, updated_at FROM teamwork_members WHERE team_id = ? ORDER BY created_at, rowid',
			tid)!
		mut members := []TeamworkMember{cap: m_rows.len}
		for mr in m_rows {
			members << teamwork_member_from_row(mr)
		}
		members_by_team[tid] = members
		t_rows := store.db.exec_param('SELECT id, team_id, seq, title, description, role, assigned_member, subagent_run_id, owned_paths_json, depends_on_json, status, note, created_at, updated_at FROM teamwork_tasks WHERE team_id = ? ORDER BY seq',
			tid)!
		mut tasks := []TeamworkTask{cap: t_rows.len}
		for tr in t_rows {
			tasks << teamwork_task_from_row(tr)
		}
		tasks_by_team[tid] = tasks
	}
	store.mu.unlock()

	mut teamworks := []MobileTriageTeamworkRun{cap: tw_rows.len}
	for row in tw_rows {
		tid := row.val(0)
		teamworks << MobileTriageTeamworkRun{
			id:            tid
			session_id:    row.val(1)
			session_title: row.val(2)
			goal:          truncate_utf8_bytes(redact_trace_text(row.val(3), secrets),
				512)
			status:        row.val(4)
			phase_label:   row.val(5)
			phase_index:   row.val(6).int()
			phase_total:   row.val(7).int()
			summary:       truncate_utf8_bytes(redact_trace_text(row.val(8), secrets),
				1024)
			error:         redact_trace_text(row.val(9), secrets)
			updated_at:    row.val(10)
			members:       members_by_team[tid] or { []TeamworkMember{} }
			tasks:         tasks_by_team[tid] or { []TeamworkTask{} }
		}
	}

	raw_breakers := store.list_circuit_breaker_events('', false) or { []CircuitBreakerEvent{} }
	mut breaker_events := []MobileTriageCircuitBreakerEvent{cap: if raw_breakers.len > 50 {
		50
	} else {
		raw_breakers.len
	}}
	for ev in raw_breakers {
		if breaker_events.len >= 50 {
			break
		}
		breaker_events << MobileTriageCircuitBreakerEvent{
			id:           ev.id
			session_id:   ev.session_id
			project_id:   ev.project_id
			preset_id:    ev.preset_id
			reason:       redact_trace_text(ev.reason, secrets)
			detail:       truncate_utf8_bytes(redact_trace_text(ev.detail, secrets), 1024)
			action_taken: redact_trace_text(ev.action_taken, secrets)
			created_at:   ev.created_at
		}
	}

	raw_issues := store.list_board_issues('', '') or { []BoardIssue{} }
	mut attention_issues := []MobileTriageBoardIssue{}
	for issue in raw_issues {
		st_lower := issue.status.trim_space().to_lower()
		if st_lower in ['done', 'cancelled'] {
			continue
		}
		prio_lower := issue.priority.trim_space().to_lower()
		reason_lower := issue.wakeup_reason.trim_space().to_lower()
		is_review_or_blocked := st_lower in ['in_review', 'blocked']
			|| reason_lower.contains('block')
		is_urgent_priority := prio_lower in ['urgent', 'p0']
		if !is_review_or_blocked && !is_urgent_priority {
			continue
		}
		attention_issues << MobileTriageBoardIssue{
			id:                 issue.id
			project_id:         issue.project_id
			title:              redact_trace_text(issue.title, secrets)
			status:             issue.status
			priority:           issue.priority
			assignee_preset_id: issue.assignee_preset_id
			linked_session_id:  issue.linked_session_id
			wakeup_reason:      truncate_utf8_bytes(redact_trace_text(issue.wakeup_reason,
				secrets), 256)
			updated_at:         issue.updated_at
		}
		if attention_issues.len >= 50 {
			break
		}
	}

	needs_you_count := edits.len + cmds.len + clis.len + mcps.len + breaker_events.len +
		attention_issues.len
	return MobileTriageSnapshot{
		needs_you_count:         needs_you_count
		generated_at:            time.utc().format_rfc3339()
		sessions:                sessions
		pending_workspace_edits: edits
		pending_shell_commands:  cmds
		pending_cli_approvals:   clis
		pending_mcp_calls:       mcps
		teamwork_runs:           teamworks
		circuit_breaker_events:  breaker_events
		board_issues:            attention_issues
	}
}

fn (app &App) mobile_approve_workspace_edit(session_id string, edit_id string) !string {
	session := app.store.get_session(session_id)!
	mut store := app.store
	_ = store.review_workspace_edit(session_id, edit_id)!
	mut turn_lock := app.session_turn_lock(session_id)
	turn_lock.wait()
	defer { turn_lock.post() }
	edit := store.begin_workspace_edit(session_id, edit_id)!
	apply_workspace_edit(session.directory, edit) or {
		message := err.msg()
		status := if message.contains('changed after review') || message.contains('invalid segment')
			|| message.contains('symbolic link') || message.contains('escapes') {
			'conflict'
		} else {
			'interrupted'
		}
		store.finish_workspace_edit(session_id, edit_id, status) or {}
		return error(message)
	}
	store.finish_workspace_edit(session_id, edit_id, 'applied')!
	return 'applied'
}

fn (app &App) mobile_approve_shell_command(session_id string, command_id string) !string {
	if !app.begin_shell_operation() {
		return error('server is shutting down')
	}
	defer { app.finish_shell_operation() }
	session := app.store.get_session(session_id)!
	mut store := app.store
	_ = store.review_shell_command(session_id, command_id)!
	mut slots := app.shell_command_slots
	if !slots.try_wait() {
		return error('shell command execution capacity is full; retry shortly')
	}
	defer { slots.post() }
	mut turn_lock := app.session_turn_lock(session_id)
	turn_lock.wait()
	defer { turn_lock.post() }
	proposal := store.begin_shell_command(session_id, command_id)!
	mut shell_ctx := vcontext.background()
	result := app.run_session_shell_command(mut shell_ctx, session_id, session.directory,
		proposal, false)
	store.finish_shell_command(session_id, command_id, result)!
	return result.status
}

fn (app &App) mobile_reply_session(session_id string, raw_content string) !(string, string) {
	content := raw_content.trim_space()
	if content.len == 0 || content.len > max_mobile_reply_bytes || content.contains('\0') {
		return error('reply content must be 1 to ${max_mobile_reply_bytes} valid UTF-8 bytes')
	}
	session := app.store.get_session(session_id)!
	raw_input := ChatMessageInput{
		content: content
	}
	resolved := app.resolve_turn_preferences(session, raw_input)!
	input := resolved.input
	_ := app.model_config_for_chat_input(session_id, input)!
	operation_id, mut turn_ctx, cancel, _ := app.begin_requested_session_turn(session_id,
		'', true)!
	turn_done := turn_ctx.done()
	mut store := app.store
	store.enqueue_session_operation(session_id, operation_id, json2.encode(input)) or {
		app.mark_turn_operation_persistence_resolved(operation_id)
		app.finish_turn_operation(operation_id)
		cancel()
		return err
	}
	app.mark_turn_operation_persistence_resolved(operation_id)
	store.stamp_session_operation(session_id, operation_id, resolved.provider, resolved.model,
		input.permission_mode, resolved.target_source) or {}
	app.schedule_durable_session_operation(operation_id, cancel, turn_done, session_id,
		session, input)
	return operation_id, 'queued'
}

fn (app &App) mobile_emergency_stop_session(session_id string, target_id string) !string {
	_ := app.store.get_session(session_id)!
	mut stopped := []string{}
	mut store := app.store
	if target_id.trim_space().len > 0 {
		canonical := canonical_operation_id(target_id.trim_space()) or {
			return error('target_id must be a valid UUID')
		}
		if cancelled, _ := app.cancel_turn_operation(session_id, canonical) {
			if cancelled {
				stopped << 'operation:${canonical}'
			}
		}
		if snap, _, sub_ids := store.request_teamwork_cancellation(session_id, canonical) {
			app.cancel_teamwork_context(snap.run.id)
			for sub_id in sub_ids {
				_ = app.cancel_subagent_run(session_id, sub_id) or { SubagentRun{} }
			}
			stopped << 'teamwork:${snap.run.id}'
		}
	} else {
		ops := store.list_session_operations(session_id) or { []SessionOperation{} }
		for op in ops {
			if op.status in ['queued', 'running', 'cancelling'] {
				_, _ := app.cancel_turn_operation(session_id, op.id) or { false, '' }
				_ = store.cancel_session_operation(session_id, op.id) or { '' }
				stopped << 'operation:${op.id}'
			}
		}
		has_active, active_snap := store.get_active_teamwork_snapshot(session_id) or {
			false, TeamworkRunSnapshot{}
		}
		if has_active {
			if _, _, sub_ids := store.request_teamwork_cancellation(session_id, active_snap.run.id) {
				app.cancel_teamwork_context(active_snap.run.id)
				for sub_id in sub_ids {
					_ = app.cancel_subagent_run(session_id, sub_id) or { SubagentRun{} }
				}
				stopped << 'teamwork:${active_snap.run.id}'
			}
		}
	}
	return if stopped.len > 0 { stopped.join(', ') } else { 'no active turns or teamwork runs' }
}

fn (app &App) execute_mobile_action(action MobileEncryptedAction) !MobileEncryptedActionResult {
	mut store := app.store
	match action.action {
		'get_triage' {
			snapshot := store.collect_mobile_triage_snapshot()!
			return MobileEncryptedActionResult{
				ok:     true
				action: 'get_triage'
				triage: snapshot
			}
		}
		'approve_edit' {
			status := app.mobile_approve_workspace_edit(action.session_id, action.target_id)!
			return MobileEncryptedActionResult{
				ok:     true
				action: action.action
				status: status
			}
		}
		'reject_edit' {
			_ = store.get_session(action.session_id)!
			store.reject_workspace_edit(action.session_id, action.target_id)!
			return MobileEncryptedActionResult{
				ok:     true
				action: action.action
				status: 'rejected'
			}
		}
		'approve_shell' {
			status := app.mobile_approve_shell_command(action.session_id, action.target_id)!
			return MobileEncryptedActionResult{
				ok:     true
				action: action.action
				status: status
			}
		}
		'reject_shell' {
			_ = store.get_session(action.session_id)!
			store.reject_shell_command(action.session_id, action.target_id)!
			return MobileEncryptedActionResult{
				ok:     true
				action: action.action
				status: 'rejected'
			}
		}
		'approve_cli' {
			approval := store.decide_cli_tool_approval(action.session_id, action.target_id,
				true)!
			return MobileEncryptedActionResult{
				ok:     true
				action: action.action
				status: approval.status
			}
		}
		'reject_cli' {
			approval := store.decide_cli_tool_approval(action.session_id, action.target_id,
				false)!
			return MobileEncryptedActionResult{
				ok:     true
				action: action.action
				status: approval.status
			}
		}
		'approve_mcp' {
			_ = store.review_plugin_mcp_tool_call(action.session_id, action.target_id)!
			store.approve_plugin_mcp_tool_call(action.session_id, action.target_id)!
			return MobileEncryptedActionResult{
				ok:     true
				action: action.action
				status: 'approved'
			}
		}
		'reject_mcp' {
			store.reject_plugin_mcp_tool_call(action.session_id, action.target_id)!
			return MobileEncryptedActionResult{
				ok:     true
				action: action.action
				status: 'rejected'
			}
		}
		'reply_session' {
			op_id, status := app.mobile_reply_session(action.session_id, action.content)!
			return MobileEncryptedActionResult{
				ok:           true
				action:       action.action
				operation_id: op_id
				status:       status
			}
		}
		'stop_session', 'stop_teamwork' {
			msg := app.mobile_emergency_stop_session(action.session_id, action.target_id)!
			return MobileEncryptedActionResult{
				ok:      true
				action:  action.action
				status:  'cancelled'
				message: msg
			}
		}
		'resolve_breaker' {
			ev := store.resolve_circuit_breaker_event(action.target_id)!
			return MobileEncryptedActionResult{
				ok:     true
				action: action.action
				status: if ev.resolved { 'resolved' } else { 'open' }
			}
		}
		'approve_board_issue' {
			res := store.transition_board_issue(action.target_id, BoardIssueTransitionInput{
				to_status: 'done'
				outcome:   'done'
			})!
			return MobileEncryptedActionResult{
				ok:     true
				action: action.action
				status: res.issue.status
			}
		}
		'reject_board_issue' {
			res := store.transition_board_issue(action.target_id, BoardIssueTransitionInput{
				to_status: 'in_progress'
				outcome:   'rejected'
			})!
			return MobileEncryptedActionResult{
				ok:     true
				action: action.action
				status: res.issue.status
			}
		}
		else {
			return error('unsupported mobile action: ${action.action}')
		}
	}
}

@['/mobile'; get]
pub fn (app &App) mobile_triage_page(mut ctx Context) veb.Result {
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	ctx.res.header.set_custom('X-Content-Type-Options', 'nosniff') or {}
	ctx.res.header.set_custom('Referrer-Policy', 'no-referrer') or {}
	return ctx.html(mobile_ui_html())
}

@['/v1/mobile/pair/create'; post]
pub fn (app &App) create_mobile_pairing(mut ctx Context) veb.Result {
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	mut ttl := default_pairing_ttl_seconds
	if ctx.req.data.trim_space().len > 0 {
		input := json2.decode[MobilePairCreateInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected optional JSON with ttl_seconds')
		}
		if input.ttl_seconds > 0 {
			ttl = input.ttl_seconds
		}
	}
	mut mobile := mobile_auth_state()
	mut seed, pub_b64u := mobile.server_key_material()
	if seed.len != 32 || pub_b64u.len == 0 {
		return json_conflict_error(mut ctx, 'Mobile pairing is not active on this server; restart with `veasel serve --pair-qr`')
	}
	mut store := app.store
	nonce := store.create_pairing_nonce(ttl) or {
		return json_server_error(mut ctx, 'Unable to create pairing nonce')
	}
	host := ctx.req.header.get_custom('Host', exact: false) or { '127.0.0.1:${default_port}' }
	scheme := mobile.pairing_scheme()
	pair_url := '${scheme}://${host}/mobile#pair=${nonce.code}&spk=${pub_b64u}'
	return ctx.json(MobilePairCreateResponse{
		nonce:         nonce.nonce
		code:          nonce.code
		expires_at:    nonce.expires_at
		server_pubkey: pub_b64u
		pair_url:      pair_url
	})
}

@['/v1/mobile/pair/complete'; post]
pub fn (app &App) complete_mobile_pairing(mut ctx Context) veb.Result {
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Pairing request exceeds size limit')
	}
	mut mobile := mobile_auth_state()
	rate_key := mobile_rate_limit_key(ctx)
	now_unix := time.now().unix()
	allowed, retry_after := mobile.check_pairing_rate_limit(rate_key, now_unix)
	if !allowed {
		ctx.res.set_status(.too_many_requests)
		ctx.res.header.set_custom('Retry-After', retry_after.str()) or {}
		return ctx.json(APIError{
			error: 'Too many failed pairing attempts; retry later'
		})
	}
	input := json2.decode[MobilePairCompleteInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with code and client_pubkey')
	}
	seed, pub_b64u := mobile.server_key_material()
	if seed.len != 32 || pub_b64u.len == 0 {
		ctx.res.set_status(.service_unavailable)
		return ctx.json(APIError{
			error: 'Mobile pairing is not configured'
		})
	}
	mut store := app.store
	device, device_token := store.complete_pairing_nonce(input.code, input.client_pubkey,
		pub_b64u, input.label) or {
		locked, lock_secs := mobile.record_pairing_failure(rate_key, now_unix)
		if locked {
			ctx.res.set_status(.too_many_requests)
			ctx.res.header.set_custom('Retry-After', lock_secs.str()) or {}
			return ctx.json(APIError{
				error: 'Too many failed pairing attempts; pairing temporarily locked'
			})
		}
		ctx.res.set_status(.unauthorized)
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	mobile.clear_pairing_failures(rate_key)
	cred_json := json2.encode(MobilePairCredentials{
		device_id:    device.id
		device_token: device_token
	})
	encrypted_creds := mobile_encrypt_for_peer(seed, device.client_pubkey, device.id,
		'pair', cred_json.bytes()) or {
		return json_server_error(mut ctx, 'Unable to encrypt paired device credentials')
	}
	return ctx.json(MobilePairCompleteResponse{
		device_id:             device.id
		server_pubkey:         pub_b64u
		encrypted_credentials: encrypted_creds
	})
}

fn mobile_rate_limit_key(ctx &Context) string {
	peer := ctx.ip().trim_space()
	if peer.len > 0 {
		return peer
	}
	return 'unknown-peer'
}

@['/v1/mobile/triage'; get]
pub fn (app &App) get_mobile_triage(mut ctx Context) veb.Result {
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	if ctx.mobile_device_id.len > 0 && (ctx.query['encrypted'] or { '' }) != '1' {
		return json_request_error(mut ctx, 'encrypted=1 is required for mobile device tokens')
	}
	mut store := app.store
	snapshot := store.collect_mobile_triage_snapshot() or {
		return json_server_error(mut ctx, 'Unable to collect triage snapshot')
	}
	if ctx.mobile_device_id.len > 0 || (ctx.query['encrypted'] or { '' }) == '1' {
		device_id := if ctx.mobile_device_id.len > 0 {
			ctx.mobile_device_id
		} else {
			ctx.query['device_id'] or { '' }
		}
		if device_id.len == 0 {
			return json_request_error(mut ctx, 'device_id is required for encrypted triage')
		}
		device := store.get_active_paired_device(device_id) or {
			ctx.res.set_status(.unauthorized)
			return ctx.json(APIError{
				error: 'paired device not found or revoked'
			})
		}
		mut mobile := mobile_auth_state()
		seed, _ := mobile.server_key_material()
		env := mobile_encrypt_for_peer(seed, device.client_pubkey, device.id, 'resp',
			json2.encode(snapshot).bytes()) or {
			return json_server_error(mut ctx, 'Unable to encrypt triage snapshot')
		}
		return ctx.json(MobileEncryptedTriageResponse{
			encrypted: env
		})
	}
	return ctx.json(snapshot)
}

@['/v1/mobile/encrypted'; post]
pub fn (app &App) post_mobile_encrypted(mut ctx Context) veb.Result {
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	if ctx.req.data.len > 131_072 {
		return json_request_error(mut ctx, 'Encrypted payload exceeds limit')
	}
	env := json2.decode[MobileEncryptedEnvelope](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected valid E2E encrypted envelope')
	}
	if ctx.mobile_device_id.len > 0 && env.device_id != ctx.mobile_device_id {
		ctx.res.set_status(.forbidden)
		return ctx.json(APIError{
			error: 'envelope device_id does not match authenticated device'
		})
	}
	mut store := app.store
	device := store.get_active_paired_device(env.device_id) or {
		ctx.res.set_status(.unauthorized)
		return ctx.json(APIError{
			error: 'paired device not found or revoked'
		})
	}
	mut mobile := mobile_auth_state()
	seed, _ := mobile.server_key_material()
	if seed.len != 32 {
		ctx.res.set_status(.service_unavailable)
		return ctx.json(APIError{
			error: 'mobile E2E encryption is not active'
		})
	}
	plaintext := mobile_decrypt_from_peer(seed, device.client_pubkey, env, 'req') or {
		ctx.res.set_status(.bad_request)
		return ctx.json(APIError{
			error: 'E2E decryption or authentication tag verification failed'
		})
	}
	action := json2.decode[MobileEncryptedAction](plaintext.bytestr()) or {
		return json_request_error(mut ctx, 'Invalid decrypted action payload')
	}
	result := app.execute_mobile_action(action) or {
		MobileEncryptedActionResult{
			ok:      false
			action:  action.action
			message: err.msg()
		}
	}
	resp_env := mobile_encrypt_for_peer(seed, device.client_pubkey, device.id, 'resp',
		json2.encode(result).bytes()) or {
		return json_server_error(mut ctx, 'Unable to encrypt action response')
	}
	return ctx.json(resp_env)
}

@['/v1/mobile/devices'; get]
pub fn (app &App) list_mobile_devices(mut ctx Context) veb.Result {
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	mut store := app.store
	devices := store.list_paired_devices() or {
		return json_server_error(mut ctx, 'Unable to list paired devices')
	}
	return ctx.json(devices)
}

@['/v1/mobile/devices/:device_id/revoke'; post]
pub fn (app &App) revoke_mobile_device(mut ctx Context, device_id string) veb.Result {
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	mut store := app.store
	store.revoke_paired_device(device_id) or {
		if err.msg() == 'paired device not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(MobileDeviceRevokeResponse{
		id:      device_id
		revoked: true
	})
}

// --- Pure-V QR Code Encoder (Byte mode, ECC Level L, Versions 1..12) ---

struct QrVersionSpec {
	version       int
	size          int
	data_bytes    int
	ec_per_block  int
	g1_blocks     int
	g1_data       int
	g2_blocks     int
	g2_data       int
	rem_bits      int
	count_bits    int
	align_centers []int
}

const qr_version_specs = [
	QrVersionSpec{1, 21, 19, 7, 1, 19, 0, 0, 0, 8, []},
	QrVersionSpec{2, 25, 34, 10, 1, 34, 0, 0, 7, 8, [6, 18]},
	QrVersionSpec{3, 29, 55, 15, 1, 55, 0, 0, 7, 8, [6, 22]},
	QrVersionSpec{4, 33, 80, 20, 1, 80, 0, 0, 7, 8, [6, 26]},
	QrVersionSpec{5, 37, 108, 26, 1, 108, 0, 0, 7, 8, [6, 30]},
	QrVersionSpec{6, 41, 136, 18, 2, 68, 0, 0, 7, 8, [6, 34]},
	QrVersionSpec{7, 45, 156, 20, 2, 78, 0, 0, 0, 8, [6, 22, 38]},
	QrVersionSpec{8, 49, 194, 24, 2, 97, 0, 0, 0, 8, [6, 24, 42]},
	QrVersionSpec{9, 53, 232, 30, 2, 116, 0, 0, 0, 8, [6, 26, 46]},
	QrVersionSpec{10, 57, 274, 18, 2, 68, 2, 69, 0, 16, [6, 28, 50]},
	QrVersionSpec{11, 61, 324, 20, 4, 81, 0, 0, 0, 16, [6, 30, 54]},
	QrVersionSpec{12, 65, 370, 24, 2, 92, 2, 93, 0, 16, [6, 32, 58]},
]

fn qr_gf_mul(a u8, b u8) u8 {
	mut x := a
	mut y := b
	mut r := u8(0)
	for _ in 0 .. 8 {
		if (y & 1) != 0 {
			r ^= x
		}
		hi := (x & 0x80) != 0
		x <<= 1
		if hi {
			x ^= 0x1d
		}
		y >>= 1
	}
	return r
}

fn qr_rs_divisor(degree int) []u8 {
	mut result := []u8{len: degree, init: 0}
	result[degree - 1] = 1
	mut root := u8(1)
	for _ in 0 .. degree {
		for j in 0 .. degree {
			result[j] = qr_gf_mul(result[j], root)
			if j + 1 < degree {
				result[j] ^= result[j + 1]
			}
		}
		root = qr_gf_mul(root, 2)
	}
	return result
}

fn qr_rs_remainder(data []u8, div []u8) []u8 {
	mut result := []u8{len: div.len, init: 0}
	for b in data {
		factor := b ^ result[0]
		for j in 0 .. div.len - 1 {
			result[j] = result[j + 1]
		}
		result[div.len - 1] = 0
		for j in 0 .. div.len {
			result[j] ^= qr_gf_mul(div[j], factor)
		}
	}
	return result
}

fn qr_append_bits(mut buf []u8, start_bit_len int, val u32, width int) int {
	mut bit_len := start_bit_len
	for i := width - 1; i >= 0; i-- {
		bit := u8((val >> u32(i)) & 1)
		byte_idx := bit_len >> 3
		for buf.len <= byte_idx {
			buf << 0
		}
		if bit == 1 {
			buf[byte_idx] |= u8(1 << (7 - (bit_len & 7)))
		}
		bit_len++
	}
	return bit_len
}

fn qr_set_func_module(mut modules [][]bool, mut is_func [][]bool, x int, y int, dark bool) {
	modules[y][x] = dark
	is_func[y][x] = true
}

fn qr_draw_finder(mut modules [][]bool, mut is_func [][]bool, cx int, cy int) {
	size := modules.len
	for dy := -4; dy <= 4; dy++ {
		for dx := -4; dx <= 4; dx++ {
			xx := cx + dx
			yy := cy + dy
			if xx < 0 || xx >= size || yy < 0 || yy >= size {
				continue
			}
			adx := if dx < 0 { -dx } else { dx }
			ady := if dy < 0 { -dy } else { dy }
			dist := if adx > ady { adx } else { ady }
			qr_set_func_module(mut modules, mut is_func, xx, yy, dist != 2 && dist != 4)
		}
	}
}

fn qr_draw_alignment(mut modules [][]bool, mut is_func [][]bool, cx int, cy int) {
	for dy := -2; dy <= 2; dy++ {
		for dx := -2; dx <= 2; dx++ {
			adx := if dx < 0 { -dx } else { dx }
			ady := if dy < 0 { -dy } else { dy }
			dist := if adx > ady { adx } else { ady }
			qr_set_func_module(mut modules, mut is_func, cx + dx, cy + dy, dist != 1)
		}
	}
}

fn qr_draw_format_bits(mut modules [][]bool, mut is_func [][]bool, mask int) {
	// ECC Level L format indicator = 01
	data := (1 << 3) | mask
	mut rem := data
	for _ in 0 .. 10 {
		rem = (rem << 1) ^ (((rem >> 9) & 1) * 0x537)
	}
	bits := ((data << 10) | rem) ^ 0x5412
	size := modules.len
	for i in 0 .. 6 {
		qr_set_func_module(mut modules, mut is_func, 8, i, ((bits >> i) & 1) != 0)
	}
	qr_set_func_module(mut modules, mut is_func, 8, 7, ((bits >> 6) & 1) != 0)
	qr_set_func_module(mut modules, mut is_func, 8, 8, ((bits >> 7) & 1) != 0)
	qr_set_func_module(mut modules, mut is_func, 7, 8, ((bits >> 8) & 1) != 0)
	for i in 9 .. 15 {
		qr_set_func_module(mut modules, mut is_func, 14 - i, 8, ((bits >> i) & 1) != 0)
	}
	for i in 0 .. 8 {
		qr_set_func_module(mut modules, mut is_func, size - 1 - i, 8, ((bits >> i) & 1) != 0)
	}
	for i in 8 .. 15 {
		qr_set_func_module(mut modules, mut is_func, 8, size - 15 + i, ((bits >> i) & 1) != 0)
	}
	qr_set_func_module(mut modules, mut is_func, 8, size - 8, true)
}

fn qr_draw_version_bits(mut modules [][]bool, mut is_func [][]bool, version int) {
	if version < 7 {
		return
	}
	mut rem := version
	for _ in 0 .. 12 {
		rem = (rem << 1) ^ (((rem >> 11) & 1) * 0x1f25)
	}
	bits := (version << 12) | rem
	size := modules.len
	for i in 0 .. 18 {
		bit := ((bits >> i) & 1) != 0
		a := size - 11 + (i % 3)
		b := i / 3
		qr_set_func_module(mut modules, mut is_func, a, b, bit)
		qr_set_func_module(mut modules, mut is_func, b, a, bit)
	}
}

fn qr_encode_matrix(payload string) ![][]bool {
	bytes := payload.bytes()
	mut chosen := QrVersionSpec{}
	mut found := false
	for spec in qr_version_specs {
		header_bits := 4 + spec.count_bits
		needed_bits := header_bits + bytes.len * 8
		if needed_bits <= spec.data_bytes * 8 {
			chosen = spec
			found = true
			break
		}
	}
	if !found {
		return error('QR payload too long (${bytes.len} bytes)')
	}
	mut data := []u8{cap: chosen.data_bytes}
	mut bit_len := 0
	bit_len = qr_append_bits(mut data, bit_len, 0b0100, 4)
	bit_len = qr_append_bits(mut data, bit_len, u32(bytes.len), chosen.count_bits)
	for b in bytes {
		bit_len = qr_append_bits(mut data, bit_len, u32(b), 8)
	}
	cap_bits := chosen.data_bytes * 8
	term := if cap_bits - bit_len < 4 { cap_bits - bit_len } else { 4 }
	if term > 0 {
		bit_len = qr_append_bits(mut data, bit_len, 0, term)
	}
	if bit_len % 8 != 0 {
		bit_len = qr_append_bits(mut data, bit_len, 0, 8 - (bit_len % 8))
	}
	mut pad_toggle := false
	for data.len < chosen.data_bytes {
		data << if pad_toggle { u8(0x11) } else { u8(0xec) }
		pad_toggle = !pad_toggle
	}

	rs_div := qr_rs_divisor(chosen.ec_per_block)
	mut data_blocks := [][]u8{}
	mut ec_blocks := [][]u8{}
	mut offset := 0
	for _ in 0 .. chosen.g1_blocks {
		blk := data[offset..offset + chosen.g1_data].clone()
		offset += chosen.g1_data
		data_blocks << blk
		ec_blocks << qr_rs_remainder(blk, rs_div)
	}
	for _ in 0 .. chosen.g2_blocks {
		blk := data[offset..offset + chosen.g2_data].clone()
		offset += chosen.g2_data
		data_blocks << blk
		ec_blocks << qr_rs_remainder(blk, rs_div)
	}

	mut codewords := []u8{}
	max_data_len := if chosen.g2_blocks > 0 { chosen.g2_data } else { chosen.g1_data }
	for i in 0 .. max_data_len {
		for blk in data_blocks {
			if i < blk.len {
				codewords << blk[i]
			}
		}
	}
	for i in 0 .. chosen.ec_per_block {
		for ec in ec_blocks {
			codewords << ec[i]
		}
	}

	size := chosen.size
	mut modules := [][]bool{len: size, init: []bool{len: size, init: false}}
	mut is_func := [][]bool{len: size, init: []bool{len: size, init: false}}
	for i in 0 .. size {
		qr_set_func_module(mut modules, mut is_func, 6, i, i % 2 == 0)
		qr_set_func_module(mut modules, mut is_func, i, 6, i % 2 == 0)
	}
	qr_draw_finder(mut modules, mut is_func, 3, 3)
	qr_draw_finder(mut modules, mut is_func, size - 4, 3)
	qr_draw_finder(mut modules, mut is_func, 3, size - 4)
	for i, cy in chosen.align_centers {
		for j, cx in chosen.align_centers {
			if (i == 0 && j == 0) || (i == 0 && j == chosen.align_centers.len - 1)
				|| (i == chosen.align_centers.len - 1 && j == 0) {
				continue
			}
			qr_draw_alignment(mut modules, mut is_func, cx, cy)
		}
	}
	qr_draw_format_bits(mut modules, mut is_func, 0)
	qr_draw_version_bits(mut modules, mut is_func, chosen.version)

	// Place codewords
	mut idx := 0
	total_bits := codewords.len * 8
	mut right := size - 1
	for right >= 1 {
		if right == 6 {
			right--
		}
		for vert in 0 .. size {
			for j in 0 .. 2 {
				x := right - j
				upward := ((right + 1) & 2) == 0
				y := if upward { size - 1 - vert } else { vert }
				if !is_func[y][x] && idx < total_bits {
					bit := ((codewords[idx >> 3] >> (7 - (idx & 7))) & 1) != 0
					modules[y][x] = bit
					idx++
				}
			}
		}
		right -= 2
	}
	// Apply mask 0 (i + j) % 2 == 0 and format bits for mask 0
	for y in 0 .. size {
		for x in 0 .. size {
			if !is_func[y][x] && ((x + y) % 2 == 0) {
				modules[y][x] = !modules[y][x]
			}
		}
	}
	qr_draw_format_bits(mut modules, mut is_func, 0)
	return modules
}

fn render_qr_terminal(payload string) !string {
	matrix := qr_encode_matrix(payload)!
	size := matrix.len
	quiet := 2
	total := size + quiet * 2
	is_dark := fn [matrix, size, quiet] (x int, y int) bool {
		mx := x - quiet
		my := y - quiet
		if mx < 0 || my < 0 || mx >= size || my >= size {
			return false
		}
		return matrix[my][mx]
	}
	mut lines := []string{}
	for y := 0; y < total; y += 2 {
		mut line := ''
		for x in 0 .. total {
			top := is_dark(x, y)
			bot := if y + 1 < total { is_dark(x, y + 1) } else { false }
			if top && bot {
				line += '█'
			} else if top && !bot {
				line += '▀'
			} else if !top && bot {
				line += '▄'
			} else {
				line += ' '
			}
		}
		lines << line
	}
	return lines.join('\n')
}
