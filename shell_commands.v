module main

import context as vcontext
import encoding.utf8
import json2
import os
import sync
import time

const max_shell_command_bytes = 8_192
const max_shell_command_timeout_seconds = 300
const max_shell_command_output_bytes = 65_536
const max_pending_shell_commands = 20
const shell_output_limited_marker = '\n[Output limit reached; remaining output was discarded]'

@[heap]
struct ShellCommandRegistry {
mut:
	mutex   &sync.Mutex
	workers &sync.WaitGroup
	closing bool
}

fn (app &App) begin_shell_operation() bool {
	mut registry := app.shell_operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	if registry.closing {
		registry_lock.unlock()
		return false
	}
	mut workers := registry.workers
	workers.add(1)
	registry_lock.unlock()
	return true
}

fn (app &App) finish_shell_operation() {
	mut registry := app.shell_operation_registry
	mut workers := registry.workers
	workers.add(-1)
}

fn (app &App) close_shell_operations() {
	mut registry := app.shell_operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	registry.closing = true
	registry_lock.unlock()
}

fn (app &App) wait_for_shell_operations() {
	mut registry := app.shell_operation_registry
	mut workers := registry.workers
	workers.wait()
}

// ReviewSandboxPreview is computed at response time so reviewers see whether
// approval will wrap the process. It is not persisted.
// network is deny|allow when wrapping shell, shared when wrapping MCP stdio,
// and host when the process inherits the unsandboxed host network.
pub struct ReviewSandboxPreview {
pub:
	mode      string
	will_wrap bool
	backend   string
	network   string
	// unsandboxed is true only when the operator set the explicit
	// VEASEL_SHELL_ALLOW_UNSANDBOXED opt-in and approval will run with no OS sandbox.
	unsandboxed bool
}

pub struct ShellCommandSummary {
pub:
	id              string
	command         string
	cwd             string
	timeout_seconds int
	status          string
	exit_code       int
	output          string
	created_at      string
	updated_at      string
	sandbox         ReviewSandboxPreview
}

struct ShellCommandDraft {
	command         string
	cwd             string
	timeout_seconds int
}

struct ShellCommandResult {
	status    string
	exit_code int
	output    string
}

struct AgentShellCommandResult {
	id      string
	command string
	cwd     string
	note    string
}

fn prepare_shell_command(root string, command string, cwd string, timeout_seconds int) !ShellCommandDraft {
	if command.trim_space().len == 0 || command.len > max_shell_command_bytes || command.contains('\x00') {
		return error('command must contain 1 to ${max_shell_command_bytes} bytes and no NUL bytes')
	}
	if shell_text_has_unsafe_controls(command) {
		return error('command contains control or bidirectional formatting characters that cannot be safely reviewed')
	}
	if timeout_seconds < 1 || timeout_seconds > max_shell_command_timeout_seconds {
		return error('timeout must be from 1 to ${max_shell_command_timeout_seconds} seconds')
	}
	canonical_root := canonical_workspace_root(root)!
	relative_cwd := if cwd.trim_space().len == 0 { '.' } else { cwd }
	if relative_cwd.len > 4_096 || os.is_abs_path(relative_cwd) || relative_cwd.contains('\x00') {
		return error('working directory must be relative to the workspace')
	}
	if shell_text_has_unsafe_controls(relative_cwd) {
		return error('working directory contains unsafe control characters')
	}
	for segment in relative_cwd.replace('\\', '/').split('/') {
		if segment == '..' { return error('working directory must stay inside the workspace') }
	}
	directory := os.real_path(os.join_path(canonical_root, relative_cwd))
	if !path_is_within(canonical_root, directory) || !os.is_dir(directory) {
		return error('working directory must be an existing directory inside the workspace')
	}
	mut stored_cwd := '.'
	if directory != canonical_root {
		relative_path := os.path_rel(canonical_root, directory) or {
			return error('working directory is invalid')
		}
		stored_cwd = relative_path.replace('\\', '/')
	}
	return ShellCommandDraft{ command: command, cwd: stored_cwd, timeout_seconds: timeout_seconds }
}

fn shell_text_has_unsafe_controls(value string) bool {
	for character in value.runes() {
		if utf8.is_control(character) || character in [0x00ad, 0x034f, 0x061c, 0x180e, 0x200b,
			0x200c, 0x200d, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e,
			0x2060, 0x2066, 0x2067, 0x2068, 0x2069, 0xfeff] {
			return true
		}
	}
	return false
}

const shell_sandbox_mode_env = 'VEASEL_SHELL_SANDBOX'
const shell_sandbox_network_env = 'VEASEL_SHELL_SANDBOX_NETWORK'
// shell_sandbox_opt_in_env is the only way to let approved shell commands run
// with no OS sandbox. The value must be the exact acknowledgement token below.
const shell_sandbox_opt_in_env = 'VEASEL_SHELL_ALLOW_UNSANDBOXED'
const shell_unsandboxed_opt_in_token = 'i-accept-unsandboxed-shell-execution'

enum ApprovedShellSandboxPlan {
	wrap
	refuse
	unsandboxed
}

// approved_shell_sandbox_plan decides how an approved shell command may run.
// `auto` and `off` never silently fall back: running without an OS sandbox
// requires the explicit opt-in. `require` ignores the opt-in.
fn approved_shell_sandbox_plan(mode ApprovedShellSandboxMode, backend_available bool, opt_in bool) ApprovedShellSandboxPlan {
	if mode == .require {
		return if backend_available { .wrap } else { .refuse }
	}
	if mode == .auto && backend_available {
		return .wrap
	}
	return if opt_in { .unsandboxed } else { .refuse }
}

