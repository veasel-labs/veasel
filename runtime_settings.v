module main

import json2
import math
import os
import sync

pub const valid_shell_sandbox_networks = ['deny', 'allow']
pub const valid_sandbox_providers = ['os', 'docker', 'podman', 'apple-container']
pub const valid_mcp_stdio_sandboxes = ['auto', 'off']
pub const valid_exthost_runtimes = ['auto', 'bun', 'node', 'disabled']
pub const valid_legacy_skill_sources = ['agents', 'claude', 'codex', 'cursor', 'opencode', 'gemini',
	'pi', 'qwen', 'copilot']
const include_legacy_user_skill_roots_env = 'VEASEL_INCLUDE_LEGACY_USER_SKILL_ROOTS'
const legacy_skill_sources_env = 'VEASEL_LEGACY_SKILL_SOURCES'
pub const max_runtime_token_budget = 10_000_000
pub const max_runtime_cost_budget_usd = 1000.0
pub const max_runtime_mcp_lazy_threshold = 500
pub const default_runtime_mcp_lazy_threshold = 24

struct PersistedRuntimeSettings {
mut:
	shell_sandbox_network           string = 'deny'
	sandbox_provider                string = 'os'
	mcp_stdio_sandbox               string = 'auto'
	architect_model                 string
	editor_model                    string
	prompt_caching                  bool = true
	session_compaction_summarizer   bool = true
	parent_token_budget             int
	child_token_budget              int
	parent_cost_budget_usd          f64
	child_cost_budget_usd           f64
	allow_unpriced_models           bool = true
	mcp_lazy_discovery              bool = true
	mcp_lazy_threshold              int
	exthost_runtime                 string = 'auto'
	include_legacy_user_skill_roots bool   = true
	legacy_skill_sources            []string
}

pub struct RuntimeSettingsInput {
pub:
	shell_sandbox_network           ?string
	sandbox_provider                ?string
	mcp_stdio_sandbox               ?string
	architect_model                 ?string
	editor_model                    ?string
	prompt_caching                  ?bool
	session_compaction_summarizer   ?bool
	parent_token_budget             ?int
	child_token_budget              ?int
	parent_cost_budget_usd          ?f64
	child_cost_budget_usd           ?f64
	allow_unpriced_models           ?bool
	mcp_lazy_discovery              ?bool
	mcp_lazy_threshold              ?int
	exthost_runtime                 ?string
	include_legacy_user_skill_roots ?bool
	legacy_skill_sources            ?[]string
}

pub struct RuntimeSettingsView {
pub:
	shell_sandbox_network                     string
	sandbox_provider                          string
	mcp_stdio_sandbox                         string
	architect_model                           string
	editor_model                              string
	prompt_caching                            bool
	session_compaction_summarizer             bool
	parent_token_budget                       int
	child_token_budget                        int
	parent_cost_budget_usd                    f64
	child_cost_budget_usd                     f64
	allow_unpriced_models                     bool
	mcp_lazy_discovery                        bool
	mcp_lazy_threshold                        int
	exthost_runtime                           string
	include_legacy_user_skill_roots           bool
	legacy_skill_sources                      []string
	effective_shell_sandbox_network           string
	effective_sandbox_provider                string
	effective_mcp_stdio_sandbox               string
	effective_architect_model                 string
	effective_editor_model                    string
	effective_prompt_caching                  bool
	effective_session_compaction_summarizer   bool
	effective_parent_token_budget             int
	effective_child_token_budget              int
	effective_parent_cost_budget_usd          f64
	effective_child_cost_budget_usd           f64
	effective_allow_unpriced_models           bool
	effective_mcp_lazy_discovery              bool
	effective_mcp_lazy_threshold              int
	effective_exthost_runtime                 string
	effective_include_legacy_user_skill_roots bool
	effective_legacy_skill_sources            []string
	env_overrides                             []string
}

@[heap]
pub struct RuntimeSettingsState {
mut:
	mu       sync.Mutex
	path     string
	settings PersistedRuntimeSettings
}

@[heap]
struct LiveRuntimeSettingsBridge {
mut:
	mu    sync.RwMutex
	state &RuntimeSettingsState = unsafe { nil }
}

