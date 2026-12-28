module main

import os
import net
import net.http
import net.ssl
import json2
import strconv
import time
import veb

const default_port = 4097
const product_version = $d('veasel_version', '0.1.0-dev')

// veb/fasthttp panics inside socket creation when the bind fails, which
// buries "port in use" under a stack trace (in the server log when
// spawned). Preflight so the failure is one actionable line. Occupancy is
// probed by connecting first: on Windows, SO_REUSEADDR lets a second
// bind to an occupied port succeed, so listen alone cannot detect it
// there. The listen probe then covers non-occupancy bind failures. The
// tiny probe-then-bind race is acceptable: worst case the panic path
// remains for a port taken in between.
struct ServeOptions {
	bind_ip         string = '127.0.0.1'
	port_override   int
	pair_qr         bool
	pair_ttl        int = default_pairing_ttl_seconds
	self_hosted     bool
	allow_hosts     []string
	allow_origins   []string
	public_url      string
	web_dir         string
	trusted_proxies []string
	tls_cert        string
	tls_key         string
	notify_webhooks []string
	ntfy_topics     []string
}

fn is_valid_bind_ip(ip string) bool {
	trimmed := ip.trim_space()
	if trimmed.len == 0 || trimmed.len > 64 || trimmed.contains('/') || trimmed.contains(' ') {
		return false
	}
	if trimmed == '::1' || trimmed == '::' {
		return true
	}
	// IPv4 check
	v4_parts := trimmed.split('.')
	if v4_parts.len == 4 {
		for p in v4_parts {
			if p.len == 0 || p.len > 3 {
				return false
			}
			for c in p {
				if c < `0` || c > `9` {
					return false
				}
			}
			n := strconv.atoi(p) or { return false }
			if n < 0 || n > 255 {
				return false
			}
		}
		return true
	}
	// Basic IPv6 hex-colon check
	if trimmed.contains(':') {
		for c in trimmed {
			if !((c >= `0` && c <= `9`) || (c >= `a` && c <= `f`) || (c >= `A` && c <= `F`)
				|| c == `:`) {
				return false
			}
		}
		return true
	}
	return false
}

fn parse_csv_flag_values(raw string) []string {
	mut out := []string{}
	for item in raw.split(',') {
		trimmed := item.trim_space()
		if trimmed.len > 0 && trimmed !in out {
			out << trimmed
		}
	}
	return out
}

