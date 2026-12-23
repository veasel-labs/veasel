module main

import os
import encoding.utf8
import regex
import strings

const max_workspace_file_count = 5_000
const max_workspace_list_results = 500
const max_workspace_file_bytes = 512_000
const max_workspace_read_range_lines = 200
const max_workspace_read_range_bytes = 32_000
const max_workspace_read_batch_items = 12
const max_workspace_read_batch_total_bytes = 65_536
const max_workspace_search_bytes = 32_000_000
const max_workspace_search_results = 100
const max_workspace_query_bytes = 256
const ignored_workspace_directories = ['.git', '.hg', '.svn', 'node_modules', 'vendor', '.venv',
	'venv', 'target', 'dist', 'build', '.next', '.turbo', '.audit-private']

pub struct WorkspaceFileList {
pub:
	files     []string
	truncated bool
}

pub struct WorkspaceFileContent {
pub:
	path    string
	content string
}

pub struct WorkspaceFileRange {
pub:
	path        string
	start_line  int
	end_line    int
	total_lines int
	content     string
	truncated   bool
}

pub struct WorkspaceBatchReadRequest {
pub:
	path         string
	start_line   int
	line_count   int
	end_line     int
	hash_anchors bool
}

pub struct WorkspaceBatchReadEntry {
pub:
	path        string
	start_line  int    @[omitempty]
	end_line    int    @[omitempty]
	total_lines int    @[omitempty]
	content     string @[omitempty]
	truncated   bool   @[omitempty]
	error       string @[omitempty]
}

pub struct WorkspaceBatchReadResult {
pub:
	results   []WorkspaceBatchReadEntry
	truncated bool
}

struct WorkspaceRangeLineAppend {
	written   bool
	truncated bool
}

pub struct WorkspaceSearchMatch {
pub:
	path string
	line int
	text string
}

pub struct WorkspaceSearchResult {
pub mut:
	matches   []WorkspaceSearchMatch
	truncated bool
}

pub struct WorkspaceSearchOptions {
pub:
	case_sensitive bool = true
	whole_word     bool
	regex          bool
}

pub struct WorkspaceFsCreateInput {
pub:
	path    string
	kind    string
	content string @[omitempty]
}

pub struct WorkspaceFsRenameInput {
pub:
	from string
	to   string
}

pub struct WorkspaceFsDeleteInput {
pub:
	path string
}

pub struct WorkspaceFsResult {
pub:
	ok   bool
	path string
	kind string @[omitempty]
}

const max_workspace_raw_image_bytes = 10 * 1024 * 1024

pub struct WorkspaceFsRawResult {
pub:
	path         string
	content_type string @[json: 'content_type']
	bytes        []u8
}

struct WorkspaceRankedSearchMatch {
mut:
	match WorkspaceSearchMatch
	score int
}

struct WorkspaceWalker {
mut:
	root      string
	files     []string
	max_files int
	stopped   bool
}

fn (mut walker WorkspaceWalker) visit(path string, entry os.WalkDirEntry) os.WalkDirAction {
	if entry.err != none {
		walker.stopped = true
		return .proceed
	}
	if entry.is_dir {
		if path != walker.root && (entry.name in ignored_workspace_directories
			|| (entry.name == tool_output_spill_subdir_name
				&& os.file_name(os.dir(path)) == tool_output_spill_dir_name)) {
			return .skip_dir
		}
		return .proceed
	}
	if entry.typ != .regular || os.is_link(path) {
		return .proceed
	}
	if walker.files.len >= walker.max_files {
		walker.stopped = true
		return .stop
	}
	relative_path := os.path_rel(walker.root, path) or {
		walker.stopped = true
		return .proceed
	}
	walker.files << relative_path
	return .proceed
}

fn resolve_authorized_project_roots(store &Store, root string) []string {
	canonical_root := canonical_workspace_root(root) or { return []string{} }
	mut roots := [canonical_root]
	if store == unsafe { nil } {
		return roots
	}
	scope := resolve_directory_scope(store, canonical_root)
	if !scope.matched || scope.project_id.len == 0 {
		return roots
	}
	mut mutable_store := unsafe { store }
	proj := mutable_store.get_universal_project(scope.project_id) or { return roots }
	for r in proj.repositories {
		if r.path.trim_space().len == 0
			|| project_path_matches_denied_pattern(r.path, proj.denied_patterns) {
			continue
		}
		verified := mutable_store.verify_project_path_access(proj.id, r.path, false) or { continue }
		if os.is_dir(verified) && !os.is_link(verified) && verified !in roots {
			roots << verified
		}
	}
	for raw_dir in proj.directories {
		cand_d := if !os.is_abs_path(raw_dir) && proj.workspace.len > 0 {
			os.join_path(proj.workspace, raw_dir)
		} else {
			raw_dir
		}
		if cand_d.trim_space().len == 0
			|| project_path_matches_denied_pattern(cand_d, proj.denied_patterns) {
			continue
		}
		verified := mutable_store.verify_project_path_access(proj.id, cand_d, false) or { continue }
		if os.is_dir(verified) && !os.is_link(verified) && verified !in roots {
			roots << verified
		}
	}
	if proj.target.trim_space().len > 0
		&& !project_path_matches_denied_pattern(proj.target, proj.denied_patterns) {
		if verified := mutable_store.verify_project_path_access(proj.id, proj.target, false) {
			if os.is_dir(verified) && !os.is_link(verified) && verified !in roots {
				roots << verified
			}
		}
	}
	return roots
}

fn workspace_matching_authorized_root(resolved_path string, allowed_roots []string) ?string {
	for root in allowed_roots {
		clean_root := root.trim_right('/')
		if resolved_path == clean_root || resolved_path.starts_with(clean_root + '/') {
			return clean_root
		}
	}
	return none
}

