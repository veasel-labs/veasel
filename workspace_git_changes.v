module main

import os
import time

// Read-only working-tree view for a session's directory (Focus "Changes"). It answers the
// question "what did the agent change?" from the repository itself. It reuses the confined
// git runner from workspace_git.v and never writes: no stage, commit, or checkout here.

const max_workspace_git_diff_bytes = 262_144
const max_workspace_git_changes = 500
const max_workspace_git_status_bytes = 1_048_576

pub struct WorkspaceGitChange {
pub:
	path      string
	index     string // porcelain X column: staged state, ' ' when unchanged
	worktree  string // porcelain Y column: working-tree state, ' ' when unchanged
	untracked bool
}

pub struct WorkspaceGitChanges {
pub:
	branch    string @[omitempty]
	changes   []WorkspaceGitChange
	truncated bool
}

pub struct WorkspaceGitDiff {
pub:
	path       string
	staged     bool
	scope      string @[omitempty]
	merge_base string @[json: 'merge_base'; omitempty]
	diff       string
	truncated  bool
}

const workspace_git_untrusted_timeout = 10 * time.second
const workspace_git_blocked_config_prefixes = ['filter.', 'include.', 'includeif.']

// A repository is untrusted input: git status/diff run whatever its own .git/config configures
// (core.fsmonitor, diff.external, textconv, clean filters, included files). Every invocation here
//   - overrides those settings on the command line and in GIT_CONFIG_* (which outrank repo config),
//   - ignores the user's and system config and never prompts or takes optional locks,
//   - receives a minimal environment, runs with cwd = the confined repository top level,
//   - has a hard timeout and a bounded read, and
// the repository is refused outright when its local config defines filters or includes (git has no
// switch that turns off clean/smudge filters, and an include can smuggle one in).
fn workspace_git_hardened_config() []string {
	return ['core.fsmonitor=false', 'core.pager=cat', 'diff.external=', 'core.hooksPath=/dev/null',
		'protocol.ext.allow=never', 'core.sshCommand=false', 'core.untrackedCache=false',
		'status.submoduleSummary=false', 'diff.submodule=short']
}

fn workspace_git_untrusted_env() map[string]string {
	null_device := $if windows { 'NUL' } $else { '/dev/null' }
	config := workspace_git_hardened_config()
	mut env := {
		'PATH':                os.getenv('PATH')
		'LC_ALL':              'C'
		'GIT_CONFIG_NOSYSTEM': '1'
		'GIT_CONFIG_GLOBAL':   null_device
		'GIT_CONFIG_SYSTEM':   null_device
		'GIT_OPTIONAL_LOCKS':  '0'
		'GIT_TERMINAL_PROMPT': '0'
		'GIT_PAGER':           'cat'
		'GIT_EXTERNAL_DIFF':   ''
		'GIT_ASKPASS':         'false'
		'GIT_CONFIG_COUNT':    '${config.len}'
	}
	for index, entry in config {
		env['GIT_CONFIG_KEY_${index}'] = entry.all_before('=')
		env['GIT_CONFIG_VALUE_${index}'] = entry.all_after('=')
	}
	$if windows {
		env['SystemRoot'] = os.getenv('SystemRoot')
	}
	return env
}

// workspace_git_confined_root returns the real path of a session directory that is itself the
// repository top level with a real (non-symlink) .git directory, else an error.
fn workspace_git_confined_root(directory string) !string {
	if directory.len == 0 || !os.is_dir(directory) {
		return error('session directory is not available')
	}
	root := os.real_path(directory)
	dot_git := os.join_path(root, '.git')
	if os.is_link(dot_git) || !os.is_dir(dot_git) {
		return error('the session directory must be a git repository top level with its own .git directory')
	}
	return root
}

fn workspace_git_refuse_command_config(root string) ! {
	config := os.read_file(os.join_path(root, '.git', 'config')) or { '' }
	mut section := ''
	for raw in config.split_into_lines() {
		line := raw.trim_space().to_lower()
		if line.starts_with('[') {
			section = line.trim_left('[').all_before(']').all_before(' ').all_before('"')
			for prefix in workspace_git_blocked_config_prefixes {
				if (section + '.').starts_with(prefix) {
					return error('this repository configures git filters or includes that run commands; open its terminal to review changes')
				}
			}
		}
	}
}

