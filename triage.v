module main

import db.sqlite
import json2
import os
import time

const triage_command_help = 'Usage: veasel triage [options]

Run self-diagnostics across Veasel runtime, OS sandbox containment, installed CLI harnesses,
local SQLite/WAL health, and self-hosted readiness for Individuals, Teams, and Home Labs.
All secret values are automatically redacted.

Options:
      --data-dir <path>                 Inspect an alternate VEASEL_DATA_DIR
      --db <path>                       Inspect an alternate SQLite store path
      --audience <all|individual|team|homelab>
                                        Filter audience readiness output (default: all)
      --skip-cli-probes                 Skip invoking external CLI --version/auth probes
      --json                            Emit machine-readable JSON
  -h, --help                            Show this help

Examples:
  veasel triage
  veasel triage --json
  veasel triage --audience homelab --json'

pub struct TriageCliOptions {
pub mut:
	data_dir        string
	db_path         string
	audience        string = 'all'
	skip_cli_probes bool
	json            bool
}

pub struct TriageSandboxReport {
pub:
	platform             string
	default_provider     string   @[json: 'default_provider']
	selected_provider    string   @[json: 'selected_provider']
	os_native_available  bool     @[json: 'os_native_available']
	os_native_provider   string   @[json: 'os_native_provider']
	os_native_executable string   @[json: 'os_native_executable'; omitempty]
	shell_sandbox_mode   string   @[json: 'shell_sandbox_mode']
	mcp_sandbox_mode     string   @[json: 'mcp_sandbox_mode']
	shell_network_policy string   @[json: 'shell_network_policy']
	fail_closed          bool     @[json: 'fail_closed']
	container_providers  []string @[json: 'container_providers']
	status               string
	detail               string
}

pub struct TriageHarnessItem {
pub:
	id            string
	name          string
	exec          string
	protocol      string
	status        string
	installed     bool
	version       string @[omitempty]
	auth_state    string @[json: 'auth_state']
	launchable    bool
	launch_reason string @[json: 'launch_reason'; omitempty]
}

pub struct TriageHarnessesReport {
pub:
	total_registered    int             @[json: 'total_registered']
	verified_count      int             @[json: 'verified_count']
	experimental_count  int             @[json: 'experimental_count']
	blocked_count       int             @[json: 'blocked_count']
	installed_count     int             @[json: 'installed_count']
	ready_count         int             @[json: 'ready_count']
	probes_skipped      bool            @[json: 'probes_skipped']
	api_keys_configured map[string]bool @[json: 'api_keys_configured']
	harnesses           []TriageHarnessItem
}

pub struct TriageSqliteReport {
pub:
	db_path         string @[json: 'db_path']
	exists          bool
	db_bytes        i64    @[json: 'db_bytes']
	wal_bytes       i64    @[json: 'wal_bytes']
	shm_bytes       i64    @[json: 'shm_bytes']
	journal_mode    string @[json: 'journal_mode']
	integrity_ok    bool   @[json: 'integrity_ok']
	schema_version  int    @[json: 'schema_version']
	expected_schema int    @[json: 'expected_schema']
	sessions_count  int    @[json: 'sessions_count']
	status          string
	detail          string
}

pub struct TriageSelfHostedReport {
pub:
	self_hosted_enabled        bool   @[json: 'self_hosted_enabled']
	data_dir                   string @[json: 'data_dir']
	data_dir_exists            bool   @[json: 'data_dir_exists']
	api_token_configured       bool   @[json: 'api_token_configured']
	api_token_file_private     bool   @[json: 'api_token_file_private']
	master_key_configured      bool   @[json: 'master_key_configured']
	public_url                 string @[json: 'public_url'; omitempty]
	allow_hosts_configured     bool   @[json: 'allow_hosts_configured']
	allow_origins_configured   bool   @[json: 'allow_origins_configured']
	magic_code_enabled         bool   @[json: 'magic_code_enabled']
	smtp_configured            bool   @[json: 'smtp_configured']
	oidc_configured            bool   @[json: 'oidc_configured']
	trusted_proxies_configured bool   @[json: 'trusted_proxies_configured']
	web_dir_ready              bool   @[json: 'web_dir_ready']
	issues                     []string
}

pub struct TriageAudienceStatus {
pub:
	id         string
	label      string
	ready      bool
	status     string // ready | partial | action-required
	summary    string
	next_steps []string @[json: 'next_steps']
}

