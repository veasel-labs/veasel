module main

import json2
import net.http
import os
import strings
import time
import uuid

const max_headless_prompt_bytes = max_chat_input_bytes
const max_headless_timeout = 24 * time.hour
const default_headless_timeout = 30 * time.minute
const headless_request_timeout = 5 * time.second
const headless_poll_interval = 250 * time.millisecond
const headless_poll_initial_interval = 10 * time.millisecond
const headless_server_unreachable_grace = 60 * time.second

// True once the server has been continuously unreachable since `since`
// for the whole grace window. Any answered poll resets the clock, so a
// server that restarts within the window still recovers the turn; a
// corpse is not polled until the wait limit.
fn headless_unreachable_expired(active bool, since time.Time, now time.Time) bool {
	return active && now - since >= headless_server_unreachable_grace
}

// Poll completion is detected on the next tick, so a fixed 250ms interval
// taxes every fast turn with up to a quarter second of dead time. Start
// fast and double toward the steady-state interval: sub-second turns are
// picked up within ~10-30ms while long turns settle at the same 250ms
// cadence (and request rate) as before.
fn headless_next_poll_interval(current time.Duration) time.Duration {
	if current < headless_poll_initial_interval {
		return headless_poll_initial_interval
	}
	next := current * 2
	if next > headless_poll_interval {
		return headless_poll_interval
	}
	return next
}

struct HeadlessRunOptions {
mut:
	prompt        string
	workspace     string
	session_id    string
	trace_file    string
	json          bool
	autonomous    bool
	allow_tools   []string
	deny_tools    []string
	sandbox_edit  bool
	allow_mcp     bool
	isolated      bool
	output_schema string
	server_url    string
	timeout       time.Duration = default_headless_timeout
}

struct HeadlessRunResult {
pub:
	session_id            string
	operation_id          string
	status                string
	provider              string @[omitempty]
	model                 string @[omitempty]
	response              string @[omitempty]
	error                 string @[omitempty]
	trace_file            string @[omitempty]
	input_tokens          i64    @[omitempty]
	output_tokens         i64    @[omitempty]
	usage_reported        bool   @[omitempty]
	cache_read_tokens     i64    @[omitempty]
	cache_creation_tokens i64    @[omitempty]
	cache_reported        bool   @[omitempty]
pub mut:
	// Filled after the turn finishes when session usage is available.
	session_completed_turns       int  @[omitempty]
	session_reported_turns        int  @[omitempty]
	session_input_tokens          i64  @[omitempty]
	session_output_tokens         i64  @[omitempty]
	session_usage_reported        bool @[omitempty]
	session_cache_read_tokens     i64  @[omitempty]
	session_cache_creation_tokens i64  @[omitempty]
	session_cache_reported        bool @[omitempty]
}

