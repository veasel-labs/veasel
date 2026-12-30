module main

import os
import time
import json2

// Installed-CLI session runner (Codex), wiring slice for #691: spawns
// `codex app-server` and speaks its JSON-RPC protocol, reducing frames
// with parse_codex_cli_line (copied-reference protocol: tests/
// focus_reference/codex.ts, measured codex-cli 0.167.2; host has 0.169.0).
// Approvals are NEVER auto-approved: each server approval request is
// decided by the caller's decider, denied by default (fail closed), and
// never widened beyond the decisions the server itself offered. Codex
// token-usage notifications are not published as per-turn usage.

pub struct CodexCliTurnResult {
pub:
	events             []CodexCliEvent
	text               string
	outcome            string // completed|failed|interrupted
	thread_id          string
	model              string
	usage_reported     bool // always false: Codex publishes no per-turn usage
	approvals_denied   int
	approvals_approved int
}

// codex_deny_decision picks the fail-closed denial the server offered:
// 'decline' normally, 'cancel' when decline is not offered.
pub fn codex_deny_decision(available []string) string {
	if available.len == 0 || 'decline' in available {
		return 'decline'
	}
	if 'cancel' in available {
		return 'cancel'
	}
	return 'decline'
}

fn codex_available_decisions(params map[string]json2.Any) []string {
	mut decisions := []string{}
	if raw := params['availableDecisions'] {
		if raw is []json2.Any {
			for entry in raw {
				if entry is string {
					decisions << entry
				}
			}
		}
	}
	return decisions
}

fn codex_frame_id_json(frame map[string]json2.Any) string {
	if raw := frame['id'] {
		return json2.encode(raw)
	}
	return 'null'
}

fn codex_rpc_request(id int, method string, params string) string {
	return '{"id":${id},"method":"${method}","params":${params}}'
}

fn codex_file_review_turn_prefix(thread_id string, turn_id string) string {
	return '${thread_id.len}:${thread_id}${turn_id.len}:${turn_id}'
}

fn codex_file_review_key(thread_id string, turn_id string, item_id string) string {
	return '${codex_file_review_turn_prefix(thread_id, turn_id)}${item_id.len}:${item_id}'
}

fn codex_file_review_clear_turn(mut patch_reviews map[string]string, thread_id string, turn_id string) {
	prefix := codex_file_review_turn_prefix(thread_id, turn_id)
	for key in patch_reviews.keys() {
		if key.starts_with(prefix) {
			patch_reviews.delete(key)
		}
	}
}

// run_codex_cli_turn runs one user turn to its turn/completed frame.
// Returns an error only for spawn/timeout/transport failures;
// provider-reported turn failure is outcome='failed'.
pub fn run_codex_cli_turn(command string, cwd string, permission_mode string,
	model string, resume_thread_id string, user_text string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn) !CodexCliTurnResult {
	return run_codex_cli_turn_cancellable(command, cwd, permission_mode, model, resume_thread_id,
		user_text, timeout_ms, on_text_delta, decide, unsafe { nil })
}

// run_codex_cli_turn_cancellable is run_codex_cli_turn that also stops (and
// kills the CLI's process group) as soon as cancel reports a reason.
pub fn run_codex_cli_turn_cancellable(command string, cwd string, permission_mode string,
	model string, resume_thread_id string, user_text string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn, cancel CliCancelFn) !CodexCliTurnResult {
	return run_codex_cli_turn_cancellable_observed(command, cwd, permission_mode, model,
		resume_thread_id, user_text, timeout_ms, on_text_delta, decide, cancel, unsafe { nil })
}

// run_codex_cli_turn_cancellable_observed also reduces the effect-bearing
// Codex app-server item lifecycle into redacted durable turn facts. Raw
// command arguments and output never enter those facts or outcome receipts;
// v2 file patch contents are retained only as bounded approval-review JSON.
pub fn run_codex_cli_turn_cancellable_observed(command string, cwd string, permission_mode string,
	model string, resume_thread_id string, user_text string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn, cancel CliCancelFn,
	facts &TurnFacts) !CodexCliTurnResult {
	return run_codex_cli_turn_cancellable_observed_with_env(command, cwd, permission_mode, model,
		resume_thread_id, user_text, timeout_ms, on_text_delta, decide, cancel, facts,
		map[string]string{})
}

pub fn run_codex_cli_turn_cancellable_observed_with_env(command string, cwd string, permission_mode string,
	model string, resume_thread_id string, user_text string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn, cancel CliCancelFn,
	facts &TurnFacts, extra_env map[string]string) !CodexCliTurnResult {
	return run_codex_cli_turn_cancellable_observed_with_env_and_flags(command, cwd,
		permission_mode, model, resume_thread_id, user_text, timeout_ms, on_text_delta,
		decide, cancel, facts, extra_env, []string{})
}

