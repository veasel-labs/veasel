module main

import db.sqlite
import json2
import os
import time
import uuid
import veb

const creative_asset_skip_dirs = ['.git', 'node_modules', '.venv', 'target', 'dist', '__pycache__',
	'.cache']
const max_creative_scan_files = 2_000
const max_creative_scan_file_bytes = i64(512 * 1024 * 1024)

pub struct CreativeAssetRecord {
pub:
	id                   string
	project_id           string @[json: 'project_id'; omitempty]
	root_path            string @[json: 'root_path']
	rel_path             string @[json: 'rel_path']
	abs_path             string @[json: 'abs_path']
	mime                 string
	width                int
	height               int
	duration_ms          i64 @[json: 'duration_ms']
	fps                  f64
	lufs                 f64
	sha256               string
	origin_repo          string @[json: 'origin_repo'; omitempty]
	origin_commit_or_url string @[json: 'origin_commit_or_url'; omitempty]
	license              string @[omitempty]
	rights_status        string @[json: 'rights_status']
	tags                 []string
	thumbnail_path       string @[json: 'thumbnail_path'; omitempty]
	size_bytes           i64    @[json: 'size_bytes']
	mtime_ns             i64    @[json: 'mtime_ns']
	indexed_at           string @[json: 'indexed_at']
	duplicate_count      int    @[json: 'duplicate_count'; omitempty]
}

fn is_indexable_creative_asset_ext(name string) bool {
	low := name.to_lower()
	for ext in ['.mp4', '.webm', '.mov', '.mkv', '.wav', '.mp3', '.flac', '.ogg', '.png', '.jpg',
		'.jpeg', '.webp', '.svg', '.kdenlive', '.blend', '.kra', '.xcf', '.rpp', '.aup3', '.srt',
		'.ass', '.vtt'] {
		if low.ends_with(ext) {
			return true
		}
	}
	return false
}

fn sanitize_fts5_query(raw string) string {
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
			tokens << '"${clean.bytestr()}"*'
		}
	}
	return tokens.join(' AND ')
}

fn creative_asset_from_row(row sqlite.Row) CreativeAssetRecord {
	tags := json2.decode[[]string](row.val(16)) or { []string{} }
	return CreativeAssetRecord{
		id:                   row.val(0)
		project_id:           row.val(1)
		root_path:            row.val(2)
		rel_path:             row.val(3)
		abs_path:             row.val(4)
		mime:                 row.val(5)
		width:                row.val(6).int()
		height:               row.val(7).int()
		duration_ms:          row.val(8).i64()
		fps:                  row.val(9).f64()
		lufs:                 row.val(10).f64()
		sha256:               row.val(11)
		origin_repo:          row.val(12)
		origin_commit_or_url: row.val(13)
		license:              row.val(14)
		rights_status:        row.val(15)
		tags:                 tags
		thumbnail_path:       row.val(17)
		size_bytes:           row.val(18).i64()
		mtime_ns:             row.val(19).i64()
		indexed_at:           row.val(20)
	}
}

fn (mut store Store) upsert_creative_asset(asset CreativeAssetRecord) !CreativeAssetRecord {
	if asset.rights_status !in ['first-party-oss', 'authorized-capture', 'cc-licensed',
		'unverified-hold'] {
		return error('invalid rights_status')
	}
	store.mu.lock()
	defer { store.mu.unlock() }
	store.db.begin()!
	defer { store.db.rollback() or {} }
	existing := store.db.exec_param('SELECT id FROM creative_assets WHERE abs_path = ?',
		asset.abs_path)!
	id := if existing.len == 1 { existing[0].val(0) } else { asset.id }
	tags_json := json2.encode(asset.tags)
	_ = store.db.exec_param_many('INSERT INTO creative_assets (id, project_id, root_path, rel_path, abs_path, mime, width, height, duration_ms, fps, lufs, sha256, origin_repo, origin_commit_or_url, license, rights_status, tags_json, thumbnail_path, size_bytes, mtime_ns, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(abs_path) DO UPDATE SET project_id = excluded.project_id, mime = excluded.mime, width = excluded.width, height = excluded.height, duration_ms = excluded.duration_ms, fps = excluded.fps, lufs = excluded.lufs, sha256 = excluded.sha256, origin_repo = excluded.origin_repo, origin_commit_or_url = excluded.origin_commit_or_url, license = excluded.license, rights_status = excluded.rights_status, tags_json = excluded.tags_json, thumbnail_path = excluded.thumbnail_path, size_bytes = excluded.size_bytes, mtime_ns = excluded.mtime_ns, indexed_at = excluded.indexed_at',
		[id, asset.project_id, asset.root_path, asset.rel_path, asset.abs_path, asset.mime,
			asset.width.str(), asset.height.str(), asset.duration_ms.str(), asset.fps.str(),
			asset.lufs.str(), asset.sha256, asset.origin_repo, asset.origin_commit_or_url,
			asset.license, asset.rights_status, tags_json, asset.thumbnail_path,
			asset.size_bytes.str(), asset.mtime_ns.str(), asset.indexed_at])!
	_ = store.db.exec_param('DELETE FROM creative_assets_fts WHERE asset_id = ?', id)!
	_ = store.db.exec_param_many('INSERT INTO creative_assets_fts (asset_id, rel_path, mime, origin_repo, license, rights_status, tags) VALUES (?, ?, ?, ?, ?, ?, ?)',
		[id, asset.rel_path, asset.mime, asset.origin_repo, asset.license, asset.rights_status,
			asset.tags.join(' ')])!
	store.db.commit()!
	return CreativeAssetRecord{
		...asset
		id: id
	}
}

