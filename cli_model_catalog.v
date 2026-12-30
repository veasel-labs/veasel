module main

import os
import sync
import time

// Curated and live-discovered model catalogs for every wired CLI harness.
// Live discovery is TTL-cached and skipped in unit tests unless explicitly
// opted in so test runs remain deterministic and fast.

const cli_model_catalog_cache_ttl_seconds = i64(60)

const muse_default_models = [
	'muse-wonder-1.0',
	'muse-wonder-full-1.0',
	'muse-ember-1.1',
	'muse-ember-1.0',
	'muse-spark-1.3',
	'muse-spark-1.2',
]

struct CuratedCliModel {
	id   string
	name string
}

struct CliModelCatalogCacheEntry {
	models     []string
	expires_at i64
}

@[heap]
struct CliModelCatalogCache {
mut:
	mu      &sync.Mutex = sync.new_mutex()
	entries map[string]CliModelCatalogCacheEntry
}

const cli_model_catalog_cache = &CliModelCatalogCache{}

fn curated_models_for_cli_harness(harness_id string) []CuratedCliModel {
	return match harness_id.trim_space().to_lower() {
		'claude-code', 'claude' {
			[
				CuratedCliModel{
					id:   'claude-opus-4-6'
					name: 'Claude Opus 4.6'
				},
				CuratedCliModel{
					id:   'claude-sonnet-4-6'
					name: 'Claude Sonnet 4.6'
				},
				CuratedCliModel{
					id:   'claude-haiku-4-5'
					name: 'Claude Haiku 4.5'
				},
				CuratedCliModel{
					id:   'claude-opus-4-5'
					name: 'Claude Opus 4.5'
				},
				CuratedCliModel{
					id:   'claude-sonnet-4-5'
					name: 'Claude Sonnet 4.5'
				},
				CuratedCliModel{
					id:   'opus'
					name: 'Opus (Claude Code alias)'
				},
				CuratedCliModel{
					id:   'sonnet'
					name: 'Sonnet (Claude Code alias)'
				},
				CuratedCliModel{
					id:   'haiku'
					name: 'Haiku (Claude Code alias)'
				},
			]
		}
		'codex' {
			[
				CuratedCliModel{
					id:   'gpt-5.4'
					name: 'GPT-5.4'
				},
				CuratedCliModel{
					id:   'gpt-5.3-codex'
					name: 'GPT-5.3 Codex'
				},
				CuratedCliModel{
					id:   'gpt-5.2-codex'
					name: 'GPT-5.2 Codex'
				},
				CuratedCliModel{
					id:   'gpt-5.1-codex'
					name: 'GPT-5.1 Codex'
				},
				CuratedCliModel{
					id:   'gpt-5.1-codex-mini'
					name: 'GPT-5.1 Codex Mini'
				},
				CuratedCliModel{
					id:   'o3'
					name: 'o3'
				},
				CuratedCliModel{
					id:   'o4-mini'
					name: 'o4-mini'
				},
			]
		}
		'agy' {
			[
				CuratedCliModel{
					id:   'gemini-3-pro'
					name: 'Gemini 3 Pro'
				},
				CuratedCliModel{
					id:   'gemini-3-flash'
					name: 'Gemini 3 Flash'
				},
				CuratedCliModel{
					id:   'gemini-2.5-pro'
					name: 'Gemini 2.5 Pro'
				},
				CuratedCliModel{
					id:   'gemini-2.5-flash'
					name: 'Gemini 2.5 Flash'
				},
				CuratedCliModel{
					id:   'claude-opus-4-6'
					name: 'Claude Opus 4.6'
				},
				CuratedCliModel{
					id:   'claude-sonnet-4-6'
					name: 'Claude Sonnet 4.6'
				},
			]
		}
		'copilot-cli' {
			[
				CuratedCliModel{
					id:   'claude-sonnet-4.6'
					name: 'Claude Sonnet 4.6'
				},
				CuratedCliModel{
					id:   'claude-opus-4.6'
					name: 'Claude Opus 4.6'
				},
				CuratedCliModel{
					id:   'gpt-5.4'
					name: 'GPT-5.4'
				},
				CuratedCliModel{
					id:   'gpt-5.3-codex'
					name: 'GPT-5.3 Codex'
				},
				CuratedCliModel{
					id:   'gemini-2.5-pro'
					name: 'Gemini 2.5 Pro'
				},
				CuratedCliModel{
					id:   'o4-mini'
					name: 'o4-mini'
				},
			]
		}
		'cursor-agent' {
			[
				CuratedCliModel{
					id:   'auto'
					name: 'Auto (Cursor router)'
				},
				CuratedCliModel{
					id:   'claude-4.6-sonnet'
					name: 'Claude 4.6 Sonnet'
				},
				CuratedCliModel{
					id:   'claude-4.6-opus'
					name: 'Claude 4.6 Opus'
				},
				CuratedCliModel{
					id:   'gpt-5.4'
					name: 'GPT-5.4'
				},
				CuratedCliModel{
					id:   'gpt-5.3-codex'
					name: 'GPT-5.3 Codex'
				},
				CuratedCliModel{
					id:   'gemini-2.5-pro'
					name: 'Gemini 2.5 Pro'
				},
			]
		}
		'opencode' {
			[
				CuratedCliModel{
					id:   'anthropic/claude-sonnet-4-6'
					name: 'Anthropic Claude Sonnet 4.6'
				},
				CuratedCliModel{
					id:   'anthropic/claude-opus-4-6'
					name: 'Anthropic Claude Opus 4.6'
				},
				CuratedCliModel{
					id:   'openai/gpt-5.4'
					name: 'OpenAI GPT-5.4'
				},
				CuratedCliModel{
					id:   'openai/gpt-5.3-codex'
					name: 'OpenAI GPT-5.3 Codex'
				},
				CuratedCliModel{
					id:   'google/gemini-2.5-pro'
					name: 'Google Gemini 2.5 Pro'
				},
			]
		}
		'muse' {
			muse_default_models.map(CuratedCliModel{
				id:   it
				name: it
			})
		}
		'pi' {
			[
				CuratedCliModel{
					id:   'claude-sonnet-4-6'
					name: 'Claude Sonnet 4.6'
				},
				CuratedCliModel{
					id:   'claude-opus-4-6'
					name: 'Claude Opus 4.6'
				},
				CuratedCliModel{
					id:   'gpt-5.4'
					name: 'GPT-5.4'
				},
				CuratedCliModel{
					id:   'gemini-2.5-pro'
					name: 'Gemini 2.5 Pro'
				},
				CuratedCliModel{
					id:   'o4-mini'
					name: 'o4-mini'
				},
			]
		}
		'goose' {
			[
				CuratedCliModel{
					id:   'claude-sonnet-4-6'
					name: 'Claude Sonnet 4.6'
				},
				CuratedCliModel{
					id:   'claude-opus-4-6'
					name: 'Claude Opus 4.6'
				},
				CuratedCliModel{
					id:   'gpt-5.4'
					name: 'GPT-5.4'
				},
				CuratedCliModel{
					id:   'gpt-4o'
					name: 'GPT-4o'
				},
				CuratedCliModel{
					id:   'gemini-2.5-pro'
					name: 'Gemini 2.5 Pro'
				},
			]
		}
		'aider' {
			[
				CuratedCliModel{
					id:   'claude-sonnet-4-6'
					name: 'Claude Sonnet 4.6'
				},
				CuratedCliModel{
					id:   'claude-opus-4-6'
					name: 'Claude Opus 4.6'
				},
				CuratedCliModel{
					id:   'gpt-5.4'
					name: 'GPT-5.4'
				},
				CuratedCliModel{
					id:   'o3'
					name: 'o3'
				},
				CuratedCliModel{
					id:   'deepseek/deepseek-reasoner'
					name: 'DeepSeek Reasoner'
				},
				CuratedCliModel{
					id:   'gemini/gemini-2.5-pro'
					name: 'Gemini 2.5 Pro'
				},
			]
		}
		'qwen-code' {
			[
				CuratedCliModel{
					id:   'qwen3-coder-plus'
					name: 'Qwen3 Coder Plus'
				},
				CuratedCliModel{
					id:   'qwen3-coder-480b-a35b'
					name: 'Qwen3 Coder 480B A35B'
				},
				CuratedCliModel{
					id:   'qwen3-max'
					name: 'Qwen3 Max'
				},
				CuratedCliModel{
					id:   'qwen2.5-coder-32b-instruct'
					name: 'Qwen2.5 Coder 32B Instruct'
				},
			]
		}
		'custom' {
			[
				CuratedCliModel{
					id:   'custom'
					name: 'Custom harness command'
				},
			]
		}
		else {
			[]CuratedCliModel{}
		}
	}
}

