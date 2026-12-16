module main

import json2
import os
import strconv
import time
import veb

const studio_doctor_cmd_timeout = 5 * time.second
const studio_doctor_output_limit = 64 * 1024

pub struct StudioDoctorCheck {
pub:
	id            string
	category      string // binary | mcp | runtime | hardware | hornero | pxl
	state         string // ready-verified | available | installed-not-configured | configured-unavailable | unsupported | experimental
	path          string @[omitempty]
	detail        string
	remediation   string @[omitempty]
	requires_sudo bool   @[json: 'requires_sudo']
}

pub struct StudioDoctorHorneroDelegation {
pub:
	available bool
	ok        bool
	checks    map[string]string @[omitempty]
	message   string            @[omitempty]
}

pub struct StudioDoctorReport {
pub:
	ok            bool
	studio_id     string @[json: 'studio_id']
	overall_state string @[json: 'overall_state']
	checks        []StudioDoctorCheck
	hornero       StudioDoctorHorneroDelegation
	checked_at    string @[json: 'checked_at']
}

fn run_bounded_probe(exe string, args []string) !(int, string) {
	resolved := if os.is_abs_path(exe) {
		exe
	} else {
		os.find_abs_path_of_executable(exe) or { return error('${exe} not found') }
	}
	mut p := os.new_process(resolved)
	p.set_args(args)
	p.set_redirect_stdio()
	p.run()
	started := time.now()
	mut stdout := []u8{}
	for p.is_alive() || p.is_pending(.stdout) || p.is_pending(.stderr) {
		if time.since(started) > studio_doctor_cmd_timeout {
			p.signal_kill()
			p.wait()
			p.close()
			return error('probe timed out')
		}
		mut did_read := false
		if p.is_pending(.stdout) {
			chunk := p.stdout_read()
			if stdout.len + chunk.len <= studio_doctor_output_limit {
				stdout << chunk.bytes()
			}
			did_read = true
		}
		if p.is_pending(.stderr) {
			_ = p.stderr_read()
			did_read = true
		}
		if !did_read {
			time.sleep(10 * time.millisecond)
		}
	}
	p.wait()
	code := p.code
	p.close()
	return code, stdout.bytestr()
}

fn probe_horneroctl_studio_doctor() StudioDoctorHorneroDelegation {
	exe := os.find_abs_path_of_executable('horneroctl') or {
		return StudioDoctorHorneroDelegation{
			available: false
			ok:        false
			message:   'horneroctl not installed on this host'
		}
	}
	code, out := run_bounded_probe(exe, ['studio', 'doctor', '--json']) or {
		return StudioDoctorHorneroDelegation{
			available: true
			ok:        false
			message:   'horneroctl studio doctor probe failed: ${err.msg()}'
		}
	}
	root := json2.decode[map[string]json2.Any](out) or {
		return StudioDoctorHorneroDelegation{
			available: true
			ok:        code == 0
			message:   'horneroctl returned non-JSON output (exit ${code})'
		}
	}
	mut ok_val := code == 0
	if ok_any := root['ok'] {
		if ok_any is bool {
			ok_val = ok_any as bool
		}
	}
	mut msg := ''
	if msg_any := root['message'] {
		if msg_any is string {
			msg = msg_any as string
		}
	}
	mut checks := map[string]string{}
	if data_any := root['data'] {
		if data_any is map[string]json2.Any {
			for k, v in data_any as map[string]json2.Any {
				if v is string {
					checks[k] = v as string
				}
			}
		}
	}
	return StudioDoctorHorneroDelegation{
		available: true
		ok:        ok_val
		checks:    checks
		message:   msg
	}
}

fn parse_node_semver(raw string) (int, int, int, bool) {
	cleaned := raw.trim_space().trim_left('v')
	parts := cleaned.split('.')
	if parts.len < 2 {
		return 0, 0, 0, false
	}
	major := strconv.atoi(parts[0]) or { return 0, 0, 0, false }
	minor := strconv.atoi(parts[1]) or { return 0, 0, 0, false }
	patch := if parts.len >= 3 {
		strconv.atoi(parts[2].all_before('-')) or { 0 }
	} else {
		0
	}
	return major, minor, patch, true
}

fn node_meets_pxl_minimum(major int, minor int) bool {
	return major > 22 || (major == 22 && minor >= 18)
}

