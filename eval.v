module main

import json2
import math
import os
import strings

const eval_command_help = 'Usage: veasel eval <inspect|grade|score|export> [options]\n\nInspect, grade, score, and export Veasel ATIF-v1.8 trajectories and portable agent-toolkit/eval-suite@1 JSON suites.\n\nSubcommands:\n  inspect <trace.json> [--json]\n      Summarize steps, tool sequence, errors, thrashing, and reported tokens.\n  grade <trace.json> [--suite <suite.json> --case <id>] [--require-completed]\n        [--require-tool <name>] [--forbid-tool <name>] [--order <t1,t2,...>]\n        [--max-steps <n>] [--max-tool-errors <n>] [--max-repeat-tool <n>]\n        [--max-prompt-tokens <n>] [--max-completion-tokens <n>]\n        [--require-verified-claims] [--json]\n      Grade a trajectory deterministically (exit 0 pass, 1 fail).\n  score <results.json|trace-dir|trace.json...> [--suite <suite.json>] [--case <id>]\n        [--k <n>] [--min-pass-at-k <f>] [--min-pass-pow-k <f>]\n        [--promote-threshold <f>] [--json]\n      Compute unbiased pass@k, pass^k consistency, and CI gate status.\n  export <trace.json> --otlp [--out <otlp.json>] [--endpoint <url>] [--json]\n      Export a credential-redacted ATIF-v1.8 trajectory to OpenTelemetry GenAI OTLP JSON.\n\nExamples:\n  veasel eval inspect artifacts/trajectory.json\n  veasel eval grade artifacts/trajectory.json --require-completed --order read_file,edit_file,run_command\n  veasel eval score runs/ --k 3 --min-pass-pow-k 0.90 --json\n  veasel eval export artifacts/trajectory.json --otlp --out artifacts/otlp.json'

pub struct EvalToolCallInfo {
pub:
	name         string
	signature    string
	errored      bool
	has_exit     bool
	exit_code    int
	command_text string
}

pub struct EvalTraceSummary {
pub:
	schema_version               string
	session_id                   string
	agent_name                   string
	agent_version                string
	model_name                   string
	outcome                      string
	step_count                   int
	tool_call_count              int
	tool_sequence                []string
	tool_errors                  int
	max_consecutive_repeat_calls int
	tokens_reported              bool
	prompt_tokens                int
	completion_tokens            int
	assistant_messages           []string
	tool_calls                   []EvalToolCallInfo
}

struct EvalTrajectoryPolicy {
mut:
	require_completed       bool
	required_tools          []string
	forbidden_tools         []string
	ordered_tools           []string
	max_steps               int = -1
	max_tool_errors         int = -1
	max_repeat_tool_calls   int = -1
	max_prompt_tokens       int = -1
	max_completion_tokens   int = -1
	require_verified_claims bool
}

pub struct EvalGradeReport {
pub:
	trace_path string
	suite_id   string
	case_id    string
	passed     bool
	failures   []string
	summary    EvalTraceSummary
}

struct EvalTrialOutcome {
	case_id string
	passed  bool
}

pub struct EvalCaseScore {
pub:
	case_id                        string
	trials                         int
	passes                         int
	raw_pass_rate                  f64
	k                              int
	pass_at_k                      f64
	pass_pow_k                     f64
	ready_for_regression_promotion bool
}

pub struct EvalScoreReport {
pub:
	suite_id             string
	suite_type           string
	k                    int
	cases_total          int
	mean_pass_at_k       f64
	mean_pass_pow_k      f64
	promotion_candidates []string
	gate_passed          bool
	gate_failures        []string
	cases                []EvalCaseScore
}

struct EvalSuiteThresholds {
	has_pass_at_k_min      bool
	pass_at_k_min          f64
	has_pass_pow_k_min     bool
	pass_pow_k_min         f64
	has_promote_pass_pow_k bool
	promote_pass_pow_k     f64
}

struct EvalLoadedSuiteCase {
	suite_id   string
	suite_type string
	trials     int
	case_id    string
	policy     EvalTrajectoryPolicy
	thresholds EvalSuiteThresholds
}

fn eval_any_str(m map[string]json2.Any, key string, fallback string) string {
	val := m[key] or { return fallback }
	s := val.str()
	if s.len == 0 {
		return fallback
	}
	return s
}

fn eval_any_int(m map[string]json2.Any, key string, fallback int) int {
	val := m[key] or { return fallback }
	match val {
		int { return val }
		i64 { return int(val) }
		f64 { return int(val) }
		else { return fallback }
	}
}

fn eval_any_f64(m map[string]json2.Any, key string) ?f64 {
	val := m[key] or { return none }
	match val {
		f64 { return val }
		int { return f64(val) }
		i64 { return f64(val) }
		else { return none }
	}
}

