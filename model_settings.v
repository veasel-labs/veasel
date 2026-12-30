module main

import json2
import os
import net.urllib
import sync

pub struct ModelProviderInfo {
pub:
	id                string
	name              string
	description       string
	protocol          string
	base_url          string
	environment_key   string
	documentation_url string
	requires_api_key  bool = true
}

fn model_provider_info(provider string) ?ModelProviderInfo {
	for info in model_provider_catalog() {
		if info.id == provider { return info }
	}
	return none
}

struct ModelProfile {
pub:
	model             string
	base_url          string
	api_key           string
	max_output_tokens int
	reasoning_effort  string @[json: 'reasoning_effort'; omitempty]
	// True when the key lives in the OS keychain: the JSON then carries this
	// reference instead of the secret (see secret_store.v).
	key_in_keychain bool
}

struct PersistedModelSettings {
mut:
	active_provider string
	profiles        map[string]ModelProfile
	secret_store    string @[omitempty]
	migration_note  string @[omitempty]
}

pub struct ModelSettingsView {
pub:
	profiles  map[string]ModelProfileView
	providers []ModelProviderInfo
	// Where saved provider keys live: `keychain` (OS credential store) or
	// `file` (explicit VEASEL_SECRET_STORE=file opt-in, owner-only 0600).
	secret_store string
	// Non-empty when saved keys cannot be used right now (locked/missing
	// keychain, interrupted migration). Never contains a secret.
	secret_store_error string @[omitempty]
pub mut:
	active_provider      string
	configured_providers []string
	// Effective model resolved by model_config (e.g. saved profile model, env
	// model, or 'default' for an auto-detected local CLI harness).
	active_model string @[omitempty]
	// Where active_provider came from: 'saved', 'env', 'auto-cli', or ''.
	active_provider_source string @[omitempty]
	// Discovered local installed CLI harnesses (Claude Code, Codex, OpenCode,
	// Muse, Cursor Agent) with honest verification state and launchability.
	cli_providers []ProviderCliStatus @[omitempty]
	// True only when the same resolution a chat turn uses (saved profile,
	// environment, or ready local CLI harness) yields a usable provider and model.
	// Set by App.model_settings_view; state.view alone leaves it false.
	model_ready bool
}

pub struct ModelProfileView {
pub:
	model             string
	base_url          string
	api_key_saved     bool
	max_output_tokens int
	reasoning_effort  string @[json: 'reasoning_effort'; omitempty]
}

struct ModelSettingsInput {
pub:
	provider          string
	model             string
	base_url          string
	api_key           string
	clear_api_key     bool
	max_output_tokens ?int
	reasoning_effort  ?string @[json: 'reasoning_effort'; omitempty]
}

// ModelCatalogInput lets a client discover models before saving a provider
// profile. Credentials are accepted only in the request body and are never
// persisted by this operation.
struct ModelCatalogInput {
pub:
	provider      string
	base_url      string
	api_key       string
	clear_api_key bool
}

@[heap]
pub struct ModelSettingsState {
mut:
	mu       sync.Mutex
	path     string
	settings PersistedModelSettings
	// Secret handling (secret_store.v / model_secrets.v).
	mode                string // keychain | file
	backend             SecretBackend
	scope               string
	secret_error        string
	unavailable         map[string]bool // providers whose saved key cannot be loaded now
	plaintext_on_disk   map[string]bool // providers still holding a plaintext key in the JSON
	last_secret_attempt i64
}

pub fn new_model_settings_state(path string) &ModelSettingsState {
	mut mode := parse_secret_store_mode(os.getenv('VEASEL_SECRET_STORE'))
	$if test {
		// Unit tests must never reach a real OS keyring: default to the file
		// store unless a test asks otherwise via VEASEL_SECRET_STORE.
		if os.getenv('VEASEL_SECRET_STORE') == '' {
			mode = 'file'
		}
	}
	return new_model_settings_state_with(path, mode, native_secret_backend())
}

