module main

fn test_provider_cli_registry_is_truthful() {
	registry := provider_cli_registry()
	assert registry.len == 20
	unverified_ids := ['amp', 'cline', 'crush', 'droid', 'kiro', 'vibe', 'warp', 'windsurf', 'zcode']
	for spec in registry {
		assert spec.exec.len > 0
		assert spec.binary_names.len > 0
		assert spec.version_args.len > 0
		assert spec.status in ['verified', 'experimental', 'blocked']
		if spec.id != 'pi' && spec.id !in unverified_ids {
			assert spec.permission_modes.len > 0
		}
		if spec.id in unverified_ids {
			assert spec.status == 'blocked'
			assert spec.protocol == 'unknown'
			assert spec.permission_modes.len == 0
			assert spec.launch_blocked_reason.len > 0
			assert !provider_cli_protocol_wired(spec.protocol)
		}
		if spec.id == 'pi' {
			assert !spec.supports_approvals
			assert spec.permission_modes.len == 0
		}
		if spec.id == 'claude-code' {
			assert spec.auth_status_args == ['auth', 'status', '--json']
			assert spec.auth_check == ['auth', 'status', '--json']
			assert spec.auth_status_kind == 'claude-json'
			assert spec.status == 'verified'
			assert spec.supports_streaming_json
			assert spec.supports_session_resume
			assert spec.supports_mcp
			assert spec.supports_approvals
		}
		if spec.id == 'codex' {
			assert spec.auth_status_args == ['login', 'status']
			assert spec.auth_check == ['login', 'status']
			assert spec.auth_status_kind == 'codex-text'
			assert spec.status == 'verified'
			assert spec.supports_streaming_json
			assert spec.supports_session_resume
			assert spec.supports_mcp
			assert spec.supports_approvals
		}
		// Muse ACP was verified live against Muse Code 1.5.1 (ask, plan,
		// bypass, session/load resume, and auth.json presence verification).
		if spec.id == 'muse' {
			assert spec.protocol == 'acp'
			assert spec.auth_status_kind == 'muse-auth'
			assert spec.permission_modes == ['ask', 'plan', 'bypass']
			assert spec.session_resume_verified
			assert spec.supports_session_resume
			assert spec.status == 'verified'
			assert spec.usage_reporting == 'unknown'
		}
		if spec.id == 'cursor-agent' {
			assert spec.exec == 'cursor-agent'
			assert spec.protocol == 'cursor-stream-json'
			assert spec.auth_status_args == ['status', '--format', 'json']
			assert spec.auth_check == ['status', '--format', 'json']
			assert spec.auth_status_kind == 'cursor-json'
			assert spec.permission_modes == ['ask', 'plan', 'bypass']
			assert spec.status == 'verified'
			assert spec.supports_approvals
			assert spec.launch_blocked_reason == ''
		}
		if spec.id == 'agy' {
			assert spec.exec == 'agy'
			assert spec.binary_names == ['agy']
			assert spec.protocol == 'acp'
			assert spec.acp_args == ['acp']
			assert '~/.gemini/antigravity-cli/antigravity-oauth-token' in spec.auth_probe_paths
			assert spec.permission_modes == ['ask', 'accept-edits', 'plan', 'bypass']
			assert spec.status == 'verified'
			assert spec.supports_streaming_json
			assert spec.supports_session_resume
			assert spec.supports_mcp
			assert spec.supports_approvals
		}
		if spec.id == 'copilot-cli' {
			assert spec.protocol == 'acp'
			assert spec.acp_args == ['--acp']
			assert spec.permission_modes == ['ask', 'accept-edits', 'plan', 'bypass']
			assert spec.status == 'verified'
		}
		if spec.id == 'opencode' {
			assert spec.auth_status_args.len == 0
			assert spec.auth_status_kind == ''
		}
		if spec.id in ['pi', 'goose', 'aider', 'qwen-code'] {
			assert spec.status == 'experimental'
			assert !spec.session_resume_verified
		}
	}
	assert provider_cli_by_id('gemini-cli') == none
}