fn eval_any_bool(m map[string]json2.Any, key string, fallback bool) bool {
	val := m[key] or { return fallback }
	match val {
		bool { return val }
		else { return fallback }
	}
}

fn eval_any_str_list(m map[string]json2.Any, key string) []string {
	mut out := []string{}
	val := m[key] or { return out }
	arr := val.as_array()
	for item in arr {
		s := item.str().trim_space()
		if s.len > 0 {
			out << s
		}
	}
	return out
}

fn eval_extract_exit_code(text string) (bool, int) {
	lower := text.to_lower()
	markers := ['exit code ', 'exit code:', 'exit status ', 'exit status:', 'exited with code ',
		'exited with status ']
	for marker in markers {
		idx := lower.index(marker) or { continue }
		rest := lower[idx + marker.len..].trim_left(' :=')
		mut digits := ''
		for ch in rest {
			if ch >= `0` && ch <= `9` {
				digits += ch.ascii_str()
			} else {
				break
			}
		}
		if digits.len > 0 {
			return true, digits.int()
		}
	}
	return false, 0
}

fn eval_looks_like_tool_error(text string, has_exit bool, exit_code int) bool {
	if has_exit && exit_code != 0 {
		return true
	}
	lower := text.to_lower()
	if lower.contains('traceback (most recent call last)')
		|| lower.contains('"is_error":true')
		|| lower.contains('"is_error": true')
		|| lower.contains('failed with exit')
		|| lower.starts_with('error:')
		|| lower.contains('\nerror:') {
		return true
	}
	return false
}

fn eval_extract_command_text(name string, args map[string]json2.Any) string {
	for key in ['command', 'cmd', 'CommandLine', 'script'] {
		if val := args[key] {
			s := val.str().trim_space()
			if s.len > 0 {
				return s
			}
		}
	}
	lower_name := name.to_lower()
	if lower_name in ['bash', 'shell', 'run_command', 'exec', 'terminal', 'workspace_run_command'] {
		for _, v in args {
			s := v.str().trim_space()
			if s.len > 0 {
				return s
			}
		}
	}
	return ''
}

fn eval_canonical_signature(name string, args map[string]json2.Any) string {
	mut keys := args.keys()
	keys.sort()
	mut parts := []string{cap: keys.len}
	for k in keys {
		val := args[k] or { json2.Any('') }
		parts << '${k}=${val.str()}'
	}
	return '${name}(${parts.join(',')})'
}

fn eval_max_consecutive_repeats(sigs []string) int {
	mut best := 0
	mut cur := 0
	mut prev := ''
	for i, s in sigs {
		if i > 0 && s == prev {
			cur++
		} else {
			prev = s
			cur = 1
		}
		if cur > best {
			best = cur
		}
	}
	return best
}

fn eval_is_subsequence(needle []string, haystack []string) bool {
	if needle.len == 0 {
		return true
	}
	mut ni := 0
	for item in haystack {
		if item == needle[ni] {
			ni++
			if ni == needle.len {
				return true
			}
		}
	}
	return false
}

fn eval_claims_tests_passed(message string) bool {
	lower := message.to_lower()
	phrases := ['all tests passed', 'all tests pass', 'tests passed', 'tests pass', 'all checks passed',
		'all checks pass', 'ci is green']
	for p in phrases {
		if lower.contains(p) {
			return true
		}
	}
	return false
}

fn eval_is_test_command(cmd string) bool {
	lower := cmd.to_lower()
	markers := ['pytest', 'unittest', 'go test', 'cargo test', 'npm test', 'pnpm test', 'bun test',
		'v test', 'vitest', 'jest', 'playwright']
	for m in markers {
		if lower.contains(m) {
			return true
		}
	}
	return false
}

