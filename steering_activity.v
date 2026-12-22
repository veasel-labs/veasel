module main

import db.sqlite
import json2
import strconv
import strings
import uuid
import veb

const max_steering_directive_bytes = 16 * 1024
const max_activity_replay_page_size = 200
const default_activity_replay_page_size = 100
const max_activity_title_bytes = 256
const max_activity_summary_bytes = 1024
const max_activity_detail_bytes = 8192

const valid_steering_priorities = ['normal', 'high', 'urgent']
const valid_steering_statuses = ['queued', 'injected_mid_turn', 'delivered_next_turn', 'cancelled']
const valid_activity_event_kinds = ['tool', 'diff', 'shell', 'steer', 'approval', 'usage', 'error']

pub struct SteeringDirective {
pub:
	id               string
	session_id       string
	operation_id     string @[omitempty]
	project_id       string @[omitempty]
	person_id        string @[omitempty]
	issue_id         string @[omitempty]
	author           string
	priority         string
	directive        string
	status           string
	delivery_channel string
	created_at       string
	applied_at       string @[omitempty]
}

pub struct EnqueueSteeringInput {
pub:
	directive    string
	message      string
	author       string
	priority     string
	operation_id string
	project_id   string
	issue_id     string
}

pub struct SteeringQueueResponse {
pub:
	ok                     bool
	session_id             string
	supports_mid_run_steer bool
	directive              ?SteeringDirective  @[omitempty]
	directives             []SteeringDirective @[omitempty]
	pending_count          int
}

pub struct ActivityReplayInput {
pub:
	project_id    string
	session_id    string
	operation_id  string
	person_id     string
	issue_id      string
	event_kind    string
	title         string
	summary       string
	detail        string
	input_tokens  i64
	output_tokens i64
	cost_usd      f64
}

pub struct ActivityReplayEntry {
pub:
	id            int
	project_id    string @[omitempty]
	session_id    string @[omitempty]
	operation_id  string @[omitempty]
	person_id     string @[omitempty]
	issue_id      string @[omitempty]
	event_kind    string
	title         string
	summary       string
	detail        string @[omitempty]
	input_tokens  i64    @[omitempty]
	output_tokens i64    @[omitempty]
	cost_usd      f64    @[omitempty]
	created_at    string
}

pub struct ActivityReplayQuery {
pub:
	project_id string
	session_id string
	person_id  string
	issue_id   string
	event_kind string
	after_id   int
	before_id  int
	limit      int = default_activity_replay_page_size
}

pub struct ActivityReplayPage {
pub:
	ok            bool
	project_id    string @[omitempty]
	session_id    string @[omitempty]
	items         []ActivityReplayEntry
	next_before   int @[omitempty]
	has_more      bool
	total_in_page int
}

fn migrate_steering_and_activity(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS session_steering_queue (
		id TEXT PRIMARY KEY NOT NULL,
		session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
		operation_id TEXT NOT NULL DEFAULT '',
		project_id TEXT NOT NULL DEFAULT '',
		person_id TEXT NOT NULL DEFAULT '',
		issue_id TEXT NOT NULL DEFAULT '',
		author TEXT NOT NULL DEFAULT 'operator',
		priority TEXT NOT NULL DEFAULT 'high' CHECK (priority IN ('normal', 'high', 'urgent')),
		directive TEXT NOT NULL,
		status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'injected_mid_turn', 'delivered_next_turn', 'cancelled')),
		delivery_channel TEXT NOT NULL DEFAULT 'v_native',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		applied_at TEXT NOT NULL DEFAULT ''
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS session_steering_queue_session_status_idx ON session_steering_queue (session_id, status, created_at)')!
	db.exec("CREATE TABLE IF NOT EXISTS activity_replay_log (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		project_id TEXT NOT NULL DEFAULT '',
		session_id TEXT NOT NULL DEFAULT '',
		operation_id TEXT NOT NULL DEFAULT '',
		person_id TEXT NOT NULL DEFAULT '',
		issue_id TEXT NOT NULL DEFAULT '',
		event_kind TEXT NOT NULL CHECK (event_kind IN ('tool', 'diff', 'shell', 'steer', 'approval', 'usage', 'error')),
		title TEXT NOT NULL DEFAULT '',
		summary TEXT NOT NULL DEFAULT '',
		detail_json TEXT NOT NULL DEFAULT '',
		input_tokens INTEGER NOT NULL DEFAULT 0,
		output_tokens INTEGER NOT NULL DEFAULT 0,
		cost_usd REAL NOT NULL DEFAULT 0,
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS activity_replay_log_project_idx ON activity_replay_log (project_id, id)')!
	db.exec('CREATE INDEX IF NOT EXISTS activity_replay_log_session_idx ON activity_replay_log (session_id, id)')!
	db.exec('CREATE INDEX IF NOT EXISTS activity_replay_log_kind_idx ON activity_replay_log (event_kind, id)')!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (67)')!
	db.commit()!
}

