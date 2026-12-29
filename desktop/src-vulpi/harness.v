module main

import os
import sync
import time
import json2

pub const harness_store_file = 'harness.json'
pub const max_recent_harnesses = 8
pub const max_harness_path_length = 4096
pub const harness_override_vars = ['VEASEL_WORKSPACE_DIR', 'AGENT_TOOLKIT_WORKSPACE', 'HARNESS_DIR']

// HarnessResolution mirrors `HarnessResolution` in `desktop/src/types/desktop-bridge.d.ts`.
pub struct HarnessResolution {
pub:
	path         string
	source       string // 'override' | 'user' | 'default' | 'fallback'
	default_path string
	override_var string
	has_override bool
	notice       string
	has_notice   bool
}

pub fn (h HarnessResolution) to_json() string {
	ov := if h.has_override && h.override_var != '' {
		json2.encode(h.override_var)
	} else {
		'null'
	}
	nt := if h.has_notice && h.notice != '' { json2.encode(h.notice) } else { 'null' }
	return '{"path":${json2.encode(h.path)},"source":${json2.encode(h.source)},"defaultPath":${json2.encode(h.default_path)},"overrideVar":${ov},"notice":${nt}}'
}

pub struct HarnessRecentEntry {
pub:
	path    string
	exists  bool
	current bool
}

pub fn (e HarnessRecentEntry) to_json() string {
	return '{"path":${json2.encode(e.path)},"exists":${e.exists},"current":${e.current}}'
}

pub struct HarnessStatus {
pub:
	resolution HarnessResolution
	recent     []HarnessRecentEntry
	switching  bool
	locked_by  string
}

pub fn (s HarnessStatus) to_json() string {
	mut rec_parts := []string{cap: s.recent.len}
	for entry in s.recent {
		rec_parts << entry.to_json()
	}
	locked := if s.locked_by != '' { json2.encode(s.locked_by) } else { 'null' }
	return '{"resolution":${s.resolution.to_json()},"recent":[${rec_parts.join(',')}],"switching":${s.switching},"lockedBy":${locked}}'
}

pub struct HarnessStoreData {
pub:
	version     int = 1
	current     string
	has_current bool
	recent      []string
}

pub struct HarnessInputs {
pub:
	env                map[string]string
	home_dir           string
	cwd                string
	fallback_directory string
	is_directory       fn (string) bool = unsafe { nil }
	user_choice        string
}

pub struct HarnessPathCheck {
pub:
	ok      bool
	path    string
	error   string
	message string
}

pub struct HarnessMutationResult {
pub:
	ok      bool
	path    string
	created bool
	error   string
}

pub struct HarnessSwitchResult {
pub:
	ok           bool
	restarted    bool
	harness      HarnessResolution
	backend_json string
	error        string
	message      string
}

pub fn (r HarnessSwitchResult) to_json() string {
	if r.ok {
		bjson := if r.backend_json != '' { r.backend_json } else { 'null' }
		return '{"ok":true,"restarted":${r.restarted},"harness":${r.harness.to_json()},"backend":${bjson}}'
	}
	return '{"ok":false,"error":${json2.encode(r.error)},"message":${json2.encode(r.message)}}'
}

pub interface HarnessSupervisor {
mut:
	restart() bool
	snapshot_json() string
	snapshot_harness_path() string
	snapshot_status() string
	snapshot_detail() string
	snapshot_attached() bool
}

pub fn default_is_directory(candidate string) bool {
	return os.is_dir(candidate)
}

pub fn expand_home(value string, home_dir string) string {
	if value == '~' {
		return home_dir
	}
	if value.starts_with('~/') || value.starts_with('~\\') {
		return os.join_path(home_dir, value[2..])
	}
	return value
}

pub fn is_default_harness_path(raw string, home_dir string) bool {
	trimmed := raw.trim_space()
	if trimmed == '' {
		return false
	}
	expanded := expand_home(trimmed, home_dir)
	resolved := os.abs_path(expanded).replace('\\', '/').trim_right('/')
	expected := os.join_path(home_dir, '.ai-workspace').replace('\\', '/').trim_right('/')
	return resolved == expected
}

