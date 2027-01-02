module main

import crypto.rand
import net
import net.ssl
import net.urllib
import sync
import time

pub const proxy_token_header = 'x-veasel-proxy'
pub const proxy_cookie_name = '__veasel_proxy'
pub const max_proxy_body_bytes = 16 * 1024 * 1024
pub const max_header_bytes = 64 * 1024
pub const max_static_path_bytes = 2048

pub type ProxyAuthFn = fn () string

@[heap]
pub struct ProxyServer {
pub:
	url         string
	authority   string
	proxy_token string
mut:
	assets            map[string][]u8
	auth_fn           ProxyAuthFn      = unsafe { nil }
	listener          &net.TcpListener = unsafe { nil }
	mu                &sync.Mutex      = sync.new_mutex()
	backend_url       string
	auth_override     string
	use_auth_override bool
	closed            bool
	conns             []&net.TcpConn
	tls_conns         []&ssl.SSLConn
}

struct ProxyUpstream {
	is_tls bool
mut:
	tcp &net.TcpConn = unsafe { nil }
	tls &ssl.SSLConn = unsafe { nil }
}

fn (mut u ProxyUpstream) set_read_timeout(d time.Duration) {
	if u.is_tls {
		u.tls.set_read_timeout(d)
	} else {
		u.tcp.set_read_timeout(d)
	}
}

fn (mut u ProxyUpstream) read(mut buf []u8) !int {
	if u.is_tls {
		return u.tls.read(mut buf)
	}
	return u.tcp.read(mut buf)
}

fn (mut u ProxyUpstream) write(data []u8) !int {
	if u.is_tls {
		return u.tls.write(data)
	}
	return u.tcp.write(data)
}

fn (mut u ProxyUpstream) write_string(s string) !int {
	if u.is_tls {
		return u.tls.write_string(s)
	}
	return u.tcp.write_string(s)
}

fn (mut u ProxyUpstream) close() {
	if u.is_tls {
		if u.tls != unsafe { nil } {
			u.tls.shutdown() or {}
			u.tls.close() or {}
		}
	} else {
		if u.tcp != unsafe { nil } {
			u.tcp.close() or {}
		}
	}
}

pub struct ProxyServerOptions {
pub:
	proxy_token string
	auth_fn     ProxyAuthFn = unsafe { nil }
}

pub fn generate_proxy_token() string {
	raw := rand.bytes(32) or {
		now := time.now().unix_nano()
		return '${now:016x}${(now ^ 0x5a5a5a5a5a5a5a5a):016x}${os_pid_hex():016x}${now:016x}'
	}
	return raw.hex()
}

fn os_pid_hex() u64 {
	return u64(time.now().unix_milli())
}

pub fn start_proxy_server(assets map[string][]u8, opts ProxyServerOptions) !&ProxyServer {
	if 'index.html' !in assets {
		return error('Renderer dist missing index.html')
	}
	token := if opts.proxy_token != '' { opts.proxy_token } else { generate_proxy_token() }
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0')!
	addr := listener.addr()!
	port := addr.port()!
	authority := '127.0.0.1:${port}'
	mut srv := &ProxyServer{
		url:         'http://${authority}'
		authority:   authority
		proxy_token: token
		assets:      assets.clone()
		auth_fn:     opts.auth_fn
		listener:    listener
	}
	spawn srv.accept_loop()
	return srv
}

pub fn (mut p ProxyServer) set_backend_target(next string) {
	p.mu.lock()
	p.backend_url = next.trim_space().trim_right('/')
	p.auth_override = ''
	p.use_auth_override = false
	p.mu.unlock()
}

pub fn (mut p ProxyServer) set_backend_target_with_auth(next string, auth_header string, use_explicit_auth bool) {
	p.mu.lock()
	p.backend_url = next.trim_space().trim_right('/')
	p.auth_override = auth_header
	p.use_auth_override = use_explicit_auth
	p.mu.unlock()
}

pub fn (mut p ProxyServer) current_backend_target() string {
	p.mu.lock()
	defer { p.mu.unlock() }
	return p.backend_url
}

