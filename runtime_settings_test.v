module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct RuntimeSettingsHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut s RuntimeSettingsHTTPServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

@['/v1/capabilities'; get]
pub fn (mut s RuntimeSettingsHTTPServer) capabilities(mut ctx Context) veb.Result {
	return s.app.capabilities(mut ctx)
}

@['/v1/config/runtime'; get]
pub fn (mut s RuntimeSettingsHTTPServer) get_runtime(mut ctx Context) veb.Result {
	return s.app.get_runtime_settings(mut ctx)
}

@['/v1/config/runtime'; post]
pub fn (mut s RuntimeSettingsHTTPServer) update_runtime(mut ctx Context) veb.Result {
	return s.app.update_runtime_settings(mut ctx)
}

fn run_runtime_settings_http_test_server(mut server RuntimeSettingsHTTPServer) {
	veb.run_at[RuntimeSettingsHTTPServer, Context](mut server,
		host:   '127.0.0.1'
		family: .ip
		port:   server.port
	) or { panic(err) }
}

fn clear_runtime_settings_test_envs() map[string]?string {
	names := [
		'VEASEL_SHELL_SANDBOX_NETWORK',
		'VEASEL_SANDBOX_PROVIDER',
		'VEASEL_MCP_STDIO_SANDBOX',
		'VEASEL_ARCHITECT_MODEL',
		'VEASEL_EDITOR_MODEL',
		'VEASEL_ANTHROPIC_PROMPT_CACHE',
		'VEASEL_OPENAI_PROMPT_CACHE',
		'VEASEL_GEMINI_PROMPT_CACHE',
		'VEASEL_SESSION_COMPACTION_SUMMARIZER',
		'VEASEL_AGENT_PARENT_TOKEN_BUDGET',
		'VEASEL_AGENT_CHILD_TOKEN_BUDGET',
		'VEASEL_AGENT_PARENT_COST_BUDGET_USD',
		'VEASEL_AGENT_CHILD_COST_BUDGET_USD',
		'VEASEL_AGENT_COST_BUDGET_ALLOW_UNPRICED',
		'VEASEL_MCP_LAZY_DISCOVERY',
		'VEASEL_MCP_LAZY_THRESHOLD',
		'VEASEL_EXTHOST_RUNTIME',
		'VEASEL_INCLUDE_LEGACY_USER_SKILL_ROOTS',
		'VEASEL_LEGACY_SKILL_SOURCES',
	]
	mut saved := map[string]?string{}
	for name in names {
		saved[name] = os.getenv_opt(name)
		os.unsetenv(name)
	}
	return saved
}

fn restore_runtime_settings_test_envs(saved map[string]?string) {
	for name, prior in saved {
		if value := prior {
			os.setenv(name, value, true)
		} else {
			os.unsetenv(name)
		}
	}
}

fn test_runtime_settings_defaults_and_memory_store() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	assert store.runtime_settings_path() == ''

	mut state := new_runtime_settings_state('')
	snap := state.snapshot()
	assert snap.shell_sandbox_network == 'deny'
	assert snap.sandbox_provider == 'os'
	assert snap.mcp_stdio_sandbox == 'auto'
	assert snap.architect_model == ''
	assert snap.editor_model == ''
	assert snap.prompt_caching
	assert snap.session_compaction_summarizer
	assert snap.parent_token_budget == 0
	assert snap.child_token_budget == 0
	assert snap.parent_cost_budget_usd == 0.0
	assert snap.child_cost_budget_usd == 0.0
	assert snap.allow_unpriced_models
	assert snap.mcp_lazy_discovery
	assert snap.mcp_lazy_threshold == 0
	assert snap.exthost_runtime == 'auto'

	updated := state.update(RuntimeSettingsInput{
		shell_sandbox_network: 'allow'
		prompt_caching:        false
	}) or { panic(err) }
	assert updated.shell_sandbox_network == 'allow'
	assert !updated.prompt_caching
	assert updated.session_compaction_summarizer
	assert updated.sandbox_provider == 'os'
}

