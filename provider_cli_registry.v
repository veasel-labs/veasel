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
	id                      string // claude-code|codex|opencode|muse|cursor-agent|agy|copilot-cli|pi|goose|aider|qwen-code
	name                    string
	exec                    string
	binary_names            []string // candidate executable names in priority order (defaults to [exec])
	version_args            []string // non-mutating version probe argv (defaults to ['--version'])
	acp_args                []string // ACP spawn argv (defaults to ['acp'] when protocol == 'acp')
	protocol                string   // stream-json|app-server|acp|cursor-stream-json|agy-stream-json|copilot-headless|pi-json|goose-headless|aider-headless|qwen-stream-json|unknown
	auth_probe_path         string   // '~/...' presence hint, '' if none; contents are never read
	auth_probe_paths        []string // optional ordered presence-hint paths ('~/...'); contents are never read
	auth_check              []string // provider-owned, non-mutating auth check argv (mirrors auth_status_args when supported)
	auth_status_args        []string // provider-owned, non-mutating local auth check
	auth_status_kind        string   // claude-json|codex-text|cursor-json|'' when unsupported
	permission_modes        []string
	session_resume_verified bool
	supports_streaming_json bool
	supports_session_resume bool
	supports_mcp            bool
	supports_approvals      bool
	supports_mid_run_steer  bool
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
			supports_mid_run_steer:  true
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
			supports_mid_run_steer:  true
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
			supports_mid_run_steer:  true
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
			supports_mid_run_steer:  true
			status:                  'verified'
			usage_reporting:         'unknown' // prompt-result usage not yet measured for Muse
		},
		ProviderCliSpec{
			id:                      'cursor-agent'
			name:                    'Cursor Agent'
			exec:                    'cursor-agent'
			binary_names:            ['cursor-agent']
			version_args:            ['--version']
			protocol:                'cursor-stream-json' // `cursor-agent -p --output-format stream-json --stream-partial-output`
			auth_check:              ['status', '--format', 'json']
			auth_status_args:        ['status', '--format', 'json']
			auth_status_kind:        'cursor-json' // isAuthenticated observed; no credential contents read
			permission_modes:        ['ask', 'plan', 'bypass']
			session_resume_verified: false
			supports_streaming_json: true
			supports_session_resume: false
			supports_mcp:            false
			supports_approvals:      true
			status:                  'verified'
			usage_reporting:         'unknown'
		},
		// Google Gemini is served via Veasel's direct Gemini HTTP adapter (`provider.v`)
		// and `agy` (Antigravity CLI, `acp`). Legacy `gemini-cli` (`exec: 'gemini'`)
		// was retired in #947 (`people_parity_acceptance_test.v` enforces its absence)
		// to keep fail-closed auth/protocol verification via `agy` and direct APIs.
		ProviderCliSpec{
			id:                      'agy'
			name:                    'Antigravity CLI'
			exec:                    'agy'
			binary_names:            ['agy']
			version_args:            ['--version']
			acp_args:                ['acp']
			protocol:                'acp' // `agy acp` (plus headless `agy -p --output-format stream-json`)
			auth_probe_path:         '~/.gemini/antigravity-cli/antigravity-oauth-token'
			auth_probe_paths:        [
				'~/.gemini/antigravity-cli/antigravity-oauth-token',
				'~/.gemini/antigravity/oauth_creds.json',
				'~/.gemini/oauth_creds.json',
			]
			permission_modes:        ['ask', 'accept-edits', 'plan', 'bypass']
			session_resume_verified: true
			supports_streaming_json: true
			supports_session_resume: true
			supports_mcp:            true
			supports_approvals:      true
			status:                  'verified'
			usage_reporting:         'adapter-reported'
		},
		ProviderCliSpec{
			id:                      'copilot-cli'
			name:                    'GitHub Copilot CLI'
			exec:                    'copilot'
			binary_names:            ['copilot', 'gh']
			version_args:            ['--version']
			acp_args:                ['--acp']
			protocol:                'acp' // `copilot --acp` with `copilot -p` fallback
			auth_probe_path:         '~/.config/gh/hosts.yml'
			permission_modes:        ['ask', 'bypass']
			session_resume_verified: false
			supports_streaming_json: false
			supports_session_resume: false
			supports_mcp:            true
			supports_approvals:      true
			status:                  'verified'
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
		ProviderCliSpec{
			id:                      'amp'
			name:                    'Amp'
			exec:                    'amp'
			binary_names:            ['amp']
			version_args:            ['--version']
			protocol:                'unknown'
			auth_probe_path:         '~/.local/share/amp/secrets.json'
			permission_modes:        []string{}
			session_resume_verified: false
			status:                  'blocked'
			usage_reporting:         'unknown'
			launch_blocked_reason:   'Amp headless protocol and approval modes have not been verified in this runtime'
		},
		ProviderCliSpec{
			id:                      'cline'
			name:                    'Cline'
			exec:                    'cline'
			binary_names:            ['cline']
			version_args:            ['--version']
			protocol:                'unknown'
			auth_probe_path:         '~/.cline/data/globalState.json'
			permission_modes:        []string{}
			session_resume_verified: false
			status:                  'blocked'
			usage_reporting:         'unknown'
			launch_blocked_reason:   'Cline CLI protocol and approval modes have not been verified in this runtime'
		},
		ProviderCliSpec{
			id:                      'crush'
			name:                    'Crush'
			exec:                    'crush'
			binary_names:            ['crush']
			version_args:            ['--version']
			protocol:                'unknown'
			auth_probe_path:         '~/.local/share/crush/crush.json'
			permission_modes:        []string{}
			session_resume_verified: false
			status:                  'blocked'
			usage_reporting:         'unknown'
			launch_blocked_reason:   'Crush CLI protocol and approval modes have not been verified in this runtime'
		},
		ProviderCliSpec{
			id:                      'droid'
			name:                    'Factory Droid'
			exec:                    'droid'
			binary_names:            ['droid']
			version_args:            ['--version']
			protocol:                'unknown'
			auth_probe_path:         '~/.factory/auth.json'
			permission_modes:        []string{}
			session_resume_verified: false
			status:                  'blocked'
			usage_reporting:         'unknown'
			launch_blocked_reason:   'Droid CLI protocol and approval modes have not been verified in this runtime'
		},
		ProviderCliSpec{
			id:                      'kiro'
			name:                    'Kiro CLI'
			exec:                    'kiro-cli'
			binary_names:            ['kiro-cli', 'kiro']
			version_args:            ['--version']
			protocol:                'unknown'
			auth_probe_path:         '~/.kiro/settings/cli.json'
			permission_modes:        []string{}
			session_resume_verified: false
			status:                  'blocked'
			usage_reporting:         'unknown'
			launch_blocked_reason:   'Kiro CLI protocol and approval modes have not been verified in this runtime'
		},
		ProviderCliSpec{
			id:                      'vibe'
			name:                    'Mistral Vibe'
			exec:                    'vibe'
			binary_names:            ['vibe']
			version_args:            ['--version']
			protocol:                'unknown'
			auth_probe_path:         '~/.vibe/config.toml'
			permission_modes:        []string{}
			session_resume_verified: false
			status:                  'blocked'
			usage_reporting:         'unknown'
			launch_blocked_reason:   'Vibe CLI protocol and approval modes have not been verified in this runtime'
		},
		ProviderCliSpec{
			id:                      'warp'
			name:                    'Warp Agent'
			exec:                    'warp-cli'
			binary_names:            ['warp-cli', 'warp']
			version_args:            ['--version']
			protocol:                'unknown'
			auth_probe_path:         '~/.config/warp-terminal/user_preferences.json'
			permission_modes:        []string{}
			session_resume_verified: false
			status:                  'blocked'
			usage_reporting:         'unknown'
			launch_blocked_reason:   'Warp CLI protocol and approval modes have not been verified in this runtime'
		},
		ProviderCliSpec{
			id:                      'windsurf'
			name:                    'Windsurf CLI'
			exec:                    'windsurf'
			binary_names:            ['windsurf']
			version_args:            ['--version']
			protocol:                'unknown'
			auth_probe_path:         '~/.codeium/windsurf/mcp_config.json'
			permission_modes:        []string{}
			session_resume_verified: false
			status:                  'blocked'
			usage_reporting:         'unknown'
			launch_blocked_reason:   'Windsurf CLI protocol and approval modes have not been verified in this runtime'
		},
		ProviderCliSpec{
			id:                      'zcode'
			name:                    'ZCode'
			exec:                    'zcode'
			binary_names:            ['zcode']
			version_args:            ['--version']
			protocol:                'unknown'
			auth_probe_path:         '~/.zcode/config.json'
			permission_modes:        []string{}
			session_resume_verified: false
			status:                  'blocked'
			usage_reporting:         'unknown'
			launch_blocked_reason:   'ZCode CLI protocol and approval modes have not been verified in this runtime'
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

pub fn provider_cli_acp_args(spec ProviderCliSpec) []string {
	if spec.acp_args.len > 0 {
		return spec.acp_args
	}
	return ['acp']
}

pub fn provider_cli_auth_probe_paths(spec ProviderCliSpec) []string {
	mut paths := []string{}
	if spec.auth_probe_path.len > 0 {
		paths << spec.auth_probe_path
	}
	for p in spec.auth_probe_paths {
		if p.len > 0 && p !in paths {
			paths << p
		}
	}
	return paths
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
	return protocol in ['stream-json', 'app-server', 'acp', 'cursor-stream-json', 'agy-stream-json',
		'copilot-headless', 'pi-json', 'goose-headless', 'aider-headless', 'qwen-stream-json']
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

const max_cli_flags_count = 32
const max_cli_flag_bytes = 256
const max_custom_command_bytes = 256

pub fn validate_custom_command(raw string) !string {
	cmd := raw.trim_space()
	if cmd.len == 0 || cmd.len > max_custom_command_bytes {
		return error('custom_command must be 1 to ${max_custom_command_bytes} characters')
	}
	for ch in cmd {
		if ch <= 32 || ch == 127 {
			return error('custom_command must be a single executable token without whitespace or control characters')
		}
		if ch in [`;`, `|`, `&`, `$`, `\``, `>`, `<`, `(`, `)`, `{`, `}`, `[`, `]`, `*`, `?`, `~`,
			`!`, `\\`, `'`, `"`] {
			return error('custom_command must not contain shell metacharacters')
		}
	}
	return cmd
}

pub fn is_cli_protocol_clobbering_flag(flag string) bool {
	name := flag.split('=')[0].trim_space().to_lower()
	return name in ['-p', '--print', '--prompt', '--acp', '--output-format', '--input-format',
		'--resume', '-r', '--continue', '-c', '--session-id', '--conversation',
		'--stream-partial-output', '--include-partial-messages', '--replay-user-messages']
}

pub fn is_cli_escalation_flag(flag string) bool {
	name := flag.split('=')[0].trim_space().to_lower()
	return name in ['--dangerously-skip-permissions', '--dangerously-bypass-approvals-and-sandbox',
		'--yolo', '--allow-all-tools', '--allow-all-paths', '--allow-all-urls', '--allow-all',
		'--autopilot', '--approve-mcps', '--trust-all-tools', '--trust', '--yes-always', '--full-auto',
		'--force', '-f', '--permission-mode', '--permission-prompt-tool', '--approval-mode', '--mode',
		'-y', '--yes', '--auto-approve']
}

pub fn validate_cli_flags(flags []string, permission_mode string, confirm_bypass bool) ![]string {
	if flags.len > max_cli_flags_count {
		return error('cli_flags exceeds ${max_cli_flags_count} entries')
	}
	mut clean := []string{cap: flags.len}
	for raw in flags {
		if raw.len == 0 || raw.len > max_cli_flag_bytes {
			return error('each cli_flags entry must be 1 to ${max_cli_flag_bytes} characters')
		}
		for ch in raw {
			if ch < 32 || ch == 127 {
				return error('cli_flags entries must not contain NUL or control characters')
			}
		}
		if raw.trim_space().len == 0 {
			return error('cli_flags entries must not be blank')
		}
		if is_cli_protocol_clobbering_flag(raw) {
			return error('cli_flags cannot override protocol flag: ${raw}')
		}
		if is_cli_escalation_flag(raw) && !(permission_mode == 'bypass' && confirm_bypass) {
			return error('cli_flags permission-escalation flag "${raw}" requires permission_mode "bypass" with confirm_bypass: true')
		}
		clean << raw
	}
	return clean
}
