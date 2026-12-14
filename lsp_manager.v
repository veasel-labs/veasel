module main

import json2
import os
import sync
import time

const default_lsp_request_timeout = 10 * time.second
const default_lsp_diagnostics_wait = 500 * time.millisecond
const default_lsp_shutdown_timeout = 2 * time.second
const default_max_lsp_clients_per_workspace = 4
const lsp_overrides_env = 'VEASEL_LSP_OVERRIDES'

pub struct LSPServerSpec {
pub:
	language_id string
	name        string
	command     string
	args        []string
	extensions  []string
}

pub struct LSPDetectedServer {
pub:
	language_id string
	name        string
	command     string
	args        []string
	extensions  []string
	available   bool
	overridden  bool
}

pub struct LSPActiveServerStatus {
pub:
	workspace_root   string
	language_id      string
	server_name      string
	alive            bool
	open_documents   int
	diagnostic_files int
	diagnostic_count int
}

pub struct LSPStatusResponse {
pub:
	workspace_root    string
	available_servers []LSPDetectedServer
	active_servers    []LSPActiveServerStatus
}

pub struct LSPDiagnosticItem {
pub:
	path          string
	line          int
	col           int
	end_line      int
	end_col       int
	severity      string
	severity_code int
	code          string @[omitempty]
	source        string @[omitempty]
	message       string
}

pub struct LSPDiagnosticsResponse {
pub:
	workspace_root string
	path           string @[omitempty]
	language_id    string @[omitempty]
	server_name    string @[omitempty]
	available      bool
	note           string @[omitempty]
	diagnostics    []LSPDiagnosticItem
}

pub struct LSPHoverResponse {
pub:
	workspace_root string
	path           string
	language_id    string @[omitempty]
	server_name    string @[omitempty]
	available      bool
	found          bool
	contents       string    @[omitempty]
	range          ?LSPRange @[omitempty]
	note           string    @[omitempty]
}

pub struct LSPDefinitionItem {
pub:
	path     string
	uri      string
	line     int
	col      int
	end_line int
	end_col  int
}

pub struct LSPDefinitionResponse {
pub:
	workspace_root string
	path           string
	language_id    string @[omitempty]
	server_name    string @[omitempty]
	available      bool
	locations      []LSPDefinitionItem
	note           string @[omitempty]
}

@[heap]
pub struct LSPClient {
mut:
	workspace_root  string
	language_id     string
	server_name     string
	command         string
	args            []string
	process         &os.Process = unsafe { nil }
	buffer          LSPFrameBuffer
	next_id         int = 1
	initialized     bool
	closed          bool
	open_docs       map[string]int
	diagnostics     map[string][]LSPDiagnostic
	diag_seq        map[string]int
	last_activity   time.Time
	request_timeout time.Duration = default_lsp_request_timeout
	mu              &sync.Mutex   = sync.new_mutex()
}

@[heap]
pub struct LSPManager {
mut:
	mu                        &sync.Mutex = sync.new_mutex()
	clients                   map[string]&LSPClient
	overrides                 map[string]LSPServerSpec
	max_clients_per_workspace int           = default_max_lsp_clients_per_workspace
	request_timeout           time.Duration = default_lsp_request_timeout
	diagnostics_wait          time.Duration = default_lsp_diagnostics_wait
}

