module main

import encoding.utf8
import os
import sync
import uuid

// Zed-inspired MultiBuffer & EditorSessionManager for Veasel's native editor.
//
// Manages open workspace buffers per session with strict workspace confinement,
// atomic save-to-disk, external-change detection & reload, and unified
// multi-file excerpt / diff composition.

const max_editor_file_bytes = 16_000_000
const max_editor_open_buffers_per_session = 128
const default_editor_viewport_lines = 200
const max_editor_viewport_lines = 2_000

pub struct EditorBufferSummary {
pub:
	buffer_id    string @[json: 'buffer_id']
	session_id   string @[json: 'session_id']
	path         string
	version      u64
	dirty        bool
	line_count   int  @[json: 'line_count']
	byte_len     int  @[json: 'byte_len']
	utf16_len    int  @[json: 'utf16_len']
	can_undo     bool @[json: 'can_undo']
	can_redo     bool @[json: 'can_redo']
	external_mod bool @[json: 'external_mod']
}

pub struct EditorBufferSnapshot {
pub:
	buffer_id  string @[json: 'buffer_id']
	session_id string @[json: 'session_id']
	path       string
	version    u64
	dirty      bool
	line_count int @[json: 'line_count']
	byte_len   int @[json: 'byte_len']
	utf16_len  int @[json: 'utf16_len']
	start_line int @[json: 'start_line']
	end_line   int @[json: 'end_line']
	lines      []string
	selections []SelectionRange
	primary    int
	can_undo   bool @[json: 'can_undo']
	can_redo   bool @[json: 'can_redo']
	reloaded   bool
}

pub struct EditorEditResult {
pub:
	buffer_id  string @[json: 'buffer_id']
	version    u64
	dirty      bool
	line_count int @[json: 'line_count']
	byte_len   int @[json: 'byte_len']
	utf16_len  int @[json: 'utf16_len']
	selections []SelectionRange
	primary    int
	can_undo   bool @[json: 'can_undo']
	can_redo   bool @[json: 'can_redo']
	applied    bool
}

pub struct EditorSaveResult {
pub:
	buffer_id string @[json: 'buffer_id']
	path      string
	version   u64
	dirty     bool
	byte_len  int    @[json: 'byte_len']
	disk_hash string @[json: 'disk_hash']
}

pub struct EditorReloadResult {
pub:
	buffer_id string @[json: 'buffer_id']
	path      string
	reloaded  bool
	version   u64
	dirty     bool
	disk_hash string @[json: 'disk_hash']
}

pub struct Excerpt {
pub:
	buffer_id  string @[json: 'buffer_id']
	start_line int    @[json: 'start_line']
	end_line   int    @[json: 'end_line']
	label      string @[omitempty]
}

pub struct MultiBufferLine {
pub:
	virtual_line int    @[json: 'virtual_line']
	buffer_id    string @[json: 'buffer_id']
	path         string
	buffer_line  int    @[json: 'buffer_line']
	label        string @[omitempty]
	text         string
}

pub struct MultiBuffer {
pub:
	id         string
	session_id string @[json: 'session_id']
	excerpts   []Excerpt
}

pub struct MultiBufferSnapshot {
pub:
	id          string
	session_id  string @[json: 'session_id']
	total_lines int    @[json: 'total_lines']
	start_line  int    @[json: 'start_line']
	end_line    int    @[json: 'end_line']
	lines       []MultiBufferLine
}

struct ManagedBuffer {
mut:
	id             string
	session_id     string
	workspace_root string
	relative_path  string
	canonical_path string
	disk_hash      string
	disk_mtime     i64
	doc            EditorDocument
}

@[heap]
pub struct EditorSessionManager {
mut:
	mu            sync.Mutex
	buffers       map[string]&ManagedBuffer
	session_paths map[string]string // "<session_id>\n<relative_path>" -> buffer_id
}

pub fn new_editor_session_manager() &EditorSessionManager {
	return &EditorSessionManager{
		buffers:       map[string]&ManagedBuffer{}
		session_paths: map[string]string{}
	}
}

fn editor_session_path_key(session_id string, relative_path string) string {
	return '${session_id}\n${relative_path}'
}

