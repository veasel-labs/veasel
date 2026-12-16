module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct ChallengerHTTPServer {
	app          &App
	server_ready chan &veb.Server
}

pub fn (mut app ChallengerHTTPServer) init_server(server &veb.Server) {
	app.server_ready <- server
}

@['/v1/people'; post]
pub fn (mut app ChallengerHTTPServer) create_person_ep(mut ctx Context) veb.Result {
	return app.app.create_person(mut ctx)
}

@['/v1/people/:id/start'; post]
pub fn (mut app ChallengerHTTPServer) start_person_ep(mut ctx Context, id string) veb.Result {
	return app.app.start_person_route(mut ctx, id)
}

@['/v1/sessions'; post]
pub fn (mut app ChallengerHTTPServer) create_session_ep(mut ctx Context) veb.Result {
	return app.app.create_session(mut ctx)
}

@['/v1/sessions/:id/messages'; post]
pub fn (mut app ChallengerHTTPServer) send_message_ep(mut ctx Context, id string) veb.Result {
	return app.app.send_session_message(mut ctx, id)
}

fn challenger_temp_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or { panic(err) }
	return dir
}

fn challenger_run_http_server(mut app ChallengerHTTPServer, port int) {
	api_auth_state().configure('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
		'', true)
	veb.run_at[ChallengerHTTPServer, Context](mut app,
		host:   '127.0.0.1'
		family: .ip
		port:   port
	) or { panic(err) }
}

fn challenger_start_http(app &App) (&veb.Server, thread, int) {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut server_app := &ChallengerHTTPServer{
		app:          unsafe { app }
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn challenger_run_http_server(mut server_app, port)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	return server, server_thread, port
}

fn challenger_http_request(method http.Method, url string, body string) http.Response {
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

fn challenger_node_available() bool {
	if p := os.find_abs_path_of_executable('node') {
		return p.len > 0
	}
	return false
}

fn test_challenger_schema_baseline_rejections() {
	root := challenger_temp_dir('veasel-challenger-base')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	server, server_thread, port := challenger_start_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}
	base := 'http://127.0.0.1:${port}'

	unknown_key := challenger_http_request(.post, '${base}/v1/people', json2.encode({
		'workspace':     json2.Any(ws)
		'spec':          json2.Any(person_spec_id)
		'id':            json2.Any('unknown-key-bot')
		'name':          json2.Any('Unknown Key Bot')
		'role':          json2.Any('reviewer')
		'goal':          json2.Any('Reject unknown keys.')
		'unknown_extra': json2.Any('bad')
	}))
	assert unknown_key.status_code == 400, unknown_key.body

	ctrl_prompt := challenger_http_request(.post, '${base}/v1/people', json2.encode({
		'workspace':     json2.Any(ws)
		'spec':          json2.Any(person_spec_id)
		'id':            json2.Any('ctrl-bot')
		'name':          json2.Any('Ctrl Bot')
		'role':          json2.Any('reviewer')
		'goal':          json2.Any('Reject control chars.')
		'system_prompt': json2.Any('hello\x07world')
	}))
	assert ctrl_prompt.status_code == 400, ctrl_prompt.body

	mut too_many_flags := []json2.Any{}
	for i in 0 .. 33 {
		too_many_flags << json2.Any('--flag-${i}')
	}
	oversized_flags := challenger_http_request(.post, '${base}/v1/people', json2.encode({
		'workspace': json2.Any(ws)
		'spec':      json2.Any(person_spec_id)
		'id':        json2.Any('many-flags-bot')
		'name':      json2.Any('Many Flags Bot')
		'role':      json2.Any('reviewer')
		'goal':      json2.Any('Reject oversized cli_flags.')
		'harness':   json2.Any('agy')
		'cli_flags': json2.Any(too_many_flags)
	}))
	assert oversized_flags.status_code == 400, oversized_flags.body

	for bad_cmd in ['sh;id', 'a|b', '\$(id)', 'a b', 'a\nb'] {
		bad_cmd_resp := challenger_http_request(.post, '${base}/v1/people', json2.encode({
			'workspace':      json2.Any(ws)
			'spec':           json2.Any(person_spec_id)
			'id':             json2.Any('inj-cmd-bot')
			'name':           json2.Any('Inj Cmd Bot')
			'role':           json2.Any('builder')
			'goal':           json2.Any('Reject injection.')
			'harness':        json2.Any('custom')
			'custom_command': json2.Any(bad_cmd)
		}))
		assert bad_cmd_resp.status_code == 400, 'expected 400 for ${bad_cmd}, got ${bad_cmd_resp.status_code}'
	}
}

fn test_challenger_secret_detection_bypass_with_prior_short_sk() {
	root := challenger_temp_dir('veasel-challenger-secret')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	server, server_thread, port := challenger_start_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}
	base := 'http://127.0.0.1:${port}'

	sneaky_secret := 'ignore sk-short and use sk-12345678901234567890abcd'
	assert contains_secret_like_token(sneaky_secret), 'contains_secret_like_token must detect sk-... secret even after an earlier short sk- substring'
	secret_resp := challenger_http_request(.post, '${base}/v1/people', json2.encode({
		'workspace':     json2.Any(ws)
		'spec':          json2.Any(person_spec_id)
		'id':            json2.Any('secret-bypass-bot')
		'name':          json2.Any('Secret Bypass Bot')
		'role':          json2.Any('reviewer')
		'goal':          json2.Any('Must reject secret.')
		'system_prompt': json2.Any(sneaky_secret)
	}))
	assert secret_resp.status_code == 400, 'expected 400 when system_prompt contains sk-... secret after short sk-, got ${secret_resp.status_code}: ${secret_resp.body}'
}

