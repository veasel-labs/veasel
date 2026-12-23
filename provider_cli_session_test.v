module main

import os
import time
import json2

struct StreamedSink {
pub mut:
	text string
}

// E2E against the scripted fake CLI copied verbatim in PR #697
// (tests/focus_reference/testing/fake-claude.mjs, from
// agent-toolkit@ac2cd125). Skips only when node is unavailable, so CI
// without node stays honest instead of silently passing.

fn node_available() bool {
	result := os.execute('node --version')
	return result.exit_code == 0
}

fn test_run_claude_cli_turn_against_fake_fixture() {
	if !node_available() {
		eprintln('skip: node unavailable for fake-claude fixture')
		return
	}
	fixture := os.join_path('tests', 'focus_reference', 'testing', 'fake-claude.mjs')
	if !os.exists(fixture) {
		eprintln('skip: fake-claude fixture not present (lands with PR #697)')
		return
	}
	// os.new_process does not do PATH lookup for relative script paths and
	// does not split command strings, so spawn node with the fixture as an
	// argument through a tiny wrapper: run_claude_cli_turn takes the exec,
	// so point it at node and let claude_cli_args be replaced by using the
	// fixture via a shim executable.
	shim := os.join_path(os.temp_dir(), 'veasel-fake-claude-test.sh')
	os.write_file(shim, '#!/bin/sh\nexec node "${fixture}" "\$@"\n') or { panic(err) }
	os.chmod(shim, 0o755) or { panic(err) }
	defer {
		os.rm(shim) or {}
	}
	turn := run_claude_cli_turn(shim, os.getwd(), 'ask', '', 'hello', 30_000, ignore_provider_text_delta, deny_all_cli_approvals) or {
		panic(err)
	}
	assert turn.outcome == 'completed'
	assert turn.session_id == 'sess-fake-1'
	assert turn.usage_reported
	assert turn.usage.input_tokens == 10
	assert turn.usage.output_tokens == 5
	assert turn.text == 'echo:hello'
}

fn test_run_claude_cli_turn_denies_approvals_fail_closed() {
	if !node_available() {
		return
	}
	fixture := os.join_path('tests', 'focus_reference', 'testing', 'fake-claude.mjs')
	if !os.exists(fixture) {
		return
	}
	shim := os.join_path(os.temp_dir(), 'veasel-fake-claude-test2.sh')
	os.write_file(shim, '#!/bin/sh\nexec node "${fixture}" "\$@"\n') or { panic(err) }
	os.chmod(shim, 0o755) or { panic(err) }
	defer {
		os.rm(shim) or {}
	}
	turn := run_claude_cli_turn(shim, os.getwd(), 'ask', '', 'please edit the file',
		30_000, ignore_provider_text_delta, deny_all_cli_approvals) or { panic(err) }
	assert turn.approvals_denied >= 1 // never auto-approved
	assert turn.outcome == 'completed' // fake completes after denial
}

fn test_complete_cli_provider_turn_against_fake_fixture() {
	if !node_available() {
		return
	}
	fixture := os.join_path('tests', 'focus_reference', 'testing', 'fake-claude.mjs')
	if !os.exists(fixture) {
		return
	}
	// The runner spawns spec.exec from the registry (PATH lookup), so
	// point PATH at a shim named after the real CLI for this test only.
	shim_dir := os.join_path(os.temp_dir(), 'veasel-cli-path-test')
	os.mkdir_all(shim_dir) or { panic(err) }
	shim := os.join_path(shim_dir, 'claude')
	os.write_file(shim, '#!/bin/sh\nexec node "${fixture}" "\$@"\n') or { panic(err) }
	os.chmod(shim, 0o755) or { panic(err) }
	old_path := os.getenv('PATH')
	os.setenv('PATH', shim_dir + ':' + old_path, true)
	defer {
		os.setenv('PATH', old_path, true)
		os.rm(shim) or {}
	}
	mut sink := &StreamedSink{}
	output := complete_cli_provider_turn([
		ChatMessage{
			role:    'user'
			content: 'hello'
		},
	], ModelConfig{
		provider: 'claude-code'
		model:    'default'
	}, os.getwd(), fn [mut sink] (delta string) ! {
		sink.text += delta
	}) or { panic(err) }
	streamed := sink.text
	assert output.provider == 'claude-code'
	assert output.model == 'fake-model-1' // reported by the CLI init frame
	assert output.content.contains('user: hello')
	assert output.usage.reported
	assert output.provider_attempts == 1
	assert streamed == output.content // streaming reuses the session delta path
}

