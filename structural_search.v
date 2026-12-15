module main

import json2
import os
import strings
import time

const max_structural_search_pattern_bytes = 512
const default_structural_search_max_results = 50
const max_structural_search_results = 200
const default_structural_search_timeout = 10 * time.second
const max_structural_search_ast_grep_output_bytes = 4_000_000
const max_structural_search_scan_bytes = 32_000_000
const max_structural_search_excerpt_bytes = 2_000
const max_structural_search_multi_tokens = 512
const max_structural_search_expr_tokens = 128

pub struct StructuralSearchOptions {
pub:
	pattern         string
	lang            string
	path            string
	max_results     int
	ast_grep_binary string
	timeout         time.Duration
}

pub struct StructuralSearchMatch {
pub:
	path          string
	line          int
	col           int
	end_line      int
	end_col       int
	text          string
	language      string            @[omitempty]
	metavariables map[string]string @[omitempty]
}

pub struct StructuralSearchResult {
pub:
	pattern       string
	language      string @[omitempty]
	path          string @[omitempty]
	engine        string
	ast_grep_used bool
	matches       []StructuralSearchMatch
	total_matches int
	truncated     bool
	note          string @[omitempty]
}

enum StructuralTokenKind {
	ident
	number
	string_lit
	punct
	meta_single
	meta_multi
}

struct StructuralToken {
	kind      StructuralTokenKind
	text      string
	meta_name string
	start     int
	end       int
	line      int
	col       int
	end_line  int
	end_col   int
}

struct StructuralSearchTarget {
	canonical_root string
	rel_path       string
	is_file        bool
}

struct StructuralMatchAttempt {
	end_s    int
	captures map[string]string
}

fn parse_structural_search_tool_arguments(args map[string]json2.Any) !StructuralSearchOptions {
	pattern := string_tool_argument(args, 'pattern') or {
		return error('A structural search pattern string is required.')
	}
	mut allowed_keys := 1
	mut lang := ''
	if 'lang' in args {
		allowed_keys++
		lang = string_tool_argument(args, 'lang') or {
			return error('lang must be a string.')
		}
	}
	mut path := ''
	if 'path' in args {
		allowed_keys++
		path = string_tool_argument(args, 'path') or {
			return error('path must be a string.')
		}
	}
	mut max_results := 0
	if raw_max := args['max_results'] {
		allowed_keys++
		parsed := match raw_max {
			int {
				f64(raw_max)
			}
			i64 {
				f64(raw_max)
			}
			f64 {
				raw_max
			}
			else {
				return error('max_results must be a positive integer.')
			}
		}
		if parsed < 1 || parsed != f64(int(parsed)) {
			return error('max_results must be a positive integer.')
		}
		max_results = int(parsed)
	}
	if args.len != allowed_keys {
		return error('Unexpected tool argument.')
	}
	return StructuralSearchOptions{
		pattern:     pattern
		lang:        lang
		path:        path
		max_results: max_results
	}
}

fn structural_search_sanitized_environment(base map[string]string) map[string]string {
	mut env := lsp_sanitized_environment(base)
	for key in env.keys() {
		upper := key.trim_space().to_upper()
		if upper.ends_with('_CREDENTIAL') || upper.ends_with('_CREDENTIALS')
			|| upper.ends_with('_AUTH_SECRET') {
			env.delete(key)
		}
	}
	return env
}

fn validate_structural_search_lang(raw string) !string {
	trimmed := raw.trim_space().to_lower()
	if trimmed.len == 0 {
		return ''
	}
	if trimmed.len > 32 || trimmed.starts_with('-') {
		return error('language filter is invalid')
	}
	for ch in trimmed.bytes() {
		valid := (ch >= `a` && ch <= `z`) || (ch >= `0` && ch <= `9`) || ch in [`_`, `+`, `-`]
		if !valid {
			return error('language filter contains invalid characters')
		}
	}
	return match trimmed {
		'vlang' { 'v' }
		'ts' { 'typescript' }
		'js' { 'javascript' }
		'py' { 'python' }
		'golang' { 'go' }
		'rs' { 'rust' }
		'c++' { 'cpp' }
		else { trimmed }
	}
}

fn structural_search_language_supports_ast_grep(lang string) bool {
	if lang.len == 0 {
		return true
	}
	return lang !in ['v']
}

fn structural_search_extensions_for_lang(lang string) []string {
	return match lang {
		'v' { ['.v', '.vv'] }
		'typescript' { ['.ts', '.mts', '.cts'] }
		'tsx' { ['.tsx'] }
		'javascript' { ['.js', '.mjs', '.cjs'] }
		'jsx' { ['.jsx'] }
		'python' { ['.py', '.pyi'] }
		'go' { ['.go'] }
		'rust' { ['.rs'] }
		'c' { ['.c', '.h'] }
		'cpp' { ['.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx'] }
		'java' { ['.java'] }
		'ruby' { ['.rb'] }
		'bash', 'sh' { ['.sh', '.bash', '.zsh'] }
		'json' { ['.json'] }
		'yaml' { ['.yaml', '.yml'] }
		else { []string{} }
	}
}

