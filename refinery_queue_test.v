module main

import os
import sync
import uuid

fn init_refinery_git_repo(root string) string {
	repo := os.join_path(root, 'repo')
	os.mkdir_all(repo) or { panic(err) }
	_ = run_workspace_git_command(repo, ['init', '-b', 'main']) or { panic(err) }
	_ = run_workspace_git_command(repo, ['config', 'user.email', 'refinery@example.com']) or {
		panic(err)
	}
	_ = run_workspace_git_command(repo, ['config', 'user.name', 'Refinery']) or { panic(err) }
	os.write_file(os.join_path(repo, 'base.txt'), 'base v1\n') or { panic(err) }
	_ = run_workspace_git_command(repo, ['add', 'base.txt']) or { panic(err) }
	_ = run_workspace_git_command(repo, ['commit', '-m', 'base commit']) or { panic(err) }
	return repo
}

fn create_worker_branch_commit(repo string, branch string, filename string, content string, message string) string {
	base_sha := run_workspace_git_command(repo, ['rev-parse', '--verify', 'refs/heads/main']) or {
		panic(err)
	}
	tmp_wt := os.join_path(os.temp_dir(), 'veasel-refinery-test-wt-${uuid.new_v4().str()}')
	_ = run_workspace_git_command(repo, ['worktree', 'add', '-b', branch, tmp_wt, base_sha]) or {
		panic(err)
	}
	defer {
		_ = run_workspace_git_command(repo, ['worktree', 'remove', '--force', tmp_wt]) or { '' }
		os.rmdir_all(tmp_wt) or {}
	}
	_ = run_workspace_git_command(tmp_wt, ['config', 'user.email', 'worker@example.com']) or {
		panic(err)
	}
	_ = run_workspace_git_command(tmp_wt, ['config', 'user.name', 'Worker']) or { panic(err) }
	os.write_file(os.join_path(tmp_wt, filename), content) or { panic(err) }
	_ = run_workspace_git_command(tmp_wt, ['add', filename]) or { panic(err) }
	_ = run_workspace_git_command(tmp_wt, ['commit', '-m', message]) or { panic(err) }
	return run_workspace_git_command(tmp_wt, ['rev-parse', '--verify', 'HEAD']) or { panic(err) }
}