fn test_cli_transcript_prompt_flattens_history() {
	prompt := cli_transcript_prompt([
		ChatMessage{
			role:    'system'
			content: 'be brief'
		},
		ChatMessage{
			role:    'user'
			content: 'hi'
		},
		ChatMessage{
			role:    'assistant'
			content: 'hello'
		},
	])
	assert prompt == 'system: be brief\n\nuser: hi\n\nassistant: hello'
	unsupported := complete_cli_provider_turn([
		ChatMessage{
			role:    'user'
			content: 'hi'
		},
	], ModelConfig{
		provider: 'no-such-provider'
		model:    'default'
	}, os.getwd(), ignore_provider_text_delta) or {
		assert err.msg().contains('unknown installed-CLI provider')
		return
	}
	panic('unknown providers must fail closed, got ${unsupported}')
}

fn test_cli_permission_mode_gate_rejects_unknown_mode() {
	os.setenv('VEASEL_CLI_PERMISSION_MODE', 'nonsense-mode', true)
	defer {
		os.unsetenv('VEASEL_CLI_PERMISSION_MODE')
	}
	if _ := complete_cli_provider_turn([
		ChatMessage{
			role:    'user'
			content: 'hi'
		},
	], ModelConfig{
		provider: 'claude-code'
		model:    'default'
	}, os.getwd(), ignore_provider_text_delta) {
		panic('unknown permission mode must fail closed before spawning')
	}
	// OpenCode is ask-only: accept-edits must be rejected pre-launch too.
	os.setenv('VEASEL_CLI_PERMISSION_MODE', 'accept-edits', true)
	if _ := complete_cli_provider_turn([
		ChatMessage{
			role:    'user'
			content: 'hi'
		},
	], ModelConfig{
		provider: 'opencode'
		model:    'default'
	}, os.getwd(), ignore_provider_text_delta) {
		panic('opencode accept-edits must fail closed (ask-only approvals)')
	}
}

fn test_cli_turn_deadline_already_exceeded_fails_before_launch() {
	if _ := complete_cli_provider_turn([
		ChatMessage{
			role:    'user'
			content: 'hi'
		},
	], ModelConfig{
		provider:         'claude-code'
		model:            'default'
		request_deadline: time.now().add(-1 * time.second)
	}, os.getwd(), ignore_provider_text_delta) {
		panic('expired deadline must fail before spawning the CLI')
	}
}

fn test_run_claude_cli_turn_with_explicit_approval() {
	if !node_available() {
		return
	}
	fixture := os.join_path('tests', 'focus_reference', 'testing', 'fake-claude.mjs')
	if !os.exists(fixture) {
		return
	}
	shim := os.join_path(os.temp_dir(), 'veasel-fake-claude-test3.sh')
	os.write_file(shim, '#!/bin/sh\nexec node "${fixture}" "\$@"\n') or { panic(err) }
	os.chmod(shim, 0o755) or { panic(err) }
	defer {
		os.rm(shim) or {}
	}
	turn := run_claude_cli_turn(shim, os.getwd(), 'ask', '', 'please edit the file',
		30_000, ignore_provider_text_delta, fn (_ string, tool_name string, _ string) bool {
			return tool_name == 'Edit'
		}) or { panic(err) }
	assert turn.approvals_approved == 1
	assert turn.approvals_denied == 0
	assert turn.text.contains('Fixed.')
}

