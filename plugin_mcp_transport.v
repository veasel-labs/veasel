module main

import context as vcontext
import mcp
import json2
import os
import strconv
import strings
import time

const max_plugin_mcp_frame_bytes = 1_000_000
const plugin_mcp_response_timeout = 20 * time.second
const max_session_plugin_mcp_servers = 8
const max_plugin_mcp_concurrency = 4
const max_session_plugin_mcp_tools = 64
const max_session_plugin_mcp_tool_pages = 16
const max_session_plugin_mcp_cursor_bytes = 1024
const mcp_stdio_sandbox_mode_env = 'VEASEL_MCP_STDIO_SANDBOX'

struct PluginMCPToolBinding {
	connection_index   int
	native_name        string
	plugin_name        string
	server_name        string
	worker_attribution WorkerAttributionContext
}

struct PluginMCPConnection {
mut:
	client          mcp.Client
	stdio_transport &PluginMCPTransport     = unsafe { nil }
	http_transport  &PluginMCPHTTPTransport = unsafe { nil }
}

struct PluginMCPFrameBuffer {
mut:
	bytes     []u8
	read_from int
	scan_from int
}

fn (mut buffer PluginMCPFrameBuffer) append(chunk string) !string {
	pending_bytes := buffer.bytes.len - buffer.read_from
	if chunk.len > max_plugin_mcp_frame_bytes - pending_bytes {
		return error('MCP response exceeds the frame size limit')
	}
	if buffer.read_from == buffer.bytes.len {
		buffer.bytes.clear()
		buffer.read_from = 0
		buffer.scan_from = 0
	} else if buffer.read_from > 0 {
		buffer.bytes = buffer.bytes[buffer.read_from..].clone()
		buffer.scan_from -= buffer.read_from
		buffer.read_from = 0
	}
	// []u8 has one-byte elements, so push_many copies directly from the
	// string's owned byte buffer without allocating a temporary chunk.bytes().
	unsafe { buffer.bytes.push_many(chunk.str, chunk.len) }
	return buffer.take_frame()
}

fn (mut buffer PluginMCPFrameBuffer) take_frame() !string {
	for index in buffer.scan_from .. buffer.bytes.len {
		if buffer.bytes[index] == `\n` {
			frame := buffer.bytes[buffer.read_from..index].bytestr().trim_right('\r')
			buffer.read_from = index + 1
			buffer.scan_from = buffer.read_from
			if frame.len == 0 {
				return error('MCP server returned an empty frame')
			}
			if buffer.read_from == buffer.bytes.len {
				buffer.bytes.clear()
				buffer.read_from = 0
				buffer.scan_from = 0
			}
			return frame
		}
	}
	buffer.scan_from = buffer.bytes.len
	return ''
}

// PluginMCPTransport supplies the process configuration missing from the
// stdlib convenience constructor while keeping MCP JSON-RPC in vlib/mcp.
// On Windows, win_mcp holds an AppContainer-backed stdio process when
// VEASEL_MCP_STDIO_SANDBOX wraps the child; otherwise process is used.
@[heap]
struct PluginMCPTransport {
mut:
	process            &os.Process = unsafe { nil }
	win_mcp            voidptr     = unsafe { nil } // &WindowsMcpStdioProcess on Windows
	buffer             PluginMCPFrameBuffer
	response_timeout   time.Duration = plugin_mcp_response_timeout
	cancel_requested   bool
	active_request_id  string
	cancelled_notified bool
	plugin_name        string
	server_name        string
	worker_attribution WorkerAttributionContext
}

fn mcp_stdio_sandbox_mode() ApprovedShellSandboxMode {
	// Trusted MCP stdio fails closed by default. Operators can explicitly opt
	// into the compatibility fallback with `auto` or unsandboxed execution with
	// `off`; an invalid value is handled as `require` by the shared parser.
	if env_val := runtime_env_nonempty(mcp_stdio_sandbox_mode_env) {
		return approved_shell_sandbox_mode_from(env_val.to_lower())
	}
	has_live, live := live_runtime_settings_snapshot()
	if has_live {
		return approved_shell_sandbox_mode_from(live.mcp_stdio_sandbox)
	}
	raw := os.getenv(mcp_stdio_sandbox_mode_env).trim_space().to_lower()
	return approved_shell_sandbox_mode_from(raw)
}

fn mcp_stdio_review_sandbox_preview() ReviewSandboxPreview {
	mode := mcp_stdio_sandbox_mode()
	mut backend := 'none'
	if mcp_stdio_sandbox_bubblewrap_capability() {
		backend = 'bubblewrap'
	} else if mcp_stdio_sandbox_seatbelt_capability() {
		backend = 'seatbelt'
	} else if mcp_stdio_sandbox_windows_capability() {
		backend = 'windows'
	}
	plan := approved_shell_sandbox_plan(mode, approved_shell_backend_available(), shell_unsandboxed_opt_in())
	will_wrap := plan == .wrap && backend != 'none'
	// Wrapped MCP stdio shares network; an unsandboxed run inherits the host;
	// a refused server runs nothing (network none).
	network := if will_wrap {
		'shared'
	} else if plan == .unsandboxed {
		'host'
	} else {
		'none'
	}
	return ReviewSandboxPreview{
		mode:        approved_shell_sandbox_mode_label(mode)
		will_wrap:   will_wrap
		backend:     backend
		network:     network
		unsandboxed: plan == .unsandboxed
	}
}

fn warn_mcp_stdio_unsandboxed_default() {
	eprintln('veasel: WARNING trusted MCP stdio is running UNSANDBOXED because ${shell_sandbox_opt_in_env} is set. It inherits Veasel OS-user permissions.')
}

// mcp_stdio_sandbox_refusal is the actionable reason shown when a stdio MCP
// server cannot start because isolation is required but unavailable.
fn mcp_stdio_sandbox_refusal() string {
	os_name := $if linux {
		'linux'
	} $else $if macos {
		'macos'
	} $else $if windows {
		'windows'
	} $else {
		'other'
	}
	return mcp_stdio_sandbox_refusal_for(os_name)
}

fn mcp_stdio_sandbox_refusal_for(os_name string) string {
	return 'Trusted MCP stdio is unavailable: an OS sandbox is required but not usable (${shell_sandbox_install_hint(os_name)}). No server process was started. To knowingly run without isolation set ${shell_sandbox_opt_in_env}=${shell_unsandboxed_opt_in_token} together with ${mcp_stdio_sandbox_mode_env}=auto or off.'
}