fn normalize_editor_relative_path(relative_path string) !string {
	if relative_path.len == 0 || relative_path.len > 4_096 || os.is_abs_path(relative_path)
		|| relative_path.contains('\x00') {
		return error('editor path must be a non-empty relative path')
	}
	if workspace_has_hidden_controls(relative_path) {
		return error('editor path contains control characters')
	}
	normalized := relative_path.replace('\\', '/')
	segments := normalized.split('/')
	for segment in segments {
		if segment in ['', '.', '..'] {
			return error('editor path contains an invalid segment')
		}
		if workspace_segment_is_protected(segment) {
			return error('editor path targets a protected directory')
		}
	}
	return normalized
}

fn resolve_editor_target_path(root string, relative_path string, allow_missing bool) !(string, string, string) {
	normalized := normalize_editor_relative_path(relative_path)!
	segments := normalized.split('/')
	canonical_root := canonical_workspace_root(root)!
	joined := os.join_path(canonical_root, normalized.replace('/', os.path_separator))
	if !path_is_within(canonical_root, joined) {
		return error('editor path escapes the selected workspace root')
	}
	mut parent := canonical_root
	for segment in segments[..segments.len - 1] {
		parent = os.join_path(parent, segment)
		if os.is_link(parent) {
			return error('editor path must not traverse symbolic links')
		}
		if !os.is_dir(parent) {
			return error('editor parent directory does not exist')
		}
		parent = os.real_path(parent)
		if !path_is_within(canonical_root, parent) {
			return error('editor parent directory escapes the selected workspace root')
		}
	}
	if os.is_link(joined) {
		return error('editor path must not be a symbolic link')
	}
	confined_verify_target(canonical_root, segments)!
	if os.exists(joined) {
		if !os.is_file(joined) {
			return error('editor target is not a regular file')
		}
		if os.file_size(joined) > max_editor_file_bytes {
			return error('editor file exceeds the ${max_editor_file_bytes} byte limit')
		}
		return canonical_root, normalized, os.real_path(joined)
	}
	if !allow_missing {
		return error('editor file does not exist')
	}
	return canonical_root, normalized, joined
}

fn read_editor_text_file(canonical_path string) !string {
	bytes := confined_read_file(canonical_path, max_editor_file_bytes)!
	if bytes.contains(0) {
		return error('binary files are not supported by the native editor')
	}
	if bytes.len > 0 && !utf8.validate(&bytes[0], bytes.len) {
		return error('file is not valid UTF-8 text')
	}
	return bytes.bytestr()
}

fn write_editor_file_confined(canonical_root string, relative_path string, canonical_path string,
	content string, expected_hash string, force bool) ! {
	refuse_workspace_edit_while_git_locked(canonical_root)!
	segments := relative_path.split('/')
	temp_name := '.veasel-editor-${uuid.new_v4().str()}.tmp'
	$if !windows {
		dirfd := confined_open_dir(canonical_root, segments[..segments.len - 1])!
		defer {
			confined_close(dirfd)
		}
		mut dir_path := canonical_root
		for segment in segments[..segments.len - 1] {
			dir_path = os.join_path(dir_path, segment)
		}
		if !confined_dir_is_inside(dirfd, canonical_root, dir_path) {
			return error('editor parent directory is outside the workspace root')
		}
		leaf := segments[segments.len - 1]
		existing_fd, exists := confined_open_leaf(dirfd, leaf, true)!
		mut mode := -1
		if exists {
			existing_stat := confined_fstat(existing_fd) or {
				confined_close(existing_fd)
				return err
			}
			mode = int(existing_stat.mode & 0o777)
			if !force {
				bytes := confined_read_fd(existing_fd, max_editor_file_bytes) or {
					confined_close(existing_fd)
					return err
				}
				confined_close(existing_fd)
				if workspace_content_hash(bytes.bytestr()) != expected_hash {
					return error('editor_external_modification: file changed on disk since open/save')
				}
			} else {
				confined_close(existing_fd)
			}
		}
		confined_write_temp_and_rename(dirfd, temp_name, leaf, content, mode)!
		return
	}
	if !force && os.exists(canonical_path) {
		current := read_editor_text_file(canonical_path)!
		if workspace_content_hash(current) != expected_hash {
			return error('editor_external_modification: file changed on disk since open/save')
		}
	}
	parent := os.dir(canonical_path)
	temporary := os.join_path(parent, temp_name)
	os.write_file(temporary, content) or {
		return error('unable to write temporary editor file')
	}
	os.mv(temporary, canonical_path) or {
		os.rm(temporary) or {}
		return error('unable to replace editor file')
	}
}

