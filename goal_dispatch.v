module main

import json2
import os
import veb

// GoalTaskStartRequest is intentionally explicit. Starting a task is a
// mutating, authenticated action; the dispatcher never invents a prompt or
// executes a shell command on behalf of a manifest.
struct GoalTaskStartRequest {
pub:
	title           string
	prompt          string
	preferred_model string
	permission_mode string = 'ask'
}

struct GoalTaskDispatchResponse {
pub:
	goal_id          string
	task_id          string
	attempt          int
	session_id       string
	operation_id     string
	worktree_path    string
	base_sha         string
	operation_status string
}

// start_goal_task performs one local, draft-mode dispatch. The claim is made
// before the worktree exists, but is fenced; the session is created only after
// the exact-base worktree has been verified. Any failure after the claim is
// classified uncertain and cannot be replayed automatically.
@['/v1/goals/:id/tasks/:task_id/start'; post]
pub fn (app &App) start_goal_task(mut ctx Context, id string, task_id string) veb.Result {
	if ctx.req.data.len > 128 * 1024 {
		return json_request_error(mut ctx, 'Goal task start request exceeds 128 KiB')
	}
	request := json2.decode[GoalTaskStartRequest](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with title and prompt')
	}
	if request.prompt.trim_space().len == 0 || request.prompt.len > chat_input_byte_limit() {
		return json_request_error(mut ctx, 'Goal task prompt must be non-empty and within the chat input limit')
	}
	manifest := app.store.admitted_goal_manifest(id) or {
		return json_server_error(mut ctx, 'Unable to read goal')
	}
	if manifest == '' {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{ error: 'Goal not found' })
	}
	goal := json2.decode[GoalAdmission](manifest) or {
		return json_server_error(mut ctx, 'Unable to decode stored goal')
	}
	mut task := GoalTask{}
	mut found := false
	for candidate in goal.tasks {
		if candidate.id == task_id {
			task = candidate
			found = true
			break
		}
	}
	if !found {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{ error: 'Goal task not found' })
	}
	goal_task_dispatch_policy_supported(goal) or {
		return json_conflict_error(mut ctx, err.msg())
	}
	if goal.schema_version >= 2 {
		enforce_goal_task_dispatch_permissions(goal, task, request.permission_mode) or {
			return json_conflict_error(mut ctx, 'Goal task permission enforcement failed: ${err.msg()}')
		}
	}
	capabilities := resolve_goal_task_dispatch_capabilities(task, request.permission_mode) or {
		return json_conflict_error(mut ctx, 'Goal task capability preflight failed: ${err.msg()}')
	}
	mut store := app.store
	is_git_task := task.repository.trim_space().len > 0
	mut checkout_path := ''
	if is_git_task {
		checkouts := verify_goal_checkouts(goal) or {
			return json_conflict_error(mut ctx, 'Goal checkout preflight failed: ${err.msg()}')
		}
		checkout := checkouts[task.repository.to_lower()] or {
			return json_conflict_error(mut ctx, 'Goal task repository was not verified')
		}
		checkout_path = checkout.path
	} else {
		checkout_path = resolve_nongit_goal_root(mut store, goal) or {
			return json_conflict_error(mut ctx, 'Goal authorized_paths preflight failed: ${err.msg()}')
		}
	}
	title := if request.title.trim_space().len == 0 {
		task.title
	} else {
		request.title.trim_space()
	}
	if !valid_session_title(title) {
		return json_request_error(mut ctx, 'Task session title is invalid')
	}
	// local-v is the canonical Veasel worker and uses the configured/default
	// provider. Installed CLI runners retain their explicit provider identity.
	provider := capabilities.runner.provider_id
	validated_prefs := app.validate_session_create_preferences(SessionInput{
		title:              title
		directory:          checkout_path
		preferred_provider: provider
		preferred_model:    request.preferred_model.trim_space()
		permission_mode:    request.permission_mode.trim_space()
	}) or {
		return json_request_error(mut ctx, err.msg())
	}
	claim := store.claim_goal_task_for_dispatch(id, task_id) or {
		if err.msg().contains('dependencies') || err.msg().contains('claimable') || err.msg().contains('budget') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_server_error(mut ctx, 'Unable to claim goal task')
	}
	mut uncertain := true
	defer {
		if uncertain {
			store.complete_linked_goal_task_attempt(id, task_id, claim.state.attempt_count, claim.fencing_token, .uncertain) or {}
		}
	}
	mut target_dir := checkout_path
	mut target_base := 'nongit'
	if is_git_task {
		worktree := store.prepare_goal_task_attempt_worktree(id, task_id, claim) or {
			return json_conflict_error(mut ctx, 'Goal task worktree preparation failed: ${err.msg()}')
		}
		target_dir = worktree.path
		target_base = worktree.base_sha
	} else {
		nongit_ws := store.prepare_goal_task_attempt_nongit_workspace(id, task_id, claim,
			checkout_path) or {
			return json_conflict_error(mut ctx, 'Goal task workspace preparation failed: ${err.msg()}')
		}
		target_dir = nongit_ws.path
		target_base = 'nongit'
	}
	prefs := app.validate_session_create_preferences(SessionInput{
		title:              validated_prefs.title
		directory:          target_dir
		preferred_provider: validated_prefs.preferred_provider
		preferred_model:    validated_prefs.preferred_model
		permission_mode:    validated_prefs.permission_mode
		confirm_bypass:     validated_prefs.confirm_bypass
	}) or {
		return json_server_error(mut ctx, 'Unable to validate task workspace session preferences')
	}
	session := store.create_session(prefs) or {
		return json_server_error(mut ctx, 'Unable to create task session')
	}
	request_json := json2.encode[ChatMessageInput](ChatMessageInput{ content: request.prompt })
	operation_id := store.attach_goal_task_attempt_session(id, task_id, claim.state.attempt_count, claim.fencing_token, session.id, request_json) or {
		return json_server_error(mut ctx, 'Unable to link task session operation')
	}
	uncertain = false
	// Reuse the canonical durable session worker. It validates the selected
	// native runner and remains recoverable on backend restart.
	app.resume_durable_queued_operations()
	ctx.res.set_status(.accepted)
	return ctx.json(GoalTaskDispatchResponse{
		goal_id:          id
		task_id:          task_id
		attempt:          claim.state.attempt_count
		session_id:       session.id
		operation_id:     operation_id
		worktree_path:    target_dir
		base_sha:         target_base
		operation_status: 'queued'
	})
}

