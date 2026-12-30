module main

import context as vcontext
import math
import os
import strings
import time

const llama_v_provider_id = 'llama-v'
const llama_v_bin_env = 'VEASEL_LLAMA_V_BIN'
const llama_v_models_dir_env = 'VEASEL_LLAMA_V_MODELS_DIR'
const llama_v_gpu_env = 'VEASEL_LLAMA_V_GPU'
const llama_v_default_timeout = 120 * time.second
const llama_v_output_limit = max_provider_response_bytes
const llama_v_max_error_bytes = 512

pub struct LlamaVModelInfo {
pub:
	name       string
	path       string
	size_bytes u64
}

pub struct LlamaVRunOptions {
pub:
	max_tokens   int
	auto_tokens  bool
	temperature  ?f64
	seed         ?int
	json_schema  string
	grammar      string
	thinking     bool
	until_answer bool
	use_gpu      bool
}

fn is_llama_v_provider(provider string) bool {
	return provider.trim_space() == llama_v_provider_id
}

fn llama_v_has_unsafe_controls(value string) bool {
	for ch in value {
		if ch < 32 || ch == 127 {
			return true
		}
	}
	return false
}

fn llama_v_has_nul_byte(value string) bool {
	for ch in value {
		if ch == 0 {
			return true
		}
	}
	return false
}

fn llama_v_has_path_traversal(path string) bool {
	normalized := path.replace('\\', '/')
	for segment in normalized.split('/') {
		if segment == '..' {
			return true
		}
	}
	return false
}

fn llama_v_expand_home_dir(path string) string {
	if path == '~' {
		return os.home_dir()
	}
	if path.starts_with('~/') || path.starts_with('~\\') {
		return os.join_path(os.home_dir(), path[2..])
	}
	return path
}

// validate_llama_v_gguf_path enforces strict safety checks on GGUF model paths:
// rejects empty strings, NUL bytes, control characters, '..' traversal segments,
// and non-.gguf extensions.
pub fn validate_llama_v_gguf_path(raw_path string) !string {
	path := raw_path.trim_space()
	if path.len == 0 {
		return error('GGUF model path must not be empty')
	}
	if llama_v_has_unsafe_controls(path) {
		return error('GGUF model path must not contain NUL or control characters')
	}
	if llama_v_has_path_traversal(path) {
		return error('GGUF model path must not contain path traversal segments (..)')
	}
	if !path.to_lower().ends_with('.gguf') || os.base(path).len <= '.gguf'.len {
		return error('GGUF model path must end with a .gguf filename')
	}
	return path
}

// validate_llama_v_model_ref validates a configured model selector for llama-v
// ('default', a bare model name without non-.gguf extensions, or a safe .gguf path).
fn validate_llama_v_model_ref(raw_ref string) !string {
	ref := raw_ref.trim_space()
	if ref.len == 0 || ref == 'default' {
		return 'default'
	}
	if llama_v_has_unsafe_controls(ref) {
		return error('llama-v model selector must not contain NUL or control characters')
	}
	if llama_v_has_path_traversal(ref) {
		return error('llama-v model selector must not contain path traversal segments (..)')
	}
	if ref.contains('/') || ref.contains('\\') || ref.starts_with('~') || ref.starts_with('.') {
		return validate_llama_v_gguf_path(ref)
	}
	if ref.contains('.') && !ref.to_lower().ends_with('.gguf') {
		return error('llama-v model file must have a .gguf extension')
	}
	return ref
}

fn validate_llama_v_binary_path(raw_path string) !string {
	path := raw_path.trim_space()
	if path.len == 0 {
		return error('llama-v binary path must not be empty')
	}
	if llama_v_has_unsafe_controls(path) {
		return error('llama-v binary path must not contain NUL or control characters')
	}
	if llama_v_has_path_traversal(path) {
		return error('llama-v binary path must not contain path traversal segments (..)')
	}
	if !os.is_file(path) {
		return error('llama-v binary does not exist: ${path}')
	}
	$if !windows {
		if !os.is_executable(path) {
			return error('llama-v binary is not executable: ${path}')
		}
	}
	return path
}

// resolve_llama_v_binary checks VEASEL_LLAMA_V_BIN (validated) first, then PATH
// lookup for 'llama-v'. Returns '' if unavailable or invalid.
pub fn resolve_llama_v_binary() string {
	if env_bin := os.getenv_opt(llama_v_bin_env) {
		trimmed := env_bin.trim_space()
		if trimmed.len > 0 {
			return validate_llama_v_binary_path(trimmed) or { '' }
		}
	}
	return os.find_abs_path_of_executable('llama-v') or { '' }
}

