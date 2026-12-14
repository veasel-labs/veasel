module main

import json2
import net
import os
import sync
import time
import uuid
import veb

struct NotificationCapture {
mut:
	mu      sync.Mutex
	records []CapturedDelivery
}

struct CapturedDelivery {
	kind    string
	payload NotificationPayload
}

struct WebhookHTTPTestApp {
	ready   chan &veb.Server
	capture &NotificationCapture
}

struct WebhookHTTPTestCtx {
	veb.Context
}

pub fn (mut app WebhookHTTPTestApp) init_server(server &veb.Server) {
	app.ready <- server
}

@['/webhook'; post]
pub fn (app &WebhookHTTPTestApp) handle_webhook(mut ctx WebhookHTTPTestCtx) veb.Result {
	payload := json2.decode[NotificationPayload](ctx.req.data) or { NotificationPayload{} }
	mut cap := app.capture
	cap.mu.lock()
	cap.records << CapturedDelivery{
		kind:    'webhook'
		payload: payload
	}
	cap.mu.unlock()
	return ctx.text('ok')
}

@['/ntfy'; post]
pub fn (app &WebhookHTTPTestApp) handle_ntfy(mut ctx WebhookHTTPTestCtx) veb.Result {
	title := ctx.req.header.get_custom('Title', exact: false) or { '' }
	priority := ctx.req.header.get_custom('Priority', exact: false) or { '' }
	mut cap := app.capture
	cap.mu.lock()
	cap.records << CapturedDelivery{
		kind:    'ntfy'
		payload: NotificationPayload{
			title:    title
			priority: priority
			message:  ctx.req.data
		}
	}
	cap.mu.unlock()
	return ctx.text('ok')
}

fn notifications_test_free_port() int {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or {}
	return port
}

fn test_notification_single_fire_dedup_and_secret_redaction() {
	prior_secret := os.getenv_opt('VEASEL_NOTIFY_TEST_SECRET')
	os.setenv('VEASEL_NOTIFY_TEST_SECRET', 'super-secret-env-value-9999', true)
	defer {
		if v := prior_secret {
			os.setenv('VEASEL_NOTIFY_TEST_SECRET', v, true)
		} else {
			os.unsetenv('VEASEL_NOTIFY_TEST_SECRET')
		}
	}

	root := os.join_path(os.temp_dir(), 'veasel-notify-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	session := store.create_session(SessionInput{
		title:     'Notify Session'
		directory: root
	}) or { panic(err) }

	mut cap := &NotificationCapture{}
	mut dispatcher := new_notification_dispatcher(store, [
		NotificationTarget{ id: 'wh1', kind: 'webhook', url: 'http://127.0.0.1:9/webhook' },
		NotificationTarget{ id: 'nt1', kind: 'ntfy', url: 'http://127.0.0.1:9/ntfy' },
	], 0)
	dispatcher.transport = fn [mut cap] (target NotificationTarget, payload NotificationPayload) ! {
		cap.mu.lock()
		cap.records << CapturedDelivery{
			kind:    target.kind
			payload: payload
		}
		cap.mu.unlock()
	}

	// 1. Pending workspace edit -> fires session.needs_you once across targets.
	os.write_file(os.join_path(root, 'a.txt'), 'v1\n') or { panic(err) }
	draft := prepare_workspace_edit(root, 'a.txt', 'v2\n') or { panic(err) }
	_ = store.create_workspace_edit(session.id, draft) or { panic(err) }
	dispatcher.drain_once()
	dispatcher.drain_once() // idempotent repeat drain must not re-fire
	cap.mu.lock()
	assert cap.records.len == 2
	assert cap.records[0].payload.event == 'session.needs_you'
	cap.mu.unlock()

	// 2. Failed turn with secret material -> emits session.failed + session.turn_completed(failed),
	//    must fire ONLY ONCE per target and redact all secret strings.
	op_id := uuid.new_v4().str()
	_ = store.create_session_operation(session.id, op_id) or { panic(err) }
	leaky_err := 'auth failed token=super-secret-env-value-9999 key=sk-ant-1234567890abcdef token2=ghp_1234567890abcdef'
	store.record_session_turn_completion(session.id, op_id, 'failed', leaky_err, 'hi',
		'failed') or { panic(err) }
	dispatcher.drain_once()

	// Also test duplicate event injection with same (session_id, op_id, session.failed)
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'session.failed',
		session.id,
		json2.encode(EventData{
			operation_id: op_id
			status:       'failed'
			error:        leaky_err
		}),
	]) or { panic(err) }
	dispatcher.drain_once()

	cap.mu.lock()
	failed_records := cap.records.filter(it.payload.event == 'session.failed')
	assert failed_records.len == 2 // 1 webhook + 1 ntfy, never duplicated!
	for rec in failed_records {
		assert !rec.payload.message.contains('super-secret-env-value-9999')
		assert !rec.payload.message.contains('sk-ant-1234567890abcdef')
		assert !rec.payload.message.contains('ghp_1234567890abcdef')
		assert rec.payload.message.contains('[REDACTED]')
	}
	cap.mu.unlock()

	// 3. Teamwork completion -> teamwork.ready_to_merge fires once.
	snap, created := store.create_teamwork_run(session.id, 'req-notify-1', 'Ship feature',
		true, 'ask', '', '') or { panic(err) }
	assert created
	store.finish_teamwork_run(snap.run.id, session.id, 'completed', 'Completed', 'All good',
		'') or { panic(err) }
	dispatcher.drain_once()
	cap.mu.lock()
	ready_records := cap.records.filter(it.payload.event == 'teamwork.ready_to_merge')
	assert ready_records.len == 2
	cap.mu.unlock()

	// 4. Teamwork failure -> teamwork.failed fires once.
	snap2, created2 := store.create_teamwork_run(session.id, 'req-notify-2', 'Failing run',
		true, 'ask', '', '') or { panic(err) }
	assert created2
	store.finish_teamwork_run(snap2.run.id, session.id, 'failed', 'Failed', '',
		'Bearer ghp_abcdef1234567890') or { panic(err) }
	dispatcher.drain_once()
	cap.mu.lock()
	tw_failed := cap.records.filter(it.payload.event == 'teamwork.failed')
	assert tw_failed.len == 2
	assert !tw_failed[0].payload.message.contains('ghp_abcdef1234567890')
	cap.mu.unlock()
}