// mcp_stdio_unsandboxed_capability is true when stdio MCP will run with no OS
// sandbox because of the explicit opt-in (never the default).
fn mcp_stdio_unsandboxed_capability() bool {
	return approved_shell_sandbox_plan(mcp_stdio_sandbox_mode(), approved_shell_backend_available(),
		shell_unsandboxed_opt_in()) == .unsandboxed
}

// mcp_stdio_sandbox_bubblewrap_capability is true only when Linux Bubblewrap
// will actually wrap trusted stdio MCP processes for the current configuration.
fn mcp_stdio_sandbox_bubblewrap_capability() bool {
	$if linux {
		if mcp_stdio_sandbox_mode() == .off {
			return false
		}
		return bubblewrap_available()
	} $else {
		return false
	}
}

// mcp_stdio_sandbox_seatbelt_capability is true only when macOS Seatbelt will
// actually wrap trusted stdio MCP processes for the current configuration.
fn mcp_stdio_sandbox_seatbelt_capability() bool {
	$if macos {
		if mcp_stdio_sandbox_mode() == .off {
			return false
		}
		return seatbelt_available()
	} $else {
		return false
	}
}

// mcp_stdio_sandbox_windows_capability is true only when Windows AppContainer
// will actually wrap trusted stdio MCP processes for the current configuration.
fn mcp_stdio_sandbox_windows_capability() bool {
	$if windows {
		if mcp_stdio_sandbox_mode() == .off {
			return false
		}
		return windows_appcontainer_sandbox_available()
	} $else {
		return false
	}
}

fn start_plugin_mcp_transport(plugin_root string, plugin_data string, server PluginMCPServer) !&PluginMCPTransport {
	if server.transport != 'stdio' || server.command.len == 0 {
		return error('unsupported Agent Plugin MCP server')
	}
	root := canonical_plugin_root(plugin_root)!
	data_parent := os.dir(os.real_path(plugin_data))
	ensure_directory(data_parent)!
	ensure_directory(plugin_data)!
	data := canonical_plugin_root(plugin_data)!
	$if !windows {
		os.chmod(data, 0o700)!
	}
	cwd := resolve_plugin_cwd(root, data, server.cwd)!
	mut configured := map[string]string{}
	for key, value in server.env {
		configured[key] = expand_plugin_placeholders(value, root, data)
	}
	mut case_insensitive := false
	$if windows {
		case_insensitive = true
	}
	mut env := overlay_plugin_environment(plugin_mcp_base_environment(), configured, case_insensitive)
	env['PLUGIN_ROOT'] = root
	env['PLUGIN_DATA'] = data
	args := server.args.map(expand_plugin_placeholders(it, root, data))
	mode := mcp_stdio_sandbox_mode()
	plan := approved_shell_sandbox_plan(mode, approved_shell_backend_available(), shell_unsandboxed_opt_in())
	if plan == .refuse {
		return error(mcp_stdio_sandbox_refusal())
	}
	if plan == .wrap {
		$if linux {
			return start_plugin_mcp_transport_linux_sandboxed(root, data, cwd, server.command,
				args, env, server.workspace)
		} $else $if macos {
			return start_plugin_mcp_transport_macos_sandboxed(root, data, cwd, server.command,
				args, env)
		} $else $if windows {
			return start_plugin_mcp_transport_windows_sandboxed(root, data, cwd, server.command,
				args, env)
		}
	}
	// plan == .unsandboxed: only reachable with the explicit
	// VEASEL_SHELL_ALLOW_UNSANDBOXED opt-in.
	warn_mcp_stdio_unsandboxed_default()
	mut process := os.new_process(server.command)
	process.set_args(args)
	process.set_work_folder(cwd)
	process.set_environment(env)
	process.set_redirect_stdio()
	process.run()
	if process.status != .running {
		process.close()
		return error('unable to start trusted Agent Plugin MCP server')
	}
	return &PluginMCPTransport{
		process: process
	}
}

// Windows AppContainer policy for trusted MCP stdio (required by default):
// - separate VeaselTrustedMcp profile; PLUGIN_ROOT and PLUGIN_DATA ACL grants
// - network capability SIDs always enabled (many MCP servers need outbound HTTPS)
// - Job Object kill-on-close + process/memory caps; not Codex WFP/LPAC
// - missing AppContainer under auto falls back unsandboxed and never pretends sandboxed
fn start_plugin_mcp_transport_windows_sandboxed(root string, data string, cwd string, command string,
	args []string, env map[string]string) !&PluginMCPTransport {
	$if windows {
		mut sandboxed_env := env.clone()
		sandboxed_env['HOME'] = data
		sandboxed_env['USERPROFILE'] = data
		tmpdir := os.temp_dir()
		if tmpdir.len > 0 {
			sandboxed_env['TMP'] = tmpdir
			sandboxed_env['TEMP'] = tmpdir
			sandboxed_env['TMPDIR'] = tmpdir
		}
		win := start_windows_mcp_stdio_process(root, data, cwd, command, args, sandboxed_env)!
		return &PluginMCPTransport{
			win_mcp: voidptr(win)
		}
	} $else {
		return error('Windows MCP AppContainer wrap is unavailable on this platform')
	}
}

// macOS Seatbelt policy for trusted MCP stdio (required by default):
// - sandbox-exec only from /usr/bin/sandbox-exec
// - default deny; host readable; writes limited to PLUGIN_ROOT, PLUGIN_DATA, and temp
// - /Users, /var/root, and /Volumes denied except PLUGIN_ROOT/PLUGIN_DATA carve-outs
// - network is shared (many MCP servers need outbound HTTPS); not a shell-style deny
// - missing sandbox-exec under auto falls back unsandboxed and never pretends sandboxed
fn macos_mcp_seatbelt_profile() string {
	return [
		'(version 1)',
		'(deny default)',
		'(allow process-exec)',
		'(allow process-fork)',
		'(allow signal (target self))',
		'(allow process-info* (target self))',
		'(allow sysctl-read)',
		'(allow mach-lookup (global-name "com.apple.system.opendirectoryd.libinfo"))',
		'(allow file-read-metadata)',
		'(allow file-read*)',
		'(allow file-write-data (require-all (literal "/dev/null") (vnode-type CHARACTER-DEVICE)))',
		'(allow file-write* (subpath (param "PLUGIN_ROOT")))',
		'(allow file-write* (subpath (param "PLUGIN_DATA")))',
		'(allow file-write* (subpath "/private/tmp"))',
		'(allow file-write* (subpath "/tmp"))',
		'(allow file-write* (subpath "/private/var/folders"))',
		'(allow file-write* (subpath "/var/folders"))',
		'(deny file-read* file-write* (require-all (subpath "/Users") (require-not (subpath (param "PLUGIN_ROOT"))) (require-not (subpath (param "PLUGIN_DATA")))))',
		'(deny file-read* file-write* (require-all (subpath "/var/root") (require-not (subpath (param "PLUGIN_ROOT"))) (require-not (subpath (param "PLUGIN_DATA")))))',
		'(deny file-read* file-write* (require-all (subpath "/private/var/root") (require-not (subpath (param "PLUGIN_ROOT"))) (require-not (subpath (param "PLUGIN_DATA")))))',
		'(deny file-read* file-write* (require-all (subpath "/Volumes") (require-not (subpath (param "PLUGIN_ROOT"))) (require-not (subpath (param "PLUGIN_DATA")))))',
		'(allow network-outbound)',
		'(allow network-inbound)',
		'(allow system-socket)',
	].join('\n')
}

