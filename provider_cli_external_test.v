module main

import os
import time
import json2

fn test_external_harness_registry_descriptors_and_capabilities() {
	expected := {
		'pi':        ['pi']
		'goose':     ['goose']
		'aider':     ['aider']
		'qwen-code': ['qwen']
	}
	for id, binaries in expected {
		spec := provider_cli_by_id(id) or { panic('missing external harness spec: ${id}') }
		assert spec.binary_names == binaries
		assert spec.version_args == ['--version']
		assert spec.status == 'experimental'
		assert !spec.session_resume_verified
		assert provider_cli_protocol_wired(spec.protocol)
		if id == 'pi' {
			assert spec.permission_modes.len == 0
			status := provider_cli_status_from_probe(spec, '/usr/local/bin/${spec.exec}',
				'1.0.0', true)
			assert !status.launchable
			assert !provider_cli_is_ready(status)
			if _ := validate_provider_cli_launch(id, 'ask') {
				panic('pi without permission modes must fail closed on session launch')
			}
		} else {
			assert 'ask' in spec.permission_modes
			status := provider_cli_status_from_probe(spec, '/usr/local/bin/${spec.exec}',
				'1.0.0', true)
			assert status.launchable
			assert provider_cli_is_ready(status)
		}
	}

	agy := provider_cli_by_id('agy') or { panic('missing agy') }
	assert agy.exec == 'agy'
	assert agy.binary_names == ['agy']
	assert agy.protocol == 'acp'
	assert agy.acp_args == ['acp']
	assert agy.supports_streaming_json
	assert agy.supports_session_resume
	assert agy.supports_mcp
	assert agy.supports_approvals
	assert agy.permission_modes == ['ask', 'accept-edits', 'plan', 'bypass']

	copilot := provider_cli_by_id('copilot-cli') or { panic('missing copilot-cli') }
	assert copilot.binary_names == ['copilot', 'gh']
	assert copilot.protocol == 'acp'
	assert copilot.acp_args == ['--acp']
	assert copilot.supports_mcp
	assert copilot.supports_approvals
	assert copilot.permission_modes == ['ask', 'accept-edits', 'plan', 'bypass']

	cursor := provider_cli_by_id('cursor-agent') or { panic('missing cursor-agent') }
	assert cursor.protocol == 'cursor-stream-json'
	assert cursor.supports_streaming_json
	assert cursor.supports_approvals
	assert cursor.permission_modes == ['ask', 'plan', 'bypass']

	pi_spec := provider_cli_by_id('pi') or { panic('missing pi') }
	assert pi_spec.supports_streaming_json
	assert pi_spec.supports_session_resume
	assert !pi_spec.supports_mcp
	assert !pi_spec.supports_approvals

	goose := provider_cli_by_id('goose') or { panic('missing goose') }
	assert goose.supports_streaming_json
	assert goose.supports_session_resume
	assert goose.supports_mcp
	assert goose.supports_approvals

	aider := provider_cli_by_id('aider') or { panic('missing aider') }
	assert !aider.supports_streaming_json
	assert !aider.supports_session_resume
	assert !aider.supports_mcp
	assert aider.supports_approvals

	qwen := provider_cli_by_id('qwen-code') or { panic('missing qwen-code') }
	assert qwen.supports_streaming_json
	assert !qwen.supports_session_resume
	assert qwen.supports_mcp
	assert qwen.supports_approvals
}

fn test_external_harness_discovery_and_status_capability_reporting() {
	copilot := provider_cli_by_id('copilot-cli') or { panic('missing copilot-cli') }

	// Prefers standalone `copilot` when present.
	bin1, path1 := provider_cli_resolve_binary(copilot, fn (name string) ?string {
		if name == 'copilot' {
			return '/usr/local/bin/copilot'
		}
		if name == 'gh' {
			return '/usr/bin/gh'
		}
		return none
	})
	assert bin1 == 'copilot'
	assert path1 == '/usr/local/bin/copilot'

	// Falls back to `gh` when standalone `copilot` is absent.
	bin2, path2 := provider_cli_resolve_binary(copilot, fn (name string) ?string {
		if name == 'gh' {
			return '/usr/bin/gh'
		}
		return none
	})
	assert bin2 == 'gh'
	assert path2 == '/usr/bin/gh'

	// Returns empty when neither binary is present.
	bin3, path3 := provider_cli_resolve_binary(copilot, fn (_ string) ?string {
		return none
	})
	assert bin3 == ''
	assert path3 == ''

	// Status snapshot exposes honest capability matrix fields.
	agy := provider_cli_by_id('agy') or { panic('missing agy') }
	status := provider_cli_status_from_probe(agy, '/usr/bin/agy', '1.5.30', true)
	assert status.installed
	assert status.version == '1.5.30'
	assert status.binary_names == ['agy']
	assert status.version_args == ['--version']
	assert status.auth_check.len == 0
	assert status.auth_state == 'probe-present'
	assert status.supports_streaming_json
	assert status.supports_session_resume
	assert status.supports_mcp
	assert status.supports_approvals
	assert status.status == 'verified'
	assert status.launchable

	claude := provider_cli_by_id('claude-code') or { panic('missing claude-code') }
	claude_status := provider_cli_status_from_probe(claude, '/usr/bin/claude', '2.1.330', false)
	assert claude_status.auth_check == ['auth', 'status', '--json']
	assert claude_status.status == 'verified'
	assert claude_status.supports_streaming_json
	assert claude_status.supports_approvals
}

