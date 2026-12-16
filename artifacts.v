module main

import crypto.sha256
import db.sqlite
import json2
import os
import time
import uuid
import veb

pub const valid_artifact_kinds = ['code_diff', 'document', 'research_report', 'image', 'svg', 'video',
	'audio', 'native_project', 'storyboard', 'diagram', 'benchmark', 'release_package', 'social_draft',
	'publication_receipt', 'qa_report']

pub struct ArtifactRecord {
pub:
	id                 string
	project_id         string @[json: 'project_id']
	kind               string
	title              string
	rel_path           string @[json: 'rel_path']
	abs_path           string @[json: 'abs_path']
	mime               string
	sha256             string
	size_bytes         i64    @[json: 'size_bytes']
	source_ref         string @[json: 'source_ref'; omitempty]
	parent_artifact_id string @[json: 'parent_artifact_id'; omitempty]
	metadata           map[string]string
	created_at         string @[json: 'created_at']
	updated_at         string @[json: 'updated_at']
}

fn migrate_unified_artifacts(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS artifacts (
		id TEXT PRIMARY KEY NOT NULL,
		project_id TEXT NOT NULL DEFAULT '',
		kind TEXT NOT NULL CHECK (kind IN ('code_diff', 'document', 'research_report', 'image', 'svg', 'video', 'audio', 'native_project', 'storyboard', 'diagram', 'benchmark', 'release_package', 'social_draft', 'publication_receipt', 'qa_report')),
		title TEXT NOT NULL,
		rel_path TEXT NOT NULL DEFAULT '',
		abs_path TEXT NOT NULL DEFAULT '',
		mime TEXT NOT NULL DEFAULT 'application/octet-stream',
		sha256 TEXT NOT NULL DEFAULT '',
		size_bytes INTEGER NOT NULL DEFAULT 0,
		source_ref TEXT NOT NULL DEFAULT '',
		parent_artifact_id TEXT NOT NULL DEFAULT '',
		metadata_json TEXT NOT NULL DEFAULT '{}',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS artifacts_project_idx ON artifacts (project_id, kind, updated_at DESC)')!
	if sqlite_supports_fts5(&db) {
		db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS artifacts_fts USING fts5(artifact_id UNINDEXED, project_id UNINDEXED, kind, title, rel_path, source_ref)')!
	}
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (59)')!
	db.commit()!
}

fn artifact_from_row(row sqlite.Row) ArtifactRecord {
	meta := json2.decode[map[string]string](row.val(11)) or { map[string]string{} }
	return ArtifactRecord{
		id:                 row.val(0)
		project_id:         row.val(1)
		kind:               row.val(2)
		title:              row.val(3)
		rel_path:           row.val(4)
		abs_path:           row.val(5)
		mime:               row.val(6)
		sha256:             row.val(7)
		size_bytes:         row.val(8).i64()
		source_ref:         row.val(9)
		parent_artifact_id: row.val(10)
		metadata:           meta
		created_at:         row.val(12)
		updated_at:         row.val(13)
	}
}

fn sha256_string_hex(s string) string {
	return sha256.hexhash(s)
}

fn (mut store Store) upsert_artifact(input ArtifactRecord) !ArtifactRecord {
	kind := input.kind.trim_space().to_lower()
	if kind !in valid_artifact_kinds {
		return error('invalid artifact kind: ${kind}')
	}
	title := input.title.trim_space()
	if title.len == 0 || title.len > 256 || has_control_or_nul(title) {
		return error('artifact title must be 1 to 256 characters')
	}
	mut abs := input.abs_path.trim_space()
	mut digest := input.sha256.trim_space()
	mut sz := input.size_bytes
	mut mime := input.mime.trim_space()
	if abs.len > 0 {
		if os.is_link(abs) {
			return error('artifact path must not be a symlink')
		}
		if os.is_file(abs) {
			abs = os.real_path(abs)
			if input.project_id.trim_space().len > 0 {
				if _ := store.get_universal_project(input.project_id) {
					_ = store.verify_project_path_access(input.project_id, abs, false)!
				}
			}
			if digest.len == 0 {
				digest = sha256_file_hex(abs)!
			}
			if sz <= 0 {
				st := os.lstat(abs)!
				sz = i64(st.size)
			}
			if mime.len == 0 {
				mime = creative_mime_for_path(abs)
			}
		}
	}
	if mime.len == 0 {
		mime = 'application/octet-stream'
	}
	now := time.utc().format_rfc3339()
	id := if input.id.trim_space().len > 0 {
		input.id.trim_space()
	} else {
		'art-${uuid.new_v4().str()[..12]}'
	}
	rec := ArtifactRecord{
		id:                 id
		project_id:         input.project_id.trim_space().to_lower()
		kind:               kind
		title:              title
		rel_path:           input.rel_path.trim_space().replace('\\', '/')
		abs_path:           abs
		mime:               mime
		sha256:             digest
		size_bytes:         sz
		source_ref:         input.source_ref.trim_space()
		parent_artifact_id: input.parent_artifact_id.trim_space()
		metadata:           input.metadata
		created_at:         if input.created_at.len > 0 { input.created_at } else { now }
		updated_at:         now
	}
	store.mu.lock()
	store.db.begin()!
	defer { store.db.rollback() or {} }
	_ = store.db.exec_param_many('INSERT INTO artifacts (id, project_id, kind, title, rel_path, abs_path, mime, sha256, size_bytes, source_ref, parent_artifact_id, metadata_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, kind = excluded.kind, title = excluded.title, rel_path = excluded.rel_path, abs_path = excluded.abs_path, mime = excluded.mime, sha256 = excluded.sha256, size_bytes = excluded.size_bytes, source_ref = excluded.source_ref, parent_artifact_id = excluded.parent_artifact_id, metadata_json = excluded.metadata_json, updated_at = excluded.updated_at',
		[rec.id, rec.project_id, rec.kind, rec.title, rec.rel_path, rec.abs_path, rec.mime, rec.sha256,
			rec.size_bytes.str(), rec.source_ref, rec.parent_artifact_id, json2.encode(rec.metadata),
			rec.created_at, rec.updated_at])!
	if sqlite_fts5_table_active(&store.db, 'artifacts_fts') {
		_ = store.db.exec_param('DELETE FROM artifacts_fts WHERE artifact_id = ?', rec.id)!
		_ = store.db.exec_param_many('INSERT INTO artifacts_fts (artifact_id, project_id, kind, title, rel_path, source_ref) VALUES (?, ?, ?, ?, ?, ?)',
			[rec.id, rec.project_id, rec.kind, rec.title, rec.rel_path, rec.source_ref])!
	}
	store.db.commit()!
	store.mu.unlock()
	store.publish_system_event('artifact.updated', EventData{
		project_id:  rec.project_id
		artifact_id: rec.id
		status:      rec.kind
	})
	return rec
}

fn (mut store Store) get_artifact(id string) !ArtifactRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param('SELECT id, project_id, kind, title, rel_path, abs_path, mime, sha256, size_bytes, source_ref, parent_artifact_id, metadata_json, created_at, updated_at FROM artifacts WHERE id = ?',
		id)!
	if rows.len != 1 {
		return error('artifact not found')
	}
	return artifact_from_row(rows[0])
}