fn structural_search_language_for_file(rel_path string) string {
	ext := os.file_ext(rel_path).to_lower()
	return match ext {
		'.v', '.vv' { 'v' }
		'.ts', '.mts', '.cts' { 'typescript' }
		'.tsx' { 'tsx' }
		'.js', '.mjs', '.cjs' { 'javascript' }
		'.jsx' { 'jsx' }
		'.py', '.pyi' { 'python' }
		'.go' { 'go' }
		'.rs' { 'rust' }
		'.c', '.h' { 'c' }
		'.cpp', '.cc', '.cxx', '.hpp', '.hh', '.hxx' { 'cpp' }
		'.java' { 'java' }
		'.rb' { 'ruby' }
		'.sh', '.bash', '.zsh' { 'bash' }
		'.json' { 'json' }
		'.yaml', '.yml' { 'yaml' }
		else { '' }
	}
}

fn structural_search_file_uses_hash_comments(rel_path string, lang string) bool {
	if lang in ['python', 'ruby', 'bash', 'sh', 'yaml'] {
		return true
	}
	ext := os.file_ext(rel_path).to_lower()
	return ext in ['.py', '.pyi', '.rb', '.sh', '.bash', '.zsh', '.yaml', '.yml', '.toml']
}

fn detect_ast_grep_binary() ?string {
	if ast_grep := os.find_abs_path_of_executable('ast-grep') {
		return ast_grep
	}
	if sg := os.find_abs_path_of_executable('sg') {
		// Linux shadow-utils ships /usr/bin/sg (newgrp); verify --version identifies ast-grep.
		if verify_ast_grep_binary(sg) {
			return sg
		}
	}
	return none
}

fn verify_ast_grep_binary(binary_path string) bool {
	out, _, code := run_discrete_argv_bounded(binary_path, ['--version'], '', 2 * time.second,
		16_384) or { return false }
	return code == 0 && out.to_lower().contains('ast-grep')
}

fn run_discrete_argv_bounded(binary_path string, args []string, work_dir string,
	timeout time.Duration, max_output_bytes int) !(string, string, int) {
	effective_timeout := if timeout > 0 { timeout } else { default_structural_search_timeout }
	mut process := os.new_process(binary_path)
	if args.len > 0 {
		process.set_args(args)
	}
	if work_dir.len > 0 {
		process.set_work_folder(work_dir)
	}
	process.set_environment(structural_search_sanitized_environment(os.environ()))
	process.set_redirect_stdio()
	process.run()
	if process.status != .running {
		process.close()
		return error('unable to start structural search process')
	}
	started := time.now()
	mut stdout := []u8{cap: 4096}
	mut stderr := []u8{cap: 1024}
	for process.is_alive() {
		mut progressed := false
		if process.is_pending(.stdout) {
			chunk := process.stdout_read()
			if chunk.len > 0 {
				progressed = true
				if stdout.len + chunk.len > max_output_bytes {
					process.signal_kill()
					process.wait()
					process.close()
					return error('structural search process output exceeded limit')
				}
				stdout << chunk.bytes()
			}
		}
		if process.is_pending(.stderr) {
			err_chunk := process.stderr_read()
			if err_chunk.len > 0 {
				progressed = true
				if stderr.len + err_chunk.len <= 65_536 {
					stderr << err_chunk.bytes()
				}
			}
		}
		if time.since(started) > effective_timeout {
			process.signal_kill()
			process.wait()
			process.close()
			return error('structural search process timed out after ${effective_timeout}')
		}
		if !progressed {
			time.sleep(5 * time.millisecond)
		}
	}
	for process.is_pending(.stdout) {
		chunk := process.stdout_read()
		if chunk.len == 0 {
			break
		}
		if stdout.len + chunk.len > max_output_bytes {
			process.close()
			return error('structural search process output exceeded limit')
		}
		stdout << chunk.bytes()
	}
	for process.is_pending(.stderr) {
		err_chunk := process.stderr_read()
		if err_chunk.len == 0 {
			break
		}
		if stderr.len + err_chunk.len <= 65_536 {
			stderr << err_chunk.bytes()
		}
	}
	process.wait()
	code := process.code
	process.close()
	return stdout.bytestr(), stderr.bytestr(), code
}

fn resolve_structural_search_target(canonical_root string, raw_path string) !StructuralSearchTarget {
	trimmed := raw_path.trim_space()
	if trimmed.len == 0 || trimmed == '.' {
		return StructuralSearchTarget{
			canonical_root: canonical_root
			rel_path:       '.'
			is_file:        false
		}
	}
	if trimmed.len > 4_096 || os.is_abs_path(trimmed) || trimmed.contains('\x00') {
		return error('workspace path must be a relative path')
	}
	for segment in trimmed.replace('\\', '/').split('/') {
		if segment == '..' {
			return error('workspace path must not leave the selected root')
		}
		if segment in ignored_workspace_directories {
			return error('workspace path is in an ignored directory')
		}
	}
	joined := os.join_path(canonical_root, trimmed)
	if os.is_link(joined) {
		return error('workspace path must not be a symbolic link')
	}
	if os.is_file(joined) {
		rel := resolve_workspace_listing_file(canonical_root, trimmed)!
		confined_verify_read_target(canonical_root, rel)!
		return StructuralSearchTarget{
			canonical_root: canonical_root
			rel_path:       rel.replace('\\', '/')
			is_file:        true
		}
	}
	resolved_dir := resolve_workspace_directory_path(canonical_root, trimmed)!
	rel_dir := os.path_rel(canonical_root, resolved_dir) or { '.' }
	return StructuralSearchTarget{
		canonical_root: canonical_root
		rel_path:       if rel_dir.len == 0 { '.' } else { rel_dir.replace('\\', '/') }
		is_file:        false
	}
}

