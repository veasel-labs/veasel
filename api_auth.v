module main

import crypto.ecdsa
import crypto.hmac
import crypto.rand
import crypto.sha256
import crypto.subtle
import encoding.base64
import json2
import net.http
import net.urllib
import os
import strconv
import sync
import time
import veb

// Caller authentication for the loopback API. Design, alternatives, and
// limits: docs/security/backend-caller-auth.md.

const api_token_file_name = 'api-token'
const api_token_env = 'VEASEL_API_TOKEN'
const api_token_hex_len = 64
const api_token_env_min_len = 32
const api_token_env_max_len = 512
const api_token_stale_temp_seconds = 60
const mobile_pairing_max_failures = 5
const mobile_pairing_window_seconds = i64(60)
const mobile_pairing_lockout_seconds = i64(60)
const mobile_pairing_rate_limit_max_buckets = 256

// Process-wide verifier. veb builds a fresh Context per request with no
// access to the App, so the digest lives behind this pointer instead.
// Only a SHA-256 digest of the token is kept in memory.
@[heap]
struct APIAuthState {
mut:
	mu          sync.RwMutex
	digest      []u8
	ready       bool
	token_path  string
	env_managed bool
}

const api_auth = &APIAuthState{}

fn token_digest(token string) []u8 {
	return sha256.sum256(token.bytes())
}

fn (mut s APIAuthState) configure(token string, token_path string, env_managed bool) {
	s.mu.lock()
	s.digest = token_digest(token)
	s.ready = true
	s.token_path = token_path
	s.env_managed = env_managed
	s.mu.unlock()
}

fn (mut s APIAuthState) reset() {
	s.mu.lock()
	s.digest = []u8{}
	s.ready = false
	s.token_path = ''
	s.env_managed = false
	s.mu.unlock()
}

// Fails closed: an unconfigured verifier accepts nothing. The candidate is
// hashed first so the comparison is constant-time and length-independent.
fn (mut s APIAuthState) verify(candidate string) bool {
	if candidate.len == 0 || candidate.len > api_token_env_max_len {
		return false
	}
	candidate_digest := token_digest(candidate)
	s.mu.rlock()
	defer {
		s.mu.runlock()
	}
	if !s.ready {
		return false
	}
	return subtle.constant_time_compare(s.digest, candidate_digest) == 1
}

fn api_auth_state() &APIAuthState {
	return unsafe { api_auth }
}

fn generate_api_token() !string {
	bytes := rand.bytes(32)!
	return bytes.hex()
}

fn is_valid_generated_token(token string) bool {
	if token.len != api_token_hex_len {
		return false
	}
	for c in token {
		if !((c >= `0` && c <= `9`) || (c >= `a` && c <= `f`)) {
			return false
		}
	}
	return true
}

// Operator-supplied tokens must be long enough to resist guessing and safe
// to place in an HTTP header.
fn is_valid_env_token(token string) bool {
	if token.len < api_token_env_min_len || token.len > api_token_env_max_len {
		return false
	}
	for c in token {
		if c <= ` ` || c >= 127 {
			return false
		}
	}
	return true
}

fn api_token_path(data_dir string) string {
	return os.join_path(data_dir, api_token_file_name)
}

fn remove_stale_token_temporaries(data_dir string, max_age_seconds int) {
	entries := os.ls(data_dir) or { return }
	now := time.now().unix()
	for entry in entries {
		if !entry.starts_with('${api_token_file_name}.tmp-') {
			continue
		}
		path := os.join_path(data_dir, entry)
		st := os.lstat(path) or { continue }
		if now - i64(st.mtime) > max_age_seconds {
			os.rm(path) or {}
		}
	}
}

// Writes `token` to a unique 0600 temporary file and returns its path.
fn write_token_temporary(data_dir string, token string) !string {
	suffix := rand.bytes(6)!.hex()
	tmp := os.join_path(data_dir, '${api_token_file_name}.tmp-${os.getpid()}-${suffix}')
	create_private_file_exclusive(tmp, token + '\n')!
	return tmp
}

fn read_token_file(path string) !string {
	verify_private_file(path)!
	token := os.read_file(path)!.trim_space()
	if !is_valid_generated_token(token) {
		return error('${path} does not contain a valid token')
	}
	return token
}

// Returns the token stored in the data directory, creating it atomically on
// first use. Creation writes a complete 0600 temporary file and links it
// into place, so a crash can never leave a partial token and two
// concurrently starting servers converge on one value.
fn load_or_create_api_token(data_dir string) !string {
	ensure_private_directory(data_dir)!
	remove_stale_token_temporaries(data_dir, api_token_stale_temp_seconds)
	path := api_token_path(data_dir)
	for _ in 0 .. 5 {
		if os.exists(path) || os.is_link(path) {
			return read_token_file(path) or {
				// Wrong permissions or a foreign owner is never repaired
				// silently: fail closed and tell the operator.
				if os.is_link(path) || !os.exists(path) {
					return err
				}
				verify_private_file(path)!
				// Secure but malformed (hand-edited or truncated by a
				// full disk): replace it atomically.
				return replace_api_token(data_dir)
			}
		}
		token := generate_api_token()!
		tmp := write_token_temporary(data_dir, token)!
		os.link(tmp, path) or {
			os.rm(tmp) or {}
			if os.exists(path) {
				continue
			}
			$if windows {
				// NTFS hard links can be unavailable on some volumes.
				write_token_via_rename(data_dir, token) or { return err }
				return token
			}
			return error('unable to install ${path}: ${err}')
		}
		os.rm(tmp) or {}
		return token
	}
	return error('unable to create ${path}')
}

fn write_token_via_rename(data_dir string, token string) ! {
	tmp := write_token_temporary(data_dir, token)!
	// On failure the temp file is removed and the OLD token stays valid.
	replace_file_atomic(tmp, api_token_path(data_dir)) or {
		os.rm(tmp) or {}
		return err
	}
}

// Atomically replaces the token file with a fresh token (POSIX rename
// overwrites in one step, so readers see the old or the new value, never a
// partial one).
fn replace_api_token(data_dir string) !string {
	ensure_private_directory(data_dir)!
	token := generate_api_token()!
	write_token_via_rename(data_dir, token)!
	return token
}

// Configures the process-wide verifier. VEASEL_API_TOKEN wins and is never
// written to disk; otherwise the data-directory file is used (and created).
fn init_api_auth(data_dir string) ! {
	mut state := api_auth_state()
	if env_token := os.getenv_opt(api_token_env) {
		if env_token.len > 0 {
			if !is_valid_env_token(env_token) {
				return error('${api_token_env} must be ${api_token_env_min_len}-${api_token_env_max_len} printable ASCII characters without spaces')
			}
			state.configure(env_token, '', true)
			return
		}
	}
	token := load_or_create_api_token(data_dir)!
	state.configure(token, api_token_path(data_dir), false)
}

// Rotates the token file and the live verifier together. Clients holding
// the previous value are rejected from this point on.
fn rotate_api_token() ! {
	mut state := api_auth_state()
	state.mu.rlock()
	managed := state.env_managed
	path := state.token_path
	state.mu.runlock()
	if managed || path.len == 0 {
		return error('the token is managed by ${api_token_env}; change that variable and restart the server')
	}
	data_dir := os.dir(path)
	token := replace_api_token(data_dir)!
	state.configure(token, path, false)
}