const live_runtime_settings = &LiveRuntimeSettingsBridge{}

fn live_runtime_settings_bridge() &LiveRuntimeSettingsBridge {
	return unsafe { live_runtime_settings }
}

fn (mut bridge LiveRuntimeSettingsBridge) bind(state &RuntimeSettingsState) {
	bridge.mu.lock()
	bridge.state = unsafe { state }
	bridge.mu.unlock()
}

fn (mut bridge LiveRuntimeSettingsBridge) unbind(state &RuntimeSettingsState) {
	bridge.mu.lock()
	if bridge.state == unsafe { state } {
		bridge.state = unsafe { nil }
	}
	bridge.mu.unlock()
}

fn (mut bridge LiveRuntimeSettingsBridge) active_snapshot() (bool, PersistedRuntimeSettings) {
	bridge.mu.rlock()
	mut state := bridge.state
	bridge.mu.runlock()
	if state == unsafe { nil } {
		return false, PersistedRuntimeSettings{}
	}
	return true, state.snapshot()
}

fn live_runtime_settings_snapshot() (bool, PersistedRuntimeSettings) {
	mut bridge := live_runtime_settings_bridge()
	return bridge.active_snapshot()
}

pub fn new_runtime_settings_state(path string) &RuntimeSettingsState {
	mut state := &RuntimeSettingsState{
		path:     path
		settings: PersistedRuntimeSettings{}
	}
	state.load_from_disk()
	return state
}

fn runtime_json_str(val json2.Any, key string) !string {
	match val {
		string { return val }
		else { return error('${key} must be a string') }
	}
}

fn runtime_json_bool(val json2.Any, key string) !bool {
	match val {
		bool { return val }
		else { return error('${key} must be a boolean') }
	}
}

fn runtime_json_int(val json2.Any, key string) !int {
	match val {
		int {
			return val
		}
		i64 {
			if val < min_int || val > max_int {
				return error('${key} is out of integer range')
			}
			return int(val)
		}
		u64 {
			if val > u64(max_int) {
				return error('${key} is out of integer range')
			}
			return int(val)
		}
		f64 {
			if math.is_nan(val) || math.is_inf(val, 0) || val < f64(min_int) || val > f64(max_int) {
				return error('${key} is out of integer range')
			}
			iv := int(val)
			if f64(iv) != val {
				return error('${key} must be an integer')
			}
			return iv
		}
		else {
			return error('${key} must be an integer')
		}
	}
}

fn runtime_json_f64(val json2.Any, key string) !f64 {
	match val {
		f64 { return val }
		int { return f64(val) }
		i64 { return f64(val) }
		u64 { return f64(val) }
		else { return error('${key} must be a number') }
	}
}

fn runtime_json_str_list(val json2.Any, key string) ![]string {
	match val {
		[]json2.Any {
			mut out := []string{cap: val.len}
			for item in val {
				if item !is string {
					return error('${key} entries must be strings')
				}
				out << item as string
			}
			return out
		}
		else {
			return error('${key} must be an array of strings')
		}
	}
}

