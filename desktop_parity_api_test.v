module main

import crypto.hmac
import crypto.sha256
import encoding.base64
import json2
import net
import net.http
import os
import time
import uuid
import veb

struct M1ParityHTTPServer {
	app          &App
	server_ready chan &veb.Server
}

pub fn (mut s M1ParityHTTPServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

@['/v1/triage'; get]
pub fn (mut s M1ParityHTTPServer) triage(mut ctx Context) veb.Result {
	return s.app.get_triage_report(mut ctx)
}

@['/v1/sessions/:id/compact'; post]
pub fn (mut s M1ParityHTTPServer) compact(mut ctx Context, id string) veb.Result {
	return s.app.compact_session(mut ctx, id)
}

@['/v1/sessions/:id/messages'; get]
pub fn (mut s M1ParityHTTPServer) messages(mut ctx Context, id string) veb.Result {
	return s.app.get_session_messages(mut ctx, id)
}

@['/v1/sessions/:id/rewind'; post]
pub fn (mut s M1ParityHTTPServer) rewind(mut ctx Context, id string) veb.Result {
	return s.app.rewind_session(mut ctx, id)
}

@['/v1/sessions/:id/checkpoints'; get]
pub fn (mut s M1ParityHTTPServer) list_checkpoints(mut ctx Context, id string) veb.Result {
	return s.app.list_session_checkpoints(mut ctx, id)
}

@['/v1/sessions/:id/checkpoints'; post]
pub fn (mut s M1ParityHTTPServer) create_checkpoint(mut ctx Context, id string) veb.Result {
	return s.app.create_session_checkpoint(mut ctx, id)
}

@['/v1/sessions/:id/checkpoints/prune'; post]
pub fn (mut s M1ParityHTTPServer) prune_checkpoints(mut ctx Context, id string) veb.Result {
	return s.app.prune_session_checkpoints(mut ctx, id)
}

@['/v1/sessions/:id/checkpoints/:cp_id/restore'; post]
pub fn (mut s M1ParityHTTPServer) restore_checkpoint(mut ctx Context, id string, cp_id string) veb.Result {
	return s.app.restore_session_checkpoint(mut ctx, id, cp_id)
}

@['/v1/sessions/:id/workspace/git/review'; post]
pub fn (mut s M1ParityHTTPServer) git_review(mut ctx Context, id string) veb.Result {
	return s.app.review_session_git(mut ctx, id)
}

@['/v1/evals/inspect'; post]
pub fn (mut s M1ParityHTTPServer) eval_inspect(mut ctx Context) veb.Result {
	return s.app.eval_inspect_route(mut ctx)
}

@['/v1/evals/grade'; post]
pub fn (mut s M1ParityHTTPServer) eval_grade(mut ctx Context) veb.Result {
	return s.app.eval_grade_route(mut ctx)
}

@['/v1/evals/score'; post]
pub fn (mut s M1ParityHTTPServer) eval_score(mut ctx Context) veb.Result {
	return s.app.eval_score_route(mut ctx)
}

@['/v1/evals/export'; post]
pub fn (mut s M1ParityHTTPServer) eval_export(mut ctx Context) veb.Result {
	return s.app.eval_export_route(mut ctx)
}

fn run_m1_parity_server(mut s M1ParityHTTPServer, port int) {
	veb.run_at[M1ParityHTTPServer, Context](mut s,
		host:   '127.0.0.1'
		family: .ip
		port:   port
	) or { panic(err) }
}

fn m1_parity_http(port int, method http.Method, path string, token string, body string) http.Response {
	mut h := http.new_header()
	if body.len > 0 {
		h.set(.content_type, 'application/json')
	}
	if token.len > 0 {
		h.set(.authorization, 'Bearer ${token}')
	}
	return http.fetch(
		url:           'http://127.0.0.1:${port}${path}'
		method:        method
		header:        h
		data:          body
		read_timeout:  10 * time.second
		write_timeout: 10 * time.second
	) or { panic(err) }
}

fn m1_parity_hs256_jwt(payload map[string]json2.Any, secret string) string {
	hdr_b64 := base64.url_encode('{"alg":"HS256","typ":"JWT"}'.bytes())
	pay_b64 := base64.url_encode(json2.encode(payload).bytes())
	input := '${hdr_b64}.${pay_b64}'
	sig := hmac.new(secret.bytes(), input.bytes(), sha256.sum256, sha256.block_size)
	return '${input}.${base64.url_encode(sig)}'
}

fn m1_parity_setup_server(store &Store, plugin_dir string) (int, &M1ParityHTTPServer, &veb.Server, thread) {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	app := new_app(store, plugin_dir)
	mut server_app := &M1ParityHTTPServer{
		app:          app
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_m1_parity_server(mut server_app, port)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	return port, server_app, server, server_thread
}

fn test_m1_parity_fail_closed_auth_and_self_hosted_triage_rbac() {
	root := os.join_path(os.temp_dir(), 'veasel-m1-triage-${uuid.new_v4().str()}')
	plugin_dir := os.join_path(root, 'plugins')
	ws := os.join_path(root, 'ws')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(ws) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	owner_tok := 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'
	hs_secret := 'hs256-test-secret-key-0123456789abcdef'
	prev_sh := os.getenv_opt('VEASEL_SELF_HOSTED')
	prev_api_tok := os.getenv_opt('VEASEL_API_TOKEN')
	os.setenv('VEASEL_SELF_HOSTED', '1', true)
	os.setenv('VEASEL_API_TOKEN', owner_tok, true)
	defer {
		if v := prev_sh {
			os.setenv('VEASEL_SELF_HOSTED', v, true)
		} else {
			os.unsetenv('VEASEL_SELF_HOSTED')
		}
		if v := prev_api_tok {
			os.setenv('VEASEL_API_TOKEN', v, true)
		} else {
			os.unsetenv('VEASEL_API_TOKEN')
		}
	}

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	org, _, _ := store.create_organization('M1 Org', 'm1-org', 'oidc',
		'https://issuer.example.test', 'm1-client', true, 'u-owner', 'owner@example.com',
		'Owner') or { panic(err) }
	_, admin_tok := store.create_org_member(org.id, 'u-admin', 'admin@example.com', 'Admin',
		'admin', true) or { panic(err) }
	_, member_tok := store.create_org_member(org.id, 'u-member', 'member@example.com',
		'Member', 'member', true) or { panic(err) }
	_, viewer_tok := store.create_org_member(org.id, 'u-viewer', 'viewer@example.com',
		'Viewer', 'viewer', true) or { panic(err) }
	_, guest_tok := store.create_org_member(org.id, 'u-guest', 'guest@example.com', 'Guest',
		'guest', true) or { panic(err) }
	sess := store.create_session(SessionInput{
		title:     'RBAC Session'
		directory: ws
	}) or { panic(err) }

	api_auth_state().configure(owner_tok, '', true)
	mut ent := enterprise_auth_state()
	ent.configure(EnterpriseAuthConfig{
		self_hosted:       true
		allowed_hosts:     ['127.0.0.1']
		oidc_issuer:       'https://issuer.example.test'
		oidc_client_id:    'm1-client'
		oidc_hs256_secret: hs_secret
		data_dir:          root
		store:             store
	})
	defer {
		ent.reset()
	}

	port, server_app, server, server_thread := m1_parity_setup_server(store, plugin_dir)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		server_app.app.close()
		store.close() or {}
	}

	now_exp := time.now().unix() + 3600
	admin_jwt := m1_parity_hs256_jwt({
		'iss':   json2.Any('https://issuer.example.test')
		'aud':   json2.Any('m1-client')
		'sub':   json2.Any('u-admin')
		'email': json2.Any('admin@example.com')
		'exp':   json2.Any(now_exp)
	}, hs_secret)

	// Unauthenticated fails closed with 401.
	assert m1_parity_http(port, .get, '/v1/triage?skip_cli_probes=true', '', '').status_code == 401

	// Non-admin roles get 403 on GET /v1/triage.
	assert m1_parity_http(port, .get, '/v1/triage?skip_cli_probes=true', member_tok, '').status_code == 403
	assert m1_parity_http(port, .get, '/v1/triage?skip_cli_probes=true', viewer_tok, '').status_code == 403
	assert m1_parity_http(port, .get, '/v1/triage?skip_cli_probes=true', guest_tok, '').status_code == 403

	// Admin (both org token and OIDC JWT) gets 200 and secrets are never leaked.
	for tok_val in [admin_tok, admin_jwt] {
		triage_resp := m1_parity_http(port, .get, '/v1/triage?skip_cli_probes=true', tok_val,
			'')
		assert triage_resp.status_code == 200, triage_resp.body
		assert !triage_resp.body.contains(owner_tok)
		assert !triage_resp.body.contains(hs_secret)
		report := json2.decode[TriageReport](triage_resp.body) or { panic(err) }
		assert report.redaction_guard == 'trace_redaction.v'
		assert report.sqlite.exists
	}

	// Viewer cannot mutate sessions via compact or checkpoints; guest cannot inspect evals.
	assert m1_parity_http(port, .post, '/v1/sessions/${sess.id}/compact', viewer_tok,
		'{}').status_code == 403
	assert m1_parity_http(port, .post, '/v1/sessions/${sess.id}/checkpoints', viewer_tok,
		'{}').status_code == 403
	assert m1_parity_http(port, .post, '/v1/evals/inspect', guest_tok, '{"trace_json":"{}"}').status_code == 403
}

fn test_m1_session_compaction_persists_anchor_honored_by_turns_without_breaking_rewind() {
	root := os.join_path(os.temp_dir(), 'veasel-m1-compact-${uuid.new_v4().str()}')
	plugin_dir := os.join_path(root, 'plugins')
	ws := os.join_path(root, 'ws')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(ws) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	tok := 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
	api_auth_state().configure(tok, '', true)

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	sess := store.create_session(SessionInput{
		title:     'Compact Session'
		directory: ws
	}) or { panic(err) }
	big_chunk := 'context-payload-'.repeat(80)
	for i in 0 .. 5 {
		_ = store.append_exchange(sess.id, '', 'user-turn-${i}: ${big_chunk}',
			'assistant-turn-${i}: ${big_chunk}', 'openai', 'gpt-5', '', ProviderUsage{}) or {
			panic(err)
		}
	}

	port, server_app, server, server_thread := m1_parity_setup_server(store, plugin_dir)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		server_app.app.close()
		store.close() or {}
	}

	// Lock contention returns 409 Conflict.
	mut turn_lock := server_app.app.session_turn_lock(sess.id)
	assert turn_lock.try_wait()
	busy_resp := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/compact', tok, '{}')
	assert busy_resp.status_code == 409, busy_resp.body
	turn_lock.post()

	// Compact succeeds, reduces effective bytes, emits session.compaction, and keeps raw turns.
	compact_resp := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/compact', tok, '{}')
	assert compact_resp.status_code == 200, compact_resp.body
	res := json2.decode[SessionCompactionResponse](compact_resp.body) or { panic(err) }
	assert res.compacted
	assert res.summarized_messages == 6
	assert res.kept_messages == 4
	assert res.bytes_after < res.bytes_before
	assert res.summary.contains(compaction_summary_open)

	events := store.session_history_events(sess.id) or { panic(err) }
	assert events.any(it.type == 'session.compaction' && it.data.compaction_reason == 'manual')

	// messages_for_session_paginated honors the compaction anchor on subsequent turns.
	paginated := store.messages_for_session_paginated(sess.id, 100) or { panic(err) }
	assert paginated.len == 5
	assert paginated[0].content.contains(compaction_summary_open)
	assert paginated[1].content.starts_with('user-turn-3:')
	assert paginated[4].content.starts_with('assistant-turn-4:')

	// Durable raw history and turn count are untouched for UI & /rewind.
	assert (store.session_turn_count(sess.id) or { panic(err) }) == 10
	raw_resp := m1_parity_http(port, .get, '/v1/sessions/${sess.id}/messages', tok, '')
	assert raw_resp.status_code == 200
	raw_turns := json2.decode[[]ChatTurn](raw_resp.body) or { panic(err) }
	assert raw_turns.len == 10

	// New turn after compaction appends cleanly after the kept tail.
	_ = store.append_exchange(sess.id, '', 'user-turn-5: latest', 'assistant-turn-5: reply',
		'openai', 'gpt-5', '', ProviderUsage{}) or { panic(err) }
	after_new := store.messages_for_session_paginated(sess.id, 100) or { panic(err) }
	assert after_new.len == 7
	assert after_new[6].content == 'assistant-turn-5: reply'

	// Rewind to turn_index=2 (prior to anchor) cleanly invalidates stale anchor.
	rewind_resp := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/rewind', tok,
		'{"turn_index":2}')
	assert rewind_resp.status_code == 200, rewind_resp.body
	after_rewind := store.messages_for_session_paginated(sess.id, 100) or { panic(err) }
	assert after_rewind.len == 2
	assert after_rewind[0].content.starts_with('user-turn-0:')
	assert after_rewind[1].content.starts_with('assistant-turn-0:')
}