fn workspace_resolve_target_in_roots(root string, requested_path string, allowed_roots []string, must_exist bool) !(string, string, string) {
	canonical_root := canonical_workspace_root(root)!
	if requested_path.len == 0 || requested_path.len > 4_096 || requested_path.contains('\x00') {
		return error('workspace path must be a non-empty valid path')
	}
	norm_req := requested_path.replace('\\', '/')
	if os.is_abs_path(norm_req) {
		if allowed_roots.len <= 1 {
			return error('workspace path must be a non-empty relative path')
		}
		for seg in norm_req.split('/') {
			if seg == '..' {
				return error('workspace path must not leave the selected root')
			}
			if seg in ignored_workspace_directories {
				return error('workspace path is ignored')
			}
		}
		// Match against an authorized root first so we can walk segments cleanly without symlinks.
		mut matched_root := ''
		for r in allowed_roots {
			clean_r := r.trim_right('/')
			if norm_req == clean_r || norm_req.starts_with(clean_r + '/') {
				matched_root = clean_r
				break
			}
		}
		if matched_root.len == 0 {
			return error('workspace path escapes the selected root')
		}
		rel := if norm_req == matched_root {
			'.'
		} else {
			norm_req[matched_root.len..].trim_left('/')
		}
		mut cur := matched_root
		for seg in rel.split('/') {
			if seg == '' || seg == '.' {
				continue
			}
			if seg == '..' || seg in ignored_workspace_directories {
				return error('workspace path is invalid or ignored')
			}
			cur = os.join_path(cur, seg)
			if os.is_link(cur) {
				return error('workspace path must not traverse symbolic links')
			}
		}
		if must_exist && !os.exists(cur) {
			return error('workspace file does not exist')
		}
		if os.exists(cur) {
			resolved := os.real_path(cur)
			if !path_is_within_or_equal(matched_root, resolved) {
				return error('workspace path escapes the selected root')
			}
		}
		return matched_root, rel, norm_req
	}
	mut clean_segs := []string{}
	for seg in norm_req.split('/') {
		if seg == '..' {
			return error('workspace path must not leave the selected root')
		}
		if seg == '' || seg == '.' {
			continue
		}
		if seg in ignored_workspace_directories {
			return error('workspace path is ignored')
		}
		clean_segs << seg
	}
	if clean_segs.len == 0 {
		return canonical_root, '.', '.'
	}
	first_path := os.join_path(canonical_root, clean_segs[0])
	if allowed_roots.len > 1 && os.is_link(first_path) {
		if !os.exists(first_path) {
			return error('workspace path does not exist')
		}
		link_target := os.real_path(first_path)
		matched_root := workspace_matching_authorized_root(link_target, allowed_roots) or {
			return error('workspace path escapes the selected root')
		}
		if matched_root == canonical_root {
			return error('workspace path must not traverse symbolic links')
		}
		mut cur := link_target
		for seg in clean_segs[1..] {
			cur = os.join_path(cur, seg)
			if os.is_link(cur) {
				return error('workspace path must not traverse symbolic links')
			}
		}
		if must_exist && !os.exists(cur) {
			return error('workspace file does not exist')
		}
		if os.exists(cur) {
			resolved := os.real_path(cur)
			if !path_is_within_or_equal(matched_root, resolved) {
				return error('workspace path escapes the selected root')
			}
		}
		rel_in_target := os.path_rel(matched_root, cur) or {
			return error('workspace path is invalid')
		}
		return matched_root, rel_in_target.replace('\\', '/'), clean_segs.join('/')
	}
	mut cur := canonical_root
	for seg in clean_segs {
		cur = os.join_path(cur, seg)
		if os.is_link(cur) {
			if os.exists(cur) && !path_is_within_or_equal(canonical_root, os.real_path(cur)) {
				return error('workspace file escapes the selected root')
			}
			return error('workspace path must not traverse symbolic links')
		}
	}
	if must_exist && !os.exists(cur) {
		return error('workspace file does not exist')
	}
	if os.exists(cur) {
		resolved := os.real_path(cur)
		if !path_is_within_or_equal(canonical_root, resolved) {
			return error('workspace path escapes the selected root')
		}
	}
	clean_rel := clean_segs.join('/')
	return canonical_root, clean_rel, clean_rel
}

fn path_is_within_or_equal(root string, candidate string) bool {
	clean_root := root.trim_right('/')
	return candidate == clean_root || path_is_within(clean_root, candidate)
}

fn workspace_files(root string, limit int) !WorkspaceFileList {
	return workspace_files_from(root, '.', limit)
}

fn workspace_files_from(root string, relative_directory string, limit int) !WorkspaceFileList {
	canonical_root := canonical_workspace_root(root)!
	return workspace_files_from_in_roots(canonical_root, relative_directory, limit, [canonical_root])
}