fn resolve_nongit_goal_root(mut store Store, goal GoalAdmission) !string {
	for raw in goal.authorized_paths {
		clean := raw.trim_space()
		if clean.len == 0 || clean.contains('\0') || !os.is_abs_path(clean) || os.is_link(clean)
			|| !os.is_dir(clean) {
			return error('authorized path ${clean} must be an existing non-symlink directory')
		}
		return os.real_path(clean)
	}
	if goal.project_id.trim_space().len > 0 {
		proj := store.get_universal_project(goal.project_id)!
		if proj.directories.len > 0 && os.is_dir(proj.directories[0]) && !os.is_link(proj.directories[0]) {
			return os.real_path(proj.directories[0])
		}
		if proj.target.len > 0 && os.is_dir(proj.target) && !os.is_link(proj.target) {
			return os.real_path(proj.target)
		}
	}
	return error('non-git goal requires an existing directory in authorized_paths or project_id')
}

fn enforce_goal_task_dispatch_permissions(goal GoalAdmission, task GoalTask, permission_mode string) ! {
	validate_goal_permission_fields(goal)!
	if goal.policy_ceiling.len == 0 || task.permissions.len == 0 {
		return error('Goal v2/v3 dispatch requires explicit policy_ceiling and task permissions')
	}
	mode := if permission_mode.trim_space().len == 0 { 'ask' } else { permission_mode.trim_space() }
	if mode == 'accept-edits'
		&& !task.permissions.any(it in ['repository.write', 'workspace.write', 'creative.edit']) {
		return error('accept-edits permission mode requires repository.write, workspace.write, or creative.edit in task.permissions')
	}
	if mode == 'bypass' && 'process.execute' !in task.permissions {
		return error('bypass permission mode requires process.execute in task.permissions')
	}
}

fn goal_task_dispatch_policy_supported(goal GoalAdmission) ! {
	if goal.schema_version == 1 {
		return
	}
	if goal.schema_version !in [2, 3] {
		return error('unsupported Goal schema_version ${goal.schema_version}')
	}
	if goal.policy_ceiling.len == 0 || goal.tasks.len == 0 || goal.tasks.any(it.permissions.len == 0) {
		return error('Goal v2 dispatch requires enforced policy_ceiling and task permissions')
	}
	validate_goal_permission_fields(goal)!
}
