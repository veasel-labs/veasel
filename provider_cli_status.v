module main

import os
import json2
import sync
import time

const provider_cli_status_timeout_ms = 2_000
const provider_cli_status_output_limit = 16_384
const provider_cli_status_cache_ttl_seconds = 30

// Installed-CLI status for #691. Sign-in is verified only when a provider's
// own documented, non-mutating status command returns a recognized result.
// Credential contents, account identifiers, and raw command output are never
// returned or logged.

pub struct ProviderCliStatus {
pub:
	id                      string
	name                    string
	exec                    string
	binary_names            []string
	version_args            []string
	protocol                string
	installed               bool
	version                 string
	auth_probe_present      bool
	auth_check              []string
	auth_state              string
	auth_method             string
	account_mode            string
	auth_error              string
	permission_modes        []string
	session_resume_verified bool
	supports_streaming_json bool
	supports_session_resume bool
	supports_mcp            bool
	supports_approvals      bool
	status                  string
	usage_reporting         string
	launchable              bool
	launch_reason           string
	default_models          []ModelCatalogEntry @[json: 'default_models'; omitempty]
	supported_efforts       []string            @[json: 'supported_efforts'; omitempty]
}

struct ProviderCliStatusCommandResult {
	code   int
	stdout string
	stderr string
}

struct ClaudeAuthStatusResponse {
	logged_in         ?bool  @[json: 'loggedIn']
	auth_method       string @[json: 'authMethod']
	subscription_type string @[json: 'subscriptionType']
}

struct CursorAuthStatusResponse {
	is_authenticated ?bool @[json: 'isAuthenticated']
}

struct ProviderCliAuthResult {
	state        string
	method       string
	account_mode string
	error        string
}

pub fn provider_cli_status_from_probe(spec ProviderCliSpec, installed_path string,
	version string, auth_probe_present bool) ProviderCliStatus {
	return provider_cli_status_with_auth(spec, installed_path, version, auth_probe_present, ProviderCliAuthResult{})
}

fn provider_cli_status_with_auth(spec ProviderCliSpec, installed_path string, version string,
	auth_probe_present bool, auth ProviderCliAuthResult) ProviderCliStatus {
	has_probe_paths := provider_cli_auth_probe_paths(spec).len > 0
	state := if auth.state.len > 0 {
		auth.state
	} else if !has_probe_paths {
		'unknown'
	} else if auth_probe_present {
		'probe-present'
	} else {
		'probe-missing'
	}
	launch_reason := if spec.launch_blocked_reason.len > 0 {
		spec.launch_blocked_reason
	} else if spec.protocol == 'unknown' {
		'${spec.name} protocol is not verified; refusing to launch'
	} else if !provider_cli_protocol_wired(spec.protocol) {
		'${spec.name} is experimental (discovery/adapter-only): protocol ${spec.protocol} is not yet wired for Veasel session turns'
	} else if spec.permission_modes.len == 0 {
		'${spec.name} has no verified permission mode; refusing to launch'
	} else if spec.auth_status_kind == 'cursor-json' && auth.state.len > 0
		&& auth.state != 'verified' {
		'${spec.name} is not authenticated; run `cursor-agent login` and confirm `cursor-agent status --format json` reports isAuthenticated: true'
	} else if spec.auth_status_kind == 'cursor-json' && auth.error.len > 0 {
		'${spec.name} authentication check failed (${auth.error})'
	} else if spec.auth_status_kind == 'claude-json' && auth.state.len > 0
		&& auth.state != 'verified' {
		'${spec.name} is not authenticated; run `claude auth login` and confirm `claude auth status --json` reports loggedIn: true'
	} else if spec.auth_status_kind == 'claude-json' && auth.error.len > 0 {
		'${spec.name} authentication check failed (${auth.error})'
	} else if spec.auth_status_kind == 'codex-text' && auth.state.len > 0
		&& auth.state != 'verified' {
		'${spec.name} is not authenticated; run `codex login`'
	} else {
		''
	}
	return ProviderCliStatus{
		id:                      spec.id
		name:                    spec.name
		exec:                    spec.exec
		binary_names:            provider_cli_candidate_binaries(spec)
		version_args:            provider_cli_version_args(spec)
		protocol:                spec.protocol
		installed:               installed_path.len > 0
		version:                 version.trim_space()
		auth_probe_present:      auth_probe_present
		auth_check:              provider_cli_auth_check_args(spec)
		auth_state:              state
		auth_method:             auth.method
		account_mode:            auth.account_mode
		auth_error:              auth.error
		permission_modes:        spec.permission_modes
		session_resume_verified: spec.session_resume_verified
		supports_streaming_json: spec.supports_streaming_json
		supports_session_resume: spec.supports_session_resume
		supports_mcp:            spec.supports_mcp
		supports_approvals:      spec.supports_approvals
		status:                  provider_cli_status_label(spec)
		usage_reporting:         spec.usage_reporting
		launchable:              launch_reason.len == 0
		launch_reason:           launch_reason
		default_models:          cli_provider_default_model_catalog_entries(spec)
		supported_efforts:       supported_efforts_for_provider(spec.id, '')
	}
}