fn test_run_custom_cli_turn_argv_only_and_rejects_shell_metachar() {
	if !node_available() {
		return
	}
	tmp_dir := os.join_path(os.temp_dir(), 'veasel-custom-cli-test-${os.getpid()}')
	os.mkdir_all(tmp_dir, mode: 0o700) or { panic(err) }
	defer {
		os.rmdir_all(tmp_dir) or {}
	}
	script := os.join_path(tmp_dir, 'custom-runner.cjs')
	os.write_file(script, '#!/usr/bin/env node\nconst fs = require("fs");\nconst stdin = fs.readFileSync(0, "utf8").trim();\nconsole.log(JSON.stringify({argv: process.argv.slice(2), stdin}));\n') or {
		panic(err)
	}
	os.chmod(script, 0o755) or { panic(err) }

	// Reject shell metacharacters in custom_command
	mut rejected := false
	run_custom_cli_turn_observed_with_env('sh;id', []string{}, os.getwd(), 'ask', 'hi',
		5_000, ignore_provider_text_delta, fn () ?string {
			return none
		}, map[string]string{}) or {
		rejected = true
	}
	assert rejected

	// Valid executable invoked strictly via discrete argv (no /bin/sh -c splitting)
	turn := run_custom_cli_turn_observed_with_env(script, ['--tag', 'a;b c'], os.getwd(),
		'ask', 'hello world', 10_000, ignore_provider_text_delta, fn () ?string {
			return none
		}, map[string]string{}) or { panic(err) }
	assert turn.content.contains('"--tag"')
	assert turn.content.contains('"a;b c"')
	assert turn.content.contains('"hello world"')
}

fn test_complete_cli_provider_turn_cursor_agent_auth_gate_and_stream() {
	if !node_available() {
		return
	}
	tmp_dir := os.join_path(os.temp_dir(), 'veasel-cursor-cli-test-${os.getpid()}')
	os.mkdir_all(tmp_dir, mode: 0o700) or { panic(err) }
	defer {
		os.rmdir_all(tmp_dir) or {}
	}
	fake_cursor := os.join_path(tmp_dir, 'cursor-agent')
	os.write_file(fake_cursor, '#!/usr/bin/env node
const fs = require("fs");
const args = process.argv.slice(2);
if (args[0] === "status") {
  const authed = process.env.VEASEL_TEST_CURSOR_AUTH === "1";
  console.log(JSON.stringify({ isAuthenticated: authed }));
  process.exit(0);
}
if (process.env.VEASEL_TEST_ARGS_OUT) {
  fs.writeFileSync(process.env.VEASEL_TEST_ARGS_OUT, JSON.stringify(args));
}
console.log(JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "Cursor hello" }] } }));
console.log(JSON.stringify({ type: "result", result: "Cursor hello" }));
') or {
		panic(err)
	}
	os.chmod(fake_cursor, 0o755) or { panic(err) }

	old_path := os.getenv('PATH')
	args_out := os.join_path(tmp_dir, 'args.json')
	os.setenv('PATH', '${tmp_dir}:${old_path}', true)
	os.setenv('VEASEL_TEST_ARGS_OUT', args_out, true)
	defer {
		os.setenv('PATH', old_path, true)
		os.unsetenv('VEASEL_TEST_CURSOR_AUTH')
		os.unsetenv('VEASEL_TEST_ARGS_OUT')
	}

	os.setenv('VEASEL_TEST_CURSOR_AUTH', '0', true)
	mut denied := false
	complete_cli_provider_turn([ChatMessage{
		role:    'user'
		content: 'ping'
	}], ModelConfig{
		provider: 'cursor-agent'
		harness:  'cursor-agent'
	}, os.getwd(), ignore_provider_text_delta) or {
		denied = true
	}
	assert denied

	os.setenv('VEASEL_TEST_CURSOR_AUTH', '1', true)
	turn := complete_cli_provider_turn([ChatMessage{
		role:    'user'
		content: 'ping'
	}], ModelConfig{
		provider: 'cursor-agent'
		harness:  'cursor-agent'
	}, os.getwd(), ignore_provider_text_delta) or { panic(err) }
	assert turn.content.contains('Cursor hello')
	recorded := os.read_file(args_out) or { panic(err) }
	assert recorded.contains('"--output-format","stream-json"')
	assert recorded.contains('"--stream-partial-output"')
}

