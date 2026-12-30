module main

import json2

// Declarative external coding harness adapters (Antigravity CLI `agy`,
// Cursor Agent, GitHub Copilot CLI, Pi, Goose, Aider, Qwen Code). All
// command-line builders return explicit argv slices (never shell command
// strings) and fail closed on unsafe inputs or unsupported permission modes.
// All parsers are pure and fixture-testable without invoking live CLIs.

pub struct ExternalHarnessEvent {
pub:
	kind           string // init|text_delta|assistant_text|tool_use|tool_result|result|error|other
	session_id     string
	model          string
	text           string
	tool_id        string
	tool_name      string
	outcome        string // completed|failed
	usage          ProviderUsage
	usage_reported bool
}

pub struct ExternalHarnessTurnOutput {
pub:
	events         []ExternalHarnessEvent
	text           string
	outcome        string // completed|failed
	session_id     string
	model          string
	usage          ProviderUsage
	usage_reported bool
}

// is_safe_cli_model_id rejects flag-like prefixes, whitespace, NUL bytes, and
// shell metacharacters so model identifiers can never be misinterpreted as
// flags or injected commands.
pub fn is_safe_cli_model_id(model string) bool {
	if model.len == 0 || model.len > 128 || model.starts_with('-') {
		return false
	}
	for ch in model {
		if !((ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`)
			|| (ch >= `0` && ch <= `9`) || ch in [`-`, `_`, `.`, `/`, `:`, `@`]) {
			return false
		}
	}
	return true
}

// is_safe_cli_prompt rejects empty prompts and embedded NUL bytes. Prompts are
// always passed as discrete argv elements, never through a shell.
pub fn is_safe_cli_prompt(prompt string) bool {
	return prompt.trim_space().len > 0 && !prompt.contains('\0')
}

// agy_permission_mode_args maps Veasel permission modes to Antigravity CLI (`agy`) flags.
// `ask` and unknown modes omit `--mode` (fail closed without `--approval-mode default`).
pub fn agy_permission_mode_args(permission_mode string) []string {
	return match permission_mode {
		'bypass' { ['--dangerously-skip-permissions'] }
		'accept-edits' { ['--mode', 'accept-edits'] }
		'plan' { ['--mode', 'plan'] }
		else { []string{} }
	}
}

// agy_cli_args builds argv (without the binary name) for Antigravity CLI headless
// stream-json mode (`agy -p <prompt> --output-format stream-json ...`).
// Prompt is passed on argv using default text input format (`--input-format stream-json`
// reads prompts from stdin and rejects `-p`).
pub fn agy_cli_args(prompt string, permission_mode string, model string,
	resume_session_id string) ![]string {
	if !is_safe_cli_prompt(prompt) {
		return error('agy requires a non-empty prompt without NUL bytes')
	}
	mut args := [
		'-p',
		prompt,
		'--output-format',
		'stream-json',
	]
	args << agy_permission_mode_args(permission_mode)
	if model.len > 0 && model != 'default' {
		if !is_safe_cli_model_id(model) {
			return error('refusing unsafe agy model id: ${model}')
		}
		args << '--model'
		args << model
	}
	if resume_session_id.len > 0 {
		if !is_safe_cli_session_id(resume_session_id) {
			return error('refusing unsafe agy session id')
		}
		args << '--resume'
		args << resume_session_id
	}
	return args
}

// cursor_permission_mode_args maps Veasel permission modes to Cursor Agent CLI flags.
// Unsupported modes fail closed.
pub fn cursor_permission_mode_args(permission_mode string) ![]string {
	return match permission_mode {
		'ask' { ['--mode', 'ask'] }
		'plan' { ['--mode', 'plan'] }
		'bypass' { ['-f'] }
		else { error('Cursor Agent does not support permission mode "${permission_mode}"') }
	}
}

// cursor_cli_args builds argv (without the binary name) for Cursor Agent
// (`cursor-agent -p --output-format stream-json --stream-partial-output ... <prompt>`).
pub fn cursor_cli_args(prompt string, permission_mode string, model string,
	resume_session_id string) ![]string {
	if !is_safe_cli_prompt(prompt) {
		return error('cursor-agent requires a non-empty prompt without NUL bytes')
	}
	mut args := [
		'-p',
		'--output-format',
		'stream-json',
		'--stream-partial-output',
	]
	args << cursor_permission_mode_args(permission_mode)!
	if model.len > 0 && model != 'default' {
		if !is_safe_cli_model_id(model) {
			return error('refusing unsafe cursor-agent model id: ${model}')
		}
		args << '--model'
		args << model
	}
	if resume_session_id.len > 0 {
		if !is_safe_cli_session_id(resume_session_id) {
			return error('refusing unsafe cursor-agent session id')
		}
		args << '--resume'
		args << resume_session_id
	}
	args << prompt
	return args
}

// copilot_cli_args builds argv (without the binary name) for GitHub Copilot CLI
// (`copilot -p <prompt>` or `gh copilot -p <prompt>`). Unknown permission modes
// fail closed without granting tool bypass.
pub fn copilot_cli_args(binary string, prompt string, permission_mode string,
	model string) ![]string {
	return copilot_cli_args_with_options(binary, prompt, permission_mode, model, []string{},
		[]string{}, []string{})
}

fn copilot_is_safe_scoped_rule(raw string) bool {
	trimmed := raw.trim_space()
	if trimmed.len == 0 || trimmed.len > 256 || trimmed.contains('\0') {
		return false
	}
	lower := trimmed.to_lower()
	// Never allow bare wildcard or broad unscoped shell/url/path bypasses via scoped rule forwarding.
	if lower in ['*', 'shell', 'shell(*)', 'shell(*:*)', 'url', 'url(*)', 'write(*)'] {
		return false
	}
	return true
}

fn copilot_scoped_permission_flags(permission_mode string, add_dirs []string, allow_tools []string, deny_tools []string) []string {
	mut args := []string{}
	for raw_dir in add_dirs {
		dir := raw_dir.trim_space()
		if dir.len > 0 && !dir.contains('\0') {
			args << '--add-dir'
			args << dir
		}
	}
	if permission_mode == 'plan' {
		args << ['--allow-tool', 'read', '--deny-tool', 'write', '--deny-tool', 'shell']
	} else if permission_mode == 'accept-edits' {
		args << ['--allow-tool', 'write', '--allow-tool', 'read', '--deny-tool', 'write(.env*)',
			'--deny-tool', 'write(.git/**)']
	}
	for raw_allow in allow_tools {
		if copilot_is_safe_scoped_rule(raw_allow) {
			args << ['--allow-tool', raw_allow.trim_space()]
		}
	}
	for raw_deny in deny_tools {
		trimmed := raw_deny.trim_space()
		if trimmed.len > 0 && trimmed.len <= 256 && !trimmed.contains('\0') {
			args << ['--deny-tool', trimmed]
		}
	}
	return args
}

pub fn copilot_cli_args_with_options(binary string, prompt string, permission_mode string,
	model string, add_dirs []string, allow_tools []string, deny_tools []string) ![]string {
	if !is_safe_cli_prompt(prompt) {
		return error('copilot-cli requires a non-empty prompt without NUL bytes')
	}
	mut args := []string{}
	if binary == 'gh' {
		args << 'copilot'
	}
	args << '-p'
	args << prompt
	if permission_mode == 'bypass' {
		args << '--allow-all-tools'
	} else if binary != 'gh' {
		args << copilot_scoped_permission_flags(permission_mode, add_dirs, allow_tools,
			deny_tools)
	}
	if model.len > 0 && model != 'default' {
		if !is_safe_cli_model_id(model) {
			return error('refusing unsafe copilot-cli model id: ${model}')
		}
		args << '--model'
		args << model
	}
	return args
}

// pi_cli_args builds argv (without the binary name) for Pi (`earendil-works/pi`)
// in headless JSONL mode (`pi --mode json -p <prompt>`).
pub fn pi_cli_args(prompt string, model string, resume_session_id string) ![]string {
	if !is_safe_cli_prompt(prompt) {
		return error('pi requires a non-empty prompt without NUL bytes')
	}
	mut args := [
		'--mode',
		'json',
		'-p',
		prompt,
	]
	if model.len > 0 && model != 'default' {
		if !is_safe_cli_model_id(model) {
			return error('refusing unsafe pi model id: ${model}')
		}
		args << '--model'
		args << model
	}
	if resume_session_id.len > 0 {
		if !is_safe_cli_session_id(resume_session_id) {
			return error('refusing unsafe pi session id')
		}
		args << '--session'
		args << resume_session_id
	}
	return args
}

// goose_cli_env returns the environment variables for Goose permission mode.
// Unknown modes fail closed to GOOSE_MODE=approve.
pub fn goose_cli_env(permission_mode string) map[string]string {
	mode := if permission_mode == 'bypass' { 'auto' } else { 'approve' }
	return {
		'GOOSE_MODE': mode
	}
}

pub fn goose_cli_env_with_model(permission_mode string, model string) map[string]string {
	mut env := goose_cli_env(permission_mode)
	if model.len > 0 && model != 'default' && is_safe_cli_model_id(model) {
		env['GOOSE_MODEL'] = model
	}
	return env
}

// goose_cli_args builds argv (without the binary name) for Goose
// (`goose run --text <prompt> --output-format stream-json`).
pub fn goose_cli_args(prompt string, resume_session_id string) ![]string {
	if !is_safe_cli_prompt(prompt) {
		return error('goose requires a non-empty prompt without NUL bytes')
	}
	mut args := [
		'run',
		'--text',
		prompt,
		'--output-format',
		'stream-json',
	]
	if resume_session_id.len > 0 {
		if !is_safe_cli_session_id(resume_session_id) {
			return error('refusing unsafe goose session id')
		}
		args << '--name'
		args << resume_session_id
		args << '--resume'
	} else {
		args << '--no-session'
	}
	return args
}

// aider_cli_args builds argv (without the binary name) for Aider headless
// non-committing mode (`aider --message <prompt> --no-auto-commits ...`).
// Unknown permission modes fail closed with `--no-yes-always`.
pub fn aider_cli_args(prompt string, permission_mode string, model string) ![]string {
	if !is_safe_cli_prompt(prompt) {
		return error('aider requires a non-empty prompt without NUL bytes')
	}
	mut args := [
		'--message',
		prompt,
		'--no-auto-commits',
		'--no-stream',
	]
	if permission_mode == 'bypass' {
		args << '--yes-always'
	} else {
		args << '--no-yes-always'
	}
	if model.len > 0 && model != 'default' {
		if !is_safe_cli_model_id(model) {
			return error('refusing unsafe aider model id: ${model}')
		}
		args << '--model'
		args << model
	}
	return args
}

// qwen_cli_args builds argv (without the binary name) for Qwen Code headless
// stream-json mode (`qwen -p <prompt> --output-format stream-json`).
// Unknown permission modes fail closed without `--yolo`.
pub fn qwen_cli_args(prompt string, permission_mode string, model string) ![]string {
	if !is_safe_cli_prompt(prompt) {
		return error('qwen-code requires a non-empty prompt without NUL bytes')
	}
	mut args := [
		'-p',
		prompt,
		'--output-format',
		'stream-json',
	]
	if permission_mode == 'bypass' {
		args << '--yolo'
	}
	if model.len > 0 && model != 'default' {
		if !is_safe_cli_model_id(model) {
			return error('refusing unsafe qwen-code model id: ${model}')
		}
		args << '--model'
		args << model
	}
	return args
}

// external_harness_args validates the descriptor and permission mode against
// the fail-closed registry and builds the argv for any supported external
// harness adapter.
pub fn external_harness_args(harness_id string, binary string, prompt string,
	permission_mode string, model string, resume_session_id string) ![]string {
	spec := provider_cli_by_id(harness_id) or {
		return error('unknown installed-CLI provider: ${harness_id}')
	}
	if spec.launch_blocked_reason.len > 0 {
		return error(spec.launch_blocked_reason)
	}
	if permission_mode !in spec.permission_modes {
		return error('${spec.name} does not support permission mode "${permission_mode}"')
	}
	return match spec.id {
		'agy' { agy_cli_args(prompt, permission_mode, model, resume_session_id)! }
		'cursor-agent' { cursor_cli_args(prompt, permission_mode, model, resume_session_id)! }
		'copilot-cli' { copilot_cli_args(binary, prompt, permission_mode, model)! }
		'pi' { pi_cli_args(prompt, model, resume_session_id)! }
		'goose' { goose_cli_args(prompt, resume_session_id)! }
		'aider' { aider_cli_args(prompt, permission_mode, model)! }
		'qwen-code' { qwen_cli_args(prompt, permission_mode, model)! }
		else { return error('external harness argv builder does not handle provider: ${spec.id}') }
	}
}

pub fn external_harness_args_with_effort(harness_id string, binary string, prompt string,
	permission_mode string, model string, resume_session_id string, reasoning_effort string) ![]string {
	mut args := external_harness_args(harness_id, binary, prompt, permission_mode, model,
		resume_session_id)!
	effort_args := cli_external_effort_args(harness_id, reasoning_effort)
	if effort_args.len > 0 {
		args << effort_args
	}
	return args
}

fn external_json_string(values map[string]json2.Any, key string) string {
	if value := values[key] {
		if value is string {
			return value
		}
	}
	return ''
}

fn external_json_bool(values map[string]json2.Any, key string) bool {
	if value := values[key] {
		if value is bool {
			return value
		}
	}
	return false
}

fn external_json_map(values map[string]json2.Any, key string) map[string]json2.Any {
	if value := values[key] {
		if value is map[string]json2.Any {
			return value
		}
	}
	return map[string]json2.Any{}
}

fn external_json_i64(values map[string]json2.Any, key string) i64 {
	return i64(provider_usage_amount_from_map(values, key) or { 0 })
}

// parse_agy_cli_line parses one NDJSON line from `agy --output-format stream-json`.
// Malformed lines and unknown frames return kind='other', never errors.
pub fn parse_agy_cli_line(line string) ExternalHarnessEvent {
	trimmed := line.trim_space()
	if trimmed.len == 0 {
		return ExternalHarnessEvent{
			kind: 'other'
		}
	}
	frame := json2.decode[map[string]json2.Any](trimmed) or {
		return ExternalHarnessEvent{
			kind: 'other'
		}
	}
	ev_name := external_json_string(frame, 'event')
	if ev_name.len > 0 {
		match ev_name {
			'init' {
				return ExternalHarnessEvent{
					kind:       'init'
					session_id: external_json_string(frame, 'conversation_id')
				}
			}
			'step_update' {
				su := external_json_map(frame, 'step_update')
				if external_json_string(su, 'step_type') == 'agent_response' {
					delta := external_json_string(su, 'text_delta')
					if delta.len > 0 {
						return ExternalHarnessEvent{
							kind:       'text_delta'
							session_id: external_json_string(su, 'conversation_id')
							text:       delta
						}
					}
				}
				return ExternalHarnessEvent{
					kind: 'other'
				}
			}
			'result' {
				res := external_json_map(frame, 'result')
				status := external_json_string(res, 'status').to_lower()
				failed := status.len > 0 && status !in ['success', 'completed', 'ok']
				mut event := ExternalHarnessEvent{
					kind:       'result'
					session_id: external_json_string(res, 'conversation_id')
					outcome:    if failed { 'failed' } else { 'completed' }
					text:       external_json_string(res, 'response')
				}
				if _ := res['usage'] {
					usage := external_json_map(res, 'usage')
					event = ExternalHarnessEvent{
						...event
						usage_reported: true
						usage:          ProviderUsage{
							input_tokens:      external_json_i64(usage, 'input_tokens')
							output_tokens:     external_json_i64(usage, 'output_tokens')
							cache_read_tokens: external_json_i64(usage, 'cache_read_tokens')
							cache_reported:    'cache_read_tokens' in usage
							reported:          true
						}
					}
				}
				return event
			}
			'error' {
				return ExternalHarnessEvent{
					kind:    'error'
					outcome: 'failed'
					text:    external_json_string(frame, 'message')
				}
			}
			else {}
		}
	}
	match external_json_string(frame, 'type') {
		'system' {
			if external_json_string(frame, 'subtype') == 'init' {
				return ExternalHarnessEvent{
					kind:       'init'
					session_id: external_json_string(frame, 'session_id')
					model:      external_json_string(frame, 'model')
				}
			}
		}
		'init' {
			return ExternalHarnessEvent{
				kind:       'init'
				session_id: external_json_string(frame, 'session_id')
				model:      external_json_string(frame, 'model')
			}
		}
		'assistant' {
			message := external_json_map(frame, 'message')
			if content := message['content'] {
				if content is []json2.Any {
					mut text_parts := []string{}
					for entry in content {
						if entry is map[string]json2.Any {
							if external_json_string(entry, 'type') == 'tool_use' {
								return ExternalHarnessEvent{
									kind:      'tool_use'
									tool_id:   external_json_string(entry, 'id')
									tool_name: external_json_string(entry, 'name')
								}
							}
							if external_json_string(entry, 'type') == 'text' {
								text_parts << external_json_string(entry, 'text')
							}
						}
					}
					if text_parts.len > 0 {
						return ExternalHarnessEvent{
							kind: 'assistant_text'
							text: text_parts.join('')
						}
					}
				}
			}
		}
		'message' {
			if external_json_string(frame, 'role') == 'assistant' {
				content := external_json_string(frame, 'content')
				if content.len > 0 {
					return ExternalHarnessEvent{
						kind: if external_json_bool(frame, 'delta') {
							'text_delta'
						} else {
							'assistant_text'
						}
						text: content
					}
				}
			}
		}
		'tool_use' {
			return ExternalHarnessEvent{
				kind:      'tool_use'
				tool_id:   external_json_string(frame, 'tool_id')
				tool_name: external_json_string(frame, 'tool_name')
			}
		}
		'tool_result' {
			return ExternalHarnessEvent{
				kind:    'tool_result'
				tool_id: external_json_string(frame, 'tool_id')
				outcome: external_json_string(frame, 'status')
			}
		}
		'result' {
			subtype := external_json_string(frame, 'subtype')
			status := external_json_string(frame, 'status')
			failed := (subtype.len > 0 && subtype != 'success')
				|| (status.len > 0 && status != 'success')
			outcome := if failed { 'failed' } else { 'completed' }
			response_text := external_json_string(frame, 'response')
			result_text := external_json_string(frame, 'result')
			mut event := ExternalHarnessEvent{
				kind:       'result'
				session_id: external_json_string(frame, 'session_id')
				outcome:    outcome
				text:       if response_text.len > 0 { response_text } else { result_text }
			}
			if _ := frame['stats'] {
				stats := external_json_map(frame, 'stats')
				event = ExternalHarnessEvent{
					...event
					usage_reported: true
					usage:          ProviderUsage{
						input_tokens:      external_json_i64(stats, 'input_tokens')
						output_tokens:     external_json_i64(stats, 'output_tokens')
						cache_read_tokens: external_json_i64(stats, 'cached')
						cache_reported:    'cached' in stats
						reported:          true
					}
				}
			} else if _ := frame['usage'] {
				usage := external_json_map(frame, 'usage')
				event = ExternalHarnessEvent{
					...event
					usage_reported: true
					usage:          ProviderUsage{
						input_tokens:      external_json_i64(usage, 'input_tokens')
						output_tokens:     external_json_i64(usage, 'output_tokens')
						cache_read_tokens: external_json_i64(usage, 'cache_read_input_tokens')
						cache_reported:    'cache_read_input_tokens' in usage
						reported:          true
					}
				}
			}
			return event
		}
		'error' {
			return ExternalHarnessEvent{
				kind:    'error'
				outcome: 'failed'
				text:    external_json_string(frame, 'message')
			}
		}
		else {}
	}
	return ExternalHarnessEvent{
		kind: 'other'
	}
}

// parse_cursor_cli_line parses one NDJSON line from `cursor-agent -p --output-format stream-json --stream-partial-output`.
pub fn parse_cursor_cli_line(line string) ExternalHarnessEvent {
	trimmed := line.trim_space()
	if trimmed.len == 0 {
		return ExternalHarnessEvent{
			kind: 'other'
		}
	}
	frame := json2.decode[map[string]json2.Any](trimmed) or {
		return ExternalHarnessEvent{
			kind: 'other'
		}
	}
	match external_json_string(frame, 'type') {
		'system' {
			if external_json_string(frame, 'subtype') == 'init' {
				return ExternalHarnessEvent{
					kind:       'init'
					session_id: external_json_string(frame, 'session_id')
					model:      external_json_string(frame, 'model')
				}
			}
		}
		'init' {
			return ExternalHarnessEvent{
				kind:       'init'
				session_id: external_json_string(frame, 'session_id')
				model:      external_json_string(frame, 'model')
			}
		}
		'assistant' {
			message := external_json_map(frame, 'message')
			mut text_parts := []string{}
			if content := message['content'] {
				if content is []json2.Any {
					for entry in content {
						if entry is map[string]json2.Any {
							if external_json_string(entry, 'type') == 'text' {
								text_parts << external_json_string(entry, 'text')
							}
						}
					}
				} else if content is string {
					text_parts << content
				}
			}
			joined := text_parts.join('')
			if joined.len > 0 {
				is_partial := external_json_bool(frame, 'delta')
					|| external_json_string(frame, 'subtype') == 'delta'
					|| external_json_string(frame, 'timestamp_ms').len > 0
				return ExternalHarnessEvent{
					kind: if is_partial { 'text_delta' } else { 'assistant_text' }
					text: joined
				}
			}
		}
		'tool_call', 'tool_use' {
			subtype := external_json_string(frame, 'subtype')
			if subtype == 'completed' {
				return ExternalHarnessEvent{
					kind:    'tool_result'
					tool_id: external_json_string(frame, 'call_id')
					outcome: 'completed'
				}
			}
			tool_name := external_json_string(frame, 'tool_name')
			return ExternalHarnessEvent{
				kind:      'tool_use'
				tool_id:   external_json_string(frame, 'call_id')
				tool_name: if tool_name.len > 0 {
					tool_name
				} else {
					external_json_string(frame, 'name')
				}
			}
		}
		'result' {
			subtype := external_json_string(frame, 'subtype')
			status := external_json_string(frame, 'status')
			is_err := external_json_bool(frame, 'is_error')
			failed := is_err || (subtype.len > 0 && subtype != 'success')
				|| (status.len > 0 && status != 'success')
			res_text := external_json_string(frame, 'result')
			return ExternalHarnessEvent{
				kind:       'result'
				session_id: external_json_string(frame, 'session_id')
				outcome:    if failed { 'failed' } else { 'completed' }
				text:       if res_text.len > 0 {
					res_text
				} else {
					external_json_string(frame, 'response')
				}
			}
		}
		'error' {
			return ExternalHarnessEvent{
				kind:    'error'
				outcome: 'failed'
				text:    external_json_string(frame, 'message')
			}
		}
		else {}
	}
	return ExternalHarnessEvent{
		kind: 'other'
	}
}

// parse_pi_cli_line parses one JSONL event from `pi --mode json`.
pub fn parse_pi_cli_line(line string) ExternalHarnessEvent {
	trimmed := line.trim_space()
	if trimmed.len == 0 {
		return ExternalHarnessEvent{
			kind: 'other'
		}
	}
	frame := json2.decode[map[string]json2.Any](trimmed) or {
		return ExternalHarnessEvent{
			kind: 'other'
		}
	}
	match external_json_string(frame, 'type') {
		'session' {
			return ExternalHarnessEvent{
				kind:       'init'
				session_id: external_json_string(frame, 'id')
			}
		}
		'message_update' {
			ev := external_json_map(frame, 'assistantMessageEvent')
			if external_json_string(ev, 'type') == 'text_delta' {
				return ExternalHarnessEvent{
					kind: 'text_delta'
					text: external_json_string(ev, 'delta')
				}
			}
		}
		'tool_execution_start' {
			return ExternalHarnessEvent{
				kind:      'tool_use'
				tool_id:   external_json_string(frame, 'toolCallId')
				tool_name: external_json_string(frame, 'toolName')
			}
		}
		'tool_execution_end' {
			return ExternalHarnessEvent{
				kind:    'tool_result'
				tool_id: external_json_string(frame, 'toolCallId')
				outcome: if external_json_bool(frame, 'isError') { 'failed' } else { 'completed' }
			}
		}
		'message_end' {
			message := external_json_map(frame, 'message')
			if external_json_string(message, 'role') == 'assistant' {
				mut text_parts := []string{}
				if content := message['content'] {
					if content is []json2.Any {
						for entry in content {
							if entry is map[string]json2.Any {
								if external_json_string(entry, 'type') == 'text' {
									text_parts << external_json_string(entry, 'text')
								}
							}
						}
					}
				}
				mut event := ExternalHarnessEvent{
					kind:  'assistant_text'
					model: external_json_string(message, 'model')
					text:  text_parts.join('')
				}
				if _ := message['usage'] {
					usage := external_json_map(message, 'usage')
					event = ExternalHarnessEvent{
						...event
						usage_reported: true
						usage:          ProviderUsage{
							input_tokens:      external_json_i64(usage, 'input')
							output_tokens:     external_json_i64(usage, 'output')
							cache_read_tokens: external_json_i64(usage, 'cacheRead')
							cache_reported:    'cacheRead' in usage
							reported:          true
						}
					}
				}
				return event
			}
		}
		'agent_end' {
			return ExternalHarnessEvent{
				kind:    'result'
				outcome: 'completed'
			}
		}
		'error' {
			return ExternalHarnessEvent{
				kind:    'error'
				outcome: 'failed'
				text:    external_json_string(frame, 'message')
			}
		}
		else {}
	}
	return ExternalHarnessEvent{
		kind: 'other'
	}
}

// parse_goose_cli_line parses one NDJSON line from `goose run --output-format stream-json`.
pub fn parse_goose_cli_line(line string) ExternalHarnessEvent {
	trimmed := line.trim_space()
	if trimmed.len == 0 {
		return ExternalHarnessEvent{
			kind: 'other'
		}
	}
	frame := json2.decode[map[string]json2.Any](trimmed) or {
		return ExternalHarnessEvent{
			kind: 'other'
		}
	}
	match external_json_string(frame, 'type') {
		'message' {
			message := external_json_map(frame, 'message')
			if external_json_string(message, 'role') == 'assistant' {
				if content := message['content'] {
					if content is []json2.Any {
						mut text_parts := []string{}
						for entry in content {
							if entry is map[string]json2.Any {
								entry_type := external_json_string(entry, 'type')
								if entry_type == 'toolRequest' {
									tool_call := external_json_map(entry, 'toolCall')
									value := external_json_map(tool_call, 'value')
									return ExternalHarnessEvent{
										kind:      'tool_use'
										tool_id:   external_json_string(entry, 'id')
										tool_name: external_json_string(value, 'name')
									}
								}
								if entry_type == 'text' {
									text_parts << external_json_string(entry, 'text')
								}
							}
						}
						if text_parts.len > 0 {
							return ExternalHarnessEvent{
								kind: 'assistant_text'
								text: text_parts.join('')
							}
						}
					}
				}
			}
		}
		'complete' {
			return ExternalHarnessEvent{
				kind:    'result'
				outcome: 'completed'
			}
		}
		'error' {
			msg := external_json_string(frame, 'error')
			return ExternalHarnessEvent{
				kind:    'error'
				outcome: 'failed'
				text:    if msg.len > 0 { msg } else { external_json_string(frame, 'message') }
			}
		}
		else {}
	}
	return ExternalHarnessEvent{
		kind: 'other'
	}
}

// parse_qwen_cli_line parses one NDJSON line from `qwen -p ... --output-format stream-json`.
pub fn parse_qwen_cli_line(line string) ExternalHarnessEvent {
	trimmed := line.trim_space()
	if trimmed.len == 0 {
		return ExternalHarnessEvent{
			kind: 'other'
		}
	}
	frame := json2.decode[map[string]json2.Any](trimmed) or {
		return ExternalHarnessEvent{
			kind: 'other'
		}
	}
	match external_json_string(frame, 'type') {
		'system' {
			if external_json_string(frame, 'subtype') == 'init' {
				return ExternalHarnessEvent{
					kind:       'init'
					session_id: external_json_string(frame, 'session_id')
					model:      external_json_string(frame, 'model')
				}
			}
		}
		'init' {
			return ExternalHarnessEvent{
				kind:       'init'
				session_id: external_json_string(frame, 'session_id')
				model:      external_json_string(frame, 'model')
			}
		}
		'assistant' {
			message := external_json_map(frame, 'message')
			if content := message['content'] {
				if content is []json2.Any {
					mut text_parts := []string{}
					for entry in content {
						if entry is map[string]json2.Any {
							if external_json_string(entry, 'type') == 'tool_use' {
								return ExternalHarnessEvent{
									kind:      'tool_use'
									tool_id:   external_json_string(entry, 'id')
									tool_name: external_json_string(entry, 'name')
								}
							}
							if external_json_string(entry, 'type') == 'text' {
								text_parts << external_json_string(entry, 'text')
							}
						}
					}
					if text_parts.len > 0 {
						return ExternalHarnessEvent{
							kind: 'assistant_text'
							text: text_parts.join('')
						}
					}
				}
			}
		}
		'message' {
			if external_json_string(frame, 'role') == 'assistant' {
				content := external_json_string(frame, 'content')
				if content.len > 0 {
					return ExternalHarnessEvent{
						kind: if external_json_bool(frame, 'delta') {
							'text_delta'
						} else {
							'assistant_text'
						}
						text: content
					}
				}
			}
		}
		'result' {
			subtype := external_json_string(frame, 'subtype')
			status := external_json_string(frame, 'status')
			failed := (subtype.len > 0 && subtype != 'success')
				|| (status.len > 0 && status != 'success')
			mut event := ExternalHarnessEvent{
				kind:       'result'
				session_id: external_json_string(frame, 'session_id')
				outcome:    if failed { 'failed' } else { 'completed' }
				text:       external_json_string(frame, 'result')
			}
			if _ := frame['usage'] {
				usage := external_json_map(frame, 'usage')
				event = ExternalHarnessEvent{
					...event
					usage_reported: true
					usage:          ProviderUsage{
						input_tokens:  external_json_i64(usage, 'input_tokens')
						output_tokens: external_json_i64(usage, 'output_tokens')
						reported:      true
					}
				}
			}
			return event
		}
		'error' {
			return ExternalHarnessEvent{
				kind:    'error'
				outcome: 'failed'
				text:    external_json_string(frame, 'message')
			}
		}
		else {}
	}
	return ExternalHarnessEvent{
		kind: 'other'
	}
}

fn strip_ansi_escapes(input string) string {
	mut out := []u8{cap: input.len}
	mut i := 0
	for i < input.len {
		if input[i] == 0x1b && i + 1 < input.len && input[i + 1] == `[` {
			i += 2
			for i < input.len && !((input[i] >= `A` && input[i] <= `Z`)
				|| (input[i] >= `a` && input[i] <= `z`)) {
				i++
			}
			if i < input.len {
				i++
			}
			continue
		}
		out << input[i]
		i++
	}
	return out.bytestr()
}

// parse_copilot_cli_output parses headless GitHub Copilot CLI output.
pub fn parse_copilot_cli_output(stdout string, stderr string, exit_code int) ExternalHarnessEvent {
	clean_stdout := strip_ansi_escapes(stdout).trim_space()
	clean_stderr := strip_ansi_escapes(stderr).trim_space()
	if exit_code != 0 {
		return ExternalHarnessEvent{
			kind:    'result'
			outcome: 'failed'
			text:    if clean_stderr.len > 0 { clean_stderr } else { clean_stdout }
		}
	}
	return ExternalHarnessEvent{
		kind:    'result'
		outcome: 'completed'
		text:    clean_stdout
	}
}

// parse_aider_cli_output parses headless Aider output, stripping ANSI codes.
pub fn parse_aider_cli_output(stdout string, stderr string, exit_code int) ExternalHarnessEvent {
	clean_stdout := strip_ansi_escapes(stdout).trim_space()
	clean_stderr := strip_ansi_escapes(stderr).trim_space()
	if exit_code != 0 {
		return ExternalHarnessEvent{
			kind:    'result'
			outcome: 'failed'
			text:    if clean_stderr.len > 0 { clean_stderr } else { clean_stdout }
		}
	}
	return ExternalHarnessEvent{
		kind:    'result'
		outcome: 'completed'
		text:    clean_stdout
	}
}

// parse_external_harness_line dispatches one streaming line to the harness parser.
pub fn parse_external_harness_line(harness_id string, line string) ExternalHarnessEvent {
	return match harness_id {
		'agy' { parse_agy_cli_line(line) }
		'cursor-agent' { parse_cursor_cli_line(line) }
		'pi' { parse_pi_cli_line(line) }
		'goose' { parse_goose_cli_line(line) }
		'qwen-code' { parse_qwen_cli_line(line) }
		else {
			ExternalHarnessEvent{
				kind: 'other'
			}
		}
	}
}

// reduce_external_harness_output reduces a complete headless stdout/stderr/exit_code
// capture into a canonical ExternalHarnessTurnOutput across all 6 new harnesses.
pub fn reduce_external_harness_output(harness_id string, stdout string, stderr string,
	exit_code int) ExternalHarnessTurnOutput {
	if harness_id == 'copilot-cli' {
		event := parse_copilot_cli_output(stdout, stderr, exit_code)
		return ExternalHarnessTurnOutput{
			events:  [event]
			text:    event.text
			outcome: event.outcome
		}
	}
	if harness_id == 'aider' {
		event := parse_aider_cli_output(stdout, stderr, exit_code)
		return ExternalHarnessTurnOutput{
			events:  [event]
			text:    event.text
			outcome: event.outcome
		}
	}
	mut events := []ExternalHarnessEvent{}
	mut streamed_text := ''
	mut assistant_text := ''
	mut result_text := ''
	mut session_id := ''
	mut model := ''
	mut usage := ProviderUsage{}
	mut usage_reported := false
	mut outcome := if exit_code == 0 { 'completed' } else { 'failed' }
	for line in stdout.split_into_lines() {
		event := parse_external_harness_line(harness_id, line)
		if event.kind == 'other' {
			continue
		}
		events << event
		if event.session_id.len > 0 {
			session_id = event.session_id
		}
		if event.model.len > 0 {
			model = event.model
		}
		if event.usage_reported {
			usage = event.usage
			usage_reported = true
		}
		match event.kind {
			'text_delta' {
				streamed_text += event.text
			}
			'assistant_text' {
				if assistant_text.len > 0 {
					assistant_text += '\n'
				}
				assistant_text += event.text
			}
			'result' {
				if event.outcome.len > 0 {
					outcome = event.outcome
				}
				if event.text.len > 0 {
					result_text = event.text
				}
			}
			'error' {
				outcome = 'failed'
				if event.text.len > 0 && result_text.len == 0 {
					result_text = event.text
				}
			}
			else {}
		}
	}
	if exit_code != 0 {
		outcome = 'failed'
	}
	final_text := if streamed_text.len > 0 {
		streamed_text
	} else if assistant_text.len > 0 {
		assistant_text
	} else if result_text.len > 0 {
		result_text
	} else if outcome == 'failed' {
		strip_ansi_escapes(stderr).trim_space()
	} else {
		''
	}
	return ExternalHarnessTurnOutput{
		events:         events
		text:           final_text
		outcome:        outcome
		session_id:     session_id
		model:          model
		usage:          usage
		usage_reported: usage_reported
	}
}
