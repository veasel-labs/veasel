module main

import crypto.sha256
import json2
import net
import net.http
import net.urllib
import os
import time
import veb

struct MCPRegistryTestHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut s MCPRegistryTestHTTPServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

@['/v1/mcp/registry/validate'; get]
pub fn (mut s MCPRegistryTestHTTPServer) validate_mcp_registry(mut ctx Context) veb.Result {
	return s.app.validate_mcp_registry(mut ctx)
}

@['/v1/mcp/registry/parse'; post]
pub fn (mut s MCPRegistryTestHTTPServer) parse_mcp_registry(mut ctx Context) veb.Result {
	return s.app.parse_mcp_registry(mut ctx)
}

fn valid_server_json_fixture() string {
	return '{"\$schema":"https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json","name":"io.github.modelcontextprotocol/filesystem","title":"Filesystem","description":"Confined filesystem MCP server","version":"1.2.3","websiteUrl":"https://modelcontextprotocol.io","repository":{"url":"https://github.com/modelcontextprotocol/servers","source":"github","subfolder":"src/filesystem"},"packages":[{"registryType":"npm","registryBaseUrl":"https://registry.npmjs.org","identifier":"@modelcontextprotocol/server-filesystem","version":"1.2.3","fileSha256":"sha256:${'a'.repeat(64)}","runtimeHint":"npx","transport":{"type":"stdio"}}],"remotes":[{"type":"streamable-http","url":"https://mcp.example.com/v1/mcp","headers":[{"name":"Authorization","description":"Bearer token","isRequired":true,"isSecret":true}]}]}'
}

fn test_mcp_registry_parses_valid_server_json_and_verifies_sha256() {
	raw := valid_server_json_fixture()
	expected := sha256.sum256(raw.bytes()).hex()
	parsed := parse_and_verify_mcp_registry_server_json(raw, 'SHA256:${expected.to_upper()}') or {
		panic(err)
	}
	assert parsed.valid
	assert parsed.digest_verified
	assert parsed.sha256 == expected
	assert parsed.server.name == 'io.github.modelcontextprotocol/filesystem'
	assert parsed.server.version == '1.2.3'
	assert parsed.server.packages.len == 1
	assert parsed.server.packages[0].registry_type == 'npm'
	assert parsed.server.packages[0].file_sha256 == 'a'.repeat(64)
	assert parsed.server.packages[0].transport_type == 'stdio'
	assert parsed.server.remotes.len == 1
	assert parsed.server.remotes[0].transport_type == 'streamable-http'
	assert parsed.server.remotes[0].url == 'https://mcp.example.com/v1/mcp'
	assert parsed.server.remotes[0].headers.len == 1
	assert parsed.server.remotes[0].headers[0].is_secret
}

fn test_mcp_registry_rejects_sha256_digest_mismatch_fail_closed() {
	raw := valid_server_json_fixture()
	wrong_digest := 'f'.repeat(64)
	if _ := parse_and_verify_mcp_registry_server_json(raw, wrong_digest) {
		assert false, 'expected digest mismatch error'
	} else {
		assert err.msg().contains('digest mismatch')
	}
	if _ := normalize_mcp_registry_sha256('md5:${'a'.repeat(32)}') {
		assert false, 'expected unsupported digest algorithm rejection'
	}
	if _ := normalize_mcp_registry_sha256('short') {
		assert false, 'expected short digest rejection'
	}
}

fn test_mcp_registry_rejects_invalid_reverse_dns_names() {
	for valid_name in ['io.github.modelcontextprotocol/filesystem', 'com.example/my-server_1.0',
		'ai.smithery.tools/web-search'] {
		assert validate_mcp_registry_name(valid_name) or { panic(err) } == valid_name
	}
	for invalid_name in ['', 'filesystem', 'localhost/server', 'Com.Example/server',
		'io.github.owner/sub/extra', 'io.github.owner/../escape', 'io.github.owner/\${NAME}',
		'io..github/server', 'io.github.owner/-bad'] {
		if _ := validate_mcp_registry_name(invalid_name) {
			assert false, 'expected rejection for invalid name: ${invalid_name}'
		}
	}
}

