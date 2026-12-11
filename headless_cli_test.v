module main

import os
import time
import json2

fn test_headless_failure_result_is_machine_readable() {
	// Regression: with --json, a backend that cannot start (e.g. port
	// occupied) printed only plain stderr text and left stdout empty,
	// breaking automation that parses the result. Every pre-turn
	// failure must produce the same failed-result shape.
	encoded := json2.encode(headless_failure_result('sess-1', 'port 4097 is already in use'))
	decoded := json2.decode[HeadlessRunResult](encoded) or { panic(err) }
	assert decoded.session_id == 'sess-1'
	assert decoded.status == 'failed'
	assert decoded.error == 'port 4097 is already in use'
}

fn test_headless_cli_parses_required_prompt_and_workspace_defaults() {
	options := parse_headless_run_args(['--prompt', 'Summarize the repository'], '/tmp/workspace') or {
		panic(err)
	}
	assert options.prompt == 'Summarize the repository'
	assert options.workspace == '/tmp/workspace'
	assert options.session_id == ''
	assert !options.json
	assert int(options.timeout / time.second) == 1800
}

fn test_headless_cli_parses_session_timeout_and_json_options() {
	options := parse_headless_run_args([
		'-p',
		'Continue the current task',
		'--workspace',
		'/tmp/other-workspace',
		'--session',
		'123e4567-e89b-42d3-a456-426614174000',
		'--timeout',
		'45',
		'--json',
	], '/tmp/workspace') or { panic(err) }
	assert options.prompt == 'Continue the current task'
	assert options.workspace == '/tmp/other-workspace'
	assert options.session_id == '123e4567-e89b-42d3-a456-426614174000'
	assert int(options.timeout / time.second) == 45
	assert options.json
}

fn test_headless_cli_rejects_missing_or_oversized_prompts() {
	if _ := parse_headless_run_args([], '/tmp/workspace') {
		assert false
	} else {
		assert err.msg().contains('non-empty --prompt')
	}
	if _ := parse_headless_run_args(['--prompt', '  '], '/tmp/workspace') {
		assert false
	} else {
		assert err.msg().contains('non-empty --prompt')
	}
	too_large := 'x'.repeat(max_headless_prompt_bytes + 1)
	if _ := parse_headless_run_args(['--prompt', too_large], '/tmp/workspace') {
		assert false
	} else {
		assert err.msg().contains('${max_headless_prompt_bytes}-byte limit')
	}
}

fn test_headless_cli_rejects_invalid_session_and_timeout_values() {
	for invalid_id in ['not-a-uuid', '00000000-0000-0000-0000-000000000000'] {
		if _ := parse_headless_run_args(['--prompt', 'Task', '--session', invalid_id], '/tmp') {
			assert false
		} else {
			assert err.msg().contains('session must be')
		}
	}
	for timeout in ['0', '86401', 'invalid'] {
		if _ := parse_headless_run_args(['--prompt', 'Task', '--timeout', timeout], '/tmp') {
			assert false
		} else {
			assert err.msg().contains('timeout expects')
		}
	}
}

fn test_headless_cli_rejects_duplicate_prompt_and_unknown_flags() {
	if _ := parse_headless_run_args(['--prompt', 'one', '--prompt', 'two'], '/tmp') {
		assert false
	} else {
		assert err.msg().contains('one non-empty')
	}
	if _ := parse_headless_run_args(['--prompt', 'Task', '--unsafe'], '/tmp') {
		assert false
	} else {
		assert err.msg().contains('unknown run option')
	}
}

fn test_headless_cli_trace_export_is_explicit_and_validated() {
	options := parse_headless_run_args(['--prompt', 'Task', '--trace-file', 'out/trace.json'],
		'/tmp') or { panic(err) }
	assert options.trace_file == 'out/trace.json'
	if _ := parse_headless_run_args(['--prompt', 'Task', '--trace-file', ''], '/tmp') {
		assert false
	} else {
		assert err.msg().contains('trace-file expects')
	}
	if _ := parse_headless_run_args(['--prompt', 'Task', '--trace-file', 'one', '--trace-file',
		'two'],
		'/tmp') {
		assert false
	} else {
		assert err.msg().contains('trace-file expects')
	}
}