fn new_model_settings_state_with(path string, requested_mode string, backend SecretBackend) &ModelSettingsState {
	// With no settings path nothing is persisted, so no secret is at rest.
	mut mode := if path == '' || requested_mode == 'file' { 'file' } else { 'keychain' }
	mut chosen := backend
	if requested_mode == 'invalid' && path != '' {
		chosen = UnavailableSecretBackend{
			reason: 'VEASEL_SECRET_STORE must be `keychain` or `file`'
		}
		mode = 'keychain'
	}
	mut state := &ModelSettingsState{
		path:     path
		settings: PersistedModelSettings{
			active_provider: 'openai-compatible'
			profiles:        map[string]ModelProfile{}
		}
		mode:     mode
		backend:  chosen
		scope:    if path != '' { secret_account_scope(path) } else { '' }
	}
	state.load_from_disk()
	state.sync_secrets()
	return state
}

fn is_launchable_cli_provider(provider string) bool {
	spec := provider_cli_by_id(provider) or { return false }
	return spec.launch_blocked_reason.len == 0 && spec.protocol != 'unknown'
		&& spec.permission_modes.len > 0
}

fn (mut state ModelSettingsState) load_from_disk() {
	state.plaintext_on_disk = map[string]bool{}
	if state.path == '' || !os.is_file(state.path) {
		return
	}
	loaded := json2.decode[PersistedModelSettings](os.read_file(state.path) or { '' }) or { return }
	if loaded.active_provider in supported_model_providers
		|| is_launchable_cli_provider(loaded.active_provider)
		|| is_llama_v_provider(loaded.active_provider) {
		state.settings = loaded
		for provider, profile in loaded.profiles {
			if profile.api_key.len > 0 {
				state.plaintext_on_disk[provider] = true
			}
		}
	}
}

fn (mut state ModelSettingsState) view() ModelSettingsView {
	state.mu.lock()
	defer { state.mu.unlock() }
	state.retry_secret_sync()
	mut profiles := map[string]ModelProfileView{}
	for provider, profile in state.settings.profiles {
		max_output_tokens := if valid_max_output_tokens(profile.max_output_tokens) {
			profile.max_output_tokens
		} else {
			0
		}
		profiles[provider] = ModelProfileView{
			model:             profile.model
			base_url:          profile.base_url
			api_key_saved:     profile.api_key.len > 0 || profile.key_in_keychain
				|| state.unavailable[provider]
			max_output_tokens: max_output_tokens
			reasoning_effort:  profile.reasoning_effort
		}
	}
	mut configured_providers := []string{}
	for info in model_provider_catalog() {
		profile := state.settings.profiles[info.id] or { ModelProfile{} }
		// Saved profile keys win over environment variables for the same provider.
		api_key := if state.unavailable[info.id] {
			// A saved key that cannot be loaded must not silently yield to
			// an environment key (fail closed).
			''
		} else if profile.api_key.trim_space().len > 0 {
			profile.api_key
		} else {
			non_empty_environment_value('VEASEL_MODEL_API_KEY') or {
				non_empty_environment_value(info.environment_key) or { '' }
			}
		}
		if api_key.trim_space().len > 0 {
			configured_providers << info.id
		}
	}
	if llama_v_provider_id in state.settings.profiles
		&& llama_v_provider_id !in configured_providers {
		configured_providers << llama_v_provider_id
	}
	return ModelSettingsView{
		active_provider:      state.settings.active_provider
		profiles:             profiles
		providers:            model_provider_catalog()
		configured_providers: configured_providers
		secret_store:         state.mode
		secret_store_error:   state.secret_error
	}
}

