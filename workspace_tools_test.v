module main

import os
import uuid
import encoding.utf8
import json2

fn test_workspace_file_tools_bound_paths_and_skip_symlinks() {
	root := os.join_path(os.temp_dir(), 'veasel-workspace-${uuid.new_v4().str()}')
	external := os.join_path(os.temp_dir(), 'veasel-workspace-external-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(root, 'src')) or { panic(err) }
	os.mkdir_all(os.join_path(root, '.git', 'objects')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'node_modules', 'fixture')) or { panic(err) }
	os.mkdir_all(external) or { panic(err) }
	defer {
		os.rmdir_all(root) or {}
		os.rmdir_all(external) or {}
	}
	os.write_file(os.join_path(root, 'README.md'), 'Veasel workspace fixture\n') or { panic(err) }
	os.write_file(os.join_path(root, 'src', 'main.v'), 'module example\nfn main() {}\n') or {
		panic(err)
	}
	os.write_file(os.join_path(root, '.git', 'objects', 'secret'), 'ignored git object') or {
		panic(err)
	}
	os.write_file(os.join_path(root, 'node_modules', 'fixture', 'secret.js'), 'ignored dependency') or {
		panic(err)
	}
	os.write_file(os.join_path(external, 'secret.txt'), 'outside workspace') or { panic(err) }
	os.symlink(external, os.join_path(root, 'outside-link')) or { panic(err) }
	os.symlink(os.join_path(root, 'src', 'main.v'), os.join_path(root, 'src-link.v')) or {
		panic(err)
	}
	files := workspace_files(root, max_workspace_list_results) or { panic(err) }
	assert files.files == ['README.md', 'src/main.v']
	assert !files.truncated
	subdirectory_files := workspace_files_from(root, 'src', max_workspace_list_results) or { panic(err) }
	assert subdirectory_files.files == ['src/main.v']
	assert !subdirectory_files.truncated
	single_file := workspace_files_from(root, 'src/main.v', max_workspace_list_results) or {
		panic(err)
	}
	assert single_file.files == ['src/main.v']
	assert !single_file.truncated
	assert workspace_files_from_error_contains(root, '../outside', 'must not leave')
	assert workspace_files_from_error_contains(root, '../outside/secret.txt', 'must not leave')
	assert workspace_files_from_error_contains(root, 'outside-link', 'symbolic links')
	assert workspace_files_from_error_contains(root, 'src-link.v', 'symbolic links')
	assert workspace_files_from_error_contains(root, '.git', 'ignored')
	assert workspace_files_from_error_contains(root, '.git/objects/secret', 'ignored')
	assert workspace_files_from_error_contains(root, 'node_modules', 'ignored')
	limited_files := workspace_files(root, 1) or { panic(err) }
	assert limited_files.files == ['README.md']
	assert limited_files.truncated
	assert workspace_files_error_contains(root, 0, 'listing limit')
	assert workspace_file(root, 'src/main.v') or { panic(err) } == WorkspaceFileContent{
		path:    'src/main.v'
		content: 'module example\nfn main() {}\n'
	}
	range := workspace_file_range(root, 'src/main.v', 2, 1) or { panic(err) }
	assert range.path == 'src/main.v'
	assert range.start_line == 2
	assert range.end_line == 2
	assert range.total_lines == 2
	assert range.content == '2: fn main() {}\n'
	assert !range.truncated
	assert workspace_file_range_error_contains(root, 'src/main.v', 0, 1, 'line range')
	assert workspace_file_range_error_contains(root, 'src/main.v', 4, 1, 'line count')
	assert workspace_file_error_contains(root, '../outside-link/secret.txt', 'must not leave')
	assert workspace_file_error_contains(root, 'outside-link/secret.txt', 'escapes')
}