fn probe_node_for_pxl() (bool, string, string) {
	mut candidates := []string{}
	if n := os.find_abs_path_of_executable('node') {
		candidates << n
	}
	home := os.home_dir()
	fnm_versions := os.join_path(home, '.local', 'share', 'fnm', 'node-versions')
	if os.is_dir(fnm_versions) {
		dirs := os.ls(fnm_versions) or { []string{} }
		for d in dirs {
			cand := os.join_path(fnm_versions, d, 'installation', 'bin', 'node')
			if os.is_file(cand) && cand !in candidates {
				candidates << cand
			}
		}
	}
	for cand in candidates {
		code, out := run_bounded_probe(cand, ['--version']) or { continue }
		if code != 0 {
			continue
		}
		maj, min, pat, ok := parse_node_semver(out)
		if ok && node_meets_pxl_minimum(maj, min) {
			return true, cand, 'v${maj}.${min}.${pat}'
		}
	}
	return false, '', ''
}

fn find_vendored_pxl_script(workspace string) string {
	mut roots := []string{}
	if workspace.trim_space().len > 0 {
		roots << workspace.trim_space()
		roots << os.join_path(workspace.trim_space(), 'repos', 'github.com', 'ulises-jeremias',
			'agent-toolkit')
		roots << os.join_path(workspace.trim_space(), 'repos', 'agent-toolkit')
	}
	home := os.home_dir()
	roots << os.join_path(home, '.ai-workspace', 'repos', 'github.com', 'ulises-jeremias',
		'agent-toolkit')
	roots << os.join_path(home, '.ai-workspace', 'repos', 'agent-toolkit')
	roots << os.join_path(home, '.agents', 'skills', 'design', 'pxl-pixel-art')
	for root in roots {
		for rel in ['skills/design/pxl-pixel-art/bin/pxl.js', 'design/pxl-pixel-art/bin/pxl.js',
			'bin/pxl.js'] {
			cand := os.join_path(root, rel)
			if os.is_file(cand) && !os.is_link(cand) {
				return os.real_path(cand)
			}
		}
	}
	return ''
}

fn probe_pxl_tooling(workspace string) StudioDoctorCheck {
	script_path := find_vendored_pxl_script(workspace)
	node_ok, node_path, node_ver := probe_node_for_pxl()
	if script_path.len == 0 {
		return StudioDoctorCheck{
			id:          'pxl-pixel-art'
			category:    'pxl'
			state:       'installed-not-configured'
			detail:      'Vendored skills/design/pxl-pixel-art/bin/pxl.js not found in workspace/agent-toolkit roots'
			remediation: 'Enable agent-toolkit skills/design/pxl-pixel-art in workspace; Node >=22.18 ' +
				if node_ok { 'is available (${node_ver})' } else { 'is also required' }
		}
	}
	if !node_ok {
		return StudioDoctorCheck{
			id:          'pxl-pixel-art'
			category:    'pxl'
			state:       'configured-unavailable'
			path:        script_path
			detail:      'Found ${script_path}, but Node >=22.18 is missing on PATH/fnm'
			remediation: 'Install Node >= 22.18 (e.g. fnm install 22)'
		}
	}
	return StudioDoctorCheck{
		id:       'pxl-pixel-art'
		category: 'pxl'
		state:    'ready-verified'
		path:     script_path
		detail:   'Vendored pxl.js verified with ${node_path} (${node_ver})'
	}
}

fn probe_gpu_nvenc() StudioDoctorCheck {
	has_nvidia_dev := os.exists('/dev/nvidia0') || os.find_abs_path_of_executable('nvidia-smi') != none
	if ffmpeg_path := os.find_abs_path_of_executable('ffmpeg') {
		code, out := run_bounded_probe(ffmpeg_path, ['-hide_banner', '-encoders']) or {
			return StudioDoctorCheck{
				id:       'gpu-nvenc'
				category: 'hardware'
				state:    if has_nvidia_dev { 'available' } else { 'unsupported' }
				detail:   'ffmpeg encoder probe failed: ${err.msg()}'
			}
		}
		if code == 0 && (out.contains('h264_nvenc') || out.contains('hevc_nvenc')) && has_nvidia_dev {
			return StudioDoctorCheck{
				id:       'gpu-nvenc'
				category: 'hardware'
				state:    'ready-verified'
				path:     ffmpeg_path
				detail:   'NVIDIA device + ffmpeg NVENC encoders (h264_nvenc/hevc_nvenc) available'
			}
		}
		if code == 0 && out.contains('libx264') {
			return StudioDoctorCheck{
				id:       'gpu-nvenc'
				category: 'hardware'
				state:    'available'
				path:     ffmpeg_path
				detail:   'Software libx264 available (NVENC hardware device not active)'
			}
		}
	}
	return StudioDoctorCheck{
		id:          'gpu-nvenc'
		category:    'hardware'
		state:       'unsupported'
		detail:      'No active NVENC encoder or ffmpeg detected'
		remediation: 'Install ffmpeg (and nvidia-utils if using NVIDIA GPU)'
	}
}

