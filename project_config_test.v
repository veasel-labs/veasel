module main

import json2
import net
import net.http
import os
import time
import uuid
import veb

struct ProjectConfigHTTPTestServer {
	app          &App
	port         int
	server_ready chan &veb.Server
}

pub fn (mut app ProjectConfigHTTPTestServer) init_server(server &veb.Server) {
	app.server_ready <- server
}

@['/v1/projects/config'; get]
pub fn (mut app ProjectConfigHTTPTestServer) get_config(mut ctx Context) veb.Result {
	return app.app.get_project_config_route(mut ctx)
}

@['/v1/projects/config/trust'; post]
pub fn (mut app ProjectConfigHTTPTestServer) trust_config(mut ctx Context) veb.Result {
	return app.app.trust_project_config_route(mut ctx)
}

fn run_project_config_http_test_server(mut app ProjectConfigHTTPTestServer) {
	veb.run_at[ProjectConfigHTTPTestServer, Context](mut app,
		host:   '127.0.0.1'
		family: .ip
		port:   app.port
	) or { panic(err) }
}

fn project_config_test_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or { panic(err) }
	return dir
}

fn test_project_config_schema_parser_and_validation() {
	raw := '{
		"version": 1,
		"copy_files": [".env*", "config/local.json"],
		"run_on_worktree_create": ["echo setup"],
		"run_on_settle": ["echo cleanup"],
		"verify": ["v test ."],
		"dev_preview_url": "http://127.0.0.1:5173",
		"dev_server": {
			"command": "pnpm dev",
			"preview_url": "http://127.0.0.1:5173",
			"auto_open_preview": true,
			"stop_on_settle": true
		},
		"multi_repo_roots": ["../sibling-api", {"path": "packages/web"}],
		"submodules": "top-level",
		"sparse_checkout_file": ".veasel/sparse-patterns",
		"ignore_repos": ["legacy-mono"]
	}'
	cfg := parse_project_config_json(raw) or { panic(err) }
	assert cfg.version == 1
	assert cfg.copy_files == ['.env*', 'config/local.json']
	assert cfg.run_on_worktree_create == ['echo setup']
	assert cfg.run_on_settle == ['echo cleanup']
	assert cfg.verify == ['v test .']
	assert cfg.dev_preview_url == 'http://127.0.0.1:5173'
	assert cfg.dev_server.command == 'pnpm dev'
	assert cfg.dev_server.auto_open_preview
	assert cfg.dev_server.stop_on_settle
	assert cfg.multi_repo_roots == ['../sibling-api', 'packages/web']
	assert cfg.submodules == 'top-level'
	assert cfg.sparse_checkout_file == '.veasel/sparse-patterns'
	assert cfg.ignore_repos == ['legacy-mono']

	// Also accept Issue #953 aliases (on_worktree_create / on_worktree_settle)
	alias_cfg := parse_project_config_json('{"on_worktree_create":"pnpm install","on_worktree_settle":"rm -rf .tmp"}') or {
		panic(err)
	}
	assert alias_cfg.run_on_worktree_create == ['pnpm install']
	assert alias_cfg.run_on_settle == ['rm -rf .tmp']
}

fn test_project_config_rejects_traversal_absolute_git_and_bad_schemes() {
	bad_payloads := [
		'{"copy_files": ["../secret.env"]}',
		'{"copy_files": ["a/../../secret.env"]}',
		'{"copy_files": ["/etc/passwd"]}',
		'{"copy_files": [".git/hooks/pre-commit"]}',
		'{"copy_files": ["**/secret"]}',
		'{"copy_files": ["a/*/b"]}',
		'{"dev_preview_url": "javascript:alert(1)"}',
		'{"submodules": "everything"}',
		'{"version": 99}',
		'{"sparse_checkout_file": "../escape"}',
	]
	for payload in bad_payloads {
		if _ := parse_project_config_json(payload) {
			assert false, 'expected parser to reject payload: ${payload}'
		}
	}
}