fn confined_verify_read_target(canonical_root string, rel_path string) ! {
	mut segments := []string{}
	for seg in rel_path.replace('\\', '/').split('/') {
		if seg.len == 0 || seg == '.' {
			continue
		}
		if seg == '..' || seg in ignored_workspace_directories {
			return error('workspace file path is invalid or ignored')
		}
		segments << seg
	}
	if segments.len == 0 {
		return error('workspace file path is invalid')
	}
	$if windows {
		confined_verify_target(canonical_root, segments)!
	} $else {
		dirfd := confined_open_dir(canonical_root, segments[..segments.len - 1])!
		defer {
			confined_close(dirfd)
		}
		fd, exists := confined_open_leaf(dirfd, segments[segments.len - 1], false)!
		if !exists {
			return error('workspace file does not exist')
		}
		confined_close(fd)
	}
}

fn validate_ast_grep_matched_rel_path(canonical_root string, raw_file string) !string {
	mut clean := raw_file.trim_space().replace('\\', '/')
	if clean.len == 0 || clean.contains('\x00') {
		return error('empty match path')
	}
	if os.is_abs_path(clean) {
		norm_root := canonical_root.replace('\\', '/').trim_right('/')
		if clean.starts_with(norm_root + '/') {
			clean = clean[norm_root.len + 1..]
		} else {
			return error('match path escapes workspace root')
		}
	}
	for clean.starts_with('./') {
		clean = clean[2..]
	}
	for seg in clean.split('/') {
		if seg == '..' {
			return error('match path escapes workspace root')
		}
		if seg in ignored_workspace_directories {
			return error('match path is in an ignored directory')
		}
	}
	if clean.starts_with('${tool_output_spill_dir_name}/${tool_output_spill_subdir_name}/') {
		return error('match path is in tool spill directory')
	}
	rel := resolve_workspace_listing_file(canonical_root, clean)!
	confined_verify_read_target(canonical_root, rel)!
	return rel.replace('\\', '/')
}

pub fn workspace_structural_search(root string, opts StructuralSearchOptions) !StructuralSearchResult {
	pattern := opts.pattern.trim_space()
	if pattern.len == 0 || pattern.len > max_structural_search_pattern_bytes
		|| pattern.contains('\0') {
		return error('structural search pattern must contain 1 to ${max_structural_search_pattern_bytes} non-NUL bytes')
	}
	lang := validate_structural_search_lang(opts.lang)!
	max_results := if opts.max_results <= 0 {
		default_structural_search_max_results
	} else if opts.max_results > max_structural_search_results {
		max_structural_search_results
	} else {
		opts.max_results
	}
	canonical_root := canonical_workspace_root(root)!
	target := resolve_structural_search_target(canonical_root, opts.path)!

	// Compile pattern early so invalid/empty patterns fail consistently across engines.
	pat_tokens := structural_compile_pattern(pattern)!

	explicit_bin := opts.ast_grep_binary.trim_space()
	mut bin := ''
	if explicit_bin.len > 0 {
		bin = lsp_resolve_executable(explicit_bin) or {
			return error('configured ast-grep binary "${explicit_bin}" is not available')
		}
	} else if structural_search_language_supports_ast_grep(lang) {
		bin = detect_ast_grep_binary() or { '' }
	}

	if bin.len > 0 {
		ast_res := run_ast_grep_search(bin, target, pattern, lang, max_results, opts.timeout) or {
			// When ast-grep was auto-detected and rejects the language, degrade cleanly to pure-V.
			if explicit_bin.len == 0 && err.msg().to_lower().contains('unsupported') {
				return run_pure_v_structural_search(target, pattern, pat_tokens, lang,
					max_results, 'ast-grep does not support this language; used pure-V structural fallback.')
			}
			return err
		}
		return ast_res
	}

	return run_pure_v_structural_search(target, pattern, pat_tokens, lang, max_results,
		'ast-grep binary not installed on PATH; used pure-V structural fallback.')
}