fn (mut state ModelSettingsState) update(input ModelSettingsInput) ! {
	provider := input.provider.trim_space()
	if spec := provider_cli_by_id(provider) {
		if provider !in supported_model_providers {
			if spec.launch_blocked_reason.len > 0 {
				return error(spec.launch_blocked_reason)
			}
			if !is_launchable_cli_provider(provider) {
				return error('unsupported model provider')
			}
		}
	}
	is_llama_v := is_llama_v_provider(provider)
	cli_mode := is_launchable_cli_provider(provider)
		&& (provider !in supported_model_providers
			|| (input.base_url.trim_space().len == 0 && input.api_key.trim_space().len == 0))
	local_no_key := cli_mode || is_llama_v
	if !local_no_key && provider !in supported_model_providers {
		return error('unsupported model provider')
	}
	model := if local_no_key && input.model.trim_space().len == 0 {
		'default'
	} else {
		input.model.trim_space()
	}
	if is_llama_v {
		validate_llama_v_model_ref(model)!
	}
	base_url := if local_no_key { '' } else { secure_endpoint(input.base_url)! }
	if model.len == 0 || model.len > 200 || input.base_url.len > 2_048 || input.api_key.len > 4_096
		|| model_settings_text_has_unsafe_controls(model)
		|| model_settings_text_has_unsafe_controls(input.api_key) {
		return error('model settings are invalid')
	}
	state.mu.lock()
	defer { state.mu.unlock() }
	state.retry_secret_sync()
	if state.plaintext_on_disk.len > 0 && state.mode == 'keychain' {
		// An unfinished migration still owns the plaintext keys in the JSON;
		// rewriting the file now could destroy them before they are safe.
		return error(state.secret_error)
	}
	previous := state.settings.profiles[provider] or { ModelProfile{} }
	max_output_tokens := input.max_output_tokens or { previous.max_output_tokens }
	if !valid_max_output_tokens(max_output_tokens) {
		return error('model settings are invalid')
	}
	reasoning_effort := if req_effort := input.reasoning_effort {
		normalize_reasoning_effort(req_effort)!
	} else {
		previous.reasoning_effort
	}
	mut keep := false
	mut key := ''
	if local_no_key {
		// Local CLI harnesses and llama-v manage execution locally and never store
		// HTTP API keys inside Veasel model profiles.
		key = ''
	} else if input.clear_api_key {
		key = ''
	} else if input.api_key.len > 0 {
		key = input.api_key
	} else if model_endpoints_match(if previous.base_url.len > 0 {
		previous.base_url
	} else {
		trusted_catalog_endpoint(provider)
	}, base_url) || model_endpoints_match(trusted_catalog_endpoint(provider), base_url) {
		key = previous.api_key
		keep = true
	}
	// else: a saved key never follows the profile to a different endpoint.
	account := model_secret_account(state.scope, provider)
	mut flag := false
	if keep {
		// Unchanged key. If it is saved but currently unreadable, the
		// reference is preserved untouched.
		flag = if state.mode == 'keychain' {
			previous.key_in_keychain || key.len > 0
		} else {
			previous.key_in_keychain && key.len == 0
		}
	} else if key.len > 0 && state.mode == 'keychain' {
		// Keychain first, verified by read-back, THEN the JSON reference.
		state.keychain_write_verified(account, key)!
		flag = true
	}
	mut profiles := state.settings.profiles.clone()
	profiles[provider] = ModelProfile{
		model:             model
		base_url:          base_url
		api_key:           key
		key_in_keychain:   flag
		max_output_tokens: max_output_tokens
		reasoning_effort:  reasoning_effort
	}
	updated := PersistedModelSettings{
		active_provider: provider
		profiles:        profiles
	}
	state.persist(updated) or {
		if !keep && key.len > 0 && state.mode == 'keychain' {
			// Undo the keychain write so disk and keychain agree.
			if previous.api_key.len > 0 {
				state.backend.set(account, previous.api_key) or {}
			} else {
				state.backend.delete(account) or {}
			}
		}
		return err
	}
	state.settings = updated
	if !keep && previous.key_in_keychain && key.len == 0 {
		// Key removed or dropped (clear / endpoint change): remove the stored
		// secret only after the JSON no longer references it.
		state.backend.delete(account) or { return error(with_keychain_hint(err.msg())) }
	} else if !keep && key.len > 0 && state.mode == 'file' && previous.key_in_keychain {
		state.backend.delete(account) or {}
	}
	if !keep {
		state.unavailable.delete(provider)
	}
}