fn (mut p ProxyServer) current_backend_target_and_auth() (string, string) {
	p.mu.lock()
	url := p.backend_url
	use_override := p.use_auth_override
	override_hdr := p.auth_override
	p.mu.unlock()
	if use_override {
		return url, override_hdr
	}
	if p.auth_fn != unsafe { nil } {
		return url, p.auth_fn()
	}
	return url, ''
}

pub fn (mut p ProxyServer) close() {
	p.mu.lock()
	if p.closed {
		p.mu.unlock()
		return
	}
	p.closed = true
	mut active := p.conns.clone()
	mut active_tls := p.tls_conns.clone()
	p.conns.clear()
	p.tls_conns.clear()
	p.mu.unlock()
	if p.listener != unsafe { nil } {
		p.listener.close() or {}
	}
	for mut c in active {
		c.close() or {}
	}
	for mut tc in active_tls {
		tc.close() or {}
	}
}

fn (mut p ProxyServer) track_conn(c &net.TcpConn) {
	p.mu.lock()
	if !p.closed {
		p.conns << c
	}
	p.mu.unlock()
}

fn (mut p ProxyServer) untrack_conn(c &net.TcpConn) {
	p.mu.lock()
	p.conns = p.conns.filter(it != c)
	p.mu.unlock()
}

fn (mut p ProxyServer) track_tls_conn(c &ssl.SSLConn) {
	p.mu.lock()
	if !p.closed {
		p.tls_conns << c
	}
	p.mu.unlock()
}

fn (mut p ProxyServer) untrack_tls_conn(c &ssl.SSLConn) {
	p.mu.lock()
	p.tls_conns = p.tls_conns.filter(it != c)
	p.mu.unlock()
}

fn (mut p ProxyServer) accept_loop() {
	for {
		p.mu.lock()
		is_closed := p.closed
		p.mu.unlock()
		if is_closed {
			return
		}
		mut conn := p.listener.accept() or {
			p.mu.lock()
			stop_now := p.closed
			p.mu.unlock()
			if stop_now {
				return
			}
			continue
		}
		p.track_conn(conn)
		spawn p.serve_conn(mut conn)
	}
}

struct ParsedHttpRequest {
	method      string
	target      string
	version     string
	header_keys []string
	header_vals []string
	headers_lc  map[string]string
	body_prefix []u8
}

fn parse_http_request(mut conn net.TcpConn) !ParsedHttpRequest {
	conn.set_read_timeout(30 * time.second)
	mut buf := []u8{}
	mut tmp := []u8{len: 4096}
	mut header_end := -1
	for {
		n := conn.read(mut tmp) or { return error('read failed: ${err.msg()}') }
		if n <= 0 {
			return error('eof before headers')
		}
		buf << tmp[..n]
		if idx := find_header_end(buf) {
			header_end = idx
			break
		}
		if buf.len > max_header_bytes {
			return error('431 headers too large')
		}
	}
	head_str := buf[..header_end].bytestr()
	body_prefix := buf[header_end + 4..].clone()
	lines := head_str.split('\r\n')
	if lines.len == 0 {
		return error('empty request')
	}
	req_parts := lines[0].split(' ')
	if req_parts.len != 3 {
		return error('malformed request line')
	}
	method := req_parts[0].to_upper()
	target := req_parts[1]
	version := req_parts[2]
	if method == '' || target == '' || !version.starts_with('HTTP/1.') {
		return error('malformed request line')
	}
	mut keys := []string{}
	mut vals := []string{}
	mut lc := map[string]string{}
	for i in 1 .. lines.len {
		line := lines[i]
		colon := line.index(':') or { return error('malformed header') }
		name := line[..colon].trim_space()
		val := line[colon + 1..].trim_space()
		if name == '' {
			return error('empty header name')
		}
		low := name.to_lower()
		keys << name
		vals << val
		if low in lc {
			lc[low] = lc[low] + ', ' + val
		} else {
			lc[low] = val
		}
	}
	return ParsedHttpRequest{
		method:      method
		target:      target
		version:     version
		header_keys: keys
		header_vals: vals
		headers_lc:  lc
		body_prefix: body_prefix
	}
}

fn find_header_end(buf []u8) ?int {
	if buf.len < 4 {
		return none
	}
	for i in 0 .. buf.len - 3 {
		if buf[i] == `\r` && buf[i + 1] == `\n` && buf[i + 2] == `\r` && buf[i + 3] == `\n` {
			return i
		}
	}
	return none
}