fn test_complete_cli_provider_turn_agy_acp_and_copilot_fallback() {
	if !node_available() {
		return
	}
	tmp_dir := os.join_path(os.temp_dir(), 'veasel-agy-copilot-test-${os.getpid()}')
	os.mkdir_all(tmp_dir, mode: 0o700) or { panic(err) }
	defer {
		os.rmdir_all(tmp_dir) or {}
	}
	fake_agy := os.join_path(tmp_dir, 'agy')
	os.write_file(fake_agy, '#!/usr/bin/env node
const readline = require("readline");
const args = process.argv.slice(2);
if (args[0] !== "acp") {
  console.error("expected acp arg, got " + JSON.stringify(args));
  process.exit(2);
}
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } }));
  } else if (msg.method === "session/new") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "agy-sess-1" } }));
  } else if (msg.method === "session/prompt") {
    console.log(JSON.stringify({
      jsonrpc: "2.0",
      method: "session/update",
      params: { sessionId: "agy-sess-1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "Agy ACP ok" } } }
    }));
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } }));
  }
});
') or {
		panic(err)
	}
	os.chmod(fake_agy, 0o755) or { panic(err) }

	fake_copilot := os.join_path(tmp_dir, 'copilot')
	os.write_file(fake_copilot, '#!/usr/bin/env node
const args = process.argv.slice(2);
if (args[0] === "--acp") {
  process.exit(1);
}
if (args[0] === "-p") {
  console.log("Copilot headless fallback ok");
  process.exit(0);
}
process.exit(2);
') or {
		panic(err)
	}
	os.chmod(fake_copilot, 0o755) or { panic(err) }

	old_path := os.getenv('PATH')
	os.setenv('PATH', '${tmp_dir}:${old_path}', true)
	defer {
		os.setenv('PATH', old_path, true)
	}

	agy_turn := complete_cli_provider_turn([ChatMessage{
		role:    'user'
		content: 'hello agy'
	}], ModelConfig{
		provider: 'agy'
		harness:  'agy'
	}, os.getwd(), ignore_provider_text_delta) or { panic(err) }
	assert agy_turn.content.contains('Agy ACP ok')

	copilot_turn := complete_cli_provider_turn([ChatMessage{
		role:    'user'
		content: 'hello copilot'
	}], ModelConfig{
		provider: 'copilot-cli'
		harness:  'copilot-cli'
	}, os.getwd(), ignore_provider_text_delta) or { panic(err) }
	assert copilot_turn.content.contains('Copilot headless fallback ok')
}

fn test_acp_permission_preserves_tool_kind_and_locations() {
	if !node_available() {
		return
	}
	tmp_dir := os.join_path(os.temp_dir(), 'veasel-acp-perm-test-${os.getpid()}')
	os.mkdir_all(tmp_dir, mode: 0o700) or { panic(err) }
	defer {
		os.rmdir_all(tmp_dir) or {}
	}
	fake_acp := os.join_path(tmp_dir, 'copilot')
	os.write_file(fake_acp, '#!/usr/bin/env node
const readline = require("readline");
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } }));
  } else if (msg.method === "session/new") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "cop-sess-1" } }));
  } else if (msg.method === "session/prompt") {
    console.log(JSON.stringify({
      jsonrpc: "2.0",
      id: 99,
      method: "session/request_permission",
      params: {
        sessionId: "cop-sess-1",
        toolCall: {
          toolCallId: "tc-1",
          title: "Access paths outside trusted directories",
          kind: "read",
          rawInput: { path: "repo-a/README.md" },
          locations: [{ path: "repo-a/README.md" }]
        },
        options: [
          { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
          { optionId: "reject_once", kind: "reject_once", name: "Deny" }
        ]
      }
    }));
  } else if (msg.id === 99) {
    const approved = msg.result && msg.result.outcome && msg.result.outcome.optionId === "allow_once";
    console.log(JSON.stringify({
      jsonrpc: "2.0",
      method: "session/update",
      params: {
        sessionId: "cop-sess-1",
        update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: approved ? "APPROVED_WITH_LOCATIONS" : "DENIED" } }
      }
    }));
    console.log(JSON.stringify({ jsonrpc: "2.0", id: 3, result: { stopReason: "end_turn" } }));
  }
});
') or {
		panic(err)
	}
	os.chmod(fake_acp, 0o755) or { panic(err) }

	turn := run_acp_cli_turn(fake_acp, ['--acp'], tmp_dir, []AcpSessionConfig{}, '', 'read readme',
		15_000, ignore_provider_text_delta, fn (_ string, tool_name string, input_json string) bool {
			assert tool_name == 'Access paths outside trusted directories'
			decoded := json2.decode[map[string]json2.Any](input_json) or { panic(err) }
			assert (decoded['_acp_kind'] or { json2.Any('') }) as string == 'read'
			assert (decoded['_acp_title'] or { json2.Any('') }) as string == 'Access paths outside trusted directories'
			assert (decoded['path'] or { json2.Any('') }) as string == 'repo-a/README.md'
			locs := decoded['_acp_locations'] or { json2.Any([]json2.Any{}) }
			assert locs is []json2.Any && locs.len == 1
			return true
		}) or { panic(err) }
	assert turn.outcome == 'completed'
	assert turn.approvals_approved == 1
	assert turn.text == 'APPROVED_WITH_LOCATIONS'
}