fn decode_runtime_settings_input(raw string) !RuntimeSettingsInput {
	m := json2.decode[map[string]json2.Any](raw) or {
		return error('runtime settings request must be a JSON object')
	}
	mut shell_sandbox_network := ?string(none)
	if val := m['shell_sandbox_network'] {
		shell_sandbox_network = runtime_json_str(val, 'shell_sandbox_network')!
	}
	mut sandbox_provider := ?string(none)
	if val := m['sandbox_provider'] {
		sandbox_provider = runtime_json_str(val, 'sandbox_provider')!
	}
	mut mcp_stdio_sandbox := ?string(none)
	if val := m['mcp_stdio_sandbox'] {
		mcp_stdio_sandbox = runtime_json_str(val, 'mcp_stdio_sandbox')!
	}
	mut architect_model := ?string(none)
	if val := m['architect_model'] {
		architect_model = runtime_json_str(val, 'architect_model')!
	}
	mut editor_model := ?string(none)
	if val := m['editor_model'] {
		editor_model = runtime_json_str(val, 'editor_model')!
	}
	mut prompt_caching := ?bool(none)
	if val := m['prompt_caching'] {
		prompt_caching = runtime_json_bool(val, 'prompt_caching')!
	}
	mut session_compaction_summarizer := ?bool(none)
	if val := m['session_compaction_summarizer'] {
		session_compaction_summarizer = runtime_json_bool(val, 'session_compaction_summarizer')!
	}
	mut parent_token_budget := ?int(none)
	if val := m['parent_token_budget'] {
		parent_token_budget = runtime_json_int(val, 'parent_token_budget')!
	}
	mut child_token_budget := ?int(none)
	if val := m['child_token_budget'] {
		child_token_budget = runtime_json_int(val, 'child_token_budget')!
	}
	mut parent_cost_budget_usd := ?f64(none)
	if val := m['parent_cost_budget_usd'] {
		parent_cost_budget_usd = runtime_json_f64(val, 'parent_cost_budget_usd')!
	}
	mut child_cost_budget_usd := ?f64(none)
	if val := m['child_cost_budget_usd'] {
		child_cost_budget_usd = runtime_json_f64(val, 'child_cost_budget_usd')!
	}
	mut allow_unpriced_models := ?bool(none)
	if val := m['allow_unpriced_models'] {
		allow_unpriced_models = runtime_json_bool(val, 'allow_unpriced_models')!
	}
	mut mcp_lazy_discovery := ?bool(none)
	if val := m['mcp_lazy_discovery'] {
		mcp_lazy_discovery = runtime_json_bool(val, 'mcp_lazy_discovery')!
	}
	mut mcp_lazy_threshold := ?int(none)
	if val := m['mcp_lazy_threshold'] {
		mcp_lazy_threshold = runtime_json_int(val, 'mcp_lazy_threshold')!
	}
	mut exthost_runtime := ?string(none)
	if val := m['exthost_runtime'] {
		exthost_runtime = runtime_json_str(val, 'exthost_runtime')!
	}
	mut include_legacy_user_skill_roots := ?bool(none)
	if val := m['include_legacy_user_skill_roots'] {
		include_legacy_user_skill_roots = runtime_json_bool(val, 'include_legacy_user_skill_roots')!
	}
	mut legacy_skill_sources := ?[]string(none)
	if val := m['legacy_skill_sources'] {
		legacy_skill_sources = runtime_json_str_list(val, 'legacy_skill_sources')!
	}
	return RuntimeSettingsInput{
		shell_sandbox_network:           shell_sandbox_network
		sandbox_provider:                sandbox_provider
		mcp_stdio_sandbox:               mcp_stdio_sandbox
		architect_model:                 architect_model
		editor_model:                    editor_model
		prompt_caching:                  prompt_caching
		session_compaction_summarizer:   session_compaction_summarizer
		parent_token_budget:             parent_token_budget
		child_token_budget:              child_token_budget
		parent_cost_budget_usd:          parent_cost_budget_usd
		child_cost_budget_usd:           child_cost_budget_usd
		allow_unpriced_models:           allow_unpriced_models
		mcp_lazy_discovery:              mcp_lazy_discovery
		mcp_lazy_threshold:              mcp_lazy_threshold
		exthost_runtime:                 exthost_runtime
		include_legacy_user_skill_roots: include_legacy_user_skill_roots
		legacy_skill_sources:            legacy_skill_sources
	}
}

fn normalize_legacy_skill_sources(raw []string) ![]string {
	if raw.len > valid_legacy_skill_sources.len {
		return error('legacy_skill_sources cannot exceed ${valid_legacy_skill_sources.len} entries')
	}
	mut out := []string{cap: raw.len}
	for entry in raw {
		val := entry.trim_space().to_lower()
		if val !in valid_legacy_skill_sources {
			return error('legacy_skill_sources entries must be one of: ${valid_legacy_skill_sources.join(', ')}')
		}
		if val !in out {
			out << val
		}
	}
	return out
}