fn constant_time_equal(a string, b string) bool {
	if a.len != b.len || a.len == 0 {
		return false
	}
	mut diff := u8(0)
	for i in 0 .. a.len {
		diff |= a[i] ^ b[i]
	}
	return diff == 0
}

fn extract_cookie_value(cookie_header string, name string) string {
	if cookie_header == '' {
		return ''
	}
	for part in cookie_header.split(';') {
		trimmed := part.trim_space()
		eq := trimmed.index('=') or { continue }
		if trimmed[..eq].trim_space() == name {
			return trimmed[eq + 1..].trim_space()
		}
	}
	return ''
}

fn strip_proxy_cookie(cookie_header string, name string) string {
	if cookie_header == '' {
		return ''
	}
	mut kept := []string{}
	for part in cookie_header.split(';') {
		trimmed := part.trim_space()
		if trimmed == '' {
			continue
		}
		eq := trimmed.index('=') or {
			kept << trimmed
			continue
		}
		if trimmed[..eq].trim_space() != name {
			kept << trimmed
		}
	}
	return kept.join('; ')
}

pub fn has_valid_proxy_capability(headers map[string]string, expected string) bool {
	if hdr := headers[proxy_token_header] {
		if constant_time_equal(hdr.trim_space(), expected) {
			return true
		}
	}
	if cookie_hdr := headers['cookie'] {
		if constant_time_equal(extract_cookie_value(cookie_hdr, proxy_cookie_name), expected) {
			return true
		}
	}
	return false
}

pub fn is_valid_same_origin_request(headers map[string]string, own_authority string) bool {
	host := headers['host'] or { return false }
	if host != own_authority {
		return false
	}
	if origin := headers['origin'] {
		if origin != 'http://${own_authority}' {
			return false
		}
	}
	if referer := headers['referer'] {
		prefix := 'http://${own_authority}'
		if referer != prefix && !referer.starts_with('${prefix}/') {
			return false
		}
	}
	if sfs := headers['sec-fetch-site'] {
		if sfs.to_lower().trim_space() == 'cross-site' {
			return false
		}
	}
	return true
}

pub fn is_api_proxy_path(target string) bool {
	path_part := target.all_before('?').all_before('#')
	return path_part == '/api' || path_part.starts_with('/api/') || path_part == '/v1'
		|| path_part.starts_with('/v1/')
}

pub fn rewrite_backend_target(target string) !(string, bool) {
	q_idx := target.index('?') or { -1 }
	raw_path := if q_idx >= 0 { target[..q_idx] } else { target }
	query := if q_idx >= 0 { target[q_idx..] } else { '' }
	if raw_path.contains('\0') || raw_path.contains('\\') {
		return error('invalid API path')
	}
	rewrites_api := raw_path == '/api/v1' || raw_path.starts_with('/api/v1/')
	rewritten_raw := if rewrites_api { raw_path['/api'.len..] } else { raw_path }
	decoded := urllib.path_unescape(rewritten_raw) or { return error('invalid API path') }
	if decoded.contains('\0') || decoded.contains('\\') {
		return error('invalid API path')
	}
	canonical := normalize_posix_path('/' + decoded.trim_left('/'))
	if rewrites_api && canonical != '/v1' && !canonical.starts_with('/v1/') {
		return error('invalid API path')
	}
	return '${canonical}${query}', true
}

pub fn normalize_posix_path(input string) string {
	mut stack := []string{}
	for seg in input.split('/') {
		if seg == '' || seg == '.' {
			continue
		}
		if seg == '..' {
			if stack.len > 0 {
				stack.delete_last()
			}
			continue
		}
		stack << seg
	}
	if stack.len == 0 {
		return '/'
	}
	return '/' + stack.join('/')
}

pub enum StaticResolveKind {
	ok
	forbidden
	too_long
}

pub struct StaticResolveResult {
pub:
	kind StaticResolveKind
	key  string
}

