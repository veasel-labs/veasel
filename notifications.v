module main

import crypto.sha256
import json2
import net.http
import net.urllib
import sync
import time

const notification_poll_interval = 15 * time.second
const notification_http_timeout = 5 * time.second

pub struct NotificationTarget {
pub:
	id      string
	kind    string // 'webhook' | 'ntfy'
	url     string
	enabled bool = true
}

pub struct NotificationPayload {
pub:
	event        string
	session_id   string @[json: 'session_id']
	operation_id string @[json: 'operation_id']
	teamwork_id  string @[json: 'teamwork_id']
	title        string
	message      string
	priority     string
	created_at   string @[json: 'created_at']
}

type NotificationTransportFn = fn (target NotificationTarget, payload NotificationPayload) !

@[heap]
pub struct NotificationDispatcher {
mut:
	store     &Store
	targets   []NotificationTarget
	cursor    int
	mu        sync.Mutex
	sub       &EventSubscription = unsafe { nil }
	stop_ch   chan bool
	done_ch   chan bool
	started   bool
	stopped   bool
	transport ?NotificationTransportFn
}

fn validate_notification_url(raw_url string) !string {
	trimmed := raw_url.trim_space()
	if trimmed.len == 0 || trimmed.len > 2048 || trimmed.contains('\0') {
		return error('notification URL must be 1 to 2048 characters')
	}
	parsed := urllib.parse(trimmed) or { return error('invalid notification URL') }
	if parsed.scheme !in ['http', 'https'] || parsed.host.len == 0 {
		return error('notification URL must use http:// or https:// with a valid host')
	}
	if user := parsed.user {
		if user.username.len > 0 || user.password_set {
			return error('notification URL must not embed credentials')
		}
	}
	return trimmed
}

fn new_notification_dispatcher(store &Store, targets []NotificationTarget, start_cursor int) &NotificationDispatcher {
	return &NotificationDispatcher{
		store:   unsafe { store }
		targets: targets.clone()
		cursor:  start_cursor
		stop_ch: chan bool{cap: 1}
		done_ch: chan bool{cap: 1}
	}
}

fn (mut d NotificationDispatcher) start() {
	d.mu.lock()
	if d.started || d.stopped {
		d.mu.unlock()
		return
	}
	d.started = true
	mut store := d.store
	d.sub = store.subscribe_events(EventFilter{})
	d.mu.unlock()
	spawn d.run_loop()
}

fn (mut d NotificationDispatcher) stop() {
	d.mu.lock()
	if d.stopped {
		d.mu.unlock()
		return
	}
	d.stopped = true
	was_started := d.started
	sub := d.sub
	d.mu.unlock()
	if !was_started {
		return
	}
	d.stop_ch.try_push(true)
	if sub != unsafe { nil } {
		mut store := d.store
		store.unsubscribe_events(sub.id)
	}
	_ = <-d.done_ch
}

fn (mut d NotificationDispatcher) run_loop() {
	defer {
		d.done_ch.try_push(true)
	}
	d.drain_once()
	for {
		d.mu.lock()
		if d.stopped {
			d.mu.unlock()
			break
		}
		sub := d.sub
		d.mu.unlock()
		if sub == unsafe { nil } {
			break
		}
		mut received := false
		select {
			_ := <-d.stop_ch {
				break
			}
			_ := <-sub.ch {
				received = true
			}
			notification_poll_interval {
			}
		}
		if sub.is_closed() {
			break
		}
		if received {
			mut pending := Event{}
			for sub.ch.try_pop(mut pending) == .success {
			}
			mut s := sub
			_ = s.take_overflow()
		}
		d.drain_once()
	}
}

fn (mut d NotificationDispatcher) drain_once() {
	d.mu.lock()
	if d.stopped {
		d.mu.unlock()
		return
	}
	cursor := d.cursor
	targets := d.targets.clone()
	transport := d.transport
	mut store := d.store
	d.mu.unlock()

	if targets.len == 0 {
		// Advance cursor even if no targets configured so we don't scan stale history later.
		latest := store.latest_event_id()
		d.mu.lock()
		if latest > d.cursor {
			d.cursor = latest
		}
		d.mu.unlock()
		return
	}

	secrets := trace_secret_env_values()
	mut cur := cursor
	for {
		events := store.events_after(cur) or { break }
		if events.len == 0 {
			break
		}
		for ev in events {
			if ev.id <= cur {
				continue
			}
			cur = ev.id
			if payload := build_notification_payload(ev, secrets) {
				dedup_key := notification_dedup_key(payload)
				if store.claim_notification_dispatch(dedup_key, ev.id, payload.session_id,
					if payload.operation_id.len > 0 {
						payload.operation_id
					} else {
						payload.teamwork_id
					}, payload.event) {
					for target in targets {
						if !target.enabled {
							continue
						}
						if custom := transport {
							custom(target, payload) or {
								eprintln('veasel: notification delivery to ${target.kind} failed: ${err.msg()}')
							}
						} else {
							deliver_notification_http(target, payload) or {
								eprintln('veasel: notification delivery to ${target.kind} failed: ${err.msg()}')
							}
						}
					}
				}
			}
		}
		if events.len < max_event_stream_page_size {
			break
		}
	}
	d.mu.lock()
	if cur > d.cursor {
		d.cursor = cur
	}
	d.mu.unlock()
}

fn notification_dedup_key(p NotificationPayload) string {
	ref_id := if p.operation_id.len > 0 { p.operation_id } else { p.teamwork_id }
	return '${p.event}|${p.session_id}|${ref_id}'
}

