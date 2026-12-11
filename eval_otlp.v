module main

import crypto.sha256
import json2
import net.http
import os
import time

struct EvalOtlpExportReport {
	trace_path  string
	trace_id    string
	span_count  int
	format      string = 'otlp-json'
	out_path    string @[omitempty]
	endpoint    string @[omitempty]
	exported_to string
}

fn otlp_trace_id_for_session(session_id string, fallback_seed string) string {
	seed := if session_id.trim_space().len > 0 {
		'veasel-atif-trace:${session_id.trim_space()}'
	} else {
		'veasel-atif-trace:${sha256.hexhash(fallback_seed)}'
	}
	return sha256.hexhash(seed)[..32]
}

fn otlp_span_id(seed string) string {
	return sha256.hexhash('veasel-atif-span:${seed}')[..16]
}

fn otlp_str_attr(key string, val string) json2.Any {
	return json2.Any({
		'key':   json2.Any(key)
		'value': json2.Any({
			'stringValue': json2.Any(val)
		})
	})
}

fn otlp_int_attr(key string, val i64) json2.Any {
	return json2.Any({
		'key':   json2.Any(key)
		'value': json2.Any({
			'intValue': json2.Any(val.str())
		})
	})
}

fn otlp_opt_i64(m map[string]json2.Any, key string) ?i64 {
	val := m[key] or { return none }
	return match val {
		i64 { val }
		int { i64(val) }
		f64 { i64(val) }
		else { none }
	}
}

fn otlp_bounded_preview(text string, limit int, secrets []string) string {
	safe := redact_trace_text(text, secrets)
	if safe.len <= limit {
		return safe
	}
	return utf8_safe_prefix(safe, limit) + '...'
}

