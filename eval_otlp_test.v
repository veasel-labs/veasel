module main

import net.http
import os
import sync
import time
import uuid

struct OtlpTestCollector {
mut:
	mu       sync.Mutex
	requests []string
	paths    []string
}

fn (mut c OtlpTestCollector) handle(request http.Request) http.Response {
	c.mu.lock()
	c.paths << request.url
	c.requests << request.data
	c.mu.unlock()
	mut res := http.Response{}
	res.set_status(.ok)
	res.header.set(.content_type, 'application/json')
	res.body = '{"partialSuccess":{}}'
	return res
}

fn test_eval_export_otlp_posts_to_http_collector_endpoint() {
	mut collector := &OtlpTestCollector{}
	mut server := &http.Server{
		accept_timeout:       100 * time.millisecond
		handler:              collector
		addr:                 '127.0.0.1:0'
		show_startup_message: false
		worker_num:           2
	}
	server_thread := spawn server.listen_and_serve()
	server.wait_till_running() or {
		server.stop()
		server_thread.wait()
		panic(err)
	}
	defer {
		server.stop()
		server_thread.wait()
	}

	tmp_dir := os.join_path(os.temp_dir(), 'veasel-otlp-http-${uuid.new_v4().str()}')
	os.mkdir_all(tmp_dir) or { panic(err) }
	defer { os.rmdir_all(tmp_dir) or {} }

	trace_path := os.join_path(tmp_dir, 'trace.json')
	raw_trace := '{"schema_version":"ATIF-v1.8","session_id":"sess-http-1","agent":{"name":"Veasel Code","version":"0.1.0-dev","model_name":"gpt-5"},"extra":{"outcome":"completed"},"steps":[{"step_id":1,"source":"user","message":"hello"},{"step_id":2,"source":"agent","model_name":"gpt-5","message":"done"}]}'
	os.write_file(trace_path, raw_trace) or { panic(err) }

	endpoint := 'http://${server.addr}/v1/traces'
	run_eval_export([trace_path, '--otlp', '--endpoint', endpoint, '--json']) or { panic(err) }

	collector.mu.lock()
	defer {
		collector.mu.unlock()
	}
	assert collector.requests.len == 1
	assert collector.paths[0] == '/v1/traces'
	assert collector.requests[0].contains('"resourceSpans"')
	assert collector.requests[0].contains('"gen_ai.conversation.id"')
	assert collector.requests[0].contains('sess-http-1')
}

fn test_eval_export_otlp_rejects_invalid_endpoint_scheme() {
	mut failed := false
	post_otlp_payload('file:///tmp/otlp.json', '{}') or { failed = true }
	assert failed
}

fn test_eval_export_otlp_skips_null_usage_and_rejects_empty_out_or_endpoint() {
	raw_trace := '{"schema_version":"ATIF-v1.8","session_id":"sess-null-1","agent":{"name":"Veasel Code","version":"0.1.0-dev","model_name":"gpt-5"},"final_metrics":{"total_prompt_tokens":42,"cache_read_tokens":null},"extra":{"outcome":"completed"},"steps":[{"step_id":1,"source":"user","message":"hi"}]}'
	payload, _ := atif_to_otlp_payload(raw_trace, 'trace.json') or { panic(err) }
	assert payload.contains('"gen_ai.usage.input_tokens"')
	assert !payload.contains('"gen_ai.usage.cache_read.input_tokens"')

	mut out_failed := false
	run_eval_export(['trace.json', '--otlp', '--out', '   ']) or { out_failed = true }
	assert out_failed

	mut ep_failed := false
	run_eval_export(['trace.json', '--otlp', '--endpoint', '  ']) or { ep_failed = true }
	assert ep_failed
}
