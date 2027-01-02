module main

import net.http
import net.urllib
import os
import sync
import time
import json2

pub const backend_health_timeout_ms = 30_000
pub const backend_stop_grace_ms = 5_000
pub const backend_kill_grace_ms = 1_000

pub enum BackendKind {
	absent
	secure
	legacy
}

pub struct VeaselBackendIdentity {
pub:
	version string
	pid     int
}

pub struct VeaselBackendState {
pub:
	status       string = 'stopped' // 'starting' | 'ready' | 'failed' | 'stopped'
	url          string
	problem      string
	version      string
	attached     bool
	harness_path string
	hub_id       string = local_hub_id
	hub_name     string = 'Local'
	is_remote    bool
}

pub struct BackendSupervisorOptions {
pub:
	user_data_dir            string
	resources_dir            string
	exe_dir                  string
	data_dir                 string
	conventional_url         string
	public_proxy_url         string
	has_env_override         bool
	env_override             map[string]string
	working_directory_fn     fn () string            = unsafe { nil }
	resolve_secrets_fn       fn () map[string]string = unsafe { nil }
	resolve_cleared_names_fn fn () []string          = unsafe { nil }
	resolve_harness_fn       fn () HarnessResolution = unsafe { nil }
	resolve_hub_fn           fn () ActiveHubTarget   = unsafe { nil }
pub mut:
	on_state_fn fn (string) = unsafe { nil }
}

pub fn resolve_veasel_backend_url(env map[string]string) string {
	raw := (env['VEASEL_PORT'] or { '' }).trim_space()
	mut port := 4097
	if raw.len > 0 {
		trimmed := raw.trim_left('+')
		if trimmed.len > 0 && trimmed.bytes().all(it >= `0` && it <= `9`) {
			parsed := trimmed.int()
			if parsed > 0 && parsed < 65536 {
				port = parsed
			}
		}
	}
	return 'http://127.0.0.1:${port}'
}

pub fn canonical_veasel_data_dir(env map[string]string, home_dir string) string {
	if override := env['VEASEL_DATA_DIR'] {
		if override.trim_space() != '' {
			return override
		}
	}
	return os.join_path(home_dir, '.local', 'share', 'veasel')
}

fn append_unique_candidate(mut candidates []string, path string) {
	p := path.trim_space()
	if p != '' && p !in candidates {
		candidates << p
	}
}

pub fn veasel_backend_binary_candidates(env map[string]string, resources_dir string, exe_dir string) []string {
	exe_name := $if windows { 'veasel.exe' } $else { 'veasel' }
	mut candidates := []string{}
	if bin_env := env['VEASEL_BACKEND_BIN'] {
		append_unique_candidate(mut candidates, bin_env)
	}
	if resources_dir != '' {
		append_unique_candidate(mut candidates, os.join_path(resources_dir, 'bin', exe_name))
	}
	if exe_dir != '' {
		append_unique_candidate(mut candidates, os.join_path(exe_dir, 'resources', 'bin', exe_name))
		append_unique_candidate(mut candidates, os.join_path(exe_dir, 'resources', 'dist', 'bin', exe_name))
		$if darwin {
			append_unique_candidate(mut candidates, os.join_path(exe_dir, '..', 'Resources', 'bin', exe_name))
			append_unique_candidate(mut candidates, os.join_path(exe_dir, '..', 'Resources', 'dist', 'bin', exe_name))
		} $else $if linux {
			append_unique_candidate(mut candidates, os.join_path(exe_dir, '..', 'share', 'veasel-desktop', 'resources', 'bin', exe_name))
			append_unique_candidate(mut candidates, os.join_path(exe_dir, '..', 'share', 'veasel-desktop', 'dist', 'bin', exe_name))
		}
	}
	if found := os.find_abs_path_of_executable(exe_name) {
		append_unique_candidate(mut candidates, found)
	} else {
		append_unique_candidate(mut candidates, exe_name)
	}
	return candidates
}

