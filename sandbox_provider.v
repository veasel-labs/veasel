module main

import os
import strconv

const sandbox_provider_env = 'VEASEL_SANDBOX_PROVIDER'
const default_sandbox_container_image = 'cgr.dev/chainguard/wolfi-base:latest'
const default_sandbox_memory_mb = 512
const min_sandbox_memory_mb = 64
const max_sandbox_memory_mb = 65_536
const default_sandbox_cpus = '1.0'
const default_sandbox_pids_limit = 256
const min_sandbox_pids_limit = 16
const max_sandbox_pids_limit = 4_096
const default_sandbox_non_root_user = '65534:65534'

pub enum SandboxProviderKind {
	os_native
	container
	microvm
}

pub fn sandbox_provider_kind_label(kind SandboxProviderKind) string {
	return match kind {
		.os_native { 'os-native' }
		.container { 'container' }
		.microvm { 'microvm' }
	}
}

pub struct SandboxProviderCapabilities {
pub:
	network_isolation   bool
	read_only_rootfs    bool
	drop_capabilities   bool
	no_new_privileges   bool
	resource_limits     bool
	workspace_bind_only bool
	git_write_protect   bool
	env_filtering       bool
}

pub struct SandboxProviderInfo {
pub:
	id           string
	kind         string
	runtime      string
	display_name string
	available    bool
	executable   string @[omitempty]
	detail       string @[omitempty]
	platform     string
	capabilities SandboxProviderCapabilities
}

pub struct SandboxProviderCatalog {
pub:
	platform          string
	default_provider  string
	selected_provider string
	providers         []SandboxProviderInfo
}

pub struct SandboxExecRequest {
pub:
	workspace_root string
	cwd            string = '.'
	command        string
	argv           []string
	image          string = default_sandbox_container_image
	allow_network  bool
	read_only_git  bool   = true
	memory_mb      int    = default_sandbox_memory_mb
	cpus           string = default_sandbox_cpus
	pids_limit     int    = default_sandbox_pids_limit
	env            map[string]string
	non_root_user  string
}

pub struct SandboxArgvPlan {
pub:
	provider_id      string
	executable       string
	args             []string
	env              map[string]string
	network          string
	read_only_rootfs bool
	workspace_mount  string
}

pub struct SandboxProbeEnv {
pub:
	os_name           string = current_sandbox_os_name()
	mocked            bool
	executables       map[string]string
	windows_job_ready bool
	selected_env      string = os.getenv(sandbox_provider_env)
}

// SandboxProvider abstracts OS-native sandboxes (bwrap, seatbelt, windows-job)
// and pluggable container/microVM runtimes (docker, podman, apple-container).
pub interface SandboxProvider {
	id() string
	kind() SandboxProviderKind
	display_name() string
	probe() SandboxProviderInfo
	build_argv(request SandboxExecRequest) !SandboxArgvPlan
}

pub struct BubblewrapSandboxProvider {
pub:
	probe_env SandboxProbeEnv
}

pub struct SeatbeltSandboxProvider {
pub:
	probe_env SandboxProbeEnv
}

pub struct WindowsJobSandboxProvider {
pub:
	probe_env SandboxProbeEnv
}

pub struct DockerSandboxProvider {
pub:
	probe_env SandboxProbeEnv
}

pub struct PodmanSandboxProvider {
pub:
	probe_env SandboxProbeEnv
}

pub struct AppleContainerSandboxProvider {
pub:
	probe_env SandboxProbeEnv
}

fn current_sandbox_os_name() string {
	$if linux {
		return 'linux'
	} $else $if macos {
		return 'macos'
	} $else $if windows {
		return 'windows'
	} $else {
		return 'other'
	}
}

fn probe_executable_path(env SandboxProbeEnv, key string, binary string) ?string {
	if env.mocked {
		path := env.executables[key] or { env.executables[binary] or { '' } }
		if path.trim_space().len > 0 {
			return path.trim_space()
		}
		return none
	}
	if binary.starts_with('/') {
		if os.is_file(binary) && os.is_executable(binary) {
			return binary
		}
		return none
	}
	found := os.find_abs_path_of_executable(binary) or { return none }
	return found
}