fn llama_v_model_search_dirs(extra_dirs []string) []string {
	mut candidates := []string{}
	if env_dir := os.getenv_opt(llama_v_models_dir_env) {
		trimmed := env_dir.trim_space()
		if trimmed.len > 0 {
			candidates << trimmed
		}
	}
	home := os.home_dir()
	if home.len > 0 {
		candidates << os.join_path(home, '.local', 'share', 'veasel', 'models')
		candidates << os.join_path(home, '.cache', 'llama.v', 'models')
	}
	for dir in extra_dirs {
		trimmed := dir.trim_space()
		if trimmed.len > 0 {
			candidates << trimmed
		}
	}
	mut dirs := []string{}
	mut seen := map[string]bool{}
	for raw in candidates {
		expanded := llama_v_expand_home_dir(raw)
		if llama_v_has_unsafe_controls(expanded) || llama_v_has_path_traversal(expanded) {
			continue
		}
		if expanded !in seen {
			seen[expanded] = true
			dirs << expanded
		}
	}
	return dirs
}

// discover_llama_v_models scans VEASEL_LLAMA_V_MODELS_DIR (if set),
// ~/.local/share/veasel/models, ~/.cache/llama.v/models, and extra_dirs for
// .gguf files, sorted deterministically by filename.
pub fn discover_llama_v_models(extra_dirs []string) []LlamaVModelInfo {
	mut models := []LlamaVModelInfo{}
	mut seen_paths := map[string]bool{}
	for dir in llama_v_model_search_dirs(extra_dirs) {
		if !os.is_dir(dir) {
			continue
		}
		entries := os.ls(dir) or { continue }
		for entry in entries {
			if llama_v_has_unsafe_controls(entry) || llama_v_has_path_traversal(entry) {
				continue
			}
			if !entry.to_lower().ends_with('.gguf') || entry.len <= '.gguf'.len {
				continue
			}
			full := os.join_path(dir, entry)
			if !os.is_file(full) || full in seen_paths {
				continue
			}
			seen_paths[full] = true
			models << LlamaVModelInfo{
				name:       entry
				path:       full
				size_bytes: os.file_size(full)
			}
		}
	}
	models.sort_with_compare(fn (a &LlamaVModelInfo, b &LlamaVModelInfo) int {
		if a.name < b.name {
			return -1
		}
		if a.name > b.name {
			return 1
		}
		if a.path < b.path {
			return -1
		}
		if a.path > b.path {
			return 1
		}
		return 0
	})
	return models
}

// resolve_llama_v_model_path resolves either an explicit validated .gguf path
// or a discovered model name (or the first discovered model when 'default' is
// requested), returning an actionable error if none is found.
pub fn resolve_llama_v_model_path(requested_model string, models []LlamaVModelInfo) !string {
	if llama_v_has_unsafe_controls(requested_model) {
		return error('GGUF model selector must not contain NUL or control characters')
	}
	if llama_v_has_path_traversal(requested_model) {
		return error('GGUF model selector must not contain path traversal segments (..)')
	}
	trimmed := requested_model.trim_space()
	if trimmed.len == 0 || trimmed == 'default' {
		if models.len == 0 {
			return error('no local .gguf models found; place a .gguf file in ~/.local/share/veasel/models or ~/.cache/llama.v/models, or set VEASEL_LLAMA_V_MODELS_DIR')
		}
		return validate_llama_v_gguf_path(models[0].path)
	}
	is_explicit_path := trimmed.contains('/') || trimmed.contains('\\') || trimmed.starts_with('~')
		|| trimmed.starts_with('.')
	if is_explicit_path {
		expanded := llama_v_expand_home_dir(trimmed)
		validated := validate_llama_v_gguf_path(expanded)!
		if !os.is_file(validated) {
			return error('GGUF model file not found: ${validated}')
		}
		return validated
	}
	if trimmed.contains('.') && !trimmed.to_lower().ends_with('.gguf') {
		return error('GGUF model "${trimmed}" must have a .gguf extension')
	}
	for model in models {
		if model.name == trimmed {
			return validate_llama_v_gguf_path(model.path)
		}
	}
	if !trimmed.to_lower().ends_with('.gguf') {
		with_ext := '${trimmed}.gguf'
		for model in models {
			if model.name == with_ext {
				return validate_llama_v_gguf_path(model.path)
			}
		}
	}
	return error('GGUF model "${trimmed}" not found (${models.len} local model(s) discovered); place a .gguf file in ~/.local/share/veasel/models or pass a valid .gguf path')
}

