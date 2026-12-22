module main

import json2
import os
import time
import veb

pub struct GitFileChange {
pub:
	path string
	code string
}

pub struct ProjectGitStatusResponse {
pub:
	ok        bool
	project   string
	branch    string
	staged    []GitFileChange
	unstaged  []GitFileChange
	untracked []GitFileChange
	detail    string
}

pub struct ProjectGitDiffResponse {
pub:
	ok         bool
	project    string
	path       string
	staged     bool
	scope      string @[omitempty]
	merge_base string @[json: 'merge_base'; omitempty]
	diff       string
	truncated  bool
	detail     string
}

pub struct GitCommitInfo {
pub:
	hash    string
	short   string
	subject string
	author  string
	date    string
}

pub struct ProjectGitLogResponse {
pub:
	ok      bool
	project string
	commits []GitCommitInfo
	detail  string
}

pub struct ProjectGitShowResponse {
pub:
	ok        bool
	project   string
	hash      string
	diff      string
	truncated bool
	detail    string
}

fn project_git_status_snapshot(root string, project_id string) !ProjectGitStatusResponse {
	changes := workspace_git_changes(root)!
	mut staged := []GitFileChange{}
	mut unstaged := []GitFileChange{}
	mut untracked := []GitFileChange{}
	for c in changes.changes {
		if c.untracked {
			untracked << GitFileChange{
				path: c.path
				code: '??'
			}
			continue
		}
		if c.index != ' ' && c.index != '' {
			staged << GitFileChange{
				path: c.path
				code: c.index
			}
		}
		if c.worktree != ' ' && c.worktree != '' {
			unstaged << GitFileChange{
				path: c.path
				code: c.worktree
			}
		}
	}
	return ProjectGitStatusResponse{
		ok:        true
		project:   project_id
		branch:    changes.branch
		staged:    staged
		unstaged:  unstaged
		untracked: untracked
		detail:    if changes.truncated { 'truncated' } else { '' }
	}
}

fn run_untrusted_git_with_stdin(root string, args []string, stdin_data string) !string {
	git := os.find_abs_path_of_executable('git') or { return error('git executable is not available') }
	mut full := []string{}
	for entry in workspace_git_hardened_config() {
		full << '-c'
		full << entry
	}
	full << args
	mut tmp := os.join_path(os.temp_dir(), 'veasel-git-stdin-${os.getpid()}-${time.ticks()}.patch')
	write_private_file_atomic(tmp, stdin_data)!
	defer { os.rm(tmp) or {} }
	full_with_file := if args.len > 0 && args[0] == 'apply' {
		mut a := full.clone()
		a << tmp
		a
	} else {
		full
	}
	mut process := os.new_process(git)
	process.set_args(full_with_file)
	process.set_work_folder(root)
	process.set_environment(workspace_git_untrusted_env())
	process.set_redirect_stdio()
	process.run()
	process.wait()
	code := process.code
	out := process.stdout_slurp()
	err_out := process.stderr_slurp()
	process.close()
	if code != 0 {
		return error('git command failed (${code}): ${err_out.trim_space()}')
	}
	return out
}

fn extract_diff_hunk_patch(full_diff string, hunk_index int) !string {
	lines := full_diff.split_into_lines()
	mut header := []string{}
	mut hunks := [][]string{}
	mut current := []string{}
	mut in_hunks := false
	for line in lines {
		if line.starts_with('@@ ') {
			in_hunks = true
			if current.len > 0 {
				hunks << current
				current = []string{}
			}
			current << line
		} else if !in_hunks {
			header << line
		} else {
			current << line
		}
	}
	if current.len > 0 {
		hunks << current
	}
	if hunk_index < 0 || hunk_index >= hunks.len {
		return error('hunk index ${hunk_index} out of range (${hunks.len} hunks)')
	}
	mut out := []string{}
	out << header
	out << hunks[hunk_index]
	return out.join('\n') + '\n'
}

// --- Universal Project Routes ---

fn (app &App) authorize_project_access(mut ctx Context, id string, require_write bool) (bool, veb.Result) {
	if !enterprise_auth_state().is_self_hosted() || (ctx.is_instance_admin && ctx.org_id == '') {
		return true, veb.no_result()
	}
	mut store := app.store
	proj := store.get_universal_project(id) or {
		ctx.res.set_status(.not_found)
		return false, ctx.json(APIError{
			error: 'project not found'
		})
	}
	share := store.get_project_share(proj.id)
	allowed, eff_role := app.can_view_project_with_role(ctx, proj, share)
	if !allowed {
		ctx.res.set_status(.forbidden)
		return false, ctx.json(APIError{
			error: 'not authorized to access this project'
		})
	}
	if require_write && eff_role in ['viewer', 'guest'] {
		ctx.res.set_status(.forbidden)
		return false, ctx.json(APIError{
			error: 'read-only role cannot modify project'
		})
	}
	return true, veb.no_result()
}