fn bubblewrap_capabilities() SandboxProviderCapabilities {
	return SandboxProviderCapabilities{
		network_isolation:   true
		read_only_rootfs:    true
		drop_capabilities:   true
		no_new_privileges:   true
		resource_limits:     true
		workspace_bind_only: true
		git_write_protect:   true
		env_filtering:       true
	}
}

fn seatbelt_capabilities() SandboxProviderCapabilities {
	return SandboxProviderCapabilities{
		network_isolation:   true
		read_only_rootfs:    false
		drop_capabilities:   false
		no_new_privileges:   true
		resource_limits:     false
		workspace_bind_only: true
		git_write_protect:   true
		env_filtering:       true
	}
}

fn windows_job_capabilities() SandboxProviderCapabilities {
	return SandboxProviderCapabilities{
		network_isolation:   true
		read_only_rootfs:    false
		drop_capabilities:   true
		no_new_privileges:   true
		resource_limits:     true
		workspace_bind_only: true
		git_write_protect:   false
		env_filtering:       true
	}
}

fn oci_container_capabilities() SandboxProviderCapabilities {
	return SandboxProviderCapabilities{
		network_isolation:   true
		read_only_rootfs:    true
		drop_capabilities:   true
		no_new_privileges:   true
		resource_limits:     true
		workspace_bind_only: true
		git_write_protect:   true
		env_filtering:       true
	}
}

fn apple_container_capabilities() SandboxProviderCapabilities {
	return SandboxProviderCapabilities{
		network_isolation:   true
		read_only_rootfs:    true
		drop_capabilities:   false
		no_new_privileges:   true
		resource_limits:     true
		workspace_bind_only: true
		git_write_protect:   false
		env_filtering:       true
	}
}

pub fn (p BubblewrapSandboxProvider) id() string {
	return 'bwrap'
}

pub fn (p BubblewrapSandboxProvider) kind() SandboxProviderKind {
	return .os_native
}

pub fn (p BubblewrapSandboxProvider) display_name() string {
	return 'Linux Bubblewrap (bwrap)'
}

pub fn (p BubblewrapSandboxProvider) probe() SandboxProviderInfo {
	mut exe := ''
	mut available := false
	mut detail := ''
	if p.probe_env.os_name == 'linux' {
		if path := probe_executable_path(p.probe_env, 'bwrap', 'bwrap') {
			exe = path
			available = true
		} else {
			detail = 'bwrap executable not found on PATH'
		}
	} else {
		detail = 'only supported on linux'
	}
	return SandboxProviderInfo{
		id:           p.id()
		kind:         sandbox_provider_kind_label(p.kind())
		runtime:      'bwrap'
		display_name: p.display_name()
		available:    available
		executable:   exe
		detail:       detail
		platform:     'linux'
		capabilities: bubblewrap_capabilities()
	}
}