fn provider_cli_verified_account_mode(value string) string {
	normalized := value.trim_space().to_lower()
	return if normalized in ['free', 'pro', 'max', 'team', 'enterprise', 'subscription'] {
		normalized
	} else {
		''
	}
}

fn muse_auth_file_path() string {
	xdg := os.getenv('XDG_CONFIG_HOME').trim_space()
	if xdg.len > 0 {
		return os.join_path(xdg, 'muse', 'auth.json')
	}
	return os.join_path(os.home_dir(), '.config', 'muse', 'auth.json')
}

fn muse_entry_has_non_empty_string(entry map[string]json2.Any, key string) bool {
	if value := entry[key] {
		if value is string {
			return value.trim_space().len > 0
		}
	}
	return false
}

fn muse_entry_lower_string(entry map[string]json2.Any, key string) string {
	if value := entry[key] {
		if value is string {
			return value.trim_space().to_lower()
		}
	}
	return ''
}

fn muse_entry_bool(entry map[string]json2.Any, key string) bool {
	if value := entry[key] {
		if value is bool {
			return value
		}
	}
	return false
}

fn muse_auth_result_from_entry(entry map[string]json2.Any) ?ProviderCliAuthResult {
	has_token := muse_entry_has_non_empty_string(entry, 'access_token')
	has_key := muse_entry_has_non_empty_string(entry, 'api_key')
	if !has_token && !has_key {
		return none
	}
	mechanism := muse_entry_lower_string(entry, 'mechanism')
	obtained_via := muse_entry_lower_string(entry, 'obtained_via')
	method := if mechanism == 'oauth' || obtained_via == 'device_code' {
		'meta-oauth'
	} else if has_key {
		'api-key'
	} else {
		'meta-oauth'
	}
	account_mode := if muse_entry_bool(entry, 'subs_active') {
		'subscription'
	} else {
		''
	}
	return ProviderCliAuthResult{
		state:        'verified'
		method:       method
		account_mode: account_mode
	}
}

// Inspects only credential presence and non-secret mode flags in Muse auth.json.
// Token values, API keys, and user profile fields are never copied or returned.
pub fn muse_auth_result_from_probe(raw_json string, file_exists bool, meta_api_key_set bool) ProviderCliAuthResult {
	if meta_api_key_set {
		return ProviderCliAuthResult{
			state:  'verified'
			method: 'api-key'
		}
	}
	if !file_exists {
		return ProviderCliAuthResult{
			state: 'signed-out'
		}
	}
	root := json2.decode[map[string]json2.Any](raw_json) or {
		return ProviderCliAuthResult{
			error: 'unrecognized-status-response'
		}
	}
	if raw_providers := root['providers'] {
		if raw_providers is map[string]json2.Any {
			if raw_meta := raw_providers['meta'] {
				if raw_meta is map[string]json2.Any {
					if res := muse_auth_result_from_entry(raw_meta) {
						return res
					}
				}
			}
			for _, raw_entry in raw_providers {
				if raw_entry is map[string]json2.Any {
					if res := muse_auth_result_from_entry(raw_entry) {
						return res
					}
				}
			}
		}
	}
	return ProviderCliAuthResult{
		state: 'signed-out'
	}
}

fn muse_native_auth_status() (bool, ProviderCliAuthResult) {
	meta_key_set := os.getenv('META_API_KEY').trim_space().len > 0
	path := muse_auth_file_path()
	if os.is_link(path) || !os.is_file(path) {
		return false, muse_auth_result_from_probe('', false, meta_key_set)
	}
	if os.file_size(path) > 512 * 1024 {
		return true, ProviderCliAuthResult{
			error: 'unrecognized-status-response'
		}
	}
	raw := os.read_file(path) or {
		return true, ProviderCliAuthResult{
			error: 'status-command-failed'
		}
	}
	return true, muse_auth_result_from_probe(raw, true, meta_key_set)
}

