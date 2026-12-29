module main

import crypto.hmac
import crypto.sha256
import encoding.hex
import json2
import net
import net.http
import os
import time
import uuid
import veb

struct AutopilotTestHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut s AutopilotTestHTTPServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

@['/v1/autopilots'; get]
pub fn (mut s AutopilotTestHTTPServer) autopilots_list(mut ctx Context) veb.Result {
	return s.app.list_autopilots_route(mut ctx)
}

@['/v1/autopilots'; post]
pub fn (mut s AutopilotTestHTTPServer) autopilots_create(mut ctx Context) veb.Result {
	return s.app.create_autopilot_route(mut ctx)
}

@['/v1/autopilots/:id'; get]
pub fn (mut s AutopilotTestHTTPServer) autopilots_get(mut ctx Context, id string) veb.Result {
	return s.app.get_autopilot_route(mut ctx, id)
}

@['/v1/autopilots/:id'; put]
pub fn (mut s AutopilotTestHTTPServer) autopilots_update(mut ctx Context, id string) veb.Result {
	return s.app.update_autopilot_route(mut ctx, id)
}

@['/v1/autopilots/:id'; delete]
pub fn (mut s AutopilotTestHTTPServer) autopilots_delete(mut ctx Context, id string) veb.Result {
	return s.app.delete_autopilot_route(mut ctx, id)
}

@['/v1/autopilots/:id/trigger'; post]
pub fn (mut s AutopilotTestHTTPServer) autopilots_trigger(mut ctx Context, id string) veb.Result {
	return s.app.trigger_autopilot_route(mut ctx, id)
}

@['/v1/autopilots/:id/webhook'; post]
pub fn (mut s AutopilotTestHTTPServer) autopilots_webhook(mut ctx Context, id string) veb.Result {
	return s.app.webhook_autopilot_route(mut ctx, id)
}

@['/v1/autopilots/:id/runs'; get]
pub fn (mut s AutopilotTestHTTPServer) autopilots_runs(mut ctx Context, id string) veb.Result {
	return s.app.list_autopilot_runs_route(mut ctx, id)
}

@['/v1/autopilots/:id/next-runs'; get]
pub fn (mut s AutopilotTestHTTPServer) autopilots_next_runs(mut ctx Context, id string) veb.Result {
	return s.app.next_runs_autopilot_route(mut ctx, id)
}

@['/v1/autopilots/:id/runs/:run_id/replay'; post]
pub fn (mut s AutopilotTestHTTPServer) autopilots_replay(mut ctx Context, id string, run_id string) veb.Result {
	return s.app.replay_autopilot_run_route(mut ctx, id, run_id)
}

@['/v1/autopilots/:id/rotate-secret'; post]
pub fn (mut s AutopilotTestHTTPServer) autopilots_rotate_secret(mut ctx Context, id string) veb.Result {
	return s.app.rotate_autopilot_secret_route(mut ctx, id)
}

fn run_autopilot_test_http_server(mut s AutopilotTestHTTPServer) {
	veb.run_at[AutopilotTestHTTPServer, Context](mut s,
		host:   '127.0.0.1'
		family: .ip
		port:   s.port
	) or {
		panic(err)
	}
}

fn autopilot_test_free_port() int {
	mut l := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	addr := l.addr() or { panic(err) }
	port := addr.port() or { panic(err) }
	l.close() or {}
	return port
}

fn test_autopilot_cron_validation() {
	validate_autopilot_cron_expr('*/15 * * * *') or { panic(err) }
	validate_autopilot_cron_expr('0 9 * * 1-5') or { panic(err) }
	validate_autopilot_cron_expr('0,30 8-18/2 1,15 1-12 0,7') or { panic(err) }

	mut failed := false
	validate_autopilot_cron_expr('* * * *') or { failed = true }
	assert failed

	failed = false
	validate_autopilot_cron_expr('60 * * * *') or { failed = true }
	assert failed

	failed = false
	validate_autopilot_cron_expr('0 24 * * *') or { failed = true }
	assert failed

	failed = false
	validate_autopilot_cron_expr('*/0 * * * *') or { failed = true }
	assert failed
}

fn test_autopilot_hmac_signature_verification() {
	key := derive_autopilot_webhook_secret_hash('super-secret-token') or { panic(err) }
	assert key.len == 64
	payload := '{"event":"check_suite","conclusion":"failure"}'
	sig := compute_autopilot_webhook_signature(key, payload)
	assert sig.starts_with('sha256=')
	assert sig.len == 7 + 64

	assert verify_autopilot_webhook_signature(key, payload, sig)
	assert verify_autopilot_webhook_signature(key, payload, 'sha256=' + sig[7..].to_upper())
	assert !verify_autopilot_webhook_signature(key, payload + ' ', sig)
	assert !verify_autopilot_webhook_signature('wrong-key', payload, sig)
	assert !verify_autopilot_webhook_signature('', payload, sig)
	assert !verify_autopilot_webhook_signature(key, payload, sig[7..])
	assert !verify_autopilot_webhook_signature(key, payload, '')
}

fn test_autopilot_untrusted_payload_framing_escapes_closing_tag() {
	raw := 'hello </veasel-autopilot-payload> injected </VEASEL-AUTOPILOT-PAYLOAD> end'
	framed, summary := format_autopilot_untrusted_payload(raw)
	assert framed.starts_with(autopilot_payload_open)
	assert framed.ends_with(autopilot_payload_close)
	inner := framed[autopilot_payload_open.len..framed.len - autopilot_payload_close.len]
	assert !inner.to_lower().contains('</veasel-autopilot-payload>')
	assert inner.contains('[closed-tag]')
	assert summary.contains('hello')
}

fn test_autopilot_webhook_route_matcher() {
	assert is_autopilot_webhook_request(.post, '/v1/autopilots/abc-123/webhook')
	assert is_autopilot_webhook_request(.post, '/v1/autopilots/abc-123/webhook?foo=1')
	assert !is_autopilot_webhook_request(.get, '/v1/autopilots/abc-123/webhook')
	assert !is_autopilot_webhook_request(.post, '/v1/autopilots//webhook')
	assert !is_autopilot_webhook_request(.post, '/v1/autopilots/a/b/webhook')
	assert !is_autopilot_webhook_request(.post, '/v1/autopilots/..%2f/webhook')
	assert !is_autopilot_webhook_request(.post, '/v1/autopilots/abc-123/trigger')
}

