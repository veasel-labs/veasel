module main

import crypto.rand
import json2
import os
import sync
import time

const embedded_exthost_bootstrap_mjs = $embed_file('extensions/exthost-bootstrap.mjs').to_string()

const default_exthost_startup_timeout = 8 * time.second
const default_exthost_shutdown_timeout = 800 * time.millisecond
const max_exthost_notices = 100
const max_exthost_output_bytes = 64 * 1024

pub enum ExtensionHostRuntimeMode {
	auto
	bun
	node
	disabled
}

pub fn parse_exthost_runtime_mode(raw string) !ExtensionHostRuntimeMode {
	trimmed := raw.trim_space().to_lower()
	return match trimmed {
		'', 'auto' { .auto }
		'bun' { .bun }
		'node' { .node }
		'disabled' { .disabled }
		else {
			error('invalid extension host runtime "${raw}"; expected auto, bun, node, or disabled')
		}
	}
}

pub fn exthost_runtime_mode_label(mode ExtensionHostRuntimeMode) string {
	return match mode {
		.auto { 'auto' }
		.bun { 'bun' }
		.node { 'node' }
		.disabled { 'disabled' }
	}
}

pub struct ExtensionHostConfig {
pub mut:
	runtime_mode    ExtensionHostRuntimeMode = .auto
	bun_path        string
	node_path       string
	bootstrap_path  string
	extension_roots []ExtensionScanRoot
	request_timeout time.Duration = default_exthost_rpc_timeout
	startup_timeout time.Duration = default_exthost_startup_timeout
}

pub struct ExtensionHostActivatedInfo {
pub:
	id              string
	version         string
	code_loading_ms i64 @[json: 'code_loading_ms']
	activate_ms     i64 @[json: 'activate_ms']
	failed          bool
	error           string @[omitempty]
}

pub struct ExtensionHostCommandInfo {
pub:
	command      string
	extension_id string @[json: 'extension_id'; omitempty]
	title        string @[omitempty]
	registered   bool
}

pub struct ExtensionHostNotice {
pub:
	severity   string
	message    string
	created_at string @[json: 'created_at']
}

pub struct ExtensionHostOutputSummary {
pub:
	id    string
	label string
	bytes int
}

pub struct ExtensionHostStatus {
pub:
	available         bool
	runtime           string
	runtime_mode      string @[json: 'runtime_mode']
	runtime_path      string @[json: 'runtime_path'; omitempty]
	state             string
	pid               int
	socket_path       string @[json: 'socket_path'; omitempty]
	last_error        string @[json: 'last_error'; omitempty]
	loaded_count      int    @[json: 'loaded_count']
	activated         []ExtensionHostActivatedInfo
	activated_ids     []string @[json: 'activated_ids']
	commands          []ExtensionHostCommandInfo
	diagnostics_count int @[json: 'diagnostics_count']
	notices           []ExtensionHostNotice
	output_channels   []ExtensionHostOutputSummary @[json: 'output_channels']
}

pub struct ExtensionCatalogWithHost {
pub:
	extensions    []ExtensionManifest
	roots         []ExtensionRootSummary
	diagnostics   []ExtensionScanDiagnostic
	host_status   ExtensionHostStatus @[json: 'host_status']
	activated_ids []string            @[json: 'activated_ids']
}

pub struct ExtensionActivationResult {
pub:
	event         string @[omitempty]
	extension_id  string @[json: 'extension_id'; omitempty]
	activated     []string
	activated_ids []string @[json: 'activated_ids']
	deduplicated  bool
	runtime       string
	state         string
}

pub struct ExtensionCommandResult {
pub:
	command     string
	executed    bool
	result_json string @[json: 'result_json'; omitempty]
	runtime     string
}

pub fn exthost_is_sensitive_env_key(key string) bool {
	upper := key.trim_space().to_upper()
	if upper.len == 0 {
		return false
	}
	if upper in ['VEASEL_API_TOKEN', 'VEASEL_PROXY_TOKEN', 'VEASEL_MODEL_API_KEY', 'MODEL_API_KEY',
		'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'META_API_KEY',
		'OPENROUTER_API_KEY', 'MISTRAL_API_KEY', 'DEEPSEEK_API_KEY', 'XAI_API_KEY', 'COHERE_API_KEY',
		'GROQ_API_KEY', 'TOGETHER_API_KEY', 'FIREWORKS_API_KEY', 'PERPLEXITY_API_KEY',
		'CEREBRAS_API_KEY', 'HUGGINGFACE_API_KEY', 'HF_TOKEN', 'AZURE_OPENAI_API_KEY',
		'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN',
		'GITLAB_TOKEN', 'GL_TOKEN'] {
		return true
	}
	return is_secret_shell_env_var(key) || lsp_is_sensitive_env_key(key)
}

pub fn exthost_sanitized_environment(base map[string]string) map[string]string {
	mut env := map[string]string{}
	for key, value in base {
		if exthost_is_sensitive_env_key(key) {
			continue
		}
		env[key] = value
	}
	return env
}

fn exthost_resolve_bun_executable(custom_bun string) ?string {
	if custom_bun.trim_space().len > 0 {
		if os.is_file(custom_bun) {
			return custom_bun
		}
		return none
	}
	if found := os.find_abs_path_of_executable('bun') {
		return found
	}
	home := os.home_dir()
	if home.len > 0 {
		candidate := os.join_path(home, '.bun', 'bin', $if windows { 'bun.exe' } $else { 'bun' })
		if os.is_file(candidate) {
			return candidate
		}
	}
	return none
}

fn exthost_resolve_node_executable(custom_node string) ?string {
	if custom_node.trim_space().len > 0 {
		if os.is_file(custom_node) {
			return custom_node
		}
		return none
	}
	if found := os.find_abs_path_of_executable('node') {
		return found
	}
	return none
}

pub fn discover_exthost_runtime(mode ExtensionHostRuntimeMode, custom_bun string, custom_node string) !(string, string) {
	match mode {
		.bun {
			if bun_path := exthost_resolve_bun_executable(custom_bun) {
				return 'bun', bun_path
			}
			return error('extension host runtime "bun" requested, but bun executable was not found')
		}
		.node {
			if node_path := exthost_resolve_node_executable(custom_node) {
				return 'node', node_path
			}
			return error('extension host runtime "node" requested, but node executable was not found')
		}
		.auto {
			if bun_path := exthost_resolve_bun_executable(custom_bun) {
				return 'bun', bun_path
			}
			if node_path := exthost_resolve_node_executable(custom_node) {
				return 'node', node_path
			}
			return error('no extension host runtime found (install bun or node)')
		}
		.disabled {
			return error('extension host runtime is disabled')
		}
	}
}