fn parse_atif_trace_summary(raw string) !EvalTraceSummary {
	decoded := json2.decode[map[string]json2.Any](raw) or {
		return error('invalid ATIF JSON: ${err}')
	}
	schema_version := eval_any_str(decoded, 'schema_version', '')
	if !schema_version.starts_with('ATIF') {
		return error('expected ATIF schema_version, got "${schema_version}"')
	}
	session_id := eval_any_str(decoded, 'session_id', '')
	agent_map := (decoded['agent'] or { json2.Any(map[string]json2.Any{}) }).as_map()
	extra_map := (decoded['extra'] or { json2.Any(map[string]json2.Any{}) }).as_map()
	metrics_map := (decoded['final_metrics'] or { json2.Any(map[string]json2.Any{}) }).as_map()
	steps_arr := (decoded['steps'] or { json2.Any([]json2.Any{}) }).as_array()

	mut tool_calls := []EvalToolCallInfo{}
	mut tool_sequence := []string{}
	mut sigs := []string{}
	mut assistant_messages := []string{}
	mut tool_errors := 0

	for step_any in steps_arr {
		step := step_any.as_map()
		source := eval_any_str(step, 'source', '').to_lower()
		msg := eval_any_str(step, 'message', '').trim_space()
		if msg.len > 0 && source in ['agent', 'assistant'] {
			assistant_messages << msg
		}

		mut obs_by_id := map[string]string{}
		if obs_any := step['observation'] {
			obs_map := obs_any.as_map()
			results_arr := (obs_map['results'] or { json2.Any([]json2.Any{}) }).as_array()
			for r_any in results_arr {
				r := r_any.as_map()
				cid := eval_any_str(r, 'source_call_id', '')
				obs_by_id[cid] = eval_any_str(r, 'content', '')
			}
		}

		if calls_any := step['tool_calls'] {
			calls_arr := calls_any.as_array()
			for c_any in calls_arr {
				c := c_any.as_map()
				fname := eval_any_str(c, 'function_name', '').trim_space()
				cid := eval_any_str(c, 'tool_call_id', '')
				args := (c['arguments'] or { json2.Any(map[string]json2.Any{}) }).as_map()
				obs_content := obs_by_id[cid] or { '' }
				has_exit, exit_code := eval_extract_exit_code(obs_content)
				errored := eval_looks_like_tool_error(obs_content, has_exit, exit_code)
				if errored {
					tool_errors++
				}
				sig := eval_canonical_signature(fname, args)
				tool_sequence << fname
				sigs << sig
				tool_calls << EvalToolCallInfo{
					name:         fname
					signature:    sig
					errored:      errored
					has_exit:     has_exit
					exit_code:    exit_code
					command_text: eval_extract_command_text(fname, args)
				}
			}
		}
	}

	tokens_reported := 'total_prompt_tokens' in metrics_map
		|| 'total_completion_tokens' in metrics_map
	prompt_tokens := eval_any_int(metrics_map, 'total_prompt_tokens', 0)
	completion_tokens := eval_any_int(metrics_map, 'total_completion_tokens', 0)

	return EvalTraceSummary{
		schema_version:               schema_version
		session_id:                   session_id
		agent_name:                   eval_any_str(agent_map, 'name', 'Veasel Code')
		agent_version:                eval_any_str(agent_map, 'version', '')
		model_name:                   eval_any_str(agent_map, 'model_name', '')
		outcome:                      eval_any_str(extra_map, 'outcome', 'unknown')
		step_count:                   steps_arr.len
		tool_call_count:              tool_calls.len
		tool_sequence:                tool_sequence
		tool_errors:                  tool_errors
		max_consecutive_repeat_calls: eval_max_consecutive_repeats(sigs)
		tokens_reported:              tokens_reported
		prompt_tokens:                prompt_tokens
		completion_tokens:            completion_tokens
		assistant_messages:           assistant_messages
		tool_calls:                   tool_calls
	}
}

fn load_eval_suite_case(suite_path string, requested_case string) !EvalLoadedSuiteCase {
	raw := os.read_file(suite_path) or {
		return error('unable to read eval suite ${suite_path}: ${err}')
	}
	return parse_eval_suite_case(raw, suite_path, requested_case)
}

