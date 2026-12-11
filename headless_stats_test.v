module main

import json2
import os
import uuid

fn test_parse_stats_cli_args_defaults_and_filters() {
	def := parse_stats_cli_args([], '/tmp/veasel.sqlite3') or { panic(err) }
	assert def.days == 0
	assert def.models
	assert def.tools
	assert def.db_path == '/tmp/veasel.sqlite3'

	filtered := parse_stats_cli_args(['--days', '7', '--models', '--json'], '/tmp/veasel.sqlite3') or {
		panic(err)
	}
	assert filtered.days == 7
	assert filtered.models
	assert !filtered.tools
	assert filtered.json

	if _ := parse_stats_cli_args(['--days', '0'], '/tmp/veasel.sqlite3') {
		assert false, '--days 0 must fail'
	}
}

fn test_collect_stats_missing_db_returns_zero_report_without_creating_file() {
	root := os.join_path(os.temp_dir(), 'veasel-stats-empty-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	db_path := os.join_path(root, 'missing.sqlite3')
	report := collect_stats_for_cli(StatsCliOptions{
		db_path: db_path
		models:  true
		tools:   true
	}) or { panic(err) }
	assert !os.exists(db_path)
	assert report.sessions == 0
	assert report.completed_turns == 0
	assert report.cost == 'unavailable'
	assert report.cache_hit_ratio == none
}

fn test_collect_store_stats_aggregates_models_cache_and_tool_reliability() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	proj_a := '/tmp/proj-a'
	proj_b := '/tmp/proj-b'
	s1 := store.create_session(SessionInput{ title: 'A', directory: proj_a }) or { panic(err) }
	s2 := store.create_session(SessionInput{ title: 'B', directory: proj_b }) or { panic(err) }

	op1 := uuid.new_v4().str()
	store.create_session_operation(s1.id, op1) or { panic(err) }
	_ = store.append_exchange(s1.id, op1, 'prompt', 'reply', 'openai', 'gpt-5', '', ProviderUsage{
		input_tokens:      1000
		output_tokens:     200
		cache_read_tokens: 500
		cache_reported:    true
		reported:          true
	}) or { panic(err) }

	op2 := uuid.new_v4().str()
	_ = store.insert_session_operation(s2.id, op2, 'failed', '{}', 'session.turn.failed') or {
		panic(err)
	}

	draft := WorkspaceEditDraft{
		path:          'a.txt'
		expected_hash: workspace_content_hash('a')
		content:       'b'
		diff:          '--- a\n+++ b'
	}
	edit := store.create_workspace_edit(s1.id, draft) or { panic(err) }
	store.review_workspace_edit(s1.id, edit.id) or { panic(err) }
	_ := store.begin_workspace_edit(s1.id, edit.id) or { panic(err) }
	store.finish_workspace_edit(s1.id, edit.id, 'applied') or { panic(err) }

	report_all := collect_store_stats(mut store, StatsCliOptions{
		models: true
		tools:  true
	}) or { panic(err) }
	assert report_all.sessions == 2
	assert report_all.completed_turns == 1
	assert report_all.failed_turns == 1
	assert report_all.input_tokens == 1000
	assert report_all.cache_read_tokens == 500
	assert report_all.cache_reported
	assert report_all.models.len == 1
	tools_all := report_all.tools or { panic('expected tools stats') }
	assert tools_all.workspace_edits_total == 1
	assert tools_all.workspace_edits_applied == 1

	report_proj := collect_store_stats(mut store, StatsCliOptions{
		project: proj_b
		models:  true
		tools:   true
	}) or { panic(err) }
	assert report_proj.sessions == 1
	assert report_proj.completed_turns == 0
	assert report_proj.failed_turns == 1
	encoded := json2.encode(report_all)
	assert encoded.contains('"completed_turns":1')
}
