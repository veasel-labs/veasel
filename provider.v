module main

import json2
import context as vcontext
import net.http
import net.urllib
import math
import os
import strconv
import strings
import time

const max_chat_messages = 64
// One mebibyte of submitted conversation text. This is not a token budget and
// does not expose Muse's advertised 1,048,576-token context window.
const max_chat_input_bytes = 1_048_576
const max_configured_chat_input_bytes = 67_108_864
const chat_input_bytes_env = 'VEASEL_MAX_CHAT_INPUT_BYTES'

// chat_input_byte_limit resolves the submitted-conversation byte budget.
// The 1 MiB default is unchanged; VEASEL_MAX_CHAT_INPUT_BYTES may raise it
// (never lower it) up to 64 MiB for long-context providers. Invalid or
// out-of-range values fall back to the default, so a typo cannot shrink or
// unboundedly grow request memory.
fn chat_input_byte_limit() int {
	raw := os.getenv_opt(chat_input_bytes_env) or { return max_chat_input_bytes }
	parsed := raw.trim_space().int()
	if parsed < max_chat_input_bytes || parsed > max_configured_chat_input_bytes {
		return max_chat_input_bytes
	}
	return parsed
}

const max_model_output_tokens = 4096
const min_configured_output_tokens = 16
const max_configured_output_tokens = 131_072
const max_provider_response_bytes = 1_000_000
const max_provider_http_error_detail_bytes = 1024
const max_provider_stream_bytes = 16_000_000
const max_provider_model_catalog_bytes = 1_000_000

// Bounded retry for transient provider failures (connection-level blips and
// HTTP 408/425/429/5xx) that produced no streamed output. Attempts stay small
// and the backoff is deterministic so CI tests and providers under load stay
// reproducible; every retry yields to cancellation and the request deadline.
const provider_transient_retry_delays_ms = [500, 2000]
const provider_retry_poll_step_ms = 50
const provider_default_stream_read_timeout = 180 * time.second
const provider_local_model_stream_read_timeout = 180 * time.second
const provider_stream_read_timeout_env = 'VEASEL_PROVIDER_STREAM_READ_TIMEOUT_MS'
const provider_min_stream_read_timeout_ms = i64(5_000)
const provider_max_stream_read_timeout_ms = i64(3_600_000)
// Leave this margin under the request deadline so a retried request still
// gets bounded read time instead of failing instantly on a deadline race.
const provider_retry_remaining_floor = 2 * time.second
const max_provider_model_catalog_entries = 500
const opencode_go_chat_base_url = 'https://opencode.ai/inference/go/openai/v1'
const opencode_go_models_url = 'https://opencode.ai/inference/go/v1/models'
const opencode_go_openai_base_url = 'https://opencode.ai/inference/go/openai/v1'
const opencode_go_anthropic_base_url = 'https://opencode.ai/inference/go/anthropic/v1'
const opencode_go_google_base_url = 'https://opencode.ai/inference/go/google/v1beta'
// Request-side Anthropic prompt caching. Default `auto` emits ephemeral
// cache_control (top-level automatic + system-block breakpoint). Set to `off`
// to disable; `1h` requests the extended TTL. This only shapes requests—
// cache hits still require provider-reported usage fields from the adapter.
const anthropic_prompt_cache_env = 'VEASEL_ANTHROPIC_PROMPT_CACHE'
// Request-side OpenAI prompt caching knobs for Chat Completions (`openai`) and
// Responses (`openai-responses`) only. Default `auto` emits a stable
// `prompt_cache_key` (override with VEASEL_OPENAI_PROMPT_CACHE_KEY; default
// `veasel`). `24h` / `in_memory` also set `prompt_cache_retention`. `off`
// omits both. Keys influence routing/accounting; they do not guarantee hits—
// hits still require provider-reported usage fields from the adapter.
const openai_prompt_cache_env = 'VEASEL_OPENAI_PROMPT_CACHE'
const openai_prompt_cache_key_env = 'VEASEL_OPENAI_PROMPT_CACHE_KEY'
const openai_prompt_cache_default_key = 'veasel'
const openai_prompt_cache_key_max_bytes = 64
// Request-side Gemini explicit context cache. When VEASEL_GEMINI_CACHED_CONTENT
// names a `cachedContents/...` resource and VEASEL_GEMINI_PROMPT_CACHE is not
// `off`, generateContent requests set `cachedContent` to that name. Create and
// expire use explicit management helpers (POST/DELETE .../cachedContents) and
// are never invoked on the assistant turn path. Hits still require
// provider-reported `cachedContentTokenCount`.
const gemini_prompt_cache_env = 'VEASEL_GEMINI_PROMPT_CACHE'
const gemini_cached_content_env = 'VEASEL_GEMINI_CACHED_CONTENT'
const gemini_cached_content_prefix = 'cachedContents/'
const gemini_cached_content_ttl_default = '3600s'
const max_gemini_cached_content_response_bytes = 256_000
const gemini_cached_content_http_timeout = 30 * time.second

fn configured_provider_stream_read_timeout(default_limit time.Duration) time.Duration {
	raw := os.getenv_opt(provider_stream_read_timeout_env) or { return default_limit }
	trimmed := raw.trim_space()
	if trimmed.len == 0 {
		return default_limit
	}
	parsed := strconv.parse_int(trimmed, 10, 64) or { return default_limit }
	if parsed <= 0 {
		return default_limit
	}
	clamped := if parsed < provider_min_stream_read_timeout_ms {
		provider_min_stream_read_timeout_ms
	} else if parsed > provider_max_stream_read_timeout_ms {
		provider_max_stream_read_timeout_ms
	} else {
		parsed
	}
	return clamped * time.millisecond
}

fn provider_stream_read_timeout(provider string, remaining time.Duration) time.Duration {
	base_limit := if provider == 'ollama' || is_llama_v_provider(provider) {
		provider_local_model_stream_read_timeout
	} else {
		provider_default_stream_read_timeout
	}
	limit := configured_provider_stream_read_timeout(base_limit)
	return if remaining < limit { remaining } else { limit }
}

pub struct ChatMessage {
pub:
	role                  string
	content               string
	name                  string             @[omitempty]
	tool_call_id          string             @[json: 'tool_call_id'; omitempty]
	provider_tool_call_id string             @[json: 'provider_tool_call_id'; omitempty]
	tool_calls            []ProviderToolCall @[json: 'tool_calls'; omitempty]
	provider_context      []string           @[json: '-']
}

pub struct CompletionInput {
pub:
	messages []ChatMessage
}

// ProviderUsage carries token counts exactly as reported by a provider
// adapter. `reported` stays false when the provider sent no usage data, so
// callers never present estimated counts as authoritative.
//
// Cache fields are provider-reported only. `cache_reported` is true only when
// the adapter saw cache-related keys in the provider payload (including explicit
// zeros). OpenAI/Gemini treat cache_read as a subset of input_tokens; Anthropic
// reports disjoint input_tokens + cache_read + cache_creation. Never invent
// savings percentages or fake cache hits when keys are absent.
pub struct ProviderUsage {
pub:
	input_tokens          i64
	output_tokens         i64
	total_tokens          i64
	cache_read_tokens     i64
	cache_creation_tokens i64
	cache_reported        bool
	reasoning_tokens      i64
	reasoning_reported    bool
	reported_cost_usd     ?f64
	allowance_usd         ?f64
	reported              bool
}

fn has_provider_usage_data(usage ProviderUsage) bool {
	return usage.reported || usage.reported_cost_usd != none || usage.allowance_usd != none
}

fn add_provider_usage(a ProviderUsage, b ProviderUsage) ProviderUsage {
	cache_reported := a.cache_reported || b.cache_reported
	reasoning_reported := a.reasoning_reported || b.reasoning_reported
	return ProviderUsage{
		input_tokens:          if a.reported { a.input_tokens } else { i64(0) } +
			if b.reported { b.input_tokens } else { i64(0) }
		output_tokens:         if a.reported { a.output_tokens } else { i64(0) } +
			if b.reported { b.output_tokens } else { i64(0) }
		total_tokens:          if a.reported { a.total_tokens } else { i64(0) } +
			if b.reported { b.total_tokens } else { i64(0) }
		cache_read_tokens:     if cache_reported {
			a.cache_read_tokens + b.cache_read_tokens
		} else {
			i64(0)
		}
		cache_creation_tokens: if cache_reported {
			a.cache_creation_tokens + b.cache_creation_tokens
		} else {
			i64(0)
		}
		cache_reported:        cache_reported
		reasoning_tokens:      if reasoning_reported {
			a.reasoning_tokens + b.reasoning_tokens
		} else {
			i64(0)
		}
		reasoning_reported:    reasoning_reported
		reported_cost_usd:     sum_reported_amount(a.reported_cost_usd, b.reported_cost_usd)
		allowance_usd:         sum_reported_amount(a.allowance_usd, b.allowance_usd)
		reported:              a.reported || b.reported
	}
}

fn sum_reported_amount(a ?f64, b ?f64) ?f64 {
	left := a or { return b }
	right := b or { return left }
	return left + right
}

fn provider_usage_amount(value ?json2.Any) ?f64 {
	any := value or { return none }
	amount := match any {
		i8, i16, i32, int, i64, u8, u16, u32, u64, f32, f64 { f64(any) }
		else { return none }
	}
	if amount < 0 || math.is_nan(amount) || math.is_inf(amount, 0) {
		return none
	}
	return amount
}

fn provider_usage_amount_from_map(values map[string]json2.Any, key string) ?f64 {
	if value := values[key] {
		return provider_usage_amount(value)
	}
	return none
}

fn provider_opencode_allowance(opencode ?json2.Any) ?f64 {
	metadata := opencode or { return none }
	if metadata !is map[string]json2.Any {
		return none
	}
	fields := metadata as map[string]json2.Any
	return provider_usage_amount_from_map(fields, 'allowance')
}

fn provider_opencode_allowance_from_map(usage map[string]json2.Any) ?f64 {
	if opencode := usage['opencode'] {
		return provider_opencode_allowance(opencode)
	}
	return none
}

fn json_any_nonneg_i64(value json2.Any) i64 {
	n := value.i64()
	if n < 0 {
		return 0
	}
	return n
}

fn provider_usage_from_openai_chat(usage OpenAIUsage) ProviderUsage {
	prompt_tokens := usage.prompt_tokens or { i64(0) }
	completion_tokens := usage.completion_tokens or { i64(0) }
	total_tokens := usage.total_tokens or { i64(0) }
	mut cache_read := i64(0)
	mut cache_reported := false
	if details := usage.prompt_tokens_details {
		cache_read = if details.cached_tokens < 0 { i64(0) } else { details.cached_tokens }
		cache_reported = true
	}
	mut reasoning := i64(0)
	mut reasoning_reported := false
	if details := usage.completion_tokens_details {
		reasoning = if details.reasoning_tokens < 0 { i64(0) } else { details.reasoning_tokens }
		reasoning_reported = true
	}
	total := if total_tokens > 0 {
		total_tokens
	} else {
		prompt_tokens + completion_tokens
	}
	return ProviderUsage{
		input_tokens:          prompt_tokens
		output_tokens:         completion_tokens
		total_tokens:          total
		cache_read_tokens:     cache_read
		cache_creation_tokens: 0
		cache_reported:        cache_reported
		reasoning_tokens:      reasoning
		reasoning_reported:    reasoning_reported
		reported_cost_usd:     provider_usage_amount(usage.cost)
		allowance_usd:         provider_opencode_allowance(usage.opencode)
		reported:              usage.prompt_tokens != none || usage.completion_tokens != none
			|| usage.total_tokens != none || cache_reported || reasoning_reported
	}
}

fn provider_usage_from_openai_responses(usage OpenAIResponsesUsage) ProviderUsage {
	mut cache_read := i64(0)
	mut cache_creation := i64(0)
	mut cache_reported := false
	if details := usage.input_tokens_details {
		cache_read = if details.cached_tokens < 0 { i64(0) } else { details.cached_tokens }
		cache_creation = if details.cache_write_tokens < 0 {
			i64(0)
		} else {
			details.cache_write_tokens
		}
		cache_reported = true
	}
	mut reasoning := i64(0)
	mut reasoning_reported := false
	if details := usage.output_tokens_details {
		reasoning = if details.reasoning_tokens < 0 { i64(0) } else { details.reasoning_tokens }
		reasoning_reported = true
	}
	total := if usage.total_tokens > 0 {
		usage.total_tokens
	} else {
		usage.input_tokens + usage.output_tokens
	}
	return ProviderUsage{
		input_tokens:          usage.input_tokens
		output_tokens:         usage.output_tokens
		total_tokens:          total
		cache_read_tokens:     cache_read
		cache_creation_tokens: cache_creation
		cache_reported:        cache_reported
		reasoning_tokens:      reasoning
		reasoning_reported:    reasoning_reported
		reported_cost_usd:     provider_usage_amount(usage.cost)
		allowance_usd:         provider_opencode_allowance(usage.opencode)
		reported:              usage.input_tokens > 0 || usage.output_tokens > 0 || cache_reported
			|| reasoning_reported
	}
}

