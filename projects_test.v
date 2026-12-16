module main

import os
import uuid
import time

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