pub fn default_lsp_server_catalog() []LSPServerSpec {
	return [
		LSPServerSpec{
			language_id: 'v'
			name:        'v-analyzer'
			command:     'v-analyzer'
			args:        []string{}
			extensions:  ['.v', '.vv']
		},
		LSPServerSpec{
			language_id: 'v'
			name:        'vls'
			command:     'vls'
			args:        []string{}
			extensions:  ['.v', '.vv']
		},
		LSPServerSpec{
			language_id: 'typescript'
			name:        'typescript-language-server'
			command:     'typescript-language-server'
			args:        ['--stdio']
			extensions:  ['.ts', '.tsx', '.js', '.jsx', '.mts', '.cts', '.mjs', '.cjs']
		},
		LSPServerSpec{
			language_id: 'rust'
			name:        'rust-analyzer'
			command:     'rust-analyzer'
			args:        []string{}
			extensions:  ['.rs']
		},
		LSPServerSpec{
			language_id: 'python'
			name:        'basedpyright-langserver'
			command:     'basedpyright-langserver'
			args:        ['--stdio']
			extensions:  ['.py', '.pyi']
		},
		LSPServerSpec{
			language_id: 'python'
			name:        'pyright-langserver'
			command:     'pyright-langserver'
			args:        ['--stdio']
			extensions:  ['.py', '.pyi']
		},
		LSPServerSpec{
			language_id: 'go'
			name:        'gopls'
			command:     'gopls'
			args:        []string{}
			extensions:  ['.go']
		},
		LSPServerSpec{
			language_id: 'c'
			name:        'clangd'
			command:     'clangd'
			args:        []string{}
			extensions:  ['.c', '.h', '.cpp', '.cc', '.cxx', '.hpp', '.hh']
		},
	]
}

pub fn new_lsp_manager() &LSPManager {
	mut manager := &LSPManager{
		mu:                        sync.new_mutex()
		clients:                   map[string]&LSPClient{}
		overrides:                 map[string]LSPServerSpec{}
		max_clients_per_workspace: default_max_lsp_clients_per_workspace
		request_timeout:           default_lsp_request_timeout
		diagnostics_wait:          default_lsp_diagnostics_wait
	}
	manager.load_env_overrides()
	return manager
}

fn (mut manager LSPManager) load_env_overrides() {
	raw := os.getenv(lsp_overrides_env).trim_space()
	if raw.len == 0 {
		return
	}
	parsed := json2.decode[[]LSPServerSpec](raw) or { return }
	for spec in parsed {
		if spec.language_id.trim_space().len == 0 || spec.command.trim_space().len == 0 {
			continue
		}
		manager.register_override(spec)
	}
}

pub fn (mut manager LSPManager) register_override(spec LSPServerSpec) {
	lang := spec.language_id.trim_space().to_lower()
	if lang.len == 0 || spec.command.trim_space().len == 0 {
		return
	}
	name := if spec.name.trim_space().len > 0 { spec.name.trim_space() } else { spec.command }
	mut exts := []string{}
	for ext in spec.extensions {
		clean := ext.trim_space().to_lower()
		if clean.len > 0 {
			exts << if clean.starts_with('.') { clean } else { '.${clean}' }
		}
	}
	manager.mu.lock()
	defer {
		manager.mu.unlock()
	}
	manager.overrides[lang] = LSPServerSpec{
		language_id: lang
		name:        name
		command:     spec.command
		args:        spec.args.clone()
		extensions:  exts
	}
}

fn lsp_resolve_executable(command string) ?string {
	if command.len == 0 {
		return none
	}
	if os.is_abs_path(command) {
		if os.is_file(command) {
			return command
		}
		return none
	}
	if found := os.find_abs_path_of_executable(command) {
		return found
	}
	return none
}

pub fn (mut manager LSPManager) detect_available_servers() []LSPDetectedServer {
	manager.mu.lock()
	overrides := manager.overrides.clone()
	manager.mu.unlock()

	mut detected := []LSPDetectedServer{}
	mut seen_override_langs := map[string]bool{}
	for lang, spec in overrides {
		seen_override_langs[lang] = true
		resolved := lsp_resolve_executable(spec.command) or { '' }
		detected << LSPDetectedServer{
			language_id: spec.language_id
			name:        spec.name
			command:     if resolved.len > 0 { resolved } else { spec.command }
			args:        spec.args.clone()
			extensions:  spec.extensions.clone()
			available:   resolved.len > 0
			overridden:  true
		}
	}
	for spec in default_lsp_server_catalog() {
		if spec.language_id in seen_override_langs {
			continue
		}
		resolved := lsp_resolve_executable(spec.command) or { '' }
		detected << LSPDetectedServer{
			language_id: spec.language_id
			name:        spec.name
			command:     if resolved.len > 0 { resolved } else { spec.command }
			args:        spec.args.clone()
			extensions:  spec.extensions.clone()
			available:   resolved.len > 0
			overridden:  false
		}
	}
	return detected
}

