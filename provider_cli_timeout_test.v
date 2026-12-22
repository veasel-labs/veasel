module main

import os
import time
import uuid

struct SteerDrainCounter {
mut:
	calls int
	sent  bool
}

struct CliActivityCounter {
mut:
	count int
}

fn timeout_test_node_available() bool {
	result := os.execute('node --version')
	return result.exit_code == 0
}

fn write_timeout_test_script(dir string, name string, js_body string) string {
	script_path := os.join_path(dir, '${name}.mjs')
	shim_path := os.join_path(dir, name)
	os.write_file(script_path, js_body) or { panic(err) }
	os.write_file(shim_path, '#!/bin/sh\nexec node "${script_path}" "$@"\n') or { panic(err) }
	os.chmod(shim_path, 0o755) or { panic(err) }
	return shim_path
}

fn test_cli_turn_timeout_active_stdout_and_stderr_streams_reset_idle_clock() {
	if !timeout_test_node_available() {
		eprintln('skip: node unavailable for cli timeout test')
		return
	}
	root := os.join_path(os.temp_dir(), 'veasel-cli-timeout-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	// Emits periodic stdout text deltas every 250ms over ~1.75s (> 600ms idle timeout).
	stdout_script := write_timeout_test_script(root, 'claude-stdout-stream', '
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const frame = JSON.parse(line);
  if (frame.type !== "user") return;
  console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "sess-stream", model: "claude-opus-5-5" }));
  let tick = 0;
  const timer = setInterval(() => {
    tick++;
    console.log(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "p" + tick } } }));
    if (tick >= 7) {
      clearInterval(timer);
      console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "p1p2p3p4p5p6p7", session_id: "sess-stream", usage: { input_tokens: 4, output_tokens: 7 } }));
      rl.close();
      process.exit(0);
    }
  }, 250);
});
')
	turn := run_claude_cli_turn(stdout_script, root, 'ask', '', 'stream', 600,
		ignore_provider_text_delta, deny_all_cli_approvals) or { panic(err) }
	assert turn.outcome == 'completed'
	assert turn.text == 'p1p2p3p4p5p6p7'

	// Emits periodic stderr heartbeats every 200ms over ~1.4s (> 600ms idle timeout) before stdout result.
	stderr_script := write_timeout_test_script(root, 'claude-stderr-stream', '
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const frame = JSON.parse(line);
  if (frame.type !== "user") return;
  console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "sess-err", model: "claude-opus-5-5" }));
  let tick = 0;
  const timer = setInterval(() => {
    tick++;
    process.stderr.write("heartbeat-" + tick + "\\n");
    if (tick >= 7) {
      clearInterval(timer);
      console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "stderr-kept-alive", session_id: "sess-err", usage: { input_tokens: 3, output_tokens: 3 } }));
      rl.close();
      process.exit(0);
    }
  }, 200);
});
')
	stderr_turn := run_claude_cli_turn(stderr_script, root, 'ask', '', 'heartbeat', 600,
		ignore_provider_text_delta, deny_all_cli_approvals) or { panic(err) }
	assert stderr_turn.outcome == 'completed'
	assert stderr_turn.text == 'stderr-kept-alive'
}

fn test_cli_turn_timeout_silent_stall_and_env_override_fail_cleanly() {
	if !timeout_test_node_available() {
		return
	}
	root := os.join_path(os.temp_dir(), 'veasel-cli-stall-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	silent_script := write_timeout_test_script(root, 'claude-silent', '
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", () => {});
setTimeout(() => process.exit(0), 10000);
')
	if _ := run_claude_cli_turn(silent_script, root, 'ask', '', 'stall', 400,
		ignore_provider_text_delta, deny_all_cli_approvals) {
		panic('expected silent claude CLI to fail on inactivity timeout')
	} else {
		assert err.msg().contains('timed out after 400ms of inactivity')
	}

	// Verify VEASEL_CLI_TURN_TIMEOUT_MS is honored when explicit timeout_ms == 0
	// and keeps an active stream alive past 1000ms.
	old_env := os.getenv_opt('VEASEL_CLI_TURN_TIMEOUT_MS')
	os.setenv('VEASEL_CLI_TURN_TIMEOUT_MS', '1000', true)
	defer {
		if val := old_env {
			os.setenv('VEASEL_CLI_TURN_TIMEOUT_MS', val, true)
		} else {
			os.unsetenv('VEASEL_CLI_TURN_TIMEOUT_MS')
		}
	}
	assert configured_cli_turn_timeout_ms(0) == 1_000
	assert configured_cli_turn_timeout_ms(600) == 600

	env_stream_script := write_timeout_test_script(root, 'claude-env-stream', '
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const frame = JSON.parse(line);
  if (frame.type !== "user") return;
  let tick = 0;
  const timer = setInterval(() => {
    tick++;
    console.log(JSON.stringify({ type: "stream_event", event: { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: "x" } } }));
    if (tick >= 5) {
      clearInterval(timer);
      console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "xxxxx", session_id: "sess-env", usage: { input_tokens: 1, output_tokens: 5 } }));
      rl.close();
      process.exit(0);
    }
  }, 350);
});
')
	env_turn := run_claude_cli_turn(env_stream_script, root, 'ask', '', 'env-stream', 0,
		ignore_provider_text_delta, deny_all_cli_approvals) or { panic(err) }
	assert env_turn.outcome == 'completed'
	assert env_turn.text == 'xxxxx'
}