pub struct TriageReport {
pub:
	ok              bool
	version         string
	os              string
	checked_at      string @[json: 'checked_at']
	sandbox         TriageSandboxReport
	harnesses       TriageHarnessesReport
	sqlite          TriageSqliteReport
	self_hosted     TriageSelfHostedReport @[json: 'self_hosted']
	audiences       []TriageAudienceStatus
	redaction_guard string @[json: 'redaction_guard']
}

pub struct TriageEnvInput {
pub:
	sandbox_env     SandboxProbeEnv
	env             map[string]string
	use_os_env      bool = true
	cli_statuses    []ProviderCliStatus
	use_cli_probes  bool = true
	skip_cli_probes bool
}

fn parse_triage_cli_args(args []string, default_dir string) !TriageCliOptions {
	mut options := TriageCliOptions{
		data_dir: default_dir
		db_path:  os.join_path(default_dir, 'veasel.sqlite3')
	}
	mut db_overridden := false
	mut i := 0
	for i < args.len {
		arg := args[i]
		match arg {
			'--data-dir' {
				i++
				if i >= args.len || args[i].trim_space().len == 0 {
					return error('--data-dir expects a directory path')
				}
				options.data_dir = args[i].trim_space()
				if !db_overridden {
					options.db_path = os.join_path(options.data_dir, 'veasel.sqlite3')
				}
			}
			'--db' {
				i++
				if i >= args.len || args[i].trim_space().len == 0 {
					return error('--db expects a SQLite file path')
				}
				options.db_path = args[i].trim_space()
				db_overridden = true
			}
			'--audience' {
				i++
				if i >= args.len {
					return error('--audience expects one of all, individual, team, homelab')
				}
				aud := args[i].trim_space().to_lower()
				if aud !in ['all', 'individual', 'team', 'homelab'] {
					return error('--audience must be one of all, individual, team, homelab')
				}
				options.audience = aud
			}
			'--skip-cli-probes' {
				options.skip_cli_probes = true
			}
			'--json' {
				options.json = true
			}
			'--help', '-h' {
				return error('help')
			}
			else {
				return error('unknown triage option: ${arg}')
			}
		}
		i++
	}
	return options
}

fn triage_env_get(input TriageEnvInput, key string) string {
	if !input.use_os_env {
		return input.env[key] or { '' }
	}
	if val := input.env[key] {
		return val
	}
	return os.getenv_opt(key) or { '' }
}

fn triage_secret_values(input TriageEnvInput) []string {
	mut values := []string{}
	if input.use_os_env {
		values << trace_secret_env_values()
	}
	for name, value in input.env {
		if value.len < 8 {
			continue
		}
		upper := name.to_upper()
		if upper.contains('KEY') || upper.contains('TOKEN') || upper.contains('SECRET')
			|| upper.contains('PASSWORD') || upper.contains('PASSWD')
			|| upper.contains('CREDENTIAL') || upper.contains('PRIVATE') {
			if value !in values {
				values << value
			}
		}
	}
	values.sort(a.len > b.len)
	return values
}

fn triage_redact(text string, secrets []string) string {
	return redact_trace_text(text, secrets)
}