fn start_plugin_mcp_transport_macos_sandboxed(root string, data string, cwd string, command string,
	args []string, env map[string]string) !&PluginMCPTransport {
	for broad_root in ['/', '/Users', '/System', '/Library', '/Applications', '/private', '/var',
		'/usr', '/bin', '/sbin', '/etc', '/tmp', '/Volumes', '/Network', '/dev', '/cores'] {
		if root == broad_root || data == broad_root {
			return error('Trusted MCP stdio refused: PLUGIN_ROOT or PLUGIN_DATA is too broad for the sandbox')
		}
	}
	if !seatbelt_available() {
		return error('Trusted MCP stdio could not locate /usr/bin/sandbox-exec')
	}
	profile := macos_mcp_seatbelt_profile()
	mut seatbelt_args := [
		'-p',
		profile,
		'-DPLUGIN_ROOT=${root}',
		'-DPLUGIN_DATA=${data}',
		'--',
		command,
	]
	for arg in args {
		seatbelt_args << arg
	}
	mut sandboxed_env := env.clone()
	sandboxed_env['HOME'] = data
	tmpdir := os.temp_dir()
	if tmpdir.len > 0 {
		sandboxed_env['TMPDIR'] = tmpdir
	}
	mut process := os.new_process(macos_seatbelt_executable)
	process.set_args(seatbelt_args)
	process.set_work_folder(cwd)
	process.set_environment(sandboxed_env)
	process.set_redirect_stdio()
	process.run()
	if process.status != .running {
		process.close()
		return error('unable to start trusted Agent Plugin MCP server inside Seatbelt')
	}
	return &PluginMCPTransport{
		process: process
	}
}

// Linux Bubblewrap policy for trusted MCP stdio (required by default):
// - host root is read-only; PLUGIN_ROOT and PLUGIN_DATA are writable binds
// - home/runtime paths are masked; /tmp is a private tmpfs
// - network is shared (many MCP servers need outbound HTTPS); not a shell-style deny
// - missing bwrap under auto falls back unsandboxed and never pretends sandboxed
fn start_plugin_mcp_transport_linux_sandboxed(root string, data string, cwd string, command string,
	args []string, env map[string]string, workspace string) !&PluginMCPTransport {
	canonical_workspace := if workspace.len > 0 { canonical_plugin_root(workspace)! } else { '' }
	for broad_root in ['/', '/home', '/root', '/tmp', '/usr', '/etc', '/var', '/opt'] {
		if root == broad_root || data == broad_root || canonical_workspace == broad_root {
			return error('Trusted MCP stdio refused: a writable sandbox root is too broad')
		}
	}
	bwrap := bubblewrap_executable_path() or {
		return error('Trusted MCP stdio could not locate bubblewrap (bwrap)')
	}
	mut bwrap_args := [
		'--unshare-all',
		'--share-net',
		'--die-with-parent',
		'--new-session',
		'--ro-bind',
		'/',
		'/',
	]
	for hidden_path in ['/home', '/root', '/run', '/mnt', '/media', '/tmp'] {
		if os.is_dir(hidden_path) {
			bwrap_args << '--tmpfs'
			bwrap_args << hidden_path
		}
	}
	bwrap_args << '--proc'
	bwrap_args << '/proc'
	bwrap_args << '--dev'
	bwrap_args << '/dev'
	if canonical_workspace.len > 0 && canonical_workspace != root && canonical_workspace != data
		&& !path_is_within(root, canonical_workspace) && !path_is_within(data, canonical_workspace) {
		append_linux_bwrap_parent_dirs(mut bwrap_args, canonical_workspace)
		bwrap_args << '--bind'
		bwrap_args << canonical_workspace
		bwrap_args << canonical_workspace
	}
	append_linux_bwrap_parent_dirs(mut bwrap_args, root)
	bwrap_args << '--bind'
	bwrap_args << root
	bwrap_args << root
	if data != root {
		append_linux_bwrap_parent_dirs(mut bwrap_args, data)
		bwrap_args << '--bind'
		bwrap_args << data
		bwrap_args << data
	}
	// A configured cwd outside every already-bound tree is re-exposed
	// READ-ONLY. Writable access is reserved for the session workspace
	// after its explicit workspace_write_access grant (bound above):
	// a server config must never turn an arbitrary personal directory
	// into a writable mount just by naming it as cwd. Servers that need
	// a writable working directory outside the workspace can use
	// PLUGIN_DATA, which is always bound writable.
	if linux_mcp_sandbox_cwd_needs_bind(root, data, canonical_workspace, cwd) {
		for broad_root in ['/', '/home', '/root', '/tmp', '/usr', '/etc', '/var', '/opt'] {
			if cwd == broad_root {
				return error('Trusted MCP stdio refused: configured cwd is too broad for the sandbox')
			}
		}
		append_linux_bwrap_parent_dirs(mut bwrap_args, cwd)
		bwrap_args << '--ro-bind'
		bwrap_args << cwd
		bwrap_args << cwd
	}
	// Re-expose the executable's install tree and symlink-chain directories
	// read-only. These binds are narrower than restoring an entire hidden root.
	for bind in linux_mcp_sandbox_command_binds(command, env) {
		if bind == root || bind == data || bind == canonical_workspace
			|| path_is_within(root, bind) || path_is_within(data, bind)
			|| (canonical_workspace.len > 0 && path_is_within(canonical_workspace, bind)) {
			continue
		}
		append_linux_bwrap_parent_dirs(mut bwrap_args, bind)
		bwrap_args << '--ro-bind'
		bwrap_args << bind
		bwrap_args << bind
	}
	bwrap_args << '--chdir'
	bwrap_args << cwd
	bwrap_args << '--'
	bwrap_args << command
	for arg in args {
		bwrap_args << arg
	}
	mut sandboxed_env := env.clone()
	sandboxed_env['HOME'] = data
	sandboxed_env['TMPDIR'] = '/tmp'
	mut process := os.new_process(bwrap)
	process.set_args(bwrap_args)
	process.set_environment(sandboxed_env)
	process.set_redirect_stdio()
	process.run()
	if process.status != .running {
		process.close()
		return error('unable to start trusted Agent Plugin MCP server inside Bubblewrap')
	}
	return &PluginMCPTransport{
		process: process
	}
}