fn merge_anthropic_stream_usage(prior ProviderUsage, delta ProviderUsage) ProviderUsage {
	input_tokens := if prior.input_tokens > 0 { prior.input_tokens } else { delta.input_tokens }
	output_tokens := if delta.output_tokens > 0 { delta.output_tokens } else { prior.output_tokens }
	cache_reported := prior.cache_reported || delta.cache_reported
	cache_read := if delta.cache_reported {
		delta.cache_read_tokens
	} else {
		prior.cache_read_tokens
	}
	cache_creation := if delta.cache_reported {
		delta.cache_creation_tokens
	} else {
		prior.cache_creation_tokens
	}
	reasoning_reported := prior.reasoning_reported || delta.reasoning_reported
	reasoning := if delta.reasoning_reported {
		delta.reasoning_tokens
	} else {
		prior.reasoning_tokens
	}
	return ProviderUsage{
		input_tokens:          input_tokens
		output_tokens:         output_tokens
		total_tokens:          input_tokens + output_tokens
		cache_read_tokens:     cache_read
		cache_creation_tokens: cache_creation
		cache_reported:        cache_reported
		reasoning_tokens:      reasoning
		reasoning_reported:    reasoning_reported
		reported_cost_usd:     if delta.reported_cost_usd != none {
			delta.reported_cost_usd
		} else {
			prior.reported_cost_usd
		}
		allowance_usd:         if delta.allowance_usd != none {
			delta.allowance_usd
		} else {
			prior.allowance_usd
		}
		reported:              prior.reported || delta.reported
	}
}

fn provider_usage_from_anthropic_map(usage map[string]json2.Any) ProviderUsage {
	input_tokens := if v := usage['input_tokens'] {
		json_any_nonneg_i64(v)
	} else {
		i64(0)
	}
	output_tokens := if v := usage['output_tokens'] {
		json_any_nonneg_i64(v)
	} else {
		i64(0)
	}
	mut cache_read := i64(0)
	mut cache_creation := i64(0)
	mut cache_reported := false
	if v := usage['cache_read_input_tokens'] {
		cache_read = json_any_nonneg_i64(v)
		cache_reported = true
	}
	if v := usage['cache_creation_input_tokens'] {
		cache_creation = json_any_nonneg_i64(v)
		cache_reported = true
	}
	reported_cost_usd := provider_usage_amount_from_map(usage, 'cost')
	allowance_usd := provider_opencode_allowance_from_map(usage)
	return ProviderUsage{
		input_tokens:          input_tokens
		output_tokens:         output_tokens
		total_tokens:          input_tokens + output_tokens
		cache_read_tokens:     cache_read
		cache_creation_tokens: cache_creation
		cache_reported:        cache_reported
		reported_cost_usd:     reported_cost_usd
		allowance_usd:         allowance_usd
		reported:              input_tokens > 0 || output_tokens > 0 || cache_reported
	}
}

fn provider_usage_from_gemini(meta GeminiUsageMetadata) ProviderUsage {
	mut cache_read := i64(0)
	mut cache_reported := false
	if cached := meta.cached_content_token_count {
		cache_read = if cached < 0 { i64(0) } else { cached }
		cache_reported = true
	}
	mut reasoning := i64(0)
	mut reasoning_reported := false
	if thoughts := meta.thoughts_token_count {
		reasoning = if thoughts < 0 { i64(0) } else { thoughts }
		reasoning_reported = true
	}
	total := if meta.total_token_count > 0 {
		meta.total_token_count
	} else {
		meta.prompt_token_count + meta.candidates_token_count
	}
	return ProviderUsage{
		input_tokens:          meta.prompt_token_count
		output_tokens:         meta.candidates_token_count
		total_tokens:          total
		cache_read_tokens:     cache_read
		cache_creation_tokens: 0
		cache_reported:        cache_reported
		reasoning_tokens:      reasoning
		reasoning_reported:    reasoning_reported
		reported_cost_usd:     provider_usage_amount(meta.cost)
		allowance_usd:         provider_opencode_allowance(meta.opencode)
		reported:              meta.total_token_count > 0 || meta.prompt_token_count > 0
			|| meta.candidates_token_count > 0 || cache_reported || reasoning_reported
	}
}

// Parses provider usage JSON fixtures for OpenAI Chat Completions, OpenAI
// Responses, Anthropic Messages, and Gemini usageMetadata shapes.
fn provider_usage_from_fixture_json(kind string, raw string) !ProviderUsage {
	match kind {
		'openai-chat' {
			usage := json2.decode[OpenAIUsage](raw)!
			return provider_usage_from_openai_chat(usage)
		}
		'openai-responses' {
			usage := json2.decode[OpenAIResponsesUsage](raw)!
			return provider_usage_from_openai_responses(usage)
		}
		'anthropic' {
			usage := json2.decode[map[string]json2.Any](raw)!
			return provider_usage_from_anthropic_map(usage)
		}
		'gemini' {
			meta := json2.decode[GeminiUsageMetadata](raw)!
			return provider_usage_from_gemini(meta)
		}
		else {
			return error('unknown provider usage fixture kind')
		}
	}
}

pub struct CompletionOutput {
	tool_calls []ProviderToolCall
pub:
	provider         string
	model            string
	content          string
	provider_context []string @[json: '-']
	usage            ProviderUsage
	// cli_session_id is the installed CLI's own session/thread id when a
	// CLI runner produced this output; the session layer stores it for
	// native resume. Empty for HTTP providers.
	cli_session_id string @[omitempty]
mut:
	provider_attempts int @[json: '-']
}

pub struct ModelCatalogEntry {
pub:
	id   string
	name string
	// Optional pinned schedule rates (USD per million tokens). Omitted when the
	// model is not in the embedded cost schedule — never invented.
	input_per_mtok  ?f64   @[json: 'input_per_mtok'; omitempty]
	output_per_mtok ?f64   @[json: 'output_per_mtok'; omitempty]
	cost_unit       string @[json: 'cost_unit'; omitempty]
	// Optional curated context window in tokens. Omitted when the model is
	// not in the embedded model-context schedule — never invented.
	context_tokens ?int @[json: 'context_tokens'; omitempty]
	// Optional provider-specific data-use disclosure shown before model selection.
	data_use_notice   ?string  @[json: 'data_use_notice'; omitempty]
	supported_efforts []string @[json: 'supported_efforts'; omitempty]
}

struct OpenAIModelCatalog {
	data []OpenAIModelCatalogEntry
}

struct OpenAIModelCatalogEntry {
	id   string
	name string
}

struct AnthropicModelCatalog {
	data []AnthropicModelCatalogEntry
}

struct AnthropicModelCatalogEntry {
	id           string
	display_name string @[json: 'display_name']
}

struct GeminiModelCatalog {
	models []GeminiModelCatalogEntry
}

struct GeminiModelCatalogEntry {
	name                         string
	display_name                 string   @[json: 'displayName']
	supported_generation_methods []string @[json: 'supportedGenerationMethods']
}

pub struct ProviderToolCall {
pub:
	id                 string
	provider_call_id   string @[json: 'provider_call_id'; omitempty]
	type               string = 'function'
	function           ProviderFunctionCall
	provider_signature string @[json: 'provider_signature'; omitempty]
}

pub struct ProviderFunctionCall {
pub:
	name      string
	arguments string
}

pub struct AgentToolDefinition {
pub:
	name        string
	description string
	parameters  ToolParameters
	// MCP input schemas stay raw so nested JSON Schema types pass through intact.
	raw_parameters string @[omitempty]
}

pub struct ToolParameters {
pub:
	type       string = 'object'
	properties map[string]ToolParameter
	required   []string
}

struct StrictToolParameters {
	type                  string = 'object'
	properties            map[string]ToolParameter
	required              []string
	additional_properties bool @[json: 'additionalProperties']
}

pub struct ToolParameter {
pub:
	type        string
	description string   @[omitempty]
	enum_values []string @[json: 'enum'; omitempty]
}

type ProviderTextDeltaFn = fn (delta string) !
type ProviderSSEDataFn = fn (data string) !

struct ProviderSSEDecoder {
mut:
	on_data ProviderSSEDataFn @[required]
	pending []u8
	// hold_cr is true when the previous chunk ended in CR that may still form
	// CRLF with the next chunk's leading LF. Only the new chunk is normalized;
	// rewriting all of pending on every feed was quadratic on large streams.
	hold_cr bool
}

struct ProviderSSERequestState {
mut:
	decoder ProviderSSEDecoder
	bytes   int
}

// append_normalized_sse_bytes maps CRLF and lone CR to LF while appending.
// LF-only chunks are appended without a second scan/copy pass.
fn append_normalized_sse_bytes(mut pending []u8, chunk []u8) {
	mut has_cr := false
	for b in chunk {
		if b == `\r` {
			has_cr = true
			break
		}
	}
	if !has_cr {
		pending << chunk
		return
	}
	mut i := 0
	for i < chunk.len {
		if chunk[i] == `\r` {
			if i + 1 < chunk.len && chunk[i + 1] == `\n` {
				i++
			}
			pending << `\n`
			i++
			continue
		}
		pending << chunk[i]
		i++
	}
}

fn index_double_lf(buf []u8) int {
	if buf.len < 2 {
		return -1
	}
	for i := 0; i + 1 < buf.len; i++ {
		if buf[i] == `\n` && buf[i + 1] == `\n` {
			return i
		}
	}
	return -1
}

fn (mut decoder ProviderSSEDecoder) feed(chunk []u8) ! {
	for b in chunk {
		if b == 0 {
			return error('provider SSE chunk contained a NUL byte')
		}
	}
	mut start := 0
	mut end := chunk.len
	if decoder.hold_cr {
		decoder.hold_cr = false
		if end > start && chunk[start] == `\n` {
			// CR+LF split across chunks → one LF.
			decoder.pending << `\n`
			start++
		} else {
			// Lone CR → LF.
			decoder.pending << `\n`
		}
	}
	if end > start && chunk[end - 1] == `\r` {
		decoder.hold_cr = true
		end--
	}
	if end > start {
		append_normalized_sse_bytes(mut decoder.pending, chunk[start..end])
	}
	for {
		lf_end := index_double_lf(decoder.pending)
		if lf_end < 0 {
			if decoder.pending.len > max_provider_response_bytes {
				return error('stream frame size limit exceeded')
			}
			break
		}
		if lf_end > max_provider_response_bytes {
			return error('stream frame size limit exceeded')
		}
		block := decoder.pending[..lf_end].bytestr()
		decoder.pending = decoder.pending[lf_end + 2..].clone()
		mut data := strings.new_builder(block.len)
		mut wrote := false
		for line in block.split('\n') {
			if line.starts_with('data:') {
				value := line[5..]
				payload := if value.starts_with(' ') { value[1..] } else { value }
				if wrote {
					data.write_u8(`\n`)
				}
				data.write_string(payload)
				wrote = true
			}
		}
		if wrote {
			decoder.on_data(data.str())!
		}
	}
}

fn (mut decoder ProviderSSEDecoder) finish() ! {
	if decoder.hold_cr {
		decoder.hold_cr = false
		decoder.pending << `\n`
	}
	if decoder.pending.len == 0 {
		return
	}
	decoder.pending << `\n`
	decoder.pending << `\n`
	decoder.feed([]u8{})!
}

pub struct CliToolEvent {
pub:
	kind           string // 'started' | 'finished'
	call_id        string
	tool_name      string
	title          string
	ok             bool
	output_preview string
}

pub type CliToolEventFn = fn (event CliToolEvent)
pub type CliSteerDrainFn = fn () string
pub type CliActivityFn = fn ()

struct ModelConfig {
	provider string
	base_url string
	model    string
	api_key  string
mut:
	session_id        string
	max_output_tokens int
	// Per-turn CLI permission mode chosen by the client; empty means the
	// backend default (VEASEL_CLI_PERMISSION_MODE or 'ask'). Validated
	// against the provider's supported modes before any CLI launches.
	permission_mode string
	// Canonical reasoning effort ('', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max').
	reasoning_effort string
	// When enabled for local Qwen3, keep the model in tool mode until it
	// proposes the requested edit. Other providers ignore this local policy.
	require_tool_choice bool
	// Captured before the provider worker starts. Cancellation still flows
	// through Context; the deadline value is immutable for this provider turn.
	request_deadline ?time.Time
	// Collects approval decisions and CLI-reported side effects for the turn
	// outcome. nil outside installed-CLI session turns.
	turn_facts &TurnFacts = unsafe { nil }
	// Reports why an installed-CLI turn must stop (operation cancel or
	// deadline). nil outside installed-CLI session turns.
	cli_cancel         CliCancelFn = unsafe { nil }
	worker_token       string
	harness            string
	custom_command     string
	cli_flags          []string
	operation_id       string
	cli_tool_event_fn  CliToolEventFn  = unsafe { nil }
	cli_steer_drain_fn CliSteerDrainFn = unsafe { nil }
	cli_activity_fn    CliActivityFn   = unsafe { nil }
}

