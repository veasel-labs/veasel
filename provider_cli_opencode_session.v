module main

import os
import time
import json2

// Installed-CLI session runner (OpenCode ACP), wiring slice for #691:
// spawns `opencode acp` and speaks ACP v1 JSON-RPC (initialize,
// session/new, session/prompt), reducing notifications with
// parse_opencode_cli_line (copied-reference protocol:
// tests/focus_reference/opencode.ts). Permission requests are decided by
// the caller's decider and denied by default; a request that cannot be
// rejected (approval_unsafe) is answered cancelled, never displayed as
// approvable. Elicitation questions are declined — no invented answers.
// Usage is adapter-reported prompt tokens only; cost is never reported.

pub struct OpencodeCliTurnResult {
pub:
	events             []OpencodeCliEvent
	text               string
	outcome            string // completed|failed|interrupted
	session_id         string
	model              string
	usage              ProviderUsage
	usage_reported     bool
	approvals_denied   int
	approvals_approved int
}

fn opencode_option_id(params map[string]json2.Any, kind string) string {
	if options := params['options'] {
		if options is []json2.Any {
			for entry in options {
				if entry is map[string]json2.Any {
					if opencode_cli_string(entry, 'kind') == kind {
						return opencode_cli_string(entry, 'optionId')
					}
				}
			}
		}
	}
	return ''
}

fn opencode_frame_id_json(frame map[string]json2.Any) string {
	if raw := frame['id'] {
		return json2.encode(raw)
	}
	return 'null'
}

fn acp_permission_input_json(tool_call map[string]json2.Any) string {
	raw_input := opencode_cli_map(tool_call, 'rawInput')
	args_map := opencode_cli_map(tool_call, 'args')
	kind := opencode_cli_string(tool_call, 'kind').trim_space()
	title := opencode_cli_string(tool_call, 'title').trim_space()
	has_locations := if locs := tool_call['locations'] {
		locs is []json2.Any && locs.len > 0
	} else {
		false
	}
	if kind.len == 0 && !has_locations && args_map.len == 0 {
		return json2.encode(raw_input)
	}
	mut enriched := raw_input.clone()
	for k, v in args_map {
		if k !in enriched {
			enriched[k] = v
		}
	}
	if kind.len > 0 && '_acp_kind' !in enriched {
		enriched['_acp_kind'] = json2.Any(kind)
	}
	if title.len > 0 && '_acp_title' !in enriched {
		enriched['_acp_title'] = json2.Any(title)
	}
	if locs := tool_call['locations'] {
		if locs is []json2.Any && locs.len > 0 && '_acp_locations' !in enriched {
			enriched['_acp_locations'] = json2.Any(locs)
		}
	}
	return json2.encode(enriched)
}

fn opencode_rpc(id int, method string, params string) string {
	return '{"jsonrpc":"2.0","id":${id},"method":"${method}","params":${params}}'
}

pub struct AcpSessionConfig {
pub:
	config_id string
	value     string
}

// acp_session_configs builds the ordered config options for one ACP
// provider in ask mode.
pub fn acp_session_configs(provider_id string, model string) []AcpSessionConfig {
	return acp_session_configs_for_mode(provider_id, model, 'ask')
}

// acp_session_configs_for_mode builds the ordered config options for one ACP
// provider and Veasel permission mode. Muse sessions default to allowAll on the
// host, so non-bypass modes always force onRequest (ask / accept-edits) or
// denyUnmatched (plan).
pub fn acp_session_configs_for_mode(provider_id string, model string, permission_mode string) []AcpSessionConfig {
	mut configs := []AcpSessionConfig{}
	if provider_id == 'muse' {
		muse_mode := match permission_mode {
			'bypass' { 'allowAll' }
			'plan' { 'denyUnmatched' }
			else { 'onRequest' }
		}
		configs << AcpSessionConfig{
			config_id: 'mode'
			value:     muse_mode
		}
	}
	if provider_id == 'agy' && permission_mode in ['accept-edits', 'plan'] {
		configs << AcpSessionConfig{
			config_id: 'mode'
			value:     permission_mode
		}
	}
	if model.len > 0 {
		configs << AcpSessionConfig{
			config_id: 'model'
			value:     model
		}
	}
	return configs
}

