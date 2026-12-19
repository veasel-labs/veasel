module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

fn people_test_temp_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or {
		assert false, err.msg()
		panic(err)
	}
	return dir
}

fn test_people_atomic_validation_and_security_confinement() {
	ws := people_test_temp_dir('veasel-people-ws')
	defer { os.rmdir_all(ws) or {} }

	valid := Person{
		spec:               person_spec_id
		id:                 'video-editor'
		name:               'Maya'
		role:               'video-editor'
		goal:               'Edit technical screencasts cleanly'
		preferred_provider: 'anthropic'
		preferred_model:    'claude-sonnet'
		capabilities:       ['creative', 'video']
		skills:             ['kdenlive']
		mcp_servers:        ['kdenlive-mcp']
		isolation:          'worktree'
	}
	saved := save_workspace_person(ws, valid, true) or {
		assert false, err.msg()
		panic(err)
	}
	assert saved.id == 'video-editor'
	assert os.is_file(os.join_path(ws, 'people', 'video-editor.json'))

	// Reject oversized (> 64 KiB) or secret-containing raw inputs.
	oversized := '{"spec":"agent-toolkit/person@1","id":"big","name":"Big","role":"r","goal":"' +
		'a'.repeat(max_person_file_bytes + 128) + '"}'
	if _ := validate_person_json_raw(oversized) {
		assert false, 'oversized person json must fail'
	}

	secret_payload := '{"spec":"agent-toolkit/person@1","id":"sec","name":"Sec","role":"r","goal":"g","api_key":"sk-secret"}'
	if _ := validate_person_json_raw(secret_payload) {
		assert false, 'secret fields inside person json must be rejected'
	}

	// Reject symlinks on read/write (O_NOFOLLOW).
	outside := people_test_temp_dir('veasel-people-outside')
	defer { os.rmdir_all(outside) or {} }
	outside_file := os.join_path(outside, 'escape.json')
	os.write_file(outside_file, '{"spec":"agent-toolkit/person@1","id":"escape","name":"X","role":"r","goal":"g"}') or {
		panic(err)
	}
	sym_target := os.join_path(ws, 'people', 'escape.json')
	os.symlink(outside_file, sym_target) or { panic(err) }
	if _ := get_workspace_person(ws, 'escape') {
		assert false, 'symlink person file must be rejected'
	}
}

fn test_people_munder_import_review_and_bindings_precedence() {
	ws := people_test_temp_dir('veasel-people-teamwork')
	defer { os.rmdir_all(ws) or {} }

	// Munder import always coerces review_required=true and auto_spawn=false.
	munder_json := '{"spec":"munder-difflin/hire@1","name":"Dante","role":"community-manager","goal":"Manage OSS releases","character":"dwight","accent":"#ff6600","skills":["social-studio"],"ignored_secret_hint":"nope"}'
	review := review_munder_hire_payload(munder_json) or {
		assert false, err.msg()
		panic(err)
	}
	assert review.person.spec == person_spec_id
	assert review.person.import_source != none
	imp := review.person.import_source or { panic('missing import_source') }
	assert imp.review_required == true
	assert imp.auto_spawn == false
	assert imp.auto_install == false
	assert imp.live_sync == false
	assert 'ignored_secret_hint' in review.ignored

	save_workspace_person(ws, review.person, true) or {
		assert false, err.msg()
		panic(err)
	}
	// Add a second person with the same role so step 3 is ambiguous, forcing step 2 bindings!
	_ = save_workspace_person(ws, Person{
		spec:               person_spec_id
		id:                 'cm-backup'
		name:               'Clara'
		role:               'community-manager'
		goal:               'Backup CM'
		preferred_provider: 'openai'
		preferred_model:    'gpt-5'
	}, true) or {
		assert false, err.msg()
		panic(err)
	}

	// Step 4: Without binding and with 2 compatible people, resolves to ephemeral specialist.
	ephem := resolve_teamwork_person(ws, 'community-manager', '') or {
		assert false, err.msg()
		panic(err)
	}
	assert ephem.ephemeral == true
	assert ephem.person_id == ''

	// Step 2: Configure bindings.yaml -> resolves to bound person.
	bindings := save_workspace_person_bindings(ws, {
		'community-manager': review.person.id
	}) or {
		assert false, err.msg()
		panic(err)
	}
	assert bindings.len == 1
	assert bindings[0].person_id == review.person.id

	bound := resolve_teamwork_person(ws, 'community-manager', '') or {
		assert false, err.msg()
		panic(err)
	}
	assert bound.ephemeral == false
	assert bound.person_id == review.person.id

	// Step 1: Explicit person overrides bindings.
	explicit := resolve_teamwork_person(ws, 'community-manager', 'cm-backup') or {
		assert false, err.msg()
		panic(err)
	}
	assert explicit.person_id == 'cm-backup'
	assert explicit.provider == 'openai'

	// Explicit archived person fails closed.
	_ = save_workspace_person(ws, Person{
		spec:     person_spec_id
		id:       'cm-backup'
		name:     'Clara'
		role:     'community-manager'
		goal:     'Backup CM'
		archived: true
	}, false) or { panic(err) }
	if _ := resolve_teamwork_person(ws, 'community-manager', 'cm-backup') {
		assert false, 'explicit archived person must fail closed'
	}
}