@['/v1/projects'; get]
pub fn (app &App) list_projects_route(mut ctx Context) veb.Result {
	workspace := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	mut store := app.store
	raw_projects := if workspace.trim_space().len > 0 {
		store.reconcile_workspace_projects(workspace) or {
			store.list_universal_projects('') or {
				return json_server_error(mut ctx, 'Unable to list projects')
			}
		}
	} else {
		store.list_universal_projects('') or {
			return json_server_error(mut ctx, 'Unable to list projects')
		}
	}
	mut projects := raw_projects
	if enterprise_auth_state().is_self_hosted() && !(ctx.is_instance_admin && ctx.org_id == '') {
		shares := store.list_project_shares_map()
		mut filtered := []UniversalProject{}
		for p in raw_projects {
			share := if s := shares[p.id] { ?ProjectShare(s) } else { ?ProjectShare(none) }
			allowed, _ := app.can_view_project_with_role(ctx, p, share)
			if allowed {
				filtered << p
			}
		}
		projects = filtered.clone()
	}
	mut materialized := []UniversalProject{cap: projects.len}
	for p in projects {
		materialized << materialize_project_workspace_root(store, p)
	}
	return ctx.json(ProjectListResponse{
		ok:        true
		workspace: workspace
		projects:  materialized
	})
}

@['/v1/projects'; post]
pub fn (app &App) create_project_route(mut ctx Context) veb.Result {
	if enterprise_auth_state().is_self_hosted() && !(ctx.is_instance_admin && ctx.org_id == '')
		&& ctx.org_role in ['viewer', 'guest'] {
		return json_forbidden(mut ctx, 'viewer and guest accounts cannot create projects')
	}
	if ctx.req.data.len > max_project_file_bytes {
		return json_request_error(mut ctx, 'Project request exceeds 64 KiB limit')
	}
	input := parse_universal_project_json(ctx.req.data, '') or {
		return json_request_error(mut ctx, 'Expected universal project JSON')
	}
	mut store := app.store
	target_id := if input.id.trim_space().len > 0 {
		input.id.trim_space().to_lower()
	} else {
		person_slugify(input.name.trim_space())
	}
	if target_id.len > 0 {
		if _ := store.get_universal_project(target_id) {
			ok, err_res := app.authorize_project_access(mut ctx, target_id, true)
			if !ok {
				return err_res
			}
			if enterprise_auth_state().is_self_hosted()
				&& !(ctx.is_instance_admin && ctx.org_id == '') {
				if existing_share := store.get_project_share(target_id) {
					if ctx.org_id.len > 0 && existing_share.org_id.len > 0
						&& existing_share.org_id != ctx.org_id {
						return json_forbidden(mut ctx, 'cannot overwrite a project belonging to another organization')
					}
					if ctx.org_role == 'member' && existing_share.owner_user_id.len > 0
						&& existing_share.owner_user_id != ctx.user_id {
						return json_forbidden(mut ctx, 'only the project owner or org admin can overwrite this project')
					}
				}
			}
		}
	}
	saved := store.upsert_universal_project(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	if enterprise_auth_state().is_self_hosted() && store.get_project_share(saved.id) == none {
		org_id := app.resolve_target_org_id(ctx, '')
		owner := if ctx.user_id.len > 0 { ctx.user_id } else { ctx.actor_id }
		vis := if saved.public_visibility == 'public' { 'public' } else { 'private' }
		_ = store.upsert_project_share(saved.id, org_id, vis, []string{}, []string{}, '',
			owner, 'member') or { ProjectShare{} }
	}
	ctx.res.set_status(.created)
	return ctx.json(ProjectResponse{
		ok:      true
		project: saved
	})
}

@['/v1/projects/sync'; post]
pub fn (app &App) sync_projects_route(mut ctx Context) veb.Result {
	if enterprise_auth_state().is_self_hosted() && !(ctx.is_instance_admin && ctx.org_id == '')
		&& ctx.org_role in ['viewer', 'guest'] {
		return json_forbidden(mut ctx, 'viewer and guest accounts cannot sync projects')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	if ws.len == 0 {
		return json_request_error(mut ctx, 'workspace is required')
	}
	mut store := app.store
	raw_projects := store.reconcile_workspace_projects(ws) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut projects := raw_projects
	if enterprise_auth_state().is_self_hosted() && !(ctx.is_instance_admin && ctx.org_id == '') {
		shares := store.list_project_shares_map()
		mut filtered := []UniversalProject{}
		for p in raw_projects {
			share := if s := shares[p.id] { ?ProjectShare(s) } else { ?ProjectShare(none) }
			allowed, _ := app.can_view_project_with_role(ctx, p, share)
			if allowed {
				filtered << p
			}
		}
		projects = filtered.clone()
	}
	mut materialized := []UniversalProject{cap: projects.len}
	for p in projects {
		materialized << materialize_project_workspace_root(store, p)
	}
	return ctx.json(ProjectListResponse{
		ok:        true
		workspace: ws
		projects:  materialized
	})
}

@['/v1/projects/:id'; get]
pub fn (app &App) get_project_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	if ws.trim_space().len > 0 {
		store.reconcile_workspace_projects(ws) or { []UniversalProject{} }
	}
	proj := store.get_universal_project(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'project not found'
		})
	}
	if enterprise_auth_state().is_self_hosted() && !(ctx.is_instance_admin && ctx.org_id == '') {
		share := store.get_project_share(proj.id)
		allowed, _ := app.can_view_project_with_role(ctx, proj, share)
		if !allowed {
			return json_forbidden(mut ctx, 'not authorized to access this project')
		}
	}
	return ctx.json(ProjectResponse{
		ok:      true
		project: materialize_project_workspace_root(store, proj)
	})
}