fn run_ast_grep_search(binary_path string, target StructuralSearchTarget, pattern string,
	lang string, max_results int, timeout time.Duration) !StructuralSearchResult {
	mut args := ['run', '--pattern', pattern, '--json=stream']
	if lang.len > 0 {
		args << '--lang'
		args << lang
	}
	args << '--'
	args << target.rel_path

	stdout, stderr, code := run_discrete_argv_bounded(binary_path, args, target.canonical_root,
		timeout, max_structural_search_ast_grep_output_bytes)!
	if code != 0 {
		// Exit code 1 with empty stdout/stderr means zero matches in some sg versions.
		if code == 1 && stdout.trim_space().len == 0 && stderr.trim_space().len == 0 {
			return StructuralSearchResult{
				pattern:       pattern
				language:      lang
				path:          if target.rel_path == '.' { '' } else { target.rel_path }
				engine:        'ast-grep'
				ast_grep_used: true
				matches:       []StructuralSearchMatch{}
				total_matches: 0
				truncated:     false
			}
		}
		err_msg := stderr.trim_space()
		if err_msg.len > 0 {
			return error('ast-grep failed (exit ${code}): ${workspace_excerpt(err_msg, 300)}')
		}
		return error('ast-grep failed with exit code ${code}')
	}

	mut matches := []StructuralSearchMatch{cap: 16}
	mut truncated := false
	for raw_line in stdout.split_into_lines() {
		line := raw_line.trim_space()
		if line.len == 0 {
			continue
		}
		if matches.len >= max_results {
			truncated = true
			break
		}
		parsed := parse_ast_grep_stream_match(target.canonical_root, line, lang) or { continue }
		matches << parsed
	}
	return StructuralSearchResult{
		pattern:       pattern
		language:      lang
		path:          if target.rel_path == '.' { '' } else { target.rel_path }
		engine:        'ast-grep'
		ast_grep_used: true
		matches:       matches
		total_matches: matches.len
		truncated:     truncated
	}
}

fn parse_ast_grep_stream_match(canonical_root string, line string, fallback_lang string) !StructuralSearchMatch {
	obj := json2.decode[map[string]json2.Any](line)!
	raw_file := json_string_field(obj, 'file')
	rel_path := validate_ast_grep_matched_rel_path(canonical_root, raw_file)!

	mut start_line := 1
	mut start_col := 1
	mut end_line := 1
	mut end_col := 1
	if raw_range := obj['range'] {
		if raw_range is map[string]json2.Any {
			range_map := raw_range as map[string]json2.Any
			if raw_start := range_map['start'] {
				if raw_start is map[string]json2.Any {
					s := raw_start as map[string]json2.Any
					start_line = json_int_field(s, 'line') + 1
					start_col = json_int_field(s, 'column') + 1
				}
			}
			if raw_end := range_map['end'] {
				if raw_end is map[string]json2.Any {
					e := raw_end as map[string]json2.Any
					end_line = json_int_field(e, 'line') + 1
					end_col = json_int_field(e, 'column') + 1
				}
			}
		}
	}
	mut matched_text := json_string_field(obj, 'text')
	if matched_text.len == 0 {
		matched_text = json_string_field(obj, 'lines')
	}
	matched_text = workspace_excerpt(matched_text, max_structural_search_excerpt_bytes)
	mut match_lang := json_string_field(obj, 'language').to_lower()
	if match_lang.len == 0 {
		match_lang = if fallback_lang.len > 0 {
			fallback_lang
		} else {
			structural_search_language_for_file(rel_path)
		}
	}
	mut metavars := map[string]string{}
	if raw_meta := obj['metaVariables'] {
		if raw_meta is map[string]json2.Any {
			meta_map := raw_meta as map[string]json2.Any
			if raw_single := meta_map['single'] {
				if raw_single is map[string]json2.Any {
					for name, node in raw_single as map[string]json2.Any {
						if node is map[string]json2.Any {
							val := json_string_field(node as map[string]json2.Any, 'text')
							metavars[name] = val
						}
					}
				}
			}
			if raw_multi := meta_map['multi'] {
				if raw_multi is map[string]json2.Any {
					for name, nodes in raw_multi as map[string]json2.Any {
						if nodes is []json2.Any {
							metavars[name] = join_ast_grep_multi_nodes(nodes as []json2.Any)
						}
					}
				}
			}
		}
	}
	return StructuralSearchMatch{
		path:          rel_path
		line:          start_line
		col:           start_col
		end_line:      end_line
		end_col:       end_col
		text:          matched_text
		language:      match_lang
		metavariables: metavars
	}
}

fn json_int_field(obj map[string]json2.Any, key string) int {
	val := obj[key] or { return 0 }
	return match val {
		int { val }
		i64 { int(val) }
		f64 { int(val) }
		else { 0 }
	}
}

fn join_ast_grep_multi_nodes(nodes []json2.Any) string {
	mut parts := []string{cap: nodes.len}
	mut has_comma_token := false
	for node in nodes {
		if node is map[string]json2.Any {
			text := json_string_field(node as map[string]json2.Any, 'text').trim_space()
			if text.len > 0 {
				if text == ',' {
					has_comma_token = true
				}
				parts << text
			}
		}
	}
	if parts.len == 0 {
		return ''
	}
	if !has_comma_token {
		return parts.join(', ')
	}
	mut out := strings.new_builder(64)
	for i, part in parts {
		if i > 0 && part != ',' {
			out.write_byte(` `)
		}
		out.write_string(part)
	}
	return out.str()
}

// --- Pure-V Structural Fallback Engine ---

