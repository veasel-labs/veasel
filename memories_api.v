module main

import db.sqlite
import json2
import os
import time
import veb

const max_project_memory_bytes = 16 * 1024
const max_project_memory_request_bytes = 32 * 1024

pub struct ProjectGroup {
pub:
	id          string
	name        string
	description string
	updated_at  i64 @[json: 'updated_at']
}

pub struct ProjectGroupInput {
pub:
	id          string @[omitempty]
	name        string
	description string @[omitempty]
}

pub struct ProjectGroupListResponse {
pub:
	ok     bool
	groups []ProjectGroup
}

pub struct ProjectGroupResponse {
pub:
	ok    bool
	group ProjectGroup
}

pub struct ProjectMemory {
pub:
	id         string
	project_id string @[json: 'project_id']
	kind       string
	title      string
	body_md    string @[json: 'body_md']
	pinned     bool
	updated_at i64 @[json: 'updated_at']
}

pub struct ProjectMemoryInput {
pub:
	id      string @[omitempty]
	kind    string @[omitempty]
	title   string
	body_md string @[json: 'body_md']
	pinned  bool   @[omitempty]
}

pub struct ProjectMemoryListResponse {
pub:
	ok         bool
	project_id string @[json: 'project_id']
	memories   []ProjectMemory
}

pub struct ProjectMemoryResponse {
pub:
	ok     bool
	memory ProjectMemory
}

pub struct ProjectMemorySettingsInput {
pub:
	memory_enabled   ?bool @[json: 'memory_enabled'; omitempty]
	memory_file_sync ?bool @[json: 'memory_file_sync'; omitempty]
}

pub struct ProjectMemorySettingsResponse {
pub:
	ok               bool
	project_id       string @[json: 'project_id']
	memory_enabled   bool   @[json: 'memory_enabled']
	memory_file_sync bool   @[json: 'memory_file_sync']
	synced_path      string @[json: 'synced_path'; omitempty]
}

fn project_group_from_row(row sqlite.Row) ProjectGroup {
	return ProjectGroup{
		id:          row.val(0)
		name:        row.val(1)
		description: row.val(2)
		updated_at:  row.val(3).i64()
	}
}

fn project_memory_from_row(row sqlite.Row) ProjectMemory {
	return ProjectMemory{
		id:         row.val(0)
		project_id: row.val(1)
		kind:       row.val(2)
		title:      row.val(3)
		body_md:    row.val(4)
		pinned:     row.val(5) == '1'
		updated_at: row.val(6).i64()
	}
}

fn (mut store Store) list_project_groups() ![]ProjectGroup {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('SELECT id, name, description, updated_at FROM project_groups ORDER BY name ASC, id ASC')!
	mut out := []ProjectGroup{cap: rows.len}
	for row in rows {
		out << project_group_from_row(row)
	}
	return out
}

fn (mut store Store) upsert_project_group(input ProjectGroupInput, force_id string) !ProjectGroup {
	name := input.name.trim_space()
	if name.len == 0 {
		return error('project group name is required')
	}
	raw_id := if force_id.trim_space().len > 0 {
		force_id
	} else if input.id.trim_space().len > 0 {
		input.id
	} else {
		name
	}
	id := normalize_clean_slate_slug(raw_id)
	if id.len == 0 {
		return error('project group id must contain alphanumeric characters')
	}
	now_unix := time.utc().unix()
	desc := input.description.trim_space()
	store.mu.lock()
	_ = store.db.exec_param_many('INSERT INTO project_groups (id, name, description, updated_at) VALUES (?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET name = excluded.name, description = excluded.description, updated_at = excluded.updated_at',
		[id, name, desc, now_unix.str()])!
	store.mu.unlock()
	return ProjectGroup{
		id:          id
		name:        name
		description: desc
		updated_at:  now_unix
	}
}