fn test_mcp_registry_rejects_template_and_floating_versions() {
	for valid_ver in ['1.0.0', 'v2.4.1', '1.2.3-rc.1+build42', '2026.04.01'] {
		assert validate_mcp_registry_version(valid_ver) or { panic(err) } == valid_ver
	}
	for bad_ver in ['', '\${VERSION}', 'v\${VERSION}', '{{version}}', '\$VER', 'latest', 'LATEST',
		'nightly', 'canary', 'main', '*', '^1.0.0', '~1.2.0', '>=1.0.0', '1.2.x', '1.0.0 ', '1'] {
		if _ := validate_mcp_registry_version(bad_ver) {
			assert false, 'expected rejection for unpinned/template version: ${bad_ver}'
		}
	}
}

fn test_mcp_registry_enforces_https_only_remotes_and_rejects_unpinned_urls() {
	assert validate_mcp_registry_https_url('https://mcp.example.com/sse', 'remote')! == 'https://mcp.example.com/sse'
	for bad_url in ['http://mcp.example.com/sse', 'http://127.0.0.1:8080/mcp',
		'ftp://mcp.example.com/mcp', 'https://user:pass@mcp.example.com/mcp',
		'https://mcp.example.com/mcp#frag', 'https://mcp.example.com/\${PATH}/mcp',
		'https://mcp.example.com/{tenant}/mcp', 'https://mcp.example.com/mcp\nEvil: 1'] {
		if _ := validate_mcp_registry_https_url(bad_url, 'remote') {
			assert false, 'expected HTTPS-only rejection for URL: ${bad_url}'
		}
	}
	// Rejects server.json with cleartext http:// remote URL
	http_remote_doc := '{"name":"com.example/srv","version":"1.0.0","remotes":[{"type":"streamable-http","url":"http://insecure.example.com/mcp"}]}'
	if _ := parse_mcp_registry_server_json(http_remote_doc) {
		assert false, 'expected rejection of cleartext HTTP remote URL'
	} else {
		assert err.msg().contains('HTTPS')
	}
	// Rejects package with template version or OCI :latest tag
	template_pkg_doc := '{"name":"com.example/srv","version":"1.0.0","packages":[{"registryType":"npm","identifier":"@ex/srv","version":"\${VERSION}"}]}'
	if _ := parse_mcp_registry_server_json(template_pkg_doc) {
		assert false, 'expected rejection of template package version'
	}
	oci_latest_doc := '{"name":"com.example/srv","version":"1.0.0","packages":[{"registryType":"oci","identifier":"ghcr.io/example/mcp:latest","version":"1.0.0"}]}'
	if _ := parse_mcp_registry_server_json(oci_latest_doc) {
		assert false, 'expected rejection of OCI :latest floating tag'
	}
}

fn test_mcp_registry_catalog_parsing_and_search_url_hardening() {
	url := build_mcp_registry_search_url('', 'filesystem tools', 10)!
	assert url == 'https://registry.modelcontextprotocol.io/v0/servers?search=filesystem+tools&limit=10'
	if _ := build_mcp_registry_search_url('http://registry.example.com', 'fs', 10) {
		assert false, 'expected HTTP registry base URL to fail closed'
	}
	catalog_json := '{"servers":[{"server":${valid_server_json_fixture()},"_meta":{"io.modelcontextprotocol.registry/official":{"status":"active","publishedAt":"2026-10-01T00:00:00Z","isLatest":true}}},{"server":{"name":"bad","version":"\${VERSION}","remotes":[{"type":"sse","url":"http://bad.example.com"}]}}]}'
	catalog := parse_mcp_registry_catalog_response(catalog_json, default_mcp_registry_base_url,
		'filesystem')!
	assert catalog.entries.len == 1
	assert catalog.rejected_count == 1
	assert catalog.entries[0].is_latest
	assert catalog.entries[0].server.name == 'io.github.modelcontextprotocol/filesystem'
}

