module main

import json2
import net.http
import os
import time
import uuid

const headless_assistant_help = 'Usage: veasel assistant [options]

Talk to the global Veasel Management Assistant (projects, repositories,
sessions, presets, automations, studios, and non-secret configuration).

Options:
  -p, --prompt <text>   Run a single prompt and exit
      --repl            Start an interactive line-oriented REPL (default when --prompt is omitted)
      --reset           Reset the active assistant session before prompting
      --json            Emit machine-readable JSON output
      --autonomous      Run with autonomous execution enabled
      --timeout <secs>  Wait limit from 1 to 86400 seconds (default: 1800)
  -h, --help            Show this help

Deterministic slash commands (also work offline):
  /overview, /projects, /project <id>, /sessions, /config, /sync-manifest, /help

Environment: VEASEL_PORT, VEASEL_DATA_DIR, VEASEL_API_TOKEN'

struct HeadlessAssistantOptions {
mut:
	prompt     string
	has_prompt bool
	json       bool
	reset      bool
	autonomous bool
	repl       bool
	timeout    time.Duration = default_headless_timeout
}

struct HeadlessAssistantResult {
pub:
	session_id     string
	operation_id   string @[omitempty]
	status         string
	provider       string @[omitempty]
	model          string @[omitempty]
	response       string @[omitempty]
	error          string @[omitempty]
	input_tokens   i64    @[omitempty]
	output_tokens  i64    @[omitempty]
	usage_reported bool   @[omitempty]
}