fn parse_headless_run_args(args []string, cwd string) !HeadlessRunOptions {
	mut options := HeadlessRunOptions{
		workspace: cwd
	}
	mut index := 0
	for index < args.len {
		arg := args[index]
		match arg {
			'--prompt', '-p' {
				index++
				if index >= args.len || options.prompt.len > 0 {
					return error('run expects one non-empty --prompt value')
				}
				options.prompt = args[index]
			}
			'--workspace', '-w' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--workspace expects a directory path')
				}
				options.workspace = args[index]
			}
			'--session' {
				index++
				if index >= args.len || options.session_id.len > 0 {
					return error('--session expects one session UUID')
				}
				parsed := uuid.parse(args[index]) or { return error('--session must be a valid UUID') }
				if parsed == uuid.nil_uuid {
					return error('--session must be a non-nil UUID')
				}
				options.session_id = parsed.str()
			}
			'--trace-file' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 || options.trace_file.len > 0 {
					return error('--trace-file expects one output path')
				}
				options.trace_file = args[index]
			}
			'--timeout' {
				index++
				if index >= args.len {
					return error('--timeout expects seconds from 1 to 86400')
				}
				seconds := args[index].int()
				if seconds < 1 || seconds > int(max_headless_timeout / time.second) {
					return error('--timeout expects seconds from 1 to 86400')
				}
				options.timeout = seconds * time.second
			}
			'--json' {
				options.json = true
			}
			'--autonomous' {
				options.autonomous = true
			}
			'--sandbox-edit' {
				options.sandbox_edit = true
			}
			'--allow-mcp' {
				options.allow_mcp = true
			}
			'--isolated' {
				options.isolated = true
			}
			'--allow-tool' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--allow-tool expects a rule such as shell(git:*)')
				}
				_ = parse_execution_tool_rule('allow', args[index])!
				options.allow_tools << args[index].trim_space()
			}
			'--deny-tool' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--deny-tool expects a rule such as write(.env*)')
				}
				_ = parse_execution_tool_rule('deny', args[index])!
				options.deny_tools << args[index].trim_space()
			}
			'--output-schema' {
				index++
				if index >= args.len || args[index].trim_space().len == 0
					|| options.output_schema.len > 0 {
					return error('--output-schema expects one JSON schema file path')
				}
				schema_raw := os.read_file(args[index]) or {
					return error('unable to read --output-schema file ${args[index]}: ${err.msg()}')
				}
				validate_json_schema_definition(schema_raw)!
				options.output_schema = schema_raw
			}
			'--server' {
				index++
				if index >= args.len || args[index].trim_space().len == 0 {
					return error('--server expects an http:// or https:// URL')
				}
				options.server_url = normalize_headless_server_url(args[index])!
			}
			'--help', '-h' {
				return error('help')
			}
			else {
				return error('unknown run option: ${arg}')
			}
		}
		index++
	}
	if options.prompt.trim_space().len == 0 {
		return error('run requires a non-empty --prompt')
	}
	if options.prompt.len > chat_input_byte_limit() {
		return error('prompt exceeds the ${chat_input_byte_limit()}-byte limit')
	}
	return options
}

fn normalize_headless_server_url(raw string) !string {
	trimmed := raw.trim_space().trim_right('/')
	if trimmed.len == 0 {
		return error('server URL cannot be empty')
	}
	if !trimmed.starts_with('http://') && !trimmed.starts_with('https://') {
		return error('server URL must start with http:// or https://')
	}
	return trimmed
}

fn headless_base_url(port int) string {
	for env_name in ['VEASEL_API_URL', 'VEASEL_SERVER_URL'] {
		if env_url := os.getenv_opt(env_name) {
			if normalized := normalize_headless_server_url(env_url) {
				return normalized
			}
		}
	}
	return 'http://127.0.0.1:${port}'
}

fn headless_auth_header(data_dir string) ?string {
	if env_tok := os.getenv_opt('VEASEL_TOKEN') {
		if env_tok.trim_space().len > 0 {
			return 'Bearer ${env_tok.trim_space()}'
		}
	}
	if org_tok := os.getenv_opt('VEASEL_ORG_TOKEN') {
		if org_tok.trim_space().len > 0 {
			return 'Bearer ${org_tok.trim_space()}'
		}
	}
	return api_auth_header(data_dir)
}

fn headless_json_request(port int, method http.Method, path string, data string,
	prefer_async bool, operation_id string) !http.Response {
	mut header := http.new_header()
	header.set(.content_type, 'application/json')
	header.set(.accept, 'application/json')
	if prefer_async {
		header.set_custom('Prefer', 'respond-async')!
	}
	if operation_id.len > 0 {
		header.set_custom('X-Veasel-Operation-ID', operation_id)!
	}
	mut used := ''
	if authorization := headless_auth_header(default_data_dir()) {
		used = authorization
		header.set(.authorization, authorization)
	}
	response := headless_fetch(port, path, method, data, header)!
	// The token may have been rotated while this process held the old value:
	// re-read the file and retry exactly once if it now holds a different one.
	if response.status_code == 401 {
		if fresh := headless_auth_header(default_data_dir()) {
			if fresh != used {
				header.set(.authorization, fresh)
				return headless_fetch(port, path, method, data, header)
			}
		}
	}
	return response
}

