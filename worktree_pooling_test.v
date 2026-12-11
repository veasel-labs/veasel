module main

import os
import uuid

fn test_worktree_pool_path_confinement_rejects_traversal_and_git() {
	assert (safe_worktree_relative_path('node_modules') or { '' }) == 'node_modules'
	assert (safe_worktree_relative_path('desktop/node_modules') or { '' }) == 'desktop/node_modules'
	if _ := safe_worktree_relative_path('../secret') {
		assert false, 'must reject parent traversal'
	}
	if _ := safe_worktree_relative_path('/etc/passwd') {
		assert false, 'must reject absolute paths'
	}
	if _ := safe_worktree_relative_path('.git/hooks') {
		assert false, 'must reject .git metadata paths'
	}
}

fn test_deterministic_worktree_port_is_stable_and_bounded() {
	p1 := deterministic_worktree_port('feat/teamwork-a', 4200, 800)
	p2 := deterministic_worktree_port('feat/teamwork-a', 4200, 800)
	p3 := deterministic_worktree_port('feat/teamwork-b', 4200, 800)
	assert p1 == p2
	assert p1 >= 4200 && p1 < 5000
	assert p3 >= 4200 && p3 < 5000
	assert p1 != p3
}

fn test_apply_worktree_pool_seeding_preserves_env_and_reflinks_deps() {
	base := os.join_path(os.temp_dir(), 'veasel-wt-pool-${uuid.new_v4().str()}')
	src := os.join_path(base, 'src')
	dst := os.join_path(base, 'dst')
	os.mkdir_all(os.join_path(src, 'node_modules', 'demo-pkg')) or { panic(err) }
	os.mkdir_all(dst) or { panic(err) }
	defer {
		os.rmdir_all(base) or {}
	}

	os.write_file(os.join_path(src, '.veasel.json'), '{"worktree":{"preserve_patterns":[".env",".env.*"],"reflink_paths":["node_modules"],"base_port":4500,"port_span":200}}') or {
		panic(err)
	}
	os.write_file(os.join_path(src, '.env.local'), 'API_BASE=http://127.0.0.1:4500\n') or {
		panic(err)
	}
	os.write_file(os.join_path(src, 'node_modules', 'demo-pkg', 'index.js'), 'module.exports = 42;\n') or {
		panic(err)
	}

	receipt := apply_worktree_pool_seeding(src, dst, 'veasel/subagents/run-1') or { panic(err) }
	assert receipt.config_loaded
	assert receipt.assigned_port >= 4500 && receipt.assigned_port < 4700
	assert '.env.local' in receipt.preserved_files
	assert 'node_modules' in receipt.seeded_reflinks
	assert (os.read_file(os.join_path(dst, '.env.local')) or { '' }).contains('API_BASE=')
	assert (os.read_file(os.join_path(dst, 'node_modules', 'demo-pkg', 'index.js')) or { '' }).contains('42')
}
