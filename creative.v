module main

import crypto.sha256
import db.sqlite
import json2
import os
import strconv
import time
import uuid
import veb

const default_min_render_free_bytes = u64(256 * 1024 * 1024)
const max_creative_media_chunk_bytes = 8 * 1024 * 1024

pub const valid_creative_stages = ['brief', 'research', 'brand', 'script', 'capture', 'edit', 'revision',
	'render', 'qa', 'delivery', 'archive']

pub struct CreativeSourceEntry {
pub:
	id            string
	path          string @[omitempty]
	rel_path      string @[json: 'rel_path']
	sha256        string
	size          i64
	mtime_ns      i64 @[json: 'mtime_ns']
	mime          string
	rights_status string @[json: 'rights_status'] // first-party-oss | authorized-capture | cc-licensed | unverified-hold
	origin        string @[omitempty]
	immutable     bool = true
}

pub struct CreativeOperationLog {
pub:
	id        string
	kind      string
	stage     string
	detail    string
	timestamp string
}

pub struct CreativeArtifactEntry {
pub:
	id         string
	rel_path   string @[json: 'rel_path']
	kind       string // timeline | export | thumbnail | subtitle | qa_frame | audio
	sha256     string @[omitempty]
	size       i64    @[omitempty]
	mime       string @[omitempty]
	created_at string @[json: 'created_at']
}

pub struct CreativeProjectManifest {
pub:
	schema       int = 2
	id           string
	title        string
	stage        string = 'brief'
	root_path    string      @[json: 'root_path']
	goal_id      string      @[json: 'goal_id'; omitempty]
	intent_id    string      @[json: 'intent_id'; omitempty]
	brand_id     string      @[json: 'brand_id'; omitempty]
	aspect_ratio string      @[json: 'aspect_ratio'; omitempty]
	target_lufs  f64 = -14.0 @[json: 'target_lufs']
	sources      []CreativeSourceEntry
	operations   []CreativeOperationLog
	artifacts    []CreativeArtifactEntry
	created_at   string @[json: 'created_at']
	updated_at   string @[json: 'updated_at']
}

pub struct CreativeRenderJob {
pub:
	id          string
	project_id  string @[json: 'project_id']
	job_kind    string @[json: 'job_kind'] // kdenlive | melt | ffmpeg | blender
	input_path  string @[json: 'input_path']
	output_path string @[json: 'output_path']
	status      string // queued | running | completed | failed | cancelled | uncertain
	pid         int
	pgid        int
	error       string @[omitempty]
	qa_status   string @[json: 'qa_status'; omitempty]
	qa_note     string @[json: 'qa_note'; omitempty]
	created_at  string @[json: 'created_at']
	updated_at  string @[json: 'updated_at']
}

pub struct CreativeQAReport {
pub:
	ok         bool
	project_id string @[json: 'project_id']
	artifact   string
	checks     []string
	warnings   []string
	passed     bool
}

