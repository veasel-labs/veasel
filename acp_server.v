module main

import context as vcontext
import json2
import os
import time
import uuid

const acp_server_help = 'Usage: veasel acp [options]

Start Veasel as a stdio JSON-RPC 2.0 Agent Client Protocol (ACP v2) server.

Options:
  -w, --workspace <dir>   Default workspace directory for new ACP sessions
      --db <path>         Use an alternate SQLite store path
  -h, --help              Show this help

Supported ACP v2 methods:
  initialize, initialized, session/new, session/load, session/list,
  session/set_config_option, session/prompt, session/cancel, shutdown, exit'

pub struct AcpServerOptions {
pub mut:
	workspace string
	db_path   string
}

pub struct AcpServer {
pub mut:
	store              &Store
	app                &App = unsafe { nil }
	default_cwd        string
	initialized        bool
	negotiated_version int = acp_protocol_version_v2
	session_modes      map[string]string
	session_models     map[string]string
	cancelled_sessions map[string]bool
	should_exit        bool
}

fn new_acp_server(store &Store, default_cwd string) AcpServer {
	return AcpServer{
		store:              store
		default_cwd:        default_cwd
		session_modes:      map[string]string{}
		session_models:     map[string]string{}
		cancelled_sessions: map[string]bool{}
	}
}

fn parse_acp_server_args(args []string, cwd string, default_db string) !AcpServerOptions {
	mut options := AcpServerOptions{
		workspace: cwd
		db_path:   default_db
	}
	mut index := 0
	for index < args.len {
		arg := args[index]
		match arg {
			'--workspace', '-w' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--workspace expects a directory path')
				}
				options.workspace = args[index]
			}
			'--db' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--db expects a SQLite file path')
				}
				options.db_path = args[index]
			}
			'--help', '-h' {
				return error('help')
			}
			else {
				return error('unknown acp option: ${arg}')
			}
		}
		index++
	}
	return options
}

fn acp_jsonrpc_result(id_raw json2.Any, result map[string]json2.Any) string {
	return json2.encode({
		'jsonrpc': json2.Any('2.0')
		'id':      id_raw
		'result':  json2.Any(result)
	})
}

fn acp_jsonrpc_error(id_raw json2.Any, code int, message string) string {
	return json2.encode({
		'jsonrpc': json2.Any('2.0')
		'id':      id_raw
		'error':   json2.Any({
			'code':    json2.Any(code)
			'message': json2.Any(message)
		})
	})
}

fn acp_session_update_notification(session_id string, update map[string]json2.Any) string {
	return json2.encode({
		'jsonrpc': json2.Any('2.0')
		'method':  json2.Any('session/update')
		'params':  json2.Any({
			'sessionId': json2.Any(session_id)
			'update':    json2.Any(update)
		})
	})
}

fn acp_text_chunk_notification(session_id string, text string) string {
	return acp_session_update_notification(session_id, {
		'sessionUpdate': json2.Any('agent_message_chunk')
		'content':       json2.Any({
			'type': json2.Any('text')
			'text': json2.Any(text)
		})
	})
}

fn acp_available_commands_notification(session_id string) string {
	cmds := [
		json2.Any({
			'name':        json2.Any('/teamwork')
			'description': json2.Any('Launch or inspect multi-agent /teamwork orchestration')
		}),
		json2.Any({
			'name':        json2.Any('/subagents')
			'description': json2.Any('Inspect active and completed subagent runs for this session')
		}),
		json2.Any({
			'name':        json2.Any('/review')
			'description': json2.Any('Run deterministic git diff review on the session workspace')
		}),
		json2.Any({
			'name':        json2.Any('/handoff')
			'description': json2.Any('Hand off current session state into a fresh linked child session')
		}),
	]
	return acp_session_update_notification(session_id, {
		'sessionUpdate':     json2.Any('available_commands_update')
		'availableCommands': json2.Any(cmds)
	})
}