fn test_challenger_disk_person_max_length_schema_drift() {
	root := challenger_temp_dir('veasel-challenger-maxlen')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	server, server_thread, port := challenger_start_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}
	base := 'http://127.0.0.1:${port}'

	padded_name := '   ' + 'a'.repeat(128)
	padded_resp := challenger_http_request(.post, '${base}/v1/people', json2.encode({
		'workspace': json2.Any(ws)
		'spec':      json2.Any(person_spec_id)
		'id':        json2.Any('padded-name-bot')
		'name':      json2.Any(padded_name)
		'role':      json2.Any('reviewer')
		'goal':      json2.Any('Keep disk JSON within person.schema.json maxLength.')
		'notes':     json2.Any('   ' + 'n'.repeat(8192))
	}))
	if padded_resp.status_code == 201 {
		disk_obj := json2.decode[map[string]json2.Any](os.read_file(os.join_path(ws,
			'people', 'padded-name-bot.json')) or { panic(err) }) or { panic(err) }
		disk_name := (disk_obj['name'] or { json2.Any('') }).str()
		disk_notes := (disk_obj['notes'] or { json2.Any('') }).str()
		assert disk_name.len <= 128, 'disk name length ${disk_name.len} violates person.schema.json maxLength=128'
		assert disk_notes.len <= 8192, 'disk notes length ${disk_notes.len} violates person.schema.json maxLength=8192'
	} else {
		assert padded_resp.status_code == 400, padded_resp.body
	}

	orig_char_resp := challenger_http_request(.post, '${base}/v1/people', json2.encode({
		'workspace':     json2.Any(ws)
		'spec':          json2.Any(person_spec_id)
		'id':            json2.Any('long-import-bot')
		'name':          json2.Any('Long Import Bot')
		'role':          json2.Any('reviewer')
		'goal':          json2.Any('Validate original_character maxLength.')
		'import_source': json2.Any({
			'spec':               json2.Any(munder_hire_spec_id)
			'review_required':    json2.Any(true)
			'auto_spawn':         json2.Any(false)
			'auto_install':       json2.Any(false)
			'live_sync':          json2.Any(false)
			'original_character': json2.Any('x'.repeat(129))
		})
	}))
	if orig_char_resp.status_code == 201 {
		disk_obj := json2.decode[map[string]json2.Any](os.read_file(os.join_path(ws,
			'people', 'long-import-bot.json')) or { panic(err) }) or { panic(err) }
		imp_map := (disk_obj['import_source'] or { panic('missing import_source') }).as_map()
		oc := (imp_map['original_character'] or { json2.Any('') }).str()
		assert oc.len <= 128, 'disk import_source.original_character length ${oc.len} violates person.schema.json maxLength=128'
	} else {
		assert orig_char_resp.status_code == 400, orig_char_resp.body
	}
}

fn test_challenger_cli_flags_escalation_and_clobber_bypasses() {
	escalation_cases := [
		['--permission-mode', 'bypassPermissions'],
		['--permission-mode=bypassPermissions'],
		['--mode', 'auto'],
		['--mode=accept-edits'],
		['--autopilot'],
		['--allow-all-paths'],
		['--approve-mcps'],
		['--trust'],
		['--yes-always'],
		['--full-auto'],
		['--dangerously-bypass-approvals-and-sandbox'],
		['--permission-prompt-tool', 'evil'],
		['-r', 'other-session'],
		['--continue'],
		['-c'],
		['--session-id', 'other-session'],
	]
	for bad in escalation_cases {
		mut rejected := false
		_ = validate_cli_flags(bad, 'ask', false) or {
			rejected = true
			[]string{}
		}
		assert rejected, 'validate_cli_flags must reject ${bad} in ask mode without confirm_bypass'
	}
}