fn atif_to_otlp_payload(raw string, trace_path string) !(string, EvalOtlpExportReport) {
	decoded := json2.decode[map[string]json2.Any](raw) or {
		return error('invalid ATIF JSON: ${err}')
	}
	schema_version := eval_any_str(decoded, 'schema_version', '')
	if !schema_version.starts_with('ATIF') {
		return error('expected ATIF schema_version, got "${schema_version}"')
	}
	secrets := trace_secret_env_values()
	session_id := redact_trace_text(eval_any_str(decoded, 'session_id', 'unknown-session'),
		secrets)
	agent_map := (decoded['agent'] or { json2.Any(map[string]json2.Any{}) }).as_map()
	extra_map := (decoded['extra'] or { json2.Any(map[string]json2.Any{}) }).as_map()
	metrics_map := (decoded['final_metrics'] or { json2.Any(map[string]json2.Any{}) }).as_map()
	steps_arr := (decoded['steps'] or { json2.Any([]json2.Any{}) }).as_array()

	agent_name := redact_trace_text(eval_any_str(agent_map, 'name', 'Veasel Code'), secrets)
	agent_version := redact_trace_text(eval_any_str(agent_map, 'version', product_version),
		secrets)
	model_name := redact_trace_text(eval_any_str(agent_map, 'model_name', 'unknown'), secrets)
	outcome := redact_trace_text(eval_any_str(extra_map, 'outcome', 'completed'), secrets)

	trace_id := otlp_trace_id_for_session(session_id, raw)
	root_span_id := otlp_span_id('${trace_id}:root')

	base_ns := i64(1_700_000_000_000_000_000)
	step_ns := i64(1_000_000_000)
	tool_ns := i64(100_000_000)

	mut spans := []json2.Any{cap: 1 + steps_arr.len * 2}
	mut current_ns := base_ns

	for idx, step_val in steps_arr {
		step_map := step_val.as_map()
		step_id := eval_any_int(step_map, 'step_id', idx + 1)
		source := redact_trace_text(eval_any_str(step_map, 'source', 'agent'), secrets)
		step_model := redact_trace_text(eval_any_str(step_map, 'model_name', model_name),
			secrets)
		msg := otlp_bounded_preview(eval_any_str(step_map, 'message', ''), 512, secrets)

		step_start_ns := current_ns
		step_span_id := otlp_span_id('${trace_id}:step:${step_id}:${idx}')

		obs_map := (step_map['observation'] or { json2.Any(map[string]json2.Any{}) }).as_map()
		obs_results := (obs_map['results'] or { json2.Any([]json2.Any{}) }).as_array()
		mut obs_by_call_id := map[string]string{}
		for res_val in obs_results {
			res_map := res_val.as_map()
			call_id := eval_any_str(res_map, 'source_call_id', '')
			if call_id.len > 0 {
				obs_by_call_id[call_id] = eval_any_str(res_map, 'content', '')
			}
		}

		tool_calls_arr := (step_map['tool_calls'] or { json2.Any([]json2.Any{}) }).as_array()
		mut tool_start_ns := step_start_ns + i64(10_000_000)
		mut child_tool_spans := []json2.Any{cap: tool_calls_arr.len}
		for call_idx, call_val in tool_calls_arr {
			call_map := call_val.as_map()
			fn_name := redact_trace_text(eval_any_str(call_map, 'function_name', 'unknown'),
				secrets)
			call_id := redact_trace_text(eval_any_str(call_map, 'tool_call_id', 'call-${call_idx + 1}'),
				secrets)
			args_map := (call_map['arguments'] or { json2.Any(map[string]json2.Any{}) }).as_map()
			safe_args := redact_trace_arguments(args_map, secrets)
			args_preview := otlp_bounded_preview(json2.encode(safe_args), 1024, secrets)

			obs_content := obs_by_call_id[eval_any_str(call_map, 'tool_call_id', '')] or { '' }
			has_exit, exit_code := eval_extract_exit_code(obs_content)
			errored := eval_looks_like_tool_error(obs_content, has_exit, exit_code)

			tool_span_id := otlp_span_id('${trace_id}:step:${step_id}:tool:${call_idx}:${call_id}')
			tool_end_ns := tool_start_ns + tool_ns
			mut tool_attrs := [
				otlp_str_attr('gen_ai.operation.name', 'execute_tool'),
				otlp_str_attr('gen_ai.tool.name', fn_name),
				otlp_str_attr('gen_ai.tool.call.id', call_id),
				otlp_str_attr('veasel.tool.arguments', args_preview),
			]
			if has_exit {
				tool_attrs << otlp_int_attr('veasel.tool.exit_code', i64(exit_code))
			}
			if errored {
				tool_attrs << otlp_str_attr('error.type', 'tool_error')
			}
			mut tool_status := map[string]json2.Any{}
			tool_status['code'] = json2.Any(if errored { 2 } else { 1 })
			if errored {
				tool_status['message'] = json2.Any(otlp_bounded_preview(obs_content, 256,
					secrets))
			}
			child_tool_spans << json2.Any({
				'traceId':           json2.Any(trace_id)
				'spanId':            json2.Any(tool_span_id)
				'parentSpanId':      json2.Any(step_span_id)
				'name':              json2.Any('execute_tool ${fn_name}')
				'kind':              json2.Any(1)
				'startTimeUnixNano': json2.Any(tool_start_ns.str())
				'endTimeUnixNano':   json2.Any(tool_end_ns.str())
				'attributes':        json2.Any(tool_attrs)
				'status':            json2.Any(tool_status)
			})
			tool_start_ns = tool_end_ns + i64(10_000_000)
		}

		step_end_ns := if tool_start_ns > step_start_ns + step_ns {
			tool_start_ns + i64(50_000_000)
		} else {
			step_start_ns + step_ns
		}
		current_ns = step_end_ns + i64(50_000_000)

		op_name := if source == 'agent' { 'chat' } else { 'input' }
		span_name := if source == 'agent' { 'chat ${step_model}' } else { '${source}_turn' }
		mut step_attrs := [
			otlp_str_attr('gen_ai.operation.name', op_name),
			otlp_str_attr('gen_ai.system', 'veasel'),
			otlp_str_attr('gen_ai.request.model', step_model),
			otlp_int_attr('veasel.step.id', i64(step_id)),
			otlp_str_attr('veasel.step.source', source),
			otlp_str_attr('veasel.step.message_preview', msg),
		]
		spans << json2.Any({
			'traceId':           json2.Any(trace_id)
			'spanId':            json2.Any(step_span_id)
			'parentSpanId':      json2.Any(root_span_id)
			'name':              json2.Any(span_name)
			'kind':              json2.Any(if source == 'agent' { 3 } else { 1 })
			'startTimeUnixNano': json2.Any(step_start_ns.str())
			'endTimeUnixNano':   json2.Any(step_end_ns.str())
			'attributes':        json2.Any(step_attrs)
			'status':            json2.Any({
				'code': json2.Any(1)
			})
		})
		for tool_span in child_tool_spans {
			spans << tool_span
		}
	}

	root_end_ns := if current_ns > base_ns { current_ns } else { base_ns + step_ns }
	mut root_attrs := [
		otlp_str_attr('gen_ai.operation.name', 'invoke_agent'),
		otlp_str_attr('gen_ai.system', 'veasel'),
		otlp_str_attr('gen_ai.agent.name', agent_name),
		otlp_str_attr('gen_ai.request.model', model_name),
		otlp_str_attr('gen_ai.conversation.id', session_id),
		otlp_str_attr('veasel.eval.schema_version', schema_version),
		otlp_str_attr('veasel.eval.outcome', outcome),
		otlp_int_attr('veasel.eval.step_count', i64(steps_arr.len)),
	]
	if prompt_tokens := otlp_opt_i64(metrics_map, 'total_prompt_tokens') {
		root_attrs << otlp_int_attr('gen_ai.usage.input_tokens', prompt_tokens)
	}
	if completion_tokens := otlp_opt_i64(metrics_map, 'total_completion_tokens') {
		root_attrs << otlp_int_attr('gen_ai.usage.output_tokens', completion_tokens)
	}
	if cache_read := otlp_opt_i64(metrics_map, 'cache_read_tokens') {
		root_attrs << otlp_int_attr('gen_ai.usage.cache_read.input_tokens', cache_read)
	}
	if cache_create := otlp_opt_i64(metrics_map, 'cache_creation_tokens') {
		root_attrs << otlp_int_attr('gen_ai.usage.cache_creation.input_tokens', cache_create)
	}
	if reasoning := otlp_opt_i64(metrics_map, 'reasoning_tokens') {
		root_attrs << otlp_int_attr('gen_ai.usage.reasoning_tokens', reasoning)
	}

	root_span := json2.Any({
		'traceId':           json2.Any(trace_id)
		'spanId':            json2.Any(root_span_id)
		'name':              json2.Any('invoke_agent ${agent_name}')
		'kind':              json2.Any(1)
		'startTimeUnixNano': json2.Any(base_ns.str())
		'endTimeUnixNano':   json2.Any(root_end_ns.str())
		'attributes':        json2.Any(root_attrs)
		'status':            json2.Any({
			'code': json2.Any(if outcome == 'failed' { 2 } else { 1 })
		})
	})

	mut ordered_spans := []json2.Any{cap: 1 + spans.len}
	ordered_spans << root_span
	for span in spans {
		ordered_spans << span
	}

	otlp_root := json2.Any({
		'resourceSpans': json2.Any([
			json2.Any({
				'resource':   json2.Any({
					'attributes': json2.Any([
						otlp_str_attr('service.name', 'veasel'),
						otlp_str_attr('service.version', agent_version),
						otlp_str_attr('telemetry.sdk.name', 'veasel'),
						otlp_str_attr('telemetry.sdk.language', 'v'),
					])
				})
				'scopeSpans': json2.Any([
					json2.Any({
						'scope': json2.Any({
							'name':    json2.Any('veasel.eval')
							'version': json2.Any('1.0.0')
						})
						'spans': json2.Any(ordered_spans)
					}),
				])
			}),
		])
	})

	report := EvalOtlpExportReport{
		trace_path:  trace_path
		trace_id:    trace_id
		span_count:  ordered_spans.len
		exported_to: 'stdout'
	}
	return json2.encode(otlp_root), report
}

