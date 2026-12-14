module main

import os
import uuid

fn append_test_exchange(mut store Store, session_id string, user_msg string, assistant_msg string) {
	op_id := uuid.new_v4().str()
	_ = store.create_session_operation(session_id, op_id) or { panic(err) }
	_ = store.append_exchange(session_id, op_id, user_msg, assistant_msg, 'openai-compatible',
		'fixture', '', ProviderUsage{
			input_tokens:  12
			output_tokens: 8
			reported:      true
		}) or { panic(err) }
}

fn test_fork_session_at_turn_copies_exact_prefix_and_keeps_parent_immutable() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	root := store.create_session(SessionInput{
		title:              'Main session'
		directory:          '/tmp/tree-parent'
		preferred_provider: 'openai'
		preferred_model:    'gpt-5'
		permission_mode:    'accept-edits'
	}) or { panic(err) }
	append_test_exchange(mut store, root.id, 'u1', 'a1')
	append_test_exchange(mut store, root.id, 'u2', 'a2')
	append_test_exchange(mut store, root.id, 'u3', 'a3')

	branch := store.fork_session_at_turn(root.id, 2, 'try-cache') or { panic(err) }
	assert branch.id != root.id
	assert branch.parent_session_id == root.id
	assert branch.parent_turn_index == 2
	assert branch.branch_label == 'try-cache'
	assert branch.title == 'Main session [try-cache]'
	assert branch.directory == root.directory
	assert branch.preferred_provider == 'openai'
	assert branch.preferred_model == 'gpt-5'
	// Elevated permission mode is never inherited by forks.
	assert branch.permission_mode == 'ask'

	branch_msgs := store.messages_for_session(branch.id, 20) or { panic(err) }
	assert branch_msgs.len == 2
	assert branch_msgs[0].role == 'user'
	assert branch_msgs[0].content == 'u1'
	assert branch_msgs[1].role == 'assistant'
	assert branch_msgs[1].content == 'a1'

	// Forking at turn 0 creates a clean branch linked to the root with 0 messages.
	zero_branch := store.fork_session_at_turn(root.id, 0, 'fresh-start') or { panic(err) }
	assert zero_branch.parent_session_id == root.id
	assert zero_branch.parent_turn_index == 0
	assert (store.messages_for_session(zero_branch.id, 20) or { panic(err) }).len == 0

	// Mutating and rewinding the child branch must never mutate the parent.
	append_test_exchange(mut store, branch.id, 'branch-u2', 'branch-a2')
	_ = store.rewind_session(branch.id, SessionRewindInput{
		turn_index: 0
	}, '') or { panic(err) }

	parent_msgs := store.messages_for_session(root.id, 20) or { panic(err) }
	assert parent_msgs.len == 6
	assert parent_msgs[0].content == 'u1'
	assert parent_msgs[5].content == 'a3'
}