fn test_people_sessions_lifecycle_and_startup_recovery() {
	ws := people_test_temp_dir('veasel-people-sessions')
	data_dir := people_test_temp_dir('veasel-people-db')
	defer { os.rmdir_all(ws) or {} }
	defer { os.rmdir_all(data_dir) or {} }

	db_path := os.join_path(data_dir, 'veasel.db')
	mut store := open_store(db_path) or {
		assert false, err.msg()
		panic(err)
	}
	sess := PersonSession{
		id:         'ps-1'
		workspace:  os.real_path(ws)
		person_id:  'dante'
		person:     'Dante'
		role:       'community-manager'
		project_id: 'veasel'
		cwd:        os.real_path(ws)
		provider:   'anthropic'
		model:      'claude-sonnet'
		pty_id:     'pty-123'
		status:     'launching'
		started_at: '2026-01-01T00:00:00Z'
	}
	store.insert_person_session(sess) or {
		assert false, err.msg()
		panic(err)
	}
	running := store.update_person_session_status('ps-1', 'running', 0, '') or {
		assert false, err.msg()
		panic(err)
	}
	assert running.status == 'running'

	// Reopen store -> interrupted recovery transitions launching/running sessions to interrupted.
	store.close()
	mut reopened := open_store(db_path) or {
		assert false, err.msg()
		panic(err)
	}
	defer { reopened.close() or {} }
	got := reopened.get_person_session('ps-1') or {
		assert false, err.msg()
		panic(err)
	}
	assert got.status == 'interrupted'
	assert got.ended_at.len > 0

	// Terminal state transitions fail closed.
	if _ := reopened.update_person_session_status('ps-1', 'running', 0, '') {
		assert false, 'interrupted -> running must be rejected'
	}
}

fn test_people_accepts_notes_and_namespaced_skill_refs() {
	ws := people_test_temp_dir('veasel-people-notes')
	defer { os.rmdir_all(ws) or {} }
	people_dir := os.join_path(ws, 'people')
	os.mkdir_all(people_dir, mode: 0o700) or { panic(err) }

	raw := '{
  "spec": "agent-toolkit/person@1",
  "id": "creative-director",
  "name": "Creative Director",
  "role": "creative-director",
  "definition_id": "creative-director",
  "goal": "Own creative briefs and native editable project quality.",
  "notes": "Primary Creative Studio collaborator. Hands off to community-manager.",
  "archived": false,
  "avatar": {
    "character": "creative-director",
    "accent": "#E07A5F"
  },
  "capabilities": ["creative:orchestration"],
  "skills": ["creative/creative-studio"],
  "mcp_servers": ["kdenlive"],
  "isolation": "inherited"
}'
	os.write_file(os.join_path(people_dir, 'creative-director.json'), raw) or { panic(err) }
	people := list_workspace_people(ws) or {
		assert false, err.msg()
		panic(err)
	}
	assert people.len == 1
	assert people[0].id == 'creative-director'
	assert people[0].notes.contains('Primary Creative Studio collaborator')
	assert people[0].skills == ['creative/creative-studio']
}