fn shell_unsandboxed_opt_in_from(value string) bool {
	return value.trim_space() == shell_unsandboxed_opt_in_token
}

fn shell_unsandboxed_opt_in() bool {
	return shell_unsandboxed_opt_in_from(os.getenv(shell_sandbox_opt_in_env))
}

// shell_unsandboxed_capability is true when approved shell commands can run
// with no OS sandbox because of the explicit opt-in (never the default).
fn shell_unsandboxed_capability() bool {
	if !shell_unsandboxed_opt_in() {
		return false
	}
	return approved_shell_sandbox_plan(approved_shell_sandbox_mode(), approved_shell_backend_available(),
		true) == .unsandboxed
}

fn approved_shell_backend_available() bool {
	$if linux {
		return bubblewrap_available()
	} $else $if macos {
		return seatbelt_available()
	} $else $if windows {
		return windows_appcontainer_sandbox_available()
	} $else {
		return false
	}
}

fn shell_sandbox_install_hint(os_name string) string {
	return match os_name {
		'linux' { 'install bubblewrap (bwrap) and make it available on PATH' }
		'macos' { 'make /usr/bin/sandbox-exec (Seatbelt) available' }
		'windows' { 'enable Windows AppContainer + Job Object sandbox support' }
		else { 'this platform has no Veasel sandbox backend' }
	}
}

fn approved_shell_sandbox_refusal(os_name string) string {
	return 'Approved shell execution refused: an OS sandbox is required but not available (${shell_sandbox_install_hint(os_name)}). Refused; no process was started. To knowingly run without isolation set ${shell_sandbox_opt_in_env}=${shell_unsandboxed_opt_in_token} together with VEASEL_SHELL_SANDBOX=auto or off.'
}

// ApprovedShellSandboxMode selects defense-in-depth OS sandboxing for reviewed
// commands (Bubblewrap on Linux, Seatbelt on macOS, AppContainer+Job on Windows).
// Autonomous execution is always fail-closed on the platform backend when present.
enum ApprovedShellSandboxMode {
	auto
	off
	require
}

struct LinuxShellSandboxOptions {
	purpose            string
	fail_closed        bool
	filter_environment bool
	allow_network      bool
	// writable_root narrows the writable bind for delegated work. Empty keeps
	// the reviewed workspace-root behavior used by ordinary shell approvals.
	writable_root string
	// extra_bind_roots binds authorized sibling/target directories for a
	// Universal Project (e.g. managed symlinks under $VEASEL_DATA_DIR/workspaces/<id>).
	// Ignored for delegated child sessions (writable_root != '').
	extra_bind_roots []string
	// limit_resources applies the delegated-child resource limits (process
	// count, open files, per-file size, no core dumps) even without a narrowed
	// writable_root. Delegated scopes always apply them.
	limit_resources bool
}

// Aggregate limits for delegated child commands. RLIMIT_NPROC inside the
// user+pid namespace created by Bubblewrap counts only sandbox processes.
const child_shell_max_processes = 256
const child_shell_max_open_files = 1024
// Per-file size cap in bytes, applied by prlimit (shell-dialect independent).
const child_shell_max_file_bytes = i64(1024) * 1024 * 1024
const max_child_worktree_bytes = i64(1024) * 1024 * 1024

// child_shell_prlimit_args returns the prlimit argv prefix that applies the
// delegated-child rlimits before exec, or an error when prlimit is missing so
// callers fail closed instead of running unlimited.
fn child_shell_prlimit_args() ![]string {
	prlimit := os.find_abs_path_of_executable('prlimit') or {
		return error('install util-linux (prlimit) to run delegated child commands; limits are required')
	}
	return [prlimit, '--nproc=${child_shell_max_processes}', '--nofile=${child_shell_max_open_files}',
		'--fsize=${child_shell_max_file_bytes}', '--core=0', '--']
}

// workspace_tree_exceeds reports whether the regular files under root add up to
// more than limit bytes. Symlinks are never followed; the walk is bounded by
// stopping as soon as the limit is crossed.
fn workspace_tree_exceeds(root string, limit i64) bool {
	mut total := i64(0)
	mut pending := [root]
	for pending.len > 0 {
		dir := pending.pop()
		entries := os.ls(dir) or { continue }
		for entry in entries {
			path := os.join_path(dir, entry)
			info := os.lstat(path) or { continue }
			if info.mode & 0o170000 == 0o040000 {
				pending << path
			} else if info.mode & 0o170000 == 0o100000 {
				total += i64(info.size)
				if total > limit {
					return true
				}
			}
		}
	}
	return false
}

struct MacosShellSandboxOptions {
	purpose            string
	fail_closed        bool
	filter_environment bool
	allow_network      bool
}

const macos_seatbelt_executable = '/usr/bin/sandbox-exec'

fn approved_shell_sandbox_mode_from(value string) ApprovedShellSandboxMode {
	match value.trim_space().to_lower() {
		'auto' {
			return .auto
		}
		'off', '0', 'false', 'none', 'disable', 'disabled' {
			return .off
		}
		'require', 'required', 'must', 'strict' {
			return .require
		}
		else {
			// Empty and invalid values must not silently enable an unsandboxed
			// fallback. Operators can explicitly choose auto or off.
			return .require
		}
	}
}