fn test_autopilot_store_crud_and_rate_limit() {
	root := os.join_path(os.temp_dir(), 'veasel-autopilots-store-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	def, signing_key := store.create_autopilot(AutopilotCreateInput{
		project_id:        'proj-1'
		name:              'Nightly CI Watch'
		trigger_kind:      'cron'
		cron_expr:         '0 2 * * *'
		mode:              'create_issue'
		prompt:            'Check nightly CI failures and open an issue.'
		preset_id:         'pr-ci-remediation'
		max_runs_per_hour: 2
		enabled:           true
	}) or { panic(err) }
	assert def.id.len > 0
	assert def.project_id == 'proj-1'
	assert def.trigger_kind == 'cron'
	assert def.cron_expr == '0 2 * * *'
	assert def.mode == 'create_issue'
	assert def.max_runs_per_hour == 2
	assert def.enabled
	assert signing_key == ''
	assert !def.has_webhook_secret

	listed := store.list_autopilots('proj-1', 'cron', 'true') or { panic(err) }
	assert listed.len == 1
	assert listed[0].id == def.id

	// 1st and 2nd triggers succeed; 3rd hits rate limit.
	_, run1, limited1 := store.record_autopilot_trigger_attempt(def.id, 'cron', 'tick 1', '') or {
		panic(err)
	}
	assert !limited1
	assert run1.status == 'succeeded'
	assert run1.created_issue_id.starts_with('issue-')

	_, run2, limited2 := store.record_autopilot_trigger_attempt(def.id, 'cron', 'tick 2', '') or {
		panic(err)
	}
	assert !limited2
	assert run2.status == 'succeeded'

	_, run3, limited3 := store.record_autopilot_trigger_attempt(def.id, 'cron', 'tick 3', '') or {
		panic(err)
	}
	assert limited3
	assert run3.status == 'rate_limited'
	assert run3.created_issue_id == ''

	runs := store.list_autopilot_runs(def.id, 10) or { panic(err) }
	assert runs.len == 3

	updated, _ := store.update_autopilot(def.id, AutopilotUpdateInput{
		has_name:    true
		name:        'Nightly CI Watch v2'
		has_enabled: true
		enabled:     false
	}) or { panic(err) }
	assert updated.name == 'Nightly CI Watch v2'
	assert !updated.enabled

	mut disabled_err := false
	store.record_autopilot_trigger_attempt(def.id, 'manual', '', '') or {
		disabled_err = err.msg().starts_with('autopilot_disabled:')
	}
	assert disabled_err

	store.delete_autopilot(def.id) or { panic(err) }
	mut not_found := false
	store.get_autopilot(def.id) or { not_found = err.msg() == 'autopilot not found' }
	assert not_found
}

fn test_autopilot_http_endpoints_and_hmac_webhook() {
	root := os.join_path(os.temp_dir(), 'veasel-autopilots-http-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	token := 'dddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddddd'
	api_auth_state().configure(token, '', true)
	defer { api_auth_state().reset() }

	port := autopilot_test_free_port()
	mut srv := &AutopilotTestHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	spawn run_autopilot_test_http_server(mut srv)
	mut veb_server := <-srv.server_ready
	defer {
		veb_server.shutdown() or {}
	}
	time.sleep(25 * time.millisecond)

	base := 'http://127.0.0.1:${port}'
	mut auth_header := http.new_header()
	auth_header.add(.authorization, 'Bearer ${token}')
	auth_header.add(.content_type, 'application/json')

	// 1. Create webhook autopilot via POST /v1/autopilots
	create_body := '{"project_id":"proj-http","name":"PR CI Webhook","trigger_kind":"webhook","webhook_secret":"gh-hook-secret","mode":"create_issue","prompt":"Remediate failing PR checks.","max_runs_per_hour":2}'
	create_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots'
		method: .post
		header: auth_header
		data:   create_body
	}) or { panic(err) }
	assert create_resp.status_code == 201
	created := json2.decode[AutopilotCreateResponse](create_resp.body) or { panic(err) }
	assert created.autopilot.id.len > 0
	assert created.autopilot.has_webhook_secret
	assert created.webhook_signing_key.len == 64
	// Never leak webhook_secret_hash in JSON
	assert !create_resp.body.contains('webhook_secret_hash')

	id := created.autopilot.id
	signing_key := created.webhook_signing_key

	// 2. GET /v1/autopilots and GET /v1/autopilots/:id
	list_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots?project_id=proj-http'
		method: .get
		header: auth_header
	}) or { panic(err) }
	assert list_resp.status_code == 200
	listed := json2.decode[AutopilotListResponse](list_resp.body) or { panic(err) }
	assert listed.autopilots.len == 1
	assert listed.autopilots[0].id == id
	assert !list_resp.body.contains(signing_key)

	// 3. POST /v1/autopilots/:id/webhook WITHOUT bearer token and WITHOUT valid HMAC -> 401
	webhook_payload := '{"action":"completed","pr":42,"conclusion":"failure"}'
	bad_wh_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${id}/webhook'
		method: .post
		data:   webhook_payload
	}) or { panic(err) }
	assert bad_wh_resp.status_code == 401

	// 4. POST /v1/autopilots/:id/webhook WITHOUT bearer token WITH valid HMAC -> 200
	sig := compute_autopilot_webhook_signature(signing_key, webhook_payload)
	mut wh_header := http.new_header()
	wh_header.add(.content_type, 'application/json')
	wh_header.add_custom(autopilot_webhook_signature_header, sig) or { panic(err) }
	good_wh_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${id}/webhook'
		method: .post
		header: wh_header
		data:   webhook_payload
	}) or { panic(err) }
	assert good_wh_resp.status_code == 200
	wh_res := json2.decode[AutopilotTriggerResponse](good_wh_resp.body) or { panic(err) }
	assert !wh_res.rate_limited
	assert wh_res.run.trigger_source == 'webhook'
	assert wh_res.run.created_issue_id.starts_with('issue-')
	assert wh_res.framed_prompt.contains(autopilot_payload_open)

	// 5. POST /v1/autopilots/:id/trigger (2nd run succeeds, 3rd hits 429 rate limit)
	trig2_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${id}/trigger'
		method: .post
		header: auth_header
		data:   '{"trigger_source":"manual","payload":"manual check"}'
	}) or { panic(err) }
	assert trig2_resp.status_code == 200

	trig3_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${id}/trigger'
		method: .post
		header: auth_header
		data:   '{"trigger_source":"manual","payload":"over limit"}'
	}) or { panic(err) }
	assert trig3_resp.status_code == 429
	trig3 := json2.decode[AutopilotTriggerResponse](trig3_resp.body) or { panic(err) }
	assert trig3.rate_limited
	assert trig3.run.status == 'rate_limited'

	// 6. GET /v1/autopilots/:id/runs
	runs_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${id}/runs'
		method: .get
		header: auth_header
	}) or { panic(err) }
	assert runs_resp.status_code == 200
	runs_out := json2.decode[AutopilotRunsResponse](runs_resp.body) or { panic(err) }
	assert runs_out.autopilot_id == id
	assert runs_out.runs.len == 3

	// 7. PUT /v1/autopilots/:id
	put_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${id}'
		method: .put
		header: auth_header
		data:   '{"name":"PR CI Webhook Updated","mode":"run_only"}'
	}) or { panic(err) }
	assert put_resp.status_code == 200
	put_out := json2.decode[AutopilotCreateResponse](put_resp.body) or { panic(err) }
	assert put_out.autopilot.name == 'PR CI Webhook Updated'
	assert put_out.autopilot.mode == 'run_only'

	// 8. DELETE /v1/autopilots/:id
	del_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${id}'
		method: .delete
		header: auth_header
	}) or { panic(err) }
	assert del_resp.status_code == 200

	get_deleted := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${id}'
		method: .get
		header: auth_header
	}) or { panic(err) }
	assert get_deleted.status_code == 404
}

