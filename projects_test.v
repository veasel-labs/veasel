module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

fn projects_test_temp_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or {
		assert false, err.msg()
		panic(err)
	}
	return dir
}

fn init_projects_git_repo(dir string) {
	os.mkdir_all(dir, mode: 0o755) or { panic(err) }
	for args in [
		['git', 'init'],
		['git', 'config', 'user.email', 'test@veasel.dev'],
		['git', 'config', 'user.name', 'Veasel Test'],
	] {
		mut p := os.new_process(os.find_abs_path_of_executable('git') or { panic('no git') })
		p.set_args(args[1..])
		p.set_work_folder(dir)
		p.run()
		p.wait()
		assert p.code == 0
		p.close()
	}
	os.write_file(os.join_path(dir, 'README.md'), 'hello veasel\n') or { panic(err) }
	mut add_p := os.new_process(os.find_abs_path_of_executable('git') or { panic('no git') })
	add_p.set_args(['add', 'README.md'])
	add_p.set_work_folder(dir)
	add_p.run()
	add_p.wait()
	assert add_p.code == 0
	add_p.close()

	mut c_p := os.new_process(os.find_abs_path_of_executable('git') or { panic('no git') })
	c_p.set_args(['commit', '-m', 'init'])
	c_p.set_work_folder(dir)
	c_p.run()
	c_p.wait()
	assert c_p.code == 0
	c_p.close()
}

