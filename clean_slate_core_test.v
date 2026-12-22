module main

import json2
import os
import time

fn clean_slate_test_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${os.getpid()}-${time.ticks()}')
	os.mkdir_all(dir) or { panic(err) }
	return dir
}

fn test_clean_slate_presets_crud_and_seed_defaults() {
	root := clean_slate_test_dir('veasel-clean-slate-presets')
	defer { os.rmdir_all(root) or {} }
	mut store := open_store_at(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	// Seed default starter presets directly in SQLite (zero ~/.ai-workspace dependency)
	seeded_first, initial_list := store.seed_default_presets() or { panic(err) }
	assert seeded_first == 6
	assert initial_list.len == 6

	// Second seed must be strictly idempotent
	seeded_second, second_list := store.seed_default_presets() or { panic(err) }
	assert seeded_second == 0
	assert second_list.len == 6

	// Create custom preset
	created := store.upsert_preset(PresetInput{
		name:               'Rust Systems Engineer'
		role:               'implementer'
		goal:               'Zero-cost abstractions and memory safety'
		system_prompt:      'Write idiomatic Rust with zero unsafe blocks unless justified.'
		preferred_provider: 'anthropic'
		preferred_model:    'claude-sonnet'
		cli_flags:          ['--strict']
		skills:             ['deep-review']
		mcp_servers:        ['rust-analyzer']
		execution_policy:   'auto-edit'
	}, '') or { panic(err) }
	assert created.id == 'rust-systems-engineer'
	assert created.preferred_provider == 'anthropic'
	assert created.skills == ['deep-review']

	// Update preset via explicit ID
	updated := store.upsert_preset(PresetInput{
		name:             'Rust Systems Lead'
		role:             'architect'
		execution_policy: 'ask'
		archived:         true
	}, created.id) or { panic(err) }
	assert updated.id == 'rust-systems-engineer'
	assert updated.name == 'Rust Systems Lead'
	assert updated.archived == true

	// Archived presets excluded by default, included when requested
	active_only := store.list_presets(false) or { panic(err) }
	assert active_only.len == 6
	all_presets := store.list_presets(true) or { panic(err) }
	assert all_presets.len == 7

	// Delete preset
	deleted := store.delete_preset(created.id) or { panic(err) }
	assert deleted == true
	deleted_again := store.delete_preset(created.id) or { panic(err) }
	assert deleted_again == false
}

fn test_clean_slate_project_memory_opt_in_cap_search_and_file_sync() {
	root := clean_slate_test_dir('veasel-clean-slate-memory')
	defer { os.rmdir_all(root) or {} }
	proj_dir := os.join_path(root, 'demo-repo')
	os.mkdir_all(proj_dir) or { panic(err) }

	mut store := open_store_at(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	group := store.upsert_project_group(ProjectGroupInput{
		name:        'Veasel Stack'
		description: 'Core Veasel repositories'
	}, '') or { panic(err) }
	assert group.id == 'veasel-stack'

	proj := store.upsert_universal_project(UniversalProject{
		id:                'demo-repo'
		name:              'Demo Repo'
		target:            proj_dir
		kind:              'engineering'
		group_id:          group.id
		public_visibility: 'private'
		directories:       [proj_dir]
	}) or { panic(err) }
	assert proj.memory_enabled == false
	assert proj.memory_file_sync == false
	assert proj.group_id == 'veasel-stack'

	// Opt-in enforcement: creating memory while memory_enabled == false must fail
	if _ := store.upsert_project_memory(proj.id, ProjectMemoryInput{
		title:   'Blocked note'
		body_md: 'Should fail while disabled'
	}, '')
	{
		assert false, 'expected memory write to fail when memory_enabled is false'
	}

	// Enable opt-in memory and file sync -> writes <project_root>/.veasel/memory.md
	updated_proj, synced_path := store.update_project_memory_settings(proj.id, true, true) or {
		panic(err)
	}
	assert updated_proj.memory_enabled == true
	assert updated_proj.memory_file_sync == true
	expected_md := os.join_path(proj_dir, '.veasel', 'memory.md')
	assert synced_path == expected_md
	assert os.is_file(expected_md)

	// Enforce 16 KiB text-only cap
	oversized := 'x'.repeat(max_project_memory_bytes + 1)
	if _ := store.upsert_project_memory(proj.id, ProjectMemoryInput{
		title:   'Too big'
		body_md: oversized
	}, '')
	{
		assert false, 'expected memory body > 16 KiB to be rejected'
	}

	// Reject binary/NUL bytes
	if _ := store.upsert_project_memory(proj.id, ProjectMemoryInput{
		title:   'Binary dump'
		body_md: 'hello\0world'
	}, '')
	{
		assert false, 'expected NUL byte in memory body to be rejected'
	}

	// Store curated memories
	m1 := store.upsert_project_memory(proj.id, ProjectMemoryInput{
		id:      'v-build-cap'
		kind:    'convention'
		title:   'V build memory cap'
		body_md: 'Always run local V builds with VJOBS=1 and 2 GiB memory limit.'
		pinned:  true
	}, '') or { panic(err) }
	assert m1.pinned == true

	m2 := store.upsert_project_memory(proj.id, ProjectMemoryInput{
		id:      'sqlite-wal'
		kind:    'decision'
		title:   'SQLite WAL sole writer'
		body_md: 'veasel serve owns veasel.sqlite3 exclusively in WAL mode.'
		pinned:  false
	}, '') or { panic(err) }
	assert m2.id == 'sqlite-wal'

	// Verify .veasel/memory.md was automatically updated
	md_content := os.read_file(expected_md) or { panic(err) }
	assert md_content.contains('V build memory cap')
	assert md_content.contains('[pinned]')
	assert md_content.contains('SQLite WAL sole writer')

	// Verify FTS5 / LIKE search
	hits := store.search_project_memories(proj.id, 'WAL exclusively', 10) or { panic(err) }
	assert hits.len == 1
	assert hits[0].id == 'sqlite-wal'

	// Delete memory and verify re-sync
	deleted := store.delete_project_memory(proj.id, m2.id) or { panic(err) }
	assert deleted == true
	md_after := os.read_file(expected_md) or { panic(err) }
	assert md_after.contains('V build memory cap')
	assert !md_after.contains('SQLite WAL sole writer')
}

fn test_clean_slate_automations_crud_and_run() {
	root := clean_slate_test_dir('veasel-clean-slate-auto')
	defer { os.rmdir_all(root) or {} }
	mut store := open_store_at(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }

	auto := store.upsert_automation(AutomationInput{
		project_id:   'veasel'
		name:         'Nightly CI Triage'
		schedule:     '0 3 * * *'
		trigger_kind: 'cron'
		prompt:       'Check failing CI checks and summarize root causes.'
		preset_id:    'debugger'
		enabled:      true
	}, '') or { panic(err) }
	assert auto.id == 'nightly-ci-triage'
	assert auto.enabled == true
	assert auto.last_run_at == 0

	// Trigger run
	updated_auto, run := store.trigger_automation_run(auto.id) or { panic(err) }
	assert updated_auto.last_run_at > 0
	assert run.automation_id == auto.id
	assert run.status == 'queued'

	runs := store.list_automation_runs(auto.id, 10) or { panic(err) }
	assert runs.len == 1
	assert runs[0].id == run.id

	// Delete automation (cascades automation_runs)
	deleted := store.delete_automation(auto.id) or { panic(err) }
	assert deleted == true
	after_runs := store.list_automation_runs(auto.id, 10) or { panic(err) }
	assert after_runs.len == 0
}

fn test_clean_slate_manifest_export_apply_roundtrip_and_social_policy() {
	root := clean_slate_test_dir('veasel-clean-slate-manifest')
	defer { os.rmdir_all(root) or {} }
	proj_dir := os.join_path(root, 'app-repo')
	os.mkdir_all(proj_dir) or { panic(err) }

	// Populate DB 1
	mut store1 := open_store_at(os.join_path(root, 'db1.sqlite3')) or { panic(err) }
	defer { store1.close() or {} }

	// Verify default fail-closed social policy exists without brands/ulises.yaml
	pol := store1.get_social_policy() or { panic(err) }
	assert 'nanlabs/*' in pol.blocked_patterns
	assert 'skypiea*' in pol.blocked_patterns
	assert '.audit-private' in pol.blocked_patterns
	assert pol.require_approval == true

	// Updating social policy preserves mandatory private blocks
	pol2 := store1.update_social_policy(SocialPolicyInput{
		blocked_patterns: ['custom-secret/*']
		paused:           true
	}) or { panic(err) }
	assert 'nanlabs/*' in pol2.blocked_patterns
	assert 'custom-secret/*' in pol2.blocked_patterns
	assert pol2.paused == true

	_ = store1.upsert_project_group(ProjectGroupInput{
		id:          'core'
		name:        'Core Group'
		description: 'Main apps'
	}, 'core') or { panic(err) }
	_ = store1.upsert_universal_project(UniversalProject{
		id:                'app-repo'
		name:              'App Repo'
		target:            proj_dir
		kind:              'engineering'
		group_id:          'core'
		public_visibility: 'private'
		memory_enabled:    true
		directories:       [proj_dir]
	}) or { panic(err) }
	_ = store1.upsert_preset(PresetInput{
		id:               'fast-coder'
		name:             'Fast Coder'
		role:             'implementer'
		execution_policy: 'auto-edit'
	}, 'fast-coder') or { panic(err) }
	_ = store1.upsert_automation(AutomationInput{
		id:           'daily-review'
		project_id:   'app-repo'
		name:         'Daily Review'
		schedule:     '0 9 * * *'
		trigger_kind: 'cron'
		preset_id:    'fast-coder'
	}, 'daily-review') or { panic(err) }

	// Export manifest (JSON + YAML) — deterministic, zero timestamps
	m1 := store1.export_clean_slate_manifest() or { panic(err) }
	json_a := json2.encode(m1)
	json_b := json2.encode(store1.export_clean_slate_manifest() or { panic(err) })
	assert json_a == json_b
	assert !json_a.contains('updated_at')
	assert !json_a.contains('last_run_at')

	yaml_out := encode_clean_slate_manifest_yaml(m1)
	assert yaml_out.contains('schema_version: 1')
	assert yaml_out.contains('app-repo')
	assert yaml_out.contains('fast-coder')
	assert yaml_out.contains('daily-review')

	// Apply manifest into fresh DB 2 twice (idempotent round-trip)
	mut store2 := open_store_at(os.join_path(root, 'db2.sqlite3')) or { panic(err) }
	defer { store2.close() or {} }
	decoded := json2.decode[CleanSlateManifest](json_a) or { panic(err) }
	res1 := store2.apply_clean_slate_manifest(decoded) or { panic(err) }
	assert res1.project_groups == 1
	assert res1.projects == 1
	assert res1.presets == 1
	assert res1.automations == 1

	res2 := store2.apply_clean_slate_manifest(decoded) or { panic(err) }
	assert res2.project_groups == 1
	assert res2.projects == 1
	assert res2.presets == 1
	assert res2.automations == 1

	json_roundtrip := json2.encode(store2.export_clean_slate_manifest() or { panic(err) })
	assert json_roundtrip == json_a
}

fn test_clean_slate_gc_evicts_expired_artifacts_and_decouples_missing_workspace() {
	root := clean_slate_test_dir('veasel-clean-slate-gc')
	defer { os.rmdir_all(root) or {} }

	// 1. Artifact TTL GC test
	artifacts_dir := os.join_path(root, 'artifacts')
	old_run_dir := os.join_path(artifacts_dir, 'run-old')
	fresh_run_dir := os.join_path(artifacts_dir, 'run-fresh')
	os.mkdir_all(old_run_dir) or { panic(err) }
	os.mkdir_all(fresh_run_dir) or { panic(err) }

	old_file := os.join_path(old_run_dir, 'screenshot.png')
	fresh_file := os.join_path(fresh_run_dir, 'stdout.log')
	os.write_file(old_file, '0123456789abcdef') or { panic(err) }
	os.write_file(fresh_file, 'fresh-log-line') or { panic(err) }

	// Backdate old_file by 20 days
	twenty_days_ago := time.utc().unix() - 20 * 86400
	os.utime(old_file, int(twenty_days_ago), int(twenty_days_ago)) or { panic(err) }

	gc_res := run_artifact_gc(artifacts_dir, 14)
	assert gc_res.ok == true
	assert gc_res.deleted_files == 1
	assert gc_res.reclaimed_bytes == 16
	assert !os.exists(old_file)
	assert !os.exists(old_run_dir)
	assert os.is_file(fresh_file)

	// 2. Workspace decoupling: nonexistent ~/.ai-workspace path must not fail
	mut store := open_store_at(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	missing_ws := os.join_path(root, 'does-not-exist-workspace')
	projs := store.reconcile_workspace_projects(missing_ws) or { panic(err) }
	assert projs.len == 0
	studios := store.list_studio_profiles(missing_ws) or { panic(err) }
	assert studios.len > 0

	// 3. CLI arg parsers for manifest & gc
	exp_opts := parse_headless_manifest_args(['export', 'backup.yaml']) or { panic(err) }
	assert exp_opts.action == 'export'
	assert exp_opts.format == 'yaml'
	assert exp_opts.file == 'backup.yaml'

	gc_opts := parse_headless_gc_args(['--days', '7', '--json']) or { panic(err) }
	assert gc_opts.days == 7
	assert gc_opts.json == true
}

fn test_clean_slate_manifest_preserves_project_metadata_and_links_roundtrip() {
	root := clean_slate_test_dir('veasel-clean-slate-manifest-links')
	defer { os.rmdir_all(root) or {} }
	repo_a := os.join_path(root, 'repo-a')
	repo_b := os.join_path(root, 'repo-b')
	media_dir := os.join_path(root, 'media')
	knowledge_file := os.join_path(root, 'notes.md')
	os.mkdir_all(repo_a) or { panic(err) }
	os.mkdir_all(repo_b) or { panic(err) }
	os.mkdir_all(media_dir) or { panic(err) }
	os.write_file(knowledge_file, '# Notes\n') or { panic(err) }

	mut store1 := open_store_at(os.join_path(root, 'db1.sqlite3')) or { panic(err) }
	defer { store1.close() or {} }

	_ = store1.upsert_project_group(ProjectGroupInput{
		id:          'core-platforms'
		name:        'Core Platforms'
		description: 'Flagship ecosystems'
	}, 'core-platforms') or { panic(err) }

	saved := store1.upsert_universal_project(UniversalProject{
		id:                'hornero-os'
		name:              'HorneroOS'
		target:            repo_a
		kind:              'multidisciplinary'
		group_id:          'core-platforms'
		public_visibility: 'public'
		social_enabled:    true
		memory_enabled:    true
		memory_file_sync:  false
		repositories:      [
			ProjectRepositorySpec{
				name: 'hornero'
				path: repo_a
			},
			ProjectRepositorySpec{
				name: 'shell'
				path: repo_b
			},
		]
		directories:       [media_dir]
		websites:          ['https://www.horneroos.com']
		brand_id:          'ulises'
		social_accounts:   ['x:@ulisesjcf']
		knowledge_paths:   [knowledge_file]
		goal_ids:          ['goal-launch']
		intent_ids:        ['hornero-flagship-launch', 'personal-oss-brand']
		person_ids:        ['creative-director', 'community-manager']
		permission_scope:  ['repository.read', 'repository.write', 'social.draft']
		denied_patterns:   ['secret-draft', '.audit-private']
	}) or { panic(err) }
	assert saved.social_enabled == true

	// Confirm project_links rows exist in SQLite before export.
	store1.mu.lock()
	initial_links := store1.db.exec_param('SELECT link_kind, link_id FROM project_links WHERE project_id = ? ORDER BY link_kind ASC, link_id ASC',
		'hornero-os') or {
		store1.mu.unlock()
		panic(err)
	}
	store1.mu.unlock()
	assert initial_links.len == 5

	// Export manifest (JSON + YAML) and verify every extended field is present.
	manifest := store1.export_clean_slate_manifest() or { panic(err) }
	exported_json := json2.encode(manifest)
	assert exported_json.contains('https://www.horneroos.com')
	assert exported_json.contains('"brand_id":"ulises"')
	assert exported_json.contains('x:@ulisesjcf')
	assert exported_json.contains('hornero-flagship-launch')
	assert exported_json.contains('creative-director')
	assert exported_json.contains('"social_enabled":true')
	assert exported_json.contains('social.draft')
	assert exported_json.contains('secret-draft')

	yaml_out := encode_clean_slate_manifest_yaml(manifest)
	assert yaml_out.contains('websites:')
	assert yaml_out.contains('brand_id: "ulises"')
	assert yaml_out.contains('social_accounts:')
	assert yaml_out.contains('knowledge_paths:')
	assert yaml_out.contains('goal_ids:')
	assert yaml_out.contains('intent_ids:')
	assert yaml_out.contains('person_ids:')
	assert yaml_out.contains('social_enabled: true')
	assert yaml_out.contains('permission_scope:')
	assert yaml_out.contains('denied_patterns:')

	// Re-apply onto the SAME store1 (must NOT wipe project_links or metadata).
	decoded := json2.decode[CleanSlateManifest](exported_json) or { panic(err) }
	reapply_res := store1.apply_clean_slate_manifest(decoded) or { panic(err) }
	assert reapply_res.projects == 1

	store1.mu.lock()
	links_after_reapply := store1.db.exec_param('SELECT link_kind, link_id FROM project_links WHERE project_id = ? ORDER BY link_kind ASC, link_id ASC',
		'hornero-os') or {
		store1.mu.unlock()
		panic(err)
	}
	store1.mu.unlock()
	assert links_after_reapply.len == 5

	// Apply into a FRESH store2 and verify all fields + SQLite project_links survive intact.
	mut store2 := open_store_at(os.join_path(root, 'db2.sqlite3')) or { panic(err) }
	defer { store2.close() or {} }
	apply_res := store2.apply_clean_slate_manifest(decoded) or { panic(err) }
	assert apply_res.project_groups == 1
	assert apply_res.projects == 1

	restored := store2.get_universal_project('hornero-os') or { panic(err) }
	assert restored.websites == ['https://www.horneroos.com']
	assert restored.brand_id == 'ulises'
	assert restored.social_accounts == ['x:@ulisesjcf']
	assert restored.knowledge_paths == [knowledge_file]
	assert restored.goal_ids == ['goal-launch']
	assert restored.intent_ids == ['hornero-flagship-launch', 'personal-oss-brand']
	assert restored.person_ids == ['creative-director', 'community-manager']
	assert restored.social_enabled == true
	assert restored.permission_scope == ['repository.read', 'repository.write', 'social.draft']
	assert restored.denied_patterns == ['secret-draft', '.audit-private']

	store2.mu.lock()
	restored_links := store2.db.exec_param('SELECT link_kind, link_id FROM project_links WHERE project_id = ? ORDER BY link_kind ASC, link_id ASC',
		'hornero-os') or {
		store2.mu.unlock()
		panic(err)
	}
	store2.mu.unlock()
	assert restored_links.len == 5
	mut link_pairs := []string{}
	for row in restored_links {
		link_pairs << '${row.val(0)}:${row.val(1)}'
	}
	assert link_pairs == [
		'goal:goal-launch',
		'intent:hornero-flagship-launch',
		'intent:personal-oss-brand',
		'person:community-manager',
		'person:creative-director',
	]

	reexported_json := json2.encode(store2.export_clean_slate_manifest() or { panic(err) })
	assert reexported_json == exported_json
}

fn test_automation_syncs_mode_permission_timezone_and_triggers_execution() {
	root := clean_slate_test_dir('veasel-auto-exec')
	defer { os.rmdir_all(root) or {} }
	repo := os.join_path(root, 'repo')
	plugins := os.join_path(root, 'plugins')
	os.mkdir_all(repo) or { panic(err) }
	os.mkdir_all(plugins) or { panic(err) }

	mut store := open_store_at(os.join_path(root, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, plugins)
	defer { app.close() }

	_ = store.upsert_universal_project(UniversalProject{
		id:           'loop-proj'
		name:         'Loop Project'
		kind:         'engineering'
		repositories: [
			ProjectRepositorySpec{
				name: 'repo'
				path: repo
			},
		]
	}) or { panic(err) }
	_ = store.upsert_preset(PresetInput{
		id:                 'loop-reviewer'
		name:               'Loop Reviewer'
		harness:            'copilot-cli'
		preferred_provider: 'copilot-cli'
		preferred_model:    'claude-sonnet-5.6'
	}, 'loop-reviewer') or { panic(err) }

	// First save as run_only/ask/UTC, then update via ON CONFLICT to spawn_session/accept-edits/Buenos_Aires.
	a1 := store.upsert_automation(AutomationInput{
		id:              'daily-triage'
		project_id:      'loop-proj'
		name:            'Daily Triage'
		schedule:        '0 9 * * *'
		trigger_kind:    'cron'
		mode:            'run_only'
		permission_mode: 'ask'
		timezone:        'UTC'
		prompt:          'Triage issues'
		preset_id:       'loop-reviewer'
		enabled:         true
	}, 'daily-triage') or { panic(err) }
	assert a1.mode == 'run_only'

	a2 := store.upsert_automation(AutomationInput{
		id:              'daily-triage'
		project_id:      'loop-proj'
		name:            'Daily Triage'
		schedule:        '0 9 * * *'
		trigger_kind:    'cron'
		mode:            'spawn_session'
		permission_mode: 'accept-edits'
		timezone:        'America/Argentina/Buenos_Aires'
		prompt:          'Triage issues across repos'
		preset_id:       'loop-reviewer'
		enabled:         true
	}, 'daily-triage') or { panic(err) }
	assert a2.mode == 'spawn_session'
	assert a2.permission_mode == 'accept-edits'
	assert a2.timezone == 'America/Argentina/Buenos_Aires'

	ap := store.get_autopilot('daily-triage') or { panic(err) }
	assert ap.mode == 'spawn_session'
	assert ap.permission_mode == 'accept-edits'
	assert ap.timezone == 'America/Argentina/Buenos_Aires'

	// App-level trigger executes execute_autopilot_trigger and spawns a hydrated session.
	_, run := app.trigger_automation_run('daily-triage') or { panic(err) }
	assert run.summary.contains('session=')
	ap_runs := store.list_autopilot_runs('daily-triage', 10) or { panic(err) }
	assert ap_runs.len == 1
	assert ap_runs[0].session_id.len > 0
	spawned := store.get_session(ap_runs[0].session_id) or { panic(err) }
	assert spawned.permission_mode == 'accept-edits'
	assert spawned.harness == 'copilot-cli'
	assert spawned.preferred_model == 'claude-sonnet-5.6'

	// Manifest export/apply roundtrips mode, permission_mode, and timezone.
	manifest := store.export_clean_slate_manifest() or { panic(err) }
	assert manifest.automations.len == 1
	assert manifest.automations[0].mode == 'spawn_session'
	assert manifest.automations[0].permission_mode == 'accept-edits'
	assert manifest.automations[0].timezone == 'America/Argentina/Buenos_Aires'
}