fn parse_serve_options(args []string) !ServeOptions {
	env_self_hosted := (os.getenv_opt('VEASEL_SELF_HOSTED') or { '' }).trim_space().to_lower() in [
		'1',
		'true',
		'yes',
	]
	mut opts := ServeOptions{
		self_hosted:     env_self_hosted
		allow_hosts:     parse_csv_flag_values(os.getenv_opt('VEASEL_ALLOW_HOSTS') or { '' })
		allow_origins:   parse_csv_flag_values(os.getenv_opt('VEASEL_ALLOW_ORIGINS') or { '' })
		public_url:      (os.getenv_opt('VEASEL_PUBLIC_URL') or { '' }).trim_space()
		web_dir:         (os.getenv_opt('VEASEL_WEB_DIR') or { '' }).trim_space()
		trusted_proxies: parse_csv_flag_values(os.getenv_opt('VEASEL_TRUSTED_PROXIES') or { '' })
	}
	mut i := 0
	for i < args.len {
		arg := args[i]
		match arg {
			'--self-hosted' {
				opts = ServeOptions{
					...opts
					self_hosted: true
				}
			}
			'--allow-hosts' {
				i++
				if i >= args.len {
					return error('--allow-hosts requires a comma-separated host list')
				}
				mut hosts := opts.allow_hosts.clone()
				for h in parse_csv_flag_values(args[i]) {
					if h !in hosts {
						hosts << h
					}
				}
				opts = ServeOptions{
					...opts
					allow_hosts: hosts
				}
			}
			'--allow-origins' {
				i++
				if i >= args.len {
					return error('--allow-origins requires a comma-separated origin list')
				}
				mut origins := opts.allow_origins.clone()
				for o in parse_csv_flag_values(args[i]) {
					if o !in origins {
						origins << o
					}
				}
				opts = ServeOptions{
					...opts
					allow_origins: origins
				}
			}
			'--public-url' {
				i++
				if i >= args.len {
					return error('--public-url requires an http(s):// URL')
				}
				validated := validate_notification_url(args[i])!
				opts = ServeOptions{
					...opts
					public_url: validated
				}
			}
			'--web-dir' {
				i++
				if i >= args.len || args[i].trim_space().len == 0 {
					return error('--web-dir requires a directory path')
				}
				opts = ServeOptions{
					...opts
					web_dir: args[i].trim_space()
				}
			}
			'--trusted-proxies' {
				i++
				if i >= args.len {
					return error('--trusted-proxies requires a comma-separated IP/CIDR list')
				}
				mut proxies := opts.trusted_proxies.clone()
				for p in parse_csv_flag_values(args[i]) {
					if p !in proxies {
						proxies << p
					}
				}
				opts = ServeOptions{
					...opts
					trusted_proxies: proxies
				}
			}
			'--port' {
				i++
				if i >= args.len {
					return error('--port requires a port number (1 to 65535)')
				}
				p := strconv.atoi(args[i]) or {
					return error('--port must be an integer between 1 and 65535')
				}
				if p < 1 || p > 65535 {
					return error('--port must be between 1 and 65535')
				}
				opts = ServeOptions{
					...opts
					port_override: p
				}
			}
			'--pair-qr' {
				opts = ServeOptions{
					...opts
					pair_qr: true
				}
			}
			'--bind' {
				i++
				if i >= args.len {
					return error('--bind requires an IP address')
				}
				ip := args[i].trim_space()
				if !is_valid_bind_ip(ip) {
					return error('invalid --bind IP address: ${ip}')
				}
				opts = ServeOptions{
					...opts
					bind_ip: ip
				}
			}
			'--pair-ttl' {
				i++
				if i >= args.len {
					return error('--pair-ttl requires a positive integer (seconds)')
				}
				ttl := strconv.atoi(args[i]) or {
					return error('--pair-ttl must be an integer between 30 and ${max_pairing_ttl_seconds}')
				}
				if ttl < 30 || ttl > max_pairing_ttl_seconds {
					return error('--pair-ttl must be between 30 and ${max_pairing_ttl_seconds}')
				}
				opts = ServeOptions{
					...opts
					pair_ttl: ttl
				}
			}
			'--tls-cert' {
				i++
				if i >= args.len {
					return error('--tls-cert requires a certificate file path')
				}
				opts = ServeOptions{
					...opts
					tls_cert: args[i].trim_space()
				}
			}
			'--tls-key' {
				i++
				if i >= args.len {
					return error('--tls-key requires a private key file path')
				}
				opts = ServeOptions{
					...opts
					tls_key: args[i].trim_space()
				}
			}
			'--notify-webhook' {
				i++
				if i >= args.len {
					return error('--notify-webhook requires an http(s):// URL')
				}
				validated := validate_notification_url(args[i])!
				mut webhooks := opts.notify_webhooks.clone()
				webhooks << validated
				opts = ServeOptions{
					...opts
					notify_webhooks: webhooks
				}
			}
			'--ntfy-topic' {
				i++
				if i >= args.len {
					return error('--ntfy-topic requires an http(s):// URL')
				}
				validated := validate_notification_url(args[i])!
				mut topics := opts.ntfy_topics.clone()
				topics << validated
				opts = ServeOptions{
					...opts
					ntfy_topics: topics
				}
			}
			'--exthost-runtime' {
				i++
				if i >= args.len {
					return error('--exthost-runtime requires a value (auto, bun, or node)')
				}
				mode := parse_exthost_runtime_mode(args[i])!
				os.setenv('VEASEL_EXTHOST_RUNTIME', exthost_runtime_mode_label(mode), true)
			}
			else {
				if arg.starts_with('--exthost-runtime=') {
					val := arg['--exthost-runtime='.len..]
					mode := parse_exthost_runtime_mode(val)!
					os.setenv('VEASEL_EXTHOST_RUNTIME', exthost_runtime_mode_label(mode),
						true)
					i++
					continue
				}
				return error('unknown serve option: ${arg}')
			}
		}
		i++
	}
	if (opts.tls_cert.len > 0) != (opts.tls_key.len > 0) {
		return error('--tls-cert and --tls-key must be provided together')
	}
	if opts.tls_cert.len > 0 {
		if !os.is_file(opts.tls_cert) {
			return error('TLS certificate file not found: ${opts.tls_cert}')
		}
		if !os.is_file(opts.tls_key) {
			return error('TLS private key file not found: ${opts.tls_key}')
		}
	}
	if opts.web_dir.len > 0 {
		if !opts.self_hosted {
			return error('--web-dir requires --self-hosted')
		}
		if !os.is_dir(opts.web_dir) || os.is_link(opts.web_dir) {
			return error('--web-dir must be an existing non-symlink directory: ${opts.web_dir}')
		}
	}
	if !opts.pair_qr && !opts.self_hosted && opts.bind_ip != '127.0.0.1' && opts.bind_ip != '::1' {
		return error('non-loopback --bind ${opts.bind_ip} requires --pair-qr or --self-hosted opt-in')
	}
	return opts
}