fn run_pure_v_structural_search(target StructuralSearchTarget, pattern string,
	pat_tokens []StructuralToken, lang string, max_results int, note string) !StructuralSearchResult {
	mut candidate_files := []string{}
	mut walker_truncated := false
	if target.is_file {
		candidate_files << target.rel_path
	} else {
		start_dir := if target.rel_path == '.' {
			target.canonical_root
		} else {
			os.join_path(target.canonical_root, target.rel_path)
		}
		mut walker := WorkspaceWalker{
			root:      target.canonical_root
			max_files: max_workspace_file_count + 1
			files:     []string{cap: 256}
		}
		os.walk_dir(start_dir, walker.visit)!
		walker.files.sort()
		walker_truncated = walker.stopped || walker.files.len > max_workspace_file_count
		if walker.files.len > max_workspace_file_count {
			walker.files = walker.files[..max_workspace_file_count]
		}
		candidate_files = walker.files.clone()
	}

	allowed_exts := structural_search_extensions_for_lang(lang)
	mut matches := []StructuralSearchMatch{cap: 16}
	mut truncated := walker_truncated
	mut bytes_scanned := 0

	for raw_rel in candidate_files {
		rel_path := raw_rel.replace('\\', '/')
		if allowed_exts.len > 0 && os.file_ext(rel_path).to_lower() !in allowed_exts {
			continue
		}
		confined_verify_read_target(target.canonical_root, rel_path) or { continue }
		abs_path := resolve_workspace_file_path(target.canonical_root, rel_path) or { continue }
		if os.file_size(abs_path) > max_workspace_file_bytes {
			continue
		}
		content := read_workspace_text_file(abs_path) or { continue }
		bytes_scanned += content.len
		if bytes_scanned > max_structural_search_scan_bytes {
			truncated = true
			break
		}
		file_lang := if lang.len > 0 {
			lang
		} else {
			structural_search_language_for_file(rel_path)
		}
		hash_comments := structural_search_file_uses_hash_comments(rel_path, file_lang)
		remaining := max_results - matches.len
		if remaining <= 0 {
			truncated = true
			break
		}
		file_truncated := structural_search_file_content(mut matches, rel_path, content,
			pat_tokens, file_lang, hash_comments, remaining)
		if file_truncated {
			truncated = true
			break
		}
	}

	return StructuralSearchResult{
		pattern:       pattern
		language:      lang
		path:          if target.rel_path == '.' { '' } else { target.rel_path }
		engine:        'pure-v'
		ast_grep_used: false
		matches:       matches
		total_matches: matches.len
		truncated:     truncated
		note:          note
	}
}

fn structural_compile_pattern(pattern string) ![]StructuralToken {
	tokens := structural_tokenize(pattern, true, false)
	if tokens.len == 0 {
		return error('structural search pattern must contain at least one token')
	}
	mut has_non_wildcard := false
	for tok in tokens {
		if tok.kind !in [.meta_single, .meta_multi] {
			has_non_wildcard = true
			break
		}
	}
	if !has_non_wildcard {
		return error('structural search pattern must contain at least one concrete syntax token')
	}
	return tokens
}

fn structural_search_file_content(mut matches []StructuralSearchMatch, rel_path string,
	content string, pat_tokens []StructuralToken, file_lang string, hash_comments bool,
	max_add int) bool {
	src_tokens := structural_tokenize(content, false, hash_comments)
	if src_tokens.len == 0 {
		return false
	}
	mut added := 0
	mut s_idx := 0
	for s_idx < src_tokens.len {
		if attempt := structural_match_at(content, src_tokens, pat_tokens, s_idx) {
			if attempt.end_s > s_idx {
				first_tok := src_tokens[s_idx]
				last_tok := src_tokens[attempt.end_s - 1]
				snippet := content[first_tok.start..last_tok.end]
				matches << StructuralSearchMatch{
					path:          rel_path
					line:          first_tok.line
					col:           first_tok.col
					end_line:      last_tok.end_line
					end_col:       last_tok.end_col
					text:          workspace_excerpt(snippet, max_structural_search_excerpt_bytes)
					language:      file_lang
					metavariables: attempt.captures
				}
				added++
				if added >= max_add {
					return true
				}
			}
		}
		s_idx++
	}
	return false
}

