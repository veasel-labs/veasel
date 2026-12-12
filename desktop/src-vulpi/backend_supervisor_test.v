module main

import net
import os
import time

fn test_resolve_url_candidates_and_env() {
	assert resolve_veasel_backend_url(map[string]string{}) == 'http://127.0.0.1:4097'
	assert resolve_veasel_backend_url({
		'VEASEL_PORT': '5123'
	}) == 'http://127.0.0.1:5123'
	assert resolve_veasel_backend_url({
		'VEASEL_PORT': '99999'
	}) == 'http://127.0.0.1:4097'

	cands := veasel_backend_binary_candidates({
		'VEASEL_BACKEND_BIN': '/custom/bin/veasel'
	}, '/app/resources', '/app/bin')
	assert cands[0] == '/custom/bin/veasel'
	assert cands.any(it.ends_with('/app/resources/bin/veasel')
		|| it.ends_with('\\app\\resources\\bin\\veasel.exe'))

	env := veasel_backend_environment({
		'KEEP':      '1'
		'STALE_KEY': 'old'
	}, {
		'NEW_KEY': 'fresh'
	}, ['STALE_KEY', 'NEW_KEY'])
	assert env['KEEP'] == '1'
	assert 'STALE_KEY' !in env
	assert env['NEW_KEY'] == 'fresh'
}

fn test_read_backend_api_token_permissions_and_override() {
	assert read_backend_api_token({
		'VEASEL_API_TOKEN': 'manual-override-token'
	}, '/tmp/unused') == 'manual-override-token'

	tmp := os.join_path(os.temp_dir(), 'veasel-token-test-${os.getpid()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	valid_tok := 'a'.repeat(64)
	tok_path := os.join_path(tmp, 'api-token')
	os.write_file(tok_path, '${valid_tok}\n') or { panic(err) }

	$if !windows {
		os.chmod(tok_path, 0o644) or { panic(err) }
		assert read_backend_api_token(map[string]string{}, tmp) == ''
		os.chmod(tok_path, 0o600) or { panic(err) }
	}
	assert read_backend_api_token(map[string]string{}, tmp) == valid_tok

	// Non-hex token rejected
	os.write_file(tok_path, 'not-hex\n') or { panic(err) }
	assert read_backend_api_token(map[string]string{}, tmp) == ''
}

fn test_veasel_health_identity_and_projection() {
	assert veasel_health_identity('{"healthy":true,"version":"1.2.3","pid":42}') != none
	assert veasel_health_identity('{"healthy":false,"version":"1.2.3","pid":42}') == none
	assert veasel_health_identity('{"healthy":true,"version":"","pid":42}') == none
	assert veasel_health_identity('{"healthy":true,"version":"1.2.3","pid":0}') == none

	st_start := VeaselBackendState{
		status: 'starting'
		url:    ''
	}
	assert veasel_renderer_backend_url(st_start, 'http://127.0.0.1:9999') == ''
	st_ready := VeaselBackendState{
		status: 'ready'
		url:    'http://127.0.0.1:4097'
	}
	assert veasel_renderer_backend_url(st_ready, 'http://127.0.0.1:9999') == 'http://127.0.0.1:9999'

	json_str := project_veasel_backend_state_json(st_ready, none, 'http://127.0.0.1:9999')
	assert json_str.contains('"url":"http://127.0.0.1:9999"')
	assert !json_str.contains('4097')
}

@[heap]
struct MockAuthRecorder {
mut:
	seen_auth []string
}

fn start_mock_auth_backend(secure_mode bool, expected_token string) (int, &net.TcpListener, &MockAuthRecorder) {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := (listener.addr() or { panic(err) }).port() or { panic(err) }
	mut rec := &MockAuthRecorder{}
	ready := chan bool{cap: 1}
	spawn fn [mut listener, secure_mode, expected_token, mut rec, ready] () {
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
					rec.seen_auth << auth_hdr
				}
			}
			if req_line.contains('/v1/health') {
				body := if secure_mode {
					if auth_hdr == 'Bearer ${expected_token}' {
						'{"healthy":true,"auth":"bearer","protocol":1,"version":"1.47.5","pid":9876}'
					} else {
						'{"healthy":true,"auth":"bearer","protocol":1}'
					}
				} else {
					'{"healthy":true,"version":"0.9.0","pid":111}'
				}
				conn.write_string('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.len}\r\nConnection: close\r\n\r\n${body}') or {}
			} else if req_line.contains('/v1/capabilities') {
				if secure_mode {
					body := '{"error":"unauthorized"}'
					conn.write_string('HTTP/1.1 401 Unauthorized\r\nContent-Type: application/json\r\nContent-Length: ${body.len}\r\nConnection: close\r\n\r\n${body}') or {}
				} else {
					body := '{"capabilities":[]}'
					conn.write_string('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.len}\r\nConnection: close\r\n\r\n${body}') or {}
				}
			} else {
				conn.write_string('HTTP/1.1 404 Not Found\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}') or {}
			}
			conn.close() or {}
		}
	}()
	_ = <-ready
	return int(port), listener, rec
}

fn test_classify_and_probe_veasel_backend() {
	// Absent backend
	assert classify_veasel_backend('http://127.0.0.1:1') == .absent

	// Legacy server must never receive credentials
	leg_port, mut leg_ln, leg_rec := start_mock_auth_backend(false, 'secret')
	defer { leg_ln.close() or {} }
	assert classify_veasel_backend('http://127.0.0.1:${leg_port}') == .legacy
	assert leg_rec.seen_auth.len == 0

	// Secure bearer backend (kept on its own port simultaneously)
	sec_port, mut sec_ln, _ := start_mock_auth_backend(true, 'secret')
	defer { sec_ln.close() or {} }
	assert classify_veasel_backend('http://127.0.0.1:${sec_port}') == .secure
	assert probe_veasel_backend('http://127.0.0.1:${sec_port}', 'wrong') == none
	ident := probe_veasel_backend('http://127.0.0.1:${sec_port}', 'secret') or {
		panic('expected identity with valid bearer')
	}
	assert ident.version == '1.47.5'
	assert ident.pid == 9876
	time.sleep(10 * time.millisecond)
}