fn test_refinery_serialized_merge_queue_two_concurrent_branches_zero_lost_commits() {
	root := os.join_path(os.temp_dir(), 'veasel-refinery-seq-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	repo := init_refinery_git_repo(root)
	_ = create_worker_branch_commit(repo, 'worker/a', 'a.txt', 'from worker a\n', 'feat: add a')
	_ = create_worker_branch_commit(repo, 'worker/b', 'b.txt', 'from worker b\n', 'feat: add b')

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	session := store.create_session(SessionInput{ title: 'Refinery Seq', directory: repo }) or {
		panic(err)
	}
	snap, _ := store.create_teamwork_run(session.id, 'req-ref-1', 'Merge A and B', true, 'ask',
		'', '') or { panic(err) }

	// Enqueue both branches before two-stage verification passes.
	e1 := store.enqueue_refinery_merge(snap.run.id, 'implementer-1', 'worker/a', '') or {
		panic(err)
	}
	e2 := store.enqueue_refinery_merge(snap.run.id, 'implementer-2', 'worker/b', '') or {
		panic(err)
	}
	assert e1.position == 1
	assert e2.position == 2

	// Fail closed before spec_review + quality_review pass.
	if _ := app.process_next_refinery_merge(session.id, snap.run.id, RefineryProcessInput{}) {
		assert false, 'refinery must require two-stage verification before merging'
	}

	// Pass two-stage verification gate.
	_ = store.record_teamwork_spec_review(snap.run.id, session.id, '', true, 'Spec OK') or {
		panic(err)
	}
	_ = store.record_teamwork_quality_review(snap.run.id, session.id, '', true, 'Quality OK') or {
		panic(err)
	}

	// Trigger two concurrent processors simultaneously: branch mutex must serialize cleanly.
	mut wg := sync.new_waitgroup()
	wg.add(2)
	res_ch := chan RefineryProcessResult{cap: 2}
	for _ in 0 .. 2 {
		spawn fn (app &App, session_id string, team_id string, mut wg sync.WaitGroup, res_ch chan RefineryProcessResult) {
			defer { wg.done() }
			res := app.process_next_refinery_merge(session_id, team_id, RefineryProcessInput{
				target_branch:  'main'
				verify_command: 'test -f base.txt'
			}) or { panic(err) }
			res_ch <- res
		}(app, session.id, snap.run.id, mut wg, res_ch)
	}
	wg.wait()
	r1 := <-res_ch
	r2 := <-res_ch
	assert r1.processed && r1.verified
	assert r2.processed && r2.verified

	queue := store.list_refinery_queue(snap.run.id) or { panic(err) }
	assert queue.len == 2
	assert queue[0].status == 'merged'
	assert queue[1].status == 'merged'

	// Both commits must be present on main in linear history with zero lost commits.
	assert os.read_file(os.join_path(repo, 'a.txt')) or { panic(err) } == 'from worker a\n'
	assert os.read_file(os.join_path(repo, 'b.txt')) or { panic(err) } == 'from worker b\n'
	log_out := run_workspace_git_command(repo, ['log', '--oneline', 'main']) or { panic(err) }
	assert log_out.contains('feat: add a')
	assert log_out.contains('feat: add b')
	assert log_out.contains('base commit')
	// No merge commits (strict rebase + fast-forward).
	merges := run_workspace_git_command(repo, ['rev-list', '--merges', 'main']) or { panic(err) }
	assert merges == ''
}

fn test_refinery_conflict_and_verify_failure_fail_closed_leaving_target_clean() {
	root := os.join_path(os.temp_dir(), 'veasel-refinery-conflict-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	repo := init_refinery_git_repo(root)
	_ = create_worker_branch_commit(repo, 'worker/c1', 'base.txt', 'worker c1 line\n', 'feat: c1')
	_ = create_worker_branch_commit(repo, 'worker/c2', 'base.txt', 'worker c2 conflicting line\n',
		'feat: c2')
	_ = create_worker_branch_commit(repo, 'worker/failverify', 'c3.txt', 'ok\n', 'feat: c3')

	mut store := open_store(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	plugin_dir := os.join_path(root, 'plugins')
	os.mkdir_all(plugin_dir) or { panic(err) }
	mut app := new_app(store, plugin_dir)
	defer { app.close() }

	session := store.create_session(SessionInput{ title: 'Refinery Conflict', directory: repo }) or {
		panic(err)
	}
	snap, _ := store.create_teamwork_run(session.id, 'req-ref-conflict', 'Conflict test', true,
		'ask', '', '') or { panic(err) }
	_ = store.record_teamwork_spec_review(snap.run.id, session.id, '', true, 'Spec OK') or {
		panic(err)
	}
	_ = store.record_teamwork_quality_review(snap.run.id, session.id, '', true, 'Quality OK') or {
		panic(err)
	}

	_ = store.enqueue_refinery_merge(snap.run.id, 'implementer-1', 'worker/c1', '') or { panic(err) }
	_ = store.enqueue_refinery_merge(snap.run.id, 'implementer-2', 'worker/c2', '') or { panic(err) }
	_ = store.enqueue_refinery_merge(snap.run.id, 'implementer-3', 'worker/failverify', '') or {
		panic(err)
	}

	// 1. worker/c1 merges cleanly onto main.
	r1 := app.process_next_refinery_merge(session.id, snap.run.id, RefineryProcessInput{
		target_branch: 'main'
	}) or { panic(err) }
	assert r1.verified
	head_after_c1 := run_workspace_git_command(repo, ['rev-parse', '--verify', 'refs/heads/main']) or {
		panic(err)
	}

	// 2. worker/c2 conflicts on base.txt -> fails closed with status = 'conflict', main untouched & clean.
	r2 := app.process_next_refinery_merge(session.id, snap.run.id, RefineryProcessInput{
		target_branch: 'main'
	}) or { panic(err) }
	assert r2.processed
	assert !r2.verified
	assert r2.entry?.status == 'conflict'
	assert r2.entry?.conflict_detail.contains('base.txt')
	assert (run_workspace_git_command(repo, ['rev-parse', '--verify', 'refs/heads/main']) or {
		panic(err)
	}) == head_after_c1
	assert (run_workspace_git_command_output(repo, ['status', '--porcelain'], 4096) or {
		panic(err)
	}).trim_space() == ''

	// 3. worker/failverify rebases cleanly, then post-rebase verify command fails -> fails closed, main untouched.
	r3 := app.process_next_refinery_merge(session.id, snap.run.id, RefineryProcessInput{
		target_branch:  'main'
		verify_command: 'exit 1'
	}) or { panic(err) }
	assert r3.processed
	assert !r3.verified
	assert r3.entry?.status == 'failed'
	assert (run_workspace_git_command(repo, ['rev-parse', '--verify', 'refs/heads/main']) or {
		panic(err)
	}) == head_after_c1
	assert os.read_file(os.join_path(repo, 'base.txt')) or { panic(err) } == 'worker c1 line\n'
}