fn snapshot_managed_buffer(mb &ManagedBuffer, start_line int, end_line int, reloaded bool) !EditorBufferSnapshot {
	total := mb.doc.buffer.line_count()
	mut s := start_line
	if s < 0 {
		s = 0
	}
	if s > total {
		s = total
	}
	mut e := end_line
	if e <= 0 || e > total {
		e = total
	}
	if e < s {
		e = s
	}
	if e - s > max_editor_viewport_lines {
		e = s + max_editor_viewport_lines
	}
	lines := mb.doc.buffer.slice_lines(s, e)!
	return EditorBufferSnapshot{
		buffer_id:  mb.id
		session_id: mb.session_id
		path:       mb.relative_path
		version:    mb.doc.buffer.version()
		dirty:      mb.doc.is_dirty()
		line_count: total
		byte_len:   mb.doc.buffer.len_bytes()
		utf16_len:  mb.doc.buffer.len_utf16()
		start_line: s
		end_line:   e
		lines:      lines
		selections: mb.doc.selection.ranges.clone()
		primary:    mb.doc.selection.primary
		can_undo:   mb.doc.can_undo()
		can_redo:   mb.doc.can_redo()
		reloaded:   reloaded
	}
}

pub fn (mut mgr EditorSessionManager) open_buffer(session_id string, workspace_root string,
	relative_path string, start_line int, end_line int) !EditorBufferSnapshot {
	canonical_root, normalized, canonical_path := resolve_editor_target_path(workspace_root,
		relative_path, false)!
	key := editor_session_path_key(session_id, normalized)

	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}

	if existing_id := mgr.session_paths[key] {
		if mut mb := mgr.buffers[existing_id] {
			// Auto-reload clean buffer if externally modified on disk.
			mut reloaded := false
			if !mb.doc.is_dirty() {
				disk_content := read_editor_text_file(mb.canonical_path)!
				disk_hash := workspace_content_hash(disk_content)
				if disk_hash != mb.disk_hash {
					mb.doc = new_editor_document(disk_content)!
					mb.disk_hash = disk_hash
					mb.disk_mtime = os.file_last_mod_unix(mb.canonical_path)
					reloaded = true
				}
			}
			eff_end := if end_line > 0 {
				end_line
			} else {
				start_line + default_editor_viewport_lines
			}
			return snapshot_managed_buffer(mb, start_line, eff_end, reloaded)
		}
	}

	mut session_count := 0
	for _, b in mgr.buffers {
		if b.session_id == session_id {
			session_count++
		}
	}
	if session_count >= max_editor_open_buffers_per_session {
		return error('session has reached the maximum of ${max_editor_open_buffers_per_session} open editor buffers')
	}

	content := read_editor_text_file(canonical_path)!
	doc := new_editor_document(content)!
	id := uuid.new_v4().str()
	mb := &ManagedBuffer{
		id:             id
		session_id:     session_id
		workspace_root: canonical_root
		relative_path:  normalized
		canonical_path: canonical_path
		disk_hash:      workspace_content_hash(content)
		disk_mtime:     os.file_last_mod_unix(canonical_path)
		doc:            doc
	}
	mgr.buffers[id] = mb
	mgr.session_paths[key] = id
	eff_end := if end_line > 0 { end_line } else { start_line + default_editor_viewport_lines }
	return snapshot_managed_buffer(mb, start_line, eff_end, false)
}

pub struct EditorFullDocumentState {
pub:
	buffer_id  string
	session_id string
	path       string
	text       string
	version    u64
	dirty      bool
}

pub fn (mut mgr EditorSessionManager) get_buffer(buffer_id string, start_line int, end_line int) !EditorBufferSnapshot {
	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}
	mb := mgr.buffers[buffer_id] or { return error('editor buffer not found') }
	eff_end := if end_line > 0 { end_line } else { start_line + default_editor_viewport_lines }
	return snapshot_managed_buffer(mb, start_line, eff_end, false)
}