struct PeopleHTTPServer {
	app          &App
	server_ready chan &veb.Server
}

pub fn (mut app PeopleHTTPServer) init_server(server &veb.Server) {
	app.server_ready <- server
}

@['/v1/people'; get]
pub fn (mut app PeopleHTTPServer) list_people_ep(mut ctx Context) veb.Result {
	return app.app.list_people(mut ctx)
}

@['/v1/people'; post]
pub fn (mut app PeopleHTTPServer) create_person_ep(mut ctx Context) veb.Result {
	return app.app.create_person(mut ctx)
}

@['/v1/people/org-chart'; get]
pub fn (mut app PeopleHTTPServer) org_chart_ep(mut ctx Context) veb.Result {
	return app.app.get_people_org_chart(mut ctx)
}

@['/api/v1/people/org-chart'; get]
pub fn (mut app PeopleHTTPServer) org_chart_api_ep(mut ctx Context) veb.Result {
	return app.app.get_people_org_chart_api(mut ctx)
}

@['/v1/people/:id'; get]
pub fn (mut app PeopleHTTPServer) get_person_ep(mut ctx Context, id string) veb.Result {
	return app.app.get_person_route(mut ctx, id)
}

@['/v1/people/:id'; put]
pub fn (mut app PeopleHTTPServer) update_person_ep(mut ctx Context, id string) veb.Result {
	return app.app.update_person_route(mut ctx, id)
}

@['/v1/people/:id/start'; post]
pub fn (mut app PeopleHTTPServer) start_person_ep(mut ctx Context, id string) veb.Result {
	return app.app.start_person_route(mut ctx, id)
}

@['/v1/sessions'; post]
pub fn (mut app PeopleHTTPServer) create_session_ep(mut ctx Context) veb.Result {
	return app.app.create_session(mut ctx)
}

@['/v1/sessions/:id'; get]
pub fn (mut app PeopleHTTPServer) get_session_ep(mut ctx Context, id string) veb.Result {
	return app.app.get_session(mut ctx, id)
}

@['/v1/sessions/:id/messages'; post]
pub fn (mut app PeopleHTTPServer) send_message_ep(mut ctx Context, id string) veb.Result {
	return app.app.send_session_message(mut ctx, id)
}

fn people_run_http_server(mut app PeopleHTTPServer, port int) {
	api_auth_state().configure('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', '', true)
	veb.run_at[PeopleHTTPServer, Context](mut app, host: '127.0.0.1', family: .ip, port: port) or {
		panic(err)
	}
}