fn (state &ModelSettingsState) persist(settings PersistedModelSettings) ! {
	if state.path == '' { return }
	mut profiles := map[string]ModelProfile{}
	for provider, profile in settings.profiles {
		profiles[provider] = if state.mode == 'keychain' {
			ModelProfile{
				...profile
				api_key:         ''
				key_in_keychain: profile.api_key.len > 0 || profile.key_in_keychain
			}
		} else {
			profile
		}
	}
	payload := PersistedModelSettings{
		active_provider: settings.active_provider
		profiles:        profiles
		secret_store:    state.mode
	}
	ensure_directory(os.dir(state.path))!
	write_private_file_atomic(state.path, json2.encode(payload))!
}

// write_private_file_atomic replaces `path` with `contents`, readable only by
// the owner from the moment the file exists:
//   * a stale or attacker-planted `<path>.tmp` (including a symlink) is removed
//     first, so the write can never be redirected onto another file;
//   * the temp file is created with mode 0600 (open(2) mode, so there is no
//     write-then-chmod window), then chmod'd and verified to be exactly 0600;
//   * rename(2) replaces the target (and any symlink at it) atomically.
// Any failure returns an error and deletes the temp file (fail closed).
// Windows has no POSIX mode bits: the file inherits the ACL of its parent
// directory, which is not checked here. See docs/security/threat-model.md.
fn write_private_file_atomic(path string, contents string) ! {
	temporary_path := '${path}.tmp'
	if os.exists(temporary_path) || os.is_link(temporary_path) {
		os.rm(temporary_path)!
	}
	write_private_file(temporary_path, contents) or {
		os.rm(temporary_path) or {}
		return err
	}
	os.mv(temporary_path, path) or {
		os.rm(temporary_path) or {}
		return err
	}
}

// trusted_catalog_endpoint returns the catalog base URL for a provider, or ''.
fn trusted_catalog_endpoint(provider string) string {
	info := model_provider_info(provider) or { return '' }
	return info.base_url
}

fn model_endpoint_is_trusted_for_stored_key(provider string, endpoint string, saved_endpoint string) bool {
	if model_endpoints_match(trusted_catalog_endpoint(provider), endpoint)
		|| model_endpoints_match(saved_endpoint, endpoint) {
		return true
	}
	if operator_endpoint := non_empty_environment_value('VEASEL_MODEL_BASE_URL') {
		return model_endpoints_match(operator_endpoint, endpoint)
	}
	return false
}

fn model_endpoints_match(a string, b string) bool {
	left := a.trim_space().trim_right('/')
	right := b.trim_space().trim_right('/')
	if left.len == 0 || right.len == 0 {
		return false
	}
	pa := urllib.parse(left) or { return false }
	pb := urllib.parse(right) or { return false }
	return pa.scheme.to_lower() == pb.scheme.to_lower() && pa.host.to_lower() == pb.host.to_lower()
		&& pa.path == pb.path
}

fn write_private_file(path string, contents string) ! {
	mut file := os.open_file(path, 'w', 0o600)!
	defer { file.close() }
	$if !windows {
		os.chmod(path, 0o600)!
		if int(os.inode(path).bitmask()) & 0o777 != 0o600 {
			return error('private file permissions could not be enforced')
		}
	}
	file.write_string(contents)!
}

fn (app &App) cli_autodetect_enabled() bool {
	if os.getenv('VEASEL_DISABLE_CLI_AUTODETECT') == '1' {
		return false
	}
	mut cache := app.cli_provider_cache
	$if test {
		return cache.has_override() || os.getenv('VEASEL_ENABLE_CLI_AUTODETECT_IN_TESTS') == '1'
	}
	return true
}

