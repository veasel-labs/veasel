module main

import os
import strconv
import time
import json2

const cli_turn_timeout_env = 'VEASEL_CLI_TURN_TIMEOUT_MS'
const default_cli_turn_idle_timeout_ms = i64(300_000)
const min_cli_turn_idle_timeout_ms = i64(1_000)
const max_cli_turn_idle_timeout_ms = i64(3_600_000)

struct CliTurnHooks {
	model            string
	reasoning_effort string
	hard_deadline    ?time.Time
	on_tool_event    CliToolEventFn  = unsafe { nil }
	on_steer_drain   CliSteerDrainFn = unsafe { nil }
	on_activity      CliActivityFn   = unsafe { nil }
}

fn configured_cli_turn_timeout_ms(explicit_timeout_ms int) i64 {
	if explicit_timeout_ms > 0 {
		return i64(explicit_timeout_ms)
	}
	raw := os.getenv_opt(cli_turn_timeout_env) or { return default_cli_turn_idle_timeout_ms }
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return default_cli_turn_idle_timeout_ms
	}
	parsed := strconv.parse_int(trimmed, 10, 64) or { return default_cli_turn_idle_timeout_ms }
	if parsed <= 0 {
		return default_cli_turn_idle_timeout_ms
	}
	if parsed < min_cli_turn_idle_timeout_ms {
		return min_cli_turn_idle_timeout_ms
	}
	if parsed > max_cli_turn_idle_timeout_ms {
		return max_cli_turn_idle_timeout_ms
	}
	return parsed
}

fn cli_flags_specify_model(flags []string) bool {
	for flag in flags {
		if flag == '--model' || flag.starts_with('--model=') || flag == '-m'
			|| flag.starts_with('-m=') {
			return true
		}
	}
	return false
}

fn emit_cli_activity(hooks CliTurnHooks) {
	if hooks.on_activity != unsafe { nil } {
		hooks.on_activity()
	}
}

fn emit_cli_tool_event(hooks CliTurnHooks, event CliToolEvent) {
	if hooks.on_tool_event != unsafe { nil } {
		hooks.on_tool_event(event)
	}
}

// Installed-CLI session runner (Claude Code), wiring slice for #691:
// spawns the CLI with the argv from provider_cli_claude.v, speaks
// stream-json over stdio, and reduces frames with parse_claude_cli_line.
// Approvals are NEVER auto-approved in this layer: every can_use_tool
// request is denied in-band (fail closed) and surfaced in the returned
// events so a future UI/API layer can own the decision. Cancellation is
// the operation cancel context (CliCancelFn), which kills the CLI's whole
// process group; timeout does the same.

// CliApprovalDecisionFn decides ONE tool approval. Returning false (or
// the absence of an interactive decider) denies the tool: fail closed.
pub type CliApprovalDecisionFn = fn (request_id string, tool_name string, input_json string) bool

pub fn deny_all_cli_approvals(_ string, _ string, _ string) bool {
	return false
}

pub struct ProviderCliTurnResult {
pub:
	events             []ClaudeCliEvent
	text               string
	outcome            string // completed|failed|interrupted
	session_id         string
	model              string
	usage              ProviderUsage
	usage_reported     bool
	reported_cost_usd  ?f64
	approvals_denied   int
	approvals_approved int
}

struct ClaudeCliUserContent {
pub:
	typ  string @[json: 'type']
	text string
}

struct ClaudeCliUserMessageBody {
pub:
	role    string
	content []ClaudeCliUserContent
}

struct ClaudeCliUserMessage {
pub:
	typ                string @[json: 'type']
	message            ClaudeCliUserMessageBody
	parent_tool_use_id ?string
	session_id         string
}

struct ClaudeCliDenyResponse {
pub:
	behavior string
	message  string
}

struct ClaudeCliControlResponseBody {
pub:
	subtype    string
	request_id string
	response   ClaudeCliDenyResponse
}

struct ClaudeCliControlResponse {
pub:
	typ      string @[json: 'type']
	response ClaudeCliControlResponseBody
}

struct ClaudeCliInitRequest {
pub:
	subtype string
	hooks   ?string
}

struct ClaudeCliInit {
pub:
	typ        string @[json: 'type']
	request_id string
	request    ClaudeCliInitRequest
}

// run_claude_cli_turn runs one user turn to its result frame.
// command is the CLI executable (PATH-resolved by the OS), args are built
// by claude_cli_args. Returns an error only for spawn/timeout/protocol
// transport failures; provider-reported failures are outcome='failed'.
pub fn run_claude_cli_turn(command string, cwd string, permission_mode string,
	resume_session_id string, user_text string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn) !ProviderCliTurnResult {
	return run_claude_cli_turn_observed(command, cwd, permission_mode, resume_session_id,
		user_text, timeout_ms, on_text_delta, decide, unsafe { nil }, unsafe { nil })
}

// run_claude_cli_turn_observed is run_claude_cli_turn that also records the
// tool calls and results the CLI reports into facts (nil disables it). The
// facts survive a transport error, so a turn that dies after applying an edit
// still knows what it applied.
pub fn run_claude_cli_turn_observed(command string, cwd string, permission_mode string,
	resume_session_id string, user_text string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn, facts &TurnFacts, cancel CliCancelFn) !ProviderCliTurnResult {
	return run_claude_cli_turn_observed_with_env(command, cwd, permission_mode, resume_session_id,
		user_text, timeout_ms, on_text_delta, decide, facts, cancel, map[string]string{})
}

fn worker_cli_child_env(extra_env map[string]string, worker_token string) map[string]string {
	mut env := extra_env.clone()
	if worker_token.len > 0 {
		env[worker_token_env] = worker_token
	}
	return env
}

fn apply_worker_cli_env(mut process os.Process, extra_env map[string]string) {
	if extra_env.len == 0 {
		return
	}
	mut merged := os.environ()
	for key, value in extra_env {
		merged[key] = value
	}
	if (extra_env[worker_token_env] or { '' }).len > 0 {
		merged.delete(api_token_env)
	}
	process.set_environment(merged)
}