fn triage_sandbox_report(input TriageEnvInput, secrets []string) TriageSandboxReport {
	probe_env := if input.sandbox_env.mocked {
		input.sandbox_env
	} else {
		SandboxProbeEnv{
			selected_env: triage_env_get(input, sandbox_provider_env)
		}
	}
	catalog := probe_sandbox_providers_with(probe_env)
	native_id := match catalog.platform {
		'linux' { 'bwrap' }
		'macos' { 'seatbelt' }
		'windows' { 'windows-job' }
		else { '' }
	}
	mut os_native_avail := false
	mut os_native_exe := ''
	mut containers := []string{}
	for p in catalog.providers {
		if p.id == native_id {
			os_native_avail = p.available
			os_native_exe = p.executable
		} else if p.kind in ['container', 'microvm'] && p.available {
			containers << p.id
		}
	}
	raw_shell_mode := triage_env_get(input, 'VEASEL_SHELL_SANDBOX').trim_space().to_lower()
	shell_mode := if raw_shell_mode.len > 0 { raw_shell_mode } else { 'require' }
	raw_mcp_mode := triage_env_get(input, 'VEASEL_MCP_STDIO_SANDBOX').trim_space().to_lower()
	mcp_mode := if raw_mcp_mode.len > 0 { raw_mcp_mode } else { 'require' }
	raw_net := triage_env_get(input, 'VEASEL_SHELL_SANDBOX_NETWORK').trim_space().to_lower()
	net_policy := if raw_net.len > 0 { raw_net } else { 'deny' }
	allow_unsandboxed := triage_env_get(input, 'VEASEL_SHELL_ALLOW_UNSANDBOXED').trim_space() == '1'
	fail_closed := !allow_unsandboxed && shell_mode != 'off' && mcp_mode != 'off'

	status := if os_native_avail && fail_closed {
		'ready'
	} else if containers.len > 0 && fail_closed {
		'degraded'
	} else if !fail_closed {
		'warn'
	} else {
		'degraded'
	}
	detail := if os_native_avail {
		'OS-native sandbox (${native_id}) available at ${os_native_exe}; fail-closed=${fail_closed}'
	} else if native_id.len > 0 {
		'OS-native sandbox (${native_id}) unavailable on ${catalog.platform}; shell/MCP execution fails closed unless installed'
	} else {
		'No OS-native sandbox defined for platform ${catalog.platform}'
	}
	return TriageSandboxReport{
		platform:             catalog.platform
		default_provider:     catalog.default_provider
		selected_provider:    catalog.selected_provider
		os_native_available:  os_native_avail
		os_native_provider:   native_id
		os_native_executable: triage_redact(os_native_exe, secrets)
		shell_sandbox_mode:   shell_mode
		mcp_sandbox_mode:     mcp_mode
		shell_network_policy: net_policy
		fail_closed:          fail_closed
		container_providers:  containers
		status:               status
		detail:               triage_redact(detail, secrets)
	}
}

fn triage_harnesses_report(options TriageCliOptions, input TriageEnvInput, secrets []string) TriageHarnessesReport {
	registry := provider_cli_registry()
	mut statuses := []ProviderCliStatus{}
	mut probes_skipped := options.skip_cli_probes || input.skip_cli_probes
	if input.cli_statuses.len > 0 {
		statuses = input.cli_statuses.clone()
		probes_skipped = false
	} else if probes_skipped || !input.use_cli_probes {
		probes_skipped = true
		statuses = registry.map(provider_cli_status_from_probe(it, '', '', false))
	} else {
		statuses = provider_cli_statuses()
	}

	mut verified_count := 0
	mut experimental_count := 0
	mut blocked_count := 0
	mut installed_count := 0
	mut ready_count := 0
	mut items := []TriageHarnessItem{cap: statuses.len}
	for st in statuses {
		match st.status {
			'verified', 'ready' { verified_count++ }
			'experimental' { experimental_count++ }
			else { blocked_count++ }
		}
		if st.installed {
			installed_count++
		}
		if provider_cli_is_ready(st) {
			ready_count++
		}
		if st.installed || st.status == 'verified' {
			items << TriageHarnessItem{
				id:            st.id
				name:          st.name
				exec:          st.exec
				protocol:      st.protocol
				status:        st.status
				installed:     st.installed
				version:       triage_redact(st.version, secrets)
				auth_state:    st.auth_state
				launchable:    st.launchable
				launch_reason: triage_redact(st.launch_reason, secrets)
			}
		}
	}
	mut api_keys := map[string]bool{}
	for provider_key, env_name in {
		'openai':    'OPENAI_API_KEY'
		'anthropic': 'ANTHROPIC_API_KEY'
		'gemini':    'GEMINI_API_KEY'
		'meta':      'META_API_KEY'
	} {
		api_keys[provider_key] = triage_env_get(input, env_name).trim_space().len > 0
	}
	return TriageHarnessesReport{
		total_registered:    registry.len
		verified_count:      verified_count
		experimental_count:  experimental_count
		blocked_count:       blocked_count
		installed_count:     installed_count
		ready_count:         ready_count
		probes_skipped:      probes_skipped
		api_keys_configured: api_keys
		harnesses:           items
	}
}

