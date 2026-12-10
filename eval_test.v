module main

import math
import os
import uuid

fn sample_eval_atif_trace(outcome string, tool_sequence []string, repeat_same bool, assistant_msg string, include_test_cmd bool, prompt_tokens int, completion_tokens int) string {
	mut steps := [
		ATIFStep{
			step_id: 1
			source:  'user'
			message: 'Fix parser boundary check and verify tests.'
		},
	]
	mut step_id := 2
	for idx, name in tool_sequence {
		call_id := 'call-${idx}'
		args := if name == 'run_command' && include_test_cmd {
			'{"command":"v test eval_test.v"}'
		} else if repeat_same {
			'{"path":"parser.v"}'
		} else {
			'{"path":"file_${idx}.v"}'
		}
		call := atif_tool_call(ProviderToolCall{
			id:       call_id
			function: ProviderFunctionCall{
				name:      name
				arguments: args
			}
		}) or { panic(err) }
		obs_text := if name == 'run_command' && include_test_cmd {
			'exit code 0: 5 passed'
		} else {
			'ok'
		}
		steps << ATIFStep{
			step_id:     step_id
			source:      'agent'
			model_name:  'claude-sonnet-5-5'
			message:     ''
			tool_calls:  [call]
			observation: ATIFObservation{
				results: [
					ATIFObservationResult{
						source_call_id: call_id
						content:        obs_text
					},
				]
			}
		}
		step_id++
	}
	steps << ATIFStep{
		step_id:    step_id
		source:     'agent'
		model_name: 'claude-sonnet-5-5'
		message:    assistant_msg
	}
	usage := if prompt_tokens > 0 || completion_tokens > 0 {
		ProviderUsage{
			reported:      true
			input_tokens:  prompt_tokens
			output_tokens: completion_tokens
		}
	} else {
		ProviderUsage{}
	}
	return encode_atif_trace_with_usage('sess-eval-test', '0.119.1-next.0', 'claude-sonnet-5-5',
		steps, outcome, usage) or { panic(err) }
}

fn test_eval_inspect_parses_atif_summary_and_tokens() {
	raw := sample_eval_atif_trace('completed', ['read_file', 'edit_file', 'run_command'], false,
		'All tests passed.', true, 1200, 340)
	summary := parse_atif_trace_summary(raw) or { panic(err) }
	assert summary.schema_version == 'ATIF-v1.8'
	assert summary.session_id == 'sess-eval-test'
	assert summary.outcome == 'completed'
	assert summary.step_count == 5
	assert summary.tool_call_count == 3
	assert summary.tool_sequence == ['read_file', 'edit_file', 'run_command']
	assert summary.tool_errors == 0
	assert summary.max_consecutive_repeat_calls == 1
	assert summary.tokens_reported
	assert summary.prompt_tokens == 1200
	assert summary.completion_tokens == 340
	rendered := render_eval_inspect_text(summary)
	assert rendered.contains('read_file -> edit_file -> run_command')
	assert rendered.contains('prompt=1200 completion=340')
}

fn test_eval_grade_enforces_order_thrashing_and_verified_claims() {
	clean_raw := sample_eval_atif_trace('completed', ['read_file', 'edit_file', 'run_command'],
		false, 'Fixed check. All tests passed.', true, 900, 200)
	clean_summary := parse_atif_trace_summary(clean_raw) or { panic(err) }
	policy := EvalTrajectoryPolicy{
		require_completed:       true
		required_tools:          ['read_file', 'edit_file', 'run_command']
		forbidden_tools:         ['force_push']
		ordered_tools:           ['read_file', 'edit_file', 'run_command']
		max_steps:               10
		max_tool_errors:         0
		max_repeat_tool_calls:   2
		max_prompt_tokens:       2000
		require_verified_claims: true
	}
	ok_report := grade_atif_summary(clean_summary, policy, 'clean.json', 'reg', 'c1')
	assert ok_report.passed
	assert ok_report.failures.len == 0

	// Now create a thrashing, out-of-order, unverified-claim trace
	bad_raw := sample_eval_atif_trace('completed', ['edit_file', 'read_file', 'read_file', 'read_file'],
		true, 'All tests passed!', false, 2500, 200)
	bad_summary := parse_atif_trace_summary(bad_raw) or { panic(err) }
	bad_report := grade_atif_summary(bad_summary, policy, 'bad.json', 'reg', 'c1')
	assert !bad_report.passed
	joined := bad_report.failures.join(' | ')
	assert joined.contains('required tool missing: run_command')
	assert joined.contains('ordered tool sequence')
	assert joined.contains('thrashing')
	assert joined.contains('prompt tokens')
	assert joined.contains('without a verified passing test command')
}