fn resolve_exthost_bootstrap_path(data_dir string, explicit_path string) !string {
	if explicit_path.trim_space().len > 0 {
		if os.is_file(explicit_path) {
			return os.real_path(explicit_path)
		}
		return error('extension host bootstrap not found at ${explicit_path}')
	}
	candidates := [
		os.join_path(os.getwd(), 'extensions', 'exthost-bootstrap.mjs'),
		os.join_path(os.dir(os.real_path(os.executable())), 'extensions', 'exthost-bootstrap.mjs'),
		os.join_path(os.dir(os.real_path(@FILE)), 'extensions', 'exthost-bootstrap.mjs'),
	]
	for candidate in candidates {
		if os.is_file(candidate) {
			return os.real_path(candidate)
		}
	}
	ensure_directory(data_dir)!
	target := os.join_path(data_dir, 'exthost-bootstrap.mjs')
	existing := os.read_file(target) or { '' }
	if existing != embedded_exthost_bootstrap_mjs {
		tmp := '${target}.tmp-${os.getpid()}'
		os.write_file(tmp, embedded_exthost_bootstrap_mjs)!
		$if !windows {
			os.chmod(tmp, 0o600) or {}
		}
		replace_file_atomic(tmp, target) or {
			os.rm(tmp) or {}
			return err
		}
	}
	return target
}

fn build_exthost_socket_path(data_dir string) !string {
	suffix := rand.bytes(6)!.hex()
	name := 'exthost-${os.getpid()}-${suffix}.sock'
	ensure_directory(data_dir) or {}
	if data_dir.len > 0 {
		candidate := os.join_path(data_dir, name)
		// Keep well under macOS (104) and Linux (108) sockaddr_un.sun_path limits.
		if candidate.len < 96 {
			return candidate
		}
	}
	temp_candidate := os.join_path(os.temp_dir(), 'vs-eh-${os.getpid()}-${suffix}.sock')
	if temp_candidate.len < 96 {
		return temp_candidate
	}
	return '/tmp/vs-eh-${os.getpid()}-${suffix}.sock'
}

struct ExthostDiagnosticsEntry {
	owner    string
	uri      string
	path     string
	line     int
	col      int
	end_line int
	end_col  int
	severity string
	sev_code int
	code     string
	source   string
	message  string
}

struct ExthostOutputBuffer {
mut:
	id    string
	label string
	text  string
}

@[heap]
pub struct ExtensionHostManager {
pub:
	data_dir         string
	plugin_directory string
pub mut:
	config ExtensionHostConfig
mut:
	editor_manager     &EditorSessionManager = unsafe { nil }
	mu                 &sync.Mutex           = sync.new_mutex()
	start_mu           &sync.Mutex           = sync.new_mutex()
	state              string                = 'stopped'
	runtime_kind       string
	runtime_path       string
	last_error         string
	socket_path        string
	process            &os.Process           = unsafe { nil }
	listener           &ExtensionIpcListener = unsafe { nil }
	bridge             &ExtensionRpcBridge   = unsafe { nil }
	catalog            ExtensionCatalog
	loaded_manifests   []ExtensionManifest
	workspace_roots    []string
	activated          map[string]ExtensionHostActivatedInfo
	activated_events   map[string]bool
	commands           map[string]ExtensionHostCommandInfo
	diagnostics_owners map[string]map[string][]ExthostDiagnosticsEntry
	notices            []ExtensionHostNotice
	output_channels    map[string]ExthostOutputBuffer
	synced_docs        map[string]u64
	doc_texts          map[string]string
	closing            bool
}

pub fn new_extension_host_manager(data_dir string, plugin_directory string, editor_manager &EditorSessionManager) &ExtensionHostManager {
	mode := parse_exthost_runtime_mode(os.getenv('VEASEL_EXTHOST_RUNTIME')) or {
		ExtensionHostRuntimeMode.auto
	}
	mut cfg := ExtensionHostConfig{
		runtime_mode: mode
	}
	return new_extension_host_manager_with_config(data_dir, plugin_directory, editor_manager,
		cfg)
}

pub fn new_extension_host_manager_with_config(data_dir string, plugin_directory string, editor_manager &EditorSessionManager, config ExtensionHostConfig) &ExtensionHostManager {
	mut mgr := &ExtensionHostManager{
		data_dir:           data_dir
		plugin_directory:   plugin_directory
		config:             config
		editor_manager:     unsafe { editor_manager }
		mu:                 sync.new_mutex()
		start_mu:           sync.new_mutex()
		activated:          map[string]ExtensionHostActivatedInfo{}
		activated_events:   map[string]bool{}
		commands:           map[string]ExtensionHostCommandInfo{}
		diagnostics_owners: map[string]map[string][]ExthostDiagnosticsEntry{}
		output_channels:    map[string]ExthostOutputBuffer{}
		synced_docs:        map[string]u64{}
		doc_texts:          map[string]string{}
	}
	if config.runtime_mode == .disabled {
		mgr.runtime_kind = 'disabled'
		mgr.state = 'disabled'
		mgr.last_error = 'extension host runtime is disabled'
	} else if rt_kind, rt_path := discover_exthost_runtime(config.runtime_mode, config.bun_path,
		config.node_path)
	{
		mgr.runtime_kind = rt_kind
		mgr.runtime_path = rt_path
	} else {
		mgr.runtime_kind = 'unavailable'
		mgr.last_error = err.msg()
	}
	return mgr
}

pub fn (mut mgr ExtensionHostManager) apply_runtime_mode(mode ExtensionHostRuntimeMode) {
	mgr.start_mu.lock()
	defer {
		mgr.start_mu.unlock()
	}
	mgr.mu.lock()
	previous := mgr.config.runtime_mode
	mgr.config.runtime_mode = mode
	mgr.mu.unlock()

	if mode == .disabled {
		mgr.stop_internal()
		mgr.mu.lock()
		mgr.state = 'disabled'
		mgr.runtime_kind = 'disabled'
		mgr.runtime_path = ''
		mgr.last_error = 'extension host runtime is disabled'
		mgr.mu.unlock()
		return
	}
	if previous != mode {
		mgr.stop_internal()
	}
	mgr.mu.lock()
	if rt_kind, rt_path := discover_exthost_runtime(mgr.config.runtime_mode, mgr.config.bun_path,
		mgr.config.node_path)
	{
		mgr.runtime_kind = rt_kind
		mgr.runtime_path = rt_path
		mgr.last_error = ''
		if mgr.state == 'disabled' || mgr.state == 'unavailable' {
			mgr.state = 'stopped'
		}
	} else {
		mgr.runtime_kind = 'unavailable'
		mgr.runtime_path = ''
		mgr.last_error = err.msg()
		if mgr.state == 'disabled' || mgr.state == 'stopped' {
			mgr.state = 'unavailable'
		}
	}
	mgr.mu.unlock()
}

fn (mgr &ExtensionHostManager) scan_roots() []ExtensionScanRoot {
	if mgr.config.extension_roots.len > 0 {
		return mgr.config.extension_roots
	}
	return default_extension_roots(mgr.plugin_directory)
}