fn test_validate_provider_cli_launch_fails_closed() {
	claude := validate_provider_cli_launch('claude-code', 'ask') or { panic(err) }
	assert claude.protocol == 'stream-json'
	agy := validate_provider_cli_launch('agy', 'accept-edits') or { panic(err) }
	assert agy.protocol == 'acp'
	assert provider_cli_acp_args(agy) == ['acp']
	copilot := validate_provider_cli_launch('copilot-cli', 'ask') or { panic(err) }
	assert copilot.protocol == 'acp'
	assert provider_cli_acp_args(copilot) == ['--acp']
	opencode_bypass := validate_provider_cli_launch('opencode', 'bypass') or {
		assert err.msg().contains('does not support permission mode')
		ProviderCliSpec{}
	}
	assert opencode_bypass.id == '' // rejected above
	muse := validate_provider_cli_launch('muse', 'ask') or { panic(err) }
	assert muse.protocol == 'acp'
	_ := validate_provider_cli_launch('muse', 'plan') or { panic(err) }
	_ := validate_provider_cli_launch('muse', 'bypass') or { panic(err) }
	if _ := validate_provider_cli_launch('muse', 'accept-edits') {
		panic('muse must refuse unsupported accept-edits mode')
	}
	if _ := validate_provider_cli_launch('nope', 'ask') {
		panic('unknown provider must refuse to launch')
	}
	cursor := validate_provider_cli_launch('cursor-agent', 'ask') or { panic(err) }
	assert cursor.protocol == 'cursor-stream-json'
	if _ := validate_provider_cli_launch('cursor-agent', 'accept-edits') {
		panic('cursor-agent must refuse unsupported accept-edits mode')
	}
	_ := validate_provider_cli_launch('codex', 'plan') or { panic(err) }
	for blocked_id in ['amp', 'cline', 'crush', 'droid', 'kiro', 'vibe', 'warp', 'windsurf', 'zcode'] {
		if _ := validate_provider_cli_launch(blocked_id, 'ask') {
			panic('unverified provider ${blocked_id} must fail closed')
		}
	}
}

fn test_custom_command_and_cli_flags_validation() {
	assert (validate_custom_command('/usr/local/bin/my-agent') or { panic(err) }) == '/usr/local/bin/my-agent'
	for bad_cmd in ['', '   ', 'my-agent --flag', 'sh -c id', 'cmd;rm', 'cmd|cat', 'cmd`id`', 'cmd\0x'] {
		if _ := validate_custom_command(bad_cmd) {
			panic('expected unsafe custom_command to fail: ${bad_cmd}')
		}
	}
	clean_flags := validate_cli_flags(['--effort', 'high', '--agent=reviewer'], 'ask', false) or {
		panic(err)
	}
	assert clean_flags == ['--effort', 'high', '--agent=reviewer']
	for proto_flag in ['-p', '--print', '--prompt', '--acp', '--output-format=json', '--input-format',
		'--resume', '--conversation'] {
		if _ := validate_cli_flags([proto_flag], 'bypass', true) {
			panic('expected protocol-clobbering flag to fail: ${proto_flag}')
		}
	}
	for esc_flag in ['--dangerously-skip-permissions', '--yolo', '--allow-all-tools',
		'--trust-all-tools', '--force', '-f'] {
		if _ := validate_cli_flags([esc_flag], 'ask', false) {
			panic('expected escalation flag in ask mode to fail: ${esc_flag}')
		}
		if _ := validate_cli_flags([esc_flag], 'bypass', false) {
			panic('expected escalation flag without confirm_bypass to fail: ${esc_flag}')
		}
		allowed := validate_cli_flags([esc_flag], 'bypass', true) or { panic(err) }
		assert allowed == [esc_flag]
	}
}