pub fn veasel_backend_environment(inherited map[string]string, secrets map[string]string, cleared_names []string) map[string]string {
	mut env := inherited.clone()
	for name in cleared_names {
		env.delete(name)
	}
	for k, v in secrets {
		env[k] = v
	}
	return env
}

pub fn is_valid_hex_api_token(token string) bool {
	if token.len != 64 {
		return false
	}
	for ch in token {
		is_digit := ch >= `0` && ch <= `9`
		is_lower_hex := ch >= `a` && ch <= `f`
		if !is_digit && !is_lower_hex {
			return false
		}
	}
	return true
}

pub fn read_backend_api_token(env map[string]string, data_dir string) string {
	if override := env['VEASEL_API_TOKEN'] {
		if override.trim_space() != '' {
			return override.trim_space()
		}
	}
	file := os.join_path(data_dir, 'api-token')
	$if !windows {
		st := os.lstat(file) or { return '' }
		if st.get_filetype() != .regular {
			return ''
		}
		if (st.get_mode().bitmask() & 0o077) != 0 {
			return ''
		}
		if st.uid != u32(os.getuid()) {
			return ''
		}
	} $else {
		if !os.is_file(file) {
			return ''
		}
	}
	token := (os.read_file(file) or { return '' }).trim_space()
	return if is_valid_hex_api_token(token) { token } else { '' }
}

pub fn veasel_health_identity(body string) ?VeaselBackendIdentity {
	root_any := json2.decode[json2.Any](body) or { return none }
	record := root_any.as_map()
	if record.len == 0 {
		return none
	}
	healthy := record['healthy'] or { return none }
	if !(healthy is bool && healthy == true) {
		return none
	}
	ver_any := record['version'] or { return none }
	version := if ver_any is string { ver_any } else { '' }
	if version == '' {
		return none
	}
	pid_any := record['pid'] or { return none }
	pid := pid_any.int()
	if pid <= 0 {
		return none
	}
	return VeaselBackendIdentity{
		version: version
		pid:     pid
	}
}

fn fetch_no_credentials(url string) ?http.Response {
	mut req := http.Request{
		method:        .get
		url:           url
		read_timeout:  1500 * time.millisecond
		write_timeout: 1500 * time.millisecond
	}
	return req.do() or { return none }
}

pub fn classify_veasel_backend(base_url string) BackendKind {
	health := fetch_no_credentials('${base_url}/v1/health') or { return .absent }
	if health.status_code != 200 {
		return .legacy
	}
	root_any := json2.decode[json2.Any](health.body) or { return .legacy }
	record := root_any.as_map()
	healthy := record['healthy'] or { return .legacy }
	if !(healthy is bool && healthy == true) {
		return .legacy
	}
	auth_any := record['auth'] or { return .legacy }
	auth_str := if auth_any is string { auth_any } else { '' }
	if auth_str != 'bearer' {
		return .legacy
	}
	proto_any := record['protocol'] or { return .legacy }
	if proto_any.int() < 1 {
		return .legacy
	}
	prot := fetch_no_credentials('${base_url}/v1/capabilities') or { return .legacy }
	return if prot.status_code == 401 { BackendKind.secure } else { BackendKind.legacy }
}

fn legacy_active_operations(base_url string) int {
	resp := fetch_no_credentials('${base_url}/v1/operations') or { return -1 }
	if resp.status_code != 200 {
		return -1
	}
	root_any := json2.decode[json2.Any](resp.body) or { return -1 }
	record := root_any.as_map()
	ops_any := record['operations'] or { return -1 }
	mut active := 0
	for row in ops_any.as_array() {
		row_map := row.as_map()
		if op_any := row_map['operation'] {
			op_map := op_any.as_map()
			if st_any := op_map['status'] {
				st := if st_any is string { st_any } else { '' }
				if st == 'running' || st == 'queued' {
					active++
				}
			}
		}
	}
	return active
}