fn migrate_creative_studio(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	db.exec("CREATE TABLE IF NOT EXISTS creative_projects (
		id TEXT PRIMARY KEY NOT NULL,
		root_path TEXT NOT NULL UNIQUE,
		title TEXT NOT NULL,
		stage TEXT NOT NULL DEFAULT 'brief',
		schema_version INTEGER NOT NULL DEFAULT 2,
		manifest_json TEXT NOT NULL DEFAULT '{}',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec("CREATE TABLE IF NOT EXISTS creative_render_jobs (
		id TEXT PRIMARY KEY NOT NULL,
		project_id TEXT NOT NULL REFERENCES creative_projects(id) ON DELETE CASCADE,
		job_kind TEXT NOT NULL,
		input_path TEXT NOT NULL,
		output_path TEXT NOT NULL,
		status TEXT NOT NULL CHECK (status IN ('queued', 'running', 'completed', 'failed', 'cancelled', 'uncertain')),
		pid INTEGER NOT NULL DEFAULT 0,
		pgid INTEGER NOT NULL DEFAULT 0,
		error TEXT NOT NULL DEFAULT '',
		qa_status TEXT NOT NULL DEFAULT 'pending',
		qa_note TEXT NOT NULL DEFAULT '',
		created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
		updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS creative_render_jobs_proj ON creative_render_jobs (project_id, created_at DESC, id)')!
	db.exec("CREATE TABLE IF NOT EXISTS creative_assets (
		id TEXT PRIMARY KEY NOT NULL,
		project_id TEXT NOT NULL DEFAULT '',
		root_path TEXT NOT NULL,
		rel_path TEXT NOT NULL,
		abs_path TEXT NOT NULL UNIQUE,
		mime TEXT NOT NULL DEFAULT '',
		width INTEGER NOT NULL DEFAULT 0,
		height INTEGER NOT NULL DEFAULT 0,
		duration_ms INTEGER NOT NULL DEFAULT 0,
		fps REAL NOT NULL DEFAULT 0,
		lufs REAL NOT NULL DEFAULT 0,
		sha256 TEXT NOT NULL DEFAULT '',
		origin_repo TEXT NOT NULL DEFAULT '',
		origin_commit_or_url TEXT NOT NULL DEFAULT '',
		license TEXT NOT NULL DEFAULT '',
		rights_status TEXT NOT NULL DEFAULT 'unverified-hold' CHECK (rights_status IN ('first-party-oss', 'authorized-capture', 'cc-licensed', 'unverified-hold')),
		tags_json TEXT NOT NULL DEFAULT '[]',
		thumbnail_path TEXT NOT NULL DEFAULT '',
		size_bytes INTEGER NOT NULL DEFAULT 0,
		mtime_ns INTEGER NOT NULL DEFAULT 0,
		indexed_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
	)")!
	db.exec('CREATE INDEX IF NOT EXISTS creative_assets_sha ON creative_assets (sha256)')!
	db.exec('CREATE INDEX IF NOT EXISTS creative_assets_rights ON creative_assets (rights_status)')!
	if sqlite_supports_fts5(&db) {
		db.exec('CREATE VIRTUAL TABLE IF NOT EXISTS creative_assets_fts USING fts5(asset_id UNINDEXED, rel_path, mime, origin_repo, license, rights_status, tags)')!
	}
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (54)')!
	db.commit()!
}

fn recover_interrupted_creative_render_jobs(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	_ = db.exec("UPDATE creative_render_jobs SET status = 'uncertain', error = 'The server stopped while render job was active.', updated_at = CURRENT_TIMESTAMP WHERE status = 'running'")!
	_ = db.exec("UPDATE creative_render_jobs SET status = 'cancelled', error = 'The server stopped before queued render started.', updated_at = CURRENT_TIMESTAMP WHERE status = 'queued'")!
	db.commit()!
}

fn sha256_file_hex(path string) !string {
	mut f := os.open(path)!
	defer { f.close() }
	mut h := sha256.new()
	mut buf := []u8{len: 65_536}
	for {
		n := f.read(mut buf) or { break }
		if n <= 0 {
			break
		}
		h.write(buf[..n]) or {}
	}
	return h.sum([]u8{}).hex()
}

fn creative_mime_for_path(path string) string {
	low := path.to_lower()
	if low.ends_with('.mp4') {
		return 'video/mp4'
	}
	if low.ends_with('.webm') {
		return 'video/webm'
	}
	if low.ends_with('.mov') {
		return 'video/quicktime'
	}
	if low.ends_with('.mkv') {
		return 'video/x-matroska'
	}
	if low.ends_with('.wav') {
		return 'audio/wav'
	}
	if low.ends_with('.mp3') {
		return 'audio/mpeg'
	}
	if low.ends_with('.flac') {
		return 'audio/flac'
	}
	if low.ends_with('.ogg') {
		return 'audio/ogg'
	}
	if low.ends_with('.png') {
		return 'image/png'
	}
	if low.ends_with('.jpg') || low.ends_with('.jpeg') {
		return 'image/jpeg'
	}
	if low.ends_with('.webp') {
		return 'image/webp'
	}
	if low.ends_with('.svg') {
		return 'image/svg+xml'
	}
	if low.ends_with('.srt') {
		return 'application/x-subrip'
	}
	if low.ends_with('.vtt') {
		return 'text/vtt; charset=utf-8'
	}
	if low.ends_with('.ass') {
		return 'text/plain; charset=utf-8'
	}
	if low.ends_with('.kdenlive') || low.ends_with('.xml') {
		return 'application/xml'
	}
	if low.ends_with('.json') {
		return 'application/json'
	}
	return 'application/octet-stream'
}

fn resolve_contained_creative_path(project_root string, rel_path string) !string {
	trimmed := rel_path.trim_space().replace('\\', '/')
	if trimmed.len == 0 || trimmed.len > 2048 || trimmed.contains('\0')
		|| os.is_abs_path(trimmed) || trimmed.starts_with('/') {
		return error('creative path must be a safe relative path')
	}
	for seg in trimmed.split('/') {
		if seg == '..' || seg == '' {
			return error('creative path traversal is forbidden')
		}
	}
	canonical_root := os.real_path(project_root)
	joined := os.join_path(canonical_root, trimmed)
	if !os.exists(joined) {
		return error('creative media file not found')
	}
	if os.is_link(joined) {
		resolved_link := os.real_path(joined)
		if !path_is_within(canonical_root, resolved_link) {
			return error('creative symlink escapes project root')
		}
	}
	resolved := os.real_path(joined)
	if !path_is_within(canonical_root, resolved) || !os.is_file(resolved) {
		return error('creative path escapes project root or is not a file')
	}
	return resolved
}

fn decode_and_migrate_project_manifest(raw string, fallback_root string) !CreativeProjectManifest {
	root := json2.decode[map[string]json2.Any](raw) or {
		return error('project.json must be valid JSON')
	}
	mut schema_ver := 1
	if sv := root['schema'] {
		schema_ver = sv.int()
	} else if sv2 := root['schema_version'] {
		schema_ver = sv2.int()
	}
	decoded := json2.decode[CreativeProjectManifest](raw) or {
		return error('project.json does not match creative project manifest')
	}
	now := time.utc().format_rfc3339()
	effective_root := if decoded.root_path.len > 0 { decoded.root_path } else { fallback_root }
	effective_id := if decoded.id.len > 0 { decoded.id } else { person_slugify(decoded.title) }
	mut migrated_ops := decoded.operations.clone()
	if schema_ver == 1 {
		migrated_ops << CreativeOperationLog{
			id:        uuid.new_v4().str()
			kind:      'schema_migration'
			stage:     if decoded.stage.len > 0 { decoded.stage } else { 'brief' }
			detail:    'Auto-migrated creative project.json from schema v1 to v2'
			timestamp: now
		}
	}
	mut normalized_sources := []CreativeSourceEntry{cap: decoded.sources.len}
	for src in decoded.sources {
		eff := if src.rel_path.trim_space().len > 0 {
			src.rel_path.trim_space()
		} else {
			src.path.trim_space()
		}
		normalized_sources << CreativeSourceEntry{
			...src
			path:     eff
			rel_path: eff
		}
	}
	return CreativeProjectManifest{
		...decoded
		schema:     2
		id:         effective_id
		stage:      if decoded.stage in valid_creative_stages { decoded.stage } else { 'brief' }
		root_path:  effective_root
		sources:    normalized_sources
		operations: migrated_ops
		created_at: if decoded.created_at.len > 0 { decoded.created_at } else { now }
		updated_at: now
	}
}

fn write_project_manifest_atomic(manifest CreativeProjectManifest) ! {
	target := os.join_path(manifest.root_path, 'project.json')
	if os.is_link(target) {
		return error('project.json must not be a symlink')
	}
	write_private_file_atomic(target, json2.encode(manifest) + '\n')!
}

fn verify_creative_sources_integrity(manifest CreativeProjectManifest) ! {
	for src in manifest.sources {
		eff := if src.rel_path.trim_space().len > 0 {
			src.rel_path.trim_space()
		} else {
			src.path.trim_space()
		}
		resolved := resolve_contained_creative_path(manifest.root_path, eff)!
		actual_sha := sha256_file_hex(resolved)!
		if src.sha256.len > 0 && actual_sha != src.sha256 {
			return error('immutable source integrity failure: ${eff} SHA-256 changed (${actual_sha} != ${src.sha256})')
		}
	}
}

fn cleanup_stale_render_lock(project_root string) ! {
	lock_path := os.join_path(project_root, '.render.lock')
	if !os.exists(lock_path) && !os.is_link(lock_path) {
		return
	}
	if os.is_link(lock_path) {
		os.rm(lock_path) or {}
		return
	}
	raw := os.read_file(lock_path) or {
		os.rm(lock_path) or {}
		return
	}
	m := json2.decode[map[string]json2.Any](raw) or {
		os.rm(lock_path) or {}
		return
	}
	pid := (m['pid'] or { json2.Any(0) }).int()
	identity := json_string_field(m, 'identity')
	if pid <= 0 {
		os.rm(lock_path) or {}
		return
	}
	owner := goal_task_owner_status(pid)
	if !owner.alive || (identity.len > 0 && owner.identity.len > 0 && owner.identity != identity) {
		os.rm(lock_path) or {}
		return
	}
	return error('an active render job (pid ${pid}) holds .render.lock')
}

fn acquire_render_lock(project_root string, job_id string) ! {
	cleanup_stale_render_lock(project_root)!
	lock_path := os.join_path(project_root, '.render.lock')
	pid := os.getpid()
	owner := goal_task_owner_status(pid)
	payload := json2.encode({
		'job_id':   json2.Any(job_id)
		'pid':      json2.Any(pid)
		'identity': json2.Any(owner.identity)
		'at':       json2.Any(time.utc().format_rfc3339())
	})
	create_private_file_exclusive(lock_path, payload + '\n')!
}

fn release_render_lock(project_root string) {
	lock_path := os.join_path(project_root, '.render.lock')
	if os.is_file(lock_path) && !os.is_link(lock_path) {
		os.rm(lock_path) or {}
	}
}

fn (mut store Store) upsert_creative_project(manifest CreativeProjectManifest) !CreativeProjectManifest {
	store.mu.lock()
	defer { store.mu.unlock() }
	mjson := json2.encode(manifest)
	_ = store.db.exec_param_many('INSERT INTO creative_projects (id, root_path, title, stage, schema_version, manifest_json, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
		ON CONFLICT(id) DO UPDATE SET title = excluded.title, stage = excluded.stage, schema_version = excluded.schema_version, manifest_json = excluded.manifest_json, updated_at = excluded.updated_at',
		[manifest.id, manifest.root_path, manifest.title, manifest.stage, manifest.schema.str(),
			mjson, manifest.created_at, manifest.updated_at])!
	return manifest
}

fn (mut store Store) list_creative_projects() ![]CreativeProjectManifest {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec('SELECT manifest_json FROM creative_projects ORDER BY updated_at DESC, id ASC')!
	mut out := []CreativeProjectManifest{cap: rows.len}
	for row in rows {
		if m := json2.decode[CreativeProjectManifest](row.val(0)) {
			out << m
		}
	}
	return out
}

fn (mut store Store) get_creative_project(id string) !CreativeProjectManifest {
	store.mu.lock()
	rows := store.db.exec_param('SELECT root_path, manifest_json FROM creative_projects WHERE id = ?',
		id)!
	store.mu.unlock()
	if rows.len != 1 {
		return error('creative project not found')
	}
	root_path := rows[0].val(0)
	proj_json := os.join_path(root_path, 'project.json')
	if os.is_file(proj_json) && !os.is_link(proj_json) {
		raw := os.read_file(proj_json) or { rows[0].val(1) }
		migrated := decode_and_migrate_project_manifest(raw, root_path)!
		return migrated
	}
	return json2.decode[CreativeProjectManifest](rows[0].val(1)) or {
		return error('unable to decode creative project')
	}
}

fn (mut store Store) create_creative_project_on_disk(id_raw string, title string, root_dir string,
	goal_id string, intent_id string, brand_id string, aspect_ratio string) !CreativeProjectManifest {
	clean_title := title.trim_space()
	if clean_title.len == 0 || clean_title.len > 200 || has_control_or_nul(clean_title) {
		return error('creative project title is invalid')
	}
	id := if id_raw.trim_space().len > 0 {
		id_raw.trim_space()
	} else {
		person_slugify(clean_title)
	}
	if !is_valid_person_slug(id) {
		return error('creative project id must be a valid slug')
	}
	if root_dir.trim_space().len == 0 || root_dir.contains('\0') {
		return error('root_path is required')
	}
	if os.is_link(root_dir) {
		return error('creative project root must not be a symlink')
	}
	ensure_directory(root_dir)!
	canonical_root := os.real_path(root_dir)
	for sub in ['sources', 'edit', 'assets', 'preview', 'export', 'qa'] {
		sub_dir := os.join_path(canonical_root, sub)
		if os.is_link(sub_dir) {
			return error('creative project subdirectory ${sub} must not be a symlink')
		}
		ensure_directory(sub_dir)!
	}
	proj_file := os.join_path(canonical_root, 'project.json')
	mut manifest := if os.is_file(proj_file) && !os.is_link(proj_file) {
		raw := os.read_file(proj_file)!
		decode_and_migrate_project_manifest(raw, canonical_root)!
	} else {
		now := time.utc().format_rfc3339()
		CreativeProjectManifest{
			schema:       2
			id:           id
			title:        clean_title
			stage:        'brief'
			root_path:    canonical_root
			goal_id:      goal_id
			intent_id:    intent_id
			brand_id:     brand_id
			aspect_ratio: if aspect_ratio.len > 0 { aspect_ratio } else { '16:9' }
			target_lufs:  -14.0
			sources:      []CreativeSourceEntry{}
			operations:   [
				CreativeOperationLog{
					id:        uuid.new_v4().str()
					kind:      'init'
					stage:     'brief'
					detail:    'Initialized creative project'
					timestamp: now
				},
			]
			artifacts:    []CreativeArtifactEntry{}
			created_at:   now
			updated_at:   now
		}
	}
	write_project_manifest_atomic(manifest)!
	store.upsert_creative_project(manifest)!
	store.publish_system_event('creative.project_updated', EventData{
		creative_project_id: manifest.id
		status:              manifest.stage
	})
	return manifest
}

fn (mut store Store) ingest_creative_source(project_id string, rel_path string, rights_status string, origin string) !CreativeProjectManifest {
	if rights_status !in ['first-party-oss', 'authorized-capture', 'cc-licensed', 'unverified-hold'] {
		return error('invalid rights_status')
	}
	mut manifest := store.get_creative_project(project_id)!
	norm_rel := rel_path.trim_space().replace('\\', '/')
	if !norm_rel.starts_with('sources/') {
		return error('ingested sources must reside under sources/')
	}
	resolved := resolve_contained_creative_path(manifest.root_path, norm_rel)!
	verify_creative_sources_integrity(manifest)!
	digest := sha256_file_hex(resolved)!
	st := os.lstat(resolved)!
	for existing in manifest.sources {
		ex_rel := if existing.rel_path.trim_space().len > 0 {
			existing.rel_path.trim_space()
		} else {
			existing.path.trim_space()
		}
		if ex_rel == norm_rel {
			if existing.sha256 != digest {
				return error('refusing to overwrite existing immutable source ${norm_rel}')
			}
			return manifest
		}
	}
	now := time.utc().format_rfc3339()
	mut sources := manifest.sources.clone()
	sources << CreativeSourceEntry{
		id:            uuid.new_v4().str()
		path:          norm_rel
		rel_path:      norm_rel
		sha256:        digest
		size:          i64(st.size)
		mtime_ns:      i64(st.mtime) * 1_000_000_000
		mime:          creative_mime_for_path(resolved)
		rights_status: rights_status
		origin:        origin
		immutable:     true
	}
	mut ops := manifest.operations.clone()
	ops << CreativeOperationLog{
		id:        uuid.new_v4().str()
		kind:      'ingest'
		stage:     'capture'
		detail:    'Ingested immutable source ${norm_rel} (sha256=${digest[..12]})'
		timestamp: now
	}
	manifest = CreativeProjectManifest{
		...manifest
		stage:      if manifest.stage == 'brief' { 'capture' } else { manifest.stage }
		sources:    sources
		operations: ops
		updated_at: now
	}
	write_project_manifest_atomic(manifest)!
	store.upsert_creative_project(manifest)!
	return manifest
}

fn migrate_creative_qa_decision(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	add_column_if_missing(db, 'creative_render_jobs', 'qa_status', "TEXT NOT NULL DEFAULT 'pending'")!
	add_column_if_missing(db, 'creative_render_jobs', 'qa_note', "TEXT NOT NULL DEFAULT ''")!
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (63)')!
	db.commit()!
}

fn creative_render_job_from_row(row sqlite.Row) CreativeRenderJob {
	return CreativeRenderJob{
		id:          row.val(0)
		project_id:  row.val(1)
		job_kind:    row.val(2)
		input_path:  row.val(3)
		output_path: row.val(4)
		status:      row.val(5)
		pid:         row.val(6).int()
		pgid:        row.val(7).int()
		error:       row.val(8)
		qa_status:   if row.vals.len > 11 && row.val(11).len > 0 { row.val(11) } else { 'pending' }
		qa_note:     if row.vals.len > 12 { row.val(12) } else { '' }
		created_at:  row.val(9)
		updated_at:  row.val(10)
	}
}

fn (mut store Store) start_creative_render_job(project_id string, job_kind string, input_rel string, output_rel string, min_free_bytes u64, dry_run bool) !CreativeRenderJob {
	if job_kind !in ['kdenlive', 'melt', 'ffmpeg', 'blender'] {
		return error('job_kind must be kdenlive, melt, ffmpeg, or blender')
	}
	manifest := store.get_creative_project(project_id)!
	verify_creative_sources_integrity(manifest)!
	norm_out := output_rel.trim_space().replace('\\', '/')
	if norm_out.starts_with('sources/') || norm_out.contains('..') || os.is_abs_path(norm_out) {
		return error('render output path must stay inside project export/ or preview/ and never touch sources/')
	}
	if !norm_out.starts_with('export/') && !norm_out.starts_with('preview/') {
		return error('render output_path must be under export/ or preview/')
	}
	_ = resolve_contained_creative_path(manifest.root_path, input_rel)!
	required_free := if min_free_bytes > 0 { min_free_bytes } else { default_min_render_free_bytes }
	free_bytes := available_disk_bytes(manifest.root_path)!
	if free_bytes < required_free {
		return error('insufficient disk space for render: ${free_bytes} bytes free < ${required_free} required')
	}
	job_id := 'rnd-${uuid.new_v4().str()[..12]}'
	acquire_render_lock(manifest.root_path, job_id)!
	now := time.utc().format_rfc3339()
	status := if dry_run { 'completed' } else { 'running' }
	job := CreativeRenderJob{
		id:          job_id
		project_id:  project_id
		job_kind:    job_kind
		input_path:  input_rel
		output_path: norm_out
		status:      status
		pid:         0
		pgid:        0
		qa_status:   'pending'
		created_at:  now
		updated_at:  now
	}
	store.mu.lock()
	_ = store.db.exec_param_many('INSERT INTO creative_render_jobs (id, project_id, job_kind, input_path, output_path, status, pid, pgid, error, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, 0, 0, ?, ?, ?)',
		[job.id, job.project_id, job.job_kind, job.input_path, job.output_path, job.status, '',
			job.created_at, job.updated_at])!
	store.mu.unlock()
	if dry_run {
		release_render_lock(manifest.root_path)
	}
	store.publish_system_event('creative.render_updated', EventData{
		creative_project_id: project_id
		render_job_id:       job.id
		status:              job.status
	})
	return job
}

fn (mut store Store) get_creative_render_job(project_id string, job_id string) !CreativeRenderJob {
	store.mu.lock()
	defer { store.mu.unlock() }
	rows := store.db.exec_param_many("SELECT id, project_id, job_kind, input_path, output_path, status, pid, pgid, error, created_at, updated_at, COALESCE(qa_status, 'pending'), COALESCE(qa_note, '') FROM creative_render_jobs WHERE project_id = ? AND id = ?",
		[project_id, job_id])!
	if rows.len != 1 {
		return error('render job not found')
	}
	return creative_render_job_from_row(rows[0])
}

fn (mut store Store) decide_creative_qa_render_job(project_id string, job_id string, approve bool, note string) !CreativeRenderJob {
	manifest := store.get_creative_project(project_id)!
	job := store.get_creative_render_job(project_id, job_id)!
	if job.status != 'completed' {
		return error('qa conflict: render job status is ${job.status}, expected completed')
	}
	if job.qa_status in ['approved', 'rejected'] {
		return error('qa conflict: creative QA already decided as ${job.qa_status}')
	}
	if approve {
		verify_creative_sources_integrity(manifest)!
	}
	next_qa := if approve { 'approved' } else { 'rejected' }
	clean_note := note.trim_space()
	now := time.utc().format_rfc3339()
	store.mu.lock()
	_ = store.db.exec_param_many('UPDATE creative_render_jobs SET qa_status = ?, qa_note = ?, updated_at = ? WHERE project_id = ? AND id = ?',
		[next_qa, clean_note, now, project_id, job_id])!
	store.mu.unlock()
	next_stage := if approve {
		if manifest.stage in ['brief', 'edit', 'render', 'qa'] {
			'delivery'
		} else {
			manifest.stage
		}
	} else {
		'qa'
	}
	mut ops := manifest.operations.clone()
	ops << CreativeOperationLog{
		id:        uuid.new_v4().str()
		kind:      'qa_decision'
		stage:     next_stage
		detail:    'Creative QA ${next_qa} for render job ${job_id}' + if clean_note.len > 0 {
			': ${clean_note}'
		} else {
			''
		}
		timestamp: now
	}
	updated_manifest := CreativeProjectManifest{
		...manifest
		stage:      next_stage
		operations: ops
		updated_at: now
	}
	write_project_manifest_atomic(updated_manifest)!
	store.upsert_creative_project(updated_manifest)!
	updated_job := store.get_creative_render_job(project_id, job_id)!
	store.publish_system_event('creative.render_updated', EventData{
		creative_project_id: project_id
		render_job_id:       job_id
		status:              next_qa
	})
	return updated_job
}

fn (mut store Store) cancel_creative_render_job(project_id string, job_id string) !CreativeRenderJob {
	job := store.get_creative_render_job(project_id, job_id)!
	manifest := store.get_creative_project(project_id)!
	if job.pgid > 0 {
		_ = kill_process_group(job.pgid, 15)
	} else if job.pid > 0 {
		$if !windows {
			_ = C.kill(i32(job.pid), 15)
		}
	}
	release_render_lock(manifest.root_path)
	now := time.utc().format_rfc3339()
	store.mu.lock()
	_ = store.db.exec_param_many("UPDATE creative_render_jobs SET status = 'cancelled', error = 'Cancelled by user', updated_at = ? WHERE project_id = ? AND id = ? AND status IN ('queued', 'running')",
		[now, project_id, job_id])!
	store.mu.unlock()
	updated := store.get_creative_render_job(project_id, job_id)!
	store.publish_system_event('creative.render_updated', EventData{
		creative_project_id: project_id
		render_job_id:       job_id
		status:              updated.status
	})
	return updated
}

fn parse_http_byte_range(range_hdr string, total_len i64) !(i64, i64) {
	trimmed := range_hdr.trim_space().to_lower()
	if !trimmed.starts_with('bytes=') {
		return error('unsupported range unit')
	}
	spec := trimmed['bytes='.len..].all_before(',').trim_space()
	dash := spec.index('-') or { return error('invalid byte range') }
	start_str := spec[..dash].trim_space()
	end_str := spec[dash + 1..].trim_space()
	if total_len <= 0 {
		return error('empty media resource')
	}
	if start_str.len == 0 {
		suffix_len := strconv.atoi64(end_str) or { return error('invalid suffix range') }
		if suffix_len <= 0 {
			return error('invalid suffix range')
		}
		start := if suffix_len >= total_len { i64(0) } else { total_len - suffix_len }
		return start, total_len - 1
	}
	start := strconv.atoi64(start_str) or { return error('invalid start byte') }
	if start < 0 || start >= total_len {
		return error('range not satisfiable')
	}
	mut end := if end_str.len == 0 {
		total_len - 1
	} else {
		strconv.atoi64(end_str) or { return error('invalid end byte') }
	}
	if end >= total_len {
		end = total_len - 1
	}
	if end < start {
		return error('range not satisfiable')
	}
	if end - start + 1 > max_creative_media_chunk_bytes {
		end = start + max_creative_media_chunk_bytes - 1
	}
	return start, end
}

fn read_file_byte_slice(path string, start i64, end i64) ![]u8 {
	count := int(end - start + 1)
	if count <= 0 {
		return []u8{}
	}
	mut f := os.open(path)!
	defer { f.close() }
	f.seek(start, .start)!
	mut buf := []u8{len: count}
	n := f.read(mut buf)!
	return buf[..n]
}

// --- HTTP Routes ---

@['/v1/creative/projects'; get]
pub fn (app &App) list_creative_projects_route(mut ctx Context) veb.Result {
	mut store := app.store
	projects := store.list_creative_projects() or {
		return json_server_error(mut ctx, 'Unable to list creative projects')
	}
	return ctx.json({
		'ok':       json2.Any(true)
		'projects': json2.decode[json2.Any](json2.encode(projects)) or { json2.Any([]json2.Any{}) }
	})
}

@['/v1/creative/projects'; post]
pub fn (app &App) create_creative_project_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > 65_536 {
		return json_request_error(mut ctx, 'Creative project request exceeds 64 KiB limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected creative project JSON object')
	}
	id := json_string_field(fields, 'id')
	title := json_string_field(fields, 'title')
	root_path := json_string_field(fields, 'root_path')
	goal_id := json_string_field(fields, 'goal_id')
	intent_id := json_string_field(fields, 'intent_id')
	brand_id := json_string_field(fields, 'brand_id')
	aspect := json_string_field(fields, 'aspect_ratio')
	mut store := app.store
	manifest := store.create_creative_project_on_disk(id, title, root_path, goal_id, intent_id,
		brand_id, aspect) or { return json_request_error(mut ctx, err.msg()) }
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':      json2.Any(true)
		'project': json2.decode[json2.Any](json2.encode(manifest)) or { json2.Any('') }
	})
}

