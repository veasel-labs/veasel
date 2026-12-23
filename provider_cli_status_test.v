module main

import os

fn status_test_spec() ProviderCliSpec {
	return ProviderCliSpec{
		id:                      'codex'
		name:                    'OpenAI Codex'
		exec:                    'codex'
		protocol:                'app-server'
		auth_probe_path:         '~/.codex/auth.json'
		permission_modes:        ['ask', 'accept-edits']
		session_resume_verified: true
		usage_reporting:         'not-published'
	}
}

fn test_provider_cli_status_reports_facts_without_claiming_signin() {
	status := provider_cli_status_from_probe(status_test_spec(), '/usr/bin/codex', 'codex-cli 0.169.0', true)
	assert status.installed
	assert status.version == 'codex-cli 0.169.0'
	assert status.auth_probe_present
	// File presence is never reported as a verified sign-in.
	assert status.auth_state == 'probe-present'
	assert status.protocol == 'app-server'
	assert status.usage_reporting == 'not-published'
}

fn test_provider_cli_status_missing_binary_and_auth() {
	status := provider_cli_status_from_probe(status_test_spec(), '', '', false)
	assert !status.installed
	assert status.version == ''
	assert !status.auth_probe_present
	assert status.auth_state == 'probe-missing'
}

fn test_provider_cli_statuses_cover_registry() {
	statuses := provider_cli_statuses()
	registry_statuses := statuses.filter(it.id != llama_v_provider_id)
	assert registry_statuses.len == provider_cli_registry().len
	for status in statuses {
		assert status.id.len > 0
		assert status.auth_state in ['verified', 'signed-out', 'probe-present', 'probe-missing',
			'unknown']
	}
}

fn test_claude_native_auth_status_verifies_login_without_exposing_identity() {
	spec := provider_cli_by_id('claude-code') or { panic('missing Claude CLI spec') }
	result := provider_cli_auth_result(spec, 0, '{"loggedIn":true,"authMethod":"claude.ai","subscriptionType":"max","email":"private@example.test"}')
	assert result.state == 'verified'
	assert result.method == 'claude.ai'
	assert result.account_mode == 'max'
	status := provider_cli_status_with_auth(spec, '/usr/bin/claude', '2.1.330', false, result)
	assert status.auth_state == 'verified' // Native CLI login wins even without a credential file.
	assert !status.auth_probe_present
	assert status.auth_method == 'claude.ai'
	assert status.account_mode == 'max'
}

fn test_claude_native_auth_status_reports_signed_out_and_rejects_unknown_shapes() {
	spec := provider_cli_by_id('claude-code') or { panic('missing Claude CLI spec') }
	logged_out := provider_cli_auth_result(spec, 0, '{"loggedIn":false}')
	assert logged_out.state == 'signed-out'
	assert logged_out.method == ''
	assert logged_out.account_mode == ''
	malformed := provider_cli_auth_result(spec, 0, '{"status":"logged in"}')
	assert malformed.state == ''
	assert malformed.error == 'unrecognized-status-response'
	failed := provider_cli_auth_result(spec, 1, 'private diagnostic output')
	assert failed.state == ''
	assert failed.error == 'status-command-failed'
}

fn test_codex_native_auth_status_uses_only_known_account_modes() {
	spec := provider_cli_by_id('codex') or { panic('missing Codex CLI spec') }
	chatgpt := provider_cli_auth_result(spec, 0, 'Logged in using ChatGPT')
	assert chatgpt.state == 'verified'
	assert chatgpt.method == 'chatgpt'
	assert chatgpt.account_mode == '' // CLI does not report the subscription plan.
	api_key := provider_cli_auth_result(spec, 0, 'Logged in using API key')
	assert api_key.state == 'verified'
	assert api_key.method == 'api-key'
	logged_out := provider_cli_auth_result(spec, 0, 'Not logged in')
	assert logged_out.state == 'signed-out'
	unknown := provider_cli_auth_result(spec, 0, 'Logged in as private@example.test')
	assert unknown.state == ''
	assert unknown.error == 'unrecognized-status-response'
	trailing_data := provider_cli_auth_result(spec, 0, 'Logged in using ChatGPT\nprivate diagnostic')
	assert trailing_data.state == ''
	assert trailing_data.error == 'unrecognized-status-response'
}

fn test_cursor_status_auth_gates_launchable_on_is_authenticated() {
	spec := provider_cli_by_id('cursor-agent') or { panic('missing Cursor Agent spec') }
	logged_in := provider_cli_auth_result(spec, 0, '{"isAuthenticated":true}')
	assert logged_in.state == 'verified'
	assert logged_in.method == ''
	logged_out := provider_cli_auth_result(spec, 0, '{"isAuthenticated":false}')
	assert logged_out.state == 'signed-out'
	malformed := provider_cli_auth_result(spec, 0, '{"authenticated":true}')
	assert malformed.error == 'unrecognized-status-response'
	ready_status := provider_cli_status_with_auth(spec, '/usr/bin/cursor-agent', '2026.09.15-d2fe57e', false, logged_in)
	assert ready_status.auth_state == 'verified'
	assert ready_status.launchable
	assert provider_cli_is_ready(ready_status)
	signed_out_status := provider_cli_status_with_auth(spec, '/usr/bin/cursor-agent', '2026.09.15-d2fe57e', false, logged_out)
	assert signed_out_status.auth_state == 'signed-out'
	assert !signed_out_status.launchable
	assert !provider_cli_is_ready(signed_out_status)
}