fn approved_shell_sandbox_mode() ApprovedShellSandboxMode {
	return approved_shell_sandbox_mode_from(os.getenv(shell_sandbox_mode_env))
}

fn approved_shell_sandbox_mode_label(mode ApprovedShellSandboxMode) string {
	return match mode {
		.off { 'off' }
		.auto { 'auto' }
		.require { 'require' }
	}
}

fn shell_review_sandbox_preview() ReviewSandboxPreview {
	mode := approved_shell_sandbox_mode()
	mut backend := 'none'
	mut will_wrap := false
	if shell_sandbox_bubblewrap_capability() {
		backend = 'bubblewrap'
		will_wrap = true
	} else if shell_sandbox_seatbelt_capability() {
		backend = 'seatbelt'
		will_wrap = true
	} else if shell_sandbox_windows_capability() {
		backend = 'windows'
		will_wrap = true
	}
	plan := approved_shell_sandbox_plan(mode, approved_shell_backend_available(), shell_unsandboxed_opt_in())
	unsandboxed := plan == .unsandboxed
	mut network := 'none'
	if will_wrap && plan == .wrap {
		network = if approved_shell_sandbox_network_allowed() { 'allow' } else { 'deny' }
	} else if unsandboxed {
		network = 'host'
	}
	return ReviewSandboxPreview{
		mode:        approved_shell_sandbox_mode_label(mode)
		will_wrap:   will_wrap && plan == .wrap
		backend:     backend
		network:     network
		unsandboxed: unsandboxed
	}
}

fn approved_shell_sandbox_network_allowed_from(value string) bool {
	return value.trim_space().to_lower() in ['allow', '1', 'true', 'yes', 'on']
}

fn approved_shell_sandbox_network_allowed() bool {
	if env_val := runtime_env_nonempty(shell_sandbox_network_env) {
		return approved_shell_sandbox_network_allowed_from(env_val)
	}
	has_live, live := live_runtime_settings_snapshot()
	if has_live {
		return live.shell_sandbox_network == 'allow'
	}
	return approved_shell_sandbox_network_allowed_from(os.getenv(shell_sandbox_network_env))
}

fn bubblewrap_executable_path() !string {
	return os.find_abs_path_of_executable('bwrap')
}

fn bubblewrap_available() bool {
	$if linux {
		bubblewrap_executable_path() or { return false }
		return true
	} $else {
		return false
	}
}

// linux_sandbox_shell_executable_path resolves a shell path that is visible
// inside the read-only root mounted by Bubblewrap. Some Linux containers do
// not provide /bin (or /bin/sh) even though the standard /usr/bin/sh path is
// available. Keep this allowlist limited to the conventional POSIX sh paths;
// do not resolve through PATH, which could select a workspace-controlled tool.
fn linux_sandbox_shell_executable_path() !string {
	return linux_sandbox_shell_executable_path_from(['/bin/sh', '/usr/bin/sh'])
}

fn linux_sandbox_shell_executable_path_from(candidates []string) !string {
	for candidate in candidates {
		if os.is_executable(candidate) {
			return candidate
		}
	}
	return error('no executable POSIX shell found at /bin/sh or /usr/bin/sh')
}

// shell_sandbox_bubblewrap_capability is true only when Linux Bubblewrap will
// actually wrap approved shell commands for the current process configuration.
fn shell_sandbox_bubblewrap_capability() bool {
	$if linux {
		if approved_shell_sandbox_mode() == .off {
			return false
		}
		return bubblewrap_available()
	} $else {
		return false
	}
}

fn seatbelt_available() bool {
	$if macos {
		return os.is_file(macos_seatbelt_executable) && os.is_executable(macos_seatbelt_executable)
	} $else {
		return false
	}
}

// shell_sandbox_seatbelt_capability is true only when macOS Seatbelt will
// actually wrap approved shell commands for the current process configuration.
fn shell_sandbox_seatbelt_capability() bool {
	$if macos {
		if approved_shell_sandbox_mode() == .off {
			return false
		}
		return seatbelt_available()
	} $else {
		return false
	}
}

// windows_appcontainer_sandbox_available is true when AppContainer profile +
// Job Object limits can be created. Non-Windows builds always return false.
fn windows_appcontainer_sandbox_available() bool {
	$if windows {
		return windows_appcontainer_backend_available()
	} $else {
		return false
	}
}

// shell_sandbox_windows_capability is true only when Windows AppContainer +
// Job Object sandboxing will actually wrap approved shell commands.
fn shell_sandbox_windows_capability() bool {
	$if windows {
		if approved_shell_sandbox_mode() == .off {
			return false
		}
		return windows_appcontainer_sandbox_available()
	} $else {
		return false
	}
}

fn run_approved_shell_command(root string, command ShellCommandSummary) ShellCommandResult {
	return run_approved_shell_command_with_policy(root, command, false)
}

fn run_approved_shell_command_with_policy(root string, command ShellCommandSummary,
	sanitize_environment bool) ShellCommandResult {
	mut background := vcontext.background()
	return run_approved_shell_command_with_context(mut background, root, command,
		sanitize_environment)
}

// Turn-scoped variant: cancelling the turn (or hitting its deadline) kills
// the running command's process group instead of letting it finish after
// the operation already reported itself cancelled.
fn run_approved_shell_command_with_context(mut turn_ctx vcontext.Context, root string,
	command ShellCommandSummary, sanitize_environment bool) ShellCommandResult {
	return run_approved_shell_command_with_context_and_roots(mut turn_ctx, root, command,
		sanitize_environment, []string{})
}

