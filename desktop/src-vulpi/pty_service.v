module main

import crypto.rand
import os
import sync
import time
import x.json2

pub const max_pty_tail_bytes = 8 * 1024
pub const max_pty_budget_seconds = 31_536_000

pub type PtyDefaultCwdFn = fn () string
pub type PtyDataCallbackFn = fn (id string, chunk string)
pub type PtyDataSeqCallbackFn = fn (id string, chunk string, seq u64)
pub type PtyExitCallbackFn = fn (id string, exit_code int, exit_reason string)

pub struct PtyCreateOptions {
pub:
	agent             string
	person_id         string
	agent_session_id  string
	session_workspace string
	project_id        string
	provider          string
	model             string
	cmd               string
	args              []string
	cwd               string
	has_max_seconds   bool
	max_seconds       int
	cols              int = 120
	rows              int = 30
	engine            string
}

pub struct TerminalSessionInfo {
pub:
	id                string
	agent             string
	person_id         string
	agent_session_id  string
	session_workspace string
	project_id        string
	provider          string
	model             string
	cmd               string
	args              []string
	cwd               string
	has_max_seconds   bool
	max_seconds       int
	exit_reason       string
	cols              int
	rows              int
	has_exit_code     bool
	exit_code         int
	created_at        string
}

pub fn (info TerminalSessionInfo) to_json() string {
	mut fields := []string{}
	fields << '"id":${json2.encode(info.id)}'
	fields << '"agent":${json2.encode(info.agent)}'
	if info.person_id != '' {
		fields << '"personId":${json2.encode(info.person_id)}'
	}
	if info.agent_session_id != '' {
		fields << '"agentSessionId":${json2.encode(info.agent_session_id)}'
	}
	if info.session_workspace != '' {
		fields << '"sessionWorkspace":${json2.encode(info.session_workspace)}'
	}
	if info.project_id != '' {
		fields << '"projectId":${json2.encode(info.project_id)}'
	}
	if info.provider != '' {
		fields << '"provider":${json2.encode(info.provider)}'
	}
	if info.model != '' {
		fields << '"model":${json2.encode(info.model)}'
	}
	fields << '"cmd":${json2.encode(info.cmd)}'
	mut arg_parts := []string{cap: info.args.len}
	for a in info.args {
		arg_parts << json2.encode(a)
	}
	fields << '"args":[${arg_parts.join(',')}]'
	fields << '"cwd":${json2.encode(info.cwd)}'
	if info.has_max_seconds {
		fields << '"maxSeconds":${info.max_seconds}'
	}
	if info.exit_reason != '' {
		fields << '"exitReason":${json2.encode(info.exit_reason)}'
	}
	fields << '"cols":${info.cols}'
	fields << '"rows":${info.rows}'
	exit_code_json := if info.has_exit_code { '${info.exit_code}' } else { 'null' }
	fields << '"exitCode":${exit_code_json}'
	fields << '"createdAt":${json2.encode(info.created_at)}'
	return '{${fields.join(',')}}'
}

@[heap]
struct PtySession {
mut:
	id                string
	agent             string
	person_id         string
	agent_session_id  string
	session_workspace string
	project_id        string
	provider          string
	model             string
	cmd               string
	args              []string
	cwd               string
	has_max_seconds   bool
	max_seconds       int
	exit_reason       string
	cols              int
	rows              int
	has_exit_code     bool
	exit_code         int
	created_at        string
	tail              string
	disposed          bool
	handle            &NativePtyHandle = unsafe { nil }
	vt                &PtyVtEmulator   = unsafe { nil }
}

fn (s &PtySession) to_info() TerminalSessionInfo {
	return TerminalSessionInfo{
		id:                s.id
		agent:             s.agent
		person_id:         s.person_id
		agent_session_id:  s.agent_session_id
		session_workspace: s.session_workspace
		project_id:        s.project_id
		provider:          s.provider
		model:             s.model
		cmd:               s.cmd
		args:              s.args.clone()
		cwd:               s.cwd
		has_max_seconds:   s.has_max_seconds
		max_seconds:       s.max_seconds
		exit_reason:       s.exit_reason
		cols:              s.cols
		rows:              s.rows
		has_exit_code:     s.has_exit_code
		exit_code:         s.exit_code
		created_at:        s.created_at
	}
}