fn test_m1_shadow_checkpoints_crud_and_lock_contention() {
	root := os.join_path(os.temp_dir(), 'veasel-m1-ckpt-${uuid.new_v4().str()}')
	plugin_dir := os.join_path(root, 'plugins')
	ws := os.join_path(root, 'ws')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(ws) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	tok := 'ffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff'
	api_auth_state().configure(tok, '', true)

	target_file := os.join_path(ws, 'note.txt')
	os.write_file(target_file, 'state-v1\n') or { panic(err) }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	sess := store.create_session(SessionInput{
		title:     'Checkpoint Session'
		directory: ws
	}) or { panic(err) }

	port, server_app, server, server_thread := m1_parity_setup_server(store, plugin_dir)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		server_app.app.close()
		store.close() or {}
	}

	cp1_resp := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/checkpoints', tok,
		'{"label":"cp-one"}')
	assert cp1_resp.status_code == 201, cp1_resp.body
	cp1 := json2.decode[ShadowCheckpointInfo](cp1_resp.body) or { panic(err) }
	assert cp1.label == 'cp-one'

	os.write_file(target_file, 'state-v2\n') or { panic(err) }
	cp2_resp := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/checkpoints', tok,
		'{"label":"cp-two"}')
	assert cp2_resp.status_code == 201, cp2_resp.body
	cp2 := json2.decode[ShadowCheckpointInfo](cp2_resp.body) or { panic(err) }

	list_resp := m1_parity_http(port, .get, '/v1/sessions/${sess.id}/checkpoints?limit=10',
		tok, '')
	assert list_resp.status_code == 200, list_resp.body
	listed := json2.decode[ShadowCheckpointListResponse](list_resp.body) or { panic(err) }
	assert listed.checkpoints.len == 2
	assert listed.checkpoints[0].id == cp2.id
	assert listed.checkpoints[1].id == cp1.id

	// Lock contention blocks mutating checkpoint routes with 409.
	mut turn_lock := server_app.app.session_turn_lock(sess.id)
	assert turn_lock.try_wait()
	create_busy := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/checkpoints',
		tok, '{}')
	assert create_busy.status_code == 409, create_busy.body
	restore_busy := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/checkpoints/${cp1.id}/restore',
		tok, '')
	assert restore_busy.status_code == 409, 'cp1.id=${cp1.id} body=${restore_busy.body}'
	prune_busy := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/checkpoints/prune',
		tok, '{"keep":1}')
	assert prune_busy.status_code == 409, prune_busy.body
	turn_lock.post()

	restore_resp := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/checkpoints/${cp1.id}/restore',
		tok, '')
	assert restore_resp.status_code == 200, restore_resp.body
	restored := json2.decode[ShadowCheckpointRestoreResult](restore_resp.body) or { panic(err) }
	assert restored.restored_id == cp1.id
	assert valid_shadow_checkpoint_id(restored.safety_checkpoint)
	assert (os.read_file(target_file) or { '' }) == 'state-v1\n'

	prune_resp := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/checkpoints/prune',
		tok, '{"keep":1}')
	assert prune_resp.status_code == 200, prune_resp.body
	pruned := json2.decode[ShadowCheckpointPruneResult](prune_resp.body) or { panic(err) }
	assert pruned.kept == 1
	assert pruned.pruned >= 1
}

