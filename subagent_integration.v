module main

import os
import time

const max_subagent_integration_paths = 256
const max_subagent_integration_listing_bytes = 1024 * 1024

pub struct SubagentIntegrationConflict {
pub:
	path   string
	reason string
}

pub struct SubagentIntegrationResponse {
pub:
	run_id    string
	status    string
	proposals []WorkspaceEditProposal
	conflicts []SubagentIntegrationConflict
}

struct SubagentIntegrationCandidate {
	path    string
	content string
}

// propose_subagent_integration creates ordinary parent workspace edit
// proposals. It never writes the parent checkout; users must approve each
// proposal through the existing workspace edit API.
fn (app &App) propose_subagent_integration(parent_session_id string,
	run_id string) !SubagentIntegrationResponse {
	mut store := app.store
	run := store.get_subagent_run(run_id)!
	if run.parent_session_id != parent_session_id {
		return error('child agent run not found')
	}
	if run.agent_id != 'implementer' {
		return error('only trusted implementer child changes can be integrated')
	}
	if run.status !in ['completed', 'failed', 'cancelled', 'uncertain'] {
		return error('child agent must reach a terminal state before integration review')
	}
	parent := store.get_session(parent_session_id)!
	child := store.get_session(run.child_session_id)!
	mut candidates := map[string]SubagentIntegrationCandidate{}
	mut conflicts := []SubagentIntegrationConflict{}
	mut conflicted_paths := map[string]bool{}
	mut inspected_paths := 0
	mut hooks_prefix := ''

	if run.workspace_ready && run.workspace_base_commit.len > 0 {
		worktree := os.join_path(os.dir(os.real_path(store.path)), 'subagent-worktrees', run.id)
		hooks_prefix = subagent_hooks_path_prefix(worktree)
		if !os.is_dir(worktree) || os.real_path(child.directory) != os.real_path(worktree) {
			return error('child workspace is unavailable or no longer matches its durable run')
		}
		if worktree_changes := run_workspace_git_command_output(worktree,
			['diff', '--name-only', '-z', '--no-renames', '--diff-filter=ACMRTUXB',
				run.workspace_base_commit, '--'],
			max_subagent_integration_listing_bytes) {
			for relative_path in worktree_changes.split('\0') {
				if relative_path.len == 0 {
					continue
				}
				inspected_paths++
				if inspected_paths > max_subagent_integration_paths {
					return error('child workspace change count exceeds the integration limit')
				}
				validate_subagent_relative_path(relative_path) or {
					conflicts << SubagentIntegrationConflict{
						path:   relative_path
						reason: 'child path is unsafe and cannot be integrated'
					}
					conflicted_paths[relative_path] = true
					continue
				}
				if reason := subagent_integration_sensitive_reason(relative_path, hooks_prefix) {
					conflicts << SubagentIntegrationConflict{
						path:   relative_path
						reason: reason
					}
					conflicted_paths[relative_path] = true
					continue
				}
				if file := resolve_workspace_edit_target(worktree, relative_path) {
					content := read_workspace_text_file(file) or {
						conflicts << SubagentIntegrationConflict{
							path:   relative_path
							reason: 'child file is not a bounded reviewable UTF-8 file'
						}
						conflicted_paths[relative_path] = true
						continue
					}
					if prior := candidates[relative_path] {
						if prior.content != content {
							conflicts << SubagentIntegrationConflict{
								path:   relative_path
								reason: 'child worktree and saved child proposal disagree for this file'
							}
							conflicted_paths[relative_path] = true
							candidates.delete(relative_path)
						}
					} else if !conflicted_paths[relative_path] {
						candidates[relative_path] = SubagentIntegrationCandidate{
							path:    relative_path
							content: content
						}
					}
				} else {
					conflicts << SubagentIntegrationConflict{
						path:   relative_path
						reason: 'child file path is unsafe or no longer readable'
					}
					conflicted_paths[relative_path] = true
				}
			}
		} else {
			return error('unable to inspect child worktree changes: ${err.msg()}')
		}
		if deletions := run_workspace_git_command_output(worktree,
			['diff', '--name-only', '-z', '--no-renames', '--diff-filter=D', run.workspace_base_commit,
				'--'],
			max_subagent_integration_listing_bytes) {
			for relative_path in deletions.split('\0') {
				if relative_path.len > 0 {
					inspected_paths++
					if inspected_paths > max_subagent_integration_paths {
						return error('child workspace change count exceeds the integration limit')
					}
					conflicts << SubagentIntegrationConflict{
						path:   relative_path
						reason: 'file deletion requires explicit parent review and is not imported by this integration path'
					}
					conflicted_paths[relative_path] = true
					candidates.delete(relative_path)
				}
			}
		} else {
			return error('unable to inspect child file deletions: ${err.msg()}')
		}
		if untracked := run_workspace_git_command_output(worktree,
			['ls-files', '--others', '--exclude-standard', '-z'], max_subagent_integration_listing_bytes) {
			for relative_path in untracked.split('\0') {
				if relative_path.len == 0 || conflicted_paths[relative_path] {
					continue
				}
				inspected_paths++
				if inspected_paths > max_subagent_integration_paths {
					return error('child workspace change count exceeds the integration limit')
				}
				validate_subagent_relative_path(relative_path) or {
					conflicts << SubagentIntegrationConflict{
						path:   relative_path
						reason: 'child path is unsafe and cannot be integrated'
					}
					conflicted_paths[relative_path] = true
					continue
				}
				if reason := subagent_integration_sensitive_reason(relative_path, hooks_prefix) {
					conflicts << SubagentIntegrationConflict{
						path:   relative_path
						reason: reason
					}
					conflicted_paths[relative_path] = true
					continue
				}
				file := resolve_workspace_edit_target(worktree, relative_path) or {
					conflicts << SubagentIntegrationConflict{
						path:   relative_path
						reason: 'child file path is unsafe or no longer readable'
					}
					conflicted_paths[relative_path] = true
					continue
				}
				content := read_workspace_text_file(file) or {
					conflicts << SubagentIntegrationConflict{
						path:   relative_path
						reason: 'child file is not a bounded reviewable UTF-8 file'
					}
					conflicted_paths[relative_path] = true
					continue
				}
				parent_file := resolve_workspace_edit_target(parent.directory, relative_path) or {
					candidates[relative_path] = SubagentIntegrationCandidate{
						path:    relative_path
						content: content
					}
					continue
				}
				if !os.exists(parent_file) {
					candidates[relative_path] = SubagentIntegrationCandidate{
						path:    relative_path
						content: content
					}
					continue
				}
				parent_content := read_workspace_text_file(parent_file) or {
					conflicts << SubagentIntegrationConflict{
						path:   relative_path
						reason: 'parent file cannot be safely compared with the child snapshot'
					}
					conflicted_paths[relative_path] = true
					continue
				}
				if parent_content == content {
					continue // Copied untracked parent snapshot, unchanged by the child.
				}
				conflicts << SubagentIntegrationConflict{
					path:   relative_path
					reason: 'child changed a file that was untracked in the parent snapshot; its original contents are unavailable for safe conflict detection'
				}
				conflicted_paths[relative_path] = true
			}
		} else {
			return error('unable to inspect child untracked files: ${err.msg()}')
		}
	}

	// Include proposals saved in the child session by the implementer under the
	// normal ask policy. These proposals are data only; importing them still
	// creates a separate parent proposal requiring explicit review and approval.
	store.mu.lock()
	child_proposals := store.db.exec_param_many("SELECT path, content FROM workspace_edits WHERE session_id = ? AND status = 'pending' ORDER BY created_at, id",
		[run.child_session_id]) or {
		store.mu.unlock()
		return error('unable to read child edit proposals')
	}
	store.mu.unlock()
	for row in child_proposals {
		path := row.val(0)
		if conflicted_paths[path] {
			continue
		}
		validate_subagent_relative_path(path) or {
			conflicts << SubagentIntegrationConflict{
				path:   path
				reason: 'child proposal path is unsafe and cannot be integrated'
			}
			conflicted_paths[path] = true
			continue
		}
		if reason := subagent_integration_sensitive_reason(path, hooks_prefix) {
			conflicts << SubagentIntegrationConflict{
				path:   path
				reason: reason
			}
			conflicted_paths[path] = true
			continue
		}
		if prior := candidates[path] {
			if prior.content != row.val(1) {
				conflicts << SubagentIntegrationConflict{
					path:   path
					reason: 'child worktree and saved child proposal disagree for this file'
				}
				conflicted_paths[path] = true
				candidates.delete(path)
			}
		} else {
			candidates[path] = SubagentIntegrationCandidate{
				path:    path
				content: row.val(1)
			}
		}
	}

	mut paths := candidates.keys()
	paths.sort()
	mut proposals := []WorkspaceEditProposal{}
	for path in paths {
		if conflicted_paths[path] {
			continue
		}
		candidate := candidates[path]
		matches_base := workspace_git_path_matches_commit(parent.directory, run.workspace_base_commit,
			path) or {
			conflicts << SubagentIntegrationConflict{
				path:   path
				reason: 'parent file differs from the child base snapshot or cannot be safely inspected'
			}
			continue
		}
		if !matches_base {
			conflicts << SubagentIntegrationConflict{
				path:   path
				reason: 'parent file differs from the child base snapshot; resolve the conflict before integration'
			}
			continue
		}
		store.check_symbol_intent_conflicts_in_root(parent.directory, path, candidate.content,
			run.child_session_id, '') or {
			conflicts << SubagentIntegrationConflict{
				path:   path
				reason: err.msg()
			}
			continue
		}
		draft := prepare_workspace_edit(parent.directory, path, candidate.content) or {
			conflicts << SubagentIntegrationConflict{
				path:   path
				reason: 'parent file is not safe to review: ${err.msg()}'
			}
			continue
		}
		proposal := store.create_or_reuse_pending_workspace_edit(parent_session_id, draft) or {
			conflicts << SubagentIntegrationConflict{
				path:   path
				reason: 'unable to save parent proposal: ${err.msg()}'
			}
			continue
		}
		proposals << proposal
	}
	return SubagentIntegrationResponse{
		run_id:    run.id
		status:    run.status
		proposals: proposals
		conflicts: conflicts
	}
}