pub fn resolve_static_asset_key(target string) StaticResolveResult {
	raw_path := target.all_before('?').all_before('#')
	if raw_path.len > max_static_path_bytes {
		return StaticResolveResult{
			kind: .too_long
		}
	}
	if raw_path.contains('\\') || raw_path.contains('\0') {
		return StaticResolveResult{
			kind: .forbidden
		}
	}
	decoded := urllib.path_unescape(raw_path) or {
		return StaticResolveResult{
			kind: .forbidden
		}
	}
	if decoded.contains('\0') || decoded.contains('\\') {
		return StaticResolveResult{
			kind: .forbidden
		}
	}
	normalized := normalize_posix_path('/' + decoded.trim_left('/'))
	key := if normalized == '/' { 'index.html' } else { normalized.trim_left('/') }
	return StaticResolveResult{
		kind: .ok
		key:  key
	}
}

pub fn content_type_for_asset(key string) string {
	low := key.to_lower()
	if low.ends_with('.html') {
		return 'text/html; charset=utf-8'
	}
	if low.ends_with('.js') || low.ends_with('.mjs') {
		return 'text/javascript; charset=utf-8'
	}
	if low.ends_with('.css') {
		return 'text/css; charset=utf-8'
	}
	if low.ends_with('.svg') {
		return 'image/svg+xml'
	}
	if low.ends_with('.png') {
		return 'image/png'
	}
	if low.ends_with('.jpg') || low.ends_with('.jpeg') {
		return 'image/jpeg'
	}
	if low.ends_with('.webp') {
		return 'image/webp'
	}
	if low.ends_with('.woff') {
		return 'font/woff'
	}
	if low.ends_with('.woff2') {
		return 'font/woff2'
	}
	if low.ends_with('.json') || low.ends_with('.map') {
		return 'application/json'
	}
	return 'application/octet-stream'
}

fn write_http_response(mut conn net.TcpConn, status int, reason string, content_type string, body []u8, extra_headers []string) {
	mut lines := [
		'HTTP/1.1 ${status} ${reason}',
		'Content-Type: ${content_type}',
		'Content-Length: ${body.len}',
		'Connection: close',
	]
	lines << extra_headers
	head := lines.join('\r\n') + '\r\n\r\n'
	conn.write_string(head) or { return }
	if body.len > 0 {
		conn.write(body) or {}
	}
}

fn write_json_error(mut conn net.TcpConn, status int, reason string, msg string) {
	escaped := msg.replace('\\', '\\\\').replace('"', '\\"')
	body := '{"ok":false,"error":"${escaped}"}'
	write_http_response(mut conn, status, reason, 'application/json', body.bytes(), [])
}

fn (mut p ProxyServer) serve_conn(mut conn net.TcpConn) {
	defer {
		p.untrack_conn(conn)
		conn.close() or {}
	}
	req := parse_http_request(mut conn) or {
		if err.msg().starts_with('431 ') {
			write_http_response(mut conn, 431, 'Request Header Fields Too Large', 'text/plain; charset=utf-8',
				'headers too large'.bytes(), [])
		} else {
			write_http_response(mut conn, 400, 'Bad Request', 'text/plain; charset=utf-8',
				'bad request'.bytes(), [])
		}
		return
	}

	// DNS-rebinding guard for ALL requests (static included).
	host := req.headers_lc['host'] or { '' }
	if host != p.authority {
		write_json_error(mut conn, 403, 'Forbidden', 'forbidden')
		return
	}

	if is_api_proxy_path(req.target) {
		p.handle_api_proxy(mut conn, req)
		return
	}

	p.handle_static(mut conn, req)
}