pub fn active_override_var(env map[string]string) string {
	for name in harness_override_vars {
		if val := env[name] {
			if val.trim_space() != '' {
				return name
			}
		}
	}
	return ''
}

fn resolve_candidate_path(cwd string, raw string, home_dir string) string {
	expanded := expand_home(raw, home_dir)
	if os.is_abs_path(expanded) {
		return os.norm_path(expanded)
	}
	return os.norm_path(os.join_path(cwd, expanded))
}

pub fn canonical_veasel_workspace_path(env map[string]string, home_dir string) string {
	data_dir := canonical_veasel_data_dir(env, home_dir)
	return os.join_path(data_dir, 'workspace')
}

pub fn resolve_harness(inputs HarnessInputs) HarnessResolution {
	dir_check := if inputs.is_directory != unsafe { nil } {
		inputs.is_directory
	} else {
		default_is_directory
	}
	veasel_workspace_path := canonical_veasel_workspace_path(inputs.env, inputs.home_dir)
	legacy_default_path := os.join_path(inputs.home_dir, '.ai-workspace')
	default_path := if dir_check(veasel_workspace_path) {
		veasel_workspace_path
	} else {
		legacy_default_path
	}
	fallback_path := if inputs.fallback_directory != '' {
		inputs.fallback_directory
	} else {
		inputs.cwd
	}
	fallback_notice := fn [inputs, fallback_path] (reason string) string {
		if inputs.fallback_directory != '' {
			return '${reason}; setup backend runs in its isolated Desktop data folder ${fallback_path}, not the launch directory. Choose or create a workspace in Desktop.'
		}
		return '${reason}; serve starts in ${fallback_path} and resolves its workspace from there'
	}

	mut rejected := []string{}
	for name in harness_override_vars {
		raw := (inputs.env[name] or { '' }).trim_space()
		if raw == '' {
			continue
		}
		candidate := resolve_candidate_path(inputs.cwd, raw, inputs.home_dir)
		if dir_check(candidate) {
			notice := if rejected.len > 0 { 'ignored ${rejected.join(', ')}' } else { '' }
			return HarnessResolution{
				path:         candidate
				source:       'override'
				default_path: default_path
				override_var: name
				has_override: true
				notice:       notice
				has_notice:   notice != ''
			}
		}
		rejected << '${name}=${raw} (not a directory)'
	}
	if rejected.len > 0 {
		ov := active_override_var(inputs.env)
		return HarnessResolution{
			path:         fallback_path
			source:       'fallback'
			default_path: default_path
			override_var: ov
			has_override: ov != ''
			notice:       fallback_notice('Harness override ${rejected.join(', ')}')
			has_notice:   true
		}
	}

	mut stale_choice := ''
	choice := inputs.user_choice.trim_space()
	if choice != '' {
		if dir_check(choice) {
			return HarnessResolution{
				path:         choice
				source:       'user'
				default_path: default_path
			}
		}
		stale_choice = 'Saved harness ${choice} is not a directory'
	}
	if dir_check(default_path) {
		notice := if stale_choice != '' {
			'${stale_choice}; using the default ${default_path}'
		} else {
			''
		}
		return HarnessResolution{
			path:         default_path
			source:       'default'
			default_path: default_path
			notice:       notice
			has_notice:   notice != ''
		}
	}
	prefix := if stale_choice != '' { '${stale_choice}. ' } else { '' }
	return HarnessResolution{
		path:         fallback_path
		source:       'fallback'
		default_path: default_path
		notice:       prefix + fallback_notice('Default harness ${default_path} not found')
		has_notice:   true
	}
}

