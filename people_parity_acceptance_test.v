module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct PeopleParityHTTPServer {
	app          &App
	server_ready chan &veb.Server
}

pub fn (mut app PeopleParityHTTPServer) init_server(server &veb.Server) {
	app.server_ready <- server
}

@['/v1/people'; get]
pub fn (mut app PeopleParityHTTPServer) list_people_ep(mut ctx Context) veb.Result {
	return app.app.list_people(mut ctx)
}

@['/v1/people'; post]
pub fn (mut app PeopleParityHTTPServer) create_person_ep(mut ctx Context) veb.Result {
	return app.app.create_person(mut ctx)
}

@['/v1/people/:id'; get]
pub fn (mut app PeopleParityHTTPServer) get_person_ep(mut ctx Context, id string) veb.Result {
	return app.app.get_person_route(mut ctx, id)
}

@['/v1/people/:id'; put]
pub fn (mut app PeopleParityHTTPServer) update_person_ep(mut ctx Context, id string) veb.Result {
	return app.app.update_person_route(mut ctx, id)
}

@['/v1/people/:id/start'; post]
pub fn (mut app PeopleParityHTTPServer) start_person_ep(mut ctx Context, id string) veb.Result {
	return app.app.start_person_route(mut ctx, id)
}

@['/v1/sessions'; post]
pub fn (mut app PeopleParityHTTPServer) create_session_ep(mut ctx Context) veb.Result {
	return app.app.create_session(mut ctx)
}

@['/v1/sessions/:id'; get]
pub fn (mut app PeopleParityHTTPServer) get_session_ep(mut ctx Context, id string) veb.Result {
	return app.app.get_session(mut ctx, id)
}

@['/v1/sessions/:id/messages'; post]
pub fn (mut app PeopleParityHTTPServer) send_message_ep(mut ctx Context, id string) veb.Result {
	return app.app.send_session_message(mut ctx, id)
}

@['/v1/providers/cli'; get]
pub fn (mut app PeopleParityHTTPServer) list_cli_providers_ep(mut ctx Context) veb.Result {
	return app.app.list_cli_providers(mut ctx)
}

@['/v1/config/model'; get]
pub fn (mut app PeopleParityHTTPServer) get_model_settings_ep(mut ctx Context) veb.Result {
	return app.app.get_model_settings(mut ctx)
}

fn parity_temp_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or {
		assert false, err.msg()
		panic(err)
	}
	return dir
}

fn parity_run_http_server(mut app PeopleParityHTTPServer, port int) {
	api_auth_state().configure('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
		'', true)
	veb.run_at[PeopleParityHTTPServer, Context](mut app,
		host:   '127.0.0.1'
		family: .ip
		port:   port
	) or { panic(err) }
}