pub fn generate_uuid_v4() string {
	mut b := rand.bytes(16) or {
		now := u64(time.now().unix_nano())
		mut fallback := []u8{len: 16}
		for i in 0 .. 8 {
			fallback[i] = u8((now >> (i * 8)) & 0xff)
			fallback[8 + i] = u8(((now ^ u64(0x9e3779b97f4a7c15)) >> (i * 8)) & 0xff)
		}
		fallback
	}
	b[6] = (b[6] & 0x0f) | 0x40
	b[8] = (b[8] & 0x3f) | 0x80
	return '${b[0..4].hex()}-${b[4..6].hex()}-${b[6..8].hex()}-${b[8..10].hex()}-${b[10..16].hex()}'
}

pub fn append_pty_tail(current string, chunk string) string {
	combined := current + chunk
	if combined.len <= max_pty_tail_bytes {
		return combined
	}
	mut start := combined.len - max_pty_tail_bytes
	for start < combined.len && (combined[start] & 0xc0) == 0x80 {
		start++
	}
	return combined[start..]
}

@[heap]
pub struct PtyService {
pub mut:
	default_cwd_fn PtyDefaultCwdFn = unsafe { nil }
	home_dir       string
mut:
	mu                 &sync.Mutex = sync.new_mutex()
	sessions           map[string]&PtySession
	data_callbacks     []PtyDataCallbackFn
	data_seq_callbacks []PtyDataSeqCallbackFn
	exit_callbacks     []PtyExitCallbackFn
}

pub fn new_pty_service(default_cwd_fn PtyDefaultCwdFn, home_dir string) &PtyService {
	return &PtyService{
		default_cwd_fn: default_cwd_fn
		home_dir:       if home_dir != '' { home_dir } else { os.home_dir() }
	}
}

pub fn (mut s PtyService) on_data(cb PtyDataCallbackFn) {
	if cb == unsafe { nil } {
		return
	}
	s.mu.lock()
	s.data_callbacks << cb
	s.mu.unlock()
}

pub fn (mut s PtyService) on_data_seq(cb PtyDataSeqCallbackFn) {
	if cb == unsafe { nil } {
		return
	}
	s.mu.lock()
	s.data_seq_callbacks << cb
	s.mu.unlock()
}

pub fn (mut s PtyService) on_exit(cb PtyExitCallbackFn) {
	if cb == unsafe { nil } {
		return
	}
	s.mu.lock()
	s.exit_callbacks << cb
	s.mu.unlock()
}

const allowed_pty_shell_basenames = ['sh', 'bash', 'zsh', 'fish', 'dash', 'ash', 'ksh', 'mksh',
	'tcsh', 'csh', 'nu', 'nushell', 'pwsh', 'pwsh.exe', 'powershell', 'powershell.exe', 'cmd',
	'cmd.exe']

const allowed_pty_shell_flags = ['-l', '--login', '-i', '--interactive', '-il', '-li', '--noprofile',
	'--norc', '-nologo', '-noprofile', '-interactive']

const trusted_posix_shell_dirs = ['/bin', '/usr/bin', '/usr/local/bin', '/opt/homebrew/bin',
	'/opt/local/bin', '/run/current-system/sw/bin', '/nix/var/nix/profiles/default/bin']

fn has_pty_control_chars(value string) bool {
	for ch in value {
		if ch < 0x20 || ch == 0x7f {
			return true
		}
	}
	return false
}

fn pty_path_basename(path string) string {
	normalized := path.replace('\\', '/')
	idx := normalized.last_index('/') or { return normalized }
	return normalized[idx + 1..]
}

fn pty_path_dirname(path string) string {
	normalized := path.replace('\\', '/')
	idx := normalized.last_index('/') or { return '' }
	if idx == 0 {
		return '/'
	}
	return normalized[..idx]
}

fn has_dot_path_segment(path string) bool {
	for seg in path.replace('\\', '/').split('/') {
		if seg == '.' || seg == '..' {
			return true
		}
	}
	return false
}

fn is_trusted_shell_dir(dir string) bool {
	if dir == '' {
		return true
	}
	if has_dot_path_segment(dir) {
		return false
	}
	if dir in trusted_posix_shell_dirs {
		return true
	}
	lower := dir.to_lower()
	return lower == 'c:/windows/system32' || lower == 'c:/windows/syswow64'
		|| lower.starts_with('c:/program files/powershell/')
		|| lower.starts_with('c:/windows/system32/windowspowershell/')
}

fn is_allowed_pty_shell_basename(name string) bool {
	return name.to_lower() in allowed_pty_shell_basenames
}

fn is_allowed_pty_shell_arg(arg string) bool {
	if arg == '' || arg.len > 64 || arg.contains('\0') || has_pty_control_chars(arg) {
		return false
	}
	return arg.to_lower() in allowed_pty_shell_flags
}