fn acp_extract_config_model(result map[string]json2.Any) string {
	if raw_opts := result['configOptions'] {
		if raw_opts is []json2.Any {
			for item in raw_opts {
				if item is map[string]json2.Any {
					if opencode_cli_string(item, 'id') == 'model' {
						val := opencode_cli_string(item, 'currentValue')
						if val.len > 0 {
							return val
						}
					}
				}
			}
		}
	}
	return ''
}

// acp_advertised_effort_config inspects ACP session/new or session/load
// configOptions and returns an AcpSessionConfig only when the server explicitly
// advertises an effort/reasoning config option. When not advertised (e.g.
// OpenCode without an effort configOption), returns none so turns never fail.
pub fn acp_advertised_effort_config(result map[string]json2.Any, effort string) ?AcpSessionConfig {
	norm := normalize_reasoning_effort(effort) or { '' }
	if norm.len == 0 {
		return none
	}
	raw_opts := result['configOptions'] or { return none }
	if raw_opts !is []json2.Any {
		return none
	}
	for item in raw_opts as []json2.Any {
		if item is map[string]json2.Any {
			item_map := item as map[string]json2.Any
			opt_id := opencode_cli_string(item_map, 'id')
			if opt_id !in ['reasoning_effort', 'reasoningEffort', 'effort', 'thinking'] {
				continue
			}
			// If options are enumerated, ensure the requested value is allowed.
			if raw_values := item_map['options'] {
				if raw_values is []json2.Any && raw_values.len > 0 {
					mut allowed := []string{}
					for entry in raw_values {
						if entry is map[string]json2.Any {
							v := opencode_cli_string(entry, 'value')
							if v.len > 0 {
								allowed << v
							}
						} else if entry is string {
							allowed << entry
						}
					}
					if allowed.len > 0 && norm !in allowed {
						if norm == 'max' && 'high' in allowed {
							return AcpSessionConfig{
								config_id: opt_id
								value:     'high'
							}
						}
						if norm == 'xhigh' && 'high' in allowed {
							return AcpSessionConfig{
								config_id: opt_id
								value:     'high'
							}
						}
						if norm == 'minimal' && 'low' in allowed {
							return AcpSessionConfig{
								config_id: opt_id
								value:     'low'
							}
						}
						return none
					}
				}
			}
			return AcpSessionConfig{
				config_id: opt_id
				value:     norm
			}
		}
	}
	return none
}

// opencode_ask_config_content forces Veasel's ask permission mode into
// OpenCode's own permission config. Without it OpenCode's default agent
// applies edits and runs shell commands WITHOUT ever emitting
// session/request_permission, so a Veasel 'ask' session would execute
// unapproved (proven live: an edit applied with zero approvals). Existing
// inline config keeps its other keys; malformed content fails closed.
pub fn opencode_ask_config_content(existing string) !string {
	mut root := map[string]json2.Any{}
	if existing.trim_space().len > 0 {
		root = json2.decode[map[string]json2.Any](existing) or {
			return error('existing OPENCODE_CONFIG_CONTENT is not valid JSON; refusing to launch OpenCode without enforced ask permissions')
		}
	}
	mut permission := map[string]json2.Any{}
	if existing_permission := root['permission'] {
		if existing_permission is map[string]json2.Any {
			permission = existing_permission.clone()
		}
	}
	permission['edit'] = 'ask'
	permission['bash'] = 'ask'
	permission['external_directory'] = 'ask'
	root['permission'] = permission
	return json2.encode(root)
}

// opencode_ask_env is the spawn environment overlay that carries the
// enforced ask permissions into `opencode acp`.
pub fn opencode_ask_env() !map[string]string {
	content := opencode_ask_config_content(os.getenv('OPENCODE_CONFIG_CONTENT'))!
	return {
		'OPENCODE_CONFIG_CONTENT': content
	}
}