fn validate_runtime_settings_apply(current PersistedRuntimeSettings, input RuntimeSettingsInput) !PersistedRuntimeSettings {
	mut next := current
	if raw := input.shell_sandbox_network {
		val := raw.trim_space().to_lower()
		if val !in valid_shell_sandbox_networks {
			return error('shell_sandbox_network must be deny or allow')
		}
		next.shell_sandbox_network = val
	}
	if raw := input.sandbox_provider {
		val := raw.trim_space().to_lower()
		if val !in valid_sandbox_providers {
			return error('sandbox_provider must be os, docker, podman, or apple-container')
		}
		next.sandbox_provider = val
	}
	if raw := input.mcp_stdio_sandbox {
		val := raw.trim_space().to_lower()
		if val !in valid_mcp_stdio_sandboxes {
			return error('mcp_stdio_sandbox must be auto or off')
		}
		next.mcp_stdio_sandbox = val
	}
	if raw := input.architect_model {
		trimmed := raw.trim_space()
		if trimmed.len > 0 {
			sanitized := sanitize_routed_model_name(trimmed)
			if sanitized.len == 0 {
				return error('architect_model is invalid')
			}
			next.architect_model = sanitized
		} else {
			next.architect_model = ''
		}
	}
	if raw := input.editor_model {
		trimmed := raw.trim_space()
		if trimmed.len > 0 {
			sanitized := sanitize_routed_model_name(trimmed)
			if sanitized.len == 0 {
				return error('editor_model is invalid')
			}
			next.editor_model = sanitized
		} else {
			next.editor_model = ''
		}
	}
	if val := input.prompt_caching {
		next.prompt_caching = val
	}
	if val := input.session_compaction_summarizer {
		next.session_compaction_summarizer = val
	}
	if val := input.parent_token_budget {
		if val < 0 || val > max_runtime_token_budget {
			return error('parent_token_budget must be between 0 and ${max_runtime_token_budget}')
		}
		next.parent_token_budget = val
	}
	if val := input.child_token_budget {
		if val < 0 || val > max_runtime_token_budget {
			return error('child_token_budget must be between 0 and ${max_runtime_token_budget}')
		}
		next.child_token_budget = val
	}
	effective_parent_tokens := if next.parent_token_budget > 0 {
		i64(next.parent_token_budget)
	} else {
		default_parent_agent_token_budget
	}
	effective_child_tokens := if next.child_token_budget > 0 {
		i64(next.child_token_budget)
	} else {
		default_child_agent_token_budget
	}
	if effective_child_tokens > effective_parent_tokens {
		return error('child_token_budget cannot exceed parent_token_budget')
	}
	if val := input.parent_cost_budget_usd {
		if math.is_nan(val) || math.is_inf(val, 0) || val < 0.0 || val > max_runtime_cost_budget_usd {
			return error('parent_cost_budget_usd must be between 0 and ${max_runtime_cost_budget_usd}')
		}
		next.parent_cost_budget_usd = val
	}
	if val := input.child_cost_budget_usd {
		if math.is_nan(val) || math.is_inf(val, 0) || val < 0.0 || val > max_runtime_cost_budget_usd {
			return error('child_cost_budget_usd must be between 0 and ${max_runtime_cost_budget_usd}')
		}
		next.child_cost_budget_usd = val
	}
	if next.child_cost_budget_usd > 0.0 && next.parent_cost_budget_usd > 0.0
		&& next.child_cost_budget_usd > next.parent_cost_budget_usd {
		return error('child_cost_budget_usd cannot exceed parent_cost_budget_usd')
	}
	if val := input.allow_unpriced_models {
		next.allow_unpriced_models = val
	}
	if val := input.mcp_lazy_discovery {
		next.mcp_lazy_discovery = val
	}
	if val := input.mcp_lazy_threshold {
		if val < 0 || val > max_runtime_mcp_lazy_threshold {
			return error('mcp_lazy_threshold must be between 0 and ${max_runtime_mcp_lazy_threshold}')
		}
		next.mcp_lazy_threshold = val
	}
	if raw := input.exthost_runtime {
		val := raw.trim_space().to_lower()
		if val !in valid_exthost_runtimes {
			return error('exthost_runtime must be auto, bun, node, or disabled')
		}
		next.exthost_runtime = val
	}
	if val := input.include_legacy_user_skill_roots {
		next.include_legacy_user_skill_roots = val
	}
	if raw := input.legacy_skill_sources {
		next.legacy_skill_sources = normalize_legacy_skill_sources(raw)!
	}
	return next
}