fn (mut p ProxyServer) handle_static(mut conn net.TcpConn, req ParsedHttpRequest) {
	if req.method != 'GET' && req.method != 'HEAD' {
		write_http_response(mut conn, 405, 'Method Not Allowed', 'text/plain; charset=utf-8',
			'method not allowed'.bytes(), [])
		return
	}
	resolved := resolve_static_asset_key(req.target)
	if resolved.kind == .forbidden {
		write_http_response(mut conn, 403, 'Forbidden', 'text/plain; charset=utf-8',
			'forbidden'.bytes(), [])
		return
	}
	if resolved.kind == .too_long {
		write_http_response(mut conn, 414, 'URI Too Long', 'text/plain; charset=utf-8',
			'not found'.bytes(), [])
		return
	}
	mut served_key := resolved.key
	mut data := p.assets[served_key] or {
		served_key = 'index.html'
		p.assets['index.html'] or {
			write_http_response(mut conn, 404, 'Not Found', 'text/plain; charset=utf-8',
				'not found'.bytes(), [])
			return
		}
	}
	ctype := content_type_for_asset(served_key)
	mut extra := [
		'Cache-Control: no-cache',
		'X-Content-Type-Options: nosniff',
		"Content-Security-Policy: frame-ancestors 'none'",
	]
	if served_key == 'index.html' || served_key.ends_with('.html') {
		extra << 'Set-Cookie: ${proxy_cookie_name}=${p.proxy_token}; HttpOnly; SameSite=Strict; Path=/'
	}
	if req.method == 'HEAD' {
		mut lines := [
			'HTTP/1.1 200 OK',
			'Content-Type: ${ctype}',
			'Content-Length: ${data.len}',
			'Connection: close',
		]
		lines << extra
		conn.write_string(lines.join('\r\n') + '\r\n\r\n') or {}
		return
	}
	write_http_response(mut conn, 200, 'OK', ctype, data, extra)
}

fn (mut p ProxyServer) handle_api_proxy(mut conn net.TcpConn, req ParsedHttpRequest) {
	if !is_valid_same_origin_request(req.headers_lc, p.authority)
		|| !has_valid_proxy_capability(req.headers_lc, p.proxy_token) {
		write_json_error(mut conn, 403, 'Forbidden', 'forbidden')
		return
	}

	if cl_raw := req.headers_lc['content-length'] {
		cl := cl_raw.trim_space().i64()
		if cl > max_proxy_body_bytes {
			write_json_error(mut conn, 413, 'Payload Too Large', 'request body too large')
			return
		}
	}

	rewritten_target, _ := rewrite_backend_target(req.target) or {
		write_json_error(mut conn, 400, 'Bad Request', 'invalid API path')
		return
	}

	backend_base, auth_hdr := p.current_backend_target_and_auth()
	if backend_base == '' {
		write_json_error(mut conn, 503, 'Service Unavailable', 'backend not ready')
		return
	}

	parsed_backend := urllib.parse(backend_base) or {
		write_json_error(mut conn, 502, 'Bad Gateway', 'invalid backend URL')
		return
	}
	scheme := parsed_backend.scheme.to_lower()
	if scheme != 'http' && scheme != 'https' {
		write_json_error(mut conn, 502, 'Bad Gateway', 'unsupported backend scheme')
		return
	}
	is_tls := scheme == 'https'
	upstream_host_port := parsed_backend.host
	upstream_hostname := parsed_backend.hostname()
	upstream_port_str := parsed_backend.port()
	upstream_port := if upstream_port_str != '' {
		upstream_port_str.int()
	} else if is_tls {
		443
	} else {
		80
	}
	base_prefix := parsed_backend.path.trim_right('/')
	upstream_target := if base_prefix != '' && base_prefix != '/' {
		'${base_prefix}${rewritten_target}'
	} else {
		rewritten_target
	}

	req_body := read_client_body(mut conn, req) or {
		if err.msg() == 'body-too-large' {
			write_json_error(mut conn, 413, 'Payload Too Large', 'request body too large')
		} else {
			write_json_error(mut conn, 400, 'Bad Request', 'incomplete request body')
		}
		return
	}

	mut upstream := ProxyUpstream{}
	if is_tls {
		mut ssl_conn := ssl.new_ssl_conn(validate: true) or {
			write_json_error(mut conn, 502, 'Bad Gateway', 'TLS initialization failed: ${err.msg()}')
			return
		}
		ssl_conn.dial(upstream_hostname, upstream_port) or {
			ssl_conn.close() or {}
			write_json_error(mut conn, 502, 'Bad Gateway', 'remote TLS proxy failed: ${err.msg()}')
			return
		}
		p.track_tls_conn(ssl_conn)
		upstream = ProxyUpstream{
			is_tls: true
			tls:    ssl_conn
		}
	} else {
		mut tcp_conn := net.dial_tcp(upstream_host_port) or {
			write_json_error(mut conn, 502, 'Bad Gateway', 'backend proxy failed: ${err.msg()}')
			return
		}
		p.track_conn(tcp_conn)
		upstream = ProxyUpstream{
			is_tls: false
			tcp:    tcp_conn
		}
	}
	defer {
		if upstream.is_tls {
			p.untrack_tls_conn(upstream.tls)
		} else {
			p.untrack_conn(upstream.tcp)
		}
		upstream.close()
	}
	upstream.set_read_timeout(120 * time.second)

	mut out_headers := []string{}
	out_headers << '${req.method} ${upstream_target} HTTP/1.1'
	out_headers << 'Host: ${upstream_host_port}'
	for i in 0 .. req.header_keys.len {
		k := req.header_keys[i]
		v := req.header_vals[i]
		low := k.to_lower()
		if low in ['host', 'connection', 'authorization', 'x-atk-desktop', proxy_token_header,
			'transfer-encoding', 'content-length'] {
			continue
		}
		if low == 'cookie' {
			cleaned := strip_proxy_cookie(v, proxy_cookie_name)
			if cleaned != '' {
				out_headers << 'Cookie: ${cleaned}'
			}
			continue
		}
		out_headers << '${k}: ${v}'
	}
	if req_body.len > 0 || req.method in ['POST', 'PUT', 'PATCH'] {
		out_headers << 'Content-Length: ${req_body.len}'
	}
	if !is_tls && is_loopback_hostname(upstream_hostname) {
		out_headers << 'x-atk-desktop: 1'
	}
	if auth_hdr != '' {
		out_headers << 'Authorization: ${auth_hdr}'
	}
	out_headers << 'Connection: close'

	upstream.write_string(out_headers.join('\r\n') + '\r\n\r\n') or {
		write_json_error(mut conn, 502, 'Bad Gateway', 'backend write failed')
		return
	}
	if req_body.len > 0 {
		upstream.write(req_body) or {
			write_json_error(mut conn, 502, 'Bad Gateway', 'backend body write failed')
			return
		}
	}

	relay_upstream_response(mut upstream, mut conn, req.method)
}