fn cli_context_schedule_provider(harness_id string) string {
	return match harness_id.trim_space().to_lower() {
		'claude-code', 'claude' { 'anthropic' }
		'codex' { 'openai' }
		'agy' { 'gemini' }
		'muse' { 'meta' }
		else { harness_id.trim_space().to_lower() }
	}
}

// parse_muse_list_models_output parses newline-separated model IDs from
// `muse exec --list-models`, deduplicating and dropping unsafe IDs.
pub fn parse_muse_list_models_output(stdout string) []string {
	mut seen := map[string]bool{}
	mut models := []string{}
	for raw in stdout.split_into_lines() {
		id := strip_ansi_escapes(raw).trim_space()
		if id.len == 0 || id == 'default' || id in seen || !is_safe_cli_model_id(id) {
			continue
		}
		seen[id] = true
		models << id
	}
	return models
}

// parse_cli_model_list_output extracts safe model IDs from CLI model-listing
// commands (`opencode models`, `pi --list-models`, `agy models`, `cursor-agent models`).
// Accepts bare lines (`provider/model` or `model-id`) and simple tabular rows
// where the first whitespace-separated token is a safe model identifier.
pub fn parse_cli_model_list_output(stdout string) []string {
	mut seen := map[string]bool{}
	mut models := []string{}
	for raw_line in stdout.split_into_lines() {
		clean := strip_ansi_escapes(raw_line).trim_space()
		if clean.len == 0 || clean.starts_with('#') || clean.starts_with('---') {
			continue
		}
		mut candidate := clean
		if clean.starts_with('- ') || clean.starts_with('* ') {
			candidate = clean[2..].trim_space()
		}
		fields := candidate.fields()
		if fields.len == 0 {
			continue
		}
		token := fields[0].trim_right(',:')
		lower := token.to_lower()
		if lower in ['model', 'models', 'id', 'name', 'provider', 'available', 'usage', 'default'] {
			continue
		}
		if token in seen || !is_safe_cli_model_id(token) {
			continue
		}
		seen[token] = true
		models << token
	}
	return models
}