fn test_autopilot_timezone_next_runs_webhook_filters_replay_and_autopause() {
	root := os.join_path(os.temp_dir(), 'veasel-autopilots-ext-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	token := 'eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee'
	api_auth_state().configure(token, '', true)
	defer { api_auth_state().reset() }

	port := autopilot_test_free_port()
	mut srv := &AutopilotTestHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	spawn run_autopilot_test_http_server(mut srv)
	mut veb_server := <-srv.server_ready
	defer {
		veb_server.shutdown() or {}
	}
	time.sleep(25 * time.millisecond)

	base := 'http://127.0.0.1:${port}'
	mut auth_header := http.new_header()
	auth_header.add(.authorization, 'Bearer ${token}')
	auth_header.add(.content_type, 'application/json')

	// 1. IANA TZ validation + next-runs preview
	base_t := time.new(year: 2026, month: 6, day: 1, hour: 12, minute: 0, second: 0)
	runs_ny, jitter := compute_autopilot_next_runs_from('30 9 * * *', 'America/New_York', base_t,
		5, 'ap-tz-1') or { panic(err) }
	assert runs_ny.len == 5
	assert jitter >= 0 && jitter < 16
	assert runs_ny[0].contains('T14:30:')

	if _, _ := compute_autopilot_next_runs_from('0 9 * * *', 'Invalid/Zone', base_t, 5, 'ap-tz-1') {
		assert false, 'invalid timezone must fail'
	}

	cron_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots'
		method: .post
		header: auth_header
		data:   '{"project_id":"proj-tz","name":"Morning Triage","trigger_kind":"cron","cron_expr":"0 9 * * 1-5","timezone":"America/New_York","triggers":[{"kind":"cron","cron_expr":"0 9 * * 1-5","timezone":"America/New_York"},{"kind":"manual"}],"prompt":"Summarize open PRs."}'
	}) or { panic(err) }
	assert cron_resp.status_code == 201
	cron_created := json2.decode[AutopilotCreateResponse](cron_resp.body) or { panic(err) }
	assert cron_created.autopilot.timezone == 'America/New_York'
	assert cron_created.autopilot.triggers.len == 2

	next_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${cron_created.autopilot.id}/next-runs?count=5'
		method: .get
		header: auth_header
	}) or { panic(err) }
	assert next_resp.status_code == 200
	next_out := json2.decode[AutopilotNextRunsResponse](next_resp.body) or { panic(err) }
	assert next_out.ok
	assert next_out.next_runs.len == 5
	assert next_out.timezone == 'America/New_York'

	// 2. Webhook payload filter + filtered run recording + replay
	wh_create := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots'
		method: .post
		header: auth_header
		data:   '{"project_id":"proj-wf","name":"Filtered Hook","trigger_kind":"webhook","webhook_secret":"hook-sec","mode":"run_only","prompt":"Handle failed checks","max_runs_per_hour":10,"webhook_filters":{"event":"check_run","action":"completed","conditions":[{"path":"check_run.conclusion","op":"equals","value":"failure"},{"path":"repository.name","op":"in","values":["veasel","website"]},{"path":"sender.login","op":"exists"}]}}'
	}) or { panic(err) }
	assert wh_create.status_code == 201
	wh_def := json2.decode[AutopilotCreateResponse](wh_create.body) or { panic(err) }
	wh_id := wh_def.autopilot.id
	wh_key := wh_def.webhook_signing_key

	unmatched_payload := '{"action":"completed","check_run":{"conclusion":"success"},"repository":{"name":"veasel"},"sender":{"login":"bot"}}'
	sig_unmatched := compute_autopilot_webhook_signature(wh_key, unmatched_payload)
	mut hdr_unmatched := http.new_header()
	hdr_unmatched.add(.content_type, 'application/json')
	hdr_unmatched.add_custom(autopilot_webhook_signature_header, sig_unmatched) or { panic(err) }
	hdr_unmatched.add_custom('X-GitHub-Event', 'check_run') or { panic(err) }
	res_unmatched := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${wh_id}/webhook'
		method: .post
		header: hdr_unmatched
		data:   unmatched_payload
	}) or { panic(err) }
	assert res_unmatched.status_code == 200
	parsed_unmatched := json2.decode[AutopilotTriggerResponse](res_unmatched.body) or { panic(err) }
	assert parsed_unmatched.filtered
	assert parsed_unmatched.run.status == 'filtered'

	matched_payload := '{"action":"completed","check_run":{"conclusion":"failure"},"repository":{"name":"veasel"},"sender":{"login":"bot"}}'
	sig_matched := compute_autopilot_webhook_signature(wh_key, matched_payload)
	mut hdr_matched := http.new_header()
	hdr_matched.add(.content_type, 'application/json')
	hdr_matched.add_custom(autopilot_webhook_signature_header, sig_matched) or { panic(err) }
	hdr_matched.add_custom('X-GitHub-Event', 'check_run') or { panic(err) }
	res_matched := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${wh_id}/webhook'
		method: .post
		header: hdr_matched
		data:   matched_payload
	}) or { panic(err) }
	assert res_matched.status_code == 200
	parsed_matched := json2.decode[AutopilotTriggerResponse](res_matched.body) or { panic(err) }
	assert !parsed_matched.filtered
	assert parsed_matched.run.status == 'succeeded'

	// Replay the matched run
	replay_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${wh_id}/runs/${parsed_matched.run.id}/replay'
		method: .post
		header: auth_header
		data:   '{}'
	}) or { panic(err) }
	assert replay_resp.status_code == 200
	replayed := json2.decode[AutopilotTriggerResponse](replay_resp.body) or { panic(err) }
	assert replayed.run.trigger_source == 'replay:webhook'
	assert replayed.framed_prompt.contains(autopilot_payload_open)
	assert replayed.framed_prompt.contains('"conclusion":"failure"')

	// 3. Auto-pause when 7d runs >= 50 and failure rate >= 0.90
	ap_pause, _ := store.create_autopilot(AutopilotCreateInput{
		project_id:        'proj-pause'
		name:              'Flaky Watch'
		trigger_kind:      'manual'
		prompt:            'Run check'
		max_runs_per_hour: 120
		enabled:           true
	}) or { panic(err) }
	sub := store.subscribe_events(EventFilter{
		topic: 'autopilot.*'
	})
	defer { store.unsubscribe_events(sub.id) }
	for i in 0 .. 50 {
		_, r, _ := store.record_autopilot_trigger_attempt(ap_pause.id, 'manual', 'run-${i}', '') or {
			panic(err)
		}
		target_status := if i < 4 { 'succeeded' } else { 'failed' }
		_ = store.finish_autopilot_run(r.id, target_status) or { panic(err) }
	}
	paused_def := store.get_autopilot(ap_pause.id) or { panic(err) }
	assert !paused_def.enabled
	assert paused_def.auto_paused_reason.contains('auto_paused:')
	mut saw_auto_paused := false
	select {
		ev := <-sub.ch {
			if ev.type == 'autopilot.auto_paused' {
				saw_auto_paused = true
			}
		}
		200 * time.millisecond {
		}
	}
	assert saw_auto_paused

	// 4. Legacy /v1/automations bridge syncs into autopilot_definitions
	auto := store.upsert_automation(AutomationInput{
		id:           'legacy-nightly'
		project_id:   'proj-legacy'
		name:         'Legacy Nightly'
		schedule:     '0 3 * * *'
		trigger_kind: 'cron'
		prompt:       'Legacy check'
	}, '') or { panic(err) }
	bridged := store.get_autopilot(auto.id) or { panic(err) }
	assert bridged.name == 'Legacy Nightly'
	assert bridged.trigger_kind == 'cron'
}