fn test_mcp_registry_api_validate_and_parse_endpoints() {
	data_dir := os.join_path(os.temp_dir(), 'veasel-mcp-reg-test-${os.getpid()}')
	os.mkdir_all(data_dir) or { panic(err) }
	defer { os.rmdir_all(data_dir) or {} }
	plugin_dir := os.join_path(data_dir, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }

	init_api_auth(data_dir) or { panic(err) }
	mut auth := api_auth_state()
	defer { auth.reset() }
	token := read_token_file(api_token_path(data_dir)) or { panic(err) }

	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := (listener.addr() or { panic(err) }).port() or { panic(err) }
	listener.close() or {}

	ready := chan &veb.Server{cap: 1}
	mut srv := &MCPRegistryTestHTTPServer{
		app:          app
		port:         port
		server_ready: ready
	}
	server_thread := spawn fn (mut s MCPRegistryTestHTTPServer, p int) {
		veb.run_at[MCPRegistryTestHTTPServer, Context](mut s,
			host:                 '127.0.0.1'
			family:               .ip
			port:                 p
			show_startup_message: false
		) or { panic(err) }
	}(mut srv, port)
	mut running := <-ready
	running.wait_till_running() or { panic(err) }
	defer {
		running.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}
	base := 'http://127.0.0.1:${port}'
	mut hdr := http.new_header()
	hdr.set(.authorization, 'Bearer ${token}')
	hdr.set(.content_type, 'application/json')

	// 1. GET /v1/mcp/registry/validate (policy inspection)
	policy_resp := http.fetch(url: '${base}/v1/mcp/registry/validate', header: hdr) or {
		panic(err)
	}
	assert policy_resp.status_code == 200
	policy_view := json2.decode[MCPRegistryValidationResult](policy_resp.body) or { panic(err) }
	assert policy_view.valid
	assert policy_view.mode == 'policy'
	assert policy_view.https_only
	assert !policy_view.allow_template_versions

	// 2. GET /v1/mcp/registry/validate with query fields (valid + invalid)
	ok_q := urllib.query_escape('https://mcp.example.com/sse')
	fields_resp := http.fetch(
		url:    '${base}/v1/mcp/registry/validate?name=com.example/srv&version=1.2.3&url=${ok_q}'
		header: hdr
	) or { panic(err) }
	assert fields_resp.status_code == 200
	fields_view := json2.decode[MCPRegistryValidationResult](fields_resp.body) or { panic(err) }
	assert fields_view.valid
	assert fields_view.mode == 'fields'
	assert fields_view.url == 'https://mcp.example.com/sse'

	bad_ver_resp := http.fetch(
		url:    '${base}/v1/mcp/registry/validate?name=com.example/srv&version=' +
			urllib.query_escape('\${VERSION}')
		header: hdr
	) or { panic(err) }
	assert bad_ver_resp.status_code == 400

	bad_url_resp := http.fetch(
		url:    '${base}/v1/mcp/registry/validate?url=' +
			urllib.query_escape('http://insecure.example.com/mcp')
		header: hdr
	) or { panic(err) }
	assert bad_url_resp.status_code == 400

	// 3. POST /v1/mcp/registry/parse (valid raw document + expected digest)
	raw_doc := valid_server_json_fixture()
	doc_sha := sha256.sum256(raw_doc.bytes()).hex()
	parse_resp := http.fetch(
		url:    '${base}/v1/mcp/registry/parse?expected_sha256=${doc_sha}'
		method: .post
		header: hdr
		data:   raw_doc
	) or { panic(err) }
	assert parse_resp.status_code == 200
	parse_view := json2.decode[MCPRegistryParseResult](parse_resp.body) or { panic(err) }
	assert parse_view.valid
	assert parse_view.digest_verified
	assert parse_view.sha256 == doc_sha

	// 4. POST /v1/mcp/registry/parse (digest mismatch returns 400 fail-closed)
	mismatch_resp := http.fetch(
		url:    '${base}/v1/mcp/registry/parse?expected_sha256=${'0'.repeat(64)}'
		method: .post
		header: hdr
		data:   raw_doc
	) or { panic(err) }
	assert mismatch_resp.status_code == 400
}