fn run_approved_shell_command_with_context_and_roots(mut turn_ctx vcontext.Context, root string,
	command ShellCommandSummary, sanitize_environment bool, extra_bind_roots []string) ShellCommandResult {
	if _ := turn_context_error(mut turn_ctx) {
		return ShellCommandResult{
			status:    'cancelled'
			exit_code: -1
			output:    'Cancelled before the command started; no process was started.'
		}
	}
	// Sessions store a real_path workspace root. If that path is later replaced
	// by a symlink (or otherwise re-bound), refuse before starting a process.
	// Non-canonical reviewer inputs still resolve through real_path below so
	// macOS /var vs /private/var equivalents keep working.
	if os.is_link(root) {
		return ShellCommandResult{
			status:    'failed'
			exit_code: -1
			output:    'The reviewed workspace root now resolves to a different path; no process was started.'
		}
	}
	expected_root := os.real_path(root)
	canonical_root := canonical_workspace_root(root) or {
		return ShellCommandResult{
			status:    'failed'
			exit_code: -1
			output:    'The reviewed workspace root is no longer safe or available; no process was started.'
		}
	}
	if canonical_root != expected_root {
		return ShellCommandResult{
			status:    'failed'
			exit_code: -1
			output:    'The reviewed workspace root now resolves to a different path; no process was started.'
		}
	}
	verified := prepare_shell_command(canonical_root, command.command, command.cwd, command.timeout_seconds) or {
		return ShellCommandResult{
			status:    'failed'
			exit_code: -1
			output:    'The reviewed working directory is no longer safe or available; no process was started.'
		}
	}
	if verified.cwd != command.cwd {
		return ShellCommandResult{
			status:    'failed'
			exit_code: -1
			output:    'The reviewed working directory now resolves to a different path; no process was started.'
		}
	}
	if sanitize_environment {
		$if linux {
			return run_linux_sandboxed_shell_command(mut turn_ctx, canonical_root, verified.cwd, command,
				LinuxShellSandboxOptions{
					purpose:            'Autonomous shell execution'
					fail_closed:        true
					filter_environment: true
					allow_network:      false
					extra_bind_roots:   extra_bind_roots
				})
		} $else $if macos {
			return run_macos_sandboxed_shell_command(mut turn_ctx, canonical_root, verified.cwd, command,
				MacosShellSandboxOptions{
					purpose:            'Autonomous shell execution'
					fail_closed:        true
					filter_environment: true
					allow_network:      false
				})
		} $else $if windows {
			return run_windows_sandboxed_shell_command(mut turn_ctx, canonical_root, verified.cwd, command,
				WindowsShellSandboxOptions{
					purpose:       'Autonomous shell execution'
					fail_closed:   true
					allow_network: false
				})
		} $else {
			return ShellCommandResult{
				status:    'failed'
				exit_code: -1
				output:    'Autonomous shell execution is unavailable on this platform because Veasel cannot enforce its required operating-system sandbox.'
			}
		}
	}
	mode := approved_shell_sandbox_mode()
	plan := approved_shell_sandbox_plan(mode, approved_shell_backend_available(), shell_unsandboxed_opt_in())
	if plan == .refuse {
		$if linux {
			return ShellCommandResult{ status: 'failed', exit_code: -1, output: approved_shell_sandbox_refusal('linux') }
		} $else $if macos {
			return ShellCommandResult{ status: 'failed', exit_code: -1, output: approved_shell_sandbox_refusal('macos') }
		} $else $if windows {
			return ShellCommandResult{ status: 'failed', exit_code: -1, output: approved_shell_sandbox_refusal('windows') }
		} $else {
			return ShellCommandResult{ status: 'failed', exit_code: -1, output: approved_shell_sandbox_refusal('other') }
		}
	}
	if plan == .wrap {
		$if linux {
			return run_linux_sandboxed_shell_command(mut turn_ctx, canonical_root, verified.cwd, command,
				LinuxShellSandboxOptions{
					purpose:            'Approved shell execution'
					fail_closed:        true
					filter_environment: false
					allow_network:      approved_shell_sandbox_network_allowed()
					extra_bind_roots:   extra_bind_roots
				})
		} $else $if macos {
			return run_macos_sandboxed_shell_command(mut turn_ctx, canonical_root, verified.cwd, command,
				MacosShellSandboxOptions{
					purpose:            'Approved shell execution'
					fail_closed:        true
					filter_environment: false
					allow_network:      approved_shell_sandbox_network_allowed()
				})
		} $else $if windows {
			return run_windows_sandboxed_shell_command(mut turn_ctx, canonical_root, verified.cwd, command,
				WindowsShellSandboxOptions{
					purpose:       'Approved shell execution'
					fail_closed:   true
					allow_network: approved_shell_sandbox_network_allowed()
				})
		}
	}
	// plan == .unsandboxed: only reachable with the explicit
	// VEASEL_SHELL_ALLOW_UNSANDBOXED opt-in.
	$if windows {
		shell := os.getenv('COMSPEC')
		if shell.len == 0 {
			return ShellCommandResult{ status: 'failed', exit_code: -1, output: 'COMSPEC is not configured' }
		}
		mut process := os.new_process(shell)
		process.set_args(['/D', '/S', '/C', command.command])
		if sanitize_environment {
			process.set_environment(autonomous_shell_environment())
		} else {
			process.set_environment(approved_shell_environment())
		}
		process.set_stdin_path('NUL')
		process.set_work_folder(os.join_path(canonical_root, verified.cwd))
		process.set_redirect_stdio()
		process.use_pgroup = true
		return collect_shell_process(mut process, command.timeout_seconds, mut turn_ctx)
	} $else {
		mut process := os.new_process('/bin/sh')
		process.set_args(['-c', command.command])
		if sanitize_environment {
			process.set_environment(autonomous_shell_environment())
		} else {
			process.set_environment(approved_shell_environment())
		}
		process.set_stdin_path('/dev/null')
		process.set_work_folder(os.join_path(canonical_root, verified.cwd))
		process.set_redirect_stdio()
		process.use_pgroup = true
		return collect_shell_process(mut process, command.timeout_seconds, mut turn_ctx)
	}
}