fn parity_start_http(app &App) (&veb.Server, thread, int) {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut server_app := &PeopleParityHTTPServer{
		app:          unsafe { app }
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn parity_run_http_server(mut server_app, port)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	return server, server_thread, port
}

fn parity_http_request(method http.Method, url string, body string) http.Response {
	return http.fetch(
		url:           url
		method:        method
		data:          body
		header:        http.new_header_from_map({
			http.CommonHeader.content_type:  'application/json'
			http.CommonHeader.authorization: 'Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
		})
		read_timeout:  15 * time.second
		write_timeout: 15 * time.second
	) or { panic(err) }
}

fn test_people_parity_create_disk_schema_merge_live_update_and_start_session() {
	root := parity_temp_dir('veasel-people-parity')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }

	script := os.join_path(root, 'live-custom-runner.sh')
	os.write_file(script, '#!/bin/sh\necho "PARITY_CUSTOM_OUT:$*"\n') or { panic(err) }
	os.chmod(script, 0o755) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	server, server_thread, port := parity_start_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}
	base := 'http://127.0.0.1:${port}'

	// 1. Create Person with harness:'agy' and full Veasel + avatar config via POST /v1/people.
	create_body := json2.encode({
		'workspace':          json2.Any(ws)
		'spec':               json2.Any(person_spec_id)
		'id':                 json2.Any('agy-architect')
		'name':               json2.Any('Agy Architect')
		'role':               json2.Any('architect')
		'goal':               json2.Any('Design clean systems with Antigravity CLI.')
		'notes':              json2.Any('Prefers modular boundaries.')
		'harness':            json2.Any('agy')
		'cli_flags':          json2.Any([json2.Any('--verbose'), json2.Any('--timeout=30')])
		'system_prompt':      json2.Any('Always produce concise architectural notes.')
		'preferred_provider': json2.Any('agy')
		'preferred_model':    json2.Any('default')
		'permission_mode':    json2.Any('accept-edits')
		'permissions':        json2.Any({
			'allow_tools':      json2.Any([json2.Any('read'), json2.Any('grep')])
			'deny_tools':       json2.Any([json2.Any('bash')])
			'allow_auto_edit':  json2.Any(true)
			'allow_autonomous': json2.Any(false)
		})
		'skills':             json2.Any([json2.Any('assistant'), json2.Any('creative/creative-studio')])
		'mcp_servers':        json2.Any([json2.Any('github')])
		'studio_bindings':    json2.Any([json2.Any('engineering-village'), json2.Any('guild-studio')])
		'project_bindings':   json2.Any([json2.Any('veasel')])
		'isolation':          json2.Any('worktree')
		'budget':             json2.Any({
			'max_tokens':   json2.Any(4000)
			'max_cost_usd': json2.Any(2.5)
			'max_seconds':  json2.Any(120)
		})
		'avatar':             json2.Any({
			'character': json2.Any('architect')
			'accent':    json2.Any('#3B82F6')
			'sprite':    json2.Any('architect')
			'outfit':    json2.Any('hearth-robe')
			'hat':       json2.Any('goggles')
			'accessory': json2.Any('lantern')
		})
	})
	created := parity_http_request(.post, '${base}/v1/people', create_body)
	assert created.status_code == 201, created.body

	// Verify <workspace>/people/agy-architect.json strictly conforms to agent-toolkit/person@1.
	disk_path := os.join_path(ws, 'people', 'agy-architect.json')
	assert os.is_file(disk_path)
	disk_raw := os.read_file(disk_path) or { panic(err) }
	disk_obj := json2.decode[map[string]json2.Any](disk_raw) or { panic(err) }
	allowed_disk_keys := ['spec', 'id', 'name', 'role', 'goal', 'notes', 'archived', 'definition_id',
		'avatar', 'preferred_provider', 'preferred_model', 'capabilities', 'skills', 'mcp_servers',
		'isolation', 'budget', 'import_source']
	for k, _ in disk_obj {
		assert k in allowed_disk_keys, 'unexpected non-schema key in disk person json: ${k}'
	}
	for req in ['spec', 'id', 'name', 'role', 'goal', 'archived'] {
		assert req in disk_obj, 'missing required key in disk person json: ${req}'
	}
	assert (disk_obj['spec'] or { json2.Any('') }).str() == 'agent-toolkit/person@1'
	disk_av := (disk_obj['avatar'] or { panic('missing avatar on disk') }).as_map()
	for ak, _ in disk_av {
		assert ak in ['character', 'accent'], 'unexpected extended avatar key on disk: ${ak}'
	}
	assert (disk_av['character'] or { json2.Any('') }).str() == 'architect'
	assert (disk_av['accent'] or { json2.Any('') }).str() == '#3B82F6'

	// Verify GET /v1/people/:id returns all merged config fields.
	got_resp := parity_http_request(.get, '${base}/v1/people/agy-architect?workspace=${ws}', '')
	assert got_resp.status_code == 200, got_resp.body
	got_decoded := json2.decode[PersonResponse](got_resp.body) or { panic(err) }
	assert got_decoded.ok
	p := got_decoded.person
	assert p.harness == 'agy'
	assert p.cli_flags == ['--verbose', '--timeout=30']
	assert p.system_prompt == 'Always produce concise architectural notes.'
	assert p.skills == ['assistant', 'creative/creative-studio']
	assert p.mcp_servers == ['github']
	assert p.studio_bindings == ['engineering-village', 'guild-studio']
	assert p.project_bindings == ['veasel']
	assert p.permission_mode == 'accept-edits'
	if perms := p.permissions {
		assert perms.allow_tools == ['read', 'grep']
		assert perms.deny_tools == ['bash']
		assert (perms.allow_auto_edit or { false }) == true
		assert (perms.allow_autonomous or { true }) == false
	} else {
		assert false, 'expected merged permissions'
	}
	if b := p.budget {
		assert (b.max_tokens or { -1 }) == 4000
		assert (b.max_cost_usd or { -1.0 }) == 2.5
		assert (b.max_seconds or { -1 }) == 120
	} else {
		assert false, 'expected merged budget'
	}
	if av := p.avatar {
		assert av.character == 'architect'
		assert av.accent == '#3B82F6'
		assert av.sprite == 'architect'
		assert av.outfit == 'hearth-robe'
		assert av.hat == 'goggles'
		assert av.accessory == 'lantern'
	} else {
		assert false, 'expected merged avatar'
	}

	// 2. Live PUT /v1/people/:id update (zero env vars, zero restart) -> immediate start reflects updates.
	update_custom_body := json2.encode({
		'workspace':          json2.Any(ws)
		'spec':               json2.Any(person_spec_id)
		'id':                 json2.Any('agy-architect')
		'name':               json2.Any('Agy Architect Live')
		'role':               json2.Any('architect')
		'goal':               json2.Any('Execute live-updated custom runner without restart.')
		'harness':            json2.Any('custom')
		'custom_command':     json2.Any(script)
		'cli_flags':          json2.Any([json2.Any('--tag'), json2.Any('live-updated')])
		'system_prompt':      json2.Any('LIVE_UPDATED_PROMPT_V2')
		'preferred_provider': json2.Any('custom')
		'preferred_model':    json2.Any('custom')
		'permission_mode':    json2.Any('ask')
		'permissions':        json2.Any({
			'allow_tools': json2.Any([json2.Any('read')])
			'deny_tools':  json2.Any([json2.Any('bash'), json2.Any('edit')])
		})
		'skills':             json2.Any([json2.Any('docs-generator')])
		'mcp_servers':        json2.Any([json2.Any('playwright')])
		'studio_bindings':    json2.Any([json2.Any('refinery-forge')])
		'project_bindings':   json2.Any([json2.Any('veasel'), json2.Any('website')])
		'budget':             json2.Any({
			'max_tokens':  json2.Any(1500)
			'max_seconds': json2.Any(45)
		})
		'avatar':             json2.Any({
			'character': json2.Any('maker')
			'accent':    json2.Any('#10B981')
			'sprite':    json2.Any('implementer')
			'outfit':    json2.Any('tinker-apron')
			'hat':       json2.Any('hood')
			'accessory': json2.Any('wrench')
		})
	})
	updated := parity_http_request(.put, '${base}/v1/people/agy-architect', update_custom_body)
	assert updated.status_code == 200, updated.body

	started_custom := parity_http_request(.post, '${base}/v1/people/agy-architect/start',
		json2.encode({
			'workspace': json2.Any(ws)
		}))
	assert started_custom.status_code == 201, started_custom.body
	start_obj := json2.decode[map[string]json2.Any](started_custom.body) or { panic(err) }
	vs_map := (start_obj['veasel_session'] or { panic('missing veasel_session') }).as_map()
	custom_sess_id := (vs_map['id'] or { json2.Any('') }).str()
	assert custom_sess_id.len > 0

	sess_resp := parity_http_request(.get, '${base}/v1/sessions/${custom_sess_id}', '')
	assert sess_resp.status_code == 200, sess_resp.body
	custom_sess := json2.decode[Session](sess_resp.body) or { panic(err) }
	assert custom_sess.person_id == 'agy-architect'
	assert custom_sess.harness == 'custom'
	assert custom_sess.custom_command == script
	assert custom_sess.cli_flags == ['--tag', 'live-updated']
	assert custom_sess.system_prompt == 'LIVE_UPDATED_PROMPT_V2'
	assert custom_sess.skills == ['docs-generator']
	assert custom_sess.mcp_servers == ['playwright']
	if cb := custom_sess.budget {
		assert (cb.max_tokens or { -1 }) == 1500
		assert cb.max_cost_usd == none
		assert (cb.max_seconds or { -1 }) == 45
	} else {
		assert false, 'expected veasel_session budget'
	}

	// Execute a turn on the started session and verify live-updated flags + command run.
	turn_resp := parity_http_request(.post, '${base}/v1/sessions/${custom_sess_id}/messages',
		json2.encode({
			'content': json2.Any('ping parity runner')
		}))
	assert turn_resp.status_code == 200, turn_resp.body
	assert turn_resp.body.contains('PARITY_CUSTOM_OUT:--tag live-updated')
	assert turn_resp.body.contains('ping parity runner')

	// Update back to harness:'agy' via PUT and verify immediate /start reflects updated agy config.
	update_agy_body := json2.encode({
		'workspace':          json2.Any(ws)
		'spec':               json2.Any(person_spec_id)
		'id':                 json2.Any('agy-architect')
		'name':               json2.Any('Agy Architect V3')
		'role':               json2.Any('architect')
		'goal':               json2.Any('Run updated agy config live.')
		'harness':            json2.Any('agy')
		'cli_flags':          json2.Any([json2.Any('--agy-live')])
		'system_prompt':      json2.Any('AGY_LIVE_PROMPT_V3')
		'preferred_provider': json2.Any('agy')
		'preferred_model':    json2.Any('default')
		'permission_mode':    json2.Any('plan')
		'skills':             json2.Any([json2.Any('assistant')])
		'mcp_servers':        json2.Any([json2.Any('github')])
		'budget':             json2.Any({
			'max_tokens': json2.Any(2200)
		})
	})
	updated_agy := parity_http_request(.put, '${base}/v1/people/agy-architect', update_agy_body)
	assert updated_agy.status_code == 200, updated_agy.body

	started_agy := parity_http_request(.post, '${base}/v1/people/agy-architect/start',
		json2.encode({
			'workspace': json2.Any(ws)
		}))
	assert started_agy.status_code == 201, started_agy.body
	agy_start_obj := json2.decode[map[string]json2.Any](started_agy.body) or { panic(err) }
	agy_vs_map := (agy_start_obj['veasel_session'] or { panic('missing veasel_session') }).as_map()
	agy_sess_id := (agy_vs_map['id'] or { json2.Any('') }).str()
	agy_sess_resp := parity_http_request(.get, '${base}/v1/sessions/${agy_sess_id}', '')
	assert agy_sess_resp.status_code == 200, agy_sess_resp.body
	agy_sess := json2.decode[Session](agy_sess_resp.body) or { panic(err) }
	assert agy_sess.harness == 'agy'
	assert agy_sess.preferred_provider == 'agy'
	assert agy_sess.cli_flags == ['--agy-live']
	assert agy_sess.system_prompt == 'AGY_LIVE_PROMPT_V3'
	assert agy_sess.skills == ['assistant']
	assert agy_sess.mcp_servers == ['github']
	assert agy_sess.permission_mode == 'plan'
	if ab := agy_sess.budget {
		assert (ab.max_tokens or { -1 }) == 2200
	} else {
		assert false, 'expected agy session budget'
	}
}

