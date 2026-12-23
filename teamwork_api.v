module main

import json2
import uuid
import veb
import os

@['/v1/sessions/:id/teamwork'; post]
pub fn (app &App) create_session_teamwork(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_teamwork_prompt_bytes {
		return json_request_error(mut ctx, 'Teamwork request exceeds the 32 KiB limit')
	}
	input := json2.decode[TeamworkCreateInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with a prompt field')
	}
	prompt := input.prompt.trim_space()
	if prompt.len == 0 || prompt.len > max_teamwork_prompt_bytes || prompt.contains('\0') {
		return json_request_error(mut ctx, 'Teamwork prompt must contain 1 to 32768 bytes')
	}
	raw_request_id := input.request_id.trim_space()
	if raw_request_id.len > 128 || raw_request_id.contains('\0') {
		return json_request_error(mut ctx, 'Teamwork request_id is invalid')
	}
	request_id := if raw_request_id.len > 0 { raw_request_id } else { uuid.new_v4().str() }
	raw_policy := input.execution_policy.trim_space()
	if raw_policy !in ['', 'ask', 'auto-edit', 'sandbox-auto'] {
		return json_request_error(mut ctx, 'Teamwork execution_policy must be ask, auto-edit, or sandbox-auto')
	}
	mut target_provider := ''
	mut target_model := ''
	if target := input.target {
		target_provider = target.provider.trim_space()
		target_model = target.model.trim_space()
		if target_provider.len > 100 || target_model.len > 200 || target_provider.contains('\0')
			|| target_model.contains('\0') {
			return json_request_error(mut ctx, 'Target provider or model is invalid')
		}
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	effective_policy := if raw_policy.len > 0 {
		raw_policy
	} else if session.permission_mode == 'bypass' && app.autonomous_allowed() {
		'sandbox-auto'
	} else if session.permission_mode in ['accept-edits', 'bypass'] && app.auto_edit_allowed() {
		'auto-edit'
	} else {
		'ask'
	}
	policy := execution_policy_turn_from_input(effective_policy, false, false)
	if err_msg := app.execution_policy_forbidden_reason(policy) {
		ctx.res.set_status(.forbidden)
		return ctx.json(APIError{
			error: err_msg
		})
	}
	resolved_config := app.resolve_teamwork_model_config(session, target_provider, target_model) or {
		if (target_provider.len > 0 || target_model.len > 0)
			&& (err.msg().contains('supplied together') || err.msg().contains('is invalid')) {
			return json_request_error(mut ctx, err.msg())
		}
		ctx.res.set_status(.service_unavailable)
		return ctx.json(APIError{
			error: if err.msg().len > 0 { err.msg() } else { no_model_configured_message }
		})
	}
	stored_provider := if target_provider.len > 0 { resolved_config.provider } else { '' }
	stored_model := if target_provider.len > 0 { resolved_config.model } else { '' }
	raw_topology := input.topology.trim_space()
	if raw_topology !in ['', 'auto', 'single_direct', 'single_with_skills', 'parallel_specialists',
		'sequential_pipeline', 'dynamic_team'] {
		return json_request_error(mut ctx, 'Teamwork topology is invalid')
	}
	effective_topology := if raw_topology == 'auto' { '' } else { raw_topology }
	raw_runner_target := input.runner_target.trim_space()
	if raw_runner_target.len > 256 || raw_runner_target.contains('\0') {
		return json_request_error(mut ctx, 'Teamwork runner_target is invalid')
	}
	mut store := app.store
	snapshot, created_new := store.create_teamwork_run_with_options(id, request_id, prompt,
		input.skip_interview, effective_policy, stored_provider, stored_model, effective_topology,
		input.max_concurrent_workers, raw_runner_target) or {
		if err.msg() == 'teamwork_request_id_conflict' {
			return json_conflict_error(mut ctx, 'Teamwork request_id was reused with different parameters')
		}
		if err.msg() == 'teamwork_active_run_conflict' {
			return json_conflict_error(mut ctx, 'Another teamwork run is already active in this session')
		}
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		return json_server_error(mut ctx, 'Unable to create teamwork run')
	}
	if !created_new {
		return ctx.json(snapshot)
	}
	if input.skip_interview {
		app.spawn_teamwork_orchestrator(session, snapshot.run) or {
			store.finish_teamwork_run(snapshot.run.id, id, 'failed', 'Failed', '', err.msg()) or {}
			ctx.res.set_status(.service_unavailable)
			return ctx.json(APIError{
				error: 'Server is shutting down'
			})
		}
	} else {
		app.spawn_teamwork_interview(session, snapshot.run, 1) or {
			store.finish_teamwork_run(snapshot.run.id, id, 'failed', 'Failed', '', err.msg()) or {}
			ctx.res.set_status(.service_unavailable)
			return ctx.json(APIError{
				error: 'Server is shutting down'
			})
		}
	}
	ctx.res.set_status(.accepted)
	return ctx.json(snapshot)
}

@['/v1/sessions/:id/teamwork'; get]
pub fn (app &App) list_session_teamwork(mut ctx Context, id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut store := app.store
	has_active, active_snap := store.get_active_teamwork_snapshot(id) or {
		return json_server_error(mut ctx, 'Unable to read active teamwork run')
	}
	active := if has_active {
		?TeamworkRunSnapshot(active_snap)
	} else {
		?TeamworkRunSnapshot(none)
	}
	runs := store.list_teamwork_runs(id) or {
		return json_server_error(mut ctx, 'Unable to list teamwork runs')
	}
	return ctx.json(TeamworkListResponse{
		session_id: id
		active:     active
		runs:       runs
	})
}

@['/v1/sessions/:id/teamwork/:team_id'; get]
pub fn (app &App) get_session_teamwork(mut ctx Context, id string, team_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_team_id := canonical_operation_id(team_id) or {
		return json_request_error(mut ctx, 'Teamwork identifier must be a non-nil UUID')
	}
	mut store := app.store
	snapshot := store.get_teamwork_snapshot(id, canonical_team_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'teamwork run not found'
		})
	}
	return ctx.json(snapshot)
}