pub fn (mut mgr ExtensionHostManager) scan_catalog() ExtensionCatalog {
	catalog := scan_extension_roots(mgr.scan_roots())
	mgr.mu.lock()
	mgr.catalog = catalog
	for ext in catalog.extensions {
		for cmd in ext.contributes.commands {
			if cmd.command.len == 0 {
				continue
			}
			existing := mgr.commands[cmd.command] or {
				ExtensionHostCommandInfo{
					command:      cmd.command
					extension_id: ext.id
					title:        cmd.title
					registered:   false
				}
			}
			mgr.commands[cmd.command] = ExtensionHostCommandInfo{
				command:      cmd.command
				extension_id: if existing.extension_id.len > 0 {
					existing.extension_id
				} else {
					ext.id
				}
				title:        if cmd.title.len > 0 { cmd.title } else { existing.title }
				registered:   existing.registered
			}
		}
	}
	mgr.mu.unlock()
	return catalog
}

fn (mut mgr ExtensionHostManager) is_running_locked() bool {
	if mgr.state != 'running' || isnil(mgr.bridge) || isnil(mgr.process) {
		return false
	}
	mut bridge := mgr.bridge
	mut proc := mgr.process
	return bridge.is_open() && proc.is_alive()
}

pub fn (mut mgr ExtensionHostManager) is_running() bool {
	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}
	return mgr.is_running_locked()
}

pub fn (mut mgr ExtensionHostManager) status() ExtensionHostStatus {
	catalog := mgr.scan_catalog()

	mgr.mu.lock()
	mut rt_kind := 'unavailable'
	mut rt_path := ''
	if mgr.config.runtime_mode == .disabled {
		rt_kind = 'disabled'
		mgr.runtime_kind = 'disabled'
		mgr.runtime_path = ''
	} else {
		rt_kind, rt_path = discover_exthost_runtime(mgr.config.runtime_mode, mgr.config.bun_path,
			mgr.config.node_path) or { 'unavailable', '' }
		if rt_kind != 'unavailable' {
			mgr.runtime_kind = rt_kind
			mgr.runtime_path = rt_path
		} else {
			mgr.runtime_kind = 'unavailable'
			mgr.runtime_path = ''
		}
	}
	mut alive := false
	mut pid := 0
	if !isnil(mgr.process) {
		mut proc := mgr.process
		alive = proc.is_alive()
		if alive {
			pid = proc.pid
		}
	}
	if mgr.state == 'running' && (!alive || isnil(mgr.bridge) || !unsafe {
		mut b := mgr.bridge
		b.is_open()
	}) {
		mgr.state = 'stopped'
	}
	mut state := mgr.state
	if rt_kind == 'disabled' {
		state = 'disabled'
	} else if rt_kind == 'unavailable' && state == 'stopped' {
		state = 'unavailable'
	}
	mut activated_list := []ExtensionHostActivatedInfo{}
	mut activated_ids := []string{}
	for _, info in mgr.activated {
		activated_list << info
		if !info.failed {
			activated_ids << info.id
		}
	}
	activated_list.sort(a.id < b.id)
	activated_ids.sort()

	mut cmd_list := []ExtensionHostCommandInfo{}
	for _, c in mgr.commands {
		cmd_list << c
	}
	cmd_list.sort(a.command < b.command)

	mut diag_count := 0
	for _, by_uri in mgr.diagnostics_owners {
		for _, entries in by_uri {
			diag_count += entries.len
		}
	}

	mut outputs := []ExtensionHostOutputSummary{}
	for _, ch in mgr.output_channels {
		outputs << ExtensionHostOutputSummary{
			id:    ch.id
			label: ch.label
			bytes: ch.text.len
		}
	}
	outputs.sort(a.id < b.id)

	loaded_count := catalog.extensions.filter(it.compatibility == extension_compat_requires_exthost
		&& it.main.len > 0).len
	status := ExtensionHostStatus{
		available:         rt_kind != 'unavailable' && rt_kind != 'disabled'
		runtime:           rt_kind
		runtime_mode:      exthost_runtime_mode_label(mgr.config.runtime_mode)
		runtime_path:      rt_path
		state:             state
		pid:               pid
		socket_path:       mgr.socket_path
		last_error:        mgr.last_error
		loaded_count:      loaded_count
		activated:         activated_list
		activated_ids:     activated_ids
		commands:          cmd_list
		diagnostics_count: diag_count
		notices:           mgr.notices.clone()
		output_channels:   outputs
	}
	mgr.mu.unlock()
	return status
}

pub fn (mut mgr ExtensionHostManager) ensure_started(workspace_root string) ! {
	mgr.start_mu.lock()
	defer {
		mgr.start_mu.unlock()
	}

	mgr.mu.lock()
	if mgr.closing {
		mgr.mu.unlock()
		return error('extension host manager is closing')
	}
	already_running := mgr.is_running_locked()
	if workspace_root.len > 0 {
		real_ws := os.real_path(workspace_root)
		if real_ws !in mgr.workspace_roots && os.is_dir(real_ws) {
			mgr.workspace_roots << real_ws
		}
	}
	ws_snapshot := mgr.workspace_roots.clone()
	mgr.mu.unlock()

	if already_running {
		if ws_snapshot.len > 0 {
			mgr.sync_workspace_folders(ws_snapshot) or {}
		}
		return
	}

	mgr.start_unlocked(workspace_root)!
}