fn test_people_parity_fail_closed_validation() {
	root := parity_temp_dir('veasel-people-failclosed')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	server, server_thread, port := parity_start_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}
	base := 'http://127.0.0.1:${port}'

	// Seed a valid Person with permission_mode:'bypass' for testing /start fail-closed behavior.
	seed := parity_http_request(.post, '${base}/v1/people', json2.encode({
		'workspace':       json2.Any(ws)
		'spec':            json2.Any(person_spec_id)
		'id':              json2.Any('guard-bot')
		'name':            json2.Any('Guard Bot')
		'role':            json2.Any('reviewer')
		'goal':            json2.Any('Enforce fail-closed rules.')
		'harness':         json2.Any('agy')
		'permission_mode': json2.Any('bypass')
	}))
	assert seed.status_code == 201, seed.body

	// 1. permission_mode:'bypass' without confirm_bypass:true rejected with 400/409 on /start and /v1/sessions.
	bad_start := parity_http_request(.post, '${base}/v1/people/guard-bot/start', json2.encode({
		'workspace': json2.Any(ws)
	}))
	assert bad_start.status_code in [400, 409], bad_start.body

	bad_sess := parity_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':           json2.Any('Bypass No Confirm')
		'directory':       json2.Any(ws)
		'harness':         json2.Any('agy')
		'permission_mode': json2.Any('bypass')
		'confirm_bypass':  json2.Any(false)
	}))
	assert bad_sess.status_code in [400, 409], bad_sess.body

	ok_start := parity_http_request(.post, '${base}/v1/people/guard-bot/start', json2.encode({
		'workspace':      json2.Any(ws)
		'confirm_bypass': json2.Any(true)
	}))
	assert ok_start.status_code == 201, ok_start.body

	// 2. Dangerous escalation cli_flags without bypass+confirm_bypass rejected; protocol-clobbering flags rejected.
	for bad_flag in ['--dangerously-skip-permissions', '--yolo', '--allow-all-tools', '--force',
		'-f', '-p', '--acp', '--output-format', '--resume'] {
		resp := parity_http_request(.post, '${base}/v1/people', json2.encode({
			'workspace':       json2.Any(ws)
			'spec':            json2.Any(person_spec_id)
			'id':              json2.Any('bad-flag-bot')
			'name':            json2.Any('Bad Flag Bot')
			'role':            json2.Any('reviewer')
			'goal':            json2.Any('Must be rejected.')
			'harness':         json2.Any('agy')
			'permission_mode': json2.Any('ask')
			'cli_flags':       json2.Any([json2.Any(bad_flag)])
		}))
		assert resp.status_code == 400, 'expected 400 for cli_flag ${bad_flag}, got ${resp.status_code}: ${resp.body}'
	}

	// 3. Secret-like token in system_prompt rejected.
	for secret in ['use sk-ant-api03-1234567890abcdef1234567890abcdef',
		'token ghp_1234567890abcdef1234567890abcdef1234'] {
		resp := parity_http_request(.post, '${base}/v1/people', json2.encode({
			'workspace':     json2.Any(ws)
			'spec':          json2.Any(person_spec_id)
			'id':            json2.Any('secret-prompt-bot')
			'name':          json2.Any('Secret Bot')
			'role':          json2.Any('reviewer')
			'goal':          json2.Any('Must reject secrets.')
			'system_prompt': json2.Any(secret)
		}))
		assert resp.status_code == 400, 'expected 400 for secret in system_prompt, got ${resp.status_code}: ${resp.body}'

		upd_resp := parity_http_request(.put, '${base}/v1/people/guard-bot', json2.encode({
			'workspace':     json2.Any(ws)
			'spec':          json2.Any(person_spec_id)
			'id':            json2.Any('guard-bot')
			'name':          json2.Any('Guard Bot')
			'role':          json2.Any('reviewer')
			'goal':          json2.Any('Enforce fail-closed rules.')
			'system_prompt': json2.Any(secret)
		}))
		assert upd_resp.status_code == 400, 'expected 400 on PUT for secret in system_prompt, got ${upd_resp.status_code}'
	}

	// 4. Shell metacharacters in custom_command rejected.
	for bad_cmd in ['sh;id', 'cmd && whoami', 'bin | cat', 'bin arg', 'foo\$bar', 'run `id`'] {
		resp := parity_http_request(.post, '${base}/v1/people', json2.encode({
			'workspace':      json2.Any(ws)
			'spec':           json2.Any(person_spec_id)
			'id':             json2.Any('bad-cmd-bot')
			'name':           json2.Any('Bad Cmd Bot')
			'role':           json2.Any('builder')
			'goal':           json2.Any('Must reject shell metacharacters.')
			'harness':        json2.Any('custom')
			'custom_command': json2.Any(bad_cmd)
		}))
		assert resp.status_code == 400, 'expected 400 for custom_command "${bad_cmd}", got ${resp.status_code}: ${resp.body}'
	}
}