fn fetch_provider_models(config ModelConfig) ![]ModelCatalogEntry {
	info := model_provider_info(config.provider) or { return error('unsupported model provider') }
	url := provider_model_catalog_url(config)!
	verify := provider_tls_verify_path(url)!
	mut headers := http.new_header(key: .accept, value: 'application/json')
	match info.protocol {
		'openai-compatible', 'openai-responses' {
			if config.api_key.len > 0 {
				headers.add_custom('Authorization', 'Bearer ${config.api_key}')!
			}
		}
		'anthropic' {
			headers.add_custom('x-api-key', config.api_key)!
			headers.add_custom('anthropic-version', '2023-06-01')!
		}
		'gemini' {
			headers.add_custom('x-goog-api-key', config.api_key)!
		}
		else { return error('unsupported model provider') }
	}
	response := http.fetch(
		method:               .get
		url:                  url
		header:               headers
		read_timeout:         5 * time.second
		write_timeout:        2 * time.second
		max_retries:          1
		allow_redirect:       false
		stop_receiving_limit: max_provider_model_catalog_bytes
		validate:             true
		verify:               verify
	) or { return error('model catalog request failed') }
	if response.status_code < 200 || response.status_code >= 300 {
		return error(provider_http_error_message(config.provider, response.status_code,
			'model catalog endpoint returned'))
	}
	if response.body.len > max_provider_model_catalog_bytes {
		return error('model catalog response is too large')
	}
	models := parse_provider_model_catalog(info.protocol, response.body)!
	return filter_provider_models(config.provider, models)
}

fn provider_model_catalog_url(config ModelConfig) !string {
	base_url := secure_endpoint(config.base_url)!
	// OpenCode Go serves model discovery from the shared `/v1/models` path,
	// while each model family's completion endpoint has an API-family segment.
	// Keep custom endpoints composable by special-casing only the shipped Go URL.
	if config.provider == 'opencode-go' && base_url == opencode_go_chat_base_url {
		return opencode_go_models_url
	}
	return '${base_url}/models'
}

fn filter_provider_models(provider string, models []ModelCatalogEntry) []ModelCatalogEntry {
	mut compatible := []ModelCatalogEntry{cap: models.len}
	for model in models {
		id := model.id.to_lower()
		is_compatible := if provider == 'meta' {
			id.starts_with('muse-wonder-') || id.starts_with('muse-spark-')
		} else if provider == 'opencode-go' {
			opencode_go_model_protocol(id) != ''
		} else {
			true
		}
		if is_compatible {
			compatible << model
		}
	}
	return compatible
}

// OpenCode Go's public model catalog is OpenAI-shaped but omits each model's
// required inference API family. Keep this mapping aligned with the official
// endpoint table; unknown IDs stay out of discovery and fail closed at runtime.
fn opencode_go_model_protocol(model string) string {
	return match model.to_lower() {
		'grok-4.7', 'gpt-6-luna', 'gpt-5.6-luna', 'muse-spark-1.3-contributor',
		'muse-spark-1.2-contributor' {
			'openai-responses'
		}
		'claude-haiku-5-5', 'minimax-m3', 'qwen3.8-max', 'qwen3.8-flash', 'qwen3.7-plus' {
			'anthropic'
		}
		'gemini-4-argon' { 'gemini' }
		'glm-5.3-flash', 'glm-5.3', 'glm-5.2', 'kimi-k3.1-pro', 'kimi-k3', 'kimi-k2.7-code',
		'longcat-2.0',
		'deepseek-v4.1-flash', 'deepseek-v4-pro', 'mimo-v2.6-flash', 'mimo-v2.6-pro',
		'mimo-v2.5', 'mimo-v2.5-pro', 'minimax-m3.1-flash',
		'hy4-preview', 'hy3',
		'longcat-2.5-preview-free', 'step-5-preview', 'beam-free', 'iceman-contributor-free' {
			'openai-compatible'
		}
		else { '' }
	}
}

fn provider_http_error_message(provider string, status_code int, operation string) string {
	if provider == 'opencode' && status_code == 401 && operation.len == 0 {
		return 'OpenCode rejected the API key (HTTP 401). Console keys can expire; signing in again will not renew it. Veasel does not reuse the OpenCode CLI login; check the key in OpenCode Console and create a new key if it expired.'
	}
	if provider == 'opencode-go' {
		match status_code {
			401 {
				return 'OpenCode Go rejected the API key (HTTP 401). Console keys can expire; signing in again will not renew it. Veasel does not reuse the OpenCode CLI login; check the key in OpenCode Console and create a new key if it expired.'
			}
			403 {
				return 'OpenCode Go denied access (HTTP 403). Check that the Go subscription is active, the model is available to your workspace, and its region or privacy restrictions allow this request.'
			}
			429 {
				return 'OpenCode Go rate-limited the request (HTTP 429). Wait before retrying and check your current Go usage limits.'
			}
			else {}
		}
	}
	if operation.len > 0 {
		return '${operation} HTTP ${status_code}'
	}
	return 'HTTP ${status_code}'
}

struct ProviderHTTPErrorEnvelope {
	error ProviderHTTPErrorDetail
}

struct ProviderHTTPErrorDetail {
	message string
	type    string
	code    string
	param   string
}

fn provider_http_error_detail(body string) string {
	if body.len == 0 || body.len > max_provider_response_bytes {
		return ''
	}
	envelope := json2.decode[ProviderHTTPErrorEnvelope](body) or { return '' }
	message := envelope.error.message.trim_space()
	if message.len == 0 {
		return ''
	}
	secrets := trace_secret_env_values()
	mut parts := []string{}
	if envelope.error.type.len > 0 {
		parts << redact_trace_text(envelope.error.type, secrets)
	}
	if envelope.error.code.len > 0 {
		parts << 'code: ${redact_trace_text(envelope.error.code, secrets)}'
	}
	if envelope.error.param.len > 0 {
		parts << 'param: ${redact_trace_text(envelope.error.param, secrets)}'
	}
	parts << redact_trace_text(message, secrets)
	return truncate_utf8_bytes(' (${parts.join('; ')})', max_provider_http_error_detail_bytes)
}

fn provider_http_error_diagnostic(provider string, status_code int, operation string, body string) string {
	return '${provider_http_error_message(provider, status_code, operation)}${provider_http_error_detail(body)}'
}

// provider_ascii_digit reports whether a byte is an ASCII decimal digit.
fn provider_ascii_digit(b u8) bool {
	return b >= u8(48) && b <= u8(57)
}

// provider_http_status_from_error pulls the HTTP status out of the error
// strings this module produces: bare 'HTTP <code>' from the streaming path,
// '(HTTP <code>)' inside curated provider messages, and '<operation> HTTP
// <code>' from assorted status paths. Only statuses spelled exactly
// 'HTTP ###' count, so provider response text can never be mistaken for one.
fn provider_http_status_from_error(message string) ?int {
	needle := 'HTTP '
	if message.len < needle.len + 3 {
		return none
	}
	mut at := 0
	for at <= message.len - needle.len {
		mut matched := true
		for k in 0 .. needle.len {
			if message[at + k] != needle[k] {
				matched = false
				break
			}
		}
		if !matched {
			at++
			continue
		}
		start := at + needle.len
		mut end := start
		for end < message.len && provider_ascii_digit(message[end]) {
			end++
		}
		// The scan loop only exits on a non-digit or the message end, so the
		// remaining boundary check is the length and the leading zero.
		if end - start == 3 && message[start] != u8(48) {
			status := message[start..end].int()
			if status > 0 {
				return status
			}
		}
		at++
	}
	return none
}

// provider_retryable_http_status classifies statuses a fresh identical
// request can resolve: client-side request timeouts, rate limiting, and
// upstream capacity. Auth, permission, and other permanent client errors stay
// non-retryable because replaying them cannot succeed.
fn provider_retryable_http_status(status int) bool {
	return status in [408, 425, 429, 500, 502, 503, 504]
}

// provider_retryable_network_failure classifies connection-level failures
// from the pinned net.http backend. POSIX socket wordings carry numeric
// errno text ('net: socket error: 111; code: 111') instead of strerror prose,
// and a hard mid-stream close before any data reports 'response body ended
// early'; both are safe to replay when no text was delivered. Phrase matching
// keeps unrelated words from leaking through.
fn provider_retryable_network_failure(message string) bool {
	if errno := provider_socket_errno_from_error(message) {
		return provider_retryable_errno(errno)
	}
	return message.to_lower().contains('response body ended early')
}

// provider_socket_errno_from_error parses the numeric errno the pinned
// net.http backend embeds in socket failures ('net: socket error: 111').
fn provider_socket_errno_from_error(message string) ?int {
	needle := 'socket error: '
	at := message.index(needle) or { return none }
	start := at + needle.len
	mut end := start
	for end < message.len && provider_ascii_digit(message[end]) {
		end++
	}
	if end == start {
		return none
	}
	return message[start..end].int()
}

// provider_retryable_errno reports whether a socket errno is a transient
// connection failure: refused, reset, broken pipe, or timed out. The numbers
// are platform errno values, selected at compile time.
fn provider_retryable_errno(errno int) bool {
	$if linux {
		return errno in [111, 104, 32, 110]
	} $else $if macos {
		return errno in [61, 54, 32, 60]
	} $else $if windows {
		return errno in [10061, 10054, 10060, 10053]
	} $else {
		return false
	}
}

// provider_retryable_failure reports whether a provider error is worth one
// bounded identical retry: a transport-status failure or a connection-level
// network failure. Everything else (auth, malformed responses, parse
// failures, cancellation) keeps the exact fail-closed behavior.
fn provider_retryable_failure(message string) bool {
	// A Responses API stream can close cleanly at the HTTP layer without its
	// terminal response.completed event. Treat that as transient; the retry
	// wrapper still refuses replay once any assistant text was delivered.
	if message == 'provider response ended before completion' {
		return true
	}
	if status := provider_http_status_from_error(message) {
		return provider_retryable_http_status(status)
	}
	return provider_retryable_network_failure(message)
}

struct ModelProviderRoute {
	protocol string
	base_url string
}

fn model_provider_route(config ModelConfig) !ModelProviderRoute {
	if is_llama_v_provider(config.provider) {
		return ModelProviderRoute{
			protocol: llama_v_provider_id
			base_url: ''
		}
	}
	info := model_provider_info(config.provider) or { return error('unsupported model provider') }
	if config.provider != 'opencode-go' || secure_endpoint(config.base_url)! != opencode_go_chat_base_url {
		return ModelProviderRoute{
			protocol: info.protocol
			base_url: config.base_url
		}
	}
	protocol := opencode_go_model_protocol(config.model)
	if protocol == '' {
		return error('OpenCode Go model has no supported API mapping; choose a model from the discovered list')
	}
	base_url := match protocol {
		'openai-compatible', 'openai-responses' { opencode_go_openai_base_url }
		'anthropic' { opencode_go_anthropic_base_url }
		'gemini' { opencode_go_google_base_url }
		else { return error('unsupported OpenCode Go model API family') }
	}
	return ModelProviderRoute{
		protocol: protocol
		base_url: base_url
	}
}

fn parse_provider_model_catalog(protocol string, body string) ![]ModelCatalogEntry {
	mut models := []ModelCatalogEntry{cap: max_provider_model_catalog_entries}
	match protocol {
		'openai-compatible', 'openai-responses' {
			catalog := json2.decode[OpenAIModelCatalog](body) or {
				return error('model catalog response is invalid')
			}
			for item in catalog.data {
				append_model_catalog_entry(mut models, item.id, item.name)
			}
		}
		'anthropic' {
			catalog := json2.decode[AnthropicModelCatalog](body) or {
				return error('model catalog response is invalid')
			}
			for item in catalog.data {
				append_model_catalog_entry(mut models, item.id, item.display_name)
			}
		}
		'gemini' {
			catalog := json2.decode[GeminiModelCatalog](body) or {
				return error('model catalog response is invalid')
			}
			for item in catalog.models {
				if 'generateContent' !in item.supported_generation_methods {
					continue
				}
				id := if item.name.starts_with('models/') {
					item.name['models/'.len..]
				} else {
					item.name
				}
				append_model_catalog_entry(mut models, id, item.display_name)
			}
		}
		else { return error('unsupported model protocol') }
	}
	if models.len > max_provider_model_catalog_entries {
		models = models[..max_provider_model_catalog_entries]
	}
	return models
}

fn append_model_catalog_entry(mut models []ModelCatalogEntry, id string, name string) {
	clean_id := id.trim_space()
	if clean_id.len == 0 || clean_id.len > 200 || models.len >= max_provider_model_catalog_entries {
		return
	}
	for existing in models {
		if existing.id == clean_id {
			return
		}
	}
	models << ModelCatalogEntry{
		id:   clean_id
		name: if name.trim_space().len > 0 { name.trim_space() } else { clean_id }
	}
}