fn provider_supports_mid_run_steer(provider_id string) bool {
	trimmed := provider_id.trim_space().to_lower()
	if trimmed.len == 0 || trimmed == 'veasel' || trimmed == 'v_native' {
		return true
	}
	for spec in provider_cli_registry() {
		if spec.id.to_lower() == trimmed {
			return spec.supports_mid_run_steer
		}
	}
	// Direct HTTP model providers (anthropic, openai, gemini, etc.) run on the
	// V-native turn loop, which always supports mid-run tool-boundary steering.
	return true
}

fn session_steering_delivery_channel(session Session) (string, bool) {
	harness := session.harness.trim_space().to_lower()
	provider := session.preferred_provider.trim_space().to_lower()
	candidate := if harness.len > 0 && harness != 'veasel' { harness } else { provider }
	if candidate.len == 0 || candidate == 'veasel' {
		return 'v_native', true
	}
	for spec in provider_cli_registry() {
		if spec.id.to_lower() == candidate {
			if spec.supports_mid_run_steer {
				return 'cli_native', true
			}
			return 'next_turn_fallback', false
		}
	}
	return 'v_native', true
}

fn truncate_activity_text(raw string, max_bytes int) string {
	if raw.len <= max_bytes {
		return raw
	}
	if max_bytes <= 3 {
		return raw[..max_bytes]
	}
	return raw[..max_bytes - 3] + '...'
}

fn redact_activity_text(raw string, secrets []string, max_bytes int) string {
	if raw.len == 0 {
		return ''
	}
	redacted := redact_trace_text(raw, secrets)
	return truncate_activity_text(redacted, max_bytes)
}

fn steering_directive_from_row(row sqlite.Row) SteeringDirective {
	return SteeringDirective{
		id:               row.val(0)
		session_id:       row.val(1)
		operation_id:     row.val(2)
		project_id:       row.val(3)
		person_id:        row.val(4)
		issue_id:         row.val(5)
		author:           row.val(6)
		priority:         row.val(7)
		directive:        row.val(8)
		status:           row.val(9)
		delivery_channel: row.val(10)
		created_at:       row.val(11)
		applied_at:       row.val(12)
	}
}

fn activity_entry_from_row(row sqlite.Row, secrets []string) ActivityReplayEntry {
	return ActivityReplayEntry{
		id:            row.val(0).int()
		project_id:    row.val(1)
		session_id:    row.val(2)
		operation_id:  row.val(3)
		person_id:     row.val(4)
		issue_id:      row.val(5)
		event_kind:    row.val(6)
		title:         redact_activity_text(row.val(7), secrets, max_activity_title_bytes)
		summary:       redact_activity_text(row.val(8), secrets, max_activity_summary_bytes)
		detail:        redact_activity_text(row.val(9), secrets, max_activity_detail_bytes)
		input_tokens:  row.val(10).i64()
		output_tokens: row.val(11).i64()
		cost_usd:      row.val(12).f64()
		created_at:    row.val(13)
	}
}

