module main

import os
import uuid

fn people_test_temp_dir(prefix string) string {
	dir := os.join_path(os.temp_dir(), '${prefix}-${uuid.new_v4().str()}')
	os.mkdir_all(dir, mode: 0o700) or {
		assert false, err.msg()
		panic(err)
	}
	return dir
}

fn test_people_atomic_validation_and_security_confinement() {
	ws := people_test_temp_dir('veasel-people-ws')
	defer { os.rmdir_all(ws) or {} }

	valid := Person{
		spec:               person_spec_id
		id:                 'video-editor'
		name:               'Maya'
		role:               'video-editor'
		goal:               'Edit technical screencasts cleanly'
		preferred_provider: 'anthropic'
		preferred_model:    'claude-sonnet'
		capabilities:       ['creative', 'video']
		skills:             ['kdenlive']
		mcp_servers:        ['kdenlive-mcp']
		isolation:          'worktree'
	}
	saved := save_workspace_person(ws, valid, true) or {
		assert false, err.msg()
		panic(err)
	}
	assert saved.id == 'video-editor'
	assert os.is_file(os.join_path(ws, 'people', 'video-editor.json'))

	// Reject oversized (> 64 KiB) or secret-containing raw inputs.
	oversized := '{"spec":"agent-toolkit/person@1","id":"big","name":"Big","role":"r","goal":"' +
		'a'.repeat(max_person_file_bytes + 128) + '"}'
	if _ := validate_person_json_raw(oversized) {
		assert false, 'oversized person json must fail'
	}

	secret_payload := '{"spec":"agent-toolkit/person@1","id":"sec","name":"Sec","role":"r","goal":"g","api_key":"sk-secret"}'
	if _ := validate_person_json_raw(secret_payload) {
		assert false, 'secret fields inside person json must be rejected'
	}

	// Reject symlinks on read/write (O_NOFOLLOW).
	outside := people_test_temp_dir('veasel-people-outside')
	defer { os.rmdir_all(outside) or {} }
	outside_file := os.join_path(outside, 'escape.json')
	os.write_file(outside_file, '{"spec":"agent-toolkit/person@1","id":"escape","name":"X","role":"r","goal":"g"}') or {
		panic(err)
	}
	sym_target := os.join_path(ws, 'people', 'escape.json')
	os.symlink(outside_file, sym_target) or { panic(err) }
	if _ := get_workspace_person(ws, 'escape') {
		assert false, 'symlink person file must be rejected'
	}
}

fn test_people_munder_import_review_and_bindings_precedence() {
	ws := people_test_temp_dir('veasel-people-teamwork')
	defer { os.rmdir_all(ws) or {} }

	// Munder import always coerces review_required=true and auto_spawn=false.
	munder_json := '{"spec":"munder-difflin/hire@1","name":"Dante","role":"community-manager","goal":"Manage OSS releases","character":"dwight","accent":"#ff6600","skills":["social-studio"],"ignored_secret_hint":"nope"}'
	review := review_munder_hire_payload(munder_json) or {
		assert false, err.msg()
		panic(err)
	}
	assert review.person.spec == person_spec_id
	assert review.person.import_source != none
	imp := review.person.import_source or { panic('missing import_source') }
	assert imp.review_required == true
	assert imp.auto_spawn == false
	assert imp.auto_install == false
	assert imp.live_sync == false
	assert 'ignored_secret_hint' in review.ignored

	save_workspace_person(ws, review.person, true) or {
		assert false, err.msg()
		panic(err)
	}
	// Add a second person with the same role so step 3 is ambiguous, forcing step 2 bindings!
	_ = save_workspace_person(ws, Person{
		spec:               person_spec_id
		id:                 'cm-backup'
		name:               'Clara'
		role:               'community-manager'
		goal:               'Backup CM'
		preferred_provider: 'openai'
		preferred_model:    'gpt-5'
	}, true) or {
		assert false, err.msg()
		panic(err)
	}

	// Step 4: Without binding and with 2 compatible people, resolves to ephemeral specialist.
	ephem := resolve_teamwork_person(ws, 'community-manager', '') or {
		assert false, err.msg()
		panic(err)
	}
	assert ephem.ephemeral == true
	assert ephem.person_id == ''

	// Step 2: Configure bindings.yaml -> resolves to bound person.
	bindings := save_workspace_person_bindings(ws, {
		'community-manager': review.person.id
	}) or {
		assert false, err.msg()
		panic(err)
	}
	assert bindings.len == 1
	assert bindings[0].person_id == review.person.id

	bound := resolve_teamwork_person(ws, 'community-manager', '') or {
		assert false, err.msg()
		panic(err)
	}
	assert bound.ephemeral == false
	assert bound.person_id == review.person.id

	// Step 1: Explicit person overrides bindings.
	explicit := resolve_teamwork_person(ws, 'community-manager', 'cm-backup') or {
		assert false, err.msg()
		panic(err)
	}
	assert explicit.person_id == 'cm-backup'
	assert explicit.provider == 'openai'

	// Explicit archived person fails closed.
	_ = save_workspace_person(ws, Person{
		spec:     person_spec_id
		id:       'cm-backup'
		name:     'Clara'
		role:     'community-manager'
		goal:     'Backup CM'
		archived: true
	}, false) or { panic(err) }
	if _ := resolve_teamwork_person(ws, 'community-manager', 'cm-backup') {
		assert false, 'explicit archived person must fail closed'
	}
}

