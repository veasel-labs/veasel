module main

import net.urllib
import os
import vulpi.ipc
import vulpi.plugins.deep_link
import vulpi.plugins.osinfo
import vulpi.webview
import json2

pub type ChooseDirFn = fn (default_path string, title string) string
pub type OpenPathFn = fn (target_path string) bool
pub type OpenExternalFn = fn (target_url string) bool
pub type ClipboardReadFn = fn () !webview.ClipboardText
pub type ClipboardWriteFn = fn (text string) !
pub type NotifyFn = fn (title string, body string) !
pub type WindowBoundsFn = fn () !webview.WindowBounds
pub type TrayStatusFn = fn () string
pub type TraySetCloseToTrayFn = fn (enabled bool) bool
pub type QuitAppFn = fn () bool

@[heap]
pub struct DesktopIpcContext {
pub mut:
	supervisor                &BackendSupervisor   = unsafe { nil }
	hubs                      &HubManager          = unsafe { nil }
	harness                   &HarnessController   = unsafe { nil }
	secrets                   &McpSecretStore      = unsafe { nil }
	pty                       &PtyService          = unsafe { nil }
	deep_links                &deep_link.Manager   = unsafe { nil }
	proxy_url_fn              fn () string         = unsafe { nil }
	choose_dir_fn             ChooseDirFn          = unsafe { nil }
	open_path_fn              OpenPathFn           = unsafe { nil }
	open_external_fn          OpenExternalFn       = unsafe { nil }
	clipboard_read_fn         ClipboardReadFn      = unsafe { nil }
	clipboard_write_fn        ClipboardWriteFn     = unsafe { nil }
	notify_fn                 NotifyFn             = unsafe { nil }
	window_bounds_fn          WindowBoundsFn       = unsafe { nil }
	tray_status_fn            TrayStatusFn         = unsafe { nil }
	tray_set_close_to_tray_fn TraySetCloseToTrayFn = unsafe { nil }
	quit_app_fn               QuitAppFn            = unsafe { nil }
	home_dir                  string
}

fn decode_payload_map(payload string) map[string]json2.Any {
	trimmed := payload.trim_space()
	if trimmed == '' {
		return map[string]json2.Any{}
	}
	root := json2.decode[json2.Any](trimmed) or { return map[string]json2.Any{} }
	return root.as_map()
}

fn json_str_field(m map[string]json2.Any, key string) (string, bool) {
	val := m[key] or { return '', false }
	if val is string {
		return val, true
	}
	return '', false
}

fn json_bool_field(m map[string]json2.Any, key string) (bool, bool) {
	val := m[key] or { return false, false }
	if val is bool {
		return val, true
	}
	return false, false
}

fn json_strict_positive_int(m map[string]json2.Any, key string) (int, bool, bool) {
	val := m[key] or { return 0, false, false }
	match val {
		int {
			return val, true, val > 0
		}
		i64 {
			if val <= 0 || val > i64(2147483647) {
				return 0, true, false
			}
			return int(val), true, true
		}
		f64 {
			iv := int(val)
			if f64(iv) != val || iv <= 0 {
				return 0, true, false
			}
			return iv, true, true
		}
		else {
			return 0, true, false
		}
	}
}

pub fn is_valid_person_id(id string) bool {
	if id.len == 0 || id.len > 64 {
		return false
	}
	c0 := id[0]
	if !((c0 >= `a` && c0 <= `z`) || (c0 >= `0` && c0 <= `9`)) {
		return false
	}
	for i in 1 .. id.len {
		ch := id[i]
		if !((ch >= `a` && ch <= `z`) || (ch >= `0` && ch <= `9`) || ch == `_` || ch == `-`) {
			return false
		}
	}
	return true
}

pub fn is_valid_agent_session_id(id string) bool {
	if id.len == 0 || id.len > 128 {
		return false
	}
	c0 := id[0]
	if !((c0 >= `a` && c0 <= `z`) || (c0 >= `0` && c0 <= `9`)) {
		return false
	}
	for i in 1 .. id.len {
		ch := id[i]
		if !((ch >= `a` && ch <= `z`) || (ch >= `0` && ch <= `9`) || ch == `_` || ch == `-`) {
			return false
		}
	}
	return true
}