fn acp_server_config_options(mode string, model string) []json2.Any {
	return [
		json2.Any({
			'id':           json2.Any('mode')
			'name':         json2.Any('Execution Policy')
			'currentValue': json2.Any(mode)
			'options':      json2.Any([
				json2.Any({
					'value': json2.Any('ask')
					'name':  json2.Any('Ask (read-only / interactive approval)')
				}),
				json2.Any({
					'value': json2.Any('auto-edit')
					'name':  json2.Any('Auto-edit (workspace edits)')
				}),
				json2.Any({
					'value': json2.Any('sandbox-auto')
					'name':  json2.Any('Sandbox-auto (isolated sandbox)')
				}),
			])
		}),
		json2.Any({
			'id':           json2.Any('model')
			'name':         json2.Any('Model')
			'currentValue': json2.Any(model)
		}),
	]
}

fn acp_extract_prompt_text(params map[string]json2.Any) string {
	if raw_prompt := params['prompt'] {
		if raw_prompt is string {
			return raw_prompt
		}
		if raw_prompt is []json2.Any {
			mut parts := []string{}
			for block in raw_prompt {
				if block is map[string]json2.Any {
					text := opencode_cli_string(block, 'text')
					if text.len > 0 {
						parts << text
					}
				}
			}
			return parts.join('\n')
		}
	}
	return opencode_cli_string(params, 'text')
}