fn test_runtime_settings_persist_reload_and_validation() {
	root := os.join_path(os.temp_dir(), 'veasel-runtime-settings-${uuid.new_v4().str()}')
	os.mkdir_all(root, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	path := os.join_path(root, 'data', 'runtime-settings.json')
	mut state := new_runtime_settings_state(path)
	state.update(RuntimeSettingsInput{
		shell_sandbox_network:         'allow'
		sandbox_provider:              'docker'
		mcp_stdio_sandbox:             'off'
		architect_model:               'claude-opus-4-5'
		editor_model:                  'claude-haiku-4-5'
		prompt_caching:                false
		session_compaction_summarizer: false
		parent_token_budget:           600_000
		child_token_budget:            150_000
		parent_cost_budget_usd:        15.0
		child_cost_budget_usd:         5.0
		allow_unpriced_models:         false
		mcp_lazy_discovery:            false
		mcp_lazy_threshold:            40
		exthost_runtime:               'node'
	}) or { panic(err) }
	assert os.is_file(path)
	$if !windows {
		assert (int(os.inode(path).bitmask()) & 0o777) == 0o600
	}

	// Partial update preserves all other persisted settings.
	state.update(RuntimeSettingsInput{
		mcp_lazy_threshold: 32
	}) or { panic(err) }
	assert state.snapshot().mcp_lazy_threshold == 32
	assert state.snapshot().architect_model == 'claude-opus-4-5'
	assert state.snapshot().exthost_runtime == 'node'

	// Validation rejections do not mutate state.
	mut rejected := false
	state.update(RuntimeSettingsInput{
		sandbox_provider: 'lxc'
	}) or { rejected = err.msg().contains('sandbox_provider') }
	assert rejected
	assert state.snapshot().sandbox_provider == 'docker'

	rejected = false
	state.update(RuntimeSettingsInput{
		child_token_budget: 700_000
	}) or { rejected = err.msg().contains('child_token_budget') }
	assert rejected
	assert state.snapshot().child_token_budget == 150_000

	rejected = false
	state.update(RuntimeSettingsInput{
		child_cost_budget_usd: 20.0
	}) or { rejected = err.msg().contains('child_cost_budget_usd') }
	assert rejected
	assert state.snapshot().child_cost_budget_usd == 5.0

	rejected = false
	state.update(RuntimeSettingsInput{
		mcp_lazy_threshold: 501
	}) or { rejected = err.msg().contains('mcp_lazy_threshold') }
	assert rejected
	assert state.snapshot().mcp_lazy_threshold == 32

	rejected = false
	state.update(RuntimeSettingsInput{
		exthost_runtime: 'deno'
	}) or { rejected = err.msg().contains('exthost_runtime') }
	assert rejected
	assert state.snapshot().exthost_runtime == 'node'

	// Reload from disk recovers all persisted values.
	mut reloaded := new_runtime_settings_state(path)
	reloaded_snap := reloaded.snapshot()
	assert reloaded_snap.shell_sandbox_network == 'allow'
	assert reloaded_snap.sandbox_provider == 'docker'
	assert reloaded_snap.mcp_stdio_sandbox == 'off'
	assert reloaded_snap.architect_model == 'claude-opus-4-5'
	assert reloaded_snap.editor_model == 'claude-haiku-4-5'
	assert !reloaded_snap.prompt_caching
	assert !reloaded_snap.session_compaction_summarizer
	assert reloaded_snap.parent_token_budget == 600_000
	assert reloaded_snap.child_token_budget == 150_000
	assert reloaded_snap.parent_cost_budget_usd == 15.0
	assert reloaded_snap.child_cost_budget_usd == 5.0
	assert !reloaded_snap.allow_unpriced_models
	assert !reloaded_snap.mcp_lazy_discovery
	assert reloaded_snap.mcp_lazy_threshold == 32
	assert reloaded_snap.exthost_runtime == 'node'
}

fn test_runtime_settings_http_routes_live_wiring_and_env_overrides() {
	saved_env := clear_runtime_settings_test_envs()
	defer { restore_runtime_settings_test_envs(saved_env) }

	root := os.join_path(os.temp_dir(), 'veasel-runtime-http-${uuid.new_v4().str()}')
	data_dir := os.join_path(root, 'data')
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(data_dir, mode: 0o700) or { panic(err) }
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(data_dir, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	token := 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'
	api_auth_state().configure(token, '', true)
	defer { api_auth_state().reset() }

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }

	mut server_app := &RuntimeSettingsHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_runtime_settings_http_test_server(mut server_app)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	base := 'http://127.0.0.1:${port}'
	mut headers := http.new_header()
	headers.add(.authorization, 'Bearer ${token}')
	headers.add(.content_type, 'application/json')

	// GET initial defaults.
	get_resp := http.fetch(url: '${base}/v1/config/runtime', header: headers) or { panic(err) }
	assert get_resp.status_code == 200
	initial_view := json2.decode[RuntimeSettingsView](get_resp.body) or { panic(err) }
	assert initial_view.shell_sandbox_network == 'deny'
	assert initial_view.effective_shell_sandbox_network == 'deny'
	assert initial_view.effective_parent_token_budget == int(default_parent_agent_token_budget)
	assert initial_view.effective_child_token_budget == int(default_child_agent_token_budget)
	assert initial_view.effective_mcp_lazy_threshold == default_runtime_mcp_lazy_threshold
	assert initial_view.env_overrides.len == 0
	assert !approved_shell_sandbox_network_allowed()
	assert anthropic_prompt_cache_enabled()
	assert session_compaction_summarizer_enabled()

	// Invalid update returns 400.
	bad_resp := http.fetch(
		url:    '${base}/v1/config/runtime'
		method: .post
		header: headers
		data:   '{"shell_sandbox_network":"open"}'
	) or { panic(err) }
	assert bad_resp.status_code == 400

	bad_type_resp := http.fetch(
		url:    '${base}/v1/config/runtime'
		method: .post
		header: headers
		data:   '{"prompt_caching":"yes"}'
	) or { panic(err) }
	assert bad_type_resp.status_code == 400

	// Live update via POST applies immediately across all subsystems.
	post_resp := http.fetch(
		url:    '${base}/v1/config/runtime'
		method: .post
		header: headers
		data:   '{"shell_sandbox_network":"allow","sandbox_provider":"docker","mcp_stdio_sandbox":"off","architect_model":"claude-opus-4-5","editor_model":"claude-haiku-4-5","prompt_caching":false,"session_compaction_summarizer":false,"parent_token_budget":500000,"child_token_budget":125000,"parent_cost_budget_usd":12.5,"child_cost_budget_usd":4.25,"allow_unpriced_models":false,"mcp_lazy_discovery":false,"mcp_lazy_threshold":42,"exthost_runtime":"disabled"}'
	) or { panic(err) }
	assert post_resp.status_code == 200
	updated := json2.decode[RuntimeSettingsView](post_resp.body) or { panic(err) }
	assert updated.effective_shell_sandbox_network == 'allow'
	assert updated.effective_sandbox_provider == 'docker'
	assert updated.effective_mcp_stdio_sandbox == 'off'
	assert updated.effective_architect_model == 'claude-opus-4-5'
	assert updated.effective_editor_model == 'claude-haiku-4-5'
	assert !updated.effective_prompt_caching
	assert !updated.effective_session_compaction_summarizer
	assert updated.effective_parent_token_budget == 500_000
	assert updated.effective_child_token_budget == 125_000
	assert updated.effective_parent_cost_budget_usd == 12.5
	assert updated.effective_child_cost_budget_usd == 4.25
	assert !updated.effective_allow_unpriced_models
	assert !updated.effective_mcp_lazy_discovery
	assert updated.effective_mcp_lazy_threshold == 42
	assert updated.effective_exthost_runtime == 'disabled'

	// Verify live runtime effects immediately without restart.
	assert approved_shell_sandbox_network_allowed()
	assert mcp_stdio_sandbox_mode() == .off
	role_cfg := app.effective_model_role_router_config()
	assert role_cfg.architect_model == 'claude-opus-4-5'
	assert role_cfg.editor_model == 'claude-haiku-4-5'
	assert !anthropic_prompt_cache_enabled()
	assert !openai_prompt_cache_enabled()
	assert !gemini_prompt_cache_enabled()
	assert !session_compaction_summarizer_enabled()
	budget_policy := agent_token_budget_policy() or { panic(err) }
	assert budget_policy.parent_tokens == 500_000
	assert budget_policy.child_tokens == 125_000
	assert (budget_policy.parent_cost_usd or { 0.0 }) == 12.5
	assert (budget_policy.child_cost_usd or { 0.0 }) == 4.25
	assert !budget_policy.allow_unpriced_cost
	lazy_cfg := app.effective_mcp_lazy_discovery_config()
	assert !lazy_cfg.enabled
	assert lazy_cfg.threshold == 42
	mut exthost := app.extension_host
	exthost_status := exthost.status()
	assert exthost_status.runtime == 'disabled'
	assert exthost_status.runtime_mode == 'disabled'

	caps_resp := http.fetch(url: '${base}/v1/capabilities', header: headers) or { panic(err) }
	assert caps_resp.status_code == 200
	caps := json2.decode[Capabilities](caps_resp.body) or { panic(err) }
	assert 'provider.anthropic.prompt_cache' !in caps.features
	assert 'provider.openai.prompt_cache' !in caps.features
	assert 'session.compaction.summarizer' !in caps.features

	// Environment variables pin effective values and appear in env_overrides.
	os.setenv('VEASEL_SHELL_SANDBOX_NETWORK', 'deny', true)
	os.setenv('VEASEL_EXTHOST_RUNTIME', 'node', true)
	pinned_resp := http.fetch(url: '${base}/v1/config/runtime', header: headers) or { panic(err) }
	assert pinned_resp.status_code == 200
	pinned := json2.decode[RuntimeSettingsView](pinned_resp.body) or { panic(err) }
	assert 'shell_sandbox_network' in pinned.env_overrides
	assert 'exthost_runtime' in pinned.env_overrides
	assert pinned.shell_sandbox_network == 'allow'
	assert pinned.effective_shell_sandbox_network == 'deny'
	assert pinned.exthost_runtime == 'disabled'
	assert pinned.effective_exthost_runtime == 'node'
	assert !approved_shell_sandbox_network_allowed()

	// Legacy skill roots runtime settings and env overrides.
	assert pinned.include_legacy_user_skill_roots
	assert pinned.effective_include_legacy_user_skill_roots
	skill_post := http.fetch(
		url:    '${base}/v1/config/runtime'
		method: .post
		header: headers
		data:   '{"include_legacy_user_skill_roots":false,"legacy_skill_sources":["agents","claude"]}'
	) or { panic(err) }
	assert skill_post.status_code == 200
	skill_view := json2.decode[RuntimeSettingsView](skill_post.body) or { panic(err) }
	assert !skill_view.include_legacy_user_skill_roots
	assert !skill_view.effective_include_legacy_user_skill_roots
	assert skill_view.legacy_skill_sources == ['agents', 'claude']
	assert skill_view.effective_legacy_skill_sources == ['agents', 'claude']

	bad_skill_post := http.fetch(
		url:    '${base}/v1/config/runtime'
		method: .post
		header: headers
		data:   '{"legacy_skill_sources":["unknown-source"]}'
	) or { panic(err) }
	assert bad_skill_post.status_code == 400

	os.setenv('VEASEL_INCLUDE_LEGACY_USER_SKILL_ROOTS', 'true', true)
	os.setenv('VEASEL_LEGACY_SKILL_SOURCES', 'codex,gemini', true)
	eff_include, eff_sources := effective_skill_discovery_settings()
	assert eff_include
	assert eff_sources == ['codex', 'gemini']
}