fn (app &App) cached_provider_cli_statuses() []ProviderCliStatus {
	if !app.cli_autodetect_enabled() {
		return []ProviderCliStatus{}
	}
	mut cache := app.cli_provider_cache
	return cache.get(false)
}

fn (app &App) auto_detected_cli_provider() ?ProviderCliStatus {
	return preferred_ready_cli_provider(app.cached_provider_cli_statuses())
}

fn (app &App) can_fallback_to_auto_cli(has_profiles bool, active_provider string, env_provider string) bool {
	if env_provider.len > 0 || os.getenv('VEASEL_MODEL_API_KEY').trim_space().len > 0 {
		return false
	}
	if !has_profiles {
		return true
	}
	// If the saved active profile has no stored credential (for example, a
	// previous API provider profile whose key was never saved or was cleared,
	// while the OS keychain is healthy), fall back to an authenticated local
	// CLI harness instead of failing every prompt with HTTP 503.
	// Never fall back when a saved key exists but the keychain is unavailable
	// (fail closed).
	if is_llama_v_provider(active_provider) {
		return false
	}
	mut state := app.model_settings
	state.mu.lock()
	defer { state.mu.unlock() }
	if state.unavailable[active_provider] {
		return false
	}
	profile := state.settings.profiles[active_provider] or { ModelProfile{} }
	return profile.api_key.trim_space().len == 0 && !profile.key_in_keychain
}

fn (app &App) model_config() !ModelConfig {
	mut state := app.model_settings
	state.mu.lock()
	has_profiles := state.settings.profiles.len > 0
	active_provider := state.settings.active_provider
	state.mu.unlock()
	env_provider := os.getenv('VEASEL_MODEL_PROVIDER').trim_space()
	env_model := os.getenv('VEASEL_MODEL').trim_space()
	provider := if has_profiles {
		active_provider
	} else if env_provider.len > 0 {
		env_provider
	} else {
		active_provider
	}
	config := app.provider_model_config(provider, env_model) or {
		if app.can_fallback_to_auto_cli(has_profiles, active_provider, env_provider) {
			if cli := app.auto_detected_cli_provider() {
				return ModelConfig{
					provider: cli.id
					model:    if env_model.len > 0 && env_model.len <= 200
						&& !model_settings_text_has_unsafe_controls(env_model) {
						env_model
					} else {
						'default'
					}
				}
			}
		}
		return err
	}
	if config.model.trim_space().len == 0 || config.model.len > 200 {
		if app.can_fallback_to_auto_cli(has_profiles, active_provider, env_provider) {
			if cli := app.auto_detected_cli_provider() {
				return ModelConfig{
					provider: cli.id
					model:    'default'
				}
			}
		}
		return error('model is not configured')
	}
	return config
}

// model_settings_view is the client-facing settings payload: the redacted
// state view plus whether a chat turn could actually run right now, judged
// by model_config itself so the answer can never drift from turn behavior.
fn (app &App) model_settings_view() ModelSettingsView {
	mut state := app.model_settings
	mut view := state.view()
	cli_statuses := app.cached_provider_cli_statuses()
	if cli_statuses.len > 0 {
		view.cli_providers = cli_statuses
		for cli in ready_cli_providers(cli_statuses) {
			if cli.id !in view.configured_providers {
				view.configured_providers << cli.id
			}
		}
	}
	state.mu.lock()
	has_profiles := state.settings.profiles.len > 0
	saved_active := state.settings.active_provider
	state.mu.unlock()
	config := app.model_config() or { return view }
	view.model_ready = true
	view.active_provider = config.provider
	view.active_model = config.model
	if has_profiles && config.provider == saved_active {
		view.active_provider_source = 'saved'
	} else if os.getenv('VEASEL_MODEL_PROVIDER').trim_space().len > 0 {
		view.active_provider_source = 'env'
	} else if cli := preferred_ready_cli_provider(cli_statuses) {
		if cli.id == config.provider {
			view.active_provider_source = 'auto-cli'
		} else {
			view.active_provider_source = 'env'
		}
	} else {
		view.active_provider_source = 'env'
	}
	return view
}