pub fn validate_pty_shell_command(cmd string, args []string) !(string, []string) {
	return validate_pty_shell_command_with_env(cmd, args, os.getenv('SHELL'))
}

pub fn validate_pty_shell_command_with_env(cmd string, args []string, user_shell string) !(string, []string) {
	mut trimmed := cmd.trim_space()
	if trimmed == '' || trimmed.len > 4096 || trimmed.contains('\0') || has_pty_control_chars(trimmed) {
		return error('cmd must be a valid non-empty shell command')
	}
	clean_user_shell := user_shell.trim_space()
	if trimmed == '@shell' {
		if clean_user_shell != '' && clean_user_shell.len <= 4096 && !clean_user_shell.contains('\0')
			&& !has_pty_control_chars(clean_user_shell) {
			trimmed = clean_user_shell
		} else {
			$if windows {
				trimmed = 'cmd.exe'
			} $else {
				trimmed = '/bin/sh'
			}
		}
	}
	matches_user_shell := clean_user_shell != '' && !clean_user_shell.contains('\0')
		&& !has_pty_control_chars(clean_user_shell) && trimmed == clean_user_shell
	if !matches_user_shell {
		base := pty_path_basename(trimmed)
		if !is_allowed_pty_shell_basename(base) {
			return error('cmd ${trimmed} is not an allowed interactive shell')
		}
		if trimmed.contains('/') || trimmed.contains('\\') {
			if has_dot_path_segment(trimmed) {
				return error('cmd ${trimmed} must not contain . or .. path segments')
			}
			dir := pty_path_dirname(trimmed)
			if !is_trusted_shell_dir(dir) {
				return error('cmd ${trimmed} is not in a trusted shell directory')
			}
		}
	}
	mut validated_args := []string{cap: args.len}
	for arg in args {
		if !is_allowed_pty_shell_arg(arg) {
			return error('shell argument ${arg} is not permitted for interactive PTY sessions')
		}
		validated_args << arg
	}
	return trimmed, validated_args
}

pub fn (s &PtyService) resolve_cwd(requested string) !string {
	if requested.len > 4096 || requested.contains('\0') || has_pty_control_chars(requested) {
		return error('terminal cwd contains invalid characters')
	}
	base := if s.default_cwd_fn != unsafe { nil } { s.default_cwd_fn() } else { os.getwd() }
	trimmed := requested.trim_space()
	cwd := if trimmed != '' {
		expanded := expand_home(trimmed, s.home_dir)
		if os.is_abs_path(expanded) {
			os.norm_path(expanded)
		} else {
			os.norm_path(os.join_path(base, expanded))
		}
	} else {
		base
	}
	if cwd == '' || cwd.contains('\0') || !os.is_dir(cwd) {
		return error('terminal cwd ${cwd} is not an existing directory')
	}
	canonical := os.real_path(cwd)
	if canonical == '' || canonical.contains('\0') || !os.is_dir(canonical) {
		return error('terminal cwd ${cwd} is not an existing directory')
	}
	return canonical
}

pub fn (mut s PtyService) create(opts PtyCreateOptions) !TerminalSessionInfo {
	validated_cmd, validated_args := validate_pty_shell_command(opts.cmd, opts.args)!
	if opts.has_max_seconds
		&& (opts.max_seconds < 1 || opts.max_seconds > max_pty_budget_seconds) {
		return error('maxSeconds must be an integer between 1 and ${max_pty_budget_seconds}')
	}
	cols := if opts.cols > 0 { opts.cols } else { 120 }
	rows := if opts.rows > 0 { opts.rows } else { 30 }
	cwd := s.resolve_cwd(opts.cwd)!
	id := generate_uuid_v4()
	mut handle := native_pty_spawn(validated_cmd, validated_args, cwd, cols, rows)!
	mut vt := if opts.engine.trim_space() != '' {
		new_pty_vt_emulator_with_options(cols, rows, fn [mut handle] (reply []u8) {
			if reply.len > 0 {
				handle.write_bytes(reply)
			}
		}, PtyVtOptions{
			engine: parse_pty_vt_engine_mode(opts.engine)
		})
	} else {
		new_pty_vt_emulator(cols, rows, fn [mut handle] (reply []u8) {
			if reply.len > 0 {
				handle.write_bytes(reply)
			}
		})
	}
	mut sess := &PtySession{
		id:                id
		agent:             opts.agent
		person_id:         opts.person_id
		agent_session_id:  opts.agent_session_id
		session_workspace: opts.session_workspace
		project_id:        opts.project_id
		provider:          opts.provider
		model:             opts.model
		cmd:               validated_cmd
		args:              validated_args.clone()
		cwd:               cwd
		has_max_seconds:   opts.has_max_seconds
		max_seconds:       opts.max_seconds
		cols:              cols
		rows:              rows
		created_at:        time.utc().format_rfc3339()
		handle:            handle
		vt:                vt
	}
	s.mu.lock()
	s.sessions[id] = sess
	s.mu.unlock()
	info := sess.to_info()
	spawn s.pump_pty(mut sess)
	if opts.has_max_seconds {
		deadline := time.now().unix_milli() + i64(opts.max_seconds) * 1000
		spawn s.watch_budget(id, deadline)
	}
	return info
}

