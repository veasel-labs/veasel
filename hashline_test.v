module main

import json2
import os
import uuid

fn test_hashline_compute_tag_is_deterministic_and_eol_invariant() {
	t1 := hashline_compute_tag('fn main() {')
	t2 := hashline_compute_tag('fn main() {\r\n')
	t3 := hashline_compute_tag('fn main() {\n')
	assert t1.len == 4
	assert t1 == t2
	assert t1 == t3
	assert t1 != hashline_compute_tag('fn main() { }')
}

fn test_hashline_parse_anchor_validates_format() {
	line, tag := hashline_parse_anchor(' 12#A3f0 ') or { panic(err) }
	assert line == 12
	assert tag == 'a3f0'
	short_line, short_tag := hashline_parse_anchor('3#ab') or { panic(err) }
	assert short_line == 3
	assert short_tag == 'ab'
	for bad in ['', '12', '#abcd', '0#abcd', 'abc#abcd', '1#a', '1#abcde', '1#zzzz'] {
		if _, _ := hashline_parse_anchor(bad) {
			assert false, 'expected parse failure for ${bad}'
		}
	}
}

fn test_hashline_edits_apply_and_reject_stale_hashes() {
	original := 'alpha\nbeta\ngamma\ndelta\n'
	a1 := '1#${hashline_compute_tag('alpha')}'
	a2 := '2#${hashline_compute_tag('beta')}'
	a3 := '3#${hashline_compute_tag('gamma')}'
	a4 := '4#${hashline_compute_tag('delta')}'

	updated := apply_hashline_edits(original, [
		HashlineEditOp{
			op:           'set_line'
			start_anchor: a1
			new_text:     'ALPHA'
		},
		HashlineEditOp{
			op:           'replace_lines'
			start_anchor: a2
			end_anchor:   a3
			new_text:     'BETA_GAMMA'
		},
		HashlineEditOp{
			op:           'insert_after'
			start_anchor: a4
			new_text:     'epsilon'
		},
	]) or { panic(err) }
	assert updated == 'ALPHA\nBETA_GAMMA\ndelta\nepsilon\n'

	// Stale hash rejection produces clear line-mismatch feedback.
	if _ := apply_hashline_edits(original, [
		HashlineEditOp{
			op:           'set_line'
			start_anchor: '2#0000'
			new_text:     'nope'
		},
	]) {
		assert false, 'stale hash must be rejected'
	} else {
		assert err.msg().contains('hashline mismatch at line 2')
		assert err.msg().contains('expected 2#0000')
		assert err.msg().contains('got ${a2}')
	}

	// Overlapping edits must fail cleanly.
	if _ := apply_hashline_edits(original, [
		HashlineEditOp{
			op:           'replace_lines'
			start_anchor: a1
			end_anchor:   a3
			new_text:     'x'
		},
		HashlineEditOp{
			op:           'set_line'
			start_anchor: a2
			new_text:     'y'
		},
	]) {
		assert false, 'overlapping edits must fail'
	} else {
		assert err.msg().contains('overlapping')
	}
}

fn test_workspace_hashline_read_edit_and_batch_integration() {
	root := os.join_path(os.temp_dir(), 'veasel-hashline-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	os.write_file(os.join_path(root, 'a.txt'), 'one\ntwo\nthree\n') or { panic(err) }
	os.write_file(os.join_path(root, 'b.txt'), 'four\nfive\n') or { panic(err) }

	annotated := workspace_file_with_options(root, 'a.txt', true) or { panic(err) }
	t2 := hashline_compute_tag('two')
	assert annotated.content.contains('2#${t2}: two\n')

	ranged := workspace_file_range_with_options(root, 'a.txt', 2, 2, true) or { panic(err) }
	assert ranged.content == '2#${t2}: two\n3#${hashline_compute_tag('three')}: three\n'

	// Batch read across multiple files including an error item.
	batch := workspace_read_batch(root, [
		WorkspaceBatchReadRequest{ path: 'a.txt', start_line: 2, line_count: 1, hash_anchors: true },
		WorkspaceBatchReadRequest{ path: 'b.txt', hash_anchors: true },
		WorkspaceBatchReadRequest{ path: 'missing.txt' },
	]) or { panic(err) }
	assert batch.results.len == 3
	assert batch.results[0].content == '2#${t2}: two\n'
	assert batch.results[1].content.contains('1#${hashline_compute_tag('four')}: four\n')
	assert batch.results[2].error.len > 0

	// Agent workspace_propose_file_edit with edits array.
	args := json2.decode[map[string]json2.Any]('{"path":"a.txt","edits":[{"op":"set_line","start_anchor":"2#${t2}","new_text":"TWO"}]}') or {
		panic(err)
	}
	draft := prepare_agent_workspace_edit_for_tool(root, 'workspace_propose_file_edit', args) or {
		panic(err)
	}
	assert draft.content == 'one\nTWO\nthree\n'
	assert draft.diff.contains('-two')
	assert draft.diff.contains('+TWO')
}