// detect_llama_v_cli_status reports llama-v binary and local GGUF readiness:
// not_installed, installed (without .gguf models), or ready (with model count
// and zero-cost local inference note).
pub fn detect_llama_v_cli_status() ProviderCliStatus {
	bin := resolve_llama_v_binary()
	models := discover_llama_v_models([])
	if bin.len == 0 {
		return ProviderCliStatus{
			id:                 llama_v_provider_id
			name:               'llama.v (Local GGUF)'
			exec:               'llama-v'
			binary_names:       ['llama-v']
			version_args:       ['--version']
			protocol:           llama_v_provider_id
			installed:          false
			auth_probe_present: models.len > 0
			auth_state:         if models.len > 0 { 'probe-present' } else { 'probe-missing' }
			permission_modes:   ['ask', 'accept-edits', 'plan', 'bypass']
			status:             'not_installed'
			usage_reporting:    'zero-cost-local'
			launchable:         false
			launch_reason:      'llama-v binary not found; install vlang-science/llama.v or set VEASEL_LLAMA_V_BIN'
			default_models:     llama_v_model_catalog_entries()
			supported_efforts:  supported_efforts_for_provider(llama_v_provider_id, '')
		}
	}
	mut version := ''
	if result := run_provider_cli_status_command(bin, ['--version']) {
		if result.code == 0 {
			lines := result.stdout.split_into_lines()
			if lines.len > 0 {
				version = lines[0].trim_space()
			}
		}
	}
	if models.len == 0 {
		return ProviderCliStatus{
			id:                 llama_v_provider_id
			name:               'llama.v (Local GGUF)'
			exec:               'llama-v'
			binary_names:       ['llama-v']
			version_args:       ['--version']
			protocol:           llama_v_provider_id
			installed:          true
			version:            version
			auth_probe_present: false
			auth_state:         'probe-missing'
			permission_modes:   ['ask', 'accept-edits', 'plan', 'bypass']
			status:             'installed'
			usage_reporting:    'zero-cost-local'
			launchable:         false
			launch_reason:      'llama-v is installed, but no .gguf models were found; place a .gguf model in ~/.local/share/veasel/models or ~/.cache/llama.v/models, or set VEASEL_LLAMA_V_MODELS_DIR (zero API cost)'
			default_models:     llama_v_model_catalog_entries()
			supported_efforts:  supported_efforts_for_provider(llama_v_provider_id, '')
		}
	}
	return ProviderCliStatus{
		id:                 llama_v_provider_id
		name:               'llama.v (Local GGUF)'
		exec:               'llama-v'
		binary_names:       ['llama-v']
		version_args:       ['--version']
		protocol:           llama_v_provider_id
		installed:          true
		version:            version
		auth_probe_present: true
		auth_state:         'verified'
		auth_method:        'local-gguf'
		account_mode:       '${models.len} gguf model(s), \$0 local'
		permission_modes:   ['ask', 'accept-edits', 'plan', 'bypass']
		status:             'ready'
		usage_reporting:    'zero-cost-local'
		launchable:         true
		launch_reason:      ''
		default_models:     llama_v_model_catalog_entries()
		supported_efforts:  supported_efforts_for_provider(llama_v_provider_id, '')
	}
}

fn llama_v_model_catalog_entries() []ModelCatalogEntry {
	efforts := supported_efforts_for_provider(llama_v_provider_id, '')
	models := discover_llama_v_models([])
	if models.len == 0 {
		return [
			ModelCatalogEntry{
				id:                'default'
				name:              'llama.v default (add .gguf models to ~/.local/share/veasel/models)'
				supported_efforts: efforts
			},
		]
	}
	mut entries := []ModelCatalogEntry{cap: models.len + 1}
	entries << ModelCatalogEntry{
		id:                'default'
		name:              'default (${models[0].name}, \$0 local)'
		input_per_mtok:    0.0
		output_per_mtok:   0.0
		cost_unit:         'USD/MTok'
		supported_efforts: efforts
	}
	for model in models {
		entries << ModelCatalogEntry{
			id:                model.name
			name:              '${model.name} (\$0 local GGUF)'
			input_per_mtok:    0.0
			output_per_mtok:   0.0
			cost_unit:         'USD/MTok'
			supported_efforts: efforts
		}
	}
	return entries
}