fn check_port_available(port int) ! {
	return check_port_available_on('127.0.0.1', port)
}

fn check_port_available_on(bind_ip string, port int) ! {
	addr := if bind_ip.contains(':') && !bind_ip.starts_with('[') {
		'[${bind_ip}]:${port}'
	} else {
		'${bind_ip}:${port}'
	}
	family := if bind_ip.contains(':') { net.AddrFamily.ip6 } else { net.AddrFamily.ip }
	in_use := error('port ${port} on ${bind_ip} is already in use; stop the process using it or set VEASEL_PORT to a free port')
	if mut conn := net.dial_tcp(addr) {
		conn.close() or {}
		return in_use
	}
	mut listener := net.listen_tcp(family, addr, net.ListenOptions{}) or { return in_use }
	listener.close() or {}
}

fn serve(port int, data_dir string) ! {
	return serve_with_options(port, data_dir, ServeOptions{})
}

fn serve_with_options(port int, data_dir string, opts ServeOptions) ! {
	eff_port := if opts.port_override > 0 { opts.port_override } else { port }
	check_port_available_on(opts.bind_ip, eff_port)!
	// Fail closed: no token, no server. Done before the store opens so a
	// refused (e.g. group-readable) token file never starts a listener.
	init_api_auth(data_dir)!
	mut mobile := mobile_auth_state()
	mobile.reset()
	mut enterprise := enterprise_auth_state()
	enterprise.reset()
	// One owner per data directory (SQLite recovery and queues assume it). The
	// advisory lock is released by the OS when this process exits.
	ensure_directory(data_dir)!
	mut owner := new_subagent_preparation_lock(os.join_path(data_dir, 'backend.lock'))!
	if !owner.try_acquire() {
		return error('another Veasel backend already owns the data directory ${data_dir}; stop it first or use a separate VEASEL_DATA_DIR')
	}
	defer {
		owner.release()
		mobile.reset()
		enterprise.reset()
	}
	mut store := open_store(os.join_path(data_dir, 'veasel.sqlite3'))!
	defer {
		store.close() or { eprintln('veasel: unable to close session store') }
	}
	verify_enterprise_secrets_startup(mut store, data_dir)!
	scheme := if opts.tls_cert.len > 0 { 'https' } else { 'http' }
	if opts.self_hosted {
		enterprise.configure(EnterpriseAuthConfig{
			self_hosted:         true
			scheme:              scheme
			allowed_hosts:       opts.allow_hosts
			allowed_origins:     opts.allow_origins
			public_url:          opts.public_url
			web_dir:             opts.web_dir
			trusted_proxies:     opts.trusted_proxies
			auto_provision_role: os.getenv_opt('VEASEL_AUTO_PROVISION_ROLE') or { 'member' }
			oidc_issuer:         os.getenv_opt('VEASEL_OIDC_ISSUER') or { '' }
			oidc_client_id:      os.getenv_opt('VEASEL_OIDC_CLIENT_ID') or { '' }
			oidc_hs256_secret:   os.getenv_opt('VEASEL_OIDC_HS256_SECRET') or { '' }
			oidc_es256_pubkey:   os.getenv_opt('VEASEL_OIDC_ES256_PUBLIC_KEY') or {
				os.getenv_opt('VEASEL_OIDC_JWKS_JSON') or { '' }
			}
			data_dir:            data_dir
			store:               store
		})
	}
	plugin_directory := os.getenv_opt('VEASEL_PLUGIN_DIR') or {
		os.join_path(data_dir, 'plugins')
	}
	ensure_directory(plugin_directory)!
	mut app := new_app(store, plugin_directory)
	app.listen_port = eff_port
	defer {
		app.close()
	}
	if recovered_teams := recover_interrupted_teamwork_runs(mut app) {
		if recovered_teams > 0 {
			eprintln('veasel: recovered ${recovered_teams} interrupted teamwork run(s)')
		}
	} else {
		eprintln('veasel: unable to recover interrupted teamwork runs (${err.msg()})')
	}
	mut notify_targets := []NotificationTarget{}
	for idx, url in opts.notify_webhooks {
		store.upsert_notification_target('webhook', url)!
		notify_targets << NotificationTarget{
			id:      'cli-webhook-${idx}'
			kind:    'webhook'
			url:     url
			enabled: true
		}
	}
	for idx, url in opts.ntfy_topics {
		store.upsert_notification_target('ntfy', url)!
		notify_targets << NotificationTarget{
			id:      'cli-ntfy-${idx}'
			kind:    'ntfy'
			url:     url
			enabled: true
		}
	}
	if notify_targets.len > 0 {
		mut dispatcher := new_notification_dispatcher(store, notify_targets, store.latest_event_id())
		app.notifications = dispatcher
		dispatcher.start()
	}
	if opts.pair_qr {
		priv_seed, pub_b64u := load_or_create_mobile_server_key(data_dir)!
		mobile.configure_pairing(opts.bind_ip, eff_port, scheme, store, priv_seed, pub_b64u)
		nonce := store.create_pairing_nonce(opts.pair_ttl)!
		pair_url := mobile_pairing_url(scheme, opts.bind_ip, eff_port, nonce.code, pub_b64u)
		println('Veasel Mobile E2E Triage Pairing')
		if qr := render_qr_terminal(pair_url) {
			println(qr)
		}
		println('Pairing URL (expires ${nonce.expires_at}): ${pair_url}')
		if opts.bind_ip == '127.0.0.1' || opts.bind_ip == '::1' {
			println('Note: bound to loopback ${opts.bind_ip}; pass --bind <lan-or-tailscale-ip> for phone access.')
		}
		flush_stdout()
	}
	C.veasel_reset_shutdown_signal()
	os.signal_opt(.term, veasel_shutdown_signal_handler) or {}
	os.signal_opt(.int, veasel_shutdown_signal_handler) or {}
	stop_signal_watcher := chan bool{cap: 1}
	watcher_thread := spawn watch_serve_shutdown_signals(mut app, mut store, mut mobile,
		stop_signal_watcher)
	defer {
		stop_signal_watcher.try_push(true)
		watcher_thread.wait()
	}
	scheduler_stop_ch := chan bool{cap: 1}
	start_background_scheduler(mut app, scheduler_stop_ch)
	defer {
		stop_background_scheduler(mut app)
	}
	family := if opts.bind_ip.contains(':') { net.AddrFamily.ip6 } else { net.AddrFamily.ip }
	if opts.tls_cert.len > 0 {
		veb.run_at[App, Context](mut app,
			host:       opts.bind_ip
			family:     family
			port:       eff_port
			ssl_config: ssl.SSLConnectConfig{
				cert:     opts.tls_cert
				cert_key: opts.tls_key
			}.SSLConnectConfig
		)!
	} else {
		veb.run_at[App, Context](mut app, host: opts.bind_ip, family: family, port: eff_port)!
	}
}