// run_opencode_cli_turn runs one OpenCode ACP prompt (spawn: `acp`,
// optional model config option).
pub fn run_opencode_cli_turn(command string, cwd string, model string,
	user_text string, timeout_ms int, on_text_delta ProviderTextDeltaFn,
	decide CliApprovalDecisionFn) !OpencodeCliTurnResult {
	env := opencode_ask_env()!
	return run_acp_cli_turn_cancellable_with_env(command, ['acp'], cwd,
		acp_session_configs('opencode', model), '', user_text, timeout_ms,
		on_text_delta, decide, unsafe { nil }, env)
}

// run_muse_cli_turn runs one Muse ACP prompt (spawn: `muse acp`).
// Muse session/new defaults its mode config to allowAll, so the
// runner ALWAYS forces mode=onRequest before prompting and fails the
// turn if the server refuses — a Muse turn never runs under allowAll.
pub fn run_muse_cli_turn(command string, cwd string, model string,
	user_text string, timeout_ms int, on_text_delta ProviderTextDeltaFn,
	decide CliApprovalDecisionFn) !OpencodeCliTurnResult {
	return run_acp_cli_turn(command, ['acp'], cwd, acp_session_configs('muse',
		model), '', user_text, timeout_ms, on_text_delta, decide)
}

// run_acp_cli_turn runs one ACP prompt to its session/prompt result,
// applying config_options (in order) after session/new (or session/load
// when resume_session_id is set; config options are re-applied after a
// load so a resumed Muse session never keeps an allowAll mode).
// Returns an error only for spawn/timeout/transport failures;
// provider-reported failure is outcome='failed'.
pub fn run_acp_cli_turn(command string, spawn_args []string, cwd string,
	config_options []AcpSessionConfig, resume_session_id string, user_text string,
	timeout_ms int, on_text_delta ProviderTextDeltaFn,
	decide CliApprovalDecisionFn) !OpencodeCliTurnResult {
	return run_acp_cli_turn_cancellable(command, spawn_args, cwd, config_options, resume_session_id,
		user_text, timeout_ms, on_text_delta, decide, unsafe { nil })
}

// run_acp_cli_turn_cancellable is run_acp_cli_turn that also stops (and kills
// the CLI's process group) as soon as cancel reports a reason.
pub fn run_acp_cli_turn_cancellable(command string, spawn_args []string, cwd string,
	config_options []AcpSessionConfig, resume_session_id string, user_text string,
	timeout_ms int, on_text_delta ProviderTextDeltaFn,
	decide CliApprovalDecisionFn, cancel CliCancelFn) !OpencodeCliTurnResult {
	return run_acp_cli_turn_cancellable_with_env(command, spawn_args, cwd,
		config_options, resume_session_id, user_text, timeout_ms, on_text_delta,
		decide, cancel, map[string]string{})
}

pub fn assistant_acp_mcp_servers_json(veasel_exec string, data_dir string, port int) string {
	exec_cmd := if veasel_exec.trim_space().len > 0 {
		veasel_exec.trim_space()
	} else {
		os.executable()
	}
	mut env_entries := []json2.Any{}
	if data_dir.trim_space().len > 0 {
		mut item := map[string]json2.Any{}
		item['name'] = json2.Any('VEASEL_DATA_DIR')
		item['value'] = json2.Any(data_dir.trim_space())
		env_entries << json2.Any(item)
	}
	if port > 0 {
		mut item := map[string]json2.Any{}
		item['name'] = json2.Any('VEASEL_PORT')
		item['value'] = json2.Any(port.str())
		env_entries << json2.Any(item)
	}
	mut args_arr := []json2.Any{}
	args_arr << json2.Any('assistant-mcp')
	mut server := map[string]json2.Any{}
	server['name'] = json2.Any('veasel-assistant')
	server['command'] = json2.Any(exec_cmd)
	server['args'] = json2.Any(args_arr)
	server['env'] = json2.Any(env_entries)
	mut list := []json2.Any{}
	list << json2.Any(server)
	return json2.encode(list)
}