fn test_project_config_copy_files_copies_env_and_rejects_symlinks() {
	base := project_config_test_dir('veasel-projcfg-copy')
	defer { os.rmdir_all(base) or {} }
	src := os.join_path(base, 'repo')
	dst := os.join_path(base, 'wt')
	outside := os.join_path(base, 'outside-secret.txt')
	os.mkdir_all(os.join_path(src, '.veasel')) or { panic(err) }
	os.mkdir_all(os.join_path(src, 'config')) or { panic(err) }
	os.mkdir_all(dst) or { panic(err) }
	os.write_file(outside, 'TOP_SECRET_OUTSIDE\n') or { panic(err) }

	os.write_file(os.join_path(src, '.veasel', 'project.json'), '{"copy_files":[".env*","config/local.json","escape.env"]}') or {
		panic(err)
	}
	os.write_file(os.join_path(src, '.env.local'), 'PORT=4200\n') or { panic(err) }
	os.write_file(os.join_path(src, 'config', 'local.json'), '{"debug":true}\n') or { panic(err) }
	$if !windows {
		os.symlink(outside, os.join_path(src, 'escape.env')) or { panic(err) }
	}

	copied, skipped := apply_project_config_copy_files(src, dst) or { panic(err) }
	assert '.env.local' in copied
	assert 'config/local.json' in copied
	assert (os.read_file(os.join_path(dst, '.env.local')) or { '' }).contains('PORT=4200')
	assert (os.read_file(os.join_path(dst, 'config', 'local.json')) or { '' }).contains('"debug":true')
	$if !windows {
		assert 'escape.env' !in copied
		assert 'escape.env' in skipped
		assert !os.exists(os.join_path(dst, 'escape.env'))
	}
}