fn headless_fetch(port int, path string, method http.Method, data string, header http.Header) !http.Response {
	base := headless_base_url(port)
	return http.fetch(
		url:           '${base}${path}'
		method:        method
		data:          data
		header:        header
		read_timeout:  headless_request_timeout
		write_timeout: headless_request_timeout
		// V's HTTP client treats zero retries as zero attempts. Keep one attempt;
		// message submission carries an operation UUID to prevent duplicate work.
		max_retries:   1
	)
}

fn headless_session_title(prompt string) string {
	first_line := prompt.all_before('\n').trim_space()
	if first_line.len == 0 {
		return 'Veasel Code task'
	}
	mut title := strings.new_builder(200)
	mut title_bytes := 0
	for character in first_line.runes() {
		encoded := character.str()
		if title_bytes + encoded.len > 200 {
			break
		}
		title.write_string(encoded)
		title_bytes += encoded.len
	}
	return title.str()
}

fn ensure_headless_session(port int, mut options HeadlessRunOptions) ! {
	if options.session_id.len == 0 {
		workspace := canonical_workspace_root(options.workspace) or {
			return error('--workspace must resolve to an existing directory')
		}
		title := headless_session_title(options.prompt)
		response := headless_json_request(port, .post, '/v1/sessions', json2.encode(SessionInput{
			title:     title
			directory: workspace
		}), false, '') or {
			return error('unable to create a session: ${err.msg()}')
		}
		if response.status_code != 201 {
			return error('unable to create a session (HTTP ${response.status_code})')
		}
		session := json2.decode[Session](response.body) or {
			return error('server returned an invalid session response')
		}
		options.session_id = session.id
	} else {
		response := headless_json_request(port, .get, '/v1/sessions/${options.session_id}', '', false, '') or {
			return error('unable to load session: ${err.msg()}')
		}
		if response.status_code != 200 {
			return error('session was not found (HTTP ${response.status_code})')
		}
	}
}

fn headless_completed_result(port int, session_id string, operation_id string,
	operation SessionOperation, trace_file string) !HeadlessRunResult {
	result_response := headless_json_request(port, .get,
		'/v1/sessions/${session_id}/operations/${operation_id}/result', '', false, '') or {
		return error('unable to read assistant result: ${err.msg()}')
	}
	if result_response.status_code != 200 {
		return error('unable to read assistant result (HTTP ${result_response.status_code})')
	}
	result := json2.decode[SessionOperationResult](result_response.body) or {
		return error('server returned an invalid assistant result')
	}
	if result.session_id != session_id || result.operation_id != operation_id {
		return error('server returned a result for a different operation')
	}
	if trace_file.len > 0 {
		if result.trajectory.len == 0 {
			return error('server completed the turn without an ATIF trajectory')
		}
		write_atif_trace_file(trace_file, result.trajectory)!
	}
	return HeadlessRunResult{
		session_id:     session_id
		operation_id:   operation_id
		status:         operation.status
		provider:       result.provider
		model:          result.model
		response:       result.content
		trace_file:     if trace_file.len > 0 { trace_file } else { '' }
		input_tokens:   if result.usage_reported { result.input_tokens } else { 0 }
		output_tokens:  if result.usage_reported { result.output_tokens } else { 0 }
		usage_reported: result.usage_reported
	}
}

fn write_atif_trace_file(path string, trajectory string) ! {
	temporary_path := '${path}.tmp-${uuid.new_v4().str()}'
	mut file := os.open_file(temporary_path, 'w', 0o600) or {
		return error('unable to write temporary ATIF trajectory: ${err.msg()}')
	}
	file.write_string(trajectory) or {
		file.close()
		os.rm(temporary_path) or {}
		return error('unable to write temporary ATIF trajectory: ${err.msg()}')
	}
	file.close()
	os.rename(temporary_path, path) or {
		os.rm(temporary_path) or {}
		return error('unable to publish ATIF trajectory at ${path}: ${err.msg()}')
	}
}