fn test_external_harness_argv_construction_and_fail_closed_modes() {
	// Antigravity CLI (agy) - never emits --approval-mode default, omits --input-format stream-json when -p is passed
	a_ask := agy_cli_args('Fix the bug', 'ask', 'gemini-3-pro', 'sess_123') or { panic(err) }
	assert a_ask == ['-p', 'Fix the bug', '--output-format', 'stream-json', '--model', 'gemini-3-pro',
		'--resume', 'sess_123']
	assert '--approval-mode' !in a_ask
	assert '--input-format' !in a_ask
	a_edit := agy_cli_args('Fix', 'accept-edits', 'default', '') or { panic(err) }
	assert a_edit == ['-p', 'Fix', '--output-format', 'stream-json', '--mode', 'accept-edits']
	a_plan := agy_cli_args('Plan it', 'plan', '', '') or { panic(err) }
	assert a_plan == ['-p', 'Plan it', '--output-format', 'stream-json', '--mode', 'plan']
	a_yolo := agy_cli_args('Ship it', 'bypass', '', '') or { panic(err) }
	assert a_yolo == ['-p', 'Ship it', '--output-format', 'stream-json',
		'--dangerously-skip-permissions']
	a_unknown := agy_cli_args('Check', 'totally-unknown', '', '') or { panic(err) }
	assert a_unknown == ['-p', 'Check', '--output-format', 'stream-json']

	// Cursor Agent
	cur_ask := cursor_cli_args('Inspect', 'ask', 'sonnet-4', '') or { panic(err) }
	assert cur_ask == ['-p', '--output-format', 'stream-json', '--stream-partial-output', '--mode',
		'ask', '--model', 'sonnet-4', 'Inspect']
	cur_plan := cursor_cli_args('Plan', 'plan', '', '') or { panic(err) }
	assert cur_plan == ['-p', '--output-format', 'stream-json', '--stream-partial-output', '--mode',
		'plan', 'Plan']
	cur_bypass := cursor_cli_args('Ship', 'bypass', '', '') or { panic(err) }
	assert cur_bypass == ['-p', '--output-format', 'stream-json', '--stream-partial-output', '-f',
		'Ship']
	if _ := cursor_cli_args('Edit', 'accept-edits', '', '') {
		panic('cursor-agent must fail closed on unsupported accept-edits mode')
	}

	// GitHub Copilot CLI (standalone vs `gh copilot`)
	c_ask := copilot_cli_args('copilot', 'Explain git rebase', 'ask', 'gpt-5') or { panic(err) }
	assert c_ask == ['-p', 'Explain git rebase', '--model', 'gpt-5']
	c_bypass := copilot_cli_args('copilot', 'Run tests', 'bypass', '') or { panic(err) }
	assert c_bypass == ['-p', 'Run tests', '--allow-all-tools']
	c_gh := copilot_cli_args('gh', 'Explain', 'ask', '') or { panic(err) }
	assert c_gh == ['copilot', '-p', 'Explain']

	// Pi
	pi_args := pi_cli_args('Refactor parser', 'anthropic/claude-sonnet-4', 'pi-sess-1') or {
		panic(err)
	}
	assert pi_args == ['--mode', 'json', '-p', 'Refactor parser', '--model', 'anthropic/claude-sonnet-4',
		'--session', 'pi-sess-1']

	// Goose
	goose_fresh := goose_cli_args('Audit deps', '') or { panic(err) }
	assert goose_fresh == ['run', '--text', 'Audit deps', '--output-format', 'stream-json',
		'--no-session']
	goose_resume := goose_cli_args('Continue', 'goose_run_7') or { panic(err) }
	assert goose_resume == ['run', '--text', 'Continue', '--output-format', 'stream-json', '--name',
		'goose_run_7', '--resume']
	assert goose_cli_env('ask') == {
		'GOOSE_MODE': 'approve'
	}
	assert goose_cli_env('bypass') == {
		'GOOSE_MODE': 'auto'
	}
	assert goose_cli_env('unknown-mode') == {
		'GOOSE_MODE': 'approve'
	}

	// Aider
	aider_ask := aider_cli_args('Add tests', 'ask', 'sonnet') or { panic(err) }
	assert aider_ask == ['--message', 'Add tests', '--no-auto-commits', '--no-stream', '--no-yes-always',
		'--model', 'sonnet']
	aider_bypass := aider_cli_args('Add tests', 'bypass', '') or { panic(err) }
	assert aider_bypass == ['--message', 'Add tests', '--no-auto-commits', '--no-stream', '--yes-always']

	// Qwen Code
	qwen_ask := qwen_cli_args('Write docs', 'ask', 'qwen3-coder:latest') or { panic(err) }
	assert qwen_ask == ['-p', 'Write docs', '--output-format', 'stream-json', '--model',
		'qwen3-coder:latest']
	qwen_bypass := qwen_cli_args('Write docs', 'bypass', '') or { panic(err) }
	assert qwen_bypass == ['-p', 'Write docs', '--output-format', 'stream-json', '--yolo']

	// Unified dispatcher enforces registry permission-mode gate.
	dispatched := external_harness_args('agy', 'agy', 'Hello', 'plan', '', '') or {
		panic(err)
	}
	assert dispatched == ['-p', 'Hello', '--output-format', 'stream-json', '--mode', 'plan']
	cur_dispatched := external_harness_args('cursor-agent', 'cursor-agent', 'Hello', 'ask', '', '') or {
		panic(err)
	}
	assert cur_dispatched == ['-p', '--output-format', 'stream-json', '--stream-partial-output',
		'--mode', 'ask', 'Hello']
	if _ := external_harness_args('aider', 'aider', 'Hello', 'plan', '', '') {
		panic('aider must reject unsupported permission mode plan')
	}
	if _ := external_harness_args('pi', 'pi', 'Hello', 'ask', '', '') {
		panic('pi has supports_approvals=false and must reject permission mode ask')
	}
	if _ := external_harness_args('cursor-agent', 'cursor-agent', 'Hello', 'accept-edits', '', '') {
		panic('cursor-agent must fail closed on accept-edits')
	}
	if _ := external_harness_args('unknown-cli', 'unknown', 'Hello', 'ask', '', '') {
		panic('unknown harness must fail closed')
	}
}