fn test_people_sessions_lifecycle_and_startup_recovery() {
	ws := people_test_temp_dir('veasel-people-sessions')
	data_dir := people_test_temp_dir('veasel-people-db')
	defer { os.rmdir_all(ws) or {} }
	defer { os.rmdir_all(data_dir) or {} }

	db_path := os.join_path(data_dir, 'veasel.db')
	mut store := open_store(db_path) or {
		assert false, err.msg()
		panic(err)
	}
	sess := PersonSession{
		id:         'ps-1'
		workspace:  os.real_path(ws)
		person_id:  'dante'
		person:     'Dante'
		role:       'community-manager'
		project_id: 'veasel'
		cwd:        os.real_path(ws)
		provider:   'anthropic'
		model:      'claude-sonnet'
		pty_id:     'pty-123'
		status:     'launching'
		started_at: '2026-01-01T00:00:00Z'
	}
	store.insert_person_session(sess) or {
		assert false, err.msg()
		panic(err)
	}
	running := store.update_person_session_status('ps-1', 'running', 0, '') or {
		assert false, err.msg()
		panic(err)
	}
	assert running.status == 'running'

	// Reopen store -> interrupted recovery transitions launching/running sessions to interrupted.
	store.close()
	mut reopened := open_store(db_path) or {
		assert false, err.msg()
		panic(err)
	}
	defer { reopened.close() or {} }
	got := reopened.get_person_session('ps-1') or {
		assert false, err.msg()
		panic(err)
	}
	assert got.status == 'interrupted'
	assert got.ended_at.len > 0

	// Terminal state transitions fail closed.
	if _ := reopened.update_person_session_status('ps-1', 'running', 0, '') {
		assert false, 'interrupted -> running must be rejected'
	}
}

fn test_people_accepts_notes_and_namespaced_skill_refs() {
	ws := people_test_temp_dir('veasel-people-notes')
	defer { os.rmdir_all(ws) or {} }
	people_dir := os.join_path(ws, 'people')
	os.mkdir_all(people_dir, mode: 0o700) or { panic(err) }

	raw := '{
  "spec": "agent-toolkit/person@1",
  "id": "creative-director",
  "name": "Creative Director",
  "role": "creative-director",
  "definition_id": "creative-director",
  "goal": "Own creative briefs and native editable project quality.",
  "notes": "Primary Creative Studio collaborator. Hands off to community-manager.",
  "archived": false,
  "avatar": {
    "character": "creative-director",
    "accent": "#E07A5F"
  },
  "capabilities": ["creative:orchestration"],
  "skills": ["creative/creative-studio"],
  "mcp_servers": ["kdenlive"],
  "isolation": "inherited"
}'
	os.write_file(os.join_path(people_dir, 'creative-director.json'), raw) or { panic(err) }
	people := list_workspace_people(ws) or {
		assert false, err.msg()
		panic(err)
	}
	assert people.len == 1
	assert people[0].id == 'creative-director'
	assert people[0].notes.contains('Primary Creative Studio collaborator')
	assert people[0].skills == ['creative/creative-studio']
}