pub fn legacy_backend_message(port string, active int) string {
	impact := if active < 0 {
		'It may be running turns; stopping it interrupts them.'
	} else if active > 0 {
		'${active} turn(s) are running or queued on it and will be interrupted if you stop it.'
	} else {
		'No running or queued turns were reported (checked with a read-only request).'
	}
	return [
		'A legacy Veasel backend without caller authentication is running on 127.0.0.1:${port} (or another server that cannot prove authentication holds that port). Any local process can control it, so Veasel Desktop will not attach to it or send it credentials. ${impact} Sessions are stored in SQLite and are kept; only in-flight turns are lost.',
		'To recover, stop it yourself and reopen Veasel (Veasel never stops a process it did not start):',
		'  Linux:   ss -ltnp "sport = :${port}"    then   kill <pid>',
		'  macOS:   lsof -nP -iTCP:${port} -sTCP:LISTEN   then   kill <pid>',
		'  Windows: netstat -ano | findstr :${port}   then   taskkill /PID <pid>',
		'Two backends must never share one data directory, and a legacy process holds its directory without a lock, so Veasel will not start another backend beside it.',
	].join('\n')
}

pub fn probe_veasel_backend(base_url string, api_token string) ?VeaselBackendIdentity {
	mut req := http.Request{
		method:        .get
		url:           '${base_url}/v1/health'
		read_timeout:  1500 * time.millisecond
		write_timeout: 1500 * time.millisecond
	}
	if api_token != '' {
		req.add_header(.authorization, 'Bearer ${api_token}')
	}
	resp := req.do() or { return none }
	if resp.status_code != 200 {
		return none
	}
	return veasel_health_identity(resp.body)
}

pub fn extract_url_port(raw_url string) string {
	parsed := urllib.parse(raw_url) or { return '4097' }
	p := parsed.port()
	return if p != '' { p } else { '80' }
}

pub fn veasel_renderer_backend_url(state VeaselBackendState, public_proxy_url string) string {
	if state.status == 'ready' && state.url != '' {
		return public_proxy_url
	}
	return ''
}

pub fn probe_remote_hub(base_url string, api_token string) (bool, string, string) {
	mut health_req := http.Request{
		method:        .get
		url:           '${base_url}/v1/health'
		read_timeout:  4000 * time.millisecond
		write_timeout: 4000 * time.millisecond
	}
	if api_token != '' {
		health_req.add_header(.authorization, 'Bearer ${api_token}')
	}
	health_resp := health_req.do() or {
		return false, '', 'Could not reach remote hub at ${base_url}: ${err.msg()}'
	}
	if health_resp.status_code != 200 {
		return false, '', 'Remote hub at ${base_url} returned HTTP ${health_resp.status_code} on /v1/health.'
	}
	root_any := json2.decode[json2.Any](health_resp.body) or {
		return false, '', 'Remote hub at ${base_url} did not return valid JSON on /v1/health.'
	}
	record := root_any.as_map()
	healthy := record['healthy'] or { json2.Any(false) }
	if !(healthy is bool && healthy == true) {
		return false, '', 'Remote hub at ${base_url} reported unhealthy status.'
	}
	mut version := ''
	if ver_any := record['version'] {
		if ver_any is string {
			version = ver_any
		}
	}

	mut cap_req := http.Request{
		method:        .get
		url:           '${base_url}/v1/capabilities'
		read_timeout:  4000 * time.millisecond
		write_timeout: 4000 * time.millisecond
	}
	if api_token != '' {
		cap_req.add_header(.authorization, 'Bearer ${api_token}')
	}
	cap_resp := cap_req.do() or {
		return false, version, 'Remote hub at ${base_url} failed authenticated check: ${err.msg()}'
	}
	if cap_resp.status_code == 401 || cap_resp.status_code == 403 {
		if api_token == '' {
			return false, version, 'Remote hub requires a bearer token. Add one in the Hub Switcher or run: veasel auth login --server ${base_url}'
		}
		return false, version, 'Remote hub rejected the bearer token (HTTP ${cap_resp.status_code}). Update the token in the Hub Switcher or run: veasel auth login --server ${base_url}'
	}
	if cap_resp.status_code < 200 || cap_resp.status_code >= 300 {
		return false, version, 'Remote hub authenticated check returned HTTP ${cap_resp.status_code}.'
	}
	return true, version, ''
}

