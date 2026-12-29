module main

import json2

// Universal ACP v2 client adapter for external ACP-compliant CLIs:
// - OpenCode (`opencode acp`)
// - GitHub Copilot CLI (`copilot --acp`)
// - Muse Code (`muse acp`)
// Extends Veasel's ACP v1 parser (`provider_cli_opencode.v`) with ACP v2
// agent_plan, subagent_update, and available_commands_update frames while
// preserving fail-closed permission safety (require allow_once + reject_once).

pub const acp_protocol_version_v2 = 2
pub const acp_protocol_version_v1 = 1

pub struct AcpClientDriver {
pub:
	provider_id             string
	name                    string
	exec                    string
	spawn_args              []string
	protocol_version        int
	supports_session_load   bool
	supports_subagent_state bool
	permission_modes        []string
}

pub struct AcpV2PlanEntry {
pub:
	id       string
	title    string
	status   string
	priority string @[omitempty]
}

pub struct AcpV2Event {
pub:
	kind            string // text_delta|reasoning_delta|tool_call|tool_update|agent_plan|subagent_update|available_commands_update|approval_request|approval_unsafe|elicitation_request|other
	session_id      string
	text            string
	tool_id         string
	tool_name       string
	tool_status     string
	request_id      string
	can_allow_once  bool
	subagent_id     string
	subagent_role   string
	subagent_status string
	plan_entries    []AcpV2PlanEntry
	command_names   []string
}

pub fn acp_v2_client_drivers() []AcpClientDriver {
	return [
		AcpClientDriver{
			provider_id:             'opencode'
			name:                    'OpenCode'
			exec:                    'opencode'
			spawn_args:              ['acp']
			protocol_version:        acp_protocol_version_v2
			supports_session_load:   true
			supports_subagent_state: true
			permission_modes:        ['ask']
		},
		AcpClientDriver{
			provider_id:             'copilot'
			name:                    'GitHub Copilot CLI'
			exec:                    'copilot'
			spawn_args:              ['--acp']
			protocol_version:        acp_protocol_version_v2
			supports_session_load:   true
			supports_subagent_state: true
			permission_modes:        ['ask']
		},
		AcpClientDriver{
			provider_id:             'muse'
			name:                    'Muse Code'
			exec:                    'muse'
			spawn_args:              ['acp']
			protocol_version:        acp_protocol_version_v2
			supports_session_load:   true
			supports_subagent_state: false
			permission_modes:        ['ask', 'accept-edits', 'plan', 'bypass']
		},
	]
}

pub fn acp_client_driver_for(provider_id string) !AcpClientDriver {
	for driver in acp_v2_client_drivers() {
		if driver.provider_id == provider_id {
			return driver
		}
	}
	return error('no ACP v2 client driver registered for provider "${provider_id}"')
}

pub fn build_acp_initialize_request(id int, client_name string, client_version string) string {
	return json2.encode({
		'jsonrpc': json2.Any('2.0')
		'id':      json2.Any(id)
		'method':  json2.Any('initialize')
		'params':  json2.Any({
			'protocolVersion':    json2.Any(acp_protocol_version_v2)
			'clientInfo':         json2.Any({
				'name':    json2.Any(client_name)
				'version': json2.Any(client_version)
			})
			'clientCapabilities': json2.Any({
				'subagents':   json2.Any(true)
				'elicitation': json2.Any(true)
			})
		})
	})
}

fn acp_v2_rpc_id_string(frame map[string]json2.Any) string {
	if raw := frame['id'] {
		if raw is string {
			return raw
		}
		return json2.encode(raw)
	}
	return ''
}