fn test_external_harness_shell_injection_safety() {
	// Shell metacharacters in prompts stay isolated inside a single argv slot.
	hostile_prompt := 'fix \$(rm -rf /); `id` | cat /etc/passwd && echo "pwned"'
	g_args := agy_cli_args(hostile_prompt, 'ask', '', '') or { panic(err) }
	assert g_args[0] == '-p'
	assert g_args[1] == hostile_prompt
	assert g_args.len == 4

	a_args := aider_cli_args(hostile_prompt, 'ask', '') or { panic(err) }
	assert a_args[0] == '--message'
	assert a_args[1] == hostile_prompt

	// Embedded NUL bytes and empty prompts are rejected across all harnesses.
	if _ := agy_cli_args('hello\0world', 'ask', '', '') {
		panic('agy_cli_args must reject NUL byte in prompt')
	}
	if _ := cursor_cli_args('hello\0world', 'ask', '', '') {
		panic('cursor_cli_args must reject NUL byte in prompt')
	}
	if _ := copilot_cli_args('copilot', '   ', 'ask', '') {
		panic('copilot_cli_args must reject whitespace-only prompt')
	}
	if _ := pi_cli_args('hello\0', '', '') {
		panic('pi_cli_args must reject NUL byte in prompt')
	}
	if _ := goose_cli_args('', '') {
		panic('goose_cli_args must reject empty prompt')
	}
	if _ := aider_cli_args('hi\0there', 'ask', '') {
		panic('aider_cli_args must reject NUL byte in prompt')
	}
	if _ := qwen_cli_args('\t\n', 'ask', '') {
		panic('qwen_cli_args must reject empty prompt')
	}

	// Flag/command injection in model IDs and session IDs fails closed.
	unsafe_models := [
		'--yolo',
		'gpt-5; rm -rf /',
		'model \$(whoami)',
		'model`id`',
		'model|cat',
	]
	for bad_model in unsafe_models {
		assert !is_safe_cli_model_id(bad_model)
		if _ := agy_cli_args('ok', 'ask', bad_model, '') {
			panic('agy must reject unsafe model: ${bad_model}')
		}
		if _ := cursor_cli_args('ok', 'ask', bad_model, '') {
			panic('cursor-agent must reject unsafe model: ${bad_model}')
		}
		if _ := copilot_cli_args('copilot', 'ok', 'ask', bad_model) {
			panic('copilot must reject unsafe model: ${bad_model}')
		}
		if _ := pi_cli_args('ok', bad_model, '') {
			panic('pi must reject unsafe model: ${bad_model}')
		}
		if _ := aider_cli_args('ok', 'ask', bad_model) {
			panic('aider must reject unsafe model: ${bad_model}')
		}
		if _ := qwen_cli_args('ok', 'ask', bad_model) {
			panic('qwen must reject unsafe model: ${bad_model}')
		}
	}

	unsafe_sessions := ['--exec=sh', '../escape', 'sess;id', 'a b']
	for bad_session in unsafe_sessions {
		if _ := agy_cli_args('ok', 'ask', '', bad_session) {
			panic('agy must reject unsafe session id: ${bad_session}')
		}
		if _ := cursor_cli_args('ok', 'ask', '', bad_session) {
			panic('cursor-agent must reject unsafe session id: ${bad_session}')
		}
		if _ := pi_cli_args('ok', '', bad_session) {
			panic('pi must reject unsafe session id: ${bad_session}')
		}
		if _ := goose_cli_args('ok', bad_session) {
			panic('goose must reject unsafe session id: ${bad_session}')
		}
	}
}

