module main

import crypto.sha256
import json2
import os
import time

const default_tool_output_spill_bytes = 8_192
const min_tool_output_spill_bytes = 1_024
const max_tool_output_spill_bytes = 262_144
const max_tool_output_spill_files = 64
const tool_output_spill_dir_name = '.veasel'
const tool_output_spill_subdir_name = 'tool-outputs'
const tool_output_spill_preview_bytes = 1_536
const tool_output_spill_preview_lines = 25

fn configured_tool_output_spill_bytes() int {
	raw := os.getenv_opt('VEASEL_TOOL_OUTPUT_SPILL_BYTES') or {
		return default_tool_output_spill_bytes
	}
	parsed := raw.trim_space().int()
	if parsed < min_tool_output_spill_bytes {
		return min_tool_output_spill_bytes
	}
	if parsed > max_tool_output_spill_bytes {
		return max_tool_output_spill_bytes
	}
	return parsed
}

fn tool_output_spill_eligible(tool_name string, call_arguments string) bool {
	if tool_name in ['workspace_propose_file_edit', 'workspace_propose_file_content', 'subagent_run',
		'subagent_wait'] {
		return false
	}
	if tool_name == 'workspace_read_file' {
		fields := json2.decode[map[string]json2.Any](call_arguments) or {
			map[string]json2.Any{}
		}
		// Never re-spill paged reads or reads inspecting previously spilled outputs.
		if start_val := fields['start_line'] {
			if start_val.int() > 0 {
				return false
			}
		}
		if path := string_tool_argument(fields, 'path') {
			mut clean := path.replace('\\', '/')
			for clean.starts_with('./') {
				clean = clean[2..]
			}
			clean = clean.trim_left('/')
			if clean.starts_with('${tool_output_spill_dir_name}/${tool_output_spill_subdir_name}/') {
				return false
			}
		}
	}
	return true
}