// Linux Bubblewrap policy (approved when available; autonomous fail-closed):
// - host root is read-only; only the workspace bind is writable
// - /home, /root, /run, /mnt, /media, and /tmp are masked with tmpfs when present
// - namespaces are unshared; network stays isolated unless allow_network is set
// - Bubblewrap is a host capability, not a bundled V runtime dependency
fn run_linux_sandboxed_shell_command(mut turn_ctx vcontext.Context, root string, cwd string, command ShellCommandSummary,
	options LinuxShellSandboxOptions) ShellCommandResult {
	return run_linux_sandboxed_shell_command_with_write_scope(mut turn_ctx, root, cwd, command,
		options, options.writable_root)
}

// run_linux_sandboxed_shell_command_with_write_scope uses the existing
// fail-closed Bubblewrap namespace, but binds only writable_root as writable.
// Every other host path remains read-only and network stays isolated unless
// explicitly enabled by the caller. A delegated caller must pass its exact
// isolated child worktree here; the helper rejects paths outside root and
// symlinked scope components. This primitive is intentionally not wired to the
// implementer profile until aggregate resource limits are available.
fn run_linux_sandboxed_shell_command_with_write_scope(mut turn_ctx vcontext.Context, root string,
	cwd string, command ShellCommandSummary, options LinuxShellSandboxOptions,
	writable_root string) ShellCommandResult {
	purpose := if options.purpose.len == 0 { 'Shell execution' } else { options.purpose }
	canonical_root := validate_linux_shell_workspace_root(root) or {
		return ShellCommandResult{
			status:    'failed'
			exit_code: -1
			output:    '${purpose} refused a non-canonical or symbolic-link workspace root; no process was started.'
		}
	}
	for broad_root in ['/', '/home', '/root', '/tmp', '/mnt', '/media', '/var', '/usr', '/etc',
		'/opt', '/boot', '/sys', '/proc', '/dev', '/run', '/bin', '/sbin', '/lib', '/lib64'] {
		if canonical_root == broad_root {
			return ShellCommandResult{
				status:    'failed'
				exit_code: -1
				output:    '${purpose} refused: the workspace root is too broad for the enforced sandbox.'
			}
		}
	}
	canonical_writable_root := if writable_root.len == 0 {
		canonical_root
	} else {
		validate_linux_shell_writable_scope(canonical_root, writable_root) or {
			return ShellCommandResult{
				status:    'failed'
				exit_code: -1
				output:    '${purpose} refused an unsafe writable workspace scope; no process was started.'
			}
		}
	}
	bwrap := bubblewrap_executable_path() or {
		if options.fail_closed {
			return ShellCommandResult{
				status:    'failed'
				exit_code: -1
				output:    '${purpose} requires bubblewrap (bwrap); no unsandboxed fallback was started.'
			}
		}
		return ShellCommandResult{
			status:    'failed'
			exit_code: -1
			output:    '${purpose} could not locate bubblewrap (bwrap); no process was started.'
		}
	}
	shell_executable := linux_sandbox_shell_executable_path() or {
		return ShellCommandResult{
			status:    'failed'
			exit_code: -1
			output:    '${purpose} could not locate /bin/sh or /usr/bin/sh; no process was started.'
		}
	}
	// Delegated children (narrowed writable scope) never get the network and
	// always run under aggregate resource limits and a worktree size quota.
	delegated := writable_root.len > 0
	limited := delegated || options.limit_resources
	if delegated && workspace_tree_exceeds(canonical_writable_root, max_child_worktree_bytes) {
		return ShellCommandResult{
			status:    'failed'
			exit_code: -1
			output:    '${purpose} refused: the child worktree already exceeds its ${max_child_worktree_bytes} byte quota; no process was started.'
		}
	}
	prlimit_prefix := if limited {
		child_shell_prlimit_args() or {
			return ShellCommandResult{
				status:    'failed'
				exit_code: -1
				output:    '${purpose} refused: ${err.msg()}; no process was started.'
			}
		}
	} else {
		[]string{}
	}
	mut args := [
		'--unshare-all',
		'--die-with-parent',
		'--new-session',
		'--ro-bind',
		'/',
		'/',
	]
	if options.allow_network && !delegated {
		args << '--share-net'
	}
	for hidden_path in ['/home', '/root', '/run', '/mnt', '/media', '/tmp'] {
		if os.is_dir(hidden_path) {
			args << '--tmpfs'
			args << hidden_path
		}
	}
	args << '--proc'
	args << '/proc'
	args << '--dev'
	args << '/dev'
	mut created_dirs := map[string]bool{}
	mut parent := ''
	for component in canonical_root.split('/') {
		if component.len == 0 {
			continue
		}
		parent = if parent.len == 0 { '/${component}' } else { '${parent}/${component}' }
		if parent !in created_dirs {
			created_dirs[parent] = true
			args << '--dir'
			args << parent
		}
	}
	args << '--bind'
	args << canonical_writable_root
	args << canonical_writable_root
	dot_git := os.join_path(canonical_writable_root, '.git')
	if os.exists(dot_git) && !os.is_link(dot_git) {
		args << '--ro-bind'
		args << dot_git
		args << dot_git
	}
	if !delegated && options.extra_bind_roots.len > 0 {
		mut bound_extras := map[string]bool{}
		bound_extras[canonical_writable_root] = true
		for raw_extra in options.extra_bind_roots {
			trimmed_extra := raw_extra.trim_space()
			if trimmed_extra.len == 0 || !os.is_abs_path(trimmed_extra)
				|| os.is_link(trimmed_extra) || !os.is_dir(trimmed_extra) {
				continue
			}
			canonical_extra := os.real_path(trimmed_extra)
			if canonical_extra != trimmed_extra || canonical_extra in bound_extras {
				continue
			}
			if canonical_extra in ['/', '/home', '/root', '/tmp', '/mnt', '/media', '/var', '/usr',
				'/etc', '/opt', '/boot', '/sys', '/proc', '/dev', '/run', '/bin', '/sbin', '/lib',
				'/lib64'] {
				continue
			}
			bound_extras[canonical_extra] = true
			mut extra_parent := ''
			for component in canonical_extra.split('/') {
				if component.len == 0 {
					continue
				}
				extra_parent = if extra_parent.len == 0 {
					'/${component}'
				} else {
					'${extra_parent}/${component}'
				}
				if extra_parent !in created_dirs {
					created_dirs[extra_parent] = true
					args << '--dir'
					args << extra_parent
				}
			}
			args << '--bind'
			args << canonical_extra
			args << canonical_extra
			extra_dot_git := os.join_path(canonical_extra, '.git')
			if os.exists(extra_dot_git) && !os.is_link(extra_dot_git) {
				args << '--ro-bind'
				args << extra_dot_git
				args << extra_dot_git
			}
		}
	}
	args << '--chdir'
	args << os.join_path(canonical_root, cwd)
	args << '--'
	if limited {
		args << prlimit_prefix
	}
	args << shell_executable
	args << '-c'
	args << command.command
	mut process := os.new_process(bwrap)
	process.set_args(args)
	mut environment := map[string]string{}
	if options.filter_environment {
		environment = autonomous_shell_environment()
	} else {
		environment = approved_shell_environment()
	}
	environment['HOME'] = '/tmp'
	environment['TMPDIR'] = '/tmp'
	process.set_environment(environment)
	process.set_stdin_path('/dev/null')
	process.set_redirect_stdio()
	process.use_pgroup = true
	result := collect_shell_process(mut process, command.timeout_seconds, mut turn_ctx)
	if delegated && workspace_tree_exceeds(canonical_writable_root, max_child_worktree_bytes) {
		return ShellCommandResult{
			status:    'failed'
			exit_code: result.exit_code
			output:    '${result.output}\n[Child worktree exceeded its ${max_child_worktree_bytes} byte quota; the result must not be integrated]'
		}
	}
	return result
}