fn test_external_harness_output_parsing_agy_cursor_pi_goose_qwen() {
	// Antigravity CLI (agy) NDJSON stream
	agy_stdout := [
		'{"type":"init","session_id":"agy-sess-1","model":"gemini-3-pro"}',
		'not-json-noise',
		'{"type":"message","role":"assistant","content":"Hello ","delta":true}',
		'{"type":"message","role":"assistant","content":"Antigravity!","delta":true}',
		'{"type":"tool_use","tool_id":"t1","tool_name":"read_file"}',
		'{"type":"tool_result","tool_id":"t1","status":"success"}',
		'{"type":"result","status":"success","stats":{"input_tokens":120,"output_tokens":45,"cached":30}}',
	].join('\n')
	agy_out := reduce_external_harness_output('agy', agy_stdout, '', 0)
	assert agy_out.outcome == 'completed'
	assert agy_out.session_id == 'agy-sess-1'
	assert agy_out.model == 'gemini-3-pro'
	assert agy_out.text == 'Hello Antigravity!'
	assert agy_out.usage_reported
	assert agy_out.usage.input_tokens == 120
	assert agy_out.usage.output_tokens == 45
	assert agy_out.usage.cache_read_tokens == 30
	assert agy_out.usage.cache_reported

	// Cursor Agent stream-json
	cursor_stdout := [
		'{"type":"system","subtype":"init","session_id":"cur-1","model":"sonnet-4"}',
		'{"type":"assistant","message":{"content":[{"type":"text","text":"Cursor "}]},"delta":true}',
		'{"type":"assistant","message":{"content":[{"type":"text","text":"ready"}]},"delta":true}',
		'{"type":"result","subtype":"success","session_id":"cur-1","result":"Cursor ready"}',
	].join('\n')
	cur_out := reduce_external_harness_output('cursor-agent', cursor_stdout, '', 0)
	assert cur_out.outcome == 'completed'
	assert cur_out.session_id == 'cur-1'
	assert cur_out.model == 'sonnet-4'
	assert cur_out.text == 'Cursor ready'

	// Pi JSONL stream
	pi_stdout := [
		'{"type":"session","id":"pi-99"}',
		'{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"Pi "}}',
		'{"type":"message_update","assistantMessageEvent":{"type":"text_delta","delta":"works"}}',
		'{"type":"tool_execution_start","toolCallId":"call_1","toolName":"bash"}',
		'{"type":"tool_execution_end","toolCallId":"call_1","isError":false}',
		'{"type":"message_end","message":{"role":"assistant","model":"claude-sonnet-4","content":[{"type":"text","text":"Pi works"}],"usage":{"input":80,"output":20,"cacheRead":10}}}',
		'{"type":"agent_end","messages":[]}',
	].join('\n')
	pi_out := reduce_external_harness_output('pi', pi_stdout, '', 0)
	assert pi_out.outcome == 'completed'
	assert pi_out.session_id == 'pi-99'
	assert pi_out.model == 'claude-sonnet-4'
	assert pi_out.text == 'Pi works'
	assert pi_out.usage_reported
	assert pi_out.usage.input_tokens == 80
	assert pi_out.usage.output_tokens == 20
	assert pi_out.usage.cache_read_tokens == 10

	// Goose stream-json
	goose_stdout := [
		'{"type":"message","message":{"role":"assistant","content":[{"type":"toolRequest","id":"tr_1","toolCall":{"value":{"name":"developer__shell"}}}]}}',
		'{"type":"message","message":{"role":"assistant","content":[{"type":"text","text":"All checks passed."}]}}',
		'{"type":"complete","total_tokens":500}',
	].join('\n')
	goose_out := reduce_external_harness_output('goose', goose_stdout, '', 0)
	assert goose_out.outcome == 'completed'
	assert goose_out.text == 'All checks passed.'
	assert goose_out.events.len == 3
	assert goose_out.events[0].kind == 'tool_use'
	assert goose_out.events[0].tool_name == 'developer__shell'

	// Qwen Code stream-json
	qwen_stdout := [
		'{"type":"system","subtype":"init","session_id":"qwen-42","model":"qwen3-coder"}',
		'{"type":"assistant","message":{"content":[{"type":"text","text":"Done refactoring."}]}}',
		'{"type":"result","subtype":"success","result":"Done refactoring.","usage":{"input_tokens":200,"output_tokens":50}}',
	].join('\n')
	qwen_out := reduce_external_harness_output('qwen-code', qwen_stdout, '', 0)
	assert qwen_out.outcome == 'completed'
	assert qwen_out.session_id == 'qwen-42'
	assert qwen_out.model == 'qwen3-coder'
	assert qwen_out.text == 'Done refactoring.'
	assert qwen_out.usage_reported
	assert qwen_out.usage.input_tokens == 200
	assert qwen_out.usage.output_tokens == 50

	// Error handling on non-zero exit / error frames
	qwen_err := reduce_external_harness_output('qwen-code', '{"type":"result","subtype":"error","result":"rate limit"}',
		'', 1)
	assert qwen_err.outcome == 'failed'
	assert qwen_err.text == 'rate limit'
}

fn test_external_harness_output_parsing_copilot_and_aider() {
	copilot_ok := reduce_external_harness_output('copilot-cli', '\x1b[32mUse git rebase -i HEAD~3\x1b[0m\n',
		'', 0)
	assert copilot_ok.outcome == 'completed'
	assert copilot_ok.text == 'Use git rebase -i HEAD~3'

	copilot_fail := reduce_external_harness_output('copilot-cli', '', '\x1b[31mNot authenticated\x1b[0m\n',
		1)
	assert copilot_fail.outcome == 'failed'
	assert copilot_fail.text == 'Not authenticated'

	aider_ok := reduce_external_harness_output('aider', '\x1b[1mApplied edit to main.v\x1b[0m\n',
		'', 0)
	assert aider_ok.outcome == 'completed'
	assert aider_ok.text == 'Applied edit to main.v'

	aider_fail := reduce_external_harness_output('aider', '', 'API key missing\n', 2)
	assert aider_fail.outcome == 'failed'
	assert aider_fail.text == 'API key missing'
}