fn (mut manager LSPManager) resolve_spec_for_path(abs_path string) (string, ?LSPServerSpec) {
	ext := os.file_ext(abs_path).to_lower()
	if ext.len == 0 {
		return '', none
	}
	manager.mu.lock()
	overrides := manager.overrides.clone()
	manager.mu.unlock()

	// Check explicit overrides first by matching extension.
	for _, spec in overrides {
		if ext in spec.extensions {
			if resolved := lsp_resolve_executable(spec.command) {
				return spec.language_id, LSPServerSpec{
					language_id: spec.language_id
					name:        spec.name
					command:     resolved
					args:        spec.args.clone()
					extensions:  spec.extensions.clone()
				}
			}
			return spec.language_id, none
		}
	}
	// Determine default language_id from catalog, checking if an override exists for that language.
	mut matched_lang := ''
	for spec in default_lsp_server_catalog() {
		if ext in spec.extensions {
			matched_lang = spec.language_id
			if ov := overrides[matched_lang] {
				if resolved := lsp_resolve_executable(ov.command) {
					return ov.language_id, LSPServerSpec{
						language_id: ov.language_id
						name:        ov.name
						command:     resolved
						args:        ov.args.clone()
						extensions:  if ov.extensions.len > 0 {
							ov.extensions.clone()
						} else {
							spec.extensions.clone()
						}
					}
				}
				return ov.language_id, none
			}
			if resolved := lsp_resolve_executable(spec.command) {
				return spec.language_id, LSPServerSpec{
					language_id: spec.language_id
					name:        spec.name
					command:     resolved
					args:        spec.args.clone()
					extensions:  spec.extensions.clone()
				}
			}
		}
	}
	return matched_lang, none
}

fn lsp_client_key(real_root string, language_id string) string {
	return '${real_root}::${language_id}'
}

fn (mut manager LSPManager) get_or_start_client(workspace_root string, spec LSPServerSpec) !&LSPClient {
	real_root := os.real_path(workspace_root)
	key := lsp_client_key(real_root, spec.language_id)

	manager.mu.lock()
	if existing := manager.clients[key] {
		mut existing_client := existing
		if existing_client.is_alive() {
			manager.mu.unlock()
			return existing_client
		}
		manager.clients.delete(key)
		manager.mu.unlock()
		existing_client.shutdown()
	} else {
		// Enforce per-workspace process cap.
		mut workspace_count := 0
		prefix := '${real_root}::'
		for k, c in manager.clients {
			mut client_ref := c
			if k.starts_with(prefix) && client_ref.is_alive() {
				workspace_count++
			}
		}
		if workspace_count >= manager.max_clients_per_workspace {
			manager.mu.unlock()
			return error('workspace LSP server limit (${manager.max_clients_per_workspace}) reached')
		}
		manager.mu.unlock()
	}

	timeout := manager.request_timeout
	client := start_lsp_client(real_root, spec, timeout)!

	manager.mu.lock()
	if race_existing := manager.clients[key] {
		mut race_client := race_existing
		if race_client.is_alive() {
			manager.mu.unlock()
			mut redundant := client
			redundant.shutdown()
			return race_client
		}
	}
	manager.clients[key] = client
	manager.mu.unlock()
	return client
}

pub fn (mut manager LSPManager) status(workspace_root string) LSPStatusResponse {
	real_root := if workspace_root.len > 0 { os.real_path(workspace_root) } else { '' }
	available := manager.detect_available_servers()

	manager.mu.lock()
	mut clients_snapshot := []&LSPClient{}
	for _, client in manager.clients {
		if real_root.len == 0 || client.workspace_root == real_root {
			clients_snapshot << client
		}
	}
	manager.mu.unlock()

	mut active := []LSPActiveServerStatus{}
	for mut client in clients_snapshot {
		active << client.status_snapshot()
	}
	return LSPStatusResponse{
		workspace_root:    real_root
		available_servers: available
		active_servers:    active
	}
}