@['/v1/sessions/:id/teamwork/:team_id/interview'; post]
pub fn (app &App) answer_session_teamwork_interview(mut ctx Context, id string, team_id string) veb.Result {
	if ctx.req.data.len > max_teamwork_prompt_bytes {
		return json_request_error(mut ctx, 'Teamwork interview payload exceeds the 32 KiB limit')
	}
	input := json2.decode[TeamworkInterviewInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with an action field')
	}
	action := input.action.trim_space()
	if action !in ['answer', 'launch', 'skip'] {
		return json_request_error(mut ctx, 'Teamwork interview action must be answer, launch, or skip')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_team_id := canonical_operation_id(team_id) or {
		return json_request_error(mut ctx, 'Teamwork identifier must be a non-nil UUID')
	}
	mut store := app.store
	if action in ['skip', 'launch'] {
		snapshot := store.transition_teamwork_interview_to_planning(id, canonical_team_id,
			input.answers, input.additional_notes, action == 'skip') or {
			if err.msg() == 'teamwork run not found' {
				ctx.res.set_status(.not_found)
				return ctx.json(APIError{
					error: 'teamwork run not found'
				})
			}
			if err.msg() == 'teamwork_not_interviewing' {
				return json_conflict_error(mut ctx, 'Teamwork run is no longer in the interview phase')
			}
			return json_server_error(mut ctx, 'Unable to launch teamwork run')
		}
		app.cancel_teamwork_context(canonical_team_id)
		app.spawn_teamwork_orchestrator(session, snapshot.run) or {
			store.finish_teamwork_run(snapshot.run.id, id, 'failed', 'Failed', '', err.msg()) or {}
			ctx.res.set_status(.service_unavailable)
			return ctx.json(APIError{
				error: 'Server is shutting down'
			})
		}
		ctx.res.set_status(.accepted)
		return ctx.json(snapshot)
	}
	snapshot, spawn_next := store.submit_teamwork_interview_answers(id, canonical_team_id,
		input.answers, input.additional_notes) or {
		if err.msg() == 'teamwork run not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'teamwork run not found'
			})
		}
		if err.msg() == 'teamwork_not_interviewing' {
			return json_conflict_error(mut ctx, 'Teamwork run is no longer in the interview phase')
		}
		if err.msg() == 'teamwork_interview_generating' {
			return json_conflict_error(mut ctx, 'Scoping questions are still being generated; wait or skip interview')
		}
		if err.msg() == 'teamwork_empty_answers' {
			return json_request_error(mut ctx, 'Provide at least one answer or additional note')
		}
		return json_server_error(mut ctx, 'Unable to save teamwork interview answers')
	}
	if spawn_next {
		app.spawn_teamwork_interview(session, snapshot.run, snapshot.interview.round + 1) or {
			_ = store.record_teamwork_interview_error(snapshot.run.id, id, err.msg()) or { false }
			ctx.res.set_status(.service_unavailable)
			return ctx.json(APIError{
				error: 'Server is shutting down'
			})
		}
		ctx.res.set_status(.accepted)
		return ctx.json(snapshot)
	}
	return ctx.json(snapshot)
}