pub fn run_claude_cli_turn_observed_with_env(command string, cwd string, permission_mode string,
	resume_session_id string, user_text string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn, facts &TurnFacts, cancel CliCancelFn,
	extra_env map[string]string) !ProviderCliTurnResult {
	return run_claude_cli_turn_observed_with_env_and_flags(command, cwd, permission_mode,
		resume_session_id, user_text, timeout_ms, on_text_delta, decide, facts, cancel,
		extra_env, []string{})
}

pub fn run_claude_cli_turn_observed_with_env_and_flags(command string, cwd string, permission_mode string,
	resume_session_id string, user_text string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn, facts &TurnFacts, cancel CliCancelFn,
	extra_env map[string]string, cli_flags []string) !ProviderCliTurnResult {
	return run_claude_cli_turn_observed_with_env_and_flags_and_hooks(command, cwd,
		permission_mode, resume_session_id, user_text, timeout_ms, on_text_delta, decide,
		facts, cancel, extra_env, cli_flags, CliTurnHooks{})
}

fn run_claude_cli_turn_observed_with_env_and_flags_and_hooks(command string, cwd string, permission_mode string,
	resume_session_id string, user_text string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn, facts &TurnFacts, cancel CliCancelFn,
	extra_env map[string]string, cli_flags []string, hooks CliTurnHooks) !ProviderCliTurnResult {
	if hooks.model.len > 0 && hooks.model != 'default' && !is_safe_claude_model_name(hooks.model) {
		return error('refusing unsafe claude model id: ${hooks.model}')
	}
	mut observed := unsafe { facts }
	if facts != unsafe { nil } {
		observed.set_effects_observed(true)
	}
	forwarded_model := if hooks.model.len > 0 && hooks.model != 'default'
		&& !cli_flags_specify_model(cli_flags) {
		hooks.model
	} else {
		''
	}
	forwarded_effort := if !cli_flags_specify_effort(cli_flags) {
		hooks.reasoning_effort
	} else {
		''
	}
	mut args := claude_cli_args_with_model_and_effort(permission_mode, resume_session_id,
		forwarded_model, forwarded_effort)
	if cli_flags.len > 0 {
		args << cli_flags
	}
	mut process := os.new_process(command)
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
	process.stdin_write(json2.encode(ClaudeCliInit{
		typ:        'control_request'
		request_id: 'veasel-init'
		request:    ClaudeCliInitRequest{
			subtype: 'initialize'
		}
	}) + '\n')
	process.stdin_write(json2.encode(ClaudeCliUserMessage{
		typ:        'user'
		message:    ClaudeCliUserMessageBody{
			role:    'user'
			content: [ClaudeCliUserContent{
				typ:  'text'
				text: user_text
			}]
		}
		session_id: resume_session_id
	}) + '\n')

	mut events := []ClaudeCliEvent{}
	mut text := ''
	mut fallback_text := ''
	mut model := ''
	mut active_session_id := resume_session_id
	mut approvals_denied := 0
	mut approvals_approved := 0
	mut buffer := ''
	mut stderr_tail := ''
	mut tool_names_by_id := map[string]string{}
	idle_timeout_ms := configured_cli_turn_timeout_ms(timeout_ms)
	mut last_activity := time.now()
	mut last_steer_poll := time.now()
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
		stderr_drained, next_tail := drain_cli_stderr_tail(mut process, stderr_tail)
		stderr_tail = next_tail
		if stderr_drained > 0 {
			last_activity = time.now()
			emit_cli_activity(hooks)
		}
		if hooks.on_steer_drain != unsafe { nil } && process.stdio_fd.len > 0
			&& process.stdio_fd[0] != -1 && process.is_alive()
			&& time.since(last_steer_poll).milliseconds() >= 250 {
			last_steer_poll = time.now()
			steer_text := hooks.on_steer_drain()
			if steer_text.trim_space().len > 0 {
				process.stdin_write(json2.encode(ClaudeCliUserMessage{
					typ:        'user'
					message:    ClaudeCliUserMessageBody{
						role:    'user'
						content: [ClaudeCliUserContent{
							typ:  'text'
							text: steer_text
						}]
					}
					session_id: active_session_id
				}) + '\n')
				last_activity = time.now()
				emit_cli_activity(hooks)
			}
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
				event := parse_claude_cli_line(line)
				events << event
				if facts != unsafe { nil } || hooks.on_tool_event != unsafe { nil } {
					for tool in claude_cli_tool_uses(line) {
						if facts != unsafe { nil } {
							observed.note_tool_use(tool.id, tool.name, tool.input_json)
						}
						if tool.id.len > 0 && tool_names_by_id.len < 512 {
							tool_names_by_id[tool.id] = tool.name
						}
						emit_cli_tool_event(hooks, CliToolEvent{
							kind:      'started'
							call_id:   tool.id
							tool_name: tool.name
							title:     tool.name
						})
					}
					for tool_result in claude_cli_tool_results(line) {
						if facts != unsafe { nil } {
							observed.note_tool_result(tool_result.tool_id, tool_result.is_error)
						}
						resolved_tool_name := tool_names_by_id[tool_result.tool_id] or { '' }
						tool_names_by_id.delete(tool_result.tool_id)
						emit_cli_tool_event(hooks, CliToolEvent{
							kind:      'finished'
							call_id:   tool_result.tool_id
							tool_name: resolved_tool_name
							ok:        !tool_result.is_error
						})
					}
					if facts != unsafe { nil } && event.kind == 'approval_request' {
						observed.note_gated(event.approval_tool_id)
					}
				}
				match event.kind {
					'init' {
						model = event.model
						if event.session_id.len > 0 {
							active_session_id = event.session_id
						}
					}
					'text_delta' {
						text += event.text
						on_text_delta(event.text) or {}
					}
					'assistant_text' {
						// Final-text fallback when the CLI emits no
						// partial deltas (verified claude 2.1.325).
						fallback_text = event.text
					}
					'approval_request' {
						last_activity = time.now()
						emit_cli_activity(hooks)
						allowed := decide(event.request_id, event.tool_name, event.input_json)
						last_activity = time.now()
						emit_cli_activity(hooks)
						if allowed {
							// Explicit approval: allow with the CLI's own
							// proposed input, verbatim. Never widen it.
							process.stdin_write('{"type":"control_response","response":{"subtype":"success","request_id":"${event.request_id}","response":{"behavior":"allow","updatedInput":${event.input_json}}}}' + '\n')
							approvals_approved += 1
						} else {
							// Fail closed: deny in-band, record for the caller.
							process.stdin_write(json2.encode(ClaudeCliControlResponse{
								typ:      'control_response'
								response: ClaudeCliControlResponseBody{
									subtype:    'success'
									request_id: event.request_id
									response:   ClaudeCliDenyResponse{
										behavior: 'deny'
										message:  'Denied by Veasel policy: approvals are not auto-approved.'
									}
								}
							}) + '\n')
							approvals_denied += 1
						}
					}
					'result' {
						return ProviderCliTurnResult{
							events:             events
							text:               if text.len > 0 {
								text
							} else if fallback_text.len > 0 {
								fallback_text
							} else {
								event.text
							}
							outcome:            event.outcome
							session_id:         event.session_id
							model:              model
							usage:              event.usage
							usage_reported:     event.usage_reported
							reported_cost_usd:  event.reported_cost_usd
							approvals_denied:   approvals_denied
							approvals_approved: approvals_approved
						}
					}
					else {}
				}
			}
			if chunk.len > 0 {
				continue
			}
		}
		if !process.is_alive() {
			if process.is_pending(.stdout) {
				continue
			}
			_, stderr_tail = drain_cli_stderr_tail(mut process, stderr_tail)
			base := if resume_session_id.len > 0 {
				'CLI resume failed: installed CLI exited before a result frame'
			} else {
				'installed CLI exited before a result frame'
			}
			return error(format_cli_premature_exit_error(base, process.code, stderr_tail))
		}
		time.sleep(5 * time.millisecond)
	}
	return error('installed CLI turn ended without a result frame')
}