fn validate_linux_shell_workspace_root(root string) !string {
	if root.len == 0 || !os.is_abs_path(root) || os.is_link(root) {
		return error('workspace root must be a canonical absolute directory')
	}
	canonical_root := os.real_path(root)
	if canonical_root != root || !os.is_dir(root) {
		return error('workspace root must be a canonical absolute directory')
	}
	return canonical_root
}

fn validate_linux_shell_writable_scope(root string, writable_root string) !string {
	canonical_root := validate_linux_shell_workspace_root(root)!
	if writable_root.len == 0 || !os.is_abs_path(writable_root) || os.is_link(writable_root) {
		return error('writable directory must be a canonical absolute path')
	}
	canonical_writable_root := os.real_path(writable_root)
	if canonical_writable_root != writable_root || !os.is_dir(writable_root)
		|| canonical_writable_root == canonical_root
		|| !shell_path_is_within(canonical_root, canonical_writable_root) {
		return error('writable directory must be a strict descendant of the canonical child workspace')
	}
	relative := canonical_writable_root[canonical_root.len..].trim_left('/')
	mut cursor := canonical_root
	for component in relative.split('/') {
		if component.len == 0 || component in ['.', '..'] {
			return error('writable directory contains an unsafe path component')
		}
		cursor = os.join_path(cursor, component)
		if os.is_link(cursor) {
			return error('writable directory contains a symbolic link')
		}
	}
	mut inspector := LinuxWritableScopeInspector{}
	os.walk_dir(canonical_writable_root, inspector.visit)!
	if inspector.unsafe_entry {
		return error('writable directory contains an unsafe or multiply-linked entry')
	}
	return canonical_writable_root
}

struct LinuxWritableScopeInspector {
mut:
	unsafe_entry bool
}

fn (mut inspector LinuxWritableScopeInspector) visit(path string, entry os.WalkDirEntry) os.WalkDirAction {
	if entry.err != none {
		inspector.unsafe_entry = true
		return .stop
	}
	if entry.typ == .regular {
		info := os.lstat(path) or {
			inspector.unsafe_entry = true
			return .stop
		}
		if info.nlink > 1 {
			inspector.unsafe_entry = true
			return .stop
		}
	}
	return .proceed
}

fn shell_path_is_within(parent string, child string) bool {
	return child.len > parent.len && child.starts_with('${parent}/')
}

