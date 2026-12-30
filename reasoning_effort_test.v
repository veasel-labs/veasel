module main

import db.sqlite
import json2
import net
import net.http
import os
import time
import uuid
import veb

fn effort_test_root(label string) string {
	root := os.join_path(os.temp_dir(), 'veasel-effort-${label}-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	return root
}

struct EffortHTTPServer {
	app          &App
	server_ready chan &veb.Server
}

pub fn (mut s EffortHTTPServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

pub fn (mut s EffortHTTPServer) index(mut ctx Context) veb.Result {
	return ctx.text('ok')
}

@['/v1/sessions'; post]
pub fn (mut s EffortHTTPServer) create_session(mut ctx Context) veb.Result {
	return s.app.create_session(mut ctx)
}

@['/v1/sessions/:id'; get]
pub fn (mut s EffortHTTPServer) get_session(mut ctx Context, id string) veb.Result {
	return s.app.get_session(mut ctx, id)
}

@['/v1/sessions/:id'; patch]
pub fn (mut s EffortHTTPServer) patch_session_route(mut ctx Context, id string) veb.Result {
	return s.app.patch_session(mut ctx, id)
}

@['/v1/sessions/:id'; delete]
pub fn (mut s EffortHTTPServer) delete_session_route(mut ctx Context, id string) veb.Result {
	return s.app.delete_session(mut ctx, id)
}

@['/v1/events'; get]
pub fn (mut s EffortHTTPServer) event_stream_route(mut ctx Context) veb.Result {
	return s.app.event_stream(mut ctx)
}

@['/v1/presets'; post]
pub fn (mut s EffortHTTPServer) create_preset_route(mut ctx Context) veb.Result {
	return s.app.create_preset_route(mut ctx)
}

@['/v1/presets/:id'; get]
pub fn (mut s EffortHTTPServer) get_preset_route(mut ctx Context, id string) veb.Result {
	return s.app.get_preset_route(mut ctx, id)
}

@['/v1/people/:id/start'; post]
pub fn (mut s EffortHTTPServer) start_person_route(mut ctx Context, id string) veb.Result {
	return s.app.start_person_route(mut ctx, id)
}

fn run_effort_http_server(mut server_app EffortHTTPServer, port int) {
	api_auth_state().configure('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
		'', true)
	veb.run_at[EffortHTTPServer, Context](mut server_app,
		host:                    '127.0.0.1'
		port:                    port
		family:                  .ip
		show_startup_message:    false
		timeout_in_seconds:      10
		max_request_buffer_size: 65536
	) or {}
}

fn start_effort_http(app &App) (&veb.Server, thread, int) {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	mut server_app := &EffortHTTPServer{
		app:          unsafe { app }
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_effort_http_server(mut server_app, port)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	return server, server_thread, port
}

fn effort_http_req(method http.Method, url string, body string) http.Response {
	return http.fetch(
		url:           url
		method:        method
		data:          body
		header:        http.new_header_from_map({
			http.CommonHeader.content_type:  'application/json'
			http.CommonHeader.authorization: 'Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa'
		})
		read_timeout:  10 * time.second
		write_timeout: 10 * time.second
	) or { panic(err) }
}

fn effort_raw_sse_read(port int, target string, extra_headers []string, wait_ms int) string {
	mut conn := net.dial_tcp('127.0.0.1:${port}') or { panic(err) }
	defer { conn.close() or {} }
	conn.set_read_timeout(time.Duration(wait_ms) * time.millisecond)
	mut lines := [
		'GET ${target} HTTP/1.1',
		'Host: 127.0.0.1:${port}',
		'Authorization: Bearer aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
		'Accept: text/event-stream',
	]
	lines << extra_headers
	req := lines.join('\r\n') + '\r\n\r\n'
	conn.write_string(req) or { panic(err) }
	mut buf := []u8{len: 16384}
	mut collected := ''
	deadline := time.now().add(time.Duration(wait_ms) * time.millisecond)
	for time.now() < deadline {
		n := conn.read(mut buf) or { break }
		if n <= 0 {
			break
		}
		collected += buf[..n].bytestr()
		if collected.contains('event: ') && collected.contains('\n\n') {
			break
		}
	}
	return collected
}

fn test_normalize_reasoning_effort() {
	assert normalize_reasoning_effort('')! == ''
	assert normalize_reasoning_effort('   ')! == ''
	assert normalize_reasoning_effort('default')! == ''
	assert normalize_reasoning_effort(' DEFAULT ')! == ''
	for level in ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'] {
		assert normalize_reasoning_effort(level)! == level
		assert normalize_reasoning_effort('  ${level.to_upper()}  ')! == level
	}
	for bad in ['ultra', 'turbo', '--effort', 'off', 'auto', '2'] {
		mut failed := false
		_ = normalize_reasoning_effort(bad) or {
			failed = true
			''
		}
		assert failed, 'expected invalid effort "${bad}" to fail'
	}
}

fn test_supported_efforts_for_provider_matrix() {
	assert supported_efforts_for_provider('claude-code', '') == ['low', 'medium', 'high', 'xhigh',
		'max']
	assert supported_efforts_for_provider('claude', '') == ['low', 'medium', 'high', 'xhigh', 'max']
	assert supported_efforts_for_provider('anthropic', '') == ['low', 'medium', 'high', 'xhigh',
		'max']
	assert supported_efforts_for_provider('codex', '') == ['minimal', 'low', 'medium', 'high',
		'xhigh']
	assert supported_efforts_for_provider('openai-responses', '') == ['minimal', 'low', 'medium',
		'high', 'xhigh']
	assert supported_efforts_for_provider('openai', '') == ['minimal', 'low', 'medium', 'high',
		'xhigh']
	assert supported_efforts_for_provider('copilot-cli', '') == ['none', 'minimal', 'low', 'medium',
		'high', 'xhigh', 'max']
	assert supported_efforts_for_provider('agy', '') == ['none', 'low', 'medium', 'high', 'xhigh',
		'max']
	assert supported_efforts_for_provider('muse', '') == ['none', 'minimal', 'low', 'medium', 'high',
		'xhigh', 'max']
	assert supported_efforts_for_provider('pi', '') == ['none', 'minimal', 'low', 'medium', 'high',
		'xhigh', 'max']
	assert supported_efforts_for_provider('aider', '') == ['low', 'medium', 'high', 'xhigh']
	assert supported_efforts_for_provider('opencode', '') == ['low', 'medium', 'high', 'xhigh']
	assert supported_efforts_for_provider('cursor-agent', '') == ['low', 'medium', 'high', 'xhigh']
	assert supported_efforts_for_provider('gemini', '') == ['none', 'low', 'medium', 'high']
	for other in ['openrouter', 'xai', 'deepseek', 'groq', 'ollama', 'meta', 'goose', 'qwen-code',
		'llama-v', 'custom', 'veasel'] {
		efforts := supported_efforts_for_provider(other, '')
		assert efforts == ['low', 'medium', 'high', 'xhigh'], 'unexpected efforts for ${other}: ${efforts}'
	}
}

fn test_per_harness_effort_mappers_and_cli_flags() {
	// Claude Code
	assert claude_cli_effort_value('') == ''
	assert claude_cli_effort_value('none') == 'low'
	assert claude_cli_effort_value('minimal') == 'low'
	assert claude_cli_effort_value('xhigh') == 'xhigh'
	assert claude_cli_effort_value('max') == 'max'
	claude_args := claude_cli_args_with_model_and_effort('ask', '', 'claude-opus-4-6', 'max')
	assert '--effort' in claude_args
	assert claude_args[claude_args.index('--effort') + 1] == 'max'
	claude_default := claude_cli_args_with_model_and_effort('ask', '', 'default', '')
	assert '--effort' !in claude_default

	// Codex: -c model_reasoning_effort=<val> MUST precede 'app-server'
	assert codex_cli_effort_value('none') == 'minimal'
	assert codex_cli_effort_value('max') == 'xhigh'
	codex_args := codex_cli_spawn_args('high', [])
	assert codex_args == ['-c', 'model_reasoning_effort=high', 'app-server']
	codex_default := codex_cli_spawn_args('', [])
	assert codex_default == ['app-server']
	codex_override := codex_cli_spawn_args('high', ['-c', 'model_reasoning_effort=low'])
	assert codex_override == ['app-server', '-c', 'model_reasoning_effort=low']

	// Copilot CLI: both ACP and -p fallback
	copilot_spec := provider_cli_by_id('copilot-cli') or { panic('missing copilot-cli') }
	copilot_acp := build_acp_spawn_args_with_effort(copilot_spec, 'ask', CliAssistantContext{},
		[], 'xhigh')
	assert '--reasoning-effort' in copilot_acp
	assert copilot_acp[copilot_acp.index('--reasoning-effort') + 1] == 'xhigh'
	copilot_p := external_harness_args_with_effort('copilot-cli', 'copilot', 'hello', 'ask',
		'gpt-5.4', '', 'minimal') or { panic(err) }
	assert '--reasoning-effort' in copilot_p
	assert copilot_p[copilot_p.index('--reasoning-effort') + 1] == 'minimal'

	// Antigravity CLI (agy): both ACP and -p
	assert agy_cli_effort_value('minimal') == 'low'
	agy_spec := provider_cli_by_id('agy') or { panic('missing agy') }
	agy_acp := build_acp_spawn_args_with_effort(agy_spec, 'ask', CliAssistantContext{}, [], 'minimal')
	assert '--effort' in agy_acp
	assert agy_acp[agy_acp.index('--effort') + 1] == 'low'
	agy_p := external_harness_args_with_effort('agy', 'agy', 'hello', 'ask', 'gemini-3-pro', '',
		'max') or { panic(err) }
	assert '--effort' in agy_p
	assert agy_p[agy_p.index('--effort') + 1] == 'max'

	// Muse: ACP spawn args
	muse_spec := provider_cli_by_id('muse') or { panic('missing muse') }
	muse_acp := build_acp_spawn_args_with_effort(muse_spec, 'ask', CliAssistantContext{}, [], 'high')
	assert '--reasoning-effort' in muse_acp
	assert muse_acp[muse_acp.index('--reasoning-effort') + 1] == 'high'

	// Pi: --thinking (none -> off)
	assert pi_cli_thinking_value('none') == 'off'
	assert pi_cli_thinking_value('xhigh') == 'xhigh'
	assert cli_external_effort_args('pi', 'none') == ['--thinking', 'off']
	assert cli_external_effort_args('pi', 'high') == ['--thinking', 'high']

	// Aider: --reasoning-effort
	assert aider_cli_effort_value('none') == 'low'
	assert aider_cli_effort_value('max') == 'xhigh'
	aider_p := external_harness_args_with_effort('aider', 'aider', 'hello', 'ask', 'gpt-5.4', '',
		'medium') or { panic(err) }
	assert '--reasoning-effort' in aider_p
	assert aider_p[aider_p.index('--reasoning-effort') + 1] == 'medium'

	// Goose: GOOSE_MODEL env and graceful effort ignore
	goose_env := goose_cli_env_with_model('ask', 'claude-sonnet-4-6')
	assert goose_env['GOOSE_MODE'] == 'approve'
	assert goose_env['GOOSE_MODEL'] == 'claude-sonnet-4-6'
	goose_default_env := goose_cli_env_with_model('bypass', 'default')
	assert goose_default_env['GOOSE_MODE'] == 'auto'
	assert 'GOOSE_MODEL' !in goose_default_env
	assert cli_external_effort_args('goose', 'high').len == 0

	// OpenCode ACP: safe no-op when effort configOption is not advertised,
	// applied when advertised.
	no_opt := json2.decode[map[string]json2.Any]('{"configOptions":[{"id":"model","currentValue":"x"}]}') or {
		panic(err)
	}
	assert acp_advertised_effort_config(no_opt, 'high') == none
	with_opt := json2.decode[map[string]json2.Any]('{"configOptions":[{"id":"reasoning_effort","options":[{"value":"low"},{"value":"medium"},{"value":"high"}]}]}') or {
		panic(err)
	}
	adv := acp_advertised_effort_config(with_opt, 'xhigh') or { panic('expected advertised config') }
	assert adv.config_id == 'reasoning_effort'
	assert adv.value == 'high'
}

fn test_http_provider_payload_mapping_for_reasoning_effort() {
	msgs := [ChatMessage{
		role:    'user'
		content: 'hello'
	}]

	// OpenAI Chat
	oa_default := build_openai_chat_request(ModelConfig{
		provider: 'openai'
		model:    'gpt-5.4'
	}, msgs, [])
	assert oa_default.reasoning_effort == none
	oa_high := build_openai_chat_request(ModelConfig{
		provider:         'openai'
		model:            'gpt-5.4'
		reasoning_effort: 'max'
	}, msgs, [])
	assert oa_high.reasoning_effort or { '' } == 'xhigh'

	// OpenAI Responses
	oar_default := build_openai_responses_request(ModelConfig{
		provider: 'openai-responses'
		model:    'gpt-5.4'
	}, msgs, []) or { panic(err) }
	r_def := oar_default.reasoning or { panic('expected default reasoning') }
	assert r_def.effort == 'high'
	assert r_def.summary == 'auto'
	oar_min := build_openai_responses_request(ModelConfig{
		provider:         'openai-responses'
		model:            'gpt-5.4'
		reasoning_effort: 'minimal'
	}, msgs, []) or { panic(err) }
	r_min := oar_min.reasoning or { panic('expected minimal reasoning') }
	assert r_min.effort == 'minimal'
	oar_none := build_openai_responses_request(ModelConfig{
		provider:         'openai-responses'
		model:            'gpt-5.4'
		reasoning_effort: 'none'
	}, msgs, []) or { panic(err) }
	r_none := oar_none.reasoning or { panic('expected none reasoning') }
	assert r_none.effort == 'none'
	assert r_none.summary == ''

	// Anthropic
	ant_default := build_anthropic_request(ModelConfig{
		provider: 'anthropic'
		model:    'claude-sonnet-4-6'
	}, msgs, [])
	assert ant_default.output_config == none
	assert ant_default.thinking == none
	ant_high := build_anthropic_request(ModelConfig{
		provider:         'anthropic'
		model:            'claude-sonnet-4-6'
		reasoning_effort: 'high'
	}, msgs, [])
	assert (ant_high.output_config or { panic('expected output_config') }).effort == 'high'
	assert (ant_high.thinking or { panic('expected thinking') }).type == 'adaptive'
	ant_none := build_anthropic_request(ModelConfig{
		provider:         'anthropic'
		model:            'claude-sonnet-4-6'
		reasoning_effort: 'none'
	}, msgs, [])
	assert ant_none.output_config == none
	assert (ant_none.thinking or { panic('expected disabled thinking') }).type == 'disabled'

	// Gemini
	gem_default := build_gemini_request(ModelConfig{
		provider: 'gemini'
		model:    'gemini-2.5-pro'
	}, msgs, [])
	assert gem_default.generation_config.thinking_config == none
	gem25 := build_gemini_request(ModelConfig{
		provider:         'gemini'
		model:            'gemini-2.5-pro'
		reasoning_effort: 'medium'
	}, msgs, [])
	g25_tc := gem25.generation_config.thinking_config or { panic('expected thinkingConfig') }
	assert g25_tc.thinking_budget or { -1 } == 8192
	gem3 := build_gemini_request(ModelConfig{
		provider:         'gemini'
		model:            'gemini-3-pro'
		reasoning_effort: 'low'
	}, msgs, [])
	g3_tc := gem3.generation_config.thinking_config or { panic('expected thinkingConfig') }
	assert g3_tc.thinking_level == 'low'
}

fn test_session_preset_person_profile_persistence_and_turn_precedence() {
	root := effort_test_root('persist')
	defer { os.rmdir_all(root) or {} }
	workspace := os.join_path(root, 'workspace')
	os.mkdir_all(workspace) or { panic(err) }
	db_path := os.join_path(root, 'data', 'veasel.sqlite3')
	mut store := open_store(db_path) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer {
		app.close()
		store.close() or {}
	}

	// Schema version 76 and idempotent migration
	assert latest_schema_version == 76
	{
		mut db := sqlite.connect(db_path) or { panic(err) }
		defer { db.close() or {} }
		assert db.q_int('SELECT COALESCE(MAX(version), 0) FROM schema_migrations') or { panic(err) } == 76
		apply_reasoning_effort_migration(mut db) or { panic(err) }
	}

	// Model profile persistence and propagation
	mut ms := app.model_settings
	ms.update(ModelSettingsInput{
		provider:         'codex'
		model:            'gpt-5.4'
		reasoning_effort: 'medium'
	}) or { panic(err) }
	view := ms.view()
	assert view.profiles['codex'].reasoning_effort == 'medium'
	cfg := app.provider_model_config('codex', '') or { panic(err) }
	assert cfg.reasoning_effort == 'medium'
	// Updating model without reasoning_effort preserves saved effort
	ms.update(ModelSettingsInput{
		provider: 'codex'
		model:    'gpt-5.3-codex'
	}) or { panic(err) }
	assert ms.view().profiles['codex'].reasoning_effort == 'medium'

	// Turn resolution precedence: turn > session > profile > ''
	sess_profile_only := Session{
		id:                 's-profile'
		preferred_provider: 'codex'
		preferred_model:    'gpt-5.4'
		permission_mode:    'ask'
	}
	r_profile := app.resolve_turn_preferences(sess_profile_only, ChatMessageInput{ content: 'hi' }) or {
		panic(err)
	}
	assert r_profile.reasoning_effort == 'medium'
	assert r_profile.effort_source == 'profile'
	assert r_profile.input.reasoning_effort == 'medium'

	sess_with_effort := Session{
		id:                 's-session'
		preferred_provider: 'codex'
		preferred_model:    'gpt-5.4'
		permission_mode:    'ask'
		reasoning_effort:   'high'
	}
	r_sess := app.resolve_turn_preferences(sess_with_effort, ChatMessageInput{ content: 'hi' }) or {
		panic(err)
	}
	assert r_sess.reasoning_effort == 'high'
	assert r_sess.effort_source == 'session'
	assert r_sess.input.reasoning_effort == 'high'

	r_turn := app.resolve_turn_preferences(sess_with_effort, ChatMessageInput{
		content:          'hi'
		reasoning_effort: 'xhigh'
	}) or { panic(err) }
	assert r_turn.reasoning_effort == 'xhigh'
	assert r_turn.effort_source == 'turn'
	assert r_turn.input.reasoning_effort == 'xhigh'

	// HTTP endpoints: session create/patch, preset create/get, person start
	server, server_thread, port := start_effort_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}
	base := 'http://127.0.0.1:${port}'

	// Create session with reasoning_effort
	created := effort_http_req(.post, '${base}/v1/sessions', json2.encode({
		'title':              json2.Any('effort-session')
		'directory':          json2.Any(workspace)
		'preferred_provider': json2.Any('codex')
		'reasoning_effort':   json2.Any('low')
	}))
	assert created.status_code == 201, created.body
	sess := json2.decode[Session](created.body) or { panic(err) }
	assert sess.reasoning_effort == 'low'

	// Fork preserves reasoning_effort
	forked := store.fork_session(sess.id) or { panic(err) }
	assert forked.reasoning_effort == 'low'

	// PATCH reasoning_effort requires expected_prefs_version
	missing_ver := effort_http_req(.patch, '${base}/v1/sessions/${sess.id}', '{"reasoning_effort":"high"}')
	assert missing_ver.status_code == 400
	assert missing_ver.body.contains('expected_prefs_version')

	// PATCH invalid reasoning_effort rejected
	bad_effort := effort_http_req(.patch, '${base}/v1/sessions/${sess.id}', '{"reasoning_effort":"turbo","expected_prefs_version":0}')
	assert bad_effort.status_code == 400

	// PATCH valid reasoning_effort succeeds and bumps prefs_version
	patched := effort_http_req(.patch, '${base}/v1/sessions/${sess.id}', '{"reasoning_effort":"xhigh","expected_prefs_version":0}')
	assert patched.status_code == 200, patched.body
	sess_after := json2.decode[Session](patched.body) or { panic(err) }
	assert sess_after.reasoning_effort == 'xhigh'
	assert sess_after.prefs_version == 1

	// PATCH reasoning_effort to 'default' clears it back to ''
	cleared := effort_http_req(.patch, '${base}/v1/sessions/${sess.id}', '{"reasoning_effort":"default","expected_prefs_version":1}')
	assert cleared.status_code == 200, cleared.body
	sess_cleared := json2.decode[Session](cleared.body) or { panic(err) }
	assert sess_cleared.reasoning_effort == ''
	assert sess_cleared.prefs_version == 2

	// Preset persistence
	preset_resp := effort_http_req(.post, '${base}/v1/presets', json2.encode({
		'id':                 json2.Any('deep-thinker')
		'name':               json2.Any('Deep Thinker')
		'preferred_provider': json2.Any('claude-code')
		'preferred_model':    json2.Any('claude-opus-4-6')
		'reasoning_effort':   json2.Any('max')
	}))
	assert preset_resp.status_code == 201, preset_resp.body
	fetched_preset := effort_http_req(.get, '${base}/v1/presets/deep-thinker', '')
	assert fetched_preset.status_code == 200, fetched_preset.body
	parsed_preset := json2.decode[PresetResponse](fetched_preset.body) or { panic(err) }
	assert parsed_preset.preset.reasoning_effort == 'max'

	// Person validation + persistence + session inheritance
	ext_json := '{"spec":"agent-toolkit/person@1","id":"eff-eng","name":"Effort Eng","role":"developer","goal":"Ship code","harness":"codex","preferred_provider":"codex","preferred_model":"gpt-5.4","reasoning_effort":"xhigh"}'
	parsed_person := validate_person_json_internal(ext_json, true, false) or { panic(err) }
	assert parsed_person.reasoning_effort == 'xhigh'
	_ = save_workspace_person_with_store(mut store, workspace, parsed_person, true, false) or {
		panic(err)
	}
	loaded_person := get_workspace_person_with_store(mut store, workspace, 'eff-eng') or {
		panic(err)
	}
	assert loaded_person.reasoning_effort == 'xhigh'

	started := effort_http_req(.post, '${base}/v1/people/eff-eng/start', json2.encode({
		'workspace': json2.Any(workspace)
	}))
	assert started.status_code == 201, started.body
	start_resp := json2.decode[PersonStartResponse](started.body) or { panic(err) }
	assert start_resp.veasel_session.reasoning_effort == 'xhigh'
}

fn test_delete_session_cleans_events_and_sse_since_latest() {
	root := effort_test_root('sse-cleanup')
	defer { os.rmdir_all(root) or {} }
	workspace := os.join_path(root, 'workspace')
	os.mkdir_all(workspace) or { panic(err) }
	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer {
		app.close()
		store.close() or {}
	}

	s1 := store.create_session(SessionInput{
		title:     'victim'
		directory: workspace
	}) or { panic(err) }
	s2 := store.create_session(SessionInput{
		title:     'survivor'
		directory: workspace
	}) or { panic(err) }
	store.record_tool_started(s1.id, 'op-1', 'call-1', 'read_file', 'fs', 'read', '') or {
		panic(err)
	}
	before_events := store.events_after(0) or { panic(err) }
	assert before_events.any(it.session_id == s1.id)
	assert before_events.any(it.session_id == s2.id)

	// Deleting s1 removes all events for s1 while keeping s2 events intact
	store.delete_session(s1.id) or { panic(err) }
	after_events := store.events_after(0) or { panic(err) }
	assert !after_events.any(it.session_id == s1.id)
	assert after_events.any(it.session_id == s2.id)
	assert store.latest_event_id() > 0

	// SSE /v1/events?since=latest does not replay historical events, while
	// /v1/events (no since) replays them for backward compatibility.
	server, server_thread, port := start_effort_http(app)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}
	replay := effort_raw_sse_read(port, '/v1/events', [], 400)
	assert replay.contains('200 OK'), replay
	assert replay.contains(s2.id), 'expected default /v1/events to replay surviving session event: ${replay}'
	assert !replay.contains(s1.id), 'deleted session event must never be replayed: ${replay}'

	latest_only := effort_raw_sse_read(port, '/v1/events?since=latest', [], 250)
	assert latest_only.contains('200 OK'), latest_only
	assert !latest_only.contains(s2.id), 'since=latest must not replay historical events: ${latest_only}'
}