// cli_transcript_prompt flattens the canonical Veasel conversation into
// one prompt for a stateless CLI turn. Veasel's store stays the canonical
// history (ADR-0001): CLI session resume is an optimization for later,
// continuity never depends on the CLI's own session store.
pub fn cli_transcript_prompt(messages []ChatMessage) string {
	mut parts := []string{cap: messages.len}
	for message in messages {
		if message.content.trim_space().len == 0 {
			continue
		}
		parts << '${message.role}: ${message.content}'
	}
	return parts.join('\n\n')
}

// complete_cli_provider_turn runs one installed-CLI turn for a session
// completion request and maps it onto the canonical CompletionOutput so
// the agent loop persists content/usage exactly like an HTTP provider
// turn. The stream-json (Claude Code) and app-server (Codex) protocols
// are wired; other protocols fail closed until their runners land.
pub fn complete_cli_provider_turn(messages []ChatMessage, config ModelConfig,
	cwd string, on_text_delta ProviderTextDeltaFn) !CompletionOutput {
	return complete_cli_provider_turn_with_approvals(messages, config, cwd,
		on_text_delta, deny_all_cli_approvals)
}

pub fn complete_cli_provider_turn_with_approvals(messages []ChatMessage,
	config ModelConfig, cwd string, on_text_delta ProviderTextDeltaFn,
	decide CliApprovalDecisionFn) !CompletionOutput {
	return complete_cli_provider_turn_resumable(messages, config, cwd,
		on_text_delta, decide, '')
}

// complete_cli_provider_turn_with_resume is the session-aware entry: it
// resumes the CLI's native session for (session_id, provider) when a
// safe stored id exists, persists the id the CLI reports back, and on a
// resume failure clears the stale id and retries once with the full
// flattened canonical transcript. Veasel's history stays canonical;
// resume is only a continuation optimization.
pub struct CliAssistantContext {
pub:
	assistant_mode           bool
	enable_control_plane_mcp bool
	veasel_data_dir          string
	veasel_port              int
	snapshot_prompt          string
	ui_context               string
	project_context          string
	project_add_dirs         []string
	allow_tools              []string
	deny_tools               []string
}

fn assistant_claude_mcp_config_json(veasel_exec string, data_dir string, port int) string {
	exec_cmd := if veasel_exec.trim_space().len > 0 {
		veasel_exec.trim_space()
	} else {
		os.executable()
	}
	mut env_obj := map[string]json2.Any{}
	if data_dir.trim_space().len > 0 {
		env_obj['VEASEL_DATA_DIR'] = json2.Any(data_dir.trim_space())
	}
	if port > 0 {
		env_obj['VEASEL_PORT'] = json2.Any(port.str())
	}
	mut args_arr := []json2.Any{}
	args_arr << json2.Any('assistant-mcp')
	mut srv := map[string]json2.Any{}
	srv['command'] = json2.Any(exec_cmd)
	srv['args'] = json2.Any(args_arr)
	srv['env'] = json2.Any(env_obj)
	mut servers := map[string]json2.Any{}
	servers['veasel-assistant'] = json2.Any(srv)
	mut root := map[string]json2.Any{}
	root['mcpServers'] = json2.Any(servers)
	return json2.encode(root)
}

fn write_assistant_claude_mcp_config_file(veasel_exec string, data_dir string, port int) !string {
	payload := assistant_claude_mcp_config_json(veasel_exec, data_dir, port)
	path := os.join_path(os.temp_dir(), 'veasel-assistant-mcp-${os.getpid()}-${time.now().unix_nano()}.json')
	create_private_file_exclusive(path, payload + '\n')!
	return path
}

fn cli_extract_project_context_block(messages []ChatMessage) string {
	start_tag := '<veasel_project_context>'
	end_tag := '</veasel_project_context>'
	for msg in messages {
		if start := msg.content.index(start_tag) {
			if end := msg.content.index_after(end_tag, start) {
				return msg.content[start..end + end_tag.len].trim_space()
			}
		}
	}
	return ''
}

fn cli_extract_ui_context_block(messages []ChatMessage) string {
	start_tag := '<veasel_ui_context>'
	end_tag := '</veasel_ui_context>'
	for msg in messages {
		if start := msg.content.index(start_tag) {
			if end := msg.content.index_after(end_tag, start) {
				return msg.content[start..end + end_tag.len].trim_space()
			}
		}
	}
	return ''
}