fn (mut store Store) delete_project_group(id string) !bool {
	norm := normalize_clean_slate_slug(id)
	if norm.len == 0 {
		return error('project group id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	_ = store.db.exec_param("UPDATE projects SET group_id = '' WHERE group_id = ?", norm)!
	_ = store.db.exec_param('DELETE FROM project_groups WHERE id = ?', norm)!
	return store.db.get_affected_rows_count() > 0
}

fn resolve_project_root_dir(proj UniversalProject) string {
	if proj.repositories.len > 0 && proj.repositories[0].path.trim_space().len > 0
		&& os.is_dir(proj.repositories[0].path) {
		return os.real_path(proj.repositories[0].path)
	}
	if proj.target.trim_space().len > 0 && os.is_dir(proj.target) {
		return os.real_path(proj.target)
	}
	for d in proj.directories {
		if d.trim_space().len > 0 && os.is_dir(d) {
			return os.real_path(d)
		}
	}
	return ''
}

fn render_project_memory_markdown(proj UniversalProject, memories []ProjectMemory) string {
	mut lines := ['# ${proj.name} — Project Memory', '',
		'> Managed by Veasel (`memory_file_sync = 1`). Curated text-only notes (max 16 KiB per entry).',
		'']
	if memories.len == 0 {
		lines << '_No memories recorded yet._'
		lines << ''
		return lines.join('\n')
	}
	for m in memories {
		pin_tag := if m.pinned { ' [pinned]' } else { '' }
		lines << '## ${m.title} (${m.kind})${pin_tag}'
		lines << ''
		if m.body_md.trim_space().len > 0 {
			lines << m.body_md.trim_space()
			lines << ''
		}
	}
	return lines.join('\n')
}

fn (mut store Store) sync_project_memory_file(project_id string) !string {
	norm_pid := project_id.trim_space().to_lower()
	if norm_pid == 'global' || norm_pid.len == 0 {
		return ''
	}
	proj := store.get_universal_project(norm_pid)!
	if !proj.memory_file_sync {
		return ''
	}
	root := resolve_project_root_dir(proj)
	if root.len == 0 {
		return error('project "${proj.id}" has no existing root directory for .veasel/memory.md sync')
	}
	veasel_dir := os.join_path(root, '.veasel')
	if os.is_link(veasel_dir) {
		return error('.veasel directory must not be a symlink')
	}
	ensure_directory(veasel_dir)!
	target := os.join_path(veasel_dir, 'memory.md')
	if os.is_link(target) {
		return error('.veasel/memory.md must not be a symlink')
	}
	memories := store.list_project_memories(norm_pid)!
	content := render_project_memory_markdown(proj, memories)
	write_private_file_atomic(target, content)!
	return target
}

fn (mut store Store) update_project_memory_settings(project_id string, memory_enabled ?bool, memory_file_sync ?bool) !(UniversalProject, string) {
	norm_pid := project_id.trim_space().to_lower()
	existing := store.get_universal_project(norm_pid)!
	next_enabled := memory_enabled or { existing.memory_enabled }
	next_sync := memory_file_sync or { existing.memory_file_sync }
	updated := store.upsert_universal_project(UniversalProject{
		...existing
		memory_enabled:   next_enabled
		memory_file_sync: next_sync
		updated_at:       time.utc().format_rfc3339()
	})!
	mut synced_path := ''
	if updated.memory_file_sync {
		synced_path = store.sync_project_memory_file(norm_pid)!
	}
	return updated, synced_path
}

fn validate_project_memory_body(body string) ! {
	if body.len > max_project_memory_bytes {
		return error('memory body exceeds 16 KiB text-only limit (${body.len} > ${max_project_memory_bytes} bytes)')
	}
	if body.contains('\0') {
		return error('memory body must be plain text (binary/NUL bytes are not allowed)')
	}
}

fn (mut store Store) list_project_memories(project_id string) ![]ProjectMemory {
	norm_pid := project_id.trim_space().to_lower()
	if norm_pid.len == 0 {
		return error('project_id is required')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, project_id, kind, title, body_md, pinned, updated_at FROM project_memories WHERE project_id = ? ORDER BY pinned DESC, updated_at DESC, id ASC',
		norm_pid)!
	mut out := []ProjectMemory{cap: rows.len}
	for row in rows {
		out << project_memory_from_row(row)
	}
	return out
}

fn (mut store Store) upsert_project_memory(project_id string, input ProjectMemoryInput, force_id string) !ProjectMemory {
	norm_pid := project_id.trim_space().to_lower()
	if norm_pid.len == 0 {
		return error('project_id is required')
	}
	mut should_sync := false
	if norm_pid != 'global' {
		proj := store.get_universal_project(norm_pid)!
		if !proj.memory_enabled {
			return error('project memory is disabled for "${proj.id}"; enable memory_enabled first')
		}
		should_sync = proj.memory_file_sync
	}
	title := input.title.trim_space()
	if title.len == 0 {
		return error('memory title is required')
	}
	validate_project_memory_body(input.body_md)!
	kind := if input.kind.trim_space().len > 0 {
		input.kind.trim_space().to_lower()
	} else {
		'learning'
	}
	if kind !in ['learning', 'decision', 'convention', 'note', 'reference'] {
		return error('invalid memory kind "${kind}"')
	}
	raw_id := if force_id.trim_space().len > 0 {
		force_id
	} else if input.id.trim_space().len > 0 {
		input.id
	} else {
		'${norm_pid}-${title}-${time.utc().unix()}'
	}
	id := normalize_clean_slate_slug(raw_id)
	if id.len == 0 {
		return error('memory id must contain alphanumeric characters')
	}
	now_unix := time.utc().unix()
	pinned_int := if input.pinned { '1' } else { '0' }
	store.mu.lock()
	_ = store.db.exec_param_many('INSERT INTO project_memories (id, project_id, kind, title, body_md, pinned, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, kind = excluded.kind, title = excluded.title, body_md = excluded.body_md, pinned = excluded.pinned, updated_at = excluded.updated_at',
		[id, norm_pid, kind, title, input.body_md, pinned_int, now_unix.str()])!
	if sqlite_fts5_table_active(store.db, 'project_memories_fts') {
		_ = store.db.exec_param('DELETE FROM project_memories_fts WHERE id = ?', id) or {
			[]sqlite.Row{}
		}
		_ = store.db.exec_param_many('INSERT INTO project_memories_fts (id, project_id, title, body_md) VALUES (?, ?, ?, ?)',
			[id, norm_pid, title, input.body_md]) or { []sqlite.Row{} }
	}
	store.mu.unlock()
	if should_sync {
		_ = store.sync_project_memory_file(norm_pid) or { '' }
	}
	return ProjectMemory{
		id:         id
		project_id: norm_pid
		kind:       kind
		title:      title
		body_md:    input.body_md
		pinned:     input.pinned
		updated_at: now_unix
	}
}

fn (mut store Store) delete_project_memory(project_id string, memory_id string) !bool {
	norm_pid := project_id.trim_space().to_lower()
	norm_mid := normalize_clean_slate_slug(memory_id)
	if norm_pid.len == 0 || norm_mid.len == 0 {
		return error('project_id and memory_id are required')
	}
	store.mu.lock()
	_ = store.db.exec_param_many('DELETE FROM project_memories WHERE project_id = ? AND id = ?',
		[norm_pid, norm_mid])!
	deleted := store.db.get_affected_rows_count() > 0
	if deleted && sqlite_fts5_table_active(store.db, 'project_memories_fts') {
		_ = store.db.exec_param('DELETE FROM project_memories_fts WHERE id = ?', norm_mid) or {
			[]sqlite.Row{}
		}
	}
	store.mu.unlock()
	if deleted && norm_pid != 'global' {
		if proj := store.get_universal_project(norm_pid) {
			if proj.memory_file_sync {
				_ = store.sync_project_memory_file(norm_pid) or { '' }
			}
		}
	}
	return deleted
}

fn (mut store Store) search_project_memories(project_id string, raw_query string, limit int) ![]ProjectMemory {
	norm_pid := project_id.trim_space().to_lower()
	if norm_pid.len == 0 {
		return error('project_id is required')
	}
	cap_limit := if limit > 0 && limit <= 100 { limit } else { 20 }
	trimmed := raw_query.trim_space()
	if trimmed.len == 0 {
		return store.list_project_memories(norm_pid)
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	fts_query := sanitize_fts5_query(trimmed)
	if fts_query.len > 0 && sqlite_fts5_table_active(store.db, 'project_memories_fts') {
		rows := store.db.exec_param_many('SELECT m.id, m.project_id, m.kind, m.title, m.body_md, m.pinned, m.updated_at
			FROM project_memories m
			JOIN project_memories_fts f ON f.id = m.id
			WHERE m.project_id = ? AND project_memories_fts MATCH ?
			ORDER BY m.pinned DESC, m.updated_at DESC
			LIMIT ?',
			[norm_pid, fts_query, cap_limit.str()]) or { []sqlite.Row{} }
		if rows.len > 0 {
			mut out := []ProjectMemory{cap: rows.len}
			for row in rows {
				out << project_memory_from_row(row)
			}
			return out
		}
	}
	// Safe LIKE fallback (used when FTS5 is unavailable or query has no FTS5 tokens)
	tokens := sanitize_search_tokens(trimmed)
	mut filters := ['project_id = ?']
	mut params := [norm_pid]
	if tokens.len > 0 {
		append_like_token_filters(tokens, ['title', 'body_md'], mut filters, mut params)
	} else {
		escaped := trimmed.to_lower().replace('!', '!!').replace('%', '!%').replace('_', '!_')
		pattern := '%${escaped}%'
		filters << "(LOWER(title) LIKE ? ESCAPE '!' OR LOWER(body_md) LIKE ? ESCAPE '!')"
		params << pattern
		params << pattern
	}
	params << cap_limit.str()
	sql := 'SELECT id, project_id, kind, title, body_md, pinned, updated_at FROM project_memories WHERE ${filters.join(' AND ')} ORDER BY pinned DESC, updated_at DESC LIMIT ?'
	rows := store.db.exec_param_many(sql, params)!
	mut out := []ProjectMemory{cap: rows.len}
	for row in rows {
		out << project_memory_from_row(row)
	}
	return out
}

// --- Project Group HTTP Routes ---

@['/v1/project-groups'; get]
pub fn (app &App) list_project_groups_route(mut ctx Context) veb.Result {
	mut store := app.store
	groups := store.list_project_groups() or {
		return json_server_error(mut ctx, 'Unable to list project groups')
	}
	return ctx.json(ProjectGroupListResponse{
		ok:     true
		groups: groups
	})
}

@['/v1/project-groups'; post]
pub fn (app &App) create_project_group_route(mut ctx Context) veb.Result {
	input := json2.decode[ProjectGroupInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected project group JSON')
	}
	mut store := app.store
	saved := store.upsert_project_group(input, '') or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(ProjectGroupResponse{
		ok:    true
		group: saved
	})
}

@['/v1/project-groups/:id'; put]
pub fn (app &App) update_project_group_route(mut ctx Context, id string) veb.Result {
	input := json2.decode[ProjectGroupInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected project group JSON')
	}
	mut store := app.store
	saved := store.upsert_project_group(input, id) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(ProjectGroupResponse{
		ok:    true
		group: saved
	})
}

@['/v1/project-groups/:id'; delete]
pub fn (app &App) delete_project_group_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	deleted := store.delete_project_group(id) or {
		return json_request_error(mut ctx, err.msg())
	}
	if !deleted {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'project group not found'
		})
	}
	return ctx.json({
		'ok':      'true'
		'deleted': normalize_clean_slate_slug(id)
	})
}