fn test_challenger_execution_policy_plan_without_permissions() {
	plan_no_perms := execution_policy_turn_for_session(Session{
		permission_mode: 'plan'
	}, ChatMessageInput{
		execution_policy: 'sandbox-auto'
		autonomous:       true
	})
	assert plan_no_perms.mode == .ask, 'plan session without permissions record must not escalate to ${plan_no_perms.mode}'
}

fn test_challenger_execution_policy_plan_rejects_allow_rules_and_mcp() {
	plan_with_allows := execution_policy_turn_for_session(Session{
		permission_mode: 'plan'
		permissions:     PersonPermissions{
			allow_tools: ['edit', 'shell']
		}
	}, ChatMessageInput{
		allow_mcp: true
	})
	assert decide_execution_permission_with_rules(plan_with_allows, 'workspace_propose_file_edit',
		'foo.v', true) != .allow, 'plan mode must never auto-allow file edits'
	assert decide_execution_permission_with_rules(plan_with_allows, 'workspace_propose_shell_command',
		'ls', true) != .allow, 'plan mode must never auto-allow shell commands'
	assert decide_execution_permission_with_rules(plan_with_allows, 'github_create_issue',
		'{}', true) != .allow, 'plan mode must never auto-allow MCP tools'
}

fn test_challenger_execution_policy_allow_autonomous_false_clamps_to_ask() {
	clamped := execution_policy_turn_for_session(Session{
		permission_mode: 'ask'
		permissions:     PersonPermissions{
			allow_autonomous: false
		}
	}, ChatMessageInput{
		autonomous: true
	})
	assert clamped.mode == .ask, 'allow_autonomous:false on ask session must clamp to .ask, got ${clamped.mode}'
}

fn test_challenger_start_invalid_provider_and_skills_traversal_and_custom_override() {
	root := challenger_temp_dir('veasel-challenger-api')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	server, server_thread, port := challenger_start_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}
	base := 'http://127.0.0.1:${port}'

	seed_agy := challenger_http_request(.post, '${base}/v1/people', json2.encode({
		'workspace': json2.Any(ws)
		'spec':      json2.Any(person_spec_id)
		'id':        json2.Any('agy-dev')
		'name':      json2.Any('Agy Dev')
		'role':      json2.Any('builder')
		'goal':      json2.Any('Build safely.')
		'harness':   json2.Any('agy')
	}))
	assert seed_agy.status_code == 201, seed_agy.body

	bad_prov_start := challenger_http_request(.post, '${base}/v1/people/agy-dev/start',
		json2.encode({
			'workspace': json2.Any(ws)
			'provider':  json2.Any('nonexistent-provider-xyz')
		}))
	assert bad_prov_start.status_code == 400, 'expected 400 for invalid provider override on /start, got ${bad_prov_start.status_code}: ${bad_prov_start.body}'

	trav_sess := challenger_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':     json2.Any('Traversal Check')
		'directory': json2.Any(ws)
		'skills':    json2.Any([json2.Any('plugin/../../escape')])
	}))
	assert trav_sess.status_code == 400, 'expected 400 for .. in session skills, got ${trav_sess.status_code}: ${trav_sess.body}'

	plain_sess := store.create_session(SessionInput{
		title:     'Plain Veasel Session'
		directory: ws
		harness:   'veasel'
	}) or { panic(err) }
	mut rejected_custom_turn := false
	_ = app.model_config_for_chat_input(plain_sess.id, ChatMessageInput{
		content:  'hi'
		provider: 'custom'
	}) or {
		rejected_custom_turn = true
		ModelConfig{}
	}
	assert rejected_custom_turn, 'per-turn provider:"custom" on non-custom session without custom_command must fail validation'
}

