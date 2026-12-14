module main

import os

fn test_changeset_validation_sorting_and_atomicity() {
	mut buf := new_text_buffer('alpha beta gamma') or { panic(err) }

	// Unsorted non-overlapping edits should be sorted and applied atomically.
	cs := new_changeset(buf.len_bytes(), [
		TextEdit{
			start_byte: 11
			end_byte:   16
			new_text:   'GAMMA'
		},
		TextEdit{
			start_byte: 0
			end_byte:   5
			new_text:   'ALPHA'
		},
	]) or { panic(err) }
	inv := cs.apply(mut buf) or { panic(err) }
	assert buf.text() == 'ALPHA beta GAMMA'
	assert buf.version() == 1

	// Applying the inverse restores exact original text.
	inv.apply(mut buf) or { panic(err) }
	assert buf.text() == 'alpha beta gamma'

	// Overlapping edits must be rejected.
	if _ := new_changeset(buf.len_bytes(), [
		TextEdit{
			start_byte: 0
			end_byte:   6
			new_text:   'x'
		},
		TextEdit{
			start_byte: 5
			end_byte:   10
			new_text:   'y'
		},
	])
	{
		assert false, 'expected overlapping edits to be rejected'
	}
}

fn test_multicursor_insert_delete_and_selection_mapping() {
	mut doc := new_editor_document('foo bar\nfoo baz\nfoo qux') or { panic(err) }

	// Place 3 cursors right after each "foo" (offsets 3, 11, 19).
	sel := new_selection([
		SelectionRange{
			anchor: 3
			head:   3
		},
		SelectionRange{
			anchor: 11
			head:   11
		},
		SelectionRange{
			anchor: 19
			head:   19
		},
	], 0) or { panic(err) }
	doc.set_selection(sel) or { panic(err) }

	tx_ins := transaction_insert_at_cursors(&doc.buffer, doc.selection, '_v2') or { panic(err) }
	doc.apply(tx_ins) or { panic(err) }
	assert doc.buffer.text() == 'foo_v2 bar\nfoo_v2 baz\nfoo_v2 qux'
	assert doc.selection.ranges == [
		SelectionRange{
			anchor: 6
			head:   6
		},
		SelectionRange{
			anchor: 17
			head:   17
		},
		SelectionRange{
			anchor: 28
			head:   28
		},
	]

	// Select each "_v2" across all 3 lines and delete simultaneously.
	del_sel := new_selection([
		SelectionRange{
			anchor: 3
			head:   6
		},
		SelectionRange{
			anchor: 14
			head:   17
		},
		SelectionRange{
			anchor: 25
			head:   28
		},
	], 1) or { panic(err) }
	doc.set_selection(del_sel) or { panic(err) }
	tx_del := transaction_delete_selections(&doc.buffer, doc.selection) or { panic(err) }
	doc.apply(tx_del) or { panic(err) }
	assert doc.buffer.text() == 'foo bar\nfoo baz\nfoo qux'
	assert doc.selection.ranges == [
		SelectionRange{
			anchor: 3
			head:   3
		},
		SelectionRange{
			anchor: 11
			head:   11
		},
		SelectionRange{
			anchor: 19
			head:   19
		},
	]
	assert doc.selection.primary == 1
}

fn test_undo_redo_roundtrips_and_redo_invalidation() {
	mut doc := new_editor_document('hello') or { panic(err) }
	assert !doc.can_undo()
	assert !doc.can_redo()
	assert !doc.is_dirty()

	// Edit 1: "hello" -> "hello world"
	tx1 := new_transaction(&doc.buffer, [
		TextEdit{
			start_byte: 5
			end_byte:   5
			new_text:   ' world'
		},
	]) or { panic(err) }
	doc.apply(tx1) or { panic(err) }
	assert doc.buffer.text() == 'hello world'
	assert doc.is_dirty()
	assert doc.can_undo()
	assert !doc.can_redo()

	// Edit 2: "hello world" -> "hello, world!"
	tx2 := new_transaction(&doc.buffer, [
		TextEdit{
			start_byte: 5
			end_byte:   5
			new_text:   ','
		},
		TextEdit{
			start_byte: 11
			end_byte:   11
			new_text:   '!'
		},
	]) or { panic(err) }
	doc.apply(tx2) or { panic(err) }
	assert doc.buffer.text() == 'hello, world!'

	// Undo Edit 2
	assert doc.undo() or { panic(err) }
	assert doc.buffer.text() == 'hello world'
	assert doc.can_redo()

	// Undo Edit 1 -> back to saved state, dirty must become false!
	assert doc.undo() or { panic(err) }
	assert doc.buffer.text() == 'hello'
	assert !doc.is_dirty()
	assert !doc.can_undo()
	assert doc.redo_depth() == 2

	// Redo Edit 1
	assert doc.redo() or { panic(err) }
	assert doc.buffer.text() == 'hello world'
	assert doc.is_dirty()
	assert doc.can_redo()

	// New edit invalidates remaining redo stack!
	tx3 := new_transaction(&doc.buffer, [
		TextEdit{
			start_byte: 11
			end_byte:   11
			new_text:   '?'
		},
	]) or { panic(err) }
	doc.apply(tx3) or { panic(err) }
	assert doc.buffer.text() == 'hello world?'
	assert !doc.can_redo()
	assert doc.redo_depth() == 0

	// Undo/redo roundtrip of Edit 3
	assert doc.undo() or { panic(err) }
	assert doc.buffer.text() == 'hello world'
	assert doc.redo() or { panic(err) }
	assert doc.buffer.text() == 'hello world?'
}