pub fn project_veasel_backend_state_json(state VeaselBackendState, harness ?HarnessResolution, public_proxy_url string) string {
	effective_url := if state.url != '' { public_proxy_url } else { '' }
	url_json := if effective_url != '' { json2.encode(effective_url) } else { 'null' }
	ver_json := if state.version != '' { json2.encode(state.version) } else { 'null' }
	det_json := if state.problem != '' { json2.encode(state.problem) } else { 'null' }
	har_json := if h := harness { h.to_json() } else { 'null' }
	prob_json := if state.status == 'failed' { '"spawn-error"' } else { 'null' }
	hub_id := if state.hub_id != '' { state.hub_id } else { local_hub_id }
	hub_name := if state.hub_name != '' { state.hub_name } else { 'Local' }
	return '{"status":${json2.encode(state.status)},"url":${url_json},"version":${ver_json},"detail":${det_json},"restarts":0,"harness":${har_json},"binary":null,"rejected":[],"problem":${prob_json},"attached":${state.attached},"hubId":${json2.encode(hub_id)},"hubName":${json2.encode(hub_name)},"isRemote":${state.is_remote}}'
}

@[heap]
pub struct BackendSupervisor {
pub mut:
	options BackendSupervisorOptions
mut:
	mu               &sync.Mutex = sync.new_mutex()
	child            &os.Process = unsafe { nil }
	child_pid        int
	starting         bool
	stopping         bool
	attached         bool
	state            VeaselBackendState = VeaselBackendState{
		status: 'stopped'
	}
	public_proxy_url string
}

pub fn new_backend_supervisor(opts BackendSupervisorOptions) &BackendSupervisor {
	return &BackendSupervisor{
		options:          opts
		public_proxy_url: opts.public_proxy_url
	}
}

pub fn (mut b BackendSupervisor) set_public_proxy_url(url string) {
	b.mu.lock()
	b.public_proxy_url = url
	b.mu.unlock()
}

pub fn (mut b BackendSupervisor) snapshot() VeaselBackendState {
	b.mu.lock()
	defer { b.mu.unlock() }
	return b.state
}

pub fn (mut b BackendSupervisor) snapshot_status() string {
	return b.snapshot().status
}

pub fn (mut b BackendSupervisor) snapshot_detail() string {
	return b.snapshot().problem
}

pub fn (mut b BackendSupervisor) snapshot_harness_path() string {
	return b.snapshot().harness_path
}

pub fn (mut b BackendSupervisor) snapshot_attached() bool {
	b.mu.lock()
	defer { b.mu.unlock() }
	return b.attached
}

pub fn (mut b BackendSupervisor) snapshot_json() string {
	b.mu.lock()
	st := b.state
	proxy_url := b.public_proxy_url
	b.mu.unlock()
	mut resolved_harness := ?HarnessResolution(none)
	if b.options.resolve_harness_fn != unsafe { nil } {
		resolved_harness = b.options.resolve_harness_fn()
	}
	return project_veasel_backend_state_json(st, resolved_harness, proxy_url)
}

pub fn (mut b BackendSupervisor) direct_url() string {
	st := b.snapshot()
	return if st.status == 'ready' { st.url } else { '' }
}

pub fn (mut b BackendSupervisor) is_attached() bool {
	return b.snapshot_attached()
}

fn (b &BackendSupervisor) current_env() map[string]string {
	if b.options.has_env_override {
		return b.options.env_override
	}
	return os.environ()
}