fn test_copilot_scoped_flags_and_non_interactive_cli_approval_decider() {
	// copilot_cli_args_with_options emits --add-dir and scoped --allow-tool/--deny-tool without bypass.
	args := copilot_cli_args_with_options('copilot', 'Triage project issues', 'accept-edits',
		'claude-sonnet-5.6', ['/tmp/repo-a', '/tmp/repo-b'], ['shell(gh issue:*)', '*'],
		['write(.secret*)']) or { panic(err) }
	assert '--allow-all-tools' !in args
	assert '--add-dir' in args
	assert '/tmp/repo-a' in args
	assert '/tmp/repo-b' in args
	assert 'write(.env*)' in args
	assert 'write(.git/**)' in args
	assert 'shell(gh issue:*)' in args
	assert '*' !in args // wildcard escalation is dropped

	plan_args := copilot_cli_args_with_options('copilot', 'Inspect only', 'plan', '',
		['/tmp/repo-a'], [], []) or { panic(err) }
	assert '--deny-tool' in plan_args
	assert 'write' in plan_args
	assert 'shell' in plan_args

	// cli_approval_decider_for_turn non-interactive approval behavior
	tmp := os.join_path(os.temp_dir(), 'veasel-cli-decider-${time.now().unix_nano()}')
	ws := os.join_path(tmp, 'ws')
	repo := os.join_path(tmp, 'repo')
	outside := os.join_path(tmp, 'outside')
	os.mkdir_all(ws) or { panic(err) }
	os.mkdir_all(repo) or { panic(err) }
	os.mkdir_all(outside) or { panic(err) }
	defer { os.rmdir_all(tmp) or {} }

	mut store := open_store(os.join_path(tmp, 'store.db')) or { panic(err) }
	defer { store.close() or {} }
	mut app := new_app(store, os.join_path(tmp, 'plugins'))
	defer { app.close() }

	_ = store.upsert_universal_project(UniversalProject{
		id:           'cli-proj'
		name:         'CLI Project'
		target:       ws
		directories:  [ws]
		repositories: [
			ProjectRepositorySpec{
				name: 'repo'
				path: repo
			},
		]
	}) or { panic(err) }

	sess := store.create_session(SessionInput{
		title:           'Accept edits CLI'
		directory:       ws
		permission_mode: 'accept-edits'
		permissions:     PersonPermissions{
			allow_tools: ['shell(git status:*)']
			deny_tools:  ['shell(rm:*)']
		}
	}) or { panic(err) }

	facts := new_turn_facts(true)
	decide := app.cli_approval_decider_for_turn(sess.id, 'accept-edits', time.now().add(30 * time.second),
		facts, unsafe { nil })
	assert decide('1', 'Read', '{"file_path":"${os.join_path(repo, 'README.md')}"}')
	assert decide('2', 'Edit', '{"file_path":"${os.join_path(ws, 'note.md')}"}')
	assert !decide('3', 'Edit', '{"file_path":"${os.join_path(ws, '.env')}"}')
	assert !decide('4', 'Edit', '{"file_path":"${os.join_path(outside, 'evil.txt')}"}')
	assert decide('5', 'Bash', '{"command":"gh issue list --repo veasel-labs/veasel"}')
	assert decide('6', 'Bash', '{"command":"gh issue comment 1 --repo veasel-labs/veasel --body hi"}')
	assert decide('7', 'Bash', '{"command":"git status -sb"}')
	assert !decide('8', 'Bash', '{"command":"rm -rf /tmp/x"}')
	assert !decide('9', 'Bash', '{"command":"gh issue list; rm -rf /"}')
	assert decide('10', 'mcp__veasel-assistant__veasel_list_projects', '{}')

	// Plan mode permits workspace reads, read-only shell/git/gh inspection, and readonly veasel_* MCP;
	// denies edits, gh mutations, unsafe shells, and write MCP calls.
	decide_plan := app.cli_approval_decider_for_turn(sess.id, 'plan', time.now().add(30 * time.second),
		facts, unsafe { nil })
	assert decide_plan('11', 'Read', '{"file_path":"${os.join_path(ws, 'note.md')}"}')
	assert !decide_plan('12', 'Edit', '{"file_path":"${os.join_path(ws, 'note.md')}"}')
	assert decide_plan('13', 'Bash', '{"command":"gh issue list"}')
	assert !decide_plan('13b', 'Bash', '{"command":"gh issue comment 1 --repo veasel-labs/veasel --body hi"}')
	assert decide_plan('14', 'mcp__veasel-assistant__veasel_overview', '{}')
	assert !decide_plan('15', 'mcp__veasel-assistant__veasel_manage_automation', '{}')
	assert decide_plan('15b', 'mcp__veasel-assistant__veasel_manage_automation', '{"action":"list"}')

	// Managed symlink inside workspace pointing to authorized project repo.
	repo_link := os.join_path(ws, 'repo-link')
	os.symlink(repo, repo_link) or { panic(err) }
	os.write_file(os.join_path(repo, 'README.md'), 'hello\n') or { panic(err) }

	// Copilot ACP path-trust requests ("Access paths outside trusted directories")
	assert decide('16', 'Access paths outside trusted directories', '{"_acp_kind":"read","_acp_title":"Access paths outside trusted directories","_acp_locations":[{"path":"repo-link/README.md"}]}')
	assert decide_plan('17', 'Access paths outside trusted directories', '{"_acp_kind":"read","_acp_title":"Access paths outside trusted directories","path":"repo-link/README.md","_acp_locations":[{"path":"repo-link/README.md"}]}')
	assert !decide_plan('18', 'Access paths outside trusted directories', '{"_acp_kind":"edit","_acp_title":"Access paths outside trusted directories","path":"repo-link/README.md"}')
	assert decide('19', 'Access paths outside trusted directories', '{"_acp_kind":"edit","_acp_title":"Access paths outside trusted directories","path":"repo-link/new-subdir/file.txt"}')
	assert !decide('20', 'Access paths outside trusted directories', '{"_acp_kind":"read","_acp_title":"Access paths outside trusted directories","_acp_locations":[{"path":"repo-link/README.md"},{"path":"${os.join_path(outside, 'secret.txt')}"}]}')
	assert !decide('21', 'Access paths outside trusted directories', '{"_acp_kind":"read","_acp_title":"Access paths outside trusted directories"}')
	assert !decide('22', 'Access paths outside trusted directories', '{"_acp_kind":"read","_acp_title":"Access paths outside trusted directories","path":"repo-link/.env"}')
	assert !decide_plan('23', 'Access paths outside trusted directories', '{"_acp_title":"Access paths outside trusted directories","path":"repo-link/README.md"}')
	assert decide('24', 'Access paths outside trusted directories', '{"_acp_title":"Access paths outside trusted directories","path":"repo-link/README.md"}')

	// Copilot ACP execute requests + quoted gh triage comments + gh api GET vs mutations
	assert decide('25', 'gh issue list --repo veasel-labs/veasel', '{"_acp_kind":"execute","command":"gh issue list --repo veasel-labs/veasel","commands":["gh issue list --repo veasel-labs/veasel"]}')
	assert decide_plan('26', 'gh issue list --repo veasel-labs/veasel', '{"_acp_kind":"execute","command":"gh issue list --repo veasel-labs/veasel"}')
	assert !decide_plan('26b', 'gh issue comment 42 --repo veasel-labs/veasel --body hi', '{"_acp_kind":"execute","command":"gh issue comment 42 --repo veasel-labs/veasel --body hi"}')
	assert decide('27', 'Bash', '{"command":"gh issue comment 42 --repo veasel-labs/veasel --body \\"Summary:\\n- Score > 0; details: see docs.\\""}')
	assert decide('28', 'Bash', '{"command":"gh issue comment 42 --repo veasel-labs/veasel --body \'Checked `turn_outcome.v`; > 1 case\'" }')
	assert decide('29', 'Bash', '{"command":"gh api repos/veasel-labs/veasel/issues --jq \'.[].title\'" }')
	assert !decide('30', 'Bash', '{"command":"gh issue comment 42 --body \\"$(id)\\""}')
	assert !decide('31', 'Bash', '{"command":"gh issue comment 42 --body \\"`whoami`\\""}')
	assert !decide('32', 'Bash', '{"command":"gh issue comment 42 --body-file /etc/passwd"}')
	assert !decide('33', 'Bash', '{"command":"gh api repos/veasel-labs/veasel/issues -X DELETE"}')
	assert !decide('34', 'Bash', '{"command":"gh api repos/veasel-labs/veasel/issues -f title=evil"}')
	assert !decide('35', 'Bash', '{"command":"gh issue list > /tmp/out"}')

	// Read-only multi-repo shell/git/gh inspection loops and /tmp/copilot-* spill reads
	copilot_tmp := os.join_path('/tmp', 'copilot-test-${time.now().unix_nano()}.json')
	os.write_file(copilot_tmp, '{"ok":true}\n') or { panic(err) }
	defer { os.rm(copilot_tmp) or {} }

	assert decide('36', 'Bash', '{"command":"ls -la repo-link && git -C repo-link status -sb 2>/dev/null"}')
	assert decide('37', 'Bash', '{"command":"for d in */; do [ -d \\"$d/.git\\" ] && echo \\"=== $d ===\\" && git -C \\"$d\\" log -n 3 --oneline; done"}')
	assert decide_plan('38', 'Bash', '{"command":"for d in */; do echo \\"$d\\"; git -C \\"$d\\" status -sb; done"}')
	assert decide('39', 'Bash', '{"command":"for r in repo-a repo-b; do echo \\"=== $r ===\\"; gh issue list --repo \\"org/$r\\" --limit 10; done"}')
	assert decide_plan('40', 'Bash', '{"command":"for r in repo-a repo-b; do gh issue list --repo \\"org/$r\\" --limit 5; done"}')
	assert decide('41', 'Bash', '{"command":"cat ${copilot_tmp} | jq \'.ok\'"}')
	assert decide_plan('42', 'Bash', '{"command":"head -n 5 ${copilot_tmp}"}')
	assert !decide('43', 'Bash', '{"command":"for d in */; do rm -rf \\"$d\\"; done"}')
	assert !decide('44', 'Bash', '{"command":"for d in */; do git -C \\"$d\\" push origin main; done"}')
	assert !decide('45', 'Bash', '{"command":"for r in repo-a; do gh pr merge 1 --repo \\"org/$r\\"; done"}')
	assert !decide('46', 'Bash', '{"command":"for d in */; do cat \\"$d/.env\\"; done"}')
	assert !decide('47', 'Bash', '{"command":"cat /etc/passwd"}')
	assert !decide('48', 'Bash', '{"command":"sed -n \'1e id\' repo-link/README.md"}')
	assert !decide('49', 'Bash', '{"command":"awk \'BEGIN{system(\\"id\\")}\' repo-link/README.md"}')

	// agy 1.6.x stream-json event lines parse cleanly.
	agy_out := reduce_external_harness_output('agy', '{"event":"init","conversation_id":"conv-1"}\n{"event":"step_update","step_update":{"conversation_id":"conv-1","step_type":"agent_response","text_delta":"PONG"}}\n{"event":"result","result":{"conversation_id":"conv-1","status":"SUCCESS","response":"PONG","usage":{"input_tokens":10,"output_tokens":2,"cache_read_tokens":4}}}\n',
		'', 0)
	assert agy_out.outcome == 'completed'
	assert agy_out.session_id == 'conv-1'
	assert agy_out.text == 'PONG'
	assert agy_out.usage_reported
	assert agy_out.usage.input_tokens == 10
	assert agy_out.usage.output_tokens == 2
	assert agy_out.usage.cache_read_tokens == 4

	// Exact Copilot multi-repo triage idioms (if/then/else/fi, continue, ${d%/}, gh repo list, gh auth status)
	cmd1 := 'for r in action aur-package benchmarks conformance dez examples .github homebrew-tap js vulpi vulpi-apps.github.io website; do echo "== \$r"; gh issue list --repo vulpi-apps/\$r --state open --limit 500 --json number,title,labels,url 2>&1; done; echo; gh repo list vulpi-apps --limit 100 --json name,hasIssuesEnabled,visibility,isArchived'
	cmd2 := 'ls -la; echo ---; for d in */ .github/; do [ -e "\$d" ] || continue; echo "== \${d%/}"; if [ -e "\$d/.git" ]; then git -C "\$d" --no-pager status -sb | head -5; git -C "\$d" remote get-url origin; git -C "\$d" --no-pager log -1 --format=\'%h %cs %s\'; else echo "not a git repo"; fi; done; echo; gh auth status 2>&1 | grep -v -i token'
	assert decide('50', 'for r in ...', '{"_acp_kind":"execute","command":' + json2.encode(cmd1) + ',"commands":["echo == \$r","gh issue list --repo vulpi-apps/\$r"]}')
	assert decide_plan('51', 'for r in ...', '{"_acp_kind":"execute","command":' + json2.encode(cmd1) + '}')
	assert decide('52', 'ls -la ...', '{"_acp_kind":"execute","command":' + json2.encode(cmd2) + '}')
	assert decide_plan('53', 'ls -la ...', '{"_acp_kind":"execute","command":' + json2.encode(cmd2) + '}')
	assert !decide('54', 'Bash', '{"command":"gh auth token"}')
	assert !decide('55', 'Bash', '{"command":"if true; then rm -rf /tmp/x; fi"}')

	// Codex Bash approval payloads (command array, shell -lc wrapper, commandActions, parsedCmd)
	assert decide('56', 'Bash', '{"command":["/bin/bash","-lc","gh issue list --repo vulpi-apps/vulpi --limit 10"],"reason":"network access"}')
	assert decide('57', 'Bash', '{"command":"/usr/bin/zsh -lc \'gh issue list --repo vulpi-apps/vulpi\'"}')
	assert decide('58', 'Bash', '{"commandActions":[{"command":"gh issue list --repo vulpi-apps/vulpi"}]}')
	assert decide('59', 'Bash', '{"parsedCmd":[{"cmd":"gh repo list vulpi-apps"}]}')
	assert !decide('60', 'Bash', '{"command":["/bin/bash","-lc","rm -rf /tmp/x"]}')

	// Defect 2: agy read_file CamelCase Path / _acp_locations
	assert decide('61', 'read_file', '{"Path":"repo-link/README.md","StartLine":1,"EndLine":3,"_acp_kind":"read","_acp_locations":[{"path":"repo-link/README.md"}]}')
	assert decide_plan('62', 'read_file', '{"Path":"${os.join_path(repo, 'README.md')}","_acp_kind":"read"}')
	assert !decide('63', 'read_file', '{"Path":"${os.join_path(outside, 'secret.txt')}","_acp_kind":"read"}')

	// Defect 3: gh release list/view allowed, gh release delete denied
	assert decide('64', 'Bash', '{"command":"gh release list --repo vulpi-apps/vulpi --limit 10"}')
	assert decide_plan('65', 'Bash', '{"command":"gh release view v1.0.0 --repo vulpi-apps/vulpi"}')
	assert !decide('66', 'Bash', '{"command":"gh release delete v1.0.0 --repo vulpi-apps/vulpi"}')

	// Defect 4: safe bounded read-only $(...) inside for loops, rejecting unsafe/nested substitutions
	cmd_subst := 'ls -la && for r in repo-link; do if [ -d "\$r" ]; then printf "%-25s %-8s %s\\n" "\$r" "\$([ -r "\$r" ] && echo yes || echo no)" "\$(ls -A "\$r" | wc -l)"; fi; done'
	assert decide('67', 'ls -la && ...', '{"_acp_kind":"execute","command":' + json2.encode(cmd_subst) + '}')
	assert decide_plan('68', 'ls -la && ...', '{"_acp_kind":"execute","command":' + json2.encode(cmd_subst) + '}')
	assert decide('69', 'Bash', '{"command":"for d in repo-link; do echo \$(git -C \\"\$d\\" branch --show-current); done"}')
	assert !decide('70', 'Bash', '{"command":"for r in repo-link; do echo \$(rm -rf \\"\$r\\"); done"}')
	assert !decide('71', 'Bash', '{"command":"echo \$(echo \$(pwd))"}')
	assert !decide('72', 'Bash', '{"command":"echo \$(gh auth token)"}')
	assert !decide('73', 'Bash', '{"command":"echo \$(cat repo-link/.env)"}')

	// git fetch --dry-run & git ls-remote allowed in read-only inspection; mutating git fetch denied
	assert decide('74', 'Bash', '{"command":"git -C repo-link fetch --dry-run 2>&1 | head -3"}')
	assert decide_plan('75', 'Bash', '{"command":"git -C repo-link ls-remote origin"}')
	assert !decide('76', 'Bash', '{"command":"git -C repo-link fetch origin"}')
	assert !decide('77', 'Bash', '{"command":"git -C repo-link fetch --dry-run --prune origin"}')

	// cd /tmp; gh api user ... + safe gh loops vs rejecting non-gh / sensitive user endpoints
	cd_gh_cmd := 'cd /tmp; gh api user -q .login; for r in vulpi website; do gh api repos/vulpi-apps/\$r -q \'[.name,.has_issues]|@tsv\' || echo "FAIL \$r"; done'
	assert decide('78', 'cd /tmp; ...', '{"_acp_kind":"execute","command":' + json2.encode(cd_gh_cmd) + '}')
	assert decide_plan('79', 'cd /tmp; ...', '{"_acp_kind":"execute","command":' + json2.encode(cd_gh_cmd) + '}')
	assert decide('80', 'Bash', '{"command":"gh api orgs/vulpi-apps"}')
	assert !decide('81', 'Bash', '{"command":"cd /tmp; cat foo"}')
	assert !decide('82', 'Bash', '{"command":"gh api user/keys"}')
	assert !decide('83', 'Bash', '{"command":"gh api user/emails"}')

	// Hardening: reject for-loop flag/endpoint/predicate injection & split-path concatenation bypasses
	assert !decide('84', 'Bash', '{"command":"for x in --method=POST -Fbody=pwn; do gh api \\"\$x\\" repos/owner/repo/issues/1/comments; done"}')
	assert !decide('85', 'Bash', '{"command":"for x in user/keys; do gh api \\"\$x\\"; done"}')
	assert !decide('86', 'Bash', '{"command":"for x in --upload-pack=id; do git ls-remote \\"\$x\\" .; done"}')
	assert !decide('87', 'Bash', '{"command":"for x in -exec; do find . \\"\$x\\" sh -c id \\\\; ; done"}')
	assert !decide('88', 'Bash', '{"command":"for r in .en; do cat \\"\${r}v\\"; done"}')
	assert !decide('89', 'Bash', '{"command":"for r in env; do cat \\".\$r\\"; done"}')
	assert !decide('90', 'Bash', '{"command":"for r in foo.env; do cat \\"\${r#foo}\\"; done"}')
	assert !decide('91', 'Bash', '{"command":"for x in foo; do find . -name \\"\$x\\"; done"}')

	// cd <project_root> updates effective cwd for relative path checks (allows valid repo file, denies escaping symlink)
	os.write_file(os.join_path(repo, 'local.txt'), 'ok\n') or { panic(err) }
	os.write_file(os.join_path(outside, 'secret.txt'), 'nope\n') or { panic(err) }
	os.symlink(os.join_path(outside, 'secret.txt'), os.join_path(repo, 'escape_link')) or {
		panic(err)
	}
	assert decide('92', 'Bash', '{"command":' + json2.encode('cd ${repo} && cat local.txt') + '}')
	assert !decide('93', 'Bash', '{"command":' + json2.encode('cd ${repo} && cat escape_link') + '}')

	// Muse ACP dot-separated MCP tool names (mcp__veasel_assistant.veasel_*) in accept-edits and plan modes
	assert decide('94', 'mcp__veasel_assistant.veasel_overview', '{}')
	assert decide('95', 'mcp__veasel_assistant.veasel_list_social_opportunities', '{}')
	assert decide('96', 'mcp__veasel_assistant.veasel_create_social_campaign', '{}')
	assert decide('97', 'mcp__veasel-assistant.veasel_reconcile_social', '{}')
	assert decide('98', 'veasel_assistant.veasel_list_social_campaigns', '{}')
	assert decide('99', 'mcp_veasel_assistant.veasel_create_social_opportunity', '{}')
	assert !decide('100', 'mcp__veasel_assistant.Bash', '{}')
	assert !decide('101', 'mcp__other.veasel_overview', '{}')

	assert decide_plan('102', 'mcp__veasel_assistant.veasel_overview', '{}')
	assert decide_plan('103', 'mcp__veasel_assistant.veasel_list_social_opportunities', '{}')
	assert decide_plan('104', 'mcp__veasel_assistant.veasel_list_social_campaigns', '{}')
	assert decide_plan('105', 'mcp__veasel_assistant.veasel_reconcile_social', '{}')
	assert !decide_plan('106', 'mcp__veasel_assistant.veasel_create_social_campaign', '{}')
	assert !decide_plan('107', 'mcp__veasel_assistant.veasel_create_social_opportunity', '{}')
	assert !decide_plan('108', 'mcp__veasel_assistant.veasel_upsert_project', '{}')
}