@['/v1/sessions/:id/teamwork/:team_id/cancel'; post]
pub fn (app &App) cancel_session_teamwork(mut ctx Context, id string, team_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_team_id := canonical_operation_id(team_id) or {
		return json_request_error(mut ctx, 'Teamwork identifier must be a non-nil UUID')
	}
	mut store := app.store
	snapshot, was_terminal, subagent_ids := store.request_teamwork_cancellation(id, canonical_team_id) or {
		if err.msg() == 'teamwork run not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'teamwork run not found'
			})
		}
		return json_server_error(mut ctx, 'Unable to cancel teamwork run')
	}
	if was_terminal {
		return ctx.json(snapshot)
	}
	app.cancel_teamwork_context(canonical_team_id)
	for sub_id in subagent_ids {
		_ = app.cancel_subagent_run(id, sub_id) or { SubagentRun{} }
	}
	ctx.res.set_status(.accepted)
	return ctx.json(snapshot)
}

fn (app &App) handle_teamwork_task_hold_toggle(mut ctx Context, session_id string, team_id string,
	task_id string, hold bool) veb.Result {
	canonical_team_id := canonical_operation_id(team_id) or {
		return json_request_error(mut ctx, 'Teamwork identifier must be a non-nil UUID')
	}
	canonical_task_id := canonical_operation_id(task_id) or {
		return json_request_error(mut ctx, 'Task identifier must be a non-nil UUID')
	}
	mut hold_reason := ''
	if hold && ctx.req.data.trim_space().len > 0 {
		if ctx.req.data.len > 4096 {
			return json_request_error(mut ctx, 'Hold payload exceeds size limit')
		}
		input := json2.decode[TeamworkTaskHoldInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected valid JSON hold payload')
		}
		hold_reason = input.reason
	}
	mut store := app.store
	eff_session_id := if session_id.len > 0 {
		_ := store.get_session(session_id) or {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		_ := store.get_teamwork_run(session_id, canonical_team_id) or {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'teamwork run not found'
			})
		}
		session_id
	} else {
		store.get_teamwork_run_session_id(canonical_team_id) or {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'teamwork run not found'
			})
		}
	}
	_ = if hold {
		store.hold_teamwork_subtree(canonical_team_id, canonical_task_id, hold_reason)
	} else {
		store.release_teamwork_subtree(canonical_team_id, canonical_task_id)
	} or {
		if err.msg() in ['teamwork run not found', 'teamwork task not found'] {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		action := if hold { 'hold' } else { 'release' }
		return json_server_error(mut ctx, 'Unable to ${action} teamwork subtree: ${err.msg()}')
	}
	snapshot := store.get_teamwork_snapshot(eff_session_id, canonical_team_id) or {
		return json_server_error(mut ctx, 'Unable to read teamwork snapshot')
	}
	return ctx.json(snapshot)
}

@['/v1/sessions/:id/teamwork/:team_id/tasks/:task_id/hold'; post]
pub fn (app &App) hold_session_teamwork_task(mut ctx Context, id string, team_id string, task_id string) veb.Result {
	return app.handle_teamwork_task_hold_toggle(mut ctx, id, team_id, task_id, true)
}

@['/v1/sessions/:id/teamwork/:team_id/tasks/:task_id/release'; post]
pub fn (app &App) release_session_teamwork_task(mut ctx Context, id string, team_id string, task_id string) veb.Result {
	return app.handle_teamwork_task_hold_toggle(mut ctx, id, team_id, task_id, false)
}

@['/api/v1/teamwork/runs/:id/tasks/:task_id/hold'; post]
pub fn (app &App) hold_teamwork_run_task(mut ctx Context, id string, task_id string) veb.Result {
	return app.handle_teamwork_task_hold_toggle(mut ctx, '', id, task_id, true)
}

