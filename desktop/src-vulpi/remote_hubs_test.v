module main

import net
import os
import time
import vulpi.ipc

fn remote_hub_dispatch_cmd(mut router ipc.Router, cmd string, payload string) string {
	return router.dispatch(ipc.Message{
		command: cmd
		payload: payload
	}) or { panic('command ${cmd} failed: ${err.msg()}') }
}

fn remote_hub_http_exchange(authority string, req_str string) string {
	mut conn := net.dial_tcp(authority) or { panic(err) }
	defer { conn.close() or {} }
	conn.set_read_timeout(5 * time.second)
	conn.write_string(req_str) or { panic(err) }
	mut out := []u8{}
	mut buf := []u8{len: 4096}
	for {
		n := conn.read(mut buf) or { break }
		if n <= 0 {
			break
		}
		out << buf[..n]
	}
	return out.bytestr()
}

fn test_parse_extract_web_dir_arg() {
	ok1, d1 := parse_extract_web_dir_arg(['--extract-web-dir', '/tmp/out']) or { panic(err) }
	assert ok1
	assert d1 == '/tmp/out'

	ok2, d2 := parse_extract_web_dir_arg(['--extract-web-dir=/tmp/out2']) or { panic(err) }
	assert ok2
	assert d2 == '/tmp/out2'

	ok3, d3 := parse_extract_web_dir_arg(['--version']) or { panic(err) }
	assert !ok3
	assert d3 == ''

	if _, _ := parse_extract_web_dir_arg(['--extract-web-dir']) {
		assert false, 'expected missing dir error'
	}
	if _, _ := parse_extract_web_dir_arg(['--extract-web-dir=']) {
		assert false, 'expected empty dir error'
	}
}