fn test_session_tree_multi_level_traversal_and_checkpoints() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	root := store.create_session(SessionInput{
		title:     'Root'
		directory: '/tmp/tree-multi'
	}) or { panic(err) }
	append_test_exchange(mut store, root.id, 'r-u1', 'r-a1')
	cp1 := '1111111111111111111111111111111111111111'
	_ = store.record_session_turn_checkpoint(root.id, 2, cp1, 'after-turn-1') or { panic(err) }
	append_test_exchange(mut store, root.id, 'r-u2', 'r-a2')
	cp2 := '2222222222222222222222222222222222222222'
	_ = store.record_session_turn_checkpoint(root.id, 4, cp2, 'after-turn-2') or { panic(err) }

	branch_a := store.fork_session_at_turn(root.id, 2, 'branch-a') or { panic(err) }
	assert branch_a.checkpoint_id == cp1
	append_test_exchange(mut store, branch_a.id, 'a-u2', 'a-a2')

	branch_b := store.fork_session_at_turn(root.id, 4, 'branch-b') or { panic(err) }
	assert branch_b.checkpoint_id == cp2

	leaf_a1 := store.fork_session_at_turn(branch_a.id, 4, 'deep-dive') or { panic(err) }

	// Query from leaf: must discover full ancestor chain and complete tree.
	from_leaf := store.get_session_tree(leaf_a1.id) or { panic(err) }
	assert from_leaf.root_session_id == root.id
	assert from_leaf.current_session_id == leaf_a1.id
	assert from_leaf.total_nodes == 4
	assert from_leaf.ancestors == [root.id, branch_a.id]
	assert from_leaf.root.id == root.id
	assert from_leaf.root.depth == 0
	assert from_leaf.root.turn_count == 4
	assert from_leaf.root.status == 'completed'
	assert !from_leaf.root.is_current
	assert from_leaf.root.checkpoint_ids == [cp1, cp2]
	assert from_leaf.root.children.len == 2

	node_a := from_leaf.root.children[0]
	assert node_a.id == branch_a.id
	assert node_a.branch_label == 'branch-a'
	assert node_a.parent_turn_index == 2
	assert node_a.turn_count == 4
	assert node_a.depth == 1
	assert node_a.checkpoint_ids == [cp1]
	assert node_a.children.len == 1

	node_leaf := node_a.children[0]
	assert node_leaf.id == leaf_a1.id
	assert node_leaf.branch_label == 'deep-dive'
	assert node_leaf.parent_turn_index == 4
	assert node_leaf.turn_count == 4
	assert node_leaf.status == 'idle'
	assert node_leaf.depth == 2
	assert node_leaf.is_current

	node_b := from_leaf.root.children[1]
	assert node_b.id == branch_b.id
	assert node_b.branch_label == 'branch-b'
	assert node_b.parent_turn_index == 4
	assert node_b.checkpoint_id == cp2
	assert cp1 in node_b.checkpoint_ids
	assert cp2 in node_b.checkpoint_ids

	// Query from root produces the same total_nodes with root marked current.
	from_root := store.get_session_tree(root.id) or { panic(err) }
	assert from_root.total_nodes == 4
	assert from_root.ancestors.len == 0
	assert from_root.root.is_current
}

fn test_fork_session_at_turn_rejects_invalid_inputs() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	root := store.create_session(SessionInput{
		title:     'Validation Root'
		directory: '/tmp/tree-validate'
	}) or { panic(err) }
	append_test_exchange(mut store, root.id, 'u1', 'a1')

	if _ := store.fork_session_at_turn(root.id, -1, 'neg') {
		assert false, 'negative turn_index must fail'
	}
	if _ := store.fork_session_at_turn(root.id, 3, 'too-far') {
		assert false, 'turn_index past message count must fail'
	}
	if _ := store.fork_session_at_turn('missing-session', 0, 'ok') {
		assert false, 'missing session must fail'
	}
	if _ := store.fork_session_at_turn(root.id, 2, 'bad\x07label') {
		assert false, 'control byte in branch label must fail'
	}
	if _ := store.fork_session_at_turn_with_checkpoint(root.id, 2, 'ok', 'not-a-hex-sha!') {
		assert false, 'invalid checkpoint id must fail'
	}
	if _ := store.get_session_tree('missing-session') {
		assert false, 'get_session_tree for missing session must fail'
	}
}