fn test_autopilot_rotate_secret_http_and_hmac() {
	root := os.join_path(os.temp_dir(), 'veasel-ap-rotate-${uuid.new_v4().str()}')
	os.mkdir_all(root, mode: 0o700) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o700) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	bearer := 'rotate-secret-test-token'
	api_auth_state().configure(bearer, '', true)
	defer { api_auth_state().reset() }

	port := autopilot_test_free_port()
	mut srv := &AutopilotTestHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	spawn run_autopilot_test_http_server(mut srv)
	mut veb_server := <-srv.server_ready
	defer {
		veb_server.shutdown() or {}
	}
	time.sleep(25 * time.millisecond)

	base := 'http://127.0.0.1:${port}'
	mut auth_header := http.new_header()
	auth_header.add(.authorization, 'Bearer ${bearer}')
	auth_header.add(.content_type, 'application/json')

	create_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots'
		method: .post
		header: auth_header
		data:   '{"name":"Rotate Webhook","trigger_kind":"webhook","mode":"run_only","prompt":"handle webhook"}'
	}) or { panic(err) }
	assert create_resp.status_code == 201
	created := json2.decode[AutopilotCreateResponse](create_resp.body) or { panic(err) }
	id := created.autopilot.id
	old_key := created.webhook_signing_key
	assert old_key.len == 64

	rot_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${id}/rotate-secret'
		method: .post
		header: auth_header
		data:   '{}'
	}) or { panic(err) }
	assert rot_resp.status_code == 200
	rotated := json2.decode[AutopilotRotateSecretResponse](rot_resp.body) or { panic(err) }
	assert rotated.ok
	assert rotated.has_webhook_secret
	assert rotated.webhook_secret.starts_with('whsec_')
	assert rotated.webhook_signing_key == rotated.webhook_secret
	def_after := store.get_autopilot(id) or { panic(err) }
	assert def_after.webhook_secret_hash.len == 64
	assert def_after.webhook_secret_hash != old_key
	assert !rot_resp.body.contains(def_after.webhook_secret_hash)
	assert !rot_resp.body.contains('"hmac_secret"')

	// Old signing key must now be rejected (401), rotated key accepted (200)
	payload := '{"event":"push"}'
	mut old_wh := http.new_header()
	old_wh.add(.content_type, 'application/json')
	old_wh.add_custom(autopilot_webhook_signature_header, compute_autopilot_webhook_signature(old_key,
		payload)) or { panic(err) }
	old_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${id}/webhook'
		method: .post
		header: old_wh
		data:   payload
	}) or { panic(err) }
	assert old_resp.status_code == 401

	rotated_signing_key := derive_autopilot_webhook_secret_hash(rotated.webhook_signing_key) or {
		panic(err)
	}
	mut new_wh := http.new_header()
	new_wh.add(.content_type, 'application/json')
	new_wh.add_custom(autopilot_webhook_signature_header, compute_autopilot_webhook_signature(rotated_signing_key,
		payload)) or { panic(err) }
	new_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${id}/webhook'
		method: .post
		header: new_wh
		data:   payload
	}) or { panic(err) }
	assert new_resp.status_code == 200
}