@['/api/v1/teamwork/runs/:id/tasks/:task_id/release'; post]
pub fn (app &App) release_teamwork_run_task(mut ctx Context, id string, task_id string) veb.Result {
	return app.handle_teamwork_task_hold_toggle(mut ctx, '', id, task_id, false)
}

@['/v1/sessions/:id/teamwork/:team_id/integrate'; post]
pub fn (app &App) integrate_session_teamwork(mut ctx Context, id string, team_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_team_id := canonical_operation_id(team_id) or {
		return json_request_error(mut ctx, 'Teamwork identifier must be a non-nil UUID')
	}
	mut store := app.store
	snapshot := store.get_teamwork_snapshot(id, canonical_team_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'teamwork run not found'
		})
	}
	if snapshot.run.status !in ['completed', 'failed', 'cancelled'] {
		return json_conflict_error(mut ctx, 'Teamwork run must reach a terminal state before integrating changes')
	}
	mut results := []TeamworkIntegrateMemberResult{}
	mut seen_paths := map[string]string{}
	mut total_proposals := 0
	mut total_conflicts := 0
	for member in snapshot.members {
		if member.role != 'implementer' || member.subagent_run_id.len == 0 {
			continue
		}
		res := app.propose_subagent_integration(id, member.subagent_run_id) or {
			err_conflict := SubagentIntegrationConflict{
				path:   '*'
				reason: err.msg()
			}
			results << TeamworkIntegrateMemberResult{
				member_name: member.name
				run_id:      member.subagent_run_id
				status:      member.status
				proposals:   []WorkspaceEditProposal{}
				conflicts:   [err_conflict]
			}
			total_conflicts++
			continue
		}
		mut member_conflicts := res.conflicts.clone()
		for proposal in res.proposals {
			if prior_member := seen_paths[proposal.path] {
				if prior_member != member.name {
					member_conflicts << SubagentIntegrationConflict{
						path:   proposal.path
						reason: 'Cross-member path conflict: ${prior_member} and ${member.name} both produced proposals for ${proposal.path}'
					}
				}
			} else {
				seen_paths[proposal.path] = member.name
			}
		}
		total_proposals += res.proposals.len
		total_conflicts += member_conflicts.len
		results << TeamworkIntegrateMemberResult{
			member_name: member.name
			run_id:      res.run_id
			status:      res.status
			proposals:   res.proposals
			conflicts:   member_conflicts
		}
	}
	return ctx.json(TeamworkIntegrateResponse{
		team_id:         canonical_team_id
		results:         results
		total_proposals: total_proposals
		total_conflicts: total_conflicts
	})
}

pub struct DiffCommentInput {
pub:
	path      string
	line      int
	hunk      string @[omitempty]
	comment   string
	worker_id string @[omitempty]
	team_id   string @[omitempty]
}

pub struct DiffCommentCreateResponse {
pub:
	id                string
	session_id        string
	team_id           string @[omitempty]
	worker_id         string @[omitempty]
	path              string
	line              int
	hunk              string
	comment           string
	status            string
	created_at        string
	target_session_id string
	dispatched        bool
	operation_id      string @[omitempty]
	routed_to         string
}

@['/v1/sessions/:id/teamwork/:team_id/verify'; post]
pub fn (app &App) verify_session_teamwork(mut ctx Context, id string, team_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_team_id := canonical_operation_id(team_id) or {
		return json_request_error(mut ctx, 'Teamwork identifier must be a non-nil UUID')
	}
	mut input := TeamworkVerifyInput{}
	if ctx.req.data.trim_space().len > 0 {
		input = json2.decode[TeamworkVerifyInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected valid JSON verification payload')
		}
	}
	res := app.verify_teamwork_run(id, canonical_team_id, input) or {
		if err.msg() == 'teamwork run not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'teamwork run not found'
			})
		}
		if err.msg() == 'spec_review_must_pass_first' {
			return json_conflict_error(mut ctx, 'quality_review cannot run before spec_review passes')
		}
		if err.msg().contains('verification stage') {
			return json_request_error(mut ctx, err.msg())
		}
		return json_server_error(mut ctx, 'Unable to verify teamwork run: ${err.msg()}')
	}
	return ctx.json(res)
}