fn parse_headless_assistant_args(args []string) !HeadlessAssistantOptions {
	mut options := HeadlessAssistantOptions{}
	mut index := 0
	for index < args.len {
		arg := args[index]
		match arg {
			'--prompt', '-p' {
				index++
				if index >= args.len || options.has_prompt {
					return error('assistant expects at most one non-empty --prompt value')
				}
				if args[index].trim_space().len == 0 {
					return error('assistant --prompt must not be empty')
				}
				options.prompt = args[index]
				options.has_prompt = true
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
			'--reset' {
				options.reset = true
			}
			'--autonomous' {
				options.autonomous = true
			}
			'--repl' {
				options.repl = true
			}
			'--help', '-h' {
				return error('help')
			}
			else {
				return error('unknown assistant option: ${arg}')
			}
		}
		index++
	}
	if options.has_prompt && options.prompt.len > chat_input_byte_limit() {
		return error('prompt exceeds the ${chat_input_byte_limit()}-byte limit')
	}
	return options
}

fn assistant_failed_result(session_id string, operation_id string, message string) HeadlessAssistantResult {
	return HeadlessAssistantResult{
		session_id:   session_id
		operation_id: operation_id
		status:       'failed'
		error:        message
	}
}

fn ensure_headless_assistant_session(port int, reset bool) !Session {
	if reset {
		resp := headless_json_request(port, .post, '/v1/assistant/session/reset', '{}', false, '') or {
			return error('unable to reset assistant session: ${err.msg()}')
		}
		if resp.status_code != 200 {
			detail := if resp.body.len > 0 { resp.body } else { 'HTTP ${resp.status_code}' }
			return error('unable to reset assistant session (HTTP ${resp.status_code}): ${detail}')
		}
		decoded := json2.decode[AssistantResetResponse](resp.body) or {
			return error('server returned an invalid assistant reset response')
		}
		return decoded.session
	}
	resp := headless_json_request(port, .get, '/v1/assistant/session', '', false, '') or {
		return error('unable to load assistant session: ${err.msg()}')
	}
	if resp.status_code != 200 {
		detail := if resp.body.len > 0 { resp.body } else { 'HTTP ${resp.status_code}' }
		return error('unable to load assistant session (HTTP ${resp.status_code}): ${detail}')
	}
	decoded := json2.decode[AssistantSessionResponse](resp.body) or {
		return error('server returned an invalid assistant session response')
	}
	return decoded.session
}

fn run_headless_assistant_turn(port int, session_id string, prompt string,
	options HeadlessAssistantOptions) HeadlessAssistantResult {
	operation_id := uuid.new_v4().str()
	payload := json2.encode(ChatMessageInput{
		content:         prompt
		autonomous:      options.autonomous
		non_interactive: true
	})
	resp := headless_json_request(port, .post, '/v1/assistant/messages', payload, true,
		operation_id) or {
		return assistant_failed_result(session_id, operation_id, 'unable to contact assistant: ${err.msg()}')
	}
	if resp.status_code == 200 {
		exchange := json2.decode[ChatExchange](resp.body) or {
			return assistant_failed_result(session_id, operation_id,
				'server returned an invalid assistant exchange response')
		}
		mut reply := ''
		for msg in exchange.messages.reverse() {
			if msg.role == 'assistant' {
				reply = msg.content
				break
			}
		}
		return HeadlessAssistantResult{
			session_id:     session_id
			status:         'completed'
			provider:       exchange.provider
			model:          exchange.model
			response:       reply
			input_tokens:   exchange.input_tokens
			output_tokens:  exchange.output_tokens
			usage_reported: exchange.usage_reported
		}
	}
	if resp.status_code != 202 {
		message := if resp.body.len > 0 { resp.body } else { 'empty response' }
		return assistant_failed_result(session_id, operation_id,
			'unable to start assistant turn (HTTP ${resp.status_code}): ${message}')
	}
	deadline := time.now().add(options.timeout)
	mut poll_interval := headless_poll_initial_interval
	mut unreachable_since := time.now()
	mut unreachable_active := false
	for time.now() < deadline {
		op_resp := headless_json_request(port, .get,
			'/v1/sessions/${session_id}/operations/${operation_id}', '', false, '') or {
			if !unreachable_active {
				unreachable_active = true
				unreachable_since = time.now()
			}
			if headless_unreachable_expired(unreachable_active, unreachable_since, time.now()) {
				return assistant_failed_result(session_id, operation_id,
					'server unreachable while waiting for assistant turn')
			}
			time.sleep(poll_interval)
			poll_interval = headless_next_poll_interval(poll_interval)
			continue
		}
		unreachable_active = false
		if op_resp.status_code != 200 {
			return assistant_failed_result(session_id, operation_id,
				'unable to read assistant turn state (HTTP ${op_resp.status_code})')
		}
		operation := json2.decode[SessionOperation](op_resp.body) or {
			return assistant_failed_result(session_id, operation_id,
				'server returned an invalid operation response')
		}
		match operation.status {
			'completed' {
				done := headless_completed_result(port, session_id, operation_id, operation, '') or {
					return assistant_failed_result(session_id, operation_id, err.msg())
				}
				return HeadlessAssistantResult{
					session_id:     done.session_id
					operation_id:   done.operation_id
					status:         done.status
					provider:       done.provider
					model:          done.model
					response:       done.response
					input_tokens:   done.input_tokens
					output_tokens:  done.output_tokens
					usage_reported: done.usage_reported
				}
			}
			'failed', 'cancelled', 'uncertain' {
				failed := headless_operation_result(port, session_id, operation_id, operation, '')
				return HeadlessAssistantResult{
					session_id:     failed.session_id
					operation_id:   failed.operation_id
					status:         failed.status
					provider:       failed.provider
					model:          failed.model
					error:          failed.error
					input_tokens:   failed.input_tokens
					output_tokens:  failed.output_tokens
					usage_reported: failed.usage_reported
				}
			}
			'queued', 'running', 'cancelling' {
				time.sleep(poll_interval)
				poll_interval = headless_next_poll_interval(poll_interval)
			}
			else {
				return assistant_failed_result(session_id, operation_id,
					'server returned an unknown assistant turn state')
			}
		}
	}
	_ = headless_json_request(port, .post,
		'/v1/sessions/${session_id}/operations/${operation_id}/cancel', '', false, '') or {
		http.Response{}
	}
	return HeadlessAssistantResult{
		session_id:   session_id
		operation_id: operation_id
		status:       'timed_out'
		error:        'assistant wait limit exceeded; cancellation was requested'
	}
}

fn execute_headless_assistant_command(port int, args []string) {
	options := parse_headless_assistant_args(args) or {
		if err.msg() == 'help' {
			println(headless_assistant_help)
			return
		}
		eprintln('veasel: ${err.msg()}')
		println(headless_assistant_help)
		exit(2)
	}
	if options.autonomous {
		os.setenv('VEASEL_ALLOW_AUTONOMOUS_EXECUTION', '1', true)
	}
	ensure_backend(port, '') or {
		if options.json {
			println(json2.encode(assistant_failed_result('', '', err.msg())))
		} else {
			eprintln('veasel: ${err.msg()}')
		}
		exit(1)
	}
	mut session := ensure_headless_assistant_session(port, options.reset) or {
		if options.json {
			println(json2.encode(assistant_failed_result('', '', err.msg())))
		} else {
			eprintln('veasel: ${err.msg()}')
		}
		exit(1)
	}
	if options.has_prompt {
		result := run_headless_assistant_turn(port, session.id, options.prompt, options)
		if options.json {
			println(json2.encode(result))
		} else if result.status != 'completed' {
			eprintln('veasel: assistant turn ${result.status}: ${result.error}')
			exit(1)
		} else {
			println(result.response)
		}
		if result.status != 'completed' {
			exit(1)
		}
		return
	}
	is_tty := os.is_atty(0) > 0
	if is_tty && !options.json {
		println('Veasel Management Assistant (session ${session.id}). Type /help, /reset, or exit.')
		flush_stdout()
	}
	for {
		if is_tty && !options.json {
			print('veasel> ')
			flush_stdout()
		}
		line := os.get_raw_line()
		if line == '' {
			break
		}
		trimmed := line.trim_space()
		if trimmed.len == 0 {
			continue
		}
		if trimmed in ['exit', 'quit', '/exit', '/quit'] {
			break
		}
		if trimmed == '/reset' {
			session = ensure_headless_assistant_session(port, true) or {
				if options.json {
					println(json2.encode(assistant_failed_result(session.id, '', err.msg())))
				} else {
					eprintln('veasel: ${err.msg()}')
				}
				continue
			}
			if options.json {
				println(json2.encode(HeadlessAssistantResult{
					session_id: session.id
					status:     'reset'
					response:   'Assistant session reset.'
				}))
			} else {
				println('Assistant session reset (${session.id}).')
			}
			continue
		}
		result := run_headless_assistant_turn(port, session.id, trimmed, options)
		if options.json {
			println(json2.encode(result))
			flush_stdout()
		} else if result.status != 'completed' {
			eprintln('veasel: assistant turn ${result.status}: ${result.error}')
		} else {
			println(result.response)
			flush_stdout()
		}
	}
}