fn watch_serve_shutdown_signals(mut app App, mut store Store, mut mobile MobileAuthState, stop_ch chan bool) {
	for {
		select {
			_ := <-stop_ch {
				return
			}
			25 * time.millisecond {
				if C.veasel_get_shutdown_signal() != 0 {
					app.close_sidecars_on_signal()
					store.close() or { eprintln('veasel: unable to close session store') }
					mobile.reset()
					exit(0)
				}
			}
		}
	}
}

// Identity of a VERIFIED authenticated backend. The unauthenticated probe runs
// first, and the token is only sent once the server proved it enforces auth.
fn backend_health(port int) ?Health {
	if probe_backend_kind(port) != .secure {
		return none
	}
	mut header := http.new_header()
	if authorization := api_auth_header(default_data_dir()) {
		header.set(.authorization, authorization)
	}
	response := http.fetch(
		url:           'http://127.0.0.1:${port}/v1/health'
		header:        header
		read_timeout:  500 * time.millisecond
		write_timeout: 500 * time.millisecond
		max_retries:   1
	) or { return none }
	if response.status_code != 200 {
		return none
	}
	health := json2.decode[Health](response.body) or { return none }
	if !health.healthy {
		return none
	}
	return health
}

fn backend_is_healthy(port int) bool {
	return backend_health(port) != none
}

// Empty unless the running server reports a different version than this
// CLI. Reusing a stale server after an upgrade silently runs the old
// backend (old tools, permissions, and schema), so name both versions and
// the server pid; there is no stop command yet, killing the pid is the
// restart path and the next invocation spawns a fresh server.
fn stale_server_warning(health Health) string {
	if health.version.len == 0 || health.version == product_version {
		return ''
	}
	stop := $if windows {
		'taskkill /PID ${health.pid}'
	} $else {
		'kill ${health.pid}'
	}
	pid_note := if health.pid > 0 {
		' To restart it with this version, stop pid ${health.pid} (`${stop}`) and retry.'
	} else {
		' Stop the running server and retry to use this version.'
	}
	return 'veasel: reusing a running ${health.version} server; this CLI is ${product_version}.${pid_note}'
}