fn is_ident_start_byte(ch u8) bool {
	return (ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`) || ch == `_`
}

fn is_ident_continue_byte(ch u8) bool {
	return is_ident_start_byte(ch) || (ch >= `0` && ch <= `9`)
}

fn is_meta_name_start_byte(ch u8) bool {
	return (ch >= `A` && ch <= `Z`) || ch == `_`
}

fn is_meta_name_continue_byte(ch u8) bool {
	return (ch >= `A` && ch <= `Z`) || (ch >= `0` && ch <= `9`) || ch == `_`
}

fn structural_tokenize(src string, is_pattern bool, hash_comments bool) []StructuralToken {
	mut tokens := []StructuralToken{cap: 64}
	mut line := 1
	mut line_start := 0
	mut i := 0
	for i < src.len {
		ch := src[i]
		// Whitespace
		if ch in [` `, `\t`, `\r`, `\n`] {
			if ch == `\n` {
				line++
				line_start = i + 1
			} else if ch == `\r` {
				if i + 1 < src.len && src[i + 1] == `\n` {
					i++
				}
				line++
				line_start = i + 1
			}
			i++
			continue
		}
		// Line comments: // or #
		if !is_pattern && ch == `/` && i + 1 < src.len && src[i + 1] == `/` {
			i += 2
			for i < src.len && src[i] != `\n` && src[i] != `\r` {
				i++
			}
			continue
		}
		if !is_pattern && hash_comments && ch == `#` {
			i++
			for i < src.len && src[i] != `\n` && src[i] != `\r` {
				i++
			}
			continue
		}
		// Block comments: /* ... */
		if !is_pattern && ch == `/` && i + 1 < src.len && src[i + 1] == `*` {
			i += 2
			for i < src.len {
				if src[i] == `*` && i + 1 < src.len && src[i + 1] == `/` {
					i += 2
					break
				}
				if src[i] == `\n` {
					line++
					line_start = i + 1
				} else if src[i] == `\r` {
					if i + 1 < src.len && src[i + 1] == `\n` {
						i++
					}
					line++
					line_start = i + 1
				}
				i++
			}
			continue
		}

		start := i
		start_line := line
		start_col := i - line_start + 1

		// Pattern metavariables: $$$NAME / $$$ / $NAME
		if is_pattern && ch == `$` {
			if i + 2 < src.len && src[i + 1] == `$` && src[i + 2] == `$` {
				mut j := i + 3
				if j < src.len && is_meta_name_start_byte(src[j]) {
					j++
					for j < src.len && is_meta_name_continue_byte(src[j]) {
						j++
					}
				}
				raw_name := src[i + 3..j]
				meta_name := if raw_name == '_' { '' } else { raw_name }
				tokens << StructuralToken{
					kind:      .meta_multi
					text:      src[start..j]
					meta_name: meta_name
					start:     start
					end:       j
					line:      start_line
					col:       start_col
					end_line:  line
					end_col:   j - line_start + 1
				}
				i = j
				continue
			}
			if i + 1 < src.len && is_meta_name_start_byte(src[i + 1]) {
				mut j := i + 2
				for j < src.len && is_meta_name_continue_byte(src[j]) {
					j++
				}
				raw_name := src[i + 1..j]
				meta_name := if raw_name == '_' { '' } else { raw_name }
				tokens << StructuralToken{
					kind:      .meta_single
					text:      src[start..j]
					meta_name: meta_name
					start:     start
					end:       j
					line:      start_line
					col:       start_col
					end_line:  line
					end_col:   j - line_start + 1
				}
				i = j
				continue
			}
		}

		// String literals (including triple-quoted Python strings and backtick literals)
		if ch in [`"`, `'`, u8(0x60)] {
			quote := ch
			triple := quote != u8(0x60) && i + 2 < src.len && src[i + 1] == quote
				&& src[i + 2] == quote
			if triple {
				i += 3
				for i < src.len {
					if src[i] == `\\` && i + 1 < src.len {
						if src[i + 1] == `\n` {
							line++
							line_start = i + 2
						}
						i += 2
						continue
					}
					if src[i] == quote && i + 2 < src.len && src[i + 1] == quote
						&& src[i + 2] == quote {
						i += 3
						break
					}
					if src[i] == `\n` {
						line++
						line_start = i + 1
					}
					i++
				}
			} else {
				i++
				for i < src.len {
					if src[i] == `\\` && i + 1 < src.len {
						if src[i + 1] == `\n` {
							line++
							line_start = i + 2
						}
						i += 2
						continue
					}
					if src[i] == quote {
						i++
						break
					}
					if src[i] == `\n` {
						line++
						line_start = i + 1
						if quote != u8(0x60) {
							// Unterminated single-line quote: stop cleanly at newline.
							i++
							break
						}
					}
					i++
				}
			}
			tokens << StructuralToken{
				kind:     .string_lit
				text:     src[start..i]
				start:    start
				end:      i
				line:     start_line
				col:      start_col
				end_line: line
				end_col:  i - line_start + 1
			}
			continue
		}

		// Numbers
		if ch >= `0` && ch <= `9` {
			mut j := i + 1
			for j < src.len {
				c := src[j]
				if (c >= `0` && c <= `9`) || (c >= `a` && c <= `z`) || (c >= `A` && c <= `Z`)
					|| c == `_` || (c == `.` && j + 1 < src.len && src[j + 1] >= `0`
					&& src[j + 1] <= `9`) {
					j++
				} else {
					break
				}
			}
			tokens << StructuralToken{
				kind:     .number
				text:     src[start..j]
				start:    start
				end:      j
				line:     start_line
				col:      start_col
				end_line: line
				end_col:  j - line_start + 1
			}
			i = j
			continue
		}

		// Identifiers (including JS/TS $foo lowercase identifiers in source)
		if is_ident_start_byte(ch) || (ch == `$` && i + 1 < src.len && is_ident_start_byte(src[i + 1])) {
			mut j := i + 1
			for j < src.len && is_ident_continue_byte(src[j]) {
				j++
			}
			tokens << StructuralToken{
				kind:     .ident
				text:     src[start..j]
				start:    start
				end:      j
				line:     start_line
				col:      start_col
				end_line: line
				end_col:  j - line_start + 1
			}
			i = j
			continue
		}

		// Multi-character operators / punctuation
		mut op_len := 1
		if i + 2 < src.len {
			tri := src[i..i + 3]
			if tri in ['===', '!==', '...', '<<=', '>>=', '**='] {
				op_len = 3
			}
		}
		if op_len == 1 && i + 1 < src.len {
			bi := src[i..i + 2]
			if bi in ['==', '!=', '<=', '>=', ':=', '=>', '->', '&&', '||', '::', '<<', '>>', '+=',
				'-=', '*=', '/=', '%=', '++', '--', '??', '?.', '**'] {
				op_len = 2
			}
		}
		i += op_len
		tokens << StructuralToken{
			kind:     .punct
			text:     src[start..i]
			start:    start
			end:      i
			line:     start_line
			col:      start_col
			end_line: line
			end_col:  i - line_start + 1
		}
	}
	return tokens
}