fn probe_wayland_portal() StudioDoctorCheck {
	wayland := os.getenv('WAYLAND_DISPLAY')
	desktop := os.getenv('XDG_CURRENT_DESKTOP')
	portal := os.find_abs_path_of_executable('xdg-desktop-portal') or {
		if os.is_file('/usr/lib/xdg-desktop-portal') {
			'/usr/lib/xdg-desktop-portal'
		} else {
			''
		}
	}
	if wayland.len > 0 && portal.len > 0 {
		return StudioDoctorCheck{
			id:       'wayland-portal'
			category: 'hardware'
			state:    'ready-verified'
			path:     portal
			detail:   'Wayland session (${wayland}, desktop=${desktop}) with xdg-desktop-portal'
		}
	}
	if wayland.len > 0 {
		return StudioDoctorCheck{
			id:          'wayland-portal'
			category:    'hardware'
			state:       'installed-not-configured'
			detail:      'Wayland active (${wayland}), xdg-desktop-portal binary not detected at standard path'
			remediation: 'Install xdg-desktop-portal + xdg-desktop-portal-hyprland for screen capture'
		}
	}
	return StudioDoctorCheck{
		id:       'wayland-portal'
		category: 'hardware'
		state:    'available'
		detail:   'Headless or X11 environment (WAYLAND_DISPLAY unset); non-interactive renders work cleanly'
	}
}

fn probe_binary_tool(bin string, category string, remediation string, needs_sudo bool) StudioDoctorCheck {
	if p := os.find_abs_path_of_executable(bin) {
		return StudioDoctorCheck{
			id:       bin
			category: category
			state:    'ready-verified'
			path:     p
			detail:   'Executable found at ${p}'
		}
	}
	// Check uv tool bin fallback
	uv_candidate := os.join_path(os.home_dir(), '.local', 'bin', bin)
	if os.is_file(uv_candidate) {
		return StudioDoctorCheck{
			id:       bin
			category: category
			state:    'ready-verified'
			path:     uv_candidate
			detail:   'Executable found at ${uv_candidate}'
		}
	}
	return StudioDoctorCheck{
		id:            bin
		category:      category
		state:         'installed-not-configured'
		detail:        '${bin} not found on PATH'
		remediation:   remediation
		requires_sudo: needs_sudo
	}
}

fn probe_faster_whisper() StudioDoctorCheck {
	for bin in ['faster-whisper', 'whisper-cli', 'whisper'] {
		if p := os.find_abs_path_of_executable(bin) {
			return StudioDoctorCheck{
				id:       'faster-whisper'
				category: 'runtime'
				state:    'ready-verified'
				path:     p
				detail:   'Local transcription binary found at ${p} (use ffmpeg 16kHz PCM WAV pre-decode)'
			}
		}
	}
	uv_dir := os.join_path(os.home_dir(), '.local', 'share', 'uv', 'tools', 'faster-whisper')
	if os.is_dir(uv_dir) {
		return StudioDoctorCheck{
			id:       'faster-whisper'
			category: 'runtime'
			state:    'available'
			path:     uv_dir
			detail:   'faster-whisper uv tool present (model weights download only after explicit user approval)'
		}
	}
	return StudioDoctorCheck{
		id:          'faster-whisper'
		category:    'runtime'
		state:       'installed-not-configured'
		detail:      'Local transcription not installed (optional; speech models require explicit approval)'
		remediation: 'uv tool install faster-whisper (pre-decode audio to 16kHz mono WAV via ffmpeg)'
	}
}