pub fn run_codex_cli_turn_cancellable_observed_with_env_and_flags(command string, cwd string,
	permission_mode string, model string, resume_thread_id string, user_text string,
	timeout_ms int, on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn,
	cancel CliCancelFn, facts &TurnFacts, extra_env map[string]string,
	cli_flags []string) !CodexCliTurnResult {
	return run_codex_cli_turn_cancellable_observed_with_env_and_flags_and_hooks(command,
		cwd, permission_mode, model, resume_thread_id, user_text, timeout_ms, on_text_delta,
		decide, cancel, facts, extra_env, cli_flags, CliTurnHooks{})
}

// codex_cli_spawn_args builds argv (without the binary name) for `codex app-server`,
// prepending `-c model_reasoning_effort=<val>` before `app-server` when effort is set
// and not already overridden by user cli_flags.
pub fn codex_cli_spawn_args(reasoning_effort string, cli_flags []string) []string {
	mut args := []string{}
	if !cli_flags_specify_effort(cli_flags) {
		effort_val := codex_cli_effort_value(reasoning_effort)
		if effort_val.len > 0 {
			args << '-c'
			args << 'model_reasoning_effort=${effort_val}'
		}
	}
	args << 'app-server'
	if cli_flags.len > 0 {
		args << cli_flags
	}
	return args
}

