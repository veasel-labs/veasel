module main

import db.sqlite
import json2
import time
import uuid
import veb

const max_board_request_bytes = 256 * 1024
const max_board_title_len = 256
const max_board_body_len = 64 * 1024
const max_board_comment_len = 32 * 1024
const max_board_reason_len = 512
const max_board_id_len = 128
const max_board_handoffs_24h = 20
const max_board_ping_pong_rounds = 3

const valid_board_statuses = ['backlog', 'todo', 'in_progress', 'in_review', 'done', 'cancelled']
const valid_board_priorities = ['low', 'medium', 'high', 'urgent', 'p0', 'p1', 'p2', 'p3']
const valid_board_author_kinds = ['human', 'agent', 'system']
const valid_board_delivery_modes = ['add_to_run', 'after_run', 'restart', 'comment_only']
const valid_board_target_kinds = ['preset', 'fleet', 'member']

pub struct BoardIssue {
pub:
	id                 string
	project_id         string
	title              string
	body               string
	status             string
	priority           string
	assignee_preset_id string
	linked_session_id  string
	wakeup_at          string
	wakeup_reason      string
	created_at         string
	updated_at         string
}

pub struct BoardIssueComment {
pub:
	id                 string
	issue_id           string
	author_kind        string
	author_id          string
	body               string
	mentions           []string
	delivery_mode      string   @[json: 'delivery_mode'; omitempty]
	suppressed_targets []string @[json: 'suppressed_targets'; omitempty]
	read_by_agent_at   string   @[json: 'read_by_agent_at'; omitempty]
	created_at         string
}

pub struct BoardWorkflowStep {
pub:
	id                  string
	status              string
	label               string @[omitempty]
	auto_handoff_target string @[json: 'auto_handoff_target'; omitempty]
	target_kind         string @[json: 'target_kind'; omitempty]
	on_done_status      string @[json: 'on_done_status'; omitempty]
	on_reject_status    string @[json: 'on_reject_status'; omitempty]
	instructions        string @[omitempty]
}

pub struct BoardProjectWorkflow {
pub:
	project_id string @[json: 'project_id']
	steps      []BoardWorkflowStep
	updated_at string @[json: 'updated_at']
}

pub struct BoardWorkflowResponse {
pub:
	ok       bool
	workflow BoardProjectWorkflow
}

pub struct BoardIssueTransitionInput {
pub:
	to_status string @[json: 'to_status'; omitempty]
	outcome   string @[omitempty]
	reason    string @[omitempty]
}

pub struct BoardIssueTransitionResponse {
pub:
	ok               bool
	issue            BoardIssue
	handoff_target   string @[json: 'handoff_target'; omitempty]
	ping_pong_rounds int    @[json: 'ping_pong_rounds']
	handoffs_24h     int    @[json: 'handoffs_24h']
	wakeup_triggered bool
}

pub struct BoardTriggerPreviewInput {
pub:
	body               string   @[omitempty]
	mentions           []string @[omitempty]
	suppressed_targets []string @[json: 'suppressed_targets'; omitempty]
}

pub struct BoardTriggerPreviewTarget {
pub:
	id            string
	kind          string
	name          string
	will_trigger  bool @[json: 'will_trigger']
	reason        string
	active_run_id string @[json: 'active_run_id'; omitempty]
}

pub struct BoardTriggerPreviewResponse {
pub:
	ok       bool
	issue_id string @[json: 'issue_id']
	targets  []BoardTriggerPreviewTarget
}

pub struct CreateBoardIssueInput {
pub:
	project_id         string
	title              string
	body               string @[omitempty]
	status             string @[omitempty]
	priority           string @[omitempty]
	assignee_preset_id string @[omitempty]
	linked_session_id  string @[omitempty]
	wakeup_at          string @[omitempty]
	wakeup_reason      string @[omitempty]
}

pub struct BoardIssuePatch {
pub:
	project_id         ?string
	title              ?string
	body               ?string
	status             ?string
	priority           ?string
	assignee_preset_id ?string
	linked_session_id  ?string
	wakeup_at          ?string
	wakeup_reason      ?string
}

pub struct BoardIssueUpdateResult {
pub:
	issue            BoardIssue
	wakeup_triggered bool
}

pub struct CreateBoardIssueCommentInput {
pub:
	author_kind      string @[omitempty]
	author_id        string @[omitempty]
	body             string
	delivery_mode    string   @[json: 'delivery_mode'; omitempty]
	suppress_targets []string @[json: 'suppress_targets'; omitempty]
}

pub struct BoardIssueCommentCreateResult {
pub:
	comment          BoardIssueComment
	wakeup_triggered bool
}

pub struct ScheduleBoardIssueWakeupInput {
pub:
	wakeup_at     string @[omitempty]
	wakeup_reason string @[omitempty]
}

pub struct BoardIssuesResponse {
pub:
	ok     bool
	issues []BoardIssue
}

pub struct BoardIssueResponse {
pub:
	ok               bool
	issue            BoardIssue
	wakeup_triggered bool @[omitempty]
}

pub struct BoardIssueDeleteResponse {
pub:
	ok      bool
	deleted bool
	id      string
}

pub struct BoardIssueCommentsResponse {
pub:
	ok       bool
	issue_id string
	comments []BoardIssueComment
}

pub struct BoardIssueCommentResponse {
pub:
	ok               bool
	comment          BoardIssueComment
	wakeup_triggered bool @[omitempty]
}

pub struct BoardWakeupsResponse {
pub:
	ok      bool
	wakeups []BoardIssue
}

