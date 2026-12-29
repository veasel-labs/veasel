module main

import os
import vulpi.ipc
import vulpi.webview

struct IpcMemoryTestVault {
mut:
	data map[string]string
}

fn (v IpcMemoryTestVault) probe() (bool, string) {
	return true, 'Test Keyring'
}

fn (v IpcMemoryTestVault) get(key string) !webview.CredentialValue {
	if val := v.data[key] {
		return webview.CredentialValue{
			found: true
			value: val
		}
	}
	return webview.CredentialValue{
		found: false
	}
}

fn (mut v IpcMemoryTestVault) set(key string, value string) ! {
	v.data[key] = value
}

fn (mut v IpcMemoryTestVault) delete(key string) ! {
	v.data.delete(key)
}

fn dispatch_cmd(mut router ipc.Router, cmd string, payload string) string {
	res := router.dispatch(ipc.Message{
		command: cmd
		payload: payload
	}) or { panic('command ${cmd} failed: ${err.msg()}') }
	return res
}

@[heap]
struct IpcTestRecorder {
mut:
	opened_paths  []string
	opened_urls   []string
	notified      []string
	clipboard_buf string = 'initial'
}

fn test_ipc_handlers_validation_and_dispatch() {
	tmp := os.join_path(os.temp_dir(), 'veasel-ipc-test-${os.getpid()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	sample_file := os.join_path(tmp, 'note.md')
	os.write_file(sample_file, '# hello\n') or { panic(err) }

	mut rec := &IpcTestRecorder{}

	mut pty := new_pty_service(fn [tmp] () string {
		return tmp
	}, tmp)
	defer { pty.dispose() }

	mut h_store := new_harness_store(harness_store_path(tmp))
	mut h_ctrl := new_harness_controller(mut h_store, tmp, tmp)
	mut sec := new_mcp_secret_store(mcp_secret_index_path(tmp), IpcMemoryTestVault{})

	mut ctx := &DesktopIpcContext{
		harness:            h_ctrl
		secrets:            sec
		pty:                pty
		home_dir:           tmp
		choose_dir_fn:      fn [tmp] (_ string, _ string) string {
			return tmp
		}
		open_path_fn:       fn [mut rec] (p string) bool {
			rec.opened_paths << p
			return true
		}
		open_external_fn:   fn [mut rec] (u string) bool {
			rec.opened_urls << u
			return true
		}
		clipboard_read_fn:  fn [rec] () !webview.ClipboardText {
			return webview.ClipboardText{
				has_text: rec.clipboard_buf != ''
				text:     rec.clipboard_buf
			}
		}
		clipboard_write_fn: fn [mut rec] (t string) ! {
			rec.clipboard_buf = t
		}
		notify_fn:          fn [mut rec] (title string, body string) ! {
			rec.notified << '${title}:${body}'
		}
		window_bounds_fn:   fn () !webview.WindowBounds {
			return webview.WindowBounds{
				x:      12
				y:      34
				width:  1280
				height: 800
			}
		}
	}

	mut router := ipc.new_router()
	register_desktop_ipc(mut router, mut ctx)

	// os.info + window.get_state
	assert dispatch_cmd(mut router, 'os.info', '{}').contains('"os":')
	assert dispatch_cmd(mut router, 'desktop.window.get_state', '{}') == '{"x":12,"y":34,"width":1280,"height":800}'

	// secrets CRUD
	assert dispatch_cmd(mut router, 'desktop.secrets.set', '{"name":"MY_KEY","value":"v123"}') == '{"ok":true}'
	assert dispatch_cmd(mut router, 'desktop.secrets.status', '{}').contains('"MY_KEY"')
	assert dispatch_cmd(mut router, 'desktop.secrets.remove', '{"name":"MY_KEY"}') == '{"ok":true}'

	// open_external rejects dangerous schemes
	assert dispatch_cmd(mut router, 'desktop.open_external', '{"url":"javascript:alert(1)"}') == '{"ok":false}'
	assert dispatch_cmd(mut router, 'desktop.open_external', '{"url":"file:///etc/passwd"}') == '{"ok":false}'
	assert dispatch_cmd(mut router, 'desktop.open_external', '{"url":"https://veasel.dev/docs"}') == '{"ok":true}'
	assert rec.opened_urls == ['https://veasel.dev/docs']

	// open_path rejects empty/NUL/relative/missing/executable extensions, allows valid path callback
	assert dispatch_cmd(mut router, 'desktop.open_path', '{"path":""}') == '{"ok":false}'
	assert dispatch_cmd(mut router, 'desktop.open_path', '{"path":"relative/note.md"}') == '{"ok":false}'
	assert dispatch_cmd(mut router, 'desktop.open_path', '{"path":"${os.join_path(tmp, 'missing.md').replace('\\', '\\\\')}"}') == '{"ok":false}'
	for ext in ['.sh', '.exe', '.bat', '.cmd', '.ps1', '.vbs', '.appimage', '.desktop', '.command'] {
		bad_file := os.join_path(tmp, 'payload${ext}')
		os.write_file(bad_file, 'echo nope\n') or { panic(err) }
		assert dispatch_cmd(mut router, 'desktop.open_path', '{"path":"${bad_file.replace('\\', '\\\\')}"}') == '{"ok":false}'
	}
	$if !windows {
		target_sh := os.join_path(tmp, 'payload.sh')
		disguised_link := os.join_path(tmp, 'readme.txt')
		os.symlink(target_sh, disguised_link) or { panic(err) }
		assert dispatch_cmd(mut router, 'desktop.open_path', '{"path":"${disguised_link.replace('\\', '\\\\')}"}') == '{"ok":false}'
	}
	assert dispatch_cmd(mut router, 'desktop.open_path', '{"path":"${sample_file.replace('\\', '\\\\')}"}') == '{"ok":true}'
	assert rec.opened_paths == [os.real_path(sample_file)]

	// dialog + clipboard + notify
	assert dispatch_cmd(mut router, 'desktop.dialog.choose_directory', '{"defaultPath":"${tmp.replace('\\', '\\\\')}"}').contains('"path":')
	assert dispatch_cmd(mut router, 'desktop.clipboard.write', '{"text":"copied"}') == '{"ok":true}'
	assert dispatch_cmd(mut router, 'desktop.clipboard.read', '{}') == '{"hasText":true,"text":"copied"}'
	assert dispatch_cmd(mut router, 'desktop.notify', '{"title":"Done","body":"Task complete"}') == '{"ok":true}'
	assert rec.notified == ['Done:Task complete']

	// pty.create validation rejects bad personId / zero cols / missing agent / non-shell cmd / -c flags
	assert dispatch_cmd(mut router, 'desktop.pty.create', '{"agent":"","cmd":"sh"}') == 'null'
	assert dispatch_cmd(mut router, 'desktop.pty.create', '{"agent":"sh","cmd":"sh","personId":"../bad"}') == 'null'
	assert dispatch_cmd(mut router, 'desktop.pty.create', '{"agent":"sh","cmd":"sh","cols":0}') == 'null'
	assert dispatch_cmd(mut router, 'desktop.pty.create', '{"agent":"shell","cmd":"curl","args":["https://example.com"]}') == 'null'
	assert dispatch_cmd(mut router, 'desktop.pty.create', '{"agent":"shell","cmd":"/bin/sh","args":["-c","id"]}') == 'null'
	assert dispatch_cmd(mut router, 'desktop.pty.signal', '{"id":"x","signal":"bad"}') == '{"ok":false}'
}

fn test_validate_open_local_path_rejects_null_bytes_and_directories() {
	tmp := os.join_path(os.temp_dir(), 'veasel-open-path-${os.getpid()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	if _ := validate_open_local_path('${tmp}\0/note.md') {
		assert false, 'expected NUL byte path to be rejected'
	}
	if _ := validate_open_local_path(tmp) {
		assert false, 'expected directory path to be rejected'
	}
	assert has_blocked_open_path_extension('/tmp/Install.AppImage')
	assert has_blocked_open_path_extension('/tmp/run.SH')
	for ext in ['.lnk', '.url', '.js', '.mjs', '.cjs', '.pkg', '.dmg', '.bash', '.zsh', '.run'] {
		assert has_blocked_open_path_extension('/tmp/payload${ext}')
	}
	assert has_blocked_open_path_extension('C:\\temp\\payload.exe.')
	assert has_blocked_open_path_extension('C:\\temp\\payload.bat . ')
	assert !has_blocked_open_path_extension('/tmp/notes.md')
	for ext in ['.kdenlive', '.blend', '.svg', '.kra', '.xcf', '.rpp', '.aup3'] {
		assert is_creative_project_extension('/tmp/project${ext}')
	}
	assert !is_creative_project_extension('/tmp/art.px.js')
	assert has_blocked_open_path_extension('/tmp/art.px.js')

	creative_root := os.join_path(tmp, 'creative-proj')
	outside_root := os.join_path(tmp, 'outside-proj')
	os.mkdir_all(creative_root) or { panic(err) }
	os.mkdir_all(outside_root) or { panic(err) }
	kdenlive_file := os.join_path(creative_root, 'master.kdenlive')
	outside_kdenlive := os.join_path(outside_root, 'secret.kdenlive')
	px_js_file := os.join_path(creative_root, 'hero.px.js')
	os.write_file(kdenlive_file, '<mlt/>') or { panic(err) }
	os.write_file(outside_kdenlive, '<mlt/>') or { panic(err) }
	os.write_file(px_js_file, 'export default {}') or { panic(err) }

	resolved_creative := validate_open_local_path_in_roots(kdenlive_file, [creative_root]) or {
		panic(err)
	}
	assert resolved_creative == os.real_path(kdenlive_file)
	if _ := validate_open_local_path_in_roots(outside_kdenlive, [creative_root]) {
		assert false, 'expected outside creative file to be rejected'
	}
	if _ := validate_open_local_path_in_roots(px_js_file, [creative_root]) {
		assert false, 'expected .px.js to stay blocked even inside creative root'
	}
	if _ := validate_open_local_path_in_roots(kdenlive_file, []string{}) {
		assert false, 'expected creative project extension without projectRoots to fail closed'
	}

	// When ctx.harness is nil and projectRoots is omitted (or empty), creative extensions and
	// explicit projectRoots calls must fail closed rather than bypassing containment.
	mut rec2 := &IpcTestRecorder{}
	mut no_harness_ctx := &DesktopIpcContext{
		home_dir:     tmp
		open_path_fn: fn [mut rec2] (p string) bool {
			rec2.opened_paths << p
			return true
		}
	}
	mut router := ipc.new_router()
	register_desktop_ipc(mut router, mut no_harness_ctx)
	assert dispatch_cmd(mut router, 'desktop.open_path', '{"path":"${kdenlive_file.replace('\\', '\\\\')}"}') == '{"ok":false}'
	note_file := os.join_path(creative_root, 'notes.md')
	os.write_file(note_file, '# notes\n') or { panic(err) }
	assert dispatch_cmd(mut router, 'desktop.open_path', '{"path":"${note_file.replace('\\', '\\\\')}","projectRoots":[]}') == '{"ok":false}'
	assert dispatch_cmd(mut router, 'desktop.open_path', '{"path":"${kdenlive_file.replace('\\', '\\\\')}","projectRoots":["${creative_root.replace('\\', '\\\\')}"]}') == '{"ok":true}'
	assert rec2.opened_paths == [os.real_path(kdenlive_file)]
}

fn test_tray_and_quit_ipc_commands() {
	mut close_to_tray := true
	mut quit_called := false
	close_ptr := &close_to_tray
	quit_ptr := &quit_called

	mut ctx := &DesktopIpcContext{
		tray_status_fn:            fn [close_ptr] () string {
			v := unsafe { *close_ptr }
			return '{"enabled":true,"active":true,"closeToTray":${v}}'
		}
		tray_set_close_to_tray_fn: fn [close_ptr] (enabled bool) bool {
			unsafe {
				*close_ptr = enabled
			}
			return true
		}
		quit_app_fn:               fn [quit_ptr] () bool {
			unsafe {
				*quit_ptr = true
			}
			return true
		}
	}
	mut router := ipc.new_router()
	register_desktop_ipc(mut router, mut ctx)
	assert dispatch_cmd(mut router, 'desktop.tray.status', '{}') == '{"enabled":true,"active":true,"closeToTray":true}'
	assert dispatch_cmd(mut router, 'desktop.tray.set_close_to_tray', '{"enabled":false}') == '{"ok":true,"closeToTray":false}'
	assert !close_to_tray
	assert dispatch_cmd(mut router, 'desktop.tray.status', '{}') == '{"enabled":true,"active":true,"closeToTray":false}'
	assert dispatch_cmd(mut router, 'desktop.app.quit', '{}') == '{"ok":true}'
	assert quit_called
}
