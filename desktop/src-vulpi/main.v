module main

import os
import sync
import time
import vulpi.capabilities
import vulpi.ipc
import vulpi.plugins.deep_link
import vulpi.plugins.osinfo
import vulpi.plugins.storage
import vulpi.webview
import json2

pub const desktop_app_version = '1.47.5'

const embedded_capabilities_json = $embed_file('../capabilities/default.json').to_string()

fn resolve_resources_dir(exe_dir string) string {
	env_res := os.getenv('VULPI_RESOURCES_DIR').trim_space()
	if env_res != '' && os.is_dir(env_res) {
		return env_res
	}
	if exe_dir != '' {
		cands := [
			os.join_path(exe_dir, 'resources', 'dist'),
			os.join_path(exe_dir, 'resources'),
			os.join_path(exe_dir, '..', 'Resources', 'dist'),
			os.join_path(exe_dir, '..', 'Resources'),
			os.join_path(exe_dir, '..', 'share', 'veasel-desktop', 'dist'),
			os.join_path(exe_dir, '..', 'share', 'veasel-desktop', 'resources'),
		]
		for c in cands {
			if os.is_dir(c) {
				return os.real_path(c)
			}
		}
	}
	return ''
}

fn load_desktop_manifest() !capabilities.ManifestConfig {
	if embedded_capabilities_json.trim_space() != '' {
		return capabilities.load_manifest_json(embedded_capabilities_json)
	}
	disk_path := os.join_path(os.getwd(), 'capabilities', 'default.json')
	if os.is_file(disk_path) {
		raw := os.read_file(disk_path)!
		return capabilities.load_manifest_json(raw)
	}
	return error('missing desktop capabilities manifest')
}

fn build_desktop_permissions(manifest capabilities.ManifestConfig, renderer_origin string) capabilities.PermissionSet {
	mut perms := capabilities.new_permission_set()
	for win in manifest.windows {
		win_id := if win.id != '' { win.id } else { 'main' }
		for rule in win.allow {
			if rule.effect == 'deny' || rule.command == '' {
				continue
			}
			mut scopes := []string{cap: rule.scopes.len + 1}
			scopes << renderer_origin
			for s in rule.scopes {
				if s != '' && s !in scopes {
					scopes << s
				}
			}
			perms.grant(capabilities.Capability{
				window:  win_id
				command: rule.command
				scopes:  scopes
			})
		}
	}
	return perms
}

fn desktop_app_menu() []webview.MenuItem {
	return [
		webview.MenuItem{
			kind:     .submenu
			label:    'Veasel'
			children: [
				webview.MenuItem{
					kind:  .action
					id:    'app.restart-backend'
					label: 'Restart Backend'
				},
				webview.MenuItem{
					kind: .separator
				},
				webview.MenuItem{
					kind:  .action
					id:    'app.quit'
					label: 'Quit Veasel'
				},
			]
		},
	]
}

fn install_app_menu(mut view webview.WebView, items []webview.MenuItem) {
	$if linux {
		if mut view is webview.LinuxWebView {
			view.set_menu(items) or {}
		}
	} $else $if darwin {
		if mut view is webview.DarwinWebView {
			view.set_menu(items) or {}
		}
	} $else $if windows {
		if mut view is webview.WindowsWebView {
			view.set_menu(items) or {}
		}
	}
}

fn close_desktop_view(mut view webview.WebView) {
	$if linux {
		if mut view is webview.LinuxWebView {
			view.close()
		}
	} $else $if darwin {
		if mut view is webview.DarwinWebView {
			view.close()
		}
	} $else $if windows {
		if mut view is webview.WindowsWebView {
			view.close()
		}
	}
}

fn emit_to_view_on_main(view_ptr &webview.WebView, closed_mu &sync.Mutex, closed_flag &bool, event string, payload_json string) {
	if view_ptr == unsafe { nil } {
		return
	}
	webview.dispatch_main(fn [view_ptr, closed_mu, closed_flag, event, payload_json] () {
		unsafe {
			closed_mu.lock()
			is_closed := *closed_flag
			closed_mu.unlock()
			if is_closed {
				return
			}
			webview.emit_event(*view_ptr, event, payload_json) or {}
		}
	}) or {}
}