fn workspace_collect_files_in_roots(canonical_root string, relative_directory string, allowed_roots []string, include_sibling_roots bool) !([]string, bool) {
	eff_root, eff_rel, display_prefix := workspace_resolve_target_in_roots(canonical_root,
		relative_directory, allowed_roots, true)!
	start_path := if eff_rel == '.' { eff_root } else { os.join_path(eff_root, eff_rel) }
	if os.is_file(start_path) {
		resolved := resolve_workspace_file_path(eff_root, eff_rel)!
		_ = resolved
		return [display_prefix], false
	}
	if !os.is_dir(start_path) {
		return error('workspace directory does not exist')
	}
	mut walker := WorkspaceWalker{
		root:      eff_root
		max_files: max_workspace_file_count + 1
		files:     []string{cap: 256}
	}
	os.walk_dir(start_path, walker.visit)!
	mut out := []string{cap: walker.files.len}
	mut truncated := walker.stopped
	for f in walker.files {
		if eff_root == canonical_root {
			out << f
		} else if os.is_abs_path(display_prefix) {
			out << os.join_path(eff_root, f)
		} else {
			base_prefix := if display_prefix == '.' { '' } else { display_prefix.trim_right('/') }
			rel_inside := if eff_rel == '.' {
				f
			} else if f.starts_with(eff_rel + '/') {
				f[eff_rel.len + 1..]
			} else {
				f
			}
			out << if base_prefix.len > 0 { '${base_prefix}/${rel_inside}' } else { rel_inside }
		}
	}
	mut walked_symlink_repo := false
	if allowed_roots.len > 1 && eff_root == canonical_root && eff_rel == '.'
		&& out.len < max_workspace_file_count + 1 {
		entries := os.ls(canonical_root) or { []string{} }
		mut sorted_entries := entries.clone()
		sorted_entries.sort()
		for entry in sorted_entries {
			if entry == '.' || entry == '..' || entry in ignored_workspace_directories {
				continue
			}
			full := os.join_path(canonical_root, entry)
			if !os.is_link(full) || !os.is_dir(full) {
				continue
			}
			resolved_dir := os.real_path(full)
			if resolved_dir == canonical_root || resolved_dir !in allowed_roots {
				continue
			}
			walked_symlink_repo = true
			remaining := max_workspace_file_count + 1 - out.len
			if remaining <= 0 {
				truncated = true
				break
			}
			mut sub_walker := WorkspaceWalker{
				root:      resolved_dir
				max_files: remaining
				files:     []string{cap: 128}
			}
			os.walk_dir(resolved_dir, sub_walker.visit) or { continue }
			if sub_walker.stopped {
				truncated = true
			}
			for sf in sub_walker.files {
				out << '${entry}/${sf}'
			}
			if out.len >= max_workspace_file_count + 1 {
				truncated = true
				break
			}
		}
	}
	if include_sibling_roots && allowed_roots.len > 1 && !walked_symlink_repo
		&& eff_root == canonical_root && eff_rel == '.'
		&& out.len < max_workspace_file_count + 1 {
		for extra_root in allowed_roots {
			if extra_root == canonical_root || !os.is_dir(extra_root) {
				continue
			}
			remaining := max_workspace_file_count + 1 - out.len
			if remaining <= 0 {
				truncated = true
				break
			}
			mut sub_walker := WorkspaceWalker{
				root:      extra_root
				max_files: remaining
				files:     []string{cap: 128}
			}
			os.walk_dir(extra_root, sub_walker.visit) or { continue }
			if sub_walker.stopped {
				truncated = true
			}
			for sf in sub_walker.files {
				out << os.join_path(extra_root, sf)
			}
			if out.len >= max_workspace_file_count + 1 {
				truncated = true
				break
			}
		}
	}
	out.sort()
	if out.len > max_workspace_file_count {
		out = out[..max_workspace_file_count]
		truncated = true
	}
	return out, truncated
}

fn workspace_files_from_in_roots(root string, relative_directory string, limit int, allowed_roots []string) !WorkspaceFileList {
	if limit < 1 || limit > max_workspace_list_results {
		return error('file listing limit must be from 1 to ${max_workspace_list_results}')
	}
	canonical_root := canonical_workspace_root(root)!
	if allowed_roots.len <= 1 && !os.is_abs_path(relative_directory) {
		file_candidate := os.join_path(canonical_root, relative_directory)
		if os.is_file(file_candidate) {
			file_path := resolve_workspace_listing_file(canonical_root, relative_directory)!
			return WorkspaceFileList{
				files: [file_path]
			}
		}
		start_directory := resolve_workspace_directory_path(canonical_root, relative_directory)!
		mut walker := WorkspaceWalker{
			root:      canonical_root
			max_files: max_workspace_file_count + 1
			files:     []string{cap: 256}
		}
		os.walk_dir(start_directory, walker.visit)!
		walker.files.sort()
		truncated := walker.stopped || walker.files.len > max_workspace_file_count
		if walker.files.len > max_workspace_file_count {
			walker.files = walker.files[..max_workspace_file_count]
		}
		if walker.files.len > limit {
			walker.files = walker.files[..limit]
			return WorkspaceFileList{
				files:     walker.files
				truncated: true
			}
		}
		return WorkspaceFileList{
			files:     walker.files
			truncated: truncated
		}
	}
	mut files, mut truncated := workspace_collect_files_in_roots(canonical_root, relative_directory,
		allowed_roots, false)!
	if files.len > limit {
		files = files[..limit]
		truncated = true
	}
	return WorkspaceFileList{
		files:     files
		truncated: truncated
	}
}

fn resolve_workspace_listing_file(root string, relative_path string) !string {
	if relative_path.len == 0 || relative_path.len > 4_096 || os.is_abs_path(relative_path)
		|| relative_path.contains('\x00') {
		return error('workspace file path must be relative')
	}
	mut joined := root
	for segment in relative_path.replace('\\', '/').split('/') {
		if segment == '..' {
			return error('workspace file path must not leave the selected root')
		}
		if segment == '' || segment == '.' {
			continue
		}
		if segment in ignored_workspace_directories {
			return error('workspace file path is ignored')
		}
		joined = os.join_path(joined, segment)
		if os.is_link(joined) {
			return error('workspace file path must not traverse symbolic links')
		}
	}
	if !os.is_file(joined) {
		return error('workspace file does not exist')
	}
	resolved := os.real_path(joined)
	if !os.is_abs_path(resolved) || !path_is_within(root, resolved) {
		return error('workspace file escapes the selected root')
	}
	return os.path_rel(root, resolved) or { return error('workspace file path is invalid') }
}

fn resolve_workspace_directory_path(root string, relative_directory string) !string {
	if relative_directory.len == 0 || relative_directory.len > 4_096
		|| os.is_abs_path(relative_directory) || relative_directory.contains('\x00') {
		return error('workspace directory path must be a relative path')
	}
	mut joined := root
	for segment in relative_directory.replace('\\', '/').split('/') {
		if segment == '..' {
			return error('workspace directory path must not leave the selected root')
		}
		if segment == '' || segment == '.' {
			continue
		}
		if segment in ignored_workspace_directories {
			return error('workspace directory is ignored')
		}
		joined = os.join_path(joined, segment)
		if os.is_link(joined) {
			return error('workspace directory path must not traverse symbolic links')
		}
	}
	if !os.exists(joined) || !os.is_dir(joined) {
		return error('workspace directory does not exist')
	}
	resolved := os.real_path(joined)
	if !os.is_abs_path(resolved) || !path_is_within(root, resolved) {
		return error('workspace directory escapes the selected root')
	}
	return resolved
}

fn workspace_file(root string, relative_path string) !WorkspaceFileContent {
	return workspace_file_with_options(root, relative_path, false)
}

