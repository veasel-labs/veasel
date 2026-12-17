module main

import net.http
import os
import x.json2

pub type AssistantMCPToolExecutor = fn (name string, args_json string) (string, bool)

pub fn run_assistant_mcp(args []string) {
	if '--help' in args || '-h' in args {
		println('Usage: veasel assistant-mcp [--port <port>] [--data-dir <path>]')
		println('Runs the stdio JSON-RPC 2.0 MCP server exposing Veasel management tools.')
		return
	}

	port := resolve_assistant_mcp_port(args)
	data_dir := resolve_assistant_mcp_data_dir(args)

	executor := fn [port, data_dir] (name string, args_json string) (string, bool) {
		return assistant_mcp_loopback_execute(port, data_dir, name, args_json)
	}

	for {
		line := os.get_raw_line()
		if line == '' {
			break
		}
		response, should_respond := handle_assistant_mcp_frame(line, executor)
		if should_respond && response != '' {
			println(response)
			flush_stdout()
		}
	}
}

pub fn handle_assistant_mcp_frame(line string, executor AssistantMCPToolExecutor) (string, bool) {
	trimmed := line.trim_space()
	if trimmed == '' {
		return '', false
	}

	raw := json2.decode[json2.Any](trimmed) or {
		return assistant_mcp_error_response(json2.null, -32700, 'Parse error'), true
	}
	if raw !is map[string]json2.Any {
		return assistant_mcp_error_response(json2.null, -32600, 'Invalid Request'), true
	}
	req := raw.as_map()
	has_id := 'id' in req
	id := req['id'] or { json2.null }
	method := (req['method'] or { json2.Any('') }).str().trim_space()

	if method == '' {
		if has_id {
			return assistant_mcp_error_response(id, -32600, 'Invalid Request'), true
		}
		return '', false
	}

	match method {
		'notifications/initialized', 'initialized' {
			return '', false
		}
		'initialize' {
			if !has_id {
				return '', false
			}
			params := assistant_mcp_params_map(req)
			requested_version := (params['protocolVersion'] or { json2.Any('') }).str().trim_space()
			protocol_version := match requested_version {
				'2024-11-05', '2025-03-26', '2025-06-18' { requested_version }
				else { '2024-11-05' }
			}
			mut tools_cap := map[string]json2.Any{}
			tools_cap['listChanged'] = json2.Any(false)

			mut capabilities := map[string]json2.Any{}
			capabilities['tools'] = json2.Any(tools_cap)

			mut server_info := map[string]json2.Any{}
			server_info['name'] = json2.Any('veasel-assistant-mcp')
			server_info['version'] = json2.Any(product_version)

			mut result := map[string]json2.Any{}
			result['protocolVersion'] = json2.Any(protocol_version)
			result['capabilities'] = json2.Any(capabilities)
			result['serverInfo'] = json2.Any(server_info)
			return assistant_mcp_result_response(id, json2.Any(result)), true
		}
		'ping', 'shutdown' {
			if !has_id {
				return '', false
			}
			empty_obj := map[string]json2.Any{}
			return assistant_mcp_result_response(id, json2.Any(empty_obj)), true
		}
		'tools/list' {
			if !has_id {
				return '', false
			}
			tools := veasel_assistant_tools()
			mut encoded_tools := []json2.Any{cap: tools.len}
			for tool in tools {
				encoded_tools << assistant_mcp_tool_schema_any(tool)
			}
			mut result := map[string]json2.Any{}
			result['tools'] = json2.Any(encoded_tools)
			return assistant_mcp_result_response(id, json2.Any(result)), true
		}
		'tools/call' {
			if !has_id {
				return '', false
			}
			params := assistant_mcp_params_map(req)
			tool_name := (params['name'] or { json2.Any('') }).str().trim_space()
			if tool_name == '' {
				return assistant_mcp_error_response(id, -32602, 'Missing tool name'), true
			}
			if !is_veasel_assistant_tool(tool_name) {
				return assistant_mcp_error_response(id, -32602, 'Unknown assistant tool: ${tool_name}'), true
			}
			args_json := assistant_mcp_arguments_json(params)
			output, ok := executor(tool_name, args_json)

			mut text_block := map[string]json2.Any{}
			text_block['type'] = json2.Any('text')
			text_block['text'] = json2.Any(output)

			mut content := []json2.Any{cap: 1}
			content << json2.Any(text_block)

			mut result := map[string]json2.Any{}
			result['content'] = json2.Any(content)
			result['isError'] = json2.Any(!ok)
			return assistant_mcp_result_response(id, json2.Any(result)), true
		}
		else {
			if !has_id || method.starts_with('notifications/') {
				return '', false
			}
			return assistant_mcp_error_response(id, -32601, 'Method not found: ${method}'), true
		}
	}
}

fn resolve_assistant_mcp_port(args []string) int {
	for i := 0; i + 1 < args.len; i++ {
		if args[i] == '--port' {
			parsed := args[i + 1].trim_space().int()
			if parsed > 0 {
				return parsed
			}
		}
	}
	env_port := os.getenv('VEASEL_PORT').trim_space().int()
	if env_port > 0 {
		return env_port
	}
	return default_port
}