fn test_workspace_file_range_preserves_line_endings_and_bounds_utf8_output() {
	root := os.join_path(os.temp_dir(), 'veasel-workspace-range-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	path := os.join_path(root, 'mixed.txt')
	os.write_file(path, 'α\r\n\nβ\rγ\n') or { panic(err) }
	first := workspace_file_range(root, 'mixed.txt', 1, 2) or { panic(err) }
	assert first.total_lines == 4
	assert first.end_line == 2
	assert first.content == '1: α\n2: \n'
	assert first.truncated
	last := workspace_file_range(root, 'mixed.txt', 3, 2) or { panic(err) }
	assert last.total_lines == 4
	assert last.end_line == 4
	assert last.content == '3: β\n4: γ\n'
	assert !last.truncated

	os.write_file(path, 'λ'.repeat(max_workspace_read_range_bytes / 2 + 20)) or { panic(err) }
	long_line := workspace_file_range(root, 'mixed.txt', 1, 1) or { panic(err) }
	assert long_line.truncated
	assert long_line.content.len <= max_workspace_read_range_bytes
	assert long_line.content.len >= max_workspace_read_range_bytes - 1
	assert utf8.validate(long_line.content.str, long_line.content.len)
	os.write_file(path, 'x'.repeat(max_workspace_read_range_bytes + 20)) or { panic(err) }
	max_line := workspace_file_range(root, 'mixed.txt', 1, 1) or { panic(err) }
	assert max_line.content.len == max_workspace_read_range_bytes
	first_line := 'x'.repeat(max_workspace_read_range_bytes - 7)
	os.write_file(path, '${first_line}\nsecond\n') or { panic(err) }
	near_limit := workspace_file_range(root, 'mixed.txt', 1, 2) or { panic(err) }
	assert near_limit.end_line == 1
	assert near_limit.total_lines == 2
	assert near_limit.truncated
	assert !near_limit.content.contains('second')
}

fn test_workspace_replacement_edit_preserves_file_and_requires_unique_anchor() {
	root := os.join_path(os.temp_dir(), 'veasel-workspace-replacement-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	original := 'before\naria-label="Documentation"\nafter\n'
	os.write_file(os.join_path(root, 'DocsLayout.astro'), original) or { panic(err) }
	draft := prepare_workspace_replacement_edit(root, 'DocsLayout.astro', 'aria-label="Documentation"',
		'aria-label="Documentation navigation"') or { panic(err) }
	assert draft.content == 'before\naria-label="Documentation navigation"\nafter\n'
	assert draft.expected_hash == workspace_content_hash(original)
	assert draft.diff.contains('aria-label="Documentation navigation"')
	assert workspace_replacement_edit_error_contains(root, 'DocsLayout.astro', 'missing', 'found 0')
	os.write_file(os.join_path(root, 'DocsLayout.astro'), 'match match') or { panic(err) }
	assert workspace_replacement_edit_error_contains(root, 'DocsLayout.astro', 'match', 'found at least 2')
}

fn test_workspace_replacement_edit_supports_large_files_with_small_diffs() {
	root := os.join_path(os.temp_dir(), 'veasel-workspace-large-replacement-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	original := 'line\n'.repeat(2_500) + '  .docs-sidebar {\n    position: static;\n  }\n' + 'tail\n'.repeat(20)
	os.write_file(os.join_path(root, 'global.css'), original) or { panic(err) }
	draft := prepare_workspace_replacement_edit(root, 'global.css', '    position: static;',
		'    position: static;\n    top: auto;') or { panic(err) }
	assert draft.content == original.replace('    position: static;',
		'    position: static;\n    top: auto;')
	assert draft.diff.contains('+    top: auto;')
	assert draft.diff.split_into_lines().len < 20
	assert draft.expected_hash == workspace_content_hash(original)
}

fn test_workspace_edit_bounds_line_ending_diff_metadata() {
	root := os.join_path(os.temp_dir(), 'veasel-workspace-line-ending-diff-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	original := 'line\n'.repeat(2_100)
	updated := 'line\r\n'.repeat(2_100)
	os.write_file(os.join_path(root, 'large.txt'), original) or { panic(err) }
	_ := prepare_workspace_edit(root, 'large.txt', updated) or {
		assert err.msg().contains('2000-line diff limit')
		return
	}
	assert false, 'line-ending metadata must count toward the bounded diff size'
}

fn workspace_replacement_edit_error_contains(root string, path string, old_text string,
	expected string) bool {
	_ := prepare_workspace_replacement_edit(root, path, old_text, 'replacement') or {
		return err.msg().contains(expected)
	}
	return false
}

fn test_workspace_replacement_edit_reports_ambiguous_match_lines_without_changing_file() {
	root := os.join_path(os.temp_dir(), 'veasel-workspace-ambiguous-edit-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	original := 'sidebar menu: Browse sections\nfooter: Browse sections\n'
	os.write_file(os.join_path(root, 'README.md'), original) or { panic(err) }
	assert workspace_replacement_edit_error_contains(root, 'README.md', 'Browse sections',
		'first matches on lines 1 and 2')
	assert workspace_replacement_edit_error_contains(root, 'README.md', 'Browse sections',
		'Expand old_text with adjacent unchanged lines')
	assert os.read_file(os.join_path(root, 'README.md')) or { panic(err) } == original
	carriage_return_content := 'header\rsidebar menu: Browse sections\rfooter: Browse sections\r'
	os.write_file(os.join_path(root, 'README-cr.txt'), carriage_return_content) or { panic(err) }
	assert workspace_replacement_edit_error_contains(root, 'README-cr.txt', 'Browse sections',
		'first matches on lines 2 and 3')
	assert os.read_file(os.join_path(root, 'README-cr.txt')) or { panic(err) } == carriage_return_content
}

fn test_workspace_search_is_literal_bounded_and_skips_binary_files() {
	root := os.join_path(os.temp_dir(), 'veasel-workspace-search-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	os.write_file(os.join_path(root, 'one.txt'), 'alpha\nneedle in one\n') or { panic(err) }
	os.write_file(os.join_path(root, 'two.txt'), 'needle in two\n') or { panic(err) }
	os.write_file(os.join_path(root, 'mixed.txt'), 'first\rneedle carriage\r\nneedle windows\nprefix needle unicode🙂\rneedle final') or {
		panic(err)
	}
	os.write_file(os.join_path(root, 'binary.dat'), 'skip\x00needle') or { panic(err) }
	os.write_file(os.join_path(root, 'invalid-utf8.dat'), '\xff') or { panic(err) }
	result := workspace_search(root, 'needle') or { panic(err) }
	assert result.matches.len == 6
	assert result.matches[0] == WorkspaceSearchMatch{
		path: 'mixed.txt'
		line: 2
		text: 'needle carriage'
	}
	assert result.matches[1] == WorkspaceSearchMatch{
		path: 'mixed.txt'
		line: 3
		text: 'needle windows'
	}
	assert result.matches[2] == WorkspaceSearchMatch{
		path: 'mixed.txt'
		line: 4
		text: 'prefix needle unicode🙂'
	}
	assert result.matches[3] == WorkspaceSearchMatch{
		path: 'mixed.txt'
		line: 5
		text: 'needle final'
	}
	assert result.matches[4] == WorkspaceSearchMatch{
		path: 'one.txt'
		line: 2
		text: 'needle in one'
	}
	assert result.matches[5].path == 'two.txt'
	assert result.matches[5].line == 1
	assert !result.truncated
	assert workspace_file_error_contains(root, 'binary.dat', 'binary files')
	assert workspace_file_error_contains(root, 'invalid-utf8.dat', 'UTF-8')
	assert workspace_search_error_contains(root, '   ', 'search query')
	assert workspace_search_error_contains(root, 'x'.repeat(max_workspace_query_bytes + 1),
		'search query')
}

fn test_workspace_search_falls_back_to_longest_query_terms() {
	root := os.join_path(os.temp_dir(), 'veasel-workspace-search-terms-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	os.write_file(os.join_path(root, 'DocsLayout.astro'), 'docs sections expose a sidebar control\n') or {
		panic(err)
	}
	os.write_file(os.join_path(root, 'SiteLayout.astro'), 'main navigation\n') or { panic(err) }
	result := workspace_search(root, 'docs sidebar navigation') or { panic(err) }
	assert result.matches.len == 2
	assert result.matches[0] == WorkspaceSearchMatch{
		path: 'DocsLayout.astro'
		line: 1
		text: 'docs sections expose a sidebar control'
	}
	assert result.matches[1].path == 'SiteLayout.astro'
}

fn test_workspace_search_fallback_ranks_terms_before_truncating() {
	root := os.join_path(os.temp_dir(), 'veasel-workspace-search-ranking-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	os.write_file(os.join_path(root, 'results.txt'), 'navigation\n'.repeat(101) + 'docs sidebar\n') or {
		panic(err)
	}
	result := workspace_search(root, 'docs sidebar navigation') or { panic(err) }
	assert result.matches.len == max_workspace_search_results
	assert result.truncated
	assert result.matches[0] == WorkspaceSearchMatch{
		path: 'results.txt'
		line: 102
		text: 'docs sidebar'
	}
	os.write_file(os.join_path(root, 'results.txt'), 'navigation\n'.repeat(100)) or { panic(err) }
	limited := workspace_search(root, 'docs sidebar navigation') or { panic(err) }
	assert limited.matches.len == max_workspace_search_results
	assert limited.truncated
}

fn test_workspace_excerpt_trims_and_crops_once_at_utf8_boundaries() {
	assert workspace_excerpt('\t  hello\r', 5) == 'hello'
	assert workspace_excerpt('x'.repeat(4_096), 5) == 'xxxxx'
	assert workspace_excerpt('aéx', 2) == 'a'
	assert workspace_excerpt('éx', 2) == 'é'
	assert workspace_excerpt(' \t\r', 4) == ''
	assert workspace_excerpt('hello', 0) == ''
}

fn test_workspace_edit_is_diffed_confined_and_stale_safe() {
	root := os.join_path(os.temp_dir(), 'veasel-workspace-edit-${uuid.new_v4().str()}')
	external := os.join_path(os.temp_dir(), 'veasel-workspace-edit-external-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(root, 'src')) or { panic(err) }
	os.mkdir_all(external) or { panic(err) }
	defer {
		os.rmdir_all(root) or {}
		os.rmdir_all(external) or {}
	}
	path := os.join_path(root, 'src', 'main.v')
	os.write_file(path, 'module fixture\nfn main() {}\n') or { panic(err) }
	$if !windows {
		os.chmod(path, 0o640) or { panic(err) }
	}
	os.write_file(os.join_path(external, 'secret'), 'outside') or { panic(err) }
	os.symlink(external, os.join_path(root, 'linked')) or { panic(err) }
	draft := prepare_workspace_edit(root, 'src/main.v', 'module fixture\nfn main() { println(1) }\n') or {
		panic(err)
	}
	assert draft.diff.contains('-fn main() {}')
	assert draft.diff.contains('+fn main() { println(1) }')
	assert !draft.create_file
	assert draft.expected_hash == workspace_content_hash('module fixture\nfn main() {}\n')
	new_draft := prepare_workspace_edit(root, 'src/new.v', 'module fixture\n') or { panic(err) }
	assert new_draft.create_file
	assert new_draft.diff.contains('+module fixture')
	newline_draft := prepare_workspace_edit(root, 'src/main.v', 'module fixture\nfn main() {}') or {
		panic(err)
	}
	assert newline_draft.diff.contains('Line ending changes:')
	assert newline_draft.diff.contains('- line 2: LF')
	assert newline_draft.diff.contains('+ line 2: no line ending')
	crlf_draft := prepare_workspace_edit(root, 'src/main.v', 'module fixture\r\nfn main() {}\r\n') or {
		panic(err)
	}
	assert crlf_draft.diff.contains('- line 1: LF')
	assert crlf_draft.diff.contains('+ line 1: CRLF')
	assert workspace_edit_rejected(root, '../outside.txt')
	assert workspace_edit_rejected(root, 'linked/secret')
	assert workspace_edit_rejected(root, '.git/config')
	assert workspace_edit_rejected(root, 'src/hidden\x1b[31m.v')
	assert workspace_edit_content_rejected(root, 'src/main.v', 'module fixture\n\x1b[31mfn main() {}\n')

	edit := StoredWorkspaceEdit{
		id:            uuid.new_v4().str()
		path:          draft.path
		expected_hash: draft.expected_hash
		content:       draft.content
		diff:          draft.diff
		status:        'applying'
	}
	apply_workspace_edit(root, edit) or { panic(err) }
	assert os.read_file(path) or { panic(err) } == draft.content
	$if !windows {
		info := os.stat(path) or { panic(err) }
		assert int(info.mode & 0o777) == 0o640
	}
	stale := StoredWorkspaceEdit{
		id:            uuid.new_v4().str()
		path:          draft.path
		expected_hash: draft.expected_hash
		content:       'stale write\n'
		diff:          ''
		status:        'applying'
	}
	assert workspace_edit_apply_rejected(root, stale)
}

fn test_workspace_edit_refuses_while_git_index_lock_is_held() {
	root := os.join_path(os.temp_dir(), 'veasel-git-lock-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(root, '.git')) or { panic(err) }
	os.mkdir_all(os.join_path(root, 'src')) or { panic(err) }
	defer {
		os.rmdir_all(root) or {}
	}
	os.write_file(os.join_path(root, 'src', 'main.v'), 'module fixture\n') or { panic(err) }
	lock_path := os.join_path(root, '.git', 'index.lock')
	os.write_file(lock_path, '') or { panic(err) }
	_ := prepare_workspace_edit(root, 'src/main.v', 'module fixture\nfn main() {}\n') or {
		assert err.msg().contains('index.lock')
		os.rm(lock_path) or { panic(err) }
		draft := prepare_workspace_edit(root, 'src/main.v', 'module fixture\nfn main() {}\n') or {
			panic(err)
		}
		os.write_file(lock_path, '') or { panic(err) }
		edit := StoredWorkspaceEdit{
			id:            uuid.new_v4().str()
			path:          draft.path
			expected_hash: draft.expected_hash
			content:       draft.content
			diff:          draft.diff
			create_file:   draft.create_file
			status:        'applying'
		}
		apply_workspace_edit(root, edit) or {
			assert err.msg().contains('index.lock')
			return
		}
		assert false, 'apply should refuse while index.lock exists'
		return
	}
	assert false, 'prepare should refuse while index.lock exists'
}

fn test_workspace_git_directory_resolves_linked_worktree_pointer() {
	main_root := os.join_path(os.temp_dir(), 'veasel-git-main-${uuid.new_v4().str()}')
	worktree := os.join_path(os.temp_dir(), 'veasel-git-wt-${uuid.new_v4().str()}')
	gitdir := os.join_path(main_root, '.git', 'worktrees', 'feature')
	os.mkdir_all(gitdir) or { panic(err) }
	os.mkdir_all(worktree) or { panic(err) }
	defer {
		os.rmdir_all(main_root) or {}
		os.rmdir_all(worktree) or {}
	}
	os.write_file(os.join_path(worktree, '.git'), 'gitdir: ${gitdir}\n') or { panic(err) }
	os.write_file(os.join_path(main_root, '.git', 'config'), '[core]\n\trepositoryformatversion = 0\n') or {
		panic(err)
	}
	os.write_file(os.join_path(gitdir, 'commondir'), '../..\n') or { panic(err) }
	resolved := workspace_git_directory(worktree) or { panic(err) }
	assert resolved == os.real_path(gitdir)
	common := workspace_git_common_directory(worktree) or { panic(err) }
	assert common == os.real_path(os.join_path(main_root, '.git'))
	os.write_file(os.join_path(gitdir, 'HEAD.lock'), '') or { panic(err) }
	_ := prepare_workspace_edit(worktree, 'note.txt', 'hello\n') or {
		assert err.msg().contains('HEAD.lock')
		return
	}
	assert false, 'linked worktree prepare should refuse while HEAD.lock exists'
}

fn test_workspace_git_common_directory_does_not_confuse_parent_worktrees_path() {
	root := os.join_path(os.temp_dir(), 'worktrees', 'veasel-primary-git-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(os.dir(root)) or {} }
	_ = run_workspace_git_command_output(root, ['init', '--quiet', '-b', 'main'], 1024) or {
		panic(err)
	}
	common := workspace_git_common_directory(root) or { panic(err) }
	assert common == os.real_path(os.join_path(root, '.git'))
}

fn test_workspace_git_common_directory_keeps_submodule_gitdir() {
	parent := os.join_path(os.temp_dir(), 'veasel-submodule-common-${uuid.new_v4().str()}')
	root := os.join_path(parent, 'submodule')
	gitdir := os.join_path(parent, 'superproject', '.git', 'modules', 'worktrees', 'nested')
	os.mkdir_all(root) or { panic(err) }
	os.mkdir_all(gitdir) or { panic(err) }
	defer { os.rmdir_all(parent) or {} }
	os.write_file(os.join_path(root, '.git'), 'gitdir: ${gitdir}\n') or { panic(err) }
	common := workspace_git_common_directory(root) or { panic(err) }
	assert common == os.real_path(gitdir)
	outside := os.join_path(parent, 'superproject', 'outside')
	os.mkdir_all(outside) or { panic(err) }
	os.write_file(os.join_path(gitdir, 'commondir'), '../../../../outside\n') or { panic(err) }
	if _ := workspace_git_common_directory(root) {
		assert false, 'accepted a linked-worktree commondir outside its gitdir hierarchy'
	}
}

fn workspace_file_error_contains(root string, path string, expected string) bool {
	_ := workspace_file(root, path) or { return err.msg().contains(expected) }
	return false
}

fn workspace_file_range_error_contains(root string, path string, start_line int, line_count int,
	expected string) bool {
	_ := workspace_file_range(root, path, start_line, line_count) or { return err.msg().contains(expected) }
	return false
}

fn workspace_files_error_contains(root string, limit int, expected string) bool {
	_ := workspace_files(root, limit) or { return err.msg().contains(expected) }
	return false
}

fn workspace_files_from_error_contains(root string, relative_directory string, expected string) bool {
	_ := workspace_files_from(root, relative_directory, max_workspace_list_results) or {
		return err.msg().contains(expected)
	}
	return false
}

fn workspace_search_error_contains(root string, query string, expected string) bool {
	_ := workspace_search(root, query) or { return err.msg().contains(expected) }
	return false
}

fn workspace_edit_rejected(root string, path string) bool {
	_ := prepare_workspace_edit(root, path, 'proposed content\n') or { return true }
	return false
}

fn workspace_edit_apply_rejected(root string, edit StoredWorkspaceEdit) bool {
	apply_workspace_edit(root, edit) or { return err.msg().contains('changed after review') }
	return false
}

fn workspace_edit_content_rejected(root string, path string, content string) bool {
	_ := prepare_workspace_edit(root, path, content) or { return err.msg().contains('control characters') }
	return false
}

fn test_workspace_search_options_and_fs_crud() {
	root := os.join_path(os.temp_dir(), 'veasel-ws-crud-${uuid.new_v4().str()}')
	outside := os.join_path(os.temp_dir(), 'veasel-ws-outside-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(root, '.git')) or { panic(err) }
	os.mkdir_all(outside) or { panic(err) }
	defer {
		os.rmdir_all(root) or {}
		os.rmdir_all(outside) or {}
	}
	os.write_file(os.join_path(root, 'alpha.txt'), 'Token_One\ntoken_two\ntoken\n') or { panic(err) }
	os.symlink(outside, os.join_path(root, 'escape-dir')) or { panic(err) }

	// Case-insensitive search
	ci := workspace_search_with_options(root, 'TOKEN', WorkspaceSearchOptions{
		case_sensitive: false
	}) or { panic(err) }
	assert ci.matches.len == 3

	// Whole-word search ('token' should match line 3, not token_two or Token_One)
	ww := workspace_search_with_options(root, 'token', WorkspaceSearchOptions{
		case_sensitive: false
		whole_word:     true
	}) or { panic(err) }
	assert ww.matches.len == 1
	assert ww.matches[0].line == 3

	// Regex search
	rx := workspace_search_with_options(root, 'token_[a-z]+', WorkspaceSearchOptions{
		case_sensitive: false
		regex:          true
	}) or { panic(err) }
	assert rx.matches.len == 2

	// Invalid regex fails cleanly
	if _ := workspace_search_with_options(root, '[unclosed', WorkspaceSearchOptions{ regex: true }) {
		assert false, 'expected invalid regex error'
	}

	// Explorer CRUD: create dir, create file, rename file, delete file/dir
	dir_res := workspace_fs_create(root, WorkspaceFsCreateInput{
		path: 'src/nested'
		kind: 'dir'
	}) or { panic(err) }
	assert dir_res.ok && dir_res.kind == 'dir'
	file_res := workspace_fs_create(root, WorkspaceFsCreateInput{
		path:    'src/nested/hello.v'
		kind:    'file'
		content: 'module nested\n'
	}) or { panic(err) }
	assert file_res.ok && os.read_file(os.join_path(root, 'src/nested/hello.v')) or { '' } == 'module nested\n'

	rename_res := workspace_fs_rename(root, WorkspaceFsRenameInput{
		from: 'src/nested/hello.v'
		to:   'src/nested/renamed.v'
	}) or { panic(err) }
	assert rename_res.ok
	assert !os.exists(os.join_path(root, 'src/nested/hello.v'))
	assert os.exists(os.join_path(root, 'src/nested/renamed.v'))

	del_res := workspace_fs_delete(root, WorkspaceFsDeleteInput{
		path: 'src/nested/renamed.v'
	}) or { panic(err) }
	assert del_res.ok
	assert !os.exists(os.join_path(root, 'src/nested/renamed.v'))

	// Confinement: refuse .git writes and symlink escapes
	if _ := workspace_fs_create(root, WorkspaceFsCreateInput{
		path:    '.git/pwn'
		kind:    'file'
		content: 'bad'
	}) {
		assert false, 'expected .git write refusal'
	}
	if _ := workspace_fs_create(root, WorkspaceFsCreateInput{
		path:    'escape-dir/pwn.txt'
		kind:    'file'
		content: 'bad'
	}) {
		assert false, 'expected symlink escape refusal'
	}
}

fn run_ws_git(dir string, args []string) string {
	git_bin := os.find_abs_path_of_executable('git') or { panic('git not found') }
	mut full := if dir.len > 0 { ['-C', dir] } else { []string{} }
	full << args
	mut p := os.new_process(git_bin)
	p.set_args(full)
	p.set_redirect_stdio()
	p.run()
	out := p.stdout_slurp()
	err_out := p.stderr_slurp()
	p.wait()
	assert p.code == 0, 'git failed (${full}): ${out}\n${err_out}'
	return out.trim_space()
}

fn test_workspace_git_compare_graph_push_and_pr() {
	base_tmp := os.join_path(os.temp_dir(), 'veasel-ws-git-${uuid.new_v4().str()}')
	remote := os.join_path(base_tmp, 'remote.git')
	repo := os.join_path(base_tmp, 'repo')
	os.mkdir_all(remote) or { panic(err) }
	os.mkdir_all(repo) or { panic(err) }
	defer { os.rmdir_all(base_tmp) or {} }

	_ = run_ws_git('', ['init', '--bare', '-b', 'main', remote])
	_ = run_ws_git('', ['init', '-b', 'main', repo])
	run_ws_git(repo, ['config', 'user.email', 'test@veasel.local'])
	run_ws_git(repo, ['config', 'user.name', 'Veasel Test'])
	os.write_file(os.join_path(repo, 'README.md'), 'init\n') or { panic(err) }
	run_ws_git(repo, ['add', 'README.md'])
	run_ws_git(repo, ['commit', '-m', 'initial commit'])
	run_ws_git(repo, ['remote', 'add', 'origin', remote])
	run_ws_git(repo, ['push', '-u', 'origin', 'main'])

	// Feature branch diverges from main
	run_ws_git(repo, ['checkout', '-b', 'feat/compare-test'])
	os.write_file(os.join_path(repo, 'feature.txt'), 'line 1\nline 2\n') or { panic(err) }
	run_ws_git(repo, ['add', 'feature.txt'])
	run_ws_git(repo, ['commit', '-m', 'add feature'])

	// Advance main as well so two-dot vs three-dot differs
	run_ws_git(repo, ['checkout', 'main'])
	os.write_file(os.join_path(repo, 'main_only.txt'), 'main advance\n') or { panic(err) }
	run_ws_git(repo, ['add', 'main_only.txt'])
	run_ws_git(repo, ['commit', '-m', 'advance main'])
	run_ws_git(repo, ['checkout', 'feat/compare-test'])

	cmp_three := workspace_git_compare(repo, 'main', 'feat/compare-test', 'three') or { panic(err) }
	assert cmp_three.mode == 'three'
	assert cmp_three.ahead == 1
	assert cmp_three.behind == 1
	assert cmp_three.files.len == 1
	assert cmp_three.files[0].path == 'feature.txt'

	cmp_two := workspace_git_compare(repo, 'main', 'feat/compare-test', 'two') or { panic(err) }
	assert cmp_two.mode == 'two'
	assert cmp_two.files.any(it.path == 'main_only.txt')

	graph := workspace_git_graph(repo, 20) or { panic(err) }
	assert graph.commits.len == 3
	assert graph.commits.any(it.subject == 'add feature' && it.worktree_paths.len > 0)

	// Push feature branch succeeds cleanly to local bare remote
	push_feat := workspace_git_push(repo, WorkspaceGitPushInput{
		remote: 'origin'
		branch: 'feat/compare-test'
	}) or { panic(err) }
	assert push_feat.ok && push_feat.branch == 'feat/compare-test'

	// Push to main fails closed without confirm_default_branch
	run_ws_git(repo, ['checkout', 'main'])
	if _ := workspace_git_push(repo, WorkspaceGitPushInput{ remote: 'origin', branch: 'main' }) {
		assert false, 'expected default branch push refusal without confirmation'
	}

	// Pre-push hook requires confirm_push_hooks
	hook_path := os.join_path(repo, '.git', 'hooks', 'pre-push')
	os.write_file(hook_path, '#!/bin/sh\nexit 0\n') or { panic(err) }
	os.chmod(hook_path, 0o755) or { panic(err) }
	if _ := workspace_git_push(repo, WorkspaceGitPushInput{
		remote:                 'origin'
		branch:                 'main'
		confirm_default_branch: true
	}) {
		assert false, 'expected pre-push hook refusal without confirm_push_hooks'
	}
	push_main := workspace_git_push(repo, WorkspaceGitPushInput{
		remote:                 'origin'
		branch:                 'main'
		confirm_default_branch: true
		confirm_push_hooks:     true
	}) or { panic(err) }
	assert push_main.ok

	// PR creation rejects empty title or missing GitHub remote/gh CLI cleanly
	if _ := workspace_git_create_pr(repo, WorkspaceGitPrInput{ title: '' }) {
		assert false, 'expected empty title error'
	}
	if _ := workspace_git_create_pr(repo, WorkspaceGitPrInput{ title: 'Test PR' }) {
		// On machines without gh/auth or GitHub origin this fails closed with an actionable error.
	}

	// Admin worktree listing + active cwd refusal
	wt_path := os.join_path(base_tmp, 'wt-active')
	_ = add_workspace_git_worktree(repo, WorkspaceGitWorktreeAddInput{
		path:       wt_path
		new_branch: 'feat/wt-active'
	}) or { panic(err) }
	admin_list := list_worktrees_admin(repo) or { panic(err) }
	assert admin_list.len >= 2
	if _ := remove_workspace_git_worktree_with_active_cwds(repo, WorkspaceGitWorktreeRemoveInput{
		path: wt_path
	}, [wt_path]) {
		assert false, 'expected active cwd refusal'
	}
	remove_workspace_git_worktree_with_active_cwds(repo, WorkspaceGitWorktreeRemoveInput{
		path:  wt_path
		force: true
	}, []) or { panic(err) }
}

fn test_workspace_fs_raw_image_and_project_git_delegation() {
	base_tmp := os.join_path(os.temp_dir(), 'veasel-raw-proj-git-${uuid.new_v4().str()}')
	outside := os.join_path(base_tmp, 'outside')
	remote := os.join_path(base_tmp, 'remote.git')
	repo := os.join_path(base_tmp, 'repo')
	os.mkdir_all(outside) or { panic(err) }
	os.mkdir_all(remote) or { panic(err) }
	os.mkdir_all(repo) or { panic(err) }
	defer { os.rmdir_all(base_tmp) or {} }

	// Setup image fixtures inside repo and outside
	os.mkdir_all(os.join_path(repo, 'assets')) or { panic(err) }
	os.mkdir_all(os.join_path(repo, '.git')) or { panic(err) }
	png_bytes := [u8(0x89), 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]
	os.write_file_array(os.join_path(repo, 'assets', 'logo.png'), png_bytes) or { panic(err) }
	os.write_file(os.join_path(repo, 'assets', 'icon.svg'), '<svg xmlns="http://www.w3.org/2000/svg"></svg>') or {
		panic(err)
	}
	os.write_file(os.join_path(repo, 'notes.txt'), 'not an image\n') or { panic(err) }
	os.write_file_array(os.join_path(repo, '.git', 'secret.png'), png_bytes) or { panic(err) }
	os.write_file_array(os.join_path(outside, 'leak.png'), png_bytes) or { panic(err) }
	$if !windows {
		os.symlink(os.join_path(outside, 'leak.png'), os.join_path(repo, 'assets', 'link.png')) or {
			panic(err)
		}
	}

	png_raw := workspace_fs_raw_image(repo, 'assets/logo.png') or { panic(err) }
	assert png_raw.content_type == 'image/png'
	assert png_raw.bytes == png_bytes

	svg_raw := workspace_fs_raw_image(repo, 'assets/icon.svg') or { panic(err) }
	assert svg_raw.content_type == 'image/svg+xml'

	// Unsupported file types, traversal, .git, missing, and symlink escapes must refuse
	for bad_path in ['notes.txt', '../outside/leak.png', '.git/secret.png', 'assets/missing.png',
		'assets/link.png'] {
		if _ := workspace_fs_raw_image(repo, bad_path) {
			assert false, 'expected raw image refusal for ${bad_path}'
		}
	}

	// Project-scoped git delegation (graph, push, PR)
	_ = run_ws_git('', ['init', '--bare', '-b', 'main', remote])
	_ = run_ws_git('', ['init', '-b', 'main', repo])
	run_ws_git(repo, ['config', 'user.email', 'test@veasel.local'])
	run_ws_git(repo, ['config', 'user.name', 'Veasel Test'])
	run_ws_git(repo, ['add', 'assets/logo.png', 'assets/icon.svg', 'notes.txt'])
	run_ws_git(repo, ['commit', '-m', 'add assets'])
	run_ws_git(repo, ['remote', 'add', 'origin', remote])

	mut store := open_store(os.join_path(base_tmp, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	_ = store.upsert_universal_project(UniversalProject{
		id:           'proj-assets'
		name:         'Assets Project'
		target:       repo
		workspace:    base_tmp
		directories:  [repo]
		repositories: [
			ProjectRepositorySpec{
				name: 'repo'
				path: repo
			},
		]
	}) or { panic(err) }

	graph := project_git_graph_for_project(mut store, 'proj-assets', base_tmp, '', 20) or {
		panic(err)
	}
	assert graph.ok
	assert graph.project == 'proj-assets'
	assert graph.commits.len == 1

	// Fail closed on default branch without confirmation
	if _ := project_git_push_for_project(mut store, 'proj-assets', ProjectGitPushApiInput{
		workspace: base_tmp
		remote:    'origin'
		branch:    'main'
	}) {
		assert false, 'expected default branch push refusal'
	}
	pushed := project_git_push_for_project(mut store, 'proj-assets', ProjectGitPushApiInput{
		workspace:              base_tmp
		remote:                 'origin'
		branch:                 'main'
		confirm_default_branch: true
	}) or { panic(err) }
	assert pushed.ok && pushed.branch == 'main'

	if _ := project_git_create_pr_for_project(mut store, 'proj-assets', ProjectGitPrApiInput{
		workspace: base_tmp
		title:     ''
	}) {
		assert false, 'expected empty title refusal'
	}
}

fn test_multirepo_managed_symlink_workspace_root_and_escape_guards() {
	$if windows {
		return
	}
	base_tmp := os.join_path(os.temp_dir(), 'veasel-ws-symlink-${uuid.new_v4().str()}')
	ws_root := os.join_path(base_tmp, 'workspaces', 'multi-proj')
	repo_a := os.join_path(base_tmp, 'repos', 'repo-a')
	repo_b := os.join_path(base_tmp, 'repos', 'repo-b')
	outside := os.join_path(base_tmp, 'outside-secret')
	os.mkdir_all(ws_root) or { panic(err) }
	os.mkdir_all(os.join_path(repo_a, 'src')) or { panic(err) }
	os.mkdir_all(os.join_path(repo_b, 'docs')) or { panic(err) }
	os.mkdir_all(outside) or { panic(err) }
	defer { os.rmdir_all(base_tmp) or {} }

	os.write_file(os.join_path(repo_a, 'src', 'app.v'), 'module main\n// sentinel-alpha\n') or {
		panic(err)
	}
	os.write_file(os.join_path(repo_b, 'docs', 'guide.md'), '# Guide\nsentinel-beta\n') or {
		panic(err)
	}
	os.write_file(os.join_path(outside, 'secret.txt'), 'top-secret\n') or { panic(err) }

	// Managed symlinks inside project workspace root + one escaping symlink.
	os.symlink(repo_a, os.join_path(ws_root, 'repo-a')) or { panic(err) }
	os.symlink(repo_b, os.join_path(ws_root, 'repo-b')) or { panic(err) }
	os.symlink(outside, os.join_path(ws_root, 'evil-link')) or { panic(err) }
	os.symlink(os.join_path(outside, 'secret.txt'), os.join_path(repo_a, 'leak.txt')) or {
		panic(err)
	}

	mut store := open_store(os.join_path(base_tmp, 'veasel.sqlite3')) or { panic(err) }
	defer { store.close() or {} }
	_ = store.upsert_universal_project(UniversalProject{
		id:           'multi-proj'
		name:         'Multi Project'
		target:       repo_a
		workspace:    ws_root
		directories:  [ws_root]
		repositories: [
			ProjectRepositorySpec{
				name: 'repo-a'
				path: repo_a
			},
			ProjectRepositorySpec{
				name: 'repo-b'
				path: repo_b
			},
		]
	}) or { panic(err) }

	allowed := resolve_authorized_project_roots(store, ws_root)
	assert os.real_path(repo_a) in allowed
	assert os.real_path(repo_b) in allowed
	assert os.real_path(outside) !in allowed

	// Listing via managed symlinks includes both repos and excludes evil-link / leak.txt.
	listed := workspace_files_from_in_roots(ws_root, '.', 100, allowed) or { panic(err) }
	assert 'repo-a/src/app.v' in listed.files
	assert 'repo-b/docs/guide.md' in listed.files
	assert !listed.files.any(it.contains('evil-link') || it.contains('secret.txt')
		|| it.contains('leak.txt'))

	// Reading via managed symlink and direct sibling absolute path succeeds.
	read_a := workspace_file_with_options_in_roots(ws_root, 'repo-a/src/app.v', false, allowed) or {
		panic(err)
	}
	assert read_a.content.contains('sentinel-alpha')
	read_b_abs := workspace_file_with_options_in_roots(repo_a, os.join_path(repo_b, 'docs',
		'guide.md'), false, allowed) or { panic(err) }
	assert read_b_abs.content.contains('sentinel-beta')

	// Escaping symlink and in-repo symlink to outside must fail closed.
	if _ := workspace_file_with_options_in_roots(ws_root, 'evil-link/secret.txt', false, allowed) {
		assert false, 'expected escaping symlink refusal'
	}
	if _ := workspace_file_with_options_in_roots(ws_root, 'repo-a/leak.txt', false, allowed) {
		assert false, 'expected in-repo escaping symlink refusal'
	}

	// Search across managed symlinks finds matches in both repos.
	srch := workspace_search_in_roots(ws_root, 'sentinel-beta', allowed) or { panic(err) }
	assert srch.matches.len == 1
	assert srch.matches[0].path == 'repo-b/docs/guide.md'

	// Edit proposal & apply via managed symlink updates target repo safely.
	draft := prepare_agent_workspace_edit_for_tool_in_roots(ws_root, 'workspace_propose_file_edit',
		{
			'path':     json2.Any('repo-b/docs/guide.md')
			'old_text': json2.Any('sentinel-beta')
			'new_text': json2.Any('sentinel-beta-updated')
		}, allowed) or { panic(err) }
	sess := store.create_session(SessionInput{
		title:     'Multi-repo edit'
		directory: ws_root
	}) or { panic(err) }
	prop := store.create_workspace_edit(sess.id, draft) or { panic(err) }
	store.review_workspace_edit(sess.id, prop.id) or { panic(err) }
	edit := store.begin_workspace_edit(sess.id, prop.id) or { panic(err) }
	apply_workspace_edit_in_roots(ws_root, edit, allowed) or { panic(err) }
	assert os.read_file(os.join_path(repo_b, 'docs', 'guide.md')) or { '' }.contains('sentinel-beta-updated')
}