fn workspace_file_with_options(root string, relative_path string, hash_anchors bool) !WorkspaceFileContent {
	resolved_root := canonical_workspace_root(root)!
	return workspace_file_with_options_in_roots(resolved_root, relative_path, hash_anchors, [resolved_root])
}

fn workspace_file_with_options_in_roots(root string, relative_path string, hash_anchors bool, allowed_roots []string) !WorkspaceFileContent {
	resolved_root := canonical_workspace_root(root)!
	eff_root, eff_rel, display_path := workspace_resolve_target_in_roots(resolved_root,
		relative_path, allowed_roots, true)!
	path := resolve_workspace_file_path(eff_root, eff_rel)!
	raw_content := read_workspace_text_file(path)!
	content := if hash_anchors {
		hashline_annotate_content(raw_content, 1)
	} else {
		raw_content
	}
	return WorkspaceFileContent{
		path:    display_path.replace('\\', '/')
		content: content
	}
}

fn workspace_file_range(root string, relative_path string, start_line int, line_count int) !WorkspaceFileRange {
	return workspace_file_range_with_options(root, relative_path, start_line, line_count, false)
}

fn workspace_file_range_with_options(root string, relative_path string, start_line int, line_count int,
	hash_anchors bool) !WorkspaceFileRange {
	resolved_root := canonical_workspace_root(root)!
	return workspace_file_range_with_options_in_roots(resolved_root, relative_path, start_line,
		line_count, hash_anchors, [resolved_root])
}

fn workspace_file_range_with_options_in_roots(root string, relative_path string, start_line int, line_count int,
	hash_anchors bool, allowed_roots []string) !WorkspaceFileRange {
	if start_line < 1 || line_count < 1 || line_count > max_workspace_read_range_lines {
		return error('line range must start at 1 or greater and contain 1 to ${max_workspace_read_range_lines} lines')
	}
	resolved_root := canonical_workspace_root(root)!
	eff_root, eff_rel, display_path := workspace_resolve_target_in_roots(resolved_root,
		relative_path, allowed_roots, true)!
	path := resolve_workspace_file_path(eff_root, eff_rel)!
	content := read_workspace_text_file(path)!
	mut output := strings.new_builder(4_096)
	mut line_start := 0
	mut total_lines := 0
	mut included_lines := 0
	mut byte_truncated := false
	mut index := 0
	for index < content.len {
		if content[index] == `\n` || content[index] == `\r` {
			line_number := total_lines + 1
			if line_number >= start_line && included_lines < line_count && !byte_truncated {
				append_result := append_workspace_range_line(mut output, content[line_start..index],
					line_number, hash_anchors)
				if append_result.written {
					included_lines++
				}
				byte_truncated = append_result.truncated
			}
			total_lines++
			if content[index] == `\r` && index + 1 < content.len && content[index + 1] == `\n` {
				index++
			}
			line_start = index + 1
		}
		index++
	}
	if line_start < content.len {
		line_number := total_lines + 1
		if line_number >= start_line && included_lines < line_count && !byte_truncated {
			append_result := append_workspace_range_line(mut output, content[line_start..],
				line_number, hash_anchors)
			if append_result.written {
				included_lines++
			}
			byte_truncated = append_result.truncated
		}
		total_lines++
	}
	if start_line > total_lines {
		return error('start_line exceeds the file line count')
	}
	return WorkspaceFileRange{
		path:        display_path.replace('\\', '/')
		start_line:  start_line
		end_line:    start_line + included_lines - 1
		total_lines: total_lines
		content:     output.str()
		truncated:   byte_truncated || start_line - 1 + line_count < total_lines
	}
}

fn append_workspace_range_line(mut output strings.Builder, line string, line_number int,
	hash_anchors bool) WorkspaceRangeLineAppend {
	tag := if hash_anchors { '#${hashline_compute_tag(line)}' } else { '' }
	prefix_bytes := line_number.str().len + tag.len + 2
	if max_workspace_read_range_bytes - output.len <= prefix_bytes {
		return WorkspaceRangeLineAppend{
			truncated: true
		}
	}
	output.write_decimal(i64(line_number))
	if tag.len > 0 {
		output.write_string(tag)
	}
	output.write_string(': ')
	remaining := max_workspace_read_range_bytes - output.len
	if line.len >= remaining {
		mut end := remaining
		if end > line.len {
			end = line.len
		}
		for end > 0 && end < line.len && (line[end] & 0xc0) == 0x80 {
			end--
		}
		output.write_string(line[..end])
		return WorkspaceRangeLineAppend{
			written:   true
			truncated: true
		}
	}
	output.write_string(line)
	output.write_byte(`\n`)
	return WorkspaceRangeLineAppend{
		written: true
	}
}

fn workspace_read_batch(root string, requests []WorkspaceBatchReadRequest) !WorkspaceBatchReadResult {
	canonical_root := canonical_workspace_root(root)!
	return workspace_read_batch_in_roots(canonical_root, requests, [canonical_root])
}