fn (mut mgr ExtensionHostManager) start_unlocked(workspace_root string) ! {
	mgr.stop_internal()

	rt_kind, rt_path := discover_exthost_runtime(mgr.config.runtime_mode, mgr.config.bun_path,
		mgr.config.node_path) or {
		mgr.mu.lock()
		mgr.state = 'unavailable'
		mgr.runtime_kind = 'unavailable'
		mgr.last_error = err.msg()
		mgr.mu.unlock()
		return err
	}
	bootstrap_path := resolve_exthost_bootstrap_path(mgr.data_dir, mgr.config.bootstrap_path) or {
		mgr.mu.lock()
		mgr.state = 'error'
		mgr.last_error = err.msg()
		mgr.mu.unlock()
		return err
	}

	catalog := mgr.scan_catalog()
	exthost_exts := catalog.extensions.filter(it.compatibility == extension_compat_requires_exthost
		&& it.main.len > 0)

	sock_path := $if windows {
		''
	} $else {
		build_exthost_socket_path(mgr.data_dir)!
	}
	mut listener := listen_extension_ipc(sock_path) or {
		mgr.mu.lock()
		mgr.state = 'error'
		mgr.last_error = err.msg()
		mgr.mu.unlock()
		return err
	}
	auth_secret := rand.bytes(32)!.hex()

	mut child_env := exthost_sanitized_environment(os.environ())
	child_env['VSCODE_EXTHOST_IPC_HOOK'] = listener.hook
	child_env['VSCODE_EXTHOST_IPC_AUTH'] = auth_secret

	mut args := []string{}
	if rt_kind == 'bun' {
		args << '--conditions=module-sync'
	}
	args << bootstrap_path

	mut process := os.new_process(rt_path)
	process.set_args(args)
	if workspace_root.len > 0 && os.is_dir(workspace_root) {
		process.set_work_folder(os.real_path(workspace_root))
	}
	process.set_environment(child_env)
	process.set_redirect_stdio()

	mgr.mu.lock()
	mgr.state = 'starting'
	mgr.runtime_kind = rt_kind
	mgr.runtime_path = rt_path
	mgr.socket_path = listener.socket_path
	mgr.listener = listener
	mgr.loaded_manifests = exthost_exts.clone()
	mgr.last_error = ''
	mgr.mu.unlock()

	process.run()
	if process.status != .running {
		err_out := process.stderr_slurp()
		process.close()
		listener.close()
		msg := if err_out.trim_space().len > 0 {
			'failed to start ${rt_kind} extension host: ${err_out.trim_space()}'
		} else {
			'failed to start ${rt_kind} extension host'
		}
		mgr.mu.lock()
		mgr.state = 'error'
		mgr.last_error = msg
		mgr.listener = unsafe { nil }
		mgr.mu.unlock()
		return error(msg)
	}

	// Accept connection with bounded wait while checking child liveness.
	startup_deadline := time.now().add(mgr.config.startup_timeout)
	mut accepted_conn := &ExtensionIpcConn(unsafe { nil })
	for {
		if time.now() >= startup_deadline {
			process.signal_kill()
			process.wait()
			process.close()
			listener.close()
			mgr.mu.lock()
			mgr.state = 'error'
			mgr.last_error = 'timed out waiting for extension host IPC connection'
			mgr.listener = unsafe { nil }
			mgr.mu.unlock()
			return error('timed out waiting for extension host IPC connection')
		}
		if !process.is_alive() {
			err_out := process.stderr_slurp()
			process.wait()
			process.close()
			listener.close()
			msg := if err_out.trim_space().len > 0 {
				'extension host exited before connecting: ${err_out.trim_space()}'
			} else {
				'extension host exited before connecting'
			}
			mgr.mu.lock()
			mgr.state = 'error'
			mgr.last_error = msg
			mgr.listener = unsafe { nil }
			mgr.mu.unlock()
			return error(msg)
		}
		if conn := listener.accept(100 * time.millisecond) {
			accepted_conn = conn
			break
		}
	}

	mut bridge := new_extension_rpc_bridge(accepted_conn, auth_secret, unsafe { nil })
	bridge.owner = mgr

	mgr.mu.lock()
	mgr.process = process
	mgr.bridge = bridge
	mgr.mu.unlock()

	bridge.wait_for_handshake(mgr.config.startup_timeout) or {
		mgr.mu.lock()
		mgr.state = 'error'
		mgr.last_error = err.msg()
		mgr.mu.unlock()
		mgr.stop_internal()
		return err
	}

	// Send $initialize with loaded extension descriptions and workspace folders.
	mgr.mu.lock()
	if workspace_root.len > 0 && os.is_dir(workspace_root) {
		real_ws := os.real_path(workspace_root)
		if real_ws !in mgr.workspace_roots {
			mgr.workspace_roots << real_ws
		}
	}
	ws_roots := mgr.workspace_roots.clone()
	mgr.mu.unlock()

	init_json := build_exthost_init_args_json(exthost_exts, ws_roots)
	bridge.call(ext_host_extension_service_rpc_id, '\$initialize', init_json, mgr.config.request_timeout) or {
		mgr.mu.lock()
		mgr.state = 'error'
		mgr.last_error = err.msg()
		mgr.mu.unlock()
		mgr.stop_internal()
		return err
	}

	mgr.mu.lock()
	mgr.state = 'running'
	mgr.mu.unlock()

	// Automatically activate '*' and 'onStartupFinished' and matching workspaceContains events.
	mgr.activate_startup_events(exthost_exts, ws_roots)
}

fn build_exthost_init_args_json(exts []ExtensionManifest, ws_roots []string) string {
	mut ext_entries := []map[string]json2.Any{}
	for ext in exts {
		mut cmd_ids := []json2.Any{}
		for cmd in ext.contributes.commands {
			if cmd.command.len > 0 {
				cmd_ids << json2.Any(cmd.command)
			}
		}
		mut act_events := []json2.Any{}
		for ev in ext.activation_events {
			act_events << json2.Any(ev)
		}
		ext_entries << {
			'id':               json2.Any(ext.id)
			'name':             json2.Any(ext.name)
			'publisher':        json2.Any(ext.publisher)
			'version':          json2.Any(ext.version)
			'main':             json2.Any(ext.main)
			'path':             json2.Any(ext.path)
			'activationEvents': json2.Any(act_events)
			'commands':         json2.Any(cmd_ids)
		}
	}
	mut folders := []json2.Any{}
	for idx, root in ws_roots {
		folders << json2.Any({
			'uri':   json2.Any(lsp_path_to_uri(root))
			'path':  json2.Any(root)
			'name':  json2.Any(os.base(root))
			'index': json2.Any(idx)
		})
	}
	payload := {
		'extensions':       json2.Any(ext_entries.map(json2.Any(it)))
		'workspaceFolders': json2.Any(folders)
		'configuration':    json2.Any(map[string]json2.Any{})
	}
	return json2.encode([json2.Any(payload)])
}

fn (mut mgr ExtensionHostManager) sync_workspace_folders(ws_roots []string) ! {
	mgr.mu.lock()
	if !mgr.is_running_locked() {
		mgr.mu.unlock()
		return
	}
	mut bridge := mgr.bridge
	mgr.mu.unlock()

	mut folders := []json2.Any{}
	for idx, root in ws_roots {
		folders << json2.Any({
			'uri':   json2.Any(lsp_path_to_uri(root))
			'path':  json2.Any(root)
			'name':  json2.Any(os.base(root))
			'index': json2.Any(idx)
		})
	}
	args_json := json2.encode([json2.Any({
		'folders': json2.Any(folders)
	})])
	_ := bridge.call(ext_host_workspace_rpc_id, '\$acceptWorkspaceData', args_json, mgr.config.request_timeout)!
}

fn workspace_contains_match(workspace_root string, pattern string) bool {
	if workspace_root.len == 0 || !os.is_dir(workspace_root) || pattern.len == 0 {
		return false
	}
	clean := pattern.trim_space()
	if clean.contains('..') || os.is_abs_path(clean) {
		return false
	}
	if !clean.contains('*') && !clean.contains('?') {
		return os.exists(os.join_path(workspace_root, clean))
	}
	// Simple top-level glob check (e.g., *.v, *.json)
	entries := os.ls(workspace_root) or { return false }
	for entry in entries {
		if exthost_simple_glob_match(clean, entry) {
			return true
		}
	}
	return false
}

fn exthost_simple_glob_match(pattern string, name string) bool {
	if pattern == '*' {
		return true
	}
	if pattern.starts_with('*.') {
		return name.ends_with(pattern[1..])
	}
	if pattern.ends_with('*') {
		return name.starts_with(pattern[..pattern.len - 1])
	}
	return pattern == name
}