fn test_headless_trace_file_write_publishes_complete_content() {
	path := os.join_path(os.temp_dir(), 'veasel-trace-${os.getpid()}.json')
	defer {
		os.rm(path) or {}
		os.rm('${path}.tmp') or {}
	}
	write_atif_trace_file(path, '{"schema_version":"ATIF-v1.8"}') or { panic(err) }
	assert os.read_file(path) or { panic(err) } == '{"schema_version":"ATIF-v1.8"}'
	$if !windows {
		mode := os.stat(path)!.get_mode()
		assert mode.owner.read && mode.owner.write
		assert !mode.group.read && !mode.group.write && !mode.group.execute
		assert !mode.others.read && !mode.others.write && !mode.others.execute
	}
}

fn test_headless_cli_defaults_to_current_directory_when_requested() {
	options := parse_headless_run_args(['--prompt', 'Task', '--workspace', os.getwd()], '/') or {
		panic(err)
	}
	assert os.real_path(options.workspace) == os.real_path(os.getwd())
}

fn test_headless_result_reconstructs_only_deltas_for_its_operation() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	session := store.create_session(SessionInput{ title: 'Headless result', directory: '/tmp' }) or {
		panic(err)
	}
	first_operation := '123e4567-e89b-42d3-a456-426614174000'
	second_operation := '123e4567-e89b-42d3-a456-426614174001'
	store.record_assistant_delta(session.id, first_operation, 'first ') or { panic(err) }
	store.record_assistant_delta(session.id, second_operation, 'other turn') or { panic(err) }
	store.record_assistant_delta(session.id, first_operation, 'response') or { panic(err) }
	assert store.assistant_text_for_operation(session.id, first_operation) or { panic(err) } == 'first response'
	assert store.assistant_text_for_operation(session.id, second_operation) or { panic(err) } == 'other turn'
}

fn test_event_lookup_index_is_migrated_for_session_result_reads() {
	mut store := open_store(':memory:') or { panic(err) }
	defer { store.close() or {} }
	indexes := store.db.exec("SELECT name FROM sqlite_master WHERE type = 'index' AND name = 'events_session_type_id'") or {
		panic(err)
	}
	assert indexes.len == 1
	assert indexes[0].val(0) == 'events_session_type_id'
}

fn test_headless_session_title_stays_within_byte_limit_without_splitting_unicode() {
	assert headless_session_title('\nExplain this') == 'Veasel Code task'
	assert headless_session_title('  Explain this\nMore detail') == 'Explain this'
	unicode_prompt := 'é'.repeat(99) + '✨' + 'a'
	title := headless_session_title(unicode_prompt)
	assert title.len <= 200
	assert title == 'é'.repeat(99)
}

fn test_headless_failures_keep_session_and_operation_identifiers() {
	result := headless_failed_result('123e4567-e89b-42d3-a456-426614174000',
		'123e4567-e89b-42d3-a456-426614174001', 'state request failed')
	assert result.status == 'failed'
	assert result.session_id == '123e4567-e89b-42d3-a456-426614174000'
	assert result.operation_id == '123e4567-e89b-42d3-a456-426614174001'
	assert result.error == 'state request failed'
}

fn test_headless_usage_summary_includes_reported_tokens_only() {
	without_usage := format_headless_usage_summary(HeadlessRunResult{
		session_id: '123e4567-e89b-42d3-a456-426614174000'
		provider:   'openai-compatible'
		model:      'fixture'
	})
	assert without_usage == 'session 123e4567-e89b-42d3-a456-426614174000 · openai-compatible / fixture'
	assert !without_usage.contains(' in · ')
	with_usage := format_headless_usage_summary(HeadlessRunResult{
		session_id:     '123e4567-e89b-42d3-a456-426614174000'
		provider:       'openai-compatible'
		model:          'fixture'
		input_tokens:   1200
		output_tokens:  340
		usage_reported: true
	})
	assert with_usage == 'session 123e4567-e89b-42d3-a456-426614174000 · openai-compatible / fixture · 1200 in · 340 out'
	with_cache := format_headless_usage_summary(HeadlessRunResult{
		session_id:            '123e4567-e89b-42d3-a456-426614174000'
		provider:              'anthropic'
		model:                 'fixture'
		input_tokens:          50
		output_tokens:         10
		usage_reported:        true
		cache_read_tokens:     1000
		cache_creation_tokens: 0
		cache_reported:        true
	})
	assert with_cache.contains('50 in · 10 out')
	assert with_cache.contains('1000 cache read · 0 cache write')
	assert !with_cache.contains('%')
}

