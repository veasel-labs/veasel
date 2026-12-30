module main

import db.sqlite
import json2
import math
import os
import strings
import sync
import time
import uuid

const max_session_history_page_size = 100
const max_global_operation_history_page_size = 100
const max_event_stream_page_size = 500
const max_retained_terminal_session_operations = 200
const max_retained_session_events = 5_000
const max_queued_session_operations_per_session = 32

pub struct Session {
pub:
	id         string
	title      string
	directory  string
	created_at string
	// Server-persisted choices (issue #689). preferred_* is empty when the
	// session follows the global default; prefs_version is the optimistic
	// concurrency token for PATCH /v1/sessions/:id.
	preferred_provider string
	preferred_model    string
	permission_mode    string = 'ask'
	prefs_version      int
	// The provider/model of the latest COMPLETED turn, read from
	// session_operations; empty until a turn has executed. Never the
	// preference: it is what actually ran.
	last_provider string
	last_model    string
	// Tree-structured session lineage (issue #894).
	parent_session_id string @[omitempty]
	parent_turn_index int    @[omitempty]
	branch_label      string @[omitempty]
	checkpoint_id     string @[omitempty]
	// Durable Person / harness runtime binding (migration 64).
	person_id      string             @[omitempty]
	harness        string             @[omitempty]
	custom_command string             @[omitempty]
	cli_flags      []string           @[omitempty]
	system_prompt  string             @[omitempty]
	permissions    ?PersonPermissions @[omitempty]
	skills         []string           @[omitempty]
	mcp_servers    []string           @[omitempty]
	budget         ?PersonBudget      @[omitempty]
	// Session kind ('workspace' | 'veasel_assistant', migration 68).
	session_kind string = 'workspace' @[json: 'session_kind']
	// Last activity timestamp (migration 74).
	updated_at string @[json: 'updated_at']
	// Canonical reasoning effort preference (migration 76).
	reasoning_effort string @[json: 'reasoning_effort']
}

const session_columns = "id, title, directory, created_at, preferred_provider, preferred_model, permission_mode, prefs_version, COALESCE((SELECT o.provider FROM session_operations o WHERE o.session_id = sessions.id AND o.status = 'completed' AND o.provider != '' ORDER BY o.rowid DESC LIMIT 1), ''), COALESCE((SELECT o.model FROM session_operations o WHERE o.session_id = sessions.id AND o.status = 'completed' AND o.provider != '' ORDER BY o.rowid DESC LIMIT 1), ''), parent_session_id, parent_turn_index, branch_label, checkpoint_id, person_id, harness, custom_command, cli_flags_json, system_prompt, permissions_json, skills_json, mcp_servers_json, budget_json, session_kind, COALESCE(NULLIF(updated_at, ''), created_at), reasoning_effort"

// latest_schema_version is the highest migration open_store applies. Tests
// compare against it instead of a literal so adding a migration never breaks
// them; keep it equal to the last `if current < N` block below.
const latest_schema_version = 76

// add_column_if_missing makes ADD COLUMN migrations re-runnable: a ledger row
// that was removed (tests, manual repair) must not fail on a duplicate column.
fn add_column_if_missing(db &sqlite.DB, table string, column string, ddl string) ! {
	rows := db.exec('PRAGMA table_info(${table})')!
	for row in rows {
		if row.val(1) == column {
			return
		}
	}
	db.exec('ALTER TABLE ${table} ADD COLUMN ${column} ${ddl}')!
}

fn sqlite_supports_fts5(db &sqlite.DB) bool {
	rows := db.exec('PRAGMA compile_options') or { return false }
	for row in rows {
		if row.val(0).trim_space().to_upper() == 'ENABLE_FTS5' {
			return true
		}
	}
	return false
}

fn sqlite_table_exists(db &sqlite.DB, table_name string) bool {
	rows := db.exec_param("SELECT 1 FROM sqlite_master WHERE type IN ('table', 'view') AND name = ?",
		table_name) or { return false }
	return rows.len > 0
}

fn sqlite_fts5_table_active(db &sqlite.DB, table_name string) bool {
	return sqlite_supports_fts5(db) && sqlite_table_exists(db, table_name)
}