pub fn (p BubblewrapSandboxProvider) build_argv(request SandboxExecRequest) !SandboxArgvPlan {
	if p.probe_env.os_name != 'linux' {
		return error('bwrap sandbox is only supported on linux')
	}
	bwrap_exe := probe_executable_path(p.probe_env, 'bwrap', 'bwrap') or {
		return error('bwrap executable not found on PATH; cannot construct sandbox argv')
	}
	validated := validate_sandbox_exec_request(request, p.probe_env.os_name)!
	safe_env := sanitize_sandbox_environment(request.env)
	mut env_out := safe_env.clone()
	env_out['HOME'] = '/tmp'
	env_out['TMPDIR'] = '/tmp'
	mut args := [
		'--unshare-all',
		'--die-with-parent',
		'--new-session',
		'--ro-bind',
		'/',
		'/',
	]
	if request.allow_network {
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
	mut parent := ''
	for component in validated.workspace_root.split('/') {
		if component.len == 0 {
			continue
		}
		parent = if parent.len == 0 { '/${component}' } else { '${parent}/${component}' }
		args << '--dir'
		args << parent
	}
	args << '--bind'
	args << validated.workspace_root
	args << validated.workspace_root
	dot_git := os.join_path(validated.workspace_root, '.git')
	if request.read_only_git && os.exists(dot_git) && !os.is_link(dot_git) {
		args << '--ro-bind'
		args << dot_git
		args << dot_git
	}
	args << '--chdir'
	args << os.join_path(validated.workspace_root, validated.cwd)
	args << '--'
	args << validated.command_argv
	return SandboxArgvPlan{
		provider_id:      p.id()
		executable:       bwrap_exe
		args:             args
		env:              env_out
		network:          if request.allow_network { 'allow' } else { 'none' }
		read_only_rootfs: true
		workspace_mount:  validated.workspace_root
	}
}

pub fn (p SeatbeltSandboxProvider) id() string {
	return 'seatbelt'
}

pub fn (p SeatbeltSandboxProvider) kind() SandboxProviderKind {
	return .os_native
}

pub fn (p SeatbeltSandboxProvider) display_name() string {
	return 'macOS Seatbelt (sandbox-exec)'
}

pub fn (p SeatbeltSandboxProvider) probe() SandboxProviderInfo {
	mut exe := ''
	mut available := false
	mut detail := ''
	if p.probe_env.os_name == 'macos' {
		if path := probe_executable_path(p.probe_env, 'seatbelt', macos_seatbelt_executable) {
			exe = path
			available = true
		} else {
			detail = '${macos_seatbelt_executable} not found or not executable'
		}
	} else {
		detail = 'only supported on macos'
	}
	return SandboxProviderInfo{
		id:           p.id()
		kind:         sandbox_provider_kind_label(p.kind())
		runtime:      'sandbox-exec'
		display_name: p.display_name()
		available:    available
		executable:   exe
		detail:       detail
		platform:     'macos'
		capabilities: seatbelt_capabilities()
	}
}

pub fn (p SeatbeltSandboxProvider) build_argv(request SandboxExecRequest) !SandboxArgvPlan {
	if p.probe_env.os_name != 'macos' {
		return error('seatbelt sandbox is only supported on macos')
	}
	seatbelt_exe := probe_executable_path(p.probe_env, 'seatbelt', macos_seatbelt_executable) or {
		return error('${macos_seatbelt_executable} not found; cannot construct sandbox argv')
	}
	validated := validate_sandbox_exec_request(request, p.probe_env.os_name)!
	safe_env := sanitize_sandbox_environment(request.env)
	profile := macos_seatbelt_profile(request.allow_network)
	mut args := [
		'-p',
		profile,
		'-DWORKSPACE=${validated.workspace_root}',
		'-DWORKSPACE_GIT=${os.join_path(validated.workspace_root, '.git')}',
		'--',
	]
	args << validated.command_argv
	return SandboxArgvPlan{
		provider_id:      p.id()
		executable:       seatbelt_exe
		args:             args
		env:              safe_env
		network:          if request.allow_network { 'allow' } else { 'none' }
		read_only_rootfs: false
		workspace_mount:  validated.workspace_root
	}
}

pub fn (p WindowsJobSandboxProvider) id() string {
	return 'windows-job'
}

pub fn (p WindowsJobSandboxProvider) kind() SandboxProviderKind {
	return .os_native
}

pub fn (p WindowsJobSandboxProvider) display_name() string {
	return 'Windows AppContainer + Job Object'
}

pub fn (p WindowsJobSandboxProvider) probe() SandboxProviderInfo {
	mut available := false
	mut detail := ''
	mut exe := ''
	if p.probe_env.os_name == 'windows' {
		ready := if p.probe_env.mocked {
			p.probe_env.windows_job_ready
		} else {
			windows_appcontainer_sandbox_available()
		}
		if ready {
			available = true
			exe = 'windows-appcontainer-job'
		} else {
			detail = 'Windows AppContainer + Job Object backend unavailable'
		}
	} else {
		detail = 'only supported on windows'
	}
	return SandboxProviderInfo{
		id:           p.id()
		kind:         sandbox_provider_kind_label(p.kind())
		runtime:      'windows-job'
		display_name: p.display_name()
		available:    available
		executable:   exe
		detail:       detail
		platform:     'windows'
		capabilities: windows_job_capabilities()
	}
}

pub fn (p WindowsJobSandboxProvider) build_argv(request SandboxExecRequest) !SandboxArgvPlan {
	if p.probe_env.os_name != 'windows' {
		return error('windows-job sandbox is only supported on windows')
	}
	info := p.probe()
	if !info.available {
		return error('Windows AppContainer + Job Object backend unavailable; cannot construct sandbox argv')
	}
	validated := validate_sandbox_exec_request(request, p.probe_env.os_name)!
	safe_env := sanitize_sandbox_environment(request.env)
	return SandboxArgvPlan{
		provider_id:      p.id()
		executable:       info.executable
		args:             validated.command_argv
		env:              safe_env
		network:          if request.allow_network { 'allow' } else { 'none' }
		read_only_rootfs: false
		workspace_mount:  validated.workspace_root
	}
}

pub fn (p DockerSandboxProvider) id() string {
	return 'docker'
}

pub fn (p DockerSandboxProvider) kind() SandboxProviderKind {
	return .container
}

pub fn (p DockerSandboxProvider) display_name() string {
	return 'Docker Container Sandbox'
}

pub fn (p DockerSandboxProvider) probe() SandboxProviderInfo {
	mut exe := ''
	mut available := false
	mut detail := ''
	if path := probe_executable_path(p.probe_env, 'docker', 'docker') {
		exe = path
		available = true
	} else {
		detail = 'docker executable not found on PATH'
	}
	return SandboxProviderInfo{
		id:           p.id()
		kind:         sandbox_provider_kind_label(p.kind())
		runtime:      'docker'
		display_name: p.display_name()
		available:    available
		executable:   exe
		detail:       detail
		platform:     'cross-platform'
		capabilities: oci_container_capabilities()
	}
}

pub fn (p DockerSandboxProvider) build_argv(request SandboxExecRequest) !SandboxArgvPlan {
	exe := probe_executable_path(p.probe_env, 'docker', 'docker') or {
		return error('docker executable not found on PATH; cannot construct sandbox argv')
	}
	return build_oci_container_argv(p.id(), exe, request, p.probe_env.os_name)
}

pub fn (p PodmanSandboxProvider) id() string {
	return 'podman'
}

pub fn (p PodmanSandboxProvider) kind() SandboxProviderKind {
	return .container
}

pub fn (p PodmanSandboxProvider) display_name() string {
	return 'Podman Rootless Container Sandbox'
}

pub fn (p PodmanSandboxProvider) probe() SandboxProviderInfo {
	mut exe := ''
	mut available := false
	mut detail := ''
	if path := probe_executable_path(p.probe_env, 'podman', 'podman') {
		exe = path
		available = true
	} else {
		detail = 'podman executable not found on PATH'
	}
	return SandboxProviderInfo{
		id:           p.id()
		kind:         sandbox_provider_kind_label(p.kind())
		runtime:      'podman'
		display_name: p.display_name()
		available:    available
		executable:   exe
		detail:       detail
		platform:     'cross-platform'
		capabilities: oci_container_capabilities()
	}
}

pub fn (p PodmanSandboxProvider) build_argv(request SandboxExecRequest) !SandboxArgvPlan {
	exe := probe_executable_path(p.probe_env, 'podman', 'podman') or {
		return error('podman executable not found on PATH; cannot construct sandbox argv')
	}
	return build_oci_container_argv(p.id(), exe, request, p.probe_env.os_name)
}

pub fn (p AppleContainerSandboxProvider) id() string {
	return 'apple-container'
}

pub fn (p AppleContainerSandboxProvider) kind() SandboxProviderKind {
	return .microvm
}

pub fn (p AppleContainerSandboxProvider) display_name() string {
	return 'Apple Container (microVM)'
}

pub fn (p AppleContainerSandboxProvider) probe() SandboxProviderInfo {
	mut exe := ''
	mut available := false
	mut detail := ''
	if p.probe_env.os_name == 'macos' {
		if path := probe_executable_path(p.probe_env, 'apple-container', 'container') {
			exe = path
			available = true
		} else {
			detail = 'Apple container CLI not found on PATH'
		}
	} else {
		detail = 'only supported on macos'
	}
	return SandboxProviderInfo{
		id:           p.id()
		kind:         sandbox_provider_kind_label(p.kind())
		runtime:      'container'
		display_name: p.display_name()
		available:    available
		executable:   exe
		detail:       detail
		platform:     'macos'
		capabilities: apple_container_capabilities()
	}
}

pub fn (p AppleContainerSandboxProvider) build_argv(request SandboxExecRequest) !SandboxArgvPlan {
	if p.probe_env.os_name != 'macos' {
		return error('apple-container sandbox is only supported on macos')
	}
	exe := probe_executable_path(p.probe_env, 'apple-container', 'container') or {
		return error('Apple container CLI not found on PATH; cannot construct sandbox argv')
	}
	validated := validate_sandbox_exec_request(request, p.probe_env.os_name)!
	image := validate_sandbox_container_image(request.image)!
	memory_mb := validate_sandbox_memory_mb(request.memory_mb)!
	cpus := validate_sandbox_cpus(request.cpus)!
	safe_env := sanitize_sandbox_environment(request.env)
	mut env_out := safe_env.clone()
	env_out['HOME'] = '/tmp'
	env_out['TMPDIR'] = '/tmp'
	container_workdir := container_workspace_workdir(validated.cwd)
	mut args := [
		'run',
		'--rm',
		if request.allow_network { '--network=default' } else { '--network=none' },
		'--read-only',
		'--memory',
		'${memory_mb}m',
		'--cpus',
		cpus,
		'--volume',
		'${validated.workspace_root}:/workspace',
		'--workdir',
		container_workdir,
	]
	append_container_env_flags(mut args, env_out)
	args << image
	args << validated.command_argv
	return SandboxArgvPlan{
		provider_id:      p.id()
		executable:       exe
		args:             args
		env:              env_out
		network:          if request.allow_network { 'allow' } else { 'none' }
		read_only_rootfs: true
		workspace_mount:  '${validated.workspace_root}:/workspace'
	}
}

struct ValidatedSandboxExecRequest {
	workspace_root string
	cwd            string
	command_argv   []string
}

fn validate_sandbox_exec_request(request SandboxExecRequest, os_name string) !ValidatedSandboxExecRequest {
	if request.workspace_root.len == 0 || request.workspace_root.contains('\x00')
		|| shell_text_has_unsafe_controls(request.workspace_root) {
		return error('workspace_root must be a valid canonical directory path')
	}
	if !os.is_abs_path(request.workspace_root) || os.is_link(request.workspace_root)
		|| !os.is_dir(request.workspace_root) {
		return error('workspace_root must be an existing non-symlink absolute directory')
	}
	canonical_root := os.real_path(request.workspace_root)
	if canonical_root != request.workspace_root {
		return error('workspace_root must be canonical (resolved real_path)')
	}
	for broad_root in ['/', '/home', '/root', '/Users', '/tmp', '/private/tmp', '/mnt', '/media',
		'/var', '/private/var', '/usr', '/etc', '/opt', '/boot', '/sys', '/proc', '/dev', '/run',
		'/bin', '/sbin', '/lib', '/lib64', '/System', '/Library', '/Applications', '/Volumes',
		'/Network', '/cores'] {
		if canonical_root == broad_root {
			return error('workspace_root "${canonical_root}" is too broad for sandbox mounting')
		}
	}
	relative_cwd := if request.cwd.trim_space().len == 0 { '.' } else { request.cwd }
	if relative_cwd.len > 4_096 || os.is_abs_path(relative_cwd) || relative_cwd.contains('\x00')
		|| shell_text_has_unsafe_controls(relative_cwd) {
		return error('cwd must be a safe path relative to workspace_root')
	}
	for segment in relative_cwd.replace('\\', '/').split('/') {
		if segment == '..' {
			return error('cwd must not traverse outside workspace_root')
		}
	}
	resolved_cwd := os.real_path(os.join_path(canonical_root, relative_cwd))
	if !path_is_within(canonical_root, resolved_cwd) || !os.is_dir(resolved_cwd) {
		return error('cwd must resolve to an existing directory inside workspace_root')
	}
	mut stored_cwd := '.'
	if resolved_cwd != canonical_root {
		rel := os.path_rel(canonical_root, resolved_cwd) or {
			return error('cwd is invalid')
		}
		stored_cwd = rel.replace('\\', '/')
	}
	mut command_argv := []string{}
	if request.argv.len > 0 {
		for idx, token in request.argv {
			if token.len == 0 || token.contains('\x00') || token.contains('\r')
				|| token.contains('\n') || shell_text_has_unsafe_controls(token) {
				return error('argv[${idx}] contains empty or unsafe control characters')
			}
			if idx == 0 && token.starts_with('-') {
				return error('argv[0] must not start with "-"')
			}
			command_argv << token
		}
	} else {
		if request.command.trim_space().len == 0 || request.command.len > max_shell_command_bytes
			|| request.command.contains('\x00') || shell_text_has_unsafe_controls(request.command) {
			return error('command must contain 1 to ${max_shell_command_bytes} bytes of safe text')
		}
		if os_name == 'windows' {
			command_argv = ['cmd.exe', '/D', '/S', '/C', request.command]
		} else {
			command_argv = ['/bin/sh', '-c', request.command]
		}
	}
	return ValidatedSandboxExecRequest{
		workspace_root: canonical_root
		cwd:            stored_cwd
		command_argv:   command_argv
	}
}

fn validate_sandbox_container_image(raw_image string) !string {
	image := if raw_image.len == 0 { default_sandbox_container_image } else { raw_image }
	if image.len == 0 || image.len > 256 || image != image.trim_space()
		|| image.starts_with('-') || image.contains('..') {
		return error('container image reference is invalid')
	}
	for ch in image {
		if !is_ascii_alnum(ch) && ch !in [`.`, `_`, `:`, `/`, `@`, `-`] {
			return error('container image reference contains unsafe character')
		}
	}
	return image
}

fn validate_sandbox_memory_mb(memory_mb int) !int {
	effective := if memory_mb == 0 { default_sandbox_memory_mb } else { memory_mb }
	if effective < min_sandbox_memory_mb || effective > max_sandbox_memory_mb {
		return error('sandbox memory_mb must be between ${min_sandbox_memory_mb} and ${max_sandbox_memory_mb}')
	}
	return effective
}

fn validate_sandbox_cpus(raw_cpus string) !string {
	cpus := if raw_cpus.trim_space().len == 0 {
		default_sandbox_cpus
	} else {
		raw_cpus.trim_space()
	}
	if cpus.len > 16 || cpus.starts_with('-') || cpus.starts_with('.') || cpus.ends_with('.')
		|| cpus.count('.') > 1 {
		return error('sandbox cpus must be a positive decimal number')
	}
	for ch in cpus {
		if (ch < `0` || ch > `9`) && ch != `.` {
			return error('sandbox cpus must be numeric')
		}
	}
	val := strconv.atof64(cpus) or { return error('sandbox cpus is not a valid number') }
	if val <= 0.0 || val > 64.0 {
		return error('sandbox cpus must be > 0 and <= 64')
	}
	return cpus
}

fn validate_sandbox_pids_limit(pids_limit int) !int {
	effective := if pids_limit == 0 { default_sandbox_pids_limit } else { pids_limit }
	if effective < min_sandbox_pids_limit || effective > max_sandbox_pids_limit {
		return error('sandbox pids_limit must be between ${min_sandbox_pids_limit} and ${max_sandbox_pids_limit}')
	}
	return effective
}

fn validate_sandbox_non_root_user(raw_user string) !string {
	user := if raw_user.trim_space().len == 0 {
		default_sandbox_non_root_user
	} else {
		raw_user.trim_space()
	}
	lowered := user.to_lower()
	if lowered == '0' || lowered == '0:0' || lowered == 'root' || lowered.starts_with('root:')
		|| lowered.ends_with(':root') || lowered.starts_with('0:') || user.starts_with('-') {
		return error('container sandbox refuses root user "${user}"')
	}
	parts := user.split(':')
	if parts.len > 2 {
		return error('sandbox user must be <uid> or <uid>:<gid>')
	}
	for part in parts {
		if part.len == 0 {
			return error('sandbox user component must not be empty')
		}
		for ch in part {
			if ch < `0` || ch > `9` {
				return error('sandbox user must use numeric non-zero UID[:GID]')
			}
		}
		id_val := strconv.atoi(part) or { return error('sandbox user id is invalid') }
		if id_val <= 0 {
			return error('container sandbox refuses UID/GID 0')
		}
	}
	return user
}

fn is_safe_sandbox_env_key(key string) bool {
	if key.len == 0 || key.starts_with('-') || key.contains('=') || key.contains('\x00')
		|| key.contains('\r') || key.contains('\n') || shell_text_has_unsafe_controls(key) {
		return false
	}
	for ch in key {
		if ch <= 32 || ch >= 127 {
			return false
		}
	}
	return true
}

// sanitize_sandbox_environment strips Veasel/provider/cloud/git secret env vars
// and any control bytes or flag-like keys before building sandbox arguments.
fn sanitize_sandbox_environment(input map[string]string) map[string]string {
	filtered := approved_shell_environment_from(input)
	mut safe := map[string]string{}
	for key, value in filtered {
		if !is_safe_sandbox_env_key(key) {
			continue
		}
		if value.contains('\x00') || value.contains('\r') || value.contains('\n')
			|| shell_text_has_unsafe_controls(value) {
			continue
		}
		safe[key] = value
	}
	return safe
}

fn container_workspace_workdir(cwd string) string {
	if cwd.len == 0 || cwd == '.' {
		return '/workspace'
	}
	return '/workspace/${cwd}'
}

fn append_container_env_flags(mut args []string, env map[string]string) {
	mut keys := env.keys()
	keys.sort()
	for key in keys {
		args << '-e'
		args << '${key}=${env[key]}'
	}
}

// build_oci_container_argv builds a hardened Docker/Podman argv with read-only
// rootfs, --cap-drop=ALL, no-new-privileges, network=none by default, non-root
// user, resource caps, workspace-only bind mount, and stripped secret env vars.
fn build_oci_container_argv(provider_id string, executable string, request SandboxExecRequest, os_name string) !SandboxArgvPlan {
	validated := validate_sandbox_exec_request(request, os_name)!
	image := validate_sandbox_container_image(request.image)!
	memory_mb := validate_sandbox_memory_mb(request.memory_mb)!
	cpus := validate_sandbox_cpus(request.cpus)!
	pids_limit := validate_sandbox_pids_limit(request.pids_limit)!
	non_root_user := validate_sandbox_non_root_user(request.non_root_user)!
	safe_env := sanitize_sandbox_environment(request.env)
	mut env_out := safe_env.clone()
	env_out['HOME'] = '/tmp'
	env_out['TMPDIR'] = '/tmp'
	container_workdir := container_workspace_workdir(validated.cwd)
	mut args := [
		'run',
		'--rm',
		if request.allow_network { '--network=bridge' } else { '--network=none' },
		'--read-only',
		'--cap-drop=ALL',
		'--security-opt=no-new-privileges',
		'--pids-limit=${pids_limit}',
		'--memory=${memory_mb}m',
		'--cpus=${cpus}',
		'--tmpfs',
		'/tmp:rw,noexec,nosuid,size=64m',
		'--user',
		non_root_user,
		'--volume',
		'${validated.workspace_root}:/workspace:rw',
	]
	dot_git := os.join_path(validated.workspace_root, '.git')
	if request.read_only_git && os.exists(dot_git) && !os.is_link(dot_git) {
		args << '--volume'
		args << '${dot_git}:/workspace/.git:ro'
	}
	args << '--workdir'
	args << container_workdir
	append_container_env_flags(mut args, env_out)
	args << image
	args << validated.command_argv
	return SandboxArgvPlan{
		provider_id:      provider_id
		executable:       executable
		args:             args
		env:              env_out
		network:          if request.allow_network { 'allow' } else { 'none' }
		read_only_rootfs: true
		workspace_mount:  '${validated.workspace_root}:/workspace:rw'
	}
}

pub fn sandbox_provider_registry(env SandboxProbeEnv) []SandboxProvider {
	return [
		SandboxProvider(BubblewrapSandboxProvider{
			probe_env: env
		}),
		SandboxProvider(SeatbeltSandboxProvider{
			probe_env: env
		}),
		SandboxProvider(WindowsJobSandboxProvider{
			probe_env: env
		}),
		SandboxProvider(DockerSandboxProvider{
			probe_env: env
		}),
		SandboxProvider(PodmanSandboxProvider{
			probe_env: env
		}),
		SandboxProvider(AppleContainerSandboxProvider{
			probe_env: env
		}),
	]
}

fn normalize_sandbox_provider_id(raw string) string {
	trimmed := raw.trim_space().to_lower()
	return match trimmed {
		'bubblewrap', 'bwrap' { 'bwrap' }
		'seatbelt', 'sandbox-exec' { 'seatbelt' }
		'windows', 'windows-job', 'appcontainer' { 'windows-job' }
		'docker' { 'docker' }
		'podman' { 'podman' }
		'apple-container', 'apple_container', 'container' { 'apple-container' }
		else { trimmed }
	}
}

pub fn find_sandbox_provider(raw_id string, env SandboxProbeEnv) !SandboxProvider {
	normalized := normalize_sandbox_provider_id(raw_id)
	for provider in sandbox_provider_registry(env) {
		if provider.id() == normalized {
			return provider
		}
	}
	return error('unknown sandbox provider "${raw_id}"')
}

// probe_sandbox_providers discovers all OS-native and pluggable container/microVM
// sandbox providers available on the current host.
pub fn probe_sandbox_providers() SandboxProviderCatalog {
	return probe_sandbox_providers_with(SandboxProbeEnv{
		selected_env: effective_sandbox_provider_env()
	})
}

pub fn probe_sandbox_providers_with(env SandboxProbeEnv) SandboxProviderCatalog {
	registry := sandbox_provider_registry(env)
	mut infos := []SandboxProviderInfo{cap: registry.len}
	mut default_provider := 'none'
	for provider in registry {
		info := provider.probe()
		infos << info
		if info.available && default_provider == 'none' {
			default_provider = info.id
		}
	}
	mut selected_provider := default_provider
	requested := normalize_sandbox_provider_id(env.selected_env)
	if requested.len > 0 && requested != 'auto' {
		for info in infos {
			if info.id == requested {
				selected_provider = info.id
				break
			}
		}
	}
	return SandboxProviderCatalog{
		platform:          env.os_name
		default_provider:  default_provider
		selected_provider: selected_provider
		providers:         infos
	}
}