fn resolve_assistant_mcp_data_dir(args []string) string {
	for i := 0; i + 1 < args.len; i++ {
		if args[i] == '--data-dir' {
			trimmed := args[i + 1].trim_space()
			if trimmed != '' {
				return trimmed
			}
		}
	}
	return default_data_dir()
}

fn assistant_mcp_loopback_execute(port int, data_dir string, name string, args_json string) (string, bool) {
	url := 'http://127.0.0.1:${port}/v1/assistant/tools/execute'
	mut payload := map[string]json2.Any{}
	payload['name'] = json2.Any(name)
	trimmed_args := args_json.trim_space()
	if trimmed_args != '' {
		if decoded := json2.decode[json2.Any](trimmed_args) {
			payload['arguments'] = decoded
		} else {
			payload['arguments'] = json2.Any(args_json)
		}
	} else {
		payload['arguments'] = json2.Any(map[string]json2.Any{})
	}

	mut req := http.new_request(.post, url, json2.Any(payload).json_str())
	req.add_header(.content_type, 'application/json')
	if auth := api_auth_header(data_dir) {
		req.add_header(.authorization, auth)
	}
	resp := req.do() or {
		return encode_agent_tool_error('Failed to reach Veasel backend on 127.0.0.1:${port}: ${err.msg()}'), false
	}

	if resp.status_code == 200 {
		parsed := json2.decode[AssistantToolExecuteResponse](resp.body) or {
			return resp.body, true
		}
		return parsed.result, parsed.ok
	}

	if api_err := json2.decode[APIError](resp.body) {
		if api_err.error.trim_space() != '' {
			return encode_agent_tool_error(api_err.error), false
		}
	}
	return encode_agent_tool_error('Veasel backend returned HTTP ${resp.status_code}'), false
}

fn assistant_mcp_params_map(req map[string]json2.Any) map[string]json2.Any {
	raw_params := req['params'] or { return map[string]json2.Any{} }
	if raw_params is map[string]json2.Any {
		return raw_params.as_map()
	}
	return map[string]json2.Any{}
}

fn assistant_mcp_arguments_json(params map[string]json2.Any) string {
	raw_args := params['arguments'] or { return '{}' }
	if raw_args is string {
		trimmed := raw_args.str().trim_space()
		return if trimmed == '' { '{}' } else { trimmed }
	}
	if raw_args is map[string]json2.Any {
		return raw_args.json_str()
	}
	return '{}'
}

fn assistant_mcp_tool_schema_any(tool AgentToolDefinition) json2.Any {
	mut entry := map[string]json2.Any{}
	entry['name'] = json2.Any(tool.name)
	entry['description'] = json2.Any(tool.description)

	raw_schema := tool.raw_parameters.trim_space()
	if raw_schema != '' {
		if decoded := json2.decode[json2.Any](raw_schema) {
			entry['inputSchema'] = decoded
			return json2.Any(entry)
		}
	}

	mut props := map[string]json2.Any{}
	for key, prop in tool.parameters.properties {
		mut prop_obj := map[string]json2.Any{}
		prop_obj['type'] = json2.Any(prop.type)
		if prop.description.trim_space() != '' {
			prop_obj['description'] = json2.Any(prop.description)
		}
		if prop.enum_values.len > 0 {
			mut enum_vals := []json2.Any{cap: prop.enum_values.len}
			for val in prop.enum_values {
				enum_vals << json2.Any(val)
			}
			prop_obj['enum'] = json2.Any(enum_vals)
		}
		props[key] = json2.Any(prop_obj)
	}

	mut req_vals := []json2.Any{cap: tool.parameters.required.len}
	for req_key in tool.parameters.required {
		req_vals << json2.Any(req_key)
	}

	mut schema := map[string]json2.Any{}
	schema['type'] = json2.Any(if tool.parameters.type.trim_space() != '' {
		tool.parameters.type
	} else {
		'object'
	})
	schema['properties'] = json2.Any(props)
	schema['required'] = json2.Any(req_vals)
	entry['inputSchema'] = json2.Any(schema)
	return json2.Any(entry)
}

fn assistant_mcp_result_response(id json2.Any, result json2.Any) string {
	mut resp := map[string]json2.Any{}
	resp['jsonrpc'] = json2.Any('2.0')
	resp['id'] = id
	resp['result'] = result
	return json2.Any(resp).json_str()
}

fn assistant_mcp_error_response(id json2.Any, code int, message string) string {
	mut err_obj := map[string]json2.Any{}
	err_obj['code'] = json2.Any(code)
	err_obj['message'] = json2.Any(message)

	mut resp := map[string]json2.Any{}
	resp['jsonrpc'] = json2.Any('2.0')
	resp['id'] = id
	resp['error'] = json2.Any(err_obj)
	return json2.Any(resp).json_str()
}