// run_untrusted_git runs git for a confined repository root and returns stdout, capped at max_bytes
// (the bool reports truncation). It never reads unbounded output and kills a slow process.
fn run_untrusted_git(root string, args []string, max_bytes int) !(string, bool) {
	git := os.find_abs_path_of_executable('git') or { return error('git executable is not available') }
	mut full := []string{}
	for entry in workspace_git_hardened_config() {
		full << '-c'
		full << entry
	}
	full << args
	mut process := os.new_process(git)
	process.set_args(full)
	process.set_work_folder(root)
	process.set_environment(workspace_git_untrusted_env())
	process.set_redirect_stdio()
	process.run()
	started := time.now()
	mut out := []u8{}
	mut truncated := false
	for process.is_alive() || process.is_pending(.stdout) {
		if time.since(started) > workspace_git_untrusted_timeout {
			process.signal_kill()
			process.close()
			return error('git timed out')
		}
		if process.is_pending(.stdout) {
			chunk := process.stdout_read()
			if chunk.len > 0 {
				out << chunk.bytes()
			}
			if out.len > max_bytes {
				truncated = true
				process.signal_kill()
				break
			}
			continue
		}
		time.sleep(5 * time.millisecond)
	}
	process.wait()
	code := process.code
	process.close()
	if truncated {
		return out[..max_bytes].bytestr(), true
	}
	if code != 0 {
		return error('git could not read this repository')
	}
	return out.bytestr(), false
}

// workspace_git_changes lists changed, staged and untracked paths with plain `git status`.
fn workspace_git_changes(directory string) !WorkspaceGitChanges {
	root := workspace_git_confined_root(directory)!
	workspace_git_refuse_command_config(root)!
	out, cut := run_untrusted_git(root, ['status', '--porcelain=v1', '-z', '--branch', '--no-renames',
		'--untracked-files=all'], max_workspace_git_status_bytes)!
	mut branch := ''
	mut changes := []WorkspaceGitChange{}
	mut truncated := cut
	for entry in out.split('\0') {
		if entry.len == 0 {
			continue
		}
		if entry.starts_with('## ') {
			branch = entry[3..].all_before('...').all_before(' ')
			continue
		}
		if entry.len < 4 {
			continue
		}
		if changes.len >= max_workspace_git_changes {
			truncated = true
			break
		}
		changes << WorkspaceGitChange{
			path:      entry[3..]
			index:     entry[..1]
			worktree:  entry[1..2]
			untracked: entry.starts_with('??')
		}
	}
	return WorkspaceGitChanges{
		branch:    branch
		changes:   changes
		truncated: truncated
	}
}

fn validate_workspace_git_diff_path(path string) !string {
	if path.len == 0 || path.len > 4_096 || path.starts_with('-') || os.is_abs_path(path)
		|| path.contains('\x00') {
		return error('diff path must be a non-empty relative path')
	}
	for segment in path.replace('\\', '/').split('/') {
		if segment == '..' {
			return error('diff path must not leave the selected root')
		}
	}
	return path
}

fn resolve_git_merge_base(root string) string {
	head_sha, _ := run_untrusted_git(root, ['rev-parse', '--verify', '--quiet', 'HEAD'], 256) or {
		return ''
	}
	if head_sha.trim_space().len == 0 {
		return ''
	}
	for candidate in ['origin/main', 'main', 'origin/master', 'master'] {
		ref_sha, _ := run_untrusted_git(root, ['rev-parse', '--verify', '--quiet', candidate],
			256) or { continue }
		if ref_sha.trim_space().len == 0 {
			continue
		}
		mb, _ := run_untrusted_git(root, ['merge-base', 'HEAD', candidate], 256) or { continue }
		cleaned := mb.trim_space()
		if cleaned.len >= 7 {
			return cleaned
		}
	}
	parent_sha, _ := run_untrusted_git(root, ['rev-parse', '--verify', '--quiet', 'HEAD~1'],
		256) or { return '' }
	return parent_sha.trim_space()
}

// workspace_git_diff returns the unified diff of one path, never running external diff
// drivers or text converters, truncated (with a marker) at max_workspace_git_diff_bytes.
fn workspace_git_diff(directory string, path string, staged bool) !WorkspaceGitDiff {
	return workspace_git_diff_with_scope(directory, path, staged, 'working')
}