pub fn (mut manager LSPManager) diagnostics(workspace_root string, relative_path string) !LSPDiagnosticsResponse {
	real_root := os.real_path(workspace_root)
	if !os.is_dir(real_root) {
		return error('workspace directory does not exist')
	}
	trimmed_path := relative_path.trim_space()
	if trimmed_path.len == 0 {
		return manager.workspace_cached_diagnostics(real_root)
	}
	abs_path := resolve_workspace_file_path(real_root, trimmed_path)!
	content := read_workspace_text_file(abs_path)!
	lang, spec_opt := manager.resolve_spec_for_path(abs_path)
	spec := spec_opt or {
		note := if lang.len > 0 {
			'No language server installed for language "${lang}". Install a local LSP server or configure ${lsp_overrides_env}.'
		} else {
			'No language server configured for file "${trimmed_path}".'
		}
		return LSPDiagnosticsResponse{
			workspace_root: real_root
			path:           trimmed_path
			language_id:    lang
			available:      false
			note:           note
			diagnostics:    []LSPDiagnosticItem{}
		}
	}
	mut client := manager.get_or_start_client(real_root, spec)!
	raw_diags := client.sync_and_collect_diagnostics(abs_path, content, manager.diagnostics_wait)!
	items := lsp_format_diagnostic_items(real_root, abs_path, raw_diags)
	return LSPDiagnosticsResponse{
		workspace_root: real_root
		path:           trimmed_path
		language_id:    spec.language_id
		server_name:    spec.name
		available:      true
		diagnostics:    items
	}
}

fn (mut manager LSPManager) workspace_cached_diagnostics(real_root string) LSPDiagnosticsResponse {
	manager.mu.lock()
	mut matching := []&LSPClient{}
	for _, client in manager.clients {
		mut client_ref := client
		if client_ref.workspace_root == real_root && client_ref.is_alive() {
			matching << client_ref
		}
	}
	manager.mu.unlock()

	mut items := []LSPDiagnosticItem{}
	for mut client in matching {
		client.pump_pending_now()
		cached := client.cached_diagnostics_snapshot()
		for uri, diags in cached {
			abs_path := lsp_uri_to_path(uri)
			items << lsp_format_diagnostic_items(real_root, abs_path, diags)
		}
	}
	note := if matching.len == 0 {
		'No active LSP servers for this workspace yet. Pass a relative file path to trigger analysis.'
	} else {
		''
	}
	return LSPDiagnosticsResponse{
		workspace_root: real_root
		available:      matching.len > 0
		note:           note
		diagnostics:    items
	}
}

pub fn (mut manager LSPManager) hover(workspace_root string, relative_path string, line int,
	character int) !LSPHoverResponse {
	if line < 0 || character < 0 {
		return error('line and character must be non-negative 0-based LSP coordinates')
	}
	real_root := os.real_path(workspace_root)
	if !os.is_dir(real_root) {
		return error('workspace directory does not exist')
	}
	abs_path := resolve_workspace_file_path(real_root, relative_path)!
	content := read_workspace_text_file(abs_path)!
	lang, spec_opt := manager.resolve_spec_for_path(abs_path)
	spec := spec_opt or {
		return LSPHoverResponse{
			workspace_root: real_root
			path:           relative_path
			language_id:    lang
			available:      false
			found:          false
			note:           'No language server installed for "${relative_path}".'
		}
	}
	mut client := manager.get_or_start_client(real_root, spec)!
	found, hover_val := client.hover(abs_path, content, line, character)!
	if found {
		return LSPHoverResponse{
			workspace_root: real_root
			path:           relative_path
			language_id:    spec.language_id
			server_name:    spec.name
			available:      true
			found:          true
			contents:       hover_val.contents
			range:          hover_val.range
		}
	}
	return LSPHoverResponse{
		workspace_root: real_root
		path:           relative_path
		language_id:    spec.language_id
		server_name:    spec.name
		available:      true
		found:          false
	}
}