@['/v1/creative/projects/:id'; get]
pub fn (app &App) get_creative_project_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	manifest := store.get_creative_project(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'creative project not found'
		})
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'project': json2.decode[json2.Any](json2.encode(manifest)) or { json2.Any('') }
	})
}

@['/v1/creative/projects/:id'; patch]
pub fn (app &App) patch_creative_project_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 65_536 {
		return json_request_error(mut ctx, 'Creative project update exceeds 64 KiB limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object')
	}
	mut store := app.store
	existing := store.get_creative_project(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'creative project not found'
		})
	}
	next_stage := json_string_field(fields, 'stage')
	if next_stage.len > 0 && next_stage !in valid_creative_stages {
		return json_request_error(mut ctx, 'invalid creative lifecycle stage')
	}
	next_title := json_string_field(fields, 'title')
	now := time.utc().format_rfc3339()
	mut ops := existing.operations.clone()
	if next_stage.len > 0 && next_stage != existing.stage {
		ops << CreativeOperationLog{
			id:        uuid.new_v4().str()
			kind:      'stage_transition'
			stage:     next_stage
			detail:    'Transitioned from ${existing.stage} to ${next_stage}'
			timestamp: now
		}
	}
	updated := CreativeProjectManifest{
		...existing
		title:      if next_title.len > 0 { next_title } else { existing.title }
		stage:      if next_stage.len > 0 { next_stage } else { existing.stage }
		goal_id:    if 'goal_id' in fields {
			json_string_field(fields, 'goal_id')
		} else {
			existing.goal_id
		}
		intent_id:  if 'intent_id' in fields {
			json_string_field(fields, 'intent_id')
		} else {
			existing.intent_id
		}
		brand_id:   if 'brand_id' in fields {
			json_string_field(fields, 'brand_id')
		} else {
			existing.brand_id
		}
		operations: ops
		updated_at: now
	}
	write_project_manifest_atomic(updated) or {
		return json_server_error(mut ctx, 'Unable to write project.json')
	}
	store.upsert_creative_project(updated) or {
		return json_server_error(mut ctx, 'Unable to update creative project')
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'project': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/creative/projects/:id/ingest'; post]
pub fn (app &App) ingest_creative_source_route(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object with rel_path and rights_status')
	}
	rel_path := json_string_field(fields, 'rel_path')
	rights := json_string_field(fields, 'rights_status')
	origin := json_string_field(fields, 'origin')
	mut store := app.store
	updated := store.ingest_creative_source(id, rel_path, if rights.len > 0 {
		rights
	} else {
		'unverified-hold'
	}, origin) or {
		if err.msg() == 'creative project not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'project': json2.decode[json2.Any](json2.encode(updated)) or { json2.Any('') }
	})
}

