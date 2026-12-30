module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct CatalogHTTPServer {
	app          &App
	server_ready chan &veb.Server
}

pub fn (mut s CatalogHTTPServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

pub fn (mut s CatalogHTTPServer) index(mut ctx Context) veb.Result {
	return ctx.text('ok')
}

@['/v1/config/models'; get]
pub fn (mut s CatalogHTTPServer) get_provider_models(mut ctx Context) veb.Result {
	return s.app.get_provider_models(mut ctx)
}

@['/v1/providers/cli'; get]
pub fn (mut s CatalogHTTPServer) list_cli_providers(mut ctx Context) veb.Result {
	return s.app.list_cli_providers(mut ctx)
}

fn run_catalog_http_server(mut server_app CatalogHTTPServer, port int) {
	api_auth_state().configure('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
		'', true)
	veb.run_at[CatalogHTTPServer, Context](mut server_app,
		host:                    '127.0.0.1'
		port:                    port
		family:                  .ip
		show_startup_message:    false
		timeout_in_seconds:      10
		max_request_buffer_size: 65536
	) or {}
}

fn start_catalog_http(app &App) (&veb.Server, thread, int) {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut server_app := &CatalogHTTPServer{
		app:          unsafe { app }
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_catalog_http_server(mut server_app, port)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	return server, server_thread, port
}

fn catalog_http_get(url string) http.Response {
	return http.fetch(
		url:           url
		method:        .get
		header:        http.new_header_from_map({
			http.CommonHeader.authorization: 'Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
		})
		read_timeout:  10 * time.second
		write_timeout: 10 * time.second
	) or { panic(err) }
}

fn test_every_wired_cli_harness_catalog_has_default_curated_models_and_efforts() {
	wired_ids := ['claude-code', 'codex', 'agy', 'copilot-cli', 'cursor-agent', 'opencode', 'muse',
		'pi', 'goose', 'aider', 'qwen-code']
	for id in wired_ids {
		spec := provider_cli_by_id(id) or { panic('missing registry spec for ${id}') }
		entries := cli_provider_model_catalog_entries(spec)
		assert entries.len > 1, 'harness ${id} must have default + curated models'
		assert entries[0].id == 'default', 'harness ${id} must list default first'
		expected_efforts := supported_efforts_for_provider(id, '')
		assert expected_efforts.len > 0
		mut seen := map[string]bool{}
		for entry in entries {
			assert entry.id !in seen, 'duplicate model ${entry.id} in ${id}'
			seen[entry.id] = true
			assert entry.supported_efforts == expected_efforts, 'harness ${id} model ${entry.id} missing supported_efforts'
		}
	}
	custom_entries := custom_cli_model_catalog_entries()
	assert custom_entries.len > 1
	assert custom_entries[0].id == 'default'
	assert custom_entries[0].supported_efforts.len > 0
}

fn test_parse_cli_model_list_output_handles_formats_and_filters_unsafe() {
	sample := [
		'MODEL           CONTEXT',
		'---',
		'anthropic/claude-sonnet-4-6  200k',
		'- openai/gpt-5.4',
		'\x1b[32mgemini-2.5-pro\x1b[0m',
		'anthropic/claude-sonnet-4-6',
		'default',
		'--dangerous-flag',
		'bad;injection',
		'',
	].join('\n')
	parsed := parse_cli_model_list_output(sample)
	assert parsed == ['anthropic/claude-sonnet-4-6', 'openai/gpt-5.4', 'gemini-2.5-pro']
}

fn test_provider_cli_status_exposes_default_models_and_supported_efforts() {
	spec := provider_cli_by_id('claude-code') or { panic('missing claude-code') }
	st := provider_cli_status_from_probe(spec, '/usr/bin/claude', '2.1.0', true)
	assert st.supported_efforts == ['low', 'medium', 'high', 'xhigh', 'max']
	assert st.default_models.len > 1
	assert st.default_models[0].id == 'default'
	assert st.default_models.any(it.id == 'claude-opus-4-6')

	codex_spec := provider_cli_by_id('codex') or { panic('missing codex') }
	codex_st := provider_cli_status_from_probe(codex_spec, '/usr/bin/codex', '0.172.0', true)
	assert codex_st.supported_efforts == ['minimal', 'low', 'medium', 'high', 'xhigh']
	assert codex_st.default_models.any(it.id == 'gpt-5.4')
}

fn test_http_config_models_and_providers_cli_endpoints() {
	root := os.join_path(os.temp_dir(), 'veasel-cat-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer {
		app.close()
		store.close() or {}
	}
	// Inject deterministic CLI status override so /v1/providers/cli never spawns external binaries.
	claude_spec := provider_cli_by_id('claude-code') or { panic('missing claude-code') }
	codex_spec := provider_cli_by_id('codex') or { panic('missing codex') }
	app.cli_provider_cache.set_override([
		provider_cli_status_from_probe(claude_spec, '/usr/bin/claude', '2.1.0', true),
		provider_cli_status_from_probe(codex_spec, '/usr/bin/codex', '0.172.0', true),
	])

	server, server_thread, port := start_catalog_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}
	base := 'http://127.0.0.1:${port}'

	for harness in ['claude-code', 'codex', 'agy', 'copilot-cli', 'cursor-agent', 'opencode', 'muse',
		'pi', 'goose', 'aider', 'qwen-code', 'custom'] {
		resp := catalog_http_get('${base}/v1/config/models?provider=${harness}')
		assert resp.status_code == 200, 'provider=${harness} failed: ${resp.body}'
		view := json2.decode[ModelCatalogView](resp.body) or { panic(err) }
		assert view.provider == harness
		assert view.models.len > 1, 'provider=${harness} returned too few models'
		assert view.models[0].id == 'default'
		assert view.models[0].supported_efforts.len > 0
	}

	cli_resp := catalog_http_get('${base}/v1/providers/cli')
	assert cli_resp.status_code == 200, cli_resp.body
	statuses := json2.decode[[]ProviderCliStatus](cli_resp.body) or { panic(err) }
	assert statuses.len == 2
	assert statuses[0].supported_efforts == ['low', 'medium', 'high', 'xhigh', 'max']
	assert statuses[0].default_models.len > 1
	assert statuses[1].supported_efforts == ['minimal', 'low', 'medium', 'high', 'xhigh']
	assert statuses[1].default_models.len > 1
}