// format_llama_v_chat_prompt formats chat turns using ChatML framing so
// instruction-tuned GGUF models receive explicit role boundaries.
pub fn format_llama_v_chat_prompt(messages []ChatMessage) string {
	mut sb := strings.new_builder(256)
	for msg in messages {
		raw_role := msg.role.trim_space().to_lower()
		role := if raw_role.len > 0 { raw_role } else { 'user' }
		sb.write_string('<|im_start|>')
		sb.write_string(role)
		sb.write_u8(`\n`)
		sb.write_string(msg.content)
		sb.write_string('<|im_end|>\n')
	}
	sb.write_string('<|im_start|>assistant\n')
	return sb.str()
}

fn llama_v_gpu_enabled(opts LlamaVRunOptions) bool {
	if opts.use_gpu {
		return true
	}
	return (os.getenv_opt(llama_v_gpu_env) or { '' }).trim_space() == '1'
}

// build_llama_v_args builds a validated argument array for os.new_process
// without shell interpolation.
pub fn build_llama_v_args(model_path string, prompt string, opts LlamaVRunOptions) ![]string {
	validated_model := validate_llama_v_gguf_path(model_path)!
	if llama_v_has_nul_byte(prompt) {
		return error('prompt must not contain NUL bytes')
	}
	if opts.max_tokens < 0 {
		return error('max_tokens must be non-negative')
	}
	n_value := if opts.auto_tokens || opts.max_tokens == 0 {
		'auto'
	} else {
		opts.max_tokens.str()
	}
	mut args := ['-m', validated_model, '-p', prompt, '-n', n_value]
	if temp := opts.temperature {
		if math.is_nan(temp) || math.is_inf(temp, 0) || temp < 0.0 {
			return error('temperature must be a finite non-negative number')
		}
		args << '--temp'
		args << '${temp}'
	}
	if seed := opts.seed {
		args << '--seed'
		args << '${seed}'
	}
	if opts.json_schema.trim_space().len > 0 {
		if llama_v_has_nul_byte(opts.json_schema) {
			return error('json_schema must not contain NUL bytes')
		}
		args << '--json-schema'
		args << opts.json_schema
	}
	if opts.grammar.trim_space().len > 0 {
		if llama_v_has_nul_byte(opts.grammar) {
			return error('grammar must not contain NUL bytes')
		}
		args << '--grammar'
		args << opts.grammar
	}
	if opts.thinking {
		args << '--thinking'
	}
	if opts.until_answer {
		args << '--until-answer'
	}
	if llama_v_gpu_enabled(opts) {
		args << '--gpu'
	}
	return args
}

// build_llama_v_fim_args builds fill-in-the-middle completion arguments for
// FIM-capable GGUF models (e.g. Qwen2.5-Coder).
pub fn build_llama_v_fim_args(model_path string, prefix string, suffix string, max_tokens int) ![]string {
	validated_model := validate_llama_v_gguf_path(model_path)!
	if llama_v_has_nul_byte(prefix) || llama_v_has_nul_byte(suffix) {
		return error('FIM prefix and suffix must not contain NUL bytes')
	}
	if max_tokens < 0 {
		return error('max_tokens must be non-negative')
	}
	prompt := '<|fim_prefix|>${prefix}<|fim_suffix|>${suffix}<|fim_middle|>'
	n_value := if max_tokens > 0 { max_tokens.str() } else { 'auto' }
	mut args := ['-m', validated_model, '-p', prompt, '-n', n_value, '--samplers',
		'top-k;infill;temperature', '--top-k', '8']
	if (os.getenv_opt(llama_v_gpu_env) or { '' }).trim_space() == '1' {
		args << '--gpu'
	}
	return args
}

fn sanitize_llama_v_output(raw string) string {
	mut trimmed := raw.trim_space()
	if trimmed.ends_with('<|im_end|>') {
		trimmed = trimmed[..trimmed.len - '<|im_end|>'.len].trim_space()
	}
	return trimmed
}

fn sanitize_llama_v_error_detail(raw string) string {
	trimmed := raw.trim_space()
	if trimmed.len <= llama_v_max_error_bytes {
		return trimmed
	}
	return trimmed[..llama_v_max_error_bytes]
}

