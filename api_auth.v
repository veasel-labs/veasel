module main

import crypto.rand
import crypto.sha256
import crypto.subtle
import net.http
import os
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
	return (method == .get && path == '/mobile')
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
	if method == .get && (path == '/mobile' || path == '/v1/health') {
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