interface ModelProvider {
	complete(mut turn_ctx vcontext.Context, config ModelConfig, messages []ChatMessage,
		tools []AgentToolDefinition, on_text_delta ProviderTextDeltaFn) !CompletionOutput
}

struct ProviderTurnResult {
mut:
	output         CompletionOutput
	error          string
	retry_after_ms ?int
}

// Keep provider response metadata typed rather than encoding untrusted header
// text into the durable error message. All adapters propagate this error.
struct ProviderHTTPError {
	Error
	message        string
	retry_after_ms ?int
}

fn (err ProviderHTTPError) msg() string {
	return err.message
}

fn provider_retry_after_ms(header string, now time.Time) ?int {
	value := header.trim_space()
	if value.len == 0 || value.len > 128 {
		return none
	}
	// Saturation is longer than Veasel's maximum turn duration. An overflow
	// therefore refuses a retry at the deadline check instead of retrying early.
	maximum_ms := 2_147_483_647
	if value.bytes().all(provider_ascii_digit(it)) {
		mut seconds := i64(0)
		for digit in value {
			seconds = seconds * 10 + i64(digit - `0`)
			if seconds > i64(maximum_ms) / 1_000 {
				return maximum_ms
			}
		}
		return int(seconds * 1_000)
	}
	date := time.parse_http_header_string(value) or { return none }
	delay := date.unix_milli() - now.unix_milli()
	if delay <= 0 {
		return 0
	}
	return if delay >= maximum_ms { maximum_ms } else { int(delay) }
}

// ProviderDeltaDelivery is a heap cell shared between the retry loop and the
// streaming callback: this V build captures closure variables by value, so a
// plain local would hide the flag a failed attempt set.
struct ProviderDeltaDelivery {
mut:
	delivered bool
}

struct OpenAICompatibleProvider {}

struct OpenAIResponsesProvider {}

struct AnthropicProvider {}

struct GeminiProvider {}

struct OpenAIRequest {
	model                  string
	max_tokens             ?int    @[json: 'max_tokens'; omitempty]
	reasoning_effort       ?string @[json: 'reasoning_effort'; omitempty]
	messages               []ChatMessage
	tools                  []OpenAITool @[omitempty]
	tool_choice            string       @[omitempty]
	stream                 bool
	stream_options         OpenAIStreamOptions
	prompt_cache_key       string @[json: 'prompt_cache_key'; omitempty]
	prompt_cache_retention string @[json: 'prompt_cache_retention'; omitempty]
}

struct OpenAIStreamOptions {
	include_usage bool = true
}

struct OpenAIResponsesRequest {
	model                  string
	max_output_tokens      ?int @[json: 'max_output_tokens'; omitempty]
	input                  []json2.Any
	tools                  []OpenAIResponsesTool @[omitempty]
	tool_choice            string                @[omitempty]
	parallel_tool_calls    bool                  @[omitempty]
	stream                 bool
	store                  bool
	include                []string                  @[omitempty]
	reasoning              ?OpenAIResponsesReasoning @[omitempty]
	prompt_cache_key       string                    @[json: 'prompt_cache_key'; omitempty]
	prompt_cache_retention string                    @[json: 'prompt_cache_retention'; omitempty]
}

struct OpenAIResponsesReasoning {
	effort  string
	summary string @[omitempty]
}

struct OpenAIResponsesTool {
	type        string = 'function'
	name        string
	description string @[omitempty]
	parameters  json2.Any
}

struct OpenAIResponsesEvent {
	type     string
	delta    string
	response OpenAIResponsesResponse
	error    OpenAIResponsesError
}

struct OpenAIResponsesError {
	message string
}

struct OpenAIResponsesResponse {
	id          string
	model       string
	status      string
	output_text string
	output      []OpenAIResponsesOutputItem
	error       OpenAIResponsesError
	usage       OpenAIResponsesUsage
}

struct OpenAIResponsesInputTokensDetails {
	cached_tokens      i64 @[json: 'cached_tokens']
	cache_write_tokens i64 @[json: 'cache_write_tokens']
}

struct OpenAIResponsesOutputTokensDetails {
	reasoning_tokens i64 @[json: 'reasoning_tokens']
}

struct OpenAIResponsesUsage {
	input_tokens          i64
	output_tokens         i64
	total_tokens          i64
	input_tokens_details  ?OpenAIResponsesInputTokensDetails  @[json: 'input_tokens_details']
	output_tokens_details ?OpenAIResponsesOutputTokensDetails @[json: 'output_tokens_details']
	cost                  ?json2.Any
	opencode              ?json2.Any
}

struct OpenAIResponsesOutputItem {
	id                string
	type              string
	call_id           string
	name              string
	arguments         string
	role              string
	phase             string
	content           []OpenAIResponsesOutputContent
	summary           []json2.Any
	encrypted_content string
}

struct OpenAIResponsesOutputContent {
	type string
	text string
}

struct OpenAIResponsesStreamOutput {
mut:
	content_parts []string
	response      OpenAIResponsesResponse
	failure       string
	completed     bool
}

struct OpenAITool {
	type     string = 'function'
	function OpenAIFunction
}

struct OpenAIFunction {
	name        string
	description string
	parameters  json2.Any
}

struct OpenAIStreamChunk {
	choices []OpenAIStreamChoice
	usage   ?OpenAIUsage
}

struct OpenAIPromptTokensDetails {
	cached_tokens i64 @[json: 'cached_tokens']
}

struct OpenAICompletionTokensDetails {
	reasoning_tokens i64 @[json: 'reasoning_tokens']
}

struct OpenAIUsage {
	prompt_tokens             ?i64
	completion_tokens         ?i64
	total_tokens              ?i64
	prompt_tokens_details     ?OpenAIPromptTokensDetails     @[json: 'prompt_tokens_details']
	completion_tokens_details ?OpenAICompletionTokensDetails @[json: 'completion_tokens_details']
	cost                      ?json2.Any
	opencode                  ?json2.Any
}

struct OpenAIStreamChoice {
	delta OpenAIStreamDelta
}

struct OpenAIStreamDelta {
	content    ?string
	tool_calls []OpenAIStreamToolCallDelta @[json: 'tool_calls'; omitempty]
}

struct OpenAIStreamToolCallDelta {
	index    int
	id       string
	type     string
	function OpenAIStreamFunctionDelta
}

struct OpenAIStreamToolCall {
mut:
	id        string
	type      string
	name      string
	arguments strings.Builder
}

struct OpenAIStreamOutput {
mut:
	content_parts []string
	tools         []OpenAIStreamToolCall
	usage         ProviderUsage
}

struct OpenAIStreamFunctionDelta {
	name      string
	arguments string
}

struct AnthropicCacheControl {
	type string
	ttl  string @[omitempty]
}

struct AnthropicRequest {
	model         string
	max_tokens    int
	system        []AnthropicContentBlock @[omitempty]
	messages      []AnthropicRequestMessage
	tools         []AnthropicTool @[omitempty]
	stream        bool
	cache_control ?AnthropicCacheControl   @[json: 'cache_control'; omitempty]
	output_config ?AnthropicOutputConfig   @[json: 'output_config'; omitempty]
	thinking      ?AnthropicThinkingConfig @[omitempty]
}

struct AnthropicStreamEvent {
	type          string
	index         int
	content_block AnthropicContentBlock
	delta         AnthropicStreamDelta
	message       AnthropicStreamMessage
	usage         AnthropicUsage
}

struct AnthropicStreamMessage {
	usage AnthropicUsage
}

struct AnthropicUsage {
	input_tokens                i64
	output_tokens               i64
	cache_creation_input_tokens i64 @[json: 'cache_creation_input_tokens']
	cache_read_input_tokens     i64 @[json: 'cache_read_input_tokens']
	cost                        ?json2.Any
	opencode                    ?json2.Any
}

struct AnthropicStreamDelta {
	type         string
	text         string
	partial_json string
}

struct AnthropicStreamToolCall {
mut:
	id        string
	name      string
	arguments strings.Builder
}

fn append_provider_stream_tool_arguments(mut arguments strings.Builder, delta string) ! {
	if arguments.len > max_provider_response_bytes
		|| delta.len > max_provider_response_bytes - arguments.len {
		return error('tool arguments size limit exceeded')
	}
	arguments.write_string(delta)
}

struct AnthropicStreamOutput {
mut:
	content_parts []string
	tools         []AnthropicStreamToolCall
	usage         ProviderUsage
}

fn anthropic_stream_apply_usage(mut stream_state AnthropicStreamOutput, event_type string, data string) ! {
	root := json2.decode[map[string]json2.Any](data) or { return error('response_parse') }
	if event_type == 'message_start' {
		message := (root['message'] or { json2.Any(map[string]json2.Any{}) }).as_map()
		if usage_any := message['usage'] {
			stream_state.usage = provider_usage_from_anthropic_map(usage_any.as_map())
		}
		return
	}
	if event_type == 'message_delta' {
		if usage_any := root['usage'] {
			delta_usage := provider_usage_from_anthropic_map(usage_any.as_map())
			if has_provider_usage_data(delta_usage) {
				stream_state.usage = merge_anthropic_stream_usage(stream_state.usage, delta_usage)
			}
		}
	}
}

struct AnthropicRequestMessage {
	role    string
	content []AnthropicContentBlock
}

struct AnthropicTool {
	name          string
	description   string
	input_schema  json2.Any
	cache_control ?AnthropicCacheControl @[json: 'cache_control'; omitempty]
}

struct AnthropicContentBlock {
	type          string
	text          string                 @[omitempty]
	content       string                 @[omitempty]
	id            string                 @[omitempty]
	name          string                 @[omitempty]
	input         map[string]json2.Any   @[omitempty]
	tool_use_id   string                 @[json: 'tool_use_id'; omitempty]
	cache_control ?AnthropicCacheControl @[json: 'cache_control'; omitempty]
}

struct GeminiRequest {
	system_instruction GeminiContent @[json: 'systemInstruction']
	contents           []GeminiContent
	generation_config  GeminiGenerationConfig @[json: 'generationConfig']
	tools              []GeminiToolGroup      @[omitempty]
	cached_content     string                 @[json: 'cachedContent'; omitempty]
}

// GeminiCachedContentCreate is the JSON body for POST .../cachedContents.
// Encoded for fixtures and create_gemini_cached_content; the turn path does
// not call create automatically.
struct GeminiCachedContentCreate {
	model              string        @[omitempty]
	display_name       string        @[json: 'displayName'; omitempty]
	system_instruction GeminiContent @[json: 'systemInstruction']
	contents           []GeminiContent
	ttl                string @[omitempty]
}

// GeminiCachedContentResource is the create/get response subset Veasel keeps.
struct GeminiCachedContentResource {
	name         string
	model        string @[omitempty]
	display_name string @[json: 'displayName'; omitempty]
	expire_time  string @[json: 'expireTime'; omitempty]
	create_time  string @[json: 'createTime'; omitempty]
	update_time  string @[json: 'updateTime'; omitempty]
}

struct GeminiToolGroup {
	function_declarations []GeminiFunctionDeclaration @[json: 'functionDeclarations']
}

struct GeminiFunctionDeclaration {
	name        string
	description string
	parameters  json2.Any
}

struct GeminiGenerationConfig {
	max_output_tokens ?int                  @[json: 'maxOutputTokens'; omitempty]
	thinking_config   ?GeminiThinkingConfig @[json: 'thinkingConfig'; omitempty]
}

struct GeminiContent {
	role  string
	parts []GeminiPart
}

struct GeminiPart {
	text              string                  @[omitempty]
	function_call     ?GeminiFunctionCall     @[json: 'functionCall'; omitempty]
	function_response ?GeminiFunctionResponse @[json: 'functionResponse'; omitempty]
	thought_signature string                  @[json: 'thoughtSignature'; omitempty]
}

struct GeminiFunctionCall {
	id   string @[omitempty]
	name string
	args map[string]json2.Any
}

struct GeminiFunctionResponse {
	id       string @[omitempty]
	name     string
	response map[string]json2.Any
}

struct GeminiResponse {
	candidates     []GeminiCandidate
	usage_metadata GeminiUsageMetadata @[json: 'usageMetadata']
}

struct GeminiUsageMetadata {
	prompt_token_count         i64  @[json: 'promptTokenCount']
	candidates_token_count     i64  @[json: 'candidatesTokenCount']
	total_token_count          i64  @[json: 'totalTokenCount']
	cached_content_token_count ?i64 @[json: 'cachedContentTokenCount']
	thoughts_token_count       ?i64 @[json: 'thoughtsTokenCount']
	cost                       ?json2.Any
	opencode                   ?json2.Any
}

struct GeminiStreamOutput {
mut:
	content []string
	tools   []ProviderToolCall
	usage   ProviderUsage
}