@['/v1/creative/projects/:id/render'; post]
pub fn (app &App) start_creative_render_route(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON object')
	}
	job_kind := json_string_field(fields, 'job_kind')
	input_path := json_string_field(fields, 'input_path')
	output_path := json_string_field(fields, 'output_path')
	dry_run := if dr := fields['dry_run'] {
		if dr is bool { dr as bool } else { false }
	} else {
		false
	}
	min_free := if mf := fields['min_free_bytes'] { u64(mf.i64()) } else { u64(0) }
	mut store := app.store
	job := store.start_creative_render_job(id, job_kind, input_path, output_path, min_free,
		dry_run) or {
		if err.msg() == 'creative project not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json({
		'ok':  json2.Any(true)
		'job': json2.decode[json2.Any](json2.encode(job)) or { json2.Any('') }
	})
}

@['/v1/creative/projects/:id/render/:job_id'; get]
pub fn (app &App) get_creative_render_route(mut ctx Context, id string, job_id string) veb.Result {
	mut store := app.store
	job := store.get_creative_render_job(id, job_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'render job not found'
		})
	}
	return ctx.json({
		'ok':  json2.Any(true)
		'job': json2.decode[json2.Any](json2.encode(job)) or { json2.Any('') }
	})
}

@['/v1/creative/projects/:id/render/:job_id/cancel'; post]
pub fn (app &App) cancel_creative_render_route(mut ctx Context, id string, job_id string) veb.Result {
	mut store := app.store
	job := store.cancel_creative_render_job(id, job_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	return ctx.json({
		'ok':  json2.Any(true)
		'job': json2.decode[json2.Any](json2.encode(job)) or { json2.Any('') }
	})
}

@['/v1/creative/projects/:id/qa'; post]
pub fn (app &App) qa_creative_project_route(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or { map[string]json2.Any{} }
	artifact_rel := json_string_field(fields, 'artifact_path')
	mut store := app.store
	manifest := store.get_creative_project(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'creative project not found'
		})
	}
	mut checks := []string{}
	mut warnings := []string{}
	verify_creative_sources_integrity(manifest) or {
		return json_request_error(mut ctx, err.msg())
	}
	checks << 'sources_sha256_verified (${manifest.sources.len})'
	mut target_path := ''
	if artifact_rel.len > 0 {
		target_path = resolve_contained_creative_path(manifest.root_path, artifact_rel) or {
			return json_request_error(mut ctx, err.msg())
		}
		checks << 'artifact_contained (${artifact_rel})'
	}
	if target_path.len > 0 {
		if ffprobe := os.find_abs_path_of_executable('ffprobe') {
			code, out := run_bounded_probe(ffprobe, ['-v', 'error', '-show_format', '-show_streams',
				'-print_format', 'json', target_path]) or { 1, '' }
			if code == 0 && out.len > 0 {
				checks << 'ffprobe_verified'
			} else {
				warnings << 'ffprobe returned non-zero or empty output for ${artifact_rel}'
			}
		} else {
			warnings << 'ffprobe not installed; skipped stream metadata verification'
		}
	}
	return ctx.json(CreativeQAReport{
		ok:         true
		project_id: id
		artifact:   artifact_rel
		checks:     checks
		warnings:   warnings
		passed:     warnings.len == 0
	})
}

