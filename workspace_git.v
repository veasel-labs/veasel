module main

import os
import time

const max_workspace_git_worktrees = 64
const max_workspace_git_branch_len = 128
const max_workspace_git_worktree_path_len = 1024
const max_workspace_git_worktree_lock_reason_len = 256
const workspace_git_command_timeout = 30 * time.second

pub struct WorkspaceGitWorktree {
pub:
	path    string
	head    string @[omitempty]
	branch  string @[omitempty]
	locked  bool
	missing bool
	is_main bool @[json: 'is_main']
}

pub struct WorkspaceGitWorktreeCatalog {
pub:
	worktrees []WorkspaceGitWorktree
}

pub struct WorkspaceGitWorktreeAddInput {
pub:
	directory  string @[omitempty]
	path       string
	branch     string @[omitempty]
	new_branch string @[json: 'new_branch'; omitempty]
	prune      bool
}

pub struct WorkspaceGitWorktreeRemoveInput {
pub:
	directory          string @[omitempty]
	path               string
	force              bool
	auto_preserve_temp bool @[json: 'auto_preserve_temp']
}

pub struct WorkspaceWorktreeAdminEntry {
pub:
	path        string
	branch      string @[omitempty]
	base_commit string @[json: 'base_commit'; omitempty]
	is_main     bool   @[json: 'is_main']
	locked      bool
	missing     bool
	dirty       bool
	unmerged    bool
	disk_bytes  i64 @[json: 'disk_bytes']
}

pub struct WorkspaceWorktreesAdminResponse {
pub:
	ok        bool
	worktrees []WorkspaceWorktreeAdminEntry
}

pub struct WorkspaceGitWorktreeRemoval {
pub:
	removed string
	force   bool
}

pub struct WorkspaceGitWorktreeLockInput {
pub:
	directory string @[omitempty]
	path      string
	locked    bool
	reason    string @[omitempty]
}

// workspace_git_common_directory returns the shared git directory that owns
// worktrees/<id> entries. For a primary checkout it is `<root>/.git`; linked
// worktrees resolve to the parent of `worktrees/`. Submodule gitdirs are already
// their own common directory and are returned unchanged.
fn workspace_git_common_directory(root string) !string {
	canonical_root := canonical_workspace_root(root)!
	dot_git := os.join_path(canonical_root, '.git')
	if os.is_dir(dot_git) && !os.is_link(dot_git) {
		return os.real_path(dot_git)
	}
	git_directory := workspace_git_directory(root)!
	commondir_file := os.join_path(git_directory, 'commondir')
	if !os.exists(commondir_file) {
		// Submodules use a gitdir under the superproject's modules directory and
		// do not have linked-worktree commondir metadata.
		return git_directory
	}
	if os.is_link(commondir_file) || !os.is_file(commondir_file) {
		return error('linked worktree commondir metadata is not a regular file')
	}
	commondir_value := os.read_file(commondir_file)!.trim_space()
	if commondir_value.len == 0 || commondir_value.len > max_workspace_git_worktree_path_len
		|| workspace_has_hidden_controls(commondir_value) {
		return error('linked worktree commondir metadata is invalid')
	}
	commondir_path := if os.is_abs_path(commondir_value) {
		commondir_value
	} else {
		os.join_path(git_directory, commondir_value)
	}
	if os.is_link(commondir_path) || !os.is_dir(commondir_path) {
		return error('linked worktree common directory is unavailable')
	}
	common_directory := os.real_path(commondir_path)
	canonical_git_directory := os.real_path(git_directory)
	if !workspace_git_path_is_within(common_directory, canonical_git_directory)
		|| common_directory == canonical_git_directory {
		return error('linked worktree common directory is outside its gitdir hierarchy')
	}
	common_config := os.join_path(common_directory, 'config')
	if os.is_link(common_config) || !os.is_file(common_config) {
		return error('linked worktree common Git config is unavailable')
	}
	return common_directory
}