fn structural_slice_text(src string, tokens []StructuralToken, start_idx int, end_idx int) string {
	if end_idx <= start_idx || start_idx < 0 || end_idx > tokens.len {
		return ''
	}
	return src[tokens[start_idx].start..tokens[end_idx - 1].end].trim_space()
}

fn structural_match_at(src string, src_tokens []StructuralToken, pat_tokens []StructuralToken,
	start_s int) ?StructuralMatchAttempt {
	mut captures := map[string]string{}
	end_s := structural_match_seq(src, src_tokens, pat_tokens, 0, start_s, mut captures) or {
		return none
	}
	return StructuralMatchAttempt{
		end_s:    end_s
		captures: captures
	}
}

fn structural_match_seq(src string, src_tokens []StructuralToken, pat_tokens []StructuralToken,
	p_idx int, s_idx int, mut captures map[string]string) ?int {
	if p_idx == pat_tokens.len {
		return s_idx
	}
	pt := pat_tokens[p_idx]
	match pt.kind {
		.ident, .number, .string_lit, .punct {
			if s_idx >= src_tokens.len {
				return none
			}
			st := src_tokens[s_idx]
			if st.kind != pt.kind || st.text != pt.text {
				return none
			}
			return structural_match_seq(src, src_tokens, pat_tokens, p_idx + 1, s_idx + 1, mut captures)
		}
		.meta_multi {
			if p_idx + 1 == pat_tokens.len {
				end_s := structural_consume_trailing_multi(src_tokens, s_idx)
				captured := structural_slice_text(src, src_tokens, s_idx, end_s)
				if pt.meta_name.len > 0 {
					if existing := captures[pt.meta_name] {
						if existing != captured {
							return none
						}
					}
					captures[pt.meta_name] = captured
				}
				return end_s
			}
			next_pt := pat_tokens[p_idx + 1]
			mut depth := 0
			limit := if s_idx + max_structural_search_multi_tokens < src_tokens.len {
				s_idx + max_structural_search_multi_tokens
			} else {
				src_tokens.len
			}
			mut k := s_idx
			for k <= limit {
				if depth == 0 {
					can_try := next_pt.kind in [.meta_single, .meta_multi]
						|| (k < src_tokens.len && src_tokens[k].kind == next_pt.kind
							&& src_tokens[k].text == next_pt.text)
					if can_try {
						captured := structural_slice_text(src, src_tokens, s_idx, k)
						mut ok := true
						if pt.meta_name.len > 0 {
							if existing := captures[pt.meta_name] {
								if existing != captured {
									ok = false
								}
							}
						}
						if ok {
							mut next_caps := captures.clone()
							if pt.meta_name.len > 0 {
								next_caps[pt.meta_name] = captured
							}
							if res_end := structural_match_seq(src, src_tokens, pat_tokens,
								p_idx + 1, k, mut next_caps) {
								captures = next_caps.clone()
								return res_end
							}
						}
					}
				}
				if k >= limit || k >= src_tokens.len {
					break
				}
				t := src_tokens[k].text
				if t in ['(', '[', '{'] {
					depth++
				} else if t in [')', ']', '}'] {
					depth--
					if depth < 0 {
						break
					}
				}
				k++
			}
			return none
		}
		.meta_single {
			if s_idx >= src_tokens.len {
				return none
			}
			first := src_tokens[s_idx]
			if first.kind == .punct && first.text in [',', ';', ')', ']', '}'] {
				return none
			}
			end_s := structural_consume_single_end(pat_tokens, p_idx, src_tokens, s_idx) or {
				return none
			}
			captured := structural_slice_text(src, src_tokens, s_idx, end_s)
			if pt.meta_name.len > 0 {
				if existing := captures[pt.meta_name] {
					if existing != captured {
						return none
					}
				}
				captures[pt.meta_name] = captured
			}
			return structural_match_seq(src, src_tokens, pat_tokens, p_idx + 1, end_s, mut captures)
		}
	}
}