fn test_rewind_session_conversation_and_shadow_checkpoint_roundtrip() {
	tmp_root := os.join_path(os.temp_dir(), 'veasel-session-tree-test-${uuid.new_v4().str()}')
	ws := os.join_path(tmp_root, 'workspace')
	data_dir := os.join_path(tmp_root, 'data')
	os.mkdir_all(ws) or { panic(err) }
	os.mkdir_all(data_dir) or { panic(err) }
	defer {
		os.rmdir_all(tmp_root) or {}
	}

	db_path := os.join_path(data_dir, 'veasel.sqlite3')
	mut store := open_store(db_path) or { panic(err) }
	defer { store.close() or {} }

	session := store.create_session(SessionInput{
		title:     'Time-travel session'
		directory: ws
	}) or { panic(err) }

	// Turn 1 (messages 1..2) + shadow checkpoint v1
	os.write_file(os.join_path(ws, 'app.txt'), 'v1\n') or { panic(err) }
	cp1 := create_shadow_checkpoint(data_dir, ws, 'turn-1') or { panic(err) }
	append_test_exchange(mut store, session.id, 'write v1', 'wrote v1')
	_ = store.record_session_turn_checkpoint(session.id, 2, cp1.id, 'turn-1') or { panic(err) }

	// Turn 2 (messages 3..4) + shadow checkpoint v2
	os.write_file(os.join_path(ws, 'app.txt'), 'v2\n') or { panic(err) }
	cp2 := create_shadow_checkpoint(data_dir, ws, 'turn-2') or { panic(err) }
	append_test_exchange(mut store, session.id, 'write v2', 'wrote v2')
	_ = store.record_session_turn_checkpoint(session.id, 4, cp2.id, 'turn-2') or { panic(err) }

	// Turn 3 (messages 5..6) with broken workspace edit
	os.write_file(os.join_path(ws, 'app.txt'), 'v3-broken\n') or { panic(err) }
	append_test_exchange(mut store, session.id, 'break it', 'oops')

	// Invalid turn bounds and invalid checkpoint IDs must fail without mutating history.
	if _ := store.rewind_session(session.id, SessionRewindInput{ turn_index: -1 }, data_dir) {
		assert false, 'negative rewind turn_index must fail'
	}
	if _ := store.rewind_session(session.id, SessionRewindInput{ turn_index: 7 }, data_dir) {
		assert false, 'out-of-range rewind turn_index must fail'
	}
	if _ := store.rewind_session(session.id, SessionRewindInput{
		turn_index:         2
		checkpoint_id:      'deadbeefdeadbeefdeadbeefdeadbeefdeadbeef'
		restore_checkpoint: true
	}, data_dir)
	{
		assert false, 'unknown checkpoint id must fail'
	}
	assert (store.messages_for_session(session.id, 20) or { panic(err) }).len == 6

	// Active operation blocks rewind to avoid corrupting an in-flight turn.
	active_op := uuid.new_v4().str()
	_ = store.create_session_operation(session.id, active_op) or { panic(err) }
	if _ := store.rewind_session(session.id, SessionRewindInput{ turn_index: 2 }, data_dir) {
		assert false, 'rewind during active operation must fail'
	}
	store.record_session_turn_completion(session.id, active_op, 'cancelled', '', '', '') or {
		panic(err)
	}

	// Full time-travel rewind to turn 2 + restore shadow git checkpoint cp1.
	res := store.rewind_session(session.id, SessionRewindInput{
		turn_index:         2
		restore_checkpoint: true
	}, data_dir) or { panic(err) }
	assert res.session_id == session.id
	assert res.previous_turn_count == 6
	assert res.rewound_turn_count == 2
	assert res.removed_messages == 4
	assert res.checkpoint_restored
	assert res.restored_checkpoint_id == cp1.id
	assert res.safety_checkpoint_id.len >= 7

	// Workspace file is restored to v1 and conversation has only the first 2 messages.
	restored_file := os.read_file(os.join_path(ws, 'app.txt')) or { panic(err) }
	assert restored_file == 'v1\n'
	remaining := store.messages_for_session(session.id, 20) or { panic(err) }
	assert remaining.len == 2
	assert remaining[0].content == 'write v1'
	assert remaining[1].content == 'wrote v1'

	// Checkpoints beyond turn 2 were pruned while turn 2 checkpoint remains.
	tree := store.get_session_tree(session.id) or { panic(err) }
	assert tree.root.turn_count == 2
	assert tree.root.checkpoint_ids == [cp1.id]

	// Rewind all the way to turn 0 (conversation-only).
	zero_res := store.rewind_session(session.id, SessionRewindInput{
		turn_index: 0
	}, data_dir) or { panic(err) }
	assert zero_res.previous_turn_count == 2
	assert zero_res.rewound_turn_count == 0
	assert zero_res.removed_messages == 2
	assert !zero_res.checkpoint_restored
	assert (store.messages_for_session(session.id, 20) or { panic(err) }).len == 0
}