fn people_start_http(app &App) (&veb.Server, thread, int) {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut server_app := &PeopleHTTPServer{
		app:          unsafe { app }
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn people_run_http_server(mut server_app, port)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	return server, server_thread, port
}

fn people_http_request(method http.Method, url string, body string) http.Response {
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

fn test_people_migration_64_strict_disk_json_and_config_merge() {
	root := people_test_temp_dir('veasel-people-m64')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	assert latest_schema_version >= 64

	person := Person{
		spec:             person_spec_id
		id:               'pixel-smith'
		name:             'Pixel Smith'
		role:             'frontend'
		goal:             'Craft crisp UI.'
		notes:            'Loves clean shaders.'
		avatar:           PersonAvatar{
			character: 'pixel'
			accent:    '#62D0C5'
			sprite:    'spr_pixel'
			outfit:    'jacket'
			hat:       'cap'
			accessory: 'glasses'
		}
		harness:          'custom'
		custom_command:   '/usr/bin/env'
		cli_flags:        ['--profile', 'ui']
		system_prompt:    'Always double check layout.'
		permission_mode:  'accept-edits'
		permissions:      PersonPermissions{
			allow_tools: ['read', 'edit']
			deny_tools:  ['bash']
		}
		studio_bindings:  ['engineering']
		project_bindings: ['veasel']
		skills:           ['frontend-design']
		mcp_servers:      ['playwright']
		budget:           PersonBudget{
			max_tokens:   1200
			max_cost_usd: 1.5
			max_seconds:  90
		}
	}
	saved := save_workspace_person_with_store(mut store, ws, person, true, false) or {
		panic(err)
	}
	assert saved.harness == 'custom'
	if saved_av := saved.avatar {
		assert saved_av.sprite == 'spr_pixel'
	} else {
		assert false, 'expected saved.avatar'
	}

	// Disk JSON must strictly conform to agent-toolkit/person@1 (additionalProperties: false).
	disk_raw := os.read_file(os.join_path(ws, 'people', 'pixel-smith.json')) or { panic(err) }
	disk_obj := json2.decode[map[string]json2.Any](disk_raw) or { panic(err) }
	for forbidden_key in ['harness', 'custom_command', 'cli_flags', 'system_prompt', 'permission_mode',
		'permissions', 'studio_bindings', 'project_bindings'] {
		assert forbidden_key !in disk_obj
	}
	avatar_obj := disk_obj['avatar'] or { panic('missing avatar') }.as_map()
	assert (avatar_obj['character'] or { json2.Any('') }).str() == 'pixel'
	assert 'sprite' !in avatar_obj
	assert 'outfit' !in avatar_obj
	assert 'hat' !in avatar_obj
	assert 'accessory' !in avatar_obj

	// Unified read merges SQLite person_configs seamlessly back into Person DTO.
	fetched := get_workspace_person_with_store(mut store, ws, 'pixel-smith') or { panic(err) }
	assert fetched.harness == 'custom'
	assert fetched.custom_command == '/usr/bin/env'
	assert fetched.cli_flags == ['--profile', 'ui']
	assert fetched.system_prompt == 'Always double check layout.'
	assert fetched.permission_mode == 'accept-edits'
	if fetched_perms := fetched.permissions {
		assert fetched_perms.allow_tools == ['read', 'edit']
		assert fetched_perms.deny_tools == ['bash']
	} else {
		assert false, 'expected fetched.permissions'
	}
	assert fetched.studio_bindings == ['engineering']
	assert fetched.project_bindings == ['veasel']
	if fetched_av := fetched.avatar {
		assert fetched_av.sprite == 'spr_pixel'
		assert fetched_av.outfit == 'jacket'
		assert fetched_av.hat == 'cap'
		assert fetched_av.accessory == 'glasses'
	} else {
		assert false, 'expected fetched.avatar'
	}

	listed := list_workspace_people_with_store(mut store, ws) or { panic(err) }
	assert listed.len == 1
	assert listed[0].system_prompt == 'Always double check layout.'
}

fn test_people_validation_rejects_unsafe_commands_flags_and_secrets() {
	for bad_cmd in ['sh;id', 'cmd && whoami', 'bin | cat', 'bin arg', 'foo\$bar'] {
		mut rejected := false
		validate_custom_command(bad_cmd) or { rejected = true }
		assert rejected, 'expected custom_command rejection for ${bad_cmd}'
	}
	validate_custom_command('/usr/local/bin/my-agent') or { panic(err) }

	for clobber in ['-p', '--acp', '--output-format', '--resume'] {
		mut rejected := false
		validate_cli_flags([clobber], 'ask', false) or { rejected = true }
		assert rejected, 'expected protocol-clobbering rejection for ${clobber}'
	}
	mut esc_rejected := false
	validate_cli_flags(['--dangerously-skip-permissions'], 'ask', false) or { esc_rejected = true }
	assert esc_rejected
	validate_cli_flags(['--dangerously-skip-permissions'], 'bypass', true) or { panic(err) }

	mut secret_rejected := false
	validate_person_dto_json_raw('{"spec":"agent-toolkit/person@1","id":"sec-bot","name":"Sec","role":"reviewer","goal":"Audit safely.","system_prompt":"use sk-ant-api03-1234567890abcdef1234567890abcdef"}',
		false) or { secret_rejected = true }
	assert secret_rejected
}

fn test_people_http_start_sessions_and_custom_runtime_enforcement() {
	root := people_test_temp_dir('veasel-people-http')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }
	script := os.join_path(root, 'echo-runner.sh')
	os.write_file(script, '#!/bin/sh\necho "CUSTOM_OUT:$*"\n') or { panic(err) }
	os.chmod(script, 0o755) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	server, server_thread, port := people_start_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}
	base := 'http://127.0.0.1:${port}'

	create_body := json2.encode({
		'workspace':      json2.Any(ws)
		'spec':           json2.Any(person_spec_id)
		'id':             json2.Any('custom-helper')
		'name':           json2.Any('Custom Helper')
		'role':           json2.Any('builder')
		'goal':           json2.Any('Run custom CLI tasks safely.')
		'harness':        json2.Any('custom')
		'custom_command': json2.Any(script)
		'cli_flags':      json2.Any([json2.Any('--mode-tag'), json2.Any('fast')])
		'system_prompt':  json2.Any('PREFIX_SYS_PROMPT')
		'skills':         json2.Any([json2.Any('assistant')])
		'mcp_servers':    json2.Any([json2.Any('github')])
		'permissions':    json2.Any({
			'allow_tools': json2.Any([json2.Any('read')])
			'deny_tools':  json2.Any([json2.Any('bash')])
		})
		'budget':         json2.Any({
			'max_tokens':  json2.Any(800)
			'max_seconds': json2.Any(60)
		})
	})
	created := people_http_request(.post, '${base}/v1/people', create_body)
	assert created.status_code == 201, created.body

	// Invalid override on /start must return HTTP 400 loudly, not silently drop preferences.
	bad_start := people_http_request(.post, '${base}/v1/people/custom-helper/start', json2.encode({
		'workspace':       json2.Any(ws)
		'permission_mode': json2.Any('bypass')
		'confirm_bypass':  json2.Any(false)
	}))
	assert bad_start.status_code == 400, bad_start.body

	started := people_http_request(.post, '${base}/v1/people/custom-helper/start', json2.encode({
		'workspace': json2.Any(ws)
	}))
	assert started.status_code == 201, started.body
	started_obj := json2.decode[map[string]json2.Any](started.body) or { panic(err) }
	vs_map := started_obj['veasel_session'] or { panic('missing veasel_session') }.as_map()
	session_id := (vs_map['id'] or { json2.Any('') }).str()
	assert (vs_map['person_id'] or { json2.Any('') }).str() == 'custom-helper'
	assert (vs_map['harness'] or { json2.Any('') }).str() == 'custom'
	assert (vs_map['custom_command'] or { json2.Any('') }).str() == script
	assert (vs_map['system_prompt'] or { json2.Any('') }).str() == 'PREFIX_SYS_PROMPT'

	fetched_sess := people_http_request(.get, '${base}/v1/sessions/${session_id}', '')
	assert fetched_sess.status_code == 200
	sess := json2.decode[Session](fetched_sess.body) or { panic(err) }
	assert sess.person_id == 'custom-helper'
	assert sess.harness == 'custom'
	assert sess.custom_command == script
	assert sess.cli_flags == ['--mode-tag', 'fast']
	assert sess.system_prompt == 'PREFIX_SYS_PROMPT'
	assert sess.skills == ['assistant']
	assert sess.mcp_servers == ['github']
	if sess_perms := sess.permissions {
		assert sess_perms.deny_tools == ['bash']
	} else {
		assert false, 'expected session permissions'
	}
	if budget := sess.budget {
		if mt := budget.max_tokens {
			assert mt == 800
		} else {
			assert false, 'expected budget.max_tokens'
		}
	} else {
		assert false, 'expected session budget'
	}

	// Send a turn through POST /v1/sessions/:id/messages and verify custom harness executes + returns output.
	turn_resp := people_http_request(.post, '${base}/v1/sessions/${session_id}/messages',
		json2.encode({
			'content': json2.Any('hello from people test')
		}))
	assert turn_resp.status_code == 200, turn_resp.body
	assert turn_resp.body.contains('CUSTOM_OUT:--mode-tag fast')
	assert turn_resp.body.contains('hello from people test')

	// Verify POST /v1/sessions persists extended bindings and rejects invalid harness.
	bad_sess := people_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':     'Bad session'
		'directory': ws
		'harness':   'nonexistent-harness-xyz'
	}))
	assert bad_sess.status_code == 400, bad_sess.body

	good_sess := people_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':         'Agy session'
		'directory':     ws
		'person_id':     'custom-helper'
		'harness':       'agy'
		'system_prompt': 'Direct session sys prompt'
	}))
	assert good_sess.status_code == 201, good_sess.body
	good_decoded := json2.decode[Session](good_sess.body) or { panic(err) }
	assert good_decoded.harness == 'agy'
	assert good_decoded.preferred_provider == 'agy'
	assert good_decoded.system_prompt == 'Direct session sys prompt'
}