fn workspace_git_diff_with_scope(directory string, path string, staged bool, raw_scope string) !WorkspaceGitDiff {
	scope := if raw_scope.trim_space().len > 0 {
		raw_scope.trim_space().to_lower()
	} else {
		'working'
	}
	if scope !in ['working', 'merge-base'] {
		return error('scope must be working or merge-base')
	}
	safe := validate_workspace_git_diff_path(path)!
	root := workspace_git_confined_root(directory)!
	workspace_git_refuse_command_config(root)!
	mut args := ['diff', '--no-ext-diff', '--no-textconv', '--no-color', '--no-renames']
	mut merge_base := ''
	if scope == 'merge-base' {
		merge_base = resolve_git_merge_base(root)
	}
	if merge_base.len > 0 {
		args << merge_base
	} else if staged {
		args << '--cached'
	}
	args << '--'
	args << safe
	out, cut := run_untrusted_git(root, args, max_workspace_git_diff_bytes)!
	return WorkspaceGitDiff{
		path:       safe
		staged:     staged
		scope:      if scope == 'merge-base' { 'merge-base' } else { '' }
		merge_base: merge_base
		diff:       if cut { out + '\n[diff truncated]\n' } else { out }
		truncated:  cut
	}
}

pub struct WorkspaceGitCompareFile {
pub:
	path      string
	status    string
	additions int
	deletions int
}

pub struct WorkspaceGitCompareResult {
pub:
	base       string
	head       string
	mode       string
	merge_base string @[json: 'merge_base'; omitempty]
	ahead      int
	behind     int
	files      []WorkspaceGitCompareFile
	diff       string
	truncated  bool
}

pub struct WorkspaceGitGraphCommit {
pub:
	hash           string
	parents        []string
	author         string
	date           string
	subject        string
	refs           []string
	worktree_paths []string @[json: 'worktree_paths']
}

pub struct WorkspaceGitGraphResult {
pub:
	commits []WorkspaceGitGraphCommit
}

pub struct WorkspaceGitPushInput {
pub:
	directory              string @[omitempty]
	remote                 string @[omitempty]
	branch                 string @[omitempty]
	confirm_default_branch bool   @[json: 'confirm_default_branch']
	confirm_push_hooks     bool   @[json: 'confirm_push_hooks']
}

pub struct WorkspaceGitPushResult {
pub:
	ok     bool
	remote string
	branch string
	output string
}

pub struct WorkspaceGitPrInput {
pub:
	directory string @[omitempty]
	title     string
	body      string @[omitempty]
	base      string @[omitempty]
	draft     bool
}

pub struct WorkspaceGitPrResult {
pub:
	ok     bool
	url    string
	number int
	title  string
	draft  bool
}

fn is_valid_workspace_git_ref_name(raw string) bool {
	trimmed := raw.trim_space()
	if trimmed.len == 0 || trimmed.len > 256 || trimmed.starts_with('-') || trimmed.contains('..')
		|| trimmed.contains(' ') || trimmed.contains('\t') || trimmed.contains('\n')
		|| trimmed.contains('\0') || trimmed.contains('@{') || trimmed.contains('\\') {
		return false
	}
	for ch in trimmed {
		if ch.is_alnum() || ch in [`_`, `-`, `/`, `.`, `~`, `^`, `+`] {
			continue
		}
		return false
	}
	return true
}