// Inspects only the non-secret claudeAiOauth.expiresAt timestamp in
// ~/.claude/.credentials.json to detect an expired OAuth session without
// reading or returning any tokens.
pub fn claude_credentials_oauth_expired(raw_json string, now_ms i64) bool {
	trimmed := raw_json.trim_space()
	if trimmed.len == 0 {
		return false
	}
	root := json2.decode[map[string]json2.Any](trimmed) or { return false }
	oauth_any := root['claudeAiOauth'] or { return false }
	if oauth_any !is map[string]json2.Any {
		return false
	}
	oauth := oauth_any as map[string]json2.Any
	exp_any := oauth['expiresAt'] or { return false }
	mut exp := match exp_any {
		i64 { exp_any }
		int { i64(exp_any) }
		u64 { i64(exp_any) }
		f64 { i64(exp_any) }
		string { exp_any.trim_space().i64() }
		else { i64(0) }
	}
	if exp <= 0 {
		return false
	}
	if exp < 10_000_000_000 {
		exp *= 1000
	}
	return exp <= now_ms
}

fn claude_credentials_file_oauth_expired() bool {
	path := os.join_path(os.home_dir(), '.claude', '.credentials.json')
	if !os.is_file(path) || os.is_link(path) || os.file_size(path) > 512 * 1024 {
		return false
	}
	raw := os.read_file(path) or { return false }
	return claude_credentials_oauth_expired(raw, time.utc().unix_milli())
}

fn provider_cli_auth_result(spec ProviderCliSpec, exit_code int, output string) ProviderCliAuthResult {
	if spec.auth_status_kind == 'claude-json' {
		// `claude auth status --json` exits 1 when loggedIn is false, so parse
		// recognized JSON status responses before treating non-zero exit as an error.
		if response := json2.decode[ClaudeAuthStatusResponse](output) {
			if logged_in := response.logged_in {
				if !logged_in {
					return ProviderCliAuthResult{
						state: 'signed-out'
					}
				}
				if exit_code == 0 {
					method := match response.auth_method.trim_space().to_lower() {
						'claude.ai' { 'claude.ai' }
						'console' { 'console' }
						else { '' }
					}
					return ProviderCliAuthResult{
						state:        'verified'
						method:       method
						account_mode: provider_cli_verified_account_mode(response.subscription_type)
					}
				}
			}
		}
	}
	if exit_code != 0 {
		return ProviderCliAuthResult{
			error: 'status-command-failed'
		}
	}
	match spec.auth_status_kind {
		'claude-json' {
			response := json2.decode[ClaudeAuthStatusResponse](output) or {
				return ProviderCliAuthResult{
					error: 'unrecognized-status-response'
				}
			}
			if logged_in := response.logged_in {
				if !logged_in {
					return ProviderCliAuthResult{
						state: 'signed-out'
					}
				}
				method := match response.auth_method.trim_space().to_lower() {
					'claude.ai' { 'claude.ai' }
					'console' { 'console' }
					else { '' }
				}
				return ProviderCliAuthResult{
					state:        'verified'
					method:       method
					account_mode: provider_cli_verified_account_mode(response.subscription_type)
				}
			}
			return ProviderCliAuthResult{
				error: 'unrecognized-status-response'
			}
		}
		'codex-text' {
			line := output.trim_space().to_lower()
			if line == 'not logged in' {
				return ProviderCliAuthResult{
					state: 'signed-out'
				}
			}
			if line == 'logged in using chatgpt' {
				return ProviderCliAuthResult{
					state:  'verified'
					method: 'chatgpt'
				}
			}
			if line == 'logged in using api key' {
				return ProviderCliAuthResult{
					state:  'verified'
					method: 'api-key'
				}
			}
			return ProviderCliAuthResult{
				error: 'unrecognized-status-response'
			}
		}
		'cursor-json' {
			response := json2.decode[CursorAuthStatusResponse](output) or {
				return ProviderCliAuthResult{ error: 'unrecognized-status-response' }
			}
			if is_authenticated := response.is_authenticated {
				return ProviderCliAuthResult{
					state: if is_authenticated { 'verified' } else { 'signed-out' }
				}
			}
			return ProviderCliAuthResult{ error: 'unrecognized-status-response' }
		}
		else {
			return ProviderCliAuthResult{
				error: 'unsupported-status-command'
			}
		}
	}
}