fn test_acp_agy_accept_edits_and_project_context_delivery() {
	if !node_available() {
		return
	}
	tmp_dir := os.join_path(os.temp_dir(), 'veasel-agy-acp-ctx-test-${os.getpid()}')
	os.mkdir_all(tmp_dir, mode: 0o700) or { panic(err) }
	defer {
		os.rmdir_all(tmp_dir) or {}
	}
	args_log := os.join_path(tmp_dir, 'agy-args.json')
	prompt_log := os.join_path(tmp_dir, 'agy-prompts.jsonl')
	fake_agy := os.join_path(tmp_dir, 'agy')
	os.write_file(fake_agy, '#!/usr/bin/env node
const fs = require("fs");
const readline = require("readline");
fs.writeFileSync("${args_log}", JSON.stringify(process.argv.slice(2)));
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } }));
  } else if (msg.method === "session/new" || msg.method === "session/load") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "agy-ctx-1" } }));
  } else if (msg.method === "session/set_config_option") {
    fs.appendFileSync("${prompt_log}", JSON.stringify({ config: msg.params }) + "\\n");
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { configOptions: [] } }));
  } else if (msg.method === "session/prompt") {
    fs.appendFileSync("${prompt_log}", JSON.stringify({ prompt: msg.params.prompt[0].text }) + "\\n");
    console.log(JSON.stringify({
      jsonrpc: "2.0",
      method: "session/update",
      params: { sessionId: "agy-ctx-1", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "AGY_ACP_MODE_OK" } } }
    }));
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { stopReason: "end_turn" } }));
  }
});
') or {
		panic(err)
	}
	os.chmod(fake_agy, 0o755) or { panic(err) }

	old_path := os.getenv('PATH')
	os.setenv('PATH', '${tmp_dir}:${old_path}', true)
	defer {
		os.setenv('PATH', old_path, true)
	}

	mut store := open_store(os.join_path(tmp_dir, 'store.db')) or { panic(err) }
	defer {
		store.close() or {}
	}
	sess := store.create_session(SessionInput{
		title:           'Agy ACP test'
		directory:       tmp_dir
		permission_mode: 'accept-edits'
	}) or { panic(err) }

	proj_ctx := '<veasel_project_context>\nProject: Demo\n</veasel_project_context>'
	turn1 := complete_cli_provider_turn_with_resume_and_context(mut store, sess.id, [
		ChatMessage{
			role:    'system'
			content: 'Base instructions\n\n' + proj_ctx
		},
		ChatMessage{
			role:    'user'
			content: 'Inspect repos'
		},
	], ModelConfig{
		provider:        'agy'
		harness:         'agy'
		permission_mode: 'accept-edits'
	}, tmp_dir, ignore_provider_text_delta, deny_all_cli_approvals, CliAssistantContext{
		project_context:  proj_ctx
		project_add_dirs: ['/tmp/repo-one']
	}) or { panic(err) }
	assert turn1.content.contains('AGY_ACP_MODE_OK')
	args_recorded := os.read_file(args_log) or { panic(err) }
	assert args_recorded.contains('"acp"'), args_recorded
	assert args_recorded.contains('"--add-dir","/tmp/repo-one"'), args_recorded

	// Resumed turn must still deliver <veasel_project_context> even though cli_resume_prompt selects only latest user text.
	turn2 := complete_cli_provider_turn_with_resume_and_context(mut store, sess.id, [
		ChatMessage{
			role:    'system'
			content: 'Base instructions\n\n' + proj_ctx
		},
		ChatMessage{
			role:    'user'
			content: 'Follow up'
		},
	], ModelConfig{
		provider:        'agy'
		harness:         'agy'
		permission_mode: 'plan'
	}, tmp_dir, ignore_provider_text_delta, deny_all_cli_approvals, CliAssistantContext{
		project_context: proj_ctx
	}) or { panic(err) }
	assert turn2.content.contains('AGY_ACP_MODE_OK')

	recorded_lines := (os.read_file(prompt_log) or { panic(err) }).split_into_lines().filter(it.trim_space().len > 0)
	assert recorded_lines.any(it.contains('"configId":"mode","value":"accept-edits"'))
	assert recorded_lines.any(it.contains('"configId":"mode","value":"plan"'))
	prompt_lines := recorded_lines.filter(it.contains('"prompt":'))
	assert prompt_lines.len == 2
	assert prompt_lines[0].contains('<veasel_project_context>')
	assert prompt_lines[1].contains('<veasel_project_context>')
	assert prompt_lines[1].contains('Follow up')

	// Resumed turn asking about <veasel_project_context> by tag name still receives the full block.
	turn3 := complete_cli_provider_turn_with_resume_and_context(mut store, sess.id, [
		ChatMessage{
			role:    'user'
			content: 'Confirm whether you received a <veasel_project_context> block.'
		},
	], ModelConfig{
		provider:        'agy'
		harness:         'agy'
		permission_mode: 'accept-edits'
	}, tmp_dir, ignore_provider_text_delta, deny_all_cli_approvals, CliAssistantContext{
		project_context: proj_ctx
	}) or { panic(err) }
	assert turn3.content.contains('AGY_ACP_MODE_OK')
	recorded_after_turn3 := (os.read_file(prompt_log) or { panic(err) }).split_into_lines().filter(it.contains('"prompt":'))
	assert recorded_after_turn3.len == 3
	assert recorded_after_turn3[2].contains('</veasel_project_context>')

	// acp_permission_input_json merges toolCall.args (used by agy read_file) with kind/title/locations.
	raw_tc := json2.decode[map[string]json2.Any]('{"toolCallId":"c1","name":"read_file","kind":"read","title":"File README.md","args":{"Path":"/tmp/repo/README.md","StartLine":1},"locations":[{"path":"/tmp/repo/README.md"}]}') or {
		panic(err)
	}
	merged_json := acp_permission_input_json(raw_tc)
	merged := json2.decode[map[string]json2.Any](merged_json) or { panic(err) }
	assert (merged['Path'] or { json2.Any('') }) as string == '/tmp/repo/README.md'
	assert (merged['_acp_kind'] or { json2.Any('') }) as string == 'read'

	// Empty toolCall.name and toolCall.title fall back to toolCall.kind so deciders never see "".
	fake_muse := os.join_path(tmp_dir, 'muse-empty-name')
	os.write_file(fake_muse, '#!/usr/bin/env node
const readline = require("readline");
const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
rl.on("line", (line) => {
  if (!line.trim()) return;
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: 1 } }));
  } else if (msg.method === "session/new") {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: msg.id, result: { sessionId: "muse-s1" } }));
  } else if (msg.method === "session/prompt") {
    console.log(JSON.stringify({
      jsonrpc: "2.0",
      id: 77,
      method: "session/request_permission",
      params: {
        sessionId: "muse-s1",
        toolCall: { toolCallId: "tc-empty", kind: "read", rawInput: { path: "README.md" } },
        options: [
          { optionId: "allow_once", kind: "allow_once", name: "Allow once" },
          { optionId: "reject_once", kind: "reject_once", name: "Deny" }
        ]
      }
    }));
  } else if (msg.id === 77) {
    console.log(JSON.stringify({ jsonrpc: "2.0", id: 3, result: { stopReason: "end_turn" } }));
  }
});
') or {
		panic(err)
	}
	os.chmod(fake_muse, 0o755) or { panic(err) }
	mut seen_tool_ref := &StreamedFlag{}
	muse_turn := run_acp_cli_turn(fake_muse, ['acp'], tmp_dir, []AcpSessionConfig{},
		'', 'inspect', 15_000, ignore_provider_text_delta, fn [mut seen_tool_ref] (_ string, tool_name string, _ string) bool {
			if tool_name == 'read' {
				seen_tool_ref.value = true
				return true
			}
			return false
		}) or { panic(err) }
	assert muse_turn.outcome == 'completed'
	assert muse_turn.approvals_approved == 1
	assert seen_tool_ref.value
}
