module main

import os
import uuid

fn test_shadow_checkpoint_create_list_restore_without_touching_user_git() {
	base := os.join_path(os.temp_dir(), 'veasel-shadow-ckpt-${uuid.new_v4().str()}')
	ws := os.join_path(base, 'repo')
	data_dir := os.join_path(base, 'data')
	os.mkdir_all(ws) or { panic(err) }
	os.mkdir_all(data_dir) or { panic(err) }
	defer {
		os.rmdir_all(base) or {}
	}

	// Create a real user file (no user .git required, and if .git exists it stays untouched)
	os.mkdir_all(os.join_path(ws, '.git')) or { panic(err) }
	os.write_file(os.join_path(ws, '.git', 'SENTINEL'), 'untouched-user-git\n') or { panic(err) }
	file_a := os.join_path(ws, 'app.txt')
	os.write_file(file_a, 'version 1\n') or { panic(err) }

	cp1 := create_shadow_checkpoint(data_dir, ws, 'initial-state') or { panic(err) }
	assert valid_shadow_checkpoint_id(cp1.id)
	assert cp1.label == 'initial-state'

	// Mutate workspace file
	os.write_file(file_a, 'version 2 broken experiment\n') or { panic(err) }
	cp2 := create_shadow_checkpoint(data_dir, ws, 'experiment') or { panic(err) }
	assert cp2.id != cp1.id

	listed := list_shadow_checkpoints(data_dir, ws, 10) or { panic(err) }
	assert listed.len == 2
	assert listed[0].id == cp2.id
	assert listed[1].id == cp1.id

	// Restore back to cp1 -> creates reversible safety checkpoint + restores file_a
	restored := restore_shadow_checkpoint(data_dir, ws, cp1.id) or { panic(err) }
	assert restored.restored_id == cp1.id
	assert valid_shadow_checkpoint_id(restored.safety_checkpoint)
	assert (os.read_file(file_a) or { '' }) == 'version 1\n'

	// Verify user .git was completely untouched
	assert (os.read_file(os.join_path(ws, '.git', 'SENTINEL')) or { '' }) == 'untouched-user-git\n'

	// Verify we can even undo the restore by restoring the safety checkpoint!
	_ = restore_shadow_checkpoint(data_dir, ws, restored.safety_checkpoint) or { panic(err) }
	assert (os.read_file(file_a) or { '' }) == 'version 2 broken experiment\n'
}

fn test_shadow_checkpoint_help_registered() {
	assert command_help('checkpoint').starts_with('Usage: veasel checkpoint <create|list|restore|prune>')
}