fn append_linux_bwrap_parent_dirs(mut args []string, path string) {
	mut parent := ''
	for component in path.split('/') {
		if component.len == 0 {
			continue
		}
		parent = if parent.len == 0 { '/${component}' } else { '${parent}/${component}' }
		if parent == path {
			break
		}
		args << '--dir'
		args << parent
	}
}

fn plugin_mcp_jsonrpc_request_id_json(message string) string {
	fields := json2.decode[map[string]json2.Any](message) or { return '' }
	id := fields['id'] or { return '' }
	method := fields['method'] or { return '' }
	if method is string && (method as string).starts_with('notifications/') {
		return ''
	}
	return json2.encode(id)
}

fn plugin_mcp_cancelled_notification(request_id_json string, reason string) string {
	safe_reason := reason.replace('\\', '\\\\').replace('"', '\\"')
	return '{"jsonrpc":"2.0","method":"notifications/cancelled","params":{"requestId":${request_id_json},"reason":"${safe_reason}"}}'
}

fn (mut transport PluginMCPTransport) request_cancel() {
	transport.cancel_requested = true
}

fn (transport &PluginMCPTransport) mcp_stdio_alive() bool {
	$if windows {
		if !isnil(transport.win_mcp) {
			win := unsafe { &WindowsMcpStdioProcess(transport.win_mcp) }
			return win.is_alive()
		}
	}
	if isnil(transport.process) {
		return false
	}
	return transport.process.is_alive()
}

fn (mut transport PluginMCPTransport) mcp_stdio_stdin_write(s string) {
	$if windows {
		if !isnil(transport.win_mcp) {
			mut win := unsafe { &WindowsMcpStdioProcess(transport.win_mcp) }
			win.stdin_write(s)
			return
		}
	}
	if !isnil(transport.process) {
		transport.process.stdin_write(s)
	}
}

fn (transport &PluginMCPTransport) mcp_stdio_pending_stdout() bool {
	$if windows {
		if !isnil(transport.win_mcp) {
			win := unsafe { &WindowsMcpStdioProcess(transport.win_mcp) }
			return win.is_pending_stdout()
		}
	}
	if isnil(transport.process) {
		return false
	}
	return transport.process.is_pending(.stdout)
}

fn (transport &PluginMCPTransport) mcp_stdio_pending_stderr() bool {
	$if windows {
		if !isnil(transport.win_mcp) {
			win := unsafe { &WindowsMcpStdioProcess(transport.win_mcp) }
			return win.is_pending_stderr()
		}
	}
	if isnil(transport.process) {
		return false
	}
	return transport.process.is_pending(.stderr)
}

fn (mut transport PluginMCPTransport) mcp_stdio_stdout_read() string {
	$if windows {
		if !isnil(transport.win_mcp) {
			mut win := unsafe { &WindowsMcpStdioProcess(transport.win_mcp) }
			return win.stdout_read()
		}
	}
	if isnil(transport.process) {
		return ''
	}
	return transport.process.stdout_read()
}

fn (mut transport PluginMCPTransport) mcp_stdio_stderr_read() string {
	$if windows {
		if !isnil(transport.win_mcp) {
			mut win := unsafe { &WindowsMcpStdioProcess(transport.win_mcp) }
			return win.stderr_read()
		}
	}
	if isnil(transport.process) {
		return ''
	}
	return transport.process.stderr_read()
}

fn (mut transport PluginMCPTransport) emit_cancelled_notification() {
	if transport.cancelled_notified || transport.active_request_id.len == 0 {
		return
	}
	if !transport.mcp_stdio_alive() {
		return
	}
	transport.cancelled_notified = true
	notification := plugin_mcp_cancelled_notification(transport.active_request_id, 'turn cancelled')
	if notification.len > max_plugin_mcp_frame_bytes {
		return
	}
	transport.mcp_stdio_stdin_write(notification + '\n')
}

// overlay_plugin_environment applies configured server variables onto the
// sanitized base. Windows environment names are case-insensitive, so a
// configured `Path` replaces an inherited `PATH` instead of leaving both.
fn overlay_plugin_environment(base map[string]string, configured map[string]string, case_insensitive bool) map[string]string {
	mut env := base.clone()
	for key, value in configured {
		if case_insensitive {
			mut remove := []string{}
			for existing, _ in env {
				if existing != key && existing.to_lower() == key.to_lower() {
					remove << existing
				}
			}
			for existing in remove {
				env.delete(existing)
			}
		}
		env[key] = value
	}
	return env
}

fn plugin_mcp_base_environment() map[string]string {
	mut env := map[string]string{}
	for key in ['PATH', 'HOME', 'USER', 'LOGNAME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL',
		'SYSTEMROOT', 'WINDIR', 'PATHEXT', 'USERPROFILE', 'APPDATA', 'LOCALAPPDATA', 'COMSPEC'] {
		if value := os.getenv_opt(key) {
			env[key] = value
		}
	}
	return env
}

fn (mut transport PluginMCPTransport) send(message string) ! {
	if message.len == 0 || message.len > max_plugin_mcp_frame_bytes {
		return error('MCP request exceeds the frame size limit')
	}
	if message.contains('\n') || message.contains('\r') {
		return error('MCP request contains invalid stdio framing')
	}
	if transport.cancel_requested {
		return error('cancelled')
	}
	if transport.worker_attribution.active
		&& !worker_attribution_allows_server(transport.worker_attribution, transport.plugin_name,
			transport.server_name) {
		return error('MCP stdio server access denied for worker')
	}
	request_id := plugin_mcp_jsonrpc_request_id_json(message)
	if request_id.len > 0 {
		transport.active_request_id = request_id
		transport.cancelled_notified = false
	}
	transport.mcp_stdio_stdin_write(message + '\n')
}