fn test_codex_and_acp_sessions_reset_idle_on_activity_and_fail_on_stall() {
	if !timeout_test_node_available() {
		return
	}
	root := os.join_path(os.temp_dir(), 'veasel-codex-acp-idle-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	codex_active := write_timeout_test_script(root, 'codex-active', '
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    console.log(JSON.stringify({ id: msg.id, result: {} }));
  } else if (msg.method === "thread/start") {
    console.log(JSON.stringify({ id: msg.id, result: { thread: { id: "thr-idle" }, model: "gpt-codex" } }));
  } else if (msg.method === "turn/start") {
    console.log(JSON.stringify({ id: msg.id, result: { turn: { id: "turn-1" } } }));
    let tick = 0;
    const timer = setInterval(() => {
      tick++;
      process.stderr.write("codex-hb-" + tick + "\\n");
      if (tick >= 6) {
        clearInterval(timer);
        console.log(JSON.stringify({ method: "item/agentMessage/delta", params: { threadId: "thr-idle", delta: "codex-ok" } }));
        console.log(JSON.stringify({ method: "turn/completed", params: { threadId: "thr-idle", turn: { status: "completed" } } }));
        rl.close();
        process.exit(0);
      }
    }, 200);
  }
});
')
	mut activity := &CliActivityCounter{}
	codex_hooks := CliTurnHooks{
		on_activity: fn [mut activity] () {
			activity.count++
		}
	}
	codex_res := run_codex_cli_turn_cancellable_observed_with_env_and_flags_and_hooks(codex_active,
		root, 'ask', '', '', 'go', 500, ignore_provider_text_delta, deny_all_cli_approvals,
		unsafe { nil }, unsafe { nil }, map[string]string{}, []string{}, codex_hooks) or {
		panic(err)
	}
	assert codex_res.outcome == 'completed'
	assert codex_res.text == 'codex-ok'
	assert activity.count >= 5

	codex_stalled := write_timeout_test_script(root, 'codex-stalled', '
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") console.log(JSON.stringify({ id: msg.id, result: {} }));
});
setTimeout(() => process.exit(0), 10000);
')
	if _ := run_codex_cli_turn(codex_stalled, root, 'ask', '', '', 'stall', 350,
		ignore_provider_text_delta, deny_all_cli_approvals) {
		panic('expected silent codex CLI to fail on inactivity timeout')
	} else {
		assert err.msg().contains('timed out after 350ms of inactivity')
	}

	acp_active := write_timeout_test_script(root, 'acp-active', '
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    console.log(JSON.stringify({ id: msg.id, result: { protocolVersion: 1 } }));
  } else if (msg.method === "session/new") {
    console.log(JSON.stringify({ id: msg.id, result: { sessionId: "acp-idle" } }));
  } else if (msg.method === "session/prompt") {
    let tick = 0;
    const timer = setInterval(() => {
      tick++;
      console.log(JSON.stringify({ method: "session/update", params: { sessionId: "acp-idle", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "a" } } } }));
      if (tick >= 6) {
        clearInterval(timer);
        console.log(JSON.stringify({ id: msg.id, result: { stopReason: "end_turn" } }));
        rl.close();
        process.exit(0);
      }
    }, 200);
  }
});
')
	acp_res := run_opencode_cli_turn(acp_active, root, '', 'go', 500,
		ignore_provider_text_delta, deny_all_cli_approvals) or { panic(err) }
	assert acp_res.outcome == 'completed'
	assert acp_res.text == 'aaaaaa'

	acp_stalled := write_timeout_test_script(root, 'acp-stalled', '
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") console.log(JSON.stringify({ id: msg.id, result: { protocolVersion: 1 } }));
});
setTimeout(() => process.exit(0), 10000);
')
	if _ := run_opencode_cli_turn(acp_stalled, root, '', 'stall', 350,
		ignore_provider_text_delta, deny_all_cli_approvals) {
		panic('expected silent ACP CLI to fail on inactivity timeout')
	} else {
		assert err.msg().contains('timed out after 350ms of inactivity')
	}
}

