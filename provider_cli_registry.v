module main

// Installed-CLI provider registry for #691/#638: declarative capability
// data for the dual provider plane (ADR-0001 decision 2). Capability
// fields Hornero/Veasel have not verified against a live CLI are recorded
// as unverified rather than guessed; credential file presence is only a
// hint, and native authentication is verified only for CLIs with a supported
// status contract. Credential contents are never read. This registry is data for
// the pre-launch capability validation (#638): selecting a provider whose
// permission mode or protocol is unsupported must fail closed.

pub struct ProviderCliSpec {
pub:
	id                      string // claude-code|codex|opencode|muse|cursor-agent|gemini-cli|copilot-cli|pi|goose|aider|qwen-code
	name                    string
	exec                    string
	binary_names            []string // candidate executable names in priority order (defaults to [exec])
	version_args            []string // non-mutating version probe argv (defaults to ['--version'])
	protocol                string   // stream-json|app-server|acp|gemini-stream-json|copilot-headless|pi-json|goose-headless|aider-headless|qwen-stream-json|unknown
	auth_probe_path         string   // '~/...' presence hint, '' if none; contents are never read
	auth_check              []string // provider-owned, non-mutating auth check argv (mirrors auth_status_args when supported)
	auth_status_args        []string // provider-owned, non-mutating local auth check
	auth_status_kind        string   // claude-json|codex-text|cursor-json|'' when unsupported
	permission_modes        []string
	session_resume_verified bool
	supports_streaming_json bool
	supports_session_resume bool
	supports_mcp            bool
	supports_approvals      bool
	status                  string // verified|experimental|blocked
	usage_reporting         string // adapter-reported|not-published|unknown
	launch_blocked_reason   string // non-empty until protocol prerequisites are verified
}