fn (mut store Store) resolve_project_id_for_directory_unlocked(directory string) string {
	trimmed := directory.trim_space()
	if trimmed.len == 0 {
		return ''
	}
	rows := store.db.exec_param('SELECT id FROM projects WHERE target = ? ORDER BY updated_at DESC LIMIT 1',
		trimmed) or { return '' }
	if rows.len > 0 {
		return rows[0].val(0)
	}
	return ''
}

fn (mut store Store) get_session_unlocked(session_id string) !Session {
	rows := store.db.exec_param('SELECT ${session_columns} FROM sessions WHERE id = ?',
		session_id)!
	if rows.len == 0 {
		return error('session not found')
	}
	return session_from_row(rows[0])
}

fn (mut store Store) insert_activity_entry_unlocked(input ActivityReplayInput, secrets []string) !ActivityReplayEntry {
	kind := input.event_kind.trim_space().to_lower()
	if kind !in valid_activity_event_kinds {
		return error('invalid activity event_kind: ${input.event_kind}')
	}
	safe_title := redact_activity_text(input.title.trim_space(), secrets, max_activity_title_bytes)
	safe_summary := redact_activity_text(input.summary.trim_space(), secrets, max_activity_summary_bytes)
	safe_detail := redact_activity_text(input.detail, secrets, max_activity_detail_bytes)
	_ = store.db.exec_param_many('INSERT INTO activity_replay_log (project_id, session_id, operation_id, person_id, issue_id, event_kind, title, summary, detail_json, input_tokens, output_tokens, cost_usd) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[
			input.project_id.trim_space(),
			input.session_id.trim_space(),
			input.operation_id.trim_space(),
			input.person_id.trim_space(),
			input.issue_id.trim_space(),
			kind,
			safe_title,
			safe_summary,
			safe_detail,
			input.input_tokens.str(),
			input.output_tokens.str(),
			input.cost_usd.str(),
		])!
	rows := store.db.exec('SELECT id, project_id, session_id, operation_id, person_id, issue_id, event_kind, title, summary, detail_json, input_tokens, output_tokens, cost_usd, created_at FROM activity_replay_log WHERE id = last_insert_rowid()')!
	if rows.len == 0 {
		return error('unable to read inserted activity replay entry')
	}
	return activity_entry_from_row(rows[0], secrets)
}

pub fn (mut store Store) record_activity_entry(input ActivityReplayInput) !ActivityReplayEntry {
	secrets := trace_secret_env_values()
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	mut resolved_project_id := input.project_id.trim_space()
	mut resolved_person_id := input.person_id.trim_space()
	if input.session_id.trim_space().len > 0
		&& (resolved_project_id.len == 0 || resolved_person_id.len == 0) {
		if sess := store.get_session_unlocked(input.session_id.trim_space()) {
			if resolved_project_id.len == 0 {
				resolved_project_id = store.resolve_project_id_for_directory_unlocked(sess.directory)
			}
			if resolved_person_id.len == 0 {
				resolved_person_id = sess.person_id
			}
		}
	}
	resolved := ActivityReplayInput{
		project_id:    resolved_project_id
		session_id:    input.session_id
		operation_id:  input.operation_id
		person_id:     resolved_person_id
		issue_id:      input.issue_id
		event_kind:    input.event_kind
		title:         input.title
		summary:       input.summary
		detail:        input.detail
		input_tokens:  input.input_tokens
		output_tokens: input.output_tokens
		cost_usd:      input.cost_usd
	}
	return store.insert_activity_entry_unlocked(resolved, secrets)
}