pub fn validate_harness_path(raw string, home_dir string) HarnessPathCheck {
	value := raw.trim_space()
	if value == '' {
		return HarnessPathCheck{
			ok:      false
			error:   'invalid-path'
			message: 'Harness path must be a non-empty string'
		}
	}
	if value.len > max_harness_path_length || value.contains('\0') {
		return HarnessPathCheck{
			ok:      false
			error:   'invalid-path'
			message: 'Harness path is too long or contains a NUL byte'
		}
	}
	expanded := expand_home(value, home_dir)
	if !os.is_abs_path(expanded) {
		return HarnessPathCheck{
			ok:      false
			error:   'invalid-path'
			message: 'Harness path must be absolute: ${value}'
		}
	}
	resolved := os.norm_path(expanded)
	if !os.exists(resolved) {
		return HarnessPathCheck{
			ok:      false
			error:   'not-found'
			message: '${resolved} does not exist'
		}
	}
	if !os.is_dir(resolved) {
		return HarnessPathCheck{
			ok:      false
			error:   'not-a-directory'
			message: '${resolved} is not a directory'
		}
	}
	$if !windows {
		if !os.is_readable(resolved) || !os.is_writable(resolved) || !os.is_executable(resolved) {
			return HarnessPathCheck{
				ok:      false
				error:   'not-accessible'
				message: '${resolved} is not readable and writable by this user (serve writes .agent-toolkit/server there)'
			}
		}
	}
	return HarnessPathCheck{
		ok:   true
		path: resolved
	}
}

pub fn create_default_harness_directory(home_dir string) HarnessMutationResult {
	default_path := os.join_path(home_dir, '.ai-workspace')
	if os.is_dir(default_path) {
		return HarnessMutationResult{
			ok:      true
			path:    default_path
			created: false
		}
	}
	os.mkdir_all(default_path) or {
		return HarnessMutationResult{
			ok:    false
			path:  default_path
			error: err.msg()
		}
	}
	if !os.is_dir(default_path) {
		return HarnessMutationResult{
			ok:    false
			path:  default_path
			error: 'created ${default_path} but it is not a directory'
		}
	}
	return HarnessMutationResult{
		ok:      true
		path:    default_path
		created: true
	}
}

pub fn harness_spawn_env(h HarnessResolution, base_env map[string]string) (string, map[string]string) {
	mut env := base_env.clone()
	if h.source == 'fallback' {
		for name in harness_override_vars {
			env.delete(name)
		}
		return h.path, env
	}
	env['AGENT_TOOLKIT_WORKSPACE'] = h.path
	return h.path, env
}

fn is_valid_abs_store_path(v string) bool {
	return v.len > 0 && os.is_abs_path(v) && !v.contains('\0')
}

pub fn parse_harness_store(raw string) HarnessStoreData {
	root_any := json2.decode[json2.Any](raw) or { return HarnessStoreData{} }
	record := root_any.as_map()
	if record.len == 0 {
		return HarnessStoreData{}
	}
	mut current := ''
	mut has_current := false
	if c_any := record['current'] {
		if c_any is string {
			if is_valid_abs_store_path(c_any) {
				current = c_any
				has_current = true
			}
		}
	}
	mut recent := []string{}
	if r_any := record['recent'] {
		for item in r_any.as_array() {
			if item is string {
				if is_valid_abs_store_path(item) && item !in recent {
					recent << item
					if recent.len >= max_recent_harnesses {
						break
					}
				}
			}
		}
	}
	return HarnessStoreData{
		version:     1
		current:     current
		has_current: has_current
		recent:      recent
	}
}

pub fn write_file_atomic(file string, contents string) ! {
	dir := os.dir(file)
	os.mkdir_all(dir)!
	tmp := os.join_path(dir, '.${os.file_name(file)}.${os.getpid()}.${time.now().unix_milli()}.tmp')
	mut f := os.open_file(tmp, 'w', 0o600)!
	f.write_string(contents) or {
		f.close()
		os.rm(tmp) or {}
		return err
	}
	f.flush()
	f.close()
	$if !windows {
		os.chmod(tmp, 0o600) or {}
	}
	os.mv(tmp, file) or {
		os.rm(tmp) or {}
		return err
	}
}

@[heap]
pub struct HarnessStore {
pub:
	path string
mut:
	data HarnessStoreData
	mu   &sync.Mutex = sync.new_mutex()
}