@['/v1/projects/:id'; patch]
pub fn (app &App) patch_project_route(mut ctx Context, id string) veb.Result {
	ok, err_res := app.authorize_project_access(mut ctx, id, true)
	if !ok {
		return err_res
	}
	if ctx.req.data.len > max_project_file_bytes {
		return json_request_error(mut ctx, 'Project patch exceeds 64 KiB limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected project patch JSON')
	}
	mut store := app.store
	existing := store.get_universal_project(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'project not found'
		})
	}
	mut merged := json2.decode[map[string]json2.Any](json2.encode(existing)) or {
		map[string]json2.Any{}
	}
	for k, v in fields {
		if k != 'id' {
			merged[k] = v
		}
	}
	next_proj := json2.decode[UniversalProject](json2.encode(merged)) or {
		return json_request_error(mut ctx, 'Invalid project patch fields')
	}
	saved := store.upsert_universal_project(UniversalProject{
		...next_proj
		id:         existing.id
		updated_at: time.utc().format_rfc3339()
	}) or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json(ProjectResponse{
		ok:      true
		project: saved
	})
}

@['/v1/projects/:id'; delete]
pub fn (app &App) delete_project_route(mut ctx Context, id string) veb.Result {
	ok, err_res := app.authorize_project_access(mut ctx, id, true)
	if !ok {
		return err_res
	}
	mut store := app.store
	deleted := store.delete_universal_project(id) or {
		return json_server_error(mut ctx, 'Unable to delete project')
	}
	if !deleted {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'project not found'
		})
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'deleted': json2.Any(id)
	})
}

// --- Project Git Workbench Routes (Desktop Client Contract) ---

fn extract_project_git_repo(ctx &Context, fields map[string]json2.Any) string {
	q_repo := (ctx.query['repo'] or { '' }).trim_space()
	if q_repo.len > 0 {
		return q_repo
	}
	return json_string_field(fields, 'repo').trim_space()
}

@['/v1/projects/:id/git/status'; get]
pub fn (app &App) project_git_status_route(mut ctx Context, id string) veb.Result {
	ok, err_res := app.authorize_project_access(mut ctx, id, false)
	if !ok {
		return err_res
	}
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	repo := (ctx.query['repo'] or { '' }).trim_space()
	mut store := app.store
	root := store.resolve_project_repo_root_for_repo(ws, id, repo) or {
		return json_request_error(mut ctx, err.msg())
	}
	status := project_git_status_snapshot(root, id) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(status)
}