fn triage_sqlite_report(db_path string, secrets []string) TriageSqliteReport {
	if db_path.len == 0 || !os.is_file(db_path) {
		return TriageSqliteReport{
			db_path:         triage_redact(db_path, secrets)
			exists:          false
			expected_schema: latest_schema_version
			status:          'not_initialized'
			detail:          'SQLite store does not exist yet (initialized lazily on first `veasel serve` or `veasel run`)'
		}
	}
	db_size := if info := os.stat(db_path) { i64(info.size) } else { i64(0) }
	wal_size := if info := os.stat('${db_path}-wal') { i64(info.size) } else { i64(0) }
	shm_size := if info := os.stat('${db_path}-shm') { i64(info.size) } else { i64(0) }

	mut db := sqlite.connect(db_path) or {
		return TriageSqliteReport{
			db_path:         triage_redact(db_path, secrets)
			exists:          true
			db_bytes:        db_size
			wal_bytes:       wal_size
			shm_bytes:       shm_size
			expected_schema: latest_schema_version
			status:          'error'
			detail:          triage_redact('unable to open SQLite database: ${err.msg()}',
				secrets)
		}
	}
	defer {
		db.close() or {}
	}
	_ = db.busy_timeout(1500)
	journal_rows := db.exec('PRAGMA journal_mode') or { []sqlite.Row{} }
	journal_mode := if journal_rows.len > 0 {
		journal_rows[0].val(0).trim_space().to_lower()
	} else {
		'unknown'
	}
	qc_rows := db.exec('PRAGMA quick_check(1)') or { []sqlite.Row{} }
	integrity_ok := qc_rows.len > 0 && qc_rows[0].val(0).trim_space().to_lower() == 'ok'

	mut schema_ver := 0
	if sqlite_table_exists(&db, 'schema_migrations') {
		schema_ver = db.q_int('SELECT COALESCE(MAX(version), 0) FROM schema_migrations') or { 0 }
	}
	mut sessions_count := 0
	if sqlite_table_exists(&db, 'sessions') {
		sessions_count = db.q_int('SELECT COUNT(*) FROM sessions') or { 0 }
	}
	status := if !integrity_ok {
		'error'
	} else if journal_mode == 'wal' && schema_ver == latest_schema_version {
		'healthy'
	} else {
		'degraded'
	}
	detail := if !integrity_ok {
		'SQLite quick_check failed; back up and inspect ${db_path}'
	} else if journal_mode != 'wal' {
		'journal_mode=${journal_mode} (expected wal for concurrent readers)'
	} else if schema_ver != latest_schema_version {
		'schema version ${schema_ver} differs from runtime ${latest_schema_version}'
	} else {
		'SQLite WAL healthy (schema v${schema_ver}, ${sessions_count} sessions)'
	}
	return TriageSqliteReport{
		db_path:         triage_redact(db_path, secrets)
		exists:          true
		db_bytes:        db_size
		wal_bytes:       wal_size
		shm_bytes:       shm_size
		journal_mode:    journal_mode
		integrity_ok:    integrity_ok
		schema_version:  schema_ver
		expected_schema: latest_schema_version
		sessions_count:  sessions_count
		status:          status
		detail:          triage_redact(detail, secrets)
	}
}

fn triage_sanitize_public_url(raw string, secrets []string) string {
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return ''
	}
	return triage_redact(trimmed, secrets)
}