pub fn (mut s AcpServer) handle_frame(line string) []string {
	trimmed := line.trim_space()
	if trimmed.len == 0 {
		return []string{}
	}
	frame := json2.decode[map[string]json2.Any](trimmed) or {
		return [acp_jsonrpc_error(json2.null, -32700, 'Parse error')]
	}
	method := opencode_cli_string(frame, 'method')
	if method.len == 0 {
		return []string{}
	}
	has_id := 'id' in frame
	id_raw := frame['id'] or { json2.null }
	params := opencode_cli_map(frame, 'params')

	match method {
		'initialize' {
			mut requested := acp_protocol_version_v2
			if pv := params['protocolVersion'] {
				match pv {
					int, i64 {
						if int(pv) == 1 {
							requested = 1
						}
					}
					f64 {
						if int(pv) == 1 {
							requested = 1
						}
					}
					string {
						if pv == '1' {
							requested = 1
						}
					}
					else {}
				}
			}
			s.negotiated_version = requested
			return [
				acp_jsonrpc_result(id_raw, {
					'protocolVersion':   json2.Any(s.negotiated_version)
					'agentInfo':         json2.Any({
						'name':    json2.Any('veasel')
						'title':   json2.Any('Veasel Code')
						'version': json2.Any(product_version)
					})
					'agentCapabilities': json2.Any({
						'loadSession':        json2.Any(true)
						'sessionList':        json2.Any(true)
						'promptCapabilities': json2.Any({
							'embeddedContext': json2.Any(true)
						})
						'mcpCapabilities':    json2.Any({
							'http':  json2.Any(true)
							'stdio': json2.Any(true)
						})
						'subagents':          json2.Any(true)
						'teamwork':           json2.Any(true)
					})
				}),
			]
		}
		'initialized', 'notifications/initialized' {
			s.initialized = true
			return []string{}
		}
		'shutdown' {
			return [acp_jsonrpc_result(id_raw, map[string]json2.Any{})]
		}
		'exit' {
			s.should_exit = true
			return []string{}
		}
		'session/new' {
			raw_cwd := opencode_cli_string(params, 'cwd').trim_space()
			cwd_input := if raw_cwd.len > 0 { raw_cwd } else { s.default_cwd }
			cwd := canonical_workspace_root(cwd_input) or {
				return [acp_jsonrpc_error(id_raw, -32602, 'invalid cwd: ${err.msg()}')]
			}
			raw_title := opencode_cli_string(params, 'title').trim_space()
			title := if raw_title.len > 0 { raw_title } else { 'Veasel ACP Session' }
			session := s.store.create_session(SessionInput{
				title:     title
				directory: cwd
			}) or {
				return [acp_jsonrpc_error(id_raw, -32603, 'unable to create session: ${err.msg()}')]
			}
			s.session_modes[session.id] = 'ask'
			return [
				acp_jsonrpc_result(id_raw, {
					'sessionId':     json2.Any(session.id)
					'configOptions': json2.Any(acp_server_config_options('ask', ''))
				}),
				acp_available_commands_notification(session.id),
			]
		}
		'session/load' {
			session_id := opencode_cli_string(params, 'sessionId').trim_space()
			if session_id.len == 0 {
				return [acp_jsonrpc_error(id_raw, -32602, 'sessionId is required')]
			}
			session := s.store.get_session(session_id) or {
				return [acp_jsonrpc_error(id_raw, -32002, 'session not found')]
			}
			mode := s.session_modes[session.id] or { 'ask' }
			model := s.session_models[session.id] or { '' }
			history := s.store.messages_for_session(session.id, 32) or { []ChatTurn{} }
			mut frames := [
				acp_jsonrpc_result(id_raw, {
					'sessionId':     json2.Any(session.id)
					'cwd':           json2.Any(session.directory)
					'configOptions': json2.Any(acp_server_config_options(mode, model))
				}),
				acp_available_commands_notification(session.id),
			]
			for turn in history {
				if turn.role == 'assistant' && turn.content.len > 0 {
					frames << acp_text_chunk_notification(session.id, turn.content)
				}
			}
			return frames
		}
		'session/list' {
			sessions := s.store.list_sessions() or {
				return [acp_jsonrpc_error(id_raw, -32603, 'unable to list sessions')]
			}
			mut items := []json2.Any{cap: sessions.len}
			for sess in sessions {
				items << json2.Any({
					'sessionId': json2.Any(sess.id)
					'title':     json2.Any(sess.title)
					'cwd':       json2.Any(sess.directory)
					'createdAt': json2.Any(sess.created_at)
				})
			}
			return [
				acp_jsonrpc_result(id_raw, {
					'sessions': json2.Any(items)
				}),
			]
		}
		'session/set_config_option' {
			session_id := opencode_cli_string(params, 'sessionId').trim_space()
			config_id := opencode_cli_string(params, 'configId').trim_space()
			value := opencode_cli_string(params, 'value').trim_space()
			_ := s.store.get_session(session_id) or {
				return [acp_jsonrpc_error(id_raw, -32002, 'session not found')]
			}
			if config_id == 'mode' {
				if value !in ['ask', 'auto-edit', 'sandbox-auto'] {
					return [acp_jsonrpc_error(id_raw, -32602, 'unsupported mode "${value}"')]
				}
				s.session_modes[session_id] = value
			} else if config_id == 'model' {
				s.session_models[session_id] = value
			} else {
				return [acp_jsonrpc_error(id_raw, -32602, 'unknown configId "${config_id}"')]
			}
			mode := s.session_modes[session_id] or { 'ask' }
			model := s.session_models[session_id] or { '' }
			return [
				acp_jsonrpc_result(id_raw, {
					'configOptions': json2.Any(acp_server_config_options(mode, model))
				}),
			]
		}
		'session/cancel' {
			session_id := opencode_cli_string(params, 'sessionId').trim_space()
			if session_id.len > 0 {
				s.cancelled_sessions[session_id] = true
				has_active, snap := s.store.get_active_teamwork_snapshot(session_id) or {
					false, TeamworkRunSnapshot{}
				}
				if has_active {
					_, _, _ := s.store.request_teamwork_cancellation(session_id, snap.run.id) or {
						snap, false, []string{}
					}
				}
			}
			if has_id {
				return [
					acp_jsonrpc_result(id_raw, {
						'cancelled': json2.Any(true)
					}),
				]
			}
			return []string{}
		}
		'session/prompt' {
			return s.handle_session_prompt(id_raw, params)
		}
		else {
			if has_id {
				return [acp_jsonrpc_error(id_raw, -32601, 'Method not found: ${method}')]
			}
			return []string{}
		}
	}
}