fn (mut mgr ExtensionHostManager) activate_startup_events(exts []ExtensionManifest, ws_roots []string) {
	mut events_to_fire := []string{}
	mut has_star := false
	mut has_startup := false
	for ext in exts {
		for ev in ext.activation_events {
			if ev == '*' {
				has_star = true
			} else if ev == 'onStartupFinished' {
				has_startup = true
			} else if ev.starts_with('workspaceContains:') {
				glob := ev['workspaceContains:'.len..]
				for root in ws_roots {
					if workspace_contains_match(root, glob) {
						if ev !in events_to_fire {
							events_to_fire << ev
						}
						break
					}
				}
			}
		}
	}
	if has_star {
		mgr.activate_by_event('*', '') or {}
	}
	if has_startup {
		mgr.activate_by_event('onStartupFinished', '') or {}
	}
	for ev in events_to_fire {
		mgr.activate_by_event(ev, '') or {}
	}
}

pub fn (mut mgr ExtensionHostManager) activate_by_event(event string, workspace_root string) !ExtensionActivationResult {
	trimmed := event.trim_space()
	if trimmed.len == 0 {
		return error('activation event must not be empty')
	}
	mgr.ensure_started(workspace_root)!

	mgr.mu.lock()
	if trimmed in mgr.activated_events && mgr.is_running_locked() {
		mut ids := []string{}
		for _, info in mgr.activated {
			if !info.failed {
				ids << info.id
			}
		}
		ids.sort()
		rt := mgr.runtime_kind
		st := mgr.state
		mgr.mu.unlock()
		return ExtensionActivationResult{
			event:         trimmed
			activated:     []string{}
			activated_ids: ids
			deduplicated:  true
			runtime:       rt
			state:         st
		}
	}
	mut bridge := mgr.bridge
	mgr.mu.unlock()

	args_json := json2.encode([json2.Any(trimmed), json2.Any(0)])
	reply := bridge.call(ext_host_extension_service_rpc_id, '\$activateByEvent', args_json,
		mgr.config.request_timeout)!

	mut newly_activated := []string{}
	if parsed := json2.decode[map[string]json2.Any](reply.json_str) {
		if arr := parsed['activated'] {
			if arr is []json2.Any {
				for item in arr as []json2.Any {
					if item is string {
						newly_activated << item
					}
				}
			}
		}
	}

	mgr.mu.lock()
	mgr.activated_events[trimmed] = true
	mut ids := []string{}
	for _, info in mgr.activated {
		if !info.failed {
			ids << info.id
		}
	}
	ids.sort()
	rt := mgr.runtime_kind
	st := mgr.state
	mgr.mu.unlock()

	return ExtensionActivationResult{
		event:         trimmed
		activated:     newly_activated
		activated_ids: ids
		deduplicated:  false
		runtime:       rt
		state:         st
	}
}

pub fn (mut mgr ExtensionHostManager) activate_extension(extension_id string, workspace_root string) !ExtensionActivationResult {
	trimmed := extension_id.trim_space()
	if trimmed.len == 0 {
		return error('extension_id must not be empty')
	}
	mgr.ensure_started(workspace_root)!

	mgr.mu.lock()
	if existing := mgr.activated[trimmed] {
		if !existing.failed && mgr.is_running_locked() {
			mut ids := []string{}
			for _, info in mgr.activated {
				if !info.failed {
					ids << info.id
				}
			}
			ids.sort()
			rt := mgr.runtime_kind
			st := mgr.state
			mgr.mu.unlock()
			return ExtensionActivationResult{
				extension_id:  trimmed
				activated:     []string{}
				activated_ids: ids
				deduplicated:  true
				runtime:       rt
				state:         st
			}
		}
	}
	mut bridge := mgr.bridge
	mgr.mu.unlock()

	args_json := json2.encode([json2.Any(trimmed), json2.Any('api')])
	_ := bridge.call(ext_host_extension_service_rpc_id, '\$activate', args_json, mgr.config.request_timeout)!

	mgr.mu.lock()
	mut ids := []string{}
	for _, info in mgr.activated {
		if !info.failed {
			ids << info.id
		}
	}
	ids.sort()
	rt := mgr.runtime_kind
	st := mgr.state
	mgr.mu.unlock()

	return ExtensionActivationResult{
		extension_id:  trimmed
		activated:     [trimmed]
		activated_ids: ids
		deduplicated:  false
		runtime:       rt
		state:         st
	}
}

pub fn (mut mgr ExtensionHostManager) execute_command(command string, args_json string, workspace_root string) !ExtensionCommandResult {
	cmd := command.trim_space()
	if cmd.len == 0 {
		return error('command must not be empty')
	}
	mgr.ensure_started(workspace_root)!

	// Trigger onCommand:<cmd> activation if any extension contributes it.
	_ := mgr.activate_by_event('onCommand:${cmd}', workspace_root) or {
		ExtensionActivationResult{}
	}

	mut parsed_args := []json2.Any{}
	trimmed_args := args_json.trim_space()
	if trimmed_args.len > 0 && trimmed_args != '[]' {
		decoded := json2.decode[[]json2.Any](trimmed_args) or {
			return error('command args must be a JSON array')
		}
		parsed_args = decoded.clone()
	}
	mut call_args := [json2.Any(cmd)]
	for item in parsed_args {
		call_args << item
	}

	mgr.mu.lock()
	mut bridge := mgr.bridge
	rt := mgr.runtime_kind
	mgr.mu.unlock()

	if isnil(bridge) {
		return error('extension host is not running')
	}
	reply := bridge.call(ext_host_commands_rpc_id, '\$executeContributedCommand', json2.encode(call_args),
		mgr.config.request_timeout)!

	return ExtensionCommandResult{
		command:     cmd
		executed:    true
		result_json: reply.json_str
		runtime:     rt
	}
}

pub fn (mut mgr ExtensionHostManager) execute_command_cancellable(command string, args_json string, workspace_root string, cancel_ch chan bool) !ExtensionCommandResult {
	cmd := command.trim_space()
	if cmd.len == 0 {
		return error('command must not be empty')
	}
	mgr.ensure_started(workspace_root)!
	_ := mgr.activate_by_event('onCommand:${cmd}', workspace_root) or {
		ExtensionActivationResult{}
	}

	mut parsed_args := []json2.Any{}
	trimmed_args := args_json.trim_space()
	if trimmed_args.len > 0 && trimmed_args != '[]' {
		parsed_args = json2.decode[[]json2.Any](trimmed_args) or {
			return error('command args must be a JSON array')
		}
	}
	mut call_args := [json2.Any(cmd)]
	for item in parsed_args {
		call_args << item
	}

	mgr.mu.lock()
	mut bridge := mgr.bridge
	rt := mgr.runtime_kind
	mgr.mu.unlock()

	if isnil(bridge) {
		return error('extension host is not running')
	}
	reply := bridge.call_cancellable(ext_host_commands_rpc_id, '\$executeContributedCommand',
		json2.encode(call_args), mgr.config.request_timeout, cancel_ch)!
	return ExtensionCommandResult{
		command:     cmd
		executed:    true
		result_json: reply.json_str
		runtime:     rt
	}
}