pub fn (mut manager LSPManager) definition(workspace_root string, relative_path string, line int,
	character int) !LSPDefinitionResponse {
	if line < 0 || character < 0 {
		return error('line and character must be non-negative 0-based LSP coordinates')
	}
	real_root := os.real_path(workspace_root)
	if !os.is_dir(real_root) {
		return error('workspace directory does not exist')
	}
	abs_path := resolve_workspace_file_path(real_root, relative_path)!
	content := read_workspace_text_file(abs_path)!
	lang, spec_opt := manager.resolve_spec_for_path(abs_path)
	spec := spec_opt or {
		return LSPDefinitionResponse{
			workspace_root: real_root
			path:           relative_path
			language_id:    lang
			available:      false
			locations:      []LSPDefinitionItem{}
			note:           'No language server installed for "${relative_path}".'
		}
	}
	mut client := manager.get_or_start_client(real_root, spec)!
	locs := client.definition(abs_path, content, line, character)!
	mut items := []LSPDefinitionItem{cap: locs.len}
	for loc in locs {
		loc_abs := lsp_uri_to_path(loc.uri)
		items << LSPDefinitionItem{
			path:     lsp_relative_workspace_path(real_root, loc_abs)
			uri:      loc.uri
			line:     loc.range.start.line + 1
			col:      loc.range.start.character + 1
			end_line: loc.range.end.line + 1
			end_col:  loc.range.end.character + 1
		}
	}
	return LSPDefinitionResponse{
		workspace_root: real_root
		path:           relative_path
		language_id:    spec.language_id
		server_name:    spec.name
		available:      true
		locations:      items
	}
}

pub fn (mut manager LSPManager) close() {
	manager.mu.lock()
	mut all_clients := []&LSPClient{}
	for _, client in manager.clients {
		all_clients << client
	}
	manager.clients.clear()
	manager.mu.unlock()

	for mut client in all_clients {
		client.shutdown()
	}
}

fn lsp_format_diagnostic_items(real_root string, abs_path string, diags []LSPDiagnostic) []LSPDiagnosticItem {
	rel := lsp_relative_workspace_path(real_root, abs_path)
	mut items := []LSPDiagnosticItem{cap: diags.len}
	for d in diags {
		items << LSPDiagnosticItem{
			path:          rel
			line:          d.range.start.line + 1
			col:           d.range.start.character + 1
			end_line:      d.range.end.line + 1
			end_col:       d.range.end.character + 1
			severity:      lsp_severity_label(d.severity)
			severity_code: d.severity
			code:          d.code
			source:        d.source
			message:       d.message
		}
	}
	return items
}

fn lsp_relative_workspace_path(real_root string, abs_path string) string {
	norm_root := real_root.replace('\\', '/').trim_right('/')
	norm_path := abs_path.replace('\\', '/')
	prefix := norm_root + '/'
	if norm_path.starts_with(prefix) {
		return norm_path[prefix.len..]
	}
	return norm_path
}

fn lsp_is_sensitive_env_key(key string) bool {
	upper := key.trim_space().to_upper()
	if upper in ['VEASEL_API_TOKEN', 'VEASEL_PROXY_TOKEN', 'GITHUB_TOKEN', 'GH_TOKEN',
		'ANTHROPIC_API_KEY', 'OPENAI_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY',
		'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN'] {
		return true
	}
	return upper.ends_with('_API_KEY') || upper.ends_with('_TOKEN') || upper.ends_with('_SECRET')
		|| upper.ends_with('_PASSWORD') || upper.ends_with('_PRIVATE_KEY')
}

fn lsp_sanitized_environment(base map[string]string) map[string]string {
	mut env := map[string]string{}
	for key, value in base {
		if lsp_is_sensitive_env_key(key) {
			continue
		}
		env[key] = value
	}
	return env
}

// --- LSPClient implementation ---