@['/v1/projects/:id/git/diff'; get]
pub fn (app &App) project_git_diff_route(mut ctx Context, id string) veb.Result {
	ok, err_res := app.authorize_project_access(mut ctx, id, false)
	if !ok {
		return err_res
	}
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	repo := (ctx.query['repo'] or { '' }).trim_space()
	path := ctx.query['path'] or { '' }
	staged := (ctx.query['staged'] or { '0' }) in ['1', 'true']
	raw_scope := (ctx.query['scope'] or { 'working' }).trim_space().to_lower()
	if raw_scope !in ['', 'working', 'merge-base'] {
		return json_request_error(mut ctx, 'scope must be working or merge-base')
	}
	scope := if raw_scope.len > 0 { raw_scope } else { 'working' }
	if !valid_goal_relative_path(path) {
		return json_request_error(mut ctx, 'invalid relative path')
	}
	mut store := app.store
	root := store.resolve_project_repo_root_for_repo(ws, id, repo) or {
		return json_request_error(mut ctx, err.msg())
	}
	workspace_git_refuse_command_config(root) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut args := ['diff', '--no-ext-diff', '--no-textconv']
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
	args << path
	out, truncated := run_untrusted_git(root, args, max_workspace_git_diff_bytes) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(ProjectGitDiffResponse{
		ok:         true
		project:    id
		path:       path
		staged:     staged
		scope:      if scope == 'merge-base' { 'merge-base' } else { '' }
		merge_base: merge_base
		diff:       out
		truncated:  truncated
		detail:     ''
	})
}

