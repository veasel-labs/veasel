module main

import json2
import ratelimit
import x.secret

fn test_vlib_secret_redaction_never_leaks_plaintext() {
	raw := 'veasel-test-bearer-token-9f8e7d6c5b4a'
	wrapped := wrap_redacted_secret(raw)
	assert wrapped.str() == secret.redacted_marker
	assert !wrapped.str().contains(raw)
	assert !wrapped.to_json().contains(raw)
	assert !encode_redacted_secret_json(wrapped).contains(raw)
	assert reveal_redacted_secret(wrapped) == raw
}

fn test_vlib_prometheus_metrics_and_route_normalization() {
	assert normalize_metric_route('/v1/sessions/sess-123/messages?limit=10') == '/v1/sessions/:id/messages'
	assert normalize_metric_route('/v1/projects/proj-abc') == '/v1/projects/:id'
	assert normalize_metric_route('/v1/health') == '/v1/health'

	mut obs := new_runtime_observability(0.0, 0)
	obs.record_http_request('GET', '/v1/sessions/abc123')
	obs.record_http_request('GET', '/v1/sessions/def456')
	obs.record_turn_completion('ok', 1.25)

	prom := obs.render_prometheus(7, 2)
	assert prom.contains('veasel_http_requests_total')
	assert prom.contains('route="/v1/sessions/:id"')
	assert prom.contains('veasel_turns_total')
	assert prom.contains('veasel_turn_duration_seconds_bucket')
	assert prom.contains('veasel_sessions_total 7')
	assert prom.contains('veasel_active_operations 2')
	assert prom.contains('veasel_build_info')
}

fn test_vlib_trace_spans_and_chrome_export() {
	mut obs := new_runtime_observability(0.0, 0)
	mut span := obs.begin_span('turn.execute')
	span.end()

	summary := obs.trace_summary()
	assert summary.event_count >= 1
	assert summary.spans.any(it.name == 'turn.execute' && it.count == 1)

	chrome := obs.chrome_trace_json()
	decoded := json2.decode[json2.Any](chrome) or { panic('invalid chrome trace json: ${err}') }
	assert decoded.str().contains('turn.execute')
}

struct RateLimitTestClock {
mut:
	now_ms i64
}

fn test_vlib_ratelimit_token_bucket_enforcement() {
	mut clock := &RateLimitTestClock{
		now_ms: 1000
	}
	mut obs := new_runtime_observability(0.0, 0)
	obs.rate_limiter = ratelimit.new_token_bucket_with_clock(ratelimit.TokenBucketConfig{
		rate_per_sec: 1.0
		burst:        2
	}, fn [clock] () i64 {
		return clock.now_ms
	})

	assert obs.allow_api_request('api')
	assert obs.allow_api_request('api')
	assert !obs.allow_api_request('api')

	clock.now_ms += 1000
	assert obs.allow_api_request('api')

	prom := obs.render_prometheus(0, 0)
	assert prom.contains('veasel_rate_limit_denied_total')
}