fn start_lsp_client(workspace_root string, spec LSPServerSpec, timeout time.Duration) !&LSPClient {
	mut process := os.new_process(spec.command)
	if spec.args.len > 0 {
		process.set_args(spec.args)
	}
	process.set_work_folder(workspace_root)
	process.set_environment(lsp_sanitized_environment(os.environ()))
	process.set_redirect_stdio()
	process.run()
	if process.status != .running {
		process.close()
		return error('unable to start LSP server "${spec.name}" (${spec.command})')
	}
	mut client := &LSPClient{
		workspace_root:  workspace_root
		language_id:     spec.language_id
		server_name:     spec.name
		command:         spec.command
		args:            spec.args.clone()
		process:         process
		open_docs:       map[string]int{}
		diagnostics:     map[string][]LSPDiagnostic{}
		diag_seq:        map[string]int{}
		last_activity:   time.now()
		request_timeout: timeout
		mu:              sync.new_mutex()
	}
	client.initialize() or {
		client.shutdown()
		return error('LSP server "${spec.name}" failed to initialize: ${err.msg()}')
	}
	return client
}

fn (client &LSPClient) is_alive_locked() bool {
	if client.closed || isnil(client.process) {
		return false
	}
	return client.process.is_alive()
}

fn (mut client LSPClient) is_alive() bool {
	client.mu.lock()
	defer {
		client.mu.unlock()
	}
	return client.is_alive_locked()
}

fn (mut client LSPClient) status_snapshot() LSPActiveServerStatus {
	client.mu.lock()
	defer {
		client.mu.unlock()
	}
	mut diag_count := 0
	for _, list in client.diagnostics {
		diag_count += list.len
	}
	return LSPActiveServerStatus{
		workspace_root:   client.workspace_root
		language_id:      client.language_id
		server_name:      client.server_name
		alive:            client.is_alive_locked()
		open_documents:   client.open_docs.len
		diagnostic_files: client.diagnostics.len
		diagnostic_count: diag_count
	}
}

fn (mut client LSPClient) cached_diagnostics_snapshot() map[string][]LSPDiagnostic {
	client.mu.lock()
	defer {
		client.mu.unlock()
	}
	mut copy := map[string][]LSPDiagnostic{}
	for uri, list in client.diagnostics {
		copy[uri] = list.clone()
	}
	return copy
}

fn (mut client LSPClient) initialize() ! {
	client.mu.lock()
	defer {
		client.mu.unlock()
	}
	root_uri := lsp_path_to_uri(client.workspace_root)
	root_name := os.base(client.workspace_root)
	params := '{"processId":${os.getpid()},"clientInfo":{"name":"veasel","version":"1.0"},"rootUri":"${lsp_json_escape(root_uri)}","workspaceFolders":[{"uri":"${lsp_json_escape(root_uri)}","name":"${lsp_json_escape(root_name)}"}],"capabilities":{"textDocument":{"synchronization":{"dynamicRegistration":false,"didSave":true},"publishDiagnostics":{"relatedInformation":true},"hover":{"contentFormat":["markdown","plaintext"]},"definition":{"linkSupport":true}}}}'
	resp := client.send_request_locked('initialize', params, client.request_timeout)!
	if rpc_err := resp.err {
		return error('LSP initialize error (${rpc_err.code}): ${rpc_err.message}')
	}
	client.send_notification_locked('initialized', '{}')!
	client.initialized = true
	client.last_activity = time.now()
}

fn (mut client LSPClient) sync_and_collect_diagnostics(abs_path string, text string,
	wait_duration time.Duration) ![]LSPDiagnostic {
	client.mu.lock()
	defer {
		client.mu.unlock()
	}
	uri := lsp_path_to_uri(abs_path)
	before_seq := client.diag_seq[uri] or { 0 }
	client.sync_document_locked(uri, text)!
	client.pump_until_diagnostics_locked(uri, before_seq, wait_duration)
	client.last_activity = time.now()
	return (client.diagnostics[uri] or { []LSPDiagnostic{} }).clone()
}

fn (mut client LSPClient) pump_pending_now() {
	client.mu.lock()
	defer {
		client.mu.unlock()
	}
	if !client.is_alive_locked() {
		return
	}
	_, _ := client.pump_messages_locked(0, 20 * time.millisecond) or { return }
}