fn (mut store Store) search_creative_assets(query string, rights string, mime_prefix string) ![]CreativeAssetRecord {
	store.mu.lock()
	defer { store.mu.unlock() }
	mut joins := ''
	mut filters := []string{}
	mut params := []string{}
	fts := sanitize_fts5_query(query)
	if fts.len > 0 {
		joins = ' JOIN creative_assets_fts f ON f.asset_id = a.id'
		filters << 'creative_assets_fts MATCH ?'
		params << fts
	}
	if rights.trim_space().len > 0 {
		filters << 'a.rights_status = ?'
		params << rights.trim_space()
	}
	if mime_prefix.trim_space().len > 0 {
		filters << "a.mime LIKE ? || '%'"
		params << mime_prefix.trim_space()
	}
	where_clause := if filters.len > 0 { ' WHERE ${filters.join(' AND ')}' } else { '' }
	sql := 'SELECT a.id, a.project_id, a.root_path, a.rel_path, a.abs_path, a.mime, a.width, a.height, a.duration_ms, a.fps, a.lufs, a.sha256, a.origin_repo, a.origin_commit_or_url, a.license, a.rights_status, a.tags_json, a.thumbnail_path, a.size_bytes, a.mtime_ns, a.indexed_at FROM creative_assets a${joins}${where_clause} ORDER BY a.indexed_at DESC, a.id ASC LIMIT 200'
	rows := store.db.exec_param_many(sql, params)!
	mut sha_counts := map[string]int{}
	count_rows := store.db.exec('SELECT sha256, COUNT(*) FROM creative_assets WHERE sha256 != "" GROUP BY sha256')!
	for cr in count_rows {
		sha_counts[cr.val(0)] = cr.val(1).int()
	}
	mut out := []CreativeAssetRecord{cap: rows.len}
	for row in rows {
		rec := creative_asset_from_row(row)
		out << CreativeAssetRecord{
			...rec
			duplicate_count: sha_counts[rec.sha256] or { 1 }
		}
	}
	return out
}

fn (mut store Store) scan_creative_assets_directory(root_dir string, project_id string, origin_repo string, license string, rights_status string) ![]CreativeAssetRecord {
	if rights_status !in ['first-party-oss', 'authorized-capture', 'cc-licensed', 'unverified-hold'] {
		return error('invalid rights_status')
	}
	canonical_root := canonical_workspace_root(root_dir)!
	if project_id.trim_space().len > 0 {
		if _ := store.get_universal_project(project_id) {
			_ = store.verify_project_path_access(project_id, canonical_root, false)!
		}
	}
	mut stack := [canonical_root]
	mut indexed := []CreativeAssetRecord{}
	mut scanned := 0
	for stack.len > 0 && scanned < max_creative_scan_files {
		dir := stack.pop()
		entries := os.ls(dir) or { continue }
		for entry in entries {
			if scanned >= max_creative_scan_files {
				break
			}
			if entry in creative_asset_skip_dirs {
				continue
			}
			full := os.join_path(dir, entry)
			if is_private_project_pattern(full) {
				continue
			}
			if os.is_link(full) {
				continue
			}
			if os.is_dir(full) {
				stack << full
				continue
			}
			if !os.is_file(full) || !is_indexable_creative_asset_ext(entry) {
				continue
			}
			st := os.lstat(full) or { continue }
			if i64(st.size) > max_creative_scan_file_bytes {
				continue
			}
			scanned++
			digest := sha256_file_hex(full) or { continue }
			rel := os.path_rel(canonical_root, full) or { entry }
			rec := store.upsert_creative_asset(CreativeAssetRecord{
				id:            'ast-${uuid.new_v4().str()[..12]}'
				project_id:    project_id
				root_path:     canonical_root
				rel_path:      rel.replace('\\', '/')
				abs_path:      full
				mime:          creative_mime_for_path(full)
				sha256:        digest
				origin_repo:   origin_repo
				license:       license
				rights_status: rights_status
				tags:          [os.file_ext(entry).trim_left('.').to_lower()]
				size_bytes:    i64(st.size)
				mtime_ns:      i64(st.mtime) * 1_000_000_000
				indexed_at:    time.utc().format_rfc3339()
			}) or { continue }
			indexed << rec
		}
	}
	return indexed
}

@['/v1/creative/assets'; get]
pub fn (app &App) list_creative_assets_route(mut ctx Context) veb.Result {
	q := ctx.query['q'] or { '' }
	rights := ctx.query['rights'] or { '' }
	mime := ctx.query['mime'] or { '' }
	mut store := app.store
	assets := store.search_creative_assets(q, rights, mime) or {
		return json_server_error(mut ctx, 'Unable to search creative assets: ${err.msg()}')
	}
	return ctx.json({
		'ok':     json2.Any(true)
		'assets': json2.decode[json2.Any](json2.encode(assets)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/creative/assets/scan'; post]
pub fn (app &App) scan_creative_assets_route(mut ctx Context) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object with root_path')
	}
	root_path := json_string_field(fields, 'root_path')
	project_id := json_string_field(fields, 'project_id')
	origin_repo := json_string_field(fields, 'origin_repo')
	license := json_string_field(fields, 'license')
	rights := json_string_field(fields, 'rights_status')
	mut store := app.store
	indexed := store.scan_creative_assets_directory(root_path, project_id, origin_repo,
		license, if rights.len > 0 { rights } else { 'unverified-hold' }) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'indexed': json2.Any(indexed.len)
		'assets':  json2.decode[json2.Any](json2.encode(indexed)) or { json2.Any([]json2.Any{}) }
	})
}