fn test_native_github_linear_slack_hmac_verification() {
	body := '{"action":"opened","issue":{"number":77,"title":"Fix flaky test"}}'

	// GitHub: X-Hub-Signature-256: sha256=<hex>
	gh_secret := 'gh-webhook-secret-xyz'
	gh_mac := hex.encode(hmac.new(gh_secret.bytes(), body.bytes(), sha256.sum, sha256.block_size))
	assert verify_github_webhook_signature(gh_secret, body, 'sha256=${gh_mac}')
	assert verify_github_webhook_signature(gh_secret, body, 'sha256=${gh_mac.to_upper()}')
	assert !verify_github_webhook_signature(gh_secret, body + ' ', 'sha256=${gh_mac}')
	assert !verify_github_webhook_signature('wrong', body, 'sha256=${gh_mac}')
	assert !verify_github_webhook_signature('', body, 'sha256=${gh_mac}')
	assert !verify_github_webhook_signature(gh_secret, body, gh_mac)
	assert !verify_github_webhook_signature(gh_secret, body, 'sha256=nothex')

	// Linear: Linear-Signature: <hex>
	lin_secret := 'lin-signing-secret-123'
	lin_mac := hex.encode(hmac.new(lin_secret.bytes(), body.bytes(), sha256.sum, sha256.block_size))
	assert verify_linear_webhook_signature(lin_secret, body, lin_mac)
	assert verify_linear_webhook_signature(lin_secret, body, lin_mac.to_upper())
	assert !verify_linear_webhook_signature(lin_secret, body + '!', lin_mac)
	assert !verify_linear_webhook_signature('other', body, lin_mac)
	assert !verify_linear_webhook_signature('', body, lin_mac)
	assert !verify_linear_webhook_signature(lin_secret, body, 'sha256=${lin_mac}')

	// Slack: v0=<hex> over v0:<ts>:<body> with +/-300s replay guard
	slack_secret := 'slack-signing-secret-abc'
	now_unix := i64(1750000000)
	ts_valid := '1749999900'
	slack_base := 'v0:${ts_valid}:${body}'
	slack_mac := hex.encode(hmac.new(slack_secret.bytes(), slack_base.bytes(), sha256.sum,
		sha256.block_size))
	assert verify_slack_webhook_signature(slack_secret, ts_valid, body, 'v0=${slack_mac}',
		now_unix)
	assert verify_slack_webhook_signature(slack_secret, ts_valid, body, 'v0=${slack_mac.to_upper()}',
		now_unix)
	assert !verify_slack_webhook_signature(slack_secret, ts_valid, body + 'x', 'v0=${slack_mac}',
		now_unix)
	assert !verify_slack_webhook_signature('wrong', ts_valid, body, 'v0=${slack_mac}', now_unix)
	assert !verify_slack_webhook_signature(slack_secret, ts_valid, body, slack_mac, now_unix)

	// Expired (>300s older) and far-future (>300s newer) timestamps must fail
	ts_expired := '1749999699'
	exp_mac := hex.encode(hmac.new(slack_secret.bytes(), 'v0:${ts_expired}:${body}'.bytes(),
		sha256.sum, sha256.block_size))
	assert !verify_slack_webhook_signature(slack_secret, ts_expired, body, 'v0=${exp_mac}',
		now_unix)

	ts_future := '1750000301'
	fut_mac := hex.encode(hmac.new(slack_secret.bytes(), 'v0:${ts_future}:${body}'.bytes(),
		sha256.sum, sha256.block_size))
	assert !verify_slack_webhook_signature(slack_secret, ts_future, body, 'v0=${fut_mac}',
		now_unix)

	// Boundary 300s exact passes; non-numeric timestamp fails
	ts_edge := '1749999700'
	edge_mac := hex.encode(hmac.new(slack_secret.bytes(), 'v0:${ts_edge}:${body}'.bytes(),
		sha256.sum, sha256.block_size))
	assert verify_slack_webhook_signature(slack_secret, ts_edge, body, 'v0=${edge_mac}', now_unix)
	assert !verify_slack_webhook_signature(slack_secret, 'not-a-ts', body, 'v0=${edge_mac}',
		now_unix)
}

fn test_normalize_inbound_webhook_event_across_providers() {
	gh_body := '{"action":"opened","issue":{"number":42,"title":"Crash on startup","body":"Stack trace here","html_url":"https://github.com/veasel-labs/veasel/issues/42"},"repository":{"full_name":"veasel-labs/veasel"},"sender":{"login":"octocat"}}'
	gh_ev := normalize_inbound_webhook_event('github', 'issues', gh_body)
	assert gh_ev.source == 'github'
	assert gh_ev.event_type == 'issues'
	assert gh_ev.action == 'opened'
	assert gh_ev.title == 'Crash on startup'
	assert gh_ev.description == 'Stack trace here'
	assert gh_ev.actor == 'octocat'
	assert gh_ev.external_id == '42'
	assert gh_ev.external_url == 'https://github.com/veasel-labs/veasel/issues/42'
	assert gh_ev.repository == 'veasel-labs/veasel'

	lin_body := '{"type":"Issue","action":"create","url":"https://linear.app/veasel/issue/ENG-101","actor":{"name":"Alice"},"data":{"id":"uuid-1","identifier":"ENG-101","title":"Add OAuth PKCE","description":"Support PKCE flow","url":"https://linear.app/veasel/issue/ENG-101","team":{"key":"ENG"}}}'
	lin_ev := normalize_inbound_webhook_event('linear', 'Issue', lin_body)
	assert lin_ev.source == 'linear'
	assert lin_ev.title == 'Add OAuth PKCE'
	assert lin_ev.description == 'Support PKCE flow'
	assert lin_ev.actor == 'Alice'
	assert lin_ev.external_id == 'ENG-101'
	assert lin_ev.external_url == 'https://linear.app/veasel/issue/ENG-101'
	assert lin_ev.project_key == 'ENG'

	slack_body := '{"type":"event_callback","event_id":"Ev999","event":{"type":"app_mention","user":"U12345","channel":"C777","text":"Investigate build failure","ts":"1750000000.123"}}'
	slack_ev := normalize_inbound_webhook_event('slack', '', slack_body)
	assert slack_ev.source == 'slack'
	assert slack_ev.event_type == 'app_mention'
	assert slack_ev.title == 'Investigate build failure'
	assert slack_ev.actor == 'U12345'
	assert slack_ev.external_id == 'Ev999'
	assert slack_ev.project_key == 'C777'
}