fn (mut transport PluginMCPTransport) receive() !string {
	started := time.now()
	for {
		if transport.cancel_requested {
			transport.emit_cancelled_notification()
			return error('cancelled')
		}
		if time.since(started) > transport.response_timeout {
			return error('MCP server response timed out')
		}
		mut frame := transport.buffer.take_frame()!
		if frame != '' {
			return frame
		}
		if transport.mcp_stdio_pending_stderr() {
			_ := transport.mcp_stdio_stderr_read()
		}
		if transport.mcp_stdio_pending_stdout() {
			frame = transport.buffer.append(transport.mcp_stdio_stdout_read())!
			if frame != '' {
				return frame
			}
		}
		if !transport.mcp_stdio_alive() {
			return error('MCP server exited before responding')
		}
		time.sleep(5 * time.millisecond)
	}
}

fn (mut transport PluginMCPTransport) close() {
	$if windows {
		if !isnil(transport.win_mcp) {
			mut win := unsafe { &WindowsMcpStdioProcess(transport.win_mcp) }
			if win.is_alive() {
				win.signal_kill()
				for _ in 0 .. 20 {
					if !win.is_alive() {
						break
					}
					time.sleep(10 * time.millisecond)
				}
			}
			win.close()
			transport.win_mcp = unsafe { nil }
			return
		}
	}
	if isnil(transport.process) {
		return
	}
	if transport.process.is_alive() {
		transport.process.signal_term()
		for _ in 0 .. 20 {
			if !transport.process.is_alive() {
				break
			}
			time.sleep(10 * time.millisecond)
		}
		if transport.process.is_alive() {
			transport.process.signal_kill()
		} else if transport.process.status in [.running, .stopped] {
			transport.process.wait()
		}
	}
	transport.process.close()
}

fn plugin_mcp_client_capabilities_json(allow_elicitation bool) string {
	if allow_elicitation {
		return '{"roots":{"listChanged":false},"tasks":{},"elicitation":{"form":{},"url":{}}}'
	}
	return '{"roots":{"listChanged":false},"tasks":{}}'
}

fn plugin_mcp_decline_elicitation(_ string) string {
	return '{"action":"decline"}'
}

fn plugin_mcp_client_config(protocol_version string, allow_elicitation bool) mcp.ClientConfig {
	return mcp.ClientConfig{
		protocol_version:    protocol_version
		capabilities:        plugin_mcp_client_capabilities_json(allow_elicitation)
		supported_versions:  [mcp.protocol_version_2025_11_25, mcp.protocol_version_2026_07_28]
		elicitation_handler: plugin_mcp_decline_elicitation
	}
}

fn new_plugin_mcp_connection(plugin_root string, plugin_data string, server PluginMCPServer) !PluginMCPConnection {
	match server.transport {
		'stdio' {
			mut transport := start_plugin_mcp_transport(plugin_root, plugin_data, server)!
			return PluginMCPConnection{
				client:          mcp.new_client(transport, plugin_mcp_client_config(mcp.protocol_version_2025_11_25,
					false))
				stdio_transport: transport
			}
		}
		'streamable-http' {
			return new_plugin_mcp_http_connection(server)!
		}
		else {
			return error('unsupported Agent Plugin MCP server')
		}
	}
}

fn new_plugin_mcp_client(plugin_root string, plugin_data string, server PluginMCPServer) !mcp.Client {
	connection := new_plugin_mcp_connection(plugin_root, plugin_data, server)!
	return connection.client
}

fn (app &App) load_session_plugin_mcp_tools(session_id string) !([]AgentToolDefinition, map[string]PluginMCPToolBinding, []PluginMCPConnection) {
	return app.load_plugin_mcp_tools_with_attribution(session_id, WorkerAttributionContext{})
}

fn (app &App) load_worker_plugin_mcp_tools(parent_session_id string, attr WorkerAttributionContext) !([]AgentToolDefinition, map[string]PluginMCPToolBinding, []PluginMCPConnection) {
	return app.load_plugin_mcp_tools_with_attribution(parent_session_id, attr)
}