fn workspace_read_batch_in_roots(root string, requests []WorkspaceBatchReadRequest, allowed_roots []string) !WorkspaceBatchReadResult {
	if requests.len == 0 || requests.len > max_workspace_read_batch_items {
		return error('batch read requires 1 to ${max_workspace_read_batch_items} items')
	}
	_ = canonical_workspace_root(root)!
	mut entries := []WorkspaceBatchReadEntry{cap: requests.len}
	mut total_bytes := 0
	mut batch_truncated := false
	for req in requests {
		if total_bytes >= max_workspace_read_batch_total_bytes {
			batch_truncated = true
			entries << WorkspaceBatchReadEntry{
				path:  req.path.replace('\\', '/')
				error: 'batch byte budget exceeded'
			}
			continue
		}
		if req.start_line > 0 {
			count := if req.end_line > 0 {
				req.end_line - req.start_line + 1
			} else {
				req.line_count
			}
			ranged := workspace_file_range_with_options_in_roots(root, req.path, req.start_line,
				count, req.hash_anchors, allowed_roots) or {
				entries << WorkspaceBatchReadEntry{
					path:  req.path.replace('\\', '/')
					error: err.msg()
				}
				continue
			}
			mut content := ranged.content
			mut item_truncated := ranged.truncated
			remaining := max_workspace_read_batch_total_bytes - total_bytes
			if content.len > remaining {
				safe_end := utf8_safe_prefix_end(content, 0, remaining)
				content = content[..safe_end]
				item_truncated = true
				batch_truncated = true
			}
			total_bytes += content.len
			entries << WorkspaceBatchReadEntry{
				path:        ranged.path
				start_line:  ranged.start_line
				end_line:    ranged.end_line
				total_lines: ranged.total_lines
				content:     content
				truncated:   item_truncated
			}
		} else {
			file := workspace_file_with_options_in_roots(root, req.path, req.hash_anchors,
				allowed_roots) or {
				entries << WorkspaceBatchReadEntry{
					path:  req.path.replace('\\', '/')
					error: err.msg()
				}
				continue
			}
			mut content := file.content
			mut item_truncated := false
			remaining := max_workspace_read_batch_total_bytes - total_bytes
			if content.len > remaining {
				safe_end := utf8_safe_prefix_end(content, 0, remaining)
				content = content[..safe_end]
				item_truncated = true
				batch_truncated = true
			}
			total_bytes += content.len
			entries << WorkspaceBatchReadEntry{
				path:      file.path
				content:   content
				truncated: item_truncated
			}
		}
	}
	return WorkspaceBatchReadResult{
		results:   entries
		truncated: batch_truncated
	}
}

fn workspace_search(root string, query string) !WorkspaceSearchResult {
	canonical_root := canonical_workspace_root(root)!
	return workspace_search_in_roots(canonical_root, query, [canonical_root])
}

fn workspace_search_in_roots(root string, query string, allowed_roots []string) !WorkspaceSearchResult {
	if query.trim_space().len == 0 || query.len > max_workspace_query_bytes {
		return error('search query must contain 1 to ${max_workspace_query_bytes} bytes')
	}
	canonical_root := canonical_workspace_root(root)!
	if allowed_roots.len <= 1 {
		result := workspace_search_literal(canonical_root, query)!
		if result.matches.len > 0 {
			return result
		}
		mut terms := []string{}
		mut seen_terms := map[string]bool{}
		for term in query.split_any(agent_search_term_separators) {
			if term.len < 4 || term in seen_terms {
				continue
			}
			seen_terms[term] = true
			terms << term
		}
		terms.sort(a.len > b.len)
		if terms.len > 4 {
			terms = terms[..4]
		}
		if terms.len == 0 {
			return result
		}
		return workspace_search_terms(canonical_root, terms)
	}
	files, stopped := workspace_collect_files_in_roots(canonical_root, '.', allowed_roots, true)!
	mut literal_res := WorkspaceSearchResult{
		matches: []WorkspaceSearchMatch{cap: 32}
	}
	mut bytes_scanned := 0
	for display_path in files {
		eff_root, eff_rel, _ := workspace_resolve_target_in_roots(canonical_root, display_path,
			allowed_roots, true) or { continue }
		path := resolve_workspace_file_path(eff_root, eff_rel) or { continue }
		if os.file_size(path) > max_workspace_file_bytes {
			continue
		}
		content := read_workspace_text_file(path) or { continue }
		bytes_scanned += content.len
		if bytes_scanned > max_workspace_search_bytes {
			literal_res.truncated = true
			break
		}
		if workspace_search_content(mut literal_res, display_path, content, query) {
			return literal_res
		}
	}
	if stopped {
		literal_res.truncated = true
	}
	if literal_res.matches.len > 0 {
		return literal_res
	}
	mut terms := []string{}
	mut seen_terms := map[string]bool{}
	for term in query.split_any(agent_search_term_separators) {
		if term.len < 4 || term in seen_terms {
			continue
		}
		seen_terms[term] = true
		terms << term
	}
	terms.sort(a.len > b.len)
	if terms.len > 4 {
		terms = terms[..4]
	}
	if terms.len == 0 {
		return literal_res
	}
	mut ranked_matches := []WorkspaceRankedSearchMatch{cap: 32}
	mut match_indexes := map[string]int{}
	mut term_match_counts := map[string]int{}
	mut term_truncated := stopped
	bytes_scanned = 0
	for display_path in files {
		eff_root, eff_rel, _ := workspace_resolve_target_in_roots(canonical_root, display_path,
			allowed_roots, true) or { continue }
		path := resolve_workspace_file_path(eff_root, eff_rel) or { continue }
		if os.file_size(path) > max_workspace_file_bytes {
			continue
		}
		content := read_workspace_text_file(path) or { continue }
		bytes_scanned += content.len
		if bytes_scanned > max_workspace_search_bytes {
			term_truncated = true
			break
		}
		term_truncated = workspace_search_content_terms(mut ranked_matches, mut match_indexes,
			mut term_match_counts, display_path, content, terms, term_truncated)
	}
	if ranked_matches.len == 0 {
		return WorkspaceSearchResult{
			truncated: term_truncated
		}
	}
	ranked_matches.sort(a.score > b.score)
	if ranked_matches.len > max_workspace_search_results {
		ranked_matches = ranked_matches[..max_workspace_search_results]
		term_truncated = true
	}
	return WorkspaceSearchResult{
		matches:   ranked_matches.map(it.match)
		truncated: term_truncated
	}
}

fn is_workspace_word_byte(b u8) bool {
	return (b >= `a` && b <= `z`) || (b >= `A` && b <= `Z`) || (b >= `0` && b <= `9`)
		|| b == `_`
}

fn workspace_line_matches_literal(line string, query string, case_sensitive bool, whole_word bool) bool {
	hay := if case_sensitive { line } else { line.to_lower() }
	needle := if case_sensitive { query } else { query.to_lower() }
	if needle.len == 0 || hay.len < needle.len {
		return false
	}
	if !whole_word {
		return hay.contains(needle)
	}
	mut pos := 0
	for pos <= hay.len - needle.len {
		idx := hay.index_after(needle, pos) or { break }
		left_ok := idx == 0 || !is_workspace_word_byte(hay[idx - 1])
		right_idx := idx + needle.len
		right_ok := right_idx >= hay.len || !is_workspace_word_byte(hay[right_idx])
		if left_ok && right_ok {
			return true
		}
		pos = idx + 1
	}
	return false
}