fn test_session_runtime_enforcement_budget_mcp_and_execution_policy() {
	base := AgentTokenBudgetPolicy{
		child_tokens:    2500
		parent_tokens:   5000
		child_cost_usd:  2.5
		parent_cost_usd: 5.0
	}
	clamped := clamp_agent_token_budget_policy(base, PersonBudget{
		max_tokens:   1000
		max_cost_usd: 1.25
		max_seconds:  30
	})
	assert clamped.child_tokens == 1000
	assert clamped.parent_tokens == 1000
	if cc := clamped.child_cost_usd {
		assert cc == 1.25
	} else {
		assert false, 'expected child_cost_usd'
	}
	if pc := clamped.parent_cost_usd {
		assert pc == 1.25
	} else {
		assert false, 'expected parent_cost_usd'
	}

	// Session budget cannot raise policy ceilings above base.
	not_raised := clamp_agent_token_budget_policy(base, PersonBudget{
		max_tokens:   99999
		max_cost_usd: 999.0
	})
	assert not_raised.child_tokens == 2500
	assert not_raised.parent_tokens == 5000
	if cc := not_raised.child_cost_usd {
		assert cc == 2.5
	} else {
		assert false, 'expected child_cost_usd'
	}
	if pc := not_raised.parent_cost_usd {
		assert pc == 5.0
	} else {
		assert false, 'expected parent_cost_usd'
	}

	now := time.now()
	far_deadline := now.add(300 * time.second)
	clamped_deadline := clamp_turn_deadline_with_budget(far_deadline, PersonBudget{
		max_seconds: 15
	}, now)
	assert clamped_deadline <= now.add(16 * time.second)

	assert session_mcp_server_matches([]string{}, 'plug', 'srv') == true
	assert session_mcp_server_matches(['srv'], 'plug', 'srv') == true
	assert session_mcp_server_matches(['plug:srv'], 'plug', 'srv') == true
	assert session_mcp_server_matches(['other'], 'plug', 'srv') == false

	ep := execution_policy_turn_for_session(Session{
		permission_mode: 'accept-edits'
		permissions:     PersonPermissions{
			allow_tools:     ['read', 'grep']
			deny_tools:      ['bash']
			allow_auto_edit: true
		}
	}, ChatMessageInput{})
	assert ep.mode == .auto_edit
	assert ep.allow_rules == ['read', 'grep']
	assert ep.deny_rules == ['bash']
}