fn workspace_git_path_is_within(parent string, child string) bool {
	mut canonical_parent := os.real_path(parent).replace('\\', '/')
	mut canonical_child := os.real_path(child).replace('\\', '/')
	$if windows {
		canonical_parent = canonical_parent.to_lower()
		canonical_child = canonical_child.to_lower()
	}
	if canonical_parent.len > 1 && !canonical_parent.ends_with(':') {
		canonical_parent = canonical_parent.trim_right('/')
	}
	if canonical_child.len > 1 && !canonical_child.ends_with(':') {
		canonical_child = canonical_child.trim_right('/')
	}
	if canonical_parent.ends_with(':') {
		canonical_parent += '/'
	}
	if canonical_child == canonical_parent {
		return true
	}
	if canonical_parent == '/' {
		return canonical_child.starts_with('/')
	}
	if canonical_parent.ends_with('/') {
		return canonical_child.starts_with(canonical_parent)
	}
	return canonical_child.starts_with(canonical_parent + '/')
}

fn read_workspace_git_ref(git_directory string) (string, string) {
	head_path := os.join_path(git_directory, 'HEAD')
	raw := os.read_file(head_path) or { return '', '' }
	trimmed := raw.trim_space()
	if trimmed.starts_with('ref: ') {
		reference := trimmed[5..].trim_space()
		branch := if reference.starts_with('refs/heads/') {
			reference[11..]
		} else {
			''
		}
		return reference, branch
	}
	return trimmed, ''
}

fn workspace_git_worktree_locked(git_directory string) bool {
	for name in workspace_git_lock_names {
		if os.exists(os.join_path(git_directory, name)) {
			return true
		}
	}
	return os.exists(os.join_path(git_directory, 'locked'))
}

fn list_workspace_git_worktrees(root string) !WorkspaceGitWorktreeCatalog {
	common := workspace_git_common_directory(root)!
	mut worktrees := []WorkspaceGitWorktree{cap: max_workspace_git_worktrees}
	main_path := os.dir(common)
	main_head, main_branch := read_workspace_git_ref(common)
	worktrees << WorkspaceGitWorktree{
		path:    main_path
		head:    main_head
		branch:  main_branch
		locked:  workspace_git_worktree_locked(common)
		is_main: true
	}
	worktrees_root := os.join_path(common, 'worktrees')
	if os.is_dir(worktrees_root) && !os.is_link(worktrees_root) {
		entries := os.ls(worktrees_root) or { []string{} }
		mut sorted := entries.clone()
		sorted.sort()
		for entry in sorted {
			if worktrees.len >= max_workspace_git_worktrees {
				break
			}
			if entry == '.' || entry == '..' {
				continue
			}
			entry_dir := os.join_path(worktrees_root, entry)
			if os.is_link(entry_dir) || !os.is_dir(entry_dir) {
				continue
			}
			gitdir_pointer := os.join_path(entry_dir, 'gitdir')
			if !os.is_file(gitdir_pointer) || os.is_link(gitdir_pointer) {
				continue
			}
			pointer := os.read_file(gitdir_pointer) or { continue }
			mut worktree_git_file := pointer.trim_space()
			if worktree_git_file.len == 0 {
				continue
			}
			if !os.is_abs_path(worktree_git_file) {
				worktree_git_file = os.join_path(entry_dir, worktree_git_file)
			}
			if os.is_link(worktree_git_file) {
				continue
			}
			worktree_path := os.dir(worktree_git_file)
			missing := os.is_link(worktree_path) || !os.is_dir(worktree_path)
			path := if missing {
				worktree_path.replace('\\', '/')
			} else {
				os.real_path(worktree_path)
			}
			head, branch := read_workspace_git_ref(entry_dir)
			worktrees << WorkspaceGitWorktree{
				path:    path
				head:    head
				branch:  branch
				locked:  workspace_git_worktree_locked(entry_dir)
				missing: missing
				is_main: false
			}
		}
	}
	return WorkspaceGitWorktreeCatalog{
		worktrees: worktrees
	}
}

fn workspace_git_main_checkout(root string) !string {
	common := workspace_git_common_directory(root)!
	return os.dir(common)
}

fn is_valid_workspace_git_branch_name(name string) bool {
	trimmed := name.trim_space()
	if trimmed.len == 0 || trimmed.len > max_workspace_git_branch_len {
		return false
	}
	if trimmed.starts_with('-') || trimmed.starts_with('.') || trimmed.ends_with('.')
		|| trimmed.ends_with('/') || trimmed.contains('..') || trimmed.contains('\\')
		|| trimmed.contains(' ') || trimmed.contains('\t') || trimmed.contains('\n')
		|| trimmed.contains('\0') || trimmed.contains('@{') || trimmed.contains('~')
		|| trimmed.contains('^') || trimmed.contains(':') || trimmed.contains('?')
		|| trimmed.contains('*') || trimmed.contains('[') {
		return false
	}
	for c in trimmed {
		if c.is_alnum() || c in [`_`, `-`, `/`, `.`, `+`] {
			continue
		}
		return false
	}
	return true
}