fn triage_self_hosted_report(options TriageCliOptions, input TriageEnvInput, secrets []string) TriageSelfHostedReport {
	self_hosted := triage_env_get(input, 'VEASEL_SELF_HOSTED').trim_space().to_lower() in [
		'1',
		'true',
		'yes',
	]
	data_dir := options.data_dir
	data_dir_exists := data_dir.len > 0 && os.is_dir(data_dir)
	env_token := triage_env_get(input, api_token_env).trim_space()
	token_file := os.join_path(data_dir, api_token_file_name)
	token_file_exists := data_dir.len > 0 && (os.is_file(token_file) || os.is_link(token_file))
	mut token_file_private := true
	if token_file_exists {
		verify_private_file(token_file) or { token_file_private = false }
	}
	api_token_ok := env_token.len >= api_token_env_min_len
		|| (token_file_exists && token_file_private)

	env_master := triage_env_get(input, enterprise_master_key_env).trim_space()
	master_file := os.join_path(data_dir, enterprise_master_key_file)
	mut master_ok := false
	if env_master.len > 0 {
		if _ := decode_enterprise_master_key(env_master) {
			master_ok = true
		}
	} else if data_dir.len > 0 && os.is_file(master_file) {
		master_ok = true
	}

	public_url := triage_sanitize_public_url(triage_env_get(input, 'VEASEL_PUBLIC_URL'),
		secrets)
	allow_hosts := parse_csv_flag_values(triage_env_get(input, 'VEASEL_ALLOW_HOSTS'))
	allow_origins := parse_csv_flag_values(triage_env_get(input, 'VEASEL_ALLOW_ORIGINS'))
	magic_enabled := triage_env_get(input, 'VEASEL_AUTH_MAGIC_CODE_ENABLED').trim_space() != '0'
	smtp_ok := triage_env_get(input, 'VEASEL_SMTP_HOST').trim_space().len > 0
		&& triage_env_get(input, 'VEASEL_SMTP_FROM').trim_space().len > 0
	oidc_ok := triage_env_get(input, 'VEASEL_OIDC_ISSUER').trim_space().len > 0
		&& triage_env_get(input, 'VEASEL_OIDC_CLIENT_ID').trim_space().len > 0
	proxies_ok := parse_csv_flag_values(triage_env_get(input, 'VEASEL_TRUSTED_PROXIES')).len > 0
	web_dir := triage_env_get(input, 'VEASEL_WEB_DIR').trim_space()
	web_dir_ready := web_dir.len > 0 && os.is_dir(web_dir) && !os.is_link(web_dir)
		&& os.is_file(os.join_path(web_dir, 'index.html'))

	mut issues := []string{}
	if token_file_exists && !token_file_private {
		issues << 'api-token permissions are too permissive; run `chmod 600 ${token_file}`'
	}
	if env_master.len > 0 && !master_ok {
		issues << 'VEASEL_MASTER_KEY is set but invalid (expected 64 hex chars or 32-byte base64)'
	}
	if self_hosted {
		if !api_token_ok {
			issues << 'VEASEL_API_TOKEN (min 32 chars) or private api-token file is required for self-hosted mode'
		}
		if !master_ok {
			issues << 'VEASEL_MASTER_KEY (or master.key) is required for sealed enterprise secrets'
		}
		if public_url.len == 0 && allow_hosts.len == 0 {
			issues << 'Set VEASEL_PUBLIC_URL or VEASEL_ALLOW_HOSTS before exposing --self-hosted behind a proxy'
		}
		if !oidc_ok && !smtp_ok {
			issues << 'Configure VEASEL_OIDC_* or VEASEL_SMTP_* for multi-user authentication'
		}
	}
	mut redacted_issues := []string{cap: issues.len}
	for issue in issues {
		redacted_issues << triage_redact(issue, secrets)
	}
	return TriageSelfHostedReport{
		self_hosted_enabled:        self_hosted
		data_dir:                   triage_redact(data_dir, secrets)
		data_dir_exists:            data_dir_exists
		api_token_configured:       api_token_ok
		api_token_file_private:     token_file_private
		master_key_configured:      master_ok
		public_url:                 public_url
		allow_hosts_configured:     allow_hosts.len > 0
		allow_origins_configured:   allow_origins.len > 0
		magic_code_enabled:         magic_enabled
		smtp_configured:            smtp_ok
		oidc_configured:            oidc_ok
		trusted_proxies_configured: proxies_ok
		web_dir_ready:              web_dir_ready
		issues:                     redacted_issues
	}
}

fn triage_has_any_api_key(harnesses TriageHarnessesReport) bool {
	for _, configured in harnesses.api_keys_configured {
		if configured {
			return true
		}
	}
	return false
}