fn (b &BackendSupervisor) resolved_data_dir() string {
	if b.options.data_dir != '' {
		return b.options.data_dir
	}
	return canonical_veasel_data_dir(b.current_env(), os.home_dir())
}

pub fn (mut b BackendSupervisor) api_token() string {
	if b.options.resolve_hub_fn != unsafe { nil } {
		target := b.options.resolve_hub_fn()
		if target.is_remote {
			return target.token
		}
	}
	return read_backend_api_token(b.current_env(), b.resolved_data_dir())
}

pub fn (mut b BackendSupervisor) active_hub_target() ActiveHubTarget {
	if b.options.resolve_hub_fn != unsafe { nil } {
		return b.options.resolve_hub_fn()
	}
	return ActiveHubTarget{
		id:           local_hub_id
		name:         'Local'
		token_source: 'local'
		is_remote:    false
	}
}

pub fn (mut b BackendSupervisor) switch_hub() VeaselBackendState {
	b.stop()
	return b.start()
}

fn (mut b BackendSupervisor) set_state(next VeaselBackendState) {
	b.mu.lock()
	b.state = next
	b.mu.unlock()
	if b.options.on_state_fn != unsafe { nil } {
		b.options.on_state_fn(b.snapshot_json())
	}
}

pub fn (mut b BackendSupervisor) start() VeaselBackendState {
	b.mu.lock()
	if b.starting {
		b.mu.unlock()
		for {
			time.sleep(50 * time.millisecond)
			b.mu.lock()
			still_starting := b.starting
			cur := b.state
			b.mu.unlock()
			if !still_starting {
				return cur
			}
		}
	}
	if b.state.status == 'ready' && b.state.url != '' {
		cur := b.state
		b.mu.unlock()
		return cur
	}
	b.stopping = false
	b.starting = true
	b.mu.unlock()
	defer {
		b.mu.lock()
		b.starting = false
		b.mu.unlock()
	}
	return b.start_or_attach()
}

pub fn (mut b BackendSupervisor) restart() bool {
	b.mu.lock()
	already_starting := b.starting
	b.mu.unlock()
	if already_starting {
		for {
			time.sleep(50 * time.millisecond)
			b.mu.lock()
			still_starting := b.starting
			b.mu.unlock()
			if !still_starting {
				break
			}
		}
	}
	if b.is_attached() && !b.snapshot().is_remote {
		return false
	}
	b.stop()
	return b.start().status == 'ready'
}