fn test_operations_outer_idle_watchdog_and_configured_max_turn_duration() {
	old_max := os.getenv_opt('VEASEL_MAX_TURN_DURATION_MS')
	defer {
		if val := old_max {
			os.setenv('VEASEL_MAX_TURN_DURATION_MS', val, true)
		} else {
			os.unsetenv('VEASEL_MAX_TURN_DURATION_MS')
		}
	}
	os.unsetenv('VEASEL_MAX_TURN_DURATION_MS')
	assert configured_max_turn_duration() == 3_600_000 * time.millisecond
	os.setenv('VEASEL_MAX_TURN_DURATION_MS', '2700000', true)
	assert configured_max_turn_duration() == 2_700_000 * time.millisecond

	root := os.join_path(os.temp_dir(), 'veasel-watchdog-${uuid.new_v4().str()}')
	os.mkdir_all(os.join_path(root, 'plugins')) or { panic(err) }
	defer { os.rmdir_all(root) or {} }
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	session := store.create_session(SessionInput{ title: 'Watchdog', directory: root }) or {
		panic(err)
	}
	mut app := new_app(store, os.join_path(root, 'plugins'))
	defer { app.close() }

	op_id, mut turn_ctx, cancel, _ := app.begin_turn_operation(session.id, '') or { panic(err) }
	defer {
		app.finish_turn_operation(op_id)
		cancel()
	}

	// Lower idle_timeout_ms before activation to verify register_turn_operation
	// initializes watchdog_active == false and does not expire while waiting pre-lock.
	mut registry := app.operation_registry
	mut registry_lock := registry.mutex
	registry_lock.lock()
	mut pre_op := registry.operations[op_id] or { panic('missing operation') }
	assert !pre_op.watchdog_active
	pre_op.idle_timeout_ms = 250
	registry.operations[op_id] = pre_op
	registry_lock.unlock()

	time.sleep(1150 * time.millisecond)
	assert !app.is_turn_operation_idle_expired(op_id)
	assert turn_context_error(mut turn_ctx) == none

	app.activate_turn_operation_idle_watchdog(op_id)
	registry_lock.lock()
	mut op := registry.operations[op_id] or { panic('missing operation') }
	assert op.watchdog_active
	op.idle_timeout_ms = 350
	registry.operations[op_id] = op
	registry_lock.unlock()

	// Periodic touch_turn_operation_activity keeps turn alive past 350ms idle threshold.
	for _ in 0 .. 8 {
		time.sleep(160 * time.millisecond)
		app.touch_turn_operation_activity(op_id)
	}
	assert !app.is_turn_operation_idle_expired(op_id)
	assert turn_context_error(mut turn_ctx) == none

	// Pausing around approval wait prevents idle expiry even without activity touches.
	app.begin_turn_approval_wait(op_id)
	time.sleep(1200 * time.millisecond)
	assert !app.is_turn_operation_idle_expired(op_id)
	assert turn_context_error(mut turn_ctx) == none
	app.end_turn_approval_wait(op_id)

	// Without touches or pending approvals, the watchdog expires the idle operation.
	deadline := time.now().add(3 * time.second)
	for time.now() < deadline {
		if app.is_turn_operation_idle_expired(op_id) {
			break
		}
		time.sleep(50 * time.millisecond)
	}
	assert app.is_turn_operation_idle_expired(op_id)
	assert turn_context_error(mut turn_ctx) == ?string('cancelled')
}

