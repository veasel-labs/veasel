module main

import json2

fn test_acp_v2_client_drivers_cover_opencode_copilot_and_muse() {
	drivers := acp_v2_client_drivers()
	assert drivers.len == 3

	opencode := acp_client_driver_for('opencode') or { panic(err) }
	assert opencode.spawn_args == ['acp']
	assert opencode.protocol_version == acp_protocol_version_v2
	assert opencode.supports_session_load

	copilot := acp_client_driver_for('copilot') or { panic(err) }
	assert copilot.exec == 'copilot'
	assert copilot.spawn_args == ['--acp']
	assert copilot.supports_subagent_state

	muse := acp_client_driver_for('muse') or { panic(err) }
	assert muse.spawn_args == ['acp']
	assert muse.supports_session_load
	assert muse.permission_modes == ['ask', 'accept-edits', 'plan', 'bypass']

	if _ := acp_client_driver_for('unknown-cli') {
		assert false, 'unknown driver must fail'
	}
}

fn test_parse_acp_v2_line_handles_plan_subagents_commands_and_approvals() {
	init_req := build_acp_initialize_request(1, 'veasel', '0.120.0')
	init_map := json2.decode[map[string]json2.Any](init_req) or { panic(err) }
	assert init_map['method'] or { json2.Any('') }.str() == 'initialize'

	plan := parse_acp_v2_line('{"method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"agent_plan","entries":[{"id":"p1","content":"Inspect files","status":"in_progress","priority":"high"}]}}}',
		's1')
	assert plan.kind == 'agent_plan'
	assert plan.plan_entries.len == 1
	assert plan.plan_entries[0].title == 'Inspect files'
	assert plan.plan_entries[0].status == 'in_progress'

	sub := parse_acp_v2_line('{"method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"subagent_update","subagentId":"sub-1","role":"explorer","status":"running","summary":"Scanning repository"}}}',
		's1')
	assert sub.kind == 'subagent_update'
	assert sub.subagent_id == 'sub-1'
	assert sub.subagent_role == 'explorer'
	assert sub.subagent_status == 'running'

	cmds := parse_acp_v2_line('{"method":"session/update","params":{"sessionId":"s1","update":{"sessionUpdate":"available_commands_update","availableCommands":[{"name":"/teamwork"},{"name":"/review"}]}}}',
		's1')
	assert cmds.kind == 'available_commands_update'
	assert cmds.command_names == ['/teamwork', '/review']

	safe := parse_acp_v2_line('{"id":7,"method":"session/request_permission","params":{"sessionId":"s1","toolCall":{"toolCallId":"t1","name":"edit"},"options":[{"optionId":"a","kind":"allow_once"},{"optionId":"r","kind":"reject_once"}]}}',
		's1')
	assert safe.kind == 'approval_request'
	assert safe.request_id == '7'
	assert safe.can_allow_once

	unsafe_perm := parse_acp_v2_line('{"id":8,"method":"session/request_permission","params":{"sessionId":"s1","toolCall":{"toolCallId":"t2"},"options":[{"optionId":"a","kind":"allow_always"}]}}',
		's1')
	assert unsafe_perm.kind == 'approval_unsafe'

	elicit := parse_acp_v2_line('{"id":"e1","method":"elicitation/create","params":{"sessionId":"s1","message":"Provide branch name"}}',
		's1')
	assert elicit.kind == 'elicitation_request'
	assert elicit.text == 'Provide branch name'
}