pub fn (mut store Store) enqueue_session_steering(session_id string, input EnqueueSteeringInput) !SteeringDirective {
	raw_directive := if input.directive.trim_space().len > 0 {
		input.directive.trim_space()
	} else {
		input.message.trim_space()
	}
	if raw_directive.len == 0 {
		return error('directive is required')
	}
	if raw_directive.len > max_steering_directive_bytes {
		return error('directive exceeds maximum size of ${max_steering_directive_bytes} bytes')
	}
	priority := if input.priority.trim_space().len == 0 {
		'high'
	} else {
		input.priority.trim_space().to_lower()
	}
	if priority !in valid_steering_priorities {
		return error('priority must be one of normal, high, urgent')
	}
	author := if input.author.trim_space().len == 0 {
		'operator'
	} else {
		truncate_activity_text(input.author.trim_space(), 64)
	}
	secrets := trace_secret_env_values()
	redacted_preview := redact_activity_text(raw_directive, secrets, max_activity_summary_bytes)
	directive_id := uuid.new_v4().str()

	store.mu.lock()
	mut committed := false
	defer {
		if !committed {
			store.db.rollback() or {}
		}
		store.mu.unlock()
	}

	session := store.get_session_unlocked(session_id)!
	project_id := if input.project_id.trim_space().len > 0 {
		input.project_id.trim_space()
	} else {
		store.resolve_project_id_for_directory_unlocked(session.directory)
	}
	delivery_channel, _ := session_steering_delivery_channel(session)

	store.db.begin()!
	_ = store.db.exec_param_many("INSERT INTO session_steering_queue (id, session_id, operation_id, project_id, person_id, issue_id, author, priority, directive, status, delivery_channel) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)",
		[
			directive_id,
			session_id,
			input.operation_id.trim_space(),
			project_id,
			session.person_id,
			input.issue_id.trim_space(),
			author,
			priority,
			raw_directive,
			delivery_channel,
		])!
	activity := store.insert_activity_entry_unlocked(ActivityReplayInput{
		project_id:   project_id
		session_id:   session_id
		operation_id: input.operation_id.trim_space()
		person_id:    session.person_id
		issue_id:     input.issue_id.trim_space()
		event_kind:   'steer'
		title:        'Steering directive queued (${priority})'
		summary:      redacted_preview
		detail:       json2.encode({
			'steering_id':      directive_id
			'status':           'queued'
			'priority':         priority
			'author':           author
			'delivery_channel': delivery_channel
		})
	}, secrets)!
	event_data := json2.encode(EventData{
		operation_id:     input.operation_id.trim_space()
		project_id:       project_id
		person_id:        session.person_id
		steering_id:      directive_id
		steering_channel: delivery_channel
		activity_id:      activity.id
		status:           'queued'
		delta:            redacted_preview
	})
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)',
		['session.steering_queued', session_id, event_data])!
	rows := store.db.exec_param('SELECT id, session_id, operation_id, project_id, person_id, issue_id, author, priority, directive, status, delivery_channel, created_at, applied_at FROM session_steering_queue WHERE id = ?',
		directive_id)!
	store.db.commit()!
	committed = true
	store.notify_events_published()
	if rows.len == 0 {
		return error('unable to read queued steering directive')
	}
	return steering_directive_from_row(rows[0])
}