fn test_person_permissions_explicit_false_persists_and_clamps_execution_policy() {
	root := people_test_temp_dir('veasel-people-perms-false')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }

	// 1. JSON serialization must keep some(false) and omit none.
	both_false := PersonPermissions{
		allow_auto_edit:  false
		allow_autonomous: false
	}
	encoded_false := json2.encode(both_false)
	assert encoded_false.contains('"allow_auto_edit":false'), encoded_false
	assert encoded_false.contains('"allow_autonomous":false'), encoded_false

	partial := PersonPermissions{
		allow_autonomous: true
	}
	encoded_partial := json2.encode(partial)
	assert !encoded_partial.contains('allow_auto_edit'), encoded_partial
	assert encoded_partial.contains('"allow_autonomous":true'), encoded_partial

	// 2. Round-trip through SQLite person_configs and sessions keeps explicit false.
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	person := Person{
		spec:        person_spec_id
		id:          'clamped-reviewer'
		name:        'Clamped Reviewer'
		role:        'reviewer'
		goal:        'Verify read-only clamping.'
		permissions: both_false
	}
	save_workspace_person_with_store(mut store, ws, person, true, false) or { panic(err) }
	loaded_person := get_workspace_person_with_store(mut store, ws, 'clamped-reviewer') or {
		panic(err)
	}
	if lp := loaded_person.permissions {
		if aae := lp.allow_auto_edit {
			assert aae == false
		} else {
			assert false, 'allow_auto_edit=false was dropped by person_configs'
		}
		if aa := lp.allow_autonomous {
			assert aa == false
		} else {
			assert false, 'allow_autonomous=false was dropped by person_configs'
		}
	} else {
		assert false, 'expected loaded_person.permissions'
	}

	sess := store.create_session(SessionInput{
		title:       'clamped session'
		directory:   ws
		person_id:   'clamped-reviewer'
		permissions: loaded_person.permissions
	}) or { panic(err) }
	fetched_sess := store.get_session(sess.id) or { panic(err) }
	if sp := fetched_sess.permissions {
		if aae := sp.allow_auto_edit {
			assert aae == false
		} else {
			assert false, 'allow_auto_edit=false was dropped by sessions'
		}
		if aa := sp.allow_autonomous {
			assert aa == false
		} else {
			assert false, 'allow_autonomous=false was dropped by sessions'
		}
	} else {
		assert false, 'expected fetched_sess.permissions'
	}

	// 3. execution_policy_turn_for_session clamps autonomous and auto-edit turns below global flags.
	clamped_autonomous := execution_policy_turn_for_session(fetched_sess, ChatMessageInput{
		autonomous: true
	})
	assert clamped_autonomous.mode == .ask

	clamped_auto_edit := execution_policy_turn_for_session(fetched_sess, ChatMessageInput{
		execution_policy: 'auto-edit'
	})
	assert clamped_auto_edit.mode == .ask
}