pub fn is_safe_external_url(raw string) bool {
	trimmed := raw.trim_space()
	if trimmed == '' || trimmed.len > 4096 || trimmed.contains('\0') {
		return false
	}
	for ch in trimmed {
		if ch < 0x20 || ch == 0x7f {
			return false
		}
	}
	parsed := urllib.parse(trimmed) or { return false }
	scheme := parsed.scheme.to_lower()
	return scheme == 'https' || scheme == 'http' || scheme == 'mailto'
}

const blocked_open_path_extensions = ['.sh', '.bash', '.zsh', '.run', '.exe', '.bat', '.cmd', '.ps1',
	'.vbs', '.vbe', '.js', '.mjs', '.cjs', '.lnk', '.url', '.appimage', '.desktop', '.command',
	'.pkg', '.dmg', '.msi', '.scr', '.hta', '.wsf', '.com', '.pif']

const allowed_creative_open_extensions = ['.kdenlive', '.blend', '.svg', '.kra', '.xcf', '.rpp',
	'.aup3']

pub fn has_blocked_open_path_extension(target_path string) bool {
	cleaned := target_path.trim_space().trim_right('. ')
	ext := os.file_ext(cleaned).to_lower()
	return ext != '' && ext in blocked_open_path_extensions
}

pub fn is_creative_project_extension(target_path string) bool {
	cleaned := target_path.trim_space().trim_right('. ')
	ext := os.file_ext(cleaned).to_lower()
	return ext != '' && ext in allowed_creative_open_extensions
}

fn ipc_path_within_root(root string, candidate string) bool {
	if root.trim_space() == '' || !os.is_abs_path(root) || !os.is_dir(root) {
		return false
	}
	canon_root := os.real_path(root)
	if canon_root == '' {
		return false
	}
	if candidate == canon_root {
		return true
	}
	sep := os.path_separator
	prefix := canon_root.trim_right('/\\') + sep
	return candidate.starts_with(prefix)
}

pub fn validate_open_local_path(target_path string) !string {
	return validate_open_local_path_in_roots(target_path, []string{})
}

pub fn validate_open_local_path_in_roots(target_path string, project_roots []string) !string {
	trimmed := target_path.trim_space()
	if trimmed == '' || trimmed.len > 4096 || trimmed.contains('\0') {
		return error('path must be non-empty and contain no NUL bytes')
	}
	for ch in trimmed {
		if ch < 0x20 || ch == 0x7f {
			return error('path must not contain control characters')
		}
	}
	if !os.is_abs_path(trimmed) {
		return error('path must be absolute')
	}
	if has_blocked_open_path_extension(trimmed) {
		return error('executable or launcher file types cannot be opened via desktop.open_path')
	}
	resolved := os.real_path(trimmed)
	if resolved == '' || resolved.contains('\0') || !os.exists(resolved) || !os.is_file(resolved) {
		return error('path must resolve to an existing regular file')
	}
	if has_blocked_open_path_extension(resolved) {
		return error('executable or launcher file types cannot be opened via desktop.open_path')
	}
	if is_creative_project_extension(trimmed) && project_roots.len == 0 {
		return error('creative project files require authorized projectRoots')
	}
	if project_roots.len > 0 {
		mut contained := false
		for r in project_roots {
			if ipc_path_within_root(r, resolved) {
				contained = true
				break
			}
		}
		if !contained {
			return error('path must be contained within an authorized project root')
		}
	}
	return resolved
}

pub fn default_open_local_file(target_path string) bool {
	resolved := validate_open_local_path(target_path) or { return false }
	return launch_os_opener(resolved)
}

pub fn default_open_external_url(raw_url string) bool {
	if !is_safe_external_url(raw_url) {
		return false
	}
	return launch_os_opener(raw_url.trim_space())
}

fn launch_os_opener(target string) bool {
	$if darwin {
		mut p := os.new_process('/usr/bin/open')
		p.set_args([target])
		p.run()
		return p.is_alive() || p.code == 0
	} $else $if windows {
		cmd_exe := os.find_abs_path_of_executable('explorer.exe') or { 'explorer.exe' }
		mut p := os.new_process(cmd_exe)
		p.set_args([target])
		p.run()
		return p.is_alive() || p.code == 0
	} $else {
		opener := os.find_abs_path_of_executable('xdg-open') or { return false }
		mut p := os.new_process(opener)
		p.set_args([target])
		p.run()
		return p.is_alive() || p.code == 0
	}
}