pub fn (mut mgr EditorSessionManager) get_full_document_state(buffer_id string) !EditorFullDocumentState {
	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}
	mb := mgr.buffers[buffer_id] or { return error('editor buffer not found') }
	return EditorFullDocumentState{
		buffer_id:  mb.id
		session_id: mb.session_id
		path:       mb.relative_path
		text:       mb.doc.buffer.text()
		version:    mb.doc.buffer.version()
		dirty:      mb.doc.is_dirty()
	}
}

pub fn (mut mgr EditorSessionManager) apply_edits(buffer_id string, expected_version ?u64,
	edits []TextEdit, selections ?Selection) !EditorEditResult {
	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}
	mut mb := mgr.buffers[buffer_id] or { return error('editor buffer not found') }
	if exp := expected_version {
		if mb.doc.buffer.version() != exp {
			return error('editor_version_conflict: expected version ${exp}, current version is ${mb.doc.buffer.version()}')
		}
	}
	tx := if sel := selections {
		new_transaction_with_selection(&mb.doc.buffer, edits, sel)!
	} else {
		new_transaction(&mb.doc.buffer, edits)!
	}
	mb.doc.apply(tx)!
	return EditorEditResult{
		buffer_id:  mb.id
		version:    mb.doc.buffer.version()
		dirty:      mb.doc.is_dirty()
		line_count: mb.doc.buffer.line_count()
		byte_len:   mb.doc.buffer.len_bytes()
		utf16_len:  mb.doc.buffer.len_utf16()
		selections: mb.doc.selection.ranges.clone()
		primary:    mb.doc.selection.primary
		can_undo:   mb.doc.can_undo()
		can_redo:   mb.doc.can_redo()
		applied:    true
	}
}

pub fn (mut mgr EditorSessionManager) undo(buffer_id string) !EditorEditResult {
	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}
	mut mb := mgr.buffers[buffer_id] or { return error('editor buffer not found') }
	applied := mb.doc.undo()!
	return EditorEditResult{
		buffer_id:  mb.id
		version:    mb.doc.buffer.version()
		dirty:      mb.doc.is_dirty()
		line_count: mb.doc.buffer.line_count()
		byte_len:   mb.doc.buffer.len_bytes()
		utf16_len:  mb.doc.buffer.len_utf16()
		selections: mb.doc.selection.ranges.clone()
		primary:    mb.doc.selection.primary
		can_undo:   mb.doc.can_undo()
		can_redo:   mb.doc.can_redo()
		applied:    applied
	}
}

pub fn (mut mgr EditorSessionManager) redo(buffer_id string) !EditorEditResult {
	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}
	mut mb := mgr.buffers[buffer_id] or { return error('editor buffer not found') }
	applied := mb.doc.redo()!
	return EditorEditResult{
		buffer_id:  mb.id
		version:    mb.doc.buffer.version()
		dirty:      mb.doc.is_dirty()
		line_count: mb.doc.buffer.line_count()
		byte_len:   mb.doc.buffer.len_bytes()
		utf16_len:  mb.doc.buffer.len_utf16()
		selections: mb.doc.selection.ranges.clone()
		primary:    mb.doc.selection.primary
		can_undo:   mb.doc.can_undo()
		can_redo:   mb.doc.can_redo()
		applied:    applied
	}
}

pub fn (mut mgr EditorSessionManager) save(buffer_id string, force bool) !EditorSaveResult {
	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}
	mut mb := mgr.buffers[buffer_id] or { return error('editor buffer not found') }
	content := mb.doc.buffer.text()
	if content.len > max_editor_file_bytes {
		return error('editor buffer exceeds the ${max_editor_file_bytes} byte save limit')
	}
	write_editor_file_confined(mb.workspace_root, mb.relative_path, mb.canonical_path, content,
		mb.disk_hash, force)!
	new_hash := workspace_content_hash(content)
	mb.disk_hash = new_hash
	mb.disk_mtime = os.file_last_mod_unix(mb.canonical_path)
	mb.doc.mark_saved()
	return EditorSaveResult{
		buffer_id: mb.id
		path:      mb.relative_path
		version:   mb.doc.buffer.version()
		dirty:     mb.doc.is_dirty()
		byte_len:  mb.doc.buffer.len_bytes()
		disk_hash: new_hash
	}
}