pub fn (mut store Store) list_session_steering(session_id string, status_filter string) ![]SteeringDirective {
	clean_status := status_filter.trim_space().to_lower()
	if clean_status.len > 0 && clean_status !in valid_steering_statuses {
		return error('invalid steering status filter')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	_ = store.get_session_unlocked(session_id)!
	rows := if clean_status.len > 0 {
		store.db.exec_param2('SELECT id, session_id, operation_id, project_id, person_id, issue_id, author, priority, directive, status, delivery_channel, created_at, applied_at FROM session_steering_queue WHERE session_id = ? AND status = ? ORDER BY rowid ASC',
			session_id, clean_status)!
	} else {
		store.db.exec_param('SELECT id, session_id, operation_id, project_id, person_id, issue_id, author, priority, directive, status, delivery_channel, created_at, applied_at FROM session_steering_queue WHERE session_id = ? ORDER BY rowid ASC',
			session_id)!
	}
	mut items := []SteeringDirective{cap: rows.len}
	for row in rows {
		items << steering_directive_from_row(row)
	}
	return items
}

pub fn (mut store Store) drain_pending_session_steering(session_id string, operation_id string, mid_turn bool) ![]SteeringDirective {
	target_status := if mid_turn { 'injected_mid_turn' } else { 'delivered_next_turn' }
	secrets := trace_secret_env_values()

	store.mu.lock()
	mut committed := false
	defer {
		if !committed {
			store.db.rollback() or {}
		}
		store.mu.unlock()
	}

	pending_rows := store.db.exec_param("SELECT id, session_id, operation_id, project_id, person_id, issue_id, author, priority, directive, status, delivery_channel, created_at, applied_at FROM session_steering_queue WHERE session_id = ? AND status = 'queued' ORDER BY CASE priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 ELSE 2 END ASC, rowid ASC",
		session_id)!
	if pending_rows.len == 0 {
		committed = true
		return []SteeringDirective{}
	}

	store.db.begin()!
	mut drained := []SteeringDirective{cap: pending_rows.len}
	for row in pending_rows {
		item := steering_directive_from_row(row)
		resolved_op := if item.operation_id.len > 0 { item.operation_id } else { operation_id }
		_ = store.db.exec_param_many('UPDATE session_steering_queue SET status = ?, operation_id = ?, applied_at = CURRENT_TIMESTAMP WHERE id = ?',
			[target_status, resolved_op, item.id])!
		updated_rows := store.db.exec_param('SELECT id, session_id, operation_id, project_id, person_id, issue_id, author, priority, directive, status, delivery_channel, created_at, applied_at FROM session_steering_queue WHERE id = ?',
			item.id)!
		updated := if updated_rows.len > 0 {
			steering_directive_from_row(updated_rows[0])
		} else {
			item
		}
		drained << updated
		redacted_preview := redact_activity_text(updated.directive, secrets, max_activity_summary_bytes)
		activity := store.insert_activity_entry_unlocked(ActivityReplayInput{
			project_id:   updated.project_id
			session_id:   updated.session_id
			operation_id: resolved_op
			person_id:    updated.person_id
			issue_id:     updated.issue_id
			event_kind:   'steer'
			title:        'Steering directive ${target_status}'
			summary:      redacted_preview
			detail:       json2.encode({
				'steering_id':      updated.id
				'status':           target_status
				'priority':         updated.priority
				'author':           updated.author
				'delivery_channel': updated.delivery_channel
			})
		}, secrets)!
		event_data := json2.encode(EventData{
			operation_id:     resolved_op
			project_id:       updated.project_id
			person_id:        updated.person_id
			steering_id:      updated.id
			steering_channel: updated.delivery_channel
			activity_id:      activity.id
			status:           target_status
			delta:            redacted_preview
		})
		_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)',
			['session.steering_applied', session_id, event_data])!
	}
	store.db.commit()!
	committed = true
	store.notify_events_published()
	return drained
}

pub fn format_operator_steering_message(directives []SteeringDirective) string {
	if directives.len == 0 {
		return ''
	}
	mut b := strings.new_builder(256)
	b.write_string('Live operator steering received mid-run. Incorporate these directives immediately before continuing:\n')
	for d in directives {
		b.write_string('<operator-steer id="')
		b.write_string(d.id)
		b.write_string('" priority="')
		b.write_string(d.priority)
		b.write_string('" author="')
		b.write_string(d.author)
		b.write_string('">\n')
		b.write_string(d.directive)
		b.write_string('\n</operator-steer>\n')
	}
	return b.str().trim_space()
}

fn (app &App) inject_pending_session_steering(session_id string, operation_id string, mid_turn bool, mut messages []ChatMessage, mut trace_steps []ATIFStep) {
	mut store := app.store
	drained := store.drain_pending_session_steering(session_id, operation_id, mid_turn) or { return }
	if drained.len == 0 {
		return
	}
	formatted := format_operator_steering_message(drained)
	messages << ChatMessage{
		role:    'user'
		content: formatted
	}
	if trace_steps.len > 0 {
		trace_steps << ATIFStep{
			step_id: trace_steps.len + 1
			source:  'user'
			message: formatted
		}
	}
}