@['/v1/projects/:id/git/stage'; post]
pub fn (app &App) project_git_stage_route(mut ctx Context, id string) veb.Result {
	ok, err_res := app.authorize_project_access(mut ctx, id, true)
	if !ok {
		return err_res
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with paths')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	repo := extract_project_git_repo(ctx, fields)
	mut paths := []string{}
	if p_any := fields['paths'] {
		if p_any is []json2.Any {
			for item in p_any as []json2.Any {
				if item is string {
					p := (item as string).trim_space()
					if !valid_goal_relative_path(p) {
						return json_request_error(mut ctx, 'invalid path: ${p}')
					}
					paths << p
				}
			}
		}
	}
	if paths.len == 0 {
		return json_request_error(mut ctx, 'paths is required')
	}
	mut store := app.store
	root := store.resolve_project_repo_root_for_repo(ws, id, repo) or {
		return json_request_error(mut ctx, err.msg())
	}
	workspace_git_refuse_command_config(root) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut args := ['add', '--']
	args << paths
	_, _ = run_untrusted_git(root, args, 65_536) or {
		return json_request_error(mut ctx, err.msg())
	}
	status := project_git_status_snapshot(root, id) or {
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(status)
}

@['/v1/projects/:id/git/unstage'; post]
pub fn (app &App) project_git_unstage_route(mut ctx Context, id string) veb.Result {
	ok, err_res := app.authorize_project_access(mut ctx, id, true)
	if !ok {
		return err_res
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with paths')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	repo := extract_project_git_repo(ctx, fields)
	mut paths := []string{}
	if p_any := fields['paths'] {
		if p_any is []json2.Any {
			for item in p_any as []json2.Any {
				if item is string {
					p := (item as string).trim_space()
					if !valid_goal_relative_path(p) {
						return json_request_error(mut ctx, 'invalid path: ${p}')
					}
					paths << p
				}
			}
		}
	}
	if paths.len == 0 {
		return json_request_error(mut ctx, 'paths is required')
	}
	mut store := app.store
	root := store.resolve_project_repo_root_for_repo(ws, id, repo) or {
		return json_request_error(mut ctx, err.msg())
	}
	workspace_git_refuse_command_config(root) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut args := ['reset', 'HEAD', '--']
	args << paths
	_, _ = run_untrusted_git(root, args, 65_536) or {
		return json_request_error(mut ctx, err.msg())
	}
	status := project_git_status_snapshot(root, id) or {
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(status)
}

@['/v1/projects/:id/git/log'; get]
pub fn (app &App) project_git_log_route(mut ctx Context, id string) veb.Result {
	ok, err_res := app.authorize_project_access(mut ctx, id, false)
	if !ok {
		return err_res
	}
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	repo := (ctx.query['repo'] or { '' }).trim_space()
	raw_limit := (ctx.query['limit'] or { '50' }).int()
	limit := if raw_limit > 0 && raw_limit <= 200 { raw_limit } else { 50 }
	mut store := app.store
	root := store.resolve_project_repo_root_for_repo(ws, id, repo) or {
		return json_request_error(mut ctx, err.msg())
	}
	workspace_git_refuse_command_config(root) or {
		return json_request_error(mut ctx, err.msg())
	}
	out, truncated := run_untrusted_git(root, ['log', '-n', limit.str(),
		'--format=%H%x1f%h%x1f%s%x1f%an%x1f%aI%x1e'], 524_288) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut commits := []GitCommitInfo{}
	for rec in out.split('\x1e') {
		clean := rec.trim_space()
		if clean.len == 0 {
			continue
		}
		parts := clean.split('\x1f')
		if parts.len >= 5 {
			commits << GitCommitInfo{
				hash:    parts[0]
				short:   parts[1]
				subject: parts[2]
				author:  parts[3]
				date:    parts[4]
			}
		}
	}
	return ctx.json(ProjectGitLogResponse{
		ok:      true
		project: id
		commits: commits
		detail:  if truncated { 'truncated' } else { '' }
	})
}

@['/v1/projects/:id/git/show'; get]
pub fn (app &App) project_git_show_route(mut ctx Context, id string) veb.Result {
	ok, err_res := app.authorize_project_access(mut ctx, id, false)
	if !ok {
		return err_res
	}
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	repo := (ctx.query['repo'] or { '' }).trim_space()
	hash := (ctx.query['hash'] or { '' }).trim_space()
	if !valid_goal_sha(hash) && (hash.len < 7 || hash.len > 64) {
		return json_request_error(mut ctx, 'invalid commit hash')
	}
	for ch in hash {
		if !(ch >= `0` && ch <= `9`) && !(ch >= `a` && ch <= `f`) && !(ch >= `A` && ch <= `F`) {
			return json_request_error(mut ctx, 'invalid hex commit hash')
		}
	}
	mut store := app.store
	root := store.resolve_project_repo_root_for_repo(ws, id, repo) or {
		return json_request_error(mut ctx, err.msg())
	}
	workspace_git_refuse_command_config(root) or {
		return json_request_error(mut ctx, err.msg())
	}
	out, truncated := run_untrusted_git(root, ['show', '--no-ext-diff', '--no-textconv', hash], max_workspace_git_diff_bytes) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(ProjectGitShowResponse{
		ok:        true
		project:   id
		hash:      hash
		diff:      out
		truncated: truncated
		detail:    ''
	})
}

@['/v1/projects/:id/git/stage-hunk'; post]
pub fn (app &App) project_git_stage_hunk_route(mut ctx Context, id string) veb.Result {
	ok, err_res := app.authorize_project_access(mut ctx, id, true)
	if !ok {
		return err_res
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with path, staged, and hunk')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	repo := extract_project_git_repo(ctx, fields)
	path := json_string_field(fields, 'path')
	if !valid_goal_relative_path(path) {
		return json_request_error(mut ctx, 'invalid relative path')
	}
	staged := if s := fields['staged'] {
		if s is bool { s as bool } else { false }
	} else {
		false
	}
	hunk_idx := if h := fields['hunk'] {
		match h {
			int { int(h) }
			i64 { int(h) }
			f64 { int(h) }
			else { 0 }
		}
	} else {
		0
	}
	mut store := app.store
	root := store.resolve_project_repo_root_for_repo(ws, id, repo) or {
		return json_request_error(mut ctx, err.msg())
	}
	workspace_git_refuse_command_config(root) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut diff_args := ['diff', '--no-ext-diff', '--no-textconv']
	if staged {
		diff_args << '--cached'
	}
	diff_args << '--'
	diff_args << path
	diff_out, _ := run_untrusted_git(root, diff_args, max_workspace_git_diff_bytes) or {
		return json_request_error(mut ctx, err.msg())
	}
	hunk_patch := extract_diff_hunk_patch(diff_out, hunk_idx) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut apply_args := ['apply', '--cached', '--unidiff-zero']
	if staged {
		apply_args << '-R'
	}
	_ = run_untrusted_git_with_stdin(root, apply_args, hunk_patch) or {
		return json_request_error(mut ctx, err.msg())
	}
	status := project_git_status_snapshot(root, id) or {
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(status)
}

@['/v1/projects/:id/git/commit'; post]
pub fn (app &App) project_git_commit_route(mut ctx Context, id string) veb.Result {
	ok, err_res := app.authorize_project_access(mut ctx, id, true)
	if !ok {
		return err_res
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with message')
	}
	ws := extract_workspace_from_query_or_body(ctx, ctx.req.data)
	repo := extract_project_git_repo(ctx, fields)
	msg := json_string_field(fields, 'message').trim_space()
	if msg.len == 0 || msg.len > 4096 || msg.contains('\0') {
		return json_request_error(mut ctx, 'commit message must be 1 to 4096 characters')
	}
	mut store := app.store
	root := store.resolve_project_repo_root_for_repo(ws, id, repo) or {
		return json_request_error(mut ctx, err.msg())
	}
	workspace_git_refuse_command_config(root) or {
		return json_request_error(mut ctx, err.msg())
	}
	_, _ = run_untrusted_git(root, ['commit', '-m', msg], 65_536) or {
		return json_request_error(mut ctx, err.msg())
	}
	status := project_git_status_snapshot(root, id) or {
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(status)
}
