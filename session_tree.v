module main

import db.sqlite
import os
import uuid

pub struct SessionForkInput {
pub:
	turn_index    ?int   @[json: 'turn_index']
	label         string @[json: 'label']
	checkpoint_id string @[json: 'checkpoint_id']
}

pub struct SessionTreeCheckpoint {
pub:
	turn_index    int    @[json: 'turn_index']
	checkpoint_id string @[json: 'checkpoint_id']
	label         string @[json: 'label']
	created_at    string @[json: 'created_at']
}

pub struct SessionTreeNode {
pub:
	id                string                  @[json: 'id']
	title             string                  @[json: 'title']
	directory         string                  @[json: 'directory']
	created_at        string                  @[json: 'created_at']
	parent_session_id string                  @[json: 'parent_session_id']
	parent_turn_index int                     @[json: 'parent_turn_index']
	branch_label      string                  @[json: 'branch_label']
	turn_count        int                     @[json: 'turn_count']
	status            string                  @[json: 'status']
	checkpoint_id     string                  @[json: 'checkpoint_id']
	checkpoint_ids    []string                @[json: 'checkpoint_ids']
	checkpoints       []SessionTreeCheckpoint @[json: 'checkpoints']
	depth             int                     @[json: 'depth']
	is_current        bool                    @[json: 'is_current']
	children          []SessionTreeNode       @[json: 'children']
}

pub struct SessionTreeView {
pub:
	root_session_id    string          @[json: 'root_session_id']
	current_session_id string          @[json: 'current_session_id']
	total_nodes        int             @[json: 'total_nodes']
	ancestors          []string        @[json: 'ancestors']
	root               SessionTreeNode @[json: 'root']
}

pub struct SessionRewindInput {
pub:
	turn_index         int    @[json: 'turn_index']
	checkpoint_id      string @[json: 'checkpoint_id']
	restore_checkpoint bool   @[json: 'restore_checkpoint']
}

pub struct SessionRewindResult {
pub:
	session_id             string @[json: 'session_id']
	previous_turn_count    int    @[json: 'previous_turn_count']
	rewound_turn_count     int    @[json: 'rewound_turn_count']
	removed_messages       int    @[json: 'removed_messages']
	checkpoint_restored    bool   @[json: 'checkpoint_restored']
	restored_checkpoint_id string @[json: 'restored_checkpoint_id']
	safety_checkpoint_id   string @[json: 'safety_checkpoint_id']
}

struct SessionTreeRow {
	id                string
	title             string
	directory         string
	created_at        string
	parent_session_id string
	parent_turn_index int
	branch_label      string
	checkpoint_id     string
	turn_count        int
	status            string
}

