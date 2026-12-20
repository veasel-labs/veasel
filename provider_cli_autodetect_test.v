module main

import os
import uuid

fn cli_autodetect_test_app(root string) (&Store, &App) {
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	return store, new_app(store, plugin_dir)
}

fn with_clean_autodetect_env(f fn ()) {
	names := [
		'VEASEL_MODEL',
		'VEASEL_MODEL_PROVIDER',
		'VEASEL_MODEL_API_KEY',
		'VEASEL_MODEL_BASE_URL',
		'VEASEL_DISABLE_CLI_AUTODETECT',
		'MODEL_API_KEY',
	]
	mut previous := map[string]string{}
	for name in names {
		previous[name] = os.getenv(name)
		os.unsetenv(name)
	}
	f()
	for name in names {
		if previous[name].len > 0 {
			os.setenv(name, previous[name], true)
		}
	}
}

fn sample_cli_statuses() []ProviderCliStatus {
	return [
		ProviderCliStatus{
			id:           'claude-code'
			name:         'Claude Code'
			exec:         'claude'
			protocol:     'stream-json'
			installed:    true
			version:      '2.1.322'
			auth_state:   'verified'
			auth_method:  'claude.ai'
			account_mode: 'max'
			launchable:   true
		},
		ProviderCliStatus{
			id:          'codex'
			name:        'OpenAI Codex'
			exec:        'codex'
			protocol:    'app-server'
			installed:   true
			version:     '0.172.0'
			auth_state:  'verified'
			auth_method: 'chatgpt'
			launchable:  true
		},
		ProviderCliStatus{
			id:                 'opencode'
			name:               'OpenCode'
			exec:               'opencode'
			protocol:           'acp'
			installed:          true
			version:            '2.4.1'
			auth_probe_present: true
			auth_state:         'probe-present'
			launchable:         true
		},
		ProviderCliStatus{
			id:                 'muse'
			name:               'Muse Code'
			exec:               'muse'
			protocol:           'acp'
			installed:          true
			version:            '1.4.20'
			auth_probe_present: true
			auth_state:         'probe-present'
			launchable:         true
		},
		ProviderCliStatus{
			id:         'cursor-agent'
			name:       'Cursor Agent'
			exec:       'cursor-agent'
			protocol:   'cursor-stream-json'
			installed:  true
			auth_state: 'verified'
			launchable: true
		},
		ProviderCliStatus{
			id:                 'agy'
			name:               'Antigravity CLI'
			exec:               'agy'
			protocol:           'acp'
			installed:          true
			version:            '1.5.30'
			auth_probe_present: true
			auth_state:         'probe-present'
			launchable:         true
		},
	]
}

fn test_preferred_ready_cli_provider_prioritizes_verified_and_skips_unready() {
	statuses := [
		ProviderCliStatus{
			id:         'opencode'
			name:       'OpenCode'
			installed:  true
			launchable: true
			auth_state: 'probe-present'
		},
		ProviderCliStatus{
			id:         'claude-code'
			name:       'Claude Code'
			installed:  true
			launchable: true
			auth_state: 'signed-out'
		},
		ProviderCliStatus{
			id:         'cursor-agent'
			name:       'Cursor Agent'
			installed:  true
			launchable: false
			auth_state: 'verified'
		},
		ProviderCliStatus{
			id:         'codex'
			name:       'OpenAI Codex'
			installed:  true
			launchable: true
			auth_state: 'verified'
		},
	]
	preferred := preferred_ready_cli_provider(statuses) or {
		assert false, 'expected codex to be selected'
		return
	}
	assert preferred.id == 'codex'
	ready := ready_cli_providers(statuses)
	assert ready.map(it.id) == ['codex', 'opencode']
}

fn test_app_auto_detects_ready_local_cli_harness_by_default() {
	with_clean_autodetect_env(fn () {
		root := os.join_path(os.temp_dir(), 'veasel-cli-autodetect-${uuid.new_v4().str()}')
		os.mkdir_all(root) or { panic(err) }
		mut store, app := cli_autodetect_test_app(root)
		defer {
			app.close()
			store.close() or {}
			os.rmdir_all(root) or {}
		}
		mut cache := app.cli_provider_cache
		cache.set_override(sample_cli_statuses())

		config := app.model_config() or {
			assert false, 'expected auto-detected local CLI provider: ${err.msg()}'
			return
		}
		assert config.provider == 'claude-code'
		assert config.model == 'default'

		view := app.model_settings_view()
		assert view.model_ready
		assert view.active_provider == 'claude-code'
		assert view.active_model == 'default'
		assert view.active_provider_source == 'auto-cli'
		assert view.cli_providers.len == 6
		assert 'claude-code' in view.configured_providers
		assert 'codex' in view.configured_providers
		assert 'opencode' in view.configured_providers
		assert 'muse' in view.configured_providers
		assert 'cursor-agent' in view.configured_providers
		assert 'agy' in view.configured_providers
		assert !os.is_file(store.model_settings_path())

		// Explicit opt-out disables auto-detection cleanly.
		os.setenv('VEASEL_DISABLE_CLI_AUTODETECT', '1', true)
		if _ := app.model_config() {
			assert false, 'VEASEL_DISABLE_CLI_AUTODETECT=1 must suppress CLI fallback'
		}
		os.unsetenv('VEASEL_DISABLE_CLI_AUTODETECT')

		// Saving an explicit HTTP profile takes precedence over CLI auto-detection.
		mut settings := app.model_settings
		settings.update(ModelSettingsInput{
			provider: 'groq'
			model:    'llama-3.3-70b-versatile'
			base_url: 'https://api.groq.com/openai/v1'
			api_key:  'fixture-secret'
		}) or { panic(err) }
		explicit_config := app.model_config() or { panic(err) }
		assert explicit_config.provider == 'groq'
		assert explicit_config.model == 'llama-3.3-70b-versatile'
		explicit_view := app.model_settings_view()
		assert explicit_view.active_provider == 'groq'
		assert explicit_view.active_provider_source == 'saved'
	})
}