fn (mut s AcpServer) handle_session_prompt(id_raw json2.Any, params map[string]json2.Any) []string {
	session_id := opencode_cli_string(params, 'sessionId').trim_space()
	if session_id.len == 0 {
		return [acp_jsonrpc_error(id_raw, -32602, 'sessionId is required')]
	}
	session := s.store.get_session(session_id) or {
		return [acp_jsonrpc_error(id_raw, -32002, 'session not found')]
	}
	s.cancelled_sessions[session_id] = false
	prompt_text := acp_extract_prompt_text(params).trim_space()
	if prompt_text.len == 0 {
		return [acp_jsonrpc_error(id_raw, -32602, 'prompt must not be empty')]
	}

	// Bridge /teamwork slash commands cleanly into ACP v2 agent_plan + subagent_update.
	if cmd := parse_teamwork_slash_command(prompt_text) {
		return s.handle_teamwork_acp_prompt(id_raw, session, cmd)
	}
	// Bridge /subagents inspection cleanly into ACP v2 subagent_update.
	if prompt_text == '/subagents' || prompt_text.starts_with('/subagents ') {
		return s.handle_subagents_acp_prompt(id_raw, session)
	}
	// Bridge /review deterministic diff inspection into ACP v2 tool_call updates.
	if prompt_text == '/review' || prompt_text.starts_with('/review ') {
		return s.handle_review_acp_prompt(id_raw, session)
	}
	// Bridge /handoff into a fresh linked child session seeded with structured state.
	if handoff_cmd := parse_handoff_slash_command(prompt_text) {
		return s.handle_handoff_acp_prompt(id_raw, session, handoff_cmd)
	}

	if s.cancelled_sessions[session_id] {
		return [
			acp_jsonrpc_result(id_raw, {
				'stopReason': json2.Any('cancelled')
			}),
		]
	}

	if !isnil(s.app) {
		if _ := s.app.configured_model() {
			mode := s.session_modes[session_id] or { 'ask' }
			mut bg := vcontext.background()
			mut turn_ctx, cancel := vcontext.with_timeout(mut bg, 5 * time.minute)
			defer {
				cancel()
			}
			op_id := uuid.new_v4().str()
			s.store.create_session_operation(session_id, op_id) or {}
			exchange := s.app.run_session_message(mut turn_ctx, session_id, session, ChatMessageInput{
				content:          prompt_text
				execution_policy: mode
				non_interactive:  true
			}, op_id, time.now().add(5 * time.minute)) or {
				return [
					acp_text_chunk_notification(session_id, 'Turn failed: ${err.msg()}'),
					acp_jsonrpc_result(id_raw, {
						'stopReason': json2.Any('end_turn')
					}),
				]
			}
			reply := if exchange.messages.len > 0 {
				exchange.messages.last().content
			} else {
				''
			}
			mut out := []string{}
			if reply.len > 0 {
				out << acp_text_chunk_notification(session_id, reply)
			}
			mut res := {
				'stopReason': json2.Any('end_turn')
			}
			if exchange.usage_reported {
				res['usage'] = json2.Any({
					'inputTokens':  json2.Any(exchange.input_tokens)
					'outputTokens': json2.Any(exchange.output_tokens)
				})
			}
			out << acp_jsonrpc_result(id_raw, res)
			return out
		}
	}

	// No live model configured: fail truthfully without inventing model output.
	return [
		acp_text_chunk_notification(session_id,
			'Veasel ACP v2 server is ready (session ${session_id}). Configure a model provider (`veasel config model set ...`) or run `/teamwork`, `/subagents`, or `/review`.'),
		acp_jsonrpc_result(id_raw, {
			'stopReason': json2.Any('end_turn')
		}),
	]
}