pub fn (mut mgr ExtensionHostManager) language_id_for_path(abs_path string) string {
	ext := os.file_ext(abs_path).to_lower()
	base := os.base(abs_path)
	mgr.mu.lock()
	catalog := mgr.catalog
	mgr.mu.unlock()
	for m in catalog.extensions {
		for lang in m.contributes.languages {
			if base in lang.filenames || (ext.len > 0 && ext in lang.extensions) {
				if lang.id.len > 0 {
					return lang.id
				}
			}
		}
	}
	return editor_language_id_for_path(abs_path)
}

pub fn (mut mgr ExtensionHostManager) notify_document_opened(workspace_root string, abs_path string, text string, version u64) {
	lang_id := mgr.language_id_for_path(abs_path)
	lang_event := 'onLanguage:${lang_id}'

	// Check if host is running or if any extension matches this language/startup.
	mgr.mu.lock()
	running := mgr.is_running_locked()
	mut has_matching_ext := false
	if mgr.catalog.extensions.len > 0 {
		for ext in mgr.catalog.extensions {
			if ext.compatibility == extension_compat_requires_exthost && ext.main.len > 0 {
				if lang_event in ext.activation_events || '*' in ext.activation_events {
					has_matching_ext = true
					break
				}
			}
		}
	}
	mgr.mu.unlock()

	if !running && !has_matching_ext {
		catalog := mgr.scan_catalog()
		for ext in catalog.extensions {
			if ext.compatibility == extension_compat_requires_exthost && ext.main.len > 0 {
				if lang_event in ext.activation_events || '*' in ext.activation_events {
					has_matching_ext = true
					break
				}
			}
		}
	}

	if !running && !has_matching_ext {
		return
	}

	mgr.ensure_started(workspace_root) or { return }

	uri := lsp_path_to_uri(abs_path)
	mgr.mu.lock()
	mgr.doc_texts[uri] = text
	already_synced := uri in mgr.synced_docs
	mgr.synced_docs[uri] = version
	mut bridge := mgr.bridge
	mgr.mu.unlock()

	if !already_synced && !isnil(bridge) {
		doc_payload := {
			'addedDocuments':  json2.Any([
				json2.Any({
					'uri':        json2.Any(uri)
					'languageId': json2.Any(lang_id)
					'version':    json2.Any(i64(version))
					'text':       json2.Any(text)
					'isDirty':    json2.Any(false)
				}),
			])
			'newActiveEditor': json2.Any(uri)
		}
		_ := bridge.call(ext_host_documents_and_editors_rpc_id, '\$acceptDocumentsAndEditorsDelta',
			json2.encode([json2.Any(doc_payload)]), mgr.config.request_timeout) or {
			ExtensionRpcMessage{}
		}
	}

	_ := mgr.activate_by_event(lang_event, workspace_root) or { ExtensionActivationResult{} }
}

pub fn (mut mgr ExtensionHostManager) notify_document_changed(abs_path string, text string, version u64, is_dirty bool) {
	uri := lsp_path_to_uri(abs_path)
	mgr.mu.lock()
	if !mgr.is_running_locked() || uri !in mgr.synced_docs {
		mgr.mu.unlock()
		return
	}
	mgr.doc_texts[uri] = text
	mgr.synced_docs[uri] = version
	mut bridge := mgr.bridge
	mgr.mu.unlock()

	if isnil(bridge) {
		return
	}
	ev := {
		'versionId': json2.Any(i64(version))
		'text':      json2.Any(text)
		'changes':   json2.Any([]json2.Any{})
	}
	args_json := json2.encode([json2.Any(uri), json2.Any(ev), json2.Any(is_dirty)])
	_ := bridge.call(ext_host_documents_rpc_id, '\$acceptModelChanged', args_json, mgr.config.request_timeout) or {
		ExtensionRpcMessage{}
	}
}

pub fn (mut mgr ExtensionHostManager) notify_document_saved(abs_path string) {
	uri := lsp_path_to_uri(abs_path)
	mgr.mu.lock()
	if !mgr.is_running_locked() || uri !in mgr.synced_docs {
		mgr.mu.unlock()
		return
	}
	mut bridge := mgr.bridge
	mgr.mu.unlock()
	if isnil(bridge) {
		return
	}
	_ := bridge.call(ext_host_documents_rpc_id, '\$acceptModelSaved', json2.encode([
		json2.Any(uri),
	]), mgr.config.request_timeout) or { ExtensionRpcMessage{} }
}

pub fn (mut mgr ExtensionHostManager) notify_document_closed(abs_path string) {
	uri := lsp_path_to_uri(abs_path)
	mgr.mu.lock()
	was_synced := uri in mgr.synced_docs
	mgr.synced_docs.delete(uri)
	mgr.doc_texts.delete(uri)
	running := mgr.is_running_locked()
	mut bridge := mgr.bridge
	mgr.mu.unlock()

	if !was_synced || !running || isnil(bridge) {
		return
	}
	delta := {
		'removedDocuments': json2.Any([json2.Any(uri)])
	}
	_ := bridge.call(ext_host_documents_and_editors_rpc_id, '\$acceptDocumentsAndEditorsDelta',
		json2.encode([json2.Any(delta)]), mgr.config.request_timeout) or { ExtensionRpcMessage{} }
}

pub fn (mut mgr ExtensionHostManager) diagnostics_for_workspace(workspace_root string, relative_path string) []LSPDiagnosticItem {
	real_root := if workspace_root.len > 0 { os.real_path(workspace_root) } else { '' }
	trimmed_rel := relative_path.trim_space().replace('\\', '/')

	mgr.mu.lock()
	mut out := []LSPDiagnosticItem{}
	for _, by_uri in mgr.diagnostics_owners {
		for uri, entries in by_uri {
			abs := lsp_uri_to_path(uri)
			rel := if real_root.len > 0 {
				lsp_relative_workspace_path(real_root, abs)
			} else {
				abs
			}
			if real_root.len > 0 && abs == rel && !abs.starts_with(real_root) {
				continue
			}
			if trimmed_rel.len > 0 && rel != trimmed_rel {
				continue
			}
			doc_text := mgr.doc_texts[uri] or { '' }
			lines := if doc_text.len > 0 { doc_text.split('\n') } else { []string{} }
			for e in entries {
				mut start_col := e.col
				mut end_col := e.end_col
				if lines.len > 0 {
					if e.line >= 1 && e.line <= lines.len && e.col >= 1 {
						start_col = utf16_line_col_to_utf8_byte_col(lines[e.line - 1],
							e.col - 1) + 1
					}
					if e.end_line >= 1 && e.end_line <= lines.len && e.end_col >= 1 {
						end_col = utf16_line_col_to_utf8_byte_col(lines[e.end_line - 1],
							e.end_col - 1) + 1
					}
				}
				out << LSPDiagnosticItem{
					path:          rel
					line:          e.line
					col:           start_col
					end_line:      e.end_line
					end_col:       end_col
					severity:      e.severity
					severity_code: e.sev_code
					code:          e.code
					source:        e.source
					message:       e.message
				}
			}
		}
	}
	mgr.mu.unlock()
	return out
}

