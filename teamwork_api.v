module main

import json2
import uuid
import veb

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
	effective_policy := if raw_policy.len == 0 { 'ask' } else { raw_policy }
	policy := execution_policy_turn_from_input(effective_policy, false, false)
	if err_msg := app.execution_policy_forbidden_reason(policy) {
		ctx.res.set_status(.forbidden)
		return ctx.json(APIError{
			error: err_msg
		})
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
	mut store := app.store
	snapshot, created_new := store.create_teamwork_run(id, request_id, prompt, input.skip_interview,
		effective_policy, stored_provider, stored_model) or {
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