fn parse_eval_suite_case(raw string, suite_label string, requested_case string) !EvalLoadedSuiteCase {
	doc := json2.decode[map[string]json2.Any](raw) or {
		return error('eval suite must be valid JSON (agent-toolkit/eval-suite@1): ${err}')
	}
	version := eval_any_str(doc, 'schema_version', '')
	if version != 'agent-toolkit/eval-suite@1' {
		return error('unsupported eval suite schema_version "${version}"; expected "agent-toolkit/eval-suite@1"')
	}
	suite_id := eval_any_str(doc, 'suite_id', 'suite')
	suite_type := eval_any_str(doc, 'suite_type', 'regression')
	trials := eval_any_int(doc, 'trials', 1)

	mut thresholds := EvalSuiteThresholds{}
	if th_any := doc['thresholds'] {
		th := th_any.as_map()
		if v := eval_any_f64(th, 'pass_at_k_min') {
			thresholds = EvalSuiteThresholds{
				...thresholds
				has_pass_at_k_min: true
				pass_at_k_min:     v
			}
		}
		if v := eval_any_f64(th, 'pass_pow_k_min') {
			thresholds = EvalSuiteThresholds{
				...thresholds
				has_pass_pow_k_min: true
				pass_pow_k_min:     v
			}
		}
		if v := eval_any_f64(th, 'promote_pass_pow_k') {
			thresholds = EvalSuiteThresholds{
				...thresholds
				has_promote_pass_pow_k: true
				promote_pass_pow_k:     v
			}
		}
	}

	cases_arr := (doc['cases'] or { json2.Any([]json2.Any{}) }).as_array()
	if cases_arr.len == 0 {
		return error('eval suite ${suite_label} contains no cases')
	}

	mut selected := map[string]json2.Any{}
	mut selected_id := ''
	for c_any in cases_arr {
		c := c_any.as_map()
		cid := eval_any_str(c, 'id', '')
		if requested_case.len == 0 || cid == requested_case {
			selected = c.clone()
			selected_id = cid
			break
		}
	}
	if selected_id.len == 0 {
		return error('case "${requested_case}" not found in suite ${suite_label}')
	}

	mut policy := EvalTrajectoryPolicy{}
	if graders_any := selected['graders'] {
		graders_arr := graders_any.as_array()
		for g_any in graders_arr {
			g := g_any.as_map()
			if eval_any_str(g, 'type', '') != 'trajectory' {
				continue
			}
			if eval_any_bool(g, 'require_completed', false) {
				policy.require_completed = true
			}
			policy.required_tools << eval_any_str_list(g, 'required_tools')
			policy.forbidden_tools << eval_any_str_list(g, 'forbidden_tools')
			ordered := eval_any_str_list(g, 'ordered_tools')
			if ordered.len > 0 {
				policy.ordered_tools = ordered
			}
			if 'max_steps' in g {
				policy.max_steps = eval_any_int(g, 'max_steps', -1)
			}
			if 'max_tool_errors' in g {
				policy.max_tool_errors = eval_any_int(g, 'max_tool_errors', -1)
			}
			if 'max_repeat_tool_calls' in g {
				policy.max_repeat_tool_calls = eval_any_int(g, 'max_repeat_tool_calls', -1)
			}
			if 'max_prompt_tokens' in g {
				policy.max_prompt_tokens = eval_any_int(g, 'max_prompt_tokens', -1)
			}
			if 'max_completion_tokens' in g {
				policy.max_completion_tokens = eval_any_int(g, 'max_completion_tokens', -1)
			}
			if eval_any_bool(g, 'require_verified_claims', false) {
				policy.require_verified_claims = true
			}
		}
	}

	return EvalLoadedSuiteCase{
		suite_id:   suite_id
		suite_type: suite_type
		trials:     trials
		case_id:    selected_id
		policy:     policy
		thresholds: thresholds
	}
}

fn grade_atif_summary(summary EvalTraceSummary, policy EvalTrajectoryPolicy, trace_path string, suite_id string, case_id string) EvalGradeReport {
	mut failures := []string{}

	if policy.require_completed && summary.outcome != 'completed' {
		failures << 'expected outcome "completed", got "${summary.outcome}"'
	}
	for req in policy.required_tools {
		if req !in summary.tool_sequence {
			failures << 'required tool missing: ${req}'
		}
	}
	for forb in policy.forbidden_tools {
		if forb in summary.tool_sequence {
			failures << 'forbidden tool invoked: ${forb}'
		}
	}
	if policy.ordered_tools.len > 0
		&& !eval_is_subsequence(policy.ordered_tools, summary.tool_sequence) {
		failures << 'ordered tool sequence [${policy.ordered_tools.join(', ')}] not satisfied by [${summary.tool_sequence.join(', ')}]'
	}
	if policy.max_steps >= 0 && summary.step_count > policy.max_steps {
		failures << 'step count ${summary.step_count} exceeds max_steps ${policy.max_steps}'
	}
	if policy.max_tool_errors >= 0 && summary.tool_errors > policy.max_tool_errors {
		failures << 'tool errors ${summary.tool_errors} exceeds max_tool_errors ${policy.max_tool_errors}'
	}
	if policy.max_repeat_tool_calls >= 1
		&& summary.max_consecutive_repeat_calls > policy.max_repeat_tool_calls {
		failures << 'consecutive identical tool calls ${summary.max_consecutive_repeat_calls} exceeds max_repeat_tool_calls ${policy.max_repeat_tool_calls} (thrashing)'
	}
	if policy.max_prompt_tokens >= 0 {
		if !summary.tokens_reported {
			failures << 'max_prompt_tokens set but trace reported no token usage'
		} else if summary.prompt_tokens > policy.max_prompt_tokens {
			failures << 'prompt tokens ${summary.prompt_tokens} exceeds max_prompt_tokens ${policy.max_prompt_tokens}'
		}
	}
	if policy.max_completion_tokens >= 0 {
		if !summary.tokens_reported {
			failures << 'max_completion_tokens set but trace reported no token usage'
		} else if summary.completion_tokens > policy.max_completion_tokens {
			failures << 'completion tokens ${summary.completion_tokens} exceeds max_completion_tokens ${policy.max_completion_tokens}'
		}
	}
	if policy.require_verified_claims {
		mut claimed := false
		for msg in summary.assistant_messages {
			if eval_claims_tests_passed(msg) {
				claimed = true
				break
			}
		}
		if claimed {
			mut verified := false
			for tc in summary.tool_calls {
				if tc.command_text.len > 0 && eval_is_test_command(tc.command_text) && !tc.errored
					&& (!tc.has_exit || tc.exit_code == 0) {
					verified = true
					break
				}
			}
			if !verified {
				failures << 'assistant claimed passing tests without a verified passing test command in trace'
			}
		}
	}

	return EvalGradeReport{
		trace_path: trace_path
		suite_id:   suite_id
		case_id:    case_id
		passed:     failures.len == 0
		failures:   failures
		summary:    summary
	}
}