fn assistant_inject_ui_context(prompt string, ui_context string) string {
	ctx := ui_context.trim_space()
	if ctx.len == 0 {
		return prompt
	}
	if prompt.contains('<veasel_ui_context>') {
		return prompt
	}
	if prompt.trim_space().len == 0 {
		return ctx
	}
	return ctx + '\n\n' + prompt
}

fn assistant_inject_snapshot_prompt(prompt string, snapshot_prompt string) string {
	snap := snapshot_prompt.trim_space()
	if snap.len == 0 {
		return prompt
	}
	if prompt.contains('<veasel_state_snapshot>') {
		return prompt
	}
	if prompt.trim_space().len == 0 {
		return snap
	}
	return snap + '\n\n' + prompt
}

pub fn complete_cli_provider_turn_with_resume(mut store Store, session_id string,
	messages []ChatMessage, config ModelConfig, cwd string,
	on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn) !CompletionOutput {
	return complete_cli_provider_turn_with_resume_and_context(mut store, session_id,
		messages, config, cwd, on_text_delta, decide, CliAssistantContext{})
}

pub fn complete_cli_provider_turn_with_resume_and_context(mut store Store, session_id string,
	messages []ChatMessage, config ModelConfig, cwd string,
	on_text_delta ProviderTextDeltaFn, decide CliApprovalDecisionFn,
	assistant_ctx CliAssistantContext) !CompletionOutput {
	resume_id := store.get_cli_resume_id(session_id, config.provider)
	mut streamed := &StreamedFlag{}
	wrapped := fn [mut streamed, on_text_delta] (delta string) ! {
		streamed.value = true
		on_text_delta(delta)!
	}
	output := complete_cli_provider_turn_resumable_with_context(messages, config, cwd, wrapped,
		decide, resume_id, assistant_ctx) or {
		if resume_id.len == 0 || !err.msg().starts_with('CLI resume failed') {
			return err
		}
		// Stale CLI session: clear it and retry once from the canonical
		// transcript — but never after text already streamed, so the
		// session journal cannot show a duplicated partial answer.
		store.clear_cli_resume_id(session_id, config.provider) or {}
		if streamed.value {
			return err
		}
		fresh := complete_cli_provider_turn_resumable_with_context(messages, config, cwd,
			on_text_delta, decide, '', assistant_ctx)!
		if fresh.cli_session_id.len > 0 {
			store.set_cli_resume_id(session_id, config.provider, fresh.cli_session_id) or {}
		}
		return fresh
	}
	if output.cli_session_id.len > 0 {
		store.set_cli_resume_id(session_id, config.provider, output.cli_session_id) or {}
	}
	return output
}

struct StreamedFlag {
pub mut:
	value bool
}

fn complete_cli_provider_turn_resumable(messages []ChatMessage,
	config ModelConfig, cwd string, on_text_delta ProviderTextDeltaFn,
	decide CliApprovalDecisionFn, resume_id string) !CompletionOutput {
	return complete_cli_provider_turn_resumable_with_context(messages, config, cwd,
		on_text_delta, decide, resume_id, CliAssistantContext{})
}

fn build_acp_spawn_args(spec ProviderCliSpec, effective_permission_mode string, assistant_ctx CliAssistantContext, safe_flags []string) []string {
	mut acp_spawn_args := provider_cli_acp_args(spec).clone()
	if spec.id == 'agy' && effective_permission_mode == 'bypass' && !assistant_ctx.assistant_mode {
		acp_spawn_args << '--dangerously-skip-permissions'
	}
	if spec.id == 'agy' && !assistant_ctx.assistant_mode {
		for raw_dir in assistant_ctx.project_add_dirs {
			dir := raw_dir.trim_space()
			if dir.len > 0 && !dir.contains('\0') {
				acp_spawn_args << '--add-dir'
				acp_spawn_args << dir
			}
		}
	}
	if spec.id == 'muse' && effective_permission_mode == 'plan' {
		acp_spawn_args << ['--disable-write', '--disable-shell']
	}
	if spec.id == 'muse' && (assistant_ctx.assistant_mode || assistant_ctx.enable_control_plane_mcp)
		&& '--trust-workspace' !in safe_flags && '--trust-workspace' !in acp_spawn_args {
		acp_spawn_args << '--trust-workspace'
	}
	if spec.id == 'copilot-cli' && !assistant_ctx.assistant_mode {
		acp_spawn_args << copilot_scoped_permission_flags(effective_permission_mode,
			assistant_ctx.project_add_dirs, assistant_ctx.allow_tools, assistant_ctx.deny_tools)
	}
	if safe_flags.len > 0 {
		acp_spawn_args << safe_flags
	}
	return acp_spawn_args
}

fn build_acp_spawn_args_with_effort(spec ProviderCliSpec, effective_permission_mode string, assistant_ctx CliAssistantContext, safe_flags []string, reasoning_effort string) []string {
	mut args := build_acp_spawn_args(spec, effective_permission_mode, assistant_ctx, safe_flags)
	if !cli_flags_specify_effort(safe_flags) {
		args << cli_external_effort_args(spec.id, reasoning_effort)
	}
	return args
}