// --- Per-Project Memory HTTP Routes ---

@['/v1/projects/:id/memories'; get]
pub fn (app &App) list_project_memories_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	memories := store.list_project_memories(id) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(ProjectMemoryListResponse{
		ok:         true
		project_id: id.trim_space().to_lower()
		memories:   memories
	})
}

@['/v1/projects/:id/memories/search'; get]
pub fn (app &App) search_project_memories_route(mut ctx Context, id string) veb.Result {
	q := ctx.query['q'] or { '' }
	limit := (ctx.query['limit'] or { '20' }).int()
	mut store := app.store
	memories := store.search_project_memories(id, q, limit) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(ProjectMemoryListResponse{
		ok:         true
		project_id: id.trim_space().to_lower()
		memories:   memories
	})
}

@['/v1/projects/:id/memories'; post]
pub fn (app &App) create_project_memory_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_project_memory_request_bytes {
		return json_request_error(mut ctx, 'Memory request exceeds 32 KiB limit')
	}
	input := json2.decode[ProjectMemoryInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected project memory JSON')
	}
	mut store := app.store
	saved := store.upsert_project_memory(id, input, '') or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(ProjectMemoryResponse{
		ok:     true
		memory: saved
	})
}

@['/v1/projects/:id/memories/:memory_id'; put]
pub fn (app &App) update_project_memory_route(mut ctx Context, id string, memory_id string) veb.Result {
	if ctx.req.data.len > max_project_memory_request_bytes {
		return json_request_error(mut ctx, 'Memory request exceeds 32 KiB limit')
	}
	input := json2.decode[ProjectMemoryInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected project memory JSON')
	}
	mut store := app.store
	saved := store.upsert_project_memory(id, input, memory_id) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(ProjectMemoryResponse{
		ok:     true
		memory: saved
	})
}

@['/v1/projects/:id/memories/:memory_id'; delete]
pub fn (app &App) delete_project_memory_route(mut ctx Context, id string, memory_id string) veb.Result {
	mut store := app.store
	deleted := store.delete_project_memory(id, memory_id) or {
		return json_request_error(mut ctx, err.msg())
	}
	if !deleted {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'project memory not found'
		})
	}
	return ctx.json({
		'ok':      'true'
		'deleted': normalize_clean_slate_slug(memory_id)
	})
}

@['/v1/projects/:id/memory-settings'; patch]
pub fn (app &App) patch_project_memory_settings_route(mut ctx Context, id string) veb.Result {
	input := json2.decode[ProjectMemorySettingsInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected memory settings JSON')
	}
	mut store := app.store
	updated, synced_path := store.update_project_memory_settings(id, input.memory_enabled,
		input.memory_file_sync) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(ProjectMemorySettingsResponse{
		ok:               true
		project_id:       updated.id
		memory_enabled:   updated.memory_enabled
		memory_file_sync: updated.memory_file_sync
		synced_path:      synced_path
	})
}