fn triage_audience_statuses(filter string, sandbox TriageSandboxReport, harnesses TriageHarnessesReport, sqlite_rep TriageSqliteReport, sh TriageSelfHostedReport, secrets []string) []TriageAudienceStatus {
	has_provider := harnesses.ready_count > 0 || triage_has_any_api_key(harnesses)
	sqlite_ok := sqlite_rep.status in ['healthy', 'not_initialized']

	mut ind_steps := []string{}
	if !sandbox.os_native_available {
		ind_steps << 'Install OS-native sandbox (${sandbox.os_native_provider}) for fail-closed shell/MCP confinement'
	}
	if !has_provider {
		ind_steps << 'Sign in to a supported CLI harness (claude, codex, opencode, muse, agy) or export an API key'
	}
	if !sqlite_ok {
		ind_steps << 'Inspect SQLite store health: ${sqlite_rep.detail}'
	}
	ind_ready := sandbox.os_native_available && sandbox.fail_closed && sqlite_ok && has_provider
	ind_status := if ind_ready {
		'ready'
	} else if sandbox.fail_closed && sqlite_ok {
		'partial'
	} else {
		'action-required'
	}
	ind := TriageAudienceStatus{
		id:         'individual'
		label:      'Individuals (Local Workstation)'
		ready:      ind_ready
		status:     ind_status
		summary:    triage_redact(if ind_ready {
			'Local workstation ready: ${sandbox.os_native_provider} containment active, SQLite ${sqlite_rep.status}, ${harnesses.ready_count} CLI harness(es) ready'
		} else {
			'Workstation needs setup: sandbox=${sandbox.status}, sqlite=${sqlite_rep.status}, ready_harnesses=${harnesses.ready_count}'
		}, secrets)
		next_steps: ind_steps.map(triage_redact(it, secrets))
	}

	mut team_steps := []string{}
	if !sh.api_token_configured {
		team_steps << 'Set VEASEL_API_TOKEN (32+ chars) or initialize private api-token'
	}
	if !sh.master_key_configured {
		team_steps << 'Set 32-byte VEASEL_MASTER_KEY for AES-256-GCM sealed org/node secrets'
	}
	if sh.public_url.len == 0 && !sh.allow_hosts_configured {
		team_steps << 'Set VEASEL_PUBLIC_URL and VEASEL_ALLOW_HOSTS for reverse-proxy host validation'
	}
	if !sh.oidc_configured && !sh.smtp_configured {
		team_steps << 'Configure VEASEL_OIDC_* or VEASEL_SMTP_* for team login'
	}
	if !sandbox.fail_closed || !sandbox.os_native_available {
		team_steps << 'Ensure OS-native sandbox (${sandbox.os_native_provider}) is available on server/runner nodes'
	}
	team_ready := sh.api_token_configured && sh.master_key_configured
		&& (sh.public_url.len > 0 || sh.allow_hosts_configured)
		&& (sh.oidc_configured || sh.smtp_configured) && sandbox.os_native_available
		&& sandbox.fail_closed && sqlite_ok
	team_status := if team_ready {
		'ready'
	} else if sh.api_token_configured || sh.self_hosted_enabled {
		'partial'
	} else {
		'action-required'
	}
	team := TriageAudienceStatus{
		id:         'team'
		label:      'Teams & Enterprises (Self-Hosted)'
		ready:      team_ready
		status:     team_status
		summary:    triage_redact(if team_ready {
			'Self-hosted team server ready: auth, sealed secrets, host allowlist, and sandbox containment verified'
		} else {
			'Self-hosted team prerequisites pending (${team_steps.len} item(s))'
		}, secrets)
		next_steps: team_steps.map(triage_redact(it, secrets))
	}

	mut home_steps := []string{}
	if !sandbox.os_native_available || !sandbox.fail_closed {
		home_steps << 'Install ${sandbox.os_native_provider} so homelab shell/MCP execution stays fail-closed'
	}
	if !sqlite_ok {
		home_steps << 'Repair or initialize SQLite WAL store at ${sqlite_rep.db_path}'
	}
	if !sh.api_token_configured {
		home_steps << 'Run `veasel serve --self-hosted` or set VEASEL_API_TOKEN for LAN/Tailscale access'
	}
	if sh.public_url.len == 0 && !sh.allow_hosts_configured {
		home_steps << 'Set VEASEL_PUBLIC_URL or VEASEL_ALLOW_HOSTS when serving over Tailscale/LAN Caddy'
	}
	home_ready := sandbox.os_native_available && sandbox.fail_closed && sqlite_ok
	home_status := if home_ready && sh.api_token_configured {
		'ready'
	} else if home_ready {
		'partial'
	} else {
		'action-required'
	}
	homelab := TriageAudienceStatus{
		id:         'homelab'
		label:      'Home Labs (Single-Binary LAN / Tailscale)'
		ready:      home_ready
		status:     home_status
		summary:    triage_redact(if home_ready {
			'Single-binary SQLite WAL runtime ready for low-RAM homelab/LAN deployment (zero Postgres/Redis sidecars)'
		} else {
			'Home Lab host requires sandbox or SQLite WAL remediation'
		}, secrets)
		next_steps: home_steps.map(triage_redact(it, secrets))
	}

	all := [ind, team, homelab]
	if filter == 'all' || filter.len == 0 {
		return all
	}
	return all.filter(it.id == filter)
}