// macOS Seatbelt policy for approved shell (principles adapted from Codex Seatbelt
// study; no upstream source copied):
// - sandbox-exec is taken only from /usr/bin/sandbox-exec
// - default deny; host remains readable; writes limited to workspace + temp
// - /Users, /var/root, and /Volumes are denied except the workspace carve-out
// - network stays denied unless allow_network is set
// - Seatbelt is best-effort containment via sandbox-exec, not a VM boundary
fn macos_seatbelt_profile(allow_network bool) string {
	mut lines := [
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
		'(allow file-write* (subpath (param "WORKSPACE")))',
		'(deny file-write* (subpath (param "WORKSPACE_GIT")))',
		'(allow file-write* (subpath "/private/tmp"))',
		'(allow file-write* (subpath "/tmp"))',
		'(allow file-write* (subpath "/private/var/folders"))',
		'(allow file-write* (subpath "/var/folders"))',
		'(deny file-read* file-write* (require-all (subpath "/Users") (require-not (subpath (param "WORKSPACE")))))',
		'(deny file-read* file-write* (require-all (subpath "/var/root") (require-not (subpath (param "WORKSPACE")))))',
		'(deny file-read* file-write* (require-all (subpath "/private/var/root") (require-not (subpath (param "WORKSPACE")))))',
		'(deny file-read* file-write* (require-all (subpath "/Volumes") (require-not (subpath (param "WORKSPACE")))))',
	]
	if allow_network {
		lines << '(allow network-outbound)'
		lines << '(allow network-inbound)'
		lines << '(allow system-socket)'
	}
	return lines.join('\n')
}

fn run_macos_sandboxed_shell_command(mut turn_ctx vcontext.Context, root string, cwd string, command ShellCommandSummary,
	options MacosShellSandboxOptions) ShellCommandResult {
	purpose := if options.purpose.len == 0 { 'Shell execution' } else { options.purpose }
	for broad_root in ['/', '/Users', '/System', '/Library', '/Applications', '/private', '/var',
		'/usr', '/bin', '/sbin', '/etc', '/tmp', '/Volumes', '/Network', '/dev', '/cores'] {
		if root == broad_root {
			return ShellCommandResult{
				status:    'failed'
				exit_code: -1
				output:    '${purpose} refused: the workspace root is too broad for the enforced sandbox.'
			}
		}
	}
	if !seatbelt_available() {
		if options.fail_closed {
			return ShellCommandResult{
				status:    'failed'
				exit_code: -1
				output:    '${purpose} requires /usr/bin/sandbox-exec; no unsandboxed fallback was started.'
			}
		}
		return ShellCommandResult{
			status:    'failed'
			exit_code: -1
			output:    '${purpose} could not locate /usr/bin/sandbox-exec; no process was started.'
		}
	}
	profile := macos_seatbelt_profile(options.allow_network)
	mut args := [
		'-p',
		profile,
		'-DWORKSPACE=${root}',
		'-DWORKSPACE_GIT=${os.join_path(root, '.git')}',
		'--',
		'/bin/sh',
		'-c',
		command.command,
	]
	mut process := os.new_process(macos_seatbelt_executable)
	process.set_args(args)
	mut environment := if options.filter_environment {
		autonomous_shell_environment()
	} else {
		approved_shell_environment()
	}
	tmpdir := os.temp_dir()
	if tmpdir.len > 0 {
		environment['TMPDIR'] = tmpdir
	}
	process.set_environment(environment)
	process.set_stdin_path('/dev/null')
	process.set_work_folder(os.join_path(root, cwd))
	process.set_redirect_stdio()
	process.use_pgroup = true
	return collect_shell_process(mut process, command.timeout_seconds, mut turn_ctx)
}

const approved_shell_secret_env_names = ['VEASEL_API_TOKEN', 'VEASEL_PROXY_TOKEN', 'OPENAI_API_KEY',
	'ANTHROPIC_API_KEY', 'GEMINI_API_KEY', 'GOOGLE_API_KEY', 'OPENROUTER_API_KEY', 'MISTRAL_API_KEY',
	'DEEPSEEK_API_KEY', 'XAI_API_KEY', 'COHERE_API_KEY', 'GROQ_API_KEY', 'TOGETHER_API_KEY',
	'FIREWORKS_API_KEY', 'PERPLEXITY_API_KEY', 'CEREBRAS_API_KEY', 'HUGGINGFACE_API_KEY', 'HF_TOKEN',
	'AZURE_OPENAI_API_KEY', 'AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN',
	'GITHUB_TOKEN', 'GH_TOKEN', 'GITLAB_TOKEN', 'GL_TOKEN', 'NPM_TOKEN', 'NPM_AUTH',
	'DOCKER_AUTH_CONFIG', 'PYPI_TOKEN', 'SLACK_TOKEN', 'DISCORD_TOKEN', 'VEASEL_DISCORD_WEBHOOK_URL',
	'LINEAR_API_KEY', 'JIRA_API_TOKEN', 'CLICKUP_API_KEY']