fn test_m1_workspace_git_review_scopes() {
	root := os.join_path(os.temp_dir(), 'veasel-m1-review-${uuid.new_v4().str()}')
	plugin_dir := os.join_path(root, 'plugins')
	ws := os.join_path(root, 'repo')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(ws) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	_ := run_workspace_git_command(ws, ['init']) or { panic(err) }
	_ := run_workspace_git_command(ws, ['config', 'user.email', 'test@example.com']) or {
		panic(err)
	}
	_ := run_workspace_git_command(ws, ['config', 'user.name', 'Test']) or { panic(err) }
	os.write_file(os.join_path(ws, 'app.ts'), 'export const a = 1;\n') or { panic(err) }
	_ := run_workspace_git_command(ws, ['add', 'app.ts']) or { panic(err) }
	_ := run_workspace_git_command(ws, ['commit', '-m', 'init']) or { panic(err) }

	// Staged change in staged.ts + unstaged change in app.ts.
	os.write_file(os.join_path(ws, 'staged.ts'), '// TODO: finalize staged\n') or { panic(err) }
	_ := run_workspace_git_command(ws, ['add', 'staged.ts']) or { panic(err) }
	os.write_file(os.join_path(ws, 'app.ts'), 'export const a = 2;\nconsole.log("dbg");\n') or {
		panic(err)
	}

	tok := '1111111111111111111111111111111111111111111111111111111111111111'
	api_auth_state().configure(tok, '', true)
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	sess := store.create_session(SessionInput{
		title:     'Review Session'
		directory: ws
	}) or { panic(err) }

	port, server_app, server, server_thread := m1_parity_setup_server(store, plugin_dir)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		server_app.app.close()
		store.close() or {}
	}

	unstaged_resp := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/workspace/git/review',
		tok, '{"scope":"unstaged"}')
	assert unstaged_resp.status_code == 200, unstaged_resp.body
	unstaged := json2.decode[ReviewReport](unstaged_resp.body) or { panic(err) }
	assert unstaged.mode == 'unstaged'
	assert unstaged.findings.any(it.path == 'app.ts' && it.title.contains('Debug'))
	assert !unstaged.findings.any(it.path == 'staged.ts')

	staged_resp := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/workspace/git/review',
		tok, '{"scope":"staged"}')
	assert staged_resp.status_code == 200, staged_resp.body
	staged := json2.decode[ReviewReport](staged_resp.body) or { panic(err) }
	assert staged.mode == 'staged'
	assert staged.findings.any(it.path == 'staged.ts' && it.title.contains('TODO'))

	branch_resp := m1_parity_http(port, .post, '/v1/sessions/${sess.id}/workspace/git/review',
		tok, '{"scope":"branch","base_ref":"HEAD"}')
	assert branch_resp.status_code == 200, branch_resp.body
	assert m1_parity_http(port, .post, '/v1/sessions/${sess.id}/workspace/git/review',
		tok, '{"scope":"branch"}').status_code == 400
	assert m1_parity_http(port, .post, '/v1/sessions/${sess.id}/workspace/git/review',
		tok, '{"scope":"bogus"}').status_code == 400
}