fn test_claude_model_forwarding_and_argv_safety() {
	assert cli_flags_specify_model(['-m', 'claude-opus-5-5'])
	assert cli_flags_specify_model(['-m=claude-opus-5-5'])
	assert cli_flags_specify_model(['--model', 'claude-opus-5-5'])
	assert cli_flags_specify_model(['--model=claude-opus-5-5'])
	assert !cli_flags_specify_model([' --model', 'claude-opus-5-5'])
	assert !cli_flags_specify_model(['--verbose'])

	with_model := claude_cli_args_with_model('ask', 'sess-1', 'claude-opus-5-5')
	assert with_model.contains('--model')
	idx := with_model.index('--model')
	assert idx >= 0 && idx + 1 < with_model.len
	assert with_model[idx + 1] == 'claude-opus-5-5'

	default_args := claude_cli_args_with_model('ask', '', 'default')
	assert !default_args.contains('--model')
	empty_args := claude_cli_args_with_model('ask', '', '')
	assert !empty_args.contains('--model')

	assert is_safe_claude_model_name('claude-opus-5-5')
	assert is_safe_claude_model_name('anthropic/claude-opus-5-5:latest')
	assert !is_safe_claude_model_name('')
	assert !is_safe_claude_model_name('default')
	assert !is_safe_claude_model_name('--dangerously-skip-permissions')
	assert !is_safe_claude_model_name('claude opus')
	assert !is_safe_claude_model_name('a'.repeat(129))

	if _ := run_claude_cli_turn_observed_with_env_and_flags_and_hooks('claude', os.getwd(),
		'ask', '', 'hello', 5_000, ignore_provider_text_delta, deny_all_cli_approvals,
		unsafe { nil }, unsafe { nil }, map[string]string{}, []string{}, CliTurnHooks{
			model: '--dangerously-skip-permissions'
		}) {
		panic('unsafe claude model id must fail closed before spawning')
	} else {
		assert err.msg().contains('refusing unsafe claude model id')
	}

	if !timeout_test_node_available() {
		return
	}
	root := os.join_path(os.temp_dir(), 'veasel-claude-model-argv-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	argv_log := os.join_path(root, 'argv.json')
	fake_claude := write_timeout_test_script(root, 'claude', '
import fs from "node:fs";
import readline from "node:readline";
const logPath = process.env.VEASEL_TEST_ARGV_LOG;
fs.appendFileSync(logPath, JSON.stringify(process.argv.slice(2)) + "\\n");
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const frame = JSON.parse(line);
  if (frame.type !== "user") return;
  console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "sess-model", model: "claude-opus-5-5" }));
  console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "ok", session_id: "sess-model", usage: { input_tokens: 1, output_tokens: 1 } }));
  rl.close();
  process.exit(0);
});
')
	old_path := os.getenv('PATH')
	os.setenv('PATH', root + ':' + old_path, true)
	os.setenv('VEASEL_TEST_ARGV_LOG', argv_log, true)
	defer {
		os.setenv('PATH', old_path, true)
		os.unsetenv('VEASEL_TEST_ARGV_LOG')
	}

	out1 := complete_cli_provider_turn([
		ChatMessage{
			role:    'user'
			content: 'hi'
		},
	], ModelConfig{
		provider: 'claude-code'
		model:    'claude-opus-5-5'
	}, root, ignore_provider_text_delta) or { panic(err) }
	assert out1.model == 'claude-opus-5-5'

	// When cli_flags already specifies --model, runner must not duplicate --model.
	_ = run_claude_cli_turn_observed_with_env_and_flags_and_hooks(fake_claude, root, 'ask',
		'', 'hi', 5_000, ignore_provider_text_delta, deny_all_cli_approvals, unsafe { nil },
		unsafe { nil }, map[string]string{}, ['--model', 'claude-sonnet-4-5'], CliTurnHooks{
			model: 'claude-opus-5-5'
		}) or { panic(err) }

	lines := os.read_lines(argv_log) or { panic(err) }
	assert lines.len == 2
	assert lines[0].contains('"--model","claude-opus-5-5"')
	assert lines[1].count('"--model"') == 1
	assert lines[1].contains('"--model","claude-sonnet-4-5"')
}