fn headless_failed_result(session_id string, operation_id string, message string) HeadlessRunResult {
	return HeadlessRunResult{
		session_id:   session_id
		operation_id: operation_id
		status:       'failed'
		error:        message
	}
}

fn run_headless_task(port int, options HeadlessRunOptions) HeadlessRunResult {
	session_id := options.session_id
	operation_id := uuid.new_v4().str()
	response := headless_json_request(port, .post, '/v1/sessions/${session_id}/messages', json2.encode(ChatMessageInput{
		content:         options.prompt
		collect_trace:   options.trace_file.len > 0
		autonomous:      options.autonomous
		non_interactive: true
		allow_tools:     options.allow_tools
		deny_tools:      options.deny_tools
		sandbox_edit:    options.sandbox_edit
		allow_mcp:       options.allow_mcp
		isolated:        options.isolated
		output_schema:   options.output_schema
	}), true, operation_id) or {
		return headless_failed_result(session_id, operation_id, 'unable to start model turn: ${err.msg()}')
	}
	if response.status_code != 202 {
		message := if response.body.len > 0 { response.body } else { 'empty response' }
		return headless_failed_result(session_id, operation_id,
			'unable to start model turn (HTTP ${response.status_code}): ${message}')
	}
	deadline := time.now().add(options.timeout)
	mut poll_interval := headless_poll_initial_interval
	mut unreachable_since := time.now()
	mut unreachable_active := false
	for time.now() < deadline {
		operation_response := headless_json_request(port, .get,
			'/v1/sessions/${session_id}/operations/${operation_id}', '', false, '') or {
			if !unreachable_active {
				unreachable_active = true
				unreachable_since = time.now()
			}
			if headless_unreachable_expired(unreachable_active, unreachable_since, time.now()) {
				return headless_failed_result(session_id, operation_id,
					'server unreachable while waiting for the model turn; it may have stopped, so inspect operation status before retrying')
			}
			time.sleep(poll_interval)
			poll_interval = headless_next_poll_interval(poll_interval)
			continue
		}
		unreachable_active = false
		if operation_response.status_code != 200 {
			return headless_failed_result(session_id, operation_id,
				'unable to read model turn state (HTTP ${operation_response.status_code})')
		}
		operation := json2.decode[SessionOperation](operation_response.body) or {
			return headless_failed_result(session_id, operation_id,
				'server returned an invalid operation response')
		}
		match operation.status {
			'completed' {
				return headless_completed_result(port, session_id, operation_id, operation, options.trace_file) or {
					headless_failed_result(session_id, operation_id, err.msg())
				}
			}
			'failed', 'cancelled', 'uncertain' {
				return headless_operation_result(port, session_id, operation_id, operation, options.trace_file)
			}
			'queued', 'running', 'cancelling' {
				time.sleep(poll_interval)
				poll_interval = headless_next_poll_interval(poll_interval)
			}
			else {
				return headless_failed_result(session_id, operation_id,
					'server returned an unknown model turn state')
			}
		}
	}
	cancel_response := headless_json_request(port, .post,
		'/v1/sessions/${session_id}/operations/${operation_id}/cancel', '', false, '') or { http.Response{} }
	// Cancellation races with provider completion. Re-read the durable operation
	// so a just-completed or failed task is not mislabeled as a timeout.
	operation_response := headless_json_request(port, .get,
		'/v1/sessions/${session_id}/operations/${operation_id}', '', false, '') or { http.Response{} }
	if operation_response.status_code == 200 {
		operation := json2.decode[SessionOperation](operation_response.body) or { SessionOperation{} }
		if operation.status == 'completed' {
			return headless_completed_result(port, session_id, operation_id, operation, options.trace_file) or {
				headless_failed_result(session_id, operation_id, err.msg())
			}
		}
		if operation.status in ['failed', 'cancelled', 'uncertain'] {
			return headless_operation_result(port, session_id, operation_id, operation, options.trace_file)
		}
	}
	if cancel_response.status_code != 202 {
		return HeadlessRunResult{
			session_id:   session_id
			operation_id: operation_id
			status:       'timed_out'
			error:        'headless wait limit exceeded; cancellation could not be confirmed, so inspect operation status before retrying'
		}
	}
	return HeadlessRunResult{
		session_id:   session_id
		operation_id: operation_id
		status:       'cancelling'
		error:        'headless wait limit exceeded; cancellation was requested when possible. A provider transport may take time to stop; inspect this session before retrying.'
	}
}