// Codex CLI 0.172.0 writes its non-interactive `login status` result to
// stderr. Only fall back to stderr when stdout is empty; auth parsing still
// accepts exact, allowlisted phrases only.
fn provider_cli_auth_output(spec ProviderCliSpec, result ProviderCliStatusCommandResult) string {
	if spec.auth_status_kind == 'codex-text' && result.stdout.trim_space().len == 0 {
		return result.stderr
	}
	return result.stdout
}

// Run only the literal provider-owned status argv in the registry. It has no
// shell, no prompt input, a strict deadline/output cap, and kills the whole
// process group on timeout. Output is retained only in memory long enough to
// parse a recognized status; raw text is never returned, logged, or persisted.
fn run_provider_cli_status_command(executable string, args []string) !ProviderCliStatusCommandResult {
	mut process := os.new_process(executable)
	process.set_args(args)
	process.set_redirect_stdio()
	process.use_pgroup = true
	process.run()
	if process.status != .running {
		process.close()
		return error('unable to start status command')
	}
	mut closed := false
	defer {
		if !closed {
			cli_terminate_process(mut process)
		}
	}
	if process.stdio_fd.len > 0 {
		os.fd_close(process.stdio_fd[0])
	}
	started := time.now()
	mut output := ''
	mut error_output := ''
	for process.is_alive() {
		if process.is_pending(.stdout) {
			output += process.stdout_read()
			if output.len + error_output.len > provider_cli_status_output_limit {
				return error('status command output limit exceeded')
			}
		}
		if process.is_pending(.stderr) {
			error_output += process.stderr_read()
			if output.len + error_output.len > provider_cli_status_output_limit {
				return error('status command output limit exceeded')
			}
		}
		if time.since(started).milliseconds() > provider_cli_status_timeout_ms {
			return error('status command timed out')
		}
		time.sleep(10 * time.millisecond)
	}
	for process.is_pending(.stdout) {
		output += process.stdout_read()
		if output.len + error_output.len > provider_cli_status_output_limit {
			return error('status command output limit exceeded')
		}
	}
	for process.is_pending(.stderr) {
		error_output += process.stderr_read()
		if output.len + error_output.len > provider_cli_status_output_limit {
			return error('status command output limit exceeded')
		}
	}
	process.wait()
	code := process.code
	process.close()
	closed = true
	if output.len + error_output.len > provider_cli_status_output_limit {
		return error('status command output limit exceeded')
	}
	return ProviderCliStatusCommandResult{
		code:   code
		stdout: output
		stderr: error_output
	}
}

fn provider_cli_probe(spec ProviderCliSpec) ProviderCliStatus {
	mut installed_path := ''
	mut version := ''
	for candidate in provider_cli_candidate_binaries(spec) {
		found := os.find_abs_path_of_executable(candidate) or { continue }
		if found.len == 0 {
			continue
		}
		mut probe_args := provider_cli_version_args(spec)
		if spec.id == 'copilot-cli' && candidate == 'gh' {
			// `gh` alone is not GitHub Copilot CLI; require the copilot subcommand to succeed.
			probe_args = ['copilot', '--version']
		}
		result := run_provider_cli_status_command(found, probe_args) or {
			if spec.id == 'copilot-cli' && candidate == 'gh' {
				continue
			}
			installed_path = found
			break
		}
		if spec.id == 'copilot-cli' && candidate == 'gh' && result.code != 0 {
			continue
		}
		installed_path = found
		if result.code == 0 {
			lines := result.stdout.split_into_lines()
			if lines.len > 0 {
				version = lines[0]
			}
		}
		break
	}
	mut auth_present := false
	for probe_candidate in provider_cli_auth_probe_paths(spec) {
		probe := probe_candidate.replace_once('~/', os.home_dir() + '/')
		if os.is_file(probe) {
			auth_present = true
			break
		}
	}
	mut auth := ProviderCliAuthResult{}
	if installed_path.len > 0 && spec.auth_status_kind == 'muse-auth' {
		muse_file_present, muse_auth := muse_native_auth_status()
		if muse_file_present {
			auth_present = true
		}
		auth = muse_auth
	} else if installed_path.len > 0 && spec.auth_status_args.len > 0 && spec.auth_status_kind.len > 0 {
		result := run_provider_cli_status_command(installed_path, spec.auth_status_args) or {
			if spec.id == 'claude-code' && auth_present && claude_credentials_file_oauth_expired() {
				auth = ProviderCliAuthResult{
					state: 'signed-out'
					error: 'oauth-expired'
				}
				auth_present = false
			} else {
				auth = ProviderCliAuthResult{
					error: if err.msg().contains('timed out') {
						'status-command-timeout'
					} else {
						'status-command-failed'
					}
				}
			}
			return provider_cli_status_with_auth(spec, installed_path, version, auth_present, auth)
		}
		auth = provider_cli_auth_result(spec, result.code, provider_cli_auth_output(spec, result))
		if spec.id == 'claude-code' && auth.state == '' && auth_present
			&& claude_credentials_file_oauth_expired() {
			auth = ProviderCliAuthResult{
				state: 'signed-out'
				error: 'oauth-expired'
			}
			auth_present = false
		}
	}
	return provider_cli_status_with_auth(spec, installed_path, version, auth_present, auth)
}