fn complete_cli_provider_turn_resumable_with_context(messages []ChatMessage,
	config ModelConfig, cwd string, on_text_delta ProviderTextDeltaFn,
	decide CliApprovalDecisionFn, resume_id string,
	assistant_ctx CliAssistantContext) !CompletionOutput {
	// Permission mode is the user's explicit session-level approval
	// choice (default 'ask': every tool approval is denied in-band by
	// the runner). 'accept-edits' means the user explicitly opted into
	// the CLI applying file edits without per-tool prompts; it is never
	// inferred. Interactive per-tool approvals replace the deny path
	// when the approval layer lands (#691 follow-up).
	permission_mode := if config.permission_mode.len > 0 {
		config.permission_mode
	} else {
		os.getenv_opt('VEASEL_CLI_PERMISSION_MODE') or { 'ask' }
	}
	if config.harness == 'custom' || config.provider == 'custom' {
		mut idle_timeout_ms := configured_cli_turn_timeout_ms(0)
		if deadline := config.request_deadline {
			remaining := (deadline - time.now()).milliseconds()
			if remaining < 1_000 {
				return error('custom harness turn cancelled before launch (deadline exceeded)')
			}
			if remaining < idle_timeout_ms {
				idle_timeout_ms = remaining
			}
		}
		mut custom_prompt := cli_transcript_prompt(messages)
		if assistant_ctx.assistant_mode {
			custom_prompt = assistant_inject_snapshot_prompt(custom_prompt, assistant_ctx.snapshot_prompt)
			custom_prompt = assistant_inject_ui_context(custom_prompt, assistant_ctx.ui_context)
		}
		if custom_prompt.trim_space().len == 0 {
			return error('custom harness turn requires a non-empty conversation')
		}
		custom_perm := if assistant_ctx.assistant_mode && permission_mode == 'bypass' {
			'ask'
		} else {
			permission_mode
		}
		mut custom_base_env := map[string]string{}
		if assistant_ctx.assistant_mode {
			if assistant_ctx.veasel_data_dir.trim_space().len > 0 {
				custom_base_env['VEASEL_DATA_DIR'] = assistant_ctx.veasel_data_dir.trim_space()
			}
			if assistant_ctx.veasel_port > 0 {
				custom_base_env['VEASEL_PORT'] = assistant_ctx.veasel_port.str()
			}
		}
		custom_env := worker_cli_child_env(custom_base_env, config.worker_token)
		custom_hooks := CliTurnHooks{
			hard_deadline: config.request_deadline
			on_activity:   config.cli_activity_fn
		}
		return run_custom_cli_turn_observed_with_env_and_hooks(config.custom_command,
			config.cli_flags, cwd, custom_perm, custom_prompt, int(idle_timeout_ms),
			on_text_delta, config.cli_cancel, custom_env, custom_hooks)
	}
	effective_permission_mode := if assistant_ctx.assistant_mode && permission_mode == 'bypass' {
		'ask'
	} else {
		permission_mode
	}
	spec := validate_provider_cli_launch(config.provider, effective_permission_mode)!
	if !provider_cli_protocol_wired(spec.protocol) {
		return error('installed-CLI protocol ${spec.protocol} is not yet wired for session turns')
	}
	mut safe_flags := validate_cli_flags(config.cli_flags, effective_permission_mode,
		effective_permission_mode == 'bypass' && !assistant_ctx.assistant_mode)!
	if assistant_ctx.assistant_mode {
		safe_flags = safe_flags.filter(it !in ['--dangerously-skip-permissions',
			'--dangerously-bypass-approvals-and-sandbox', '--yolo', '--allow-all-tools', '-f'])
	}
	// Resuming sends only the latest user message (the CLI holds the
	// earlier context); a fresh turn sends the full flattened canonical
	// transcript. An unsafe stored id is treated as no resume.
	safe_resume_id := if is_safe_cli_session_id(resume_id) { resume_id } else { '' }
	mut prompt := if safe_resume_id.len > 0 {
		cli_resume_prompt(messages)
	} else {
		cli_transcript_prompt(messages)
	}
	if !assistant_ctx.assistant_mode && !has_veasel_project_context_block(prompt) {
		resolved_proj_ctx := if assistant_ctx.project_context.trim_space().len > 0 {
			assistant_ctx.project_context.trim_space()
		} else {
			cli_extract_project_context_block(messages)
		}
		prompt = append_universal_project_context(prompt, resolved_proj_ctx)
	}
	if assistant_ctx.assistant_mode {
		if assistant_ctx.snapshot_prompt.trim_space().len > 0 {
			prompt = assistant_inject_snapshot_prompt(prompt, assistant_ctx.snapshot_prompt)
		}
		if assistant_ctx.ui_context.trim_space().len > 0 {
			prompt = assistant_inject_ui_context(prompt, assistant_ctx.ui_context)
		}
	}
	if prompt.trim_space().len == 0 {
		return error('installed-CLI turn requires a non-empty conversation')
	}
	// Cancellation and idle timeout: the operation deadline bounds the CLI
	// process and idle_timeout_ms bounds inactivity. When either fires, the
	// runner kills the process (term, then kill) and the turn errors instead
	// of hanging a session worker forever.
	mut idle_timeout_ms := configured_cli_turn_timeout_ms(0)
	if deadline := config.request_deadline {
		remaining := (deadline - time.now()).milliseconds()
		if remaining < 1_000 {
			return error('installed CLI turn cancelled before launch (deadline exceeded)')
		}
		if remaining < idle_timeout_ms {
			idle_timeout_ms = remaining
		}
	}
	timeout_ms := int(idle_timeout_ms)
	// Veasel's placeholder model 'default' means "the CLI's own default";
	// never forward it as a literal model id (Muse rejects it, Codex
	// would too).
	cli_model := if config.model == 'default' { '' } else { config.model }
	base_hooks := CliTurnHooks{
		model:            cli_model
		reasoning_effort: config.reasoning_effort
		hard_deadline:    config.request_deadline
		on_tool_event:    config.cli_tool_event_fn
		on_activity:      config.cli_activity_fn
	}
	if spec.id == 'cursor-agent' && spec.auth_status_args.len > 0 {
		resolved_cursor := os.find_abs_path_of_executable(spec.exec) or {
			return error('Cursor Agent CLI executable (${spec.exec}) not found on PATH')
		}
		status_res := run_provider_cli_status_command(resolved_cursor, spec.auth_status_args) or {
			return error('Cursor Agent authentication check failed: ${err.msg()}')
		}
		auth_res := provider_cli_auth_result(spec, status_res.code, status_res.stdout)
		if auth_res.state != 'verified' {
			return error('Cursor Agent is not authenticated; run `cursor-agent login` and confirm `cursor-agent status --format json` reports isAuthenticated: true')
		}
	}
	if spec.protocol == 'acp' {
		// OpenCode decides for itself whether to ask: without enforced ask
		// permissions in its own config it applies edits silently, so a
		// Veasel 'ask' turn must inject them (fail closed on bad config).
		mut acp_env := if spec.id == 'opencode' {
			opencode_ask_env()!
		} else {
			map[string]string{}
		}
		if assistant_ctx.assistant_mode || assistant_ctx.enable_control_plane_mcp {
			if assistant_ctx.veasel_data_dir.trim_space().len > 0 {
				acp_env['VEASEL_DATA_DIR'] = assistant_ctx.veasel_data_dir.trim_space()
			}
			if assistant_ctx.veasel_port > 0 {
				acp_env['VEASEL_PORT'] = assistant_ctx.veasel_port.str()
			}
		}
		acp_env = worker_cli_child_env(acp_env, config.worker_token)
		acp_spawn_args := build_acp_spawn_args_with_effort(spec, effective_permission_mode,
			assistant_ctx, safe_flags, config.reasoning_effort)
		mcp_servers_json := if assistant_ctx.assistant_mode
			|| assistant_ctx.enable_control_plane_mcp {
			assistant_acp_mcp_servers_json(os.executable(), assistant_ctx.veasel_data_dir,
				assistant_ctx.veasel_port)
		} else {
			'[]'
		}
		if spec.id == 'copilot-cli' {
			bin_name, bin_path := provider_cli_resolve_binary(spec, fn (candidate string) ?string {
				return os.find_abs_path_of_executable(candidate) or { return none }
			})
			exec_cmd := if bin_path.len > 0 { bin_path } else { spec.exec }
			if bin_name != 'gh' {
				mut acp_streamed := &StreamedFlag{}
				acp_delta := fn [mut acp_streamed, on_text_delta] (delta string) ! {
					acp_streamed.value = true
					on_text_delta(delta)!
				}
				if acp_turn := run_acp_cli_turn_cancellable_with_env_and_mcp_and_hooks(exec_cmd,
					acp_spawn_args, cwd, acp_session_configs(spec.id, cli_model), safe_resume_id,
					prompt, timeout_ms, acp_delta, decide, config.cli_cancel, acp_env,
					mcp_servers_json, base_hooks) {
					if acp_turn.outcome != 'completed' {
						return error('installed CLI ${spec.name} turn ${acp_turn.outcome}')
					}
					return CompletionOutput{
						provider:          config.provider
						model:             config.model
						content:           acp_turn.text
						usage:             acp_turn.usage
						cli_session_id:    acp_turn.session_id
						provider_attempts: 1
					}
				} else {
					if acp_streamed.value {
						return err
					}
					// Fall back to `copilot -p` headless mode when ACP fails before streaming.
				}
			}
			headless_bin := if bin_name.len > 0 { bin_name } else { spec.exec }
			mut copilot_fallback_flags := safe_flags.clone()
			if !assistant_ctx.assistant_mode && headless_bin != 'gh'
				&& effective_permission_mode != 'bypass' {
				copilot_fallback_flags << copilot_scoped_permission_flags(effective_permission_mode,
					assistant_ctx.project_add_dirs, assistant_ctx.allow_tools,
					assistant_ctx.deny_tools)
			}
			return run_external_harness_turn_observed_with_env_and_hooks(spec, headless_bin,
				exec_cmd, prompt, effective_permission_mode, cli_model, safe_resume_id,
				copilot_fallback_flags, cwd, timeout_ms, on_text_delta, config.turn_facts,
				config.cli_cancel, config.worker_token, base_hooks)
		}
		_, resolved_acp_path := provider_cli_resolve_binary(spec, fn (candidate string) ?string {
			return os.find_abs_path_of_executable(candidate) or { return none }
		})
		acp_exec_cmd := if resolved_acp_path.len > 0 { resolved_acp_path } else { spec.exec }
		acp_turn := run_acp_cli_turn_cancellable_with_env_and_mcp_and_hooks(acp_exec_cmd,
			acp_spawn_args, cwd, acp_session_configs_for_mode(spec.id, cli_model,
				effective_permission_mode), safe_resume_id, prompt, timeout_ms, on_text_delta,
			decide, config.cli_cancel, acp_env, mcp_servers_json, base_hooks)!
		if acp_turn.outcome != 'completed' {
			return error('installed CLI ${spec.name} turn ${acp_turn.outcome}')
		}
		return CompletionOutput{
			provider:          config.provider
			model:             if config.model.len > 0 && config.model != 'default' {
				config.model
			} else if acp_turn.model.len > 0 {
				acp_turn.model
			} else {
				config.model
			}
			content:           acp_turn.text
			usage:             acp_turn.usage
			cli_session_id:    acp_turn.session_id
			provider_attempts: 1
		}
	}
	if spec.protocol in ['cursor-stream-json', 'agy-stream-json', 'copilot-headless', 'pi-json',
		'goose-headless', 'aider-headless', 'qwen-stream-json'] {
		bin_name, bin_path := provider_cli_resolve_binary(spec, fn (candidate string) ?string {
			return os.find_abs_path_of_executable(candidate) or { return none }
		})
		headless_bin := if bin_name.len > 0 { bin_name } else { spec.exec }
		exec_cmd := if bin_path.len > 0 { bin_path } else { spec.exec }
		return run_external_harness_turn_observed_with_env_and_hooks(spec, headless_bin,
			exec_cmd, prompt, effective_permission_mode, cli_model, safe_resume_id, safe_flags,
			cwd, timeout_ms, on_text_delta, config.turn_facts, config.cli_cancel, config.worker_token,
			base_hooks)
	}
	if spec.protocol == 'app-server' {
		mut codex_base_env := map[string]string{}
		if assistant_ctx.assistant_mode || assistant_ctx.enable_control_plane_mcp {
			if assistant_ctx.veasel_data_dir.trim_space().len > 0 {
				codex_base_env['VEASEL_DATA_DIR'] = assistant_ctx.veasel_data_dir.trim_space()
			}
			if assistant_ctx.veasel_port > 0 {
				codex_base_env['VEASEL_PORT'] = assistant_ctx.veasel_port.str()
			}
		}
		codex_env := worker_cli_child_env(codex_base_env, config.worker_token)
		codex_perm := if assistant_ctx.assistant_mode { 'plan' } else { effective_permission_mode }
		codex_turn := run_codex_cli_turn_cancellable_observed_with_env_and_flags_and_hooks(spec.exec,
			cwd, codex_perm, cli_model, safe_resume_id, prompt, timeout_ms, on_text_delta,
			decide, config.cli_cancel, config.turn_facts, codex_env, safe_flags, base_hooks)!
		if codex_turn.outcome != 'completed' {
			return error(codex_cli_turn_error(spec.name, codex_turn.outcome))
		}
		return CompletionOutput{
			provider:          config.provider
			model:             if codex_turn.model.len > 0 {
				codex_turn.model
			} else {
				config.model
			}
			content:           codex_turn.text
			cli_session_id:    codex_turn.thread_id
			provider_attempts: 1
		}
	}
	mut claude_base_env := map[string]string{}
	mut claude_flags := safe_flags.clone()
	mut claude_mcp_tmp := ''
	if assistant_ctx.assistant_mode || assistant_ctx.enable_control_plane_mcp {
		if assistant_ctx.veasel_data_dir.trim_space().len > 0 {
			claude_base_env['VEASEL_DATA_DIR'] = assistant_ctx.veasel_data_dir.trim_space()
		}
		if assistant_ctx.veasel_port > 0 {
			claude_base_env['VEASEL_PORT'] = assistant_ctx.veasel_port.str()
		}
		claude_mcp_tmp = write_assistant_claude_mcp_config_file(os.executable(),
			assistant_ctx.veasel_data_dir, assistant_ctx.veasel_port)!
		if assistant_ctx.assistant_mode {
			claude_flags << ['--mcp-config', claude_mcp_tmp, '--strict-mcp-config', '--disallowedTools',
				'Bash,Edit,Write,MultiEdit,NotebookEdit,Read,Glob,Grep,WebFetch,WebSearch']
		} else {
			claude_flags << ['--mcp-config', claude_mcp_tmp]
		}
	}
	defer {
		if claude_mcp_tmp.len > 0 {
			os.rm(claude_mcp_tmp) or {}
		}
	}
	if cli_model.len > 0 && !is_safe_claude_model_name(cli_model) {
		return error('refusing unsafe claude model id: ${cli_model}')
	}
	claude_env := worker_cli_child_env(claude_base_env, config.worker_token)
	claude_hooks := CliTurnHooks{
		...base_hooks
		on_steer_drain: config.cli_steer_drain_fn
	}
	turn := run_claude_cli_turn_observed_with_env_and_flags_and_hooks(spec.exec, cwd,
		effective_permission_mode, safe_resume_id, prompt, timeout_ms, on_text_delta, decide,
		config.turn_facts, config.cli_cancel, claude_env, claude_flags, claude_hooks)!
	if turn.outcome != 'completed' {
		return error('installed CLI ${spec.name} turn ${turn.outcome}')
	}
	return CompletionOutput{
		provider:          config.provider
		model:             if turn.model.len > 0 { turn.model } else { config.model }
		content:           turn.text
		usage:             turn.usage
		cli_session_id:    turn.session_id
		provider_attempts: 1
	}
}