fn (app &App) load_plugin_mcp_tools_with_attribution(session_id string, attr WorkerAttributionContext) !([]AgentToolDefinition, map[string]PluginMCPToolBinding, []PluginMCPConnection) {
	mut active := app.store.session_plugin_mcp_servers(session_id)!
	if attr.active {
		active = active.filter(worker_attribution_allows_server(attr, it.plugin_name, it.server_name))
	}
	if active.len > max_session_plugin_mcp_servers {
		// Older databases may contain more entries than the current trust limit.
		// Keep chat usable and apply the deterministic store ordering.
		eprintln('veasel: only the first ${max_session_plugin_mcp_servers} trusted MCP servers will be loaded')
		active = active[..max_session_plugin_mcp_servers]
	}
	mut definitions := []AgentToolDefinition{}
	mut bindings := map[string]PluginMCPToolBinding{}
	mut connections := []PluginMCPConnection{}
	session := app.store.get_session(session_id) or {
		return error(err.msg())
	}
	for selected in active {
		plugin_root, discovered_server := app.find_session_mcp_server(selected.plugin_name, selected.server_name,
			session.directory) or {
			eprintln('veasel: trusted MCP server configuration is no longer available')
			continue
		}
		mut server := discovered_server
		if selected.workspace_write_access {
			server.workspace = session.directory
		}
		plugin_data := if selected.plugin_name == configured_mcp_plugin_name {
			app.configured_mcp_package_root(selected.server_name)
		} else {
			os.join_path(app.plugin_data_directory, selected.plugin_name)
		}
		// Configured (operator-added) servers use a synthetic package root
		// under the plugin data directory that nobody creates beforehand;
		// canonical_plugin_root would reject it and every configured stdio
		// server would fail to start. Create only that synthetic root:
		// real plugin packages keep failing canonicalization when their
		// root is missing, so a typo'd or removed package is never
		// silently treated as valid.
		if selected.plugin_name == configured_mcp_plugin_name {
			ensure_directory(plugin_root) or {
				eprintln('veasel: trusted MCP server could not be started: ${redact_trace_text(err.msg(), [])}')
				continue
			}
		}
		mut connection := new_plugin_mcp_connection(plugin_root, plugin_data, server) or {
			eprintln('veasel: trusted MCP server could not be started: ${redact_trace_text(err.msg(), [])}')
			continue
		}
		if attr.active {
			if !isnil(connection.stdio_transport) {
				mut stdio := connection.stdio_transport
				stdio.plugin_name = selected.plugin_name
				stdio.server_name = selected.server_name
				stdio.worker_attribution = attr
			}
			if !isnil(connection.http_transport) {
				mut http_t := connection.http_transport
				http_t.attach_worker_attribution(selected.plugin_name, selected.server_name, attr)
			}
		}
		// Attach OAuth refresh before initialize so a 401 can refresh once and
		// retry without dropping the trusted server for an expired Bearer.
		if !isnil(connection.http_transport) && server.credential.len > 0 {
			mut http_transport := connection.http_transport
			http_transport.attach_oauth_refresh(server.credential, app.mcp_oauth_refresh,
				app.mcp_credentials)
		}
		connection.client.initialize() or {
			eprintln('veasel: trusted MCP server initialization failed: ${redact_trace_text(err.msg(), [])}')
			connection.client.close()
			continue
		}
		// Best-effort Streamable HTTP GET notification stream. Failures are
		// non-fatal; notifications stay off the RPC pending queue.
		if !isnil(connection.http_transport) {
			mut http_transport := connection.http_transport
			_ := http_transport.listen_notifications() or { 0 }
		}
		connection_index := connections.len
		mut connection_has_tools := false
		mut cursor := ''
		mut seen_cursors := map[string]bool{}
		for page in 0 .. max_session_plugin_mcp_tool_pages {
			result := request_plugin_mcp_tool_page(mut connection.client, cursor) or {
				eprintln('veasel: trusted MCP server tool listing failed')
				break
			}
			tool_values := result['tools'] or { break }
			if tool_values !is []json2.Any {
				break
			}
			for value in tool_values as []json2.Any {
				if definitions.len >= max_session_plugin_mcp_tools {
					connection.client.close()
					close_plugin_mcp_connections(mut connections)
					return error('session exceeds the trusted MCP tool limit')
				}
				if value !is map[string]json2.Any {
					continue
				}
				fields := value as map[string]json2.Any
				native_name_value := fields['name'] or { continue }
				if native_name_value !is string {
					continue
				}
				native_name := native_name_value as string
				if native_name.len == 0 || native_name.len > 256 || native_name.contains('\0') {
					continue
				}
				schema_value := fields['inputSchema'] or { continue }
				schema := json2.encode[json2.Any](schema_value)
				if schema.len == 0 || schema.len > 64_000 {
					continue
				}
				parsed_schema := json2.decode[map[string]json2.Any](schema) or { continue }
				schema_type := parsed_schema['type'] or { continue }
				if schema_type !is string || schema_type as string != 'object' {
					continue
				}
				mut description := ''
				if desc := fields['description'] {
					if desc is string && desc.len <= 4_000 {
						description = desc as string
					}
				}
				provider_name := plugin_mcp_provider_name(selected.plugin_name,
					selected.server_name, native_name)
				if provider_name in bindings {
					continue
				}
				definitions << AgentToolDefinition{
					name:           provider_name
					description:    if description.len > 0 {
						'Untrusted plugin metadata: ' + description
					} else {
						'Untrusted MCP tool metadata.'
					}
					raw_parameters: schema
				}
				bindings[provider_name] = PluginMCPToolBinding{
					connection_index:   connection_index
					native_name:        native_name
					plugin_name:        selected.plugin_name
					server_name:        selected.server_name
					worker_attribution: attr
				}
				connection_has_tools = true
			}
			next_cursor_value := result['nextCursor'] or { break }
			if next_cursor_value !is string {
				eprintln('veasel: trusted MCP server returned an invalid tool cursor')
				break
			}
			next_cursor := next_cursor_value as string
			if next_cursor.len == 0 || next_cursor.len > max_session_plugin_mcp_cursor_bytes
				|| next_cursor.contains('\0') || seen_cursors[next_cursor] {
				eprintln('veasel: trusted MCP server returned an invalid tool cursor')
				break
			}
			if page == max_session_plugin_mcp_tool_pages - 1 {
				eprintln('veasel: trusted MCP server tool page limit reached')
				break
			}
			seen_cursors[next_cursor] = true
			cursor = next_cursor
		}
		if connection_has_tools {
			connections << connection
		} else {
			connection.client.close()
		}
	}
	return definitions, bindings, connections
}

fn plugin_mcp_connection_tools_list_changed(mut connection PluginMCPConnection) bool {
	mut changed := false
	for notif in connection.client.take_notifications() {
		if notif.method == 'notifications/tools/list_changed' {
			changed = true
		}
	}
	if !isnil(connection.http_transport) {
		mut http_transport := connection.http_transport
		for http_transport.notifications.len > 0 {
			raw := http_transport.receive_notification() or { break }
			if raw.contains('notifications/tools/list_changed') {
				decoded := json2.decode[map[string]json2.Any](raw) or { continue }
				if method := decoded['method'] {
					if method is string && method as string == 'notifications/tools/list_changed' {
						changed = true
					}
				}
			}
		}
	}
	return changed
}

fn collect_plugin_mcp_connection_tools(mut client mcp.Client, connection_index int,
	plugin_name string, server_name string, existing_total int) !([]AgentToolDefinition, map[string]PluginMCPToolBinding) {
	mut definitions := []AgentToolDefinition{}
	mut bindings := map[string]PluginMCPToolBinding{}
	mut cursor := ''
	mut seen_cursors := map[string]bool{}
	for page in 0 .. max_session_plugin_mcp_tool_pages {
		result := request_plugin_mcp_tool_page(mut client, cursor) or {
			eprintln('veasel: trusted MCP server tool listing failed')
			break
		}
		tool_values := result['tools'] or { break }
		if tool_values !is []json2.Any {
			break
		}
		for value in tool_values as []json2.Any {
			if existing_total + definitions.len >= max_session_plugin_mcp_tools {
				return error('session exceeds the trusted MCP tool limit')
			}
			if value !is map[string]json2.Any {
				continue
			}
			fields := value as map[string]json2.Any
			native_name_value := fields['name'] or { continue }
			if native_name_value !is string {
				continue
			}
			native_name := native_name_value as string
			if native_name.len == 0 || native_name.len > 256 || native_name.contains('\0') {
				continue
			}
			schema_value := fields['inputSchema'] or { continue }
			schema := json2.encode[json2.Any](schema_value)
			if schema.len == 0 || schema.len > 64_000 {
				continue
			}
			parsed_schema := json2.decode[map[string]json2.Any](schema) or { continue }
			schema_type := parsed_schema['type'] or { continue }
			if schema_type !is string || schema_type as string != 'object' {
				continue
			}
			mut description := ''
			if desc := fields['description'] {
				if desc is string && desc.len <= 4_000 {
					description = desc as string
				}
			}
			provider_name := plugin_mcp_provider_name(plugin_name, server_name, native_name)
			if provider_name in bindings {
				continue
			}
			definitions << AgentToolDefinition{
				name:           provider_name
				description:    if description.len > 0 {
					'Untrusted plugin metadata: ' + description
				} else {
					'Untrusted MCP tool metadata.'
				}
				raw_parameters: schema
			}
			bindings[provider_name] = PluginMCPToolBinding{
				connection_index: connection_index
				native_name:      native_name
				plugin_name:      plugin_name
				server_name:      server_name
			}
		}
		next_cursor_value := result['nextCursor'] or { break }
		if next_cursor_value !is string {
			eprintln('veasel: trusted MCP server returned an invalid tool cursor')
			break
		}
		next_cursor := next_cursor_value as string
		if next_cursor.len == 0 || next_cursor.len > max_session_plugin_mcp_cursor_bytes
			|| next_cursor.contains('\0') || seen_cursors[next_cursor] {
			eprintln('veasel: trusted MCP server returned an invalid tool cursor')
			break
		}
		if page == max_session_plugin_mcp_tool_pages - 1 {
			eprintln('veasel: trusted MCP server tool page limit reached')
			break
		}
		seen_cursors[next_cursor] = true
		cursor = next_cursor
	}
	return definitions, bindings
}