fn (mut b BackendSupervisor) start_or_attach() VeaselBackendState {
	b.mu.lock()
	is_stopping := b.stopping
	cur_harness := if b.options.resolve_harness_fn != unsafe { nil } {
		b.options.resolve_harness_fn().path
	} else {
		''
	}
	b.mu.unlock()
	if is_stopping {
		return b.snapshot()
	}
	hub := b.active_hub_target()
	if hub.is_remote {
		return b.connect_remote_hub(hub, cur_harness)
	}
	b.set_state(VeaselBackendState{
		status:       'starting'
		harness_path: cur_harness
		hub_id:       local_hub_id
		hub_name:     'Local'
		is_remote:    false
	})
	env_base := b.current_env()
	url := if b.options.conventional_url != '' {
		b.options.conventional_url
	} else {
		resolve_veasel_backend_url(env_base)
	}
	if b.use_existing_backend(url, cur_harness) {
		return b.snapshot()
	}
	data_dir := b.resolved_data_dir()
	os.mkdir_all(data_dir) or {
		b.set_state(VeaselBackendState{
			status:       'failed'
			problem:      'could not create data dir ${data_dir}: ${err.msg()}'
			harness_path: cur_harness
		})
		return b.snapshot()
	}
	secrets := if b.options.resolve_secrets_fn != unsafe { nil } {
		b.options.resolve_secrets_fn()
	} else {
		map[string]string{}
	}
	cleared := if b.options.resolve_cleared_names_fn != unsafe { nil } {
		b.options.resolve_cleared_names_fn()
	} else {
		[]string{}
	}
	mut child_env := veasel_backend_environment(env_base, secrets, cleared)
	child_env['VEASEL_PORT'] = extract_url_port(url)
	child_env['VEASEL_DATA_DIR'] = data_dir
	child_env['VEASEL_PLUGIN_DIR'] = os.join_path(data_dir, 'plugins')
	child_env['VEASEL_CLI_INTERACTIVE_APPROVALS'] = '1'
	cwd := if b.options.working_directory_fn != unsafe { nil } {
		b.options.working_directory_fn()
	} else {
		''
	}

	mut last_error := 'veasel backend unavailable'
	for candidate in veasel_backend_binary_candidates(env_base, b.options.resources_dir, b.options.exe_dir) {
		mut p := os.new_process(candidate)
		p.set_args(['serve'])
		p.set_environment(child_env)
		if cwd != '' && os.is_dir(cwd) {
			p.set_work_folder(cwd)
		}
		p.set_redirect_stdio()
		p.run()
		if !p.is_alive() {
			p.wait()
			p.close()
			last_error = 'failed to spawn ${candidate}'
			continue
		}
		pid := p.pid
		b.mu.lock()
		b.child = p
		b.child_pid = pid
		b.mu.unlock()
		if ident := b.wait_healthy(url, mut p, pid) {
			b.mu.lock()
			stopping_now := b.stopping
			b.mu.unlock()
			if !stopping_now {
				b.set_state(VeaselBackendState{
					status:       'ready'
					url:          url
					version:      ident.version
					harness_path: cur_harness
				})
				spawn b.watch_child(mut p, pid)
				return b.snapshot()
			}
		}
		last_error = 'backend did not become healthy at ${url}'
		b.kill_child()
		if b.use_existing_backend(url, cur_harness) {
			return b.snapshot()
		}
	}
	b.set_state(VeaselBackendState{
		status:       'failed'
		problem:      last_error
		harness_path: cur_harness
		hub_id:       local_hub_id
		hub_name:     'Local'
		is_remote:    false
	})
	return b.snapshot()
}

fn (mut b BackendSupervisor) connect_remote_hub(hub ActiveHubTarget, cur_harness string) VeaselBackendState {
	b.set_state(VeaselBackendState{
		status:       'starting'
		harness_path: cur_harness
		hub_id:       hub.id
		hub_name:     hub.name
		is_remote:    true
	})
	norm_url := validate_remote_hub_url(hub.url) or {
		b.set_state(VeaselBackendState{
			status:       'failed'
			problem:      err.msg()
			harness_path: cur_harness
			hub_id:       hub.id
			hub_name:     hub.name
			is_remote:    true
		})
		return b.snapshot()
	}
	ok, version, problem := probe_remote_hub(norm_url, hub.token)
	b.mu.lock()
	stopping_now := b.stopping
	b.mu.unlock()
	if stopping_now {
		return b.snapshot()
	}
	if !ok {
		b.set_state(VeaselBackendState{
			status:       'failed'
			problem:      problem
			version:      version
			harness_path: cur_harness
			hub_id:       hub.id
			hub_name:     hub.name
			is_remote:    true
		})
		return b.snapshot()
	}
	b.mu.lock()
	b.attached = true
	b.mu.unlock()
	b.set_state(VeaselBackendState{
		status:       'ready'
		url:          norm_url
		version:      version
		attached:     true
		harness_path: cur_harness
		hub_id:       hub.id
		hub_name:     hub.name
		is_remote:    true
	})
	return b.snapshot()
}