fn (mut client LSPClient) hover(abs_path string, text string, line int, character int) !(bool, LSPHover) {
	client.mu.lock()
	defer {
		client.mu.unlock()
	}
	uri := lsp_path_to_uri(abs_path)
	client.sync_document_locked(uri, text)!
	params := '{"textDocument":{"uri":"${lsp_json_escape(uri)}"},"position":{"line":${line},"character":${character}}}'
	resp := client.send_request_locked('textDocument/hover', params, client.request_timeout)!
	if rpc_err := resp.err {
		return error('LSP hover error (${rpc_err.code}): ${rpc_err.message}')
	}
	client.last_activity = time.now()
	if !resp.has_result {
		return false, LSPHover{}
	}
	if parsed := lsp_parse_hover(resp.result) {
		return true, parsed
	}
	return false, LSPHover{}
}

fn (mut client LSPClient) definition(abs_path string, text string, line int,
	character int) ![]LSPLocation {
	client.mu.lock()
	defer {
		client.mu.unlock()
	}
	uri := lsp_path_to_uri(abs_path)
	client.sync_document_locked(uri, text)!
	params := '{"textDocument":{"uri":"${lsp_json_escape(uri)}"},"position":{"line":${line},"character":${character}}}'
	resp := client.send_request_locked('textDocument/definition', params, client.request_timeout)!
	if rpc_err := resp.err {
		return error('LSP definition error (${rpc_err.code}): ${rpc_err.message}')
	}
	client.last_activity = time.now()
	if !resp.has_result {
		return []LSPLocation{}
	}
	return lsp_parse_locations(resp.result)
}

fn (mut client LSPClient) sync_document_locked(uri string, text string) ! {
	escaped_uri := lsp_json_escape(uri)
	escaped_text := lsp_json_escape(text)
	if current_version := client.open_docs[uri] {
		next_version := current_version + 1
		client.open_docs[uri] = next_version
		params := '{"textDocument":{"uri":"${escaped_uri}","version":${next_version}},"contentChanges":[{"text":"${escaped_text}"}]}'
		client.send_notification_locked('textDocument/didChange', params)!
	} else {
		client.open_docs[uri] = 1
		escaped_lang := lsp_json_escape(client.language_id)
		params := '{"textDocument":{"uri":"${escaped_uri}","languageId":"${escaped_lang}","version":1,"text":"${escaped_text}"}}'
		client.send_notification_locked('textDocument/didOpen', params)!
	}
}

fn (mut client LSPClient) write_payload_locked(payload string) ! {
	if !client.is_alive_locked() {
		return error('LSP server "${client.server_name}" is not running')
	}
	frame := lsp_encode_frame(payload)!
	client.process.stdin_write(frame)
}

fn (mut client LSPClient) send_request_locked(method string, params_json string,
	timeout time.Duration) !LSPMessage {
	id := client.next_id
	client.next_id++
	payload := lsp_encode_request(id, method, params_json)
	client.write_payload_locked(payload)!
	found, resp := client.pump_messages_locked(id, timeout)!
	if found {
		return resp
	}
	return error('LSP server "${client.server_name}" timed out waiting for "${method}"')
}

fn (mut client LSPClient) send_notification_locked(method string, params_json string) ! {
	payload := lsp_encode_notification(method, params_json)
	client.write_payload_locked(payload)!
}

fn (mut client LSPClient) pump_until_diagnostics_locked(uri string, before_seq int,
	wait_duration time.Duration) {
	started := time.now()
	for time.since(started) < wait_duration {
		if (client.diag_seq[uri] or { 0 }) > before_seq {
			return
		}
		if !client.is_alive_locked() {
			return
		}
		client.drain_stderr_locked()
		mut progressed := false
		for {
			frame := client.buffer.take_frame() or { return }
			if frame.len == 0 {
				break
			}
			progressed = true
			client.handle_incoming_frame_locked(frame)
			if (client.diag_seq[uri] or { 0 }) > before_seq {
				return
			}
		}
		if client.process.is_pending(.stdout) {
			chunk := client.process.stdout_read()
			if chunk.len > 0 {
				progressed = true
				frames := client.buffer.append(chunk) or { return }
				for frame in frames {
					client.handle_incoming_frame_locked(frame)
				}
				if (client.diag_seq[uri] or { 0 }) > before_seq {
					return
				}
			}
		}
		if !progressed {
			time.sleep(5 * time.millisecond)
		}
	}
}