fn (mut store Store) list_project_artifacts(project_id string, kind string, query string) ![]ArtifactRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	mut joins := ''
	mut filters := []string{}
	mut params := []string{}
	tokens := sanitize_search_tokens(query)
	if tokens.len > 0 {
		if sqlite_fts5_table_active(&store.db, 'artifacts_fts') {
			joins = ' JOIN artifacts_fts f ON f.artifact_id = a.id'
			filters << 'artifacts_fts MATCH ?'
			params << sanitize_fts5_query(query)
		} else {
			append_like_token_filters(tokens, ['a.kind', 'a.title', 'a.rel_path', 'a.source_ref'],
				mut filters, mut params)
		}
	}
	if project_id.trim_space().len > 0 {
		filters << 'a.project_id = ?'
		params << project_id.trim_space().to_lower()
	}
	if kind.trim_space().len > 0 {
		filters << 'a.kind = ?'
		params << kind.trim_space().to_lower()
	}
	where := if filters.len > 0 { ' WHERE ${filters.join(' AND ')}' } else { '' }
	sql := 'SELECT a.id, a.project_id, a.kind, a.title, a.rel_path, a.abs_path, a.mime, a.sha256, a.size_bytes, a.source_ref, a.parent_artifact_id, a.metadata_json, a.created_at, a.updated_at FROM artifacts a${joins}${where} ORDER BY a.updated_at DESC, a.id ASC LIMIT 200'
	rows := store.db.exec_param_many(sql, params)!
	return rows.map(artifact_from_row(it))
}

