module main

import os
import uuid
import x.json2

fn test_acp_server_lifecycle_session_teamwork_and_subagents() {
	root := os.join_path(os.temp_dir(), 'veasel-acp-server-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	mut server := new_acp_server(store, root)

	// 1. Initialize handshake (ACP v2)
	init_frames := server.handle_frame('{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":2,"clientInfo":{"name":"zed","version":"1.0"}}}')
	assert init_frames.len == 1
	init_resp := json2.decode[map[string]json2.Any](init_frames[0]) or { panic(err) }
	init_res := opencode_cli_map(init_resp, 'result')
	assert opencode_cli_i64(init_res, 'protocolVersion') == 2
	caps := opencode_cli_map(init_res, 'agentCapabilities')
	assert (caps['teamwork'] or { json2.Any(false) }) == json2.Any(true)
	assert (caps['subagents'] or { json2.Any(false) }) == json2.Any(true)

	assert server.handle_frame('{"jsonrpc":"2.0","method":"initialized","params":{}}').len == 0
	assert server.initialized

	// 2. session/new
	new_frames := server.handle_frame('{"jsonrpc":"2.0","id":2,"method":"session/new","params":{"cwd":${json2.encode(root)},"title":"ACP Test"}}')
	assert new_frames.len == 2
	new_resp := json2.decode[map[string]json2.Any](new_frames[0]) or { panic(err) }
	new_res := opencode_cli_map(new_resp, 'result')
	session_id := opencode_cli_string(new_res, 'sessionId')
	assert session_id.len > 0
	cmd_event := parse_acp_v2_line(new_frames[1], session_id)
	assert cmd_event.kind == 'available_commands_update'
	assert '/teamwork' in cmd_event.command_names

	// 3. session/list and session/load
	list_frames := server.handle_frame('{"jsonrpc":"2.0","id":3,"method":"session/list","params":{}}')
	assert list_frames.len == 1
	assert list_frames[0].contains(session_id)

	load_frames := server.handle_frame('{"jsonrpc":"2.0","id":4,"method":"session/load","params":{"sessionId":${json2.encode(session_id)}}}')
	assert load_frames.len == 2
	assert load_frames[0].contains(session_id)

	// 4. session/set_config_option
	cfg_frames := server.handle_frame('{"jsonrpc":"2.0","id":5,"method":"session/set_config_option","params":{"sessionId":${json2.encode(session_id)},"configId":"mode","value":"auto-edit"}}')
	assert cfg_frames.len == 1
	assert server.session_modes[session_id] == 'auto-edit'

	// 5. /teamwork bridge emits agent_plan + subagent_update
	tw_frames := server.handle_frame('{"jsonrpc":"2.0","id":6,"method":"session/prompt","params":{"sessionId":${json2.encode(session_id)},"prompt":[{"type":"text","text":"/teamwork --skip-interview Audit tests"}]}}')
	assert tw_frames.len >= 3
	assert tw_frames.any(parse_acp_v2_line(it, session_id).kind == 'agent_plan')
	assert tw_frames.any(parse_acp_v2_line(it, session_id).kind == 'subagent_update')
	assert tw_frames.last().contains('teamworkId')

	// 6. /subagents bridge
	sub_frames := server.handle_frame('{"jsonrpc":"2.0","id":7,"method":"session/prompt","params":{"sessionId":${json2.encode(session_id)},"prompt":[{"type":"text","text":"/subagents"}]}}')
	assert sub_frames.len >= 2
	assert sub_frames.last().contains('end_turn')

	// 6b. /handoff creates linked child session cleanly
	ho_frames := server.handle_frame('{"jsonrpc":"2.0","id":8,"method":"session/prompt","params":{"sessionId":${json2.encode(session_id)},"prompt":[{"type":"text","text":"/handoff continue verification"}]}}')
	assert ho_frames.len >= 2
	assert ho_frames.last().contains('handoffSessionId')
	assert ho_frames.last().contains('end_turn')

	// 7. session/cancel cancels active teamwork run
	cancel_frames := server.handle_frame('{"jsonrpc":"2.0","id":9,"method":"session/cancel","params":{"sessionId":${json2.encode(session_id)}}}')
	assert cancel_frames.len == 1
	assert cancel_frames[0].contains('"cancelled":true')
}