fn test_muse_acp_spawn_args_trust_workspace_for_control_plane_mcp() {
	muse := provider_cli_by_id('muse') or { panic('missing muse spec') }

	// Without assistant_mode or enable_control_plane_mcp, --trust-workspace is not injected.
	plain_args := build_acp_spawn_args(muse, 'accept-edits', CliAssistantContext{}, []string{})
	assert plain_args == ['acp']
	assert '--trust-workspace' !in plain_args

	// With enable_control_plane_mcp, --trust-workspace is appended so muse acp starts mcpServers.
	cp_args := build_acp_spawn_args(muse, 'accept-edits', CliAssistantContext{
		enable_control_plane_mcp: true
	}, []string{})
	assert cp_args == ['acp', '--trust-workspace']

	// With assistant_mode in plan mode, --disable-write/--disable-shell and --trust-workspace are both present.
	asst_plan_args := build_acp_spawn_args(muse, 'plan', CliAssistantContext{
		assistant_mode: true
	}, []string{})
	assert asst_plan_args == ['acp', '--disable-write', '--disable-shell', '--trust-workspace']

	// Avoid duplicating --trust-workspace when already supplied in safe_flags.
	dedup_args := build_acp_spawn_args(muse, 'accept-edits', CliAssistantContext{
		enable_control_plane_mcp: true
	}, ['--trust-workspace'])
	assert dedup_args.filter(it == '--trust-workspace').len == 1
	assert dedup_args == ['acp', '--trust-workspace']
}