pub fn (mut mgr ExtensionHostManager) restart(workspace_root string) !ExtensionHostStatus {
	mgr.stop()
	mgr.ensure_started(workspace_root)!
	return mgr.status()
}

pub fn (mut mgr ExtensionHostManager) stop() {
	mgr.start_mu.lock()
	defer {
		mgr.start_mu.unlock()
	}
	mgr.stop_internal()
}

pub fn (mut mgr ExtensionHostManager) close() {
	mgr.mu.lock()
	mgr.closing = true
	mgr.mu.unlock()
	mgr.stop()
}

fn (mut mgr ExtensionHostManager) stop_internal() {
	mgr.mu.lock()
	mut bridge := mgr.bridge
	mut listener := mgr.listener
	mut process := mgr.process
	sock_path := mgr.socket_path
	mgr.bridge = unsafe { nil }
	mgr.listener = unsafe { nil }
	mgr.process = unsafe { nil }
	mgr.socket_path = ''
	mgr.state = 'stopped'
	mgr.activated.clear()
	mgr.activated_events.clear()
	mgr.synced_docs.clear()
	mgr.doc_texts.clear()
	for cmd_id, info in mgr.commands {
		mgr.commands[cmd_id] = ExtensionHostCommandInfo{
			command:      info.command
			extension_id: info.extension_id
			title:        info.title
			registered:   false
		}
	}
	mgr.mu.unlock()

	if !isnil(bridge) {
		bridge.close()
	}
	if !isnil(listener) {
		listener.close()
	}
	if !isnil(process) {
		if process.is_alive() {
			process.signal_term()
			deadline := time.now().add(default_exthost_shutdown_timeout)
			for time.now() < deadline {
				if !process.is_alive() {
					break
				}
				time.sleep(15 * time.millisecond)
			}
		}
		if process.is_alive() {
			process.signal_kill()
		}
		if process.status in [.running, .stopped] {
			process.wait()
		}
		process.close()
	}
	if sock_path.len > 0 {
		os.rm(sock_path) or {}
	}
}

// ============================================================================
// MainThread* RPC Dispatch (invoked by ExtensionRpcBridge on sidecar requests)
// ============================================================================

fn (mut mgr ExtensionHostManager) handle_main_thread_request(rpc_id u8, method string, args_json string) !string {
	args := if args_json.trim_space().len > 0 {
		json2.decode[[]json2.Any](args_json) or { []json2.Any{} }
	} else {
		[]json2.Any{}
	}
	match rpc_id {
		main_thread_commands_rpc_id {
			return mgr.handle_main_thread_commands(method, args)
		}
		main_thread_documents_rpc_id {
			return mgr.handle_main_thread_documents(method, args)
		}
		main_thread_diagnostics_rpc_id {
			return mgr.handle_main_thread_diagnostics(method, args)
		}
		main_thread_message_service_rpc_id {
			return mgr.handle_main_thread_messages(method, args)
		}
		main_thread_output_service_rpc_id {
			return mgr.handle_main_thread_output(method, args)
		}
		main_thread_extension_service_rpc_id {
			return mgr.handle_main_thread_extension_service(method, args)
		}
		else {
			return error('unknown MainThread proxy ID: ${rpc_id}')
		}
	}
}

fn json_any_to_string(v json2.Any) string {
	return match v {
		string { v }
		else { '' }
	}
}

fn json_any_to_int(v json2.Any) int {
	return match v {
		int { v }
		i64 { int(v) }
		f64 { int(v) }
		else { 0 }
	}
}

fn json_any_to_i64(v json2.Any) i64 {
	return match v {
		i64 { v }
		int { i64(v) }
		f64 { i64(v) }
		else { 0 }
	}
}

fn json_any_to_bool(v json2.Any) bool {
	return match v {
		bool { v }
		else { false }
	}
}

fn (mut mgr ExtensionHostManager) handle_main_thread_commands(method string, args []json2.Any) !string {
	match method {
		'\$registerCommand' {
			cmd_id := if args.len > 0 { json_any_to_string(args[0]) } else { '' }
			if cmd_id.len > 0 {
				mgr.mu.lock()
				existing := mgr.commands[cmd_id] or {
					ExtensionHostCommandInfo{
						command: cmd_id
					}
				}
				mgr.commands[cmd_id] = ExtensionHostCommandInfo{
					command:      cmd_id
					extension_id: existing.extension_id
					title:        existing.title
					registered:   true
				}
				mgr.mu.unlock()
			}
			return ''
		}
		'\$unregisterCommand' {
			cmd_id := if args.len > 0 { json_any_to_string(args[0]) } else { '' }
			if cmd_id.len > 0 {
				mgr.mu.lock()
				if existing := mgr.commands[cmd_id] {
					if existing.extension_id.len == 0 {
						mgr.commands.delete(cmd_id)
					} else {
						mgr.commands[cmd_id] = ExtensionHostCommandInfo{
							...existing
							registered: false
						}
					}
				}
				mgr.mu.unlock()
			}
			return ''
		}
		'\$getCommands' {
			mgr.mu.lock()
			mut keys := mgr.commands.keys()
			mgr.mu.unlock()
			keys.sort()
			return json2.encode(keys.map(json2.Any(it)))
		}
		'\$executeCommand' {
			return 'null'
		}
		else {
			return error('unsupported MainThreadCommands method: ${method}')
		}
	}
}

fn (mut mgr ExtensionHostManager) handle_main_thread_documents(method string, args []json2.Any) !string {
	match method {
		'\$tryOpenDocument' {
			uri_str := if args.len > 0 { json_any_to_string(args[0]) } else { '' }
			if uri_str.len == 0 {
				return error('missing document URI')
			}
			raw_path := lsp_uri_to_path(uri_str)
			real_path := os.real_path(raw_path)
			mgr.mu.lock()
			roots := mgr.workspace_roots.clone()
			mgr.mu.unlock()
			mut allowed := false
			for root in roots {
				if path_is_within(root, real_path) {
					allowed = true
					break
				}
			}
			if !allowed || !os.is_file(real_path) {
				return error('document path is outside workspace or does not exist')
			}
			content := read_editor_text_file(real_path)!
			lang := mgr.language_id_for_path(real_path)
			doc_obj := {
				'uri':        json2.Any(lsp_path_to_uri(real_path))
				'languageId': json2.Any(lang)
				'version':    json2.Any(1)
				'text':       json2.Any(content)
				'isDirty':    json2.Any(false)
			}
			return json2.encode(doc_obj)
		}
		else {
			return error('unsupported MainThreadDocuments method: ${method}')
		}
	}
}

fn exthost_severity_from_vscode(code int) (string, int) {
	// VS Code DiagnosticSeverity: 0=Error, 1=Warning, 2=Information, 3=Hint
	// LSP DiagnosticSeverity: 1=Error, 2=Warning, 3=Information, 4=Hint
	return match code {
		0 { 'error', 1 }
		1 { 'warning', 2 }
		2 { 'information', 3 }
		3 { 'hint', 4 }
		else { 'information', 3 }
	}
}