// Client-side discovery: VEASEL_API_TOKEN first, then the data-directory
// file (which must pass the same permission checks the server enforces).
fn discover_api_token(data_dir string) ?string {
	if env_token := os.getenv_opt(api_token_env) {
		if env_token.len > 0 {
			return env_token
		}
	}
	token := read_token_file(api_token_path(data_dir)) or { return none }
	return token
}

fn api_auth_header(data_dir string) ?string {
	token := discover_api_token(data_dir) or { return none }
	return 'Bearer ${token}'
}

// Extracts the bearer credential. Exactly one Authorization header with the
// `Bearer` scheme is accepted; query-string or cookie credentials are
// deliberately ignored (they leak into logs, history, and Referer).
fn bearer_token_from_request(header http.Header) string {
	values := header.values(.authorization)
	if values.len != 1 {
		return ''
	}
	value := values[0]
	if value.len <= 7 || value[..7].to_lower() != 'bearer ' {
		return ''
	}
	return value[7..]
}

fn request_path(raw_url string) string {
	return raw_url.all_before('?').all_before('#')
}

// Only a bare GET of the exact health path is liveness-exempt. Any other
// spelling (trailing slash, case, encoding, absolute-form, other methods)
// falls through to authentication.
fn is_unauthenticated_liveness_request(method http.Method, raw_url string) bool {
	return method == .get && request_path(raw_url) == '/v1/health'
}

fn reject_unauthenticated(mut ctx Context) {
	ctx.res.set_status(.unauthorized)
	ctx.res.header.set_custom('WWW-Authenticate', 'Bearer realm="veasel"') or {}
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	ctx.json(APIError{
		error: 'authentication required: send "Authorization: Bearer <token>". The token is the contents of the api-token file in the Veasel data directory (\$VEASEL_DATA_DIR, default ~/.local/share/veasel) or the ${api_token_env} environment variable.'
	})
}