fn test_extract_web_assets_and_path_traversal_rejection() {
	bad_paths := [
		'../evil.html',
		'assets/../../evil.js',
		'/etc/passwd',
		'C:\\Windows\\win.ini',
		'assets\\evil.js',
		'index.html\0.png',
		'./index.html',
		'',
	]
	for bad in bad_paths {
		if _ := validate_extract_asset_path(bad) {
			assert false, 'expected unsafe asset path to be rejected: ${bad}'
		}
	}
	assert (validate_extract_asset_path('index.html') or { panic(err) }) == 'index.html'
	assert (validate_extract_asset_path('assets/main.js') or { panic(err) }) == 'assets/main.js'

	tmp := os.join_path(os.temp_dir(), 'veasel-extract-web-test-${os.getpid()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	out_dir := os.join_path(tmp, 'web')
	assets := {
		'index.html':     '<!doctype html><html><body>ok</body></html>'.bytes()
		'assets/app.js':  'console.log("hi");'.bytes()
		'assets/app.css': 'body{margin:0}'.bytes()
	}
	count := extract_web_assets_to_dir(assets, out_dir) or { panic(err) }
	assert count == 3
	assert os.is_file(os.join_path(out_dir, 'index.html'))
	assert os.is_file(os.join_path(out_dir, 'assets', 'app.js'))
	assert os.read_file(os.join_path(out_dir, 'index.html'))! == '<!doctype html><html><body>ok</body></html>'

	// Reject entire extraction if any key attempts path traversal.
	evil_dir := os.join_path(tmp, 'evil-web')
	mut evil_assets := assets.clone()
	evil_assets['../escaped.txt'] = 'nope'.bytes()
	if _ := extract_web_assets_to_dir(evil_assets, evil_dir) {
		assert false, 'expected traversal asset map to fail'
	}
	assert !os.exists(os.join_path(tmp, 'escaped.txt'))
	assert !os.exists(evil_dir)

	// Reject symlink target overwrite inside destination.
	$if !windows {
		sym_dir := os.join_path(tmp, 'sym-web')
		os.mkdir_all(sym_dir) or { panic(err) }
		outside := os.join_path(tmp, 'outside.html')
		os.write_file(outside, 'original') or { panic(err) }
		os.symlink(outside, os.join_path(sym_dir, 'index.html')) or { panic(err) }
		if _ := extract_web_assets_to_dir({
			'index.html': 'overwritten'.bytes()
		}, sym_dir)
		{
			assert false, 'expected symlink overwrite to be rejected'
		}
		assert os.read_file(outside)! == 'original'
	}
}

fn test_validate_remote_hub_url() {
	assert (validate_remote_hub_url('https://colibri.tailnet.ts.net/') or { panic(err) }) == 'https://colibri.tailnet.ts.net'
	assert (validate_remote_hub_url('https://colibri.tailnet.ts.net:443/sub/') or { panic(err) }) == 'https://colibri.tailnet.ts.net/sub'
	assert (validate_remote_hub_url('https://hub.example.com:8443') or { panic(err) }) == 'https://hub.example.com:8443'
	assert (validate_remote_hub_url('http://127.0.0.1:4097/') or { panic(err) }) == 'http://127.0.0.1:4097'
	assert (validate_remote_hub_url('http://localhost:4097') or { panic(err) }) == 'http://localhost:4097'
	assert (validate_remote_hub_url('http://[::1]:4097') or { panic(err) }) == 'http://[::1]:4097'

	bad_urls := [
		'',
		'http://colibri.tailnet.ts.net',
		'http://192.168.1.50:4097',
		'http://0.0.0.0:4097',
		'http://127.0.0.1.evil.com',
		'ftp://hub.example.com',
		'javascript:alert(1)',
		'https://user:pass@hub.example.com',
		'https://hub.example.com?token=leak',
		'https://hub.example.com#frag',
		'https://hub.example.com/bad path',
	]
	for bad in bad_urls {
		if _ := validate_remote_hub_url(bad) {
			assert false, 'expected remote hub URL to be rejected: ${bad}'
		}
	}
}

fn test_parse_remote_launch_options() {
	opts1 := parse_remote_launch_options(['--remote', 'https://colibri.tailnet.ts.net/',
		'--remote-token', 'tok-123'], map[string]string{}) or { panic(err) }
	assert opts1.remote_url == 'https://colibri.tailnet.ts.net'
	assert opts1.remote_token == 'tok-123'

	opts2 := parse_remote_launch_options(['--hub=colibri'], {
		'VEASEL_REMOTE_URL':   'https://env.example.com'
		'VEASEL_REMOTE_TOKEN': 'env-tok'
	}) or { panic(err) }
	assert opts2.remote_url == 'https://env.example.com'
	assert opts2.remote_token == 'env-tok'
	assert opts2.hub_ref == 'colibri'

	if _ := parse_remote_launch_options(['--remote', 'http://insecure.example.com'], map[string]string{}) {
		assert false, 'expected insecure --remote to fail'
	}
	if _ := parse_remote_launch_options(['--remote'], map[string]string{}) {
		assert false, 'expected missing --remote arg to fail'
	}
}

fn test_hub_manager_persistence_permissions_cli_fallback_and_redaction() {
	tmp := os.join_path(os.temp_dir(), 'veasel-hubs-test-${os.getpid()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	xdg := os.join_path(tmp, 'xdg')
	cli_dir := os.join_path(xdg, 'veasel')
	os.mkdir_all(cli_dir) or { panic(err) }
	cli_cred := os.join_path(cli_dir, 'credentials.json')
	write_file_atomic(cli_cred, '{"server":"https://cli-auth.tailnet.ts.net/","token":"secret-cli-token-xyz"}\n') or {
		panic(err)
	}

	env := {
		'XDG_CONFIG_HOME': xdg
	}
	hubs_file := desktop_hubs_path(tmp)
	mut mgr := new_hub_manager_with_env(hubs_file, tmp, env)

	// Upsert with explicit token and verify 0600 permissions + redaction.
	res1 := mgr.upsert('', 'Colibri Hub', 'https://colibri.tailnet.ts.net/', 'super-secret-hub-token',
		false)
	assert res1.ok
	assert res1.hub.id == 'colibri-hub'

	$if !windows {
		st := os.lstat(hubs_file) or { panic(err) }
		assert (st.get_mode().bitmask() & 0o077) == 0
	}

	// Upsert second hub using CLI auth fallback (no explicit token).
	res2 := mgr.upsert('', 'CLI Auth Hub', 'https://cli-auth.tailnet.ts.net', '', false)
	assert res2.ok

	list_str := mgr.list_json()
	assert !list_str.contains('super-secret-hub-token')
	assert !list_str.contains('secret-cli-token-xyz')
	assert list_str.contains('"id":"local"')
	assert list_str.contains('"id":"colibri-hub"')
	assert list_str.contains('"tokenSource":"saved"')
	assert list_str.contains('"tokenSource":"cli"')
	assert list_str.contains('"hasToken":true')

	// Updating name preserves saved token when URL is unchanged.
	upd_same := mgr.upsert('colibri-hub', 'Colibri Primary', 'https://colibri.tailnet.ts.net', '',
		false)
	assert upd_same.ok
	assert upd_same.hub.token == 'super-secret-hub-token'

	// Changing URL without providing a new token clears the old token.
	upd_diff := mgr.upsert('colibri-hub', 'Colibri Moved', 'https://other.tailnet.ts.net', '', false)
	assert upd_diff.ok
	assert upd_diff.hub.token == ''

	// Selecting CLI Auth Hub resolves the saved veasel auth token.
	sel_cli := mgr.select(res2.hub.id)
	assert sel_cli.ok
	assert sel_cli.target.is_remote
	assert sel_cli.target.token == 'secret-cli-token-xyz'
	assert sel_cli.target.token_source == 'cli'

	// World-readable credentials.json must be ignored.
	$if !windows {
		os.chmod(cli_cred, 0o644) or { panic(err) }
		assert load_cli_saved_token_for_url('https://cli-auth.tailnet.ts.net', env, tmp) == ''
		os.chmod(cli_cred, 0o600) or { panic(err) }
	}

	// Cannot remove local hub.
	assert !mgr.remove('local').ok

	// Removing active remote hub falls back to local.
	rem := mgr.remove(res2.hub.id)
	assert rem.ok
	assert rem.active_hub_id == 'local'

	// World-readable desktop-hubs.json must fail closed on reload.
	$if !windows {
		os.chmod(hubs_file, 0o644) or { panic(err) }
		reloaded_bad := load_desktop_hubs(hubs_file)
		assert reloaded_bad.hubs.len == 0
		assert reloaded_bad.active_hub_id == 'local'
		os.chmod(hubs_file, 0o600) or { panic(err) }
	}
	reloaded_ok := load_desktop_hubs(hubs_file)
	assert reloaded_ok.hubs.len == 1
	assert reloaded_ok.hubs[0].id == 'colibri-hub'
}

fn start_mock_remote_hub(expected_token string) (int, &net.TcpListener) {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := (listener.addr() or { panic(err) }).port() or { panic(err) }
	ready := chan bool{cap: 1}
	spawn fn [mut listener, expected_token, ready] () {
		ready <- true
		for {
			mut conn := listener.accept() or { return }
			mut raw_bytes := []u8{}
			mut buf := []u8{len: 4096}
			for {
				n := conn.read(mut buf) or { break }
				if n <= 0 {
					break
				}
				raw_bytes << buf[..n]
				if find_header_end(raw_bytes) != none {
					break
				}
			}
			raw := raw_bytes.bytestr()
			lines := raw.split('\r\n')
			req_line := if lines.len > 0 { lines[0] } else { '' }
			mut auth_hdr := ''
			for line in lines[1..] {
				if line.to_lower().starts_with('authorization:') {
					auth_hdr = line.all_after(':').trim_space()
				}
			}
			if req_line.contains('/v1/health') {
				body := '{"healthy":true,"auth":"bearer","protocol":1,"version":"2.0.0-remote"}'
				conn.write_string('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.len}\r\nConnection: close\r\n\r\n${body}') or {}
			} else if req_line.contains('/v1/capabilities') {
				if auth_hdr == 'Bearer ${expected_token}' {
					body := '{"capabilities":["remote-ok"]}'
					conn.write_string('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.len}\r\nConnection: close\r\n\r\n${body}') or {}
				} else {
					body := '{"error":"unauthorized"}'
					conn.write_string('HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: ${body.len}\r\nConnection: close\r\n\r\n${body}') or {}
				}
			} else if req_line.contains('/v1/whoami') {
				has_ok := auth_hdr == 'Bearer ${expected_token}'
				body := '{"remote":true,"authOk":${has_ok}}'
				conn.write_string('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.len}\r\nConnection: close\r\n\r\n${body}') or {}
			} else {
				conn.write_string('HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}') or {}
			}
			conn.close() or {}
		}
	}()
	_ = <-ready
	return int(port), listener
}

fn test_remote_hub_supervisor_ipc_proxy_and_tray_without_spawning_local() {
	tmp := os.join_path(os.temp_dir(), 'veasel-remote-e2e-${os.getpid()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	remote_tok := 'remote-bearer-token-999'
	remote_port, mut remote_ln := start_mock_remote_hub(remote_tok)
	defer { remote_ln.close() or {} }
	remote_url := 'http://127.0.0.1:${remote_port}'

	// Sentinel path proves local veasel serve is NOT spawned for remote hubs.
	sentinel := os.join_path(tmp, 'spawned.txt')
	mut mgr := new_hub_manager_with_env(desktop_hubs_path(tmp), tmp, map[string]string{})
	mut proxy := start_proxy_server({
		'index.html': '<html><body>hub</body></html>'.bytes()
	}, ProxyServerOptions{
		proxy_token: 'hub-cap-tok'
		auth_fn:     fn () string {
			return 'Bearer local-must-not-leak'
		}
	}) or { panic(err) }
	defer { proxy.close() }

	mut sup := new_backend_supervisor(BackendSupervisorOptions{
		user_data_dir:    tmp
		data_dir:         tmp
		public_proxy_url: proxy.url
		has_env_override: true
		env_override:     {
			'VEASEL_BACKEND_BIN': os.join_path(tmp, 'nonexistent-veasel-bin')
			'VEASEL_DATA_DIR':    tmp
		}
		resolve_hub_fn:   fn [mut mgr] () ActiveHubTarget {
			return mgr.active_target()
		}
	})
	sup.options.on_state_fn = fn [mut proxy, mut sup] (state_json string) {
		target_url := sup.direct_url()
		if target_url != '' {
			tok := sup.api_token()
			auth_hdr := if tok != '' { 'Bearer ${tok}' } else { '' }
			proxy.set_backend_target_with_auth(target_url, auth_hdr, true)
		} else {
			proxy.set_backend_target_with_auth('', '', true)
		}
	}

	mut ipc_ctx := &DesktopIpcContext{
		supervisor:   sup
		hubs:         mgr
		home_dir:     tmp
		proxy_url_fn: fn [proxy] () string {
			return proxy.url
		}
	}
	mut router := ipc.new_router()
	register_desktop_ipc(mut router, mut ipc_ctx)

	// Add remote hub via IPC; response must redact token.
	up_res := remote_hub_dispatch_cmd(mut router, 'desktop.hub.upsert', '{"name":"Colibri Hub","url":"${remote_url}","token":"${remote_tok}"}')
	assert up_res.contains('"ok":true')
	assert !up_res.contains(remote_tok)

	// Select remote hub via IPC; connects without spawning local binary.
	sel_res := remote_hub_dispatch_cmd(mut router, 'desktop.hub.select', '{"id":"colibri-hub"}')
	assert sel_res.contains('"ok":true')
	assert sel_res.contains('"status":"ready"')
	assert sel_res.contains('"hubName":"Colibri Hub"')
	assert sel_res.contains('"isRemote":true')
	assert !sel_res.contains(remote_tok)
	assert !os.exists(sentinel)

	// Proxy routes /v1/whoami to remote hub with remote token (never local token).
	proxied := remote_hub_http_exchange(proxy.authority, 'GET /v1/whoami HTTP/1.1\r\nHost: ${proxy.authority}\r\nCookie: __veasel_proxy=hub-cap-tok\r\nConnection: close\r\n\r\n')
	assert proxied.starts_with('HTTP/1.1 200 OK')
	assert proxied.contains('"remote":true')
	assert proxied.contains('"authOk":true')

	// Tray tooltip and menu show remote hub label.
	tip := build_tray_tooltip(TrayLiveSnapshot{
		backend_status:  'ready'
		backend_version: '2.0.0-remote'
		sessions_count:  2
		hub_name:        'Colibri Hub'
		is_remote:       true
	})
	assert tip.contains('Veasel Desktop (Colibri Hub)')
	menu := build_tray_menu(TrayLiveSnapshot{
		backend_status:  'ready'
		backend_version: '2.0.0-remote'
		hub_name:        'Colibri Hub'
		is_remote:       true
	})
	assert menu[0].label == 'Veasel Online - Colibri Hub (v2.0.0-remote)'

	// Wrong token yields clear auth error instead of ready.
	bad_up := remote_hub_dispatch_cmd(mut router, 'desktop.hub.upsert', '{"id":"colibri-hub","name":"Colibri Hub","url":"${remote_url}","token":"wrong-tok"}')
	assert bad_up.contains('"ok":true')
	assert sup.snapshot().status == 'failed'
	assert sup.snapshot().problem.contains('401')

	// Switch back to local clears remote state cleanly.
	local_sel := remote_hub_dispatch_cmd(mut router, 'desktop.hub.select', '{"id":"local"}')
	assert local_sel.contains('"activeHubId":"local"')
	assert sup.snapshot().is_remote == false
	time.sleep(10 * time.millisecond)
}