fn test_providers_cli_and_model_config_expose_agy_and_preserve_http_gemini() {
	prior_autodetect := os.getenv_opt('VEASEL_ENABLE_CLI_AUTODETECT_IN_TESTS')
	prior_disable := os.getenv_opt('VEASEL_DISABLE_CLI_AUTODETECT')
	os.setenv('VEASEL_ENABLE_CLI_AUTODETECT_IN_TESTS', '1', true)
	os.unsetenv('VEASEL_DISABLE_CLI_AUTODETECT')
	defer {
		if v := prior_autodetect {
			os.setenv('VEASEL_ENABLE_CLI_AUTODETECT_IN_TESTS', v, true)
		} else {
			os.unsetenv('VEASEL_ENABLE_CLI_AUTODETECT_IN_TESTS')
		}
		if v := prior_disable {
			os.setenv('VEASEL_DISABLE_CLI_AUTODETECT', v, true)
		}
	}

	root := parity_temp_dir('veasel-providers-parity')
	defer { os.rmdir_all(root) or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	server, server_thread, port := parity_start_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}
	base := 'http://127.0.0.1:${port}'

	// 1. GET /v1/providers/cli exposes agy (not gemini-cli), copilot-cli, cursor-agent.
	cli_resp := parity_http_request(.get, '${base}/v1/providers/cli', '')
	assert cli_resp.status_code == 200, cli_resp.body
	cli_list := json2.decode[[]ProviderCliStatus](cli_resp.body) or { panic(err) }
	mut cli_by_id := map[string]ProviderCliStatus{}
	for item in cli_list {
		cli_by_id[item.id] = item
		assert item.exec != 'gemini', 'legacy gemini CLI exec must not be exposed'
	}
	assert 'gemini-cli' !in cli_by_id, 'legacy gemini-cli must be replaced by agy'
	assert 'agy' in cli_by_id, 'agy must be present in /v1/providers/cli'
	assert cli_by_id['agy'].exec == 'agy'
	assert cli_by_id['agy'].protocol == 'acp'
	assert 'copilot-cli' in cli_by_id, 'copilot-cli must be present in /v1/providers/cli'
	assert cli_by_id['copilot-cli'].exec == 'copilot'
	assert 'cursor-agent' in cli_by_id, 'cursor-agent must be present in /v1/providers/cli'
	assert cli_by_id['cursor-agent'].protocol == 'cursor-stream-json'

	// 2. GET /v1/config/model preserves HTTP gemini provider and exposes agy/copilot-cli/cursor-agent CLI providers.
	model_resp := parity_http_request(.get, '${base}/v1/config/model', '')
	assert model_resp.status_code == 200, model_resp.body
	model_view := json2.decode[ModelSettingsView](model_resp.body) or { panic(err) }

	mut has_http_gemini := false
	for prov in model_view.providers {
		if prov.id == 'gemini' {
			has_http_gemini = true
			break
		}
	}
	assert has_http_gemini, 'HTTP gemini provider must remain preserved in /v1/config/model'

	mut model_cli_ids := []string{}
	for cli in model_view.cli_providers {
		model_cli_ids << cli.id
	}
	assert 'gemini-cli' !in model_cli_ids
	assert 'agy' in model_cli_ids
	assert 'copilot-cli' in model_cli_ids
	assert 'cursor-agent' in model_cli_ids
}