// subagent_integration_sensitive_reason returns a conflict reason when a child
// path could change what git, the shell or CI executes later (hooks, filter
// attributes, workflows, direnv) or lies under a repository-configured
// core.hooksPath. Such paths are never imported automatically; the parent must
// review and apply them by hand.
fn subagent_integration_sensitive_reason(path string, hooks_prefix string) ?string {
	if workspace_relative_path_is_sensitive(path) {
		return 'child path changes git hooks, attributes, CI or shell-environment configuration; it is not imported automatically and needs manual parent review'
	}
	if hooks_prefix.len > 0 && (path == hooks_prefix || path.starts_with(hooks_prefix + '/')) {
		return 'child path is inside the repository core.hooksPath directory; it is not imported automatically and needs manual parent review'
	}
	return none
}

// subagent_hooks_path_prefix returns the workspace-relative directory that
// git's core.hooksPath redirects hooks to when it points inside the child
// worktree, or '' when unset or outside the worktree.
fn subagent_hooks_path_prefix(worktree string) string {
	value := run_workspace_git_command_output(worktree, ['config', '--get', 'core.hooksPath'],
		4_096) or { return '' }
	hooks := value.trim_space()
	if hooks.len == 0 {
		return ''
	}
	absolute := if os.is_abs_path(hooks) { hooks } else { os.join_path(worktree, hooks) }
	canonical_worktree := os.real_path(worktree)
	resolved := os.real_path(absolute)
	if resolved == canonical_worktree || !resolved.starts_with(canonical_worktree + os.path_separator) {
		return ''
	}
	return resolved[canonical_worktree.len + 1..].replace('\\', '/')
}

fn workspace_git_path_matches_commit(root string, commit string, relative_path string) !bool {
	validate_subagent_relative_path(relative_path)!
	if !valid_git_object_id(commit) {
		return error('child base snapshot is unavailable')
	}
	resolve_workspace_edit_target(root, relative_path) or { return false }
	entry := run_workspace_git_command_output(root,
		['ls-tree', '--name-only', '-z', commit, '--', relative_path], 8_192)!
	if entry.len == 0 {
		target := os.join_path(root, relative_path.replace('/', os.path_separator))
		if os.exists(target) {
			return false
		}
	}
	return run_workspace_git_command_exit_code(root, ['diff', '--quiet', commit, '--', relative_path])! == 0
}

fn run_workspace_git_command_exit_code(checkout string, args []string) !int {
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
			process.wait()
			process.close()
			return error('git worktree command timed out')
		}
		time.sleep(10 * time.millisecond)
	}
	process.wait()
	code := process.code
	stderr := process.stderr_slurp().trim_space()
	process.close()
	if code !in [0, 1] {
		return error(if stderr.len > 512 { stderr[..512] } else { stderr })
	}
	return code
}