fn spawn_backend_server(mut process os.Process, log_path string) ! {
	// Veb and fasthttp write their startup banners directly to stdout. A child
	// backend inherits the CLI's stdout by default, which corrupts `veasel run
	// --json` when that command starts the backend itself. Redirecting the
	// child to the CLI's stderr instead is just as harmful for headless use:
	// the long-lived server then holds the caller's stderr pipe open, so
	// `veasel run ... | consumer` and `$(veasel run ...)` never see EOF after
	// the CLI exits. The server always writes to a log file; a log path is
	// required so no caller can reintroduce descriptor inheritance.
	if log_path.len == 0 {
		return error('a server log path is required to start the Veasel server')
	}
	original_stdout_fd := os.fd_dup(1)
	if original_stdout_fd < 0 {
		return error('unable to preserve stdout while starting the Veasel server')
	}
	if !fd_set_cloexec(original_stdout_fd) {
		os.fd_close(original_stdout_fd)
		return error('unable to keep stdout out of the Veasel server process')
	}
	flush_stdout()
	spawn_backend_with_log(mut process, log_path, original_stdout_fd)!
	flush_stdout()
}

// A spawned backend writes stdout and stderr to a log file: the TUI owns
// the terminal screen, and headless callers own their stdout/stderr pipes.
fn spawn_backend_with_log(mut process os.Process, log_path string, original_stdout_fd int) ! {
	original_stderr_fd := os.fd_dup(2)
	if original_stderr_fd < 0 {
		os.fd_close(original_stdout_fd)
		return error('unable to preserve stderr while starting the Veasel server')
	}
	if !fd_set_cloexec(original_stderr_fd) {
		os.fd_close(original_stdout_fd)
		os.fd_close(original_stderr_fd)
		return error('unable to keep stderr out of the Veasel server process')
	}
	ensure_directory(os.dir(log_path)) or {
		os.fd_close(original_stdout_fd)
		os.fd_close(original_stderr_fd)
		return error('unable to create the server log directory: ${err}')
	}
	mut log_file := os.open_file(log_path, 'a', 0o600) or {
		os.fd_close(original_stdout_fd)
		os.fd_close(original_stderr_fd)
		return error('unable to open the server log ${log_path}: ${err}')
	}
	// The child receives the log via dup2 onto 1/2 (dup2 clears cloexec on
	// the target); the log's own descriptor must not leak as an extra fd.
	fd_set_cloexec(log_file.fd)
	flush_stderr()
	redirected := os.fd_dup2(log_file.fd, 1) >= 0 && os.fd_dup2(log_file.fd, 2) >= 0
	if redirected {
		process.run()
	}
	restore_stdout := os.fd_dup2(original_stdout_fd, 1)
	restore_stderr := os.fd_dup2(original_stderr_fd, 2)
	os.fd_close(original_stdout_fd)
	os.fd_close(original_stderr_fd)
	log_file.close()
	if !redirected {
		return error('unable to redirect server output to ${log_path}')
	}
	if restore_stdout < 0 || restore_stderr < 0 {
		return error('unable to restore terminal output after starting the Veasel server')
	}
}

// Callers without an explicit log path (the headless commands) still get
// the standard per-data-directory server log, never inherited descriptors.
fn backend_log_path(log_path string) string {
	if log_path.len > 0 {
		return log_path
	}
	return server_log_path(default_data_dir())
}

fn ensure_backend(port int, log_path string) ! {
	// Never attach to, spawn beside, or signal a backend that does not enforce
	// caller authentication; the user stops it explicitly.
	if probe_backend_kind(port) == .legacy {
		return error(legacy_backend_message(port, legacy_active_operations(port)))
	}
	if health := backend_health(port) {
		warning := stale_server_warning(health)
		if warning.len > 0 {
			eprintln(warning)
		}
		return
	}
	effective_log_path := backend_log_path(log_path)
	mut process := os.new_process(os.executable())
	process.set_args(['serve'])
	spawn_backend_server(mut process, effective_log_path)!
	for _ in 0 .. 150 {
		if backend_is_healthy(port) {
			return
		}
		if !process.is_alive() {
			process.wait()
			message := process.err
			process.close()
			// Another CLI may have won the spawn race while our child
			// lost the bind; that is success, not failure.
			if backend_is_healthy(port) {
				return
			}
			// Something else holds the port and is not a Veasel server:
			// say so directly instead of pointing only at the log.
			check_port_available(port) or { return err }
			return error('Veasel server exited before becoming healthy${if message.len > 0 {
				': ${message}'
			} else {
				'; see ${effective_log_path}'
			}}')
		}
		time.sleep(100 * time.millisecond)
	}
	process.signal_kill()
	process.wait()
	process.close()
	return error('Veasel server did not become healthy on 127.0.0.1:${port} within 15 seconds')
}