pub fn (mut s PtyService) list() []TerminalSessionInfo {
	s.mu.lock()
	defer { s.mu.unlock() }
	mut out := []TerminalSessionInfo{cap: s.sessions.len}
	for _, sess in s.sessions {
		out << sess.to_info()
	}
	return out
}

pub fn (mut s PtyService) list_json() string {
	items := s.list()
	mut parts := []string{cap: items.len}
	for item in items {
		parts << item.to_json()
	}
	return '[${parts.join(',')}]'
}

pub fn (mut s PtyService) tail(id string) string {
	s.mu.lock()
	defer { s.mu.unlock() }
	if sess := s.sessions[id] {
		return sess.tail
	}
	return ''
}

pub fn (mut s PtyService) snapshot(id string, include_cells bool) ?PtyVtSnapshot {
	s.mu.lock()
	sess := s.sessions[id] or {
		s.mu.unlock()
		return none
	}
	if sess.disposed || sess.vt == unsafe { nil } {
		s.mu.unlock()
		return none
	}
	mut vt := sess.vt
	s.mu.unlock()
	return vt.snapshot(include_cells)
}

pub fn (mut s PtyService) snapshot_diff(id string, since_seq u64, include_cells bool) ?PtyVtSnapshot {
	s.mu.lock()
	sess := s.sessions[id] or {
		s.mu.unlock()
		return none
	}
	if sess.disposed || sess.vt == unsafe { nil } {
		s.mu.unlock()
		return none
	}
	mut vt := sess.vt
	s.mu.unlock()
	return vt.snapshot_diff(since_seq, include_cells)
}

pub fn (mut s PtyService) is_safe_paste(id string, data string) bool {
	s.mu.lock()
	sess := s.sessions[id] or {
		s.mu.unlock()
		return !data.contains('\n') && !data.contains('\x1b[201~')
	}
	if sess.disposed || sess.vt == unsafe { nil } {
		s.mu.unlock()
		return !data.contains('\n') && !data.contains('\x1b[201~')
	}
	mut vt := sess.vt
	s.mu.unlock()
	return vt.is_safe_paste(data)
}

pub fn (mut s PtyService) format(id string, fmt string) ?string {
	s.mu.lock()
	sess := s.sessions[id] or {
		s.mu.unlock()
		return none
	}
	if sess.disposed || sess.vt == unsafe { nil } {
		s.mu.unlock()
		return none
	}
	mut vt := sess.vt
	s.mu.unlock()
	return vt.format(fmt)
}

pub fn (mut s PtyService) encode_key(id string, input PtyVtKeyInput) ![]u8 {
	s.mu.lock()
	sess := s.sessions[id] or {
		s.mu.unlock()
		return error('pty session not found')
	}
	if sess.disposed || sess.vt == unsafe { nil } {
		s.mu.unlock()
		return error('pty session is closed')
	}
	mut vt := sess.vt
	s.mu.unlock()
	return vt.encode_key(input)
}

pub fn (mut s PtyService) write(id string, data string) bool {
	s.mu.lock()
	mut sess := s.sessions[id] or {
		s.mu.unlock()
		return false
	}
	if sess.has_exit_code || sess.disposed || sess.handle == unsafe { nil } {
		s.mu.unlock()
		return false
	}
	mut h := sess.handle
	s.mu.unlock()
	return h.write_bytes(data.bytes())
}

pub fn (mut s PtyService) resize(id string, cols int, rows int) bool {
	if cols <= 0 || rows <= 0 {
		return false
	}
	s.mu.lock()
	mut sess := s.sessions[id] or {
		s.mu.unlock()
		return false
	}
	if sess.disposed || sess.handle == unsafe { nil } {
		s.mu.unlock()
		return false
	}
	sess.cols = cols
	sess.rows = rows
	mut h := sess.handle
	mut vt := sess.vt
	s.mu.unlock()
	if vt != unsafe { nil } {
		vt.resize(cols, rows)
	}
	return h.resize(cols, rows)
}