fn run_codex_cli_turn_cancellable_observed_with_env_and_flags_and_hooks(command string, cwd string,
	permission_mode string, model string, resume_thread_id string, user_text string,
	timeout_ms int, on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn,
	cancel CliCancelFn, facts &TurnFacts, extra_env map[string]string,
	cli_flags []string, hooks CliTurnHooks) !CodexCliTurnResult {
	mut observed := unsafe { facts }
	mut process := os.new_process(command)
	args := codex_cli_spawn_args(hooks.reasoning_effort, cli_flags)
	process.set_args(args)
	apply_worker_cli_env(mut process, extra_env)
	if cwd.len > 0 {
		process.set_work_folder(cwd)
	}
	process.set_redirect_stdio()
	process.use_pgroup = true
	process.run()
	if process.status != .running {
		process.close()
		return error('unable to start installed CLI: ${command}')
	}
	defer {
		cli_terminate_process(mut process)
	}
	policy := codex_policy(permission_mode)
	idle_timeout_ms := configured_cli_turn_timeout_ms(timeout_ms)
	mut last_activity := time.now()
	// capabilities must stay null: sending {"experimentalApi": false} (or
	// true) makes codex-cli 0.170 withhold the thread's filesystem tools,
	// so the model truthfully reports none are available (veasel#786,
	// reproduced against the real binary; the TS reference sends null).
	process.stdin_write(codex_rpc_request(1, 'initialize',
		'{"clientInfo":{"name":"veasel","title":"Veasel","version":"1"},"capabilities":null}') +
		'\n')

	mut events := []CodexCliEvent{}
	mut text := ''
	mut fallback_text := ''
	mut thread_id := ''
	mut turn_id := ''
	mut resolved_model := model
	mut approvals_denied := 0
	mut approvals_approved := 0
	mut patch_reviews := map[string]string{}
	mut phase := 0 // 0=initialize, 1=thread/start, 2=turn/start, 3=streaming
	mut buffer := ''
	for {
		if reason := cli_cancel_reason(cancel) {
			return error(reason)
		}
		if deadline := hooks.hard_deadline {
			if time.now() > deadline {
				return error('deadline_exceeded')
			}
		}
		if time.since(last_activity).milliseconds() > idle_timeout_ms {
			return error('installed CLI turn timed out after ${idle_timeout_ms}ms of inactivity')
		}
		if discard_cli_stderr(mut process) > 0 {
			last_activity = time.now()
			emit_cli_activity(hooks)
		}
		chunk := process.stdout_read()
		if chunk.len > 0 {
			last_activity = time.now()
			emit_cli_activity(hooks)
			buffer += chunk
		}
		if buffer.contains('\n') {
			for {
				newline := buffer.index('\n') or { break }
				line := buffer[..newline]
				buffer = buffer[newline + 1..]
				trimmed := line.trim_space()
				if trimmed.len == 0 {
					continue
				}
				frame := json2.decode[map[string]json2.Any](trimmed) or { continue }
				method := codex_cli_string(frame, 'method')
				params := codex_cli_map(frame, 'params')
				// Advance only on the response that belongs to the outstanding
				// request. Unrelated frames cannot move the handshake forward.
				if method.len == 0 {
					response_id := frame['id'] or { continue }
					if phase == 3 || json2.encode(response_id) != (phase + 1).str() {
						continue
					}
					result := codex_cli_map(frame, 'result')
					if 'error' in frame {
						err_obj := codex_cli_map(frame, 'error')
						message := codex_cli_string(err_obj, 'message')
						if phase == 1 && resume_thread_id.len > 0 {
							return error('CLI resume failed: ${message}')
						}
						return error('installed CLI request failed: ${message}')
					}
					if phase == 0 {
						process.stdin_write('{"method":"initialized"}\n')
						model_json := if model.len > 0 { json2.encode(model) } else { 'null' }
						common := '"cwd":${json2.encode(cwd)},"approvalPolicy":"${policy.approval_policy}","approvalsReviewer":"user","sandbox":"${policy.sandbox}","model":${model_json}'
						if resume_thread_id.len > 0 {
							process.stdin_write(codex_rpc_request(2, 'thread/resume',
								'{"threadId":${json2.encode(resume_thread_id)},"excludeTurns":true,${common}}') +
								'\n')
						} else {
							process.stdin_write(codex_rpc_request(2, 'thread/start',
								'{${common}}') + '\n')
						}
						phase = 1
					} else if phase == 1 {
						thread_obj := codex_cli_map(result, 'thread')
						thread_id = codex_cli_string(thread_obj, 'id')
						if thread_id.len == 0 {
							return error('installed CLI did not return a thread')
						}
						reported_model := codex_cli_string(result, 'model')
						if reported_model.len > 0 {
							resolved_model = reported_model
						}
						turn_params := '{"threadId":${json2.encode(thread_id)},"input":[{"type":"text","text":${json2.encode(user_text)},"text_elements":[]}]}'
						process.stdin_write(codex_rpc_request(3, 'turn/start',
							turn_params) + '\n')
						phase = 2
					} else if phase == 2 {
						turn_obj := codex_cli_map(result, 'turn')
						turn_id = codex_cli_string(turn_obj, 'id')
						phase = 3
					}
					continue
				}
				// Server approval/input requests for OTHER threads or a
				// stale turn are never answered and never counted.
				frame_thread := codex_cli_string(params, 'threadId')
				frame_turn := codex_cli_string(params, 'turnId')
				in_scope := (frame_thread.len == 0 || frame_thread == thread_id)
					&& (frame_turn.len == 0 || turn_id.len == 0 || frame_turn == turn_id)
				event := parse_codex_cli_line(trimmed, thread_id)
				// Patch updates are represented only by the bounded active snapshot
				// below; do not grow the returned event list for every update.
				if event.kind != 'patch_updated' {
					events << event
				}
				if method == 'item/fileChange/patchUpdated' && phase == 3 {
					if frame_thread == thread_id && frame_thread.len > 0
						&& frame_turn == turn_id && frame_turn.len > 0 {
						raw_item_id := codex_cli_string(params, 'itemId')
						if event.review_json.len > 0 && raw_item_id.len > 0 {
							key := codex_file_review_key(frame_thread, frame_turn, raw_item_id)
							if key in patch_reviews || patch_reviews.len < 128 {
								patch_reviews[key] = event.review_json
							}
						} else if raw_item_id.len > 0 {
							// An invalid or oversized replacement invalidates an earlier
							// snapshot for the same operation; never review stale content.
							key := codex_file_review_key(frame_thread, frame_turn, raw_item_id)
							patch_reviews.delete(key)
						} else {
							// Without an item id the malformed update cannot be associated
							// with one snapshot; invalidate this turn's whole cache.
							codex_file_review_clear_turn(mut patch_reviews, thread_id, turn_id)
						}
					} else if (frame_thread.len == 0 || frame_thread == thread_id)
						&& (frame_turn.len == 0 || frame_turn == turn_id) {
						// Missing identity can describe a malformed replacement for any
						// active item. Do not leave an earlier snapshot approvable.
						codex_file_review_clear_turn(mut patch_reviews, thread_id, turn_id)
					}
				}
				if in_scope && phase == 3
					&& (event.turn_id.len == 0 || turn_id.len == 0 || event.turn_id == turn_id) {
					match event.kind {
						'tool_started' {
							if observed != unsafe { nil } {
								// Deliberately omit raw provider fields. The durable
								// summary contains only the effect category.
								observed.note_tool_use(event.item_id, event.tool_name, '{}')
							}
							emit_cli_tool_event(hooks, CliToolEvent{
								kind:      'started'
								call_id:   event.item_id
								tool_name: event.tool_name
								title:     event.tool_name
							})
						}
						'tool_completed' {
							if observed != unsafe { nil } {
								observed.note_cli_tool_result(event.item_id, event.tool_name,
									!event.succeeded, event.effect_free)
							}
							emit_cli_tool_event(hooks, CliToolEvent{
								kind:      'finished'
								call_id:   event.item_id
								tool_name: event.tool_name
								ok:        event.succeeded
							})
						}
						'untracked_tool' {
							if observed != unsafe { nil } {
								observed.note_untracked_effect(event.item_id)
							}
						}
						else {}
					}
				}
				if method in ['item/commandExecution/requestApproval', 'item/fileChange/requestApproval',
					'execCommandApproval', 'applyPatchApproval'] {
					if in_scope && phase == 3 {
						request_id := 'codex-${codex_frame_id_json(frame).trim('"')}'
						approval_category := if method.contains('fileChange') || method == 'applyPatchApproval' {
							'Edit'
						} else {
							'Bash'
						}
						tool_name := approval_category
						is_v2_file_change := method == 'item/fileChange/requestApproval'
						mut input_json := json2.encode(params)
						if is_v2_file_change {
							item_id := codex_cli_string(params, 'itemId')
							key := codex_file_review_key(frame_thread, frame_turn, item_id)
							patch_review := patch_reviews[key] or { '' }
							input_json = if frame_thread == thread_id && frame_thread.len > 0
								&& frame_turn == turn_id && frame_turn.len > 0 && item_id.len > 0 {
								codex_file_approval_review(params, patch_review)
							} else {
								''
							}
							patch_reviews.delete(key)
							if input_json.len == 0 {
								// Approval params do not contain the patch itself. Without a
								// complete, exactly correlated patchUpdated snapshot, refuse.
								process.stdin_write('{"id":${codex_frame_id_json(frame)},"result":{"decision":"${codex_deny_decision(codex_available_decisions(params))}"}}' +
									'\n')
								if observed != unsafe { nil } {
									observed.note_approval('Edit', 'denied')
								}
								approvals_denied++
								continue
							}
						}
						last_activity = time.now()
						emit_cli_activity(hooks)
						allowed := decide(request_id, tool_name, input_json)
						last_activity = time.now()
						emit_cli_activity(hooks)
						if allowed {
							available := codex_available_decisions(params)
							accept_decision := if method == 'execCommandApproval' {
								if available.len == 0 || 'approved' in available {
									'approved'
								} else if 'accept' in available {
									'accept'
								} else {
									''
								}
							} else if available.len == 0 || 'accept' in available {
								'accept'
							} else if 'approved' in available {
								'approved'
							} else {
								''
							}
							if accept_decision.len > 0 {
								process.stdin_write('{"id":${codex_frame_id_json(frame)},"result":{"decision":"${accept_decision}"}}' +
									'\n')
								if observed != unsafe { nil } {
									// Approval can race or replace item/started. Preserve a
									// redacted pending item when no start was received.
									observed.note_cli_approval(event.item_id, approval_category)
								}
								approvals_approved += 1
							} else {
								process.stdin_write('{"id":${codex_frame_id_json(frame)},"result":{"decision":"${codex_deny_decision(available)}"}}' +
									'\n')
								approvals_denied += 1
							}
						} else {
							available := codex_available_decisions(params)
							deny_decision := if method == 'execCommandApproval'
								&& 'denied' in available {
								'denied'
							} else {
								codex_deny_decision(available)
							}
							process.stdin_write('{"id":${codex_frame_id_json(frame)},"result":{"decision":"${deny_decision}"}}' +
								'\n')
							approvals_denied += 1
						}
					}
					continue
				}
				if method == 'item/tool/requestUserInput' {
					if in_scope && phase == 3 {
						// Fail closed: never invent user answers.
						process.stdin_write('{"id":${codex_frame_id_json(frame)},"error":{"code":-32000,"message":"Veasel does not answer interactive questions in this runner"}}' +
							'\n')
						approvals_denied += 1
					}
					continue
				}
				match event.kind {
					'text_delta' {
						text += event.text
						on_text_delta(event.text) or {}
					}
					'assistant_text' {
						fallback_text = event.text
					}
					'turn_completed' {
						if frame_thread == thread_id && (turn_id.len == 0
							|| event.turn_id.len == 0 || event.turn_id == turn_id) {
							if observed != unsafe { nil } {
								facts_snapshot := observed.snapshot()
								observed.set_effects_observed(facts_snapshot.unresolved_effects == 0)
							}
							return CodexCliTurnResult{
								events:             events
								text:               if text.len > 0 {
									text
								} else {
									fallback_text
								}
								outcome:            event.outcome
								thread_id:          thread_id
								model:              resolved_model
								usage_reported:     false
								approvals_denied:   approvals_denied
								approvals_approved: approvals_approved
							}
						}
					}
					else {}
				}
			}
			continue
		}
		if !process.is_alive() {
			// The exit can occur between the readiness check and waitpid.
			// Read any frames already in the pipe before treating it as EOF.
			tail := process.stdout_read()
			if tail.len > 0 {
				buffer += tail
				continue
			}
			return error('installed CLI exited before a turn/completed frame (exit ${process.code}, handshake phase ${phase})')
		}
		time.sleep(5 * time.millisecond)
	}
	return error('installed CLI turn ended without a turn/completed frame')
}