fn workspace_line_matches_regex(line string, mut re regex.RE, case_sensitive bool, whole_word bool) bool {
	target := if case_sensitive { line } else { line.to_lower() }
	mut start := 0
	for start <= target.len {
		m_start, m_end := re.find(target[start..])
		if m_start < 0 || m_end <= m_start {
			break
		}
		abs_start := start + m_start
		abs_end := start + m_end
		if !whole_word {
			return true
		}
		left_ok := abs_start == 0 || !is_workspace_word_byte(target[abs_start - 1])
		right_ok := abs_end >= target.len || !is_workspace_word_byte(target[abs_end])
		if left_ok && right_ok {
			return true
		}
		start = abs_start + 1
	}
	return false
}

fn workspace_search_with_options(root string, query string, opts WorkspaceSearchOptions) !WorkspaceSearchResult {
	if query.trim_space().len == 0 || query.len > max_workspace_query_bytes || query.contains('\0') {
		return error('search query must contain 1 to ${max_workspace_query_bytes} bytes')
	}
	if !opts.regex && opts.case_sensitive && !opts.whole_word {
		return workspace_search(root, query)
	}
	canonical_root := canonical_workspace_root(root)!
	mut re := regex.RE{}
	if opts.regex {
		pat := if opts.case_sensitive { query } else { query.to_lower() }
		re = regex.regex_opt(pat) or { return error('invalid regex pattern: ${err.msg()}') }
	}
	mut walker := WorkspaceWalker{
		root:      canonical_root
		max_files: max_workspace_file_count + 1
		files:     []string{cap: 256}
	}
	os.walk_dir(canonical_root, walker.visit)!
	walker.files.sort()
	mut result := WorkspaceSearchResult{
		matches: []WorkspaceSearchMatch{cap: 32}
	}
	mut bytes_scanned := 0
	for relative_path in walker.files {
		path := resolve_workspace_file_path(canonical_root, relative_path) or { continue }
		if os.file_size(path) > max_workspace_file_bytes {
			continue
		}
		content := read_workspace_text_file(path) or { continue }
		bytes_scanned += content.len
		if bytes_scanned > max_workspace_search_bytes {
			result.truncated = true
			break
		}
		mut line_start := 0
		mut line_number := 1
		mut index := 0
		for index <= content.len {
			if index == content.len || content[index] in [`\r`, `\n`] {
				line := unsafe { content.substr_unsafe(line_start, index) }
				matched := if opts.regex {
					workspace_line_matches_regex(line, mut re, opts.case_sensitive, opts.whole_word)
				} else {
					workspace_line_matches_literal(line, query, opts.case_sensitive, opts.whole_word)
				}
				if matched {
					result.matches << WorkspaceSearchMatch{
						path: relative_path
						line: line_number
						text: workspace_excerpt(line, 2_000)
					}
					if result.matches.len >= max_workspace_search_results {
						result.truncated = true
						return result
					}
				}
				if index < content.len && content[index] == `\r` && index + 1 < content.len
					&& content[index + 1] == `\n` {
					index++
				}
				line_start = index + 1
				line_number++
			}
			index++
		}
	}
	if walker.stopped {
		result.truncated = true
	}
	return result
}

fn validate_workspace_fs_segments(relative_path string) ![]string {
	if relative_path.len == 0 || relative_path.len > 4_096 || os.is_abs_path(relative_path)
		|| relative_path.contains('\x00') || relative_path.contains('\\') {
		return error('workspace path must be a relative path without backslashes or NUL bytes')
	}
	mut clean := []string{}
	for seg in relative_path.split('/') {
		if seg == '' || seg == '.' {
			continue
		}
		if seg == '..' {
			return error('workspace path must not traverse parent directories')
		}
		for ch in seg {
			if ch < 32 || ch == 127 {
				return error('workspace path contains control characters')
			}
		}
		lower := seg.trim_right('. ').to_lower()
		if lower == '.git' || lower in ignored_workspace_directories {
			return error('workspace path targets a protected or ignored directory: ${seg}')
		}
		clean << seg
	}
	if clean.len == 0 {
		return error('workspace path cannot be empty or root')
	}
	return clean
}

fn resolve_workspace_fs_target(root string, relative_path string, must_exist bool) !(string, string) {
	canon_root := canonical_workspace_root(root)!
	segments := validate_workspace_fs_segments(relative_path)!
	mut cur := canon_root
	for idx, seg in segments {
		cur = os.join_path(cur, seg)
		if os.is_link(cur) {
			return error('workspace path must not traverse symbolic links')
		}
		if os.exists(cur) {
			resolved := os.real_path(cur)
			if !path_is_within(canon_root, resolved) {
				return error('workspace path escapes repository root')
			}
			if idx < segments.len - 1 && !os.is_dir(resolved) {
				return error('parent path is not a directory')
			}
		} else if must_exist {
			return error('workspace path does not exist')
		}
	}
	return segments.join('/'), cur
}

fn workspace_fs_create(root string, input WorkspaceFsCreateInput) !WorkspaceFsResult {
	kind := if input.kind.trim_space().len > 0 {
		input.kind.trim_space().to_lower()
	} else {
		'file'
	}
	if kind !in ['file', 'dir'] {
		return error('kind must be file or dir')
	}
	if kind == 'file' && (input.content.len > max_workspace_file_bytes || input.content.contains('\x00')) {
		return error('file content exceeds limit or contains NUL bytes')
	}
	norm_rel, abs_path := resolve_workspace_fs_target(root, input.path, false)!
	if os.exists(abs_path) || os.is_link(abs_path) {
		return error('target path already exists')
	}
	parent := os.dir(abs_path)
	if !os.exists(parent) {
		os.mkdir_all(parent)!
	}
	if !os.is_dir(parent) || os.is_link(parent) {
		return error('parent directory is invalid')
	}
	if kind == 'dir' {
		os.mkdir(abs_path)!
	} else {
		os.write_file(abs_path, input.content)!
	}
	return WorkspaceFsResult{
		ok:   true
		path: norm_rel
		kind: kind
	}
}