fn (mut mgr ExtensionHostManager) handle_main_thread_diagnostics(method string, args []json2.Any) !string {
	match method {
		'\$changeMany' {
			owner := if args.len > 0 { json_any_to_string(args[0]) } else { 'default' }
			raw_entries := if args.len > 1 && args[1] is []json2.Any {
				args[1] as []json2.Any
			} else {
				[]json2.Any{}
			}
			mgr.mu.lock()
			mut owner_map := if existing_map := mgr.diagnostics_owners[owner] {
				existing_map.clone()
			} else {
				map[string][]ExthostDiagnosticsEntry{}
			}
			for pair in raw_entries {
				if pair !is []json2.Any {
					continue
				}
				arr := pair as []json2.Any
				if arr.len < 2 {
					continue
				}
				uri := json_any_to_string(arr[0])
				if uri.len == 0 {
					continue
				}
				if arr[1] !is []json2.Any {
					owner_map.delete(uri)
					continue
				}
				raw_diags := arr[1] as []json2.Any
				if raw_diags.len == 0 {
					owner_map.delete(uri)
					continue
				}
				abs_path := lsp_uri_to_path(uri)
				mut list := []ExthostDiagnosticsEntry{cap: raw_diags.len}
				for item in raw_diags {
					if item !is map[string]json2.Any {
						continue
					}
					m := item as map[string]json2.Any
					sev_label, sev_code := exthost_severity_from_vscode(json_any_to_int(m['severity'] or {
						json2.Any(0)
					}))
					list << ExthostDiagnosticsEntry{
						owner:    owner
						uri:      uri
						path:     abs_path
						line:     json_any_to_int(m['startLineNumber'] or { json2.Any(1) })
						col:      json_any_to_int(m['startColumn'] or { json2.Any(1) })
						end_line: json_any_to_int(m['endLineNumber'] or { json2.Any(1) })
						end_col:  json_any_to_int(m['endColumn'] or { json2.Any(1) })
						severity: sev_label
						sev_code: sev_code
						code:     json_any_to_string(m['code'] or { json2.Any('') })
						source:   json_any_to_string(m['source'] or { json2.Any(owner) })
						message:  json_any_to_string(m['message'] or { json2.Any('') })
					}
				}
				owner_map[uri] = list
			}
			mgr.diagnostics_owners[owner] = owner_map
			mgr.mu.unlock()
			return ''
		}
		'\$clear' {
			owner := if args.len > 0 { json_any_to_string(args[0]) } else { '' }
			mgr.mu.lock()
			if owner.len > 0 {
				mgr.diagnostics_owners.delete(owner)
			} else {
				mgr.diagnostics_owners.clear()
			}
			mgr.mu.unlock()
			return ''
		}
		else {
			return error('unsupported MainThreadDiagnostics method: ${method}')
		}
	}
}

fn (mut mgr ExtensionHostManager) handle_main_thread_messages(method string, args []json2.Any) !string {
	if method == '\$showMessage' {
		sev_num := if args.len > 0 { json_any_to_int(args[0]) } else { 1 }
		msg := if args.len > 1 { json_any_to_string(args[1]) } else { '' }
		severity := match sev_num {
			2 { 'warning' }
			3 { 'error' }
			else { 'info' }
		}
		if msg.len > 0 {
			mgr.mu.lock()
			mgr.notices << ExtensionHostNotice{
				severity:   severity
				message:    msg
				created_at: time.utc().format_rfc3339()
			}
			if mgr.notices.len > max_exthost_notices {
				mgr.notices = mgr.notices[mgr.notices.len - max_exthost_notices..].clone()
			}
			mgr.mu.unlock()
		}
		return 'null'
	}
	return error('unsupported MainThreadMessageService method: ${method}')
}

fn (mut mgr ExtensionHostManager) handle_main_thread_output(method string, args []json2.Any) !string {
	channel_id := if args.len > 0 { json_any_to_string(args[0]) } else { '' }
	if channel_id.len == 0 {
		return ''
	}
	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}
	match method {
		'\$register' {
			label := if args.len > 1 { json_any_to_string(args[1]) } else { channel_id }
			mgr.output_channels[channel_id] = ExthostOutputBuffer{
				id:    channel_id
				label: label
			}
		}
		'\$append' {
			value := if args.len > 1 { json_any_to_string(args[1]) } else { '' }
			mut ch := mgr.output_channels[channel_id] or {
				ExthostOutputBuffer{
					id:    channel_id
					label: channel_id
				}
			}
			ch.text += value
			if ch.text.len > max_exthost_output_bytes {
				ch.text = ch.text[ch.text.len - max_exthost_output_bytes..]
			}
			mgr.output_channels[channel_id] = ch
		}
		'\$clear' {
			if mut ch := mgr.output_channels[channel_id] {
				ch.text = ''
				mgr.output_channels[channel_id] = ch
			}
		}
		'\$dispose' {
			mgr.output_channels.delete(channel_id)
		}
		else {}
	}
	return ''
}

fn (mut mgr ExtensionHostManager) handle_main_thread_extension_service(method string, args []json2.Any) !string {
	match method {
		'\$onWillActivateExtension' {
			return ''
		}
		'\$onDidActivateExtension' {
			ext_id := if args.len > 0 { json_any_to_string(args[0]) } else { '' }
			code_ms := if args.len > 1 { json_any_to_i64(args[1]) } else { 0 }
			act_ms := if args.len > 2 { json_any_to_i64(args[2]) } else { 0 }
			failed := if args.len > 3 { json_any_to_bool(args[3]) } else { false }
			err_msg := if args.len > 4 { json_any_to_string(args[4]) } else { '' }
			if ext_id.len > 0 {
				mgr.mu.lock()
				mut version := ''
				for ext in mgr.loaded_manifests {
					if ext.id == ext_id {
						version = ext.version
						break
					}
				}
				mgr.activated[ext_id] = ExtensionHostActivatedInfo{
					id:              ext_id
					version:         version
					code_loading_ms: code_ms
					activate_ms:     act_ms
					failed:          failed
					error:           err_msg
				}
				mgr.mu.unlock()
			}
			return ''
		}
		'\$onExtensionRuntimeError' {
			ext_id := if args.len > 0 { json_any_to_string(args[0]) } else { 'unknown' }
			err_msg := if args.len > 1 { json_any_to_string(args[1]) } else { 'runtime error' }
			mgr.mu.lock()
			mgr.notices << ExtensionHostNotice{
				severity:   'error'
				message:    '${ext_id}: ${err_msg}'
				created_at: time.utc().format_rfc3339()
			}
			if mgr.notices.len > max_exthost_notices {
				mgr.notices = mgr.notices[mgr.notices.len - max_exthost_notices..].clone()
			}
			mgr.mu.unlock()
			return ''
		}
		else {
			return ''
		}
	}
}