// is_secret_shell_env_var reports whether an environment variable name holds
// Veasel or provider/host credentials that must never be forwarded into
// approved shell commands.
fn is_secret_shell_env_var(key string) bool {
	upper := key.trim_space().to_upper()
	if upper.len == 0 {
		return false
	}
	if upper in approved_shell_secret_env_names {
		return true
	}
	if upper.contains('API_KEY') || upper.contains('APIKEY') || upper.ends_with('_KEY')
		|| upper == 'KEY' || upper.ends_with('_PAT') || upper == 'PAT' || upper.ends_with('_AUTH')
		|| upper.contains('AUTH_CONFIG') || upper.contains('TOKEN') || upper.contains('SECRET')
		|| upper.contains('PASSWORD') || upper.contains('PASSWD')
		|| upper.contains('CREDENTIAL') || upper.contains('PRIVATE_KEY')
		|| upper.contains('WEBHOOK') {
		return true
	}
	if upper.starts_with('VEASEL_') && (upper.contains('AUTH') || upper.contains('KEY')) {
		return true
	}
	return false
}

// approved_shell_environment strips Veasel and provider secret environment
// variables while preserving normal developer toolchain variables (PATH, HOME,
// TERM, LANG, GOPATH, VMODULES, etc.).
fn approved_shell_environment() map[string]string {
	return approved_shell_environment_from(os.environ())
}

fn approved_shell_environment_from(current map[string]string) map[string]string {
	mut filtered := map[string]string{}
	for key, value in current {
		if is_secret_shell_env_var(key) {
			continue
		}
		filtered[key] = value
	}
	return filtered
}

fn autonomous_shell_environment() map[string]string {
	return autonomous_shell_environment_from(os.environ())
}

fn autonomous_shell_environment_from(current map[string]string) map[string]string {
	mut filtered := map[string]string{}
	$if windows {
		// Windows resolves the AppContainer profile under LOCALAPPDATA during child startup.
		allowed := ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'COMSPEC', 'TEMP', 'TMP', 'USERPROFILE',
			'LOCALAPPDATA']
		for key, value in current {
			normalized_key := key.to_upper()
			if normalized_key in allowed {
				filtered[normalized_key] = value
			}
		}
	} $else {
		allowed := ['PATH', 'HOME', 'TMPDIR', 'LANG', 'LC_ALL', 'LC_CTYPE', 'LC_MESSAGES', 'TERM']
		for key in allowed {
			if value := current[key] {
				filtered[key] = value
			}
		}
	}
	return filtered
}

fn collect_shell_process(mut process os.Process, timeout_seconds int, mut turn_ctx vcontext.Context) ShellCommandResult {
	process.run()
	deadline := time.sys_mono_now() + u64(timeout_seconds) * u64(time.second)
	mut output := []u8{cap: max_shell_command_output_bytes}
	mut output_limited := false
	mut timed_out := false
	mut cancelled := false
	for process.is_alive() {
		output_limited = append_shell_output(mut output, process.stdout_read(), output_limited)
		output_limited = append_shell_output(mut output, process.stderr_read(), output_limited)
		if _ := turn_context_error(mut turn_ctx) {
			cancelled = true
			process.signal_pgkill()
			break
		}
		if output_limited {
			process.signal_pgkill()
			break
		}
		if time.sys_mono_now() >= deadline {
			timed_out = true
			process.signal_pgkill()
			break
		}
		time.sleep(10 * time.millisecond)
	}
	process.wait()
	output_limited = append_shell_output(mut output, process.stdout_read(), output_limited)
	output_limited = append_shell_output(mut output, process.stderr_read(), output_limited)
	code := process.code
	process.close()
	mut safe_output := output.bytestr()
	if safe_output.len > 0 {
		bytes := safe_output.bytes()
		if !utf8.validate(&bytes[0], bytes.len) {
			safe_output = '[Output omitted: command produced invalid UTF-8]'
		}
	}
	if output_limited { safe_output += shell_output_limited_marker }
	status := if cancelled {
		'cancelled'
	} else if timed_out {
		'timed_out'
	} else if output_limited {
		'output_limited'
	} else if code == 0 {
		'succeeded'
	} else {
		'failed'
	}
	return ShellCommandResult{ status: status, exit_code: code, output: safe_output }
}

fn append_shell_output(mut output []u8, chunk string, limited bool) bool {
	if chunk.len == 0 { return limited }
	available := max_shell_command_output_bytes - shell_output_limited_marker.len - output.len
	output_limited := limited || chunk.len > available
	if available > 0 {
		chunk_bytes := chunk.bytes()
		byte_count := if chunk_bytes.len < available { chunk_bytes.len } else { available }
		output << chunk_bytes[..byte_count]
	}
	return output_limited
}

fn parse_shell_tool_arguments(arguments string, root string) !ShellCommandDraft {
	fields := json2.decode[map[string]json2.Any](arguments)!
	if fields.len != 3 { return error('command, cwd, and timeout_seconds are required') }
	command := string_tool_argument(fields, 'command')!
	cwd := string_tool_argument(fields, 'cwd')!
	timeout_value := fields['timeout_seconds'] or { return error('timeout_seconds is required') }
	timeout_seconds := match timeout_value {
		int {
			timeout_value
		}
		i64 {
			if timeout_value < 1 || timeout_value > max_shell_command_timeout_seconds {
				return error('timeout_seconds must be an integer from 1 to ${max_shell_command_timeout_seconds}')
			}
			int(timeout_value)
		}
		f64 {
			if timeout_value < 1 || timeout_value > f64(max_shell_command_timeout_seconds)
				|| timeout_value != f64(int(timeout_value)) {
				return error('timeout_seconds must be an integer from 1 to ${max_shell_command_timeout_seconds}')
			}
			int(timeout_value)
		}
		else {
			return error('timeout_seconds must be an integer')
		}
	}
	return prepare_shell_command(root, command, cwd, timeout_seconds)
}