// os.mkdir_all is check-then-create per path segment, so several CLIs
// cold-starting concurrently race: the losers get "File exists" for a
// segment a winner just created, possibly before the final directory
// exists. Retry briefly while the winner finishes; only a path that is
// still missing (or not a directory) after the retries fails.
fn ensure_directory(path string) ! {
	for attempt in 0 .. 50 {
		os.mkdir_all(path) or {
			if os.is_dir(path) {
				return
			}
			if attempt == 49 {
				return err
			}
			time.sleep(10 * time.millisecond)
			continue
		}
		return
	}
}

fn server_log_path(data_dir string) string {
	return os.join_path(data_dir, 'logs', 'server.log')
}

fn default_data_dir() string {
	return os.getenv_opt('VEASEL_DATA_DIR') or {
		os.join_path(os.home_dir(), '.local', 'share', 'veasel')
	}
}

fn tui_directory_for_executable(executable_path string) string {
	executable := os.real_path(executable_path)
	return os.join_path(os.dir(executable), 'tui')
}

fn tui_executable_for_executable(executable_path string) string {
	executable := os.real_path(executable_path)
	name := $if windows { 'veasel-tui.exe' } $else { 'veasel-tui' }
	return os.join_path(os.dir(executable), name)
}

fn enable_tui_cli_approvals() {
	// Interactive TUI turns surface installed-CLI tool requests as durable,
	// user-decided approvals. A backend already running without this setting
	// continues to fail closed; it is never reconfigured through the client.
	// Preserve an explicit operator choice such as `0` to keep immediate denial.
	if os.getenv_opt('VEASEL_CLI_INTERACTIVE_APPROVALS') or { '' } != '' {
		return
	}
	os.setenv('VEASEL_CLI_INTERACTIVE_APPROVALS', '1', true)
}

fn launch_tui(port int, data_dir string) {
	enable_tui_cli_approvals()
	ensure_backend(port, server_log_path(data_dir)) or {
		eprintln('veasel: ${err.msg()}')
		exit(1)
	}
	os.setenv('VEASEL_PROJECT_DIR', os.getwd(), true)
	tui_executable := tui_executable_for_executable(os.executable())
	if os.is_file(tui_executable) {
		os.execvp(tui_executable, []) or {
			eprintln('veasel: unable to start the bundled TUI: ${err}')
			exit(1)
		}
	}
	tui_dir := tui_directory_for_executable(os.executable())
	if !os.is_file(os.join_path(tui_dir, 'package.json')) {
		eprintln('veasel: the bundled TUI is missing at ${tui_executable}; development client not found at ${tui_dir}')
		exit(1)
	}
	os.execvp('bun', ['run', '--cwd', tui_dir, 'start']) or {
		eprintln('veasel: unable to start the TUI: ${err}')
		exit(1)
	}
}