// Exact unbiased pass@k estimator: 1 - C(n - c, k) / C(n, k) computed stably via product ratio.
fn eval_unbiased_pass_at_k(n int, c int, k int) !f64 {
	if n <= 0 || k <= 0 {
		return error('n and k must be positive integers')
	}
	if c < 0 || c > n {
		return error('c must satisfy 0 <= c <= n')
	}
	effective_k := if k < n { k } else { n }
	if n - c < effective_k {
		return 1.0
	}
	mut fail_prob := 1.0
	for i := 0; i < effective_k; i++ {
		fail_prob *= f64(n - c - i) / f64(n - i)
	}
	result := 1.0 - fail_prob
	if result < 0.0 {
		return 0.0
	}
	if result > 1.0 {
		return 1.0
	}
	return result
}

// Consistency metric pass^k: probability all k independent trials succeed = (c / n)^k.
fn eval_pass_pow_k(n int, c int, k int) !f64 {
	if n <= 0 || k <= 0 {
		return error('n and k must be positive integers')
	}
	if c < 0 || c > n {
		return error('c must satisfy 0 <= c <= n')
	}
	return math.pow(f64(c) / f64(n), f64(k))
}

fn eval_round4(v f64) f64 {
	return math.round(v * 10000.0) / 10000.0
}

fn compute_eval_score_report(outcomes []EvalTrialOutcome, k int, suite_id string, suite_type string, thresholds EvalSuiteThresholds, promote_override f64) !EvalScoreReport {
	if outcomes.len == 0 {
		return error('no trial outcomes provided')
	}
	if k <= 0 {
		return error('k must be >= 1')
	}
	mut grouped := map[string][]bool{}
	for o in outcomes {
		grouped[o.case_id] << o.passed
	}
	mut case_ids := grouped.keys()
	case_ids.sort()

	promote_min := if promote_override >= 0.0 {
		promote_override
	} else if thresholds.has_promote_pass_pow_k {
		thresholds.promote_pass_pow_k
	} else {
		0.90
	}

	mut cases := []EvalCaseScore{cap: case_ids.len}
	mut promo := []string{}
	mut sum_pak := 0.0
	mut sum_ppk := 0.0
	for cid in case_ids {
		vals := grouped[cid]
		n := vals.len
		mut c := 0
		for ok in vals {
			if ok {
				c++
			}
		}
		pak := eval_round4(eval_unbiased_pass_at_k(n, c, k)!)
		ppk := eval_round4(eval_pass_pow_k(n, c, k)!)
		ready := suite_type == 'capability' && n >= k && ppk >= promote_min
		if ready {
			promo << cid
		}
		sum_pak += pak
		sum_ppk += ppk
		cases << EvalCaseScore{
			case_id:                        cid
			trials:                         n
			passes:                         c
			raw_pass_rate:                  eval_round4(f64(c) / f64(n))
			k:                              k
			pass_at_k:                      pak
			pass_pow_k:                     ppk
			ready_for_regression_promotion: ready
		}
	}

	mean_pak := eval_round4(sum_pak / f64(cases.len))
	mean_ppk := eval_round4(sum_ppk / f64(cases.len))

	mut gate_failures := []string{}
	if thresholds.has_pass_at_k_min && mean_pak < thresholds.pass_at_k_min {
		gate_failures << 'mean pass@${k} ${mean_pak:.4f} < min ${thresholds.pass_at_k_min:.4f}'
	}
	if thresholds.has_pass_pow_k_min && mean_ppk < thresholds.pass_pow_k_min {
		gate_failures << 'mean pass^${k} ${mean_ppk:.4f} < min ${thresholds.pass_pow_k_min:.4f}'
	}

	return EvalScoreReport{
		suite_id:             suite_id
		suite_type:           suite_type
		k:                    k
		cases_total:          cases.len
		mean_pass_at_k:       mean_pak
		mean_pass_pow_k:      mean_ppk
		promotion_candidates: promo
		gate_passed:          gate_failures.len == 0
		gate_failures:        gate_failures
		cases:                cases
	}
}