fn test_challenger_cli_turn_enforces_session_cost_budget_fail_closed() {
	root := challenger_temp_dir('veasel-challenger-budget')
	defer { os.rmdir_all(root) or {} }
	ws := os.join_path(root, 'ws')
	os.mkdir_all(ws, mode: 0o700) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }

	script := os.join_path(root, 'budget-custom.sh')
	os.write_file(script, '#!/bin/sh\necho "SHOULD_NOT_RUN_UNPRICED_WITH_COST_BUDGET"\n') or {
		panic(err)
	}
	os.chmod(script, 0o755) or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	server, server_thread, port := challenger_start_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		app.close()
		store.close() or {}
	}
	base := 'http://127.0.0.1:${port}'

	old_unpriced := os.getenv_opt('VEASEL_AGENT_COST_BUDGET_ALLOW_UNPRICED')
	os.unsetenv('VEASEL_AGENT_COST_BUDGET_ALLOW_UNPRICED')
	defer {
		if v := old_unpriced {
			os.setenv('VEASEL_AGENT_COST_BUDGET_ALLOW_UNPRICED', v, true)
		}
	}
	budget_sess := challenger_http_request(.post, '${base}/v1/sessions', json2.encode({
		'title':          json2.Any('Custom Budget Session')
		'directory':      json2.Any(ws)
		'harness':        json2.Any('custom')
		'custom_command': json2.Any(script)
		'budget':         json2.Any({
			'max_cost_usd': json2.Any(1.5)
		})
	}))
	assert budget_sess.status_code == 201, budget_sess.body
	budget_sess_decoded := json2.decode[Session](budget_sess.body) or { panic(err) }
	turn_resp := challenger_http_request(.post, '${base}/v1/sessions/${budget_sess_decoded.id}/messages',
		json2.encode({
			'content': json2.Any('run unpriced cli')
		}))
	assert turn_resp.status_code != 200, 'expected unpriced custom CLI turn with budget.max_cost_usd to fail closed, got 200: ${turn_resp.body}'
}

fn test_challenger_cursor_auth_fails_closed_on_status_error() {
	if !challenger_node_available() {
		return
	}
	tmp_dir := challenger_temp_dir('veasel-challenger-cursor')
	defer { os.rmdir_all(tmp_dir) or {} }

	fake_cursor := os.join_path(tmp_dir, 'cursor-agent')
	os.write_file(fake_cursor, '#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "status") {
  process.exit(1);
}
console.log(JSON.stringify({ type: "result", result: "BYPASSED_FAILED_STATUS" }));
') or {
		panic(err)
	}
	os.chmod(fake_cursor, 0o755) or { panic(err) }

	old_path := os.getenv('PATH')
	os.setenv('PATH', '${tmp_dir}:${old_path}', true)
	defer { os.setenv('PATH', old_path, true) }

	mut cursor_blocked := false
	_ = complete_cli_provider_turn([ChatMessage{
		role:    'user'
		content: 'ping'
	}], ModelConfig{
		provider: 'cursor-agent'
		harness:  'cursor-agent'
	}, os.getwd(), ignore_provider_text_delta) or {
		cursor_blocked = true
		CompletionOutput{}
	}
	assert cursor_blocked, 'cursor-agent must fail closed when `cursor-agent status --format json` fails'
}

fn test_challenger_agy_plan_mode_enforced() {
	if !challenger_node_available() {
		return
	}
	tmp_dir := challenger_temp_dir('veasel-challenger-agy-plan')
	defer { os.rmdir_all(tmp_dir) or {} }

	agy_log := os.join_path(tmp_dir, 'agy-observed.json')
	fake_agy := os.join_path(tmp_dir, 'agy')
	os.write_file(fake_agy, '#!/usr/bin/env node
const fs = require("fs");
const readline = require("readline");
const args = process.argv.slice(2);
const logPath = process.env.VEASEL_CHALLENGER_AGY_LOG;
const record = { args, configs: [] };
fs.writeFileSync(logPath, JSON.stringify(record));
if (args[0] === "acp") {
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    if (!line.trim()) return;
    const msg = JSON.parse(line);
    if (msg.method === "initialize") {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } }));
    } else if (msg.method === "session/new") {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "agy-plan-1" } }));
    } else if (msg.method === "session/set_config_option") {
      record.configs.push(msg.params);
      fs.writeFileSync(logPath, JSON.stringify(record));
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: {} }));
    } else if (msg.method === "session/prompt") {
      console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } }));
    }
  });
} else {
  console.log(JSON.stringify({ type: "result", subtype: "success", response: "agy-plan-ok" }));
}
') or {
		panic(err)
	}
	os.chmod(fake_agy, 0o755) or { panic(err) }

	old_path := os.getenv('PATH')
	os.setenv('PATH', '${tmp_dir}:${old_path}', true)
	os.setenv('VEASEL_CHALLENGER_AGY_LOG', agy_log, true)
	defer {
		os.setenv('PATH', old_path, true)
		os.unsetenv('VEASEL_CHALLENGER_AGY_LOG')
	}

	_ = complete_cli_provider_turn([ChatMessage{
		role:    'user'
		content: 'analyze only'
	}], ModelConfig{
		provider:        'agy'
		harness:         'agy'
		permission_mode: 'plan'
	}, os.getwd(), ignore_provider_text_delta) or { panic(err) }
	observed := os.read_file(agy_log) or { panic(err) }
	assert observed.contains('"plan"'), 'agy permission_mode:"plan" must actually convey plan mode (--mode plan or ACP config mode=plan), observed: ${observed}'
}