// complete_with_llama_v executes llama-v out-of-process with an explicit
// argument array, enforces context cancellation and deadline, caps output size,
// and returns CompletionOutput with $0 local usage metadata.
pub fn complete_with_llama_v(mut turn_ctx vcontext.Context, config ModelConfig, input CompletionInput, deadline time.Time) !CompletionOutput {
	if context_error := turn_context_error(mut turn_ctx) {
		return error(context_error)
	}
	if time.now() >= deadline {
		return error('deadline_exceeded')
	}
	binary := resolve_llama_v_binary()
	if binary.len == 0 {
		return error('llama-v binary not found; install vlang-science/llama.v or set VEASEL_LLAMA_V_BIN')
	}
	if input.messages.len == 0 {
		return error('at least one chat message is required')
	}
	models := discover_llama_v_models([])
	model_path := resolve_llama_v_model_path(config.model, models)!
	prompt := format_llama_v_chat_prompt(input.messages)
	if prompt.len > chat_input_byte_limit() {
		return error('messages exceed the ${chat_input_byte_limit()} byte limit')
	}
	opts := LlamaVRunOptions{
		max_tokens:  if config.max_output_tokens > 0 { config.max_output_tokens } else { 0 }
		auto_tokens: config.max_output_tokens <= 0
	}
	args := build_llama_v_args(model_path, prompt, opts)!

	mut process := os.new_process(binary)
	process.set_args(args)
	process.set_redirect_stdio()
	process.use_pgroup = true
	process.run()
	if process.status != .running {
		process.close()
		return error('unable to start llama-v process')
	}
	mut closed := false
	defer {
		if !closed {
			cli_terminate_process(mut process)
		}
	}
	if process.stdio_fd.len > 0 {
		os.fd_close(process.stdio_fd[0])
	}

	mut stdout_buf := strings.new_builder(1024)
	mut stderr_buf := strings.new_builder(256)
	for process.is_alive() {
		if process.is_pending(.stdout) {
			chunk := process.stdout_read()
			if stdout_buf.len + stderr_buf.len + chunk.len > llama_v_output_limit {
				return error('llama-v output limit exceeded')
			}
			stdout_buf.write_string(chunk)
		}
		if process.is_pending(.stderr) {
			chunk := process.stderr_read()
			if stdout_buf.len + stderr_buf.len + chunk.len > llama_v_output_limit {
				return error('llama-v output limit exceeded')
			}
			stderr_buf.write_string(chunk)
		}
		if context_error := turn_context_error(mut turn_ctx) {
			return error(context_error)
		}
		if time.now() >= deadline {
			return error('deadline_exceeded')
		}
		time.sleep(10 * time.millisecond)
	}
	for process.is_pending(.stdout) {
		chunk := process.stdout_read()
		if stdout_buf.len + stderr_buf.len + chunk.len > llama_v_output_limit {
			return error('llama-v output limit exceeded')
		}
		stdout_buf.write_string(chunk)
	}
	for process.is_pending(.stderr) {
		chunk := process.stderr_read()
		if stdout_buf.len + stderr_buf.len + chunk.len > llama_v_output_limit {
			return error('llama-v output limit exceeded')
		}
		stderr_buf.write_string(chunk)
	}
	process.wait()
	code := process.code
	process.close()
	closed = true

	if context_error := turn_context_error(mut turn_ctx) {
		return error(context_error)
	}
	stdout_text := stdout_buf.str()
	stderr_text := stderr_buf.str()
	if code != 0 {
		detail := sanitize_llama_v_error_detail(if stderr_text.trim_space().len > 0 {
			stderr_text
		} else {
			stdout_text
		})
		if detail.len > 0 {
			return error('llama-v exited with code ${code}: ${detail}')
		}
		return error('llama-v exited with code ${code}')
	}
	return CompletionOutput{
		provider: llama_v_provider_id
		model:    os.base(model_path)
		content:  sanitize_llama_v_output(stdout_text)
		usage:    ProviderUsage{
			reported_cost_usd: f64(0.0)
			reported:          false
		}
	}
}

struct LlamaVProvider {}

fn (provider LlamaVProvider) complete(mut turn_ctx vcontext.Context, config ModelConfig,
	messages []ChatMessage, _tools []AgentToolDefinition, on_text_delta ProviderTextDeltaFn) !CompletionOutput {
	deadline := config.request_deadline or {
		turn_ctx.deadline() or { time.now().add(llama_v_default_timeout) }
	}
	output := complete_with_llama_v(mut turn_ctx, config, CompletionInput{
		messages: messages
	}, deadline)!
	if output.content.len > 0 {
		on_text_delta(output.content)!
	}
	return output
}