fn (app &App) run_studio_doctor(studio_id string, workspace string) !StudioDoctorReport {
	mut store := app.store
	profile := store.get_studio_profile(studio_id, workspace)!
	mut checks := []StudioDoctorCheck{}
	hornero := probe_horneroctl_studio_doctor()
	if hornero.available {
		checks << StudioDoctorCheck{
			id:       'horneroctl-studio'
			category: 'hornero'
			state:    if hornero.ok { 'ready-verified' } else { 'configured-unavailable' }
			detail:   if hornero.message.len > 0 {
				hornero.message
			} else {
				'Delegated OS/PipeWire/hardware checks to horneroctl studio doctor --json'
			}
		}
	}
	norm := normalize_studio_id(profile.id)
	if norm == 'creative-studio' {
		for bin in ['ffmpeg', 'ffprobe', 'melt', 'kdenlive', 'blender', 'inkscape', 'gimp', 'krita',
			'obs', 'reaper', 'audacity'] {
			checks << probe_binary_tool(bin, 'binary', 'Install ${bin} via your OS package manager',
				true)
		}
		for tool in ['uvx', 'kdenlive-mcp', 'blender-mcp'] {
			rem := if tool == 'uvx' {
				'Install uv from https://docs.astral.sh/uv/'
			} else {
				'uv tool install ${tool}'
			}
			checks << probe_binary_tool(tool, 'mcp', rem, false)
		}
		// Check whether kdenlive-mcp has literal ${CREATIVE_PROJECT_ROOT}
		mut mcp_state := app.configured_mcp
		if server := mcp_state.get_plugin_server('kdenlive-mcp') {
			raw_roots := server.env['KDENLIVE_MCP_ALLOWED_ROOTS'] or { '' }
			if raw_roots.contains(creative_project_root_placeholder) || raw_roots.trim_space().len == 0 {
				checks << StudioDoctorCheck{
					id:          'kdenlive-mcp-config'
					category:    'mcp'
					state:       'configured-unavailable'
					detail:      'kdenlive-mcp has unexpanded or missing KDENLIVE_MCP_ALLOWED_ROOTS'
					remediation: 'Run studio setup with a valid creative_root'
				}
			} else {
				checks << StudioDoctorCheck{
					id:       'kdenlive-mcp-config'
					category: 'mcp'
					state:    'ready-verified'
					path:     raw_roots
					detail:   'kdenlive-mcp configured with KDENLIVE_MCP_ALLOWED_ROOTS=${raw_roots}'
				}
			}
		}
		checks << probe_faster_whisper()
		checks << probe_gpu_nvenc()
		checks << probe_wayland_portal()
		checks << probe_pxl_tooling(workspace)
	} else if norm == 'social-studio' {
		xurl_check := probe_binary_tool('xurl', 'mcp', 'Install official xdevplatform/xurl for X OAuth 2.0 PKCE + MCP (Draft-Only mode works at $0 without xurl)',
			false)
		checks << xurl_check
		checks << probe_binary_tool('gh', 'binary', 'Install GitHub CLI (gh) for GitHub Discussions adapter',
			true)
		checks << StudioDoctorCheck{
			id:       'social-draft-only'
			category: 'runtime'
			state:    'ready-verified'
			detail:   'Draft-Only offline mode, brand linter, and Review Inbox are ready with $0 API spend'
		}
	} else {
		for bin in profile.required_bins {
			checks << probe_binary_tool(bin, 'binary', 'Install ${bin}', true)
		}
		for bin in profile.optional_bins {
			checks << probe_binary_tool(bin, 'binary', 'Optional: install ${bin}', false)
		}
	}

	mut overall := if profile.enabled { 'ready-verified' } else { 'available' }
	for c in checks {
		if c.id in profile.required_bins && c.state != 'ready-verified' {
			overall = 'installed-not-configured'
			break
		}
		if c.state == 'configured-unavailable' {
			overall = 'configured-unavailable'
		}
	}
	return StudioDoctorReport{
		ok:            true
		studio_id:     profile.id
		overall_state: overall
		checks:        checks
		hornero:       hornero
		checked_at:    time.utc().format_rfc3339()
	}
}

@['/v1/studios/:id/doctor'; get]
pub fn (app &App) doctor_studio(mut ctx Context, id string) veb.Result {
	workspace := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	report := app.run_studio_doctor(id, workspace) or {
		if err.msg() == 'studio profile not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_server_error(mut ctx, 'Unable to run studio doctor: ${err.msg()}')
	}
	return ctx.json(report)
}