@['/v1/sessions/:id/teamwork/:team_id/refinery/queue'; get]
pub fn (app &App) list_teamwork_refinery_queue(mut ctx Context, id string, team_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_team_id := canonical_operation_id(team_id) or {
		return json_request_error(mut ctx, 'Teamwork identifier must be a non-nil UUID')
	}
	mut store := app.store
	_ := store.get_teamwork_run(id, canonical_team_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'teamwork run not found'
		})
	}
	entries := store.list_refinery_queue(canonical_team_id) or {
		return json_server_error(mut ctx, 'Unable to list refinery merge queue')
	}
	return ctx.json(RefineryQueueResponse{
		team_id: canonical_team_id
		entries: entries
	})
}

@['/v1/sessions/:id/teamwork/:team_id/refinery/queue'; post]
pub fn (app &App) enqueue_teamwork_refinery(mut ctx Context, id string, team_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_team_id := canonical_operation_id(team_id) or {
		return json_request_error(mut ctx, 'Teamwork identifier must be a non-nil UUID')
	}
	input := json2.decode[RefineryEnqueueInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with member_id and branch fields')
	}
	mut store := app.store
	_ := store.get_teamwork_run(id, canonical_team_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'teamwork run not found'
		})
	}
	entry := store.enqueue_refinery_merge(canonical_team_id, input.member_id, input.branch,
		input.worktree_path) or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(entry)
}

@['/v1/sessions/:id/teamwork/:team_id/refinery/process'; post]
pub fn (app &App) process_teamwork_refinery(mut ctx Context, id string, team_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_team_id := canonical_operation_id(team_id) or {
		return json_request_error(mut ctx, 'Teamwork identifier must be a non-nil UUID')
	}
	mut input := RefineryProcessInput{}
	if ctx.req.data.trim_space().len > 0 {
		input = json2.decode[RefineryProcessInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected valid JSON refinery process payload')
		}
	}
	res := app.process_next_refinery_merge(id, canonical_team_id, input) or {
		if err.msg() == 'teamwork run not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'teamwork run not found'
			})
		}
		if err.msg().starts_with('refinery_verification_required') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/sessions/:id/teamwork/:team_id/remediate-ci'; get]
pub fn (app &App) list_teamwork_ci_remediation(mut ctx Context, id string, team_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_team_id := canonical_operation_id(team_id) or {
		return json_request_error(mut ctx, 'Teamwork identifier must be a non-nil UUID')
	}
	mut store := app.store
	_ := store.get_teamwork_run(id, canonical_team_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'teamwork run not found'
		})
	}
	runs := store.list_ci_remediation_runs(canonical_team_id) or {
		return json_server_error(mut ctx, 'Unable to list CI remediation runs')
	}
	return ctx.json(CIRemediationListResponse{
		team_id: canonical_team_id
		runs:    runs
	})
}

@['/v1/sessions/:id/teamwork/:team_id/remediate-ci'; post]
pub fn (app &App) remediate_teamwork_ci(mut ctx Context, id string, team_id string) veb.Result {
	if ctx.req.data.len > 64 * 1024 {
		return json_request_error(mut ctx, 'CI remediation payload exceeds size limit')
	}
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_team_id := canonical_operation_id(team_id) or {
		return json_request_error(mut ctx, 'Teamwork identifier must be a non-nil UUID')
	}
	input := json2.decode[CIRemediationInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with pr_ref and logs fields')
	}
	res := app.trigger_ci_remediation(id, canonical_team_id, input) or {
		if err.msg() == 'teamwork run not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'teamwork run not found'
			})
		}
		if err.msg().starts_with('ci_remediation_policy_denied')
			|| err.msg().starts_with('ci_remediation_branch_protected')
			|| err.msg().starts_with('ci_remediation_forbidden_flag') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/sessions/:id/diff-comments'; get]
pub fn (app &App) list_session_diff_comments(mut ctx Context, id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut store := app.store
	comments := store.list_diff_comments(id) or {
		return json_server_error(mut ctx, 'Unable to list diff comments')
	}
	return ctx.json(comments)
}