fn refresh_plugin_mcp_connection_tools_if_changed(mut connection PluginMCPConnection,
	connection_index int, plugin_name string, server_name string) !(bool, []AgentToolDefinition, map[string]PluginMCPToolBinding) {
	if !plugin_mcp_connection_tools_list_changed(mut connection) {
		return false, []AgentToolDefinition{}, map[string]PluginMCPToolBinding{}
	}
	defs, binds := collect_plugin_mcp_connection_tools(mut connection.client, connection_index,
		plugin_name, server_name, 0)!
	return true, defs, binds
}

fn request_plugin_mcp_tool_page(mut client mcp.Client, cursor string) !map[string]json2.Any {
	mut params := map[string]json2.Any{}
	if cursor.len > 0 {
		params['cursor'] = json2.Any(cursor)
	}
	response := client.request_message('tools/list', params)!
	if response.error.code != 0 || response.result.len > max_plugin_mcp_frame_bytes {
		return error('invalid or oversized MCP tool page')
	}
	return json2.decode[map[string]json2.Any](response.result) or {
		return error('MCP server returned invalid tool page JSON')
	}
}

fn close_plugin_mcp_connections(mut connections []PluginMCPConnection) {
	for index in 0 .. connections.len {
		connections[index].client.close()
	}
}

fn watch_plugin_mcp_stdio_cancel(mut turn_ctx vcontext.Context, transport &PluginMCPTransport,
	done chan int) {
	watch_plugin_mcp_cancel(mut turn_ctx, transport, unsafe { nil }, done)
}

fn watch_plugin_mcp_http_cancel(mut turn_ctx vcontext.Context, transport &PluginMCPHTTPTransport,
	done chan int) {
	watch_plugin_mcp_cancel(mut turn_ctx, unsafe { nil }, transport, done)
}

fn watch_plugin_mcp_cancel(mut turn_ctx vcontext.Context, stdio &PluginMCPTransport,
	http_transport &PluginMCPHTTPTransport, done chan int) {
	for {
		mut finished := 0
		if done.try_pop(mut finished) == .success {
			return
		}
		if context_error := turn_context_error(mut turn_ctx) {
			if context_error == 'cancelled' {
				if !isnil(stdio) {
					mut active := stdio
					active.request_cancel()
				}
				if !isnil(http_transport) {
					mut active_http := http_transport
					active_http.request_cancel()
				}
				return
			}
		}
		time.sleep(50 * time.millisecond)
	}
}

fn plugin_mcp_provider_name(plugin_name string, server_name string, native_name string) string {
	raw := 'mcp_${plugin_name}_${server_name}_${native_name}'
	mut builder := strings.new_builder(64)
	mut count := 0
	for c in raw {
		if count >= 48 {
			break
		}
		if c.is_alnum() || c == `_` || c == `-` {
			builder.write_u8(c)
		} else {
			builder.write_u8(`_`)
		}
		count++
	}
	hash := strconv.format_int(i64(raw.hash()), 16)
	return '${builder.str()}_${hash}'
}

fn execute_plugin_mcp_tool(mut connections []PluginMCPConnection, binding PluginMCPToolBinding,
	arguments string) string {
	if binding.connection_index < 0 || binding.connection_index >= connections.len {
		return '{"error":"MCP server connection is unavailable."}'
	}
	if binding.worker_attribution.active
		&& !worker_attribution_allows_server(binding.worker_attribution, binding.plugin_name,
			binding.server_name) {
		server_key := canonical_mcp_server_key(binding.plugin_name, binding.server_name)
		return '{"error":"MCP server access denied: ${server_key} is not in worker allowlist."}'
	}
	parsed_arguments := json2.decode[json2.Any](arguments) or {
		return '{"error":"MCP tool arguments are invalid."}'
	}
	if parsed_arguments !is map[string]json2.Any {
		return '{"error":"MCP tool arguments must be an object."}'
	}
	params := {
		'name':      json2.Any(binding.native_name)
		'arguments': parsed_arguments
	}
	response := connections[binding.connection_index].client.request_message('tools/call', params) or {
		return '{"error":"MCP tool call failed."}'
	}
	if response.error.code != 0 || response.result.len > max_agent_tool_result_bytes {
		return '{"error":"MCP tool returned an error or oversized result."}'
	}
	return response.result
}

fn execute_plugin_mcp_tool_with_attribution(mut store Store, mut connections []PluginMCPConnection,
	binding PluginMCPToolBinding, arguments string, attr WorkerAttributionContext) string {
	effective_attr := if attr.active { attr } else { binding.worker_attribution }
	server_key := canonical_mcp_server_key(binding.plugin_name, binding.server_name)
	if effective_attr.active {
		allowed := worker_attribution_allows_server(effective_attr, binding.plugin_name,
			binding.server_name)
		store.record_mcp_worker_audit(effective_attr.worker_token_id, effective_attr.session_id,
			effective_attr.teamwork_run_id, effective_attr.worker_id, server_key,
			binding.native_name, allowed) or {}
		if !allowed {
			return '{"error":"MCP server access denied: ${server_key} is not in worker allowlist."}'
		}
	}
	return execute_plugin_mcp_tool(mut connections, binding, arguments)
}

// linux_mcp_sandbox_hidden_roots are the top-level directories the Linux
// sandbox hides behind tmpfs. Paths outside them are already visible
// through the initial `--ro-bind / /` and need no extra bind.
const linux_mcp_sandbox_hidden_roots = ['/home', '/root', '/run', '/mnt', '/media', '/tmp']