fn workspace_git_compare(directory string, base_ref string, head_ref string, raw_mode string) !WorkspaceGitCompareResult {
	base := base_ref.trim_space()
	head := if head_ref.trim_space().len > 0 { head_ref.trim_space() } else { 'HEAD' }
	if !is_valid_workspace_git_ref_name(base) || !is_valid_workspace_git_ref_name(head) {
		return error('base and head must be valid git ref names')
	}
	mode := if raw_mode.trim_space().to_lower() == 'two' { 'two' } else { 'three' }
	root := workspace_git_confined_root(directory)!
	workspace_git_refuse_command_config(root)!
	_ = run_untrusted_git(root, ['rev-parse', '--verify', '--quiet', base], 256) or {
		return error('unknown git ref: ${base}')
	}
	_ = run_untrusted_git(root, ['rev-parse', '--verify', '--quiet', head], 256) or {
		return error('unknown git ref: ${head}')
	}
	mb_out, _ := run_untrusted_git(root, ['merge-base', base, head], 256) or { '', false }
	merge_base := mb_out.trim_space()
	mut ahead := 0
	mut behind := 0
	if ab_out, _ := run_untrusted_git(root, ['rev-list', '--left-right', '--count',
		'${base}...${head}'], 256) {
		parts := ab_out.trim_space().fields()
		if parts.len == 2 {
			behind = parts[0].int()
			ahead = parts[1].int()
		}
	}
	range_expr := if mode == 'two' { '${base}..${head}' } else { '${base}...${head}' }
	mut status_map := map[string]string{}
	if ns_out, _ := run_untrusted_git(root, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames',
		'--name-status', range_expr], max_workspace_git_status_bytes) {
		for line in ns_out.split_into_lines() {
			cols := line.split('\t')
			if cols.len >= 2 {
				status_map[cols[1]] = cols[0]
			}
		}
	}
	mut files := []WorkspaceGitCompareFile{}
	if num_out, _ := run_untrusted_git(root, ['diff', '--no-ext-diff', '--no-textconv', '--no-renames',
		'--numstat', range_expr], max_workspace_git_status_bytes) {
		for line in num_out.split_into_lines() {
			cols := line.split('\t')
			if cols.len >= 3 {
				fpath := cols[2]
				add := if cols[0] == '-' { 0 } else { cols[0].int() }
				del := if cols[1] == '-' { 0 } else { cols[1].int() }
				files << WorkspaceGitCompareFile{
					path:      fpath
					status:    status_map[fpath] or { 'M' }
					additions: add
					deletions: del
				}
			}
		}
	}
	diff_out, cut := run_untrusted_git(root, ['diff', '--no-ext-diff', '--no-textconv', '--no-color',
		'--no-renames', range_expr], max_workspace_git_diff_bytes)!
	return WorkspaceGitCompareResult{
		base:       base
		head:       head
		mode:       mode
		merge_base: merge_base
		ahead:      ahead
		behind:     behind
		files:      files
		diff:       if cut { diff_out + '\n[diff truncated]\n' } else { diff_out }
		truncated:  cut
	}
}

fn workspace_git_graph(directory string, raw_limit int) !WorkspaceGitGraphResult {
	limit := if raw_limit <= 0 {
		100
	} else if raw_limit > 200 {
		200
	} else {
		raw_limit
	}
	root := workspace_git_confined_root(directory)!
	workspace_git_refuse_command_config(root)!
	catalog := list_workspace_git_worktrees(root) or { WorkspaceGitWorktreeCatalog{} }
	mut wt_by_head := map[string][]string{}
	mut wt_by_branch := map[string][]string{}
	for wt in catalog.worktrees {
		if wt.head.len > 0 {
			wt_by_head[wt.head] << wt.path
		}
		if wt.branch.len > 0 {
			wt_by_branch[wt.branch] << wt.path
		}
	}
	out, _ := run_untrusted_git(root, ['log', '--all', '--decorate=short', '-n', '${limit}',
		'--format=%H%x1f%P%x1f%an%x1f%aI%x1f%s%x1f%D%x1e'], max_workspace_git_diff_bytes)!
	mut commits := []WorkspaceGitGraphCommit{}
	for rec in out.split('\x1e') {
		trimmed := rec.trim_space()
		if trimmed.len == 0 {
			continue
		}
		fields := trimmed.split('\x1f')
		if fields.len < 6 {
			continue
		}
		hash := fields[0].trim_space()
		parents := fields[1].trim_space().fields()
		author := fields[2].trim_space()
		date := fields[3].trim_space()
		subject := fields[4].trim_space()
		raw_refs := fields[5].trim_space()
		mut refs := []string{}
		if raw_refs.len > 0 {
			for r in raw_refs.split(',') {
				clean_r := r.trim_space()
				if clean_r.len > 0 {
					refs << clean_r
				}
			}
		}
		mut wt_paths := []string{}
		for p in wt_by_head[hash] or { []string{} } {
			if p !in wt_paths {
				wt_paths << p
			}
		}
		for r in refs {
			b_name := if r.starts_with('HEAD -> ') { r['HEAD -> '.len..] } else { r }
			for p in wt_by_branch[b_name] or { []string{} } {
				if p !in wt_paths {
					wt_paths << p
				}
			}
		}
		commits << WorkspaceGitGraphCommit{
			hash:           hash
			parents:        parents
			author:         author
			date:           date
			subject:        subject
			refs:           refs
			worktree_paths: wt_paths
		}
	}
	return WorkspaceGitGraphResult{
		commits: commits
	}
}

