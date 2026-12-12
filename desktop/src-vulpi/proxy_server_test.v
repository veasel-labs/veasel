module main

import net
import time

struct CapturedUpstream {
pub:
	req_line string
	headers  map[string]string
	body     string
}

fn raw_http_exchange(authority string, req_str string) string {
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

fn test_proxy_static_security_and_reverse_proxy() {
	assets := {
		'index.html':    '<!doctype html><html><body>hi</body></html>'.bytes()
		'assets/app.js': 'console.log("ok");'.bytes()
	}
	mut srv := start_proxy_server(assets, ProxyServerOptions{
		proxy_token: 'test-cap-token-123'
		auth_fn:     fn () string {
			return 'Bearer backend-secret-token'
		}
	}) or { panic(err) }
	defer { srv.close() }

	// 1. DNS rebinding rejected even on static GET
	rebinding_resp := raw_http_exchange(srv.authority, 'GET / HTTP/1.1\r\nHost: evil.example\r\nConnection: close\r\n\r\n')
	assert rebinding_resp.starts_with('HTTP/1.1 403')

	// 2. Static index serves hardening headers + HttpOnly SameSite=Strict cookie
	static_resp := raw_http_exchange(srv.authority, 'GET / HTTP/1.1\r\nHost: ${srv.authority}\r\nConnection: close\r\n\r\n')
	assert static_resp.starts_with('HTTP/1.1 200 OK')
	assert static_resp.contains('X-Content-Type-Options: nosniff')
	assert static_resp.contains("Content-Security-Policy: frame-ancestors 'none'")
	assert static_resp.contains('Set-Cookie: __veasel_proxy=test-cap-token-123; HttpOnly; SameSite=Strict; Path=/')
	assert static_resp.contains('<body>hi</body>')

	// 3. Backslash traversal rejected
	trav_resp := raw_http_exchange(srv.authority, 'GET /..%5csecret HTTP/1.1\r\nHost: ${srv.authority}\r\nConnection: close\r\n\r\n')
	assert trav_resp.starts_with('HTTP/1.1 403')

	// 4. API without capability fails closed 403 BEFORE 503 readiness disclosure
	unauth_api := raw_http_exchange(srv.authority, 'GET /v1/health HTTP/1.1\r\nHost: ${srv.authority}\r\nConnection: close\r\n\r\n')
	assert unauth_api.starts_with('HTTP/1.1 403')

	// 5. Cross-site request rejected 403 even with capability
	cross_site := raw_http_exchange(srv.authority, 'GET /v1/health HTTP/1.1\r\nHost: ${srv.authority}\r\nCookie: __veasel_proxy=test-cap-token-123\r\nSec-Fetch-Site: cross-site\r\nConnection: close\r\n\r\n')
	assert cross_site.starts_with('HTTP/1.1 403')

	// 6. Foreign Origin rejected 403
	foreign_origin := raw_http_exchange(srv.authority, 'GET /v1/health HTTP/1.1\r\nHost: ${srv.authority}\r\nOrigin: http://attacker.local\r\nCookie: __veasel_proxy=test-cap-token-123\r\nConnection: close\r\n\r\n')
	assert foreign_origin.starts_with('HTTP/1.1 403')

	// 7. Authenticated request before backend ready returns 503
	not_ready := raw_http_exchange(srv.authority, 'GET /v1/health HTTP/1.1\r\nHost: ${srv.authority}\r\nCookie: __veasel_proxy=test-cap-token-123\r\nConnection: close\r\n\r\n')
	assert not_ready.starts_with('HTTP/1.1 503')

	// 8. Start mock upstream veasel serve listener
	mut up_ln := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	up_port := (up_ln.addr() or { panic(err) }).port() or { panic(err) }
	defer { up_ln.close() or {} }

	srv.set_backend_target('http://127.0.0.1:${up_port}')

	spawn fn [mut up_ln] () {
		for {
			mut c := up_ln.accept() or { return }
			mut buf := []u8{len: 4096}
			n := c.read(mut buf) or {
				c.close() or {}
				continue
			}
			raw := buf[..n].bytestr()
			if raw.starts_with('GET /v1/events') {
				c.write_string('HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nCache-Control: no-cache\r\n\r\n') or {}
				c.write_string('data: {"ok":true,"n":1}\n\n') or {}
				time.sleep(20 * time.millisecond)
				c.write_string('data: {"ok":true,"n":2}\n\n') or {}
				c.close() or {}
				continue
			}
			lines := raw.split('\r\n')
			req_line := if lines.len > 0 { lines[0] } else { '' }
			has_bearer := raw.contains('Authorization: Bearer backend-secret-token')
			has_desktop := raw.contains('x-atk-desktop: 1')
			leaked_proxy_tok := raw.contains('test-cap-token-123')
			leaked_forged := raw.contains('forged-atk') || raw.contains('forged-bearer')
			body := '{"target":"${req_line}","hasBearer":${has_bearer},"hasDesktop":${has_desktop},"leakedCap":${leaked_proxy_tok},"leakedForged":${leaked_forged}}'
			c.write_string('HTTP/1.1 200 OK\r\nContent-Type: application/json\r\nContent-Length: ${body.len}\r\nConnection: close\r\n\r\n${body}') or {}
			c.close() or {}
		}
	}()

	// 9. Dot-segment escape from /api/v1 rejected with 400
	escape_resp := raw_http_exchange(srv.authority, 'GET /api/v1/%2e%2e/secret HTTP/1.1\r\nHost: ${srv.authority}\r\nCookie: __veasel_proxy=test-cap-token-123\r\nConnection: close\r\n\r\n')
	assert escape_resp.starts_with('HTTP/1.1 400')

	// 10. Compatibility /api/v1 -> /v1 rewrite strips forged auth/cap headers and injects real Bearer
	ok_resp := raw_http_exchange(srv.authority, 'POST /api/v1/sessions?limit=5 HTTP/1.1\r\nHost: ${srv.authority}\r\nOrigin: http://${srv.authority}\r\nCookie: other=1; __veasel_proxy=test-cap-token-123\r\nAuthorization: Bearer forged-bearer\r\nX-Atk-Desktop: forged-atk\r\nContent-Length: 2\r\nConnection: close\r\n\r\n{}')
	assert ok_resp.starts_with('HTTP/1.1 200 OK')
	assert ok_resp.contains('"target":"POST /v1/sessions?limit=5 HTTP/1.1"')
	assert ok_resp.contains('"hasBearer":true')
	assert ok_resp.contains('"hasDesktop":true')
	assert ok_resp.contains('"leakedCap":false')
	assert ok_resp.contains('"leakedForged":false')

	// 11. SSE stream passes through cleanly without buffering deadlock
	sse_resp := raw_http_exchange(srv.authority, 'GET /v1/events HTTP/1.1\r\nHost: ${srv.authority}\r\nCookie: __veasel_proxy=test-cap-token-123\r\nConnection: close\r\n\r\n')
	assert sse_resp.contains('text/event-stream')
	assert sse_resp.contains('data: {"ok":true,"n":1}')
	assert sse_resp.contains('data: {"ok":true,"n":2}')
}
