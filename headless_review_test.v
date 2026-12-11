module main

import os
import uuid

fn test_parse_review_cli_args_modes_and_exclusivity() {
	def := parse_review_cli_args([], '/tmp/repo') or { panic(err) }
	assert def.mode == 'uncommitted'
	assert def.workspace == '/tmp/repo'

	base := parse_review_cli_args(['--base', 'origin/main', '--json'], '/tmp/repo') or { panic(err) }
	assert base.mode == 'base'
	assert base.target == 'origin/main'
	assert base.json

	commit := parse_review_cli_args(['--commit', 'abc1234', '-w', '/tmp/other'], '/tmp/repo') or {
		panic(err)
	}
	assert commit.mode == 'commit'
	assert commit.target == 'abc1234'
	assert commit.workspace == '/tmp/other'

	if _ := parse_review_cli_args(['--base', 'main', '--commit', 'abc'], '/tmp/repo') {
		assert false, 'mutually exclusive modes must fail'
	}
	if _ := parse_review_cli_args(['--base', '--exec=evil'], '/tmp/repo') {
		assert false, 'dash-prefixed git ref must fail'
	}
}

fn test_analyze_review_diff_detects_findings_accurately() {
	bundle := ReviewDiffBundle{
		mode:      'uncommitted'
		workspace: '/tmp/repo'
		untracked: ['.env.local']
		diff:      [
			'diff --git a/src/app.ts b/src/app.ts',
			'--- a/src/app.ts',
			'+++ b/src/app.ts',
			'@@ -10,2 +10,5 @@',
			' const ok = 1;',
			'+console.log("debug");',
			'+// @ts-ignore',
			'+// TODO: clean up',
			'+<<<<<<< HEAD',
		].join('\n')
	}
	report := analyze_review_diff(bundle)
	assert report.files_changed == ['.env.local', 'src/app.ts']
	assert report.additions == 4
	assert report.deletions == 0
	assert report.findings.len == 5
	assert report.findings.any(it.severity == 'high' && it.path == '.env.local')
	assert report.findings.any(it.severity == 'critical' && it.line == 14)
	assert report.findings.any(it.severity == 'medium' && it.line == 12)
	assert report.findings.any(it.severity == 'low' && it.line == 11)
}

fn test_collect_review_diff_runs_against_real_git_fixture() {
	root := os.join_path(os.temp_dir(), 'veasel-review-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	_ := run_workspace_git_command(root, ['init']) or { panic(err) }
	_ := run_workspace_git_command(root, ['config', 'user.email', 'test@example.com']) or {
		panic(err)
	}
	_ := run_workspace_git_command(root, ['config', 'user.name', 'Test']) or { panic(err) }
	os.write_file(os.join_path(root, 'main.v'), 'module main\nfn f() int { return 1 }\n') or {
		panic(err)
	}
	_ := run_workspace_git_command(root, ['add', 'main.v']) or { panic(err) }
	_ := run_workspace_git_command(root, ['commit', '-m', 'init']) or { panic(err) }

	os.write_file(os.join_path(root, 'main.v'),
		'module main\nfn f() int { return 2 }\n// TODO: verify\n') or {
		panic(err)
	}
	bundle := collect_review_diff(ReviewCliOptions{
		mode:      'uncommitted'
		workspace: root
	}) or { panic(err) }
	report := analyze_review_diff(bundle)
	assert report.files_changed == ['main.v']
	assert report.additions == 2
	assert report.deletions == 1
	assert report.findings.any(it.title.contains('TODO'))

	// Linked git worktrees (where .git is a file) must also work cleanly.
	wt := os.join_path(os.temp_dir(), 'veasel-review-wt-${uuid.new_v4().str()}')
	defer { os.rmdir_all(wt) or {} }
	_ := run_workspace_git_command(root, ['worktree', 'add', '-b', 'review-wt', wt]) or {
		panic(err)
	}
	os.write_file(os.join_path(wt, 'main.v'), 'module main\nfn f() int { return 3 }\n') or {
		panic(err)
	}
	wt_bundle := collect_review_diff(ReviewCliOptions{
		mode:      'uncommitted'
		workspace: wt
	}) or { panic(err) }
	wt_report := analyze_review_diff(wt_bundle)
	assert wt_report.files_changed == ['main.v']
	assert wt_report.additions == 1
}