pub fn provider_cli_registry() []ProviderCliSpec {
	return [
		ProviderCliSpec{
			id:                      'claude-code'
			name:                    'Claude Code'
			exec:                    'claude'
			binary_names:            ['claude']
			version_args:            ['--version']
			protocol:                'stream-json'
			auth_probe_path:         '~/.claude/.credentials.json'
			auth_check:              ['auth', 'status', '--json']
			auth_status_args:        ['auth', 'status', '--json']
			auth_status_kind:        'claude-json'
			permission_modes:        ['ask', 'accept-edits', 'plan', 'bypass']
			session_resume_verified: true // --resume, measured claude 2.1.322 in agent-toolkit
			supports_streaming_json: true
			supports_session_resume: true
			supports_mcp:            true
			supports_approvals:      true
			status:                  'verified'
			usage_reporting:         'adapter-reported' // result frame usage + total_cost_usd (session-cumulative)
		},
		ProviderCliSpec{
			id:                      'codex'
			name:                    'OpenAI Codex'
			exec:                    'codex'
			binary_names:            ['codex']
			version_args:            ['--version']
			protocol:                'app-server'
			auth_probe_path:         '~/.codex/auth.json'
			auth_check:              ['login', 'status']
			auth_status_args:        ['login', 'status']
			auth_status_kind:        'codex-text'
			permission_modes:        ['ask', 'accept-edits', 'plan', 'bypass']
			session_resume_verified: true // thread/resume, measured codex-cli 0.167.2
			supports_streaming_json: true
			supports_session_resume: true
			supports_mcp:            true
			supports_approvals:      true
			status:                  'verified'
			usage_reporting:         'not-published' // tokenUsage last/total are not per-turn spend
		},
		ProviderCliSpec{
			id:                      'opencode'
			name:                    'OpenCode'
			exec:                    'opencode'
			binary_names:            ['opencode']
			version_args:            ['--version']
			protocol:                'acp'
			auth_probe_path:         '~/.local/share/opencode/auth.json'
			permission_modes:        ['ask'] // ACP approvals are ask-only; see opencode_permission_mode_supported
			session_resume_verified: true    // session/load with safe session id
			supports_streaming_json: true
			supports_session_resume: true
			supports_mcp:            true
			supports_approvals:      true
			status:                  'verified'
			usage_reporting:         'adapter-reported' // prompt result input/output tokens; cost never reported
		},
		ProviderCliSpec{
			id:                      'muse'
			name:                    'Muse Code'
			exec:                    'muse'
			binary_names:            ['muse']
			version_args:            ['--version']
			protocol:                'acp' // `muse acp`, verified live against Muse Code 1.4.20 (initialize + session/new)
			auth_probe_path:         '~/.config/muse/auth.json'
			permission_modes:        ['ask'] // runner forces mode=onRequest; Muse defaults sessions to allowAll
			session_resume_verified: false   // loadSession advertised live, resume path not yet exercised
			supports_streaming_json: true
			supports_session_resume: false
			supports_mcp:            true
			supports_approvals:      true
			status:                  'verified'
			usage_reporting:         'unknown' // prompt-result usage not yet measured for Muse
		},
		ProviderCliSpec{
			id:                      'cursor-agent'
			name:                    'Cursor Agent'
			exec:                    'cursor-agent'
			binary_names:            ['cursor-agent']
			version_args:            ['--version']
			protocol:                'acp' // initialize observed on cursor-agent 2026.09.15-d2fe57e
			auth_check:              ['status', '--format', 'json']
			auth_status_args:        ['status', '--format', 'json']
			auth_status_kind:        'cursor-json' // isAuthenticated observed; no credential contents read
			permission_modes:        []            // disabled until Cursor's ACP permission options are verified
			session_resume_verified: false
			supports_streaming_json: true
			supports_session_resume: false
			supports_mcp:            false
			supports_approvals:      false
			status:                  'blocked'
			usage_reporting:         'unknown'
			launch_blocked_reason:   'Cursor Agent is discovered but not launchable: Veasel has not implemented the required ACP authenticate(cursor_login) step or verified Cursor permission responses. Continue with the configured model provider or a verified CLI runner; authenticating Cursor with its own CLI does not enable it here.'
		},
		ProviderCliSpec{
			id:                      'gemini-cli'
			name:                    'Gemini CLI'
			exec:                    'gemini'
			binary_names:            ['gemini']
			version_args:            ['--version']
			protocol:                'gemini-stream-json' // `gemini -p ... --output-format stream-json`
			auth_probe_path:         '~/.gemini/oauth_creds.json'
			permission_modes:        ['ask', 'accept-edits', 'plan', 'bypass']
			session_resume_verified: false
			supports_streaming_json: true
			supports_session_resume: true
			supports_mcp:            true
			supports_approvals:      true
			status:                  'experimental'
			usage_reporting:         'adapter-reported'
		},
		ProviderCliSpec{
			id:                      'copilot-cli'
			name:                    'GitHub Copilot CLI'
			exec:                    'copilot'
			binary_names:            ['copilot', 'gh']
			version_args:            ['--version']
			protocol:                'copilot-headless' // `copilot -p ...` or `gh copilot`
			auth_probe_path:         '~/.config/gh/hosts.yml'
			permission_modes:        ['ask', 'bypass']
			session_resume_verified: false
			supports_streaming_json: false
			supports_session_resume: false
			supports_mcp:            true
			supports_approvals:      true
			status:                  'experimental'
			usage_reporting:         'not-published'
		},
		ProviderCliSpec{
			id:                      'pi'
			name:                    'Pi'
			exec:                    'pi'
			binary_names:            ['pi']
			version_args:            ['--version']
			protocol:                'pi-json' // `pi --mode json -p ...`
			auth_probe_path:         '~/.pi/agent/auth.json'
			permission_modes:        [] // headless `--mode json` exposes no interactive approval control
			session_resume_verified: false
			supports_streaming_json: true
			supports_session_resume: true
			supports_mcp:            false
			supports_approvals:      false
			status:                  'experimental'
			usage_reporting:         'adapter-reported'
		},
		ProviderCliSpec{
			id:                      'goose'
			name:                    'Goose'
			exec:                    'goose'
			binary_names:            ['goose']
			version_args:            ['--version']
			protocol:                'goose-headless' // `goose run --text ... --output-format stream-json`
			auth_probe_path:         '~/.config/goose/config.yaml'
			permission_modes:        ['ask', 'bypass']
			session_resume_verified: false
			supports_streaming_json: true
			supports_session_resume: true
			supports_mcp:            true
			supports_approvals:      true
			status:                  'experimental'
			usage_reporting:         'not-published'
		},
		ProviderCliSpec{
			id:                      'aider'
			name:                    'Aider'
			exec:                    'aider'
			binary_names:            ['aider']
			version_args:            ['--version']
			protocol:                'aider-headless' // `aider --message ... --no-auto-commits`
			auth_probe_path:         '~/.aider.conf.yml'
			permission_modes:        ['ask', 'bypass']
			session_resume_verified: false
			supports_streaming_json: false
			supports_session_resume: false
			supports_mcp:            false
			supports_approvals:      true
			status:                  'experimental'
			usage_reporting:         'not-published'
		},
		ProviderCliSpec{
			id:                      'qwen-code'
			name:                    'Qwen Code'
			exec:                    'qwen'
			binary_names:            ['qwen']
			version_args:            ['--version']
			protocol:                'qwen-stream-json' // `qwen -p ... --output-format stream-json`
			auth_probe_path:         '~/.qwen/oauth_creds.json'
			permission_modes:        ['ask', 'bypass']
			session_resume_verified: false
			supports_streaming_json: true
			supports_session_resume: false
			supports_mcp:            true
			supports_approvals:      true
			status:                  'experimental'
			usage_reporting:         'adapter-reported'
		},
	]
}