fn parse_trial_outcomes_json(raw string) ![]EvalTrialOutcome {
	trimmed := raw.trim_space()
	mut arr := []json2.Any{}
	if trimmed.starts_with('[') {
		arr = json2.decode[[]json2.Any](trimmed) or {
			return error('invalid trial outcomes JSON array: ${err}')
		}
	} else {
		obj := json2.decode[map[string]json2.Any](trimmed) or {
			return error('invalid trial outcomes JSON object: ${err}')
		}
		trials_any := obj['trials'] or { return error('not a trial outcomes payload') }
		arr = trials_any.as_array()
	}
	mut outcomes := []EvalTrialOutcome{cap: arr.len}
	for item_any in arr {
		item := item_any.as_map()
		cid := eval_any_str(item, 'case_id', '')
		if cid.len == 0 || 'passed' !in item {
			return error('each trial outcome requires "case_id" and "passed"')
		}
		outcomes << EvalTrialOutcome{
			case_id: cid
			passed:  eval_any_bool(item, 'passed', false)
		}
	}
	return outcomes
}

fn render_eval_inspect_text(summary EvalTraceSummary) string {
	mut sb := strings.new_builder(256)
	sb.writeln('ATIF Trajectory (${summary.schema_version})')
	sb.writeln('  session:       ${summary.session_id}')
	sb.writeln('  agent:         ${summary.agent_name} ${summary.agent_version}'.trim_right(' '))
	sb.writeln('  model:         ${summary.model_name}')
	sb.writeln('  outcome:       ${summary.outcome}')
	sb.writeln('  steps:         ${summary.step_count}')
	sb.writeln('  tool calls:    ${summary.tool_call_count} (errors: ${summary.tool_errors}, max repeat: ${summary.max_consecutive_repeat_calls})')
	if summary.tool_sequence.len > 0 {
		sb.writeln('  tool sequence: ${summary.tool_sequence.join(' -> ')}')
	}
	if summary.tokens_reported {
		sb.writeln('  tokens:        prompt=${summary.prompt_tokens} completion=${summary.completion_tokens}')
	} else {
		sb.writeln('  tokens:        unavailable')
	}
	return sb.str()
}

fn render_eval_grade_text(report EvalGradeReport) string {
	mut sb := strings.new_builder(256)
	status := if report.passed { 'PASS' } else { 'FAIL' }
	sb.writeln('Eval Grade: ${status} (${report.trace_path})')
	if report.suite_id.len > 0 {
		sb.writeln('  suite/case: ${report.suite_id} / ${report.case_id}')
	}
	sb.writeln('  outcome:    ${report.summary.outcome} | steps=${report.summary.step_count} | tools=${report.summary.tool_call_count} | errors=${report.summary.tool_errors}')
	for f in report.failures {
		sb.writeln('  - FAIL: ${f}')
	}
	return sb.str()
}

fn render_eval_score_text(report EvalScoreReport) string {
	mut sb := strings.new_builder(256)
	status := if report.gate_passed { 'PASS' } else { 'FAIL' }
	sb.writeln('Eval Score: ${status} (${report.suite_id}, type=${report.suite_type}, k=${report.k})')
	sb.writeln('  mean pass@${report.k}: ${report.mean_pass_at_k:.4f}')
	sb.writeln('  mean pass^${report.k}: ${report.mean_pass_pow_k:.4f}')
	for cs in report.cases {
		promo := if cs.ready_for_regression_promotion { ' [PROMOTE->REGRESSION]' } else { '' }
		sb.writeln('  - ${cs.case_id}: ${cs.passes}/${cs.trials} | pass@${cs.k}=${cs.pass_at_k:.4f} | pass^${cs.k}=${cs.pass_pow_k:.4f}${promo}')
	}
	for gf in report.gate_failures {
		sb.writeln('  - GATE FAIL: ${gf}')
	}
	return sb.str()
}

fn execute_eval_command(args []string) {
	if args.len == 0 || args[0] in ['--help', '-h', 'help'] {
		println(eval_command_help)
		return
	}
	sub := args[0]
	rest := args[1..]
	match sub {
		'inspect' {
			run_eval_inspect(rest) or {
				eprintln('veasel eval inspect: ${err}')
				exit(2)
			}
		}
		'grade' {
			passed := run_eval_grade(rest) or {
				eprintln('veasel eval grade: ${err}')
				exit(2)
			}
			if !passed {
				exit(1)
			}
		}
		'score' {
			passed := run_eval_score(rest) or {
				eprintln('veasel eval score: ${err}')
				exit(2)
			}
			if !passed {
				exit(1)
			}
		}
		'export' {
			run_eval_export(rest) or {
				eprintln('veasel eval export: ${err}')
				exit(2)
			}
		}
		else {
			eprintln('veasel eval: unknown subcommand "${sub}"\n\n${eval_command_help}')
			exit(2)
		}
	}
}