// run_acp_cli_turn_cancellable_with_env additionally overlays extra_env on
// the inherited environment of the spawned CLI (empty overlay = inherit).
pub fn run_acp_cli_turn_cancellable_with_env(command string, spawn_args []string, cwd string,
	config_options []AcpSessionConfig, resume_session_id string, user_text string,
	timeout_ms int, on_text_delta ProviderTextDeltaFn,
	decide CliApprovalDecisionFn, cancel CliCancelFn,
	extra_env map[string]string) !OpencodeCliTurnResult {
	return run_acp_cli_turn_cancellable_with_env_and_mcp(command, spawn_args, cwd,
		config_options, resume_session_id, user_text, timeout_ms, on_text_delta,
		decide, cancel, extra_env, '[]')
}

pub fn run_acp_cli_turn_cancellable_with_env_and_mcp(command string, spawn_args []string, cwd string,
	config_options []AcpSessionConfig, resume_session_id string, user_text string,
	timeout_ms int, on_text_delta ProviderTextDeltaFn,
	decide CliApprovalDecisionFn, cancel CliCancelFn,
	extra_env map[string]string, mcp_servers_json string) !OpencodeCliTurnResult {
	return run_acp_cli_turn_cancellable_with_env_and_mcp_and_hooks(command, spawn_args, cwd,
		config_options, resume_session_id, user_text, timeout_ms, on_text_delta, decide,
		cancel, extra_env, mcp_servers_json, CliTurnHooks{})
}