fn workspace_fs_rename(root string, input WorkspaceFsRenameInput) !WorkspaceFsResult {
	_, from_abs := resolve_workspace_fs_target(root, input.from, true)!
	to_rel, to_abs := resolve_workspace_fs_target(root, input.to, false)!
	if os.exists(to_abs) || os.is_link(to_abs) {
		return error('destination path already exists')
	}
	to_parent := os.dir(to_abs)
	if !os.exists(to_parent) {
		os.mkdir_all(to_parent)!
	}
	if !os.is_dir(to_parent) || os.is_link(to_parent) {
		return error('destination parent is invalid')
	}
	kind := if os.is_dir(from_abs) { 'dir' } else { 'file' }
	os.mv(from_abs, to_abs)!
	return WorkspaceFsResult{
		ok:   true
		path: to_rel
		kind: kind
	}
}

fn workspace_fs_delete(root string, input WorkspaceFsDeleteInput) !WorkspaceFsResult {
	norm_rel, abs_path := resolve_workspace_fs_target(root, input.path, true)!
	if os.is_dir(abs_path) {
		// Verify no symlinks exist anywhere under the directory before removing.
		mut stack := [abs_path]
		for stack.len > 0 {
			dir := stack.pop()
			entries := os.ls(dir) or { continue }
			for entry in entries {
				if entry == '.' || entry == '..' {
					continue
				}
				child := os.join_path(dir, entry)
				if os.is_link(child) {
					return error('refusing to delete directory containing symbolic link')
				}
				if os.is_dir(child) {
					stack << child
				}
			}
		}
		os.rmdir_all(abs_path)!
		return WorkspaceFsResult{
			ok:   true
			path: norm_rel
			kind: 'dir'
		}
	}
	os.rm(abs_path)!
	return WorkspaceFsResult{
		ok:   true
		path: norm_rel
		kind: 'file'
	}
}

fn workspace_raw_image_content_type(path string) !string {
	lower := path.trim_space().to_lower()
	if lower.ends_with('.png') {
		return 'image/png'
	}
	if lower.ends_with('.jpg') || lower.ends_with('.jpeg') {
		return 'image/jpeg'
	}
	if lower.ends_with('.webp') {
		return 'image/webp'
	}
	if lower.ends_with('.gif') {
		return 'image/gif'
	}
	if lower.ends_with('.ico') {
		return 'image/x-icon'
	}
	if lower.ends_with('.svg') {
		return 'image/svg+xml'
	}
	return error('unsupported workspace raw file type; only image files (.png, .jpg, .jpeg, .webp, .gif, .ico, .svg) are allowed')
}

fn workspace_fs_raw_image(root string, raw_path string) !WorkspaceFsRawResult {
	canonical_root := canonical_workspace_root(root)!
	norm_rel, _ := resolve_workspace_fs_target(canonical_root, raw_path, false)!
	if norm_rel == '.git' || norm_rel.starts_with('.git/') {
		return error('refused workspace raw access inside .git')
	}
	content_type := workspace_raw_image_content_type(norm_rel)!
	abs_path := resolve_workspace_file_path(canonical_root, norm_rel)!
	if !os.exists(abs_path) || !os.is_file(abs_path) {
		return error('workspace file does not exist')
	}
	if os.file_size(abs_path) > max_workspace_raw_image_bytes {
		return error('workspace raw image exceeds 10 MiB limit')
	}
	bytes := os.read_bytes(abs_path)!
	return WorkspaceFsRawResult{
		path:         norm_rel
		content_type: content_type
		bytes:        bytes
	}
}

// A failed literal search falls back to the longest distinct query terms in a
// single workspace scan. This avoids rereading every file once per term.
fn workspace_search_terms(root string, terms []string) !WorkspaceSearchResult {
	if terms.len == 0 {
		return WorkspaceSearchResult{}
	}
	mut walker := WorkspaceWalker{
		root:      root
		max_files: max_workspace_file_count + 1
		files:     []string{cap: 256}
	}
	os.walk_dir(root, walker.visit)!
	walker.files.sort()
	mut ranked_matches := []WorkspaceRankedSearchMatch{cap: 32}
	mut match_indexes := map[string]int{}
	mut term_match_counts := map[string]int{}
	mut truncated := false
	mut bytes_scanned := 0
	for relative_path in walker.files {
		path := resolve_workspace_file_path(root, relative_path) or { continue }
		if os.file_size(path) > max_workspace_file_bytes {
			continue
		}
		content := read_workspace_text_file(path) or { continue }
		bytes_scanned += content.len
		if bytes_scanned > max_workspace_search_bytes {
			truncated = true
			break
		}
		truncated = workspace_search_content_terms(mut ranked_matches, mut match_indexes,
			mut term_match_counts, relative_path, content, terms, truncated)
	}
	if walker.stopped {
		truncated = true
	}
	if ranked_matches.len == 0 {
		return WorkspaceSearchResult{ truncated: truncated }
	}
	ranked_matches.sort(a.score > b.score)
	if ranked_matches.len > max_workspace_search_results {
		ranked_matches = ranked_matches[..max_workspace_search_results]
		truncated = true
	}
	return WorkspaceSearchResult{
		matches:   ranked_matches.map(it.match)
		truncated: truncated
	}
}

fn workspace_search_content_terms(mut ranked_matches []WorkspaceRankedSearchMatch,
	mut match_indexes map[string]int, mut term_match_counts map[string]int, path string,
	content string, terms []string, truncated bool) bool {
	mut result_truncated := truncated
	mut line_start := 0
	mut line_number := 1
	mut index := 0
	for index <= content.len {
		if index == content.len || content[index] in [`\r`, `\n`] {
			if index > line_start {
				line := unsafe { content.substr_unsafe(line_start, index) }
				result_truncated = workspace_search_record_term_matches(mut ranked_matches,
					mut match_indexes, mut term_match_counts, path, line_number, line, terms,
					result_truncated)
			}
			if index < content.len && content[index] == `\r` && index + 1 < content.len
				&& content[index + 1] == `\n` {
				index++
			}
			line_start = index + 1
			line_number++
		}
		index++
	}
	return result_truncated
}

