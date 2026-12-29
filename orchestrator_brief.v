module main

import crypto.sha256
import json2

// Orchestrator Brief & Structured Worker Signals (#1048).
// Provides a cursor-bounded, deterministic snapshot of workspace activity for
// coordinators and autopilots, plus typed worker.message and worker.yield
// signals. A worker.yield signal ALWAYS transitions a teamwork task strictly
// to `verifying` (never directly to `completed` or `done`).

const default_orchestrator_brief_max_events = 50
const max_orchestrator_brief_events = 200
const worker_signal_kind_message = 'worker.message'
const worker_signal_kind_yield = 'worker.yield'
const worker_yield_target_status = 'verifying'
const worker_yield_verification_stage = 'pending_verification'

pub struct OrchestratorSessionSummary {
pub:
	id              string
	title           string
	directory       string
	permission_mode string
	session_kind    string
}

pub struct WorkerSignal {
pub:
	event_id         int @[omitempty]
	kind             string // 'worker.message' | 'worker.yield'
	session_id       string
	team_id          string
	task_id          string
	worker_name      string
	blocking         bool
	summary          string
	findings_json    string @[omitempty]
	exit_error       string @[omitempty]
	resulting_status string @[omitempty]
}

pub struct OrchestratorFailureSummary {
pub:
	event_id   int
	event_type string
	session_id string
	team_id    string @[omitempty]
	task_id    string @[omitempty]
	worker     string @[omitempty]
	error      string
}

pub struct OrchestratorBrief {
pub:
	since_cursor            int
	next_cursor             int
	event_count             int
	truncated               bool
	active_sessions         []OrchestratorSessionSummary
	pending_attention_count int
	recent_signals          []WorkerSignal
	worker_yields           []WorkerSignal
	failures                []OrchestratorFailureSummary
	fingerprint             string
}

pub struct WorkerYieldResult {
pub:
	task_id               string
	previous_status       string
	new_status            string
	verification_required bool
	event_type            string
}

struct OrchestratorBriefFingerprintBody {
	since_cursor            int
	next_cursor             int
	event_count             int
	truncated               bool
	active_sessions         []OrchestratorSessionSummary
	pending_attention_count int
	recent_signals          []WorkerSignal
	worker_yields           []WorkerSignal
	failures                []OrchestratorFailureSummary
}

fn is_failure_event(ev Event) bool {
	if ev.data.error.trim_space().len > 0 && ev.type != worker_signal_kind_yield {
		return true
	}
	lower := ev.type.to_lower()
	return lower.ends_with('.failed') || lower.ends_with('.error') || lower == 'turn.failed'
}

fn worker_signal_from_event(ev Event) WorkerSignal {
	return WorkerSignal{
		event_id:         ev.id
		kind:             ev.type
		session_id:       ev.session_id
		team_id:          ev.data.teamwork_id
		task_id:          ev.data.teamwork_task_id
		worker_name:      ev.data.teamwork_member
		blocking:         ev.data.teamwork_status == 'blocking'
		summary:          ev.data.outcome
		findings_json:    ev.data.delta
		exit_error:       ev.data.error
		resulting_status: if ev.type == worker_signal_kind_yield {
			worker_yield_target_status
		} else {
			ev.data.teamwork_status
		}
	}
}

// build_orchestrator_brief produces a cursor-bounded delta snapshot over
// store.events_after(since_event_id) together with active sessions, pending
// attention count, structured worker signals, worker yields, and failures.
pub fn build_orchestrator_brief(mut store Store, since_event_id int, max_events int) !OrchestratorBrief {
	since := if since_event_id < 0 { 0 } else { since_event_id }
	limit := if max_events <= 0 {
		default_orchestrator_brief_max_events
	} else if max_events > max_orchestrator_brief_events {
		max_orchestrator_brief_events
	} else {
		max_events
	}

	raw_events := store.events_after(since)!
	truncated := raw_events.len > limit
	events := if truncated { raw_events[..limit] } else { raw_events }
	next_cursor := if events.len > 0 { events[events.len - 1].id } else { since }

	sessions := store.list_sessions()!
	mut active_sessions := []OrchestratorSessionSummary{cap: sessions.len}
	for s in sessions {
		active_sessions << OrchestratorSessionSummary{
			id:              s.id
			title:           s.title
			directory:       s.directory
			permission_mode: s.permission_mode
			session_kind:    s.session_kind
		}
	}

	pending_items := store.list_attention_items('', '', 'pending') or { []AttentionItem{} }

	mut recent_signals := []WorkerSignal{}
	mut worker_yields := []WorkerSignal{}
	mut failures := []OrchestratorFailureSummary{}

	for ev in events {
		if ev.type == worker_signal_kind_message {
			recent_signals << worker_signal_from_event(ev)
		} else if ev.type == worker_signal_kind_yield {
			sig := worker_signal_from_event(ev)
			recent_signals << sig
			worker_yields << sig
		}
		if is_failure_event(ev) {
			failures << OrchestratorFailureSummary{
				event_id:   ev.id
				event_type: ev.type
				session_id: ev.session_id
				team_id:    ev.data.teamwork_id
				task_id:    ev.data.teamwork_task_id
				worker:     ev.data.teamwork_member
				error:      if ev.data.error.len > 0 { ev.data.error } else { ev.data.outcome }
			}
		}
	}

	body := OrchestratorBriefFingerprintBody{
		since_cursor:            since
		next_cursor:             next_cursor
		event_count:             events.len
		truncated:               truncated
		active_sessions:         active_sessions
		pending_attention_count: pending_items.len
		recent_signals:          recent_signals
		worker_yields:           worker_yields
		failures:                failures
	}
	fingerprint := sha256.hexhash(json2.encode(body))

	return OrchestratorBrief{
		since_cursor:            since
		next_cursor:             next_cursor
		event_count:             events.len
		truncated:               truncated
		active_sessions:         active_sessions
		pending_attention_count: pending_items.len
		recent_signals:          recent_signals
		worker_yields:           worker_yields
		failures:                failures
		fingerprint:             fingerprint
	}
}