fn (mut b BackendSupervisor) use_existing_backend(url string, cur_harness string) bool {
	b.mu.lock()
	is_stopping := b.stopping
	b.mu.unlock()
	if is_stopping {
		return true
	}
	kind := classify_veasel_backend(url)
	b.mu.lock()
	is_stopping_after := b.stopping
	b.mu.unlock()
	if is_stopping_after {
		return true
	}
	if kind == .absent {
		return false
	}
	port := extract_url_port(url)
	if kind == .legacy {
		active := legacy_active_operations(url)
		b.set_state(VeaselBackendState{
			status:       'failed'
			problem:      legacy_backend_message(port, active)
			harness_path: cur_harness
		})
		return true
	}
	if ident := probe_veasel_backend(url, b.api_token()) {
		b.mu.lock()
		b.attached = true
		b.mu.unlock()
		b.set_state(VeaselBackendState{
			status:       'ready'
			url:          url
			version:      ident.version
			attached:     true
			harness_path: cur_harness
		})
	} else {
		b.set_state(VeaselBackendState{
			status:       'failed'
			problem:      'A Veasel backend at ${url} is using a different profile or credential. Use the same VEASEL_DATA_DIR and token as the terminal, or choose another VEASEL_PORT for a separate profile.'
			harness_path: cur_harness
		})
	}
	return true
}

fn (mut b BackendSupervisor) wait_healthy(url string, mut p os.Process, pid int) ?VeaselBackendIdentity {
	deadline := time.now().unix_milli() + backend_health_timeout_ms
	for time.now().unix_milli() < deadline {
		b.mu.lock()
		stop_now := b.stopping || b.child != p
		b.mu.unlock()
		if stop_now || !p.is_alive() {
			return none
		}
		kind := classify_veasel_backend(url)
		if kind == .secure {
			if ident := probe_veasel_backend(url, b.api_token()) {
				if ident.pid == pid {
					return ident
				}
			}
		} else if kind == .legacy {
			return none
		}
		time.sleep(200 * time.millisecond)
	}
	return none
}

fn (mut b BackendSupervisor) watch_child(mut p os.Process, pid int) {
	p.wait()
	exit_code := p.code
	b.mu.lock()
	is_same := b.child == p && b.child_pid == pid
	if is_same {
		b.child = unsafe { nil }
		b.child_pid = 0
	}
	stop_now := b.stopping
	is_att := b.attached
	cur_status := b.state.status
	cur_harness := b.state.harness_path
	b.mu.unlock()
	p.close()
	if is_same && !stop_now && !is_att && cur_status == 'ready' {
		b.set_state(VeaselBackendState{
			status:       'failed'
			problem:      'veasel backend exited unexpectedly (code ${exit_code})'
			harness_path: cur_harness
		})
	}
}

fn (mut b BackendSupervisor) kill_child() {
	b.mu.lock()
	mut p := b.child
	b.child = unsafe { nil }
	b.child_pid = 0
	b.mu.unlock()
	if p == unsafe { nil } {
		return
	}
	if p.is_alive() {
		p.signal_term()
		grace_deadline := time.now().unix_milli() + backend_stop_grace_ms
		for p.is_alive() && time.now().unix_milli() < grace_deadline {
			time.sleep(50 * time.millisecond)
		}
		if p.is_alive() {
			p.signal_kill()
			kill_deadline := time.now().unix_milli() + backend_kill_grace_ms
			for p.is_alive() && time.now().unix_milli() < kill_deadline {
				time.sleep(25 * time.millisecond)
			}
		}
	}
	p.wait()
	p.close()
}

pub fn (mut b BackendSupervisor) stop() {
	b.mu.lock()
	b.stopping = true
	is_att := b.attached
	cur_hub_id := b.state.hub_id
	cur_hub_name := b.state.hub_name
	cur_is_remote := b.state.is_remote
	b.mu.unlock()
	b.set_state(VeaselBackendState{
		status:    'stopped'
		hub_id:    cur_hub_id
		hub_name:  cur_hub_name
		is_remote: cur_is_remote
	})
	if !is_att {
		b.kill_child()
	}
	for {
		b.mu.lock()
		still_starting := b.starting
		b.mu.unlock()
		if !still_starting {
			break
		}
		time.sleep(50 * time.millisecond)
	}
	b.mu.lock()
	b.attached = false
	b.mu.unlock()
}