fn headless_operation_result(port int, session_id string, operation_id string,
	operation SessionOperation, trace_file string) HeadlessRunResult {
	mut written_trace := ''
	if trace_file.len > 0 && operation.status in ['failed', 'cancelled'] {
		response := headless_json_request(port, .get,
			'/v1/sessions/${session_id}/operations/${operation_id}/result', '', false, '') or {
			http.Response{}
		}
		if response.status_code == 200 {
			result := json2.decode[SessionOperationResult](response.body) or {
				SessionOperationResult{}
			}
			if result.trajectory.len > 0 {
				write_atif_trace_file(trace_file, result.trajectory) or {
					return HeadlessRunResult{
						session_id:   session_id
						operation_id: operation_id
						status:       'failed'
						error:        'unable to write partial ATIF trajectory: ${err.msg()}'
					}
				}
				written_trace = trace_file
			}
		}
	}
	return HeadlessRunResult{
		session_id:            session_id
		operation_id:          operation_id
		status:                operation.status
		provider:              operation.provider
		model:                 operation.model
		error:                 operation.error
		trace_file:            written_trace
		input_tokens:          if operation.usage_reported { operation.input_tokens } else { 0 }
		output_tokens:         if operation.usage_reported { operation.output_tokens } else { 0 }
		usage_reported:        operation.usage_reported
		cache_read_tokens:     if operation.cache_reported {
			operation.cache_read_tokens
		} else {
			0
		}
		cache_creation_tokens: if operation.cache_reported {
			operation.cache_creation_tokens
		} else {
			0
		}
		cache_reported:        operation.cache_reported
	}
}

fn format_headless_usage_summary(result HeadlessRunResult) string {
	mut parts := ['session ${result.session_id}']
	if result.provider.len > 0 || result.model.len > 0 {
		parts << '${result.provider} / ${result.model}'
	}
	if result.usage_reported {
		parts << '${result.input_tokens} in · ${result.output_tokens} out'
	}
	if result.cache_reported {
		parts << '${result.cache_read_tokens} cache read · ${result.cache_creation_tokens} cache write'
	}
	return parts.join(' · ')
}

fn attach_headless_session_usage(port int, mut result HeadlessRunResult) {
	if result.session_id.len == 0 {
		return
	}
	response := headless_json_request(port, .get, '/v1/sessions/${result.session_id}/usage',
		'', false, '') or { return }
	if response.status_code != 200 {
		return
	}
	summary := json2.decode[SessionUsageSummary](response.body) or { return }
	if summary.session_id != result.session_id {
		return
	}
	result.session_completed_turns = summary.completed_turns
	result.session_reported_turns = summary.reported_turns
	result.session_input_tokens = summary.input_tokens
	result.session_output_tokens = summary.output_tokens
	result.session_usage_reported = summary.usage_reported
	result.session_cache_read_tokens = summary.cache_read_tokens
	result.session_cache_creation_tokens = summary.cache_creation_tokens
	result.session_cache_reported = summary.cache_reported
}