fn run_acp_cli_turn_cancellable_with_env_and_mcp_and_hooks(command string, spawn_args []string, cwd string,
	config_options []AcpSessionConfig, resume_session_id string, user_text string,
	timeout_ms int, on_text_delta ProviderTextDeltaFn,
	decide CliApprovalDecisionFn, cancel CliCancelFn,
	extra_env map[string]string, mcp_servers_json string, hooks CliTurnHooks) !OpencodeCliTurnResult {
	mut process := os.new_process(command)
	process.set_args(spawn_args)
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
	idle_timeout_ms := configured_cli_turn_timeout_ms(timeout_ms)
	mut last_activity := time.now()
	process.stdin_write(opencode_rpc(1, 'initialize',
		'{"protocolVersion":1,"clientInfo":{"name":"veasel","version":"1"},"clientCapabilities":{}}') +
		'\n')

	mut events := []OpencodeCliEvent{}
	mut text := ''
	mut session_id := ''
	mut resolved_model := ''
	mut approvals_denied := 0
	mut approvals_approved := 0
	mut phase := 0 // 0=initialize, 1=session/new, 2=config, 3=prompt
	mut active_configs := config_options.clone()
	mut config_index := 0
	mut prompt_rpc_id := 3 + active_configs.len
	mut buffer := ''
	mut acp_tool_names := map[string]string{}
	mut acp_tool_calls := map[string]map[string]json2.Any{}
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
		if process.is_pending(.stdout) {
			chunk := process.stdout_read()
			if chunk.len > 0 {
				last_activity = time.now()
				emit_cli_activity(hooks)
				buffer += chunk
			}
			for {
				newline := buffer.index('\n') or { break }
				line := buffer[..newline]
				buffer = buffer[newline + 1..]
				trimmed := line.trim_space()
				if trimmed.len == 0 {
					continue
				}
				frame := json2.decode[map[string]json2.Any](trimmed) or { continue }
				method := opencode_cli_string(frame, 'method')
				params := opencode_cli_map(frame, 'params')
				// Responses to our requests (no method) drive the handshake
				// and the final prompt result.
				if method.len == 0 {
					if 'error' in frame {
						err_obj := opencode_cli_map(frame, 'error')
						message := opencode_cli_string(err_obj, 'message')
						if phase == 1 && resume_session_id.len > 0 {
							return error('CLI resume failed: ${message}')
						}
						return error('installed CLI request failed: ${message}')
					}
					result := opencode_cli_map(frame, 'result')
					if phase == 0 {
						process.stdin_write('{"jsonrpc":"2.0","method":"initialized","params":{}}' + '\n')
						mcp_json := if mcp_servers_json.trim_space().len > 0 {
							mcp_servers_json.trim_space()
						} else {
							'[]'
						}
						if resume_session_id.len > 0 {
							process.stdin_write(opencode_rpc(2, 'session/load',
								'{"sessionId":${json2.encode(resume_session_id)},"cwd":${json2.encode(cwd)},"mcpServers":${mcp_json}}') +
								'\n')
						} else {
							process.stdin_write(opencode_rpc(2, 'session/new',
								'{"cwd":${json2.encode(cwd)},"mcpServers":${mcp_json}}') + '\n')
						}
						phase = 1
					} else if phase == 1 {
						session_id = opencode_cli_string(result, 'sessionId')
						if session_id.len == 0 {
							// session/load may not echo the id; the loaded
							// session is the one we asked for.
							session_id = resume_session_id
						}
						if session_id.len == 0 {
							return error('installed CLI did not return a session')
						}
						found_model := acp_extract_config_model(result)
						if found_model.len > 0 {
							resolved_model = found_model
						}
						if hooks.reasoning_effort.len > 0 {
							if eff_cfg := acp_advertised_effort_config(result, hooks.reasoning_effort) {
								if !active_configs.any(it.config_id == eff_cfg.config_id) {
									active_configs << eff_cfg
									prompt_rpc_id = 3 + active_configs.len
								}
							}
						}
						if active_configs.len > 0 {
							option := active_configs[0]
							if option.config_id == 'model' && option.value.len > 0 {
								resolved_model = option.value
							}
							process.stdin_write(opencode_rpc(3, 'session/set_config_option',
								'{"sessionId":${json2.encode(session_id)},"configId":${json2.encode(option.config_id)},"value":${json2.encode(option.value)}}') +
								'\n')
							config_index = 1
							phase = 2
						} else {
							process.stdin_write(opencode_rpc(prompt_rpc_id, 'session/prompt',
								'{"sessionId":${json2.encode(session_id)},"prompt":[{"type":"text","text":${json2.encode(user_text)}}]}') +
								'\n')
							phase = 3
						}
					} else if phase == 2 {
						found_model := acp_extract_config_model(result)
						if found_model.len > 0 {
							resolved_model = found_model
						}
						if config_index < active_configs.len {
							option := active_configs[config_index]
							if option.config_id == 'model' && option.value.len > 0 {
								resolved_model = option.value
							}
							process.stdin_write(opencode_rpc(2 + config_index + 1,
								'session/set_config_option',
								'{"sessionId":${json2.encode(session_id)},"configId":${json2.encode(option.config_id)},"value":${json2.encode(option.value)}}') +
								'\n')
							config_index += 1
						} else {
							process.stdin_write(opencode_rpc(prompt_rpc_id, 'session/prompt',
								'{"sessionId":${json2.encode(session_id)},"prompt":[{"type":"text","text":${json2.encode(user_text)}}]}') +
								'\n')
							phase = 3
						}
					} else if phase == 3 {
						mut outcome := parse_opencode_prompt_result(result)
						// Real OpenCode ends the prompt with stopReason
						// 'cancelled' when the user DENIES a permission (measured
						// live on opencode 2.3.2): that is a completed turn
						// whose proposal was rejected, not an interruption.
						// A genuine user Stop arrives via the cancel callback
						// (process kill / error path), never as this result.
						if outcome.outcome == 'interrupted' && approvals_denied > 0 {
							outcome = OpencodePromptOutcome{
								...outcome
								outcome: 'completed'
							}
						}
						return OpencodeCliTurnResult{
							events:             events
							text:               text
							outcome:            outcome.outcome
							session_id:         session_id
							model:              resolved_model
							usage:              outcome.usage
							usage_reported:     outcome.usage_reported
							approvals_denied:   approvals_denied
							approvals_approved: approvals_approved
						}
					}
					continue
				}
				event := parse_opencode_cli_line(trimmed, session_id)
				events << event
				if method == 'session/request_permission' {
					id_json := opencode_frame_id_json(frame)
					if event.kind == 'approval_unsafe' {
						// Cannot be rejected safely: cancel, never approve.
						process.stdin_write('{"jsonrpc":"2.0","id":${id_json},"result":{"outcome":{"outcome":"cancelled"}}}' +
							'\n')
						approvals_denied += 1
					} else if event.kind == 'approval_request' {
						raw_tool_call := opencode_cli_map(params, 'toolCall')
						tool_call_id := opencode_cli_string(raw_tool_call, 'toolCallId')
						mut tool_call := raw_tool_call.clone()
						if tool_call_id.len > 0 {
							if cached := acp_tool_calls[tool_call_id] {
								for key in ['name', 'title', 'kind', 'rawInput', 'args', 'locations'] {
									if key !in tool_call {
										if val := cached[key] {
											tool_call[key] = val
										}
									}
								}
							}
						}
						mut tool_name := opencode_cli_string(tool_call, 'name')
						if tool_name.len == 0 {
							tool_name = opencode_cli_string(tool_call, 'title')
						}
						if tool_name.len == 0 {
							tool_name = opencode_cli_string(tool_call, 'kind')
						}
						input_json := acp_permission_input_json(tool_call)
						request_id := 'opencode-${event.request_id}'
						last_activity = time.now()
						emit_cli_activity(hooks)
						allowed := decide(request_id, tool_name, input_json)
						last_activity = time.now()
						emit_cli_activity(hooks)
						if allowed {
							option_id := opencode_option_id(params, 'allow_once')
							process.stdin_write('{"jsonrpc":"2.0","id":${id_json},"result":{"outcome":{"outcome":"selected","optionId":${json2.encode(option_id)}}}}' +
								'\n')
							approvals_approved += 1
						} else {
							option_id := opencode_option_id(params, 'reject_once')
							process.stdin_write('{"jsonrpc":"2.0","id":${id_json},"result":{"outcome":{"outcome":"selected","optionId":${json2.encode(option_id)}}}}' +
								'\n')
							approvals_denied += 1
						}
					}
					continue
				}
				if method != 'session/update' && 'id' in frame {
					// Any other server request (e.g. elicitation): fail
					// closed, never invent user input.
					id_json := opencode_frame_id_json(frame)
					if method == 'elicitation/create' {
						process.stdin_write('{"jsonrpc":"2.0","id":${id_json},"result":{"action":"decline"}}' +
							'\n')
					} else {
						process.stdin_write('{"jsonrpc":"2.0","id":${id_json},"error":{"code":-32601,"message":"Veasel does not implement this ACP client method"}}' +
							'\n')
					}
					continue
				}
				if phase == 3 && event.kind == 'tool_call' {
					update := opencode_cli_map(params, 'update')
					title := opencode_cli_string(update, 'title')
					name := opencode_cli_string(update, 'name')
					tool_name := if name.len > 0 {
						name
					} else if title.len > 0 {
						title
					} else {
						'tool'
					}
					tool_title := if title.len > 0 { title } else { tool_name }
					if event.tool_id.len > 0 && acp_tool_names.len < 512 {
						acp_tool_names[event.tool_id] = tool_name
					}
					if event.tool_id.len > 0 && acp_tool_calls.len < 512 {
						acp_tool_calls[event.tool_id] = update.clone()
					}
					emit_cli_tool_event(hooks, CliToolEvent{
						kind:      'started'
						call_id:   event.tool_id
						tool_name: tool_name
						title:     tool_title
					})
				} else if phase == 3 && event.kind == 'tool_update' {
					update := opencode_cli_map(params, 'update')
					status := opencode_cli_string(update, 'status')
					if status in ['completed', 'failed', 'error', 'cancelled'] {
						title := opencode_cli_string(update, 'title')
						name := opencode_cli_string(update, 'name')
						cached_name := acp_tool_names[event.tool_id] or { '' }
						tool_name := if name.len > 0 {
							name
						} else if cached_name.len > 0 {
							cached_name
						} else if title.len > 0 {
							title
						} else {
							'tool'
						}
						acp_tool_names.delete(event.tool_id)
						acp_tool_calls.delete(event.tool_id)
						emit_cli_tool_event(hooks, CliToolEvent{
							kind:      'finished'
							call_id:   event.tool_id
							tool_name: tool_name
							title:     title
							ok:        status == 'completed'
						})
					}
				}
				if phase == 3 && event.kind == 'text_delta' {
					text += event.text
					on_text_delta(event.text) or {}
				}
			}
			if chunk.len > 0 {
				continue
			}
		}
		if !process.is_alive() {
			return error('installed CLI exited before a prompt result')
		}
		time.sleep(5 * time.millisecond)
	}
	return error('installed CLI turn ended without a prompt result')
}