fn (mut s AcpServer) handle_teamwork_acp_prompt(id_raw json2.Any, session Session,
	cmd TeamworkSlashCommand) []string {
	mut out := []string{}
	match cmd.kind {
		'status' {
			has_active, snap := s.store.get_active_teamwork_snapshot(session.id) or {
				false, TeamworkRunSnapshot{}
			}
			if !has_active {
				out << acp_text_chunk_notification(session.id, 'No active /teamwork run in this session.')
				out << acp_jsonrpc_result(id_raw, {
					'stopReason': json2.Any('end_turn')
				})
				return out
			}
			out << acp_teamwork_plan_notification(session.id, snap)
			for member in snap.members {
				out << acp_teamwork_member_notification(session.id, member)
			}
			out << acp_text_chunk_notification(session.id,
				'Teamwork ${snap.run.id}: status=${snap.run.status}, phase=${snap.run.phase_label}, members=${snap.members.len}, tasks=${snap.tasks.len}')
			out << acp_jsonrpc_result(id_raw, {
				'stopReason': json2.Any('end_turn')
				'teamworkId': json2.Any(snap.run.id)
			})
			return out
		}
		'cancel' {
			has_active, snap := s.store.get_active_teamwork_snapshot(session.id) or {
				false, TeamworkRunSnapshot{}
			}
			if !has_active {
				out << acp_text_chunk_notification(session.id, 'No active /teamwork run to cancel.')
				out << acp_jsonrpc_result(id_raw, {
					'stopReason': json2.Any('end_turn')
				})
				return out
			}
			cancelled_snap, _, _ := s.store.request_teamwork_cancellation(session.id, snap.run.id) or {
				return [acp_jsonrpc_error(id_raw, -32603, err.msg())]
			}
			out << acp_teamwork_plan_notification(session.id, cancelled_snap)
			out << acp_text_chunk_notification(session.id, 'Cancelled /teamwork run ${snap.run.id}.')
			out << acp_jsonrpc_result(id_raw, {
				'stopReason': json2.Any('cancelled')
				'teamworkId': json2.Any(snap.run.id)
			})
			return out
		}
		else {
			goal := if cmd.prompt.len > 0 { cmd.prompt } else { 'Coordinate workspace task' }
			mode := s.session_modes[session.id] or { 'ask' }
			req_id := uuid.new_v4().str()
			snap, _ := s.store.create_teamwork_run(session.id, req_id, goal, cmd.skip_interview,
				mode, '', '') or {
				return [acp_jsonrpc_error(id_raw, -32603, 'unable to create teamwork run: ${err.msg()}')]
			}
			if !isnil(s.app) {
				if _ := s.app.configured_model() {
					if cmd.skip_interview {
						s.app.spawn_teamwork_orchestrator(session, snap.run) or {}
					} else {
						s.app.spawn_teamwork_interview(session, snap.run, 1) or {}
					}
				}
			}
			out << acp_teamwork_plan_notification(session.id, snap)
			if snap.members.len == 0 {
				out << acp_session_update_notification(session.id, {
					'sessionUpdate': json2.Any('subagent_update')
					'subagentId':    json2.Any(snap.run.id)
					'role':          json2.Any('coordinator')
					'status':        json2.Any(snap.run.status)
					'summary':       json2.Any('${snap.run.phase_label}: ${snap.run.goal}')
				})
			} else {
				for member in snap.members {
					out << acp_teamwork_member_notification(session.id, member)
				}
			}
			out << acp_text_chunk_notification(session.id,
				'Started /teamwork run ${snap.run.id} (${snap.run.status}): ${snap.run.goal}')
			out << acp_jsonrpc_result(id_raw, {
				'stopReason': json2.Any('end_turn')
				'teamworkId': json2.Any(snap.run.id)
			})
			return out
		}
	}
}

fn (mut s AcpServer) handle_handoff_acp_prompt(id_raw json2.Any, session Session,
	cmd HandoffSlashCommand) []string {
	handoff := s.store.create_handoff_session(session.id, SessionHandoffCreateInput{
		note: cmd.note
	}) or {
		return [acp_jsonrpc_error(id_raw, -32603, 'unable to create handoff session: ${err.msg()}')]
	}
	return [
		acp_text_chunk_notification(session.id,
			'Created handoff session ${handoff.target_session.id} (${handoff.target_session.title}) with ${handoff.touched_files.len} touched file(s) and ${handoff.verified_receipts.len} verified receipt(s).'),
		acp_jsonrpc_result(id_raw, {
			'stopReason':       json2.Any('end_turn')
			'handoffSessionId': json2.Any(handoff.target_session.id)
		}),
	]
}

fn (mut s AcpServer) handle_subagents_acp_prompt(id_raw json2.Any, session Session) []string {
	runs := s.store.list_subagent_runs(session.id) or { []SubagentRun{} }
	mut out := []string{}
	for run in runs {
		out << acp_session_update_notification(session.id, {
			'sessionUpdate': json2.Any('subagent_update')
			'subagentId':    json2.Any(run.id)
			'role':          json2.Any(run.agent_id)
			'status':        json2.Any(run.status)
			'summary':       json2.Any(if run.result.len > 0 {
				run.result
			} else {
				run.requested_title
			})
		})
	}
	out << acp_text_chunk_notification(session.id,
		'Subagents for session ${session.id}: ${runs.len} run(s).')
	out << acp_jsonrpc_result(id_raw, {
		'stopReason': json2.Any('end_turn')
	})
	return out
}

