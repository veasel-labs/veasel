module main

import json2
import metrics
import os
import ratelimit
import sync
import time
import trace
import x.secret

const api_rate_limit_rps_env = 'VEASEL_API_RATE_LIMIT_RPS'
const api_rate_limit_burst_env = 'VEASEL_API_RATE_LIMIT_BURST'

// Native vlib observability and security-guard runtime backed by V's standard
// library modules (`metrics`, `trace`, `ratelimit`, and `x.secret`).
@[heap]
struct RuntimeObservability {
mut:
	mu                 &sync.Mutex = sync.new_mutex()
	started_at         time.Time   = time.now()
	registry           &metrics.Registry
	http_requests      &metrics.Counter
	turns_total        &metrics.Counter
	turn_duration_secs &metrics.Histogram
	rate_limit_denied  &metrics.Counter
	sessions_gauge     &metrics.Gauge
	active_ops_gauge   &metrics.Gauge
	uptime_gauge       &metrics.Gauge
	build_info_gauge   &metrics.Gauge
	tracer             &trace.Tracer
	rate_limiter       &ratelimit.TokenBucket = unsafe { nil }
	rate_limit_rps     f64
	rate_limit_burst   int
}

fn new_runtime_observability(rps f64, burst int) &RuntimeObservability {
	mut reg := metrics.new_registry()
	http_reqs := reg.counter('veasel_http_requests_total')
	turns := reg.counter('veasel_turns_total')
	turn_hist := reg.histogram('veasel_turn_duration_seconds', [
		0.1,
		0.5,
		1.0,
		2.5,
		5.0,
		15.0,
		60.0,
		180.0,
	])
	rl_denied := reg.counter('veasel_rate_limit_denied_total')
	sessions_g := reg.gauge('veasel_sessions_total')
	active_ops_g := reg.gauge('veasel_active_operations')
	uptime_g := reg.gauge('veasel_uptime_seconds')
	mut build_g := reg.gauge('veasel_build_info')
	build_g.set(1.0, {
		'version': product_version
	})

	mut limiter := &ratelimit.TokenBucket(unsafe { nil })
	effective_rps := if rps > 0.0 { rps } else { 0.0 }
	mut effective_burst := burst
	if effective_rps > 0.0 {
		if effective_burst <= 0 {
			effective_burst = int(effective_rps * 2.0)
			if effective_burst < 1 {
				effective_burst = 1
			}
		}
		limiter = ratelimit.new_token_bucket(ratelimit.TokenBucketConfig{
			rate_per_sec: effective_rps
			burst:        effective_burst
		})
	}

	return &RuntimeObservability{
		started_at:         time.now()
		registry:           reg
		http_requests:      http_reqs
		turns_total:        turns
		turn_duration_secs: turn_hist
		rate_limit_denied:  rl_denied
		sessions_gauge:     sessions_g
		active_ops_gauge:   active_ops_g
		uptime_gauge:       uptime_g
		build_info_gauge:   build_g
		tracer:             trace.new_tracer()
		rate_limiter:       limiter
		rate_limit_rps:     effective_rps
		rate_limit_burst:   effective_burst
	}
}

fn parse_env_positive_f64(name string) f64 {
	raw := os.getenv(name).trim_space()
	if raw == '' {
		return 0.0
	}
	val := raw.f64()
	if val <= 0.0 {
		return 0.0
	}
	return val
}

fn parse_env_positive_int(name string) int {
	raw := os.getenv(name).trim_space()
	if raw == '' {
		return 0
	}
	val := raw.int()
	return if val > 0 { val } else { 0 }
}

@[heap]
struct RuntimeObservabilityBox {
mut:
	mu  sync.Mutex
	obs &RuntimeObservability = unsafe { nil }
}

const runtime_obs_box = &RuntimeObservabilityBox{}

fn runtime_observability() &RuntimeObservability {
	mut box := unsafe { runtime_obs_box }
	box.mu.lock()
	defer {
		box.mu.unlock()
	}
	if box.obs == unsafe { nil } {
		rps := parse_env_positive_f64(api_rate_limit_rps_env)
		burst := parse_env_positive_int(api_rate_limit_burst_env)
		box.obs = new_runtime_observability(rps, burst)
	}
	return box.obs
}