fn workspace_git_has_pre_push_hook(root string) bool {
	hook_path := os.join_path(root, '.git', 'hooks', 'pre-push')
	return os.is_file(hook_path) && !os.is_link(hook_path)
}

fn workspace_git_default_branch(root string, remote string) string {
	if sym, _ := run_untrusted_git(root, ['symbolic-ref', '--short', 'refs/remotes/${remote}/HEAD'], 256) {
		clean := sym.trim_space()
		if clean.starts_with('${remote}/') {
			return clean[remote.len + 1..]
		}
	}
	return ''
}

fn workspace_git_push(directory string, input WorkspaceGitPushInput) !WorkspaceGitPushResult {
	root := workspace_git_confined_root(directory)!
	workspace_git_refuse_command_config(root)!
	remote := if input.remote.trim_space().len > 0 {
		input.remote.trim_space()
	} else {
		'origin'
	}
	if !is_valid_workspace_git_ref_name(remote) {
		return error('invalid git remote name')
	}
	mut branch := input.branch.trim_space()
	if branch.len == 0 {
		cur, _ := run_untrusted_git(root, ['rev-parse', '--abbrev-ref', 'HEAD'], 256)!
		branch = cur.trim_space()
	}
	if !is_valid_workspace_git_ref_name(branch) || branch == 'HEAD' {
		return error('cannot push detached HEAD or invalid branch name')
	}
	if workspace_git_has_pre_push_hook(root) && !input.confirm_push_hooks {
		return error('push_hooks_confirmation_required: repository defines a pre-push hook; pass confirm_push_hooks: true to continue')
	}
	default_branch := workspace_git_default_branch(root, remote)
	is_default := branch in ['main', 'master'] || (default_branch.len > 0 && branch == default_branch)
	if is_default && !input.confirm_default_branch {
		return error('default_branch_push_confirmation_required: pushing directly to default branch "${branch}" requires confirm_default_branch: true')
	}
	git := os.find_abs_path_of_executable('git') or { return error('git executable is not available') }
	mut full := []string{}
	for entry in workspace_git_hardened_config() {
		full << '-c'
		full << entry
	}
	full << 'push'
	full << remote
	full << branch
	mut process := os.new_process(git)
	process.set_args(full)
	process.set_work_folder(root)
	process.set_environment(workspace_git_untrusted_env())
	process.set_redirect_stdio()
	process.run()
	started := time.now()
	for process.is_alive() {
		if time.since(started) > 30 * time.second {
			process.signal_kill()
			process.close()
			return error('git push timed out')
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
		return error(if detail.len > 0 { detail } else { 'git push failed' })
	}
	return WorkspaceGitPushResult{
		ok:     true
		remote: remote
		branch: branch
		output: if stdout.len > 0 { stdout } else { stderr }
	}
}

fn workspace_git_create_pr(directory string, input WorkspaceGitPrInput) !WorkspaceGitPrResult {
	root := workspace_git_confined_root(directory)!
	workspace_git_refuse_command_config(root)!
	title := input.title.trim_space()
	if title.len == 0 || title.len > 256 || title.contains('\0') || title.contains('\n') {
		return error('PR title must be 1 to 256 single-line characters')
	}
	if input.body.len > 65_536 || input.body.contains('\0') {
		return error('PR body exceeds 64 KiB or contains NUL bytes')
	}
	base := input.base.trim_space()
	if base.len > 0 && !is_valid_workspace_git_ref_name(base) {
		return error('PR base branch is invalid')
	}
	gh := os.find_abs_path_of_executable('gh') or {
		return error('gh CLI is not installed on PATH; install GitHub CLI and run `gh auth login`')
	}
	mut args := ['pr', 'create', '--title', title, '--body', input.body]
	if base.len > 0 {
		args << '--base'
		args << base
	}
	if input.draft {
		args << '--draft'
	}
	mut env := os.environ()
	env['GH_PROMPT_DISABLED'] = '1'
	env['GIT_TERMINAL_PROMPT'] = '0'
	mut process := os.new_process(gh)
	process.set_args(args)
	process.set_work_folder(root)
	process.set_environment(env)
	process.set_redirect_stdio()
	process.run()
	started := time.now()
	for process.is_alive() {
		if time.since(started) > 30 * time.second {
			process.signal_kill()
			process.close()
			return error('gh pr create timed out')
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
		return error(if detail.len > 0 { detail } else { 'gh pr create failed' })
	}
	mut url := ''
	for line in stdout.split_into_lines() {
		trimmed := line.trim_space()
		if trimmed.starts_with('https://') || trimmed.starts_with('http://') {
			url = trimmed
		}
	}
	if url.len == 0 {
		url = stdout.trim_space()
	}
	mut num := 0
	if url.contains('/pull/') {
		num = url.all_after_last('/pull/').all_before('/').int()
	}
	return WorkspaceGitPrResult{
		ok:     true
		url:    url
		number: num
		title:  title
		draft:  input.draft
	}
}

pub struct ProjectGitGraphApiResponse {
pub:
	ok      bool
	project string
	commits []WorkspaceGitGraphCommit
	detail  string @[omitempty]
}

pub struct ProjectGitPushApiInput {
pub:
	workspace              string @[omitempty]
	repo                   string @[omitempty]
	remote                 string @[omitempty]
	branch                 string @[omitempty]
	force_with_lease       bool   @[json: 'force_with_lease']
	confirm_default_branch bool   @[json: 'confirm_default_branch']
	confirm_push_hooks     bool   @[json: 'confirm_push_hooks']
}

pub struct ProjectGitPushApiResponse {
pub:
	ok      bool
	project string @[omitempty]
	remote  string @[omitempty]
	branch  string @[omitempty]
	detail  string
}

pub struct ProjectGitPrApiInput {
pub:
	workspace string @[omitempty]
	repo      string @[omitempty]
	title     string
	body      string @[omitempty]
	base      string @[omitempty]
	head      string @[omitempty]
	draft     bool
}

pub struct ProjectGitPrApiResponse {
pub:
	ok     bool
	url    string @[omitempty]
	number int    @[omitempty]
	title  string
	base   string
	head   string
	draft  bool
	detail string @[omitempty]
}

fn project_git_graph_for_project(mut store Store, project_id string, workspace string, repo string,
	raw_limit int) !ProjectGitGraphApiResponse {
	root := store.resolve_project_repo_root_for_repo(workspace, project_id, repo)!
	graph := workspace_git_graph(root, raw_limit)!
	return ProjectGitGraphApiResponse{
		ok:      true
		project: project_id
		commits: graph.commits
	}
}

fn project_git_push_for_project(mut store Store, project_id string, input ProjectGitPushApiInput) !ProjectGitPushApiResponse {
	root := store.resolve_project_repo_root_for_repo(input.workspace, project_id, input.repo)!
	pushed := workspace_git_push(root, WorkspaceGitPushInput{
		remote:                 input.remote
		branch:                 input.branch
		confirm_default_branch: input.confirm_default_branch
		confirm_push_hooks:     input.confirm_push_hooks
	})!
	return ProjectGitPushApiResponse{
		ok:      pushed.ok
		project: project_id
		remote:  pushed.remote
		branch:  pushed.branch
		detail:  pushed.output
	}
}

fn project_git_create_pr_for_project(mut store Store, project_id string, input ProjectGitPrApiInput) !ProjectGitPrApiResponse {
	root := store.resolve_project_repo_root_for_repo(input.workspace, project_id, input.repo)!
	pr := workspace_git_create_pr(root, WorkspaceGitPrInput{
		title: input.title
		body:  input.body
		base:  input.base
		draft: input.draft
	})!
	return ProjectGitPrApiResponse{
		ok:     pr.ok
		url:    pr.url
		number: pr.number
		title:  pr.title
		base:   input.base
		head:   input.head
		draft:  pr.draft
	}
}