fn (mut state RuntimeSettingsState) load_from_disk() {
	if state.path == '' || !os.is_file(state.path) {
		return
	}
	raw := os.read_file(state.path) or { return }
	input := decode_runtime_settings_input(raw) or { return }
	mut next := state.settings
	if v := input.shell_sandbox_network {
		t := v.trim_space().to_lower()
		if t in valid_shell_sandbox_networks {
			next.shell_sandbox_network = t
		}
	}
	if v := input.sandbox_provider {
		t := v.trim_space().to_lower()
		if t in valid_sandbox_providers {
			next.sandbox_provider = t
		}
	}
	if v := input.mcp_stdio_sandbox {
		t := v.trim_space().to_lower()
		if t in valid_mcp_stdio_sandboxes {
			next.mcp_stdio_sandbox = t
		}
	}
	if v := input.architect_model {
		next.architect_model = sanitize_routed_model_name(v)
	}
	if v := input.editor_model {
		next.editor_model = sanitize_routed_model_name(v)
	}
	if v := input.prompt_caching {
		next.prompt_caching = v
	}
	if v := input.session_compaction_summarizer {
		next.session_compaction_summarizer = v
	}
	if v := input.parent_token_budget {
		if v >= 0 && v <= max_runtime_token_budget {
			next.parent_token_budget = v
		}
	}
	if v := input.child_token_budget {
		if v >= 0 && v <= max_runtime_token_budget {
			next.child_token_budget = v
		}
	}
	if v := input.parent_cost_budget_usd {
		if !math.is_nan(v) && !math.is_inf(v, 0) && v >= 0.0 && v <= max_runtime_cost_budget_usd {
			next.parent_cost_budget_usd = v
		}
	}
	if v := input.child_cost_budget_usd {
		if !math.is_nan(v) && !math.is_inf(v, 0) && v >= 0.0 && v <= max_runtime_cost_budget_usd {
			next.child_cost_budget_usd = v
		}
	}
	if v := input.allow_unpriced_models {
		next.allow_unpriced_models = v
	}
	if v := input.mcp_lazy_discovery {
		next.mcp_lazy_discovery = v
	}
	if v := input.mcp_lazy_threshold {
		if v >= 0 && v <= max_runtime_mcp_lazy_threshold {
			next.mcp_lazy_threshold = v
		}
	}
	if v := input.exthost_runtime {
		t := v.trim_space().to_lower()
		if t in valid_exthost_runtimes {
			next.exthost_runtime = t
		}
	}
	if v := input.include_legacy_user_skill_roots {
		next.include_legacy_user_skill_roots = v
	}
	if v := input.legacy_skill_sources {
		if normalized := normalize_legacy_skill_sources(v) {
			next.legacy_skill_sources = normalized
		}
	}
	state.settings = next
}

pub fn (mut state RuntimeSettingsState) snapshot() PersistedRuntimeSettings {
	state.mu.lock()
	defer { state.mu.unlock() }
	return state.settings
}

pub fn (mut state RuntimeSettingsState) update(input RuntimeSettingsInput) !PersistedRuntimeSettings {
	state.mu.lock()
	defer { state.mu.unlock() }
	next := validate_runtime_settings_apply(state.settings, input)!
	if state.path != '' {
		ensure_directory(os.dir(state.path))!
		write_private_file_atomic(state.path, json2.encode(next))!
	}
	state.settings = next
	return next
}

fn runtime_env_nonempty(name string) ?string {
	raw := os.getenv_opt(name) or { return none }
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return none
	}
	return trimmed
}

fn normalize_runtime_sandbox_provider_choice(raw string) string {
	normalized := normalize_sandbox_provider_id(raw)
	return match normalized {
		'docker', 'podman', 'apple-container' { normalized }
		else { 'os' }
	}
}