pub fn new_harness_store(file string) &HarnessStore {
	raw := os.read_file(file) or { '' }
	return &HarnessStore{
		path: file
		data: parse_harness_store(raw)
	}
}

pub fn harness_store_path(user_data string) string {
	return os.join_path(user_data, harness_store_file)
}

pub fn new_harness_controller(mut store HarnessStore, home_dir string, user_data string) &HarnessController {
	return &HarnessController{
		store:              store
		home_dir:           home_dir
		fallback_directory: os.join_path(user_data, 'fallback-harness')
	}
}

pub fn (mut s HarnessStore) current() string {
	s.mu.lock()
	defer { s.mu.unlock() }
	return if s.data.has_current { s.data.current } else { '' }
}

pub fn (mut s HarnessStore) recent() []string {
	s.mu.lock()
	defer { s.mu.unlock() }
	return s.data.recent.clone()
}

pub fn (mut s HarnessStore) set_current(harness string) ! {
	s.mu.lock()
	defer { s.mu.unlock() }
	mut next_recent := []string{}
	if harness != '' {
		next_recent << harness
		for entry in s.data.recent {
			if entry != harness && next_recent.len < max_recent_harnesses {
				next_recent << entry
			}
		}
	} else {
		next_recent = s.data.recent.clone()
	}
	next := HarnessStoreData{
		version:     1
		current:     harness
		has_current: harness != ''
		recent:      next_recent
	}
	mut rec_parts := []string{cap: next.recent.len}
	for entry in next.recent {
		rec_parts << json2.encode(entry)
	}
	cur_json := if next.has_current { json2.encode(next.current) } else { 'null' }
	payload := '{\n  "version": 1,\n  "current": ${cur_json},\n  "recent": [${rec_parts.join(', ')}]\n}\n'
	write_file_atomic(s.path, payload)!
	s.data = next
}

pub type HarnessChooseDirFn = fn (default_path string) string

@[heap]
pub struct HarnessController {
pub mut:
	store              &HarnessStore
	get_supervisor     fn () ?HarnessSupervisor = unsafe { nil }
	env_fn             fn () map[string]string  = unsafe { nil }
	home_dir           string
	cwd_fn             fn () string = unsafe { nil }
	fallback_directory string
	is_directory       fn (string) bool   = unsafe { nil }
	choose_directory   HarnessChooseDirFn = unsafe { nil }
mut:
	switching bool
	mu        &sync.Mutex = sync.new_mutex()
}

fn (c &HarnessController) current_env() map[string]string {
	if c.env_fn != unsafe { nil } {
		return c.env_fn()
	}
	return os.environ()
}

fn (c &HarnessController) current_cwd() string {
	if c.cwd_fn != unsafe { nil } {
		return c.cwd_fn()
	}
	return os.getwd()
}

fn (c &HarnessController) dir_exists(p string) bool {
	if c.is_directory != unsafe { nil } {
		return c.is_directory(p)
	}
	return default_is_directory(p)
}

pub fn (mut c HarnessController) resolve() HarnessResolution {
	res := resolve_harness(HarnessInputs{
		env:                c.current_env()
		home_dir:           c.home_dir
		cwd:                c.current_cwd()
		fallback_directory: c.fallback_directory
		is_directory:       c.is_directory
		user_choice:        c.store.current()
	})
	if res.source == 'fallback' && c.fallback_directory != '' && res.path == c.fallback_directory
		&& !os.is_dir(c.fallback_directory) {
		os.mkdir_all(c.fallback_directory) or {}
	}
	return res
}

pub fn (mut c HarnessController) recent() []HarnessRecentEntry {
	cur := c.store.current()
	rec := c.store.recent()
	mut out := []HarnessRecentEntry{cap: rec.len}
	for entry in rec {
		out << HarnessRecentEntry{
			path:    entry
			exists:  c.dir_exists(entry)
			current: entry == cur
		}
	}
	return out
}

pub fn (mut c HarnessController) status() HarnessStatus {
	c.mu.lock()
	sw := c.switching
	c.mu.unlock()
	return HarnessStatus{
		resolution: c.resolve()
		recent:     c.recent()
		switching:  sw
		locked_by:  active_override_var(c.current_env())
	}
}