pub fn register_desktop_ipc(mut router ipc.Router, mut ctx DesktopIpcContext) {
	router.register('os.info', fn (_ ipc.Message) !string {
		info := osinfo.info()
		return '{"os":${json2.encode(info.os_name)},"arch":${json2.encode(info.arch)},"hostname":${json2.encode(info.hostname)}}'
	})

	router.register('desktop.backend.url', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.supervisor == unsafe { nil } {
			return '{"url":null}'
		}
		st := ctx.supervisor.snapshot()
		pub_url := if ctx.proxy_url_fn != unsafe { nil } {
			ctx.proxy_url_fn()
		} else {
			ctx.supervisor.public_proxy_url
		}
		url := veasel_renderer_backend_url(st, pub_url)
		if url == '' {
			return '{"url":null}'
		}
		return '{"url":${json2.encode(url)}}'
	})

	router.register('desktop.backend.status', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.supervisor == unsafe { nil } {
			return 'null'
		}
		return ctx.supervisor.snapshot_json()
	})

	router.register('desktop.backend.restart', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.supervisor == unsafe { nil } {
			return '{"ok":false}'
		}
		ok := ctx.supervisor.restart()
		return '{"ok":${ok}}'
	})

	router.register('desktop.hub.list', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.hubs == unsafe { nil } {
			return '{"activeHubId":"local","activeHub":${redacted_local_hub_json()},"hubs":[${redacted_local_hub_json()}]}'
		}
		return ctx.hubs.list_json()
	})

	router.register('desktop.hub.upsert', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.hubs == unsafe { nil } {
			return '{"ok":false,"error":"Hub manager is not ready."}'
		}
		m := decode_payload_map(msg.payload)
		id, _ := json_str_field(m, 'id')
		name, _ := json_str_field(m, 'name')
		url, _ := json_str_field(m, 'url')
		token, _ := json_str_field(m, 'token')
		clear_token, _ := json_bool_field(m, 'clearToken')
		res := ctx.hubs.upsert(id, name, url, token, clear_token)
		if !res.ok {
			return '{"ok":false,"error":${json2.encode(res.error)}}'
		}
		active := ctx.hubs.active_target()
		if active.id == res.hub.id && ctx.supervisor != unsafe { nil } {
			ctx.supervisor.switch_hub()
		}
		has_cli := load_cli_saved_token_for_url(res.hub.url, ctx.hubs.current_env(), ctx.hubs.home_dir) != ''
		return '{"ok":true,"updated":${res.updated},"hub":${redacted_hub_profile_json(res.hub, has_cli)}}'
	})

	router.register('desktop.hub.remove', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.hubs == unsafe { nil } {
			return '{"ok":false,"error":"Hub manager is not ready."}'
		}
		m := decode_payload_map(msg.payload)
		id, has_id := json_str_field(m, 'id')
		if !has_id || id.trim_space() == '' {
			return '{"ok":false,"error":"Hub id is required."}'
		}
		prev_active := ctx.hubs.active_target().id
		res := ctx.hubs.remove(id)
		if !res.ok {
			return '{"ok":false,"error":${json2.encode(res.error)},"activeHubId":${json2.encode(res.active_hub_id)}}'
		}
		if prev_active == id.trim_space() && ctx.supervisor != unsafe { nil } {
			ctx.supervisor.switch_hub()
		}
		return '{"ok":true,"activeHubId":${json2.encode(res.active_hub_id)}}'
	})

	router.register('desktop.hub.select', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.hubs == unsafe { nil } {
			return '{"ok":false,"error":"Hub manager is not ready."}'
		}
		m := decode_payload_map(msg.payload)
		id, has_id := json_str_field(m, 'id')
		if !has_id || id.trim_space() == '' {
			return '{"ok":false,"error":"Hub id is required."}'
		}
		res := ctx.hubs.select(id)
		if !res.ok {
			return '{"ok":false,"error":${json2.encode(res.error)},"activeHubId":${json2.encode(res.active_hub_id)}}'
		}
		mut backend_json := 'null'
		if ctx.supervisor != unsafe { nil } {
			ctx.supervisor.switch_hub()
			backend_json = ctx.supervisor.snapshot_json()
		}
		return '{"ok":true,"activeHubId":${json2.encode(res.active_hub_id)},"activeHub":${redacted_active_target_json(res.target)},"backend":${backend_json}}'
	})

	router.register('desktop.secrets.status', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.secrets == unsafe { nil } {
			return '{"available":false,"storage":"Unavailable","names":[],"error":"Credential storage is not ready."}'
		}
		return ctx.secrets.status().to_json()
	})

	router.register('desktop.secrets.set', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.secrets == unsafe { nil } {
			return '{"ok":false,"message":"Credential storage is not ready."}'
		}
		m := decode_payload_map(msg.payload)
		name, has_name := json_str_field(m, 'name')
		value, has_val := json_str_field(m, 'value')
		if !has_name || !has_val {
			return '{"ok":false,"message":"Invalid credential request."}'
		}
		return ctx.secrets.set(name, value).to_json()
	})

	router.register('desktop.secrets.remove', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.secrets == unsafe { nil } {
			return '{"ok":false,"message":"Credential storage is not ready."}'
		}
		m := decode_payload_map(msg.payload)
		name, has_name := json_str_field(m, 'name')
		if !has_name {
			return '{"ok":false,"message":"Invalid environment variable name."}'
		}
		return ctx.secrets.remove(name).to_json()
	})

	router.register('desktop.harness.status', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.harness == unsafe { nil } {
			return 'null'
		}
		return ctx.harness.status().to_json()
	})

	router.register('desktop.harness.recent', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.harness == unsafe { nil } {
			return '[]'
		}
		entries := ctx.harness.recent()
		mut parts := []string{cap: entries.len}
		for entry in entries {
			parts << entry.to_json()
		}
		return '[${parts.join(',')}]'
	})

	router.register('desktop.harness.set', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.harness == unsafe { nil } {
			return '{"ok":false,"error":"unavailable","message":"Harness controller is not ready"}'
		}
		m := decode_payload_map(msg.payload)
		target_path, has_path := json_str_field(m, 'path')
		if !has_path {
			return '{"ok":false,"error":"invalid-path","message":"Expected { path: string }"}'
		}
		create_flag, _ := json_bool_field(m, 'create')
		if create_flag {
			home := if ctx.home_dir != '' { ctx.home_dir } else { os.home_dir() }
			if !is_default_harness_path(target_path, home) {
				return '{"ok":false,"error":"invalid-path","message":"create:true only applies to the default ~/.ai-workspace path"}'
			}
			created := create_default_harness_directory(home)
			if !created.ok {
				err_msg := if created.error != '' {
					created.error
				} else {
					'Could not create the default harness folder.'
				}
				return '{"ok":false,"error":"not-found","message":${json2.encode(err_msg)}}'
			}
			return ctx.harness.set(created.path).to_json()
		}
		return ctx.harness.set(target_path).to_json()
	})

	router.register('desktop.harness.choose', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.harness == unsafe { nil } {
			return '{"ok":false,"error":"unavailable","message":"Harness controller is not ready"}'
		}
		return ctx.harness.choose().to_json()
	})

	router.register('desktop.harness.reset', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.harness == unsafe { nil } {
			return '{"ok":false,"error":"unavailable","message":"Harness controller is not ready"}'
		}
		return ctx.harness.reset().to_json()
	})

	router.register('desktop.dialog.choose_directory', fn [mut ctx] (msg ipc.Message) !string {
		m := decode_payload_map(msg.payload)
		def_path, _ := json_str_field(m, 'defaultPath')
		title, has_title := json_str_field(m, 'title')
		if def_path.len > 4096 || def_path.contains('\0') {
			return '{"path":null}'
		}
		if ctx.choose_dir_fn == unsafe { nil } {
			return '{"path":null}'
		}
		chosen := ctx.choose_dir_fn(def_path, if has_title && title != '' {
			title
		} else {
			'Choose an existing project folder'
		})
		if chosen == '' {
			return '{"path":null}'
		}
		return '{"path":${json2.encode(chosen)}}'
	})

	router.register('desktop.open_path', fn [mut ctx] (msg ipc.Message) !string {
		m := decode_payload_map(msg.payload)
		target, has_target := json_str_field(m, 'path')
		if !has_target {
			return '{"ok":false}'
		}
		mut roots := []string{}
		if roots_any := m['projectRoots'] {
			if roots_any !is []json2.Any {
				return '{"ok":false}'
			}
			for item in roots_any.as_array() {
				if item is string {
					roots << item
				} else {
					return '{"ok":false}'
				}
			}
		}
		if ctx.harness != unsafe { nil } {
			st := ctx.harness.status()
			if st.resolution.path != '' && st.resolution.path !in roots {
				roots << st.resolution.path
			}
		}
		resolved := if is_creative_project_extension(target) || 'projectRoots' in m {
			if roots.len == 0 {
				return '{"ok":false}'
			}
			validate_open_local_path_in_roots(target, roots) or { return '{"ok":false}' }
		} else {
			validate_open_local_path(target) or { return '{"ok":false}' }
		}
		ok := if ctx.open_path_fn != unsafe { nil } {
			ctx.open_path_fn(resolved)
		} else {
			launch_os_opener(resolved)
		}
		return '{"ok":${ok}}'
	})

	router.register('desktop.open_external', fn [mut ctx] (msg ipc.Message) !string {
		m := decode_payload_map(msg.payload)
		target, has_target := json_str_field(m, 'url')
		if !has_target || !is_safe_external_url(target) {
			return '{"ok":false}'
		}
		ok := if ctx.open_external_fn != unsafe { nil } {
			ctx.open_external_fn(target)
		} else {
			default_open_external_url(target)
		}
		return '{"ok":${ok}}'
	})

	router.register('desktop.pty.list', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.pty == unsafe { nil } {
			return '[]'
		}
		return ctx.pty.list_json()
	})

	router.register('desktop.pty.tail', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.pty == unsafe { nil } {
			return '{"tail":""}'
		}
		m := decode_payload_map(msg.payload)
		id, has_id := json_str_field(m, 'id')
		if !has_id || id == '' {
			return '{"tail":""}'
		}
		return '{"tail":${json2.encode(ctx.pty.tail(id))}}'
	})

	router.register('desktop.pty.engine_status', fn (_ ipc.Message) !string {
		return pty_vt_engine_status().to_json()
	})

	router.register('desktop.pty.snapshot', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.pty == unsafe { nil } {
			return 'null'
		}
		m := decode_payload_map(msg.payload)
		id, has_id := json_str_field(m, 'id')
		if !has_id || id == '' {
			return 'null'
		}
		include_cells, _ := json_bool_field(m, 'includeCells')
		since_seq, has_since, since_valid := json_strict_positive_int(m, 'sinceSeq')
		if has_since && !since_valid {
			return 'null'
		}
		snap := if has_since {
			ctx.pty.snapshot_diff(id, u64(since_seq), include_cells) or { return 'null' }
		} else {
			ctx.pty.snapshot(id, include_cells) or { return 'null' }
		}
		return snap.to_json()
	})

	router.register('desktop.pty.encode_key', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.pty == unsafe { nil } {
			return '{"ok":false,"data":"","bytes":[]}'
		}
		m := decode_payload_map(msg.payload)
		id, has_id := json_str_field(m, 'id')
		key, has_key := json_str_field(m, 'key')
		utf8, has_utf8 := json_str_field(m, 'utf8')
		if !has_id || id == '' || ((!has_key || key == '') && (!has_utf8 || utf8 == '')) {
			return '{"ok":false,"data":"","bytes":[]}'
		}
		action, has_action := json_str_field(m, 'action')
		if has_action && action !in ['press', 'repeat', 'release'] {
			return '{"ok":false,"data":"","bytes":[]}'
		}
		mut mods := []string{}
		if mods_any := m['mods'] {
			if !(mods_any is []json2.Any) {
				return '{"ok":false,"data":"","bytes":[]}'
			}
			for item in mods_any.as_array() {
				if item is string {
					mods << item
				} else {
					return '{"ok":false,"data":"","bytes":[]}'
				}
			}
		}
		composing, _ := json_bool_field(m, 'composing')
		write_flag, _ := json_bool_field(m, 'write')
		unshifted_cp, has_cp_key, cp_valid := json_strict_positive_int(m, 'unshiftedCodepoint')
		if has_cp_key && !cp_valid {
			return '{"ok":false,"data":"","bytes":[]}'
		}
		encoded := ctx.pty.encode_key(id, PtyVtKeyInput{
			key:                 key
			action:              if has_action { action } else { 'press' }
			mods:                mods
			utf8:                utf8
			composing:           composing
			unshifted_codepoint: if has_cp_key { unshifted_cp } else { 0 }
		}) or { return '{"ok":false,"data":"","bytes":[]}' }
		data_str := encoded.bytestr()
		if write_flag && encoded.len > 0 {
			ctx.pty.write(id, data_str)
		}
		mut byte_parts := []string{cap: encoded.len}
		for b in encoded {
			byte_parts << '${b}'
		}
		return '{"ok":true,"data":${json2.encode(data_str)},"bytes":[${byte_parts.join(',')}]}'
	})

	router.register('desktop.pty.create', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.pty == unsafe { nil } {
			return 'null'
		}
		m := decode_payload_map(msg.payload)
		if m.len == 0 {
			return 'null'
		}
		agent, has_agent := json_str_field(m, 'agent')
		cmd, has_cmd := json_str_field(m, 'cmd')
		if !has_agent || agent.trim_space() == '' || !has_cmd || cmd.trim_space() == '' {
			return 'null'
		}
		mut args := []string{}
		if args_any := m['args'] {
			if !(args_any is []json2.Any) {
				return 'null'
			}
			for item in args_any.as_array() {
				if item is string {
					args << item
				} else {
					return 'null'
				}
			}
		}
		cwd, has_cwd := json_str_field(m, 'cwd')
		if 'cwd' in m && !has_cwd {
			return 'null'
		}
		person_id, has_person := json_str_field(m, 'personId')
		if 'personId' in m && (!has_person || !is_valid_person_id(person_id)) {
			return 'null'
		}
		agent_session_id, has_asid := json_str_field(m, 'agentSessionId')
		if 'agentSessionId' in m && (!has_asid || !is_valid_agent_session_id(agent_session_id)) {
			return 'null'
		}
		session_workspace, has_sw := json_str_field(m, 'sessionWorkspace')
		if 'sessionWorkspace' in m
			&& (!has_sw || session_workspace.trim_space() == '' || session_workspace.len > 4096) {
			return 'null'
		}
		project_id, has_proj := json_str_field(m, 'projectId')
		if 'projectId' in m && (!has_proj || project_id.len > 256) {
			return 'null'
		}
		provider, has_prov := json_str_field(m, 'provider')
		if 'provider' in m && (!has_prov || provider.len > 64) {
			return 'null'
		}
		model, has_model := json_str_field(m, 'model')
		if 'model' in m && (!has_model || model.len > 256) {
			return 'null'
		}
		max_secs, has_ms_key, ms_valid := json_strict_positive_int(m, 'maxSeconds')
		if has_ms_key && (!ms_valid || max_secs > max_pty_budget_seconds) {
			return 'null'
		}
		cols, has_cols_key, cols_valid := json_strict_positive_int(m, 'cols')
		if has_cols_key && !cols_valid {
			return 'null'
		}
		rows, has_rows_key, rows_valid := json_strict_positive_int(m, 'rows')
		if has_rows_key && !rows_valid {
			return 'null'
		}
		engine, has_engine := json_str_field(m, 'engine')
		if 'engine' in m && (!has_engine || engine !in ['', 'auto', 'witty', 'legacy']) {
			return 'null'
		}

		info := ctx.pty.create(PtyCreateOptions{
			agent:             agent
			person_id:         person_id
			agent_session_id:  agent_session_id
			session_workspace: session_workspace
			project_id:        project_id
			provider:          provider
			model:             model
			cmd:               cmd
			args:              args
			cwd:               cwd
			has_max_seconds:   has_ms_key
			max_seconds:       max_secs
			cols:              if has_cols_key { cols } else { 120 }
			rows:              if has_rows_key { rows } else { 30 }
			engine:            engine
		}) or { return 'null' }
		return info.to_json()
	})

	router.register('desktop.pty.write', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.pty == unsafe { nil } {
			return '{"ok":false}'
		}
		m := decode_payload_map(msg.payload)
		id, has_id := json_str_field(m, 'id')
		data, has_data := json_str_field(m, 'data')
		if !has_id || !has_data {
			return '{"ok":false}'
		}
		return '{"ok":${ctx.pty.write(id, data)}}'
	})

	router.register('desktop.pty.resize', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.pty == unsafe { nil } {
			return '{"ok":false}'
		}
		m := decode_payload_map(msg.payload)
		id, has_id := json_str_field(m, 'id')
		cols, has_cols, cols_ok := json_strict_positive_int(m, 'cols')
		rows, has_rows, rows_ok := json_strict_positive_int(m, 'rows')
		if !has_id || !has_cols || !cols_ok || !has_rows || !rows_ok {
			return '{"ok":false}'
		}
		return '{"ok":${ctx.pty.resize(id, cols, rows)}}'
	})

	router.register('desktop.pty.signal', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.pty == unsafe { nil } {
			return '{"ok":false}'
		}
		m := decode_payload_map(msg.payload)
		id, has_id := json_str_field(m, 'id')
		sig, has_sig := json_str_field(m, 'signal')
		if !has_id || !has_sig || sig !in ['int', 'term', 'kill'] {
			return '{"ok":false}'
		}
		return '{"ok":${ctx.pty.signal(id, sig)}}'
	})

	router.register('desktop.pty.close', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.pty == unsafe { nil } {
			return '{"ok":false}'
		}
		m := decode_payload_map(msg.payload)
		id, has_id := json_str_field(m, 'id')
		if !has_id || id == '' {
			return '{"ok":false}'
		}
		return '{"ok":${ctx.pty.close(id)}}'
	})

	router.register('desktop.clipboard.read', fn [mut ctx] (_ ipc.Message) !string {
		res := if ctx.clipboard_read_fn != unsafe { nil } {
			ctx.clipboard_read_fn() or { webview.ClipboardText{} }
		} else {
			webview.read_clipboard_text() or { webview.ClipboardText{} }
		}
		return '{"hasText":${res.has_text},"text":${json2.encode(res.text)}}'
	})

	router.register('desktop.clipboard.write', fn [mut ctx] (msg ipc.Message) !string {
		m := decode_payload_map(msg.payload)
		text, has_text := json_str_field(m, 'text')
		if !has_text {
			return '{"ok":false}'
		}
		if ctx.clipboard_write_fn != unsafe { nil } {
			ctx.clipboard_write_fn(text) or { return '{"ok":false}' }
		} else {
			webview.write_clipboard_text(text) or { return '{"ok":false}' }
		}
		return '{"ok":true}'
	})

	router.register('desktop.deep_link.current', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.deep_links == unsafe { nil } {
			return '{"urls":[]}'
		}
		urls := ctx.deep_links.get_current()
		mut parts := []string{cap: urls.len}
		for u in urls {
			parts << json2.encode(u)
		}
		return '{"urls":[${parts.join(',')}]}'
	})

	router.register('desktop.notify', fn [mut ctx] (msg ipc.Message) !string {
		m := decode_payload_map(msg.payload)
		title, has_title := json_str_field(m, 'title')
		body, has_body := json_str_field(m, 'body')
		if !has_title || !has_body {
			return '{"ok":false}'
		}
		if ctx.notify_fn != unsafe { nil } {
			ctx.notify_fn(title, body) or { return '{"ok":false}' }
		} else {
			_ := webview.show_notification(title: title, body: body) or { return '{"ok":false}' }
		}
		return '{"ok":true}'
	})

	router.register('desktop.deep_link.current', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.deep_links == unsafe { nil } {
			return '{"urls":[]}'
		}
		urls := ctx.deep_links.get_current()
		mut parts := []string{cap: urls.len}
		for u in urls {
			parts << json2.encode(u)
		}
		return '{"urls":[${parts.join(',')}]}'
	})

	router.register('desktop.window.get_state', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.window_bounds_fn == unsafe { nil } {
			return '{"x":0,"y":0,"width":1440,"height":900}'
		}
		bounds := ctx.window_bounds_fn() or { return '{"x":0,"y":0,"width":1440,"height":900}' }
		return '{"x":${bounds.x},"y":${bounds.y},"width":${bounds.width},"height":${bounds.height}}'
	})

	router.register('desktop.tray.status', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.tray_status_fn == unsafe { nil } {
			return '{"enabled":false,"active":false,"closeToTray":false}'
		}
		return ctx.tray_status_fn()
	})

	router.register('desktop.tray.set_close_to_tray', fn [mut ctx] (msg ipc.Message) !string {
		if ctx.tray_set_close_to_tray_fn == unsafe { nil } {
			return '{"ok":false,"closeToTray":false}'
		}
		m := decode_payload_map(msg.payload)
		enabled, has_enabled := json_bool_field(m, 'enabled')
		if !has_enabled {
			return '{"ok":false,"closeToTray":false}'
		}
		ok := ctx.tray_set_close_to_tray_fn(enabled)
		return '{"ok":${ok},"closeToTray":${enabled}}'
	})

	router.register('desktop.app.quit', fn [mut ctx] (_ ipc.Message) !string {
		if ctx.quit_app_fn == unsafe { nil } {
			return '{"ok":false}'
		}
		ok := ctx.quit_app_fn()
		return '{"ok":${ok}}'
	})
}