fn test_project_config_fail_closed_trust_gate_and_hash_invalidation() {
	base := project_config_test_dir('veasel-projcfg-trust')
	defer { os.rmdir_all(base) or {} }
	repo := os.join_path(base, 'repo')
	wt := os.join_path(base, 'wt')
	os.mkdir_all(os.join_path(repo, '.veasel')) or { panic(err) }
	os.mkdir_all(wt) or { panic(err) }

	mut store := open_store(os.join_path(base, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	cfg_path := os.join_path(repo, '.veasel', 'project.json')
	os.write_file(cfg_path, '{
		"copy_files": [".env.local"],
		"run_on_worktree_create": ["echo created > create_marker.txt"],
		"run_on_settle": ["echo settled > settle_marker.txt"]
	}') or { panic(err) }
	os.write_file(os.join_path(repo, '.env.local'), 'OK=1\n') or { panic(err) }

	// 1. Fail-closed by default: copy_files works, but hooks MUST NOT execute.
	res_untrusted := apply_project_config_on_worktree_create(mut store, repo, wt) or { panic(err) }
	assert res_untrusted.config_loaded
	assert '.env.local' in res_untrusted.copied_files
	assert !res_untrusted.hooks_trusted
	assert res_untrusted.blocked_untrusted
	assert res_untrusted.hooks_executed.len == 0
	assert !os.exists(os.join_path(wt, 'create_marker.txt'))

	if _ := execute_project_config_hooks(mut store, repo, wt, 'worktree_create') {
		assert false, 'untrusted hooks must fail closed'
	}
	assert !os.exists(os.join_path(wt, 'create_marker.txt'))

	// 2. Explicitly trust exact SHA-256 -> hooks now execute!
	loaded := load_project_config(repo) or { panic(err) }
	assert loaded.exists && loaded.has_hooks
	_ = store.trust_project_config(repo, loaded.sha256, 'ulises') or { panic(err) }
	assert store.is_project_config_trusted(repo, loaded.sha256) or { false }

	exec_create := execute_project_config_hooks(mut store, repo, wt, 'worktree_create') or {
		panic(err)
	}
	assert exec_create.trusted
	assert exec_create.hooks_executed.len == 1
	assert os.exists(os.join_path(wt, 'create_marker.txt'))

	exec_settle := execute_project_config_hooks(mut store, repo, wt, 'settle') or { panic(err) }
	assert exec_settle.trusted
	assert exec_settle.hooks_executed.len == 1
	assert os.exists(os.join_path(wt, 'settle_marker.txt'))

	// 3. Mutate .veasel/project.json -> SHA-256 changes -> automatically untrusted (fail-closed)!
	os.write_file(cfg_path, '{
		"copy_files": [".env.local"],
		"run_on_worktree_create": ["echo tampered > tampered_marker.txt"]
	}') or { panic(err) }
	loaded2 := load_project_config(repo) or { panic(err) }
	assert loaded2.sha256 != loaded.sha256
	assert !(store.is_project_config_trusted(repo, loaded2.sha256) or { true })
	if _ := execute_project_config_hooks(mut store, repo, wt, 'worktree_create') {
		assert false, 'mutated .veasel/project.json must fail closed until re-trusted'
	}
	assert !os.exists(os.join_path(wt, 'tampered_marker.txt'))
}

fn test_project_config_http_routes_get_and_trust() {
	base := project_config_test_dir('veasel-projcfg-http')
	defer { os.rmdir_all(base) or {} }
	repo := os.join_path(base, 'repo')
	os.mkdir_all(os.join_path(repo, '.veasel')) or { panic(err) }
	os.write_file(os.join_path(repo, '.veasel', 'project.json'), '{
		"copy_files": [".env*"],
		"run_on_worktree_create": ["echo hi"],
		"dev_preview_url": "http://127.0.0.1:4321",
		"multi_repo_roots": ["../docs"]
	}') or { panic(err) }

	mut store := open_store(os.join_path(base, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(base, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	mut listener := net.listen_tcp(.ip, '127.0.0.1:0') or { panic(err) }
	port := listener.addr() or { panic(err) }.port() or { panic(err) }
	listener.close() or { panic(err) }

	mut server_app := &ProjectConfigHTTPTestServer{
		app:          app
		port:         port
		server_ready: chan &veb.Server{cap: 1}
	}
	server_thread := spawn run_project_config_http_test_server(mut server_app)
	server := <-server_app.server_ready
	server.wait_till_running() or { panic(err) }
	defer {
		server.shutdown(timeout: 5 * time.second) or {}
		server_thread.wait()
	}

	// 1. GET /v1/projects/config?path=...
	auth_header := project_config_test_auth_header()
	get_resp := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/projects/config?path=${repo}'
		header: auth_header
	) or { panic(err) }
	assert get_resp.status_code == 200
	cfg_resp := json2.decode[ProjectConfigResponse](get_resp.body) or { panic(err) }
	assert cfg_resp.ok
	assert cfg_resp.exists
	assert !cfg_resp.trusted
	assert cfg_resp.has_hooks
	assert cfg_resp.sha256.len == 64
	assert cfg_resp.config.dev_preview_url == 'http://127.0.0.1:4321'
	assert cfg_resp.config.multi_repo_roots == ['../docs']

	// 2. POST /v1/projects/config/trust with wrong SHA-256 -> 409 Conflict
	bad_trust := http.fetch(
		method: .post
		url:    'http://127.0.0.1:${port}/v1/projects/config/trust'
		header: auth_header
		data:   json2.encode(ProjectConfigTrustInput{
			path:   repo
			sha256: '0'.repeat(64)
		})
	) or { panic(err) }
	assert bad_trust.status_code == 409

	// 3. POST /v1/projects/config/trust with exact SHA-256 -> 200 trusted
	ok_trust := http.fetch(
		method: .post
		url:    'http://127.0.0.1:${port}/v1/projects/config/trust'
		header: auth_header
		data:   json2.encode(ProjectConfigTrustInput{
			path:       repo
			sha256:     cfg_resp.sha256
			trusted_by: 'test-user'
		})
	) or { panic(err) }
	assert ok_trust.status_code == 200
	trust_resp := json2.decode[ProjectConfigTrustResponse](ok_trust.body) or { panic(err) }
	assert trust_resp.ok
	assert trust_resp.trusted
	assert trust_resp.config_sha256 == cfg_resp.sha256

	// 4. Subsequent GET reports trusted: true
	get_resp2 := http.fetch(
		url:    'http://127.0.0.1:${port}/v1/projects/config?path=${repo}'
		header: auth_header
	) or { panic(err) }
	assert get_resp2.status_code == 200
	cfg_resp2 := json2.decode[ProjectConfigResponse](get_resp2.body) or { panic(err) }
	assert cfg_resp2.trusted

	// 5. Revoke trust
	rev_resp := http.fetch(
		method: .post
		url:    'http://127.0.0.1:${port}/v1/projects/config/trust'
		header: auth_header
		data:   json2.encode(ProjectConfigTrustInput{
			path:   repo
			revoke: true
		})
	) or { panic(err) }
	assert rev_resp.status_code == 200
	rev_body := json2.decode[ProjectConfigTrustResponse](rev_resp.body) or { panic(err) }
	assert rev_body.ok && !rev_body.trusted
}

fn project_config_test_auth_header() http.Header {
	api_auth_state().configure('bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb',
		'', true)
	mut header := http.new_header()
	header.set(.authorization, 'Bearer bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb')
	return header
}

fn test_veasel_json_hooks_require_trust_and_symlink_safe_worktree_teardown() {
	base := project_config_test_dir('veasel-json-wt-safety')
	defer { os.rmdir_all(base) or {} }
	repo := os.join_path(base, 'repo')
	outside := os.join_path(base, 'outside')
	wt_parent := os.join_path(base, 'wts')
	os.mkdir_all(repo) or { panic(err) }
	os.mkdir_all(outside) or { panic(err) }
	os.mkdir_all(wt_parent) or { panic(err) }
	os.write_file(os.join_path(outside, 'precious.txt'), 'do-not-delete\n') or { panic(err) }

	// 1. veasel.json hooks are gated by store.is_project_config_trusted
	os.write_file(os.join_path(repo, 'veasel.json'), '{
		"run_on_worktree_create": ["echo ok > wt_created.txt"],
		"stop_on_settle": true,
		"run_on_settle": ["echo done > wt_settled.txt"],
		"dev_preview_url": "http://127.0.0.1:4100"
	}') or { panic(err) }
	loaded := load_project_config(repo) or { panic(err) }
	assert loaded.exists && loaded.has_hooks
	assert loaded.config.stop_on_settle
	assert loaded.config.dev_preview_url == 'http://127.0.0.1:4100'

	mut store := open_store(os.join_path(base, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	if _ := execute_project_config_hooks(mut store, repo, repo, 'worktree_create') {
		assert false, 'untrusted veasel.json hooks must fail closed'
	}
	_ = store.trust_project_config(repo, loaded.sha256, 'tester') or { panic(err) }
	assert store.is_project_config_trusted(repo, loaded.sha256) or { false }

	// 2. Git worktree symlink-safe teardown + temp-branch auto-commit + active-cwd/nested-.git guards
	git := os.find_abs_path_of_executable('git') or { return }
	_ = git
	_ := run_workspace_git_command(repo, ['init', '-b', 'main']) or { panic(err) }
	_ := run_workspace_git_command(repo, ['config', 'user.email', 'veasel@example.com']) or {
		panic(err)
	}
	_ := run_workspace_git_command(repo, ['config', 'user.name', 'Veasel']) or { panic(err) }
	_ := run_workspace_git_command(repo, ['add', 'veasel.json']) or { panic(err) }
	_ := run_workspace_git_command(repo, ['commit', '-m', 'init']) or { panic(err) }

	wt1 := os.join_path(wt_parent, 'wt1')
	_ = add_workspace_git_worktree(repo, WorkspaceGitWorktreeAddInput{
		path:       wt1
		new_branch: 'feat/wt1'
		branch:     'main'
	}) or { panic(err) }

	// Active cwd inside wt1 refuses removal
	if _ := remove_workspace_git_worktree_with_active_cwds(repo, WorkspaceGitWorktreeRemoveInput{
		path:  wt1
		force: true
	}, [os.join_path(wt1, 'sub')]) {
		assert false, 'active cwd inside worktree must refuse removal'
	}

	// Nested .git directory refuses removal
	nested_git := os.join_path(wt1, 'nested-sub', '.git')
	os.mkdir_all(nested_git) or { panic(err) }
	if _ := remove_workspace_git_worktree(repo, WorkspaceGitWorktreeRemoveInput{
		path:  wt1
		force: true
	}) {
		assert false, 'nested .git inside worktree must refuse removal'
	}
	os.rmdir_all(os.join_path(wt1, 'nested-sub')) or { panic(err) }

	// Symlink to outside directory + dirty file -> symlink unlinked without deleting outside target, dirty file auto-committed to veasel/temp/*
	$if !windows {
		os.symlink(outside, os.join_path(wt1, 'outside-link')) or { panic(err) }
	}
	os.write_file(os.join_path(wt1, 'wip.txt'), 'dirty work\n') or { panic(err) }

	admin_before := list_worktrees_admin(repo) or { panic(err) }
	assert admin_before.len == 2
	assert admin_before.any(!it.is_main && it.dirty)

	remove_workspace_git_worktree(repo, WorkspaceGitWorktreeRemoveInput{
		path:               wt1
		force:              true
		auto_preserve_temp: true
	}) or { panic(err) }
	assert !os.exists(wt1)
	assert os.read_file(os.join_path(outside, 'precious.txt')) or { '' } == 'do-not-delete\n'
	branches := run_workspace_git_command(repo, ['branch', '--list', 'veasel/temp/*']) or {
		panic(err)
	}
	assert branches.contains('veasel/temp/')
}