fn (app &App) model_config_for_session(session_id string) !ModelConfig {
	mut config := app.model_config()!
	config.session_id = session_id
	return config
}

fn (app &App) provider_model_config(provider string, fallback_model string) !ModelConfig {
	return app.resolve_provider_model_config(provider, fallback_model, '', '', false)
}

// provider_model_config_for_target resolves credentials and endpoint settings
// from the configured provider profile while honoring an explicit per-run
// model selection. Provider/model overrides never mutate the global active
// profile.
fn (app &App) provider_model_config_for_target(provider string, model string) !ModelConfig {
	selected_model := model.trim_space()
	if selected_model.len == 0 || selected_model.len > 200
		|| model_settings_text_has_unsafe_controls(selected_model) {
		return error('selected model is invalid')
	}
	configured := app.resolve_provider_model_config(provider, '', '', '', false)!
	return ModelConfig{
		provider:          configured.provider
		base_url:          configured.base_url
		model:             selected_model
		api_key:           configured.api_key
		max_output_tokens: configured.max_output_tokens
		reasoning_effort:  configured.reasoning_effort
	}
}

fn (app &App) profile_reasoning_effort(provider string) string {
	norm := normalize_cli_provider_target(provider)
	if norm.len == 0 {
		return ''
	}
	mut state := app.model_settings
	state.mu.lock()
	defer { state.mu.unlock() }
	profile := state.settings.profiles[norm] or { return '' }
	return normalize_reasoning_effort(profile.reasoning_effort) or { '' }
}

fn (app &App) provider_catalog_model_config(input ModelCatalogInput) !ModelConfig {
	if input.provider.trim_space().len == 0 || input.provider.len > 100 || input.base_url.len > 2_048
		|| input.api_key.len > 4_096 {
		return error('model catalog request is invalid')
	}
	return app.resolve_provider_model_config(input.provider, '', input.base_url, input.api_key,
		input.clear_api_key)
}