fn test_rewind_explicit_checkpoint_enforces_lineage_and_workspace_active_op_guard() {
	tmp_root := os.join_path(os.temp_dir(), 'veasel-session-tree-sec-${uuid.new_v4().str()}')
	ws := os.join_path(tmp_root, 'workspace')
	data_dir := os.join_path(tmp_root, 'data')
	os.mkdir_all(ws) or { panic(err) }
	os.mkdir_all(data_dir) or { panic(err) }
	defer {
		os.rmdir_all(tmp_root) or {}
	}

	db_path := os.join_path(data_dir, 'veasel.sqlite3')
	mut store := open_store(db_path) or { panic(err) }
	defer { store.close() or {} }

	root := store.create_session(SessionInput{
		title:     'Root Session'
		directory: ws
	}) or { panic(err) }
	os.write_file(os.join_path(ws, 'state.txt'), 'root-v1\n') or { panic(err) }
	cp_root := create_shadow_checkpoint(data_dir, ws, 'root-v1') or { panic(err) }
	append_test_exchange(mut store, root.id, 'root u1', 'root a1')
	_ = store.record_session_turn_checkpoint(root.id, 2, cp_root.id, 'root-v1') or { panic(err) }

	// Unrelated session sharing the same workspace with its own checkpoint.
	unrelated := store.create_session(SessionInput{
		title:     'Unrelated Session'
		directory: ws
	}) or { panic(err) }
	os.write_file(os.join_path(ws, 'state.txt'), 'unrelated-v1\n') or { panic(err) }
	cp_unrelated := create_shadow_checkpoint(data_dir, ws, 'unrelated-v1') or { panic(err) }
	append_test_exchange(mut store, unrelated.id, 'unrel u1', 'unrel a1')
	_ = store.record_session_turn_checkpoint(unrelated.id, 2, cp_unrelated.id, 'unrelated-v1') or {
		panic(err)
	}

	// Fork sibling and child from root at turn 2.
	sibling := store.fork_session_at_turn(root.id, 2, 'sibling') or { panic(err) }
	os.write_file(os.join_path(ws, 'state.txt'), 'sibling-v2\n') or { panic(err) }
	cp_sibling := create_shadow_checkpoint(data_dir, ws, 'sibling-v2') or { panic(err) }
	append_test_exchange(mut store, sibling.id, 'sib u2', 'sib a2')
	_ = store.record_session_turn_checkpoint(sibling.id, 4, cp_sibling.id, 'sibling-v2') or {
		panic(err)
	}

	child := store.fork_session_at_turn(root.id, 2, 'child') or { panic(err) }
	os.write_file(os.join_path(ws, 'state.txt'), 'child-v2\n') or { panic(err) }
	append_test_exchange(mut store, child.id, 'child u2', 'child a2')

	// Explicit checkpoint from unrelated session MUST be rejected.
	if _ := store.rewind_session(child.id, SessionRewindInput{
		turn_index:         2
		checkpoint_id:      cp_unrelated.id
		restore_checkpoint: true
	}, data_dir)
	{
		assert false, 'unrelated session checkpoint must be rejected'
	}

	// Explicit checkpoint from sibling branch (not an ancestor) MUST be rejected.
	if _ := store.rewind_session(child.id, SessionRewindInput{
		turn_index:         2
		checkpoint_id:      cp_sibling.id
		restore_checkpoint: true
	}, data_dir)
	{
		assert false, 'sibling branch checkpoint must be rejected'
	}
	assert (store.messages_for_session(child.id, 20) or { panic(err) }).len == 4
	assert (os.read_file(os.join_path(ws, 'state.txt')) or { panic(err) }) == 'child-v2\n'

	// Active operation on another session in the SAME workspace blocks shadow restore.
	other_op := uuid.new_v4().str()
	_ = store.create_session_operation(unrelated.id, other_op) or { panic(err) }
	if _ := store.rewind_session(child.id, SessionRewindInput{
		turn_index:         2
		checkpoint_id:      cp_root.id
		restore_checkpoint: true
	}, data_dir)
	{
		assert false, 'workspace shadow restore must be blocked while another session in the workspace is active'
	}
	assert (store.messages_for_session(child.id, 20) or { panic(err) }).len == 4
	assert (os.read_file(os.join_path(ws, 'state.txt')) or { panic(err) }) == 'child-v2\n'

	// Once the other session's operation finishes, rewinding child to ancestor cp_root succeeds.
	store.record_session_turn_completion(unrelated.id, other_op, 'cancelled', '', '', '') or {
		panic(err)
	}
	res := store.rewind_session(child.id, SessionRewindInput{
		turn_index:         2
		checkpoint_id:      cp_root.id
		restore_checkpoint: true
	}, data_dir) or { panic(err) }
	assert res.checkpoint_restored
	assert res.restored_checkpoint_id == cp_root.id
	assert res.rewound_turn_count == 2
	assert (os.read_file(os.join_path(ws, 'state.txt')) or { panic(err) }) == 'root-v1\n'
}

fn test_session_tree_routes_and_capability_wired() {
	api_meta := os.read_file('api_metadata.v') or { panic(err) }
	assert api_meta.contains("'session_tree'")
	api_src := os.read_file('api.v') or { panic(err) }
	assert api_src.contains("@['/v1/sessions/:id/fork'; post]")
	assert api_src.contains("@['/v1/sessions/:id/tree'; get]")
	assert api_src.contains("@['/v1/sessions/:id/rewind'; post]")
	assert api_src.contains('turn_lock.try_wait()')
}