fn cli_live_model_discovery_args(harness_id string) []string {
	return match harness_id.trim_space().to_lower() {
		'muse' { ['exec', '--list-models'] }
		'opencode' { ['models'] }
		'pi' { ['--list-models'] }
		'agy' { ['models'] }
		'cursor-agent' { ['models'] }
		else { []string{} }
	}
}

fn cli_live_model_discovery_enabled() bool {
	if os.getenv('VEASEL_DISABLE_CLI_MODEL_DISCOVERY') == '1' {
		return false
	}
	$if test {
		return os.getenv('VEASEL_ENABLE_CLI_MODEL_DISCOVERY_IN_TESTS') == '1'
	}
	return true
}

fn cli_discover_live_models_cached(spec ProviderCliSpec) []string {
	probe_args := cli_live_model_discovery_args(spec.id)
	if probe_args.len == 0 || !cli_live_model_discovery_enabled() {
		return []string{}
	}
	now := time.now().unix()
	mut cache := unsafe { cli_model_catalog_cache }
	cache.mu.lock()
	if entry := cache.entries[spec.id] {
		if now < entry.expires_at {
			snapshot := entry.models.clone()
			cache.mu.unlock()
			return snapshot
		}
	}
	cache.mu.unlock()

	mut discovered := []string{}
	_, bin_path := provider_cli_resolve_binary(spec, fn (candidate string) ?string {
		return os.find_abs_path_of_executable(candidate) or { return none }
	})
	if bin_path.len > 0 {
		result := run_provider_cli_status_command(bin_path, probe_args) or {
			ProviderCliStatusCommandResult{
				code: 1
			}
		}
		if result.code == 0 {
			discovered = if spec.id == 'muse' {
				parse_muse_list_models_output(result.stdout)
			} else {
				parse_cli_model_list_output(result.stdout)
			}
		}
	}
	cache.mu.lock()
	cache.entries[spec.id] = CliModelCatalogCacheEntry{
		models:     discovered.clone()
		expires_at: time.now().unix() + cli_model_catalog_cache_ttl_seconds
	}
	cache.mu.unlock()
	return discovered
}