// --- HTTP Routes ---

@['/v1/projects/:id/artifacts'; get]
pub fn (app &App) list_project_artifacts_route(mut ctx Context, id string) veb.Result {
	kind := ctx.query['kind'] or { '' }
	q := ctx.query['q'] or { '' }
	mut store := app.store
	items := store.list_project_artifacts(id, kind, q) or {
		return json_server_error(mut ctx, 'Unable to list artifacts')
	}
	return ctx.json({
		'ok':         json2.Any(true)
		'project_id': json2.Any(id)
		'artifacts':  json2.decode[json2.Any](json2.encode(items)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/projects/:id/artifacts'; post]
pub fn (app &App) create_project_artifact_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 65_536 {
		return json_request_error(mut ctx, 'Artifact payload exceeds 64 KiB limit')
	}
	input := json2.decode[ArtifactRecord](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected artifact JSON object')
	}
	mut store := app.store
	saved := store.upsert_artifact(ArtifactRecord{
		...input
		project_id: id
	}) or { return json_request_error(mut ctx, err.msg()) }
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':       json2.Any(true)
		'artifact': json2.decode[json2.Any](json2.encode(saved)) or { json2.Any('') }
	})
}

@['/v1/projects/:id/artifacts/:aid/media'; get]
pub fn (app &App) stream_project_artifact_media_route(mut ctx Context, id string, aid string) veb.Result {
	mut store := app.store
	art := store.get_artifact(aid) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'artifact not found'
		})
	}
	if art.project_id != id.trim_space().to_lower() {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'artifact does not belong to project'
		})
	}
	if art.abs_path.len == 0 || os.is_link(art.abs_path) || !os.is_file(art.abs_path) {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'artifact file unavailable'
		})
	}
	resolved := os.real_path(art.abs_path)
	if _ := store.get_universal_project(id) {
		_ = store.verify_project_path_access(id, resolved, false) or {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
	}
	st := os.lstat(resolved) or {
		return json_server_error(mut ctx, 'Unable to inspect artifact media')
	}
	total_len := i64(st.size)
	range_hdr := ctx.get_header(.range) or { '' }
	ctx.res.header.add(.accept_ranges, 'bytes')
	if range_hdr.trim_space().len > 0 {
		start, end := parse_http_byte_range(range_hdr, total_len) or {
			ctx.res.set_status(.requested_range_not_satisfiable)
			return ctx.text(err.msg())
		}
		chunk := read_file_byte_slice(resolved, start, end) or {
			return json_server_error(mut ctx, 'Unable to read artifact range')
		}
		ctx.res.set_status(.partial_content)
		ctx.res.header.add(.content_range, 'bytes ${start}-${end}/${total_len}')
		ctx.set_content_type(art.mime)
		return ctx.send_response_to_client(art.mime, chunk.bytestr())
	}
	if total_len > max_creative_media_chunk_bytes {
		chunk := read_file_byte_slice(resolved, 0, max_creative_media_chunk_bytes - 1) or {
			return json_server_error(mut ctx, 'Unable to stream artifact')
		}
		ctx.res.set_status(.partial_content)
		ctx.res.header.add(.content_range, 'bytes 0-${chunk.len - 1}/${total_len}')
		return ctx.send_response_to_client(art.mime, chunk.bytestr())
	}
	raw := os.read_file(resolved) or { return json_server_error(mut ctx, 'Unable to read artifact') }
	return ctx.send_response_to_client(art.mime, raw)
}
