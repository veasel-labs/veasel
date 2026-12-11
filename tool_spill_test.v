module main

import os
import strings
import uuid

fn test_spill_oversized_tool_output_passes_through_under_threshold() {
	root := os.join_path(os.temp_dir(), 'veasel-spill-small-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	small := 'line1\nline2\n'
	assert spill_oversized_tool_output(root, 'workspace_propose_shell_command', 'call-1',
		small, 8192) == small
	assert !os.exists(os.join_path(root, '.veasel', 'tool-outputs'))
}

fn test_spill_oversized_tool_output_writes_file_and_supports_workspace_read_file() {
	root := os.join_path(os.temp_dir(), 'veasel-spill-large-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut sb := strings.new_builder(24_000)
	for i in 1 .. 350 {
		sb.writeln('line-${i:04d}: deterministic log payload abcdefghijklmnopqrstuvwxyz 0123456789')
	}
	payload := sb.str()
	assert payload.len > 8192

	summary := spill_oversized_tool_output(root, 'workspace_propose_shell_command', 'call/../../evil',
		payload, 8192)
	assert summary.len < payload.len
	assert summary.contains('[tool_output_spilled]')
	assert summary.contains('tool: workspace_propose_shell_command')
	assert summary.contains('total_bytes: ${payload.len}')
	assert summary.contains('output_file: .veasel/tool-outputs/')
	assert summary.contains('workspace_read_file(path=".veasel/tool-outputs/')
	assert summary.contains('line-0001:')
	assert summary.contains('line-0349:')

	marker := 'output_file: '
	idx := summary.index(marker) or { panic('missing output_file marker') }
	rest := summary[idx + marker.len..]
	rel_path := rest.split_into_lines()[0].trim_space()
	assert rel_path.starts_with('.veasel/tool-outputs/')
	assert !rel_path.contains('..')

	disk_content := os.read_file(os.join_path(root, rel_path)) or { panic(err) }
	assert disk_content == payload

	// Ranged read back via workspace_file_range works and is not eligible for re-spilling.
	ranged := workspace_file_range(root, rel_path, 300, 20) or { panic(err) }
	assert ranged.content.contains('line-0300:')
	assert !tool_output_spill_eligible('workspace_read_file', '{"path":"${rel_path}"}')
	assert !tool_output_spill_eligible('workspace_read_file', '{"path":"README.md","start_line":1,"line_count":10}')
	assert tool_output_spill_eligible('workspace_propose_shell_command', '{"command":"ls"}')
	assert !tool_output_spill_eligible('workspace_propose_file_edit', '{"path":"a.v"}')
}

fn test_spill_oversized_tool_output_prunes_old_files_and_skips_workspace_list() {
	root := os.join_path(os.temp_dir(), 'veasel-spill-prune-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(root, 'src')) or { panic(err) }
	os.write_file(os.join_path(root, 'src', 'app.v'), 'module main\n') or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	outputs_dir := os.join_path(root, '.veasel', 'tool-outputs')
	os.mkdir_all(outputs_dir) or { panic(err) }
	for i in 0 .. 70 {
		os.write_file(os.join_path(outputs_dir, '0000000000${i:02d}-old.txt'), 'old\n') or {
			panic(err)
		}
	}
	prune_tool_spill_directory(outputs_dir, 64)
	remaining := os.ls(outputs_dir) or { panic(err) }
	assert remaining.len == 64

	listed := workspace_files(root, 100) or { panic(err) }
	assert 'src/app.v' in listed.files
	assert !listed.files.any(it.contains('.veasel/tool-outputs'))
}