fn command_help(command string) string {
	match command {
		'serve' {
			return 'Usage: veasel serve\n\nStart the V backend server. Defaults strictly to 127.0.0.1 loopback.\n\nOptions:\n  --exthost-runtime=<mode>  Select VS Code extension host runtime (auto, bun, node)\n  --port <port>             Listen port (overrides VEASEL_PORT, default 4097)\n  --self-hosted             Enable self-hosted multi-user orgs, RBAC, cookies, OIDC, and runner nodes\n  --allow-hosts <csv>       Comma-separated allowed Host headers in --self-hosted mode\n  --allow-origins <csv>     Comma-separated allowed browser Origin headers in --self-hosted mode\n  --public-url <url>        Public base URL (auto-populates allowed host and origin)\n  --web-dir <path>          Serve compiled SPA assets from this directory (requires --self-hosted)\n  --trusted-proxies <csv>   Comma-separated reverse-proxy IPs or CIDRs for forwarded identity headers\n  --pair-qr                 Enable mobile E2E triage and print a single-use pairing QR code (5m default TTL)\n  --bind <ip>               Bind IP address (requires --pair-qr or --self-hosted for non-loopback IPs)\n  --tls-cert <path>         TLS certificate chain path (requires --tls-key)\n  --tls-key <path>          TLS private key path (requires --tls-cert)\n  --notify-webhook <url>    POST redacted needs_you/failed/ready_to_merge events to webhook URL\n  --ntfy-topic <url>        POST redacted notifications to an ntfy topic URL\n  --pair-ttl <seconds>      Pairing code TTL in seconds (default 300, max 3600)\n\nEvery API request except GET /v1/health (and /v1/readyz or web assets when --self-hosted) needs authentication. The local token lives in \$VEASEL_DATA_DIR/api-token (created 0600 on first start) or comes from VEASEL_API_TOKEN.\n\nEnvironment: VEASEL_PORT, VEASEL_DATA_DIR, VEASEL_PLUGIN_DIR, VEASEL_API_TOKEN, VEASEL_SELF_HOSTED, VEASEL_ALLOW_HOSTS, VEASEL_ALLOW_ORIGINS, VEASEL_PUBLIC_URL, VEASEL_WEB_DIR, VEASEL_TRUSTED_PROXIES, VEASEL_MASTER_KEY, VEASEL_EXTHOST_RUNTIME'
		}
		'org' {
			return enterprise_org_help
		}
		'fleet' {
			return enterprise_fleet_help
		}
		'project' {
			return enterprise_project_help
		}
		'node' {
			return enterprise_node_help
		}
		'token' {
			return 'Usage: veasel token <path|rotate|list|revoke> [options]\n\n  path                Print the API token file location (never the token)\n  rotate              Replace the API token; clients holding the old one are rejected\n  list [--json]       List paired mobile devices and their revocation status\n  revoke <device-id>  Immediately revoke a paired mobile device token\n\nEnvironment: VEASEL_PORT, VEASEL_DATA_DIR, VEASEL_API_TOKEN'
		}
		'tui' {
			return 'Usage: veasel tui\n\nStart or reuse the local backend, then open the terminal UI. By default, a backend started here exposes durable installed-CLI approval requests to the TUI; requests still require an explicit per-tool decision. An explicitly configured VEASEL_CLI_INTERACTIVE_APPROVALS value is preserved. A separately started backend must have VEASEL_CLI_INTERACTIVE_APPROVALS=1.\n\nEnvironment: VEASEL_PORT, VEASEL_DATA_DIR, VEASEL_PLUGIN_DIR, VEASEL_CLI_INTERACTIVE_APPROVALS'
		}
		'goals' {
			return headless_goals_help
		}
		'tasks' {
			return headless_tasks_help
		}
		'mcp' {
			return 'Usage: veasel mcp <list|add|enable|disable|remove> [options]\n\nManage configured MCP servers through the local API (user or project scope).\nRun `veasel mcp --help` for full syntax. Trust and per-call approval stay in the TUI.\n\nEnvironment: VEASEL_PORT, VEASEL_DATA_DIR, VEASEL_PLUGIN_DIR'
		}
		'eval' {
			return eval_command_help
		}
		'acp' {
			return acp_server_help
		}
		'review' {
			return headless_review_help
		}
		'stats' {
			return headless_stats_help
		}
		'triage' {
			return triage_command_help
		}
		'checkpoint' {
			return checkpoint_command_help
		}
		'studios' {
			return headless_studios_help
		}
		'social' {
			return headless_social_help
		}
		'manifest' {
			return headless_manifest_help
		}
		'init' {
			return headless_init_help
		}
		'gc' {
			return headless_gc_help
		}
		'assistant' {
			return headless_assistant_help
		}
		'assistant-mcp' {
			return 'Usage: veasel assistant-mcp [--port <port>] [--data-dir <path>]\n\nRun the stdio JSON-RPC 2.0 MCP server exposing Veasel management tools.\n\nEnvironment: VEASEL_PORT, VEASEL_DATA_DIR, VEASEL_API_TOKEN'
		}
		else {
			return ''
		}
	}
}