fn read_client_body(mut conn net.TcpConn, req ParsedHttpRequest) ![]u8 {
	if cl_raw := req.headers_lc['content-length'] {
		cl := cl_raw.trim_space().int()
		if cl < 0 || cl > max_proxy_body_bytes {
			return error('body-too-large')
		}
		if cl == 0 {
			return []u8{}
		}
		mut body := []u8{cap: cl}
		if req.body_prefix.len >= cl {
			return req.body_prefix[..cl]
		}
		body << req.body_prefix
		mut tmp := []u8{len: 8192}
		for body.len < cl {
			n := conn.read(mut tmp) or { return error('read body failed') }
			if n <= 0 {
				return error('unexpected eof')
			}
			need := cl - body.len
			take := if n < need { n } else { need }
			body << tmp[..take]
		}
		return body
	}
	te := (req.headers_lc['transfer-encoding'] or { '' }).to_lower()
	if te.contains('chunked') {
		return read_chunked_body(mut conn, req.body_prefix)!
	}
	return []u8{}
}

fn read_chunked_body(mut conn net.TcpConn, prefix []u8) ![]u8 {
	mut buf := prefix.clone()
	mut out := []u8{}
	mut tmp := []u8{len: 8192}
	for {
		mut crlf := find_crlf(buf)
		for crlf == none {
			n := conn.read(mut tmp) or { return error('chunk read failed') }
			if n <= 0 {
				return error('unexpected chunk eof')
			}
			buf << tmp[..n]
			crlf = find_crlf(buf)
		}
		idx := crlf or { return error('impossible') }
		size_str := buf[..idx].bytestr().all_before(';').trim_space()
		chunk_size := parse_hex_size(size_str)!
		buf = buf[idx + 2..].clone()
		if chunk_size == 0 {
			return out
		}
		if out.len + chunk_size > max_proxy_body_bytes {
			return error('body-too-large')
		}
		for buf.len < chunk_size + 2 {
			n := conn.read(mut tmp) or { return error('chunk data failed') }
			if n <= 0 {
				return error('unexpected chunk eof')
			}
			buf << tmp[..n]
		}
		out << buf[..chunk_size]
		buf = buf[chunk_size + 2..].clone()
	}
	return out
}

fn find_crlf(buf []u8) ?int {
	if buf.len < 2 {
		return none
	}
	for i in 0 .. buf.len - 1 {
		if buf[i] == `\r` && buf[i + 1] == `\n` {
			return i
		}
	}
	return none
}