fn build_cli_catalog_entries(harness_id string, harness_name string, live_models []string) []ModelCatalogEntry {
	curated := curated_models_for_cli_harness(harness_id)
	mut curated_names := map[string]string{}
	for item in curated {
		curated_names[item.id] = item.name
	}
	mut entries := [
		ModelCatalogEntry{
			id:                'default'
			name:              '${harness_name} default (managed by local CLI)'
			supported_efforts: supported_efforts_for_provider(harness_id, 'default')
		},
	]
	mut seen := {
		'default': true
	}
	mut model_entries := []ModelCatalogEntry{}
	for model_id in live_models {
		if model_id.len == 0 || model_id in seen || !is_safe_cli_model_id(model_id) {
			continue
		}
		seen[model_id] = true
		display_name := curated_names[model_id] or { model_id }
		model_entries << ModelCatalogEntry{
			id:                model_id
			name:              display_name
			supported_efforts: supported_efforts_for_provider(harness_id, model_id)
		}
	}
	for item in curated {
		if item.id in seen {
			continue
		}
		seen[item.id] = true
		model_entries << ModelCatalogEntry{
			id:                item.id
			name:              item.name
			supported_efforts: supported_efforts_for_provider(harness_id, item.id)
		}
	}
	schedule_provider := cli_context_schedule_provider(harness_id)
	if model_entries.len > 0 {
		annotated := annotate_model_catalog_with_efforts(harness_id, annotate_model_catalog_with_context_schedule(schedule_provider,
			model_entries))
		entries << annotated
	}
	return entries
}

// cli_provider_default_model_catalog_entries returns the curated static model
// catalog for a CLI harness without invoking any external subprocesses.
pub fn cli_provider_default_model_catalog_entries(spec ProviderCliSpec) []ModelCatalogEntry {
	return build_cli_catalog_entries(spec.id, spec.name, []string{})
}

// cli_provider_model_catalog_entries returns the full model catalog for a CLI
// harness, combining cached live discovery (when available) with curated models.
pub fn cli_provider_model_catalog_entries(spec ProviderCliSpec) []ModelCatalogEntry {
	live_models := cli_discover_live_models_cached(spec)
	return build_cli_catalog_entries(spec.id, spec.name, live_models)
}

// custom_cli_model_catalog_entries returns the catalog entries for custom
// user-defined CLI harnesses.
pub fn custom_cli_model_catalog_entries() []ModelCatalogEntry {
	return build_cli_catalog_entries('custom', 'Custom CLI', []string{})
}