pub fn collect_triage_report(options TriageCliOptions, input TriageEnvInput) TriageReport {
	secrets := triage_secret_values(input)
	sandbox := triage_sandbox_report(input, secrets)
	harnesses := triage_harnesses_report(options, input, secrets)
	sqlite_rep := triage_sqlite_report(options.db_path, secrets)
	sh := triage_self_hosted_report(options, input, secrets)
	audiences := triage_audience_statuses(options.audience, sandbox, harnesses, sqlite_rep,
		sh, secrets)
	overall_ok := sandbox.fail_closed && sqlite_rep.status != 'error' && sh.api_token_file_private
	return TriageReport{
		ok:              overall_ok
		version:         product_version
		os:              sandbox.platform
		checked_at:      time.utc().format_rfc3339()
		sandbox:         sandbox
		harnesses:       harnesses
		sqlite:          sqlite_rep
		self_hosted:     sh
		audiences:       audiences
		redaction_guard: 'trace_redaction.v'
	}
}

fn format_triage_report_text(report TriageReport) string {
	mut lines := []string{}
	lines << 'Veasel Triage (${report.version}, ${report.os}) — overall: ${if report.ok {
		'OK'
	} else {
		'ATTENTION'
	}}'
	lines << ''
	lines << '1. Runtime & Sandbox Containment'
	lines << '   - OS-native sandbox: ${report.sandbox.os_native_provider} (${if report.sandbox.os_native_available {
		report.sandbox.os_native_executable
	} else {
		'missing'
	}})'
	lines << '   - Modes: shell=${report.sandbox.shell_sandbox_mode}, mcp=${report.sandbox.mcp_sandbox_mode}, network=${report.sandbox.shell_network_policy}, fail_closed=${report.sandbox.fail_closed}'
	if report.sandbox.container_providers.len > 0 {
		lines << '   - Container fallbacks: ${report.sandbox.container_providers.join(', ')}'
	}
	lines << ''
	lines << '2. CLI Harnesses & Direct API Keys'
	lines << '   - Registry: ${report.harnesses.total_registered} total (${report.harnesses.verified_count} verified, ${report.harnesses.experimental_count} experimental, ${report.harnesses.blocked_count} blocked)'
	lines << '   - Host probes: ${report.harnesses.installed_count} installed, ${report.harnesses.ready_count} ready${if report.harnesses.probes_skipped {
		' (probes skipped)'
	} else {
		''
	}}'
	for h in report.harnesses.harnesses {
		if h.installed {
			ver := if h.version.len > 0 { h.version } else { 'unknown' }
			lines << '     * ${h.id} (${h.status}): ${ver}, auth=${h.auth_state}, launchable=${h.launchable}'
		}
	}
	lines << ''
	lines << '3. SQLite / WAL Health'
	lines << '   - Store: ${report.sqlite.db_path}'
	lines << '   - Status: ${report.sqlite.status} — ${report.sqlite.detail}'
	if report.sqlite.exists {
		lines << '   - Sizes: db=${report.sqlite.db_bytes} B, wal=${report.sqlite.wal_bytes} B, shm=${report.sqlite.shm_bytes} B'
	}
	lines << ''
	lines << '4. Self-Hosted & Security Readiness'
	lines << '   - Mode: self_hosted=${report.self_hosted.self_hosted_enabled}, api_token=${report.self_hosted.api_token_configured}, master_key=${report.self_hosted.master_key_configured}, oidc=${report.self_hosted.oidc_configured}, smtp=${report.self_hosted.smtp_configured}'
	if report.self_hosted.issues.len > 0 {
		for issue in report.self_hosted.issues {
			lines << '   - Warning: ${issue}'
		}
	}
	lines << ''
	lines << '5. Audience Readiness'
	for aud in report.audiences {
		lines << '   - [${aud.status}] ${aud.label}: ${aud.summary}'
		for step in aud.next_steps {
			lines << '       -> ${step}'
		}
	}
	return lines.join('\n')
}

fn execute_triage_command(default_dir string, args []string) {
	options := parse_triage_cli_args(args, default_dir) or {
		if err.msg() == 'help' {
			println(triage_command_help)
			return
		}
		eprintln('veasel triage: ${err.msg()}')
		exit(2)
	}
	report := collect_triage_report(options, TriageEnvInput{})
	if options.json {
		println(json2.encode(report))
	} else {
		println(format_triage_report_text(report))
	}
	if !report.ok {
		exit(1)
	}
}