@['/v1/creative/projects/:id/media'; get]
pub fn (app &App) stream_creative_project_media(mut ctx Context, id string) veb.Result {
	rel_path := (ctx.query['path'] or { '' }).trim_space()
	if rel_path.len == 0 {
		return json_request_error(mut ctx, 'path query parameter is required')
	}
	mut store := app.store
	manifest := store.get_creative_project(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'creative project not found'
		})
	}
	resolved := resolve_contained_creative_path(manifest.root_path, rel_path) or {
		if err.msg().contains('not found') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		ctx.res.set_status(.forbidden)
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	st := os.lstat(resolved) or {
		return json_server_error(mut ctx, 'unable to inspect media file')
	}
	total_size := i64(st.size)
	mime := creative_mime_for_path(resolved)
	ctx.res.header.set(.accept_ranges, 'bytes')
	ctx.res.header.set(.cache_control, 'private, no-store')
	if range_hdr := ctx.req.header.get_custom('Range', exact: false) {
		start, end := parse_http_byte_range(range_hdr, total_size) or {
			ctx.res.set_status(.requested_range_not_satisfiable)
			ctx.res.header.set(.content_range, 'bytes */${total_size}')
			return ctx.send_response_to_client('text/plain', '')
		}
		slice := read_file_byte_slice(resolved, start, end) or {
			return json_server_error(mut ctx, 'unable to read media slice')
		}
		ctx.res.set_status(.partial_content)
		ctx.res.header.set(.content_range, 'bytes ${start}-${end}/${total_size}')
		ctx.res.header.set(.content_length, slice.len.str())
		ctx.already_compressed = true
		return ctx.send_response_to_client(mime, slice.bytestr())
	}
	if total_size > max_creative_media_chunk_bytes {
		slice := read_file_byte_slice(resolved, 0, i64(max_creative_media_chunk_bytes) - 1) or {
			return json_server_error(mut ctx, 'unable to read media prefix')
		}
		ctx.res.set_status(.partial_content)
		ctx.res.header.set(.content_range, 'bytes 0-${slice.len - 1}/${total_size}')
		ctx.res.header.set(.content_length, slice.len.str())
		ctx.already_compressed = true
		return ctx.send_response_to_client(mime, slice.bytestr())
	}
	data := os.read_bytes(resolved) or {
		return json_server_error(mut ctx, 'unable to read media file')
	}
	ctx.res.header.set(.content_length, data.len.str())
	ctx.already_compressed = true
	return ctx.send_response_to_client(mime, data.bytestr())
}