// record_worker_message persists a structured worker.message signal (blocking
// or informational) without changing task completion status.
pub fn record_worker_message(mut store Store, signal WorkerSignal) !WorkerSignal {
	session_id := signal.session_id.trim_space()
	team_id := signal.team_id.trim_space()
	task_id := signal.task_id.trim_space()
	worker_name := signal.worker_name.trim_space()
	if session_id.len == 0 || team_id.len == 0 || worker_name.len == 0 {
		return error('worker.message requires session_id, team_id, and worker_name')
	}
	summary := truncate_utf8_bytes(signal.summary.trim_space(), 4096)
	findings := truncate_utf8_bytes(signal.findings_json.trim_space(), 8192)
	msg_status := if signal.blocking { 'blocking' } else { 'info' }

	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	insert_teamwork_event_unlocked(mut store.db, session_id, worker_signal_kind_message,
		EventData{
			teamwork_id:      team_id
			teamwork_task_id: task_id
			teamwork_member:  worker_name
			teamwork_status:  msg_status
			outcome:          summary
			delta:            findings
		})!
	id_rows := store.db.exec('SELECT last_insert_rowid()')!
	event_id := if id_rows.len == 1 { id_rows[0].val(0).int() } else { 0 }
	store.db.commit()!
	store.notify_events_published()

	return WorkerSignal{
		event_id:         event_id
		kind:             worker_signal_kind_message
		session_id:       session_id
		team_id:          team_id
		task_id:          task_id
		worker_name:      worker_name
		blocking:         signal.blocking
		summary:          summary
		findings_json:    findings
		resulting_status: msg_status
	}
}

// record_worker_yield records a worker.yield signal and transitions the target
// teamwork task strictly to `verifying` (verification_stage = pending_verification).
// CRITICAL INVARIANT: A worker.yield can NEVER mark a task `completed` or `done`;
// independent verification must always run before completion.
pub fn record_worker_yield(mut store Store, signal WorkerSignal) !WorkerYieldResult {
	session_id := signal.session_id.trim_space()
	team_id := signal.team_id.trim_space()
	task_id := signal.task_id.trim_space()
	worker_name := signal.worker_name.trim_space()
	if session_id.len == 0 || team_id.len == 0 || task_id.len == 0 || worker_name.len == 0 {
		return error('worker.yield requires session_id, team_id, task_id, and worker_name')
	}
	summary := truncate_utf8_bytes(signal.summary.trim_space(), 4096)
	findings := truncate_utf8_bytes(signal.findings_json.trim_space(), 8192)
	exit_err := truncate_utf8_bytes(signal.exit_error.trim_space(), 1024)

	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }

	task_rows := store.db.exec_param_many('SELECT status FROM teamwork_tasks WHERE id = ? AND team_id = ?',
		[task_id, team_id])!
	if task_rows.len != 1 {
		return error('teamwork task not found')
	}
	prev_status := task_rows[0].val(0)
	if prev_status in ['completed', 'cancelled', 'skipped'] {
		return error('cannot yield teamwork task in terminal status ${prev_status}')
	}

	// Strictly enforce verifying; never allow worker.yield to skip verification.
	note := if summary.len > 0 { summary } else { 'worker yielded deliverable for verification' }
	_ = store.db.exec_param_many('UPDATE teamwork_tasks SET status = ?, verification_stage = ?, note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND team_id = ?',
		[worker_yield_target_status, worker_yield_verification_stage, note, task_id, team_id])!

	insert_teamwork_event_unlocked(mut store.db, session_id, worker_signal_kind_yield, EventData{
		teamwork_id:      team_id
		teamwork_task_id: task_id
		teamwork_member:  worker_name
		teamwork_status:  worker_yield_target_status
		teamwork_stage:   worker_yield_verification_stage
		outcome:          note
		delta:            findings
		error:            exit_err
	})!

	store.db.commit()!
	store.notify_events_published()

	return WorkerYieldResult{
		task_id:               task_id
		previous_status:       prev_status
		new_status:            worker_yield_target_status
		verification_required: true
		event_type:            worker_signal_kind_yield
	}
}