fn classify_tool_activity_kind(tool_name string, result string) string {
	lower_name := tool_name.to_lower()
	lower_result := result.to_lower()
	if lower_result.contains('"error":') || lower_result.contains('"status":"failed"') {
		return 'error'
	}
	if lower_name.contains('shell') || lower_name.contains('command') {
		return 'shell'
	}
	if lower_name.contains('edit') || lower_name.contains('write') || lower_name.contains('patch')
		|| lower_name.contains('diff') {
		return 'diff'
	}
	if lower_name.contains('approve') || lower_name.contains('approval') {
		return 'approval'
	}
	return 'tool'
}

fn (app &App) record_tool_batch_activity(session_id string, operation_id string, calls []ProviderToolCall, results []string) {
	mut store := app.store
	for idx, call in calls {
		res := if idx < results.len { results[idx] } else { '' }
		kind := classify_tool_activity_kind(call.function.name, res)
		_ = store.record_activity_entry(ActivityReplayInput{
			session_id:   session_id
			operation_id: operation_id
			event_kind:   kind
			title:        'Tool call: ${call.function.name}'
			summary:      if res.len > 0 { res } else { call.function.arguments }
			detail:       'args=${call.function.arguments}\nresult=${res}'
		}) or { continue }
	}
}

pub fn (mut store Store) query_activity_replay(query ActivityReplayQuery) !ActivityReplayPage {
	clean_kind := query.event_kind.trim_space().to_lower()
	if clean_kind.len > 0 && clean_kind !in valid_activity_event_kinds {
		return error('event_kind must be one of tool, diff, shell, steer, approval, usage, error')
	}
	limit := if query.limit <= 0 {
		default_activity_replay_page_size
	} else if query.limit > max_activity_replay_page_size {
		max_activity_replay_page_size
	} else {
		query.limit
	}
	mut filters := []string{}
	mut params := []string{}
	if query.project_id.trim_space().len > 0 {
		filters << 'project_id = ?'
		params << query.project_id.trim_space()
	}
	if query.session_id.trim_space().len > 0 {
		filters << 'session_id = ?'
		params << query.session_id.trim_space()
	}
	if query.person_id.trim_space().len > 0 {
		filters << 'person_id = ?'
		params << query.person_id.trim_space()
	}
	if query.issue_id.trim_space().len > 0 {
		filters << 'issue_id = ?'
		params << query.issue_id.trim_space()
	}
	if clean_kind.len > 0 {
		filters << 'event_kind = ?'
		params << clean_kind
	}
	if query.after_id > 0 {
		filters << 'id > ?'
		params << query.after_id.str()
	}
	if query.before_id > 0 {
		filters << 'id < ?'
		params << query.before_id.str()
	}
	where_clause := if filters.len > 0 {
		'WHERE ' + filters.join(' AND ')
	} else {
		''
	}
	fetch_limit := limit + 1
	// When paging backwards via before_id, select newest matching rows first then
	// reverse to keep chronological order in the returned page.
	order_dir := if query.before_id > 0 { 'DESC' } else { 'ASC' }
	sql_stmt := 'SELECT id, project_id, session_id, operation_id, person_id, issue_id, event_kind, title, summary, detail_json, input_tokens, output_tokens, cost_usd, created_at FROM activity_replay_log ${where_clause} ORDER BY id ${order_dir} LIMIT ${fetch_limit}'

	secrets := trace_secret_env_values()
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := if params.len > 0 {
		store.db.exec_param_many(sql_stmt, params)!
	} else {
		store.db.exec(sql_stmt)!
	}
	has_more := rows.len > limit
	take := if has_more { limit } else { rows.len }
	mut items := []ActivityReplayEntry{cap: take}
	for i in 0 .. take {
		items << activity_entry_from_row(rows[i], secrets)
	}
	if query.before_id > 0 && items.len > 1 {
		items.reverse_in_place()
	}
	next_before := if items.len > 0 { items[0].id } else { 0 }
	return ActivityReplayPage{
		ok:            true
		project_id:    query.project_id.trim_space()
		session_id:    query.session_id.trim_space()
		items:         items
		next_before:   next_before
		has_more:      has_more
		total_in_page: items.len
	}
}