pub fn provider_cli_candidate_binaries(spec ProviderCliSpec) []string {
	if spec.binary_names.len > 0 {
		return spec.binary_names
	}
	if spec.exec.len > 0 {
		return [spec.exec]
	}
	return []string{}
}

pub fn provider_cli_version_args(spec ProviderCliSpec) []string {
	if spec.version_args.len > 0 {
		return spec.version_args
	}
	return ['--version']
}

pub fn provider_cli_auth_check_args(spec ProviderCliSpec) []string {
	if spec.auth_check.len > 0 {
		return spec.auth_check
	}
	return spec.auth_status_args
}

pub fn provider_cli_status_label(spec ProviderCliSpec) string {
	if spec.status.len > 0 {
		return spec.status
	}
	if spec.launch_blocked_reason.len > 0 || spec.protocol == 'unknown'
		|| spec.permission_modes.len == 0 {
		return 'blocked'
	}
	return 'verified'
}

pub fn provider_cli_resolve_binary(spec ProviderCliSpec, lookup fn (string) ?string) (string, string) {
	for candidate in provider_cli_candidate_binaries(spec) {
		if resolved := lookup(candidate) {
			if resolved.len > 0 {
				return candidate, resolved
			}
		}
	}
	return '', ''
}

pub fn provider_cli_by_id(id string) ?ProviderCliSpec {
	for spec in provider_cli_registry() {
		if spec.id == id {
			return spec
		}
	}
	return none
}

// provider_cli_protocol_wired reports whether a CLI protocol is wired into
// Veasel's session turn runner (`provider_cli_session.v`).
pub fn provider_cli_protocol_wired(protocol string) bool {
	return protocol in ['stream-json', 'app-server', 'acp']
}

// validate_provider_cli_launch is the #638 pre-launch gate: unknown
// provider, unverified or unwired protocol, or an unsupported permission mode
// all fail closed with a reason the caller can surface verbatim.
pub fn validate_provider_cli_launch(id string, permission_mode string) !ProviderCliSpec {
	spec := provider_cli_by_id(id) or {
		return error('unknown installed-CLI provider: ${id}')
	}
	if spec.protocol == 'unknown' {
		return error('${spec.name} protocol is not verified; refusing to launch')
	}
	if spec.launch_blocked_reason.len > 0 {
		return error(spec.launch_blocked_reason)
	}
	if !provider_cli_protocol_wired(spec.protocol) {
		return error('${spec.name} is experimental (discovery/adapter-only): protocol ${spec.protocol} is not yet wired for Veasel session turns')
	}
	if permission_mode !in spec.permission_modes {
		return error('${spec.name} does not support permission mode "${permission_mode}"')
	}
	return spec
}