pub fn parse_acp_v2_line(line string, session_id string) AcpV2Event {
	trimmed := line.trim_space()
	if trimmed.len == 0 {
		return AcpV2Event{
			kind: 'other'
		}
	}
	frame := json2.decode[map[string]json2.Any](trimmed) or {
		return AcpV2Event{
			kind: 'other'
		}
	}
	params := opencode_cli_map(frame, 'params')
	frame_session := opencode_cli_string(params, 'sessionId')
	if frame_session.len > 0 && session_id.len > 0 && frame_session != session_id {
		return AcpV2Event{
			kind: 'other'
		}
	}
	method := opencode_cli_string(frame, 'method')
	match method {
		'session/update' {
			update := opencode_cli_map(params, 'update')
			update_kind := opencode_cli_string(update, 'sessionUpdate')
			match update_kind {
				'agent_message_chunk', 'agent_thought_chunk' {
					content := opencode_cli_map(update, 'content')
					return AcpV2Event{
						kind:       if update_kind == 'agent_message_chunk' {
							'text_delta'
						} else {
							'reasoning_delta'
						}
						session_id: frame_session
						text:       opencode_cli_string(content, 'text')
					}
				}
				'tool_call', 'tool_call_update' {
					return AcpV2Event{
						kind:        if update_kind == 'tool_call' {
							'tool_call'
						} else {
							'tool_update'
						}
						session_id:  frame_session
						tool_id:     opencode_cli_string(update, 'toolCallId')
						tool_name:   opencode_cli_string(update, 'title')
						tool_status: opencode_cli_string(update, 'status')
					}
				}
				'agent_plan', 'plan' {
					mut entries := []AcpV2PlanEntry{}
					if raw_entries := update['entries'] {
						if raw_entries is []json2.Any {
							for item in raw_entries {
								if item is map[string]json2.Any {
									entries << AcpV2PlanEntry{
										id:       opencode_cli_string(item, 'id')
										title:    opencode_cli_string(item, 'content')
										status:   opencode_cli_string(item, 'status')
										priority: opencode_cli_string(item, 'priority')
									}
								}
							}
						}
					}
					return AcpV2Event{
						kind:         'agent_plan'
						session_id:   frame_session
						plan_entries: entries
					}
				}
				'subagent_update' {
					return AcpV2Event{
						kind:            'subagent_update'
						session_id:      frame_session
						subagent_id:     opencode_cli_string(update, 'subagentId')
						subagent_role:   opencode_cli_string(update, 'role')
						subagent_status: opencode_cli_string(update, 'status')
						text:            opencode_cli_string(update, 'summary')
					}
				}
				'available_commands_update' {
					mut cmd_names := []string{}
					if raw_cmds := update['availableCommands'] {
						if raw_cmds is []json2.Any {
							for item in raw_cmds {
								if item is map[string]json2.Any {
									name := opencode_cli_string(item, 'name')
									if name.len > 0 {
										cmd_names << name
									}
								}
							}
						}
					}
					return AcpV2Event{
						kind:          'available_commands_update'
						session_id:    frame_session
						command_names: cmd_names
					}
				}
				else {
					return AcpV2Event{
						kind: 'other'
					}
				}
			}
		}
		'session/request_permission' {
			mut has_allow_once := false
			mut has_reject_once := false
			if options := params['options'] {
				if options is []json2.Any {
					for entry in options {
						if entry is map[string]json2.Any {
							match opencode_cli_string(entry, 'kind') {
								'allow_once' { has_allow_once = true }
								'reject_once' { has_reject_once = true }
								else {}
							}
						}
					}
				}
			}
			tool_call := opencode_cli_map(params, 'toolCall')
			req_id := acp_v2_rpc_id_string(frame)
			if has_allow_once && has_reject_once {
				return AcpV2Event{
					kind:           'approval_request'
					session_id:     frame_session
					tool_id:        opencode_cli_string(tool_call, 'toolCallId')
					tool_name:      opencode_cli_string(tool_call, 'name')
					request_id:     req_id
					can_allow_once: true
				}
			}
			return AcpV2Event{
				kind:       'approval_unsafe'
				session_id: frame_session
				request_id: req_id
			}
		}
		'elicitation/create' {
			return AcpV2Event{
				kind:       'elicitation_request'
				session_id: frame_session
				request_id: acp_v2_rpc_id_string(frame)
				text:       opencode_cli_string(params, 'message')
			}
		}
		else {
			return AcpV2Event{
				kind: 'other'
			}
		}
	}
}

pub fn run_acp_driver_turn(driver AcpClientDriver, command string, cwd string, model string,
	user_text string, timeout_ms int, on_text_delta ProviderTextDeltaFn,
	decide CliApprovalDecisionFn) !OpencodeCliTurnResult {
	exec_cmd := if command.len > 0 { command } else { driver.exec }
	mut extra_env := map[string]string{}
	if driver.provider_id == 'opencode' {
		extra_env = opencode_ask_env()!
	}
	return run_acp_cli_turn_cancellable_with_env(exec_cmd, driver.spawn_args, cwd,
		acp_session_configs(driver.provider_id, model), '', user_text, timeout_ms,
		on_text_delta, decide, unsafe { nil }, extra_env)
}

pub fn run_copilot_acp_turn(command string, cwd string, model string, user_text string,
	timeout_ms int, on_text_delta ProviderTextDeltaFn,
	decide CliApprovalDecisionFn) !OpencodeCliTurnResult {
	driver := acp_client_driver_for('copilot')!
	return run_acp_driver_turn(driver, command, cwd, model, user_text, timeout_ms,
		on_text_delta, decide)
}