fn sanitize_tool_spill_id(raw string) string {
	mut out := []u8{cap: 64}
	for ch in raw.bytes() {
		if (ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`) || (ch >= `0` && ch <= `9`)
			|| ch == `_` || ch == `-` {
			out << ch
			if out.len >= 48 {
				break
			}
		} else if out.len > 0 && out[out.len - 1] != `-` {
			out << `-`
			if out.len >= 48 {
				break
			}
		}
	}
	clean := out.bytestr().trim('-')
	if clean.len == 0 {
		return 'output'
	}
	return clean
}

fn ensure_confined_tool_spill_dir(canonical_root string) !string {
	veasel_dir := os.join_path(canonical_root, tool_output_spill_dir_name)
	if os.is_link(veasel_dir) {
		return error('tool spill directory cannot traverse a symlink')
	}
	if !os.exists(veasel_dir) {
		os.mkdir_all(veasel_dir)!
	} else if !os.is_dir(veasel_dir) {
		return error('tool spill parent is not a directory')
	}
	outputs_dir := os.join_path(veasel_dir, tool_output_spill_subdir_name)
	if os.is_link(outputs_dir) {
		return error('tool spill outputs directory cannot traverse a symlink')
	}
	if !os.exists(outputs_dir) {
		os.mkdir_all(outputs_dir)!
	} else if !os.is_dir(outputs_dir) {
		return error('tool spill outputs path is not a directory')
	}
	resolved := os.real_path(outputs_dir)
	if !path_is_within(canonical_root, resolved) {
		return error('tool spill directory escapes workspace root')
	}
	return resolved
}

fn prune_tool_spill_directory(outputs_dir string, keep_limit int) {
	if keep_limit < 1 {
		return
	}
	entries := os.ls(outputs_dir) or { return }
	mut files := []string{}
	for name in entries {
		if name.ends_with('.txt') && !name.starts_with('.') {
			full := os.join_path(outputs_dir, name)
			if os.is_file(full) && !os.is_link(full) {
				files << name
			}
		}
	}
	if files.len <= keep_limit {
		return
	}
	files.sort()
	excess := files.len - keep_limit
	for i in 0 .. excess {
		os.rm(os.join_path(outputs_dir, files[i])) or {}
	}
}

fn count_text_lines(text string) int {
	if text.len == 0 {
		return 0
	}
	mut lines := 1
	for i, ch in text {
		if ch == `\n` && i + 1 < text.len {
			lines++
		}
	}
	return lines
}

fn utf8_safe_prefix(value string, max_bytes int) string {
	if max_bytes <= 0 || value.len == 0 {
		return ''
	}
	if value.len <= max_bytes {
		return value
	}
	mut end := max_bytes
	for end > 0 && (value[end] & 0xc0) == 0x80 {
		end--
	}
	return value[..end]
}

fn utf8_safe_suffix(value string, max_bytes int) string {
	if max_bytes <= 0 || value.len == 0 {
		return ''
	}
	if value.len <= max_bytes {
		return value
	}
	mut start := value.len - max_bytes
	for start < value.len && (value[start] & 0xc0) == 0x80 {
		start++
	}
	return value[start..]
}

fn format_tool_spill_head(text string) string {
	mut taken_lines := []string{cap: tool_output_spill_preview_lines}
	mut bytes := 0
	for line in text.split_into_lines() {
		if taken_lines.len >= tool_output_spill_preview_lines {
			break
		}
		if bytes + line.len + 1 > tool_output_spill_preview_bytes && taken_lines.len > 0 {
			break
		}
		clipped := utf8_safe_prefix(line, tool_output_spill_preview_bytes)
		taken_lines << clipped
		bytes += clipped.len + 1
	}
	return taken_lines.join('\n')
}

fn format_tool_spill_tail(text string) string {
	lines := text.split_into_lines()
	if lines.len == 0 {
		return ''
	}
	mut rev_lines := []string{cap: tool_output_spill_preview_lines}
	mut bytes := 0
	for idx := lines.len - 1; idx >= 0; idx-- {
		if rev_lines.len >= tool_output_spill_preview_lines {
			break
		}
		line := lines[idx]
		if bytes + line.len + 1 > tool_output_spill_preview_bytes && rev_lines.len > 0 {
			break
		}
		clipped := utf8_safe_suffix(line, tool_output_spill_preview_bytes)
		rev_lines << clipped
		bytes += clipped.len + 1
	}
	rev_lines.reverse_in_place()
	return rev_lines.join('\n')
}

fn spill_oversized_tool_output(root string, tool_name string, call_id string, result string,
	threshold_bytes int) string {
	threshold := if threshold_bytes > 0 {
		threshold_bytes
	} else {
		default_tool_output_spill_bytes
	}
	if result.len <= threshold {
		return result
	}
	canonical_root := canonical_workspace_root(root) or { return result }
	outputs_dir := ensure_confined_tool_spill_dir(canonical_root) or { return result }
	digest := sha256.hexhash('${tool_name}:${call_id}:${result.len}:${time.now().unix_micro()}')[..12]
	stamp := '${time.now().unix():012d}'
	safe_id := sanitize_tool_spill_id(if call_id.len > 0 { call_id } else { tool_name })
	file_name := '${stamp}-${safe_id}-${digest}.txt'
	target_path := os.join_path(outputs_dir, file_name)
	tmp_path := os.join_path(outputs_dir, '.tmp-${file_name}')
	os.write_file(tmp_path, result) or {
		os.rm(tmp_path) or {}
		return result
	}
	os.mv(tmp_path, target_path) or {
		os.rm(tmp_path) or {}
		return result
	}
	prune_tool_spill_directory(outputs_dir, max_tool_output_spill_files)

	rel_path := '${tool_output_spill_dir_name}/${tool_output_spill_subdir_name}/${file_name}'
	total_lines := count_text_lines(result)
	head := format_tool_spill_head(result)
	tail := format_tool_spill_tail(result)
	omitted := if result.len > head.len + tail.len {
		result.len - head.len - tail.len
	} else {
		0
	}
	return '[tool_output_spilled]\ntool: ${tool_name}\ntotal_bytes: ${result.len}\ntotal_lines: ${total_lines}\noutput_file: ${rel_path}\nread_hint: workspace_read_file(path="${rel_path}", start_line=1, line_count=200)\n\n--- head ---\n${head}\n--- ... (${omitted} bytes omitted) ... ---\n--- tail ---\n${tail}'
}