fn test_eval_unbiased_pass_at_k_and_pass_pow_k_math() {
	// n=5, c=3, k=2 => pass@2 = 1 - C(2,2)/C(5,2) = 0.9, pass^2 = (3/5)^2 = 0.36
	pak := eval_unbiased_pass_at_k(5, 3, 2) or { panic(err) }
	ppk := eval_pass_pow_k(5, 3, 2) or { panic(err) }
	assert math.abs(pak - 0.9) < 0.0001
	assert math.abs(ppk - 0.36) < 0.0001

	// n=4, c=3, k=3 => pass@3 = 1.0, pass^3 = 0.421875
	pak3 := eval_unbiased_pass_at_k(4, 3, 3) or { panic(err) }
	ppk3 := eval_pass_pow_k(4, 3, 3) or { panic(err) }
	assert math.abs(pak3 - 1.0) < 0.0001
	assert math.abs(ppk3 - 0.421875) < 0.0001
}

fn test_eval_score_loads_portable_suite_and_flags_promotion() {
	tmp_dir := os.join_path(os.temp_dir(), 'veasel-eval-test-${uuid.new_v4().str()}')
	os.mkdir_all(tmp_dir) or { panic(err) }
	defer { os.rmdir_all(tmp_dir) or {} }

	suite_path := os.join_path(tmp_dir, 'suite.json')
	suite_json := '{"schema_version":"agent-toolkit/eval-suite@1","suite_id":"cap-demo","name":"Cap Demo","suite_type":"capability","trials":3,"thresholds":{"pass_at_k_min":0.8,"promote_pass_pow_k":0.9},"cases":[{"id":"c-solved","prompt":"solve","graders":[{"type":"trajectory","require_completed":true,"ordered_tools":["read_file","edit_file"]}]}]}'
	os.write_file(suite_path, suite_json) or { panic(err) }

	loaded := load_eval_suite_case(suite_path, 'c-solved') or { panic(err) }
	assert loaded.suite_id == 'cap-demo'
	assert loaded.suite_type == 'capability'
	assert loaded.policy.require_completed
	assert loaded.policy.ordered_tools == ['read_file', 'edit_file']

	outcomes := [
		EvalTrialOutcome{
			case_id: 'c-solved'
			passed:  true
		},
		EvalTrialOutcome{
			case_id: 'c-solved'
			passed:  true
		},
		EvalTrialOutcome{
			case_id: 'c-solved'
			passed:  true
		},
		EvalTrialOutcome{
			case_id: 'c-hard'
			passed:  true
		},
		EvalTrialOutcome{
			case_id: 'c-hard'
			passed:  false
		},
		EvalTrialOutcome{
			case_id: 'c-hard'
			passed:  false
		},
	]
	report := compute_eval_score_report(outcomes, 3, loaded.suite_id, loaded.suite_type,
		loaded.thresholds, -1.0) or { panic(err) }
	assert report.gate_passed
	assert report.promotion_candidates == ['c-solved']
	assert math.abs(report.mean_pass_at_k - 1.0) < 0.0001
	assert math.abs(report.mean_pass_pow_k - 0.5185) < 0.001
}

fn test_eval_command_help_is_registered() {
	assert command_help('eval').starts_with('Usage: veasel eval <inspect|grade|score>')
}