@['/v1/sessions/:id/diff-comments'; post]
pub fn (app &App) create_session_diff_comment(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 32 * 1024 {
		return json_request_error(mut ctx, 'Diff comment payload exceeds 32 KiB limit')
	}
	input := json2.decode[DiffCommentInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with path, line, hunk, and comment fields')
	}
	raw_path := input.path.trim_space()
	if raw_path.len == 0 || raw_path.len > 1024 || raw_path.contains('\0')
		|| raw_path.contains('\\') || raw_path.starts_with('/') || os.is_abs_path(raw_path)
		|| raw_path.split('/').any(it == '..') {
		return json_request_error(mut ctx, 'Diff comment path is invalid')
	}
	mut clean_path := raw_path
	for clean_path.starts_with('./') {
		clean_path = clean_path[2..]
	}
	if clean_path.len == 0 || clean_path.starts_with('/') || clean_path.split('/').any(it in [
		'',
		'.',
		'..',
	]) {
		return json_request_error(mut ctx, 'Diff comment path is invalid')
	}
	if input.line < 1 {
		return json_request_error(mut ctx, 'Diff comment line must be >= 1')
	}
	comment_text := input.comment.trim_space()
	if comment_text.len == 0 || comment_text.len > 4096 || comment_text.contains('\0') {
		return json_request_error(mut ctx, 'Diff comment text must be 1 to 4096 bytes')
	}
	if input.hunk.len > 8192 || input.hunk.contains('\0') {
		return json_request_error(mut ctx, 'Diff comment hunk is invalid or exceeds 8 KiB')
	}
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut store := app.store
	mut target_team_id := ''
	mut target_worker_id := ''
	mut target_session_id := id
	mut routed_to := 'focus_session'

	mut candidate_snap := ?TeamworkRunSnapshot(none)
	if input.team_id.trim_space().len > 0 {
		if ctid := canonical_operation_id(input.team_id.trim_space()) {
			if snap := store.get_teamwork_snapshot(id, ctid) {
				candidate_snap = snap
			}
		}
	} else {
		has_active, active_snap := store.get_active_teamwork_snapshot(id) or {
			false, TeamworkRunSnapshot{}
		}
		if has_active {
			candidate_snap = active_snap
		} else if runs := store.list_teamwork_runs(id) {
			if runs.len > 0 {
				if latest_snap := store.get_teamwork_snapshot(id, runs[0].id) {
					candidate_snap = latest_snap
				}
			}
		}
	}

	if snap := candidate_snap {
		target_team_id = snap.run.id
		req_worker := input.worker_id.trim_space()
		for member in snap.members {
			if member.role != 'implementer' {
				continue
			}
			if req_worker.len > 0 {
				if member.name != req_worker && member.id != req_worker {
					continue
				}
			} else {
				mut owns := false
				for owned in member.owned_paths {
					if teamwork_paths_overlap(owned, clean_path) {
						owns = true
						break
					}
				}
				if !owns {
					continue
				}
			}
			if member.subagent_run_id.len > 0 {
				if sub := store.get_subagent_run(member.subagent_run_id) {
					target_worker_id = member.name
					target_session_id = sub.child_session_id
					routed_to = 'teamwork_worker'
					break
				}
			}
		}
	}

	if app.session_has_active_turn(target_session_id) {
		return json_conflict_error(mut ctx, 'Target session (${routed_to}) already has an active turn running; wait for it to finish before asking.')
	}

	prompt := 'Line-level diff review comment from user:\nFile: ${clean_path}\nLine: ${input.line}\nHunk:\n${input.hunk}\n\nQuestion / Requested change:\n${comment_text}'
	mut dispatched := false
	mut op_id := ''
	dispatched, op_id = app.dispatch_follow_up_prompt_to_session(target_session_id, prompt) or {
		if err.msg() == 'session_busy' {
			return json_conflict_error(mut ctx, 'Target session (${routed_to}) already has an active turn running; wait for it to finish before asking.')
		}
		false, ''
	}
	status := if dispatched { 'dispatched' } else { 'recorded' }
	saved := store.create_diff_comment(id, target_team_id, target_worker_id, clean_path,
		input.line, input.hunk, comment_text, status) or {
		return json_server_error(mut ctx, 'Unable to save diff comment')
	}
	ctx.res.set_status(.created)
	return ctx.json(DiffCommentCreateResponse{
		id:                saved.id
		session_id:        saved.session_id
		team_id:           saved.team_id
		worker_id:         saved.worker_id
		path:              saved.path
		line:              saved.line
		hunk:              saved.hunk
		comment:           saved.comment
		status:            saved.status
		created_at:        saved.created_at
		target_session_id: target_session_id
		dispatched:        dispatched
		operation_id:      op_id
		routed_to:         routed_to
	})
}