pub fn (mut c HarnessController) set(raw string) HarnessSwitchResult {
	if locked := c.refuse_if_locked() {
		return locked
	}
	checked := validate_harness_path(raw, c.home_dir)
	if !checked.ok {
		return HarnessSwitchResult{
			ok:      false
			error:   checked.error
			message: checked.message
		}
	}
	return c.apply(checked.path)
}

pub fn (mut c HarnessController) choose() HarnessSwitchResult {
	if locked := c.refuse_if_locked() {
		return locked
	}
	if c.choose_directory == unsafe { nil } {
		return HarnessSwitchResult{
			ok:      false
			error:   'unavailable'
			message: 'No folder picker is available'
		}
	}
	picked := c.choose_directory(c.resolve().path)
	if picked.trim_space() == '' {
		return HarnessSwitchResult{
			ok:      false
			error:   'cancelled'
			message: 'No folder was chosen'
		}
	}
	return c.set(picked)
}

pub fn (mut c HarnessController) reset() HarnessSwitchResult {
	if locked := c.refuse_if_locked() {
		return locked
	}
	return c.apply('')
}

fn (c &HarnessController) refuse_if_locked() ?HarnessSwitchResult {
	env := c.current_env()
	locked := active_override_var(env)
	if locked == '' {
		return none
	}
	val := env[locked] or { '' }
	return HarnessSwitchResult{
		ok:      false
		error:   'env-override'
		message: '${locked}=${val} is set and takes precedence over a Desktop choice. Unset it and relaunch Desktop to switch harness here.'
	}
}

fn (mut c HarnessController) apply(choice string) HarnessSwitchResult {
	c.mu.lock()
	if c.switching {
		c.mu.unlock()
		return HarnessSwitchResult{
			ok:      false
			error:   'busy'
			message: 'A harness switch is already in progress'
		}
	}
	c.switching = true
	c.mu.unlock()
	defer {
		c.mu.lock()
		c.switching = false
		c.mu.unlock()
	}

	if c.get_supervisor == unsafe { nil } {
		return HarnessSwitchResult{
			ok:      false
			error:   'unavailable'
			message: 'Backend supervisor is not running'
		}
	}
	mut sup := c.get_supervisor() or {
		return HarnessSwitchResult{
			ok:      false
			error:   'unavailable'
			message: 'Backend supervisor is not running'
		}
	}
	prev_choice := c.store.current()
	before_status := sup.snapshot_status()
	before_harness_path := sup.snapshot_harness_path()
	before_json := sup.snapshot_json()
	c.store.set_current(choice) or {
		return HarnessSwitchResult{
			ok:      false
			error:   'persist-failed'
			message: 'Could not save the harness choice to ${c.store.path}: ${err.msg()}'
		}
	}
	resolved := c.resolve()
	if before_status == 'ready' && before_harness_path == resolved.path {
		return HarnessSwitchResult{
			ok:           true
			restarted:    false
			harness:      resolved
			backend_json: before_json
		}
	}
	restarted := sup.restart()
	after_json := sup.snapshot_json()
	if !restarted {
		c.store.set_current(prev_choice) or {
			return HarnessSwitchResult{
				ok:      false
				error:   'persist-failed'
				message: 'The backend did not restart and the previous workspace choice could not be restored: ${err.msg()}'
			}
		}
		msg := if sup.snapshot_attached() {
			'This Veasel backend is shared with the terminal client and cannot be restarted here. Close that client, then retry the workspace change.'
		} else {
			det := sup.snapshot_detail()
			if det != '' {
				'The Veasel backend did not restart successfully: ${det}'
			} else {
				'The Veasel backend did not restart successfully.'
			}
		}
		return HarnessSwitchResult{
			ok:      false
			error:   'unavailable'
			message: msg
		}
	}
	return HarnessSwitchResult{
		ok:           true
		restarted:    true
		harness:      resolved
		backend_json: after_json
	}
}