fn print_headless_help() {
	println('Usage: veasel run --prompt <text> [options]\n\nOptions:\n  -p, --prompt <text>         Task instructions (required; max 1 MiB by default, raise with VEASEL_MAX_CHAT_INPUT_BYTES up to 64 MiB)\n  -w, --workspace <dir>       Workspace directory for a new session (default: current directory)\n      --session <uuid>        Continue an existing session instead of creating one\n      --timeout <secs>        Wait limit from 1 to 86400 seconds (default: 1800)\n      --trace-file <p>        Opt in to an ATIF v1.8 trace at this path (private file; partial on failure/cancellation)\n      --json                  Emit a machine-readable result\n      --autonomous            Execute edits and shell proposals without review (isolated sandboxes only)\n      --sandbox-edit          Allow workspace-confined edits without full shell autonomy\n      --allow-mcp             Permit configured session MCP tool calls in headless turns\n      --isolated              Skip host user plugins/skills/MCP servers for clean eval runs\n      --allow-tool <rule>     Allow matching tool rule (e.g. shell(git:*), read, mcp(srv:tool)); repeatable\n      --deny-tool <rule>      Deny matching tool rule (e.g. write(.env*), edit(.git/**)); repeatable\n      --output-schema <file>  Validate final assistant JSON response against this JSON schema file\n  -h, --help                  Show this help\n\nThe headless command uses the same local server and provider configuration as the TUI.\nIn default non-interactive ask mode, edits, shell commands, and MCP calls are withheld\nfrom the model because this command cannot collect per-operation approval unless\nexplicitly enabled via --sandbox-edit, --allow-mcp, --allow-tool, or --autonomous.\nExplicit deny rules and protected .git/** metadata paths always take precedence.\n--autonomous is a dangerous opt-in for disposable, externally sandboxed benchmark\nenvironments only. It requires VEASEL_ALLOW_AUTONOMOUS_EXECUTION=1 when the server starts;\nthat switch does not create a sandbox or restrict arbitrary shell access.\nATIF traces contain the model-visible conversation and tool I/O with credentials\nredacted; they may still include private instructions and source code. The owner-only output file is written only when\n--trace-file is explicitly supplied.\nWhen a provider reports token counts, --json includes them and the human summary prints them on stderr. Provider-reported prompt-cache counters appear only when the adapter saw cache fields; Veasel never invents cache hits or savings.')
}

fn validate_json_schema_definition(schema_json string) ! {
	if schema_json.len == 0 || schema_json.len > 256_000 {
		return error('output schema must contain 1 to 256000 bytes')
	}
	schema := json2.decode[map[string]json2.Any](schema_json) or {
		return error('output schema must be a valid JSON object')
	}
	if schema.len == 0 {
		return error('output schema must not be empty')
	}
	if raw_type := schema['type'] {
		if raw_type !is string {
			return error('output schema type must be a string')
		}
		t := raw_type as string
		if t !in ['object', 'array', 'string', 'number', 'integer', 'boolean', 'null'] {
			return error('unsupported output schema type "${t}"')
		}
	}
}

fn validate_json_against_schema(payload string, schema_json string) ! {
	schema := json2.decode[map[string]json2.Any](schema_json) or {
		return error('invalid output schema')
	}
	trimmed := payload.trim_space()
	value := json2.decode[json2.Any](trimmed) or {
		return error('assistant output does not match --output-schema: output is not valid JSON')
	}
	validate_json_value_against_schema(value, schema, '$')!
}