fn test_universal_projects_reconciliation_and_nongit_support() {
	ws := projects_test_temp_dir('veasel-proj-ws')
	db_dir := projects_test_temp_dir('veasel-proj-db')
	defer { os.rmdir_all(ws) or {} }
	defer { os.rmdir_all(db_dir) or {} }

	// Seed a Git repo project and a non-git creative directory project.
	repo_dir := os.join_path(ws, 'repos', 'veasel-oss')
	init_projects_git_repo(repo_dir)
	trailer_dir := os.join_path(ws, 'videos', 'hornero-trailer')
	os.mkdir_all(trailer_dir, mode: 0o755) or { panic(err) }
	priv_dir := os.join_path(ws, 'repos', 'nanlabs-secret')
	os.mkdir_all(priv_dir, mode: 0o755) or { panic(err) }

	os.write_file(os.join_path(ws, 'projects.yaml'), 'projects:
  - name: veasel-oss
    path: ${repo_dir}
    kind: engineering
    public_visibility: public
    brand_id: founder
  - name: hornero-trailer
    path: ${trailer_dir}
    kind: creative
    public_visibility: public
  - name: nanlabs-client
    path: ${priv_dir}
    kind: engineering
    public_visibility: public
    social_enabled: true
') or {
		panic(err)
	}

	mut store := open_store(os.join_path(db_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	projects := store.reconcile_workspace_projects(ws) or {
		assert false, err.msg()
		panic(err)
	}
	assert projects.len == 3
	// Non-git creative project works cleanly with zero repositories.
	trailer := store.get_universal_project('hornero-trailer') or {
		assert false, err.msg()
		panic(err)
	}
	assert trailer.kind == 'creative'
	assert trailer.repositories.len == 0
	assert trailer.directories.len == 1

	// Safety invariant: nanlabs/* MUST be coerced to private and social_enabled=false even if YAML said public!
	priv := store.get_universal_project('nanlabs-client') or {
		assert false, err.msg()
		panic(err)
	}
	assert priv.public_visibility == 'private'
	assert priv.social_enabled == false
}

fn test_universal_projects_privacy_confinement_and_git_workbench() {
	ws := projects_test_temp_dir('veasel-proj-priv-ws')
	db_dir := projects_test_temp_dir('veasel-proj-priv-db')
	defer { os.rmdir_all(ws) or {} }
	defer { os.rmdir_all(db_dir) or {} }

	pub_dir := os.join_path(ws, 'pub-oss')
	init_projects_git_repo(pub_dir)
	audit_priv := os.join_path(pub_dir, '.audit-private')
	os.mkdir_all(audit_priv, mode: 0o755) or { panic(err) }
	os.write_file(os.join_path(audit_priv, 'secret.txt'), 'TOP_SECRET') or { panic(err) }
	nanlabs_dir := os.join_path(ws, 'nanlabs-repo')
	os.mkdir_all(nanlabs_dir, mode: 0o755) or { panic(err) }

	mut store := open_store(os.join_path(db_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	pub_proj := store.upsert_universal_project(UniversalProject{
		id:                'veasel-public'
		name:              'Veasel Public'
		kind:              'engineering'
		workspace:         ws
		repositories:      [
			ProjectRepositorySpec{
				name: 'pub-oss'
				path: pub_dir
			},
		]
		public_visibility: 'public'
		social_enabled:    true
	}) or {
		assert false, err.msg()
		panic(err)
	}
	assert pub_proj.social_enabled == true

	// Cross-project boundary rejects private directory inside public project scope.
	if _ := store.verify_project_path_access('veasel-public', nanlabs_dir, true) {
		assert false, 'public project must deny access to nanlabs directory'
	}
	if _ := store.verify_project_path_access('veasel-public', os.join_path(audit_priv, 'secret.txt'),
		true) {
		assert false, 'public project must deny .audit-private'
	}

	// Subagent spawn into private directory from public session fails closed.
	sess := store.create_session(SessionInput{
		title:     'Public social session'
		directory: pub_proj.target
	}) or {
		assert false, err.msg()
		panic(err)
	}
	op := store.create_session_operation(sess.id, uuid.new_v4().str()) or {
		assert false, err.msg()
		panic(err)
	}
	if _ := store.create_subagent_run_with_task(sess.id, op.id, 'req-1', 'explorer', 1,
		'Leak probe', nanlabs_dir, 'Read secret') {
		assert false, 'public session subagent spawning into nanlabs dir must fail closed'
	}

	// Cross-project privacy boundary also binds workspace (= ? OR target = ?) when session runs at ws != project.target!
	ws_sess := store.create_session(SessionInput{
		title:     'Workspace root session'
		directory: os.real_path(ws)
	}) or { panic(err) }
	ws_op := store.create_session_operation(ws_sess.id, uuid.new_v4().str()) or { panic(err) }
	if _ := store.enforce_session_project_and_goal_boundary(os.real_path(ws), ws_sess.id,
		nanlabs_dir, 'read_file') {
		assert false, 'workspace-level session containing a public project must block nanlabs path'
	}
	if _ := store.create_subagent_run_with_task(ws_sess.id, ws_op.id, 'req-ws-leak', 'explorer',
		1, 'Workspace leak probe', nanlabs_dir, 'Read secret') {
		assert false, 'workspace-level session containing public project must block subagent into nanlabs'
	}

	// Git workbench status snapshot reads clean state, stages modified file, and reports staged list.
	os.write_file(os.join_path(pub_dir, 'README.md'), 'updated veasel\n') or { panic(err) }
	st1 := project_git_status_snapshot(os.real_path(pub_dir), pub_proj.id) or {
		assert false, err.msg()
		panic(err)
	}
	assert st1.unstaged.any(it.path == 'README.md')
	_, _ = run_untrusted_git(os.real_path(pub_dir), ['add', '--', 'README.md'], 65_536) or {
		assert false, err.msg()
		panic(err)
	}
	st2 := project_git_status_snapshot(os.real_path(pub_dir), pub_proj.id) or {
		assert false, err.msg()
		panic(err)
	}
	assert st2.staged.any(it.path == 'README.md')
}

fn test_reconcile_canonical_schema_project_manifest() {
	tmp := os.join_path(os.temp_dir(), 'veasel_project_schema_${os.getpid()}_${time.now().unix_micro()}')
	ws := os.join_path(tmp, 'ws')
	data_dir := os.join_path(tmp, 'data')
	media_dir := os.join_path(tmp, 'media', 'hornero-flagship-trailer')
	secret_dir := os.join_path(tmp, 'secret-client-assets')
	projects_dir := os.join_path(ws, 'projects')
	os.mkdir_all(media_dir, mode: 0o755) or { panic(err) }
	os.mkdir_all(secret_dir, mode: 0o755) or { panic(err) }
	os.mkdir_all(projects_dir, mode: 0o755) or { panic(err) }
	os.mkdir_all(data_dir, mode: 0o755) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	os.write_file(os.join_path(media_dir, 'cut.kdenlive'), '<mlt/>') or { panic(err) }
	manifest := '{
  "spec": "agent-toolkit/project@1",
  "id": "hornero-flagship-trailer",
  "name": "Hornero Flagship Trailer",
  "kind": "creative",
  "status": "active",
  "public_visibility": "public",
  "public_brand": true,
  "social_enabled": true,
  "brand_id": "ulises",
  "repositories": [
    {
      "slug": "HorneroOS/site",
      "path": "${media_dir.replace('\\', '\\\\')}",
      "default_branch": "main",
      "role": "website"
    }
  ],
  "directories": [
    {
      "path": "${media_dir.replace('\\', '\\\\')}",
      "role": "creative_media",
      "read_only": false
    }
  ],
  "websites": ["https://horneroos.dev"],
  "knowledge_paths": ["knowledge/projects/hornero-flagship-trailer.md"],
  "social_accounts": [
    {
      "platform": "x",
      "account_ref": "@ulisesjcf",
      "mode": "draft-only"
    }
  ],
  "permission_scope": {
    "isolate_from_private_projects": true,
    "inherit_credentials_to_subagents": false,
    "allowed_effects": ["creative.edit", "creative.render", "social.draft"],
    "denied_patterns": ["nanlabs", "skypiea", ".audit-private", "secret-client"]
  }
}'
	os.write_file(os.join_path(projects_dir, 'hornero-flagship-trailer.json'), manifest) or {
		panic(err)
	}

	unlisted_manifest := '{
  "spec": "agent-toolkit/project@1",
  "id": "hornero-unlisted",
  "name": "Hornero Unlisted",
  "kind": "research",
  "public_visibility": "unlisted",
  "social_enabled": true,
  "directories": [{"path": "${media_dir.replace('\\', '\\\\')}", "role": "notes"}]
}'
	os.write_file(os.join_path(projects_dir, 'hornero-unlisted.json'), unlisted_manifest) or {
		panic(err)
	}

	mut store := open_store(os.join_path(data_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	projects := store.reconcile_workspace_projects(ws) or {
		assert false, err.msg()
		panic(err)
	}
	mut found := UniversalProject{}
	mut found_unlisted := UniversalProject{}
	for p in projects {
		if p.id == 'hornero-flagship-trailer' {
			found = p
		} else if p.id == 'hornero-unlisted' {
			found_unlisted = p
		}
	}
	assert found.id == 'hornero-flagship-trailer'
	assert found.kind == 'creative'
	assert found.repositories.len == 1
	assert found.repositories[0].owner == 'HorneroOS'
	assert found.repositories[0].name == 'site'
	assert found.directories.len == 1
	assert found.directories[0] == os.real_path(media_dir)
	assert found.social_accounts == ['x:@ulisesjcf']
	assert 'creative.edit' in found.permission_scope
	assert 'secret-client' in found.denied_patterns
	assert found_unlisted.id == 'hornero-unlisted'
	assert found_unlisted.public_visibility == 'unlisted'
	assert found_unlisted.social_enabled == false

	allowed_file := store.verify_project_path_access('hornero-flagship-trailer', os.join_path(media_dir,
		'cut.kdenlive'), true) or {
		assert false, err.msg()
		panic(err)
	}
	assert allowed_file == os.real_path(os.join_path(media_dir, 'cut.kdenlive'))
	if _ := store.verify_project_path_access('hornero-flagship-trailer', secret_dir, true) {
		assert false, 'project denied_patterns must reject secret-client path'
	}
}

fn test_reconcile_projects_yaml_boolean_and_visibility_compat() {
	tmp := os.join_path(os.temp_dir(), 'veasel_pyaml_${os.getpid()}_${time.now().unix_micro()}')
	ws := os.join_path(tmp, 'ws')
	data_dir := os.join_path(tmp, 'data')
	pub_dir := os.join_path(tmp, 'repos', 'hornero')
	priv_dir := os.join_path(tmp, 'repos', 'client-app')
	os.mkdir_all(ws, mode: 0o755) or { panic(err) }
	os.mkdir_all(data_dir, mode: 0o755) or { panic(err) }
	os.mkdir_all(pub_dir, mode: 0o755) or { panic(err) }
	os.mkdir_all(priv_dir, mode: 0o755) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	yaml_content := "projects:
  - name: hornero
    group: HorneroOS
    path: ${pub_dir}
    source: github.com/HorneroOS/hornero
    visibility: public
    public_brand: true
    social_enabled: true
    public_visibility: true
  - name: client-app
    path: ${priv_dir}
    visibility: private
    public_visibility: false
    social_enabled: false
"
	os.write_file(os.join_path(ws, 'projects.yaml'), yaml_content) or { panic(err) }

	mut store := open_store(os.join_path(data_dir, 'veasel.db')) or {
		assert false, err.msg()
		panic(err)
	}
	defer { store.close() or {} }

	projects := store.reconcile_workspace_projects(ws) or {
		assert false, err.msg()
		panic(err)
	}
	mut got_hornero := UniversalProject{}
	mut got_priv := UniversalProject{}
	for p in projects {
		if p.id == 'hornero' {
			got_hornero = p
		} else if p.id == 'client-app' {
			got_priv = p
		}
	}
	assert got_hornero.id == 'hornero'
	assert got_hornero.public_visibility == 'public'
	assert got_hornero.social_enabled == true
	assert got_priv.id == 'client-app'
	assert got_priv.public_visibility == 'private'
	assert got_priv.social_enabled == false
}

struct ProjectsGitHTTPServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut s ProjectsGitHTTPServer) init_server(server &veb.Server) {
	s.server_ready <- server
}

@['/v1/projects'; get]
pub fn (mut s ProjectsGitHTTPServer) list_projects(mut ctx Context) veb.Result {
	return s.app.list_projects_route(mut ctx)
}

@['/v1/projects/:id'; get]
pub fn (mut s ProjectsGitHTTPServer) get_project(mut ctx Context, id string) veb.Result {
	return s.app.get_project_route(mut ctx, id)
}

@['/v1/sessions'; post]
pub fn (mut s ProjectsGitHTTPServer) create_session_route(mut ctx Context) veb.Result {
	return s.app.create_session(mut ctx)
}

@['/v1/projects/:id/git/status'; get]
pub fn (mut s ProjectsGitHTTPServer) git_status(mut ctx Context, id string) veb.Result {
	return s.app.project_git_status_route(mut ctx, id)
}

@['/v1/projects/:id/git/diff'; get]
pub fn (mut s ProjectsGitHTTPServer) git_diff(mut ctx Context, id string) veb.Result {
	return s.app.project_git_diff_route(mut ctx, id)
}

@['/v1/sessions/:id/workspace/git/diff'; get]
pub fn (mut s ProjectsGitHTTPServer) session_git_diff(mut ctx Context, id string) veb.Result {
	return s.app.read_session_git_diff(mut ctx, id)
}

@['/v1/projects/:id/git/stage'; post]
pub fn (mut s ProjectsGitHTTPServer) git_stage(mut ctx Context, id string) veb.Result {
	return s.app.project_git_stage_route(mut ctx, id)
}

@['/v1/projects/:id/git/unstage'; post]
pub fn (mut s ProjectsGitHTTPServer) git_unstage(mut ctx Context, id string) veb.Result {
	return s.app.project_git_unstage_route(mut ctx, id)
}

@['/v1/projects/:id/git/log'; get]
pub fn (mut s ProjectsGitHTTPServer) git_log(mut ctx Context, id string) veb.Result {
	return s.app.project_git_log_route(mut ctx, id)
}

@['/v1/projects/:id/git/show'; get]
pub fn (mut s ProjectsGitHTTPServer) git_show(mut ctx Context, id string) veb.Result {
	return s.app.project_git_show_route(mut ctx, id)
}

@['/v1/projects/:id/git/stage-hunk'; post]
pub fn (mut s ProjectsGitHTTPServer) git_stage_hunk(mut ctx Context, id string) veb.Result {
	return s.app.project_git_stage_hunk_route(mut ctx, id)
}

@['/v1/projects/:id/git/commit'; post]
pub fn (mut s ProjectsGitHTTPServer) git_commit(mut ctx Context, id string) veb.Result {
	return s.app.project_git_commit_route(mut ctx, id)
}

fn run_projects_git_http_server(mut srv ProjectsGitHTTPServer) {
	veb.run_at[ProjectsGitHTTPServer, Context](mut srv,
		host:   '127.0.0.1'
		family: .ip
		port:   srv.port
	) or { panic(err) }
}

fn projects_http_test_auth_header() http.Header {
	api_auth_state().configure('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
		'', true)
	mut header := http.new_header()
	header.set(.authorization, 'Bearer bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
	header.set(.content_type, 'application/json')
	return header
}

fn test_multi_repo_project_git_resolution_and_http_routes() {
	root := projects_test_temp_dir('veasel-multirepo-git')
	defer { os.rmdir_all(root) or {} }

	repo1_dir := os.join_path(root, 'repos', 'core-api')
	repo2_dir := os.join_path(root, 'repos', 'web-dir-slug')
	init_projects_git_repo(repo1_dir)
	init_projects_git_repo(repo2_dir)

	// Prepare distinct working-tree modifications in both repositories.
	os.write_file(os.join_path(repo1_dir, 'README.md'), 'hello veasel\nrepo1 change\n') or {
		panic(err)
	}
	os.write_file(os.join_path(repo2_dir, 'README.md'), 'hello veasel\nrepo2 change\n') or {
		panic(err)
	}

	mut store := open_store(os.join_path(root, 'data', 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	// Repo 2 has an explicit name ('web-frontend') different from its directory basename ('web-dir-slug').
	_ := store.upsert_universal_project(UniversalProject{
		id:                'hornero-suite'
		name:              'Hornero Suite'
		kind:              'multidisciplinary'
		public_visibility: 'public'
		repositories:      [
			ProjectRepositorySpec{
				name: 'core-api'
				path: repo1_dir
			},
			ProjectRepositorySpec{
				name: 'web-frontend'
				path: repo2_dir
			},
		]
	}) or { panic(err) }

	// 1. Direct resolver tests: fallback to repositories[0], match by name, match by basename, reject unknown.
	resolved_default := store.resolve_project_repo_root_for_repo('', 'hornero-suite', '') or {
		panic(err)
	}
	assert resolved_default == os.real_path(repo1_dir)

	resolved_by_name := store.resolve_project_repo_root_for_repo('', 'hornero-suite', 'web-frontend') or {
		panic(err)
	}
	assert resolved_by_name == os.real_path(repo2_dir)

	resolved_by_basename := store.resolve_project_repo_root_for_repo('', 'hornero-suite',
		'web-dir-slug') or { panic(err) }
	assert resolved_by_basename == os.real_path(repo2_dir)

	if _ := store.resolve_project_repo_root_for_repo('', 'hornero-suite', 'missing') {
		assert false, 'unknown repo must return an error'
	}

	// 2. HTTP /v1/projects/:id/git/* route tests across repositories.
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }

	mut srv := &ProjectsGitHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	srv_thread := spawn run_projects_git_http_server(mut srv)
	server := <-srv.server_ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		srv_thread.wait()
	}

	base := 'http://127.0.0.1:${port}/v1/projects/hornero-suite/git'
	hdr := projects_http_test_auth_header()

	// Default (omitted ?repo=) targets repositories[0] (repo1).
	diff_default := http.fetch(url: '${base}/diff?path=README.md', header: hdr) or { panic(err) }
	assert diff_default.status_code == 200
	diff_default_body := json2.decode[ProjectGitDiffResponse](diff_default.body) or { panic(err) }
	assert diff_default_body.diff.contains('repo1 change')
	assert !diff_default_body.diff.contains('repo2 change')

	// Explicit ?repo=<name> and ?repo=<basename> target repositories[1] (repo2).
	for selector in ['web-frontend', 'web-dir-slug'] {
		st_res := http.fetch(url: '${base}/status?repo=${selector}', header: hdr) or { panic(err) }
		assert st_res.status_code == 200
		st_body := json2.decode[ProjectGitStatusResponse](st_res.body) or { panic(err) }
		assert st_body.unstaged.any(it.path == 'README.md')

		diff_res := http.fetch(url: '${base}/diff?repo=${selector}&path=README.md', header: hdr) or {
			panic(err)
		}
		assert diff_res.status_code == 200
		diff_body := json2.decode[ProjectGitDiffResponse](diff_res.body) or { panic(err) }
		assert diff_body.diff.contains('repo2 change')
		assert !diff_body.diff.contains('repo1 change')
	}

	// Unknown ?repo=missing returns 400 error.
	missing_get := http.fetch(url: '${base}/status?repo=missing', header: hdr) or { panic(err) }
	assert missing_get.status_code == 400
	missing_err := json2.decode[APIError](missing_get.body) or { panic(err) }
	assert missing_err.error.contains('missing')

	missing_post := http.fetch(
		url:    '${base}/stage?repo=missing'
		method: .post
		header: hdr
		data:   '{"paths":["README.md"]}'
	) or { panic(err) }
	assert missing_post.status_code == 400

	// POST stage + commit targeting the second repo leaves the first repo completely unstaged/uncommitted.
	stage_res := http.fetch(
		url:    '${base}/stage?repo=web-frontend'
		method: .post
		header: hdr
		data:   '{"paths":["README.md"]}'
	) or { panic(err) }
	assert stage_res.status_code == 200
	stage_body := json2.decode[ProjectGitStatusResponse](stage_res.body) or { panic(err) }
	assert stage_body.staged.any(it.path == 'README.md')
	assert stage_body.unstaged.len == 0

	// Repo 1 must still have README.md unstaged and nothing staged.
	repo1_st_res := http.fetch(url: '${base}/status', header: hdr) or { panic(err) }
	assert repo1_st_res.status_code == 200
	repo1_st := json2.decode[ProjectGitStatusResponse](repo1_st_res.body) or { panic(err) }
	assert repo1_st.staged.len == 0
	assert repo1_st.unstaged.any(it.path == 'README.md')

	// POST commit targeting repo 2 via JSON `repo` body field.
	commit_res := http.fetch(
		url:    '${base}/commit'
		method: .post
		header: hdr
		data:   '{"repo":"web-dir-slug","message":"feat: update second repo"}'
	) or { panic(err) }
	assert commit_res.status_code == 200
	commit_body := json2.decode[ProjectGitStatusResponse](commit_res.body) or { panic(err) }
	assert commit_body.staged.len == 0
	assert commit_body.unstaged.len == 0

	// Verify commit landed in repo 2 log & show, while repo 1 log still only has 'init'.
	log2_res := http.fetch(url: '${base}/log?repo=web-frontend', header: hdr) or { panic(err) }
	assert log2_res.status_code == 200
	log2 := json2.decode[ProjectGitLogResponse](log2_res.body) or { panic(err) }
	assert log2.commits.len == 2
	assert log2.commits[0].subject == 'feat: update second repo'

	show2_res := http.fetch(
		url:    '${base}/show?repo=web-frontend&hash=${log2.commits[0].hash}'
		header: hdr
	) or { panic(err) }
	assert show2_res.status_code == 200
	show2 := json2.decode[ProjectGitShowResponse](show2_res.body) or { panic(err) }
	assert show2.diff.contains('repo2 change')

	log1_res := http.fetch(url: '${base}/log', header: hdr) or { panic(err) }
	assert log1_res.status_code == 200
	log1 := json2.decode[ProjectGitLogResponse](log1_res.body) or { panic(err) }
	assert log1.commits.len == 1
	assert log1.commits[0].subject == 'init'

	// Gate 2: Test ?scope=merge-base on both project git diff and session workspace git diff.
	for git_args in [
		['checkout', '-B', 'main'],
		['checkout', '-b', 'feat-branch'],
	] {
		run_workspace_git_command_output(repo1_dir, git_args, 4096) or { panic(err) }
	}
	os.write_file(os.join_path(repo1_dir, 'README.md'), 'repo1\nbranch commit line\n') or {
		panic(err)
	}
	for git_args in [
		['add', 'README.md'],
		['-c', 'commit.gpgsign=false', 'commit', '--no-gpg-sign', '-m', 'feat commit'],
	] {
		run_workspace_git_command_output(repo1_dir, git_args, 4096) or { panic(err) }
	}
	os.write_file(os.join_path(repo1_dir, 'README.md'), 'repo1\nbranch commit line\nworking edit line\n') or {
		panic(err)
	}

	mb_proj_res := http.fetch(
		url:    '${base}/diff?path=README.md&scope=merge-base'
		header: hdr
	) or { panic(err) }
	assert mb_proj_res.status_code == 200
	mb_proj := json2.decode[ProjectGitDiffResponse](mb_proj_res.body) or { panic(err) }
	assert mb_proj.scope == 'merge-base'
	assert mb_proj.merge_base.len >= 7
	assert mb_proj.diff.contains('branch commit line')
	assert mb_proj.diff.contains('working edit line')

	sess := store.create_session(SessionInput{
		title:     'merge-base diff session'
		directory: repo1_dir
	}) or { panic(err) }
	mb_sess_res := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/sessions/${sess.id}/workspace/git/diff?path=README.md&scope=merge-base'
		header: hdr
	) or { panic(err) }
	assert mb_sess_res.status_code == 200
	mb_sess := json2.decode[WorkspaceGitDiff](mb_sess_res.body) or { panic(err) }
	assert mb_sess.scope == 'merge-base'
	assert mb_sess.merge_base == mb_proj.merge_base
	assert mb_sess.diff.contains('branch commit line')
	assert mb_sess.diff.contains('working edit line')
}

fn test_format_universal_project_context_multirepo_and_single_repo() {
	single := UniversalProject{
		id:           'single-app'
		name:         'Single App'
		kind:         'engineering'
		repositories: [
			ProjectRepositorySpec{
				name: 'single-app'
				path: '/tmp/single-app'
			},
		]
	}
	assert format_universal_project_context(single, '/tmp/single-app') == ''

	multi := UniversalProject{
		id:              'platform-suite'
		name:            'Platform Suite'
		kind:            'engineering'
		repositories:    [
			ProjectRepositorySpec{
				name:           'platform-api'
				path:           '/tmp/suite/api'
				default_branch: 'main'
			},
			ProjectRepositorySpec{
				name:           'platform-web'
				path:           '/tmp/suite/web'
				default_branch: 'main'
			},
			ProjectRepositorySpec{
				name: 'blocked-secret-repo'
				path: '/tmp/suite/secret-vault'
			},
		]
		directories:     ['/tmp/suite/docs']
		knowledge_paths: ['/tmp/suite/knowledge/arch.md']
		denied_patterns: ['secret-vault']
	}
	ctx := format_universal_project_context(multi, '/tmp/suite/api')
	assert ctx.contains('<veasel_project_context>')
	assert ctx.contains('Project: Platform Suite (id: platform-suite) [engineering]')
	assert ctx.contains('platform-api: /tmp/suite/api (branch: main, active cwd)')
	assert ctx.contains('platform-web: /tmp/suite/web (branch: main)')
	assert !ctx.contains('secret-vault')
	assert ctx.contains('/tmp/suite/docs')
	assert ctx.contains('/tmp/suite/knowledge/arch.md')
	assert ctx.contains('</veasel_project_context>')

	// 25-repo project fits cleanly inside 16384 budget without truncation.
	mut many_repos := []ProjectRepositorySpec{}
	for idx in 0 .. 25 {
		many_repos << ProjectRepositorySpec{
			name:           'repo-${idx:02d}'
			path:           '/tmp/large-suite/packages/repo-${idx:02d}'
			default_branch: 'main'
		}
	}
	large_proj := UniversalProject{
		id:           'large-suite'
		name:         'Large Suite'
		kind:         'engineering'
		repositories: many_repos
	}
	large_ctx := format_universal_project_context(large_proj, '/tmp/large-suite')
	assert large_ctx.contains('repo-24: /tmp/large-suite/packages/repo-24 (branch: main)')
	assert !large_ctx.contains('\n...\n</veasel_project_context>')

	// Mentioning <veasel_project_context> in user text must NOT suppress real block injection.
	mut msgs := [
		ChatMessage{
			role:    'system'
			content: 'Base system instructions'
		},
		ChatMessage{
			role:    'user'
			content: 'Confirm whether you received a <veasel_project_context> block.'
		},
	]
	assert !has_veasel_project_context_block(msgs[1].content)
	inject_universal_project_context_into_messages(mut msgs, ctx)
	assert has_veasel_project_context_block(msgs[0].content)
	assert msgs[0].content.contains('Platform Suite')
}

fn test_session_git_directory_override_multirepo_project_boundary() {
	tmp := os.join_path(os.temp_dir(), 'veasel_multirepo_git_dir_${os.getpid()}_${time.now().unix_micro()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer {
		os.rmdir_all(tmp) or {}
	}
	repo_a := os.join_path(tmp, 'repo-a')
	repo_b := os.join_path(tmp, 'repo-b')
	outside := os.join_path(tmp, 'outside')
	os.mkdir_all(repo_a) or { panic(err) }
	os.mkdir_all(repo_b) or { panic(err) }
	os.mkdir_all(outside) or { panic(err) }

	mut store := open_store(os.join_path(tmp, 'store.db')) or { panic(err) }
	defer {
		store.close() or {}
	}
	_ = store.upsert_universal_project(UniversalProject{
		id:           'multi-suite'
		name:         'Multi Suite'
		kind:         'engineering'
		workspace:    tmp
		target:       repo_a
		repositories: [
			ProjectRepositorySpec{
				name: 'repo-a'
				path: repo_a
			},
			ProjectRepositorySpec{
				name: 'repo-b'
				path: repo_b
			},
		]
	}) or { panic(err) }

	sess := store.create_session(SessionInput{
		title:     'Multi-repo session'
		directory: repo_a
	}) or { panic(err) }

	// Empty override returns session.directory.
	default_dir := resolve_session_git_directory_in_store(store, sess, '') or { panic(err) }
	assert os.real_path(default_dir) == os.real_path(repo_a)

	// Sibling repository in the same Universal Project is allowed.
	sibling_dir := resolve_session_git_directory_in_store(store, sess, repo_b) or { panic(err) }
	assert os.real_path(sibling_dir) == os.real_path(repo_b)

	// Context injection resolves the multi-repo project from session.directory.
	ctx := resolve_session_project_context_in_store(store, sess.directory)
	assert ctx.contains('Multi Suite')
	assert ctx.contains('repo-a')
	assert ctx.contains('repo-b')

	// Directory outside the project boundary is denied.
	if _ := resolve_session_git_directory_in_store(store, sess, outside) {
		assert false, 'expected outside directory to be rejected'
	}
}

fn test_universal_project_context_helpers_and_person_session_fallback() {
	tmp := os.join_path(os.temp_dir(), 'veasel-proj-ctx-helpers-${time.now().unix_nano()}')
	os.mkdir_all(tmp) or { panic(err) }
	defer {
		os.rmdir_all(tmp) or {}
	}
	repo_a := os.join_path(tmp, 'repo-a')
	repo_b := os.join_path(tmp, 'repo-b')
	ws_root := os.join_path(tmp, 'ws-root')
	os.mkdir_all(repo_a) or { panic(err) }
	os.mkdir_all(repo_b) or { panic(err) }
	os.mkdir_all(ws_root) or { panic(err) }

	mut store := open_store(os.join_path(tmp, 'store.db')) or { panic(err) }
	defer {
		store.close() or {}
	}
	_ = store.upsert_universal_project(UniversalProject{
		id:           'suite-x'
		name:         'Suite X'
		kind:         'engineering'
		workspace:    ws_root
		target:       repo_a
		repositories: [
			ProjectRepositorySpec{
				name: 'repo-a'
				path: repo_a
			},
			ProjectRepositorySpec{
				name: 'repo-b'
				path: repo_b
			},
		]
	}) or { panic(err) }

	// Direct project_id lookup works regardless of active_dir.
	by_id := resolve_project_context_by_id_in_store(store, 'suite-x', ws_root)
	assert by_id.contains('<veasel_project_context>')
	assert by_id.contains('repo-a')
	assert by_id.contains('repo-b')

	// Person session running in ws_root (not directly inside repo_a) still resolves
	// the bound Universal Project via person_sessions.project_id fallback.
	sess := store.create_session(SessionInput{
		title:     'Person session in workspace root'
		directory: ws_root
	}) or { panic(err) }
	assert resolve_session_project_context_in_store(store, sess.directory) == ''
	_ = store.insert_person_session(PersonSession{
		id:         'ps-1'
		workspace:  ws_root
		person_id:  'lead-eng'
		person:     'Lead'
		role:       'engineer'
		project_id: 'suite-x'
		cwd:        ws_root
		provider:   'openai'
		model:      'gpt-5'
		session_id: sess.id
		status:     'running'
		started_at: time.utc().format_rfc3339()
		exit_code:  -1
	}) or { panic(err) }

	resolved := resolve_session_project_context_for_session_in_store(store, sess)
	assert resolved.contains('<veasel_project_context>')
	assert resolved.contains('Suite X')
	assert resolved.contains('repo-b')

	// Helper idempotency and message injection.
	once := append_universal_project_context('Base system prompt', resolved)
	assert once.contains('<veasel_project_context>')
	twice := append_universal_project_context(once, resolved)
	assert twice == once

	mut msgs := [
		ChatMessage{
			role:    'system'
			content: 'Base system prompt'
		},
		ChatMessage{
			role:    'user'
			content: 'Check both repos'
		},
	]
	inject_universal_project_context_into_messages(mut msgs, resolved)
	assert msgs[0].content.contains('<veasel_project_context>')
	// Second injection is a no-op.
	before := msgs[0].content
	inject_universal_project_context_into_messages(mut msgs, resolved)
	assert msgs[0].content == before
	// Fresh installed-CLI transcript prompt includes system message project context.
	cli_prompt := cli_transcript_prompt(msgs)
	assert cli_prompt.contains('<veasel_project_context>')
	assert cli_prompt.contains('repo-b')
}

fn test_project_workspace_root_materialization_and_safety() {
	tmp := projects_test_temp_dir('veasel-wsroot-unit')
	defer { os.rmdir_all(tmp) or {} }

	data_dir := os.join_path(tmp, 'data')
	os.mkdir_all(data_dir, mode: 0o700) or { panic(err) }

	// Fail-closed slug validation rejects traversal and invalid slugs.
	for bad_slug in ['', '.', '..', '../escape', 'a/b', '.hidden', 'bad slug', 'a\\b'] {
		if _ := project_workspace_root_path(data_dir, bad_slug) {
			assert false, 'expected bad slug "${bad_slug}" to fail'
		}
	}
	valid_path := project_workspace_root_path(data_dir, 'Vulpi-Suite_1.0') or { panic(err) }
	assert valid_path == os.join_path(data_dir, 'workspaces', 'vulpi-suite_1.0')

	// Single-repo project keeps project.target directly with zero workspace dir created.
	single_repo := os.join_path(tmp, 'org-a', 'solo')
	init_projects_git_repo(single_repo)
	solo_proj := UniversalProject{
		id:           'solo-proj'
		name:         'Solo'
		kind:         'engineering'
		target:       single_repo
		repositories: [
			ProjectRepositorySpec{
				name: 'solo'
				path: single_repo
			},
		]
	}
	solo_root := ensure_project_workspace_root(data_dir, solo_proj) or { panic(err) }
	assert solo_root == single_repo
	assert !os.exists(os.join_path(data_dir, 'workspaces', 'solo-proj'))

	// Multi-repo project with name collision disambiguation and missing path skipping.
	repo_a := os.join_path(tmp, 'org-a', 'app')
	repo_b := os.join_path(tmp, 'org-b', 'app')
	repo_c := os.join_path(tmp, 'org-a', 'docs')
	missing_repo := os.join_path(tmp, 'org-a', 'does-not-exist')
	init_projects_git_repo(repo_a)
	init_projects_git_repo(repo_b)
	init_projects_git_repo(repo_c)

	multi_proj := UniversalProject{
		id:           'multi-suite'
		name:         'Multi Suite'
		kind:         'engineering'
		target:       repo_a
		repositories: [
			ProjectRepositorySpec{
				name:  'app'
				owner: 'org-a'
				path:  repo_a
			},
			ProjectRepositorySpec{
				name:  'app'
				owner: 'org-b'
				path:  repo_b
			},
			ProjectRepositorySpec{
				name:  'docs'
				owner: 'org-a'
				path:  repo_c
			},
			ProjectRepositorySpec{
				name:  'missing'
				owner: 'org-a'
				path:  missing_repo
			},
		]
	}
	ws_root := ensure_project_workspace_root(data_dir, multi_proj) or { panic(err) }
	assert os.is_dir(ws_root)
	assert os.is_link(os.join_path(ws_root, 'org-a-app'))
	assert os.real_path(os.join_path(ws_root, 'org-a-app')) == os.real_path(repo_a)
	assert os.is_link(os.join_path(ws_root, 'org-b-app'))
	assert os.real_path(os.join_path(ws_root, 'org-b-app')) == os.real_path(repo_b)
	assert os.is_link(os.join_path(ws_root, 'docs'))
	assert os.real_path(os.join_path(ws_root, 'docs')) == os.real_path(repo_c)
	assert !os.exists(os.join_path(ws_root, 'missing'))

	// Non-symlink real file/directory inside ws_root is NEVER overwritten or removed.
	real_note := os.join_path(ws_root, 'NOTES.md')
	os.write_file(real_note, 'keep me\n') or { panic(err) }
	real_dir := os.join_path(ws_root, 'custom-dir')
	os.mkdir_all(real_dir, mode: 0o755) or { panic(err) }

	// Removing repo_c cleans up its stale symlink while keeping remaining repos and real files.
	updated_proj := UniversalProject{
		...multi_proj
		repositories: [
			ProjectRepositorySpec{
				name:  'app'
				owner: 'org-a'
				path:  repo_a
			},
			ProjectRepositorySpec{
				name:  'app'
				owner: 'org-b'
				path:  repo_b
			},
		]
	}
	ws_root_2 := ensure_project_workspace_root(data_dir, updated_proj) or { panic(err) }
	assert ws_root_2 == ws_root
	assert !os.exists(os.join_path(ws_root, 'docs')) && !os.is_link(os.join_path(ws_root, 'docs'))
	assert os.is_link(os.join_path(ws_root, 'org-a-app'))
	assert os.is_link(os.join_path(ws_root, 'org-b-app'))
	assert (os.read_file(real_note) or { '' }) == 'keep me\n'
	assert os.is_dir(real_dir) && !os.is_link(real_dir)
}

fn test_project_workspace_root_resolution_git_and_session_api() {
	tmp := projects_test_temp_dir('veasel-wsroot-api')
	defer { os.rmdir_all(tmp) or {} }

	data_dir := os.join_path(tmp, 'data')
	os.mkdir_all(data_dir, mode: 0o700) or { panic(err) }

	repo_a := os.join_path(tmp, 'repos', 'veasel-labs', 'veasel')
	repo_b := os.join_path(tmp, 'repos', 'veasel-labs', 'website')
	repo_denied := os.join_path(tmp, 'repos', 'veasel-labs', 'secrets-vault')
	outside := os.join_path(tmp, 'outside')
	init_projects_git_repo(repo_a)
	init_projects_git_repo(repo_b)
	init_projects_git_repo(repo_denied)
	os.mkdir_all(outside, mode: 0o755) or { panic(err) }

	mut store := open_store(os.join_path(data_dir, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	saved := store.upsert_universal_project(UniversalProject{
		id:              'veasel-suite'
		name:            'Veasel Suite'
		kind:            'engineering'
		target:          repo_a
		denied_patterns: ['secrets-vault']
		repositories:    [
			ProjectRepositorySpec{
				name:  'veasel'
				owner: 'veasel-labs'
				path:  repo_a
			},
			ProjectRepositorySpec{
				name:  'website'
				owner: 'veasel-labs'
				path:  repo_b
			},
			ProjectRepositorySpec{
				name:  'secrets-vault'
				owner: 'veasel-labs'
				path:  repo_denied
			},
		]
	}) or { panic(err) }
	assert saved.workspace_root.len > 0
	assert os.is_dir(saved.workspace_root)
	assert os.is_link(os.join_path(saved.workspace_root, 'veasel'))
	assert os.is_link(os.join_path(saved.workspace_root, 'website'))
	// Denied repository is never symlinked into workspace_root.
	assert !os.is_link(os.join_path(saved.workspace_root, 'secrets-vault'))

	// Directory scope resolves workspace_root back to the UniversalProject.
	scope := resolve_directory_scope(store, saved.workspace_root)
	assert scope.matched
	assert scope.project_id == 'veasel-suite'

	// verify_project_path_access allows workspace_root and sibling repos, denies denied_patterns and outside.
	ws_ok := store.verify_project_path_access('veasel-suite', saved.workspace_root, false) or {
		panic(err)
	}
	assert os.real_path(ws_ok) == os.real_path(saved.workspace_root)
	sib_ok := store.verify_project_path_access('veasel-suite', repo_b, false) or { panic(err) }
	assert os.real_path(sib_ok) == os.real_path(repo_b)
	if _ := store.verify_project_path_access('veasel-suite', repo_denied, false) {
		assert false, 'expected denied_patterns repo to be rejected'
	}
	if _ := store.verify_project_path_access('veasel-suite', outside, false) {
		assert false, 'expected outside path to be rejected'
	}

	// Session running in workspace_root resolves project context and git directory cleanly.
	sess := store.create_session(SessionInput{
		title:     'Workspace root session'
		directory: saved.workspace_root
	}) or { panic(err) }
	ctx_block := resolve_session_project_context_for_session_in_store(store, sess)
	assert ctx_block.contains('Veasel Suite')
	assert ctx_block.contains('veasel')
	assert ctx_block.contains('website')
	assert !ctx_block.contains('secrets-vault')

	// Default git dir (empty override) resolves to first repo (repo_a) since workspace_root is not a git repo.
	default_git := resolve_session_git_directory_in_store(store, sess, '') or { panic(err) }
	assert os.real_path(default_git) == os.real_path(repo_a)
	// Explicit sibling override resolves to repo_b.
	explicit_git := resolve_session_git_directory_in_store(store, sess, repo_b) or { panic(err) }
	assert os.real_path(explicit_git) == os.real_path(repo_b)
	// Denied pattern and outside paths are rejected.
	if _ := resolve_session_git_directory_in_store(store, sess, repo_denied) {
		assert false, 'expected denied repo override to fail'
	}
	if _ := resolve_session_git_directory_in_store(store, sess, outside) {
		assert false, 'expected outside override to fail'
	}

	// Also test HTTP routes: GET /v1/projects/:id exposes workspace_root, and POST /v1/sessions with project_id defaults to workspace_root.
	plugin_dir := os.join_path(tmp, 'plugins')
	os.mkdir_all(plugin_dir, mode: 0o755) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }
	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or {}
	mut srv := &ProjectsGitHTTPServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	srv_thread := spawn run_projects_git_http_server(mut srv)
	server := <-srv.server_ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		srv_thread.wait()
	}

	base := 'http://127.0.0.1:${port}'
	hdr := projects_http_test_auth_header()
	get_resp := http.fetch(url: '${base}/v1/projects/veasel-suite', header: hdr) or { panic(err) }
	assert get_resp.status_code == 200
	proj_resp := json2.decode[ProjectResponse](get_resp.body) or { panic(err) }
	assert proj_resp.ok
	assert os.real_path(proj_resp.project.workspace_root) == os.real_path(saved.workspace_root)

	mut post_hdr := projects_http_test_auth_header()
	post_hdr.add(.content_type, 'application/json')
	create_resp := http.fetch(
		url:    '${base}/v1/sessions'
		method: .post
		header: post_hdr
		data:   '{"title":"Multi-repo API session","project_id":"veasel-suite"}'
	) or { panic(err) }
	assert create_resp.status_code == 201
	created_sess := json2.decode[Session](create_resp.body) or { panic(err) }
	assert os.real_path(created_sess.directory) == os.real_path(saved.workspace_root)
}