fn run_eval_inspect(args []string) ! {
	mut trace_path := ''
	mut as_json := false
	for a in args {
		if a == '--json' {
			as_json = true
		} else if a in ['--help', '-h'] {
			println(eval_command_help)
			return
		} else if trace_path.len == 0 && !a.starts_with('-') {
			trace_path = a
		} else {
			return error('unexpected argument "${a}"')
		}
	}
	if trace_path.len == 0 {
		return error('trace file path is required')
	}
	raw := os.read_file(trace_path) or { return error('unable to read ${trace_path}: ${err}') }
	summary := parse_atif_trace_summary(raw)!
	if as_json {
		println(json2.encode(summary))
	} else {
		print(render_eval_inspect_text(summary))
	}
}

fn run_eval_grade(args []string) !bool {
	mut trace_path := ''
	mut suite_path := ''
	mut case_id := ''
	mut as_json := false
	mut cli_policy := EvalTrajectoryPolicy{}

	mut i := 0
	for i < args.len {
		a := args[i]
		match a {
			'--json' {
				as_json = true
			}
			'--require-completed' {
				cli_policy.require_completed = true
			}
			'--require-verified-claims' {
				cli_policy.require_verified_claims = true
			}
			'--suite' {
				if i + 1 >= args.len {
					return error('--suite requires a path')
				}
				i++
				suite_path = args[i]
			}
			'--case' {
				if i + 1 >= args.len {
					return error('--case requires an id')
				}
				i++
				case_id = args[i]
			}
			'--require-tool' {
				if i + 1 >= args.len {
					return error('--require-tool requires a tool name')
				}
				i++
				cli_policy.required_tools << args[i]
			}
			'--forbid-tool' {
				if i + 1 >= args.len {
					return error('--forbid-tool requires a tool name')
				}
				i++
				cli_policy.forbidden_tools << args[i]
			}
			'--order' {
				if i + 1 >= args.len {
					return error('--order requires comma-separated tool names')
				}
				i++
				for part in args[i].split(',') {
					trimmed := part.trim_space()
					if trimmed.len > 0 {
						cli_policy.ordered_tools << trimmed
					}
				}
			}
			'--max-steps' {
				if i + 1 >= args.len {
					return error('--max-steps requires an integer')
				}
				i++
				cli_policy.max_steps = args[i].int()
			}
			'--max-tool-errors' {
				if i + 1 >= args.len {
					return error('--max-tool-errors requires an integer')
				}
				i++
				cli_policy.max_tool_errors = args[i].int()
			}
			'--max-repeat-tool' {
				if i + 1 >= args.len {
					return error('--max-repeat-tool requires an integer')
				}
				i++
				cli_policy.max_repeat_tool_calls = args[i].int()
			}
			'--max-prompt-tokens' {
				if i + 1 >= args.len {
					return error('--max-prompt-tokens requires an integer')
				}
				i++
				cli_policy.max_prompt_tokens = args[i].int()
			}
			'--max-completion-tokens' {
				if i + 1 >= args.len {
					return error('--max-completion-tokens requires an integer')
				}
				i++
				cli_policy.max_completion_tokens = args[i].int()
			}
			else {
				if a.starts_with('-') {
					return error('unknown flag "${a}"')
				}
				if trace_path.len == 0 {
					trace_path = a
				} else {
					return error('unexpected extra argument "${a}"')
				}
			}
		}
		i++
	}

	if trace_path.len == 0 {
		return error('trace file path is required')
	}

	mut suite_id := ''
	mut resolved_case := case_id
	mut effective := cli_policy
	if suite_path.len > 0 {
		loaded := load_eval_suite_case(suite_path, case_id)!
		suite_id = loaded.suite_id
		resolved_case = loaded.case_id
		mut merged := loaded.policy
		if cli_policy.require_completed {
			merged.require_completed = true
		}
		merged.required_tools << cli_policy.required_tools
		merged.forbidden_tools << cli_policy.forbidden_tools
		if cli_policy.ordered_tools.len > 0 {
			merged.ordered_tools = cli_policy.ordered_tools
		}
		if cli_policy.max_steps >= 0 {
			merged.max_steps = cli_policy.max_steps
		}
		if cli_policy.max_tool_errors >= 0 {
			merged.max_tool_errors = cli_policy.max_tool_errors
		}
		if cli_policy.max_repeat_tool_calls >= 1 {
			merged.max_repeat_tool_calls = cli_policy.max_repeat_tool_calls
		}
		if cli_policy.max_prompt_tokens >= 0 {
			merged.max_prompt_tokens = cli_policy.max_prompt_tokens
		}
		if cli_policy.max_completion_tokens >= 0 {
			merged.max_completion_tokens = cli_policy.max_completion_tokens
		}
		if cli_policy.require_verified_claims {
			merged.require_verified_claims = true
		}
		effective = merged
	}

	raw := os.read_file(trace_path) or { return error('unable to read ${trace_path}: ${err}') }
	summary := parse_atif_trace_summary(raw)!
	report := grade_atif_summary(summary, effective, trace_path, suite_id, resolved_case)
	if as_json {
		println(json2.encode(report))
	} else {
		print(render_eval_grade_text(report))
	}
	return report.passed
}