fn gemini_stream_apply_usage(mut state GeminiStreamOutput, usage ProviderUsage) {
	if !has_provider_usage_data(usage) {
		return
	}
	previous := state.usage
	state.usage = ProviderUsage{
		input_tokens:          if usage.reported {
			usage.input_tokens
		} else {
			previous.input_tokens
		}
		output_tokens:         if usage.reported {
			usage.output_tokens
		} else {
			previous.output_tokens
		}
		total_tokens:          if usage.reported {
			usage.total_tokens
		} else {
			previous.total_tokens
		}
		cache_read_tokens:     if usage.cache_reported {
			usage.cache_read_tokens
		} else {
			previous.cache_read_tokens
		}
		cache_creation_tokens: if usage.cache_reported {
			usage.cache_creation_tokens
		} else {
			previous.cache_creation_tokens
		}
		cache_reported:        usage.cache_reported || previous.cache_reported
		reasoning_tokens:      if usage.reasoning_reported {
			usage.reasoning_tokens
		} else {
			previous.reasoning_tokens
		}
		reasoning_reported:    usage.reasoning_reported || previous.reasoning_reported
		reported_cost_usd:     if usage.reported_cost_usd != none {
			usage.reported_cost_usd
		} else {
			previous.reported_cost_usd
		}
		allowance_usd:         if usage.allowance_usd != none {
			usage.allowance_usd
		} else {
			previous.allowance_usd
		}
		reported:              usage.reported || previous.reported
	}
}

struct GeminiCandidate {
	content GeminiContent
}

fn provider_api_key(provider string) ?string {
	if shared_key := non_empty_environment_value('VEASEL_MODEL_API_KEY') {
		return shared_key
	}
	info := model_provider_info(provider) or { return none }
	if info.environment_key == '' { return none }
	return non_empty_environment_value(info.environment_key)
}

fn provider_tls_verify_path(url string) !string {
	parsed := urllib.parse(url) or { return error('model endpoint is invalid') }
	if parsed.scheme.to_lower() != 'https' {
		return ''
	}
	$if windows {
		// V's HTTP backend uses Windows Schannel and the OS certificate store.
		return ''
	}
	if configured := os.getenv_opt('SSL_CERT_FILE') {
		if os.is_file(configured) {
			return configured
		}
		return error('SSL_CERT_FILE does not point to a readable CA bundle')
	}
	for candidate in [
		'/etc/ssl/certs/ca-certificates.crt',
		'/etc/ssl/cert.pem',
		'/etc/pki/tls/certs/ca-bundle.crt',
		'/etc/ssl/ca-bundle.pem',
		'/etc/pki/ca-trust/extracted/pem/tls-ca-bundle.pem',
		'/usr/local/share/certs/ca-root-nss.crt',
		'/usr/local/etc/ca-certificates/cert.pem',
		'/opt/homebrew/etc/ca-certificates/cert.pem',
		'/usr/local/etc/openssl@3/cert.pem',
		'/opt/homebrew/etc/openssl@3/cert.pem',
	] {
		if os.is_file(candidate) {
			return candidate
		}
	}
	return error('system CA bundle not found; install ca-certificates or set SSL_CERT_FILE')
}

fn non_empty_environment_value(name string) ?string {
	value := os.getenv_opt(name) or { return none }
	if value.trim_space().len == 0 {
		return none
	}
	return value
}

fn secure_endpoint(base_url string) !string {
	for c in base_url {
		if c < 32 || c == 127 {
			return error('model endpoint is invalid')
		}
	}
	base := base_url.trim_space().trim_right('/')
	parsed := urllib.parse(base) or { return error('model endpoint is invalid') }
	if base.contains('@') || base.contains(' ') || parsed.host == '' || parsed.raw_query != ''
		|| parsed.fragment != '' {
		return error('model endpoint is invalid')
	}
	if parsed.scheme != 'https' && !(parsed.scheme == 'http' && is_loopback_host(parsed.host)) {
		return error('model endpoint must use HTTPS or loopback HTTP')
	}
	// Catalog templates such as Cloudflare's YOUR_ACCOUNT_ID must be replaced
	// before save/discovery — never treat placeholders as live endpoints.
	if endpoint_contains_catalog_placeholder(base) {
		return error('model endpoint still contains a catalog placeholder')
	}
	return base
}

fn endpoint_contains_catalog_placeholder(base_url string) bool {
	upper := base_url.to_upper()
	if upper.contains('YOUR_') {
		return true
	}
	// Angle-bracket tokens like <ACCOUNT_ID> are catalog fill-ins, not hosts.
	if base_url.contains('<') && base_url.contains('>') {
		return true
	}
	return false
}

fn is_loopback_host(host string) bool {
	mut name := host.to_lower()
	if name.starts_with('[::1]') {
		return valid_optional_port(name['[::1]'.len..])
	}
	if name.count(':') > 0 {
		parts := name.split(':')
		if parts.len != 2 {
			return false
		}
		name = parts[0]
		return name in ['localhost', '127.0.0.1'] && valid_port(parts[1])
	}
	return name in ['localhost', '127.0.0.1']
}

fn is_loopback_origin(origin string) bool {
	parsed := urllib.parse(origin) or { return false }
	if parsed.scheme != 'http' || parsed.host == '' || parsed.raw_query != '' || parsed.fragment != '' {
		return false
	}
	return origin == 'http://${parsed.host}' && is_loopback_host(parsed.host)
}

fn valid_optional_port(suffix string) bool {
	if suffix == '' {
		return true
	}
	if !suffix.starts_with(':') {
		return false
	}
	return valid_port(suffix[1..])
}

fn valid_port(value string) bool {
	port := strconv.atoi(value) or { return false }
	return port > 0 && port <= 65535
}

fn validate_messages(messages []ChatMessage) ! {
	if messages.len == 0 || messages.len > max_chat_messages {
		return error('messages must contain 1 to ${max_chat_messages} entries')
	}
	mut total_bytes := 0
	for message in messages {
		if message.role !in ['system', 'user', 'assistant'] {
			return error('message role is invalid')
		}
		if message.name != '' || message.tool_call_id != '' || message.provider_tool_call_id != ''
			|| message.tool_calls.len > 0 {
			return error('provider tool metadata is not accepted in completion input')
		}
		if message.content.trim_space().len == 0 {
			return error('message content must not be empty')
		}
		if message.content.contains('\0') {
			return error('message content must not contain NUL bytes')
		}
		total_bytes += message.content.len
		if total_bytes > chat_input_byte_limit() {
			return error('messages exceed the ${chat_input_byte_limit()} byte limit')
		}
	}
	if messages[messages.len - 1].role != 'user' {
		return error('the last message must be from the user')
	}
}

fn complete_with_turn_context(mut turn_ctx vcontext.Context, messages []ChatMessage,
	tools []AgentToolDefinition, on_text_delta ProviderTextDeltaFn, config ModelConfig) ProviderTurnResult {
	output := complete_with_tools(mut turn_ctx, messages, tools, on_text_delta, config) or {
		if err is ProviderHTTPError {
			return ProviderTurnResult{
				error:          err.msg()
				retry_after_ms: err.retry_after_ms
			}
		}
		return ProviderTurnResult{
			error: err.msg()
		}
	}
	return ProviderTurnResult{
		output: output
	}
}

// provider_retry_backoff_poll sleeps up to `delay_ms` and polls turn
// cancellation every `provider_retry_poll_step_ms`. It stops early when the
// remaining request-deadline margin would leave the next attempt no bounded
// read time. Returns false when waiting is pointless: the turn got
// cancelled, the deadline is too close, or the wait was cut short.
fn provider_retry_backoff_poll(mut turn_ctx vcontext.Context, request_deadline ?time.Time,
	delay_ms int) bool {
	deadline := request_deadline or { turn_ctx.deadline() or { time.now().add(60 * time.second) } }
	if time.now().add(i64(delay_ms) * time.millisecond) >= deadline.add(-provider_retry_remaining_floor) {
		return false
	}
	mut waited_ms := 0
	for waited_ms < delay_ms {
		if context_error := turn_context_error(mut turn_ctx) {
			_ = context_error
			return false
		}
		if time.now() >= deadline.add(-provider_retry_remaining_floor) {
			return false
		}
		step_ms := if delay_ms - waited_ms < provider_retry_poll_step_ms {
			delay_ms - waited_ms
		} else {
			provider_retry_poll_step_ms
		}
		time.sleep(step_ms * time.millisecond)
		waited_ms += step_ms
	}
	// A cancellation that lands while the final tick sleeps must not launch
	// the next provider attempt.
	if context_error := turn_context_error(mut turn_ctx) {
		_ = context_error
		return false
	}
	return time.now() < deadline.add(-provider_retry_remaining_floor)
}

// complete_with_turn_context_retry wraps complete_with_turn_context with a
// bounded retry for transient provider failures. A failed attempt is retried
// only when it was classified transient, delivered no text delta, the turn
// context is still healthy, and the request deadline leaves a small margin;
// the backoff is deterministic and cancellation-pollable. The provider
// caller keeps its slot for the whole window, and text the caller already
// received is never replayed, so a partial stream keeps failing closed
// exactly as before.
fn complete_with_turn_context_retry(mut turn_ctx vcontext.Context, messages []ChatMessage,
	tools []AgentToolDefinition, on_text_delta ProviderTextDeltaFn, config ModelConfig) ProviderTurnResult {
	return complete_with_turn_context_retry_attempts(mut turn_ctx, messages, tools, on_text_delta,
		config, complete_with_turn_context)
}

// ProviderTurnAttemptFn is one provider request inside the retry loop,
// injectable so tests can script stream-then-fail sequences without a
// network fixture.
type ProviderTurnAttemptFn = fn (mut vcontext.Context, []ChatMessage, []AgentToolDefinition, ProviderTextDeltaFn, ModelConfig) ProviderTurnResult

// complete_with_turn_context_retry_attempts is the retry loop behind
// complete_with_turn_context_retry with the attempt function injected.
fn complete_with_turn_context_retry_attempts(mut turn_ctx vcontext.Context, messages []ChatMessage,
	tools []AgentToolDefinition, on_text_delta ProviderTextDeltaFn, config ModelConfig,
	attempt ProviderTurnAttemptFn) ProviderTurnResult {
	mut delivery := &ProviderDeltaDelivery{}
	stoppable_delta := fn [mut delivery, on_text_delta] (delta string) ! {
		delivery.delivered = true
		on_text_delta(delta)!
	}
	mut attempts := 0
	for {
		delivery.delivered = false
		mut attempt_ctx := turn_ctx
		mut result := attempt(mut attempt_ctx, messages, tools, stoppable_delta, config)
		result.output.provider_attempts = attempts + 1
		if result.error.len == 0 {
			return result
		}
		if delivery.delivered || attempts >= provider_transient_retry_delays_ms.len
			|| !provider_retryable_failure(result.error) {
			return result
		}
		base_delay := provider_transient_retry_delays_ms[attempts]
		requested_delay := result.retry_after_ms or { 0 }
		delay := if requested_delay > base_delay { requested_delay } else { base_delay }
		if !provider_retry_backoff_poll(mut turn_ctx, config.request_deadline, delay) {
			return result
		}
		attempts++
	}
}

fn complete_with_tools(mut turn_ctx vcontext.Context, messages []ChatMessage,
	tools []AgentToolDefinition, on_text_delta ProviderTextDeltaFn, config ModelConfig) !CompletionOutput {
	route := model_provider_route(config)!
	routed_config := ModelConfig{
		provider:            config.provider
		base_url:            route.base_url
		model:               config.model
		api_key:             config.api_key
		session_id:          config.session_id
		max_output_tokens:   config.max_output_tokens
		require_tool_choice: config.require_tool_choice
		request_deadline:    config.request_deadline
	}
	provider := match route.protocol {
		'openai-compatible' {
			ModelProvider(OpenAICompatibleProvider{})
		}
		'openai-responses' {
			ModelProvider(OpenAIResponsesProvider{})
		}
		'anthropic' {
			ModelProvider(AnthropicProvider{})
		}
		'gemini' {
			ModelProvider(GeminiProvider{})
		}
		'llama-v' {
			ModelProvider(LlamaVProvider{})
		}
		else { return error('unsupported model provider') }
	}
	return provider.complete(mut turn_ctx, routed_config, messages, tools, on_text_delta)
}

fn ignore_provider_text_delta(_ string) ! {}

fn openai_chat_completions_url(config ModelConfig) !string {
	return '${secure_endpoint(config.base_url)!}/chat/completions'
}