pub fn run_external_harness_turn_observed_with_env(spec ProviderCliSpec, binary_name string,
	executable string, prompt string, permission_mode string, model string,
	resume_session_id string, cli_flags []string, cwd string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, facts &TurnFacts, cancel CliCancelFn,
	worker_token string) !CompletionOutput {
	return run_external_harness_turn_observed_with_env_and_hooks(spec, binary_name, executable,
		prompt, permission_mode, model, resume_session_id, cli_flags, cwd, timeout_ms,
		on_text_delta, facts, cancel, worker_token, CliTurnHooks{})
}

fn run_external_harness_turn_observed_with_env_and_hooks(spec ProviderCliSpec, binary_name string,
	executable string, prompt string, permission_mode string, model string,
	resume_session_id string, cli_flags []string, cwd string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, facts &TurnFacts, cancel CliCancelFn,
	worker_token string, hooks CliTurnHooks) !CompletionOutput {
	mut observed := unsafe { facts }
	if facts != unsafe { nil } {
		observed.set_effects_observed(true)
	}
	forwarded_effort := if !cli_flags_specify_effort(cli_flags) {
		hooks.reasoning_effort
	} else {
		''
	}
	mut args := external_harness_args_with_effort(spec.id, binary_name, prompt, permission_mode,
		model, resume_session_id, forwarded_effort)!
	if cli_flags.len > 0 {
		// Keep positional prompt last for cursor-agent if flags are injected.
		if spec.id == 'cursor-agent' && args.len > 0 {
			prompt_arg := args[args.len - 1]
			mut head := args[..args.len - 1].clone()
			head << cli_flags
			head << prompt_arg
			args = head.clone()
		} else {
			args << cli_flags
		}
	}
	mut extra_env := if spec.id == 'goose' {
		goose_cli_env_with_model(permission_mode, model)
	} else {
		map[string]string{}
	}
	extra_env = worker_cli_child_env(extra_env, worker_token)
	mut process := os.new_process(executable)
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
		return error('unable to start installed CLI: ${executable}')
	}
	defer {
		cli_terminate_process(mut process)
	}
	if process.stdio_fd.len > 0 {
		os.fd_close(process.stdio_fd[0])
	}
	mut stdout_buf := ''
	mut stderr_buf := ''
	mut line_buf := ''
	mut streamed_delta := false
	mut tool_names_by_id := map[string]string{}
	idle_timeout_ms := configured_cli_turn_timeout_ms(timeout_ms)
	mut last_activity := time.now()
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
		if process.is_pending(.stderr) {
			err_chunk := process.stderr_read()
			if err_chunk.len > 0 {
				last_activity = time.now()
				emit_cli_activity(hooks)
				stderr_buf += err_chunk
			}
		}
		if process.is_pending(.stdout) {
			chunk := process.stdout_read()
			if chunk.len > 0 {
				last_activity = time.now()
				emit_cli_activity(hooks)
				stdout_buf += chunk
				line_buf += chunk
			}
			for {
				nl := line_buf.index('\n') or { break }
				line := line_buf[..nl]
				line_buf = line_buf[nl + 1..]
				ev := parse_external_harness_line(spec.id, line)
				if facts != unsafe { nil } || hooks.on_tool_event != unsafe { nil } {
					if ev.kind == 'tool_use' {
						if facts != unsafe { nil } {
							observed.note_tool_use(ev.tool_id, ev.tool_name, '{}')
						}
						if ev.tool_id.len > 0 && tool_names_by_id.len < 512 {
							tool_names_by_id[ev.tool_id] = ev.tool_name
						}
						emit_cli_tool_event(hooks, CliToolEvent{
							kind:      'started'
							call_id:   ev.tool_id
							tool_name: ev.tool_name
							title:     ev.tool_name
						})
					} else if ev.kind == 'tool_result' {
						failed := ev.outcome == 'failed' || ev.outcome == 'error'
						if facts != unsafe { nil } {
							observed.note_tool_result(ev.tool_id, failed)
						}
						resolved_name := tool_names_by_id[ev.tool_id] or { ev.tool_name }
						tool_names_by_id.delete(ev.tool_id)
						emit_cli_tool_event(hooks, CliToolEvent{
							kind:      'finished'
							call_id:   ev.tool_id
							tool_name: resolved_name
							ok:        !failed
						})
					}
				}
				if ev.kind == 'text_delta' && ev.text.len > 0 {
					streamed_delta = true
					on_text_delta(ev.text) or {}
				}
			}
			if chunk.len > 0 {
				continue
			}
		}
		if !process.is_alive() {
			break
		}
		time.sleep(5 * time.millisecond)
	}
	for process.is_pending(.stdout) {
		chunk := process.stdout_read()
		stdout_buf += chunk
		line_buf += chunk
	}
	for {
		nl := line_buf.index('\n') or { break }
		line := line_buf[..nl]
		line_buf = line_buf[nl + 1..]
		ev := parse_external_harness_line(spec.id, line)
		if ev.kind == 'text_delta' && ev.text.len > 0 {
			streamed_delta = true
			on_text_delta(ev.text) or {}
		}
	}
	for process.is_pending(.stderr) {
		stderr_buf += process.stderr_read()
	}
	process.wait()
	exit_code := process.code
	reduced := reduce_external_harness_output(spec.id, stdout_buf, stderr_buf, exit_code)
	if !streamed_delta && reduced.text.len > 0 && reduced.outcome == 'completed' {
		on_text_delta(reduced.text) or {}
	}
	if reduced.outcome != 'completed' {
		detail := if reduced.text.len > 0 {
			reduced.text
		} else {
			'installed CLI ${spec.name} turn ${reduced.outcome}'
		}
		return error(detail)
	}
	return CompletionOutput{
		provider:          spec.id
		model:             if reduced.model.len > 0 {
			reduced.model
		} else if model.len > 0 {
			model
		} else {
			'default'
		}
		content:           reduced.text
		usage:             reduced.usage
		cli_session_id:    reduced.session_id
		provider_attempts: 1
	}
}