fn test_attach_headless_session_usage_skips_empty_session_ids() {
	mut result := HeadlessRunResult{
		status: 'completed'
	}
	attach_headless_session_usage(1, mut result)
	assert !result.session_usage_reported
	assert result.session_completed_turns == 0
}

fn test_headless_unreachable_cutoff_only_after_grace() {
	// Regression: when the server died mid-turn and never came back, the
	// wait loop polled the corpse until the wait limit (30 minutes by
	// default), turning a crash into a hang. Continuous unreachability
	// past the grace window must cut the wait; brief blips must not.
	now := time.now()
	assert !headless_unreachable_expired(false, now.add(-5 * time.minute), now)
	assert !headless_unreachable_expired(true, now, now)
	assert !headless_unreachable_expired(true, now.add(-59 * time.second), now)
	assert headless_unreachable_expired(true, now.add(-60 * time.second), now)
	assert headless_unreachable_expired(true, now.add(-5 * time.minute), now)
}

fn test_headless_poll_interval_backs_off_to_steady_state() {
	mut schedule := []time.Duration{}
	mut interval := headless_poll_initial_interval
	for _ in 0 .. 8 {
		schedule << interval
		interval = headless_next_poll_interval(interval)
	}
	assert schedule == [
		10 * time.millisecond,
		20 * time.millisecond,
		40 * time.millisecond,
		80 * time.millisecond,
		160 * time.millisecond,
		250 * time.millisecond,
		250 * time.millisecond,
		250 * time.millisecond,
	]
	// A zero or negative starting point restarts from the fast interval,
	// and the steady state never exceeds the historical fixed cadence.
	assert headless_next_poll_interval(0) == headless_poll_initial_interval
	assert headless_next_poll_interval(headless_poll_interval) == headless_poll_interval
}

fn test_headless_cli_parses_granular_policy_flags_and_output_schema() {
	schema_path := os.join_path(os.temp_dir(), 'veasel-schema-${os.getpid()}.json')
	os.write_file(schema_path, '{"type":"object","required":["status","count"],"properties":{"status":{"type":"string","enum":["ok","fail"]},"count":{"type":"integer"}},"additionalProperties":false}') or {
		panic(err)
	}
	defer { os.rm(schema_path) or {} }

	options := parse_headless_run_args([
		'--prompt',
		'Audit files',
		'--allow-tool',
		'shell(git:*)',
		'--deny-tool',
		'write(.env*)',
		'--sandbox-edit',
		'--allow-mcp',
		'--isolated',
		'--output-schema',
		schema_path,
	], '/tmp/ws') or { panic(err) }
	assert options.allow_tools == ['shell(git:*)']
	assert options.deny_tools == ['write(.env*)']
	assert options.sandbox_edit
	assert options.allow_mcp
	assert options.isolated
	assert options.output_schema.contains('"status"')

	validate_json_against_schema('{"status":"ok","count":2}', options.output_schema) or {
		panic(err)
	}
	if _ := validate_json_against_schema('{"status":"invalid","count":2}', options.output_schema) {
		assert false, 'enum mismatch must fail schema validation'
	}
	if _ := validate_json_against_schema('{"status":"ok","count":2,"extra":true}', options.output_schema) {
		assert false, 'additionalProperties=false must reject extra properties'
	}
	if _ := parse_headless_run_args(['--prompt', 'Task', '--allow-tool', 'invalid('], '/tmp/ws') {
		assert false, 'malformed --allow-tool rule must fail'
	}
}