fn test_m1_evals_endpoints_confinement_size_ssrf_and_redaction() {
	root := os.join_path(os.temp_dir(), 'veasel-m1-eval-${uuid.new_v4().str()}')
	plugin_dir := os.join_path(root, 'plugins')
	ws := os.join_path(root, 'ws')
	outside := os.join_path(root, 'outside')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(os.join_path(ws, 'runs')) or { panic(err) }
	os.mkdir_all(outside) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	trace_secret := 'sk-eval-secret-value-123456789'
	raw_trace := '{"schema_version":"ATIF-v1.8","session_id":"sess-eval-http","agent":{"name":"Veasel Code","version":"0.1.0-dev","model_name":"claude-sonnet-4"},"final_metrics":{"total_prompt_tokens":120,"total_completion_tokens":45},"extra":{"outcome":"completed"},"steps":[{"step_id":1,"source":"user","message":"Fix bug with ${trace_secret}"},{"step_id":2,"source":"agent","model_name":"claude-sonnet-4","message":"All tests passed.","tool_calls":[{"tool_call_id":"call-1","function_name":"run_command","arguments":{"command":"v test","token":"Bearer eval-bearer-secret"}}],"observation":{"results":[{"source_call_id":"call-1","content":"exit code 0: ok"}]}}]}'
	os.write_file(os.join_path(ws, 'runs', 'trace.json'), raw_trace) or { panic(err) }
	os.write_file(os.join_path(ws, 'suite.json'), '{"schema_version":"agent-toolkit/eval-suite@1","suite_id":"m1-suite","suite_type":"capability","trials":2,"cases":[{"id":"c1","prompt":"p","graders":[{"type":"trajectory","require_completed":true,"ordered_tools":["run_command"],"require_verified_claims":true}]}]}') or {
		panic(err)
	}
	os.write_file(os.join_path(outside, 'secret.json'), raw_trace) or { panic(err) }
	os.symlink(os.join_path(outside, 'secret.json'), os.join_path(ws, 'escape.json')) or {
		panic(err)
	}

	tok := '2222222222222222222222222222222222222222222222222222222222222222'
	api_auth_state().configure(tok, '', true)
	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	sess := store.create_session(SessionInput{
		title:     'Eval Session'
		directory: ws
	}) or { panic(err) }

	port, server_app, server, server_thread := m1_parity_setup_server(store, plugin_dir)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		server_app.app.close()
		store.close() or {}
	}

	// Valid inspect via confined workspace file.
	inspect_resp := m1_parity_http(port, .post, '/v1/evals/inspect', tok, json2.encode({
		'session_id': json2.Any(sess.id)
		'trace_path': json2.Any('runs/trace.json')
	}))
	assert inspect_resp.status_code == 200, inspect_resp.body
	summary := json2.decode[EvalTraceSummary](inspect_resp.body) or { panic(err) }
	assert summary.schema_version == 'ATIF-v1.8'
	assert summary.tool_sequence == ['run_command']

	// Valid grade & score via confined workspace files.
	grade_resp := m1_parity_http(port, .post, '/v1/evals/grade', tok, json2.encode({
		'workspace':  json2.Any(ws)
		'trace_path': json2.Any('runs/trace.json')
		'suite_path': json2.Any('suite.json')
		'case_id':    json2.Any('c1')
	}))
	assert grade_resp.status_code == 200, grade_resp.body
	graded := json2.decode[EvalGradeReport](grade_resp.body) or { panic(err) }
	assert graded.passed

	score_resp := m1_parity_http(port, .post, '/v1/evals/score', tok, json2.encode({
		'session_id': json2.Any(sess.id)
		'paths':      json2.Any([json2.Any('runs')])
		'suite_path': json2.Any('suite.json')
		'case_id':    json2.Any('c1')
		'k':          json2.Any(1)
	}))
	assert score_resp.status_code == 200, score_resp.body
	scored := json2.decode[EvalScoreReport](score_resp.body) or { panic(err) }
	assert scored.cases_total == 1
	assert scored.gate_passed

	// Escaping symlink, parent traversal, directory target, and unregistered workspace all fail closed.
	assert m1_parity_http(port, .post, '/v1/evals/inspect', tok, json2.encode({
		'session_id': json2.Any(sess.id)
		'trace_path': json2.Any('escape.json')
	})).status_code == 403
	assert m1_parity_http(port, .post, '/v1/evals/inspect', tok, json2.encode({
		'session_id': json2.Any(sess.id)
		'trace_path': json2.Any('../outside/secret.json')
	})).status_code == 403
	assert m1_parity_http(port, .post, '/v1/evals/inspect', tok, json2.encode({
		'session_id': json2.Any(sess.id)
		'trace_path': json2.Any('runs')
	})).status_code == 400
	assert m1_parity_http(port, .post, '/v1/evals/inspect', tok, json2.encode({
		'workspace':  json2.Any(outside)
		'trace_path': json2.Any('secret.json')
	})).status_code == 403

	// Payload > 16 MiB rejected with 413.
	oversized := '{"trace_json":"' + 'a'.repeat(16 * 1024 * 1024 + 32) + '"}'
	assert m1_parity_http(port, .post, '/v1/evals/inspect', tok, oversized).status_code == 413

	// Export blocks outbound endpoint SSRF and redacts credentials.
	assert m1_parity_http(port, .post, '/v1/evals/export', tok, json2.encode({
		'session_id': json2.Any(sess.id)
		'trace_path': json2.Any('runs/trace.json')
		'endpoint':   json2.Any('http://169.254.169.254/latest/meta-data/')
	})).status_code == 400

	export_resp := m1_parity_http(port, .post, '/v1/evals/export', tok, json2.encode({
		'session_id': json2.Any(sess.id)
		'trace_path': json2.Any('runs/trace.json')
	}))
	assert export_resp.status_code == 200, export_resp.body
	assert !export_resp.body.contains(trace_secret)
	assert !export_resp.body.contains('eval-bearer-secret')
	assert export_resp.body.contains('resourceSpans')
}