fn validate_workspace_git_worktree_path(path string) !string {
	trimmed := path.trim_space()
	if trimmed.len == 0 || trimmed.len > max_workspace_git_worktree_path_len {
		return error('worktree path is invalid')
	}
	if !os.is_abs_path(trimmed) {
		return error('worktree path must be absolute')
	}
	if trimmed.contains('\0') {
		return error('worktree path is invalid')
	}
	parent := os.dir(trimmed)
	if parent.len == 0 || os.is_link(parent) || !os.is_dir(parent) {
		return error('worktree parent directory must exist')
	}
	return os.real_path(parent).replace('\\', '/') + '/' + os.file_name(trimmed)
}

fn run_workspace_git_command(checkout string, args []string) !string {
	git := os.find_abs_path_of_executable('git') or {
		return error('git executable is not available')
	}
	mut process := os.new_process(git)
	process.set_args(args)
	process.set_work_folder(checkout)
	process.set_redirect_stdio()
	process.run()
	started := time.now()
	for process.is_alive() {
		if time.since(started) > workspace_git_command_timeout {
			process.signal_kill()
			process.close()
			return error('git worktree command timed out')
		}
		time.sleep(10 * time.millisecond)
	}
	process.wait()
	stdout := process.stdout_slurp().trim_space()
	stderr := process.stderr_slurp().trim_space()
	code := process.code
	process.close()
	if code != 0 {
		detail := if stderr.len > 0 { stderr } else { stdout }
		if detail.len == 0 {
			return error('git worktree command failed')
		}
		if detail.len > 512 {
			return error(detail[..512])
		}
		return error(detail)
	}
	return stdout
}

fn prune_workspace_git_worktrees(root string) !WorkspaceGitWorktreeCatalog {
	refuse_workspace_edit_while_git_locked(root)!
	checkout := workspace_git_main_checkout(root)!
	_ := run_workspace_git_command(checkout, ['worktree', 'prune'])!
	return list_workspace_git_worktrees(root)!
}

fn add_workspace_git_worktree(root string, input WorkspaceGitWorktreeAddInput) !WorkspaceGitWorktree {
	refuse_workspace_edit_while_git_locked(root)!
	checkout := workspace_git_main_checkout(root)!
	path := validate_workspace_git_worktree_path(input.path)!
	if os.exists(path) {
		return error('worktree path already exists')
	}
	catalog := list_workspace_git_worktrees(root)!
	if catalog.worktrees.len >= max_workspace_git_worktrees {
		return error('worktree limit (${max_workspace_git_worktrees}) reached')
	}
	mut args := ['worktree', 'add']
	new_branch := input.new_branch.trim_space()
	branch := input.branch.trim_space()
	if new_branch.len > 0 {
		if !is_valid_workspace_git_branch_name(new_branch) {
			return error('new_branch name is invalid')
		}
		args << '-b'
		args << new_branch
	}
	args << path
	if branch.len > 0 {
		if !is_valid_workspace_git_branch_name(branch) {
			return error('branch name is invalid')
		}
		args << branch
	} else if new_branch.len == 0 {
		return error('worktree add requires branch or new_branch')
	}
	_ := run_workspace_git_command(checkout, args)!
	updated := list_workspace_git_worktrees(root)!
	for entry in updated.worktrees {
		if entry.path == os.real_path(path) || entry.path == path {
			return entry
		}
	}
	return WorkspaceGitWorktree{
		path:    os.real_path(path)
		branch:  if new_branch.len > 0 { new_branch } else { branch }
		is_main: false
	}
}

fn workspace_worktree_has_nested_git(worktree_root string) !bool {
	real_root := os.real_path(worktree_root)
	mut stack := [real_root]
	mut visited := 0
	for stack.len > 0 {
		dir := stack.pop()
		entries := os.ls(dir) or { continue }
		for entry in entries {
			if entry == '.' || entry == '..' {
				continue
			}
			visited++
			if visited > 50_000 {
				return false
			}
			child := os.join_path(dir, entry)
			if entry == '.git' {
				if dir != real_root {
					return true
				}
				continue
			}
			if os.is_link(child) {
				continue
			}
			if os.is_dir(child) {
				stack << child
			}
		}
	}
	return false
}