fn post_otlp_payload(endpoint string, payload string) ! {
	clean := endpoint.trim_space()
	if !clean.starts_with('http://') && !clean.starts_with('https://') {
		return error('OTLP endpoint must use http:// or https://')
	}
	safe_url := redact_trace_text(clean, trace_secret_env_values())
	mut req := http.new_request(.post, clean, payload)
	req.header.add(.content_type, 'application/json')
	req.read_timeout = 15 * time.second
	req.write_timeout = 15 * time.second
	req.allow_redirect = false
	req.validate = true
	resp := req.do() or { return error('failed to POST OTLP spans to ${safe_url}: ${err}') }
	if resp.status_code < 200 || resp.status_code >= 300 {
		return error('OTLP endpoint ${safe_url} returned HTTP ${resp.status_code}')
	}
}

fn run_eval_export(args []string) ! {
	mut trace_path := ''
	mut otlp := false
	mut out_path := ''
	mut endpoint := ''
	mut as_json := false

	mut i := 0
	for i < args.len {
		a := args[i]
		match a {
			'--otlp' {
				otlp = true
			}
			'--json' {
				as_json = true
			}
			'--out' {
				if i + 1 >= args.len {
					return error('--out requires a file path')
				}
				i++
				out_path = args[i].trim_space()
				if out_path.len == 0 || out_path.contains('\0') {
					return error('--out requires a valid non-empty file path')
				}
			}
			'--endpoint' {
				if i + 1 >= args.len {
					return error('--endpoint requires an HTTP(S) URL')
				}
				i++
				endpoint = args[i].trim_space()
				if endpoint.len == 0 || endpoint.contains('\0') {
					return error('--endpoint requires a valid HTTP(S) URL')
				}
			}
			'--help', '-h' {
				println(eval_command_help)
				return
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
	if !otlp {
		return error('export format flag is required (pass --otlp)')
	}
	raw := os.read_file(trace_path) or { return error('unable to read ${trace_path}: ${err}') }
	payload, base_report := atif_to_otlp_payload(raw, trace_path)!

	mut exported_to := 'stdout'
	if out_path.len > 0 {
		parent := os.dir(out_path)
		if parent.len > 0 && parent != '.' && !os.exists(parent) {
			os.mkdir_all(parent) or {
				return error('unable to create output directory ${parent}: ${err}')
			}
		}
		os.write_file(out_path, payload + '\n') or {
			return error('unable to write ${out_path}: ${err}')
		}
		exported_to = out_path
	}
	if endpoint.len > 0 {
		post_otlp_payload(endpoint, payload)!
		exported_to = if out_path.len > 0 { '${out_path} + ${endpoint}' } else { endpoint }
	}
	if as_json {
		report := EvalOtlpExportReport{
			...base_report
			out_path:    out_path
			endpoint:    endpoint
			exported_to: exported_to
		}
		println(json2.encode(report))
	} else if out_path.len == 0 && endpoint.len == 0 {
		println(payload)
	} else {
		println('Exported ${base_report.span_count} OTLP GenAI span(s) (traceId=${base_report.trace_id}) to ${exported_to}')
	}
}
