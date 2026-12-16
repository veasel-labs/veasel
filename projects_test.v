module main

import os
import uuid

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