fn parse_runtime_bool_env(raw string) ?bool {
	val := raw.trim_space().to_lower()
	if val in ['1', 'true', 'yes', 'on'] {
		return true
	}
	if val in ['0', 'false', 'no', 'off'] {
		return false
	}
	return none
}

fn parse_legacy_skill_sources_env(raw string) []string {
	mut out := []string{}
	for part in raw.split(',') {
		val := part.trim_space().to_lower()
		if val in valid_legacy_skill_sources && val !in out {
			out << val
		}
	}
	return out
}

fn effective_skill_discovery_settings() (bool, []string) {
	has_live, live := live_runtime_settings_snapshot()
	mut include_legacy := if has_live { live.include_legacy_user_skill_roots } else { true }
	mut sources := if has_live { live.legacy_skill_sources.clone() } else { []string{} }
	if env_val := runtime_env_nonempty(include_legacy_user_skill_roots_env) {
		if parsed := parse_runtime_bool_env(env_val) {
			include_legacy = parsed
		}
	}
	if env_val := runtime_env_nonempty(legacy_skill_sources_env) {
		sources = parse_legacy_skill_sources_env(env_val)
	}
	return include_legacy, sources
}

fn effective_sandbox_provider_env() string {
	if env_val := runtime_env_nonempty(sandbox_provider_env) {
		return env_val
	}
	has_live, live := live_runtime_settings_snapshot()
	if has_live && live.sandbox_provider != 'os' {
		return live.sandbox_provider
	}
	return ''
}

fn (app &App) effective_model_role_router_config() ModelRoleRouterConfig {
	mut state := app.runtime_settings
	persisted := state.snapshot()
	arch := if env_val := runtime_env_nonempty(architect_model_env) {
		sanitize_routed_model_name(env_val)
	} else {
		sanitize_routed_model_name(persisted.architect_model)
	}
	editor := if env_val := runtime_env_nonempty(editor_model_env) {
		sanitize_routed_model_name(env_val)
	} else {
		sanitize_routed_model_name(persisted.editor_model)
	}
	return ModelRoleRouterConfig{
		architect_model: arch
		editor_model:    editor
	}
}

fn (app &App) effective_mcp_lazy_discovery_config() MCPLazyDiscoveryConfig {
	mut state := app.runtime_settings
	persisted := state.snapshot()
	env_mode := runtime_env_nonempty(mcp_lazy_discovery_env)
	env_thresh := runtime_env_nonempty(mcp_lazy_threshold_env)
	if env_mode != none || env_thresh != none {
		mode_str := env_mode or {
			if persisted.mcp_lazy_discovery { 'auto' } else { 'off' }
		}
		thresh_str := env_thresh or {
			if persisted.mcp_lazy_threshold > 0 {
				'${persisted.mcp_lazy_threshold}'
			} else {
				'${default_runtime_mcp_lazy_threshold}'
			}
		}
		return mcp_lazy_discovery_config_from(mode_str, thresh_str)
	}
	threshold := if persisted.mcp_lazy_threshold > 0 {
		persisted.mcp_lazy_threshold
	} else {
		default_runtime_mcp_lazy_threshold
	}
	return MCPLazyDiscoveryConfig{
		enabled:   persisted.mcp_lazy_discovery
		threshold: threshold
	}
}

fn (app &App) effective_exthost_runtime_mode() ExtensionHostRuntimeMode {
	if env_val := runtime_env_nonempty('VEASEL_EXTHOST_RUNTIME') {
		return parse_exthost_runtime_mode(env_val) or { ExtensionHostRuntimeMode.auto }
	}
	mut state := app.runtime_settings
	persisted := state.snapshot()
	return parse_exthost_runtime_mode(persisted.exthost_runtime) or {
		ExtensionHostRuntimeMode.auto
	}
}