fn test_cli_mid_turn_steer_drain_only_runs_for_claude_stream_json() {
	if !timeout_test_node_available() {
		return
	}
	root := os.join_path(os.temp_dir(), 'veasel-cli-steer-drain-${uuid.new_v4().str()}')
	os.mkdir_all(root) or { panic(err) }
	defer { os.rmdir_all(root) or {} }

	stdin_log := os.join_path(root, 'claude-stdin.jsonl')
	_ = write_timeout_test_script(root, 'claude', '
import fs from "node:fs";
import readline from "node:readline";
const logPath = process.env.VEASEL_TEST_STDIN_LOG;
const rl = readline.createInterface({ input: process.stdin });
let gotInitial = false;
rl.on("line", (line) => {
  fs.appendFileSync(logPath, line + "\\n");
  const frame = JSON.parse(line);
  if (frame.type === "user" && !gotInitial) {
    gotInitial = true;
    console.log(JSON.stringify({ type: "system", subtype: "init", session_id: "sess-steer", model: "claude-opus-5-5" }));
  } else if (frame.type === "user" && gotInitial) {
    console.log(JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "steered-ok", session_id: "sess-steer", usage: { input_tokens: 2, output_tokens: 2 } }));
    rl.close();
    process.exit(0);
  }
});
setTimeout(() => process.exit(1), 5000);
')
	_ = write_timeout_test_script(root, 'codex', '
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    console.log(JSON.stringify({ id: msg.id, result: {} }));
  } else if (msg.method === "thread/start") {
    console.log(JSON.stringify({ id: msg.id, result: { thread: { id: "thr-s" }, model: "gpt-codex" } }));
  } else if (msg.method === "turn/start") {
    console.log(JSON.stringify({ id: msg.id, result: { turn: { id: "turn-s" } } }));
    setTimeout(() => {
      console.log(JSON.stringify({ method: "item/agentMessage/delta", params: { threadId: "thr-s", delta: "codex-no-steer" } }));
      console.log(JSON.stringify({ method: "turn/completed", params: { threadId: "thr-s", turn: { status: "completed" } } }));
      rl.close();
      process.exit(0);
    }, 350);
  }
});
')
	_ = write_timeout_test_script(root, 'opencode', '
import readline from "node:readline";
const rl = readline.createInterface({ input: process.stdin });
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    console.log(JSON.stringify({ id: msg.id, result: { protocolVersion: 1 } }));
  } else if (msg.method === "session/new") {
    console.log(JSON.stringify({ id: msg.id, result: { sessionId: "acp-s" } }));
  } else if (msg.method === "session/prompt") {
    setTimeout(() => {
      console.log(JSON.stringify({ method: "session/update", params: { sessionId: "acp-s", update: { sessionUpdate: "agent_message_chunk", content: { type: "text", text: "acp-no-steer" } } } }));
      console.log(JSON.stringify({ id: msg.id, result: { stopReason: "end_turn" } }));
      rl.close();
      process.exit(0);
    }, 350);
  }
});
')

	old_path := os.getenv('PATH')
	os.setenv('PATH', root + ':' + old_path, true)
	os.setenv('VEASEL_TEST_STDIN_LOG', stdin_log, true)
	defer {
		os.setenv('PATH', old_path, true)
		os.unsetenv('VEASEL_TEST_STDIN_LOG')
	}

	mut claude_steer := &SteerDrainCounter{}
	claude_out := complete_cli_provider_turn([
		ChatMessage{
			role:    'user'
			content: 'start'
		},
	], ModelConfig{
		provider:           'claude-code'
		model:              'claude-opus-5-5'
		cli_steer_drain_fn: fn [mut claude_steer] () string {
			claude_steer.calls++
			if !claude_steer.sent {
				claude_steer.sent = true
				return 'focus on tests'
			}
			return ''
		}
	}, root, ignore_provider_text_delta) or { panic(err) }
	assert claude_out.content == 'steered-ok'
	assert claude_steer.sent
	stdin_dump := os.read_file(stdin_log) or { panic(err) }
	assert stdin_dump.contains('focus on tests')
	assert stdin_dump.contains('"type":"user"')

	mut codex_steer := &SteerDrainCounter{}
	codex_out := complete_cli_provider_turn([
		ChatMessage{
			role:    'user'
			content: 'start'
		},
	], ModelConfig{
		provider:           'codex'
		model:              'default'
		cli_steer_drain_fn: fn [mut codex_steer] () string {
			codex_steer.calls++
			return 'should-not-drain'
		}
	}, root, ignore_provider_text_delta) or { panic(err) }
	assert codex_out.content == 'codex-no-steer'
	assert codex_steer.calls == 0

	mut acp_steer := &SteerDrainCounter{}
	acp_out := complete_cli_provider_turn([
		ChatMessage{
			role:    'user'
			content: 'start'
		},
	], ModelConfig{
		provider:           'opencode'
		model:              'default'
		cli_steer_drain_fn: fn [mut acp_steer] () string {
			acp_steer.calls++
			return 'should-not-drain'
		}
	}, root, ignore_provider_text_delta) or { panic(err) }
	assert acp_out.content == 'acp-no-steer'
	assert acp_steer.calls == 0
}