fn test_people_org_chart_cycles_helpers_and_http_endpoint() {
	root := people_test_temp_dir('veasel-people-org-chart')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }

	// 1. Pure helpers: org_chart_nodes and escalation_chain, including cycle safety.
	ceo := Person{
		spec:       person_spec_id
		id:         'ceo-ada'
		name:       'Ada'
		role:       'executive'
		goal:       'Lead company strategy.'
		department: 'executive'
		title:      'Chief Executive Officer'
		org_id:     'org-acme'
	}
	vp_eng := Person{
		spec:       person_spec_id
		id:         'vp-eng'
		name:       'Bram'
		role:       'vp-engineering'
		goal:       'Lead engineering delivery.'
		reports_to: 'ceo-ada'
		department: 'engineering'
		title:      'VP of Engineering'
		org_id:     'org-acme'
	}
	staff_eng := Person{
		spec:       person_spec_id
		id:         'staff-eng'
		name:       'Cora'
		role:       'architect'
		goal:       'Design backend systems.'
		reports_to: 'vp-eng'
		department: 'engineering'
		title:      'Staff Backend Engineer'
		org_id:     'org-acme'
	}
	solo := Person{
		spec: person_spec_id
		id:   'solo-helper'
		name: 'Solo'
		role: 'helper'
		goal: 'Individual zero-friction profile.'
	}
	assert solo.reports_to == ''
	assert solo.department == ''
	assert solo.title == ''
	assert solo.org_id == ''

	nodes := org_chart_nodes([staff_eng, vp_eng, ceo, solo])
	assert nodes.len == 4
	mut depth_map := map[string]int{}
	mut direct_map := map[string]int{}
	for n in nodes {
		depth_map[n.person.id] = n.depth
		direct_map[n.person.id] = n.direct_reports_count
	}
	assert depth_map['ceo-ada'] == 0
	assert depth_map['solo-helper'] == 0
	assert depth_map['vp-eng'] == 1
	assert depth_map['staff-eng'] == 2
	assert direct_map['ceo-ada'] == 1
	assert direct_map['vp-eng'] == 1
	assert direct_map['staff-eng'] == 0

	chain := escalation_chain([ceo, vp_eng, staff_eng], 'staff-eng')
	assert chain.len == 2
	assert chain[0].id == 'vp-eng'
	assert chain[1].id == 'ceo-ada'
	assert escalation_chain([ceo, vp_eng, staff_eng], 'ceo-ada').len == 0
	assert escalation_chain([ceo, vp_eng, staff_eng], 'unknown').len == 0

	// Cycle-safe pure helpers even if caller constructs raw cyclic slice.
	cyc_a := Person{
		spec:       person_spec_id
		id:         'cyc-a'
		name:       'A'
		role:       'eng'
		goal:       'G'
		reports_to: 'cyc-b'
	}
	cyc_b := Person{
		spec:       person_spec_id
		id:         'cyc-b'
		name:       'B'
		role:       'eng'
		goal:       'G'
		reports_to: 'cyc-a'
	}
	cyc_nodes := org_chart_nodes([cyc_a, cyc_b])
	assert cyc_nodes.len == 2
	cyc_chain := escalation_chain([cyc_a, cyc_b], 'cyc-a')
	assert cyc_chain.len == 1
	assert cyc_chain[0].id == 'cyc-b'

	// 2. Store persistence + cycle rejection + strict disk JSON preservation.
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	server, server_thread, port := people_start_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}
	base := 'http://127.0.0.1:${port}'

	for p in [ceo, vp_eng, staff_eng, solo] {
		_ = save_workspace_person_with_store(mut store, ws, p, true, false) or { panic(err) }
	}
	// Disk JSON must remain strict agent-toolkit/person@1 without org extensions.
	disk_raw := os.read_file(os.join_path(ws, 'people', 'staff-eng.json')) or { panic(err) }
	disk_obj := json2.decode[map[string]json2.Any](disk_raw) or { panic(err) }
	for ext_key in ['reports_to', 'department', 'title', 'org_id'] {
		assert ext_key !in disk_obj
	}

	// Self-report and multi-hop cycle must be rejected via API.
	self_rep := people_http_request(.post, '${base}/v1/people', json2.encode({
		'workspace':  json2.Any(ws)
		'spec':       json2.Any(person_spec_id)
		'id':         json2.Any('self-mgr')
		'name':       json2.Any('Self Mgr')
		'role':       json2.Any('eng')
		'goal':       json2.Any('Invalid self manager.')
		'reports_to': json2.Any('self-mgr')
	}))
	assert self_rep.status_code == 400, self_rep.body

	cycle_put := people_http_request(.put, '${base}/v1/people/ceo-ada', json2.encode({
		'workspace':  json2.Any(ws)
		'spec':       json2.Any(person_spec_id)
		'id':         json2.Any('ceo-ada')
		'name':       json2.Any('Ada')
		'role':       json2.Any('executive')
		'goal':       json2.Any('Lead company strategy.')
		'reports_to': json2.Any('staff-eng')
		'department': json2.Any('executive')
		'title':      json2.Any('Chief Executive Officer')
		'org_id':     json2.Any('org-acme')
	}))
	assert cycle_put.status_code == 400, cycle_put.body

	// Query GET /api/v1/people/org-chart and /v1/people/org-chart.
	chart_resp := people_http_request(.get, '${base}/api/v1/people/org-chart?workspace=${ws}&org_id=org-acme&person_id=staff-eng',
		'')
	assert chart_resp.status_code == 200, chart_resp.body
	chart := json2.decode[PeopleOrgChartResponse](chart_resp.body) or { panic(err) }
	assert chart.ok
	assert chart.total == 3
	assert chart.nodes.len == 3
	assert chart.escalation_chain.len == 2
	assert chart.escalation_chain[0].id == 'vp-eng'
	assert chart.escalation_chain[1].id == 'ceo-ada'

	chart_v1 := people_http_request(.get, '${base}/v1/people/org-chart?workspace=${ws}&department=engineering',
		'')
	assert chart_v1.status_code == 200, chart_v1.body
	chart_v1_dec := json2.decode[PeopleOrgChartResponse](chart_v1.body) or { panic(err) }
	assert chart_v1_dec.total == 2
}