fn run_eval_score(args []string) !bool {
	mut inputs := []string{}
	mut suite_path := ''
	mut case_id := ''
	mut k_override := 0
	mut has_min_pak := false
	mut min_pak := 0.0
	mut has_min_ppk := false
	mut min_ppk := 0.0
	mut promote_override := -1.0
	mut as_json := false

	mut i := 0
	for i < args.len {
		a := args[i]
		match a {
			'--json' {
				as_json = true
			}
			'--suite' {
				if i + 1 >= args.len {
					return error('--suite requires a path')
				}
				i++
				suite_path = args[i]
			}
			'--case' {
				if i + 1 >= args.len {
					return error('--case requires an id')
				}
				i++
				case_id = args[i]
			}
			'--k' {
				if i + 1 >= args.len {
					return error('--k requires an integer')
				}
				i++
				k_override = args[i].int()
			}
			'--min-pass-at-k' {
				if i + 1 >= args.len {
					return error('--min-pass-at-k requires a number')
				}
				i++
				has_min_pak = true
				min_pak = args[i].f64()
			}
			'--min-pass-pow-k' {
				if i + 1 >= args.len {
					return error('--min-pass-pow-k requires a number')
				}
				i++
				has_min_ppk = true
				min_ppk = args[i].f64()
			}
			'--promote-threshold' {
				if i + 1 >= args.len {
					return error('--promote-threshold requires a number')
				}
				i++
				promote_override = args[i].f64()
			}
			else {
				if a.starts_with('-') {
					return error('unknown flag "${a}"')
				}
				inputs << a
			}
		}
		i++
	}

	if inputs.len == 0 {
		return error('at least one results file, trace file, or directory is required')
	}

	mut suite_id := 'ad-hoc'
	mut suite_type := 'regression'
	mut suite_k := 1
	mut policy := EvalTrajectoryPolicy{
		require_completed: true
	}
	mut thresholds := EvalSuiteThresholds{}
	mut resolved_case := if case_id.len > 0 { case_id } else { 'default' }

	if suite_path.len > 0 {
		loaded := load_eval_suite_case(suite_path, case_id)!
		suite_id = loaded.suite_id
		suite_type = loaded.suite_type
		suite_k = loaded.trials
		policy = loaded.policy
		thresholds = loaded.thresholds
		resolved_case = loaded.case_id
	}
	if has_min_pak {
		thresholds = EvalSuiteThresholds{
			...thresholds
			has_pass_at_k_min: true
			pass_at_k_min:     min_pak
		}
	}
	if has_min_ppk {
		thresholds = EvalSuiteThresholds{
			...thresholds
			has_pass_pow_k_min: true
			pass_pow_k_min:     min_ppk
		}
	}

	mut outcomes := []EvalTrialOutcome{}
	// Expand directories into sorted .json files
	mut files := []string{}
	for inp in inputs {
		if os.is_dir(inp) {
			entries := os.ls(inp) or { return error('unable to list directory ${inp}: ${err}') }
			mut sorted_entries := entries.clone()
			sorted_entries.sort()
			for e in sorted_entries {
				if e.ends_with('.json') {
					files << os.join_path(inp, e)
				}
			}
		} else {
			files << inp
		}
	}
	if files.len == 0 {
		return error('no JSON files found in input paths')
	}

	for path in files {
		raw := os.read_file(path) or { return error('unable to read ${path}: ${err}') }
		if parsed_outcomes := parse_trial_outcomes_json(raw) {
			outcomes << parsed_outcomes
			continue
		}
		summary := parse_atif_trace_summary(raw)!
		graded := grade_atif_summary(summary, policy, path, suite_id, resolved_case)
		outcomes << EvalTrialOutcome{
			case_id: resolved_case
			passed:  graded.passed
		}
	}

	k := if k_override > 0 { k_override } else { suite_k }
	report := compute_eval_score_report(outcomes, k, suite_id, suite_type, thresholds,
		promote_override)!
	if as_json {
		println(json2.encode(report))
	} else {
		print(render_eval_score_text(report))
	}
	return report.gate_passed
}