fn print_help() {
	println('veasel-desktop ${desktop_app_version}')
	println('Usage: veasel-desktop [options]')
	println('Options:')
	println('  --version, -v            Print version and exit')
	println('  --help, -h               Print this help and exit')
	println('  --headless-check         Validate embedded assets and manifest')
	println('  --extract-web-dir <dir>  Extract web UI assets into <dir> and exit')
	println('  --remote <url>           Connect to a remote Veasel hub (https:// or loopback http://)')
	println('  --remote-token <token>   Bearer token for --remote (or VEASEL_REMOTE_TOKEN)')
	println('  --hub <id-or-name>       Select a saved hub profile on startup')
}

fn main() {
	args := os.args[1..]
	if '--version' in args || '-v' in args {
		println('veasel-desktop ${desktop_app_version}')
		return
	}
	if '--help' in args || '-h' in args {
		print_help()
		return
	}
	if '--headless-check' in args {
		assets := resolve_dist_assets()
		manifest := load_desktop_manifest() or {
			eprintln('manifest error: ${err.msg()}')
			exit(1)
		}
		println('{"ok":true,"version":"${desktop_app_version}","assets":${assets.len},"windows":${manifest.windows.len}}')
		return
	}
	do_extract, extract_dir := parse_extract_web_dir_arg(args) or {
		eprintln('extract-web-dir error: ${err.msg()}')
		exit(2)
	}
	if do_extract {
		assets := resolve_dist_assets()
		count := extract_web_assets_to_dir(assets, extract_dir) or {
			eprintln('failed to extract web assets: ${err.msg()}')
			exit(1)
		}
		println('Extracted ${count} web assets to ${extract_dir}')
		return
	}
	launch_remote := parse_remote_launch_options(args, os.environ()) or {
		eprintln('remote hub error: ${err.msg()}')
		exit(2)
	}

	dirs := osinfo.standard_dirs()
	user_data_dir := os.join_path(dirs.data_dir, 'veasel-desktop')
	os.mkdir_all(user_data_dir) or {
		eprintln('failed to create user data dir ${user_data_dir}: ${err.msg()}')
		exit(1)
	}

	mut has_instance_guard := false
	mut instance_claim := webview.InstanceClaim{}
	if os.getenv('VEASEL_ALLOW_MULTI_INSTANCE') != '1' {
		claim := webview.claim_instance(desktop_credential_app_id) or {
			webview.InstanceClaim{
				acquired: true
			}
		}
		if !claim.acquired {
			// Wake up the already-running instance (for example when hidden in system tray).
			mut wake_urls := []string{}
			for a in args {
				if a.starts_with('veasel://') {
					wake_urls << a
				}
			}
			if wake_urls.len == 0 {
				wake_urls << 'veasel://show'
			}
			webview.forward_deep_links(desktop_credential_app_id, wake_urls) or {}
			eprintln('Veasel Desktop is already running.')
			return
		}
		instance_claim = claim
		has_instance_guard = true
	}
	defer {
		if has_instance_guard {
			instance_claim.guard.close()
		}
	}

	exe_path := os.executable()
	exe_dir := if exe_path != '' { os.dir(os.real_path(exe_path)) } else { os.getwd() }
	resources_dir := resolve_resources_dir(exe_dir)

	bounds_dir := os.join_path(user_data_dir, 'window-state')
	mut has_bounds_store := true
	os.mkdir_all(bounds_dir) or { has_bounds_store = false }
	mut bounds_store := storage.new_store(bounds_dir) or {
		has_bounds_store = false
		storage.Store{}
	}
	mut initial_w := 1440
	mut initial_h := 900
	mut has_saved_bounds := false
	mut saved_bounds := webview.WindowBounds{}
	if has_bounds_store {
		if loaded := webview.load_window_bounds(bounds_store, 'main') {
			saved_bounds = loaded
			has_saved_bounds = true
			if loaded.width > 200 {
				initial_w = loaded.width
			}
			if loaded.height > 200 {
				initial_h = loaded.height
			}
		}
	}

	home_dir := os.home_dir()
	veasel_data_dir := canonical_veasel_data_dir(os.environ(), home_dir)
	mut hub_mgr := new_hub_manager(desktop_hubs_path(veasel_data_dir), home_dir)
	hub_mgr.apply_launch_options(launch_remote) or {
		eprintln('remote hub error: ${err.msg()}')
		exit(2)
	}
	mut secrets := new_mcp_secret_store(mcp_secret_index_path(user_data_dir), new_vulpi_secret_vault(desktop_credential_app_id))
	mut h_store := new_harness_store(harness_store_path(user_data_dir))
	mut harness_ctrl := new_harness_controller(mut h_store, home_dir, user_data_dir)

	dev_url := os.getenv('ATK_DESKTOP_DEV_URL').trim_space()
	mut proxy := &ProxyServer(unsafe { nil })
	mut renderer_url := dev_url

	mut closed_mu := sync.new_mutex()
	mut closed_flag := false

	mut supervisor := &BackendSupervisor(unsafe { nil })
	supervisor = new_backend_supervisor(BackendSupervisorOptions{
		user_data_dir:            user_data_dir
		resources_dir:            resources_dir
		exe_dir:                  exe_dir
		working_directory_fn:     fn [mut harness_ctrl] () string {
			return harness_ctrl.resolve().path
		}
		resolve_secrets_fn:       fn [mut secrets] () map[string]string {
			return secrets.environment()
		}
		resolve_cleared_names_fn: fn [mut secrets] () []string {
			return secrets.managed_names()
		}
		resolve_harness_fn:       fn [mut harness_ctrl] () HarnessResolution {
			return harness_ctrl.resolve()
		}
		resolve_hub_fn:           fn [mut hub_mgr] () ActiveHubTarget {
			return hub_mgr.active_target()
		}
	})

	harness_ctrl.get_supervisor = fn [mut supervisor] () ?HarnessSupervisor {
		return HarnessSupervisor(supervisor)
	}
	harness_ctrl.choose_directory = fn (default_path string) string {
		_ = default_path
		res := webview.pick_path(
			kind:  .folder
			title: 'Choose harness folder'
		) or { return '' }
		if res.cancelled {
			return ''
		}
		return res.path
	}

	if renderer_url == '' {
		assets := resolve_dist_assets()
		if assets.len == 0 || 'index.html' !in assets {
			eprintln('Renderer dist assets missing (expected dist/index.html or -d vulpi_embedded build)')
			exit(1)
		}
		proxy = start_proxy_server(assets, ProxyServerOptions{
			auth_fn: fn [mut supervisor] () string {
				tok := supervisor.api_token()
				return if tok != '' { 'Bearer ${tok}' } else { '' }
			}
		}) or {
			eprintln('Failed to start loopback renderer proxy: ${err.msg()}')
			exit(1)
		}
		renderer_url = proxy.url
		supervisor.set_public_proxy_url(proxy.url)
	} else {
		supervisor.set_public_proxy_url(dev_url)
	}

	defer {
		if proxy != unsafe { nil } {
			proxy.close()
		}
	}

	mut pty_svc := new_pty_service(fn [mut harness_ctrl] () string {
		return harness_ctrl.resolve().path
	}, home_dir)

	mut dl_mgr := deep_link.new_manager([
		deep_link.SchemeRule{
			scheme: 'veasel'
		},
	]) or {
		eprintln('Failed to initialize deep-link manager: ${err.msg()}')
		pty_svc.dispose()
		supervisor.stop()
		exit(1)
	}
	dl_mgr.record_cold_start(args)

	manifest := load_desktop_manifest() or {
		eprintln('Failed to load capability manifest: ${err.msg()}')
		exit(1)
	}
	origin := webview.extract_origin(renderer_url)
	if origin == '' {
		eprintln('Invalid renderer origin ${renderer_url}')
		exit(1)
	}
	perms := build_desktop_permissions(manifest, origin)

	webview.ensure_display() or {
		eprintln('Display unavailable: ${err.msg()}')
		pty_svc.dispose()
		supervisor.stop()
		exit(1)
	}

	mut view_box := webview.create(
		title:                   'Veasel'
		url:                     renderer_url
		width:                   initial_w
		height:                  initial_h
		allow_remote_navigation: false
	) or {
		eprintln('Failed to create native window: ${err.msg()}')
		pty_svc.dispose()
		supervisor.stop()
		exit(1)
	}

	if has_saved_bounds {
		webview.restore_window_bounds(view_box, saved_bounds) or {}
	}
	install_app_menu(mut view_box, desktop_app_menu())

	smoke_status_file := os.getenv('VEASEL_SMOKE_STATUS_FILE').trim_space()
	tray_disabled := os.getenv('VEASEL_DISABLE_TRAY') == '1' || smoke_status_file != ''
		|| os.getenv('CI') == 'true'
	use_tray := !tray_disabled
	mut tray_ctrl := new_tray_controller(supervisor, user_data_dir, use_tray)

	closed_ptr := unsafe { &closed_flag }
	view_ptr := &view_box

	tray_ctrl.on_navigate = fn [view_ptr, mut closed_mu, closed_ptr] (route string) {
		payload := '{"route":${json2.encode(route)}}'
		emit_to_view_on_main(view_ptr, closed_mu, closed_ptr, 'atk:tray-navigate',
			payload)
	}
	tray_ctrl.on_before_quit = fn [has_bounds_store, bounds_store, view_ptr] () {
		if has_bounds_store {
			if final_bounds := webview.capture_window_bounds(unsafe { *view_ptr }) {
				webview.save_window_bounds(bounds_store, 'main', final_bounds) or {}
			}
		}
	}

	supervisor.options.on_state_fn = fn [mut proxy, mut supervisor, mut tray_ctrl, view_ptr, mut closed_mu, closed_ptr, smoke_status_file, dev_url] (state_json string) {
		if proxy != unsafe { nil } {
			target_url := supervisor.direct_url()
			if target_url != '' {
				tok := supervisor.api_token()
				auth_hdr := if tok != '' { 'Bearer ${tok}' } else { '' }
				proxy.set_backend_target_with_auth(target_url, auth_hdr, true)
			} else {
				proxy.set_backend_target_with_auth('', '', true)
			}
		}
		tray_ctrl.on_backend_state(state_json)
		if smoke_status_file != '' {
			pub_url := if proxy != unsafe { nil } { proxy.url } else { dev_url }
			smoke_payload := '{"proxyUrl":${json2.encode(pub_url)},"state":${state_json}}\n'
			write_file_atomic(smoke_status_file, smoke_payload) or {}
		}
		emit_to_view_on_main(view_ptr, closed_mu, closed_ptr, 'atk:backend-state',
			state_json)
	}

	pty_svc.on_data_seq(fn [view_ptr, mut closed_mu, closed_ptr] (id string, chunk string, seq u64) {
		payload := '{"id":${json2.encode(id)},"chunk":${json2.encode(chunk)},"seq":${seq}}'
		emit_to_view_on_main(view_ptr, closed_mu, closed_ptr, 'atk:pty-data',
			payload)
	})
	pty_svc.on_exit(fn [view_ptr, mut closed_mu, closed_ptr] (id string, exit_code int, exit_reason string) {
		payload := if exit_reason != '' {
			'{"id":${json2.encode(id)},"exitCode":${exit_code},"exitReason":${json2.encode(exit_reason)}}'
		} else {
			'{"id":${json2.encode(id)},"exitCode":${exit_code}}'
		}
		emit_to_view_on_main(view_ptr, closed_mu, closed_ptr, 'atk:pty-exit',
			payload)
	})

	mut router := ipc.new_router()
	mut ipc_ctx := &DesktopIpcContext{
		supervisor:                supervisor
		hubs:                      hub_mgr
		harness:                   harness_ctrl
		secrets:                   secrets
		pty:                       pty_svc
		deep_links:                dl_mgr
		home_dir:                  home_dir
		proxy_url_fn:              fn [proxy, dev_url] () string {
			return if proxy != unsafe { nil } { proxy.url } else { dev_url }
		}
		choose_dir_fn:             fn (default_path string, title string) string {
			_ = default_path
			res := webview.pick_path(
				kind:  .folder
				title: if title != '' { title } else { 'Choose an existing project folder' }
			) or { return '' }
			return if res.cancelled { '' } else { res.path }
		}
		window_bounds_fn:          fn [view_ptr] () !webview.WindowBounds {
			return webview.capture_window_bounds(unsafe { *view_ptr })
		}
		tray_status_fn:            fn [mut tray_ctrl] () string {
			return tray_ctrl.status_json()
		}
		tray_set_close_to_tray_fn: fn [mut tray_ctrl] (enabled bool) bool {
			return tray_ctrl.set_close_to_tray(enabled)
		}
		quit_app_fn:               fn [mut tray_ctrl, mut view_box] () bool {
			if webview.tray_is_active() {
				tray_ctrl.handle_action('app.quit')
				return true
			}
			webview.dispatch_main(fn [mut view_box] () {
				close_desktop_view(mut view_box)
			}) or {}
			return true
		}
	}
	register_desktop_ipc(mut router, mut ipc_ctx)

	webview.attach_view_bridge(mut view_box, mut router, perms, 'main', origin) or {
		eprintln('Failed to attach IPC bridge: ${err.msg()}')
		pty_svc.dispose()
		supervisor.stop()
		exit(1)
	}

	// Listen for single-instance wake-ups (e.g. launching veasel-desktop while hidden in tray).
	mut wake_listener := &webview.DeepLinkListener(unsafe { nil })
	if has_instance_guard {
		if listener := webview.open_deep_link_listener(desktop_credential_app_id, webview.DeepLinkRoute{
			scheme: 'veasel'
		})
		{
			wake_listener = listener
			spawn fn [mut wake_listener, mut tray_ctrl, mut closed_mu, closed_ptr] () {
				for {
					closed_mu.lock()
					done := unsafe { *closed_ptr }
					closed_mu.unlock()
					if done || tray_ctrl.is_stopped() {
						break
					}
					if ev := wake_listener.take() {
						if ev.kind == .received {
							webview.tray_show_window()
						}
					}
					time.sleep(250 * time.millisecond)
				}
			}()
		}
	}
	defer {
		if wake_listener != unsafe { nil } {
			wake_listener.close()
		}
	}

	spawn supervisor.start()

	mut ran_with_tray := false
	if use_tray {
		tray_ctrl.start_polling()
		webview.run_with_tray(mut view_box, tray_ctrl.tray_config()) or {
			eprintln('System tray unavailable (${err.msg()}); falling back to standard window lifecycle.')
			tray_ctrl.stop()
			webview.run_view(view_box) or {
				eprintln('Webview run error: ${err.msg()}')
			}
		}
		ran_with_tray = true
	} else {
		webview.run_view(view_box) or {
			eprintln('Webview run error: ${err.msg()}')
		}
	}

	tray_ctrl.stop()

	closed_mu.lock()
	closed_flag = true
	closed_mu.unlock()

	if !ran_with_tray && has_bounds_store {
		if final_bounds := webview.capture_window_bounds(view_box) {
			webview.save_window_bounds(bounds_store, 'main', final_bounds) or {}
		}
	}

	pty_svc.dispose()
	supervisor.stop()
}