fn migrate_session_tree(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	add_column_if_missing(db, 'sessions', 'parent_session_id', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'sessions', 'parent_turn_index', 'INTEGER NOT NULL DEFAULT 0')!
	add_column_if_missing(db, 'sessions', 'branch_label', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'sessions', 'checkpoint_id', "TEXT NOT NULL DEFAULT ''")!
	db.exec('CREATE INDEX IF NOT EXISTS sessions_parent_session_id ON sessions (parent_session_id)')!
	db.exec("CREATE TABLE IF NOT EXISTS session_turn_checkpoints (
		id INTEGER PRIMARY KEY AUTOINCREMENT,
		session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
		turn_index INTEGER NOT NULL,
		checkpoint_id TEXT NOT NULL,
		label TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS session_turn_checkpoints_session ON session_turn_checkpoints (session_id, turn_index, id)')!
	db.exec('INSERT INTO schema_migrations (version) VALUES (47)')!
	db.commit()!
}

fn valid_branch_label(label string) bool {
	if label.len > 200 {
		return false
	}
	for c in label {
		if c < 32 || c == 127 {
			return false
		}
	}
	return true
}

fn format_forked_session_title(source_title string, branch_label string) string {
	clean_label := branch_label.trim_space()
	if clean_label.len > 0 {
		candidate := '${source_title} [${clean_label}]'
		if candidate.len <= 200 {
			return candidate
		}
		max_prefix := 200 - clean_label.len - 3
		if max_prefix > 0 && max_prefix < source_title.len {
			return '${source_title[..max_prefix]} [${clean_label}]'
		}
		return clean_label
	}
	if source_title.ends_with(' (fork)') {
		return source_title
	}
	return '${source_title} (fork)'
}

fn (store &Store) checkpoint_data_dir() string {
	if store.path != '' && store.path != ':memory:' {
		return os.dir(store.path)
	}
	return default_data_dir()
}

fn (mut store Store) session_turn_count(session_id string) !int {
	store.mu.lock()
	defer { store.mu.unlock() }
	exists := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', session_id)!
	if exists.len != 1 {
		return error('session not found')
	}
	rows := store.db.exec_param('SELECT COUNT(*) FROM messages WHERE session_id = ?', session_id)!
	if rows.len != 1 {
		return 0
	}
	return rows[0].val(0).int()
}

fn (mut store Store) record_session_turn_checkpoint(session_id string, turn_index int, checkpoint_id string, label string) !SessionTreeCheckpoint {
	clean_checkpoint := checkpoint_id.trim_space()
	if !valid_shadow_checkpoint_id(clean_checkpoint) {
		return error('invalid checkpoint id "${checkpoint_id}"')
	}
	clean_label := label.trim_space()
	if !valid_branch_label(clean_label) {
		return error('invalid branch label')
	}
	if turn_index < 0 {
		return error('invalid turn_index ${turn_index}: must be >= 0')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	exists := store.db.exec_param('SELECT id FROM sessions WHERE id = ?', session_id)!
	if exists.len != 1 {
		return error('session not found')
	}
	store.db.begin()!
	_ = store.db.exec_param_many('INSERT INTO session_turn_checkpoints (session_id, turn_index, checkpoint_id, label) VALUES (?, ?, ?, ?)',
		[session_id, turn_index.str(), clean_checkpoint, clean_label]) or {
		store.db.rollback() or {}
		return error('unable to record session turn checkpoint')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session turn checkpoint')
	}
	rows := store.db.exec_param_many('SELECT turn_index, checkpoint_id, label, created_at FROM session_turn_checkpoints WHERE session_id = ? AND turn_index = ? AND checkpoint_id = ? ORDER BY id DESC LIMIT 1',
		[session_id, turn_index.str(), clean_checkpoint])!
	if rows.len != 1 {
		return error('recorded session turn checkpoint could not be read')
	}
	return SessionTreeCheckpoint{
		turn_index:    rows[0].val(0).int()
		checkpoint_id: rows[0].val(1)
		label:         rows[0].val(2)
		created_at:    rows[0].val(3)
	}
}

// fork_session_at_turn creates a child branch session linked to parent_session_id
// and parent_turn_index, copying conversation history up to turn_index without
// mutating the parent session.
fn (mut store Store) fork_session_at_turn(session_id string, turn_index int, label string) !Session {
	return store.fork_session_at_turn_with_checkpoint(session_id, turn_index, label, '')
}

fn (mut store Store) fork_session_at_turn_with_checkpoint(session_id string, turn_index int, label string, checkpoint_id string) !Session {
	clean_label := label.trim_space()
	if !valid_branch_label(clean_label) {
		return error('invalid branch label')
	}
	clean_checkpoint := checkpoint_id.trim_space()
	if clean_checkpoint.len > 0 && !valid_shadow_checkpoint_id(clean_checkpoint) {
		return error('invalid checkpoint id "${checkpoint_id}"')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	source_rows := store.db.exec_param('SELECT title, directory, preferred_provider, preferred_model, session_kind FROM sessions WHERE id = ?',
		session_id)!
	if source_rows.len != 1 {
		return error('session not found')
	}
	if source_rows[0].val(4) == session_kind_veasel_assistant {
		return error('cannot fork veasel_assistant session')
	}
	count_rows := store.db.exec_param('SELECT COUNT(*) FROM messages WHERE session_id = ?',
		session_id)!
	total_turns := if count_rows.len == 1 { count_rows[0].val(0).int() } else { 0 }
	if turn_index < 0 || turn_index > total_turns {
		return error('invalid turn_index ${turn_index}: session has ${total_turns} turns')
	}
	mut effective_checkpoint := clean_checkpoint
	if effective_checkpoint.len == 0 {
		cp_rows := store.db.exec_param_many('SELECT checkpoint_id FROM session_turn_checkpoints WHERE session_id = ? AND turn_index = ? ORDER BY id DESC LIMIT 1',
			[session_id, turn_index.str()])!
		if cp_rows.len == 1 {
			effective_checkpoint = cp_rows[0].val(0)
		}
	}
	source_title := source_rows[0].val(0)
	source_directory := source_rows[0].val(1)
	id := uuid.new_v4().str()
	title := format_forked_session_title(source_title, clean_label)
	store.db.begin()!
	// A fork keeps provider/model preferences, never inherits elevated permission_mode.
	_ = store.db.exec_param_many('INSERT INTO sessions (id, title, directory, preferred_provider, preferred_model, parent_session_id, parent_turn_index, branch_label, checkpoint_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
		[
			id,
			title,
			source_directory,
			source_rows[0].val(2),
			source_rows[0].val(3),
			session_id,
			turn_index.str(),
			clean_label,
			effective_checkpoint,
		]) or {
		store.db.rollback() or {}
		return error('unable to write forked session')
	}
	if turn_index > 0 {
		_ = store.db.exec_param_many('INSERT INTO messages (session_id, role, content) SELECT ?, role, content FROM messages WHERE session_id = ? ORDER BY id ASC LIMIT ?',
			[id, session_id, turn_index.str()]) or {
			store.db.rollback() or {}
			return error('unable to copy session history')
		}
	}
	_ = store.db.exec_param_many('INSERT INTO session_turn_checkpoints (session_id, turn_index, checkpoint_id, label) SELECT ?, turn_index, checkpoint_id, label FROM session_turn_checkpoints WHERE session_id = ? AND turn_index <= ? ORDER BY id ASC',
		[id, session_id, turn_index.str()]) or {
		store.db.rollback() or {}
		return error('unable to copy session checkpoints')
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
	rows := store.db.exec_param('SELECT ${session_columns} FROM sessions WHERE id = ?', id)!
	if rows.len != 1 {
		return error('forked session could not be read')
	}
	return session_from_row(rows[0])
}

fn (mut store Store) load_session_tree_row_unlocked(session_id string) !SessionTreeRow {
	rows := store.db.exec_param("SELECT id, title, directory, created_at, parent_session_id, parent_turn_index, branch_label, checkpoint_id, (SELECT COUNT(*) FROM messages m WHERE m.session_id = sessions.id), COALESCE((SELECT o.status FROM session_operations o WHERE o.session_id = sessions.id ORDER BY o.rowid DESC LIMIT 1), 'idle') FROM sessions WHERE id = ?",
		session_id)!
	if rows.len != 1 {
		return error('session not found')
	}
	return session_tree_row_from_sqlite(rows[0])
}

fn session_tree_row_from_sqlite(row sqlite.Row) SessionTreeRow {
	return SessionTreeRow{
		id:                row.val(0)
		title:             row.val(1)
		directory:         row.val(2)
		created_at:        row.val(3)
		parent_session_id: row.val(4)
		parent_turn_index: row.val(5).int()
		branch_label:      row.val(6)
		checkpoint_id:     row.val(7)
		turn_count:        row.val(8).int()
		status:            row.val(9)
	}
}

fn (mut store Store) load_session_checkpoints_unlocked(session_id string) ![]SessionTreeCheckpoint {
	rows := store.db.exec_param('SELECT turn_index, checkpoint_id, label, created_at FROM session_turn_checkpoints WHERE session_id = ? ORDER BY turn_index ASC, id ASC',
		session_id)!
	mut items := []SessionTreeCheckpoint{cap: rows.len}
	for row in rows {
		items << SessionTreeCheckpoint{
			turn_index:    row.val(0).int()
			checkpoint_id: row.val(1)
			label:         row.val(2)
			created_at:    row.val(3)
		}
	}
	return items
}

fn (mut store Store) build_session_tree_node_unlocked(row SessionTreeRow, current_session_id string, depth int, mut visited map[string]bool, mut total_nodes &int) !SessionTreeNode {
	visited[row.id] = true
	unsafe {
		*total_nodes = *total_nodes + 1
	}
	checkpoints := store.load_session_checkpoints_unlocked(row.id)!
	mut checkpoint_ids := []string{}
	mut seen_cp := map[string]bool{}
	if row.checkpoint_id.len > 0 {
		checkpoint_ids << row.checkpoint_id
		seen_cp[row.checkpoint_id] = true
	}
	for cp in checkpoints {
		if cp.checkpoint_id.len > 0 && !seen_cp[cp.checkpoint_id] {
			checkpoint_ids << cp.checkpoint_id
			seen_cp[cp.checkpoint_id] = true
		}
	}
	child_rows := store.db.exec_param("SELECT id, title, directory, created_at, parent_session_id, parent_turn_index, branch_label, checkpoint_id, (SELECT COUNT(*) FROM messages m WHERE m.session_id = sessions.id), COALESCE((SELECT o.status FROM session_operations o WHERE o.session_id = sessions.id ORDER BY o.rowid DESC LIMIT 1), 'idle') FROM sessions WHERE parent_session_id = ? ORDER BY parent_turn_index ASC, created_at ASC, id ASC",
		row.id)!
	mut children := []SessionTreeNode{cap: child_rows.len}
	for child_sqlite in child_rows {
		child := session_tree_row_from_sqlite(child_sqlite)
		if visited[child.id] {
			continue
		}
		children << store.build_session_tree_node_unlocked(child, current_session_id, depth + 1, mut
			visited, mut total_nodes)!
	}
	return SessionTreeNode{
		id:                row.id
		title:             row.title
		directory:         row.directory
		created_at:        row.created_at
		parent_session_id: row.parent_session_id
		parent_turn_index: row.parent_turn_index
		branch_label:      row.branch_label
		turn_count:        row.turn_count
		status:            row.status
		checkpoint_id:     row.checkpoint_id
		checkpoint_ids:    checkpoint_ids
		checkpoints:       checkpoints
		depth:             depth
		is_current:        row.id == current_session_id
		children:          children
	}
}

// get_session_tree returns the full ancestor/descendant session tree containing
// session_id, including branch labels, turn counts, status, and linked shadow
// checkpoint IDs.
fn (mut store Store) get_session_tree(session_id string) !SessionTreeView {
	store.mu.lock()
	defer { store.mu.unlock() }
	mut cursor := store.load_session_tree_row_unlocked(session_id)!
	mut ancestor_chain := []string{}
	mut seen_up := map[string]bool{}
	seen_up[cursor.id] = true
	for cursor.parent_session_id.len > 0 && !seen_up[cursor.parent_session_id] {
		parent := store.load_session_tree_row_unlocked(cursor.parent_session_id) or { break }
		ancestor_chain << parent.id
		seen_up[parent.id] = true
		cursor = parent
	}
	// Reverse ancestor_chain so it runs from root down to immediate parent.
	mut ancestors := []string{cap: ancestor_chain.len}
	for i := ancestor_chain.len - 1; i >= 0; i-- {
		ancestors << ancestor_chain[i]
	}
	mut visited := map[string]bool{}
	mut total_nodes := 0
	root := store.build_session_tree_node_unlocked(cursor, session_id, 0, mut visited, mut
		&total_nodes)!
	return SessionTreeView{
		root_session_id:    cursor.id
		current_session_id: session_id
		total_nodes:        total_nodes
		ancestors:          ancestors
		root:               root
	}
}

fn (mut store Store) has_active_workspace_operation_unlocked(workspace string) !bool {
	canonical_target := os.real_path(workspace)
	rows := store.db.exec("SELECT DISTINCT s.directory FROM sessions s INNER JOIN session_operations o ON o.session_id = s.id WHERE o.status IN ('running', 'cancelling', 'queued')")!
	for row in rows {
		dir := row.val(0)
		if dir == workspace || os.real_path(dir) == canonical_target {
			return true
		}
	}
	return false
}

fn checkpoint_id_matches(recorded string, requested string) bool {
	if recorded.len == 0 || requested.len == 0 {
		return false
	}
	return recorded == requested || recorded.starts_with(requested)
}

fn (mut store Store) checkpoint_belongs_to_lineage_unlocked(session_id string, checkpoint_id string) !bool {
	mut cursor_id := session_id
	mut seen := map[string]bool{}
	for cursor_id.len > 0 && !seen[cursor_id] {
		seen[cursor_id] = true
		rows := store.db.exec_param('SELECT parent_session_id, checkpoint_id FROM sessions WHERE id = ?',
			cursor_id)!
		if rows.len != 1 {
			break
		}
		if checkpoint_id_matches(rows[0].val(1), checkpoint_id) {
			return true
		}
		cp_rows := store.db.exec_param('SELECT checkpoint_id FROM session_turn_checkpoints WHERE session_id = ?',
			cursor_id)!
		for cp_row in cp_rows {
			if checkpoint_id_matches(cp_row.val(0), checkpoint_id) {
				return true
			}
		}
		cursor_id = rows[0].val(0)
	}
	return false
}

// rewind_session truncates a session's conversation history back to turn_index
// and optionally restores a linked or explicit shadow git checkpoint.
fn (mut store Store) rewind_session(session_id string, input SessionRewindInput, data_dir string) !SessionRewindResult {
	explicit_cp := input.checkpoint_id.trim_space()
	if explicit_cp.len > 0 && !valid_shadow_checkpoint_id(explicit_cp) {
		return error('invalid checkpoint id "${input.checkpoint_id}"')
	}
	wants_restore := input.restore_checkpoint || explicit_cp.len > 0

	// Hold store.mu across validation, optional shadow restore, and SQLite
	// truncation so no concurrent turn can start in the session or workspace
	// between active-operation checks and checkpoint restore (no TOCTOU window).
	store.mu.lock()
	defer { store.mu.unlock() }

	session_rows := store.db.exec_param('SELECT directory, checkpoint_id, parent_turn_index FROM sessions WHERE id = ?',
		session_id)!
	if session_rows.len != 1 {
		return error('session not found')
	}
	workspace := session_rows[0].val(0)
	session_cp := session_rows[0].val(1)
	parent_turn_idx := session_rows[0].val(2).int()

	active_ops := store.db.exec_param("SELECT COUNT(*) FROM session_operations WHERE session_id = ? AND status IN ('running', 'cancelling', 'queued')",
		session_id)!
	if active_ops.len == 1 && active_ops[0].val(0).int() > 0 {
		return error('cannot rewind session while an operation is active')
	}
	if wants_restore && store.has_active_workspace_operation_unlocked(workspace)! {
		return error('cannot rewind workspace checkpoint while another session in the workspace has an active operation')
	}

	count_rows := store.db.exec_param('SELECT COUNT(*) FROM messages WHERE session_id = ?',
		session_id)!
	current_count := if count_rows.len == 1 { count_rows[0].val(0).int() } else { 0 }
	if input.turn_index < 0 || input.turn_index > current_count {
		return error('invalid turn_index ${input.turn_index}: session has ${current_count} turns')
	}

	mut target_checkpoint := explicit_cp
	if explicit_cp.len > 0 {
		if !store.checkpoint_belongs_to_lineage_unlocked(session_id, explicit_cp)! {
			return error('invalid checkpoint id "${input.checkpoint_id}": checkpoint does not belong to session lineage')
		}
	} else if wants_restore {
		cp_rows := store.db.exec_param_many('SELECT checkpoint_id FROM session_turn_checkpoints WHERE session_id = ? AND turn_index = ? ORDER BY id DESC LIMIT 1',
			[session_id, input.turn_index.str()])!
		if cp_rows.len == 1 {
			target_checkpoint = cp_rows[0].val(0)
		} else if session_cp.len > 0 && input.turn_index == parent_turn_idx {
			target_checkpoint = session_cp
		}
	}

	// Perform optional shadow git checkpoint restore BEFORE mutating SQLite,
	// so missing/unrestorable checkpoints leave conversation history untouched.
	mut checkpoint_restored := false
	mut restored_checkpoint_id := ''
	mut safety_checkpoint_id := ''
	if wants_restore {
		if target_checkpoint.len == 0 {
			return error('no shadow checkpoint recorded for turn_index ${input.turn_index}')
		}
		if !os.is_dir(workspace) {
			return error('workspace directory does not exist: ${workspace}')
		}
		restore_res := restore_shadow_checkpoint(data_dir, workspace, target_checkpoint)!
		checkpoint_restored = true
		restored_checkpoint_id = restore_res.restored_id
		safety_checkpoint_id = restore_res.safety_checkpoint
	}

	// Atomically rewind SQLite messages & checkpoints beyond turn_index.
	store.db.begin()!
	if input.turn_index == 0 {
		_ = store.db.exec_param('DELETE FROM messages WHERE session_id = ?', session_id) or {
			store.db.rollback() or {}
			return error('unable to rewind session messages')
		}
	} else {
		offset := input.turn_index - 1
		cutoff_rows := store.db.exec_param_many('SELECT id FROM messages WHERE session_id = ? ORDER BY id ASC LIMIT 1 OFFSET ?',
			[session_id, offset.str()]) or {
			store.db.rollback() or {}
			return error('unable to locate rewind turn boundary')
		}
		if cutoff_rows.len == 1 {
			cutoff_id := cutoff_rows[0].val(0)
			_ = store.db.exec_param_many('DELETE FROM messages WHERE session_id = ? AND id > ?',
				[session_id, cutoff_id]) or {
				store.db.rollback() or {}
				return error('unable to rewind session messages')
			}
		}
	}
	_ = store.db.exec_param_many('DELETE FROM session_turn_checkpoints WHERE session_id = ? AND turn_index > ?',
		[session_id, input.turn_index.str()]) or {
		store.db.rollback() or {}
		return error('unable to prune rewound session checkpoints')
	}
	_ = store.db.exec_param2('INSERT INTO events (type, session_id) VALUES (?, ?)', 'session.rewound',
		session_id) or {
		store.db.rollback() or {}
		return error('unable to record session rewind event')
	}
	store.db.commit() or {
		store.db.rollback() or {}
		return error('unable to commit session rewind')
	}
	return SessionRewindResult{
		session_id:             session_id
		previous_turn_count:    current_count
		rewound_turn_count:     input.turn_index
		removed_messages:       current_count - input.turn_index
		checkpoint_restored:    checkpoint_restored
		restored_checkpoint_id: restored_checkpoint_id
		safety_checkpoint_id:   safety_checkpoint_id
	}
}