fn test_model_settings_persists_launchable_cli_harnesses_and_rejects_blocked_ones() {
	root := os.join_path(os.temp_dir(), 'veasel-cli-persist-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	path := os.join_path(root, 'model-settings.json')

	mut state := new_model_settings_state(path)
	state.update(ModelSettingsInput{
		provider: 'codex'
	}) or {
		assert false, 'expected launchable CLI provider codex to save cleanly: ${err.msg()}'
		return
	}
	view := state.view()
	assert view.active_provider == 'codex'
	assert view.profiles['codex'].model == 'default'
	assert view.profiles['codex'].base_url == ''
	assert !view.profiles['codex'].api_key_saved

	// Reload from disk preserves CLI provider choice.
	mut reloaded := new_model_settings_state(path)
	reloaded_view := reloaded.view()
	assert reloaded_view.active_provider == 'codex'
	assert reloaded_view.profiles['codex'].model == 'default'

	// Antigravity CLI (agy) persists cleanly as a launchable CLI harness.
	state.update(ModelSettingsInput{
		provider: 'agy'
	}) or {
		assert false, 'expected launchable CLI provider agy to save cleanly: ${err.msg()}'
		return
	}
	assert state.view().active_provider == 'agy'

	// Pi has permission_modes=[] and must fail closed.
	if _ := state.update(ModelSettingsInput{
		provider: 'pi'
		model:    'default'
	}) {
		assert false, 'pi with empty permission_modes must remain blocked'
	}
}

fn test_uncredentialed_saved_profile_falls_back_to_authenticated_local_cli() {
	with_clean_autodetect_env(fn () {
		root := os.join_path(os.temp_dir(), 'veasel-cli-stale-profile-${uuid.new_v4().str()}')
		os.mkdir_all(root) or { panic(err) }
		mut store, app := cli_autodetect_test_app(root)
		defer {
			app.close()
			store.close() or {}
			os.rmdir_all(root) or {}
		}
		mut cache := app.cli_provider_cache
		cache.set_override(sample_cli_statuses())

		// Reproduce a host whose model-settings.json points to a provider like
		// `meta` without a stored API key.
		mut settings := app.model_settings
		settings.update(ModelSettingsInput{
			provider: 'meta'
			model:    'muse-wonder-1.0'
			base_url: 'https://api.meta.ai/v1'
		}) or { panic(err) }

		config := app.model_config() or {
			assert false, 'expected fallback to ready local CLI harness: ${err.msg()}'
			return
		}
		assert config.provider == 'claude-code'
		assert config.model == 'default'

		view := app.model_settings_view()
		assert view.model_ready
		assert view.active_provider == 'claude-code'
		assert view.active_provider_source == 'auto-cli'
	})
}

fn test_muse_autodetect_fallback_and_explicit_profile_persistence() {
	with_clean_autodetect_env(fn () {
		root := os.join_path(os.temp_dir(), 'veasel-muse-autodetect-${uuid.new_v4().str()}')
		os.mkdir_all(root) or { panic(err) }
		mut store, app := cli_autodetect_test_app(root)
		defer {
			app.close()
			store.close() or {}
			os.rmdir_all(root) or {}
		}
		mut cache := app.cli_provider_cache
		cache.set_override([
			ProviderCliStatus{
				id:         'claude-code'
				name:       'Claude Code'
				installed:  true
				launchable: true
				auth_state: 'signed-out'
			},
			ProviderCliStatus{
				id:           'muse'
				name:         'Muse Code'
				exec:         'muse'
				protocol:     'acp'
				installed:    true
				version:      'Muse Code 1.5.1'
				auth_state:   'verified'
				auth_method:  'meta-oauth'
				account_mode: 'subscription'
				launchable:   true
			},
		])

		config := app.model_config() or { panic(err) }
		assert config.provider == 'muse'
		assert config.model == 'default'

		mut settings := app.model_settings
		settings.update(ModelSettingsInput{
			provider: 'muse'
			model:    'muse-spark-1.3'
		}) or { panic(err) }
		saved := app.model_config() or { panic(err) }
		assert saved.provider == 'muse'
		assert saved.model == 'muse-spark-1.3'
	})
}