fn test_notification_dispatcher_eventbus_wakeup_http_delivery() {
	root := os.join_path(os.temp_dir(), 'veasel-notify-http-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut cap := &NotificationCapture{}
	port := notifications_test_free_port()
	mut receiver := &WebhookHTTPTestApp{
		ready:   chan &veb.Server{cap: 1}
		capture: cap
	}
	recv_thread := spawn fn (mut a WebhookHTTPTestApp, p int) {
		veb.run_at[WebhookHTTPTestApp, WebhookHTTPTestCtx](mut a,
			host:   '127.0.0.1'
			family: .ip
			port:   p
		) or { panic(err) }
	}(mut receiver, port)
	server := <-receiver.ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		recv_thread.wait()
	}

	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	session := store.create_session(SessionInput{
		title:     'HTTP Notify'
		directory: root
	}) or { panic(err) }

	mut dispatcher := new_notification_dispatcher(store, [
		NotificationTarget{
			id:      'wh'
			kind:    'webhook'
			url:     'http://127.0.0.1:${port}/webhook'
			enabled: true
		},
		NotificationTarget{
			id:      'nt'
			kind:    'ntfy'
			url:     'http://127.0.0.1:${port}/ntfy'
			enabled: true
		},
	], store.latest_event_id())
	dispatcher.start()
	defer { dispatcher.stop() }

	_ = store.create_cli_tool_approval(session.id, 'cli-req-1', 'Bash', '{"cmd":"pwd"}') or {
		panic(err)
	}

	mut delivered := false
	for _ in 0 .. 100 {
		cap.mu.lock()
		count := cap.records.len
		cap.mu.unlock()
		if count >= 2 {
			delivered = true
			break
		}
		time.sleep(25 * time.millisecond)
	}
	assert delivered
	cap.mu.lock()
	assert cap.records.any(it.kind == 'webhook' && it.payload.event == 'session.needs_you')
	assert cap.records.any(it.kind == 'ntfy' && it.payload.priority == 'high')
	cap.mu.unlock()
}