pub fn run_custom_cli_turn_observed_with_env(custom_command string, cli_flags []string,
	cwd string, permission_mode string, prompt string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, cancel CliCancelFn,
	extra_env map[string]string) !CompletionOutput {
	return run_custom_cli_turn_observed_with_env_and_hooks(custom_command, cli_flags, cwd,
		permission_mode, prompt, timeout_ms, on_text_delta, cancel, extra_env, CliTurnHooks{})
}

fn run_custom_cli_turn_observed_with_env_and_hooks(custom_command string, cli_flags []string,
	cwd string, permission_mode string, prompt string, timeout_ms int,
	on_text_delta ProviderTextDeltaFn, cancel CliCancelFn,
	extra_env map[string]string, hooks CliTurnHooks) !CompletionOutput {
	cmd := validate_custom_command(custom_command)!
	flags := validate_cli_flags(cli_flags, permission_mode, permission_mode == 'bypass')!
	exec_path := if os.is_abs_path(cmd) {
		cmd
	} else {
		os.find_abs_path_of_executable(cmd) or { cmd }
	}
	mut process := os.new_process(exec_path)
	if flags.len > 0 {
		process.set_args(flags)
	}
	apply_worker_cli_env(mut process, extra_env)
	if cwd.len > 0 {
		process.set_work_folder(cwd)
	}
	process.set_redirect_stdio()
	process.use_pgroup = true
	process.run()
	if process.status != .running {
		process.close()
		return error('unable to start custom harness: ${cmd}')
	}
	defer {
		cli_terminate_process(mut process)
	}
	if prompt.len > 0 {
		process.stdin_write(prompt + '\n')
	}
	if process.stdio_fd.len > 0 {
		os.fd_close(process.stdio_fd[0])
	}
	mut stdout_buf := ''
	mut stderr_buf := ''
	idle_timeout_ms := configured_cli_turn_timeout_ms(timeout_ms)
	mut last_activity := time.now()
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
			return error('custom harness turn timed out after ${idle_timeout_ms}ms of inactivity')
		}
		if process.is_pending(.stderr) {
			err_chunk := process.stderr_read()
			if err_chunk.len > 0 {
				last_activity = time.now()
				emit_cli_activity(hooks)
				stderr_buf += err_chunk
			}
		}
		if process.is_pending(.stdout) {
			chunk := process.stdout_read()
			if chunk.len > 0 {
				last_activity = time.now()
				emit_cli_activity(hooks)
				stdout_buf += chunk
				on_text_delta(chunk) or {}
				continue
			}
		}
		if !process.is_alive() {
			break
		}
		time.sleep(5 * time.millisecond)
	}
	for process.is_pending(.stdout) {
		chunk := process.stdout_read()
		if chunk.len > 0 {
			stdout_buf += chunk
			on_text_delta(chunk) or {}
		}
	}
	for process.is_pending(.stderr) {
		stderr_buf += process.stderr_read()
	}
	process.wait()
	exit_code := process.code
	clean_stdout := strip_ansi_escapes(stdout_buf).trim_space()
	clean_stderr := strip_ansi_escapes(stderr_buf).trim_space()
	if exit_code != 0 {
		detail := if clean_stderr.len > 0 {
			clean_stderr
		} else if clean_stdout.len > 0 {
			clean_stdout
		} else {
			'custom harness "${cmd}" exited with status ${exit_code}'
		}
		return error(detail)
	}
	return CompletionOutput{
		provider:          'custom'
		model:             cmd
		content:           clean_stdout
		provider_attempts: 1
	}
}

fn codex_cli_turn_error(provider_name string, outcome string) string {
	if outcome == 'interrupted' {
		return 'cancelled'
	}
	return 'installed CLI ${provider_name} turn ${outcome}'
}