fn (provider OpenAICompatibleProvider) complete(mut turn_ctx vcontext.Context, config ModelConfig,
	messages []ChatMessage,
	tools []AgentToolDefinition, on_text_delta ProviderTextDeltaFn) !CompletionOutput {
	url := openai_chat_completions_url(config)!
	request := build_openai_chat_request(config, messages, tools)
	mut stream_state := &OpenAIStreamOutput{}
	callback := fn [mut stream_state, on_text_delta] (data string) ! {
		if data == '[DONE]' {
			return
		}
		chunk := json2.decode[OpenAIStreamChunk](data) or { return error('response_parse') }
		if usage := chunk.usage {
			stream_state.usage = provider_usage_from_openai_chat(usage)
		}
		for choice in chunk.choices {
			if text := choice.delta.content {
				if text != '' {
					stream_state.content_parts << text
					on_text_delta(text)!
				}
			}
			for tool_delta in choice.delta.tool_calls {
				if tool_delta.index < 0 || tool_delta.index > 128 {
					return error('invalid streamed tool index')
				}
				for stream_state.tools.len <= tool_delta.index {
					stream_state.tools << OpenAIStreamToolCall{}
				}
				mut tool := stream_state.tools[tool_delta.index]
				if tool_delta.id != '' { tool.id += tool_delta.id }
				if tool_delta.type != '' { tool.type = tool_delta.type }
				tool.name += tool_delta.function.name
				append_provider_stream_tool_arguments(mut tool.arguments, tool_delta.function.arguments)!
				stream_state.tools[tool_delta.index] = tool
			}
		}
	}
	post_model_sse(mut turn_ctx, url, config, json2.encode[OpenAIRequest](request), .bearer,
		callback)!
	content := stream_state.content_parts.join('')
	mut tool_calls := []ProviderToolCall{}
	for mut tool in stream_state.tools {
		if tool.id == '' && tool.name == '' && tool.arguments.len == 0 {
			continue
		}
		if tool.id == '' || tool.name == '' || tool.arguments.len == 0 {
			return error('incomplete streamed tool call')
		}
		arguments := tool.arguments.str()
		json2.decode[map[string]json2.Any](arguments) or {
			return error('invalid streamed tool arguments')
		}
		tool_calls << ProviderToolCall{
			id:       tool.id
			type:     if tool.type == '' { 'function' } else { tool.type }
			function: ProviderFunctionCall{
				name:      tool.name
				arguments: arguments
			}
		}
	}
	if content.trim_space().len == 0 && tool_calls.len == 0 {
		return error('empty_response')
	}
	return CompletionOutput{
		provider:   config.provider
		model:      config.model
		content:    content
		tool_calls: tool_calls
		usage:      stream_state.usage
	}
}

fn (provider OpenAIResponsesProvider) complete(mut turn_ctx vcontext.Context, config ModelConfig,
	messages []ChatMessage, tools []AgentToolDefinition,
	on_text_delta ProviderTextDeltaFn) !CompletionOutput {
	request := build_openai_responses_request(config, messages, tools)!
	mut stream_state := &OpenAIResponsesStreamOutput{}
	callback := fn [mut stream_state, on_text_delta] (data string) ! {
		if data == '[DONE]' { return }
		event := json2.decode[OpenAIResponsesEvent](data) or {
			return error('response_parse')
		}
		match event.type {
			'response.output_text.delta' {
				if event.delta != '' {
					stream_state.content_parts << event.delta
					on_text_delta(event.delta)!
				}
			}
			'response.completed' {
				stream_state.response = event.response
				stream_state.completed = true
			}
			'response.failed', 'error' {
				stream_state.failure = openai_responses_failure_message(event)
			}
			else {}
		}
	}
	post_model_sse(mut turn_ctx, '${secure_endpoint(config.base_url)!}/responses', config,
		json2.encode[OpenAIResponsesRequest](request), .bearer, callback)!
	if stream_state.failure != '' { return error(stream_state.failure) }
	if !stream_state.completed { return error('provider response ended before completion') }
	mut content := stream_state.content_parts.join('')
	mut tool_calls := []ProviderToolCall{}
	mut provider_context := []string{}
	for item in stream_state.response.output {
		match item.type {
			'reasoning' {
				if item.encrypted_content != '' {
					mut context_item := map[string]json2.Any{
						'type':              json2.Any('reasoning')
						'summary':           json2.Any(item.summary)
						'encrypted_content': json2.Any(item.encrypted_content)
					}
					if item.id != '' { context_item['id'] = json2.Any(item.id) }
					provider_context << json2.encode[map[string]json2.Any](context_item)
				}
			}
			'function_call' {
				if item.call_id.len == 0 || item.call_id.len > 64 || item.name.len == 0
					|| item.arguments.len == 0 {
					return error('provider returned an invalid function call')
				}
				json2.decode[map[string]json2.Any](item.arguments) or {
					return error('invalid streamed tool arguments')
				}
				tool_calls << ProviderToolCall{
					id:               item.call_id
					provider_call_id: item.id
					function:         ProviderFunctionCall{
						name:      item.name
						arguments: item.arguments
					}
				}
			}
			'message' {
				if content.len == 0 {
					for part in item.content {
						if part.type == 'output_text' { content += part.text }
					}
				}
			}
			else {}
		}
	}
	if content.trim_space().len == 0 && tool_calls.len == 0 {
		return error('empty_response')
	}
	return CompletionOutput{
		provider:         config.provider
		model:            if stream_state.response.model.len > 0 {
			stream_state.response.model
		} else {
			config.model
		}
		content:          content
		tool_calls:       tool_calls
		provider_context: provider_context
		usage:            provider_usage_from_openai_responses(stream_state.response.usage)
	}
}

fn openai_responses_model_supports_reasoning(provider string, model string) bool {
	if provider == 'meta' {
		return true
	}
	model_id := model.to_lower()
	return model_id.starts_with('gpt-5') || model_id.starts_with('gpt-6') || model_id.starts_with('o1') || model_id.starts_with('o3')
		|| model_id.starts_with('o4') || model_id.starts_with('codex-')
}

fn openai_responses_include(provider string, model string) []string {
	if openai_responses_model_supports_reasoning(provider, model) {
		return ['reasoning.encrypted_content']
	}
	return []
}

fn openai_responses_reasoning(provider string, model string) ?OpenAIResponsesReasoning {
	if !openai_responses_model_supports_reasoning(provider, model) {
		return none
	}
	return OpenAIResponsesReasoning{
		effort:  'high'
		summary: 'auto'
	}
}

fn openai_responses_failure_message(event OpenAIResponsesEvent) string {
	if event.error.message != '' { return event.error.message }
	if event.response.error.message != '' { return event.response.error.message }
	return 'provider response failed'
}

fn openai_responses_input(messages []ChatMessage) ![]json2.Any {
	mut input := []json2.Any{}
	mut pending_call_ids := map[string]bool{}
	for message in messages {
		if message.role == 'assistant' {
			for context_item in message.provider_context {
				item := json2.decode[json2.Any](context_item) or {
					return error('provider reasoning context is invalid')
				}
				input << item
			}
		}
		if message.role == 'tool' {
			if message.tool_call_id.len == 0 || message.tool_call_id.len > 64 {
				return error('provider tool call ID is invalid for Responses API')
			}
			if !pending_call_ids[message.tool_call_id] {
				return error('provider tool result has no matching preceding function call')
			}
			pending_call_ids.delete(message.tool_call_id)
			input << json2.Any({
				'type':    json2.Any('function_call_output')
				'call_id': json2.Any(message.tool_call_id)
				'output':  json2.Any(message.content)
			})
			continue
		}
		if message.role !in ['system', 'user', 'assistant'] {
			return error('provider message role is unsupported')
		}
		if message.content != '' {
			mut item := map[string]json2.Any{
				'type':    json2.Any('message')
				'role':    json2.Any(message.role)
				'content': json2.Any(message.content)
			}
			if message.role == 'assistant' && message.tool_calls.len > 0 {
				item['phase'] = json2.Any('commentary')
			}
			input << json2.Any(item)
		}
		for call in message.tool_calls {
			if call.id.len == 0 || call.id.len > 64 {
				return error('provider tool call ID is invalid for Responses API')
			}
			if pending_call_ids[call.id] {
				return error('provider function call ID is duplicated in Responses history')
			}
			pending_call_ids[call.id] = true
			mut item := map[string]json2.Any{
				'type':      json2.Any('function_call')
				'call_id':   json2.Any(call.id)
				'name':      json2.Any(call.function.name)
				'arguments': json2.Any(call.function.arguments)
			}
			if call.provider_call_id != '' { item['id'] = json2.Any(call.provider_call_id) }
			input << json2.Any(item)
		}
	}
	return input
}

fn (provider AnthropicProvider) complete(mut turn_ctx vcontext.Context, config ModelConfig,
	messages []ChatMessage,
	tools []AgentToolDefinition, on_text_delta ProviderTextDeltaFn) !CompletionOutput {
	base := secure_endpoint(config.base_url)!
	request := build_anthropic_request(config, messages, tools)
	mut stream_state := &AnthropicStreamOutput{}
	callback := fn [mut stream_state, on_text_delta] (data string) ! {
		event := json2.decode[AnthropicStreamEvent](data) or { return error('response_parse') }
		if event.type == 'message_start' || event.type == 'message_delta' {
			anthropic_stream_apply_usage(mut stream_state, event.type, data)!
		}
		if event.index < 0 || event.index > 128 {
			return error('invalid streamed block index')
		}
		if event.type == 'content_block_start' && event.content_block.type == 'tool_use' {
			for stream_state.tools.len <= event.index {
				stream_state.tools << AnthropicStreamToolCall{}
			}
			mut tool := stream_state.tools[event.index]
			tool.id = event.content_block.id
			tool.name = event.content_block.name
			stream_state.tools[event.index] = tool
		} else if event.type == 'content_block_delta' {
			if event.delta.type == 'text_delta' && event.delta.text != '' {
				stream_state.content_parts << event.delta.text
				on_text_delta(event.delta.text)!
			} else if event.delta.type == 'input_json_delta' {
				for stream_state.tools.len <= event.index {
					stream_state.tools << AnthropicStreamToolCall{}
				}
				mut tool := stream_state.tools[event.index]
				append_provider_stream_tool_arguments(mut tool.arguments, event.delta.partial_json)!
				stream_state.tools[event.index] = tool
			}
		}
	}
	post_model_sse(mut turn_ctx, '${base}/messages', config, json2.encode[AnthropicRequest](request),
		.anthropic, callback)!
	mut content := []string{}
	mut tool_calls := []ProviderToolCall{}
	content << stream_state.content_parts
	for mut tool in stream_state.tools {
		if tool.id == '' && tool.name == '' && tool.arguments.len == 0 { continue }
		if tool.id == '' || tool.name == '' || tool.arguments.len == 0 {
			return error('incomplete streamed tool call')
		}
		arguments := tool.arguments.str()
		json2.decode[map[string]json2.Any](arguments) or {
			return error('invalid streamed tool arguments')
		}
		tool_calls << ProviderToolCall{
			id:               tool.id
			provider_call_id: tool.id
			type:             'function'
			function:         ProviderFunctionCall{
				name:      tool.name
				arguments: arguments
			}
		}
	}
	if content.len == 0 && tool_calls.len == 0 {
		return error('empty_response')
	}
	return CompletionOutput{
		provider:   config.provider
		model:      config.model
		content:    content.join('')
		tool_calls: tool_calls
		usage:      stream_state.usage
	}
}

fn (provider GeminiProvider) complete(mut turn_ctx vcontext.Context, config ModelConfig,
	messages []ChatMessage,
	tools []AgentToolDefinition, on_text_delta ProviderTextDeltaFn) !CompletionOutput {
	base := secure_endpoint(config.base_url)!
	request := build_gemini_request(config, messages, tools)
	model_path := urllib.path_escape(config.model)
	url := '${base}/models/${model_path}:streamGenerateContent?alt=sse'
	mut stream_state := &GeminiStreamOutput{}
	callback := fn [mut stream_state, on_text_delta, messages] (data string) ! {
		decoded := json2.decode[GeminiResponse](data) or { return error('response_parse') }
		parsed := provider_usage_from_gemini(decoded.usage_metadata)
		gemini_stream_apply_usage(mut stream_state, parsed)
		for candidate in decoded.candidates {
			for part in candidate.content.parts {
				if part.text != '' {
					stream_state.content << part.text
					on_text_delta(part.text)!
				}
				if function_call := part.function_call {
					stream_state.tools << ProviderToolCall{
						id:                 if function_call.id != '' {
							function_call.id
						} else {
							'gemini-${messages.len}-${stream_state.tools.len + 1}'
						}
						provider_call_id:   function_call.id
						provider_signature: part.thought_signature
						type:               'function'
						function:           ProviderFunctionCall{
							name:      function_call.name
							arguments: json2.encode[map[string]json2.Any](function_call.args)
						}
					}
				}
			}
		}
	}
	post_model_sse(mut turn_ctx, url, config, json2.encode[GeminiRequest](request), .gemini,
		callback)!
	if stream_state.content.len == 0 && stream_state.tools.len == 0 {
		return error('empty_response')
	}
	return CompletionOutput{
		provider:   config.provider
		model:      config.model
		content:    stream_state.content.join('')
		tool_calls: stream_state.tools
		usage:      stream_state.usage
	}
}