fn test_agy_multi_path_auth_probe_candidates() {
	agy := provider_cli_by_id('agy') or { panic('missing agy spec') }
	paths := provider_cli_auth_probe_paths(agy)
	assert paths == [
		'~/.gemini/antigravity-cli/antigravity-oauth-token',
		'~/.gemini/antigravity/oauth_creds.json',
		'~/.gemini/oauth_creds.json',
	]
	status := provider_cli_status_from_probe(agy, '/usr/bin/agy', '1.5.30', true)
	assert status.auth_probe_present
	assert status.auth_state == 'probe-present'
	assert status.launchable
}

fn test_codex_native_auth_status_accepts_exact_response_from_stderr_only() {
	spec := provider_cli_by_id('codex') or { panic('missing Codex CLI spec') }
	command := ProviderCliStatusCommandResult{
		code:   0
		stdout: ''
		stderr: 'Logged in using ChatGPT\n'
	}
	output := provider_cli_auth_output(spec, command)
	result := provider_cli_auth_result(spec, command.code, output)
	assert output.trim_space() == 'Logged in using ChatGPT'
	assert result.state == 'verified'
	assert result.method == 'chatgpt'
}

fn test_codex_unrecognized_stdout_does_not_fall_back_to_stderr() {
	spec := provider_cli_by_id('codex') or { panic('missing Codex CLI spec') }
	command := ProviderCliStatusCommandResult{
		code:   0
		stdout: 'debug: not an auth status'
		stderr: 'Logged in using ChatGPT'
	}
	output := provider_cli_auth_output(spec, command)
	result := provider_cli_auth_result(spec, command.code, output)
	assert result.state == ''
	assert result.error == 'unrecognized-status-response'
}

fn test_provider_status_runner_captures_stderr_separately() {
	sh := os.find_abs_path_of_executable('sh') or { return }
	result := run_provider_cli_status_command(sh, ['-c', 'printf "status-on-stderr" >&2']) or {
		panic(err)
	}
	assert result.code == 0
	assert result.stdout == ''
	assert result.stderr == 'status-on-stderr'
}

fn test_unverified_providers_keep_presence_only_auth_state() {
	opencode := provider_cli_by_id('opencode') or { panic('missing OpenCode CLI spec') }
	assert opencode.auth_status_kind == ''
	status := provider_cli_status_with_auth(opencode, '/usr/bin/opencode', 'opencode 2.4.1', true, ProviderCliAuthResult{})
	assert status.auth_state == 'probe-present'
	assert status.auth_method == ''
	assert status.account_mode == ''
}

fn test_muse_auth_probe_verifies_oauth_and_subscription_without_reading_secrets() {
	oauth_json := '{"schema_version":1,"providers":{"meta":{"access_token":"tok-redacted","api_key":"key-redacted","mechanism":"oauth","obtained_via":"device_code","subs_active":true,"user_email":"private@example.test","user_full_name":"Private User"}}}'
	oauth := muse_auth_result_from_probe(oauth_json, true, false)
	assert oauth.state == 'verified'
	assert oauth.method == 'meta-oauth'
	assert oauth.account_mode == 'subscription'

	api_json := '{"schema_version":1,"providers":{"meta":{"api_key":"key-redacted","subs_active":false}}}'
	api := muse_auth_result_from_probe(api_json, true, false)
	assert api.state == 'verified'
	assert api.method == 'api-key'
	assert api.account_mode == ''

	env_auth := muse_auth_result_from_probe('', false, true)
	assert env_auth.state == 'verified'
	assert env_auth.method == 'api-key'

	signed_out := muse_auth_result_from_probe('{"schema_version":1,"providers":{"meta":{"access_token":"","api_key":""}}}', true, false)
	assert signed_out.state == 'signed-out'

	missing := muse_auth_result_from_probe('', false, false)
	assert missing.state == 'signed-out'

	malformed := muse_auth_result_from_probe('not-json', true, false)
	assert malformed.state == ''
	assert malformed.error == 'unrecognized-status-response'
}

fn test_claude_expired_oauth_and_nonzero_logged_out_gate_launchable() {
	spec := provider_cli_by_id('claude-code') or { panic('missing Claude CLI spec') }
	// Real `claude auth status --json` exits 1 when loggedIn is false.
	logged_out := provider_cli_auth_result(spec, 1, '{"loggedIn":false,"authMethod":"none"}')
	assert logged_out.state == 'signed-out'
	assert logged_out.error == ''

	status_out := provider_cli_status_with_auth(spec, '/usr/bin/claude', '2.1.355', true,
		logged_out)
	assert status_out.auth_state == 'signed-out'
	assert !status_out.launchable
	assert status_out.launch_reason.contains('claude auth login')
	assert !provider_cli_is_ready(status_out)

	// Expired ~/.claude/.credentials.json OAuth must be detected cleanly without reading tokens.
	now_ms := i64(1_766_000_000_000)
	assert claude_credentials_oauth_expired('{"claudeAiOauth":{"accessToken":"secret","expiresAt":1765999999000}}',
		now_ms)
	assert !claude_credentials_oauth_expired('{"claudeAiOauth":{"accessToken":"secret","expiresAt":1766000060000}}',
		now_ms)
	assert !claude_credentials_oauth_expired('{}', now_ms)
}