fn (app &App) resolve_provider_model_config(provider string, fallback_model string, endpoint_override string,
	key_override string, clear_saved_key bool) !ModelConfig {
	mut state := app.model_settings
	state.mu.lock()
	state.retry_secret_sync()
	profile := state.settings.profiles[provider] or { ModelProfile{} }
	key_unavailable := state.unavailable[provider]
	secret_error := state.secret_error
	state.mu.unlock()
	model := if profile.model.len > 0 { profile.model } else { fallback_model }
	// Installed-CLI providers (ADR-0001 dual plane) have no HTTP endpoint
	// or API key: auth lives in the CLI itself. Resolve them here so they
	// are selectable exactly like catalog providers; the turn dispatch
	// routes them to the CLI runner, never to the HTTP adapters.
	if _ := provider_cli_by_id(provider) {
		cli_model := model.trim_space()
		if cli_model.len > 200 || model_settings_text_has_unsafe_controls(cli_model) {
			return error('model settings are invalid')
		}
		return ModelConfig{
			provider:         provider
			model:            if cli_model.len > 0 { cli_model } else { 'default' }
			reasoning_effort: profile.reasoning_effort
		}
	}
	if is_llama_v_provider(provider) {
		resolved_llama_model := if model.trim_space().len > 0 {
			model.trim_space()
		} else {
			'default'
		}
		if resolved_llama_model.len > 200
			|| model_settings_text_has_unsafe_controls(resolved_llama_model) {
			return error('model settings are invalid')
		}
		validate_llama_v_model_ref(resolved_llama_model)!
		return ModelConfig{
			provider:          llama_v_provider_id
			model:             resolved_llama_model
			max_output_tokens: if valid_max_output_tokens(profile.max_output_tokens)
				&& profile.max_output_tokens > 0 {
				profile.max_output_tokens
			} else {
				0
			}
			reasoning_effort:  profile.reasoning_effort
		}
	}
	if key_unavailable && key_override.len == 0 && !clear_saved_key {
		// Fail closed: never fall through to another credential source.
		return error(secret_error)
	}
	base_url := if endpoint_override.trim_space().len > 0 {
		endpoint_override
	} else if profile.base_url.len > 0 {
		profile.base_url
	} else {
		os.getenv_opt('VEASEL_MODEL_BASE_URL') or {
			info := model_provider_info(provider) or { return error('unsupported model provider') }
			info.base_url
		}
	}
	info := model_provider_info(provider) or { return error('unsupported model provider') }
	// Credential-to-endpoint binding: a saved or environment key is attached
	// only when the effective endpoint is one the operator already trusts for
	// this provider (catalog default, saved profile endpoint, or the operator's
	// VEASEL_MODEL_BASE_URL). Any other endpoint needs its own key in the same
	// request; the stored key is never sent there.
	// A saved key is bound to the endpoint it was saved with (the update path
	// drops it when that endpoint changes). An environment key is bound ONLY to
	// the catalog/operator endpoint: a caller who saves their own endpoint must
	// never receive it, so the saved endpoint does not make it trusted.
	trusted := model_endpoint_is_trusted_for_stored_key(provider, base_url, profile.base_url)
	env_trusted := model_endpoint_is_trusted_for_stored_key(provider, base_url, '')
	// Precedence: transient override → saved profile key → environment → none.
	// Clearing a saved key intentionally falls back to environment only.
	environment_key := if env_trusted { provider_api_key(provider) or { '' } } else { '' }
	api_key := if key_override.len > 0 {
		key_override
	} else if clear_saved_key {
		environment_key
	} else if trusted && profile.api_key.trim_space().len > 0 {
		profile.api_key
	} else {
		environment_key
	}
	if info.requires_api_key && api_key.trim_space().len == 0 {
		if !trusted {
			return error('model credentials are not configured for ${provider} at this endpoint; enter an API key with the custom endpoint (saved credentials are only used with their own endpoint)')
		}
		return error('model credentials are not configured for ${provider}')
	}
	// Empty model is allowed here so catalog discovery can resolve credentials
	// and endpoints before a model ID is chosen. model_config() still rejects
	// an empty model before any completion request.
	resolved_model := model.trim_space()
	if resolved_model.len > 200 || model_settings_text_has_unsafe_controls(resolved_model)
		|| model_settings_text_has_unsafe_controls(api_key) {
		return error('model settings are invalid')
	}
	return ModelConfig{
		provider:          provider
		base_url:          secure_endpoint(base_url)!
		model:             resolved_model
		api_key:           api_key
		max_output_tokens: effective_max_output_tokens(provider, profile.max_output_tokens)
		reasoning_effort:  profile.reasoning_effort
	}
}

fn effective_max_output_tokens(provider string, configured int) int {
	if valid_max_output_tokens(configured) && configured > 0 {
		return configured
	}
	if provider == 'meta' {
		// Meta Responses omits max_output_tokens so the provider applies its own limit.
		return 0
	}
	return max_model_output_tokens
}

fn model_settings_text_has_unsafe_controls(value string) bool {
	for c in value {
		if c < 32 || c == 127 {
			return true
		}
	}
	return false
}

fn valid_max_output_tokens(value int) bool {
	return value == 0 || value >= min_configured_output_tokens
		&& value <= max_configured_output_tokens
}

const no_model_configured_message = 'No model provider is configured. Run `veasel config model set --provider <id> --model <name> --api-key <key>`, or set VEASEL_MODEL_PROVIDER, VEASEL_MODEL and VEASEL_MODEL_API_KEY, then retry.'

fn (app &App) configured_model() ?string {
	config := app.model_config() or { return none }
	return config.model
}