fn structural_consume_trailing_multi(src_tokens []StructuralToken, s_idx int) int {
	if s_idx >= src_tokens.len {
		return s_idx
	}
	mut depth := 0
	mut k := s_idx
	limit := if s_idx + max_structural_search_multi_tokens < src_tokens.len {
		s_idx + max_structural_search_multi_tokens
	} else {
		src_tokens.len
	}
	for k < limit {
		tok := src_tokens[k]
		if depth == 0 && k > s_idx && tok.line > src_tokens[k - 1].end_line {
			break
		}
		if depth == 0 && tok.kind == .punct && tok.text == ';' {
			break
		}
		if tok.text in ['(', '[', '{'] {
			depth++
		} else if tok.text in [')', ']', '}'] {
			if depth == 0 {
				break
			}
			depth--
		}
		k++
	}
	return k
}

fn structural_consume_balanced_group(src_tokens []StructuralToken, s_idx int) ?int {
	if s_idx >= src_tokens.len {
		return none
	}
	open := src_tokens[s_idx].text
	if open !in ['(', '[', '{'] {
		return none
	}
	mut depth := 1
	mut k := s_idx + 1
	limit := if s_idx + max_structural_search_multi_tokens < src_tokens.len {
		s_idx + max_structural_search_multi_tokens
	} else {
		src_tokens.len
	}
	for k < limit {
		t := src_tokens[k].text
		if t in ['(', '[', '{'] {
			depth++
		} else if t in [')', ']', '}'] {
			depth--
			if depth == 0 {
				return k + 1
			}
		}
		k++
	}
	return none
}

fn structural_consume_atom(src_tokens []StructuralToken, s_idx int, with_postfix bool) ?int {
	if s_idx >= src_tokens.len {
		return none
	}
	mut k := s_idx
	if src_tokens[k].kind == .punct && src_tokens[k].text in ['!', '-', '+', '*', '&', '~'] {
		k++
		if k >= src_tokens.len {
			return none
		}
	}
	if src_tokens[k].text in ['(', '[', '{'] {
		k = structural_consume_balanced_group(src_tokens, k) or { return none }
	} else if src_tokens[k].kind in [.ident, .number, .string_lit] {
		k++
	} else {
		return none
	}
	if !with_postfix {
		return k
	}
	for k < src_tokens.len && k - s_idx < max_structural_search_expr_tokens {
		prev := src_tokens[k - 1]
		cur := src_tokens[k]
		if cur.kind == .punct && cur.text == '.' && k + 1 < src_tokens.len
			&& src_tokens[k + 1].kind == .ident {
			k += 2
			continue
		}
		if cur.text in ['(', '['] && cur.line == prev.end_line {
			k = structural_consume_balanced_group(src_tokens, k) or { break }
			continue
		}
		break
	}
	return k
}

fn structural_consume_single_end(pat_tokens []StructuralToken, p_idx int,
	src_tokens []StructuralToken, s_idx int) ?int {
	// Delimiter-bounded single metavariable before `,`, `;`, `)`, `]`, `}`, `{`, `:`.
	if p_idx + 1 < pat_tokens.len {
		next_pt := pat_tokens[p_idx + 1]
		if next_pt.kind == .punct && next_pt.text in [',', ';', ')', ']', '}', '{', ':'] {
			mut depth := 0
			mut k := s_idx
			limit := if s_idx + max_structural_search_expr_tokens < src_tokens.len {
				s_idx + max_structural_search_expr_tokens
			} else {
				src_tokens.len
			}
			for k < limit {
				cur := src_tokens[k]
				if depth == 0 && k > s_idx && cur.kind == next_pt.kind && cur.text == next_pt.text {
					return k
				}
				if depth == 0 && cur.kind == .punct && cur.text in [';', ')', ']', '}'] {
					return none
				}
				if cur.text in ['(', '[', '{'] {
					depth++
				} else if cur.text in [')', ']', '}'] {
					depth--
					if depth < 0 {
						return none
					}
				}
				k++
			}
			return none
		}
		return structural_consume_atom(src_tokens, s_idx, false)
	}

	// Trailing single metavariable: declaration identifiers stop before `{`, `(`, `:`, `extends`, etc.
	prev_is_decl := p_idx > 0 && pat_tokens[p_idx - 1].kind == .ident
		&& pat_tokens[p_idx - 1].text in ['class', 'struct', 'interface', 'enum', 'trait', 'type',
			'fn', 'func', 'def', 'module', 'package', 'import']
	if prev_is_decl {
		return structural_consume_atom(src_tokens, s_idx, false)
	}

	// Value expression position (e.g., `const $VAR = $VAL` or `return $VAL`).
	mut k := structural_consume_atom(src_tokens, s_idx, true) or { return none }
	for k < src_tokens.len && k - s_idx < max_structural_search_expr_tokens {
		prev := src_tokens[k - 1]
		op := src_tokens[k]
		if op.line != prev.end_line {
			break
		}
		is_bin_op := (op.kind == .punct
			&& op.text in ['+', '-', '*', '/', '%', '==', '!=', '<', '>', '<=', '>=', '&&', '||',
				'&', '|', '^', '<<', '>>', '??'])
			|| (op.kind == .ident && op.text in ['as', 'or'])
		if !is_bin_op {
			break
		}
		next_end := structural_consume_atom(src_tokens, k + 1, true) or { break }
		k = next_end
	}
	return k
}