pub fn (mut mgr EditorSessionManager) reload_if_changed(buffer_id string, force bool) !EditorReloadResult {
	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}
	mut mb := mgr.buffers[buffer_id] or { return error('editor buffer not found') }
	disk_content := read_editor_text_file(mb.canonical_path)!
	disk_hash := workspace_content_hash(disk_content)
	if disk_hash == mb.disk_hash {
		return EditorReloadResult{
			buffer_id: mb.id
			path:      mb.relative_path
			reloaded:  false
			version:   mb.doc.buffer.version()
			dirty:     mb.doc.is_dirty()
			disk_hash: mb.disk_hash
		}
	}
	if mb.doc.is_dirty() && !force {
		return error('editor_reload_conflict: buffer has unsaved edits; pass force=true to discard')
	}
	mb.doc = new_editor_document(disk_content)!
	mb.disk_hash = disk_hash
	mb.disk_mtime = os.file_last_mod_unix(mb.canonical_path)
	return EditorReloadResult{
		buffer_id: mb.id
		path:      mb.relative_path
		reloaded:  true
		version:   mb.doc.buffer.version()
		dirty:     mb.doc.is_dirty()
		disk_hash: disk_hash
	}
}

pub fn (mut mgr EditorSessionManager) close_buffer(buffer_id string) ! {
	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}
	mb := mgr.buffers[buffer_id] or { return error('editor buffer not found') }
	key := editor_session_path_key(mb.session_id, mb.relative_path)
	mgr.session_paths.delete(key)
	mgr.buffers.delete(buffer_id)
}

pub fn (mut mgr EditorSessionManager) list_session_buffers(session_id string) []EditorBufferSummary {
	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}
	mut list := []EditorBufferSummary{}
	for _, mb in mgr.buffers {
		if mb.session_id != session_id {
			continue
		}
		current_mtime := os.file_last_mod_unix(mb.canonical_path)
		list << EditorBufferSummary{
			buffer_id:    mb.id
			session_id:   mb.session_id
			path:         mb.relative_path
			version:      mb.doc.buffer.version()
			dirty:        mb.doc.is_dirty()
			line_count:   mb.doc.buffer.line_count()
			byte_len:     mb.doc.buffer.len_bytes()
			utf16_len:    mb.doc.buffer.len_utf16()
			can_undo:     mb.doc.can_undo()
			can_redo:     mb.doc.can_redo()
			external_mod: current_mtime != mb.disk_mtime
		}
	}
	list.sort(a.path < b.path)
	return list
}

// build_multibuffer_snapshot composes excerpts from one or more open buffers
// into a unified virtual line view (e.g., for multi-file diffs or search peeks).
pub fn (mut mgr EditorSessionManager) build_multibuffer_snapshot(session_id string,
	excerpts []Excerpt, start_line int, end_line int) !MultiBufferSnapshot {
	mgr.mu.lock()
	defer {
		mgr.mu.unlock()
	}
	mut all_lines := []MultiBufferLine{}
	mut virtual_idx := 0
	for ex in excerpts {
		mb := mgr.buffers[ex.buffer_id] or {
			return error('multibuffer excerpt references unknown buffer ${ex.buffer_id}')
		}
		if mb.session_id != session_id {
			return error('multibuffer excerpt buffer does not belong to session')
		}
		total := mb.doc.buffer.line_count()
		mut s := ex.start_line
		mut e := ex.end_line
		if s < 0 || e < s || e > total {
			return error('multibuffer excerpt range [${s}, ${e}) out of bounds for ${mb.relative_path} (lines=${total})')
		}
		sliced := mb.doc.buffer.slice_lines(s, e)!
		for i, text in sliced {
			all_lines << MultiBufferLine{
				virtual_line: virtual_idx
				buffer_id:    mb.id
				path:         mb.relative_path
				buffer_line:  s + i
				label:        ex.label
				text:         text
			}
			virtual_idx++
		}
	}
	total_virtual := all_lines.len
	mut vs := start_line
	if vs < 0 {
		vs = 0
	}
	if vs > total_virtual {
		vs = total_virtual
	}
	mut ve := end_line
	if ve <= 0 || ve > total_virtual {
		ve = total_virtual
	}
	if ve < vs {
		ve = vs
	}
	return MultiBufferSnapshot{
		id:          uuid.new_v4().str()
		session_id:  session_id
		total_lines: total_virtual
		start_line:  vs
		end_line:    ve
		lines:       all_lines[vs..ve].clone()
	}
}