fn workspace_search_record_term_matches(mut ranked_matches []WorkspaceRankedSearchMatch,
	mut match_indexes map[string]int, mut term_match_counts map[string]int, path string,
	line_number int, line string, terms []string, truncated bool) bool {
	mut result_truncated := truncated
	for term in terms {
		if !line.contains(term) {
			continue
		}
		if term_match_counts[term] >= max_workspace_search_results {
			result_truncated = true
			continue
		}
		term_match_counts[term]++
		if term_match_counts[term] >= max_workspace_search_results {
			result_truncated = true
		}
		key := path + '\x00' + line_number.str()
		if key in match_indexes {
			ranked_matches[match_indexes[key]].score++
		} else {
			match_indexes[key] = ranked_matches.len
			ranked_matches << WorkspaceRankedSearchMatch{
				match: WorkspaceSearchMatch{
					path: path
					line: line_number
					text: workspace_excerpt(line, 2_000)
				}
				score: 1
			}
		}
	}
	return result_truncated
}

// Search the exact phrase first. If a natural-language query has no exact
// match, search its longest terms and rank lines that match multiple terms.
fn workspace_search_literal(root string, query string) !WorkspaceSearchResult {
	mut walker := WorkspaceWalker{
		root:      root
		max_files: max_workspace_file_count + 1
		files:     []string{cap: 256}
	}
	os.walk_dir(root, walker.visit)!
	walker.files.sort()
	mut result := WorkspaceSearchResult{
		matches: []WorkspaceSearchMatch{cap: 32}
	}
	mut bytes_scanned := 0
	for relative_path in walker.files {
		path := resolve_workspace_file_path(root, relative_path) or { continue }
		if os.file_size(path) > max_workspace_file_bytes {
			continue
		}
		content := read_workspace_text_file(path) or { continue }
		bytes_scanned += content.len
		if bytes_scanned > max_workspace_search_bytes {
			result.truncated = true
			break
		}
		if workspace_search_content(mut result, relative_path, content, query) {
			return result
		}
	}
	if walker.stopped {
		result.truncated = true
	}
	return result
}

// workspace_search_content scans newline-delimited views without materializing
// an allocated string for every line. Only matching excerpts are copied into
// the result, keeping dense generated files within the existing scan budget.
fn workspace_search_content(mut result WorkspaceSearchResult, path string, content string,
	query string) bool {
	mut line_start := 0
	mut line_number := 1
	mut index := 0
	for index < content.len {
		if content[index] in [`\r`, `\n`] {
			line := unsafe { content.substr_unsafe(line_start, index) }
			if workspace_search_record_match(mut result, path, line_number, line, query) {
				return true
			}
			if content[index] == `\r` && index + 1 < content.len && content[index + 1] == `\n` {
				index++
			}
			line_start = index + 1
			line_number++
		}
		index++
	}
	if line_start < content.len {
		line := unsafe { content.substr_unsafe(line_start, content.len) }
		if workspace_search_record_match(mut result, path, line_number, line, query) {
			return true
		}
	}
	return false
}

fn workspace_search_record_match(mut result WorkspaceSearchResult, path string, line_number int,
	line string, query string) bool {
	if !line.contains(query) {
		return false
	}
	result.matches << WorkspaceSearchMatch{
		path: path
		line: line_number
		text: workspace_excerpt(line, 2_000)
	}
	if result.matches.len >= max_workspace_search_results {
		result.truncated = true
		return true
	}
	return false
}

fn workspace_excerpt(line string, max_bytes int) string {
	if max_bytes <= 0 {
		return ''
	}
	mut start := 0
	mut end := line.len
	for start < end && workspace_excerpt_trim_byte(line[start]) {
		start++
	}
	for end > start && workspace_excerpt_trim_byte(line[end - 1]) {
		end--
	}
	if start == end {
		return ''
	}
	if end - start <= max_bytes {
		return line[start..end]
	}
	excerpt_end := utf8_safe_prefix_end(line, start, start + max_bytes)
	return line[start..excerpt_end]
}

fn workspace_excerpt_trim_byte(byte u8) bool {
	return ' \n\t\v\f\r'.contains_u8(byte)
}

fn utf8_safe_prefix_end(content string, start int, end int) int {
	mut safe_end := end
	for safe_end > start && safe_end < content.len && (content[safe_end] & 0xc0) == 0x80 {
		safe_end--
	}
	return safe_end
}

fn resolve_workspace_file_path(root string, relative_path string) !string {
	if relative_path.len == 0 || relative_path.len > 4_096 || os.is_abs_path(relative_path)
		|| relative_path.contains('\x00') {
		return error('workspace path must be a non-empty relative path')
	}
	for segment in relative_path.replace('\\', '/').split('/') {
		if segment == '..' {
			return error('workspace path must not leave the selected root')
		}
	}
	joined := os.join_path(root, relative_path)
	if !os.exists(joined) {
		return error('workspace file does not exist')
	}
	resolved := os.real_path(joined)
	if !os.is_abs_path(resolved) || !path_is_within(root, resolved) {
		return error('workspace file escapes the selected root')
	}
	if !os.is_file(resolved) || os.is_link(joined) && !path_is_within(root, resolved) {
		return error('workspace path is not a regular in-root file')
	}
	if os.file_size(resolved) > max_workspace_file_bytes {
		return error('workspace file exceeds the ${max_workspace_file_bytes} byte limit')
	}
	return resolved
}

fn read_workspace_text_file(path string) !string {
	// Descriptor-based read: the final component is opened without following
	// symlinks, must be a regular single-link file, and is size-checked on the
	// open descriptor (not the path), so a swap after resolve cannot redirect it.
	bytes := confined_read_file(path, max_workspace_file_bytes)!
	count := bytes.len
	// bytestr() below allocates the owned string and copies these bytes once;
	// cloning the slice here would duplicate the same file contents again.
	content := unsafe { bytes[..count] }
	if content.contains(0) {
		return error('binary files are not supported by workspace text tools')
	}
	if content.len > 0 && !utf8.validate(&content[0], content.len) {
		return error('workspace file is not valid UTF-8 text')
	}
	return content.bytestr()
}