@['/v1/auth/rotate'; post]
pub fn (app &App) rotate_auth_token(mut ctx Context) veb.Result {
	rotate_api_token() or {
		ctx.res.set_status(.conflict)
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	return ctx.json(AuthRotation{
		rotated: true
	})
}

struct AuthRotation {
pub:
	rotated bool
}

struct MobilePairingRateEntry {
mut:
	failures     int
	window_start i64
	locked_until i64
}

// Process-wide mobile pairing & device authentication state, parallel to
// APIAuthState so veb's per-request Context.before_request() can enforce
// strict loopback defaults when --pair-qr is absent and opt-in Host/Origin +
// device-token verification when pairing mode is active.
@[heap]
struct MobileAuthState {
mut:
	mu               sync.RwMutex
	pairing_enabled  bool
	scheme           string = 'http'
	allowed_hosts    []string
	allowed_origins  []string
	store            &Store = unsafe { nil }
	server_priv_seed []u8
	server_pub_b64u  string
	rate_entries     map[string]MobilePairingRateEntry
}

const mobile_auth = &MobileAuthState{}

fn mobile_auth_state() &MobileAuthState {
	return unsafe { mobile_auth }
}

fn (mut m MobileAuthState) configure_pairing(bind_ip string, port int, scheme string, store &Store,
	priv_seed []u8, pub_b64u string) {
	mut hosts := []string{}
	mut origins := []string{}
	norm_ip := bind_ip.trim_space().to_lower()
	eff_scheme := if scheme == 'https' { 'https' } else { 'http' }
	if norm_ip.len > 0 && norm_ip != '0.0.0.0' && norm_ip != '::' {
		host_base := if norm_ip.contains(':') && !norm_ip.starts_with('[') {
			'[${norm_ip}]'
		} else {
			norm_ip
		}
		hosts << host_base
		if port > 0 {
			hosts << '${host_base}:${port}'
		}
		origins << '${eff_scheme}://${host_base}'
		if port > 0 {
			origins << '${eff_scheme}://${host_base}:${port}'
		}
	}
	m.mu.lock()
	m.pairing_enabled = true
	m.scheme = eff_scheme
	m.allowed_hosts = hosts
	m.allowed_origins = origins
	m.store = unsafe { store }
	m.server_priv_seed = priv_seed.clone()
	m.server_pub_b64u = pub_b64u
	m.mu.unlock()
}

fn (mut m MobileAuthState) reset() {
	m.mu.lock()
	m.pairing_enabled = false
	m.scheme = 'http'
	m.allowed_hosts = []string{}
	m.allowed_origins = []string{}
	m.store = unsafe { nil }
	for i in 0 .. m.server_priv_seed.len {
		m.server_priv_seed[i] = 0
	}
	m.server_priv_seed = []u8{}
	m.server_pub_b64u = ''
	m.rate_entries = map[string]MobilePairingRateEntry{}
	m.mu.unlock()
}

fn (mut m MobileAuthState) is_pairing_enabled() bool {
	m.mu.rlock()
	enabled := m.pairing_enabled
	m.mu.runlock()
	return enabled
}

fn (mut m MobileAuthState) pairing_scheme() string {
	m.mu.rlock()
	scheme := m.scheme
	m.mu.runlock()
	return if scheme == 'https' { 'https' } else { 'http' }
}

fn (mut m MobileAuthState) server_key_material() ([]u8, string) {
	m.mu.rlock()
	seed := m.server_priv_seed.clone()
	pub_b64u := m.server_pub_b64u
	m.mu.runlock()
	return seed, pub_b64u
}

fn (mut m MobileAuthState) is_allowed_host(host string) bool {
	if is_loopback_host(host) {
		return true
	}
	lower := host.trim_space().to_lower()
	if lower.len == 0 {
		return false
	}
	m.mu.rlock()
	enabled := m.pairing_enabled
	allowed := lower in m.allowed_hosts
	m.mu.runlock()
	return enabled && allowed
}

fn (mut m MobileAuthState) is_allowed_origin(origin string) bool {
	if is_loopback_origin(origin) {
		return true
	}
	lower := origin.trim_space().to_lower()
	if lower.len == 0 {
		return false
	}
	m.mu.rlock()
	enabled := m.pairing_enabled
	allowed := lower in m.allowed_origins
	m.mu.runlock()
	return enabled && allowed
}

fn (mut m MobileAuthState) is_pairing_exempt_request(method http.Method, raw_url string) bool {
	m.mu.rlock()
	enabled := m.pairing_enabled
	m.mu.runlock()
	if !enabled {
		return false
	}
	path := request_path(raw_url)
	return (method == .get
		&& path in ['/mobile', '/mobile/manifest.webmanifest', '/mobile/sw.js'])
		|| (method == .post && path == '/v1/mobile/pair/complete')
}

fn (mut m MobileAuthState) verify_device_token(candidate string) (bool, string) {
	if candidate.len == 0 || candidate.len > api_token_env_max_len {
		return false, ''
	}
	m.mu.rlock()
	enabled := m.pairing_enabled
	mut store := m.store
	m.mu.runlock()
	if !enabled || store == unsafe { nil } {
		return false, ''
	}
	return store.verify_paired_device_token(candidate)
}

fn is_mobile_device_allowed_route(method http.Method, raw_url string) bool {
	path := request_path(raw_url)
	if method == .get
		&& path in ['/mobile', '/mobile/manifest.webmanifest', '/mobile/sw.js', '/v1/health'] {
		return true
	}
	if path == '/v1/mobile/triage' || path == '/v1/mobile/encrypted' || path == '/v1/mobile/devices' {
		return true
	}
	if path.starts_with('/v1/mobile/devices/') && path.ends_with('/revoke') {
		return true
	}
	return false
}

fn (mut m MobileAuthState) check_pairing_rate_limit(key string, now_unix i64) (bool, i64) {
	m.mu.lock()
	defer {
		m.mu.unlock()
	}
	if entry := m.rate_entries[key] {
		if entry.locked_until > now_unix {
			return false, entry.locked_until - now_unix
		}
	}
	return true, 0
}

fn (mut m MobileAuthState) record_pairing_failure(key string, now_unix i64) (bool, i64) {
	m.mu.lock()
	defer {
		m.mu.unlock()
	}
	if key !in m.rate_entries && m.rate_entries.len >= mobile_pairing_rate_limit_max_buckets {
		mut expired := []string{}
		for k, v in m.rate_entries {
			if now_unix - v.window_start > mobile_pairing_window_seconds && v.locked_until <= now_unix {
				expired << k
			}
		}
		for k in expired {
			m.rate_entries.delete(k)
		}
		if m.rate_entries.len >= mobile_pairing_rate_limit_max_buckets {
			mut unlocked_victim := ''
			mut unlocked_oldest := i64(0)
			mut locked_victim := ''
			mut locked_earliest := i64(0)
			for k, v in m.rate_entries {
				if v.locked_until <= now_unix {
					if unlocked_victim.len == 0 || v.window_start < unlocked_oldest {
						unlocked_victim = k
						unlocked_oldest = v.window_start
					}
				} else if locked_victim.len == 0 || v.locked_until < locked_earliest {
					locked_victim = k
					locked_earliest = v.locked_until
				}
			}
			if unlocked_victim.len > 0 {
				m.rate_entries.delete(unlocked_victim)
			} else if locked_victim.len > 0 {
				m.rate_entries.delete(locked_victim)
			}
		}
	}
	mut entry := m.rate_entries[key] or {
		MobilePairingRateEntry{
			failures:     0
			window_start: now_unix
			locked_until: 0
		}
	}
	if now_unix - entry.window_start >= mobile_pairing_window_seconds && entry.locked_until <= now_unix {
		entry.failures = 0
		entry.window_start = now_unix
		entry.locked_until = 0
	}
	entry.failures++
	if entry.failures >= mobile_pairing_max_failures {
		entry.locked_until = now_unix + mobile_pairing_lockout_seconds
		m.rate_entries[key] = entry
		return true, mobile_pairing_lockout_seconds
	}
	m.rate_entries[key] = entry
	return false, 0
}

fn (mut m MobileAuthState) clear_pairing_failures(key string) {
	m.mu.lock()
	m.rate_entries.delete(key)
	m.mu.unlock()
}

const worker_token_env = 'VEASEL_WORKER_TOKEN'
const worker_token_prefix = 'vwk_'
const default_worker_token_ttl_seconds = 900
const max_worker_tokens_retained = 1024

pub struct WorkerTokenClaims {
pub:
	token_id            string
	session_id          string
	parent_session_id   string
	teamwork_run_id     string
	worker_id           string
	allowed_mcp_servers []string
	expires_at          i64
}

struct StoredWorkerToken {
	digest []u8
	claims WorkerTokenClaims
mut:
	revoked bool
}

// Process-wide verifier for short-lived, worker-scoped VEASEL_WORKER_TOKEN
// credentials. Enforces bounded lifetimes, constant-time digest checks,
// explicit server allowlists, and least-privilege HTTP endpoint ACLs.
@[heap]
struct WorkerAuthState {
mut:
	mu     sync.RwMutex
	tokens map[string]StoredWorkerToken
}

const worker_auth = &WorkerAuthState{}

fn worker_auth_state() &WorkerAuthState {
	return unsafe { worker_auth }
}

fn (mut w WorkerAuthState) reset() {
	w.mu.lock()
	w.tokens = map[string]StoredWorkerToken{}
	w.mu.unlock()
}

fn (mut w WorkerAuthState) mint(session_id string, parent_session_id string, teamwork_run_id string,
	worker_id string, allowed_mcp_servers []string, ttl_seconds int) !(string, WorkerTokenClaims) {
	return w.mint_at(session_id, parent_session_id, teamwork_run_id, worker_id,
		allowed_mcp_servers, ttl_seconds, time.now().unix())
}

fn (mut w WorkerAuthState) mint_at(session_id string, parent_session_id string,
	teamwork_run_id string, worker_id string, allowed_mcp_servers []string, ttl_seconds int,
	now_unix i64) !(string, WorkerTokenClaims) {
	if worker_id.trim_space().len == 0 {
		return error('worker_id is required to mint worker token')
	}
	raw_secret := rand.bytes(32)!
	token := '${worker_token_prefix}${raw_secret.hex()}'
	token_id := rand.bytes(16)!.hex()
	ttl := if ttl_seconds > 0 && ttl_seconds <= 86_400 {
		ttl_seconds
	} else {
		default_worker_token_ttl_seconds
	}
	mut clean_servers := []string{cap: allowed_mcp_servers.len}
	for s in allowed_mcp_servers {
		trimmed := s.trim_space()
		if trimmed.len > 0 && trimmed !in clean_servers {
			clean_servers << trimmed
		}
	}
	claims := WorkerTokenClaims{
		token_id:            token_id
		session_id:          session_id.trim_space()
		parent_session_id:   parent_session_id.trim_space()
		teamwork_run_id:     teamwork_run_id.trim_space()
		worker_id:           worker_id.trim_space()
		allowed_mcp_servers: clean_servers
		expires_at:          now_unix + ttl
	}
	digest := token_digest(token)
	w.mu.lock()
	if w.tokens.len >= max_worker_tokens_retained {
		mut stale := []string{}
		for k, v in w.tokens {
			if v.revoked || v.claims.expires_at <= now_unix {
				stale << k
			}
		}
		for k in stale {
			w.tokens.delete(k)
		}
		if w.tokens.len >= max_worker_tokens_retained {
			w.tokens.clear()
		}
	}
	w.tokens[token_id] = StoredWorkerToken{
		digest: digest
		claims: claims
	}
	w.mu.unlock()
	return token, claims
}

fn (mut w WorkerAuthState) verify(candidate string) (bool, WorkerTokenClaims) {
	return w.verify_at(candidate, time.now().unix())
}

fn (mut w WorkerAuthState) verify_at(candidate string, now_unix i64) (bool, WorkerTokenClaims) {
	if !candidate.starts_with(worker_token_prefix) || candidate.len > api_token_env_max_len {
		return false, WorkerTokenClaims{}
	}
	candidate_digest := token_digest(candidate)
	w.mu.rlock()
	defer {
		w.mu.runlock()
	}
	mut matched := false
	mut matched_entry := StoredWorkerToken{}
	for _, entry in w.tokens {
		if subtle.constant_time_compare(entry.digest, candidate_digest) == 1 {
			matched = true
			matched_entry = entry
		}
	}
	if !matched || matched_entry.revoked || matched_entry.claims.expires_at <= now_unix {
		return false, WorkerTokenClaims{}
	}
	return true, matched_entry.claims
}

fn (mut w WorkerAuthState) revoke(token_id string) {
	if token_id.len == 0 {
		return
	}
	w.mu.lock()
	if mut entry := w.tokens[token_id] {
		entry.revoked = true
		w.tokens[token_id] = entry
	}
	w.mu.unlock()
}

fn (mut w WorkerAuthState) revoke_for_session(session_id string) {
	if session_id.len == 0 {
		return
	}
	w.mu.lock()
	for id, mut entry in w.tokens {
		if entry.claims.session_id == session_id {
			entry.revoked = true
			w.tokens[id] = entry
		}
	}
	w.mu.unlock()
}

fn (mut w WorkerAuthState) verify_server_access(candidate string, server_key string) !WorkerTokenClaims {
	ok, claims := w.verify(candidate)
	if !ok {
		return error('worker token is invalid, expired, or revoked')
	}
	norm_key := server_key.trim_space()
	if norm_key.len == 0 || norm_key !in claims.allowed_mcp_servers {
		return error("worker MCP access denied: server '${norm_key}' is not in parent's approved MCP allowlist")
	}
	return claims
}

fn is_worker_token_allowed_route(method http.Method, raw_url string, claims WorkerTokenClaims) bool {
	path := request_path(raw_url)
	if method == .get && path == '/v1/health' {
		return true
	}
	if path == '/v1/tasks' && method == .get {
		return true
	}
	if method == .get && path in ['/v1/tasks/ready', '/v1/tasks/graph'] {
		return true
	}
	if method == .post && path.starts_with('/v1/tasks/') {
		rest := path['/v1/tasks/'.len..]
		slash := rest.index('/') or { return false }
		task_id := rest[..slash]
		action := rest[slash + 1..]
		if task_id.len > 0 && action in ['claim', 'heartbeat', 'block', 'done'] {
			return true
		}
		return false
	}
	if path == '/v1/locks/symbols' && method in [.get, .post, .delete] {
		return true
	}
	if path.starts_with('/v1/sessions/') && claims.session_id.len > 0 {
		rest := path['/v1/sessions/'.len..]
		slash := rest.index('/') or { return false }
		sid := rest[..slash]
		sub := rest[slash + 1..]
		if sid != claims.session_id {
			return false
		}
		if sub == 'workspace/edits' && method in [.get, .post] {
			return true
		}
		if sub == 'workspace/files' && method == .get {
			return true
		}
		if sub in ['workspace/read', 'workspace/search'] && method == .post {
			return true
		}
		return false
	}
	return false
}

// --- Self-Hosted Enterprise Auth, Session Cookies, Trusted Proxy CIDR & Native OIDC ---

const enterprise_session_cookie_name = 'veasel_session'
const enterprise_session_ttl_seconds = i64(86_400)
const enterprise_session_secret_file = 'session-secret'

pub struct EnterpriseAuthConfig {
pub:
	self_hosted         bool
	scheme              string
	allowed_hosts       []string
	allowed_origins     []string
	public_url          string
	web_dir             string
	trusted_proxies     []string
	auto_provision_role string
	oidc_issuer         string
	oidc_client_id      string
	oidc_hs256_secret   string
	oidc_es256_pubkey   string
	data_dir            string
	store               &Store = unsafe { nil }
}

pub struct EnterpriseSessionClaims {
pub:
	actor_id          string @[json: 'actor_id']
	org_id            string @[json: 'org_id']
	user_id           string @[json: 'user_id']
	org_role          string @[json: 'org_role']
	is_instance_admin bool   @[json: 'is_instance_admin']
	auth_kind         string @[json: 'auth_kind']
	exp               i64
}

pub struct OidcClaims {
pub:
	sub   string
	email string
	name  string
	iss   string
}

@[heap]
struct EnterpriseAuthState {
mut:
	mu                  sync.RwMutex
	self_hosted         bool
	scheme              string = 'http'
	allowed_hosts       []string
	allowed_origins     []string
	public_url          string
	web_dir             string
	trusted_proxies     []string
	auto_provision_role string = 'member'
	oidc_issuer         string
	oidc_client_id      string
	oidc_hs256_secret   string
	oidc_es256_pubkey   string
	session_secret      []u8
	store               &Store = unsafe { nil }
}

const enterprise_auth = &EnterpriseAuthState{}

fn enterprise_auth_state() &EnterpriseAuthState {
	return unsafe { enterprise_auth }
}

fn load_or_create_session_secret(data_dir string) []u8 {
	if env_sec := os.getenv_opt('VEASEL_SESSION_SECRET') {
		if env_sec.trim_space().len > 0 {
			return sha256.sum256(env_sec.trim_space().bytes())
		}
	}
	if data_dir.len > 0 && data_dir != ':memory:' {
		ensure_private_directory(data_dir) or {}
		path := os.join_path(data_dir, enterprise_session_secret_file)
		if os.exists(path) && !os.is_link(path) {
			mut private_ok := true
			verify_private_file(path) or { private_ok = false }
			if private_ok {
				raw := os.read_file(path) or { '' }
				if decoded := hex_to_bytes(raw.trim_space()) {
					if decoded.len == 32 {
						return decoded
					}
				}
			}
		}
		if generated := rand.bytes(32) {
			write_private_file_atomic(path, generated.hex() + '\n') or {}
			return generated
		}
	}
	return rand.bytes(32) or { sha256.sum256('veasel-ephemeral-${os.getpid()}-${time.ticks()}'.bytes()) }
}

fn normalize_host_entry(raw string) string {
	return raw.trim_space().to_lower()
}

fn normalize_origin_entry(raw string) string {
	return raw.trim_space().trim_right('/').to_lower()
}

fn extract_host_without_port(host string) string {
	lower := host.trim_space().to_lower()
	if lower.starts_with('[') {
		if end_bracket := lower.index(']') {
			return lower[1..end_bracket]
		}
		return lower
	}
	if lower.count(':') == 1 {
		return lower.all_before(':')
	}
	return lower
}

fn (mut e EnterpriseAuthState) configure(cfg EnterpriseAuthConfig) {
	mut hosts := []string{}
	mut origins := []string{}
	mut eff_scheme := if cfg.scheme == 'https' { 'https' } else { 'http' }
	for h in cfg.allowed_hosts {
		norm := normalize_host_entry(h)
		if norm.len > 0 && norm !in hosts {
			hosts << norm
		}
	}
	for o in cfg.allowed_origins {
		norm := normalize_origin_entry(o)
		if norm.len > 0 && norm !in origins {
			origins << norm
		}
	}
	pub_url := cfg.public_url.trim_space().trim_right('/')
	if pub_url.len > 0 {
		if parsed := urllib.parse(pub_url) {
			if parsed.scheme in ['http', 'https'] && parsed.host.len > 0 {
				if parsed.scheme == 'https' {
					eff_scheme = 'https'
				}
				h_lower := parsed.host.to_lower()
				if h_lower !in hosts {
					hosts << h_lower
				}
				bare := extract_host_without_port(h_lower)
				if bare.len > 0 && bare !in hosts {
					hosts << bare
				}
				origin := '${parsed.scheme}://${h_lower}'
				if origin !in origins {
					origins << origin
				}
			}
		}
	}
	mut clean_web_dir := cfg.web_dir.trim_space()
	if clean_web_dir.len > 0 && os.is_dir(clean_web_dir) && !os.is_link(clean_web_dir) {
		clean_web_dir = os.real_path(clean_web_dir)
	}
	mut proxies := []string{}
	for p in cfg.trusted_proxies {
		trimmed := p.trim_space()
		if trimmed.len > 0 && trimmed !in proxies {
			proxies << trimmed
		}
	}
	prov_role := if cfg.auto_provision_role.trim_space().to_lower() == 'viewer' {
		'viewer'
	} else {
		'member'
	}
	secret := load_or_create_session_secret(cfg.data_dir)
	e.mu.lock()
	e.self_hosted = cfg.self_hosted
	e.scheme = eff_scheme
	e.allowed_hosts = hosts
	e.allowed_origins = origins
	e.public_url = pub_url
	e.web_dir = clean_web_dir
	e.trusted_proxies = proxies
	e.auto_provision_role = prov_role
	e.oidc_issuer = cfg.oidc_issuer.trim_space()
	e.oidc_client_id = cfg.oidc_client_id.trim_space()
	e.oidc_hs256_secret = cfg.oidc_hs256_secret
	e.oidc_es256_pubkey = cfg.oidc_es256_pubkey.trim_space()
	e.session_secret = secret
	e.store = unsafe { cfg.store }
	e.mu.unlock()
}

fn (mut e EnterpriseAuthState) reset() {
	e.mu.lock()
	e.self_hosted = false
	e.scheme = 'http'
	e.allowed_hosts = []string{}
	e.allowed_origins = []string{}
	e.public_url = ''
	e.web_dir = ''
	e.trusted_proxies = []string{}
	e.auto_provision_role = 'member'
	e.oidc_issuer = ''
	e.oidc_client_id = ''
	e.oidc_hs256_secret = ''
	e.oidc_es256_pubkey = ''
	for i in 0 .. e.session_secret.len {
		e.session_secret[i] = 0
	}
	e.session_secret = []u8{}
	e.store = unsafe { nil }
	e.mu.unlock()
}

fn (mut e EnterpriseAuthState) is_self_hosted() bool {
	e.mu.rlock()
	val := e.self_hosted
	e.mu.runlock()
	return val
}

fn (mut e EnterpriseAuthState) has_web_dir() bool {
	e.mu.rlock()
	val := e.self_hosted && e.web_dir.len > 0 && os.is_dir(e.web_dir)
	e.mu.runlock()
	return val
}

fn (mut e EnterpriseAuthState) web_dir_path() string {
	e.mu.rlock()
	val := if e.self_hosted { e.web_dir } else { '' }
	e.mu.runlock()
	return val
}

fn (mut e EnterpriseAuthState) has_trusted_proxies() bool {
	e.mu.rlock()
	val := e.self_hosted && e.trusted_proxies.len > 0
	e.mu.runlock()
	return val
}

fn (mut e EnterpriseAuthState) has_oidc_config() bool {
	e.mu.rlock()
	val := e.self_hosted && (e.oidc_hs256_secret.len > 0 || e.oidc_es256_pubkey.len > 0)
	e.mu.runlock()
	return val
}

fn (mut e EnterpriseAuthState) is_allowed_host(host string) bool {
	if is_loopback_host(host) {
		return true
	}
	lower := normalize_host_entry(host)
	if lower.len == 0 {
		return false
	}
	bare := extract_host_without_port(lower)
	e.mu.rlock()
	enabled := e.self_hosted
	mut ok := lower in e.allowed_hosts
	if !ok && bare.len > 0 && bare in e.allowed_hosts {
		ok = true
	}
	e.mu.runlock()
	return enabled && ok
}

fn (mut e EnterpriseAuthState) is_allowed_origin(origin string) bool {
	if is_loopback_origin(origin) {
		return true
	}
	lower := normalize_origin_entry(origin)
	if lower.len == 0 || lower == 'null' {
		return false
	}
	e.mu.rlock()
	enabled := e.self_hosted
	ok := lower in e.allowed_origins
	e.mu.runlock()
	return enabled && ok
}

fn (mut e EnterpriseAuthState) is_static_web_request(method http.Method, raw_url string) bool {
	if method != .get && method != .head {
		return false
	}
	if !e.has_web_dir() {
		return false
	}
	path := request_path(raw_url)
	if path == '/' || path == '/index.html' || path == '/favicon.ico'
		|| path == '/veasel-companion.png' {
		return true
	}
	if path.starts_with('/assets/') || path.starts_with('/world/')
		|| path.starts_with('/world-art/') {
		return true
	}
	if path in ['/focus', '/code', '/projects', '/mission-control', '/assistant', '/world', '/studios',
		'/people', '/library', '/providers', '/settings'] {
		return true
	}
	return false
}

fn (mut e EnterpriseAuthState) auto_provision_role_name() string {
	e.mu.rlock()
	role := e.auto_provision_role
	e.mu.runlock()
	return if role.len > 0 { role } else { 'member' }
}

fn (mut e EnterpriseAuthState) public_base_url() string {
	e.mu.rlock()
	pub_url := e.public_url
	e.mu.runlock()
	return pub_url
}

fn (mut e EnterpriseAuthState) is_self_hosted_exempt_request(method http.Method, raw_url string) bool {
	if !e.is_self_hosted() {
		return false
	}
	path := request_path(raw_url)
	if method == .get && path == '/v1/readyz' {
		return true
	}
	if method == .post && path in ['/v1/auth/session', '/v1/auth/magic-code/request',
		'/v1/auth/magic-code/verify', '/v1/auth/pkce/start', '/v1/auth/pkce/exchange'] {
		return true
	}
	return e.is_static_web_request(method, raw_url)
}

fn (mut e EnterpriseAuthState) sign_session_cookie(claims EnterpriseSessionClaims) !string {
	e.mu.rlock()
	secret := e.session_secret.clone()
	e.mu.runlock()
	if secret.len == 0 {
		return error('session signing key is not configured')
	}
	payload_b64 := base64.url_encode(json2.encode(claims).bytes())
	mac := hmac.new(secret, payload_b64.bytes(), sha256.sum256, sha256.block_size)
	return '${payload_b64}.${base64.url_encode(mac)}'
}

fn (mut e EnterpriseAuthState) verify_session_cookie(cookie_val string) ?EnterpriseSessionClaims {
	trimmed := cookie_val.trim_space()
	if trimmed.len == 0 || trimmed.len > 4096 {
		return none
	}
	dot := trimmed.index('.') or { return none }
	payload_b64 := trimmed[..dot]
	sig_b64 := trimmed[dot + 1..]
	if payload_b64.len == 0 || sig_b64.len == 0 || sig_b64.contains('.') {
		return none
	}
	e.mu.rlock()
	enabled := e.self_hosted
	secret := e.session_secret.clone()
	e.mu.runlock()
	if !enabled || secret.len == 0 {
		return none
	}
	expected_mac := hmac.new(secret, payload_b64.bytes(), sha256.sum256, sha256.block_size)
	got_mac := base64url_decode_bytes(sig_b64) or { return none }
	if got_mac.len != expected_mac.len || subtle.constant_time_compare(expected_mac, got_mac) != 1 {
		return none
	}
	raw_json := base64url_decode_bytes(payload_b64) or { return none }
	claims := json2.decode[EnterpriseSessionClaims](raw_json.bytestr()) or { return none }
	if claims.exp <= time.now().unix() {
		return none
	}
	return claims
}

fn (mut e EnterpriseAuthState) cookie_is_secure(req http.Request) bool {
	e.mu.rlock()
	scheme := e.scheme
	e.mu.runlock()
	if scheme == 'https' {
		return true
	}
	if proto := req.header.get_custom('X-Forwarded-Proto', exact: false) {
		return proto.trim_space().to_lower() == 'https'
	}
	return false
}

// --- IP & CIDR Parsing (IPv4, IPv6, ::ffff: IPv4-mapped) ---

fn strip_peer_port_and_v4_mapped(raw string) string {
	mut s := raw.trim_space()
	if s.len == 0 {
		return ''
	}
	if s.starts_with('[') {
		if end_b := s.index(']') {
			s = s[1..end_b]
		}
	} else if s.count(':') == 1 {
		s = s.all_before(':')
	} else if s.to_lower().starts_with('::ffff:') {
		rest := s['::ffff:'.len..]
		if rest.count(':') == 1 && rest.contains('.') {
			s = rest.all_before(':')
		}
	}
	if s.to_lower().starts_with('::ffff:') {
		candidate := s['::ffff:'.len..]
		if _ := parse_ipv4_u32(candidate) {
			return candidate
		}
	}
	return s
}

fn parse_ipv4_u32(ip string) ?u32 {
	parts := ip.trim_space().split('.')
	if parts.len != 4 {
		return none
	}
	mut out := u32(0)
	for part in parts {
		if part.len == 0 || part.len > 3 {
			return none
		}
		for ch in part {
			if ch < `0` || ch > `9` {
				return none
			}
		}
		val := strconv.atoi(part) or { return none }
		if val < 0 || val > 255 {
			return none
		}
		out = (out << 8) | u32(val)
	}
	return out
}

fn parse_ipv6_bytes(raw string) ?[16]u8 {
	s := raw.trim_space().to_lower()
	if s.len == 0 || !s.contains(':') {
		return none
	}
	if s.starts_with('::ffff:') {
		if v4 := parse_ipv4_u32(s['::ffff:'.len..]) {
			mut out := [16]u8{}
			out[10] = 0xff
			out[11] = 0xff
			out[12] = u8((v4 >> 24) & 0xff)
			out[13] = u8((v4 >> 16) & 0xff)
			out[14] = u8((v4 >> 8) & 0xff)
			out[15] = u8(v4 & 0xff)
			return out
		}
	}
	double_colons := s.count('::')
	if double_colons > 1 {
		return none
	}
	mut groups := []u16{}
	if double_colons == 1 {
		left_str := s.all_before('::')
		right_str := s.all_after('::')
		left_parts := if left_str.len > 0 { left_str.split(':') } else { []string{} }
		right_parts := if right_str.len > 0 { right_str.split(':') } else { []string{} }
		if left_parts.len + right_parts.len > 7 {
			return none
		}
		for p in left_parts {
			groups << parse_ipv6_group(p)?
		}
		zeros := 8 - (left_parts.len + right_parts.len)
		for _ in 0 .. zeros {
			groups << u16(0)
		}
		for p in right_parts {
			groups << parse_ipv6_group(p)?
		}
	} else {
		parts := s.split(':')
		if parts.len != 8 {
			return none
		}
		for p in parts {
			groups << parse_ipv6_group(p)?
		}
	}
	if groups.len != 8 {
		return none
	}
	mut out := [16]u8{}
	for i in 0 .. 8 {
		out[i * 2] = u8((groups[i] >> 8) & 0xff)
		out[i * 2 + 1] = u8(groups[i] & 0xff)
	}
	return out
}

fn parse_ipv6_group(part string) ?u16 {
	if part.len == 0 || part.len > 4 {
		return none
	}
	val := strconv.parse_uint(part, 16, 16) or { return none }
	return u16(val)
}

fn ip_in_cidr_or_exact(peer_ip_raw string, rule_raw string) bool {
	peer_ip := strip_peer_port_and_v4_mapped(peer_ip_raw)
	if peer_ip.len == 0 {
		return false
	}
	rule := rule_raw.trim_space()
	if rule.len == 0 {
		return false
	}
	if rule.contains('/') {
		net_part := strip_peer_port_and_v4_mapped(rule.all_before('/'))
		prefix_str := rule.all_after('/').trim_space()
		prefix := strconv.atoi(prefix_str) or { return false }
		if peer_v4 := parse_ipv4_u32(peer_ip) {
			if net_v4 := parse_ipv4_u32(net_part) {
				if prefix < 0 || prefix > 32 {
					return false
				}
				if prefix == 0 {
					return true
				}
				mask := u32(0xffffffff) << (32 - prefix)
				return (peer_v4 & mask) == (net_v4 & mask)
			}
			return false
		}
		if peer_v6 := parse_ipv6_bytes(peer_ip) {
			if net_v6 := parse_ipv6_bytes(net_part) {
				if prefix < 0 || prefix > 128 {
					return false
				}
				full_bytes := prefix / 8
				rem_bits := prefix % 8
				for i in 0 .. full_bytes {
					if peer_v6[i] != net_v6[i] {
						return false
					}
				}
				if rem_bits > 0 {
					mask := u8(0xff << (8 - rem_bits))
					if (peer_v6[full_bytes] & mask) != (net_v6[full_bytes] & mask) {
						return false
					}
				}
				return true
			}
		}
		return false
	}
	clean_rule := strip_peer_port_and_v4_mapped(rule)
	if peer_v4 := parse_ipv4_u32(peer_ip) {
		if rule_v4 := parse_ipv4_u32(clean_rule) {
			return peer_v4 == rule_v4
		}
		return false
	}
	if peer_v6 := parse_ipv6_bytes(peer_ip) {
		if rule_v6 := parse_ipv6_bytes(clean_rule) {
			return peer_v6 == rule_v6
		}
	}
	return false
}

fn (mut e EnterpriseAuthState) is_trusted_proxy_ip(peer_ip string) bool {
	e.mu.rlock()
	enabled := e.self_hosted
	proxies := e.trusted_proxies.clone()
	e.mu.runlock()
	if !enabled || proxies.len == 0 {
		return false
	}
	for rule in proxies {
		if ip_in_cidr_or_exact(peer_ip, rule) {
			return true
		}
	}
	return false
}

// --- Native OIDC JWT Verification (HS256 & ES256) ---

fn base64url_decode_bytes(raw string) ![]u8 {
	mut s := raw.trim_space().replace('-', '+').replace('_', '/')
	if s.len == 0 {
		return error('empty base64url string')
	}
	rem := s.len % 4
	if rem == 2 {
		s += '=='
	} else if rem == 3 {
		s += '='
	} else if rem == 1 {
		return error('invalid base64url length')
	}
	return base64.decode(s)
}

fn encode_asn1_der_uint(raw []u8) []u8 {
	mut i := 0
	for i < raw.len - 1 && raw[i] == 0 {
		i++
	}
	trimmed := raw[i..]
	mut out := []u8{}
	out << 0x02
	if trimmed[0] >= 0x80 {
		out << u8(trimmed.len + 1)
		out << 0x00
	} else {
		out << u8(trimmed.len)
	}
	out << trimmed
	return out
}

fn ecdsa_p1363_to_der(sig []u8) ![]u8 {
	if sig.len != 64 {
		return error('ES256 signature must be 64 bytes')
	}
	r_der := encode_asn1_der_uint(sig[..32])
	s_der := encode_asn1_der_uint(sig[32..])
	total := r_der.len + s_der.len
	mut out := []u8{cap: 2 + total}
	out << 0x30
	out << u8(total)
	out << r_der
	out << s_der
	return out
}

fn resolve_es256_public_key(material string, kid string) !ecdsa.PublicKey {
	trimmed := material.trim_space()
	if trimmed.starts_with('-----BEGIN ') {
		return ecdsa.pubkey_from_string(trimmed)
	}
	if trimmed.starts_with('{') {
		obj := json2.decode[map[string]json2.Any](trimmed)!
		if keys_any := obj['keys'] {
			if keys_any is []json2.Any {
				for item in keys_any as []json2.Any {
					if item is map[string]json2.Any {
						km := item as map[string]json2.Any
						k_kid := json_any_string(km, 'kid')
						if kid.len > 0 && k_kid.len > 0 && k_kid != kid {
							continue
						}
						if json_any_string(km, 'kty') == 'EC'
							&& json_any_string(km, 'crv') == 'P-256' {
							return ecdsa_pubkey_from_jwk_map(km)
						}
					}
				}
			}
			return error('no matching P-256 key found in JWKS')
		}
		return ecdsa_pubkey_from_jwk_map(obj)
	}
	return error('unsupported ES256 public key format')
}

fn ecdsa_pubkey_from_jwk_map(m map[string]json2.Any) !ecdsa.PublicKey {
	if json_any_string(m, 'kty') != 'EC' || json_any_string(m, 'crv') != 'P-256' {
		return error('JWK must be EC P-256')
	}
	x_bytes := base64url_decode_bytes(json_any_string(m, 'x'))!
	y_bytes := base64url_decode_bytes(json_any_string(m, 'y'))!
	if x_bytes.len != 32 || y_bytes.len != 32 {
		return error('JWK EC coordinates must be 32 bytes each')
	}
	mut point := []u8{cap: 65}
	point << u8(0x04)
	point << x_bytes
	point << y_bytes
	return ecdsa.PublicKey.from_uncompressed_bytes(point, nid: .prime256v1)
}

fn json_number_i64(m map[string]json2.Any, key string) ?i64 {
	val := m[key] or { return none }
	return match val {
		int { i64(val) }
		i64 { val }
		f64 { i64(val) }
		else { none }
	}
}

fn verify_oidc_jwt_token(token string, hs256_secret string, es256_pubkey string,
	expected_issuer string, expected_aud string, now_unix i64) !OidcClaims {
	parts := token.split('.')
	if parts.len != 3 {
		return error('malformed JWT')
	}
	header_bytes := base64url_decode_bytes(parts[0])!
	header := json2.decode[map[string]json2.Any](header_bytes.bytestr())!
	alg := json_any_string(header, 'alg')
	kid := json_any_string(header, 'kid')
	signing_input := '${parts[0]}.${parts[1]}'
	sig := base64url_decode_bytes(parts[2])!
	match alg {
		'HS256' {
			if hs256_secret.len == 0 {
				return error('HS256 verification is not configured')
			}
			expected := hmac.new(hs256_secret.bytes(), signing_input.bytes(), sha256.sum256,
				sha256.block_size)
			if sig.len != expected.len || subtle.constant_time_compare(expected, sig) != 1 {
				return error('invalid HS256 JWT signature')
			}
		}
		'ES256' {
			if es256_pubkey.len == 0 {
				return error('ES256 verification is not configured')
			}
			der_sig := ecdsa_p1363_to_der(sig)!
			pub_key := resolve_es256_public_key(es256_pubkey, kid)!
			defer {
				pub_key.free()
			}
			ok := pub_key.verify(signing_input.bytes(), der_sig) or { false }
			if !ok {
				return error('invalid ES256 JWT signature')
			}
		}
		else {
			return error('unsupported JWT algorithm: ${alg}')
		}
	}
	payload_bytes := base64url_decode_bytes(parts[1])!
	claims_map := json2.decode[map[string]json2.Any](payload_bytes.bytestr())!
	exp := json_number_i64(claims_map, 'exp') or { return error('JWT missing exp claim') }
	if now_unix >= exp {
		return error('JWT has expired')
	}
	if nbf := json_number_i64(claims_map, 'nbf') {
		if now_unix < nbf {
			return error('JWT is not yet valid (nbf)')
		}
	}
	iss := json_any_string(claims_map, 'iss')
	if expected_issuer.len > 0 && iss != expected_issuer {
		return error('JWT issuer mismatch')
	}
	if expected_aud.len > 0 {
		mut aud_match := false
		if aud_val := claims_map['aud'] {
			if aud_val is string {
				aud_match = (aud_val as string) == expected_aud
			} else if aud_val is []json2.Any {
				for item in aud_val as []json2.Any {
					if item is string && (item as string) == expected_aud {
						aud_match = true
						break
					}
				}
			}
		}
		if !aud_match {
			return error('JWT audience mismatch')
		}
	}
	sub := json_any_string(claims_map, 'sub')
	if sub.len == 0 {
		return error('JWT missing sub claim')
	}
	email := json_any_string(claims_map, 'email')
	name := if json_any_string(claims_map, 'name').len > 0 {
		json_any_string(claims_map, 'name')
	} else {
		json_any_string(claims_map, 'preferred_username')
	}
	return OidcClaims{
		sub:   sub
		email: email
		name:  name
		iss:   iss
	}
}

fn is_runner_node_allowed_route(method http.Method, raw_url string, node_id string) bool {
	path := request_path(raw_url)
	if method == .get && path in ['/v1/health', '/v1/readyz', '/v1/nodes/me'] {
		return true
	}
	if method == .post && path.starts_with('/v1/nodes/') {
		rest := path['/v1/nodes/'.len..]
		parts := rest.split('/')
		if parts.len == 2 && parts[0] == node_id && parts[1] in ['heartbeat', 'claim'] {
			return true
		}
		if parts.len == 4 && parts[0] == node_id && parts[1] == 'leases' && parts[2].len > 0
			&& parts[3] in ['progress', 'complete'] {
			return true
		}
	}
	return false
}

struct EnterpriseAuthResolution {
	matched           bool
	status_code       int
	error_msg         string
	auth_kind         string
	actor_id          string
	org_id            string
	user_id           string
	org_role          string
	is_instance_admin bool
	node_id           string
	node_org_id       string
}

fn (mut e EnterpriseAuthState) resolve_bearer(bearer string, header http.Header, method http.Method, raw_url string) EnterpriseAuthResolution {
	e.mu.rlock()
	enabled := e.self_hosted
	mut store := e.store
	hs256 := e.oidc_hs256_secret
	es256 := e.oidc_es256_pubkey
	global_iss := e.oidc_issuer
	global_aud := e.oidc_client_id
	prov_role := e.auto_provision_role
	e.mu.runlock()
	if !enabled || store == unsafe { nil } {
		return EnterpriseAuthResolution{}
	}
	if bearer.starts_with(org_token_prefix) {
		ok, member := store.verify_org_member_token(bearer)
		if !ok {
			return EnterpriseAuthResolution{
				matched:     true
				status_code: 401
				error_msg:   'invalid or revoked organization token'
			}
		}
		return EnterpriseAuthResolution{
			matched:   true
			auth_kind: 'org_member'
			actor_id:  member.user_id
			org_id:    member.org_id
			user_id:   member.user_id
			org_role:  member.role
		}
	}
	if bearer.starts_with(node_token_prefix) {
		ok, node := store.verify_runner_node_token(bearer)
		if !ok {
			return EnterpriseAuthResolution{
				matched:     true
				status_code: 401
				error_msg:   'invalid runner node token'
			}
		}
		if !is_runner_node_allowed_route(method, raw_url, node.id) {
			return EnterpriseAuthResolution{
				matched:     true
				status_code: 403
				error_msg:   'runner node token is restricted to its own heartbeat, claim, and lease endpoints'
			}
		}
		return EnterpriseAuthResolution{
			matched:     true
			auth_kind:   'runner_node'
			actor_id:    'node:${node.id}'
			org_id:      node.org_id
			node_id:     node.id
			node_org_id: node.org_id
		}
	}
	if bearer.count('.') == 2 && (hs256.len > 0 || es256.len > 0) {
		claims := verify_oidc_jwt_token(bearer, hs256, es256, global_iss, global_aud,
			time.now().unix()) or {
			return EnterpriseAuthResolution{
				matched:     true
				status_code: 401
				error_msg:   'invalid OIDC token: ${err.msg()}'
			}
		}
		org_hint := header.get_custom('X-Veasel-Org', exact: false) or { '' }
		org := store.find_sso_organization(org_hint, 'oidc', claims.iss) or {
			return EnterpriseAuthResolution{
				matched:     true
				status_code: 403
				error_msg:   'no organization configured for OIDC authentication'
			}
		}
		if org.oidc_issuer.len > 0 && claims.iss != org.oidc_issuer {
			return EnterpriseAuthResolution{
				matched:     true
				status_code: 401
				error_msg:   'OIDC token issuer does not match organization configuration'
			}
		}
		if org.oidc_client_id.len > 0 {
			_ = verify_oidc_jwt_token(bearer, hs256, es256, org.oidc_issuer, org.oidc_client_id,
				time.now().unix()) or {
				return EnterpriseAuthResolution{
					matched:     true
					status_code: 401
					error_msg:   'OIDC token audience does not match organization client_id'
				}
			}
		}
		uid := 'oidc:${claims.sub}'
		member := store.upsert_sso_org_member(org.id, uid, claims.email, claims.name,
			prov_role) or {
			return EnterpriseAuthResolution{
				matched:     true
				status_code: 401
				error_msg:   'unable to provision OIDC organization member'
			}
		}
		if member.status != 'active' {
			return EnterpriseAuthResolution{
				matched:     true
				status_code: 403
				error_msg:   'organization member is disabled'
			}
		}
		return EnterpriseAuthResolution{
			matched:   true
			auth_kind: 'oidc'
			actor_id:  member.user_id
			org_id:    member.org_id
			user_id:   member.user_id
			org_role:  member.role
		}
	}
	return EnterpriseAuthResolution{
		matched:     true
		status_code: 401
		error_msg:   'invalid bearer credential'
	}
}

fn (mut e EnterpriseAuthState) resolve_proxy_headers(peer_ip string, header http.Header) EnterpriseAuthResolution {
	e.mu.rlock()
	enabled := e.self_hosted
	proxies := e.trusted_proxies.clone()
	prov_role := e.auto_provision_role
	mut store := e.store
	e.mu.runlock()
	if !enabled || proxies.len == 0 || store == unsafe { nil } {
		return EnterpriseAuthResolution{}
	}
	mut trusted := false
	for rule in proxies {
		if ip_in_cidr_or_exact(peer_ip, rule) {
			trusted = true
			break
		}
	}
	if !trusted {
		return EnterpriseAuthResolution{}
	}
	raw_email := header.get_custom('X-Forwarded-Email', exact: false) or {
		header.get_custom('X-Auth-Request-Email', exact: false) or { '' }
	}
	email := raw_email.trim_space().to_lower()
	if email.len == 0 || !email.contains('@') || has_control_or_nul(email) {
		return EnterpriseAuthResolution{}
	}
	raw_user := header.get_custom('X-Forwarded-User', exact: false) or {
		header.get_custom('X-Auth-Request-User', exact: false) or { '' }
	}
	raw_name := header.get_custom('X-Forwarded-Name', exact: false) or { '' }
	org_hint := header.get_custom('X-Veasel-Org', exact: false) or { '' }
	if org_hint.trim_space().len > 0 {
		explicit_org := store.get_organization(org_hint) or {
			return EnterpriseAuthResolution{
				matched:     true
				status_code: 403
				error_msg:   'organization not found for proxy authentication'
			}
		}
		if explicit_org.sso_mode != 'proxy_header' {
			return EnterpriseAuthResolution{
				matched:     true
				status_code: 403
				error_msg:   'organization sso_mode does not permit proxy_header authentication'
			}
		}
	}
	org := store.find_sso_organization(org_hint, 'proxy_header', '') or {
		return EnterpriseAuthResolution{
			matched:     true
			status_code: 403
			error_msg:   'no organization configured with sso_mode proxy_header'
		}
	}
	uid := if raw_user.trim_space().len > 0 {
		'proxy:${raw_user.trim_space()}'
	} else {
		'proxy:${email}'
	}
	member := store.upsert_sso_org_member(org.id, uid, email, raw_name.trim_space(),
		prov_role) or {
		return EnterpriseAuthResolution{
			matched:     true
			status_code: 401
			error_msg:   'unable to provision proxy organization member'
		}
	}
	if member.status != 'active' {
		return EnterpriseAuthResolution{
			matched:     true
			status_code: 403
			error_msg:   'organization member is disabled'
		}
	}
	return EnterpriseAuthResolution{
		matched:   true
		auth_kind: 'proxy_header'
		actor_id:  member.user_id
		org_id:    member.org_id
		user_id:   member.user_id
		org_role:  member.role
	}
}

fn (mut e EnterpriseAuthState) resolve_session_cookie(cookie_val string) ?EnterpriseSessionClaims {
	claims := e.verify_session_cookie(cookie_val) or { return none }
	if claims.is_instance_admin {
		return claims
	}
	e.mu.rlock()
	mut store := e.store
	e.mu.runlock()
	if store == unsafe { nil } {
		return none
	}
	member := store.get_org_member(claims.org_id, claims.user_id) or { return none }
	if member.status != 'active' {
		return none
	}
	return EnterpriseSessionClaims{
		...claims
		org_role: member.role
	}
}