fn validate_json_value_against_schema(value json2.Any, schema map[string]json2.Any, path string) ! {
	if expected_type := schema['type'] {
		if expected_type is string {
			t := expected_type as string
			matches := match t {
				'object' { value is map[string]json2.Any }
				'array' { value is []json2.Any }
				'string' { value is string }
				'boolean' { value is bool }
				'number' { value is f64 || value is i64 || value is int }
				'integer' {
					match value {
						int, i64 { true }
						f64 { value == f64(i64(value)) }
						else { false }
					}
				}
				'null' { value is json2.Null }
				else { false }
			}
			if !matches {
				return error('schema validation failed at ${path}: expected ${t}')
			}
		}
	}
	if raw_enum := schema['enum'] {
		if raw_enum is []json2.Any {
			mut found := false
			encoded_val := json2.encode(value)
			for item in raw_enum {
				if json2.encode(item) == encoded_val {
					found = true
					break
				}
			}
			if !found {
				return error('schema validation failed at ${path}: value not in enum')
			}
		}
	}
	if value is map[string]json2.Any {
		obj := value as map[string]json2.Any
		if raw_required := schema['required'] {
			if raw_required is []json2.Any {
				for req in raw_required {
					if req is string {
						key := req as string
						if key !in obj {
							return error('schema validation failed at ${path}: missing required property "${key}"')
						}
					}
				}
			}
		}
		mut props := map[string]json2.Any{}
		if raw_props := schema['properties'] {
			if raw_props is map[string]json2.Any {
				props = raw_props.clone()
			}
		}
		if raw_additional := schema['additionalProperties'] {
			if raw_additional is bool && !(raw_additional as bool) {
				for key, _ in obj {
					if key !in props {
						return error('schema validation failed at ${path}: unexpected property "${key}"')
					}
				}
			}
		}
		for key, sub_schema in props {
			if key in obj && sub_schema is map[string]json2.Any {
				validate_json_value_against_schema(obj[key] or { json2.null },
					sub_schema as map[string]json2.Any, '${path}.${key}')!
			}
		}
	} else if value is []json2.Any {
		if raw_items := schema['items'] {
			if raw_items is map[string]json2.Any {
				item_schema := raw_items as map[string]json2.Any
				for i, elem in value as []json2.Any {
					validate_json_value_against_schema(elem, item_schema, '${path}[${i}]')!
				}
			}
		}
	}
}

// The single shape every pre-turn --json failure must take, so stdout is
// always one parseable result even when the backend cannot start.
fn headless_failure_result(session_id string, message string) HeadlessRunResult {
	return HeadlessRunResult{
		session_id: session_id
		status:     'failed'
		error:      message
	}
}

fn execute_headless_command(port int, args []string) {
	options := parse_headless_run_args(args, os.getwd()) or {
		if err.msg() == 'help' {
			print_headless_help()
			return
		}
		eprintln('veasel: ${err.msg()}')
		print_headless_help()
		exit(2)
	}
	if options.autonomous {
		os.setenv('VEASEL_ALLOW_AUTONOMOUS_EXECUTION', '1', true)
	}
	if options.sandbox_edit {
		os.setenv('VEASEL_ALLOW_AUTO_EDIT', '1', true)
	}
	if options.server_url.len > 0 {
		os.setenv('VEASEL_SERVER_URL', options.server_url, true)
	}
	remote_server := (os.getenv_opt('VEASEL_SERVER_URL') or { '' }).trim_space()
	if remote_server.len == 0 {
		ensure_backend(port, '') or {
			if options.json {
				println(json2.encode(headless_failure_result(options.session_id, err.msg())))
			} else {
				eprintln('veasel: ${err.msg()}')
			}
			exit(1)
		}
	}
	mut prepared_options := options
	ensure_headless_session(port, mut prepared_options) or {
		if options.json {
			println(json2.encode(headless_failure_result(options.session_id, err.msg())))
		} else {
			eprintln('veasel: ${err.msg()}')
		}
		exit(1)
	}
	mut result := run_headless_task(port, prepared_options)
	if options.json {
		attach_headless_session_usage(port, mut result)
		println(json2.encode(result))
	} else if result.status != 'completed' {
		eprintln('veasel: model turn ${result.status}: ${result.error}\n${format_headless_usage_summary(result)} · operation ${result.operation_id}')
		exit(1)
	} else {
		println(result.response)
		eprintln(format_headless_usage_summary(result))
	}
	if result.status != 'completed' {
		exit(1)
	}
}