fn gemini_prompt_cache_mode() string {
	if env_val := runtime_env_nonempty(gemini_prompt_cache_env) {
		value := env_val.to_lower()
		return match value {
			'off', '0', 'false', 'no' { 'off' }
			else { 'auto' }
		}
	}
	has_live, live := live_runtime_settings_snapshot()
	if has_live && !live.prompt_caching {
		return 'off'
	}
	return 'auto'
}

fn gemini_prompt_cache_enabled() bool {
	return gemini_prompt_cache_mode() != 'off'
}

fn gemini_cached_content_name() string {
	if !gemini_prompt_cache_enabled() {
		return ''
	}
	raw := os.getenv_opt(gemini_cached_content_env) or { '' }
	name := normalize_gemini_cached_content_name(raw) or { return '' }
	return name
}

fn normalize_gemini_cached_content_name(raw string) !string {
	name := raw.trim_space()
	if name.len == 0 {
		return error('gemini cached content name is empty')
	}
	if name.len > 256 || name.contains('..') || name.contains(' ')
		|| provider_text_has_unsafe_controls(name) {
		return error('gemini cached content name is invalid')
	}
	normalized := if name.starts_with(gemini_cached_content_prefix) {
		name
	} else {
		gemini_cached_content_prefix + name.trim_left('/')
	}
	rest := normalized[gemini_cached_content_prefix.len..]
	if rest.len == 0 || rest.contains('/') || rest.contains('\\') {
		return error('gemini cached content name is invalid')
	}
	return normalized
}

fn normalize_gemini_cached_content_ttl(ttl string) string {
	value := ttl.trim_space()
	if value.len == 0 {
		return gemini_cached_content_ttl_default
	}
	if value.len > 32 || provider_text_has_unsafe_controls(value) {
		return gemini_cached_content_ttl_default
	}
	// Gemini expects a duration like 3600s; reject other shapes fail-closed to default.
	if value.len < 2 || !value.ends_with('s') {
		return gemini_cached_content_ttl_default
	}
	digits := value[..value.len - 1]
	if digits.len == 0 || (digits[0] == `0` && digits.len > 1) {
		return gemini_cached_content_ttl_default
	}
	for c in digits {
		if c < `0` || c > `9` {
			return gemini_cached_content_ttl_default
		}
	}
	if digits == '0' {
		return gemini_cached_content_ttl_default
	}
	return value
}

fn build_gemini_cached_content_create(model string, display_name string, system string,
	contents []GeminiContent, ttl string) GeminiCachedContentCreate {
	model_name := if model.starts_with('models/') {
		model
	} else {
		'models/' + model.trim_left('/')
	}
	label := display_name.trim_space()
	safe_label := if label.len == 0 || label.len > 128 || label.contains('\0')
		|| label.contains('\r') || label.contains('\n') {
		''
	} else {
		label
	}
	return GeminiCachedContentCreate{
		model:              model_name
		display_name:       safe_label
		system_instruction: GeminiContent{
			parts: if system.len > 0 { [GeminiPart{ text: system }] } else { [] }
		}
		contents:           contents
		ttl:                normalize_gemini_cached_content_ttl(ttl)
	}
}

fn gemini_cached_content_resource_url(base_url string, name string) !string {
	normalized := normalize_gemini_cached_content_name(name)!
	id := normalized[gemini_cached_content_prefix.len..]
	return '${base_url}/cachedContents/${urllib.path_escape(id)}'
}

fn parse_gemini_cached_content_resource(body string) !GeminiCachedContentResource {
	if body.len == 0 || body.len > max_gemini_cached_content_response_bytes {
		return error('gemini cached content response is invalid')
	}
	resource := json2.decode[GeminiCachedContentResource](body) or {
		return error('gemini cached content response is invalid')
	}
	name := normalize_gemini_cached_content_name(resource.name) or {
		return error('gemini cached content response name is invalid')
	}
	return GeminiCachedContentResource{
		name:         name
		model:        resource.model.trim_space()
		display_name: resource.display_name.trim_space()
		expire_time:  resource.expire_time.trim_space()
		create_time:  resource.create_time.trim_space()
		update_time:  resource.update_time.trim_space()
	}
}

fn gemini_cached_content_headers(api_key string) !http.Header {
	if api_key.len == 0 {
		return error('gemini api key is required')
	}
	if provider_text_has_unsafe_controls(api_key) {
		return error('gemini api key is invalid')
	}
	mut headers := http.new_header(key: .content_type, value: 'application/json')
	headers.add_custom('Accept', 'application/json')!
	headers.add_custom('x-goog-api-key', api_key)!
	return headers
}

// create_gemini_cached_content POSTs CachedContent to the provider. Callers
// must pass an explicit ModelConfig; the assistant turn path never invokes this.
fn create_gemini_cached_content(config ModelConfig, body GeminiCachedContentCreate) !GeminiCachedContentResource {
	if config.provider != 'gemini' {
		return error('gemini cached content requires the gemini provider')
	}
	if body.model.trim_space().len == 0 {
		return error('gemini cached content model is required')
	}
	base := secure_endpoint(config.base_url)!
	url := '${base}/cachedContents'
	verify := provider_tls_verify_path(url)!
	headers := gemini_cached_content_headers(config.api_key)!
	payload := json2.encode[GeminiCachedContentCreate](body)
	if payload.len > max_chat_input_bytes {
		return error('gemini cached content create body exceeds the size limit')
	}
	response := http.fetch(
		method:               .post
		url:                  url
		header:               headers
		data:                 payload
		read_timeout:         gemini_cached_content_http_timeout
		write_timeout:        10 * time.second
		max_retries:          1
		allow_redirect:       false
		stop_receiving_limit: max_gemini_cached_content_response_bytes + 1
		validate:             true
		verify:               verify
	) or { return error('gemini cached content create failed') }
	if response.status_code < 200 || response.status_code >= 300 {
		return error('gemini cached content create returned HTTP ${response.status_code}')
	}
	if response.body.len > max_gemini_cached_content_response_bytes {
		return error('gemini cached content create response is too large')
	}
	return parse_gemini_cached_content_resource(response.body)!
}

// expire_gemini_cached_content DELETEs a CachedContent resource. Callers must
// pass an explicit ModelConfig; the assistant turn path never invokes this.
fn expire_gemini_cached_content(config ModelConfig, name string) ! {
	if config.provider != 'gemini' {
		return error('gemini cached content requires the gemini provider')
	}
	base := secure_endpoint(config.base_url)!
	url := gemini_cached_content_resource_url(base, name)!
	verify := provider_tls_verify_path(url)!
	headers := gemini_cached_content_headers(config.api_key)!
	response := http.fetch(
		method:               .delete
		url:                  url
		header:               headers
		read_timeout:         gemini_cached_content_http_timeout
		write_timeout:        10 * time.second
		max_retries:          1
		allow_redirect:       false
		stop_receiving_limit: max_gemini_cached_content_response_bytes + 1
		validate:             true
		verify:               verify
	) or { return error('gemini cached content expire failed') }
	if response.status_code < 200 || response.status_code >= 300 {
		return error('gemini cached content expire returned HTTP ${response.status_code}')
	}
}

fn strip_json_schema_additional_properties(raw json2.Any) json2.Any {
	if raw is map[string]json2.Any {
		mut cleaned := map[string]json2.Any{}
		for key, value in raw {
			if key == 'additionalProperties' {
				continue
			}
			cleaned[key] = strip_json_schema_additional_properties(value)
		}
		return json2.Any(cleaned)
	}
	if raw is []json2.Any {
		mut cleaned := []json2.Any{cap: raw.len}
		for item in raw {
			cleaned << strip_json_schema_additional_properties(item)
		}
		return json2.Any(cleaned)
	}
	return raw
}

fn build_gemini_request(config ModelConfig, messages []ChatMessage, tools []AgentToolDefinition) GeminiRequest {
	system, conversation := gemini_messages(messages)
	mut declarations := []GeminiFunctionDeclaration{cap: tools.len}
	mut scratch := new_json2_scratch()
	for tool in tools {
		declarations << GeminiFunctionDeclaration{
			name:        tool.name
			description: tool.description
			parameters:  strip_json_schema_additional_properties(tool_parameters_json_reuse(tool, mut scratch))
		}
	}
	return GeminiRequest{
		system_instruction: GeminiContent{
			parts: if system.len > 0 { [GeminiPart{ text: system }] } else { [] }
		}
		contents:           conversation
		generation_config:  GeminiGenerationConfig{
			max_output_tokens: if config.max_output_tokens > 0 {
				config.max_output_tokens
			} else {
				none
			}
			thinking_config:   gemini_thinking_config(config.reasoning_effort, config.model)
		}
		tools:              if declarations.len > 0 {
			[GeminiToolGroup{
				function_declarations: declarations
			}]
		} else {
			[]
		}
		cached_content:     gemini_cached_content_name()
	}
}

fn openai_prompt_cache_provider(provider string) bool {
	return provider == 'openai' || provider == 'openai-responses'
}

fn openai_prompt_cache_mode() string {
	if env_val := runtime_env_nonempty(openai_prompt_cache_env) {
		value := env_val.to_lower()
		return match value {
			'off', '0', 'false', 'no' { 'off' }
			'24h' { '24h' }
			'in_memory', 'in-memory' { 'in_memory' }
			else { 'auto' }
		}
	}
	has_live, live := live_runtime_settings_snapshot()
	if has_live && !live.prompt_caching {
		return 'off'
	}
	return 'auto'
}

fn openai_prompt_cache_enabled() bool {
	return openai_prompt_cache_mode() != 'off'
}

fn openai_prompt_cache_key() string {
	raw := os.getenv_opt(openai_prompt_cache_key_env) or { openai_prompt_cache_default_key }
	key := raw.trim_space()
	if key.len == 0 || provider_text_has_unsafe_controls(key) {
		return openai_prompt_cache_default_key
	}
	if key.len > openai_prompt_cache_key_max_bytes {
		return key[..openai_prompt_cache_key_max_bytes]
	}
	return key
}

fn provider_text_has_unsafe_controls(value string) bool {
	for c in value {
		if c < 32 || c == 127 {
			return true
		}
	}
	return false
}

fn openai_prompt_cache_fields(provider string) (string, string) {
	if !openai_prompt_cache_provider(provider) || !openai_prompt_cache_enabled() {
		return '', ''
	}
	key := openai_prompt_cache_key()
	retention := match openai_prompt_cache_mode() {
		'24h' { '24h' }
		'in_memory' { 'in_memory' }
		else { '' }
	}
	return key, retention
}

fn build_openai_chat_request(config ModelConfig, messages []ChatMessage, tools []AgentToolDefinition) OpenAIRequest {
	mut openai_tools := []OpenAITool{cap: tools.len}
	mut scratch := new_json2_scratch()
	for tool in tools {
		openai_tools << OpenAITool{
			function: OpenAIFunction{
				name:        tool.name
				description: tool.description
				parameters:  provider_tool_parameters_reuse(tool, mut scratch)
			}
		}
	}
	cache_key, cache_retention := openai_prompt_cache_fields(config.provider)
	return OpenAIRequest{
		model:                  config.model
		max_tokens:             if config.max_output_tokens > 0 {
			config.max_output_tokens
		} else {
			none
		}
		// Ollama's OpenAI-compatible endpoint can leave Qwen3 thinking enabled
		// even with low effort, consuming the response budget without yielding
		// function calls. `none` disables thinking on /v1. Keep this local to
		// tool-bearing Qwen3 requests on loopback Ollama.
		reasoning_effort:       openai_chat_reasoning_effort(config, tools.len > 0)
		messages:               messages
		tools:                  openai_tools
		tool_choice:            if tools.len > 0 {
			if ollama_required_tool_choice(config, true) { 'required' } else { 'auto' }
		} else {
			''
		}
		stream:                 true
		prompt_cache_key:       cache_key
		prompt_cache_retention: cache_retention
	}
}

fn ollama_tool_reasoning_effort(config ModelConfig, has_tools bool) ?string {
	if config.provider != 'ollama' || !has_tools || !config.model.to_lower().starts_with('qwen3') {
		return none
	}
	endpoint := urllib.parse(config.base_url) or { return none }
	if endpoint.scheme != 'http' || !is_loopback_host(endpoint.host) {
		return none
	}
	return 'none'
}

fn ollama_required_tool_choice(config ModelConfig, has_tools bool) bool {
	if !config.require_tool_choice {
		return false
	}
	effort := ollama_tool_reasoning_effort(config, has_tools) or { return false }
	return effort == 'none'
}

fn build_openai_responses_request(config ModelConfig, messages []ChatMessage, tools []AgentToolDefinition) !OpenAIResponsesRequest {
	input := openai_responses_input(messages)!
	mut response_tools := []OpenAIResponsesTool{cap: tools.len}
	mut scratch := new_json2_scratch()
	for tool in tools {
		response_tools << OpenAIResponsesTool{
			name:        tool.name
			description: tool.description
			parameters:  provider_tool_parameters_reuse(tool, mut scratch)
		}
	}
	cache_key, cache_retention := openai_prompt_cache_fields(config.provider)
	return OpenAIResponsesRequest{
		model:                  config.model
		max_output_tokens:      if config.max_output_tokens > 0 {
			config.max_output_tokens
		} else {
			none
		}
		input:                  input
		tools:                  response_tools
		tool_choice:            if tools.len > 0 { 'auto' } else { '' }
		parallel_tool_calls:    tools.len > 1
		stream:                 true
		store:                  false
		include:                openai_responses_include(config.provider, config.model)
		reasoning:              openai_responses_reasoning_for_config(config.provider, config.model,
			config.reasoning_effort)
		prompt_cache_key:       cache_key
		prompt_cache_retention: cache_retention
	}
}