pub fn (mut s PtyService) signal(id string, sig string) bool {
	s.mu.lock()
	mut sess := s.sessions[id] or {
		s.mu.unlock()
		return false
	}
	if sess.has_exit_code || sess.disposed || sess.handle == unsafe { nil } {
		s.mu.unlock()
		return false
	}
	if (sig == 'term' || sig == 'kill') && sess.exit_reason != 'time-budget' {
		sess.exit_reason = 'user-stop'
	}
	mut h := sess.handle
	s.mu.unlock()
	return h.send_signal(sig)
}

pub fn (mut s PtyService) close(id string) bool {
	s.mu.lock()
	mut sess := s.sessions[id] or {
		s.mu.unlock()
		return false
	}
	sess.exit_reason = 'user-stop'
	sess.disposed = true
	mut h := sess.handle
	mut vt := sess.vt
	sess.vt = unsafe { nil }
	s.sessions.delete(id)
	s.mu.unlock()
	if h != unsafe { nil } {
		h.send_signal('kill')
		h.close_handle()
	}
	if vt != unsafe { nil } {
		vt.close()
	}
	return true
}

pub fn (mut s PtyService) dispose() {
	s.mu.lock()
	mut items := []&PtySession{cap: s.sessions.len}
	for _, mut sess in s.sessions {
		sess.exit_reason = 'app-shutdown'
		sess.disposed = true
		items << sess
	}
	s.sessions.clear()
	s.mu.unlock()
	for mut sess in items {
		if sess.handle != unsafe { nil } {
			sess.handle.send_signal('kill')
			sess.handle.close_handle()
		}
		if sess.vt != unsafe { nil } {
			sess.vt.close()
			sess.vt = unsafe { nil }
		}
	}
}

fn (mut s PtyService) pump_pty(mut sess PtySession) {
	mut buf := []u8{len: 4096}
	for {
		s.mu.lock()
		if sess.disposed || sess.handle == unsafe { nil } {
			s.mu.unlock()
			break
		}
		mut h := sess.handle
		mut vt := sess.vt
		s.mu.unlock()

		n := h.read_chunk(mut buf)
		if n <= 0 {
			break
		}
		raw_slice := buf[..n].clone()
		chunk := raw_slice.bytestr()
		mut seq := u64(0)
		if vt != unsafe { nil } {
			seq = vt.write_bytes(raw_slice)
		}
		s.mu.lock()
		sess.tail = append_pty_tail(sess.tail, chunk)
		cbs := s.data_callbacks.clone()
		seq_cbs := s.data_seq_callbacks.clone()
		sess_id := sess.id
		s.mu.unlock()
		for cb in cbs {
			cb(sess_id, chunk)
		}
		for cb in seq_cbs {
			cb(sess_id, chunk, seq)
		}
	}

	s.mu.lock()
	mut h := sess.handle
	s.mu.unlock()
	mut code := -1
	if h != unsafe { nil } {
		code = h.wait_exit()
		h.close_handle()
	}
	s.mu.lock()
	sess.has_exit_code = true
	sess.exit_code = code
	sess.handle = unsafe { nil }
	reason := sess.exit_reason
	sess_id := sess.id
	exit_cbs := s.exit_callbacks.clone()
	s.mu.unlock()
	for cb in exit_cbs {
		cb(sess_id, code, reason)
	}
}

fn (mut s PtyService) watch_budget(id string, deadline_ms i64) {
	for {
		now := time.now().unix_milli()
		if now >= deadline_ms {
			break
		}
		s.mu.lock()
		sess := s.sessions[id] or {
			s.mu.unlock()
			return
		}
		done := sess.has_exit_code || sess.disposed
		s.mu.unlock()
		if done {
			return
		}
		time.sleep(200 * time.millisecond)
	}

	s.mu.lock()
	mut sess := s.sessions[id] or {
		s.mu.unlock()
		return
	}
	if sess.has_exit_code || sess.disposed {
		s.mu.unlock()
		return
	}
	sess.exit_reason = 'time-budget'
	s.mu.unlock()
	s.signal(id, 'term')

	kill_deadline := time.now().unix_milli() + 5000
	for time.now().unix_milli() < kill_deadline {
		s.mu.lock()
		cur := s.sessions[id] or {
			s.mu.unlock()
			return
		}
		done := cur.has_exit_code || cur.disposed
		s.mu.unlock()
		if done {
			return
		}
		time.sleep(200 * time.millisecond)
	}
	s.signal(id, 'kill')
}
