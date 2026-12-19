module main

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