fn (mut client LSPClient) pump_messages_locked(wait_for_id int, timeout time.Duration) !(bool, LSPMessage) {
	started := time.now()
	for {
		if time.since(started) > timeout {
			if wait_for_id > 0 {
				return error('LSP server "${client.server_name}" response timed out')
			}
			return false, LSPMessage{}
		}
		client.drain_stderr_locked()
		for {
			frame := client.buffer.take_frame()!
			if frame.len == 0 {
				break
			}
			if matched := client.handle_incoming_frame_locked(frame) {
				if wait_for_id > 0 && matched.has_id && matched.id_int == wait_for_id {
					return true, matched
				}
			}
		}
		if client.process.is_pending(.stdout) {
			chunk := client.process.stdout_read()
			if chunk.len > 0 {
				frames := client.buffer.append(chunk)!
				for frame in frames {
					if matched := client.handle_incoming_frame_locked(frame) {
						if wait_for_id > 0 && matched.has_id && matched.id_int == wait_for_id {
							return true, matched
						}
					}
				}
				continue
			}
		}
		if !client.is_alive_locked() {
			if wait_for_id > 0 {
				return error('LSP server "${client.server_name}" exited before responding')
			}
			return false, LSPMessage{}
		}
		if wait_for_id == 0 {
			return false, LSPMessage{}
		}
		time.sleep(5 * time.millisecond)
	}
	return false, LSPMessage{}
}

fn (mut client LSPClient) handle_incoming_frame_locked(frame string) ?LSPMessage {
	msg := lsp_parse_message(frame) or { return none }
	// Server-to-client request: has both id and method; reply with null result to avoid stalls.
	if msg.has_id && msg.method.len > 0 {
		reply := lsp_encode_response_null(msg.id_json)
		client.write_payload_locked(reply) or {}
		return none
	}
	// Server notification: no id, has method.
	if !msg.has_id && msg.method.len > 0 {
		if msg.method == 'textDocument/publishDiagnostics' && msg.has_params {
			if uri, diags := lsp_parse_publish_diagnostics(msg.params) {
				client.diagnostics[uri] = diags
				client.diag_seq[uri] = (client.diag_seq[uri] or { 0 }) + 1
			}
		}
		return none
	}
	// Response to our request.
	if msg.has_id {
		return msg
	}
	return none
}

fn (mut client LSPClient) drain_stderr_locked() {
	if isnil(client.process) {
		return
	}
	if client.process.is_pending(.stderr) {
		_ := client.process.stderr_read()
	}
}

pub fn (mut client LSPClient) shutdown() {
	client.mu.lock()
	if client.closed {
		client.mu.unlock()
		return
	}
	if !isnil(client.process) && client.process.is_alive() {
		if client.initialized {
			_ := client.send_request_locked('shutdown', 'null', default_lsp_shutdown_timeout) or {
				LSPMessage{}
			}
			client.send_notification_locked('exit', '') or {}
			for _ in 0 .. 20 {
				if !client.process.is_alive() {
					break
				}
				time.sleep(10 * time.millisecond)
			}
		}
		if client.process.is_alive() {
			client.process.signal_term()
			for _ in 0 .. 20 {
				if !client.process.is_alive() {
					break
				}
				time.sleep(10 * time.millisecond)
			}
		}
		if client.process.is_alive() {
			client.process.signal_kill()
		}
		if client.process.status in [.running, .stopped] {
			client.process.wait()
		}
	}
	if !isnil(client.process) {
		client.process.close()
		client.process = unsafe { nil }
	}
	client.closed = true
	client.mu.unlock()
}