fn anthropic_prompt_cache_mode() string {
	if env_val := runtime_env_nonempty(anthropic_prompt_cache_env) {
		value := env_val.to_lower()
		return match value {
			'off', '0', 'false', 'no' { 'off' }
			'1h' { '1h' }
			else { 'auto' }
		}
	}
	has_live, live := live_runtime_settings_snapshot()
	if has_live && !live.prompt_caching {
		return 'off'
	}
	return 'auto'
}

fn anthropic_prompt_cache_enabled() bool {
	return anthropic_prompt_cache_mode() != 'off'
}

fn anthropic_prompt_cache_control() ?AnthropicCacheControl {
	mode := anthropic_prompt_cache_mode()
	if mode == 'off' {
		return none
	}
	if mode == '1h' {
		return AnthropicCacheControl{
			type: 'ephemeral'
			ttl:  '1h'
		}
	}
	return AnthropicCacheControl{
		type: 'ephemeral'
	}
}

fn anthropic_system_blocks(system string, cache ?AnthropicCacheControl) []AnthropicContentBlock {
	if system == '' {
		return []
	}
	return [
		AnthropicContentBlock{
			type:          'text'
			text:          system
			cache_control: cache
		},
	]
}

fn build_anthropic_request(config ModelConfig, messages []ChatMessage, tools []AgentToolDefinition) AnthropicRequest {
	system_text, conversation := anthropic_messages(messages)
	cache := anthropic_prompt_cache_control()
	mut anthropic_tools := []AnthropicTool{cap: tools.len}
	mut scratch := new_json2_scratch()
	for index, tool in tools {
		// Breakpoint on the last tool caches the full tools array (including the
		// skills catalog description) across rounds when the prefix is stable.
		mut tool_cache := ?AnthropicCacheControl(none)
		if cache != none && index == tools.len - 1 {
			tool_cache = cache
		}
		anthropic_tools << AnthropicTool{
			name:          tool.name
			description:   tool.description
			input_schema:  provider_tool_parameters_reuse(tool, mut scratch)
			cache_control: tool_cache
		}
	}
	max_tokens := if config.max_output_tokens > 0 {
		config.max_output_tokens
	} else {
		// Anthropic requires a positive max_tokens; zero means Veasel's default.
		max_model_output_tokens
	}
	output_cfg, thinking_cfg := anthropic_effort_config(config.reasoning_effort, config.model)
	return AnthropicRequest{
		model:         config.model
		max_tokens:    max_tokens
		system:        anthropic_system_blocks(system_text, cache)
		messages:      conversation
		tools:         anthropic_tools
		stream:        true
		cache_control: cache
		output_config: output_cfg
		thinking:      thinking_cfg
	}
}

fn anthropic_messages(messages []ChatMessage) (string, []AnthropicRequestMessage) {
	mut system := []string{cap: messages.len}
	mut conversation := []AnthropicRequestMessage{cap: messages.len}
	mut pending_tool_results := []AnthropicContentBlock{cap: messages.len}
	for message in messages {
		if message.role == 'system' {
			system << message.content
			continue
		}
		if message.role == 'tool' {
			pending_tool_results << AnthropicContentBlock{
				type:        'tool_result'
				tool_use_id: message.tool_call_id
				content:     message.content
			}
			continue
		}
		if pending_tool_results.len > 0 {
			conversation << AnthropicRequestMessage{
				role:    'user'
				content: pending_tool_results
			}
			pending_tool_results = []AnthropicContentBlock{cap: messages.len}
		}
		mut blocks := []AnthropicContentBlock{cap: 1 + message.tool_calls.len}
		if message.content != '' {
			blocks << AnthropicContentBlock{
				type: 'text'
				text: message.content
			}
		}
		mut arg_scratch := json2.DecodeBuffer{}
		for call in message.tool_calls {
			tool_arguments := json2.decode_reuse[map[string]json2.Any](call.function.arguments, mut
				arg_scratch) or { map[string]json2.Any{} }
			blocks << AnthropicContentBlock{
				type:  'tool_use'
				id:    call.id
				name:  call.function.name
				input: tool_arguments
			}
		}
		conversation << AnthropicRequestMessage{
			role:    message.role
			content: blocks
		}
	}
	if pending_tool_results.len > 0 {
		conversation << AnthropicRequestMessage{
			role:    'user'
			content: pending_tool_results
		}
	}
	return system.join('\n\n'), conversation
}

fn strict_tool_parameters(parameters ToolParameters) StrictToolParameters {
	return StrictToolParameters{
		properties:            parameters.properties
		required:              parameters.required
		additional_properties: false
	}
}

// Json2Scratch reuses encode destination capacity and decode token storage across
// consecutive tool-schema conversions on one request-building path.
struct Json2Scratch {
mut:
	enc []u8
	dec json2.DecodeBuffer
}

fn new_json2_scratch() Json2Scratch {
	return Json2Scratch{
		enc: []u8{cap: 2048}
	}
}

fn (mut scratch Json2Scratch) decode_any(text string) json2.Any {
	return json2.decode_reuse[json2.Any](text, mut scratch.dec) or { json2.Any{} }
}

fn (mut scratch Json2Scratch) encode_any[T](val T) json2.Any {
	scratch.enc.clear()
	json2.encode_append(val, mut scratch.enc)
	return scratch.decode_any(scratch.enc.bytestr())
}

fn tool_parameters_json(tool AgentToolDefinition) json2.Any {
	mut scratch := new_json2_scratch()
	return tool_parameters_json_reuse(tool, mut scratch)
}

fn tool_parameters_json_reuse(tool AgentToolDefinition, mut scratch Json2Scratch) json2.Any {
	if tool.raw_parameters != '' {
		return scratch.decode_any(tool.raw_parameters)
	}
	return scratch.encode_any(tool.parameters)
}

fn provider_tool_parameters(tool AgentToolDefinition) json2.Any {
	mut scratch := new_json2_scratch()
	return provider_tool_parameters_reuse(tool, mut scratch)
}

fn provider_tool_parameters_reuse(tool AgentToolDefinition, mut scratch Json2Scratch) json2.Any {
	if tool.raw_parameters != '' {
		return scratch.decode_any(tool.raw_parameters)
	}
	return scratch.encode_any(strict_tool_parameters(tool.parameters))
}

fn gemini_messages(messages []ChatMessage) (string, []GeminiContent) {
	mut system := []string{cap: messages.len}
	mut conversation := []GeminiContent{cap: messages.len}
	mut pending_tool_results := []GeminiPart{cap: messages.len}
	mut decode_scratch := json2.DecodeBuffer{}
	for message in messages {
		if message.role == 'system' {
			system << message.content
		} else if message.role == 'tool' {
			response := json2.decode_reuse[map[string]json2.Any](message.content, mut decode_scratch) or {
				{
					'content': json2.Any(message.content)
				}
			}
			pending_tool_results << GeminiPart{
				function_response: GeminiFunctionResponse{
					id:       message.provider_tool_call_id
					name:     message.name
					response: response
				}
			}
		} else {
			if pending_tool_results.len > 0 {
				conversation << GeminiContent{
					role:  'user'
					parts: pending_tool_results
				}
				pending_tool_results = []GeminiPart{cap: messages.len}
			}
			mut parts := []GeminiPart{cap: 1 + message.tool_calls.len}
			if message.content != '' {
				parts << GeminiPart{
					text: message.content
				}
			}
			for call in message.tool_calls {
				tool_arguments := json2.decode_reuse[map[string]json2.Any](call.function.arguments, mut
					decode_scratch) or { map[string]json2.Any{} }
				parts << GeminiPart{
					function_call:     GeminiFunctionCall{
						id:   call.provider_call_id
						name: call.function.name
						args: tool_arguments
					}
					thought_signature: call.provider_signature
				}
			}
			if parts.len == 0 {
				continue
			}
			conversation << GeminiContent{
				role:  if message.role == 'assistant' { 'model' } else { 'user' }
				parts: parts
			}
		}
	}
	if pending_tool_results.len > 0 {
		conversation << GeminiContent{
			role:  'user'
			parts: pending_tool_results
		}
	}
	return if system.len > 0 {
		system.join('\n\n')
	} else {
		'You are Veasel Code, an AI coding assistant.'
	}, conversation
}

enum ModelAuth {
	bearer
	anthropic
	gemini
}

fn opencode_go_session_header(config ModelConfig) string {
	if config.provider == 'opencode-go' && config.session_id.len > 0 {
		return config.session_id
	}
	return ''
}

fn post_model_sse(mut turn_ctx vcontext.Context, url string, config ModelConfig, payload string,
	auth ModelAuth, on_data ProviderSSEDataFn) !http.Response {
	if context_error := turn_context_error(mut turn_ctx) {
		return error(context_error)
	}
	deadline := config.request_deadline or {
		turn_ctx.deadline() or { time.now().add(60 * time.second) }
	}
	remaining := deadline - time.now()
	if remaining <= 0 {
		return error('deadline_exceeded')
	}
	read_timeout := provider_stream_read_timeout(config.provider, remaining)
	write_timeout := if remaining < 10 * time.second { remaining } else { 10 * time.second }
	mut headers := http.new_header(key: .content_type, value: 'application/json')
	headers.add_custom('Accept', 'text/event-stream')!
	if config.provider == 'opencode-go' {
		session_id := opencode_go_session_header(config)
		if session_id.len > 0 {
			headers.add_custom('x-opencode-session', session_id)!
		}
		headers.add_custom('User-Agent', 'Veasel Code/${product_version}')!
	}
	if config.provider == 'opencode-go' {
		if config.api_key.len > 0 {
			headers.add_custom('Authorization', 'Bearer ${config.api_key}')!
		}
		if auth == .anthropic {
			headers.add_custom('anthropic-version', '2023-06-01')!
		}
	} else {
		match auth {
			.bearer {
				if config.api_key.len > 0 {
					headers.add_custom('Authorization', 'Bearer ${config.api_key}')!
				}
			}
			.anthropic {
				headers.add_custom('x-api-key', config.api_key)!
				headers.add_custom('anthropic-version', '2023-06-01')!
			}
			.gemini {
				headers.add_custom('x-goog-api-key', config.api_key)!
			}
		}
	}
	mut stream_state := &ProviderSSERequestState{
		decoder: ProviderSSEDecoder{
			on_data: on_data
		}
	}
	response := http.fetch(
		method:               .post
		url:                  url
		header:               headers
		data:                 payload
		read_timeout:         read_timeout
		write_timeout:        write_timeout
		allow_redirect:       false
		max_retries:          1
		stop_receiving_limit: max_provider_stream_bytes + 1
		validate:             true
		verify:               provider_tls_verify_path(url)!
		on_progress:          fn [mut turn_ctx] (_ &http.Request, _ []u8, _ u64) ! {
			if context_error := turn_context_error(mut turn_ctx) {
				return error(context_error)
			}
		}
		on_progress_body:     fn [mut stream_state, mut turn_ctx] (_ &http.Request, chunk []u8, _ u64, _ u64, status_code int) ! {
			provider_sse_handle_progress(mut stream_state, mut turn_ctx, chunk, status_code)!
		}
	) or { return error(err.msg()) }
	if context_error := turn_context_error(mut turn_ctx) {
		return error(context_error)
	}
	stream_state.decoder.finish()!
	if response.status_code < 200 || response.status_code >= 300 {
		header := response.header.get(.retry_after) or { '' }
		return ProviderHTTPError{
			message:        provider_http_error_diagnostic(config.provider, response.status_code, '', response.body)
			retry_after_ms: provider_retry_after_ms(header, time.utc())
		}
	}
	return response
}

// provider_sse_handle_progress checks turn cancellation on every body progress
// callback, including non-2xx and pre-header status_code 0 chunks. True socket
// abort before any progress callback remains a pinned net.http hard limit
// (no external cancel handle / no TTFB observer); see
// docs/compatibility/http-cancel-limits.md.
fn provider_sse_handle_progress(mut stream_state ProviderSSERequestState, mut turn_ctx vcontext.Context,
	chunk []u8, status_code int) ! {
	stream_state.bytes += chunk.len
	if stream_state.bytes > max_provider_stream_bytes {
		return error('provider stream size limit exceeded')
	}
	if context_error := turn_context_error(mut turn_ctx) {
		return error(context_error)
	}
	if status_code < 200 || status_code >= 300 {
		return
	}
	stream_state.decoder.feed(chunk)!
}