fn (mut s AcpServer) handle_review_acp_prompt(id_raw json2.Any, session Session) []string {
	tool_id := 'review-${uuid.new_v4().str()[..8]}'
	mut out := [
		acp_session_update_notification(session.id, {
			'sessionUpdate': json2.Any('tool_call')
			'toolCallId':    json2.Any(tool_id)
			'title':         json2.Any('veasel review --uncommitted')
			'status':        json2.Any('in_progress')
		}),
	]
	bundle := collect_review_diff(ReviewCliOptions{
		mode:      'uncommitted'
		workspace: session.directory
	}) or {
		out << acp_session_update_notification(session.id, {
			'sessionUpdate': json2.Any('tool_call_update')
			'toolCallId':    json2.Any(tool_id)
			'status':        json2.Any('failed')
		})
		out << acp_text_chunk_notification(session.id, 'Review unavailable: ${err.msg()}')
		out << acp_jsonrpc_result(id_raw, {
			'stopReason': json2.Any('end_turn')
		})
		return out
	}
	report := analyze_review_diff(bundle)
	out << acp_session_update_notification(session.id, {
		'sessionUpdate': json2.Any('tool_call_update')
		'toolCallId':    json2.Any(tool_id)
		'status':        json2.Any('completed')
	})
	out << acp_text_chunk_notification(session.id, format_review_report_text(report))
	out << acp_jsonrpc_result(id_raw, {
		'stopReason': json2.Any('end_turn')
	})
	return out
}

fn acp_teamwork_plan_notification(session_id string, snap TeamworkRunSnapshot) string {
	mut entries := []json2.Any{}
	if snap.tasks.len == 0 {
		entries << json2.Any({
			'id':       json2.Any(snap.run.id)
			'content':  json2.Any('${snap.run.phase_label}: ${snap.run.goal}')
			'status':   json2.Any(match snap.run.status {
				'completed' { 'completed' }
				'failed', 'cancelled' { 'cancelled' }
				else { 'in_progress' }
			})
			'priority': json2.Any('high')
		})
	} else {
		for task in snap.tasks {
			entries << json2.Any({
				'id':       json2.Any(task.id)
				'content':  json2.Any('[${task.role}] ${task.title}')
				'status':   json2.Any(match task.status {
					'completed' { 'completed' }
					'running', 'verifying' { 'in_progress' }
					'failed', 'cancelled', 'skipped' { 'cancelled' }
					else { 'pending' }
				})
				'priority': json2.Any('medium')
			})
		}
	}
	return acp_session_update_notification(session_id, {
		'sessionUpdate': json2.Any('agent_plan')
		'entries':       json2.Any(entries)
	})
}

fn acp_teamwork_member_notification(session_id string, member TeamworkMember) string {
	return acp_session_update_notification(session_id, {
		'sessionUpdate': json2.Any('subagent_update')
		'subagentId':    json2.Any(member.id)
		'role':          json2.Any(member.role)
		'status':        json2.Any(member.status)
		'summary':       json2.Any(if member.activity.len > 0 {
			member.activity
		} else {
			member.name
		})
	})
}

fn execute_acp_server_command(data_dir string, args []string) {
	options := parse_acp_server_args(args, os.getwd(), os.join_path(data_dir, 'veasel.sqlite3')) or {
		if err.msg() == 'help' {
			println(acp_server_help)
			return
		}
		eprintln('veasel: ${err.msg()}')
		eprintln(acp_server_help)
		exit(2)
	}
	ensure_directory(os.dir(options.db_path)) or {
		eprintln('veasel: unable to prepare store directory: ${err.msg()}')
		exit(1)
	}
	mut store := open_store(options.db_path) or {
		eprintln('veasel: ${err.msg()}')
		exit(1)
	}
	defer {
		store.close() or {}
	}
	plugin_dir := os.getenv_opt('VEASEL_PLUGIN_DIR') or {
		os.join_path(data_dir, 'plugins')
	}
	ensure_directory(plugin_dir) or {}
	mut app := new_app(store, plugin_dir)
	defer {
		app.close()
	}
	mut server := new_acp_server(store, options.workspace)
	server.app = app
	for {
		raw_line := os.get_raw_line()
		if raw_line.len == 0 {
			break
		}
		responses := server.handle_frame(raw_line)
		for resp in responses {
			println(resp)
		}
		flush_stdout()
		if server.should_exit {
			break
		}
	}
}