pub fn provider_cli_statuses() []ProviderCliStatus {
	mut statuses := provider_cli_registry().map(provider_cli_probe(it))
	llama_v := detect_llama_v_cli_status()
	if llama_v.installed {
		statuses << llama_v
	}
	return statuses
}

// provider_cli_is_ready reports whether an installed local CLI harness is
// launchable and has either verified native sign-in or a detected local
// credential probe. Signed-out, missing-probe, or blocked harnesses are
// never auto-selected.
pub fn provider_cli_is_ready(status ProviderCliStatus) bool {
	return status.installed && status.launchable && status.auth_state in ['verified', 'probe-present']
}

// ready_cli_providers returns every launchable, authenticated local CLI
// harness, ordering verified sign-ins ahead of probe-only detections while
// preserving deterministic registry order within each tier.
pub fn ready_cli_providers(statuses []ProviderCliStatus) []ProviderCliStatus {
	mut verified := []ProviderCliStatus{}
	mut probed := []ProviderCliStatus{}
	for status in statuses {
		if !provider_cli_is_ready(status) {
			continue
		}
		if status.auth_state == 'verified' {
			verified << status
		} else {
			probed << status
		}
	}
	mut ordered := []ProviderCliStatus{cap: verified.len + probed.len}
	ordered << verified
	ordered << probed
	return ordered
}

// preferred_ready_cli_provider selects the highest-priority launchable,
// authenticated local CLI harness for zero-config fallback when no explicit
// API provider or saved profile is configured.
pub fn preferred_ready_cli_provider(statuses []ProviderCliStatus) ?ProviderCliStatus {
	ready := ready_cli_providers(statuses)
	if ready.len == 0 {
		return none
	}
	return ready[0]
}

@[heap]
pub struct ProviderCliStatusCache {
mut:
	mu                &sync.Mutex
	statuses          []ProviderCliStatus
	loaded            bool
	expires_at        i64
	override_set      bool
	override_statuses []ProviderCliStatus
}

fn new_provider_cli_status_cache() &ProviderCliStatusCache {
	return &ProviderCliStatusCache{
		mu: sync.new_mutex()
	}
}

fn (mut cache ProviderCliStatusCache) has_override() bool {
	cache.mu.lock()
	defer { cache.mu.unlock() }
	return cache.override_set
}

fn (mut cache ProviderCliStatusCache) set_override(statuses []ProviderCliStatus) {
	cache.mu.lock()
	defer { cache.mu.unlock() }
	cache.override_set = true
	cache.override_statuses = statuses.clone()
}

fn (mut cache ProviderCliStatusCache) get(force_refresh bool) []ProviderCliStatus {
	now := time.now().unix()
	cache.mu.lock()
	if cache.override_set {
		snapshot := cache.override_statuses.clone()
		cache.mu.unlock()
		return snapshot
	}
	if !force_refresh && cache.loaded && now < cache.expires_at {
		snapshot := cache.statuses.clone()
		cache.mu.unlock()
		return snapshot
	}
	cache.mu.unlock()
	fresh := provider_cli_statuses()
	refreshed_at := time.now().unix()
	cache.mu.lock()
	defer { cache.mu.unlock() }
	if cache.override_set {
		return cache.override_statuses.clone()
	}
	cache.statuses = fresh
	cache.loaded = true
	cache.expires_at = refreshed_at + provider_cli_status_cache_ttl_seconds
	return cache.statuses.clone()
}