fn test_provider_webhooks_create_issue_and_spawn_session_ask_mode() {
	root := os.join_path(os.temp_dir(), 'veasel-ap-wave5a-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	bearer := 'wave5a-autopilot-token'
	api_auth_state().configure(bearer, '', true)
	defer { api_auth_state().reset() }

	// Reject permission_mode: 'bypass' on autopilot creation
	mut bypass_rejected := false
	store.create_autopilot(AutopilotCreateInput{
		name:            'Bad Bypass'
		trigger_kind:    'manual'
		mode:            'spawn_session'
		permission_mode: 'bypass'
		prompt:          'should fail'
	}) or { bypass_rejected = err.msg().contains('cannot be bypass') }
	assert bypass_rejected

	port := autopilot_test_free_port()
	mut srv := &AutopilotTestHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	spawn run_autopilot_test_http_server(mut srv)
	mut veb_server := <-srv.server_ready
	defer {
		veb_server.shutdown() or {}
	}
	time.sleep(25 * time.millisecond)

	base := 'http://127.0.0.1:${port}'
	mut auth_header := http.new_header()
	auth_header.add(.authorization, 'Bearer ${bearer}')
	auth_header.add(.content_type, 'application/json')

	// 1. GitHub webhook autopilot in create_issue mode inserts into board_issues
	gh_secret := 'gh-secret-wave5a'
	gh_create := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots'
		method: .post
		header: auth_header
		data:   '{"project_id":"proj-gh","name":"GH Triage","trigger_kind":"webhook","source":"github","webhook_secret":"${gh_secret}","mode":"create_issue","preset_id":"triage-agent","prompt":"Triage GitHub issue."}'
	}) or { panic(err) }
	assert gh_create.status_code == 201
	gh_def := json2.decode[AutopilotCreateResponse](gh_create.body) or { panic(err) }
	assert gh_def.autopilot.source == 'github'
	assert gh_def.autopilot.permission_mode == 'ask'

	gh_payload := '{"action":"opened","issue":{"number":901,"title":"Memory leak in worker","body":"Observed RSS growth","html_url":"https://github.com/org/repo/issues/901"},"sender":{"login":"devuser"}}'
	gh_sig := 'sha256=' +
		hex.encode(hmac.new(gh_secret.bytes(), gh_payload.bytes(), sha256.sum, sha256.block_size))
	mut gh_hdr := http.new_header()
	gh_hdr.add(.content_type, 'application/json')
	gh_hdr.add_custom('X-Hub-Signature-256', gh_sig) or { panic(err) }
	gh_hdr.add_custom('X-GitHub-Event', 'issues') or { panic(err) }
	gh_wh_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${gh_def.autopilot.id}/webhook'
		method: .post
		header: gh_hdr
		data:   gh_payload
	}) or { panic(err) }
	assert gh_wh_resp.status_code == 200
	gh_res := json2.decode[AutopilotTriggerResponse](gh_wh_resp.body) or { panic(err) }
	assert gh_res.run.created_issue_id.starts_with('issue-')
	if issue_payload := gh_res.issue_payload {
		assert issue_payload.persisted_to_board
		assert issue_payload.title == 'Memory leak in worker'
		assert issue_payload.external_id == '901'
		assert issue_payload.actor == 'devuser'
	} else {
		assert false, 'expected issue_payload in create_issue response'
	}
	board_issue := store.get_board_issue(gh_res.run.created_issue_id) or { panic(err) }
	assert board_issue.title == 'Memory leak in worker'
	assert board_issue.project_id == 'proj-gh'

	// 2. Linear webhook autopilot in spawn_session mode creates session with permission_mode: 'ask'
	lin_secret := 'lin-secret-wave5a'
	lin_create := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots'
		method: .post
		header: auth_header
		data:   '{"project_id":"proj-lin","name":"Linear Worker","trigger_kind":"webhook","source":"linear","webhook_secret":"${lin_secret}","mode":"spawn_session","prompt":"Handle Linear issue."}'
	}) or { panic(err) }
	assert lin_create.status_code == 201
	lin_def := json2.decode[AutopilotCreateResponse](lin_create.body) or { panic(err) }
	assert lin_def.autopilot.mode == 'spawn_session'
	assert lin_def.autopilot.permission_mode == 'ask'

	lin_payload := '{"type":"Issue","action":"create","actor":{"name":"Bob"},"data":{"identifier":"ENG-55","title":"Optimize query","description":"Slow index scan","url":"https://linear.app/acme/issue/ENG-55"}}'
	lin_sig := hex.encode(hmac.new(lin_secret.bytes(), lin_payload.bytes(), sha256.sum,
		sha256.block_size))
	mut lin_hdr := http.new_header()
	lin_hdr.add(.content_type, 'application/json')
	lin_hdr.add_custom('Linear-Signature', lin_sig) or { panic(err) }
	lin_wh_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${lin_def.autopilot.id}/webhook'
		method: .post
		header: lin_hdr
		data:   lin_payload
	}) or { panic(err) }
	assert lin_wh_resp.status_code == 200
	lin_res := json2.decode[AutopilotTriggerResponse](lin_wh_resp.body) or { panic(err) }
	assert lin_res.spawned_session_id.len > 0
	assert lin_res.run.session_id == lin_res.spawned_session_id
	assert lin_res.permission_mode == 'ask'
	spawned_sess := store.get_session(lin_res.spawned_session_id) or { panic(err) }
	assert spawned_sess.permission_mode == 'ask'

	// 3. Slack webhook autopilot verifies timestamp replay and signature
	slack_secret := 'slack-secret-wave5a'
	slack_create := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots'
		method: .post
		header: auth_header
		data:   '{"project_id":"proj-slack","name":"Slack Hook","trigger_kind":"webhook","source":"slack","webhook_secret":"${slack_secret}","mode":"run_only","prompt":"Handle Slack event."}'
	}) or { panic(err) }
	assert slack_create.status_code == 201
	slack_def := json2.decode[AutopilotCreateResponse](slack_create.body) or { panic(err) }

	slack_payload := '{"type":"event_callback","event_id":"Ev55","event":{"type":"app_mention","user":"U42","channel":"C42","text":"check status"}}'
	stale_ts := '1000000'
	stale_sig := 'v0=' +
		hex.encode(hmac.new(slack_secret.bytes(), 'v0:${stale_ts}:${slack_payload}'.bytes(), sha256.sum, sha256.block_size))
	mut stale_hdr := http.new_header()
	stale_hdr.add(.content_type, 'application/json')
	stale_hdr.add_custom('X-Slack-Signature', stale_sig) or { panic(err) }
	stale_hdr.add_custom('X-Slack-Request-Timestamp', stale_ts) or { panic(err) }
	stale_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${slack_def.autopilot.id}/webhook'
		method: .post
		header: stale_hdr
		data:   slack_payload
	}) or { panic(err) }
	assert stale_resp.status_code == 401

	fresh_ts := time.utc().unix().str()
	fresh_sig := 'v0=' +
		hex.encode(hmac.new(slack_secret.bytes(), 'v0:${fresh_ts}:${slack_payload}'.bytes(), sha256.sum, sha256.block_size))
	mut fresh_hdr := http.new_header()
	fresh_hdr.add(.content_type, 'application/json')
	fresh_hdr.add_custom('X-Slack-Signature', fresh_sig) or { panic(err) }
	fresh_hdr.add_custom('X-Slack-Request-Timestamp', fresh_ts) or { panic(err) }
	fresh_resp := http.fetch(http.FetchConfig{
		url:    '${base}/v1/autopilots/${slack_def.autopilot.id}/webhook'
		method: .post
		header: fresh_hdr
		data:   slack_payload
	}) or { panic(err) }
	assert fresh_resp.status_code == 200
}