fn format_teamwork_slash_status_summary(snap TeamworkRunSnapshot) string {
	mut lines := [
		'Teamwork ${snap.run.id}: status=${snap.run.status}, phase=${snap.run.phase_label}, members=${snap.members.len}, tasks=${snap.tasks.len}.',
		'Goal: ${truncate_utf8_bytes(snap.run.goal, 240)}',
	]
	if snap.run.summary.trim_space().len > 0 {
		lines << 'Summary: ${truncate_utf8_bytes(snap.run.summary.trim_space(), 1024)}'
	}
	if snap.run.error.trim_space().len > 0 {
		lines << 'Error: ${truncate_utf8_bytes(snap.run.error.trim_space(), 512)}'
	}
	return lines.join('\n')
}

fn handle_session_teamwork_slash_command(app &App, mut ctx Context, id string, session Session,
	raw_input ChatMessageInput, policy ExecutionPolicyTurn, cmd TeamworkSlashCommand) veb.Result {
	if session.session_kind == session_kind_veasel_assistant {
		ctx.res.set_status(.forbidden)
		return ctx.json(APIError{
			error: 'Teamwork is not supported in veasel_assistant sessions'
		})
	}
	mut store := app.store
	match cmd.kind {
		'status' {
			has_active, active_snap := store.get_active_teamwork_snapshot(id) or {
				return json_server_error(mut ctx, 'Unable to read active teamwork run')
			}
			reply := if has_active {
				format_teamwork_slash_status_summary(active_snap)
			} else {
				runs := store.list_teamwork_runs(id) or {
					return json_server_error(mut ctx, 'Unable to list teamwork runs')
				}
				if runs.len > 0 {
					latest_snap := store.get_teamwork_snapshot(id, runs[0].id) or {
						return json_server_error(mut ctx, 'Unable to read teamwork snapshot')
					}
					format_teamwork_slash_status_summary(latest_snap)
				} else {
					'No teamwork runs in this session. Start one with /teamwork <goal> or /teamwork --skip-interview <goal>.'
				}
			}
			persisted := store.append_exchange(id, '', raw_input.content, reply, 'veasel',
				'teamwork', '', ProviderUsage{}) or {
				return json_server_error(mut ctx, 'Unable to persist teamwork status exchange')
			}
			return ctx.json(ChatExchange{
				messages: persisted
				provider: 'veasel'
				model:    'teamwork'
			})
		}
		'cancel' {
			has_active, active_snap := store.get_active_teamwork_snapshot(id) or {
				return json_server_error(mut ctx, 'Unable to read active teamwork run')
			}
			if !has_active {
				persisted := store.append_exchange(id, '', raw_input.content,
					'No active teamwork run to cancel in this session.', 'veasel', 'teamwork',
					'', ProviderUsage{}) or {
					return json_server_error(mut ctx, 'Unable to persist teamwork cancel exchange')
				}
				return ctx.json(ChatExchange{
					messages: persisted
					provider: 'veasel'
					model:    'teamwork'
				})
			}
			cancelled_snap, was_terminal, subagent_ids := store.request_teamwork_cancellation(id,
				active_snap.run.id) or {
				return json_server_error(mut ctx, 'Unable to cancel teamwork run')
			}
			if !was_terminal {
				app.cancel_teamwork_context(active_snap.run.id)
				for sub_id in subagent_ids {
					_ = app.cancel_subagent_run(id, sub_id) or { SubagentRun{} }
				}
			}
			reply := 'Cancelled teamwork run ${cancelled_snap.run.id} (status: ${cancelled_snap.run.status}).'
			persisted := store.append_exchange(id, '', raw_input.content, reply, 'veasel',
				'teamwork', '', ProviderUsage{}) or {
				return json_server_error(mut ctx, 'Unable to persist teamwork cancel exchange')
			}
			return ctx.json(ChatExchange{
				messages: persisted
				provider: 'veasel'
				model:    'teamwork'
			})
		}
		else {
			goal := cmd.prompt.trim_space()
			if goal.len == 0 {
				reply := 'Usage: /teamwork [--skip-interview] <goal>, /teamwork status, or /teamwork cancel.'
				persisted := store.append_exchange(id, '', raw_input.content, reply, 'veasel',
					'teamwork', '', ProviderUsage{}) or {
					return json_server_error(mut ctx, 'Unable to persist teamwork usage exchange')
				}
				return ctx.json(ChatExchange{
					messages: persisted
					provider: 'veasel'
					model:    'teamwork'
				})
			}
			if goal.len > max_teamwork_prompt_bytes || goal.contains('\0') {
				return json_request_error(mut ctx, 'Teamwork prompt must contain 1 to 32768 bytes')
			}
			if policy.plan_mode {
				ctx.res.set_status(.forbidden)
				return ctx.json(APIError{
					error: 'Teamwork launch is disabled in plan mode'
				})
			}
			if decide_execution_permission_with_rules(policy, 'subagent_run', '', false) == .deny {
				ctx.res.set_status(.forbidden)
				return ctx.json(APIError{
					error: 'Teamwork launch is denied by execution policy rules'
				})
			}
			resolved := app.resolve_turn_preferences(session, raw_input) or {
				return session_preference_error_response(mut ctx, err)
			}
			input := resolved.input
			resolved_config := app.resolve_teamwork_model_config(session, input.provider,
				input.model) or {
				ctx.res.set_status(if input.provider.len > 0 || input.model.len > 0 {
					.bad_request
				} else {
					.service_unavailable
				})
				return ctx.json(APIError{
					error: if input.provider.len > 0 || input.model.len > 0 {
						err.msg()
					} else if err.msg().len > 0 {
						err.msg()
					} else {
						no_model_configured_message
					}
				})
			}
			stored_provider := if input.provider.len > 0 || session.preferred_provider.len > 0
				|| (session.harness.len > 0 && session.harness !in ['veasel', 'custom']) {
				resolved_config.provider
			} else {
				''
			}
			stored_model := if stored_provider.len > 0 { resolved_config.model } else { '' }
			effective_policy := execution_policy_mode_label(policy.mode)
			raw_req_id := (ctx.req.header.get_custom('X-Veasel-Operation-ID', exact: false) or {
				''
			}).trim_space()
			if raw_req_id.len > 0 && !validate_operation_id(raw_req_id) {
				return json_request_error(mut ctx, 'X-Veasel-Operation-ID must be a non-nil UUID')
			}
			request_id := if raw_req_id.len > 0 { raw_req_id } else { uuid.new_v4().str() }
			snapshot, created_new := store.create_teamwork_run_with_options(id, request_id, goal,
				cmd.skip_interview, effective_policy, stored_provider, stored_model, '', 0,
				'') or {
				if err.msg() == 'teamwork_request_id_conflict' {
					return json_conflict_error(mut ctx, 'Teamwork request_id was reused with different parameters')
				}
				if err.msg() == 'teamwork_active_run_conflict' {
					return json_conflict_error(mut ctx, 'Another teamwork run is already active in this session')
				}
				if err.msg() == 'session not found' {
					ctx.res.set_status(.not_found)
					return ctx.json(APIError{
						error: 'session not found'
					})
				}
				return json_server_error(mut ctx, 'Unable to create teamwork run')
			}
			if created_new {
				if cmd.skip_interview {
					app.spawn_teamwork_orchestrator(session, snapshot.run) or {
						store.finish_teamwork_run(snapshot.run.id, id, 'failed', 'Failed', '',
							err.msg()) or {}
						ctx.res.set_status(.service_unavailable)
						return ctx.json(APIError{
							error: 'Server is shutting down'
						})
					}
				} else {
					app.spawn_teamwork_interview(session, snapshot.run, 1) or {
						store.finish_teamwork_run(snapshot.run.id, id, 'failed', 'Failed', '',
							err.msg()) or {}
						ctx.res.set_status(.service_unavailable)
						return ctx.json(APIError{
							error: 'Server is shutting down'
						})
					}
				}
			}
			reply := 'Started teamwork run ${snapshot.run.id} (status: ${snapshot.run.status}, phase: ${snapshot.run.phase_label}). Goal: ${truncate_utf8_bytes(snapshot.run.goal, 240)}'
			persisted := store.append_exchange(id, '', raw_input.content, reply, 'veasel',
				'teamwork', '', ProviderUsage{}) or {
				return json_server_error(mut ctx, 'Unable to persist teamwork launch exchange')
			}
			return ctx.json(ChatExchange{
				messages: persisted
				provider: 'veasel'
				model:    'teamwork'
			})
		}
	}
}