fn test_editor_session_manager_save_reload_confinement_and_multibuffer() {
	root := os.join_path(os.temp_dir(), 'veasel-editor-mgr-test-${os.getpid()}')
	os.mkdir_all(os.join_path(root, 'src')) or { panic(err) }
	defer {
		os.rmdir_all(root) or {}
	}
	file_a := os.join_path(root, 'src', 'a.v')
	file_b := os.join_path(root, 'src', 'b.v')
	os.write_file(file_a, 'line 0\nline 1\nline 2') or { panic(err) }
	os.write_file(file_b, 'fn helper() {}\nfn run() {}') or { panic(err) }

	mut mgr := new_editor_session_manager()

	// Path traversal and protected directories must be rejected.
	if _ := mgr.open_buffer('sess-1', root, '../outside.v', 0, 100) {
		assert false, 'expected parent traversal to fail'
	}
	if _ := mgr.open_buffer('sess-1', root, '.git/config', 0, 100) {
		assert false, 'expected protected .git path to fail'
	}

	// Open both workspace files.
	snap_a := mgr.open_buffer('sess-1', root, 'src/a.v', 0, 100) or { panic(err) }
	snap_b := mgr.open_buffer('sess-1', root, 'src/b.v', 0, 100) or { panic(err) }
	assert snap_a.lines == ['line 0', 'line 1', 'line 2']
	assert snap_b.lines == ['fn helper() {}', 'fn run() {}']

	// Edit buffer A and save to disk.
	edit_res := mgr.apply_edits(snap_a.buffer_id, u64(0), [
		TextEdit{
			start_byte: 0
			end_byte:   6
			new_text:   'LINE 0'
		},
	], none) or { panic(err) }
	assert edit_res.version == 1
	assert edit_res.dirty

	// Stale expected_version must fail with conflict.
	if _ := mgr.apply_edits(snap_a.buffer_id, u64(0), [
		TextEdit{
			start_byte: 0
			end_byte:   0
			new_text:   'x'
		},
	], none)
	{
		assert false, 'expected stale version conflict'
	}

	save_res := mgr.save(snap_a.buffer_id, false) or { panic(err) }
	assert !save_res.dirty
	assert os.read_file(file_a) or { panic(err) } == 'LINE 0\nline 1\nline 2'

	// External modification on disk -> reload_if_changed updates clean buffer.
	os.write_file(file_a, 'EXTERNAL\nline 1\nline 2') or { panic(err) }
	reload_res := mgr.reload_if_changed(snap_a.buffer_id, false) or { panic(err) }
	assert reload_res.reloaded
	after_reload := mgr.get_buffer(snap_a.buffer_id, 0, 10) or { panic(err) }
	assert after_reload.lines[0] == 'EXTERNAL'

	// MultiBuffer composes excerpts from both open buffers.
	mb := mgr.build_multibuffer_snapshot('sess-1', [
		Excerpt{
			buffer_id:  snap_a.buffer_id
			start_line: 0
			end_line:   2
			label:      'a-hunk'
		},
		Excerpt{
			buffer_id:  snap_b.buffer_id
			start_line: 0
			end_line:   1
			label:      'b-hunk'
		},
	], 0, 100) or { panic(err) }
	assert mb.total_lines == 3
	assert mb.lines[0].path == 'src/a.v'
	assert mb.lines[0].text == 'EXTERNAL'
	assert mb.lines[1].text == 'line 1'
	assert mb.lines[2].path == 'src/b.v'
	assert mb.lines[2].text == 'fn helper() {}'

	// Close buffers cleanly.
	mgr.close_buffer(snap_a.buffer_id) or { panic(err) }
	if _ := mgr.get_buffer(snap_a.buffer_id, 0, 10) {
		assert false, 'expected closed buffer lookup to fail'
	}
}

fn test_changeset_map_pos_pure_insert_touching_replace_and_utf8_selection_check() {
	// Pure insert at offset 5 ("AA") immediately followed by replace [5, 8) -> "BBB".
	cs := new_changeset(10, [
		TextEdit{
			start_byte: 5
			end_byte:   5
			new_text:   'AA'
		},
		TextEdit{
			start_byte: 5
			end_byte:   8
			new_text:   'BBB'
		},
	]) or { panic(err) }
	assert cs.map_pos(5, .before) == 5
	assert cs.map_pos(5, .after) == 10
	assert cs.map_pos(6, .before) == 7
	assert cs.map_pos(6, .after) == 10
	assert cs.map_pos(8, .before) == 10

	// new_transaction_with_selection must reject a post-edit selection landing inside a 4-byte emoji.
	buf := new_text_buffer('hi') or { panic(err) }
	bad_sel := single_cursor(4) // post-edit text is "hi😀" (6 bytes); byte 4 is inside '😀' (2..6)
	if _ := new_transaction_with_selection(&buf, [
		TextEdit{
			start_byte: 2
			end_byte:   2
			new_text:   '😀'
		},
	], bad_sel)
	{
		assert false, 'expected mid-UTF-8 post-edit selection to be rejected'
	}
	good_sel := single_cursor(6)
	tx := new_transaction_with_selection(&buf, [
		TextEdit{
			start_byte: 2
			end_byte:   2
			new_text:   '😀'
		},
	], good_sel) or { panic(err) }
	assert tx.changes.len_after == 6
}