fn sanitize_search_tokens(raw string) []string {
	mut tokens := []string{}
	for part in raw.fields() {
		mut clean := []u8{}
		for ch in part {
			if (ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`)
				|| (ch >= `0` && ch <= `9`) || ch in [`_`, `-`] {
				clean << ch
			}
		}
		if clean.len > 0 {
			tokens << clean.bytestr()
		}
	}
	return tokens
}

fn sanitize_fts5_query(raw string) string {
	tokens := sanitize_search_tokens(raw)
	if tokens.len == 0 {
		return ''
	}
	mut quoted := []string{cap: tokens.len}
	for tok in tokens {
		quoted << '"${tok}"*'
	}
	return quoted.join(' AND ')
}

fn append_like_token_filters(tokens []string, columns []string, mut filters []string, mut params []string) {
	for tok in tokens {
		escaped := tok.to_lower().replace('!', '!!').replace('%', '!%').replace('_', '!_')
		pattern := '%${escaped}%'
		mut clauses := []string{cap: columns.len}
		for col in columns {
			clauses << "LOWER(${col}) LIKE ? ESCAPE '!'"
			params << pattern
		}
		filters << '(${clauses.join(' OR ')})'
	}
}

const valid_session_permission_modes = ['ask', 'accept-edits', 'plan', 'bypass']
const valid_session_kinds = ['workspace', 'veasel_assistant']
const session_kind_workspace = 'workspace'
const session_kind_veasel_assistant = 'veasel_assistant'
const assistant_session_title = 'Veasel Management Assistant'

fn decode_session_string_array_json(raw string) []string {
	trimmed := raw.trim_space()
	if trimmed.len == 0 || trimmed == '[]' {
		return []string{}
	}
	return json2.decode[[]string](trimmed) or { []string{} }
}

fn decode_session_permissions_json(raw string) ?PersonPermissions {
	trimmed := raw.trim_space()
	if trimmed.len == 0 || trimmed == '{}' {
		return none
	}
	parsed := json2.decode[PersonPermissions](trimmed) or { return none }
	if parsed.allow_tools.len == 0 && parsed.deny_tools.len == 0 && parsed.allow_auto_edit == none
		&& parsed.allow_autonomous == none {
		return none
	}
	return parsed
}

fn decode_session_budget_json(raw string) ?PersonBudget {
	trimmed := raw.trim_space()
	if trimmed.len == 0 || trimmed == '{}' {
		return none
	}
	parsed := json2.decode[PersonBudget](trimmed) or { return none }
	if parsed.max_tokens == none && parsed.max_cost_usd == none && parsed.max_seconds == none {
		return none
	}
	return parsed
}

fn session_from_row(row sqlite.Row) Session {
	raw_kind := row.val(23).trim_space()
	session_kind := if raw_kind.len > 0 { raw_kind } else { session_kind_workspace }
	return Session{
		id:                 row.val(0)
		title:              row.val(1)
		directory:          row.val(2)
		created_at:         row.val(3)
		preferred_provider: row.val(4)
		preferred_model:    row.val(5)
		permission_mode:    row.val(6)
		prefs_version:      row.val(7).int()
		last_provider:      row.val(8)
		last_model:         row.val(9)
		parent_session_id:  row.val(10)
		parent_turn_index:  row.val(11).int()
		branch_label:       row.val(12)
		checkpoint_id:      row.val(13)
		person_id:          row.val(14)
		harness:            row.val(15)
		custom_command:     row.val(16)
		cli_flags:          decode_session_string_array_json(row.val(17))
		system_prompt:      row.val(18)
		permissions:        decode_session_permissions_json(row.val(19))
		skills:             decode_session_string_array_json(row.val(20))
		mcp_servers:        decode_session_string_array_json(row.val(21))
		budget:             decode_session_budget_json(row.val(22))
		session_kind:       session_kind
		updated_at:         row.val(24)
		reasoning_effort:   row.val(25)
	}
}

pub struct ChatTurn {
pub:
	id         int
	session_id string
	role       string
	content    string
	created_at string
}

pub struct SessionOperation {
pub:
	id                    string
	session_id            string
	status                string
	provider              string
	model                 string
	error                 string
	input_tokens          i64  @[omitempty]
	output_tokens         i64  @[omitempty]
	usage_reported        bool @[omitempty]
	cache_read_tokens     i64  @[omitempty]
	cache_creation_tokens i64  @[omitempty]
	cache_reported        bool @[omitempty]
	reasoning_tokens      i64  @[omitempty]
	reasoning_reported    bool @[omitempty]
	created_at            string
	updated_at            string
	// What admission resolved for this turn (explicit per-turn override >
	// session preference > global default). provider/model above stay the
	// values the turn actually executed with.
	resolved_provider string @[omitempty]
	resolved_model    string @[omitempty]
	permission_mode   string @[omitempty]
	target_source     string @[omitempty]
	// Durable outcome (see turn_outcome.v); empty for turns recorded before
	// migration 32, whose truth is status alone.
	outcome         string @[omitempty]
	outcome_summary string @[omitempty]
	outcome_facts   TurnOutcomeFacts
}

pub struct GlobalSessionOperation {
pub:
	operation     SessionOperation
	session_title string
}

pub struct GlobalSessionOperationsPage {
pub mut:
	operations  []GlobalSessionOperation
	next_before string @[omitempty]
}

// SessionUsageSummary aggregates adapter-reported tokens for one session.
// Cost is never estimated here. Cache and reasoning counters are provider-reported only.
pub struct GlobalUsageSummary {
pub:
	sessions              int
	completed_turns       int
	reported_turns        int
	input_tokens          i64
	output_tokens         i64
	usage_reported        bool
	cache_read_tokens     i64
	cache_creation_tokens i64
	cache_reported        bool
	reasoning_tokens      i64
	reasoning_reported    bool
	allowance_usd         f64
	allowance_reported    bool
	cost                  string = 'unavailable'
	models                []GlobalUsageModelSummary
}

// GlobalUsageModelSummary contains durable, provider-reported usage grouped by
// provider and model. Cost remains unavailable unless every reported turn in
// the group can be priced from the pinned schedule.
pub struct GlobalUsageModelSummary {
pub:
	provider                 string
	model                    string
	completed_turns          int
	reported_turns           int
	input_tokens             i64
	output_tokens            i64
	cache_read_tokens        i64
	cache_creation_tokens    i64
	cache_reported           bool
	cache_reported_turns     int
	reasoning_tokens         i64
	reasoning_reported       bool
	reasoning_reported_turns int
	cost                     string = 'unavailable'
}

pub struct SessionUsageSummary {
pub:
	session_id            string
	completed_turns       int
	reported_turns        int
	input_tokens          i64
	output_tokens         i64
	usage_reported        bool
	cache_read_tokens     i64
	cache_creation_tokens i64
	cache_reported        bool
	reasoning_tokens      i64
	reasoning_reported    bool
	allowance_usd         f64
	allowance_reported    bool
	cost                  string = 'unavailable'
}

struct SessionInput {
pub:
	title      string
	directory  string
	project_id string @[json: 'project_id'; omitempty]
	// Optional initial choices. The API validates them before they reach the
	// store; bypass additionally requires confirm_bypass and is audited.
	preferred_provider string
	preferred_model    string
	permission_mode    string
	reasoning_effort   string @[json: 'reasoning_effort'; omitempty]
	confirm_bypass     bool
	person_id          string             @[omitempty]
	harness            string             @[omitempty]
	custom_command     string             @[omitempty]
	cli_flags          []string           @[omitempty]
	system_prompt      string             @[omitempty]
	permissions        ?PersonPermissions @[omitempty]
	skills             []string           @[omitempty]
	mcp_servers        []string           @[omitempty]
	budget             ?PersonBudget      @[omitempty]
	session_kind       string             @[json: 'session_kind'; omitempty]
}

struct Event {
pub:
	id         int
	type       string
	session_id string
	created_at string
	data       EventData
}

struct EventData {
pub:
	operation_id                   string @[omitempty]
	permission_mode                string @[omitempty]
	outcome                        string @[omitempty]
	delta                          string @[omitempty]
	status                         string @[omitempty]
	provider                       string @[omitempty]
	model                          string @[omitempty]
	reasoning_effort               string @[omitempty]
	error                          string @[omitempty]
	input_tokens                   i64    @[omitempty]
	output_tokens                  i64    @[omitempty]
	usage_reported                 bool   @[omitempty]
	cache_read_tokens              i64    @[omitempty]
	cache_creation_tokens          i64    @[omitempty]
	cache_reported                 bool   @[omitempty]
	reasoning_tokens               i64    @[omitempty]
	reasoning_reported             bool   @[omitempty]
	compaction_bytes_before        int    @[omitempty]
	compaction_bytes_after         int    @[omitempty]
	compaction_token_bound_before  int    @[omitempty]
	compaction_token_bound_after   int    @[omitempty]
	compaction_summarized_messages int    @[omitempty]
	compaction_kept_messages       int    @[omitempty]
	compaction_reason              string @[omitempty]
	compaction_untrusted           bool   @[omitempty]
	compaction_summary_preview     string @[omitempty]
	compaction_summarizer_mode     string @[omitempty]
	compaction_usage_reported      bool   @[omitempty]
	compaction_input_tokens        i64    @[omitempty]
	compaction_output_tokens       i64    @[omitempty]
	repository_map_bytes           int    @[omitempty]
	repository_map_token_bound     int    @[omitempty]
	repository_map_budget_bytes    int    @[omitempty]
	repository_map_file_count      int    @[omitempty]
	repository_map_symbol_count    int    @[omitempty]
	repository_map_truncated       bool   @[omitempty]
	repository_map_injected        bool   @[omitempty]
	repository_map_untrusted       bool   @[omitempty]
	repository_map_preview         string @[omitempty]
	subagent_run_id                string @[omitempty]
	subagent_status                string @[omitempty]
	subagent_untrusted             bool   @[omitempty]
	teamwork_id                    string @[omitempty]
	teamwork_status                string @[omitempty]
	teamwork_phase                 string @[omitempty]
	teamwork_member                string @[omitempty]
	teamwork_task_id               string @[omitempty]
	teamwork_stage                 string @[omitempty]
	refinery_status                string @[omitempty]
	refinery_branch                string @[omitempty]
	diff_comment_id                string @[omitempty]
	studio_id                      string @[omitempty]
	person_id                      string @[omitempty]
	person_session_id              string @[omitempty]
	intent_id                      string @[omitempty]
	creative_project_id            string @[omitempty]
	render_job_id                  string @[omitempty]
	campaign_id                    string @[omitempty]
	loop_id                        string @[omitempty]
	project_id                     string @[omitempty]
	attention_id                   string @[omitempty]
	artifact_id                    string @[omitempty]
	feedback_id                    string @[omitempty]
	steering_id                    string @[omitempty]
	activity_id                    int    @[omitempty]
	tool_call_id                   string @[omitempty]
	tool_name                      string @[omitempty]
	tool_kind                      string @[omitempty]
	tool_title                     string @[omitempty]
	tool_ok                        bool   @[omitempty]
	tool_output_preview            string @[omitempty]
	parent_item_id                 string @[omitempty]
	steering_channel               string @[omitempty]
}

pub struct SessionPluginSkill {
pub:
	plugin_name string
	skill_name  string
}

pub struct SessionPluginMCPServer {
pub:
	plugin_name            string
	server_name            string
	workspace_write_access bool
}

@[heap]
struct Store {
mut:
	mu                           sync.Mutex
	db                           sqlite.DB
	path                         string
	event_bus                    &EventBus = unsafe { nil }
	active_subagent_preparations map[string]bool
	// When > 0, overrides max_retained_terminal_session_operations (tests only).
	terminal_ops_retention_limit int
	// When > 0, overrides max_retained_session_events (tests only).
	session_events_retention_limit int
}

struct InterruptedWorkspaceEdit {
	id          string
	path        string
	root        string
	create_file bool
}

// Every open failure must name the store file and the recovery path:
// "unable to configure SQLite journal mode" alone leaves users with no
// idea which file is corrupt or that moving it aside starts fresh (the
// file itself is never modified or deleted on failure).
fn open_store(path string) !&Store {
	return open_store_at(path) or {
		if path == ':memory:' {
			return err
		}
		return error('unable to open the session store at ${path}: ${err.msg()}. The file may be corrupt or locked by another process; move it aside to start with a fresh store (existing sessions are stored in it)')
	}
}

fn open_store_at(path string) !&Store {
	if path != ':memory:' {
		ensure_directory(os.dir(path))!
	}
	mut db := sqlite.connect(path)!
	if db.busy_timeout(5000) != sqlite.sqlite_ok {
		db.close() or {}
		return error('unable to configure SQLite busy timeout')
	}
	db.exec('PRAGMA journal_mode=WAL') or {
		db.close() or {}
		return error('unable to configure SQLite journal mode')
	}
	// NORMAL with WAL is the usual durable+fast setting; FULL (default) fsyncs
	// more aggressively than agent-session write patterns need.
	db.synchronization_mode(.normal) or {
		db.close() or {}
		return error('unable to configure SQLite synchronous mode')
	}
	db.exec('PRAGMA cache_size=-16000') or {
		db.close() or {}
		return error('unable to configure SQLite cache size')
	}
	db.exec('PRAGMA temp_store=MEMORY') or {
		db.close() or {}
		return error('unable to configure SQLite temp store')
	}
	db.exec('PRAGMA foreign_keys=ON') or {
		db.close() or {}
		return error('unable to enable SQLite foreign keys')
	}
	db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)') or {
		db.close() or {}
		return error('unable to initialize migration ledger')
	}
	current := db.q_int('SELECT COALESCE(MAX(version), 0) FROM schema_migrations') or {
		db.close() or {}
		return error('unable to read migration version')
	}
	if current < 1 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin database migration')
		}
		db.exec('CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT NOT NULL, directory TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create sessions table')
		}
		db.exec('CREATE TABLE events (id INTEGER PRIMARY KEY AUTOINCREMENT, type TEXT NOT NULL, session_id TEXT NOT NULL REFERENCES sessions(id), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create events table')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (1)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record initial migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit initial migration')
		}
	}
	if current < 2 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin chat history migration')
		}
		db.exec("CREATE TABLE messages (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id), role TEXT NOT NULL CHECK (role IN ('user', 'assistant')), content TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create messages table')
		}
		db.exec('CREATE INDEX messages_session_id_id ON messages(session_id, id)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index chat history')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (2)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record chat history migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit chat history migration')
		}
	}
	if current < 3 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin plugin skill migration')
		}
		db.exec('CREATE TABLE session_plugin_skills (session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, plugin_name TEXT NOT NULL, skill_name TEXT NOT NULL, enabled_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (session_id, plugin_name, skill_name))') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create session plugin skill table')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (3)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record plugin skill migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit plugin skill migration')
		}
	}
	if current < 4 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin workspace edit migration')
		}
		db.exec("CREATE TABLE workspace_edits (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, path TEXT NOT NULL, expected_hash TEXT NOT NULL, content TEXT NOT NULL, diff TEXT NOT NULL, create_file INTEGER NOT NULL CHECK (create_file IN (0, 1)), status TEXT NOT NULL CHECK (status IN ('pending', 'applying', 'applied', 'rejected', 'conflict', 'interrupted')), reviewed_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create workspace edit table')
		}
		db.exec('CREATE INDEX workspace_edits_session_created ON workspace_edits (session_id, created_at, id)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index workspace edits')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (4)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record workspace edit migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit workspace edit migration')
		}
	}
	if current < 5 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin plugin MCP trust migration')
		}
		db.exec('CREATE TABLE session_plugin_mcp_servers (session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, plugin_name TEXT NOT NULL, server_name TEXT NOT NULL, trusted_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (session_id, plugin_name, server_name))') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create session plugin MCP trust table')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (5)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record plugin MCP trust migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit plugin MCP trust migration')
		}
	}
	if current < 6 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin shell command migration')
		}
		db.exec("CREATE TABLE shell_commands (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, command TEXT NOT NULL, cwd TEXT NOT NULL, timeout_seconds INTEGER NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'timed_out', 'output_limited', 'rejected', 'uncertain')), exit_code INTEGER NOT NULL DEFAULT -1, output TEXT NOT NULL DEFAULT '', reviewed_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create shell command table')
		}
		db.exec('CREATE INDEX shell_commands_session_created ON shell_commands (session_id, created_at, id)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index shell commands')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (6)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record shell command migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit shell command migration')
		}
	}
	if current < 7 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin streaming event migration')
		}
		db.exec("ALTER TABLE events ADD COLUMN data TEXT NOT NULL DEFAULT '{}'") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add streaming event data')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (7)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record streaming event migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit streaming event migration')
		}
	}
	if current < 8 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin MCP tool approval migration')
		}
		db.exec("CREATE TABLE plugin_mcp_tool_calls (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, operation_id TEXT NOT NULL, plugin_name TEXT NOT NULL, server_name TEXT NOT NULL, tool_name TEXT NOT NULL, arguments TEXT NOT NULL, status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'running', 'completed', 'rejected', 'failed', 'cancelled', 'uncertain')), reviewed_at TEXT, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create MCP tool approval table')
		}
		db.exec('CREATE INDEX plugin_mcp_tool_calls_session_created ON plugin_mcp_tool_calls (session_id, created_at, id)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index MCP tool approvals')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (8)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record MCP tool approval migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit MCP tool approval migration')
		}
	}
	if current < 9 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin durable operation migration')
		}
		db.exec("CREATE TABLE session_operations (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, status TEXT NOT NULL CHECK (status IN ('running', 'cancelling', 'completed', 'failed', 'cancelled', 'uncertain')), provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create session operation table')
		}
		db.exec('CREATE INDEX session_operations_session_created ON session_operations (session_id, created_at, id)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index session operations')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (9)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record durable operation migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit durable operation migration')
		}
	}
	if current < 10 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin event lookup index migration')
		}
		db.exec('CREATE INDEX events_session_type_id ON events (session_id, type, id)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index session event lookups')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (10)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record event lookup index migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit event lookup index migration')
		}
	}
	if current < 11 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin operation trace migration')
		}
		db.exec('CREATE TABLE operation_traces (operation_id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, trajectory_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create operation trace table')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (11)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record operation trace migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit operation trace migration')
		}
	}
	if current < 12 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin operation usage migration')
		}
		// Provider-reported token totals only. Cost stays unavailable until Veasel
		// cost uses the pinned schedule only; never invent rates here.
		db.exec('ALTER TABLE session_operations ADD COLUMN input_tokens INTEGER NOT NULL DEFAULT 0') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add operation input token column')
		}
		db.exec('ALTER TABLE session_operations ADD COLUMN output_tokens INTEGER NOT NULL DEFAULT 0') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add operation output token column')
		}
		db.exec('ALTER TABLE session_operations ADD COLUMN usage_reported INTEGER NOT NULL DEFAULT 0 CHECK (usage_reported IN (0, 1))') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add operation usage flag column')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (12)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record operation usage migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit operation usage migration')
		}
	}
	if current < 13 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin durable queue migration')
		}
		// Rebuild so CHECK accepts queued and request_json survives restarts for
		// jobs that never claimed a worker. Running work still fails closed.
		db.exec("CREATE TABLE session_operations_v13 (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'cancelling', 'completed', 'failed', 'cancelled', 'uncertain')), provider TEXT NOT NULL DEFAULT '', model TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', request_json TEXT NOT NULL DEFAULT '', input_tokens INTEGER NOT NULL DEFAULT 0, output_tokens INTEGER NOT NULL DEFAULT 0, usage_reported INTEGER NOT NULL DEFAULT 0 CHECK (usage_reported IN (0, 1)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create durable queue operation table')
		}
		db.exec("INSERT INTO session_operations_v13 (id, session_id, status, provider, model, error, request_json, input_tokens, output_tokens, usage_reported, created_at, updated_at) SELECT id, session_id, status, provider, model, error, '', input_tokens, output_tokens, usage_reported, created_at, updated_at FROM session_operations") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to copy session operations for durable queue')
		}
		db.exec('DROP TABLE session_operations') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to replace session operations table')
		}
		db.exec('ALTER TABLE session_operations_v13 RENAME TO session_operations') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to rename durable queue operation table')
		}
		db.exec('CREATE INDEX session_operations_session_created ON session_operations (session_id, created_at, id)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index session operations after durable queue migration')
		}
		db.exec('CREATE INDEX session_operations_status_created ON session_operations (status, created_at, id)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index queued session operations')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (13)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record durable queue migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit durable queue migration')
		}
	}
	if current < 14 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin prompt-cache usage migration')
		}
		// Provider-reported cache counters only. Absent keys stay unreported;
		// never invent cache hits or savings percentages.
		db.exec('ALTER TABLE session_operations ADD COLUMN cache_read_tokens INTEGER NOT NULL DEFAULT 0') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add operation cache read token column')
		}
		db.exec('ALTER TABLE session_operations ADD COLUMN cache_creation_tokens INTEGER NOT NULL DEFAULT 0') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add operation cache creation token column')
		}
		db.exec('ALTER TABLE session_operations ADD COLUMN cache_reported INTEGER NOT NULL DEFAULT 0 CHECK (cache_reported IN (0, 1))') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add operation cache usage flag column')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (14)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record prompt-cache usage migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit prompt-cache usage migration')
		}
	}
	if current < 15 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin reasoning usage migration')
		}
		// Provider-reported reasoning/thinking counters only. Absent keys stay
		// unreported; never invent reasoning tokens.
		db.exec('ALTER TABLE session_operations ADD COLUMN reasoning_tokens INTEGER NOT NULL DEFAULT 0') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add operation reasoning token column')
		}
		db.exec('ALTER TABLE session_operations ADD COLUMN reasoning_reported INTEGER NOT NULL DEFAULT 0 CHECK (reasoning_reported IN (0, 1))') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add operation reasoning usage flag column')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (15)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record reasoning usage migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit reasoning usage migration')
		}
	}
	if current < 16 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin session skill invoke migration')
		}
		db.exec('CREATE TABLE session_skill_invokes (id INTEGER PRIMARY KEY AUTOINCREMENT, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, plugin_name TEXT NOT NULL, skill_name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create session skill invoke table')
		}
		db.exec('CREATE INDEX session_skill_invokes_session_id ON session_skill_invokes (session_id, id)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index session skill invokes')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (16)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record session skill invoke migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit session skill invoke migration')
		}
	}
	if current < 17 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin global operation history migration')
		}
		db.exec('CREATE INDEX session_operations_created_id ON session_operations (created_at, id)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index global operation history')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (17)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record global operation history migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit global operation history migration')
		}
	}
	if current < 18 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin provider billing migration')
		}
		for statement in [
			'ALTER TABLE session_operations ADD COLUMN provider_cost_usd REAL NOT NULL DEFAULT 0',
			'ALTER TABLE session_operations ADD COLUMN provider_cost_reported INTEGER NOT NULL DEFAULT 0 CHECK (provider_cost_reported IN (0, 1))',
			'ALTER TABLE session_operations ADD COLUMN allowance_usd REAL NOT NULL DEFAULT 0',
			'ALTER TABLE session_operations ADD COLUMN allowance_reported INTEGER NOT NULL DEFAULT 0 CHECK (allowance_reported IN (0, 1))',
		] {
			db.exec(statement) or {
				db.rollback() or {}
				db.close() or {}
				return error('unable to add provider billing columns')
			}
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (18)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record provider billing migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit provider billing migration')
		}
	}
	if current < 19 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin queued operation ordering migration')
		}
		db.exec('ALTER TABLE session_operations ADD COLUMN queue_order INTEGER NOT NULL DEFAULT 0') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add queued operation ordering')
		}
		// Backfill existing rows once; future queue ordering no longer depends
		// on second-resolution timestamps, UUIDs, or mutable SQLite rowids.
		db.exec('UPDATE session_operations SET queue_order = rowid') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to backfill queued operation ordering')
		}
		db.exec('CREATE INDEX session_operations_queue_order ON session_operations (session_id, queue_order)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index queued operation ordering')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (19)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record queued operation ordering migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit queued operation ordering migration')
		}
	}
	if current < 20 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin child agent run migration')
		}
		db.exec("CREATE TABLE subagent_runs (id TEXT PRIMARY KEY, request_id TEXT NOT NULL, parent_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, parent_operation_id TEXT NOT NULL, child_session_id TEXT NOT NULL UNIQUE REFERENCES sessions(id) ON DELETE CASCADE, agent_id TEXT NOT NULL, requested_title TEXT NOT NULL, requested_directory TEXT NOT NULL, depth INTEGER NOT NULL CHECK (depth BETWEEN 1 AND 2), status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'uncertain')), result TEXT NOT NULL DEFAULT '', error TEXT NOT NULL DEFAULT '', outcome_claimed INTEGER NOT NULL DEFAULT 0 CHECK (outcome_claimed IN (0, 1)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, UNIQUE (parent_session_id, parent_operation_id, request_id))") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create child agent run ledger')
		}
		db.exec('CREATE INDEX subagent_runs_parent_status ON subagent_runs (parent_session_id, status, created_at)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index child agent runs')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (20)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record child agent run migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit child agent run migration')
		}
	}
	if current < 21 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin child agent cancellation migration')
		}
		db.exec('ALTER TABLE subagent_runs ADD COLUMN cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1))') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add child agent cancellation state')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (21)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record child agent cancellation migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit child agent cancellation migration')
		}
	}
	if current < 22 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin child workspace readiness migration')
		}
		db.exec('ALTER TABLE subagent_runs ADD COLUMN workspace_ready INTEGER NOT NULL DEFAULT 1 CHECK (workspace_ready IN (0, 1))') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add child workspace readiness state')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (22)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record child workspace readiness migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit child workspace readiness migration')
		}
	}
	if current < 23 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin child workspace start migration')
		}
		db.exec('ALTER TABLE subagent_runs ADD COLUMN workspace_started INTEGER NOT NULL DEFAULT 1 CHECK (workspace_started IN (0, 1))') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add child workspace start state')
		}
		db.exec("UPDATE subagent_runs SET workspace_started = 0 WHERE status = 'queued'") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to initialize queued child workspace start state')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (23)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record child workspace start migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit child workspace start migration')
		}
	}
	if current < 24 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin child outcome recovery index migration')
		}
		db.exec("CREATE INDEX subagent_runs_unclaimed_outcome ON subagent_runs (id, parent_session_id, parent_operation_id, status) WHERE outcome_claimed = 0 AND status IN ('completed', 'failed', 'cancelled', 'uncertain')") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index unclaimed child outcomes')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (24)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record child outcome recovery index migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit child outcome recovery index migration')
		}
	}
	if current < 25 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin delivered child workspace cleanup migration')
		}
		db.exec("ALTER TABLE subagent_runs ADD COLUMN workspace_base_commit TEXT NOT NULL DEFAULT ''") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add child workspace snapshot')
		}
		db.exec("CREATE INDEX subagent_runs_delivered_workspace_cleanup ON subagent_runs (id) WHERE workspace_started = 1 AND workspace_ready = 1 AND outcome_claimed = 1 AND status IN ('completed', 'failed', 'cancelled', 'uncertain')") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index delivered child workspace cleanup')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (25)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record delivered child workspace cleanup migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit delivered child workspace cleanup migration')
		}
	}
	if current < 26 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin child provider target migration')
		}
		for statement in [
			"ALTER TABLE subagent_runs ADD COLUMN target_provider TEXT NOT NULL DEFAULT ''",
			"ALTER TABLE subagent_runs ADD COLUMN target_model TEXT NOT NULL DEFAULT ''",
			"ALTER TABLE subagent_runs ADD COLUMN provider TEXT NOT NULL DEFAULT ''",
			"ALTER TABLE subagent_runs ADD COLUMN model TEXT NOT NULL DEFAULT ''",
			"ALTER TABLE subagent_runs ADD COLUMN task TEXT NOT NULL DEFAULT ''",
			"ALTER TABLE subagent_runs ADD COLUMN child_operation_id TEXT NOT NULL DEFAULT ''",
		] {
			db.exec(statement) or {
				db.rollback() or {}
				db.close() or {}
				return error('unable to add child provider target')
			}
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (26)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record child provider target migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit child provider target migration')
		}
	}
	if current < 27 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin context handoff retention migration')
		}
		db.exec('CREATE TABLE context_handoffs (session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, next_operation_id TEXT NOT NULL, artifact_json TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (session_id, next_operation_id))') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create context handoff table')
		}
		db.exec('CREATE INDEX context_handoffs_session_created ON context_handoffs (session_id, created_at)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index context handoffs')
		}
		legacy_handoffs := db.exec_param_many('SELECT session_id, created_at, data FROM events WHERE type = ? ORDER BY id ASC', [
			context_handoff_event_type,
		]) or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to inspect legacy context handoff events')
		}
		for row in legacy_handoffs {
			event_data := json2.decode[EventData](row.val(2)) or { continue }
			artifact := json2.decode[ContextHandoffArtifact](event_data.delta) or { continue }
			if artifact.session_id != row.val(0) || artifact.next_operation_id.len == 0 {
				continue
			}
			_ = db.exec_param_many('INSERT OR IGNORE INTO context_handoffs (session_id, next_operation_id, artifact_json, created_at) VALUES (?, ?, ?, ?)', [
				artifact.session_id,
				artifact.next_operation_id,
				event_data.delta,
				row.val(1),
			]) or {
				db.rollback() or {}
				db.close() or {}
				return error('unable to preserve legacy context handoff')
			}
			_ = db.exec_param_many('DELETE FROM context_handoffs WHERE session_id = ? AND rowid NOT IN (SELECT rowid FROM context_handoffs WHERE session_id = ? ORDER BY created_at DESC, rowid DESC LIMIT ?)', [
				artifact.session_id,
				artifact.session_id,
				max_retained_context_handoffs_per_session.str(),
			]) or {
				db.rollback() or {}
				db.close() or {}
				return error('unable to bound retained context handoffs')
			}
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (27)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record context handoff retention migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit context handoff retention migration')
		}
	}
	if current < 28 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin agent token budget migration')
		}
		db.exec("CREATE TABLE agent_token_budget_reservations (id TEXT PRIMARY KEY, root_session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, reserved_tokens INTEGER NOT NULL CHECK (reserved_tokens > 0), accounted_tokens INTEGER NOT NULL CHECK (accounted_tokens >= 0), status TEXT NOT NULL CHECK (status IN ('reserved', 'settled', 'uncertain', 'released')), actual_tokens INTEGER NOT NULL DEFAULT 0 CHECK (actual_tokens >= 0), usage_reported INTEGER NOT NULL DEFAULT 0 CHECK (usage_reported IN (0, 1)), reported_cost_usd REAL NOT NULL DEFAULT 0 CHECK (reported_cost_usd >= 0), cost_reported INTEGER NOT NULL DEFAULT 0 CHECK (cost_reported IN (0, 1)), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create agent token budget ledger')
		}
		db.exec('CREATE INDEX agent_token_budget_parent_status ON agent_token_budget_reservations (root_session_id, status)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index parent agent token budget ledger')
		}
		db.exec('CREATE INDEX agent_token_budget_child_status ON agent_token_budget_reservations (session_id, status)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index child agent token budget ledger')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (28)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record agent token budget migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit agent token budget migration')
		}
	}
	if current < 29 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin CLI tool approvals migration')
		}
		db.exec("CREATE TABLE cli_tool_approvals (id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, request_id TEXT NOT NULL, tool_name TEXT NOT NULL, input_json TEXT NOT NULL DEFAULT '{}', status TEXT NOT NULL CHECK (status IN ('pending', 'approved', 'denied', 'expired')), created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP)") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create CLI tool approvals table')
		}
		db.exec('CREATE INDEX cli_tool_approvals_session_status ON cli_tool_approvals (session_id, status)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to index CLI tool approvals')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (29)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record CLI tool approvals migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit CLI tool approvals migration')
		}
	}
	if current < 30 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin CLI session resume migration')
		}
		db.exec('CREATE TABLE session_cli_resume (session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE, provider TEXT NOT NULL, cli_session_id TEXT NOT NULL, updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (session_id, provider))') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to create CLI session resume table')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (30)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record CLI session resume migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit CLI session resume migration')
		}
	}
	if current < 31 {
		// Server-persisted per-session choices (issue #689). Every column is
		// added with a default so rows written by v30 stay valid and a v30
		// binary can still read, and write, a v31 database: it simply ignores
		// the new columns. The resolved_* / permission_mode / target_source
		// columns stamp what each turn was admitted with.
		db.begin() or {
			db.close() or {}
			return error('unable to begin session preferences migration')
		}
		for column in [
			['sessions', 'preferred_provider', "TEXT NOT NULL DEFAULT ''"],
			['sessions', 'preferred_model', "TEXT NOT NULL DEFAULT ''"],
			['sessions', 'permission_mode',
				"TEXT NOT NULL DEFAULT 'ask' CHECK (permission_mode IN ('ask', 'accept-edits', 'plan', 'bypass'))"],
			['sessions', 'prefs_version', 'INTEGER NOT NULL DEFAULT 0'],
			['session_operations', 'resolved_provider', "TEXT NOT NULL DEFAULT ''"],
			['session_operations', 'resolved_model', "TEXT NOT NULL DEFAULT ''"],
			['session_operations', 'permission_mode', "TEXT NOT NULL DEFAULT ''"],
			['session_operations', 'target_source', "TEXT NOT NULL DEFAULT ''"],
		] {
			add_column_if_missing(db, column[0], column[1], column[2]) or {
				db.rollback() or {}
				db.close() or {}
				return error('unable to add session preference columns')
			}
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (31)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record session preferences migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit session preferences migration')
		}
	}
	if current < 32 {
		// Durable per-turn outcome (epic #689, item B). `status` stays the
		// lifecycle (queued..uncertain); `outcome` records what the turn did,
		// derived from recorded facts. Additive columns, no table rebuild: a
		// rebuild of session_operations would have to recreate its indexes and
		// every statement that reads it just to widen a CHECK, while a new
		// column with its own CHECK leaves `status` untouched, so older
		// binaries and clients keep working unchanged.
		db.begin() or {
			db.close() or {}
			return error('unable to begin turn outcome migration')
		}
		for column in [
			['outcome',
				"TEXT NOT NULL DEFAULT '' CHECK (outcome IN ('', 'completed', 'completed_with_denials', 'partial', 'failed', 'cancelled', 'uncertain'))"],
			['outcome_detail', "TEXT NOT NULL DEFAULT ''"],
		] {
			add_column_if_missing(db, 'session_operations', column[0], column[1]) or {
				db.rollback() or {}
				db.close() or {}
				return error('unable to add turn outcome columns')
			}
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (32)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record turn outcome migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit turn outcome migration')
		}
	}
	if current < 33 {
		// Dollar-ceiling reservations (#637): the worst-case schedule bound
		// priced at reservation time, so cumulative spend can be enforced
		// before dispatch and unknown cost is never estimated after the fact.
		db.begin() or {
			db.close() or {}
			return error('unable to begin agent cost budget migration')
		}
		add_column_if_missing(db, 'agent_token_budget_reservations', 'reserved_cost_usd',
			'REAL NOT NULL DEFAULT 0') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add agent cost budget column')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (33)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record agent cost budget migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit agent cost budget migration')
		}
	}
	if current < 34 {
		// MCP workspace writes must be an explicit session trust scope. Existing
		// trusted servers migrate with no workspace access and keep their prior
		// PLUGIN_ROOT/PLUGIN_DATA sandbox behavior.
		db.begin() or {
			db.close() or {}
			return error('unable to begin MCP workspace trust-scope migration')
		}
		add_column_if_missing(db, 'session_plugin_mcp_servers', 'workspace_write_access',
			'INTEGER NOT NULL DEFAULT 0 CHECK (workspace_write_access IN (0, 1))') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to add MCP workspace trust-scope column')
		}
		db.exec('INSERT INTO schema_migrations (version) VALUES (34)') or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record MCP workspace trust-scope migration')
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit MCP workspace trust-scope migration')
		}
	}
	if current < 35 {
		migrate_goal_admissions(mut db) or {
			db.close() or {}
			return error('unable to migrate goal admissions: ${err}')
		}
	}
	if current < 36 {
		migrate_goal_task_state(mut db) or {
			db.close() or {}
			return error('unable to migrate goal task state: ${err}')
		}
	} else if current < 37 {
		migrate_goal_task_state(mut db) or {
			db.close() or {}
			return error('unable to migrate goal task operation links: ${err}')
		}
	}
	if current < 38 {
		migrate_goal_task_session_operation_index(mut db) or {
			db.close() or {}
			return error('unable to index goal task session operations: ${err}')
		}
	}
	if current < 39 {
		migrate_goal_task_workspaces(mut db) or {
			db.close() or {}
			return error('unable to migrate goal task workspaces: ${err}')
		}
	}
	if current < 40 {
		migrate_goal_task_verifying_state(mut db) or {
			db.close() or {}
			return error('unable to migrate goal task verifying state: ${err}')
		}
	}
	if current < 41 {
		migrate_goal_task_attempt_deadline_leases(mut db) or {
			db.close() or {}
			return error('unable to migrate goal task attempt deadline leases: ${err}')
		}
	}
	if current < 42 {
		migrate_goal_task_verification_leases(mut db) or {
			db.close() or {}
			return error('unable to migrate goal task verification leases: ${err}')
		}
	}
	if current < 43 {
		migrate_goal_task_verification_receipts(mut db) or {
			db.close() or {}
			return error('unable to migrate goal task verification receipts: ${err}')
		}
	}
	if current < 44 {
		migrate_goal_task_verified_state(mut db) or {
			db.close() or {}
			return error('unable to migrate verified goal task state: ${err}')
		}
	}
	if current < 45 {
		migrate_goal_task_acceptances(mut db) or {
			db.close() or {}
			return error('unable to migrate goal task acceptances: ${err}')
		}
	}
	if current < 46 {
		migrate_teamwork(mut db) or {
			db.close() or {}
			return error('unable to migrate teamwork tables: ${err}')
		}
	}
	if current < 47 {
		migrate_session_tree(mut db) or {
			db.close() or {}
			return error('unable to migrate session tree tables: ${err}')
		}
	}
	if current < 48 {
		migrate_mobile_control_plane(mut db) or {
			db.close() or {}
			return error('unable to migrate mobile control plane tables: ${err}')
		}
	}
	if current < 49 {
		migrate_task_ledger_and_symbol_locks(mut db) or {
			db.close() or {}
			return error('unable to migrate task ledger and symbol lock tables: ${err}')
		}
	}
	if current < 50 {
		migrate_refinery_and_verification(mut db) or {
			db.close() or {}
			return error('unable to migrate refinery and verification tables: ${err}')
		}
	}
	if current < 51 {
		migrate_studio_profiles(mut db) or {
			db.close() or {}
			return error('unable to migrate studio profiles tables: ${err}')
		}
	}
	if current < 52 {
		migrate_person_sessions(mut db) or {
			db.close() or {}
			return error('unable to migrate person sessions tables: ${err}')
		}
	}
	if current < 53 {
		migrate_intents(mut db) or {
			db.close() or {}
			return error('unable to migrate intents tables: ${err}')
		}
	}
	if current < 54 {
		migrate_creative_studio(mut db) or {
			db.close() or {}
			return error('unable to migrate creative studio tables: ${err}')
		}
	}
	if current < 55 {
		migrate_social_and_loops(mut db) or {
			db.close() or {}
			return error('unable to migrate social and loops tables: ${err}')
		}
	}
	if current < 56 {
		migrate_universal_projects(mut db) or {
			db.close() or {}
			return error('unable to migrate universal projects tables: ${err}')
		}
	}
	if current < 57 {
		migrate_nongit_goals_and_acceptances(mut db) or {
			db.close() or {}
			return error('unable to migrate non-git goals and acceptances tables: ${err}')
		}
	}
	if current < 58 {
		migrate_adaptive_teamwork(mut db) or {
			db.close() or {}
			return error('unable to migrate adaptive teamwork columns: ${err}')
		}
	}
	if current < 59 {
		migrate_unified_artifacts(mut db) or {
			db.close() or {}
			return error('unable to migrate unified artifacts tables: ${err}')
		}
	}
	if current < 60 {
		migrate_youtube_and_revision_approvals(mut db) or {
			db.close() or {}
			return error('unable to migrate youtube and revision approval columns: ${err}')
		}
	}
	if current < 61 {
		migrate_feedback_triage(mut db) or {
			db.close() or {}
			return error('unable to migrate feedback triage tables: ${err}')
		}
	}
	if current < 62 {
		migrate_goal_task_workspaces_nongit(mut db) or {
			db.close() or {}
			return error('unable to migrate non-git goal task workspaces: ${err}')
		}
	}
	if current < 63 {
		migrate_creative_qa_decision(mut db) or {
			db.close() or {}
			return error('unable to migrate creative QA columns: ${err}')
		}
	}
	if current < 64 {
		migrate_person_configs_and_sessions(mut db) or {
			db.close() or {}
			return error('unable to migrate person configs and session columns: ${err}')
		}
	}
	if current < 65 {
		migrate_project_config_trusts(mut db) or {
			db.close() or {}
			return error('unable to migrate project config trusts table: ${err}')
		}
	}
	if current < 66 {
		migrate_clean_slate_core(mut db) or {
			db.close() or {}
			return error('unable to migrate clean-slate core tables: ${err}')
		}
	}
	if current < 67 {
		migrate_steering_and_activity(mut db) or {
			db.close() or {}
			return error('unable to migrate steering queue and activity replay tables: ${err}')
		}
	}
	if current < 68 {
		migrate_assistant_session_kind(mut db) or {
			db.close() or {}
			return error('unable to migrate session_kind column: ${err}')
		}
	}
	if current < 69 {
		migrate_enterprise_tables(mut db) or {
			db.close() or {}
			return error('unable to migrate enterprise tables: ${err}')
		}
	}
	if current < 70 {
		migrate_people_org_and_company_blueprints(mut db) or {
			db.close() or {}
			return error('unable to migrate people org chart and company blueprint tables: ${err}')
		}
	}
	if current < 71 {
		migrate_teamwork_scaling_and_holds(mut db) or {
			db.close() or {}
			return error('unable to migrate teamwork scaling and holds columns: ${err}')
		}
	}
	if current < 72 {
		migrate_session_compactions(mut db) or {
			db.close() or {}
			return error('unable to migrate session compactions table: ${err}')
		}
	}
	if current < 73 {
		migrate_social_growth_runtime(mut db) or {
			db.close() or {}
			return error('unable to migrate social growth runtime tables: ${err}')
		}
	}
	if current < 74 {
		migrate_session_updated_at(mut db) or {
			db.close() or {}
			return error('unable to migrate session updated_at column: ${err}')
		}
	}
	if current < 75 {
		migrate_refinery_candidate_sha(mut db) or {
			db.close() or {}
			return error('unable to migrate refinery candidate_sha columns: ${err}')
		}
	}
	if current < 76 {
		apply_reasoning_effort_migration(mut db) or {
			db.close() or {}
			return error('unable to migrate reasoning_effort columns: ${err}')
		}
	}
	recover_interrupted_person_sessions(mut db) or {
		db.close() or {}
		return error('unable to recover interrupted person sessions: ${err}')
	}
	recover_interrupted_creative_render_jobs(mut db) or {
		db.close() or {}
		return error('unable to recover interrupted creative render jobs: ${err}')
	}
	recover_interrupted_continuous_loops(mut db) or {
		db.close() or {}
		return error('unable to recover interrupted continuous loops: ${err}')
	}
	recover_interrupted_social_campaigns(mut db) or {
		db.close() or {}
		return error('unable to recover interrupted social campaigns: ${err}')
	}
	recover_interrupted_teamwork_runs_on_open(mut db) or {
		db.close() or {}
		return error('unable to recover interrupted teamwork runs: ${err}')
	}
	reconcile_inflight_refinery_entries_on_open(mut db) or {
		db.close() or {}
		return error('unable to reconcile in-flight refinery merge entries: ${err}')
	}
	initialize_and_recover_goal_task_state(mut db) or {
		db.close() or {}
		return error('unable to recover goal task state: ${err}')
	}
	// Running or cancelling work may have contacted a provider or started a tool
	// effect without a durable result, so it becomes uncertain and is never
	// replayed. Queued parent turns retain their request for resume; child runs
	// are not replayed independently because their parent owns their lifecycle.
	db.begin() or {
		db.close() or {}
		return error('unable to begin session operation recovery')
	}
	interrupted_operations := db.exec("SELECT id, session_id FROM session_operations WHERE status IN ('running', 'cancelling')") or {
		db.rollback() or {}
		db.close() or {}
		return error('unable to inspect interrupted session operations')
	}
	_ = db.exec("UPDATE subagent_runs SET status = 'uncertain', error = 'The server stopped before this child run reached a recorded result.', updated_at = CURRENT_TIMESTAMP WHERE status = 'running'") or {
		db.rollback() or {}
		db.close() or {}
		return error('unable to classify interrupted child agent run')
	}
	_ = db.exec("UPDATE agent_token_budget_reservations SET status = 'uncertain', accounted_tokens = reserved_tokens, updated_at = CURRENT_TIMESTAMP WHERE status = 'reserved'") or {
		db.rollback() or {}
		db.close() or {}
		return error('unable to classify interrupted agent token budget reservations')
	}
	for row in interrupted_operations {
		linked_attempts := db.exec_param_many("SELECT owner_pid, owner_start_id FROM goal_task_attempts WHERE session_id = ? AND session_operation_id = ? AND status = 'running'", [
			row.val(1),
			row.val(0),
		]) or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to inspect linked goal task session operation')
		}
		if linked_attempts.len == 1 {
			owner := goal_task_owner_status(linked_attempts[0].val(0).int())
			if linked_attempts[0].val(1) != '' && owner.alive && owner.identity != ''
				&& owner.identity == linked_attempts[0].val(1) {
				continue
			}
		}
		_ = db.exec_param_many("UPDATE session_operations SET status = 'uncertain', outcome = 'uncertain', error = 'The server stopped before this operation reached a recorded result.', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status IN ('running', 'cancelling')", [row.val(0)]) or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to classify interrupted session operation')
		}
		_ = db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
			'session.turn_completed',
			row.val(1),
			json2.encode[EventData](EventData{
				operation_id: row.val(0)
				status:       'uncertain'
				error:        'The server stopped before this operation reached a recorded result.'
			}),
		]) or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record interrupted session operation')
		}
	}
	_ = db.exec("UPDATE subagent_runs SET status = 'cancelled', error = 'The server restarted before this queued child run started.', updated_at = CURRENT_TIMESTAMP WHERE status = 'queued' AND id NOT IN (SELECT reviewer_run_id FROM goal_task_verifier_bindings WHERE status = 'bound' AND reviewer_run_id IS NOT NULL)") or {
		db.rollback() or {}
		db.close() or {}
		return error('unable to cancel queued child agent run')
	}
	recover_unclaimed_subagent_outcomes(mut db) or {
		db.rollback() or {}
		db.close() or {}
		return error('unable to recover child agent outcomes: ${err}')
	}
	db.commit() or {
		db.rollback() or {}
		db.close() or {}
		return error('unable to commit session operation recovery')
	}
	db.begin() or {
		db.close() or {}
		return error('unable to begin MCP tool approval recovery')
	}
	interrupted_calls := db.exec("SELECT id, session_id, status FROM plugin_mcp_tool_calls WHERE status IN ('pending', 'approved', 'running')") or {
		db.rollback() or {}
		db.close() or {}
		return error('unable to inspect interrupted MCP tool calls')
	}
	for row in interrupted_calls {
		status := if row.val(2) == 'running' { 'uncertain' } else { 'cancelled' }
		_ = db.exec_param_many('UPDATE plugin_mcp_tool_calls SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = ?', [
			status,
			row.val(0),
			row.val(2),
		]) or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to recover interrupted MCP tool call')
		}
		_ = db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)', [
			'plugin.mcp_tool_call_${status}',
			row.val(1),
		]) or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to record MCP tool call recovery')
		}
	}
	db.commit() or {
		db.rollback() or {}
		db.close() or {}
		return error('unable to commit MCP tool approval recovery')
	}
	if current >= 6 {
		db.begin() or {
			db.close() or {}
			return error('unable to begin shell command recovery')
		}
		uncertain := db.exec("SELECT id, session_id FROM shell_commands WHERE status = 'running'") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to inspect interrupted shell commands')
		}
		for row in uncertain {
			_ = db.exec_param_many("UPDATE shell_commands SET status = 'uncertain', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'running'", [row.val(0)]) or {
				db.rollback() or {}
				db.close() or {}
				return error('unable to recover interrupted shell command')
			}
			_ = db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)', [
				'shell.command_uncertain',
				row.val(1),
			]) or {
				db.rollback() or {}
				db.close() or {}
				return error('unable to record interrupted shell command')
			}
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit shell command recovery')
		}
	}
	if current >= 4 {
		pending_recovery := db.exec("SELECT e.id, e.path, e.create_file, s.directory FROM workspace_edits e JOIN sessions s ON s.id = e.session_id WHERE e.status IN ('applying', 'interrupted')") or {
			db.close() or {}
			return error('unable to inspect interrupted workspace edit backups')
		}
		mut recoveries := []InterruptedWorkspaceEdit{cap: pending_recovery.len}
		for row in pending_recovery {
			recoveries << InterruptedWorkspaceEdit{
				id:          row.val(0)
				path:        row.val(1)
				create_file: row.val(2).int() == 1
				root:        row.val(3)
			}
		}
		for recovery in recoveries {
			if !recovery.create_file {
				recover_interrupted_workspace_edit(recovery.root, recovery.id, recovery.path)
			}
		}
		db.begin() or {
			db.close() or {}
			return error('unable to begin workspace edit recovery')
		}
		interrupted := db.exec("SELECT id, session_id FROM workspace_edits WHERE status = 'applying'") or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to inspect interrupted workspace edits')
		}
		mut interrupted_ids := []string{cap: interrupted.len}
		mut interrupted_sessions := []string{cap: interrupted.len}
		for row in interrupted {
			interrupted_ids << row.val(0)
			interrupted_sessions << row.val(1)
		}
		for index, id in interrupted_ids {
			_ = db.exec_param_many("UPDATE workspace_edits SET status = 'interrupted', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND status = 'applying'",
				[id]) or {
				db.rollback() or {}
				db.close() or {}
				return error('unable to recover interrupted workspace edit')
			}
			_ = db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)',
				['workspace.edit_interrupted', interrupted_sessions[index]]) or {
				db.rollback() or {}
				db.close() or {}
				return error('unable to record interrupted workspace edit')
			}
		}
		db.commit() or {
			db.rollback() or {}
			db.close() or {}
			return error('unable to commit workspace edit recovery')
		}
	}
	return &Store{
		db:                           db
		path:                         path
		event_bus:                    new_event_bus(EventBusConfig{})
		active_subagent_preparations: map[string]bool{}
	}
}

// recover_unclaimed_subagent_outcomes claims terminal child runs and appends
// their parent-session events within the caller's startup transaction.
fn recover_unclaimed_subagent_outcomes(mut db sqlite.DB) ! {
	outcomes := db.exec("SELECT id, parent_session_id, parent_operation_id, status FROM subagent_runs WHERE outcome_claimed = 0 AND status IN ('completed', 'failed', 'cancelled', 'uncertain')") or {
		return error('unable to inspect unclaimed child agent outcomes: ${err}')
	}
	for row in outcomes {
		_ = db.exec_param_many("UPDATE subagent_runs SET outcome_claimed = 1, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND outcome_claimed = 0 AND status IN ('completed', 'failed', 'cancelled', 'uncertain')",
			[row.val(0)]) or {
			return error('unable to claim recovered child agent outcome: ${err}')
		}
		if db.get_affected_rows_count() != 1 {
			continue
		}
		_ = db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
			'subagent.outcome_delivered',
			row.val(1),
			json2.encode[EventData](EventData{
				operation_id:       row.val(2)
				subagent_run_id:    row.val(0)
				subagent_status:    row.val(3)
				subagent_untrusted: true
			}),
		]) or {
			return error('unable to record recovered child outcome: ${err}')
		}
	}
}

fn (store &Store) model_settings_path() string {
	if store.path == ':memory:' {
		return ''
	}
	return os.join_path(os.dir(store.path), 'model-settings.json')
}

fn (store &Store) execution_policy_settings_path() string {
	if store.path == ':memory:' {
		return ''
	}
	return os.join_path(os.dir(store.path), 'execution-policy.json')
}

fn (store &Store) runtime_settings_path() string {
	if store.path == ':memory:' {
		return ''
	}
	return os.join_path(os.dir(store.path), 'runtime-settings.json')
}

fn (mut store Store) create_shell_command(session_id string, draft ShellCommandDraft) !ShellCommandSummary {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	sessions := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', session_id) or {
		store.db.rollback() or {}
		return error('session not found')
	}
	if sessions.len != 1 {
		store.db.rollback() or {}
		return error('session not found')
	}
	pending := store.db.exec_param_many("SELECT COUNT(*) FROM shell_commands WHERE session_id = ? AND status = 'pending'", [session_id]) or {
		store.db.rollback() or {}
		return error('unable to inspect pending shell commands')
	}
	if pending.len != 1 || pending[0].val(0).int() >= max_pending_shell_commands {
		store.db.rollback() or {}
		return error('pending shell command limit reached')
	}
	id := uuid.new_v4().str()
	_ = store.db.exec_param_many('INSERT INTO shell_commands (id, session_id, command, cwd, timeout_seconds, status) VALUES (?, ?, ?, ?, ?, ?)', [
		id,
		session_id,
		draft.command,
		draft.cwd,
		draft.timeout_seconds.str(),
		'pending',
	]) or {
		store.db.rollback() or {}
		return error('unable to persist shell command proposal')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)', [
		'shell.command_proposed',
		session_id,
	]) or {
		store.db.rollback() or {}
		return error('unable to record shell command proposal')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'session.needs_you',
		session_id,
		json2.encode[EventData](EventData{
			operation_id: id
			status:       'pending'
			outcome:      'shell_command'
		}),
	]) or {
		store.db.rollback() or {}
		return error('unable to record shell command attention event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit shell command proposal')
	}
	store.notify_events_published()
	return store.get_shell_command_unlocked(session_id, id)!
}

fn (mut store Store) shell_commands(session_id string) ![]ShellCommandSummary {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many("SELECT id, command, cwd, timeout_seconds, status, exit_code, '', created_at, updated_at FROM shell_commands WHERE session_id = ? ORDER BY created_at DESC, id DESC LIMIT 50", [session_id])!
	mut commands := []ShellCommandSummary{cap: rows.len}
	for row in rows { commands << shell_command_from_row(row, '') }
	return commands
}

fn (mut store Store) review_shell_command(session_id string, id string) !ShellCommandSummary {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	rows := store.db.exec_param_many("SELECT id, command, cwd, timeout_seconds, status, exit_code, output, created_at, updated_at, COALESCE(reviewed_at, '') FROM shell_commands WHERE session_id = ? AND id = ?", [
		session_id,
		id,
	]) or {
		store.db.rollback() or {}
		return error('unable to read shell command')
	}
	if rows.len != 1 {
		store.db.rollback() or {}
		return error('shell command not found')
	}
	row := rows[0]
	if row.val(4) == 'pending' && row.val(9).len == 0 {
		_ = store.db.exec_param_many("UPDATE shell_commands SET reviewed_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ? AND status = 'pending' AND reviewed_at IS NULL", [
			id,
			session_id,
		]) or {
			store.db.rollback() or {}
			return error('unable to record shell command review')
		}
		if store.db.get_affected_rows_count() != 1 {
			store.db.rollback() or {}
			return error('shell command changed while being reviewed')
		}
		_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)', [
			'shell.command_reviewed',
			session_id,
		]) or {
			store.db.rollback() or {}
			return error('unable to record shell command review event')
		}
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit shell command review')
	}
	store.notify_events_published()
	return shell_command_from_row(row, '')
}

fn (mut store Store) begin_shell_command(session_id string, id string) !ShellCommandSummary {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	rows := store.db.exec_param_many("SELECT id, command, cwd, timeout_seconds, status, exit_code, output, created_at, updated_at, COALESCE(reviewed_at, '') FROM shell_commands WHERE session_id = ? AND id = ?", [
		session_id,
		id,
	]) or {
		store.db.rollback() or {}
		return error('unable to read shell command')
	}
	if rows.len != 1 || rows[0].val(4) != 'pending' || rows[0].val(9).len == 0 {
		store.db.rollback() or {}
		return error('shell command has not been reviewed and is awaiting approval')
	}
	row := rows[0]
	_ = store.db.exec_param_many("UPDATE shell_commands SET status = 'running', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ? AND status = 'pending' AND reviewed_at IS NOT NULL", [
		id,
		session_id,
	]) or {
		store.db.rollback() or {}
		return error('unable to persist shell command approval')
	}
	if store.db.get_affected_rows_count() != 1 {
		store.db.rollback() or {}
		return error('shell command is no longer awaiting approval')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)', [
		'shell.command_approved',
		session_id,
	]) or {
		store.db.rollback() or {}
		return error('unable to record shell command approval')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit shell command approval')
	}
	store.notify_events_published()
	return shell_command_from_row(row, 'running')
}

fn (mut store Store) finish_shell_command(session_id string, id string, result ShellCommandResult) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	_ = store.db.exec_param_many('UPDATE shell_commands SET status = ?, exit_code = ?, output = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ? AND status = ?', [
		result.status,
		result.exit_code.str(),
		result.output,
		id,
		session_id,
		'running',
	]) or {
		store.db.rollback() or {}
		return error('unable to persist shell command result')
	}
	if store.db.get_affected_rows_count() != 1 {
		store.db.rollback() or {}
		return error('shell command state changed unexpectedly')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)', [
		'shell.command_${result.status}',
		session_id,
	]) or {
		store.db.rollback() or {}
		return error('unable to record shell command result')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit shell command result')
	}
	store.notify_events_published()
}

fn (mut store Store) reject_shell_command(session_id string, id string) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	_ = store.db.exec_param_many("UPDATE shell_commands SET status = 'rejected', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ? AND status = 'pending'", [
		id,
		session_id,
	]) or {
		store.db.rollback() or {}
		return error('unable to reject shell command')
	}
	if store.db.get_affected_rows_count() != 1 {
		store.db.rollback() or {}
		return error('shell command is not awaiting review')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)', [
		'shell.command_rejected',
		session_id,
	]) or {
		store.db.rollback() or {}
		return error('unable to record shell command rejection')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit shell command rejection')
	}
	store.notify_events_published()
}

fn (mut store Store) get_shell_command_unlocked(session_id string, id string) !ShellCommandSummary {
	rows := store.db.exec_param_many('SELECT id, command, cwd, timeout_seconds, status, exit_code, output, created_at, updated_at FROM shell_commands WHERE session_id = ? AND id = ?', [
		session_id,
		id,
	])!
	if rows.len != 1 { return error('shell command not found') }
	return shell_command_from_row(rows[0], '')
}

fn shell_command_from_row(row sqlite.Row, status_override string) ShellCommandSummary {
	return ShellCommandSummary{
		id:              row.val(0)
		command:         row.val(1)
		cwd:             row.val(2)
		timeout_seconds: row.val(3).int()
		status:          if status_override.len > 0 {
			status_override
		} else {
			row.val(4)
		}
		exit_code:       row.val(5).int()
		output:          row.val(6)
		created_at:      row.val(7)
		updated_at:      row.val(8)
		sandbox:         shell_review_sandbox_preview()
	}
}

fn (mut store Store) session_plugin_skills(session_id string) ![]SessionPluginSkill {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param('SELECT plugin_name, skill_name FROM session_plugin_skills WHERE session_id = ? ORDER BY plugin_name, skill_name',
		session_id)!
	mut skills := []SessionPluginSkill{cap: rows.len}
	for row in rows {
		skills << SessionPluginSkill{
			plugin_name: row.val(0)
			skill_name:  row.val(1)
		}
	}
	return skills
}

fn (mut store Store) set_session_plugin_skill(session_id string, plugin_name string, skill_name string, enabled bool) ! {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	rows := store.db.exec_param_many('SELECT 1 FROM session_plugin_skills WHERE session_id = ? AND plugin_name = ? AND skill_name = ?',
		[session_id, plugin_name, skill_name]) or {
		store.db.rollback() or {}
		return error('unable to read session plugin skills')
	}
	exists := rows.len != 0
	if exists == enabled {
		store.db.commit() or {
			store.db.rollback() or {}
			return error('unable to commit session plugin skill update')
		}
		return
	}
	if enabled {
		_ = store.db.exec_param_many('INSERT INTO session_plugin_skills (session_id, plugin_name, skill_name) VALUES (?, ?, ?)',
			[session_id, plugin_name, skill_name]) or {
			store.db.rollback() or {}
			return error('unable to enable session plugin skill')
		}
	} else {
		_ = store.db.exec_param_many('DELETE FROM session_plugin_skills WHERE session_id = ? AND plugin_name = ? AND skill_name = ?',
			[session_id, plugin_name, skill_name]) or {
			store.db.rollback() or {}
			return error('unable to disable session plugin skill')
		}
	}
	event_type := if enabled { 'session.skill_enabled' } else { 'session.skill_disabled' }
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)',
		[event_type, session_id]) or {
		store.db.rollback() or {}
		return error('unable to record session plugin skill event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session plugin skill update')
	}
	store.notify_events_published()
}

const max_session_skill_invokes = 8

fn (mut store Store) enqueue_session_skill_invoke(session_id string, plugin_name string, skill_name string) ![]SessionPluginSkill {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	pending := store.db.exec_param('SELECT COUNT(*) FROM session_skill_invokes WHERE session_id = ?',
		session_id) or {
		store.db.rollback() or {}
		return error('unable to count session skill invokes')
	}
	count := if pending.len > 0 { pending[0].val(0).int() } else { 0 }
	if count >= max_session_skill_invokes {
		store.db.rollback() or {}
		return error('A session can queue at most ${max_session_skill_invokes} one-shot skill invokes')
	}
	_ = store.db.exec_param_many('INSERT INTO session_skill_invokes (session_id, plugin_name, skill_name) VALUES (?, ?, ?)',
		[session_id, plugin_name, skill_name]) or {
		store.db.rollback() or {}
		return error('unable to enqueue session skill invoke')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)',
		['session.skill_invoked', session_id]) or {
		store.db.rollback() or {}
		return error('unable to record session skill invoke event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session skill invoke')
	}
	store.notify_events_published()
	rows := store.db.exec_param('SELECT plugin_name, skill_name FROM session_skill_invokes WHERE session_id = ? ORDER BY id',
		session_id)!
	mut skills := []SessionPluginSkill{cap: rows.len}
	for row in rows {
		skills << SessionPluginSkill{
			plugin_name: row.val(0)
			skill_name:  row.val(1)
		}
	}
	return skills
}

// take_session_skill_invokes returns and clears pending one-shot skill invokes
// so they inject into the next turn only.
fn (mut store Store) take_session_skill_invokes(session_id string) ![]SessionPluginSkill {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	rows := store.db.exec_param('SELECT plugin_name, skill_name FROM session_skill_invokes WHERE session_id = ? ORDER BY id',
		session_id) or {
		store.db.rollback() or {}
		return error('unable to read session skill invokes')
	}
	mut skills := []SessionPluginSkill{cap: rows.len}
	for row in rows {
		skills << SessionPluginSkill{
			plugin_name: row.val(0)
			skill_name:  row.val(1)
		}
	}
	if skills.len > 0 {
		_ = store.db.exec_param('DELETE FROM session_skill_invokes WHERE session_id = ?', session_id) or {
			store.db.rollback() or {}
			return error('unable to clear session skill invokes')
		}
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session skill invoke take')
	}
	return skills
}

fn (mut store Store) session_plugin_mcp_servers(session_id string) ![]SessionPluginMCPServer {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param('SELECT plugin_name, server_name, workspace_write_access FROM session_plugin_mcp_servers WHERE session_id = ? ORDER BY plugin_name, server_name',
		session_id)!
	mut servers := []SessionPluginMCPServer{cap: rows.len}
	for row in rows {
		servers << SessionPluginMCPServer{
			plugin_name:            row.val(0)
			server_name:            row.val(1)
			workspace_write_access: row.val(2).int() == 1
		}
	}
	return servers
}

fn (mut store Store) set_session_plugin_mcp_server(session_id string, plugin_name string,
	server_name string, trusted bool, workspace_write_access bool) ! {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	rows := store.db.exec_param_many('SELECT workspace_write_access FROM session_plugin_mcp_servers WHERE session_id = ? AND plugin_name = ? AND server_name = ?',
		[session_id, plugin_name, server_name]) or {
		store.db.rollback() or {}
		return error('unable to read session plugin MCP trust')
	}
	exists := rows.len != 0
	if exists == trusted {
		if trusted && (rows[0].val(0).int() == 1) != workspace_write_access {
			value := if workspace_write_access { '1' } else { '0' }
			_ = store.db.exec_param_many('UPDATE session_plugin_mcp_servers SET workspace_write_access = ? WHERE session_id = ? AND plugin_name = ? AND server_name = ?',
				[value, session_id, plugin_name, server_name]) or {
				store.db.rollback() or {}
				return error('unable to update session MCP workspace access')
			}
			_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)',
				['session.mcp_workspace_access_updated', session_id]) or {
				store.db.rollback() or {}
				return error('unable to record session MCP workspace access')
			}
		}
		store.db.commit() or {
			store.db.rollback() or {}
			return error('unable to commit session plugin MCP trust update')
		}
		store.notify_events_published()
		return
	}
	if trusted {
		workspace_access := if workspace_write_access { '1' } else { '0' }
		_ = store.db.exec_param_many('INSERT INTO session_plugin_mcp_servers (session_id, plugin_name, server_name, workspace_write_access) VALUES (?, ?, ?, ?)',
			[session_id, plugin_name, server_name, workspace_access]) or {
			store.db.rollback() or {}
			return error('unable to trust session plugin MCP server')
		}
	} else {
		_ = store.db.exec_param_many('DELETE FROM session_plugin_mcp_servers WHERE session_id = ? AND plugin_name = ? AND server_name = ?',
			[session_id, plugin_name, server_name]) or {
			store.db.rollback() or {}
			return error('unable to revoke session plugin MCP trust')
		}
	}
	event_type := if trusted {
		'session.mcp_server_trusted'
	} else {
		'session.mcp_server_untrusted'
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)',
		[event_type, session_id]) or {
		store.db.rollback() or {}
		return error('unable to record session plugin MCP trust event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session plugin MCP trust update')
	}
	store.notify_events_published()
}

pub fn (mut store Store) subscribe_events(filter EventFilter) &EventSubscription {
	return store.event_bus.subscribe(filter)
}

pub fn (mut store Store) unsubscribe_events(id u64) {
	store.event_bus.unsubscribe(id)
}

fn (mut store Store) notify_events_published() {
	if store.event_bus != unsafe { nil } {
		store.event_bus.notify_wakeup()
	}
}

fn (mut store Store) publish_system_event(event_type string, data EventData) {
	store.publish_scoped_system_event(event_type, '', data)
}

fn (mut store Store) publish_scoped_system_event(event_type string, session_id string, data EventData) {
	if store.event_bus != unsafe { nil } {
		store.event_bus.publish(Event{
			type:       event_type
			session_id: session_id
			created_at: time.utc().format_rfc3339()
			data:       data
		})
	}
}

fn (mut store Store) close() ! {
	if store.event_bus != unsafe { nil } {
		store.event_bus.close()
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.close()!
}

fn (mut store Store) create_session(input SessionInput) !Session {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	return store.create_session_unlocked(input)
}

fn (mut store Store) create_session_unlocked(input SessionInput) !Session {
	id := uuid.new_v4().str()
	permission_mode := if input.permission_mode.len == 0 { 'ask' } else { input.permission_mode }
	if permission_mode !in valid_session_permission_modes {
		return error('permission_mode is invalid')
	}
	if permission_mode == 'bypass' && !input.confirm_bypass {
		return error('bypass_confirmation_required')
	}
	session_kind := if input.session_kind.trim_space().len == 0 {
		session_kind_workspace
	} else {
		input.session_kind.trim_space()
	}
	if session_kind !in valid_session_kinds {
		return error('session_kind is invalid')
	}
	cli_flags_json := if input.cli_flags.len > 0 { json2.encode(input.cli_flags) } else { '[]' }
	permissions_json := if p := input.permissions { json2.encode(p) } else { '{}' }
	skills_json := if input.skills.len > 0 { json2.encode(input.skills) } else { '[]' }
	mcp_servers_json := if input.mcp_servers.len > 0 {
		json2.encode(input.mcp_servers)
	} else {
		'[]'
	}
	reasoning_effort := normalize_reasoning_effort(input.reasoning_effort)!
	budget_json := if b := input.budget { json2.encode(b) } else { '{}' }
	store.db.begin()!
	_ = store.db.exec_param_many('INSERT INTO sessions (id, title, directory, preferred_provider, preferred_model, permission_mode, person_id, harness, custom_command, cli_flags_json, system_prompt, permissions_json, skills_json, mcp_servers_json, budget_json, session_kind, reasoning_effort, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)',
		[id, input.title, input.directory, input.preferred_provider, input.preferred_model,
			permission_mode, input.person_id, input.harness, input.custom_command, cli_flags_json,
			input.system_prompt, permissions_json, skills_json, mcp_servers_json, budget_json,
			session_kind, reasoning_effort]) or {
		store.db.rollback() or {}
		return error('unable to write session')
	}
	if permission_mode == 'bypass' {
		store.record_bypass_audit_unlocked(id, input.preferred_provider, input.preferred_model,
			'session.created') or {
			store.db.rollback() or {}
			return error('unable to write bypass audit event')
		}
	}
	_ = store.db.exec_param2('INSERT INTO events (type, session_id) VALUES (?, ?)', 'session.created',
		id) or {
		store.db.rollback() or {}
		return error('unable to write session event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session')
	}
	store.notify_events_published()
	rows := store.db.exec_param('SELECT ${session_columns} FROM sessions WHERE id = ?', id)!
	if rows.len != 1 {
		return error('created session could not be read')
	}
	row := rows[0]
	return session_from_row(row)
}

// fork_session duplicates a session and its chat history under a new id so
// the user can explore an alternative direction without losing the original
// conversation. Operations, usage, edits, and tool state stay with the source
// session: the fork starts with a clean execution ledger.
fn (mut store Store) fork_session(source_id string) !Session {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	source_rows := store.db.exec_param('SELECT title, directory, preferred_provider, preferred_model, session_kind, reasoning_effort FROM sessions WHERE id = ?',
		source_id)!
	if source_rows.len != 1 {
		return error('session not found')
	}
	if source_rows[0].val(4) == session_kind_veasel_assistant {
		return error('veasel_assistant sessions cannot be forked')
	}
	source_title := source_rows[0].val(0)
	source_directory := source_rows[0].val(1)
	count_rows := store.db.exec_param('SELECT COUNT(*) FROM messages WHERE session_id = ?',
		source_id)!
	parent_turn_index := if count_rows.len == 1 { count_rows[0].val(0).int() } else { 0 }
	id := uuid.new_v4().str()
	title := if source_title.ends_with(' (fork)') {
		source_title
	} else {
		'${source_title} (fork)'
	}
	store.db.begin()!
	// A fork keeps the provider/model choice so it continues with what the
	// operator sees, but never inherits the permission mode: elevated modes
	// are re-chosen explicitly for the new session (default 'ask').
	_ = store.db.exec_param_many('INSERT INTO sessions (id, title, directory, preferred_provider, preferred_model, reasoning_effort, parent_session_id, parent_turn_index) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
		[id, title, source_directory, source_rows[0].val(2), source_rows[0].val(3),
			source_rows[0].val(5), source_id, parent_turn_index.str()]) or {
		store.db.rollback() or {}
		return error('unable to write forked session')
	}
	_ = store.db.exec_param_many('INSERT INTO messages (session_id, role, content) SELECT ?, role, content FROM messages WHERE session_id = ? ORDER BY id',
		[id, source_id]) or {
		store.db.rollback() or {}
		return error('unable to copy session history')
	}
	_ = store.db.exec_param2('INSERT INTO events (type, session_id) VALUES (?, ?)', 'session.forked',
		id) or {
		store.db.rollback() or {}
		return error('unable to write session event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit forked session')
	}
	store.notify_events_published()
	rows := store.db.exec_param('SELECT ${session_columns} FROM sessions WHERE id = ?', id)!
	if rows.len != 1 {
		return error('forked session could not be read')
	}
	row := rows[0]
	return session_from_row(row)
}

fn (mut store Store) list_sessions() ![]Session {
	return store.list_sessions_by_kind_with_options('all', true)
}

fn (mut store Store) list_sessions_filtered(kind string) ![]Session {
	return store.list_sessions_by_kind_with_options(kind, true)
}

fn (mut store Store) list_sessions_by_kind(kind string) ![]Session {
	return store.list_sessions_by_kind_with_options(kind, true)
}

fn (mut store Store) list_sessions_by_kind_with_options(kind string, include_children bool) ![]Session {
	norm := kind.trim_space().to_lower()
	filter_kind := if norm.len == 0 { session_kind_workspace } else { norm }
	if filter_kind !in ['workspace', 'veasel_assistant', 'all'] {
		return error('invalid session kind: ${kind}')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := if filter_kind == 'all' {
		if include_children {
			store.db.exec('SELECT ${session_columns} FROM sessions ORDER BY created_at DESC, id DESC')!
		} else {
			store.db.exec('SELECT ${session_columns} FROM sessions WHERE id NOT IN (SELECT child_session_id FROM subagent_runs) ORDER BY created_at DESC, id DESC')!
		}
	} else if include_children {
		store.db.exec_param('SELECT ${session_columns} FROM sessions WHERE session_kind = ? ORDER BY created_at DESC, id DESC',
			filter_kind)!
	} else {
		store.db.exec_param('SELECT ${session_columns} FROM sessions WHERE session_kind = ? AND id NOT IN (SELECT child_session_id FROM subagent_runs) ORDER BY created_at DESC, id DESC',
			filter_kind)!
	}
	mut sessions := []Session{cap: rows.len}
	for row in rows {
		sessions << session_from_row(row)
	}
	return sessions
}

fn (mut store Store) get_assistant_session_unlocked() !Session {
	rows := store.db.exec_param("SELECT ${session_columns} FROM sessions WHERE session_kind = ? ORDER BY COALESCE(NULLIF(updated_at, ''), created_at) DESC, rowid DESC LIMIT 1",
		session_kind_veasel_assistant)!
	if rows.len == 0 {
		return error('assistant session not found')
	}
	row := rows[0]
	return session_from_row(row)
}

fn sanitize_assistant_session_title_for_create(raw string) string {
	mut clean_bytes := []u8{cap: raw.len}
	mut last_space := true
	for ch in raw {
		if ch < 32 || ch == 127 {
			if !last_space {
				clean_bytes << ` `
				last_space = true
			}
			continue
		}
		if ch == ` ` {
			if !last_space {
				clean_bytes << ` `
				last_space = true
			}
			continue
		}
		clean_bytes << ch
		last_space = false
	}
	trimmed := clean_bytes.bytestr().trim_space()
	if trimmed.len == 0 {
		return assistant_session_title
	}
	runes := trimmed.runes()
	if runes.len <= 120 {
		return trimmed
	}
	return runes[..120].string().trim_space()
}

fn (mut store Store) list_assistant_sessions() ![]Session {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param("SELECT ${session_columns} FROM sessions WHERE session_kind = ? ORDER BY COALESCE(NULLIF(updated_at, ''), created_at) DESC, rowid DESC",
		session_kind_veasel_assistant)!
	mut sessions := []Session{cap: rows.len}
	for row in rows {
		sessions << session_from_row(row)
	}
	return sessions
}

fn (mut store Store) create_assistant_session(default_dir string, title string,
	default_provider string, default_model string) !Session {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	dir := store.resolve_assistant_default_dir(default_dir)
	clean_title := sanitize_assistant_session_title_for_create(title)
	return store.create_session_unlocked(SessionInput{
		title:              clean_title
		directory:          dir
		preferred_provider: default_provider.trim_space()
		preferred_model:    default_model.trim_space()
		permission_mode:    'accept-edits'
		session_kind:       session_kind_veasel_assistant
	})
}

fn (mut store Store) get_assistant_session_by_id(id string) !Session {
	trimmed := id.trim_space()
	if trimmed.len == 0 {
		return error('assistant session not found')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param_many('SELECT ${session_columns} FROM sessions WHERE id = ? AND session_kind = ?',
		[trimmed, session_kind_veasel_assistant])!
	if rows.len == 0 {
		return error('assistant session not found')
	}
	return session_from_row(rows[0])
}

fn (mut store Store) rename_assistant_session(id string, title string) !Session {
	trimmed_title := title.trim_space()
	if trimmed_title.len == 0 || trimmed_title.runes().len > 120
		|| has_control_or_nul(trimmed_title) {
		return error('title must be 1 to 120 printable characters')
	}
	trimmed_id := id.trim_space()
	if trimmed_id.len == 0 {
		return error('assistant session not found')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	existing := store.db.exec_param_many('SELECT id FROM sessions WHERE id = ? AND session_kind = ?',
		[trimmed_id, session_kind_veasel_assistant])!
	if existing.len == 0 {
		return error('assistant session not found')
	}
	store.db.begin()!
	_ = store.db.exec_param_many('UPDATE sessions SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?',
		[trimmed_title, trimmed_id]) or {
		store.db.rollback() or {}
		return error('unable to rename assistant session')
	}
	_ = store.db.exec_param2('INSERT INTO events (type, session_id) VALUES (?, ?)', 'session.renamed',
		trimmed_id) or {
		store.db.rollback() or {}
		return error('unable to write session rename event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit assistant session rename')
	}
	store.notify_events_published()
	rows := store.db.exec_param('SELECT ${session_columns} FROM sessions WHERE id = ?', trimmed_id)!
	if rows.len != 1 {
		return error('renamed assistant session could not be read')
	}
	return session_from_row(rows[0])
}

fn (mut store Store) assistant_session_message_counts() !map[string]int {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param('SELECT session_id, COUNT(*) FROM messages WHERE session_id IN (SELECT id FROM sessions WHERE session_kind = ?) GROUP BY session_id',
		session_kind_veasel_assistant)!
	mut counts := map[string]int{}
	for row in rows {
		counts[row.val(0)] = row.val(1).int()
	}
	return counts
}

fn (mut store Store) session_has_active_operation(id string) !bool {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param("SELECT COUNT(*) FROM session_operations WHERE session_id = ? AND status IN ('queued', 'running', 'cancelling')",
		id)!
	return rows.len == 1 && rows[0].val(0).int() > 0
}

fn (mut store Store) resolve_assistant_default_dir(default_dir string) string {
	trimmed := default_dir.trim_space()
	if trimmed.len > 0 {
		return trimmed
	}
	if store.path.len > 0 && store.path != ':memory:' {
		return os.dir(store.path)
	}
	return default_data_dir()
}

fn (mut store Store) get_or_create_assistant_session(default_dir string, default_provider string,
	default_model string) !Session {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	if existing := store.get_assistant_session_unlocked() {
		return existing
	}
	dir := store.resolve_assistant_default_dir(default_dir)
	return store.create_session_unlocked(SessionInput{
		title:              assistant_session_title
		directory:          dir
		preferred_provider: default_provider.trim_space()
		preferred_model:    default_model.trim_space()
		permission_mode:    'accept-edits'
		session_kind:       session_kind_veasel_assistant
	})
}

fn (mut store Store) reset_assistant_session(default_dir string, default_provider string,
	default_model string) !Session {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	if existing := store.get_assistant_session_unlocked() {
		active := store.db.exec_param("SELECT COUNT(*) FROM session_operations WHERE session_id = ? AND status IN ('queued', 'running', 'cancelling')",
			existing.id)!
		if active.len == 1 && active[0].val(0).int() > 0 {
			return error('session_busy')
		}
	}
	dir := store.resolve_assistant_default_dir(default_dir)
	return store.create_session_unlocked(SessionInput{
		title:              assistant_session_title
		directory:          dir
		preferred_provider: default_provider.trim_space()
		preferred_model:    default_model.trim_space()
		permission_mode:    'accept-edits'
		session_kind:       session_kind_veasel_assistant
	})
}

fn (mut store Store) get_session(id string) !Session {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param('SELECT ${session_columns} FROM sessions WHERE id = ?', id)!
	if rows.len == 0 {
		return error('session not found')
	}
	row := rows[0]
	return session_from_row(row)
}

// delete_session removes a session and its dependent rows. Children with
// ON DELETE CASCADE follow the session row; messages and events reference
// sessions without cascade, so they are deleted explicitly first.
fn (mut store Store) delete_session(id string) ! {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	existing := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', id)!
	if existing.len == 0 {
		return error('session not found')
	}
	store.db.begin()!
	_ = store.db.exec_param('DELETE FROM messages WHERE session_id = ?', id) or {
		store.db.rollback() or {}
		return error('unable to delete session messages')
	}
	_ = store.db.exec_param('DELETE FROM events WHERE session_id = ?', id) or {
		store.db.rollback() or {}
		return error('unable to delete session events')
	}
	_ = store.db.exec_param('DELETE FROM sessions WHERE id = ?', id) or {
		store.db.rollback() or {}
		return error('unable to delete session')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session deletion')
	}
}

fn (mut store Store) rename_session(id string, title string) !Session {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	existing := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', id)!
	if existing.len == 0 {
		return error('session not found')
	}
	store.db.begin()!
	_ = store.db.exec_param_many('UPDATE sessions SET title = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?', [
		title,
		id,
	]) or {
		store.db.rollback() or {}
		return error('unable to rename session')
	}
	_ = store.db.exec_param2('INSERT INTO events (type, session_id) VALUES (?, ?)', 'session.renamed',
		id) or {
		store.db.rollback() or {}
		return error('unable to write session rename event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session rename')
	}
	store.notify_events_published()
	rows := store.db.exec_param('SELECT ${session_columns} FROM sessions WHERE id = ?', id)!
	if rows.len != 1 {
		return error('renamed session could not be read')
	}
	row := rows[0]
	return session_from_row(row)
}

// SessionPreferencesPatch carries a validated change. A group is applied only
// when its set_* flag is true, so a PATCH that omits a group leaves it as is.
struct SessionPreferencesPatch {
	set_target         bool
	preferred_provider string
	preferred_model    string
	set_permission     bool
	permission_mode    string
	confirm_bypass     bool
	set_effort         bool
	reasoning_effort   string
}

// record_bypass_audit_unlocked writes the durable audit entry for choosing
// the bypass permission mode. Callers hold store.mu and run it inside the
// same transaction as the preference write, so a bypass choice can never be
// persisted without its audit record.
fn (mut store Store) record_bypass_audit_unlocked(session_id string, provider string, model string, cause string) ! {
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'session.permission_bypass_confirmed',
		session_id,
		json2.encode[EventData](EventData{
			permission_mode: 'bypass'
			provider:        provider
			model:           model
			status:          cause
		}),
	])!
}

// update_session_preferences applies a validated patch under optimistic
// concurrency. It fails with prefs_version_conflict when expected_version is
// stale and with session_busy while any turn is queued, running, or
// cancelling, so a choice can never change under an executing operation.
fn (mut store Store) update_session_preferences(id string, expected_version int, patch SessionPreferencesPatch) !Session {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param('SELECT ${session_columns} FROM sessions WHERE id = ?', id)!
	if rows.len != 1 {
		return error('session not found')
	}
	current := session_from_row(rows[0])
	if current.prefs_version != expected_version {
		return error('prefs_version_conflict')
	}
	if patch.set_permission && patch.permission_mode !in valid_session_permission_modes {
		return error('permission_mode is invalid')
	}
	if patch.set_permission && patch.permission_mode == 'bypass' && !patch.confirm_bypass {
		return error('bypass_confirmation_required')
	}
	active := store.db.exec_param("SELECT COUNT(*) FROM session_operations WHERE session_id = ? AND status IN ('queued', 'running', 'cancelling')",
		id)!
	if active.len == 1 && active[0].val(0).int() > 0 {
		return error('session_busy')
	}
	provider := if patch.set_target { patch.preferred_provider } else { current.preferred_provider }
	model := if patch.set_target { patch.preferred_model } else { current.preferred_model }
	mode := if patch.set_permission { patch.permission_mode } else { current.permission_mode }
	effort := if patch.set_effort {
		normalize_reasoning_effort(patch.reasoning_effort)!
	} else {
		current.reasoning_effort
	}
	store.db.begin()!
	updated := store.db.exec_param_many('UPDATE sessions SET preferred_provider = ?, preferred_model = ?, permission_mode = ?, reasoning_effort = ?, prefs_version = prefs_version + 1 WHERE id = ? AND prefs_version = ?',
		[provider, model, mode, effort, id, expected_version.str()]) or {
		store.db.rollback() or {}
		return error('unable to update session preferences')
	}
	_ = updated
	if mode == 'bypass' && patch.set_permission {
		store.record_bypass_audit_unlocked(id, provider, model, 'session.preferences_updated') or {
			store.db.rollback() or {}
			return error('unable to write bypass audit event')
		}
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'session.preferences_updated',
		id,
		json2.encode[EventData](EventData{
			provider:         provider
			model:            model
			permission_mode:  mode
			reasoning_effort: effort
		}),
	]) or {
		store.db.rollback() or {}
		return error('unable to write session preferences event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session preferences')
	}
	store.notify_events_published()
	after := store.db.exec_param('SELECT ${session_columns} FROM sessions WHERE id = ?', id)!
	if after.len != 1 {
		return error('updated session could not be read')
	}
	return session_from_row(after[0])
}

// stamp_session_operation records what admission resolved for a turn.
fn (mut store Store) stamp_session_operation(session_id string, operation_id string, provider string, model string, permission_mode string, source string) ! {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	_ = store.db.exec_param_many('UPDATE session_operations SET resolved_provider = ?, resolved_model = ?, permission_mode = ?, target_source = ? WHERE session_id = ? AND id = ?',
		[provider, model, permission_mode, source, session_id, operation_id])!
	// Synchronous turns have no operation row until they complete, so the
	// resolution is also kept as an event: every admitted turn records what it
	// was resolved to, whichever path it took.
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'session.turn_resolved',
		session_id,
		json2.encode[EventData](EventData{
			operation_id:    operation_id
			provider:        provider
			model:           model
			permission_mode: permission_mode
			status:          source
		}),
	])!
	if permission_mode == 'bypass' {
		store.record_bypass_audit_unlocked(session_id, provider, model, 'turn:${operation_id}')!
	}
	store.notify_events_published()
}

fn (mut store Store) create_session_operation(session_id string, operation_id string) !SessionOperation {
	// Test and recovery helpers create an already-claimed running row. Prefer
	// enqueue_session_operation for durable Prefer: respond-async turns.
	return store.insert_session_operation(session_id, operation_id, 'running', '', 'session.turn_started')
}

fn (mut store Store) enqueue_session_operation(session_id string, operation_id string,
	request_json string) !SessionOperation {
	if request_json.trim_space().len == 0 {
		return error('queued session operation requires a request payload')
	}
	if request_json.contains('\0') {
		return error('queued session operation request is invalid')
	}
	if request_json.len > chat_input_byte_limit() + 2048 {
		return error('queued session operation request exceeds the size limit')
	}
	input := json2.decode[ChatMessageInput](request_json) or {
		return error('queued session operation request is invalid')
	}
	validate_messages([
		ChatMessage{
			role:    'user'
			content: input.content
		},
	]) or { return error('queued session operation request is invalid') }
	return store.insert_session_operation(session_id, operation_id, 'queued', request_json,
		'session.turn_queued')
}

fn (mut store Store) insert_session_operation(session_id string, operation_id string, status string,
	request_json string, event_type string) !SessionOperation {
	if !validate_operation_id(operation_id) {
		return error('invalid session operation identifier')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	existing := store.db.exec_param_many('SELECT id FROM session_operations WHERE id = ?', [operation_id]) or {
		store.db.rollback() or {}
		return error('unable to check session operation identifier')
	}
	if existing.len > 0 {
		store.db.rollback() or {}
		return error('session operation already exists')
	}
	if status == 'queued' {
		queued_rows := store.db.exec_param("SELECT COUNT(*) FROM session_operations WHERE session_id = ? AND status = 'queued'",
			session_id) or {
			store.db.rollback() or {}
			return error('unable to count queued session operations')
		}
		if queued_rows.len == 1 && queued_rows[0].val(0).int() >= max_queued_session_operations_per_session {
			store.db.rollback() or {}
			return error('queued_operations_full')
		}
	}
	_ = store.db.exec_param_many('INSERT INTO session_operations (id, session_id, status, request_json, queue_order) VALUES (?, ?, ?, ?, (SELECT COALESCE(MAX(queue_order), 0) + 1 FROM session_operations WHERE session_id = ?))', [
		operation_id,
		session_id,
		status,
		request_json,
		session_id,
	]) or {
		store.db.rollback() or {}
		return error('unable to persist session operation')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		event_type,
		session_id,
		json2.encode[EventData](EventData{
			operation_id: operation_id
			status:       status
		}),
	]) or {
		store.db.rollback() or {}
		return error('unable to persist session operation event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session operation')
	}
	store.notify_events_published()
	return store.session_operation_unlocked(session_id, operation_id)
}

fn (mut store Store) claim_session_operation(session_id string, operation_id string) !SessionOperation {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	updated := store.db.exec_param_many("UPDATE session_operations SET status = 'running', updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND id = ? AND status = 'queued'",
		[session_id, operation_id]) or {
		store.db.rollback() or {}
		return error('unable to claim session operation')
	}
	_ = updated
	rows := store.db.exec_param_many('SELECT status FROM session_operations WHERE session_id = ? AND id = ?',
		[session_id, operation_id]) or {
		store.db.rollback() or {}
		return error('unable to read claimed session operation')
	}
	if rows.len != 1 {
		store.db.rollback() or {}
		return error('session operation not found')
	}
	if rows[0].val(0) != 'running' {
		store.db.rollback() or {}
		return error('session operation is ${rows[0].val(0)}')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'session.turn_started',
		session_id,
		json2.encode[EventData](EventData{
			operation_id: operation_id
			status:       'running'
		}),
	]) or {
		store.db.rollback() or {}
		return error('unable to persist session operation claim event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session operation claim')
	}
	store.notify_events_published()
	return store.session_operation_unlocked(session_id, operation_id)
}

fn (mut store Store) session_operation_request_json(session_id string, operation_id string) !string {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param_many('SELECT request_json FROM session_operations WHERE session_id = ? AND id = ?',
		[session_id, operation_id])!
	if rows.len != 1 {
		return error('session operation not found')
	}
	return rows[0].val(0)
}

fn (mut store Store) list_session_operations(session_id string) ![]SessionOperation {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	sessions := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', session_id)!
	if sessions.len != 1 {
		return error('session not found')
	}
	rows := store.db.exec_param('SELECT id, session_id, status, provider, model, error, input_tokens, output_tokens, usage_reported, cache_read_tokens, cache_creation_tokens, cache_reported, reasoning_tokens, reasoning_reported, created_at, updated_at, resolved_provider, resolved_model, permission_mode, target_source, outcome, outcome_detail FROM session_operations WHERE session_id = ? ORDER BY rowid ASC',
		session_id)!
	mut operations := []SessionOperation{cap: rows.len}
	for row in rows {
		operations << store.session_operation_from_row(row)
	}
	return operations
}

fn (mut store Store) list_global_session_operations(limit int, before string, search string) !GlobalSessionOperationsPage {
	return store.list_global_session_operations_filtered(limit, before, search, false)
}

fn (mut store Store) list_latest_session_operations(limit int, before string) !GlobalSessionOperationsPage {
	return store.list_global_session_operations_filtered(limit, before, '', true)
}

fn (mut store Store) list_global_session_operations_filtered(limit int, before string, search string, latest_per_session bool) !GlobalSessionOperationsPage {
	if limit < 1 || limit > max_global_operation_history_page_size {
		return error('global operation history page bounds are invalid')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	mut cursor_created_at := ''
	if before.len > 0 {
		cursor := store.db.exec_param('SELECT created_at FROM session_operations WHERE id = ?', before)!
		if cursor.len != 1 {
			return error('operation cursor not found')
		}
		cursor_created_at = cursor[0].val(0)
	}
	mut query := 'SELECT o.id, o.session_id, o.status, o.provider, o.model, o.error, o.input_tokens, o.output_tokens, o.usage_reported, o.cache_read_tokens, o.cache_creation_tokens, o.cache_reported, o.reasoning_tokens, o.reasoning_reported, o.created_at, o.updated_at, o.resolved_provider, o.resolved_model, o.permission_mode, o.target_source, o.outcome, o.outcome_detail, s.title FROM session_operations o JOIN sessions s ON s.id = o.session_id'
	mut filters := []string{}
	mut params := []string{}
	if latest_per_session {
		filters << 'NOT EXISTS (SELECT 1 FROM session_operations newer WHERE newer.session_id = o.session_id AND (newer.created_at > o.created_at OR (newer.created_at = o.created_at AND newer.id > o.id)))'
	}
	if before.len > 0 {
		filters << '(o.created_at < ? OR (o.created_at = ? AND o.id < ?))'
		params << cursor_created_at
		params << cursor_created_at
		params << before
	}
	if search.len > 0 {
		filters << '(instr(lower(o.id), lower(?)) > 0 OR instr(lower(o.status), lower(?)) > 0 OR instr(lower(o.provider), lower(?)) > 0 OR instr(lower(o.model), lower(?)) > 0 OR instr(lower(o.error), lower(?)) > 0 OR instr(lower(s.title), lower(?)) > 0)'
		for _ in 0 .. 6 {
			params << search
		}
	}
	if filters.len > 0 {
		query += ' WHERE ${filters.join(' AND ')}'
	}
	params << (limit + 1).str()
	rows := store.db.exec_param_many('${query} ORDER BY o.created_at DESC, o.id DESC LIMIT ?', params)!
	mut page := GlobalSessionOperationsPage{
		operations: []GlobalSessionOperation{cap: if rows.len > limit { limit } else { rows.len }}
	}
	for index, row in rows {
		if index == limit {
			break
		}
		page.operations << GlobalSessionOperation{
			operation:     store.session_operation_from_row(row)
			session_title: row.val(22)
		}
	}
	if rows.len > limit && page.operations.len > 0 {
		page.next_before = page.operations[page.operations.len - 1].operation.id
	}
	return page
}

fn (mut store Store) list_queued_session_operations() ![]SessionOperation {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec("SELECT id, session_id, status, provider, model, error, input_tokens, output_tokens, usage_reported, cache_read_tokens, cache_creation_tokens, cache_reported, reasoning_tokens, reasoning_reported, created_at, updated_at, resolved_provider, resolved_model, permission_mode, target_source, outcome, outcome_detail FROM session_operations WHERE status = 'queued' ORDER BY session_id ASC, queue_order ASC")!
	mut operations := []SessionOperation{cap: rows.len}
	for row in rows {
		operations << store.session_operation_from_row(row)
	}
	return operations
}

fn (mut store Store) first_queued_session_operation(session_id string) ![]SessionOperation {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param("SELECT id, session_id, status, provider, model, error, input_tokens, output_tokens, usage_reported, cache_read_tokens, cache_creation_tokens, cache_reported, reasoning_tokens, reasoning_reported, created_at, updated_at, resolved_provider, resolved_model, permission_mode, target_source, outcome, outcome_detail FROM session_operations WHERE session_id = ? AND status = 'queued' ORDER BY queue_order ASC LIMIT 1",
		session_id)!
	mut operations := []SessionOperation{cap: rows.len}
	for row in rows {
		operations << store.session_operation_from_row(row)
	}
	return operations
}

fn (mut store Store) get_session_operation(session_id string, operation_id string) !SessionOperation {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	return store.session_operation_unlocked(session_id, operation_id)
}

fn (mut store Store) mark_session_operation_cancelling(session_id string, operation_id string) !string {
	return store.cancel_session_operation(session_id, operation_id)
}

fn (mut store Store) cancel_session_operation(session_id string, operation_id string) !string {
	return store.finish_queued_session_operation(session_id, operation_id,
		'Cancelled before a worker claimed this queued turn.', .uncertain)
}

fn (mut store Store) reject_queued_session_operation(session_id string, operation_id string,
	public_error string) !string {
	reason := if public_error.trim_space().len > 0 {
		public_error.trim_space()
	} else {
		'Queued turn request was invalid and will not be claimed.'
	}
	if reason.len > 1024 {
		return error('queued rejection error exceeds the size limit')
	}
	return store.finish_queued_session_operation(session_id, operation_id, reason, .failed)
}

fn (mut store Store) finish_queued_session_operation(session_id string, operation_id string,
	public_error string, goal_result GoalTaskResult) !string {
	store.mu.lock()
	status := store.finish_queued_session_operation_locked(session_id, operation_id, public_error) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()
	if status == 'cancelled' {
		store.reconcile_goal_task_operation(operation_id, goal_result)!
		store.mu.lock()
		store.prune_terminal_session_operations_unlocked(session_id)
		store.mu.unlock()
	}
	return status
}

fn (mut store Store) finish_queued_session_operation_locked(session_id string, operation_id string,
	public_error string) !string {
	rows := store.db.exec_param_many('SELECT status FROM session_operations WHERE session_id = ? AND id = ?', [
		session_id,
		operation_id,
	])!
	if rows.len == 0 {
		// Synchronous session turns share the cancellation endpoint but are not
		// persisted as async operations.
		return 'cancelling'
	}
	status := rows[0].val(0)
	if status == 'queued' {
		store.db.begin()!
		_ = store.db.exec_param_many("UPDATE session_operations SET status = 'cancelled', outcome = 'cancelled', error = ?, updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND id = ? AND status = 'queued'",
			[public_error, session_id, operation_id]) or {
			store.db.rollback() or {}
			return error('unable to cancel queued session operation')
		}
		_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
			'session.turn_completed',
			session_id,
			json2.encode[EventData](EventData{
				operation_id: operation_id
				status:       'cancelled'
				error:        public_error
			}),
		]) or {
			store.db.rollback() or {}
			return error('unable to persist queued cancellation event')
		}
		store.db.commit() or {
			store.db.rollback() or {}
			return error('unable to commit queued cancellation')
		}
		store.notify_events_published()
		return 'cancelled'
	}
	if status == 'running' {
		store.db.begin()!
		store.db.exec_param_many("UPDATE session_operations SET status = 'cancelling', updated_at = CURRENT_TIMESTAMP WHERE session_id = ? AND id = ? AND status = 'running'",
			[session_id, operation_id]) or {
			store.db.rollback() or {}
			return error('unable to cancel session operation')
		}
		store.request_subagent_cancellations_unlocked(session_id, operation_id, 'Parent operation cancellation was requested.') or {
			store.db.rollback() or {}
			return err
		}
		store.db.commit() or {
			store.db.rollback() or {}
			return error('unable to commit session operation cancellation')
		}
		store.notify_events_published()
	}
	updated := store.db.exec_param_many('SELECT status FROM session_operations WHERE session_id = ? AND id = ?', [
		session_id,
		operation_id,
	])!
	return if updated.len == 1 { updated[0].val(0) } else { status }
}

fn (mut store Store) prune_terminal_session_operations_unlocked(session_id string) {
	count_rows := store.db.exec_param("SELECT COUNT(*) FROM session_operations WHERE session_id = ? AND status IN ('completed', 'failed', 'cancelled', 'uncertain')",
		session_id) or { return }
	if count_rows.len != 1 {
		return
	}
	limit := if store.terminal_ops_retention_limit > 0 {
		store.terminal_ops_retention_limit
	} else {
		max_retained_terminal_session_operations
	}
	excess := count_rows[0].val(0).int() - limit
	if excess <= 0 {
		return
	}
	// Prefer SQLite rowid so same-second completions still prune in insert order.
	old_rows := store.db.exec_param_many("SELECT id FROM session_operations WHERE session_id = ? AND status IN ('completed', 'failed', 'cancelled', 'uncertain') ORDER BY rowid ASC LIMIT ?",
		[session_id, excess.str()]) or { return }
	for row in old_rows {
		_ = store.db.exec_param('DELETE FROM operation_traces WHERE operation_id = ?', row.val(0)) or {
			continue
		}
		_ = store.db.exec_param_many("DELETE FROM session_operations WHERE session_id = ? AND id = ? AND status IN ('completed', 'failed', 'cancelled', 'uncertain')",
			[session_id, row.val(0)]) or { continue }
	}
}

fn (mut store Store) session_operation_unlocked(session_id string, operation_id string) !SessionOperation {
	rows := store.db.exec_param_many('SELECT id, session_id, status, provider, model, error, input_tokens, output_tokens, usage_reported, cache_read_tokens, cache_creation_tokens, cache_reported, reasoning_tokens, reasoning_reported, created_at, updated_at, resolved_provider, resolved_model, permission_mode, target_source, outcome, outcome_detail FROM session_operations WHERE session_id = ? AND id = ?', [
		session_id,
		operation_id,
	])!
	if rows.len != 1 {
		return error('session operation not found')
	}
	return store.session_operation_from_row(rows[0])
}

fn (store &Store) session_operation_from_row(row sqlite.Row) SessionOperation {
	usage_reported := row.val(8) == '1'
	cache_reported := row.val(11) == '1'
	reasoning_reported := row.val(13) == '1'
	outcome_detail := turn_outcome_detail_from_json(row.val(21))
	return SessionOperation{
		id:                    row.val(0)
		session_id:            row.val(1)
		status:                row.val(2)
		provider:              row.val(3)
		model:                 row.val(4)
		error:                 row.val(5)
		input_tokens:          if usage_reported { row.val(6).i64() } else { 0 }
		output_tokens:         if usage_reported { row.val(7).i64() } else { 0 }
		usage_reported:        usage_reported
		cache_read_tokens:     if cache_reported { row.val(9).i64() } else { 0 }
		cache_creation_tokens: if cache_reported { row.val(10).i64() } else { 0 }
		cache_reported:        cache_reported
		reasoning_tokens:      if reasoning_reported { row.val(12).i64() } else { 0 }
		reasoning_reported:    reasoning_reported
		created_at:            row.val(14)
		updated_at:            row.val(15)
		resolved_provider:     row.val(16)
		resolved_model:        row.val(17)
		permission_mode:       row.val(18)
		target_source:         row.val(19)
		outcome:               row.val(20)
		outcome_summary:       outcome_detail.summary
		outcome_facts:         outcome_detail.facts
	}
}

fn (mut store Store) session_usage_summary(session_id string) !SessionUsageSummary {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	sessions := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', session_id)!
	if sessions.len != 1 {
		return error('session not found')
	}
	rows := store.db.exec_param("SELECT COUNT(*), COALESCE(SUM(CASE WHEN usage_reported = 1 THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN usage_reported = 1 THEN input_tokens ELSE 0 END), 0), COALESCE(SUM(CASE WHEN usage_reported = 1 THEN output_tokens ELSE 0 END), 0), COALESCE(SUM(CASE WHEN cache_reported = 1 THEN cache_read_tokens ELSE 0 END), 0), COALESCE(SUM(CASE WHEN cache_reported = 1 THEN cache_creation_tokens ELSE 0 END), 0), COALESCE(SUM(CASE WHEN cache_reported = 1 THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN reasoning_reported = 1 THEN reasoning_tokens ELSE 0 END), 0), COALESCE(SUM(CASE WHEN reasoning_reported = 1 THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN allowance_reported = 1 THEN allowance_usd ELSE 0 END), 0), COALESCE(SUM(CASE WHEN allowance_reported = 1 THEN 1 ELSE 0 END), 0) FROM session_operations WHERE session_id = ? AND status = 'completed'",
		session_id)!
	if rows.len != 1 {
		return error('unable to read session usage')
	}
	row := rows[0]
	reported_turns := row.val(1).int()
	cache_turns := row.val(6).int()
	reasoning_turns := row.val(8).int()
	turn_rows := store.db.exec_param("SELECT provider, model, input_tokens, output_tokens, usage_reported, cache_read_tokens, cache_creation_tokens, cache_reported, provider_cost_usd, provider_cost_reported FROM session_operations WHERE session_id = ? AND status = 'completed' ORDER BY created_at ASC, id ASC",
		session_id)!
	mut cost_turns := []CostScheduleTurn{cap: turn_rows.len}
	for turn_row in turn_rows {
		cost_turns << CostScheduleTurn{
			provider:              turn_row.val(0)
			model:                 turn_row.val(1)
			input_tokens:          turn_row.val(2).i64()
			output_tokens:         turn_row.val(3).i64()
			usage_reported:        turn_row.val(4).int() == 1
			cache_read_tokens:     turn_row.val(5).i64()
			cache_creation_tokens: turn_row.val(6).i64()
			cache_reported:        turn_row.val(7).int() == 1
			provider_cost_usd:     if turn_row.val(9).int() == 1 {
				turn_row.val(8).f64()
			} else {
				none
			}
		}
	}
	return SessionUsageSummary{
		session_id:            session_id
		completed_turns:       row.val(0).int()
		reported_turns:        reported_turns
		input_tokens:          row.val(2).i64()
		output_tokens:         row.val(3).i64()
		usage_reported:        reported_turns > 0
		cache_read_tokens:     row.val(4).i64()
		cache_creation_tokens: row.val(5).i64()
		cache_reported:        cache_turns > 0
		reasoning_tokens:      row.val(7).i64()
		reasoning_reported:    reasoning_turns > 0
		allowance_usd:         row.val(9).f64()
		allowance_reported:    row.val(10).int() > 0
		cost:                  session_usage_cost_label(cost_turns)
	}
}

// usage_summary aggregates provider-reported tokens across every session.
// Unreported turns are counted as turns but never contribute invented token
// totals; cost stays unavailable unless every reported turn matches the
// pinned schedule, exactly like the per-session summary.
fn (mut store Store) usage_summary() !GlobalUsageSummary {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	session_rows := store.db.exec('SELECT COUNT(*) FROM sessions')!
	sessions := if session_rows.len == 1 { session_rows[0].val(0).int() } else { 0 }
	model_rows := store.db.exec("SELECT provider, model, COUNT(*), SUM(CASE WHEN usage_reported = 1 THEN 1 ELSE 0 END), SUM(CASE WHEN usage_reported = 1 THEN input_tokens ELSE 0 END), SUM(CASE WHEN usage_reported = 1 THEN output_tokens ELSE 0 END), SUM(CASE WHEN cache_reported = 1 THEN cache_read_tokens ELSE 0 END), SUM(CASE WHEN cache_reported = 1 THEN cache_creation_tokens ELSE 0 END), SUM(CASE WHEN cache_reported = 1 THEN 1 ELSE 0 END), SUM(CASE WHEN reasoning_reported = 1 THEN reasoning_tokens ELSE 0 END), SUM(CASE WHEN usage_reported = 1 AND cache_reported = 1 AND cache_read_tokens > input_tokens THEN 1 ELSE 0 END), SUM(CASE WHEN usage_reported = 1 AND cache_reported = 1 THEN cache_read_tokens ELSE 0 END), SUM(CASE WHEN usage_reported = 1 AND cache_reported = 1 THEN cache_creation_tokens ELSE 0 END), SUM(CASE WHEN usage_reported = 1 AND cache_reported = 1 THEN 1 ELSE 0 END), SUM(CASE WHEN reasoning_reported = 1 THEN 1 ELSE 0 END), COALESCE(SUM(CASE WHEN allowance_reported = 1 THEN allowance_usd ELSE 0 END), 0), COALESCE(SUM(CASE WHEN allowance_reported = 1 THEN 1 ELSE 0 END), 0) FROM session_operations WHERE status = 'completed' GROUP BY provider, model ORDER BY provider, model")!
	model_schedule := active_cost_schedule()
	mut models := []GlobalUsageModelSummary{cap: model_rows.len}
	mut invalid_subset_cache := false
	mut completed_turns_total := 0
	mut reported_turns_total := 0
	mut input_tokens_total := i64(0)
	mut output_tokens_total := i64(0)
	mut cache_read_tokens_total := i64(0)
	mut cache_creation_tokens_total := i64(0)
	mut cache_reported_turns_total := 0
	mut reasoning_tokens_total := i64(0)
	mut reasoning_reported_turns_total := 0
	mut allowance_usd_total := f64(0)
	mut allowance_reported_turns_total := 0
	// Derive dashboard totals from the grouped rows so completed history is scanned once.
	for model_row in model_rows {
		provider := model_row.val(0)
		model := model_row.val(1)
		reported_turns := model_row.val(3).int()
		cache_turns := model_row.val(13).int()
		completed_turns_total += model_row.val(2).int()
		reported_turns_total += reported_turns
		input_tokens_total += model_row.val(4).i64()
		output_tokens_total += model_row.val(5).i64()
		cache_read_tokens_total += model_row.val(6).i64()
		cache_creation_tokens_total += model_row.val(7).i64()
		cache_reported_turns_total += model_row.val(8).int()
		reasoning_tokens_total += model_row.val(9).i64()
		reasoning_reported_turns_total += model_row.val(14).int()
		allowance_usd_total += model_row.val(15).f64()
		allowance_reported_turns_total += model_row.val(16).int()
		mut model_cost := cost_unavailable
		if reported_turns > 0 && model_schedule.entries.len > 0 {
			mut invalid_model_subset_cache := false
			if entry := lookup_cost_schedule_entry(model_schedule, provider, model) {
				invalid_model_subset_cache = cost_input_is_subset_provider(entry.provider)
					&& model_row.val(10).int() > 0
			}
			turn := CostScheduleTurn{
				provider:              provider
				model:                 model
				input_tokens:          model_row.val(4).i64()
				output_tokens:         model_row.val(5).i64()
				usage_reported:        true
				cache_read_tokens:     model_row.val(11).i64()
				cache_creation_tokens: model_row.val(12).i64()
				cache_reported:        cache_turns > 0
			}
			if invalid_model_subset_cache {
				invalid_subset_cache = true
			} else {
				model_cost = usage_cost_label(model_schedule, [turn])
			}
		}
		models << GlobalUsageModelSummary{
			provider:                 provider
			model:                    model
			completed_turns:          model_row.val(2).int()
			reported_turns:           reported_turns
			input_tokens:             model_row.val(4).i64()
			output_tokens:            model_row.val(5).i64()
			cache_read_tokens:        model_row.val(6).i64()
			cache_creation_tokens:    model_row.val(7).i64()
			cache_reported:           model_row.val(8).int() > 0
			cache_reported_turns:     model_row.val(8).int()
			reasoning_tokens:         model_row.val(9).i64()
			reasoning_reported:       model_row.val(14).int() > 0
			reasoning_reported_turns: model_row.val(14).int()
			cost:                     model_cost
		}
	}
	mut cost := cost_unavailable
	{
		// Price grouped token totals for the headline cost instead of
		// materializing every historical operation, including any
		// provider-reported cost that has no schedule entry.
		cost_rows := store.db.exec("SELECT provider, model, cache_reported, SUM(input_tokens), SUM(output_tokens), SUM(cache_read_tokens), SUM(cache_creation_tokens), SUM(CASE WHEN cache_reported = 1 AND cache_read_tokens > input_tokens THEN 1 ELSE 0 END), SUM(provider_cost_usd), provider_cost_reported FROM session_operations WHERE status = 'completed' AND (usage_reported = 1 OR provider_cost_reported = 1) GROUP BY provider, model, cache_reported, provider_cost_reported")!
		mut cost_turns := []CostScheduleTurn{cap: cost_rows.len}
		mut invalid_cost_subset_cache := false
		for cost_row in cost_rows {
			provider := cost_row.val(0)
			model := cost_row.val(1)
			if entry := lookup_cost_schedule_entry(model_schedule, provider, model) {
				if cost_row.val(9).int() == 0 && cost_input_is_subset_provider(entry.provider)
					&& cost_row.val(7).int() > 0 {
					invalid_cost_subset_cache = true
				}
			}
			cost_turns << CostScheduleTurn{
				provider:              provider
				model:                 model
				input_tokens:          cost_row.val(3).i64()
				output_tokens:         cost_row.val(4).i64()
				usage_reported:        true
				cache_read_tokens:     cost_row.val(5).i64()
				cache_creation_tokens: cost_row.val(6).i64()
				cache_reported:        cost_row.val(2).int() == 1
				provider_cost_usd:     if cost_row.val(9).int() == 1 {
					cost_row.val(8).f64()
				} else {
					none
				}
			}
		}
		if !invalid_cost_subset_cache && !invalid_subset_cache {
			cost = usage_cost_label(model_schedule, cost_turns)
		}
	}
	return GlobalUsageSummary{
		sessions:              sessions
		completed_turns:       completed_turns_total
		reported_turns:        reported_turns_total
		input_tokens:          input_tokens_total
		output_tokens:         output_tokens_total
		usage_reported:        reported_turns_total > 0
		cache_read_tokens:     cache_read_tokens_total
		cache_creation_tokens: cache_creation_tokens_total
		cache_reported:        cache_reported_turns_total > 0
		reasoning_tokens:      reasoning_tokens_total
		reasoning_reported:    reasoning_reported_turns_total > 0
		allowance_usd:         allowance_usd_total
		allowance_reported:    allowance_reported_turns_total > 0
		cost:                  cost
		models:                models
	}
}

fn (mut store Store) record_session_compaction(session_id string, operation_id string,
	measurement SessionCompactionMeasurement, summary string) ! {
	if measurement.triggered == false {
		return
	}
	if !validate_operation_id(operation_id) {
		return error('invalid session operation identifier')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin() or {
		return error('unable to begin session compaction event')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'session.compaction',
		session_id,
		json2.encode[EventData](EventData{
			operation_id:                   operation_id
			compaction_bytes_before:        measurement.bytes_before
			compaction_bytes_after:         measurement.bytes_after
			compaction_token_bound_before:  measurement.estimated_token_bound_before
			compaction_token_bound_after:   measurement.estimated_token_bound_after
			compaction_summarized_messages: measurement.summarized_message_count
			compaction_kept_messages:       measurement.kept_message_count
			compaction_reason:              measurement.reason
			compaction_untrusted:           true
			compaction_summary_preview:     compaction_summary_preview(summary)
			compaction_summarizer_mode:     measurement.summarizer_mode
			compaction_usage_reported:      measurement.usage_reported
			compaction_input_tokens:        measurement.input_tokens
			compaction_output_tokens:       measurement.output_tokens
		}),
	]) or {
		store.db.rollback() or {}
		return error('unable to record session compaction event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session compaction event')
	}
	store.notify_events_published()
}

fn (mut store Store) record_session_repository_map(session_id string, operation_id string,
	measurement RepositoryMapMeasurement, preview string) ! {
	if measurement.injected == false {
		return
	}
	if !validate_operation_id(operation_id) {
		return error('invalid session operation identifier')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin() or {
		return error('unable to begin session repository map event')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'session.repository_map',
		session_id,
		json2.encode[EventData](EventData{
			operation_id:                operation_id
			repository_map_bytes:        measurement.bytes
			repository_map_token_bound:  measurement.estimated_token_bound
			repository_map_budget_bytes: measurement.budget_bytes
			repository_map_file_count:   measurement.file_count
			repository_map_symbol_count: measurement.symbol_count
			repository_map_truncated:    measurement.truncated
			repository_map_injected:     true
			repository_map_untrusted:    true
			repository_map_preview:      repository_map_summary_preview(preview)
		}),
	]) or {
		store.db.rollback() or {}
		return error('unable to record session repository map event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session repository map event')
	}
	store.notify_events_published()
}

fn (mut store Store) events_after(after int) ![]Event {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param('SELECT id, type, session_id, created_at, data FROM events WHERE id > ? ORDER BY id LIMIT ${max_event_stream_page_size}',
		after.str())!
	mut events := []Event{cap: rows.len}
	for row in rows {
		data := json2.decode[EventData](row.val(4)) or {
			return error('unable to decode stored event data')
		}
		events << Event{
			id:         row.val(0).int()
			type:       row.val(1)
			session_id: row.val(2)
			created_at: row.val(3)
			data:       data
		}
	}
	return events
}

fn (mut store Store) record_tool_started(session_id string, operation_id string, call_id string, tool_name string, tool_kind string, title string, parent_item_id string) ! {
	if session_id.trim_space().len == 0 || session_id.contains('\0') || operation_id.contains('\0') {
		return error('invalid tool event session or operation identifier')
	}
	secrets := trace_secret_env_values()
	safe_title := truncate_utf8_bytes(redact_trace_text(title, secrets), 1024)
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'tool.started',
		session_id,
		json2.encode[EventData](EventData{
			operation_id:   operation_id
			tool_call_id:   truncate_utf8_bytes(call_id, 256)
			tool_name:      truncate_utf8_bytes(tool_name, 128)
			tool_kind:      truncate_utf8_bytes(tool_kind, 64)
			tool_title:     safe_title
			parent_item_id: truncate_utf8_bytes(parent_item_id, 256)
		}),
	]) or { return error('unable to record tool.started event') }
	store.prune_session_events_unlocked(session_id)
	store.notify_events_published()
}

fn (mut store Store) record_tool_finished(session_id string, operation_id string, call_id string, tool_name string, ok bool, output_preview string, parent_item_id string) ! {
	if session_id.trim_space().len == 0 || session_id.contains('\0') || operation_id.contains('\0') {
		return error('invalid tool event session or operation identifier')
	}
	secrets := trace_secret_env_values()
	safe_preview := truncate_utf8_bytes(redact_trace_text(output_preview, secrets), 1024)
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'tool.finished',
		session_id,
		json2.encode[EventData](EventData{
			operation_id:        operation_id
			tool_call_id:        truncate_utf8_bytes(call_id, 256)
			tool_name:           truncate_utf8_bytes(tool_name, 128)
			tool_ok:             ok
			status:              if ok { 'completed' } else { 'failed' }
			tool_output_preview: safe_preview
			parent_item_id:      truncate_utf8_bytes(parent_item_id, 256)
		}),
	]) or { return error('unable to record tool.finished event') }
	store.prune_session_events_unlocked(session_id)
	store.notify_events_published()
}

fn (mut store Store) record_subagent_status_unlocked(parent_session_id string, parent_operation_id string, subagent_run_id string, status string, detail string) ! {
	if parent_session_id.trim_space().len == 0 || parent_session_id.contains('\0')
		|| parent_operation_id.contains('\0') {
		return error('invalid subagent event session or operation identifier')
	}
	secrets := trace_secret_env_values()
	safe_detail := truncate_utf8_bytes(redact_trace_text(detail, secrets), 1024)
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'subagent.updated',
		parent_session_id,
		json2.encode[EventData](EventData{
			operation_id:       parent_operation_id
			subagent_run_id:    truncate_utf8_bytes(subagent_run_id, 256)
			subagent_status:    truncate_utf8_bytes(status, 64)
			subagent_untrusted: true
			error:              safe_detail
		}),
	]) or { return error('unable to record subagent.updated event') }
	store.prune_session_events_unlocked(parent_session_id)
}

fn (mut store Store) record_subagent_status(parent_session_id string, parent_operation_id string, subagent_run_id string, status string, detail string) ! {
	if parent_session_id.trim_space().len == 0 || parent_session_id.contains('\0')
		|| parent_operation_id.contains('\0') {
		return error('invalid subagent event session or operation identifier')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.record_subagent_status_unlocked(parent_session_id, parent_operation_id, subagent_run_id,
		status, detail)!
	store.notify_events_published()
}

// Session history needs durable turn boundaries as well as persisted chat text.
// Return only the public message markers, tool/subagent/compaction/steering/teamwork
// timeline entries, and completion facts; live deltas remain excluded because they
// are replayed only while a turn is active.
fn (mut store Store) session_history_events(session_id string) ![]Event {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param("SELECT id, type, session_id, created_at, data FROM events WHERE session_id = ? AND (type IN ('message.created', 'session.turn_completed', 'tool.started', 'tool.finished', 'subagent.updated', 'session.compaction', 'session.steering_queued', 'session.steering_applied') OR type LIKE 'teamwork.%') ORDER BY id",
		session_id)!
	mut events := []Event{cap: rows.len}
	for row in rows {
		data := json2.decode[EventData](row.val(4)) or {
			return error('unable to decode stored session history event')
		}
		events << Event{
			id:         row.val(0).int()
			type:       row.val(1)
			session_id: row.val(2)
			created_at: row.val(3)
			data:       data
		}
	}
	return events
}

fn (mut store Store) assistant_text_for_operation(session_id string, operation_id string) !string {
	if !validate_operation_id(operation_id) {
		return error('invalid session operation identifier')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param_many("SELECT data FROM events WHERE type = 'assistant.delta' AND session_id = ? AND json_extract(data, '$.operation_id') = ? ORDER BY id",
		[session_id, operation_id])!
	mut text := strings.new_builder(1024)
	mut total_bytes := 0
	for row in rows {
		event_data := json2.decode[EventData](row.val(0)) or {
			return error('unable to read assistant result events')
		}
		if total_bytes + event_data.delta.len > max_provider_stream_bytes {
			return error('assistant result exceeds the response size limit')
		}
		text.write_string(event_data.delta)
		total_bytes += event_data.delta.len
	}
	return text.str()
}

fn (mut store Store) operation_trace(session_id string, operation_id string) !string {
	if !validate_operation_id(operation_id) {
		return error('invalid session operation identifier')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param_many('SELECT trajectory_json FROM operation_traces WHERE session_id = ? AND operation_id = ?',
		[session_id, operation_id])!
	if rows.len != 1 {
		return error('session operation trace not found')
	}
	return rows[0].val(0)
}

// record_operation_trace persists a trajectory independently of a completed
// exchange, so failed or cancelled turns keep their partial trace. It rejects
// a second trace for the same operation instead of replacing the first one.
fn (mut store Store) record_operation_trace(session_id string, operation_id string, trajectory_json string) ! {
	if trajectory_json.len == 0 || trajectory_json.len > max_provider_stream_bytes * 2
		|| !validate_operation_id(operation_id) {
		return error('operation trace is invalid')
	}
	_ := json2.decode[map[string]json2.Any](trajectory_json) or {
		return error('operation trace is invalid')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	_ = store.db.exec_param_many('INSERT INTO operation_traces (operation_id, session_id, trajectory_json) VALUES (?, ?, ?)',
		[operation_id, session_id, trajectory_json]) or {
		return error('unable to persist ATIF trajectory')
	}
}

fn (mut store Store) record_assistant_delta(session_id string, operation_id string, delta string) ! {
	if delta.len == 0 || delta.len > max_provider_response_bytes || delta.contains('\0')
		|| !validate_operation_id(operation_id) {
		return error('invalid streamed assistant delta')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'assistant.delta',
		session_id,
		json2.encode[EventData](EventData{
			operation_id: operation_id
			delta:        delta
		}),
	])!
	store.prune_session_events_unlocked(session_id)
	store.notify_events_published()
}

fn (mut store Store) prune_session_events_unlocked(session_id string) {
	limit := if store.session_events_retention_limit > 0 {
		store.session_events_retention_limit
	} else {
		max_retained_session_events
	}
	count_rows := store.db.exec_param('SELECT COUNT(*) FROM events WHERE session_id = ?',
		session_id) or { return }
	if count_rows.len != 1 {
		return
	}
	excess := count_rows[0].val(0).int() - limit
	if excess <= 0 {
		return
	}
	_ = store.db.exec_param_many('DELETE FROM events WHERE id IN (SELECT id FROM events WHERE session_id = ? ORDER BY id ASC LIMIT ?)',
		[session_id, excess.str()]) or { return }
}

pub struct SessionCompactionResponse {
pub:
	compacted           bool
	bytes_before        int
	bytes_after         int
	summarized_messages int
	kept_messages       int
	summary             string
}

struct SessionCompactionAnchor {
	id                int
	session_id        string
	anchor_message_id int
	summary_text      string
	created_at        string
}

fn migrate_session_compactions(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS session_compactions (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
		operation_id TEXT NOT NULL DEFAULT '',
		anchor_message_id INTEGER NOT NULL,
		summary_text TEXT NOT NULL,
		bytes_before INTEGER NOT NULL DEFAULT 0,
		bytes_after INTEGER NOT NULL DEFAULT 0,
		summarized_messages INTEGER NOT NULL DEFAULT 0,
		kept_messages INTEGER NOT NULL DEFAULT 0,
		reason TEXT NOT NULL DEFAULT 'manual',
		summarizer_mode TEXT NOT NULL DEFAULT 'extractive',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS session_compactions_session_idx ON session_compactions (session_id, id DESC)')!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (72)')!
	db.commit()!
}

fn (mut store Store) latest_session_compaction_unlocked(session_id string) !(bool, SessionCompactionAnchor) {
	rows := store.db.exec_param('SELECT id, session_id, anchor_message_id, summary_text, created_at FROM session_compactions WHERE session_id = ? ORDER BY id DESC LIMIT 1',
		session_id)!
	if rows.len != 1 {
		return false, SessionCompactionAnchor{}
	}
	anchor_id := rows[0].val(2).int()
	if anchor_id < 1 {
		return false, SessionCompactionAnchor{}
	}
	// Verify the anchored message still exists (if rewound past anchor_message_id,
	// the anchor is automatically invalidated without touching rewind logic).
	present := store.db.exec_param_many('SELECT COUNT(*) FROM messages WHERE session_id = ? AND id = ?',
		[session_id, anchor_id.str()])!
	if present.len != 1 || present[0].val(0).int() < 1 {
		return false, SessionCompactionAnchor{}
	}
	return true, SessionCompactionAnchor{
		id:                rows[0].val(0).int()
		session_id:        rows[0].val(1)
		anchor_message_id: anchor_id
		summary_text:      rows[0].val(3)
		created_at:        rows[0].val(4)
	}
}

fn (mut store Store) latest_session_compaction(session_id string) !(bool, SessionCompactionAnchor) {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	return store.latest_session_compaction_unlocked(session_id)
}

fn (mut store Store) messages_for_session(session_id string, limit int) ![]ChatTurn {
	return store.messages_page_for_session(session_id, limit, 0)!
}

pub fn (mut s Store) messages_for_session_paginated(session_id string, total_limit int) ![]ChatTurn {
	if total_limit < 1 {
		return error('chat history page bounds are invalid')
	}
	has_anchor, anchor := s.latest_session_compaction(session_id)!
	after_id := if has_anchor { anchor.anchor_message_id } else { 0 }
	mut remaining := if has_anchor { total_limit - 1 } else { total_limit }
	mut chunks := [][]ChatTurn{}
	mut before_id := 0
	for remaining > 0 {
		page_limit := if remaining > max_session_history_page_size {
			max_session_history_page_size
		} else {
			remaining
		}
		page := s.messages_page_for_session_filtered(session_id, page_limit, before_id, after_id)!
		if page.len == 0 {
			break
		}
		chunks << page
		remaining -= page.len
		if page.len < page_limit || page[0].id <= 1 {
			break
		}
		before_id = page[0].id
	}
	mut total_len := if has_anchor { 1 } else { 0 }
	for chunk in chunks {
		total_len += chunk.len
	}
	if total_len == 0 {
		return []ChatTurn{}
	}
	mut out := []ChatTurn{cap: total_len}
	if has_anchor {
		out << ChatTurn{
			id:         anchor.anchor_message_id
			session_id: session_id
			role:       'user'
			content:    anchor.summary_text
			created_at: anchor.created_at
		}
	}
	for i := chunks.len - 1; i >= 0; i-- {
		for turn in chunks[i] {
			out << turn
		}
	}
	return out
}

fn (mut store Store) messages_page_for_session(session_id string, limit int, before_id int) ![]ChatTurn {
	return store.messages_page_for_session_filtered(session_id, limit, before_id, 0)
}

fn (mut store Store) messages_page_for_session_filtered(session_id string, limit int, before_id int, after_id int) ![]ChatTurn {
	if limit < 1 || limit > max_session_history_page_size || before_id < 0 || after_id < 0 {
		return error('chat history page bounds are invalid')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	query := 'SELECT id, session_id, role, content, created_at FROM (SELECT id, session_id, role, content, created_at FROM messages WHERE session_id = ?'
	mut params := [session_id]
	mut cursor_filter := ''
	if after_id > 0 {
		cursor_filter += ' AND id > ?'
		params << after_id.str()
	}
	if before_id > 0 {
		cursor_filter += ' AND id < ?'
		params << before_id.str()
	}
	params << limit.str()
	rows := store.db.exec_param_many('${query}${cursor_filter} ORDER BY id DESC LIMIT ?) ORDER BY id',
		params)!
	mut messages := []ChatTurn{cap: rows.len}
	for row in rows {
		messages << ChatTurn{
			id:         row.val(0).int()
			session_id: row.val(1)
			role:       row.val(2)
			content:    row.val(3)
			created_at: row.val(4)
		}
	}
	return messages
}

fn (mut store Store) compact_session(session_id string, keep_recent int, operation_id string) !SessionCompactionResponse {
	if !validate_operation_id(operation_id) {
		return error('invalid session operation identifier')
	}
	if keep_recent < 0 || keep_recent > 64 {
		return error('keep_recent must be between 1 and 64')
	}
	max_source := configured_max_compaction_source_messages()
	// Check active operations and load effective messages under lock
	store.mu.lock()
	exists := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', session_id) or {
		store.mu.unlock()
		return err
	}
	if exists.len != 1 {
		store.mu.unlock()
		return error('session not found')
	}
	active_ops := store.db.exec_param("SELECT COUNT(*) FROM session_operations WHERE session_id = ? AND status IN ('running', 'cancelling', 'queued')",
		session_id) or {
		store.mu.unlock()
		return err
	}
	if active_ops.len == 1 && active_ops[0].val(0).int() > 0 {
		store.mu.unlock()
		return error('cannot compact session while an operation is active')
	}
	has_anchor, _ := store.latest_session_compaction_unlocked(session_id) or {
		store.mu.unlock()
		return err
	}
	store.mu.unlock()

	effective := store.messages_for_session_paginated(session_id, max_source)!
	mut chat_msgs := []ChatMessage{cap: effective.len}
	for t in effective {
		chat_msgs << ChatMessage{
			role:    t.role
			content: t.content
		}
	}
	bytes_before := agent_context_bytes(chat_msgs)
	min_cut := if has_anchor { 2 } else { 1 }
	effective_keep := if keep_recent > 0 {
		keep_recent
	} else if effective.len <= 6 {
		2
	} else {
		4
	}
	if effective.len <= effective_keep || effective.len <= min_cut {
		return SessionCompactionResponse{
			compacted:           false
			bytes_before:        bytes_before
			bytes_after:         bytes_before
			summarized_messages: 0
			kept_messages:       effective.len
			summary:             ''
		}
	}
	target_cut := effective.len - effective_keep
	mut cut := 0
	for i := target_cut; i >= min_cut; i-- {
		if effective[i].role == 'user' {
			cut = i
			break
		}
	}
	if cut < min_cut {
		for i := target_cut + 1; i < effective.len; i++ {
			if effective[i].role == 'user' {
				cut = i
				break
			}
		}
	}
	if cut < min_cut && target_cut >= min_cut && target_cut < effective.len {
		cut = target_cut
	}
	if cut < min_cut || cut >= effective.len {
		return SessionCompactionResponse{
			compacted:           false
			bytes_before:        bytes_before
			bytes_after:         bytes_before
			summarized_messages: 0
			kept_messages:       effective.len
			summary:             ''
		}
	}
	older_turns := effective[..cut]
	kept_turns := effective[cut..]
	older_msgs := chat_msgs[..cut]
	kept_msgs := chat_msgs[cut..]
	mode := if session_compaction_summarizer_mode() == 'native' { 'native' } else { 'extractive' }
	summary := if mode == 'native' {
		build_native_compaction_summary(older_msgs, bytes_before, 'manual')
	} else {
		build_extractive_compaction_summary_with_mode(older_msgs, bytes_before, 'manual',
			mode, ProviderUsage{})
	}
	mut compacted_msgs := []ChatMessage{cap: 1 + kept_msgs.len}
	compacted_msgs << ChatMessage{
		role:    'user'
		content: summary
	}
	for m in kept_msgs {
		compacted_msgs << m
	}
	bytes_after := agent_context_bytes(compacted_msgs)
	anchor_msg_id := older_turns[older_turns.len - 1].id
	if anchor_msg_id < 1 {
		return error('unable to determine compaction anchor message id')
	}

	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	// Re-check active operations right before committing
	recheck_ops := store.db.exec_param("SELECT COUNT(*) FROM session_operations WHERE session_id = ? AND status IN ('running', 'cancelling', 'queued')",
		session_id)!
	if recheck_ops.len == 1 && recheck_ops[0].val(0).int() > 0 {
		return error('cannot compact session while an operation is active')
	}
	store.db.begin() or { return error('unable to begin session compaction') }
	_ = store.db.exec_param_many('INSERT INTO session_compactions (session_id, operation_id, anchor_message_id, summary_text, bytes_before, bytes_after, summarized_messages, kept_messages, reason, summarizer_mode) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[
			session_id,
			operation_id,
			anchor_msg_id.str(),
			summary,
			bytes_before.str(),
			bytes_after.str(),
			older_turns.len.str(),
			kept_turns.len.str(),
			'manual',
			mode,
		]) or {
		store.db.rollback() or {}
		return error('unable to persist session compaction anchor')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)',
		[
			'session.compaction',
			session_id,
			json2.encode[EventData](EventData{
				operation_id:                   operation_id
				compaction_bytes_before:        bytes_before
				compaction_bytes_after:         bytes_after
				compaction_token_bound_before:  estimate_token_bound_from_bytes(bytes_before)
				compaction_token_bound_after:   estimate_token_bound_from_bytes(bytes_after)
				compaction_summarized_messages: older_turns.len
				compaction_kept_messages:       kept_turns.len
				compaction_reason:              'manual'
				compaction_untrusted:           true
				compaction_summary_preview:     compaction_summary_preview(summary)
				compaction_summarizer_mode:     mode
			}),
		]) or {
		store.db.rollback() or {}
		return error('unable to record session compaction event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session compaction')
	}
	store.notify_events_published()
	return SessionCompactionResponse{
		compacted:           true
		bytes_before:        bytes_before
		bytes_after:         bytes_after
		summarized_messages: older_turns.len
		kept_messages:       kept_turns.len
		summary:             summary
	}
}

fn (mut store Store) append_exchange(session_id string, operation_id string, user_content string,
	assistant_content string, provider string, model string, trajectory_json string,
	usage ProviderUsage) ![]ChatTurn {
	return store.append_exchange_with_outcome(session_id, operation_id, user_content,
		assistant_content, provider, model, trajectory_json, usage, TurnOutcome{})
}

fn (mut store Store) append_exchange_with_outcome(session_id string, operation_id string, user_content string,
	assistant_content string, provider string, model string, trajectory_json string,
	usage ProviderUsage, outcome TurnOutcome) ![]ChatTurn {
	if outcome.outcome.len > 0 && outcome.outcome !in turn_outcome_values {
		return error('turn outcome is invalid')
	}
	if trajectory_json.len > max_provider_stream_bytes * 2 {
		return error('operation trace exceeds the persistence size limit')
	}
	if trajectory_json.len > 0 {
		if !validate_operation_id(operation_id) {
			return error('operation trace is invalid')
		}
		_ := json2.decode[map[string]json2.Any](trajectory_json) or {
			return error('operation trace is invalid')
		}
	}
	if usage.reported
		&& (usage.input_tokens < 0 || usage.output_tokens < 0 || usage.cache_read_tokens < 0
			|| usage.cache_creation_tokens < 0 || usage.reasoning_tokens < 0) {
		return error('provider usage token counts must be non-negative')
	}
	for amount in [usage.reported_cost_usd, usage.allowance_usd] {
		if value := amount {
			if value < 0 || math.is_nan(value) || math.is_inf(value, 0) {
				return error('provider billing amounts must be finite and non-negative')
			}
		}
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	sessions := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', session_id) or {
		store.db.rollback() or {}
		return error('session not found')
	}
	if sessions.len != 1 {
		store.db.rollback() or {}
		return error('session not found')
	}
	for turn in [ChatTurn{
		role:    'user'
		content: user_content
	}, ChatTurn{
		role:    'assistant'
		content: assistant_content
	}] {
		_ = store.db.exec_param_many('INSERT INTO messages (session_id, role, content) VALUES (?, ?, ?)',
			[session_id, turn.role, turn.content]) or {
			store.db.rollback() or {}
			return error('unable to persist chat turn')
		}
		_ = store.db.exec_param2('INSERT INTO events (type, session_id) VALUES (?, ?)', 'message.created',
			session_id) or {
			store.db.rollback() or {}
			return error('unable to persist chat event')
		}
	}
	_ = store.db.exec_param('UPDATE sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?',
		session_id) or {
		store.db.rollback() or {}
		return error('unable to update session timestamp')
	}
	if operation_id.len > 0 {
		input_tokens := if usage.reported { usage.input_tokens } else { i64(0) }
		output_tokens := if usage.reported { usage.output_tokens } else { i64(0) }
		usage_flag := if usage.reported { '1' } else { '0' }
		cache_read_tokens := if usage.cache_reported { usage.cache_read_tokens } else { i64(0) }
		cache_creation_tokens := if usage.cache_reported {
			usage.cache_creation_tokens
		} else {
			i64(0)
		}
		cache_flag := if usage.cache_reported { '1' } else { '0' }
		reasoning_tokens := if usage.reasoning_reported { usage.reasoning_tokens } else { i64(0) }
		reasoning_flag := if usage.reasoning_reported { '1' } else { '0' }
		provider_cost := usage.reported_cost_usd or { 0.0 }
		provider_cost_flag := if usage.reported_cost_usd != none { '1' } else { '0' }
		allowance := usage.allowance_usd or { 0.0 }
		allowance_flag := if usage.allowance_usd != none { '1' } else { '0' }
		_ = store.db.exec_param_many("UPDATE session_operations SET status = 'completed', provider = ?, model = ?, error = '', input_tokens = ?, output_tokens = ?, usage_reported = ?, cache_read_tokens = ?, cache_creation_tokens = ?, cache_reported = ?, reasoning_tokens = ?, reasoning_reported = ?, provider_cost_usd = ?, provider_cost_reported = ?, allowance_usd = ?, allowance_reported = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ? AND status IN ('running', 'cancelling')",
			[provider, model, input_tokens.str(), output_tokens.str(), usage_flag,
				cache_read_tokens.str(), cache_creation_tokens.str(), cache_flag,
				reasoning_tokens.str(), reasoning_flag, provider_cost.str(), provider_cost_flag,
				allowance.str(), allowance_flag, operation_id, session_id]) or {
			store.db.rollback() or {}
			return error('unable to persist session operation result')
		}
		if outcome.outcome.len > 0 {
			_ = store.db.exec_param_many('UPDATE session_operations SET outcome = ?, outcome_detail = ? WHERE id = ? AND session_id = ?',
				[outcome.outcome, turn_outcome_detail_json(outcome), operation_id, session_id]) or {
				store.db.rollback() or {}
				return error('unable to persist session operation outcome')
			}
		}
		completion := if usage.reported {
			EventData{
				operation_id:          operation_id
				status:                'completed'
				outcome:               outcome.outcome
				error:                 outcome.summary
				provider:              provider
				model:                 model
				input_tokens:          input_tokens
				output_tokens:         output_tokens
				usage_reported:        true
				cache_read_tokens:     cache_read_tokens
				cache_creation_tokens: cache_creation_tokens
				cache_reported:        usage.cache_reported
				reasoning_tokens:      reasoning_tokens
				reasoning_reported:    usage.reasoning_reported
			}
		} else {
			EventData{
				operation_id: operation_id
				status:       'completed'
				outcome:      outcome.outcome
				error:        outcome.summary
				provider:     provider
				model:        model
			}
		}
		_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
			'session.turn_completed',
			session_id,
			json2.encode[EventData](completion),
		]) or {
			store.db.rollback() or {}
			return error('unable to persist session turn completion')
		}
		if trajectory_json.len > 0 {
			_ = store.db.exec_param_many('INSERT INTO operation_traces (operation_id, session_id, trajectory_json) VALUES (?, ?, ?)',
				[operation_id, session_id, trajectory_json]) or {
				store.db.rollback() or {}
				return error('unable to persist ATIF trajectory')
			}
		}
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit chat exchange')
	}
	store.notify_events_published()
	store.prune_session_events_unlocked(session_id)
	if operation_id.len > 0 {
		store.prune_terminal_session_operations_unlocked(session_id)
	}
	rows := store.db.exec_param('SELECT id, session_id, role, content, created_at FROM messages WHERE session_id = ? ORDER BY id DESC LIMIT 2',
		session_id)!
	mut result := []ChatTurn{cap: rows.len}
	for row in rows {
		result << ChatTurn{
			id:         row.val(0).int()
			session_id: row.val(1)
			role:       row.val(2)
			content:    row.val(3)
			created_at: row.val(4)
		}
	}
	result = result.reverse()
	return result
}

fn (mut store Store) record_session_turn_completion(session_id string, operation_id string,
	status string, public_error string, user_content string, assistant_content string) ! {
	return store.record_session_turn_completion_with_outcome(session_id, operation_id, status,
		public_error, user_content, assistant_content, TurnOutcome{})
}

fn (mut store Store) record_session_turn_completion_with_outcome(session_id string, operation_id string,
	status string, public_error string, user_content string, assistant_content string, outcome TurnOutcome) ! {
	if outcome.outcome.len > 0 && outcome.outcome !in turn_outcome_values {
		return error('turn outcome is invalid')
	}
	if !validate_operation_id(operation_id) || operation_id.len == 0
		|| status !in ['failed', 'cancelled'] || public_error.len > 1024
		|| user_content.len > chat_input_byte_limit() || assistant_content.len > max_provider_stream_bytes {
		return error('invalid session turn completion')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	sessions := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', session_id) or {
		store.db.rollback() or {}
		return error('session not found')
	}
	if sessions.len != 1 {
		store.db.rollback() or {}
		return error('session not found')
	}
	// A failed or cancelled turn still belongs in the transcript. The user
	// prompt is stored here because the successful exchange path is the only
	// other writer of chat messages.
	for turn in [ChatTurn{
		role:    'user'
		content: user_content
	}, ChatTurn{
		role:    'assistant'
		content: assistant_content
	}] {
		if turn.content.len == 0 {
			continue
		}
		_ = store.db.exec_param_many('INSERT INTO messages (session_id, role, content) VALUES (?, ?, ?)',
			[session_id, turn.role, turn.content]) or {
			store.db.rollback() or {}
			return error('unable to persist chat turn')
		}
		_ = store.db.exec_param2('INSERT INTO events (type, session_id) VALUES (?, ?)', 'message.created',
			session_id) or {
			store.db.rollback() or {}
			return error('unable to persist chat event')
		}
	}
	_ = store.db.exec_param('UPDATE sessions SET updated_at = CURRENT_TIMESTAMP WHERE id = ?',
		session_id) or {
		store.db.rollback() or {}
		return error('unable to update session timestamp')
	}
	if status == 'failed' {
		_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
			'session.failed',
			session_id,
			json2.encode[EventData](EventData{
				operation_id: operation_id
				status:       status
				outcome:      outcome.outcome
				error:        public_error
			}),
		]) or {
			store.db.rollback() or {}
			return error('unable to persist session failure event')
		}
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'session.turn_completed',
		session_id,
		json2.encode[EventData](EventData{
			operation_id: operation_id
			status:       status
			outcome:      outcome.outcome
			error:        public_error
		}),
	]) or {
		store.db.rollback() or {}
		return error('unable to persist session turn completion')
	}
	_ = store.db.exec_param_many("UPDATE session_operations SET status = ?, error = ?, outcome = ?, outcome_detail = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ? AND status IN ('queued', 'running', 'cancelling')", [
		status,
		public_error,
		outcome.outcome,
		turn_outcome_detail_json(outcome),
		operation_id,
		session_id,
	]) or {
		store.db.rollback() or {}
		return error('unable to persist session operation failure')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session turn completion')
	}
	store.notify_events_published()
	store.prune_terminal_session_operations_unlocked(session_id)
}

fn (mut store Store) create_workspace_edit(session_id string, draft WorkspaceEditDraft) !WorkspaceEditProposal {
	return store.create_workspace_edit_with_pending_reuse(session_id, draft, false)
}

// Child integration can retry after a lost HTTP response or process restart.
// Reuse an identical pending proposal atomically so retries do not create
// duplicate review items. Ordinary workspace proposals keep current behavior.
fn (mut store Store) create_or_reuse_pending_workspace_edit(session_id string,
	draft WorkspaceEditDraft) !WorkspaceEditProposal {
	return store.create_workspace_edit_with_pending_reuse(session_id, draft, true)
}

fn (mut store Store) create_workspace_edit_with_pending_reuse(session_id string,
	draft WorkspaceEditDraft, reuse_pending bool) !WorkspaceEditProposal {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	sessions := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', session_id) or {
		store.db.rollback() or {}
		return error('session not found')
	}
	if sessions.len != 1 {
		store.db.rollback() or {}
		return error('session not found')
	}
	if reuse_pending {
		existing := store.db.exec_param_many("SELECT id, session_id, path, diff, status, created_at, updated_at FROM workspace_edits WHERE session_id = ? AND path = ? AND expected_hash = ? AND content = ? AND status = 'pending' ORDER BY created_at, id LIMIT 1",
			[session_id, draft.path, draft.expected_hash, draft.content]) or {
			store.db.rollback() or {}
			return error('unable to inspect matching pending workspace edit')
		}
		if existing.len == 1 {
			store.db.commit() or {
				store.db.rollback() or {}
				return error('unable to commit pending workspace edit lookup')
			}
			return workspace_edit_proposal_from_row(existing[0])
		}
	}
	pending := store.db.exec_param("SELECT COUNT(*) FROM workspace_edits WHERE session_id = ? AND status = 'pending'",
		session_id) or {
		store.db.rollback() or {}
		return error('unable to inspect pending workspace edits')
	}
	if pending.len != 1 || pending[0].val(0).int() >= max_pending_workspace_edits {
		store.db.rollback() or {}
		return error('pending workspace edit limit reached')
	}
	id := uuid.new_v4().str()
	_ = store.db.exec_param_many('INSERT INTO workspace_edits (id, session_id, path, expected_hash, content, diff, create_file, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
		[id, session_id, draft.path, draft.expected_hash, draft.content, draft.diff, if draft.create_file {
			'1'
		} else {
			'0'
		}, 'pending']) or {
		store.db.rollback() or {}
		return error('unable to persist workspace edit proposal')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)',
		['workspace.edit_proposed', session_id]) or {
		store.db.rollback() or {}
		return error('unable to record workspace edit proposal')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'session.needs_you',
		session_id,
		json2.encode[EventData](EventData{
			operation_id: id
			status:       'pending'
			outcome:      'workspace_edit'
		}),
	]) or {
		store.db.rollback() or {}
		return error('unable to record workspace edit attention event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit workspace edit proposal')
	}
	store.notify_events_published()
	rows := store.db.exec_param('SELECT id, session_id, path, diff, status, created_at, updated_at FROM workspace_edits WHERE id = ?',
		id)!
	if rows.len != 1 {
		return error('workspace edit proposal could not be read')
	}
	return workspace_edit_proposal_from_row(rows[0])
}

fn (mut store Store) workspace_edits(session_id string) ![]WorkspaceEditSummary {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	rows := store.db.exec_param_many('SELECT id, path, status, created_at, updated_at FROM workspace_edits WHERE session_id = ? ORDER BY created_at DESC, id DESC LIMIT 50',
		[session_id])!
	mut proposals := []WorkspaceEditSummary{cap: rows.len}
	for row in rows {
		proposals << WorkspaceEditSummary{
			id:         row.val(0)
			path:       row.val(1)
			status:     row.val(2)
			created_at: row.val(3)
			updated_at: row.val(4)
		}
	}
	return proposals
}

fn (mut store Store) review_workspace_edit(session_id string, id string) !WorkspaceEditProposal {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	rows := store.db.exec_param_many("SELECT id, session_id, path, diff, status, created_at, updated_at, COALESCE(reviewed_at, '') FROM workspace_edits WHERE session_id = ? AND id = ?",
		[session_id, id]) or {
		store.db.rollback() or {}
		return error('unable to read workspace edit proposal')
	}
	if rows.len != 1 {
		store.db.rollback() or {}
		return error('workspace edit proposal not found')
	}
	row := rows[0]
	proposal := workspace_edit_proposal_from_row(row)
	if row.val(4) == 'pending' && row.val(7).len == 0 {
		_ = store.db.exec_param_many("UPDATE workspace_edits SET reviewed_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ? AND status = 'pending' AND reviewed_at IS NULL",
			[id, session_id]) or {
			store.db.rollback() or {}
			return error('unable to record workspace edit review')
		}
		if store.db.get_affected_rows_count() != 1 {
			store.db.rollback() or {}
			return error('workspace edit changed while it was being reviewed')
		}
		_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)',
			['workspace.edit_reviewed', session_id]) or {
			store.db.rollback() or {}
			return error('unable to record workspace edit review event')
		}
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit workspace edit review')
	}
	store.notify_events_published()
	return proposal
}

fn (mut store Store) begin_workspace_edit(session_id string, id string) !StoredWorkspaceEdit {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	rows := store.db.exec_param_many("SELECT id, session_id, path, expected_hash, content, diff, create_file, status, COALESCE(reviewed_at, '') FROM workspace_edits WHERE id = ? AND session_id = ?",
		[id, session_id]) or {
		store.db.rollback() or {}
		return error('unable to read workspace edit proposal')
	}
	if rows.len != 1 || rows[0].val(7) != 'pending' {
		store.db.rollback() or {}
		return error('workspace edit is not awaiting approval')
	}
	row := rows[0]
	if row.val(8).len == 0 {
		store.db.rollback() or {}
		return error('workspace edit diff has not been reviewed')
	}
	edit := StoredWorkspaceEdit{
		id:            row.val(0)
		session_id:    row.val(1)
		path:          row.val(2)
		expected_hash: row.val(3)
		content:       row.val(4)
		diff:          row.val(5)
		create_file:   row.val(6).int() == 1
		status:        'applying'
	}
	_ = store.db.exec_param_many("UPDATE workspace_edits SET status = 'applying', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ? AND status = 'pending' AND reviewed_at IS NOT NULL",
		[id, session_id]) or {
		store.db.rollback() or {}
		return error('unable to record workspace edit approval')
	}
	if store.db.get_affected_rows_count() != 1 {
		store.db.rollback() or {}
		return error('workspace edit is not awaiting approval')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)',
		['workspace.edit_approved', session_id]) or {
		store.db.rollback() or {}
		return error('unable to record workspace edit approval event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit workspace edit approval')
	}
	store.notify_events_published()
	return edit
}

fn (mut store Store) finish_workspace_edit(session_id string, id string, status string) ! {
	if status !in ['applied', 'conflict', 'interrupted'] {
		return error('invalid workspace edit state transition')
	}
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	_ = store.db.exec_param_many('UPDATE workspace_edits SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ? AND status = ?',
		[status, id, session_id, 'applying']) or {
		store.db.rollback() or {}
		return error('unable to update workspace edit state')
	}
	if store.db.get_affected_rows_count() != 1 {
		store.db.rollback() or {}
		return error('workspace edit state changed unexpectedly')
	}
	rows := store.db.exec_param_many('SELECT status FROM workspace_edits WHERE id = ? AND session_id = ?',
		[id, session_id]) or {
		store.db.rollback() or {}
		return error('unable to verify workspace edit state')
	}
	if rows.len != 1 || rows[0].val(0) != status {
		store.db.rollback() or {}
		return error('workspace edit state changed unexpectedly')
	}
	event_type := match status {
		'applied' { 'workspace.edit_applied' }
		'conflict' { 'workspace.edit_conflict' }
		else { 'workspace.edit_interrupted' }
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)',
		[event_type, session_id]) or {
		store.db.rollback() or {}
		return error('unable to record workspace edit state')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit workspace edit state')
	}
	store.notify_events_published()
}

fn (mut store Store) reject_workspace_edit(session_id string, id string) ! {
	store.mu.lock()
	defer {
		store.mu.unlock()
	}
	store.db.begin()!
	_ = store.db.exec_param_many("UPDATE workspace_edits SET status = 'rejected', updated_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ? AND status = 'pending'",
		[id, session_id]) or {
		store.db.rollback() or {}
		return error('unable to reject workspace edit')
	}
	if store.db.get_affected_rows_count() != 1 {
		store.db.rollback() or {}
		return error('workspace edit is not awaiting review')
	}
	rows := store.db.exec_param_many('SELECT status FROM workspace_edits WHERE id = ? AND session_id = ?',
		[id, session_id]) or {
		store.db.rollback() or {}
		return error('unable to verify workspace edit status')
	}
	if rows.len != 1 || rows[0].val(0) != 'rejected' {
		store.db.rollback() or {}
		return error('workspace edit is not awaiting review')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)',
		['workspace.edit_rejected', session_id]) or {
		store.db.rollback() or {}
		return error('unable to record workspace edit rejection')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit workspace edit rejection')
	}
	store.notify_events_published()
}

fn workspace_edit_proposal_from_row(row sqlite.Row) WorkspaceEditProposal {
	return WorkspaceEditProposal{
		id:         row.val(0)
		session_id: row.val(1)
		path:       row.val(2)
		diff:       row.val(3)
		status:     row.val(4)
		created_at: row.val(5)
		updated_at: row.val(6)
	}
}

fn (mut store Store) create_plugin_mcp_tool_call(session_id string, operation_id string,
	plugin_name string, server_name string, tool_name string, arguments string) !PluginMCPToolCallApproval {
	if arguments.len > max_plugin_mcp_tool_call_argument_bytes {
		return error('MCP tool arguments exceed the size limit')
	}
	_ := json2.decode[map[string]json2.Any](arguments) or {
		return error('MCP tool arguments must be a JSON object')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	sessions := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', session_id) or {
		store.db.rollback() or {}
		return error('session not found')
	}
	if sessions.len != 1 {
		store.db.rollback() or {}
		return error('session not found')
	}
	pending := store.db.exec_param_many("SELECT COUNT(*) FROM plugin_mcp_tool_calls WHERE session_id = ? AND status IN ('pending', 'approved', 'running')",
		[session_id]) or {
		store.db.rollback() or {}
		return error('unable to inspect pending MCP tool calls')
	}
	if pending.len != 1 || pending[0].val(0).int() >= max_pending_plugin_mcp_tool_calls {
		store.db.rollback() or {}
		return error('pending MCP tool call limit reached')
	}
	id := uuid.new_v4().str()
	_ = store.db.exec_param_many('INSERT INTO plugin_mcp_tool_calls (id, session_id, operation_id, plugin_name, server_name, tool_name, arguments, status) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', [
		id,
		session_id,
		operation_id,
		plugin_name,
		server_name,
		tool_name,
		arguments,
		'pending',
	]) or {
		store.db.rollback() or {}
		return error('unable to persist MCP tool call approval')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)', [
		'plugin.mcp_tool_call_pending',
		session_id,
	]) or {
		store.db.rollback() or {}
		return error('unable to publish MCP tool call approval')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id, data) VALUES (?, ?, ?)', [
		'session.needs_you',
		session_id,
		json2.encode[EventData](EventData{
			operation_id: id
			status:       'pending'
			outcome:      'mcp_tool_call'
		}),
	]) or {
		store.db.rollback() or {}
		return error('unable to publish MCP tool call attention event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit MCP tool call approval')
	}
	store.notify_events_published()
	return store.get_plugin_mcp_tool_call_unlocked(session_id, id)!
}

fn (mut store Store) plugin_mcp_tool_calls(session_id string) ![]PluginMCPToolCallSummary {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many('SELECT id, operation_id, plugin_name, server_name, tool_name, length(CAST(arguments AS BLOB)), status, COALESCE(reviewed_at, ""), created_at, updated_at FROM plugin_mcp_tool_calls WHERE session_id = ? ORDER BY created_at DESC, id DESC LIMIT ${max_plugin_mcp_tool_call_history}',
		[session_id])!
	mut calls := []PluginMCPToolCallSummary{cap: rows.len}
	for row in rows {
		calls << plugin_mcp_tool_call_summary_from_row(row)
	}
	return calls
}

fn plugin_mcp_tool_call_summary_from_row(row sqlite.Row) PluginMCPToolCallSummary {
	return PluginMCPToolCallSummary{
		id:              row.val(0)
		operation_id:    row.val(1)
		plugin_name:     row.val(2)
		server_name:     row.val(3)
		tool_name:       row.val(4)
		arguments_bytes: row.val(5).int()
		status:          row.val(6)
		reviewed_at:     row.val(7)
		created_at:      row.val(8)
		updated_at:      row.val(9)
		stdio_sandbox:   mcp_stdio_review_sandbox_preview()
	}
}

fn (mut store Store) review_plugin_mcp_tool_call(session_id string, id string) !PluginMCPToolCallApproval {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	call := store.get_plugin_mcp_tool_call_unlocked(session_id, id) or {
		store.db.rollback() or {}
		return err
	}
	if call.status == 'pending' && call.reviewed_at.len == 0 {
		_ = store.db.exec_param_many("UPDATE plugin_mcp_tool_calls SET reviewed_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ? AND status = 'pending' AND reviewed_at IS NULL",
			[id, session_id]) or {
			store.db.rollback() or {}
			return error('unable to record MCP tool call review')
		}
		if store.db.get_affected_rows_count() != 1 {
			store.db.rollback() or {}
			return error('MCP tool call changed while being reviewed')
		}
		_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)',
			['plugin.mcp_tool_call_reviewed', session_id]) or {
			store.db.rollback() or {}
			return error('unable to record MCP tool call review event')
		}
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit MCP tool call review')
	}
	store.notify_events_published()
	return store.get_plugin_mcp_tool_call_unlocked(session_id, id)!
}

fn (mut store Store) approve_plugin_mcp_tool_call(session_id string, id string) ! {
	store.transition_plugin_mcp_tool_call(session_id, id, 'approved', "status = 'pending' AND reviewed_at IS NOT NULL",
		'plugin.mcp_tool_call_approved')!
}

fn (mut store Store) reject_plugin_mcp_tool_call(session_id string, id string) ! {
	store.transition_plugin_mcp_tool_call(session_id, id, 'rejected', "status = 'pending'",
		'plugin.mcp_tool_call_rejected')!
}

fn (mut store Store) begin_plugin_mcp_tool_call(session_id string, id string) ! {
	store.transition_plugin_mcp_tool_call(session_id, id, 'running', "status = 'approved'",
		'plugin.mcp_tool_call_running')!
}

fn (mut store Store) finish_plugin_mcp_tool_call(session_id string, id string, status string) ! {
	if status !in ['completed', 'failed', 'cancelled'] {
		return error('invalid MCP tool call result status')
	}
	store.transition_plugin_mcp_tool_call(session_id, id, status, "status = 'running'",
		'plugin.mcp_tool_call_${status}')!
}

fn (mut store Store) cancel_plugin_mcp_tool_call(session_id string, id string) ! {
	store.transition_plugin_mcp_tool_call(session_id, id, 'cancelled', "status IN ('pending', 'approved')",
		'plugin.mcp_tool_call_cancelled')!
}

fn (mut store Store) transition_plugin_mcp_tool_call(session_id string, id string,
	status string, expected string, event_type string) ! {
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	query := 'UPDATE plugin_mcp_tool_calls SET status = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ? AND session_id = ? AND ${expected}'
	_ = store.db.exec_param_many(query, [status, id, session_id]) or {
		store.db.rollback() or {}
		return error('unable to update MCP tool call status')
	}
	if store.db.get_affected_rows_count() != 1 {
		store.db.rollback() or {}
		return error('MCP tool call is no longer in the expected state')
	}
	_ = store.db.exec_param_many('INSERT INTO events (type, session_id) VALUES (?, ?)',
		[event_type, session_id]) or {
		store.db.rollback() or {}
		return error('unable to record MCP tool call status')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit MCP tool call status')
	}
	store.notify_events_published()
}

fn (mut store Store) get_plugin_mcp_tool_call(session_id string, id string) !PluginMCPToolCallApproval {
	store.mu.lock()
	defer { store.mu.unlock() }
	return store.get_plugin_mcp_tool_call_unlocked(session_id, id)
}

fn (mut store Store) get_plugin_mcp_tool_call_unlocked(session_id string,
	id string) !PluginMCPToolCallApproval {
	rows := store.db.exec_param_many('SELECT id, operation_id, plugin_name, server_name, tool_name, arguments, status, COALESCE(reviewed_at, ""), created_at, updated_at FROM plugin_mcp_tool_calls WHERE session_id = ? AND id = ?',
		[session_id, id])!
	if rows.len != 1 {
		return error('MCP tool call not found')
	}
	return plugin_mcp_tool_call_from_row(rows[0])
}

fn plugin_mcp_tool_call_from_row(row sqlite.Row) PluginMCPToolCallApproval {
	return PluginMCPToolCallApproval{
		id:             row.val(0)
		operation_id:   row.val(1)
		plugin_name:    row.val(2)
		server_name:    row.val(3)
		tool_name:      row.val(4)
		arguments_json: row.val(5)
		status:         row.val(6)
		reviewed_at:    row.val(7)
		created_at:     row.val(8)
		updated_at:     row.val(9)
		stdio_sandbox:  mcp_stdio_review_sandbox_preview()
	}
}

struct PersonAvatarExt {
	sprite    string @[omitempty]
	outfit    string @[omitempty]
	hat       string @[omitempty]
	accessory string @[omitempty]
}

struct PersonConfigRecord {
	workspace        string
	person_id        string
	harness          string
	custom_command   string
	cli_flags        []string
	system_prompt    string
	permission_mode  string
	permissions      ?PersonPermissions
	studio_bindings  []string
	project_bindings []string
	avatar_ext       PersonAvatarExt
	reports_to       string
	department       string
	title            string
	org_id           string
	reasoning_effort string
	updated_at       string
}

fn migrate_people_org_and_company_blueprints(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	add_column_if_missing(db, 'person_configs', 'reports_to', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'person_configs', 'department', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'person_configs', 'title', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'person_configs', 'org_id', "TEXT NOT NULL DEFAULT ''")!
	db.exec("CREATE TABLE IF NOT EXISTS company_budget_policies (
		scope_key TEXT NOT NULL,
		id TEXT NOT NULL,
		scope TEXT NOT NULL,
		name TEXT NOT NULL DEFAULT '',
		max_tokens INTEGER,
		max_cost_usd REAL,
		max_seconds INTEGER,
		max_daily_posts INTEGER,
		notes TEXT NOT NULL DEFAULT '',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (scope_key, id)
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS company_starter_goals (
		scope_key TEXT NOT NULL,
		id TEXT NOT NULL,
		title TEXT NOT NULL,
		description TEXT NOT NULL DEFAULT '',
		department TEXT NOT NULL DEFAULT '',
		owner_person_id TEXT NOT NULL DEFAULT '',
		acceptance_criteria_json TEXT NOT NULL DEFAULT '[]',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (scope_key, id)
	)")!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (70)')!
	db.commit()!
}

fn migrate_person_configs_and_sessions(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS person_configs (
		workspace TEXT NOT NULL,
		person_id TEXT NOT NULL,
		harness TEXT NOT NULL DEFAULT '',
		custom_command TEXT NOT NULL DEFAULT '',
		cli_flags_json TEXT NOT NULL DEFAULT '[]',
		system_prompt TEXT NOT NULL DEFAULT '',
		permission_mode TEXT NOT NULL DEFAULT '',
		permissions_json TEXT NOT NULL DEFAULT '{}',
		studio_bindings_json TEXT NOT NULL DEFAULT '[]',
		project_bindings_json TEXT NOT NULL DEFAULT '[]',
		avatar_ext_json TEXT NOT NULL DEFAULT '{}',
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		PRIMARY KEY (workspace, person_id)
	)")!
	for column in [
		['person_id', "TEXT NOT NULL DEFAULT ''"],
		['harness', "TEXT NOT NULL DEFAULT ''"],
		['custom_command', "TEXT NOT NULL DEFAULT ''"],
		['cli_flags_json', "TEXT NOT NULL DEFAULT '[]'"],
		['system_prompt', "TEXT NOT NULL DEFAULT ''"],
		['permissions_json', "TEXT NOT NULL DEFAULT '{}'"],
		['skills_json', "TEXT NOT NULL DEFAULT '[]'"],
		['mcp_servers_json', "TEXT NOT NULL DEFAULT '[]'"],
		['budget_json', "TEXT NOT NULL DEFAULT '{}'"],
	] {
		add_column_if_missing(db, 'sessions', column[0], column[1])!
	}
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (64)')!
	db.commit()!
}

fn person_config_from_row(row sqlite.Row) PersonConfigRecord {
	avatar_ext := json2.decode[PersonAvatarExt](row.val(10)) or { PersonAvatarExt{} }
	return PersonConfigRecord{
		workspace:        row.val(0)
		person_id:        row.val(1)
		harness:          row.val(2)
		custom_command:   row.val(3)
		cli_flags:        decode_session_string_array_json(row.val(4))
		system_prompt:    row.val(5)
		permission_mode:  row.val(6)
		permissions:      decode_session_permissions_json(row.val(7))
		studio_bindings:  decode_session_string_array_json(row.val(8))
		project_bindings: decode_session_string_array_json(row.val(9))
		avatar_ext:       avatar_ext
		reports_to:       row.val(11)
		department:       row.val(12)
		title:            row.val(13)
		org_id:           row.val(14)
		reasoning_effort: row.val(15)
		updated_at:       row.val(16)
	}
}

fn (mut store Store) upsert_person_config(workspace string, person Person) ! {
	ws := canonical_workspace_root(workspace) or { workspace.trim_space() }
	cli_flags_json := if person.cli_flags.len > 0 { json2.encode(person.cli_flags) } else { '[]' }
	permissions_json := if perm := person.permissions { json2.encode(perm) } else { '{}' }
	studio_json := if person.studio_bindings.len > 0 {
		json2.encode(person.studio_bindings)
	} else {
		'[]'
	}
	project_json := if person.project_bindings.len > 0 {
		json2.encode(person.project_bindings)
	} else {
		'[]'
	}
	avatar_ext := if av := person.avatar {
		PersonAvatarExt{
			sprite:    av.sprite
			outfit:    av.outfit
			hat:       av.hat
			accessory: av.accessory
		}
	} else {
		PersonAvatarExt{}
	}
	avatar_ext_json := if avatar_ext.sprite.len > 0 || avatar_ext.outfit.len > 0
		|| avatar_ext.hat.len > 0 || avatar_ext.accessory.len > 0 {
		json2.encode(avatar_ext)
	} else {
		'{}'
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param_many('INSERT INTO person_configs (workspace, person_id, harness, custom_command, cli_flags_json, system_prompt, permission_mode, permissions_json, studio_bindings_json, project_bindings_json, avatar_ext_json, reports_to, department, title, org_id, reasoning_effort, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP) ON CONFLICT(workspace, person_id) DO UPDATE SET harness = excluded.harness, custom_command = excluded.custom_command, cli_flags_json = excluded.cli_flags_json, system_prompt = excluded.system_prompt, permission_mode = excluded.permission_mode, permissions_json = excluded.permissions_json, studio_bindings_json = excluded.studio_bindings_json, project_bindings_json = excluded.project_bindings_json, avatar_ext_json = excluded.avatar_ext_json, reports_to = excluded.reports_to, department = excluded.department, title = excluded.title, org_id = excluded.org_id, reasoning_effort = excluded.reasoning_effort, updated_at = CURRENT_TIMESTAMP',
		[ws, person.id, person.harness, person.custom_command, cli_flags_json, person.system_prompt,
			person.permission_mode, permissions_json, studio_json, project_json, avatar_ext_json,
			person.reports_to.trim_space(), person.department.trim_space(), person.title.trim_space(),
			person.org_id.trim_space(), normalize_reasoning_effort(person.reasoning_effort) or { '' }])!
}

fn (mut store Store) get_person_config(workspace string, person_id string) ?PersonConfigRecord {
	ws := canonical_workspace_root(workspace) or { workspace.trim_space() }
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many('SELECT workspace, person_id, harness, custom_command, cli_flags_json, system_prompt, permission_mode, permissions_json, studio_bindings_json, project_bindings_json, avatar_ext_json, reports_to, department, title, org_id, reasoning_effort, updated_at FROM person_configs WHERE workspace = ? AND person_id = ?',
		[ws, person_id]) or { return none }
	if rows.len != 1 {
		return none
	}
	return person_config_from_row(rows[0])
}

fn (mut store Store) list_person_configs(workspace string) map[string]PersonConfigRecord {
	ws := canonical_workspace_root(workspace) or { workspace.trim_space() }
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT workspace, person_id, harness, custom_command, cli_flags_json, system_prompt, permission_mode, permissions_json, studio_bindings_json, project_bindings_json, avatar_ext_json, reports_to, department, title, org_id, reasoning_effort, updated_at FROM person_configs WHERE workspace = ?',
		ws) or { return map[string]PersonConfigRecord{} }
	mut out := map[string]PersonConfigRecord{}
	for row in rows {
		rec := person_config_from_row(row)
		out[rec.person_id] = rec
	}
	return out
}

fn (mut store Store) delete_person_config(workspace string, person_id string) !bool {
	ws := canonical_workspace_root(workspace) or { workspace.trim_space() }
	pid := person_id.trim_space().to_lower()
	store.mu.lock()
	defer { store.mu.unlock() }
	existing := store.db.exec_param_many('SELECT person_id FROM person_configs WHERE workspace = ? AND person_id = ?',
		[ws, pid])!
	_ = store.db.exec_param_many('DELETE FROM person_configs WHERE workspace = ? AND person_id = ?',
		[ws, pid])!
	return existing.len > 0
}

const default_social_blocked_patterns_json = '["nanlabs/*","skypiea*",".audit-private"]'

fn migrate_clean_slate_core(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS presets (
		id TEXT PRIMARY KEY NOT NULL,
		name TEXT NOT NULL,
		role TEXT NOT NULL DEFAULT '',
		goal TEXT NOT NULL DEFAULT '',
		system_prompt TEXT NOT NULL DEFAULT '',
		harness TEXT NOT NULL DEFAULT '',
		preferred_provider TEXT NOT NULL DEFAULT '',
		preferred_model TEXT NOT NULL DEFAULT '',
		cli_flags_json TEXT NOT NULL DEFAULT '[]',
		skills_json TEXT NOT NULL DEFAULT '[]',
		mcp_servers_json TEXT NOT NULL DEFAULT '[]',
		execution_policy TEXT NOT NULL DEFAULT 'ask',
		avatar_sprite TEXT NOT NULL DEFAULT '',
		avatar_accent TEXT NOT NULL DEFAULT '',
		archived INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
		updated_at INTEGER NOT NULL DEFAULT 0
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS presets_archived_name_idx ON presets (archived, name)')!
	db.exec("CREATE TABLE IF NOT EXISTS project_groups (
		id TEXT PRIMARY KEY NOT NULL,
		name TEXT NOT NULL,
		description TEXT NOT NULL DEFAULT '',
		updated_at INTEGER NOT NULL DEFAULT 0
	)")!
	add_column_if_missing(db, 'projects', 'memory_enabled', 'INTEGER NOT NULL DEFAULT 0')!
	add_column_if_missing(db, 'projects', 'memory_file_sync', 'INTEGER NOT NULL DEFAULT 0')!
	add_column_if_missing(db, 'projects', 'group_id', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'projects', 'public_visibility', "TEXT NOT NULL DEFAULT 'private'")!
	db.exec("CREATE TABLE IF NOT EXISTS project_memories (
		id TEXT PRIMARY KEY NOT NULL,
		project_id TEXT NOT NULL,
		kind TEXT NOT NULL DEFAULT 'learning',
		title TEXT NOT NULL,
		body_md TEXT NOT NULL DEFAULT '',
		pinned INTEGER NOT NULL DEFAULT 0 CHECK (pinned IN (0, 1)),
		updated_at INTEGER NOT NULL DEFAULT 0
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS project_memories_project_idx ON project_memories (project_id, pinned DESC, updated_at DESC)')!
	if sqlite_supports_fts5(db) {
		db.exec("CREATE VIRTUAL TABLE IF NOT EXISTS project_memories_fts USING fts5(id UNINDEXED, project_id UNINDEXED, title, body_md, tokenize='unicode61')")!
	}
	db.exec("CREATE TABLE IF NOT EXISTS automations (
		id TEXT PRIMARY KEY NOT NULL,
		project_id TEXT NOT NULL DEFAULT '',
		name TEXT NOT NULL,
		schedule TEXT NOT NULL DEFAULT '',
		trigger_kind TEXT NOT NULL DEFAULT 'manual',
		prompt TEXT NOT NULL DEFAULT '',
		preset_id TEXT NOT NULL DEFAULT '',
		enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
		last_run_at INTEGER NOT NULL DEFAULT 0,
		updated_at INTEGER NOT NULL DEFAULT 0
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS automations_project_idx ON automations (project_id, name)')!
	db.exec("CREATE TABLE IF NOT EXISTS automation_runs (
		id TEXT PRIMARY KEY NOT NULL,
		automation_id TEXT NOT NULL REFERENCES automations(id) ON DELETE CASCADE,
		project_id TEXT NOT NULL DEFAULT '',
		status TEXT NOT NULL DEFAULT 'queued',
		summary TEXT NOT NULL DEFAULT '',
		artifact_path TEXT NOT NULL DEFAULT '',
		started_at INTEGER NOT NULL DEFAULT 0,
		finished_at INTEGER NOT NULL DEFAULT 0
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS automation_runs_automation_idx ON automation_runs (automation_id, started_at DESC)')!
	db.exec('CREATE TABLE IF NOT EXISTS social_policy (
		id TEXT PRIMARY KEY NOT NULL,
		blocked_patterns_json TEXT NOT NULL DEFAULT \'["nanlabs/*","skypiea*",".audit-private"]\',
		require_approval INTEGER NOT NULL DEFAULT 1 CHECK (require_approval IN (0, 1)),
		paused INTEGER NOT NULL DEFAULT 0 CHECK (paused IN (0, 1)),
		updated_at INTEGER NOT NULL DEFAULT 0
	)')!
	_ = db.exec_param_many("INSERT OR IGNORE INTO social_policy (id, blocked_patterns_json, require_approval, paused, updated_at) VALUES ('default', ?, 1, 0, 0)",
		[default_social_blocked_patterns_json])!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (66)')!
	db.commit()!
}

fn migrate_assistant_session_kind(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	add_column_if_missing(db, 'sessions', 'session_kind', "TEXT NOT NULL DEFAULT 'workspace'")!
	db.exec('CREATE INDEX IF NOT EXISTS sessions_kind_created ON sessions (session_kind, created_at DESC, id DESC)')!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (68)')!
	db.commit()!
}

fn migrate_session_updated_at(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	add_column_if_missing(db, 'sessions', 'updated_at', "TEXT NOT NULL DEFAULT ''")!
	db.exec("UPDATE sessions SET updated_at = COALESCE((SELECT MAX(m.created_at) FROM messages m WHERE m.session_id = sessions.id), created_at) WHERE updated_at = ''")!
	db.exec('CREATE INDEX IF NOT EXISTS sessions_kind_updated ON sessions (session_kind, updated_at DESC)')!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (74)')!
	db.commit()!
}