// unlink_worktree_symlinks_only removes symlinks/junctions strictly inside
// worktree_root without ever following directory symlinks or touching outside targets.
fn unlink_worktree_symlinks_only(worktree_root string) !int {
	real_root := os.real_path(worktree_root)
	if !os.is_dir(real_root) || os.is_link(real_root) {
		return 0
	}
	mut stack := [real_root]
	mut unlinked := 0
	mut visited := 0
	for stack.len > 0 {
		dir := stack.pop()
		entries := os.ls(dir) or { continue }
		for entry in entries {
			if entry == '.' || entry == '..' {
				continue
			}
			visited++
			if visited > 100_000 {
				return unlinked
			}
			child := os.join_path(dir, entry)
			if !workspace_git_path_is_within(real_root, dir) {
				continue
			}
			if os.is_link(child) {
				os.rm(child) or {
					os.rmdir(child) or {
						return error('unable to unlink worktree symlink ${child}: ${err.msg()}')
					}
				}
				unlinked++
				continue
			}
			if os.is_dir(child) {
				stack << child
			}
		}
	}
	return unlinked
}

fn auto_preserve_worktree_dirty_edits(worktree_path string) !string {
	status := run_workspace_git_command(worktree_path, ['status', '--porcelain=v1'])!
	if status.trim_space().len == 0 {
		return ''
	}
	short_id := os.file_name(worktree_path).replace(' ', '-').to_lower()
	safe_suffix := if short_id.len > 0 {
		short_id
	} else {
		time.utc().unix().str()
	}
	temp_branch := 'veasel/temp/${safe_suffix}-${time.utc().unix()}'
	_ = run_workspace_git_command(worktree_path, ['checkout', '-B', temp_branch])!
	_ = run_workspace_git_command(worktree_path, ['add', '-A'])!
	_ = run_workspace_git_command(worktree_path, ['commit', '-m', 'veasel: auto-preserve temp worktree',
		'--no-verify'])!
	return temp_branch
}

fn workspace_worktree_disk_bytes(worktree_path string) i64 {
	if !os.is_dir(worktree_path) || os.is_link(worktree_path) {
		return 0
	}
	real_root := os.real_path(worktree_path)
	mut total := i64(0)
	mut stack := [real_root]
	mut entries_seen := 0
	for stack.len > 0 {
		dir := stack.pop()
		entries := os.ls(dir) or { continue }
		for entry in entries {
			if entry == '.' || entry == '..' {
				continue
			}
			entries_seen++
			if entries_seen > 5_000 {
				return total
			}
			child := os.join_path(dir, entry)
			if os.is_link(child) {
				continue
			}
			if os.is_dir(child) {
				if entry == '.git' {
					continue
				}
				stack << child
			} else if os.is_file(child) {
				total += i64(os.file_size(child))
			}
		}
	}
	return total
}

fn list_worktrees_admin(root string) ![]WorkspaceWorktreeAdminEntry {
	catalog := list_workspace_git_worktrees(root)!
	mut main_branch := 'main'
	for entry in catalog.worktrees {
		if entry.is_main && entry.branch.len > 0 {
			main_branch = entry.branch
			break
		}
	}
	mut out := []WorkspaceWorktreeAdminEntry{cap: catalog.worktrees.len}
	for entry in catalog.worktrees {
		mut dirty := false
		mut unmerged := false
		mut disk_bytes := i64(0)
		if !entry.missing && os.is_dir(entry.path) {
			if st := run_workspace_git_command(entry.path, ['status', '--porcelain=v1']) {
				dirty = st.trim_space().len > 0
			}
			if !entry.is_main {
				if cnt := run_workspace_git_command(entry.path, ['rev-list', '--count',
					'${main_branch}..HEAD']) {
					unmerged = cnt.trim_space().int() > 0
				}
			}
			disk_bytes = workspace_worktree_disk_bytes(entry.path)
		}
		out << WorkspaceWorktreeAdminEntry{
			path:        entry.path
			branch:      entry.branch
			base_commit: entry.head
			is_main:     entry.is_main
			locked:      entry.locked
			missing:     entry.missing
			dirty:       dirty
			unmerged:    unmerged
			disk_bytes:  disk_bytes
		}
	}
	return out
}

