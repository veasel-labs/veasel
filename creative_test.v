module main

import net
import net.http
import os
import time
import uuid
import veb

struct CreativeTestServerSlot {
	ready chan &veb.Server
}

const creative_test_slot = &CreativeTestServerSlot{
	ready: chan &veb.Server{cap: 1}
}

pub fn (mut app App) init_server(server &veb.Server) {
	select {
		creative_test_slot.ready <- server {
		}
		else {
		}
	}
}

fn creative_test_free_port() int {
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }
	return port
}

fn creative_test_temp_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or {
		assert false, err.msg()
		panic(err)
	}
	return dir
}

fn test_creative_project_v1_migration_and_immutable_sources() {
	root := creative_test_temp_dir('veasel-creative-proj')
	data_dir := creative_test_temp_dir('veasel-creative-db')
	defer { os.rmdir_all(root) or {} }
	defer { os.rmdir_all(data_dir) or {} }

	// Seed a legacy v1 project.json and verify automatic migration to schema 2.
	v1_json := '{"id":"veasel-demo","title":"Veasel Demo","stage":"edit"}'
	os.write_file(os.join_path(root, 'project.json'), v1_json) or { panic(err) }

	mut store := open_store(os.join_path(data_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	manifest := store.create_creative_project_on_disk('veasel-demo', 'Veasel Demo', root, '', '',
		'founder', '16:9') or {
		assert false, err.msg()
		panic(err)
	}
	assert manifest.schema == 2
	assert manifest.stage == 'edit'

	// Ingest source file under sources/ and record SHA-256.
	src_rel := 'sources/clip1.mp4'
	src_abs := os.join_path(manifest.root_path, src_rel)
	os.write_file(src_abs, '0123456789ABCDEF0123456789abcdef') or { panic(err) }

	ingested := store.ingest_creative_source(manifest.id, src_rel, 'authorized-capture',
		'obs-recording') or {
		assert false, err.msg()
		panic(err)
	}
	assert ingested.sources.len == 1
	assert ingested.sources[0].sha256.len == 64

	// Reject overwriting an existing immutable source with modified bytes.
	os.write_file(src_abs, 'TAMPERED_SOURCE_BYTES') or { panic(err) }
	if _ := store.ingest_creative_source(manifest.id, src_rel, 'authorized-capture', 'obs-recording') {
		assert false, 'tampered immutable source must fail closed'
	}
}

fn test_creative_render_disk_precheck_stale_lock_and_cancel() {
	root := creative_test_temp_dir('veasel-creative-render')
	data_dir := creative_test_temp_dir('veasel-creative-render-db')
	defer { os.rmdir_all(root) or {} }
	defer { os.rmdir_all(data_dir) or {} }

	mut store := open_store(os.join_path(data_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	manifest := store.create_creative_project_on_disk('render-proj', 'Render Proj', root, '', '',
		'', '16:9') or {
		assert false, err.msg()
		panic(err)
	}
	os.write_file(os.join_path(manifest.root_path, 'sources', 'raw.mp4'), 'FAKE_MEDIA_STREAM_CONTENT') or {
		panic(err)
	}
	_ = store.ingest_creative_source(manifest.id, 'sources/raw.mp4', 'first-party-oss', 'test') or {
		assert false, err.msg()
		panic(err)
	}

	// Unreasonable free-space requirement fails closed before creating render job.
	if _ := store.start_creative_render_job(manifest.id, 'ffmpeg', 'sources/raw.mp4',
		'export/out.mp4', u64(1) << 62, true) {
		assert false, 'render with insufficient disk space must fail closed'
	}

	// Render output targeting sources/ must fail closed.
	if _ := store.start_creative_render_job(manifest.id, 'ffmpeg', 'sources/raw.mp4',
		'sources/raw.mp4', 1024, true) {
		assert false, 'render writing into sources/ must fail closed'
	}

	// Stale .render.lock (dead PID) is cleaned up safely.
	stale_lock := os.join_path(manifest.root_path, '.render.lock')
	os.write_file(stale_lock, '{"job_id":"old","pid":999999,"identity":""}\n') or { panic(err) }

	job := store.start_creative_render_job(manifest.id, 'ffmpeg', 'sources/raw.mp4',
		'export/final.mp4', 1024, false) or {
		assert false, err.msg()
		panic(err)
	}
	assert job.status == 'running'
	assert os.is_file(stale_lock)

	cancelled := store.cancel_creative_render_job(manifest.id, job.id) or {
		assert false, err.msg()
		panic(err)
	}
	assert cancelled.status == 'cancelled'
	assert !os.is_file(stale_lock)
}

fn test_creative_media_http_range_and_fts5_asset_index() {
	root := creative_test_temp_dir('veasel-creative-http')
	outside := creative_test_temp_dir('veasel-creative-outside')
	data_dir := creative_test_temp_dir('veasel-creative-http-db')
	defer { os.rmdir_all(root) or {} }
	defer { os.rmdir_all(outside) or {} }
	defer { os.rmdir_all(data_dir) or {} }

	mut store := open_store(os.join_path(data_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	manifest := store.create_creative_project_on_disk('media-proj', 'Media Proj', root, '', '', '',
		'9:16') or {
		assert false, err.msg()
		panic(err)
	}
	sample_bytes := 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789'
	os.write_file(os.join_path(manifest.root_path, 'export', 'short.mp4'), sample_bytes) or {
		panic(err)
	}
	// Create symlink pointing outside project root; media endpoint MUST refuse it.
	secret_file := os.join_path(outside, 'secret.mp4')
	os.write_file(secret_file, 'OUTSIDE_SECRET') or { panic(err) }
	os.symlink(secret_file, os.join_path(manifest.root_path, 'export', 'escape.mp4')) or {
		panic(err)
	}

	// Create node_modules/ignored.png (must be skipped) and assets/logo.png (must be indexed).
	nm_dir := os.join_path(manifest.root_path, 'node_modules')
	os.mkdir_all(nm_dir, mode: 0o755) or { panic(err) }
	os.write_file(os.join_path(nm_dir, 'ignored.png'), 'PNG_IGNORED') or { panic(err) }
	os.write_file(os.join_path(manifest.root_path, 'assets', 'veasel_logo.png'), 'PNG_LOGO_SAME_BYTES') or {
		panic(err)
	}
	os.write_file(os.join_path(manifest.root_path, 'preview', 'veasel_logo_copy.png'), 'PNG_LOGO_SAME_BYTES') or {
		panic(err)
	}

	indexed := store.scan_creative_assets_directory(manifest.root_path, manifest.id,
		'veasel-labs/veasel', 'MIT', 'first-party-oss') or {
		assert false, err.msg()
		panic(err)
	}
	assert indexed.len == 3 // short.mp4, veasel_logo.png, veasel_logo_copy.png (node_modules & symlink skipped)
	results := store.search_creative_assets('veasel_logo', 'first-party-oss', 'image/') or {
		assert false, err.msg()
		panic(err)
	}
	assert results.len == 2
	assert results[0].duplicate_count == 2

	// Boot real authenticated loopback server to verify Range 206 media proxy & containment.
	prior_tok := os.getenv_opt(api_token_env)
	os.unsetenv(api_token_env)
	defer {
		if value := prior_tok {
			os.setenv(api_token_env, value, true)
		}
	}
	init_api_auth(data_dir) or {
		assert false, err.msg()
		panic(err)
	}
	mut auth_st := api_auth_state()
	defer { auth_st.reset() }
	token := read_token_file(api_token_path(data_dir)) or {
		assert false, err.msg()
		panic(err)
	}

	mut app := new_app(store, os.join_path(data_dir, 'plugins'))
	defer { app.close() }
	port := creative_test_free_port()
	server_thread := spawn fn (mut app App, port int) {
		veb.run_at[App, Context](mut app, host: '127.0.0.1', family: .ip, port: port) or {}
	}(mut app, port)
	server := <-creative_test_slot.ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	// Unauthenticated request gets 401.
	unauth := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/creative/projects/${manifest.id}/media?path=export/short.mp4'
		method: .get
	) or {
		assert false, err.msg()
		panic(err)
	}
	assert unauth.status_code == 401

	// Authenticated Byte-Range request returns 206 Partial Content with exact slice.
	mut req := http.Request{
		url:    'http://127.0.0.1:${port}/v1/creative/projects/${manifest.id}/media?path=export/short.mp4'
		method: .get
	}
	req.add_header(.authorization, 'Bearer ${token}')
	req.add_header(.host, '127.0.0.1:${port}')
	req.add_custom_header('Range', 'bytes=4-9') or { panic(err) }
	resp := req.do() or {
		assert false, err.msg()
		panic(err)
	}
	assert resp.status_code == 206
	assert resp.body == 'EFGHIJ'

	// Symlink escape rejected with 400.
	mut esc_req := http.Request{
		url:    'http://127.0.0.1:${port}/v1/creative/projects/${manifest.id}/media?path=export/escape.mp4'
		method: .get
	}
	esc_req.add_header(.authorization, 'Bearer ${token}')
	esc_req.add_header(.host, '127.0.0.1:${port}')
	esc_resp := esc_req.do() or {
		assert false, err.msg()
		panic(err)
	}
	assert esc_resp.status_code == 403
}

fn test_creative_and_artifact_search_fallback_without_fts5_tables() {
	root := creative_test_temp_dir('veasel-nofst-ws')
	data_dir := creative_test_temp_dir('veasel-nofst-db')
	defer { os.rmdir_all(root) or {} }
	defer { os.rmdir_all(data_dir) or {} }

	mut store := open_store(os.join_path(data_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	// Simulate SQLite builds without FTS5 (e.g. bundled sqlite3.c on Windows/Linux).
	store.mu.lock()
	_ = store.db.exec('DROP TABLE IF EXISTS creative_assets_fts') or { panic(err) }
	_ = store.db.exec('DROP TABLE IF EXISTS artifacts_fts') or { panic(err) }
	store.mu.unlock()

	_ = store.upsert_universal_project(UniversalProject{
		id:          'hornero-trailer'
		name:        'Hornero Trailer'
		kind:        'creative'
		workspace:   root
		directories: [root]
	}) or { panic(err) }

	logo_path := os.join_path(root, 'veasel_logo.png')
	false_logo_path := os.join_path(root, 'veaselXlogo.png')
	os.write_file(logo_path, 'PNG_DATA') or { panic(err) }
	os.write_file(false_logo_path, 'PNG_DATA') or { panic(err) }

	_ = store.scan_creative_assets_directory(root, 'hornero-trailer', 'veasel-labs/veasel',
		'MIT', 'first-party-oss') or {
		assert false, err.msg()
		panic(err)
	}
	hits := store.search_creative_assets('veasel_logo', 'first-party-oss', 'image/') or {
		assert false, err.msg()
		panic(err)
	}
	assert hits.len == 1
	assert hits[0].rel_path == 'veasel_logo.png'

	art_path := os.join_path(root, 'hornero_master.mp4')
	os.write_file(art_path, 'VIDEO_DATA') or { panic(err) }
	art := store.upsert_artifact(ArtifactRecord{
		project_id: 'hornero-trailer'
		kind:       'video'
		title:      'HorneroOS Flagship Master'
		rel_path:   'hornero_master.mp4'
		abs_path:   art_path
		source_ref: 'HorneroOS/hornero'
	}) or {
		assert false, err.msg()
		panic(err)
	}
	art_hits := store.list_project_artifacts('hornero-trailer', 'video', 'Flagship') or {
		assert false, err.msg()
		panic(err)
	}
	assert art_hits.len == 1
	assert art_hits[0].id == art.id
}