fn build_notification_payload(ev Event, secrets []string) ?NotificationPayload {
	match ev.type {
		'session.needs_you' {
			kind_label := match ev.data.outcome {
				'workspace_edit' { 'workspace edit approval' }
				'shell_command' { 'shell command approval' }
				'cli_tool_approval' { 'CLI tool approval' }
				'mcp_tool_call' { 'MCP tool call approval' }
				'ci_remediation' { 'CI remediation review' }
				else { 'user input or approval' }
			}
			detail := if ev.data.error.len > 0 {
				': ' + redact_trace_text(ev.data.error, secrets)
			} else {
				''
			}
			return NotificationPayload{
				event:        'session.needs_you'
				session_id:   ev.session_id
				operation_id: ev.data.operation_id
				teamwork_id:  ev.data.teamwork_id
				title:        'Veasel needs your input'
				message:      redact_trace_text('Session ${ev.session_id} requires ${kind_label}${detail}.',
					secrets)
				priority:     'high'
				created_at:   ev.created_at
			}
		}
		'session.failed' {
			err_text := if ev.data.error.len > 0 {
				redact_trace_text(ev.data.error, secrets)
			} else {
				'Session turn failed.'
			}
			return NotificationPayload{
				event:        'session.failed'
				session_id:   ev.session_id
				operation_id: ev.data.operation_id
				teamwork_id:  ev.data.teamwork_id
				title:        'Veasel session failed'
				message:      redact_trace_text('Session ${ev.session_id} failed: ${err_text}',
					secrets)
				priority:     'high'
				created_at:   ev.created_at
			}
		}
		'session.turn_completed' {
			if ev.data.status != 'failed' {
				return none
			}
			err_text := if ev.data.error.len > 0 {
				redact_trace_text(ev.data.error, secrets)
			} else {
				'Session turn failed.'
			}
			return NotificationPayload{
				event:        'session.failed'
				session_id:   ev.session_id
				operation_id: ev.data.operation_id
				teamwork_id:  ev.data.teamwork_id
				title:        'Veasel session failed'
				message:      redact_trace_text('Session ${ev.session_id} failed: ${err_text}',
					secrets)
				priority:     'high'
				created_at:   ev.created_at
			}
		}
		'teamwork.failed' {
			err_text := if ev.data.error.len > 0 {
				redact_trace_text(ev.data.error, secrets)
			} else {
				'Teamwork run failed.'
			}
			return NotificationPayload{
				event:       'teamwork.failed'
				session_id:  ev.session_id
				teamwork_id: ev.data.teamwork_id
				title:       'Veasel teamwork failed'
				message:     redact_trace_text('Teamwork ${ev.data.teamwork_id} failed: ${err_text}',
					secrets)
				priority:    'high'
				created_at:  ev.created_at
			}
		}
		'teamwork.ready_to_merge' {
			return NotificationPayload{
				event:       'teamwork.ready_to_merge'
				session_id:  ev.session_id
				teamwork_id: ev.data.teamwork_id
				title:       'Veasel teamwork ready to merge'
				message:     redact_trace_text('Teamwork ${ev.data.teamwork_id} finished verification and is ready to integrate/merge.',
					secrets)
				priority:    'default'
				created_at:  ev.created_at
			}
		}
		else {
			return none
		}
	}
}

fn deliver_notification_http(target NotificationTarget, payload NotificationPayload) ! {
	mut header := http.new_header()
	mut body := ''
	if target.kind == 'ntfy' {
		header.set_custom('Title', payload.title) or {}
		header.set_custom('Priority', payload.priority) or {}
		header.set_custom('Tags', if payload.event.ends_with('failed') {
			'rotating_light'
		} else if payload.event == 'session.needs_you' {
			'bell'
		} else {
			'white_check_mark'
		}) or {}
		header.set(.content_type, 'text/plain; charset=utf-8')
		body = payload.message
	} else {
		header.set(.content_type, 'application/json')
		body = json2.encode(payload)
	}
	response := http.fetch(
		url:           target.url
		method:        .post
		header:        header
		data:          body
		read_timeout:  notification_http_timeout
		write_timeout: notification_http_timeout
		max_retries:   1
	)!
	if response.status_code < 200 || response.status_code >= 300 {
		return error('HTTP ${response.status_code}')
	}
}

fn (mut store Store) latest_event_id() int {
	store.mu.lock()
	defer { store.mu.unlock() }
	return store.db.q_int('SELECT COALESCE(MAX(id), 0) FROM events') or { 0 }
}

fn (mut store Store) claim_notification_dispatch(dedup_key string, event_id int, session_id string,
	operation_id string, event_type string) bool {
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('INSERT OR IGNORE INTO notification_dispatches (dedup_key, event_id, session_id, operation_id, event_type) VALUES (?, ?, ?, ?, ?)',
		[dedup_key, event_id.str(), session_id, operation_id, event_type]) or { return false }
	return store.db.get_affected_rows_count() == 1
}

fn (mut store Store) upsert_notification_target(kind string, url string) ! {
	if kind !in ['webhook', 'ntfy'] {
		return error('unsupported notification target kind')
	}
	validated := validate_notification_url(url)!
	store.mu.lock()
	defer { store.mu.unlock() }
	existing := store.db.exec_param_many('SELECT id FROM notification_targets WHERE kind = ? AND url = ?',
		[kind, validated])!
	if existing.len > 0 {
		_ = store.db.exec_param('UPDATE notification_targets SET enabled = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
			existing[0].val(0))!
		return
	}
	id := '${kind}:${sha256_hex_prefix(validated)}'
	_ = store.db.exec_param_many('INSERT INTO notification_targets (id, kind, url, enabled) VALUES (?, ?, ?, 1)',
		[id, kind, validated])!
}

fn sha256_hex_prefix(s string) string {
	digest := sha256.sum256(s.bytes()).hex()
	return if digest.len >= 16 { digest[..16] } else { digest }
}