fn parse_hex_size(raw string) !int {
	if raw.len == 0 || raw.len > 8 {
		return error('invalid chunk size')
	}
	mut val := 0
	for ch in raw {
		val *= 16
		if ch >= `0` && ch <= `9` {
			val += int(ch - `0`)
		} else if ch >= `a` && ch <= `f` {
			val += 10 + int(ch - `a`)
		} else if ch >= `A` && ch <= `F` {
			val += 10 + int(ch - `A`)
		} else {
			return error('invalid hex digit')
		}
	}
	return val
}

fn relay_upstream_response(mut upstream ProxyUpstream, mut downstream net.TcpConn, req_method string) {
	mut buf := []u8{}
	mut tmp := []u8{len: 16384}
	mut header_end := -1
	for {
		n := upstream.read(mut tmp) or {
			write_json_error(mut downstream, 502, 'Bad Gateway', 'backend response read failed')
			return
		}
		if n <= 0 {
			write_json_error(mut downstream, 502, 'Bad Gateway', 'backend closed before headers')
			return
		}
		buf << tmp[..n]
		if idx := find_header_end(buf) {
			header_end = idx
			break
		}
		if buf.len > max_header_bytes {
			write_json_error(mut downstream, 502, 'Bad Gateway', 'backend headers too large')
			return
		}
	}

	head_str := buf[..header_end].bytestr()
	tail := buf[header_end + 4..].clone()
	lines := head_str.split('\r\n')
	if lines.len == 0 {
		write_json_error(mut downstream, 502, 'Bad Gateway', 'empty backend response')
		return
	}
	status_parts := lines[0].split(' ')
	status_code := if status_parts.len >= 2 { status_parts[1].int() } else { 502 }

	mut out_lines := [lines[0]]
	mut content_length := i64(-1)
	mut is_chunked := false
	mut is_sse := false
	for i in 1 .. lines.len {
		line := lines[i]
		colon := line.index(':') or { continue }
		k := line[..colon].trim_space()
		v := line[colon + 1..].trim_space()
		low := k.to_lower()
		if low in ['connection', 'authorization', proxy_token_header] {
			continue
		}
		if low == 'content-length' {
			content_length = v.i64()
		} else if low == 'transfer-encoding' && v.to_lower().contains('chunked') {
			is_chunked = true
		} else if low == 'content-type' && v.to_lower().contains('text/event-stream') {
			is_sse = true
		}
		out_lines << '${k}: ${v}'
	}
	out_lines << 'Connection: close'

	downstream.write_string(out_lines.join('\r\n') + '\r\n\r\n') or { return }

	if req_method == 'HEAD' || status_code == 204 || status_code == 304
		|| (status_code >= 100 && status_code < 200) {
		return
	}

	if is_sse {
		upstream.set_read_timeout(0)
	}

	if content_length >= 0 && !is_chunked {
		mut remaining := content_length
		if tail.len > 0 {
			send_len := if i64(tail.len) <= remaining { tail.len } else { int(remaining) }
			if send_len > 0 {
				downstream.write(tail[..send_len]) or { return }
				remaining -= i64(send_len)
			}
		}
		for remaining > 0 {
			n := upstream.read(mut tmp) or { return }
			if n <= 0 {
				return
			}
			send_len := if i64(n) <= remaining { n } else { int(remaining) }
			downstream.write(tmp[..send_len]) or { return }
			remaining -= i64(send_len)
		}
		return
	}

	if tail.len > 0 {
		downstream.write(tail) or { return }
		if is_chunked && tail.bytestr().ends_with('0\r\n\r\n') {
			return
		}
	}
	mut recent_tail := if tail.len > 8 { tail[tail.len - 8..].clone() } else { tail.clone() }
	for {
		n := upstream.read(mut tmp) or { return }
		if n <= 0 {
			return
		}
		downstream.write(tmp[..n]) or { return }
		if is_chunked {
			recent_tail << tmp[..n]
			if recent_tail.len > 8 {
				recent_tail = recent_tail[recent_tail.len - 8..].clone()
			}
			if recent_tail.bytestr().ends_with('0\r\n\r\n') {
				return
			}
		}
	}
}