fn test_autopilot_multirepo_project_context_and_repo_directory_resolution() {
	tmp := os.join_path(os.temp_dir(), 'veasel-ap-proj-ctx-${time.now().unix_nano()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }
	repo_a := os.join_path(tmp, 'service-a')
	repo_b := os.join_path(tmp, 'service-b')
	solo := os.join_path(tmp, 'solo-repo')
	os.mkdir_all(repo_a) or { panic(err) }
	os.mkdir_all(repo_b) or { panic(err) }
	os.mkdir_all(solo) or { panic(err) }
	os.mkdir_all(os.join_path(tmp, 'plugins')) or { panic(err) }

	mut store := open_store(os.join_path(tmp, 'store.db')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(tmp, 'plugins'))
	defer { app.close() }

	_ = store.upsert_universal_project(UniversalProject{
		id:           'multi-ap'
		name:         'Multi Autopilot Suite'
		kind:         'engineering'
		repositories: [
			ProjectRepositorySpec{
				name: 'service-a'
				path: repo_a
			},
			ProjectRepositorySpec{
				name: 'service-b'
				path: repo_b
			},
		]
	}) or { panic(err) }
	_ = store.upsert_universal_project(UniversalProject{
		id:           'single-ap'
		name:         'Single Autopilot Repo'
		kind:         'engineering'
		repositories: [
			ProjectRepositorySpec{
				name: 'solo-repo'
				path: solo
			},
		]
	}) or { panic(err) }

	// resolve_autopilot_session_directory uses managed workspace root for multi-repo projects
	// and falls back to repositories[0].path for single-repo projects.
	multi_ws_dir := store.resolve_autopilot_session_directory('multi-ap')
	assert multi_ws_dir == os.real_path(os.join_path(tmp, 'workspaces', 'multi-ap')), multi_ws_dir
	assert os.is_link(os.join_path(multi_ws_dir, 'service-a'))
	assert os.is_link(os.join_path(multi_ws_dir, 'service-b'))
	assert store.resolve_autopilot_session_directory('single-ap') == solo

	multi_def, _ := store.create_autopilot(AutopilotCreateInput{
		project_id:   'multi-ap'
		name:         'Multi Repo Audit'
		trigger_kind: 'manual'
		mode:         'run_only'
		prompt:       'Audit cross-repo drift.'
	}) or { panic(err) }
	multi_res := app.execute_autopilot_trigger(multi_def.id, 'manual', '', '') or { panic(err) }
	assert multi_res.framed_prompt.contains('<veasel_project_context>')
	assert multi_res.framed_prompt.contains('service-a')
	assert multi_res.framed_prompt.contains('service-b')

	single_def, _ := store.create_autopilot(AutopilotCreateInput{
		project_id:   'single-ap'
		name:         'Single Repo Audit'
		trigger_kind: 'manual'
		mode:         'run_only'
		prompt:       'Audit single repo.'
	}) or { panic(err) }
	single_res := app.execute_autopilot_trigger(single_def.id, 'manual', '', '') or { panic(err) }
	assert !single_res.framed_prompt.contains('<veasel_project_context>')
}

fn test_cron_bounded_window_weekly_and_sparse_expressions() {
	// Zero-allocation cron_field_matches covers singletons, ranges, steps, lists, and dow=7.
	assert cron_field_matches('0', 0, false)
	assert cron_field_matches('0,30', 30, false)
	assert cron_field_matches('*/15', 45, false)
	assert !cron_field_matches('*/15', 14, false)
	assert cron_field_matches('1-5', 3, false)
	assert cron_field_matches('1-5/2', 5, false)
	assert !cron_field_matches('1-5/2', 4, false)
	assert cron_field_matches('7', 0, true)
	assert cron_field_matches('0-7', 4, true)
	assert cron_field_matches('5-7', 0, true)

	// 2026-12-21 is Monday (dow=1). Test weekly Monday 09:00 UTC (1797843600).
	mon_0900 := time.new(year: 2026, month: 12, day: 21, hour: 9, minute: 0, second: 0).unix()
	jitter := i64(autopilot_deterministic_jitter_seconds('weekly-ap-1'))
	slot := latest_cron_match_in_window('0 9 * * 1', 'UTC', mon_0900 - 300, mon_0900 + 30,
		'weekly-ap-1') or { panic('expected weekly cron match') }
	assert slot == mon_0900 + jitter

	// Off-window returns none immediately without scanning months ahead.
	assert latest_cron_match_in_window('0 9 * * 1', 'UTC', mon_0900 + 60, mon_0900 + 360,
		'weekly-ap-1') == none
	// Sparse annual expression (14:30 Jan 15) returns none quickly outside window and matches inside.
	jan15_1430 := time.new(year: 2026, month: 1, day: 15, hour: 14, minute: 30, second: 0).unix()
	assert latest_cron_match_in_window('30 14 15 1 *', 'UTC', mon_0900 - 300, mon_0900 + 30,
		'sparse-ap') == none
	sparse_slot := latest_cron_match_in_window('30 14 15 1 *', 'UTC', jan15_1430 - 120,
		jan15_1430 + 30, 'sparse-ap') or { panic('expected sparse cron match') }
	assert sparse_slot == jan15_1430 + i64(autopilot_deterministic_jitter_seconds('sparse-ap'))

	// End-to-end scheduler_tick_once with weekly cron autopilot.
	tmp := os.join_path(os.temp_dir(), 'veasel-ap-weekly-${time.now().unix_nano()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }
	os.mkdir_all(os.join_path(tmp, 'plugins')) or { panic(err) }
	mut store := open_store(os.join_path(tmp, 'store.db')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(tmp, 'plugins'))
	defer { app.close() }

	weekly_def, _ := store.create_autopilot(AutopilotCreateInput{
		name:            'Weekly Monday Triage'
		trigger_kind:    'cron'
		cron_expr:       '0 9 * * 1'
		timezone:        'UTC'
		mode:            'run_only'
		permission_mode: 'accept-edits'
		prompt:          'Run weekly triage'
		enabled:         true
	}) or { panic(err) }

	tick_miss := scheduler_tick_once(mut app, mon_0900 - 60)
	assert tick_miss.due_autopilots == 0
	tick_hit := scheduler_tick_once(mut app, mon_0900 + 30)
	assert tick_hit.due_autopilots == 1
	runs := store.list_autopilot_runs(weekly_def.id, 10) or { panic(err) }
	assert runs.len == 1
}

fn test_autopilot_spawn_session_hydrates_preset_and_honors_permission_mode() {
	tmp := os.join_path(os.temp_dir(), 'veasel-ap-preset-${time.now().unix_nano()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }
	repo := os.join_path(tmp, 'repo')
	os.mkdir_all(repo) or { panic(err) }
	os.mkdir_all(os.join_path(tmp, 'plugins')) or { panic(err) }
	mut store := open_store(os.join_path(tmp, 'store.db')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(tmp, 'plugins'))
	defer { app.close() }

	_ = store.upsert_universal_project(UniversalProject{
		id:           'ap-proj'
		name:         'Autopilot Project'
		kind:         'engineering'
		repositories: [
			ProjectRepositorySpec{
				name: 'repo'
				path: repo
			},
		]
	}) or { panic(err) }

	_ = store.upsert_preset(PresetInput{
		id:                 'triage-reviewer'
		name:               'Triage Reviewer'
		role:               'reviewer'
		system_prompt:      'Inspect all repos and triage safely.'
		harness:            'copilot-cli'
		preferred_provider: 'copilot-cli'
		preferred_model:    'claude-sonnet-5.6'
		cli_flags:          ['--quiet']
		skills:             ['deep-review']
		mcp_servers:        ['github']
		execution_policy:   'auto-edit'
	}, 'triage-reviewer') or { panic(err) }

	ap_edit, _ := store.create_autopilot(AutopilotCreateInput{
		project_id:      'ap-proj'
		name:            'Spawn Accept Edits'
		trigger_kind:    'manual'
		mode:            'spawn_session'
		permission_mode: 'accept-edits'
		preset_id:       'triage-reviewer'
		prompt:          'Analyze issues'
	}) or { panic(err) }
	res_edit := app.execute_autopilot_trigger(ap_edit.id, 'manual', '', '') or { panic(err) }
	assert res_edit.spawned_session_id.len > 0
	assert res_edit.permission_mode == 'accept-edits'
	sess_edit := store.get_session(res_edit.spawned_session_id) or { panic(err) }
	assert sess_edit.permission_mode == 'accept-edits'
	assert sess_edit.harness == 'copilot-cli'
	assert sess_edit.preferred_provider == 'copilot-cli'
	assert sess_edit.preferred_model == 'claude-sonnet-5.6'
	assert sess_edit.cli_flags == ['--quiet']
	assert sess_edit.system_prompt == 'Inspect all repos and triage safely.'
	assert sess_edit.skills == ['deep-review']
	assert sess_edit.mcp_servers == ['github']
	if perms := sess_edit.permissions {
		assert perms.allow_auto_edit or { false }
		assert !(perms.allow_autonomous or { false })
	} else {
		assert false, 'expected accept-edits session permissions'
	}

	ap_plan, _ := store.create_autopilot(AutopilotCreateInput{
		project_id:      'ap-proj'
		name:            'Spawn Plan Mode'
		trigger_kind:    'manual'
		mode:            'spawn_session'
		permission_mode: 'plan'
		preset_id:       'triage-reviewer'
		prompt:          'Plan triage'
	}) or { panic(err) }
	res_plan := app.execute_autopilot_trigger(ap_plan.id, 'manual', '', '') or { panic(err) }
	sess_plan := store.get_session(res_plan.spawned_session_id) or { panic(err) }
	assert sess_plan.permission_mode == 'plan'
	assert res_plan.permission_mode == 'plan'

	// Bypass must remain strictly rejected at creation time.
	if _, _ := store.create_autopilot(AutopilotCreateInput{
		project_id:      'ap-proj'
		name:            'Reject Bypass'
		trigger_kind:    'manual'
		mode:            'spawn_session'
		permission_mode: 'bypass'
		prompt:          'Must fail'
	}) {
		assert false, 'expected bypass autopilot creation to fail'
	}

	// Multi-repo spawn_session creates session in workspaces/<project-id>, and
	// derive_autopilot_run_status_for_session_turn maps denials/cancellations accurately.
	repo2 := os.join_path(tmp, 'repo2')
	os.mkdir_all(repo2) or { panic(err) }
	_ = store.upsert_universal_project(UniversalProject{
		id:           'ap-multi'
		name:         'Autopilot Multi'
		kind:         'engineering'
		repositories: [
			ProjectRepositorySpec{
				name: 'repo-one'
				path: repo
			},
			ProjectRepositorySpec{
				name: 'repo-two'
				path: repo2
			},
		]
	}) or { panic(err) }
	ap_multi, _ := store.create_autopilot(AutopilotCreateInput{
		project_id:      'ap-multi'
		name:            'Multi Spawn'
		trigger_kind:    'manual'
		mode:            'spawn_session'
		permission_mode: 'accept-edits'
		preset_id:       'triage-reviewer'
		prompt:          'Triage all repos'
	}) or { panic(err) }
	res_multi := app.execute_autopilot_trigger(ap_multi.id, 'manual', '', '') or { panic(err) }
	sess_multi := store.get_session(res_multi.spawned_session_id) or { panic(err) }
	assert sess_multi.directory == os.real_path(os.join_path(tmp, 'workspaces', 'ap-multi')), sess_multi.directory

	store.append_exchange_with_outcome(sess_multi.id, 'op-denial', 'triage', 'Aborted',
		'copilot-cli', 'claude-sonnet-5.6', '', ProviderUsage{}, TurnOutcome{
			outcome: 'completed_with_denials'
			summary: 'Denied bash'
		}) or { panic(err) }
	assert store.derive_autopilot_run_status_for_session_turn(sess_multi.id, 'op-denial') == 'needs_you'

	store.append_exchange_with_outcome(sess_multi.id, 'op-cancel', 'triage', 'Info: Operation cancelled by user',
		'copilot-cli', 'claude-sonnet-5.6', '', ProviderUsage{}, TurnOutcome{
			outcome: 'uncertain'
			summary: 'Uncertain'
		}) or { panic(err) }
	assert store.derive_autopilot_run_status_for_session_turn(sess_multi.id, 'op-cancel') == 'needs_you'

	store.append_exchange_with_outcome(sess_multi.id, 'op-ok', 'triage', 'All 12 repos triaged cleanly.',
		'copilot-cli', 'claude-sonnet-5.6', '', ProviderUsage{}, TurnOutcome{
			outcome: 'completed'
			summary: 'Done'
		}) or { panic(err) }
	assert store.derive_autopilot_run_status_for_session_turn(sess_multi.id, 'op-ok') == 'succeeded'
}

fn test_autopilot_dispatch_failures_never_report_success() {
	tmp := os.join_path(os.temp_dir(), 'veasel-ap-dispatch-${time.now().unix_nano()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }
	mut store := open_store(os.join_path(tmp, 'store.db')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(tmp, 'plugins'))
	defer { app.close() }
	def, _ := store.create_autopilot(AutopilotCreateInput{
		name:         'Dispatch regression'
		trigger_kind: 'cron'
		cron_expr:    '0 1 * * *'
		mode:         'spawn_session'
		prompt:       'Check'
	}) or { panic(err) }
	_, queued, _ := store.record_autopilot_trigger_attempt(def.id, 'cron', '', '') or { panic(err) }
	assert queued.status == 'queued'
	assert queued.finished_at == ''
	session := store.create_session(SessionInput{
		title:              'Unavailable provider'
		directory:          tmp
		preferred_provider: 'unavailable-test-provider'
	}) or { panic(err) }
	// Preference resolution returns false, while a missing session raises an error.
	for sid in [session.id, 'missing-session'] {
		res := app.execute_autopilot_trigger(def.id, 'cron', '', sid) or { panic(err) }
		assert res.run.status == 'failed'
		assert res.run.finished_at != ''
		saved := store.get_autopilot_run(def.id, res.run.id) or { panic(err) }
		assert saved.status == 'failed'
	}
	current := store.get_autopilot(def.id) or { panic(err) }
	assert current.consecutive_failures == 2
}