// normalize_metric_route collapses dynamic IDs in HTTP paths into bounded
// low-cardinality Prometheus route labels.
fn normalize_metric_route(raw_url string) string {
	path := request_path(raw_url)
	if path == '' || path == '/' {
		return '/'
	}
	parts := path.split('/')
	mut out := []string{cap: parts.len}
	for i, seg in parts {
		if i == 0 && seg == '' {
			out << ''
			continue
		}
		if seg == '' {
			continue
		}
		prev := if i > 0 { parts[i - 1] } else { '' }
		if prev in ['sessions', 'projects', 'people', 'intents', 'autopilots', 'nodes', 'edits',
			'operations', 'links', 'library', 'skills', 'mcp-servers', 'mcp-credentials', 'studios',
			'goals', 'issues', 'leases'] && seg !in ['new', 'admin', 'me', 'status', 'validate',
			'parse', 'import-url', 'list', 'global', 'events'] {
			out << ':id'
		} else {
			out << seg
		}
	}
	joined := out.join('/')
	return if joined == '' { '/' } else { joined }
}

fn (mut o RuntimeObservability) record_http_request(method string, raw_url string) {
	route := normalize_metric_route(raw_url)
	o.http_requests.add(1.0, {
		'method': method
		'route':  route
	})
}

fn (mut o RuntimeObservability) record_turn_completion(status string, duration_secs f64) {
	o.turns_total.add(1.0, {
		'status': status
	})
	if duration_secs >= 0.0 {
		o.turn_duration_secs.record(duration_secs, {
			'status': status
		})
	}
}

fn (mut o RuntimeObservability) allow_api_request(scope string) bool {
	if o.rate_limiter == unsafe { nil } {
		return true
	}
	mut limiter := o.rate_limiter
	if limiter.allow() {
		return true
	}
	o.rate_limit_denied.add(1.0, {
		'scope': scope
	})
	return false
}

fn enforce_authenticated_request_observability(mut ctx Context) {
	mut obs := runtime_observability()
	obs.record_http_request(ctx.req.method.str(), ctx.req.url)
	if !obs.allow_api_request(ctx.auth_kind) {
		ctx.res.set_status(.too_many_requests)
		ctx.res.header.set_custom('Retry-After', '1') or {}
		ctx.json(APIError{
			error: 'rate limit exceeded'
		})
	}
}

fn (mut o RuntimeObservability) begin_span(name string) trace.Span {
	return o.tracer.span(name)
}

fn (mut o RuntimeObservability) render_prometheus(sessions_count int, active_ops int) string {
	mut span := o.tracer.span('metrics.scrape')
	defer {
		span.end()
	}
	uptime := f64(time.since(o.started_at)) / f64(time.second)
	o.uptime_gauge.set(if uptime >= 0.0 { uptime } else { 0.0 }, map[string]string{})
	if sessions_count >= 0 {
		o.sessions_gauge.set(f64(sessions_count), map[string]string{})
	}
	if active_ops >= 0 {
		o.active_ops_gauge.set(f64(active_ops), map[string]string{})
	}
	return o.registry.to_prometheus()
}

struct TraceReportEntry {
pub:
	name       string
	count      u64
	total_ns   u64 @[json: 'total_ns']
	average_ns f64 @[json: 'average_ns']
	max_ns     u64 @[json: 'max_ns']
}

struct TraceDiagnosticsResponse {
pub:
	event_count int @[json: 'event_count']
	spans       []TraceReportEntry
}

fn (o &RuntimeObservability) trace_summary() TraceDiagnosticsResponse {
	rep := o.tracer.report()
	mut entries := []TraceReportEntry{cap: rep.len}
	for item in rep {
		entries << TraceReportEntry{
			name:       item.name
			count:      item.count
			total_ns:   item.total
			average_ns: item.avg_ns
			max_ns:     item.max_ns
		}
	}
	return TraceDiagnosticsResponse{
		event_count: o.tracer.event_count()
		spans:       entries
	}
}

fn (o &RuntimeObservability) chrome_trace_json() string {
	return o.tracer.to_chrome_trace()
}

// wrap_redacted_secret wraps a sensitive string (API token, provider key, OAuth
// secret) using `x.secret.Secret` so `.str()` and JSON serialization always emit
// `[REDACTED]` instead of plaintext.
fn wrap_redacted_secret(value string) secret.Secret {
	return secret.new(value)
}

fn reveal_redacted_secret(s secret.Secret) string {
	return secret.reveal(s)
}

// encode_redacted_secret_json verifies JSON encoding never leaks the raw secret.
fn encode_redacted_secret_json(s secret.Secret) string {
	return json2.encode(s.str())
}