fn main() {
	args := os.args[1..]
	command := if args.len > 0 { args[0] } else { 'tui' }
	if args.len > 1 && args[1] in ['--help', '-h'] {
		help := command_help(command)
		if help.len > 0 {
			println(help)
			return
		}
	}
	data_dir := default_data_dir()
	requested_port := os.getenv('VEASEL_PORT').int()
	port := if requested_port > 0 && requested_port < 65536 {
		requested_port
	} else {
		default_port
	}
	if command in ['--help', '-h', 'help'] {
		println('Veasel Code ${product_version}\n\nCommands:\n  veasel         Start or reuse the local V backend, then open the TUI\n  serve          Start the local V backend only\n  tui            Start the TUI, starting the backend if needed\n  assistant      Talk to the global Veasel Management Assistant (prompt or REPL)\n  run            Run a task non-interactively in a persisted session\n  review         Run deterministic git diff review on workspace changes\n  stats          Summarize local session usage, cache hits, and tool reliability
  triage         Run self-diagnostics (sandbox, harnesses, SQLite WAL, self-hosted readiness)\n  acp            Start Veasel as a stdio JSON-RPC ACP v2 server\n  checkpoint     Create, list, restore, or prune isolated shadow git checkpoints\n  mcp            List or manage configured MCP servers (user/project scope)\n  plugins        Enable or disable Agent Plugin skill/MCP components\n  config         Show or update local model provider settings\n  worktrees      List, add, remove, lock, unlock, or prune git worktrees\n  skills         List discovered standalone SKILL.md packages\n  studios        List, enable, disable, diagnose, set up, or uninstall Studio profiles\n  social         Manage Social Studio status, accounts, queue, opportunities, and scheduler\n  init           Scaffold repo-local AGENTS.md and .veasel/project.json starter\n  manifest       Export or apply deterministic clean-slate SQLite manifests\n  gc             Sweep expired ephemeral artifacts in ~/.cache/veasel/artifacts/\n  goals          Admit, list or show portable goals\n  tasks          Manage the persistent graph work ledger and task leases\n  eval           Inspect, grade, and score ATIF-v1.8 trajectories (pass@k, pass^k)\n  token          Show the API token file path or rotate the API token\n\nOptions:\n  --help, -h       Show this help\n  --version, -v    Show the product version\n\nEnvironment: VEASEL_PORT, VEASEL_DATA_DIR, VEASEL_PLUGIN_DIR\n\nExamples:\n  veasel\n  veasel serve\n  veasel tui\n  veasel assistant --prompt "/overview"\n  veasel assistant\n  veasel run --prompt "Explain this codebase"\n  veasel review --uncommitted --json\n  veasel stats --json
  veasel triage --json\n  veasel acp\n  veasel checkpoint create --label "before-refactor"\n  veasel mcp list\n  veasel mcp add stdio echo-tools true\n  veasel plugins components list\n  veasel plugins components disable demo mcp local\n  veasel plugins links list\n  veasel config model get\n  veasel config model set --provider meta --max-output-tokens 8192\n  veasel worktrees list\n  veasel skills list\n  veasel tasks ready --json\n  veasel eval inspect artifacts/trajectory.json\n  veasel --version')
		return
	}
	if command in ['--version', '-v', 'version'] {
		println('Veasel Code ${product_version}')
		return
	}
	match command {
		'serve' {
			opts := parse_serve_options(args[1..]) or {
				eprintln('veasel: ${err}')
				exit(2)
			}
			serve_with_options(port, data_dir, opts) or {
				eprintln('veasel: ${err}')
				exit(1)
			}
		}
		'tui' {
			launch_tui(port, data_dir)
		}
		'token' {
			execute_token_command(port, data_dir, args[1..])
		}
		'auth' {
			execute_auth_command(port, data_dir, args[1..])
		}
		'goals' {
			execute_headless_goal_command(port, args[1..])
		}
		'tasks' {
			execute_headless_tasks_command(port, args[1..])
		}
		'run' {
			execute_headless_command(port, args[1..])
		}
		'assistant' {
			execute_headless_assistant_command(port, args[1..])
		}
		'assistant-mcp' {
			run_assistant_mcp(args[1..])
		}
		'mcp' {
			execute_headless_mcp_command(port, args[1..])
		}
		'plugins' {
			execute_headless_plugins_command(port, args[1..])
		}
		'config' {
			execute_headless_config_command(port, args[1..])
		}
		'worktrees' {
			execute_headless_worktrees_command(port, args[1..])
		}
		'skills' {
			execute_headless_skills_command(port, args[1..])
		}
		'studios' {
			execute_headless_studios_command(port, args[1..])
		}
		'social' {
			execute_headless_social_command(port, args[1..])
		}
		'manifest' {
			execute_headless_manifest_command(port, args[1..])
		}
		'init' {
			execute_headless_init_command(args[1..])
		}
		'gc' {
			execute_headless_gc_command(port, args[1..])
		}
		'eval' {
			execute_eval_command(args[1..])
		}
		'acp' {
			execute_acp_server_command(data_dir, args[1..])
		}
		'review' {
			execute_headless_review_command(args[1..])
		}
		'stats' {
			execute_headless_stats_command(data_dir, args[1..])
		}
		'triage' {
			execute_triage_command(data_dir, args[1..])
		}
		'checkpoint' {
			execute_checkpoint_command(data_dir, args[1..])
		}
		'org' {
			execute_enterprise_org_command(port, args[1..])
		}
		'fleet' {
			execute_enterprise_fleet_command(port, args[1..])
		}
		'project' {
			execute_enterprise_project_command(port, args[1..])
		}
		'node' {
			execute_enterprise_node_command(port, data_dir, args[1..])
		}
		else {
			eprintln('unknown command: ${command}')
			exit(2)
		}
	}
}

fn apply_serve_options(args []string) ! {
	_ = parse_serve_options(args)!
}