fn parse_activity_replay_query(query map[string]string, path_project_id string) !ActivityReplayQuery {
	mut limit := default_activity_replay_page_size
	if raw_limit := query['limit'] {
		if raw_limit.trim_space().len > 0 {
			limit = strconv.atoi(raw_limit.trim_space()) or {
				return error('limit must be an integer from 1 to ${max_activity_replay_page_size}')
			}
			if limit < 1 || limit > max_activity_replay_page_size {
				return error('limit must be an integer from 1 to ${max_activity_replay_page_size}')
			}
		}
	}
	mut after_id := 0
	if raw_after := query['after'] {
		if raw_after.trim_space().len > 0 {
			after_id = strconv.atoi(raw_after.trim_space()) or {
				return error('after must be a positive activity ID')
			}
			if after_id < 0 {
				return error('after must be a non-negative activity ID')
			}
		}
	}
	mut before_id := 0
	if raw_before := query['before'] {
		if raw_before.trim_space().len > 0 {
			before_id = strconv.atoi(raw_before.trim_space()) or {
				return error('before must be a positive activity ID')
			}
			if before_id < 1 {
				return error('before must be a positive activity ID')
			}
		}
	}
	project_id := if path_project_id.trim_space().len > 0 {
		path_project_id.trim_space()
	} else {
		query['project_id'] or { '' }.trim_space()
	}
	return ActivityReplayQuery{
		project_id: project_id
		session_id: query['session_id'] or { '' }.trim_space()
		person_id:  query['person_id'] or { '' }.trim_space()
		issue_id:   query['issue_id'] or { '' }.trim_space()
		event_kind: query['event_kind'] or { '' }.trim_space()
		after_id:   after_id
		before_id:  before_id
		limit:      limit
	}
}

fn handle_post_session_steer(app &App, mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_steering_directive_bytes + 2048 {
		return json_request_error(mut ctx, 'Steering request body exceeds the size limit')
	}
	input := json2.decode[EnqueueSteeringInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with a directive or message field')
	}
	mut store := app.store
	session := store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	directive := store.enqueue_session_steering(id, input) or {
		return json_request_error(mut ctx, err.msg())
	}
	pending := store.list_session_steering(id, 'queued') or { []SteeringDirective{} }
	_, supports_mid_run := session_steering_delivery_channel(session)
	ctx.res.set_status(.accepted)
	return ctx.json(SteeringQueueResponse{
		ok:                     true
		session_id:             id
		supports_mid_run_steer: supports_mid_run
		directive:              directive
		pending_count:          pending.len
	})
}

fn handle_get_session_steer(app &App, mut ctx Context, id string) veb.Result {
	mut store := app.store
	session := store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	status_filter := ctx.query['status'] or { '' }
	directives := store.list_session_steering(id, status_filter) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut pending_count := 0
	for d in directives {
		if d.status == 'queued' {
			pending_count++
		}
	}
	_, supports_mid_run := session_steering_delivery_channel(session)
	return ctx.json(SteeringQueueResponse{
		ok:                     true
		session_id:             id
		supports_mid_run_steer: supports_mid_run
		directives:             directives
		pending_count:          pending_count
	})
}

fn handle_get_activity_replay(app &App, mut ctx Context, path_project_id string) veb.Result {
	query := parse_activity_replay_query(ctx.query, path_project_id) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut store := app.store
	page := store.query_activity_replay(query) or {
		if err.msg().starts_with('event_kind') {
			return json_request_error(mut ctx, err.msg())
		}
		return json_server_error(mut ctx, 'Unable to read project activity replay feed')
	}
	return ctx.json(page)
}