fn ensure_kanban_board_schema_unlocked(db &sqlite.DB) ! {
	db.exec("CREATE TABLE IF NOT EXISTS board_issues (
		id TEXT PRIMARY KEY,
		project_id TEXT NOT NULL,
		title TEXT NOT NULL,
		body TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL DEFAULT 'backlog',
		priority TEXT NOT NULL DEFAULT 'medium',
		assignee_preset_id TEXT NOT NULL DEFAULT '',
		linked_session_id TEXT NOT NULL DEFAULT '',
		wakeup_at TEXT NOT NULL DEFAULT '',
		wakeup_reason TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL,
		updated_at TEXT NOT NULL
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS board_issue_comments (
		id TEXT PRIMARY KEY,
		issue_id TEXT NOT NULL,
		author_kind TEXT NOT NULL DEFAULT 'human',
		author_id TEXT NOT NULL DEFAULT '',
		body TEXT NOT NULL,
		mentions_json TEXT NOT NULL DEFAULT '[]',
		delivery_mode TEXT NOT NULL DEFAULT '',
		suppressed_targets_json TEXT NOT NULL DEFAULT '[]',
		read_by_agent_at TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL,
		FOREIGN KEY(issue_id) REFERENCES board_issues(id) ON DELETE CASCADE
	)")!
	comment_cols := db.exec('PRAGMA table_info(board_issue_comments)') or { []sqlite.Row{} }
	mut has_comment_col := map[string]bool{}
	for col in comment_cols {
		has_comment_col[col.val(1)] = true
	}
	if !has_comment_col['delivery_mode'] {
		db.exec("ALTER TABLE board_issue_comments ADD COLUMN delivery_mode TEXT NOT NULL DEFAULT ''")!
	}
	if !has_comment_col['suppressed_targets_json'] {
		db.exec("ALTER TABLE board_issue_comments ADD COLUMN suppressed_targets_json TEXT NOT NULL DEFAULT '[]'")!
	}
	if !has_comment_col['read_by_agent_at'] {
		db.exec("ALTER TABLE board_issue_comments ADD COLUMN read_by_agent_at TEXT NOT NULL DEFAULT ''")!
	}
	issue_cols := db.exec('PRAGMA table_info(board_issues)') or { []sqlite.Row{} }
	mut has_issue_col := map[string]bool{}
	for col in issue_cols {
		has_issue_col[col.val(1)] = true
	}
	if !has_issue_col['ping_pong_rounds'] {
		db.exec('ALTER TABLE board_issues ADD COLUMN ping_pong_rounds INTEGER NOT NULL DEFAULT 0')!
	}
	db.exec("CREATE TABLE IF NOT EXISTS board_project_workflows (
		project_id TEXT PRIMARY KEY NOT NULL,
		steps_json TEXT NOT NULL DEFAULT '[]',
		updated_at TEXT NOT NULL
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS board_handoff_log (
		id TEXT PRIMARY KEY NOT NULL,
		project_id TEXT NOT NULL,
		issue_id TEXT NOT NULL,
		from_status TEXT NOT NULL,
		to_status TEXT NOT NULL,
		target TEXT NOT NULL DEFAULT '',
		outcome TEXT NOT NULL DEFAULT '',
		created_at_unix INTEGER NOT NULL
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS idx_board_handoff_log_issue_time ON board_handoff_log(issue_id, created_at_unix)')!
	db.exec('CREATE INDEX IF NOT EXISTS idx_board_issues_project_status ON board_issues(project_id, status, updated_at)')!
	db.exec('CREATE INDEX IF NOT EXISTS idx_board_issues_wakeup ON board_issues(wakeup_at)')!
	db.exec('CREATE INDEX IF NOT EXISTS idx_board_issue_comments_issue ON board_issue_comments(issue_id, created_at)')!
}

fn normalize_board_status(raw string, default_status string) !string {
	clean := raw.trim_space().to_lower()
	if clean.len == 0 {
		return default_status
	}
	if clean !in valid_board_statuses {
		return error('board issue status must be one of: backlog, todo, in_progress, in_review, done, cancelled')
	}
	return clean
}

fn normalize_board_priority(raw string, default_priority string) !string {
	clean := raw.trim_space().to_lower()
	if clean.len == 0 {
		return default_priority
	}
	if clean !in valid_board_priorities {
		return error('board issue priority must be one of: low, medium, high, urgent, p0, p1, p2, p3')
	}
	return clean
}

fn normalize_board_author_kind(raw string) !string {
	clean := raw.trim_space().to_lower()
	if clean.len == 0 {
		return 'human'
	}
	if clean !in valid_board_author_kinds {
		return error('comment author_kind must be one of: human, agent, system')
	}
	return clean
}

fn normalize_board_wakeup_at(raw string) !string {
	clean := raw.trim_space()
	if clean.len == 0 {
		return ''
	}
	parsed := time.parse_rfc3339(clean) or {
		return error('wakeup_at must be a valid RFC 3339 timestamp')
	}
	return parsed.as_utc().format_rfc3339()
}

fn is_board_mention_start_boundary(ch u8) bool {
	return !((ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`) || (ch >= `0` && ch <= `9`)
		|| ch in [`_`, `-`, `.`])
}

fn is_board_mention_char(ch u8) bool {
	return (ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`) || (ch >= `0` && ch <= `9`)
		|| ch in [`_`, `-`, `.`]
}

// extract_board_mentions extracts deduplicated lowercase `@preset` mentions from a comment body.
// Email-like tokens (e.g. `user@example.com`) are ignored because `@` is preceded by an identifier char.
pub fn extract_board_mentions(body string) []string {
	mut mentions := []string{}
	mut seen := map[string]bool{}
	mut i := 0
	for i < body.len {
		if body[i] == `@` && (i == 0 || is_board_mention_start_boundary(body[i - 1])) {
			mut j := i + 1
			if j < body.len && ((body[j] >= `a` && body[j] <= `z`)
				|| (body[j] >= `A` && body[j] <= `Z`) || (body[j] >= `0` && body[j] <= `9`)) {
				for j < body.len && is_board_mention_char(body[j]) {
					j++
				}
				mut token := body[i + 1..j].trim_right('.').to_lower()
				if token.len > 0 && token.len <= max_board_id_len && !seen[token] {
					seen[token] = true
					mentions << token
				}
				i = j
				continue
			}
		}
		i++
	}
	return mentions
}

fn board_issue_from_sqlite_row(row sqlite.Row) BoardIssue {
	return BoardIssue{
		id:                 row.val(0)
		project_id:         row.val(1)
		title:              row.val(2)
		body:               row.val(3)
		status:             row.val(4)
		priority:           row.val(5)
		assignee_preset_id: row.val(6)
		linked_session_id:  row.val(7)
		wakeup_at:          row.val(8)
		wakeup_reason:      row.val(9)
		created_at:         row.val(10)
		updated_at:         row.val(11)
	}
}

fn board_comment_from_sqlite_row(row sqlite.Row) BoardIssueComment {
	raw_mentions := row.val(5)
	mentions := json2.decode[[]string](raw_mentions) or { []string{} }
	suppressed := if row.val(7).len > 0 {
		json2.decode[[]string](row.val(7)) or { []string{} }
	} else {
		[]string{}
	}
	return BoardIssueComment{
		id:                 row.val(0)
		issue_id:           row.val(1)
		author_kind:        row.val(2)
		author_id:          row.val(3)
		body:               row.val(4)
		mentions:           mentions
		delivery_mode:      row.val(6)
		suppressed_targets: suppressed
		read_by_agent_at:   row.val(8)
		created_at:         row.val(9)
	}
}

fn (mut store Store) get_board_issue_unlocked(id string) !BoardIssue {
	ensure_kanban_board_schema_unlocked(&store.db)!
	rows := store.db.exec_param('SELECT id, project_id, title, body, status, priority, assignee_preset_id, linked_session_id, wakeup_at, wakeup_reason, created_at, updated_at FROM board_issues WHERE id = ?',
		id)!
	if rows.len != 1 {
		return error('board issue not found')
	}
	return board_issue_from_sqlite_row(rows[0])
}

pub fn (mut store Store) list_board_issues(project_id string, status string) ![]BoardIssue {
	clean_project := project_id.trim_space()
	clean_status := if status.trim_space().len > 0 {
		normalize_board_status(status, '')!
	} else {
		''
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_kanban_board_schema_unlocked(&store.db)!
	mut clauses := []string{}
	mut params := []string{}
	if clean_project.len > 0 {
		clauses << 'project_id = ?'
		params << clean_project
	}
	if clean_status.len > 0 {
		clauses << 'status = ?'
		params << clean_status
	}
	where_sql := if clauses.len > 0 { ' WHERE ' + clauses.join(' AND ') } else { '' }
	sql := 'SELECT id, project_id, title, body, status, priority, assignee_preset_id, linked_session_id, wakeup_at, wakeup_reason, created_at, updated_at FROM board_issues${where_sql} ORDER BY created_at ASC, rowid ASC'
	rows := if params.len > 0 {
		store.db.exec_param_many(sql, params)!
	} else {
		store.db.exec(sql)!
	}
	mut issues := []BoardIssue{cap: rows.len}
	for row in rows {
		issues << board_issue_from_sqlite_row(row)
	}
	return issues
}

pub fn (mut store Store) get_board_issue(id string) !BoardIssue {
	clean_id := id.trim_space()
	if clean_id.len == 0 {
		return error('board issue id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	return store.get_board_issue_unlocked(clean_id)
}

pub fn (mut store Store) create_board_issue(input CreateBoardIssueInput) !BoardIssue {
	project_id := input.project_id.trim_space()
	if project_id.len == 0 || project_id.len > max_board_id_len {
		return error('project_id is required')
	}
	title := input.title.trim_space()
	if title.len == 0 || title.len > max_board_title_len {
		return error('title is required and must be at most ${max_board_title_len} characters')
	}
	if input.body.len > max_board_body_len {
		return error('body exceeds maximum length')
	}
	status := normalize_board_status(input.status, 'backlog')!
	priority := normalize_board_priority(input.priority, 'medium')!
	assignee := input.assignee_preset_id.trim_space()
	if assignee.len > max_board_id_len {
		return error('assignee_preset_id is too long')
	}
	linked_session := input.linked_session_id.trim_space()
	if linked_session.len > max_board_id_len {
		return error('linked_session_id is too long')
	}
	wakeup_at := normalize_board_wakeup_at(input.wakeup_at)!
	wakeup_reason := input.wakeup_reason.trim_space()
	if wakeup_reason.len > max_board_reason_len {
		return error('wakeup_reason is too long')
	}
	now := time.utc().format_rfc3339()
	id := uuid.new_v4().str()
	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_kanban_board_schema_unlocked(&store.db)!
	store.db.exec_param_many('INSERT INTO board_issues (id, project_id, title, body, status, priority, assignee_preset_id, linked_session_id, wakeup_at, wakeup_reason, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[
			id,
			project_id,
			title,
			input.body,
			status,
			priority,
			assignee,
			linked_session,
			wakeup_at,
			wakeup_reason,
			now,
			now,
		])!
	return BoardIssue{
		id:                 id
		project_id:         project_id
		title:              title
		body:               input.body
		status:             status
		priority:           priority
		assignee_preset_id: assignee
		linked_session_id:  linked_session
		wakeup_at:          wakeup_at
		wakeup_reason:      wakeup_reason
		created_at:         now
		updated_at:         now
	}
}

pub fn (mut store Store) update_board_issue(id string, patch BoardIssuePatch) !BoardIssueUpdateResult {
	clean_id := id.trim_space()
	if clean_id.len == 0 {
		return error('board issue id is required')
	}
	mut wakeup_triggered := false
	mut updated_issue := BoardIssue{}
	{
		store.mu.lock()
		defer { store.mu.unlock() }
		existing := store.get_board_issue_unlocked(clean_id)!
		project_id := if v := patch.project_id {
			trimmed := v.trim_space()
			if trimmed.len == 0 || trimmed.len > max_board_id_len {
				return error('project_id must be non-empty')
			}
			trimmed
		} else {
			existing.project_id
		}
		title := if v := patch.title {
			trimmed := v.trim_space()
			if trimmed.len == 0 || trimmed.len > max_board_title_len {
				return error('title must be non-empty and at most ${max_board_title_len} characters')
			}
			trimmed
		} else {
			existing.title
		}
		body := if v := patch.body {
			if v.len > max_board_body_len {
				return error('body exceeds maximum length')
			}
			v
		} else {
			existing.body
		}
		status := if v := patch.status {
			normalize_board_status(v, '')!
		} else {
			existing.status
		}
		priority := if v := patch.priority {
			normalize_board_priority(v, '')!
		} else {
			existing.priority
		}
		assignee := if v := patch.assignee_preset_id {
			trimmed := v.trim_space()
			if trimmed.len > max_board_id_len {
				return error('assignee_preset_id is too long')
			}
			trimmed
		} else {
			existing.assignee_preset_id
		}
		linked_session := if v := patch.linked_session_id {
			trimmed := v.trim_space()
			if trimmed.len > max_board_id_len {
				return error('linked_session_id is too long')
			}
			trimmed
		} else {
			existing.linked_session_id
		}
		mut wakeup_at := if v := patch.wakeup_at {
			normalize_board_wakeup_at(v)!
		} else {
			existing.wakeup_at
		}
		mut wakeup_reason := if v := patch.wakeup_reason {
			trimmed := v.trim_space()
			if trimmed.len > max_board_reason_len {
				return error('wakeup_reason is too long')
			}
			trimmed
		} else {
			existing.wakeup_reason
		}
		now := time.utc().format_rfc3339()

		// Moving an assigned issue to `todo` (or assigning a preset to an issue already in `todo`)
		// records an immediate dispatch wakeup event so runners pick it up.
		moved_to_todo := existing.status != 'todo' && status == 'todo' && assignee.len > 0
		assigned_in_todo := status == 'todo' && existing.assignee_preset_id.len == 0
			&& assignee.len > 0
		if moved_to_todo || assigned_in_todo {
			wakeup_triggered = true
			if patch.wakeup_at == none {
				wakeup_at = now
			}
			if patch.wakeup_reason == none {
				wakeup_reason = 'dispatch_todo:${assignee}'
			}
		} else if status in ['done', 'cancelled'] && patch.wakeup_at == none {
			// Clear pending wakeups when an issue reaches a terminal state unless explicitly scheduled.
			wakeup_at = ''
			if patch.wakeup_reason == none {
				wakeup_reason = ''
			}
		}

		store.db.exec_param_many('UPDATE board_issues SET project_id = ?, title = ?, body = ?, status = ?, priority = ?, assignee_preset_id = ?, linked_session_id = ?, wakeup_at = ?, wakeup_reason = ?, updated_at = ? WHERE id = ?',
			[
				project_id,
				title,
				body,
				status,
				priority,
				assignee,
				linked_session,
				wakeup_at,
				wakeup_reason,
				now,
				clean_id,
			])!
		updated_issue = BoardIssue{
			id:                 existing.id
			project_id:         project_id
			title:              title
			body:               body
			status:             status
			priority:           priority
			assignee_preset_id: assignee
			linked_session_id:  linked_session
			wakeup_at:          wakeup_at
			wakeup_reason:      wakeup_reason
			created_at:         existing.created_at
			updated_at:         now
		}
	}
	if wakeup_triggered {
		store.publish_system_event('board.issue.wakeup_dispatched', EventData{
			status:  updated_issue.status
			outcome: updated_issue.wakeup_reason
		})
	}
	return BoardIssueUpdateResult{
		issue:            updated_issue
		wakeup_triggered: wakeup_triggered
	}
}

pub fn (mut store Store) delete_board_issue(id string) ! {
	clean_id := id.trim_space()
	if clean_id.len == 0 {
		return error('board issue id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_kanban_board_schema_unlocked(&store.db)!
	store.db.exec('BEGIN IMMEDIATE')!
	defer { store.db.rollback() or {} }
	existing := store.db.exec_param('SELECT id FROM board_issues WHERE id = ?', clean_id)!
	if existing.len != 1 {
		return error('board issue not found')
	}
	store.db.exec_param('DELETE FROM board_issue_comments WHERE issue_id = ?', clean_id)!
	store.db.exec_param('DELETE FROM board_issues WHERE id = ?', clean_id)!
	store.db.commit()!
}

pub fn (mut store Store) list_board_issue_comments(issue_id string) ![]BoardIssueComment {
	clean_id := issue_id.trim_space()
	if clean_id.len == 0 {
		return error('board issue id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	store.get_board_issue_unlocked(clean_id)!
	rows := store.db.exec_param('SELECT id, issue_id, author_kind, author_id, body, mentions_json, delivery_mode, suppressed_targets_json, read_by_agent_at, created_at FROM board_issue_comments WHERE issue_id = ? ORDER BY created_at ASC, rowid ASC',
		clean_id)!
	mut comments := []BoardIssueComment{cap: rows.len}
	for row in rows {
		comments << board_comment_from_sqlite_row(row)
	}
	return comments
}

pub fn (mut store Store) add_board_issue_comment(issue_id string, input CreateBoardIssueCommentInput) !BoardIssueCommentCreateResult {
	clean_id := issue_id.trim_space()
	if clean_id.len == 0 {
		return error('board issue id is required')
	}
	body := input.body.trim_space()
	if body.len == 0 || body.len > max_board_comment_len {
		return error('comment body is required and must be at most ${max_board_comment_len} characters')
	}
	author_kind := normalize_board_author_kind(input.author_kind)!
	author_id := input.author_id.trim_space()
	if author_id.len > max_board_id_len {
		return error('author_id is too long')
	}
	delivery_mode := input.delivery_mode.trim_space().to_lower()
	if delivery_mode.len > 0 && delivery_mode !in valid_board_delivery_modes {
		return error('delivery_mode must be one of: ${valid_board_delivery_modes.join(', ')}')
	}
	mut suppressed := []string{}
	mut suppressed_set := map[string]bool{}
	for raw_s in input.suppress_targets {
		norm_s := raw_s.trim_space().to_lower()
		if norm_s.len > 0 && !suppressed_set[norm_s] {
			suppressed_set[norm_s] = true
			suppressed << norm_s
		}
	}
	mentions := extract_board_mentions(body)
	active_mentions := mentions.filter(!suppressed_set[it])
	mentions_json := json2.encode(mentions)
	suppressed_json := json2.encode(suppressed)
	now := time.utc().format_rfc3339()
	comment_id := uuid.new_v4().str()
	mut wakeup_triggered := false
	mut wakeup_reason := ''
	mut issue_status := ''
	mut linked_session_id := ''
	mut issue_project_id := ''
	{
		store.mu.lock()
		defer { store.mu.unlock() }
		issue := store.get_board_issue_unlocked(clean_id)!
		issue_status = issue.status
		linked_session_id = issue.linked_session_id
		issue_project_id = issue.project_id
		store.db.exec('BEGIN IMMEDIATE')!
		defer { store.db.rollback() or {} }
		store.db.exec_param_many('INSERT INTO board_issue_comments (id, issue_id, author_kind, author_id, body, mentions_json, delivery_mode, suppressed_targets_json, read_by_agent_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
			[
				comment_id,
				clean_id,
				author_kind,
				author_id,
				body,
				mentions_json,
				delivery_mode,
				suppressed_json,
				'',
				now,
			])!
		if active_mentions.len > 0 && issue.status !in ['done', 'cancelled']
			&& delivery_mode != 'comment_only' {
			wakeup_triggered = true
			wakeup_reason = 'mention:' + active_mentions.join(',')
			store.db.exec_param_many('UPDATE board_issues SET wakeup_at = ?, wakeup_reason = ?, updated_at = ? WHERE id = ?',
				[now, wakeup_reason, now, clean_id])!
		} else {
			store.db.exec_param_many('UPDATE board_issues SET updated_at = ? WHERE id = ?',
				[now, clean_id])!
		}
		store.db.commit()!
	}
	if linked_session_id.len > 0 && delivery_mode in ['add_to_run', 'after_run', 'restart'] {
		priority := if delivery_mode == 'restart' { 'urgent' } else { 'high' }
		_ = store.enqueue_session_steering(linked_session_id, EnqueueSteeringInput{
			directive:  body
			author:     if author_id.len > 0 { author_id } else { author_kind }
			priority:   priority
			project_id: issue_project_id
			issue_id:   clean_id
		}) or { SteeringDirective{} }
	}
	if wakeup_triggered {
		store.publish_system_event('board.issue.mention_wakeup', EventData{
			status:  issue_status
			outcome: wakeup_reason
		})
	}
	return BoardIssueCommentCreateResult{
		comment:          BoardIssueComment{
			id:                 comment_id
			issue_id:           clean_id
			author_kind:        author_kind
			author_id:          author_id
			body:               body
			mentions:           mentions
			delivery_mode:      delivery_mode
			suppressed_targets: suppressed
			read_by_agent_at:   ''
			created_at:         now
		}
		wakeup_triggered: wakeup_triggered
	}
}

pub fn (mut store Store) mark_board_comment_read_by_agent(issue_id string, comment_id string) !BoardIssueComment {
	clean_issue := issue_id.trim_space()
	clean_comment := comment_id.trim_space()
	if clean_issue.len == 0 || clean_comment.len == 0 {
		return error('issue_id and comment_id are required')
	}
	now := time.utc().format_rfc3339()
	mut comment := BoardIssueComment{}
	{
		store.mu.lock()
		defer { store.mu.unlock() }
		ensure_kanban_board_schema_unlocked(&store.db)!
		_ = store.db.exec_param_many("UPDATE board_issue_comments SET read_by_agent_at = CASE WHEN read_by_agent_at = '' THEN ? ELSE read_by_agent_at END WHERE id = ? AND issue_id = ?",
			[now, clean_comment, clean_issue])!
		if store.db.get_affected_rows_count() != 1 {
			return error('board issue comment not found')
		}
		rows := store.db.exec_param_many('SELECT id, issue_id, author_kind, author_id, body, mentions_json, delivery_mode, suppressed_targets_json, read_by_agent_at, created_at FROM board_issue_comments WHERE id = ? AND issue_id = ?',
			[clean_comment, clean_issue])!
		comment = board_comment_from_sqlite_row(rows[0])
	}
	store.publish_system_event('board.comment.read', EventData{
		operation_id: comment.id
		status:       'read'
		outcome:      comment.issue_id
	})
	return comment
}

pub fn (mut store Store) get_board_project_workflow(project_id string) !BoardProjectWorkflow {
	clean_pid := project_id.trim_space()
	if clean_pid.len == 0 || clean_pid.len > max_board_id_len {
		return error('project_id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_kanban_board_schema_unlocked(&store.db)!
	rows := store.db.exec_param('SELECT project_id, steps_json, updated_at FROM board_project_workflows WHERE project_id = ?',
		clean_pid)!
	if rows.len != 1 {
		return BoardProjectWorkflow{
			project_id: clean_pid
			steps:      []BoardWorkflowStep{}
			updated_at: ''
		}
	}
	steps := json2.decode[[]BoardWorkflowStep](rows[0].val(1)) or { []BoardWorkflowStep{} }
	return BoardProjectWorkflow{
		project_id: rows[0].val(0)
		steps:      steps
		updated_at: rows[0].val(2)
	}
}

pub fn (mut store Store) put_board_project_workflow(project_id string, raw_steps []BoardWorkflowStep) !BoardProjectWorkflow {
	clean_pid := project_id.trim_space()
	if clean_pid.len == 0 || clean_pid.len > max_board_id_len {
		return error('project_id is required')
	}
	if raw_steps.len > 24 {
		return error('workflow cannot exceed 24 steps')
	}
	mut steps := []BoardWorkflowStep{cap: raw_steps.len}
	for idx, s in raw_steps {
		st := normalize_board_status(s.status, '')!
		step_id := if s.id.trim_space().len > 0 { s.id.trim_space() } else { 'step-${idx + 1}' }
		tk := if s.target_kind.trim_space().len > 0 {
			s.target_kind.trim_space().to_lower()
		} else if s.auto_handoff_target.trim_space().len > 0 {
			'preset'
		} else {
			''
		}
		if tk.len > 0 && tk !in valid_board_target_kinds {
			return error('target_kind must be one of: ${valid_board_target_kinds.join(', ')}')
		}
		on_done := if s.on_done_status.trim_space().len > 0 {
			normalize_board_status(s.on_done_status, '')!
		} else {
			''
		}
		on_reject := if s.on_reject_status.trim_space().len > 0 {
			normalize_board_status(s.on_reject_status, '')!
		} else {
			''
		}
		steps << BoardWorkflowStep{
			id:                  step_id
			status:              st
			label:               s.label.trim_space()
			auto_handoff_target: s.auto_handoff_target.trim_space()
			target_kind:         tk
			on_done_status:      on_done
			on_reject_status:    on_reject
			instructions:        s.instructions.trim_space()
		}
	}
	now := time.utc().format_rfc3339()
	steps_json := json2.encode(steps)
	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_kanban_board_schema_unlocked(&store.db)!
	_ = store.db.exec_param_many('INSERT INTO board_project_workflows (project_id, steps_json, updated_at) VALUES (?, ?, ?)
		ON CONFLICT(project_id) DO UPDATE SET steps_json = excluded.steps_json, updated_at = excluded.updated_at',
		[clean_pid, steps_json, now])!
	return BoardProjectWorkflow{
		project_id: clean_pid
		steps:      steps
		updated_at: now
	}
}

pub fn (mut store Store) transition_board_issue(issue_id string, input BoardIssueTransitionInput) !BoardIssueTransitionResponse {
	clean_id := issue_id.trim_space()
	if clean_id.len == 0 {
		return error('board issue id is required')
	}
	outcome := input.outcome.trim_space().to_lower()
	if outcome.len > 0 && outcome !in ['done', 'rejected'] {
		return error('outcome must be done or rejected')
	}
	now := time.utc().format_rfc3339()
	now_unix := time.now().unix()
	cutoff_24h := now_unix - 86_400

	mut updated_issue := BoardIssue{}
	mut handoff_target := ''
	mut ping_pong_rounds := 0
	mut handoffs_24h := 0
	mut wakeup_triggered := false
	mut from_status := ''
	{
		store.mu.lock()
		defer { store.mu.unlock() }
		existing := store.get_board_issue_unlocked(clean_id)!
		from_status = existing.status
		pp_rows := store.db.exec_param('SELECT ping_pong_rounds FROM board_issues WHERE id = ?',
			clean_id)!
		current_pp := if pp_rows.len == 1 { pp_rows[0].val(0).int() } else { 0 }

		wf_rows := store.db.exec_param('SELECT steps_json FROM board_project_workflows WHERE project_id = ?',
			existing.project_id)!
		steps := if wf_rows.len == 1 {
			json2.decode[[]BoardWorkflowStep](wf_rows[0].val(0)) or { []BoardWorkflowStep{} }
		} else {
			[]BoardWorkflowStep{}
		}
		mut current_step := BoardWorkflowStep{}
		for s in steps {
			if s.status == existing.status {
				current_step = s
				break
			}
		}

		mut target_status := ''
		if outcome == 'done' && current_step.on_done_status.len > 0 {
			target_status = current_step.on_done_status
		} else if outcome == 'rejected' && current_step.on_reject_status.len > 0 {
			target_status = current_step.on_reject_status
		} else if input.to_status.trim_space().len > 0 {
			target_status = normalize_board_status(input.to_status, '')!
		} else {
			return error('to_status is required when workflow step defines no ${outcome} transition')
		}

		ping_pong_rounds = if outcome == 'rejected' {
			current_pp + 1
		} else if outcome == 'done' && target_status in ['done', 'cancelled'] {
			0
		} else {
			current_pp
		}
		if outcome == 'rejected' && ping_pong_rounds > max_board_ping_pong_rounds {
			return error('handoff_limit: exceeded maximum ${max_board_ping_pong_rounds} rejection loop-back rounds; manual intervention required')
		}

		count_rows := store.db.exec_param_many('SELECT COUNT(*) FROM board_handoff_log WHERE issue_id = ? AND created_at_unix >= ?',
			[clean_id, cutoff_24h.str()])!
		handoffs_24h = if count_rows.len == 1 { count_rows[0].val(0).int() } else { 0 }

		mut target_step := BoardWorkflowStep{}
		for s in steps {
			if s.status == target_status {
				target_step = s
				break
			}
		}
		if target_step.auto_handoff_target.len > 0 {
			if handoffs_24h >= max_board_handoffs_24h {
				return error('handoff_limit: exceeded ${max_board_handoffs_24h} automated handoffs in 24 hours for this issue')
			}
			handoff_target = target_step.auto_handoff_target
			handoffs_24h++
			wakeup_triggered = true
		}

		next_assignee := if handoff_target.len > 0 {
			handoff_target
		} else {
			existing.assignee_preset_id
		}
		next_wakeup_at := if wakeup_triggered {
			now
		} else if target_status in ['done', 'cancelled'] {
			''
		} else {
			existing.wakeup_at
		}
		next_wakeup_reason := if wakeup_triggered {
			'workflow_handoff:${handoff_target}'
		} else if target_status in ['done', 'cancelled'] {
			''
		} else {
			existing.wakeup_reason
		}

		store.db.exec('BEGIN IMMEDIATE')!
		defer { store.db.rollback() or {} }
		_ = store.db.exec_param_many('UPDATE board_issues SET status = ?, assignee_preset_id = ?, wakeup_at = ?, wakeup_reason = ?, ping_pong_rounds = ?, updated_at = ? WHERE id = ?',
			[target_status, next_assignee, next_wakeup_at, next_wakeup_reason, ping_pong_rounds.str(),
				now, clean_id])!
		if handoff_target.len > 0 || outcome == 'rejected' {
			_ = store.db.exec_param_many('INSERT INTO board_handoff_log (id, project_id, issue_id, from_status, to_status, target, outcome, created_at_unix) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
				[uuid.new_v4().str(), existing.project_id, clean_id, existing.status, target_status,
					handoff_target, outcome, now_unix.str()])!
		}
		store.db.commit()!
		updated_issue = BoardIssue{
			...existing
			status:             target_status
			assignee_preset_id: next_assignee
			wakeup_at:          next_wakeup_at
			wakeup_reason:      next_wakeup_reason
			updated_at:         now
		}
	}
	store.publish_system_event('board.issue.workflow_transition', EventData{
		operation_id: updated_issue.id
		status:       updated_issue.status
		outcome:      '${from_status}->${updated_issue.status}'
	})
	if wakeup_triggered {
		store.publish_system_event('board.issue.wakeup_dispatched', EventData{
			status:  updated_issue.status
			outcome: updated_issue.wakeup_reason
		})
	}
	return BoardIssueTransitionResponse{
		ok:               true
		issue:            updated_issue
		handoff_target:   handoff_target
		ping_pong_rounds: ping_pong_rounds
		handoffs_24h:     handoffs_24h
		wakeup_triggered: wakeup_triggered
	}
}

pub fn (mut store Store) preview_board_issue_triggers(issue_id string, input BoardTriggerPreviewInput) !BoardTriggerPreviewResponse {
	clean_id := issue_id.trim_space()
	if clean_id.len == 0 {
		return error('board issue id is required')
	}
	mut mentions := extract_board_mentions(input.body)
	for m in input.mentions {
		norm := m.trim_space().trim_left('@').to_lower()
		if norm.len > 0 && norm !in mentions {
			mentions << norm
		}
	}
	mut suppressed := map[string]bool{}
	for s in input.suppressed_targets {
		norm := s.trim_space().trim_left('@').to_lower()
		if norm.len > 0 {
			suppressed[norm] = true
		}
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	issue := store.get_board_issue_unlocked(clean_id)!
	mut active_run_id := ''
	if issue.linked_session_id.len > 0 {
		op_rows := store.db.exec_param("SELECT id FROM session_operations WHERE session_id = ? AND status IN ('queued', 'running') ORDER BY created_at DESC LIMIT 1",
			issue.linked_session_id) or { []sqlite.Row{} }
		if op_rows.len == 1 {
			active_run_id = op_rows[0].val(0)
		}
	}
	is_terminal := issue.status in ['done', 'cancelled']
	mut targets := []BoardTriggerPreviewTarget{cap: mentions.len}
	for m in mentions {
		mut target_id := m
		mut kind := 'preset'
		mut name := m
		mut found := false
		// 1. Check presets table
		p_rows := store.db.exec_param('SELECT id, name FROM presets WHERE LOWER(id) = ? OR LOWER(name) = ? LIMIT 1',
			m) or { []sqlite.Row{} }
		if p_rows.len == 1 {
			target_id = p_rows[0].val(0)
			name = p_rows[0].val(1)
			kind = 'preset'
			found = true
		} else {
			// Check id/name separately because exec_param takes 1 param
			p_rows2 := store.db.exec_param_many('SELECT id, name FROM presets WHERE LOWER(id) = ? OR LOWER(name) = ? LIMIT 1',
				[m, m]) or { []sqlite.Row{} }
			if p_rows2.len == 1 {
				target_id = p_rows2[0].val(0)
				name = p_rows2[0].val(1)
				kind = 'preset'
				found = true
			}
		}
		if !found {
			// 2. Check shared_fleets
			f_rows := store.db.exec_param_many('SELECT id, name FROM shared_fleets WHERE LOWER(slug) = ? OR LOWER(id) = ? LIMIT 1',
				[m, m]) or { []sqlite.Row{} }
			if f_rows.len == 1 {
				target_id = f_rows[0].val(0)
				name = f_rows[0].val(1)
				kind = 'fleet'
				found = true
			}
		}
		if !found {
			// 3. Check org_members
			m_rows := store.db.exec_param_many("SELECT user_id, display_name FROM org_members WHERE (LOWER(user_id) = ? OR LOWER(email) = ? OR LOWER(display_name) = ?) AND status = 'active' LIMIT 1",
				[m, m, m]) or { []sqlite.Row{} }
			if m_rows.len == 1 {
				target_id = m_rows[0].val(0)
				name = m_rows[0].val(1)
				kind = 'member'
				found = true
			}
		}
		is_suppressed := suppressed[m] || suppressed[target_id.to_lower()]
		will_trigger := !is_terminal && !is_suppressed
		reason := if is_terminal {
			'issue is in terminal status (${issue.status})'
		} else if is_suppressed {
			'suppressed by operator'
		} else if found {
			'resolved ${kind} will be dispatched'
		} else {
			'mention wakeup will be dispatched for @${m}'
		}
		targets << BoardTriggerPreviewTarget{
			id:            target_id
			kind:          kind
			name:          name
			will_trigger:  will_trigger
			reason:        reason
			active_run_id: active_run_id
		}
	}
	return BoardTriggerPreviewResponse{
		ok:       true
		issue_id: clean_id
		targets:  targets
	}
}

pub fn (mut store Store) schedule_board_issue_wakeup(issue_id string, input ScheduleBoardIssueWakeupInput) !BoardIssue {
	clean_id := issue_id.trim_space()
	if clean_id.len == 0 {
		return error('board issue id is required')
	}
	now := time.utc().format_rfc3339()
	wakeup_at := if input.wakeup_at.trim_space().len > 0 {
		normalize_board_wakeup_at(input.wakeup_at)!
	} else {
		now
	}
	wakeup_reason := if input.wakeup_reason.trim_space().len > 0 {
		r := input.wakeup_reason.trim_space()
		if r.len > max_board_reason_len {
			return error('wakeup_reason is too long')
		}
		r
	} else {
		'manual_wakeup'
	}
	mut updated := BoardIssue{}
	{
		store.mu.lock()
		defer { store.mu.unlock() }
		existing := store.get_board_issue_unlocked(clean_id)!
		store.db.exec_param_many('UPDATE board_issues SET wakeup_at = ?, wakeup_reason = ?, updated_at = ? WHERE id = ?',
			[wakeup_at, wakeup_reason, now, clean_id])!
		updated = BoardIssue{
			id:                 existing.id
			project_id:         existing.project_id
			title:              existing.title
			body:               existing.body
			status:             existing.status
			priority:           existing.priority
			assignee_preset_id: existing.assignee_preset_id
			linked_session_id:  existing.linked_session_id
			wakeup_at:          wakeup_at
			wakeup_reason:      wakeup_reason
			created_at:         existing.created_at
			updated_at:         now
		}
	}
	store.publish_system_event('board.issue.wakeup_scheduled', EventData{
		status:  updated.status
		outcome: updated.wakeup_reason
	})
	return updated
}

pub fn (mut store Store) list_due_board_wakeups(as_of time.Time, project_id string) ![]BoardIssue {
	clean_project := project_id.trim_space()
	store.mu.lock()
	defer { store.mu.unlock() }
	ensure_kanban_board_schema_unlocked(&store.db)!
	rows := if clean_project.len > 0 {
		store.db.exec_param("SELECT id, project_id, title, body, status, priority, assignee_preset_id, linked_session_id, wakeup_at, wakeup_reason, created_at, updated_at FROM board_issues WHERE wakeup_at != '' AND project_id = ? ORDER BY wakeup_at ASC, created_at ASC, rowid ASC",
			clean_project)!
	} else {
		store.db.exec("SELECT id, project_id, title, body, status, priority, assignee_preset_id, linked_session_id, wakeup_at, wakeup_reason, created_at, updated_at FROM board_issues WHERE wakeup_at != '' ORDER BY wakeup_at ASC, created_at ASC, rowid ASC")!
	}
	cutoff_unix := as_of.as_utc().unix()
	mut due := []BoardIssue{}
	for row in rows {
		issue := board_issue_from_sqlite_row(row)
		parsed := time.parse_rfc3339(issue.wakeup_at) or { continue }
		if parsed.as_utc().unix() <= cutoff_unix {
			due << issue
		}
	}
	return due
}

fn decode_board_issue_patch(raw string) !BoardIssuePatch {
	root := json2.decode[json2.Any](raw) or { return error('Expected a JSON object') }
	if root !is map[string]json2.Any {
		return error('Expected a JSON object')
	}
	m := root as map[string]json2.Any
	mut project_id := ?string(none)
	if v := m['project_id'] {
		if v !is string {
			return error('project_id must be a string')
		}
		project_id = v as string
	}
	mut title := ?string(none)
	if v := m['title'] {
		if v !is string {
			return error('title must be a string')
		}
		title = v as string
	}
	mut body := ?string(none)
	if v := m['body'] {
		if v !is string {
			return error('body must be a string')
		}
		body = v as string
	}
	mut status := ?string(none)
	if v := m['status'] {
		if v !is string {
			return error('status must be a string')
		}
		status = v as string
	}
	mut priority := ?string(none)
	if v := m['priority'] {
		if v !is string {
			return error('priority must be a string')
		}
		priority = v as string
	}
	mut assignee_preset_id := ?string(none)
	if v := m['assignee_preset_id'] {
		if v !is string {
			return error('assignee_preset_id must be a string')
		}
		assignee_preset_id = v as string
	}
	mut linked_session_id := ?string(none)
	if v := m['linked_session_id'] {
		if v !is string {
			return error('linked_session_id must be a string')
		}
		linked_session_id = v as string
	}
	mut wakeup_at := ?string(none)
	if v := m['wakeup_at'] {
		if v !is string {
			return error('wakeup_at must be a string')
		}
		wakeup_at = v as string
	}
	mut wakeup_reason := ?string(none)
	if v := m['wakeup_reason'] {
		if v !is string {
			return error('wakeup_reason must be a string')
		}
		wakeup_reason = v as string
	}
	return BoardIssuePatch{
		project_id:         project_id
		title:              title
		body:               body
		status:             status
		priority:           priority
		assignee_preset_id: assignee_preset_id
		linked_session_id:  linked_session_id
		wakeup_at:          wakeup_at
		wakeup_reason:      wakeup_reason
	}
}

fn json_board_not_found(mut ctx Context, message string) veb.Result {
	ctx.res.set_status(.not_found)
	return ctx.json(APIError{
		error: message
	})
}

fn (app &App) handle_list_board_issues(mut ctx Context) veb.Result {
	project_id := ctx.query['project_id'] or { '' }
	status := ctx.query['status'] or { '' }
	mut store := app.store
	issues := store.list_board_issues(project_id, status) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(BoardIssuesResponse{
		ok:     true
		issues: issues
	})
}

fn (app &App) handle_create_board_issue(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_board_request_bytes {
		return json_request_error(mut ctx, 'Board issue request exceeds size limit')
	}
	input := json2.decode[CreateBoardIssueInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object for board issue')
	}
	mut store := app.store
	issue := store.create_board_issue(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(BoardIssueResponse{
		ok:    true
		issue: issue
	})
}

fn (app &App) handle_get_board_issue(mut ctx Context, id string) veb.Result {
	mut store := app.store
	issue := store.get_board_issue(id) or {
		if err.msg() == 'board issue not found' {
			return json_board_not_found(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(BoardIssueResponse{
		ok:    true
		issue: issue
	})
}

fn (app &App) handle_patch_board_issue(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_board_request_bytes {
		return json_request_error(mut ctx, 'Board issue patch exceeds size limit')
	}
	patch := decode_board_issue_patch(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut store := app.store
	res := store.update_board_issue(id, patch) or {
		if err.msg() == 'board issue not found' {
			return json_board_not_found(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(BoardIssueResponse{
		ok:               true
		issue:            res.issue
		wakeup_triggered: res.wakeup_triggered
	})
}

fn (app &App) handle_delete_board_issue(mut ctx Context, id string) veb.Result {
	mut store := app.store
	store.delete_board_issue(id) or {
		if err.msg() == 'board issue not found' {
			return json_board_not_found(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(BoardIssueDeleteResponse{
		ok:      true
		deleted: true
		id:      id.trim_space()
	})
}

fn (app &App) handle_list_board_issue_comments(mut ctx Context, id string) veb.Result {
	mut store := app.store
	comments := store.list_board_issue_comments(id) or {
		if err.msg() == 'board issue not found' {
			return json_board_not_found(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(BoardIssueCommentsResponse{
		ok:       true
		issue_id: id.trim_space()
		comments: comments
	})
}

fn (app &App) handle_create_board_issue_comment(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_board_request_bytes {
		return json_request_error(mut ctx, 'Comment request exceeds size limit')
	}
	input := json2.decode[CreateBoardIssueCommentInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object for board issue comment')
	}
	mut store := app.store
	res := store.add_board_issue_comment(id, input) or {
		if err.msg() == 'board issue not found' {
			return json_board_not_found(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(BoardIssueCommentResponse{
		ok:               true
		comment:          res.comment
		wakeup_triggered: res.wakeup_triggered
	})
}

fn (app &App) handle_schedule_board_issue_wakeup(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_board_request_bytes {
		return json_request_error(mut ctx, 'Wakeup request exceeds size limit')
	}
	input := if ctx.req.data.trim_space().len == 0 {
		ScheduleBoardIssueWakeupInput{}
	} else {
		json2.decode[ScheduleBoardIssueWakeupInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected a JSON object for board issue wakeup')
		}
	}
	mut store := app.store
	issue := store.schedule_board_issue_wakeup(id, input) or {
		if err.msg() == 'board issue not found' {
			return json_board_not_found(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(BoardIssueResponse{
		ok:               true
		issue:            issue
		wakeup_triggered: true
	})
}

fn (app &App) handle_list_due_board_wakeups(mut ctx Context) veb.Result {
	project_id := ctx.query['project_id'] or { '' }
	as_of_raw := ctx.query['as_of'] or { '' }.trim_space()
	as_of := if as_of_raw.len > 0 {
		time.parse_rfc3339(as_of_raw) or {
			return json_request_error(mut ctx, 'as_of must be a valid RFC 3339 timestamp')
		}
	} else {
		time.utc()
	}
	mut store := app.store
	wakeups := store.list_due_board_wakeups(as_of, project_id) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(BoardWakeupsResponse{
		ok:      true
		wakeups: wakeups
	})
}

fn (app &App) handle_get_board_workflow(mut ctx Context, project_id string) veb.Result {
	mut store := app.store
	wf := store.get_board_project_workflow(project_id) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(BoardWorkflowResponse{
		ok:       true
		workflow: wf
	})
}

fn (app &App) handle_put_board_workflow(mut ctx Context, project_id string) veb.Result {
	if ctx.req.data.len > max_board_request_bytes {
		return json_request_error(mut ctx, 'Workflow request exceeds size limit')
	}
	raw := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with steps array')
	}
	steps_any := raw['steps'] or {
		return json_request_error(mut ctx, 'steps array is required')
	}
	steps := json2.decode[[]BoardWorkflowStep](json2.encode(steps_any)) or {
		return json_request_error(mut ctx, 'steps must be an array of workflow step objects')
	}
	mut store := app.store
	wf := store.put_board_project_workflow(project_id, steps) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(BoardWorkflowResponse{
		ok:       true
		workflow: wf
	})
}

fn (app &App) handle_transition_board_issue(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_board_request_bytes {
		return json_request_error(mut ctx, 'Transition request exceeds size limit')
	}
	input := json2.decode[BoardIssueTransitionInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object for board issue transition')
	}
	mut store := app.store
	res := store.transition_board_issue(id, input) or {
		if err.msg() == 'board issue not found' {
			return json_board_not_found(mut ctx, err.msg())
		}
		if err.msg().starts_with('handoff_limit:') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

fn (app &App) handle_preview_board_issue_triggers(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_board_request_bytes {
		return json_request_error(mut ctx, 'Trigger preview request exceeds size limit')
	}
	input := if ctx.req.data.trim_space().len == 0 {
		BoardTriggerPreviewInput{}
	} else {
		json2.decode[BoardTriggerPreviewInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected a JSON object for trigger preview')
		}
	}
	mut store := app.store
	res := store.preview_board_issue_triggers(id, input) or {
		if err.msg() == 'board issue not found' {
			return json_board_not_found(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

fn (app &App) handle_mark_board_comment_read(mut ctx Context, id string, comment_id string) veb.Result {
	mut store := app.store
	comment := store.mark_board_comment_read_by_agent(id, comment_id) or {
		if err.msg().contains('not found') {
			return json_board_not_found(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(BoardIssueCommentResponse{
		ok:      true
		comment: comment
	})
}