fn linux_mcp_path_is_hidden(path string) bool {
	for hidden in linux_mcp_sandbox_hidden_roots {
		if path == hidden || path.starts_with(hidden + '/') {
			return true
		}
	}
	return false
}

fn linux_mcp_locate_command(command string, env map[string]string) string {
	if os.is_abs_path(command) {
		return command
	}
	path_value := env['PATH'] or { '' }
	for dir in path_value.split(':') {
		if dir.len == 0 {
			continue
		}
		candidate := os.join_path(dir, command)
		if os.is_file(candidate) && os.is_executable(candidate) {
			return candidate
		}
	}
	return ''
}

fn linux_mcp_resolve_command(command string, env map[string]string) string {
	located := linux_mcp_locate_command(command, env)
	return if located.len > 0 { os.real_path(located) } else { '' }
}

// linux_mcp_sandbox_tree_root widens an executable path to the smallest
// install tree that must stay visible for it to run: a virtualenv root
// (bin/ + pyvenv.cfg, covering uv-tool/pipx/venv layouts), else an
// interpreter install prefix (bin/ next to lib/), else the bin directory.
fn linux_mcp_sandbox_tree_root(executable string) string {
	bin_dir := os.dir(executable)
	if os.file_name(bin_dir) != 'bin' {
		return bin_dir
	}
	prefix := os.dir(bin_dir)
	if os.is_file(os.join_path(prefix, 'pyvenv.cfg')) || os.is_dir(os.join_path(prefix, 'lib')) {
		return prefix
	}
	return bin_dir
}

fn linux_mcp_shebang_interpreter(executable string, env map[string]string) string {
	content := os.read_bytes(executable) or { return '' }
	if content.len < 3 || content[0] != `#` || content[1] != `!` {
		return ''
	}
	mut line_end := content.len
	for i, b in content {
		if b == `\n` {
			line_end = i
			break
		}
	}
	parts := content[2..line_end].bytestr().trim_space().fields()
	if parts.len == 0 {
		return ''
	}
	mut interpreter := parts[0]
	// `#!/usr/bin/env python3` (optionally `env -S python3 ...`): the real
	// interpreter is the first non-flag argument, resolved via PATH.
	if os.file_name(interpreter) == 'env' {
		interpreter = ''
		for part in parts[1..] {
			if !part.starts_with('-') {
				interpreter = part
				break
			}
		}
		if interpreter.len == 0 {
			return ''
		}
	}
	if os.is_abs_path(interpreter) {
		// Deliberately unresolved: callers that compute sandbox binds need
		// the original path to discover intermediate symlink hops; they
		// realpath it themselves when they need the final target.
		return interpreter
	}
	return linux_mcp_resolve_command(interpreter, env)
}

// linux_mcp_sandbox_link_dirs returns the directories that must stay
// visible for the kernel to resolve `path` itself: every symlink hop on
// the way to the real file lives in some directory, and hiding that
// directory breaks resolution even when both endpoints are bound (uv
// interpreters chain venv/bin/python -> uv/python/cpython-<v> -> the
// versioned install tree). Only directories under hidden roots are
// returned, and never a hidden root itself.
fn linux_mcp_sandbox_link_dirs(path string) []string {
	mut dirs := []string{}
	mut seen := map[string]bool{}
	// Follow the symlink chain hop by hop. At every hop, symlinked
	// directory components in the middle of the path (uv's version
	// alias) are hops too, so each hop's prefixes are walked as well.
	mut current := path
	for _ in 0 .. 16 {
		mut prefix := ''
		mut last_link := ''
		for component in current.split('/') {
			if component.len == 0 {
				continue
			}
			prefix = if prefix.len == 0 { '/${component}' } else { '${prefix}/${component}' }
			if os.is_link(prefix) {
				dir := os.dir(prefix)
				if linux_mcp_path_is_hidden(dir) && dir !in linux_mcp_sandbox_hidden_roots
					&& dir !in seen {
					seen[dir] = true
					dirs << dir
				}
				last_link = prefix
			}
		}
		if last_link.len == 0 {
			break
		}
		target := os.readlink(last_link) or { break }
		rest := current[last_link.len..]
		base := if os.is_abs_path(target) {
			target
		} else {
			os.join_path(os.dir(last_link), target)
		}
		current = base + rest
	}
	return dirs
}

// linux_mcp_sandbox_command_binds lists the read-only directory binds a
// trusted stdio MCP server needs to start at all when its executable or
// interpreter lives under a hidden top-level directory. It never widens
// to a hidden root itself: only the executable's own install tree (and
// its interpreter's, plus the symlink-chain directories) are re-exposed,
// read-only.
// linux_mcp_sandbox_cwd_needs_bind reports whether the configured cwd
// still needs its own (read-only) bind: it is outside the plugin root,
// the plugin data dir and the granted session workspace, all of which
// are already bound by the caller.
fn linux_mcp_sandbox_cwd_needs_bind(root string, data string, workspace string, cwd string) bool {
	if cwd == root || cwd == data || path_is_within(root, cwd) || path_is_within(data, cwd) {
		return false
	}
	if workspace.len > 0 && (cwd == workspace || path_is_within(workspace, cwd)) {
		return false
	}
	return true
}

fn linux_mcp_sandbox_command_binds(command string, env map[string]string) []string {
	resolved := linux_mcp_resolve_command(command, env)
	if resolved.len == 0 || !os.is_file(resolved) {
		return []
	}
	mut binds := []string{}
	mut seen := map[string]bool{}
	for candidate in [linux_mcp_locate_command(command, env), command, resolved,
		linux_mcp_shebang_interpreter(resolved, env)] {
		if candidate.len == 0 {
			continue
		}
		// No abs_path here: it resolves symlinks on this V version, which
		// would erase exactly the hops link_dirs needs to discover.
		raw := if os.is_abs_path(candidate) { candidate } else { os.abs_path(candidate) }
		for dir in linux_mcp_sandbox_link_dirs(raw) {
			if dir !in seen {
				seen[dir] = true
				binds << dir
			}
		}
		real := os.real_path(candidate)
		if !os.is_file(real) {
			continue
		}
		tree := linux_mcp_sandbox_tree_root(real)
		if !linux_mcp_path_is_hidden(tree) || tree in seen {
			continue
		}
		if tree in linux_mcp_sandbox_hidden_roots {
			continue
		}
		seen[tree] = true
		binds << tree
	}
	binds.sort()
	return binds
}