fn remove_workspace_git_worktree(root string, input WorkspaceGitWorktreeRemoveInput) ! {
	remove_workspace_git_worktree_with_active_cwds(root, input, []string{})!
}

fn workspace_cwd_is_within_worktree(worktree_resolved string, raw_cwd string) bool {
	clean := raw_cwd.trim_space()
	if clean.len == 0 {
		return false
	}
	if os.exists(clean) && workspace_git_path_is_within(worktree_resolved, clean) {
		return true
	}
	// Resolve deepest existing ancestor in case cwd names a non-existent subdirectory inside worktree.
	mut probe := os.abs_path(clean)
	for probe.len > 1 {
		if os.exists(probe) {
			return workspace_git_path_is_within(worktree_resolved, probe)
		}
		next := os.dir(probe)
		if next == probe {
			break
		}
		probe = next
	}
	norm_wt := worktree_resolved.replace('\\', '/').trim_right('/')
	norm_cwd := os.abs_path(clean).replace('\\', '/').trim_right('/')
	return norm_cwd == norm_wt || norm_cwd.starts_with(norm_wt + '/')
}

fn remove_workspace_git_worktree_with_active_cwds(root string, input WorkspaceGitWorktreeRemoveInput,
	active_cwds []string) ! {
	refuse_workspace_edit_while_git_locked(root)!
	checkout := workspace_git_main_checkout(root)!
	path := validate_workspace_git_worktree_path(input.path)!
	resolved := if os.exists(path) { os.real_path(path) } else { path }
	for cwd in active_cwds {
		if workspace_cwd_is_within_worktree(resolved, cwd) {
			return error('cannot remove worktree while an active session cwd is inside it: ${resolved}')
		}
	}
	catalog := list_workspace_git_worktrees(root)!
	mut found := false
	for entry in catalog.worktrees {
		if entry.is_main {
			continue
		}
		if entry.path == resolved || entry.path == path {
			found = true
			break
		}
	}
	if !found {
		return error('linked worktree not found')
	}
	if os.is_dir(resolved) {
		if workspace_worktree_has_nested_git(resolved)! {
			return error('refusing worktree removal: nested .git repository or submodule detected inside ${resolved}')
		}
		_ = unlink_worktree_symlinks_only(resolved)!
		if input.auto_preserve_temp {
			_ = auto_preserve_worktree_dirty_edits(resolved)!
		}
	}
	mut args := ['worktree', 'remove']
	if input.force {
		args << '--force'
	}
	args << path
	_ := run_workspace_git_command(checkout, args)!
}

fn validate_workspace_git_worktree_lock_reason(reason string) !string {
	trimmed := reason.trim_space()
	if trimmed.len == 0 {
		return ''
	}
	if trimmed.len > max_workspace_git_worktree_lock_reason_len {
		return error('worktree lock reason is too long')
	}
	for c in trimmed {
		if c < 32 || c == 127 {
			return error('worktree lock reason is invalid')
		}
	}
	return trimmed
}

fn find_workspace_git_worktree(root string, path string) !WorkspaceGitWorktree {
	resolved := os.real_path(path)
	catalog := list_workspace_git_worktrees(root)!
	for entry in catalog.worktrees {
		if entry.path == resolved || entry.path == path {
			return entry
		}
	}
	return error('worktree not found')
}

fn set_workspace_git_worktree_locked(root string, input WorkspaceGitWorktreeLockInput) !WorkspaceGitWorktree {
	refuse_workspace_edit_while_git_locked(root)!
	checkout := workspace_git_main_checkout(root)!
	path := validate_workspace_git_worktree_path(input.path)!
	_ := find_workspace_git_worktree(root, path)!
	reason := validate_workspace_git_worktree_lock_reason(input.reason)!
	mut args := ['worktree']
	if input.locked {
		args << 'lock'
		if reason.len > 0 {
			args << '--reason'
			args << reason
		}
	} else {
		if reason.len > 0 {
			return error('worktree unlock does not accept a reason')
		}
		args << 'unlock'
	}
	args << path
	_ := run_workspace_git_command(checkout, args)!
	return find_workspace_git_worktree(root, path)!
}