fn test_m1_self_hosted_private_project_eval_workspace_rbac_and_session_allowlist() {
	root := os.join_path(os.temp_dir(), 'veasel-m1-priv-rbac-${uuid.new_v4().str()}')
	plugin_dir := os.join_path(root, 'plugins')
	priv_ws := os.join_path(root, 'priv-proj')
	priv_sub := os.join_path(priv_ws, 'nested')
	os.mkdir_all(plugin_dir) or { panic(err) }
	os.mkdir_all(priv_sub) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	raw_trace := '{"schema_version":"ATIF-v1.8","session_id":"sess-priv","agent":{"name":"Veasel Code","version":"0.1.0-dev","model_name":"claude-sonnet-4"},"extra":{"outcome":"completed"},"steps":[{"step_id":1,"source":"user","message":"hello"}]}'
	os.write_file(os.join_path(priv_ws, 'trace.json'), raw_trace) or { panic(err) }
	os.write_file(os.join_path(priv_sub, 'sub-trace.json'), raw_trace) or { panic(err) }

	owner_tok := '3333333333333333333333333333333333333333333333333333333333333333'
	prev_sh := os.getenv_opt('VEASEL_SELF_HOSTED')
	prev_api_tok := os.getenv_opt('VEASEL_API_TOKEN')
	os.setenv('VEASEL_SELF_HOSTED', '1', true)
	os.setenv('VEASEL_API_TOKEN', owner_tok, true)
	defer {
		if v := prev_sh {
			os.setenv('VEASEL_SELF_HOSTED', v, true)
		} else {
			os.unsetenv('VEASEL_SELF_HOSTED')
		}
		if v := prev_api_tok {
			os.setenv('VEASEL_API_TOKEN', v, true)
		} else {
			os.unsetenv('VEASEL_API_TOKEN')
		}
	}

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	org, _, _ := store.create_organization('Priv Org', 'priv-org', 'token', '', '', true,
		'u-owner', 'owner@example.com', 'Owner') or { panic(err) }
	_, admin_tok := store.create_org_member(org.id, 'u-admin', 'admin@example.com', 'Admin',
		'admin', true) or { panic(err) }
	_, member_tok := store.create_org_member(org.id, 'u-member', 'member@example.com',
		'Member', 'member', true) or { panic(err) }

	store.upsert_universal_project(UniversalProject{
		id:                'priv-proj'
		name:              'Private Project'
		target:            priv_ws
		public_visibility: 'private'
	}) or { panic(err) }
	_ = store.upsert_project_share('priv-proj', org.id, 'private', []string{}, []string{},
		'', 'u-admin', 'member') or { panic(err) }
	priv_sess := store.create_session(SessionInput{
		title:     'Private Project Session'
		directory: priv_ws
	}) or { panic(err) }

	api_auth_state().configure(owner_tok, '', true)
	mut ent := enterprise_auth_state()
	ent.configure(EnterpriseAuthConfig{
		self_hosted:   true
		allowed_hosts: ['127.0.0.1']
		data_dir:      root
		store:         store
	})
	defer {
		ent.reset()
	}

	port, server_app, server, server_thread := m1_parity_setup_server(store, plugin_dir)
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
		server_app.app.close()
		store.close() or {}
	}

	// Private project owner (u-admin) can inspect by session_id, workspace root, and subdirectory.
	assert m1_parity_http(port, .post, '/v1/evals/inspect', admin_tok, json2.encode({
		'session_id': json2.Any(priv_sess.id)
		'trace_path': json2.Any('trace.json')
	})).status_code == 200
	assert m1_parity_http(port, .post, '/v1/evals/inspect', admin_tok, json2.encode({
		'workspace':  json2.Any(priv_ws)
		'trace_path': json2.Any('trace.json')
	})).status_code == 200
	assert m1_parity_http(port, .post, '/v1/evals/inspect', admin_tok, json2.encode({
		'workspace':  json2.Any(priv_sub)
		'trace_path': json2.Any('sub-trace.json')
	})).status_code == 200

	// Another org member denied on session_id MUST also be denied (403) via workspace or subdir!
	assert m1_parity_http(port, .post, '/v1/evals/inspect', member_tok, json2.encode({
		'session_id': json2.Any(priv_sess.id)
		'trace_path': json2.Any('trace.json')
	})).status_code == 403
	assert m1_parity_http(port, .post, '/v1/evals/inspect', member_tok, json2.encode({
		'workspace':  json2.Any(priv_ws)
		'trace_path': json2.Any('trace.json')
	})).status_code == 403
	assert m1_parity_http(port, .post, '/v1/evals/inspect', member_tok, json2.encode({
		'workspace':  json2.Any(priv_sub)
		'trace_path': json2.Any('sub-trace.json')
	})).status_code == 403
	assert m1_parity_http(port, .post, '/v1/evals/export', member_tok, json2.encode({
		'workspace':  json2.Any(priv_ws)
		'trace_path': json2.Any('trace.json')
	})).status_code == 403

	// authorize_session_access fail-closed allowlist rejects unauthenticated & unknown-role callers.
	mut unauth_ctx := Context{
		authenticated: false
		org_role:      'member'
	}
	ok_unauth, _ := server_app.app.authorize_session_access(mut unauth_ctx, priv_sess, false)
	assert !ok_unauth

	mut empty_role_ctx := Context{
		authenticated: true
		org_id:        org.id
		user_id:       'u-admin'
		org_role:      ''
	}
	ok_empty_role, _ := server_app.app.authorize_session_access(mut empty_role_ctx, priv_sess,
		false)
	assert !ok_empty_role

	mut unknown_role_ctx := Context{
		authenticated: true
		org_id:        org.id
		user_id:       'u-admin'
		org_role:      'service-bot'
	}
	ok_unknown_role, _ := server_app.app.authorize_session_access(mut unknown_role_ctx, priv_sess,
		false)
	assert !ok_unknown_role

	mut viewer_ctx := Context{
		authenticated: true
		org_id:        org.id
		user_id:       'u-admin'
		org_role:      'viewer'
	}
	ok_viewer_write, _ := server_app.app.authorize_session_access(mut viewer_ctx, priv_sess, true)
	assert !ok_viewer_write
}