fn (app &App) runtime_settings_view() RuntimeSettingsView {
	mut state := app.runtime_settings
	persisted := state.snapshot()
	mut env_overrides := []string{}

	mut eff_shell_net := persisted.shell_sandbox_network
	if env_val := runtime_env_nonempty(shell_sandbox_network_env) {
		env_overrides << 'shell_sandbox_network'
		eff_shell_net = if approved_shell_sandbox_network_allowed_from(env_val) {
			'allow'
		} else {
			'deny'
		}
	}

	mut eff_sandbox_provider := persisted.sandbox_provider
	if env_val := runtime_env_nonempty(sandbox_provider_env) {
		env_overrides << 'sandbox_provider'
		eff_sandbox_provider = normalize_runtime_sandbox_provider_choice(env_val)
	}

	mut eff_mcp_sandbox := persisted.mcp_stdio_sandbox
	if env_val := runtime_env_nonempty(mcp_stdio_sandbox_mode_env) {
		env_overrides << 'mcp_stdio_sandbox'
		eff_mcp_sandbox = match approved_shell_sandbox_mode_from(env_val) {
			.off { 'off' }
			.auto, .require { 'auto' }
		}
	}

	mut eff_arch := persisted.architect_model
	if env_val := runtime_env_nonempty(architect_model_env) {
		env_overrides << 'architect_model'
		eff_arch = sanitize_routed_model_name(env_val)
	}

	mut eff_editor := persisted.editor_model
	if env_val := runtime_env_nonempty(editor_model_env) {
		env_overrides << 'editor_model'
		eff_editor = sanitize_routed_model_name(env_val)
	}

	mut eff_prompt_caching := persisted.prompt_caching
	env_anth := runtime_env_nonempty(anthropic_prompt_cache_env)
	env_oai := runtime_env_nonempty(openai_prompt_cache_env)
	env_gem := runtime_env_nonempty(gemini_prompt_cache_env)
	if env_anth != none || env_oai != none || env_gem != none {
		env_overrides << 'prompt_caching'
		eff_prompt_caching = anthropic_prompt_cache_enabled() || openai_prompt_cache_enabled()
			|| gemini_prompt_cache_enabled()
	}

	mut eff_compaction := persisted.session_compaction_summarizer
	if env_val := runtime_env_nonempty(compaction_summarizer_env) {
		env_overrides << 'session_compaction_summarizer'
		val := env_val.to_lower()
		eff_compaction = val == 'native' || val == 'llm'
	}

	mut eff_parent_tokens := if persisted.parent_token_budget > 0 {
		persisted.parent_token_budget
	} else {
		int(default_parent_agent_token_budget)
	}
	if _ := runtime_env_nonempty('VEASEL_AGENT_PARENT_TOKEN_BUDGET') {
		env_overrides << 'parent_token_budget'
		if parsed := configured_agent_token_budget('VEASEL_AGENT_PARENT_TOKEN_BUDGET',
			default_parent_agent_token_budget)
		{
			eff_parent_tokens = int(parsed)
		}
	}

	mut eff_child_tokens := if persisted.child_token_budget > 0 {
		persisted.child_token_budget
	} else {
		int(default_child_agent_token_budget)
	}
	if _ := runtime_env_nonempty('VEASEL_AGENT_CHILD_TOKEN_BUDGET') {
		env_overrides << 'child_token_budget'
		if parsed := configured_agent_token_budget('VEASEL_AGENT_CHILD_TOKEN_BUDGET',
			default_child_agent_token_budget)
		{
			eff_child_tokens = int(parsed)
		}
	}

	mut eff_parent_cost := persisted.parent_cost_budget_usd
	if _ := runtime_env_nonempty('VEASEL_AGENT_PARENT_COST_BUDGET_USD') {
		env_overrides << 'parent_cost_budget_usd'
		if parsed := configured_agent_cost_budget('VEASEL_AGENT_PARENT_COST_BUDGET_USD') {
			eff_parent_cost = parsed
		}
	}

	mut eff_child_cost := persisted.child_cost_budget_usd
	if _ := runtime_env_nonempty('VEASEL_AGENT_CHILD_COST_BUDGET_USD') {
		env_overrides << 'child_cost_budget_usd'
		if parsed := configured_agent_cost_budget('VEASEL_AGENT_CHILD_COST_BUDGET_USD') {
			eff_child_cost = parsed
		}
	}

	mut eff_allow_unpriced := persisted.allow_unpriced_models
	if env_val := runtime_env_nonempty('VEASEL_AGENT_COST_BUDGET_ALLOW_UNPRICED') {
		env_overrides << 'allow_unpriced_models'
		eff_allow_unpriced = env_val.to_lower() in ['1', 'true']
	}

	mut eff_lazy_disc := persisted.mcp_lazy_discovery
	if env_val := runtime_env_nonempty(mcp_lazy_discovery_env) {
		env_overrides << 'mcp_lazy_discovery'
		eff_lazy_disc = env_val.to_lower() !in ['0', 'false', 'off', 'no', 'disabled']
	}

	mut eff_lazy_thresh := if persisted.mcp_lazy_threshold > 0 {
		persisted.mcp_lazy_threshold
	} else {
		default_runtime_mcp_lazy_threshold
	}
	if _ := runtime_env_nonempty(mcp_lazy_threshold_env) {
		env_overrides << 'mcp_lazy_threshold'
		cfg := app.effective_mcp_lazy_discovery_config()
		eff_lazy_thresh = cfg.threshold
	}

	mut eff_exthost := persisted.exthost_runtime
	if env_val := runtime_env_nonempty('VEASEL_EXTHOST_RUNTIME') {
		env_overrides << 'exthost_runtime'
		parsed := parse_exthost_runtime_mode(env_val) or { ExtensionHostRuntimeMode.auto }
		eff_exthost = exthost_runtime_mode_label(parsed)
	}

	mut eff_include_legacy := persisted.include_legacy_user_skill_roots
	if env_val := runtime_env_nonempty(include_legacy_user_skill_roots_env) {
		if parsed := parse_runtime_bool_env(env_val) {
			env_overrides << 'include_legacy_user_skill_roots'
			eff_include_legacy = parsed
		}
	}

	mut eff_legacy_sources := persisted.legacy_skill_sources.clone()
	if env_val := runtime_env_nonempty(legacy_skill_sources_env) {
		env_overrides << 'legacy_skill_sources'
		eff_legacy_sources = parse_legacy_skill_sources_env(env_val)
	}

	return RuntimeSettingsView{
		shell_sandbox_network:                     persisted.shell_sandbox_network
		sandbox_provider:                          persisted.sandbox_provider
		mcp_stdio_sandbox:                         persisted.mcp_stdio_sandbox
		architect_model:                           persisted.architect_model
		editor_model:                              persisted.editor_model
		prompt_caching:                            persisted.prompt_caching
		session_compaction_summarizer:             persisted.session_compaction_summarizer
		parent_token_budget:                       persisted.parent_token_budget
		child_token_budget:                        persisted.child_token_budget
		parent_cost_budget_usd:                    persisted.parent_cost_budget_usd
		child_cost_budget_usd:                     persisted.child_cost_budget_usd
		allow_unpriced_models:                     persisted.allow_unpriced_models
		mcp_lazy_discovery:                        persisted.mcp_lazy_discovery
		mcp_lazy_threshold:                        persisted.mcp_lazy_threshold
		exthost_runtime:                           persisted.exthost_runtime
		include_legacy_user_skill_roots:           persisted.include_legacy_user_skill_roots
		legacy_skill_sources:                      persisted.legacy_skill_sources
		effective_shell_sandbox_network:           eff_shell_net
		effective_sandbox_provider:                eff_sandbox_provider
		effective_mcp_stdio_sandbox:               eff_mcp_sandbox
		effective_architect_model:                 eff_arch
		effective_editor_model:                    eff_editor
		effective_prompt_caching:                  eff_prompt_caching
		effective_session_compaction_summarizer:   eff_compaction
		effective_parent_token_budget:             eff_parent_tokens
		effective_child_token_budget:              eff_child_tokens
		effective_parent_cost_budget_usd:          eff_parent_cost
		effective_child_cost_budget_usd:           eff_child_cost
		effective_allow_unpriced_models:           eff_allow_unpriced
		effective_mcp_lazy_discovery:              eff_lazy_disc
		effective_mcp_lazy_threshold:              eff_lazy_thresh
		effective_exthost_runtime:                 eff_exthost
		effective_include_legacy_user_skill_roots: eff_include_legacy
		effective_legacy_skill_sources:            eff_legacy_sources
		env_overrides:                             env_overrides
	}
}
