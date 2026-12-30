module main

import db.sqlite

// Canonical reasoning effort values persisted across sessions, model profiles,
// presets, people, and per-turn overrides. Empty string ('') means "provider
// or harness default" (no explicit effort flag or payload override sent unless
// the provider itself requires a default).
const valid_reasoning_efforts = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']

// normalize_reasoning_effort validates and canonicalizes a reasoning effort
// string. Empty string and 'default' normalize to '' (provider default).
pub fn normalize_reasoning_effort(raw string) !string {
	trimmed := raw.trim_space().to_lower()
	if trimmed.len == 0 || trimmed == 'default' {
		return ''
	}
	if trimmed in valid_reasoning_efforts {
		return trimmed
	}
	return error('reasoning_effort must be one of: default, none, minimal, low, medium, high, xhigh, max')
}

// supported_efforts_for_provider returns the non-empty list of supported
// reasoning effort levels for a provider or CLI harness id.
pub fn supported_efforts_for_provider(provider_id string, model string) []string {
	_ = model
	normalized := provider_id.trim_space().to_lower()
	return match normalized {
		'claude-code', 'claude', 'anthropic' {
			['low', 'medium', 'high', 'xhigh', 'max']
		}
		'codex', 'openai-responses', 'openai' {
			['minimal', 'low', 'medium', 'high', 'xhigh']
		}
		'copilot-cli', 'copilot' {
			['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
		}
		'agy', 'antigravity' {
			['none', 'low', 'medium', 'high', 'xhigh', 'max']
		}
		'muse' {
			['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
		}
		'pi' {
			['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']
		}
		'aider' {
			['low', 'medium', 'high', 'xhigh']
		}
		'opencode' {
			['low', 'medium', 'high', 'xhigh']
		}
		'cursor-agent', 'cursor' {
			['low', 'medium', 'high', 'xhigh']
		}
		'gemini', 'google' {
			['none', 'low', 'medium', 'high']
		}
		else {
			['low', 'medium', 'high', 'xhigh']
		}
	}
}

// annotate_model_catalog_with_efforts attaches supported_efforts to every
// ModelCatalogEntry for the given provider.
pub fn annotate_model_catalog_with_efforts(provider string, models []ModelCatalogEntry) []ModelCatalogEntry {
	return models.map(fn [provider] (model ModelCatalogEntry) ModelCatalogEntry {
		efforts := if model.supported_efforts.len > 0 {
			model.supported_efforts
		} else {
			supported_efforts_for_provider(provider, model.id)
		}
		return ModelCatalogEntry{
			...model
			supported_efforts: efforts
		}
	})
}

// claude_cli_effort_value maps canonical effort to Claude Code `--effort` value.
// Clamps 'none' and 'minimal' to 'low'.
pub fn claude_cli_effort_value(effort string) string {
	norm := normalize_reasoning_effort(effort) or { '' }
	return match norm {
		'none', 'minimal', 'low' { 'low' }
		'medium', 'high', 'xhigh', 'max' { norm }
		else { '' }
	}
}

// codex_cli_effort_value maps canonical effort to Codex `model_reasoning_effort`.
// Clamps 'none' to 'minimal' and 'max' to 'xhigh'.
pub fn codex_cli_effort_value(effort string) string {
	norm := normalize_reasoning_effort(effort) or { '' }
	return match norm {
		'none', 'minimal' { 'minimal' }
		'low', 'medium', 'high' { norm }
		'xhigh', 'max' { 'xhigh' }
		else { '' }
	}
}

// copilot_cli_effort_value maps canonical effort to Copilot CLI `--reasoning-effort`.
pub fn copilot_cli_effort_value(effort string) string {
	return normalize_reasoning_effort(effort) or { '' }
}

// agy_cli_effort_value maps canonical effort to Antigravity CLI `--effort`.
// Clamps 'minimal' to 'low'.
pub fn agy_cli_effort_value(effort string) string {
	norm := normalize_reasoning_effort(effort) or { '' }
	return match norm {
		'minimal' { 'low' }
		'none', 'low', 'medium', 'high', 'xhigh', 'max' { norm }
		else { '' }
	}
}

// muse_cli_effort_value maps canonical effort to Muse CLI `--reasoning-effort`.
pub fn muse_cli_effort_value(effort string) string {
	return normalize_reasoning_effort(effort) or { '' }
}

// pi_cli_thinking_value maps canonical effort to Pi CLI `--thinking`.
// Maps 'none' to 'off' and passes through all other canonical levels.
pub fn pi_cli_thinking_value(effort string) string {
	norm := normalize_reasoning_effort(effort) or { '' }
	if norm == 'none' {
		return 'off'
	}
	return norm
}

// aider_cli_effort_value maps canonical effort to Aider `--reasoning-effort`.
// Clamps 'none'/'minimal' to 'low' and 'max' to 'xhigh'.
pub fn aider_cli_effort_value(effort string) string {
	norm := normalize_reasoning_effort(effort) or { '' }
	return match norm {
		'none', 'minimal', 'low' { 'low' }
		'medium', 'high' { norm }
		'xhigh', 'max' { 'xhigh' }
		else { '' }
	}
}

// cli_flags_specify_effort reports whether user-supplied cli_flags already pass
// a reasoning/thinking effort flag so automatic forwarding does not duplicate it.
pub fn cli_flags_specify_effort(flags []string) bool {
	for flag in flags {
		lower := flag.trim_space().to_lower()
		if lower == '--effort' || lower.starts_with('--effort=') || lower == '--reasoning-effort'
			|| lower.starts_with('--reasoning-effort=') || lower == '--thinking'
			|| lower.starts_with('--thinking=') || lower.starts_with('model_reasoning_effort=') {
			return true
		}
	}
	return false
}

// cli_external_effort_args returns the CLI argv flags for forwarding a
// canonical reasoning effort to the given CLI harness id. Harnesses without a
// CLI effort flag return an empty slice and ignore effort gracefully.
pub fn cli_external_effort_args(spec_id string, effort string) []string {
	match spec_id.trim_space().to_lower() {
		'claude-code', 'claude' {
			val := claude_cli_effort_value(effort)
			if val.len > 0 {
				return ['--effort', val]
			}
		}
		'codex' {
			val := codex_cli_effort_value(effort)
			if val.len > 0 {
				return ['-c', 'model_reasoning_effort=${val}']
			}
		}
		'copilot-cli', 'copilot' {
			val := copilot_cli_effort_value(effort)
			if val.len > 0 {
				return ['--reasoning-effort', val]
			}
		}
		'agy', 'antigravity' {
			val := agy_cli_effort_value(effort)
			if val.len > 0 {
				return ['--effort', val]
			}
		}
		'muse' {
			val := muse_cli_effort_value(effort)
			if val.len > 0 {
				return ['--reasoning-effort', val]
			}
		}
		'pi' {
			val := pi_cli_thinking_value(effort)
			if val.len > 0 {
				return ['--thinking', val]
			}
		}
		'aider' {
			val := aider_cli_effort_value(effort)
			if val.len > 0 {
				return ['--reasoning-effort', val]
			}
		}
		else {}
	}
	return []string{}
}

// openai_chat_reasoning_effort resolves the reasoning_effort field for OpenAI
// Chat Completions compatible requests. Explicit config.reasoning_effort takes
// precedence; otherwise the local Ollama Qwen3 tool-mode guard is preserved.
pub fn openai_chat_reasoning_effort(config ModelConfig, has_tools bool) ?string {
	norm := normalize_reasoning_effort(config.reasoning_effort) or { '' }
	if norm.len > 0 {
		if norm == 'max' {
			return 'xhigh'
		}
		return norm
	}
	return ollama_tool_reasoning_effort(config, has_tools)
}

// openai_responses_effort_value resolves the effort value for OpenAI Responses
// API reasoning blocks. Empty/default preserves the existing 'high' default.
pub fn openai_responses_effort_value(effort string, model string) string {
	_ = model
	norm := normalize_reasoning_effort(effort) or { '' }
	if norm.len == 0 {
		return 'high'
	}
	if norm == 'max' {
		return 'xhigh'
	}
	return norm
}

// openai_responses_reasoning_for_config builds the OpenAI Responses reasoning
// payload using explicit config.reasoning_effort when present, or the existing
// 'high' default when omitted on reasoning-capable models.
pub fn openai_responses_reasoning_for_config(provider string, model string, effort string) ?OpenAIResponsesReasoning {
	if !openai_responses_model_supports_reasoning(provider, model) {
		return none
	}
	resolved := openai_responses_effort_value(effort, model)
	if resolved == 'none' {
		return OpenAIResponsesReasoning{
			effort: 'none'
		}
	}
	return OpenAIResponsesReasoning{
		effort:  resolved
		summary: 'auto'
	}
}

struct AnthropicOutputConfig {
	effort string @[omitempty]
}

struct AnthropicThinkingConfig {
	type          string
	budget_tokens ?int @[json: 'budget_tokens'; omitempty]
}

// anthropic_effort_config builds optional Anthropic Messages API output_config
// and thinking blocks from a canonical reasoning effort. Returns (none, none)
// when effort is empty/default so default requests stay unchanged.
pub fn anthropic_effort_config(effort string, model string) (?AnthropicOutputConfig, ?AnthropicThinkingConfig) {
	_ = model
	norm := normalize_reasoning_effort(effort) or { '' }
	if norm.len == 0 {
		return none, none
	}
	if norm == 'none' {
		return none, AnthropicThinkingConfig{
			type: 'disabled'
		}
	}
	clamped := claude_cli_effort_value(norm)
	return AnthropicOutputConfig{
		effort: clamped
	}, AnthropicThinkingConfig{
		type: 'adaptive'
	}
}

struct GeminiThinkingConfig {
	thinking_level  string @[json: 'thinkingLevel'; omitempty]
	thinking_budget ?int   @[json: 'thinkingBudget'; omitempty]
}

// gemini_thinking_config builds an optional Gemini generationConfig.thinkingConfig
// block from a canonical reasoning effort. Gemini 3 models use thinkingLevel;
// Gemini 2.5 and other Gemini models use thinkingBudget.
pub fn gemini_thinking_config(effort string, model string) ?GeminiThinkingConfig {
	norm := normalize_reasoning_effort(effort) or { '' }
	if norm.len == 0 {
		return none
	}
	lower_model := model.trim_space().to_lower()
	if lower_model.contains('gemini-3') {
		if norm == 'none' {
			return GeminiThinkingConfig{
				thinking_budget: 0
			}
		}
		level := match norm {
			'minimal' { 'minimal' }
			'low' { 'low' }
			'medium' { 'medium' }
			else { 'high' }
		}
		return GeminiThinkingConfig{
			thinking_level: level
		}
	}
	budget := match norm {
		'none' { 0 }
		'minimal' { 1024 }
		'low' { 2048 }
		'medium' { 8192 }
		'high' { 16384 }
		else { 24576 }
	}
	return GeminiThinkingConfig{
		thinking_budget: budget
	}
}

// apply_reasoning_effort_migration applies schema migration 76, adding
// reasoning_effort columns to sessions, presets, and person_configs.
fn apply_reasoning_effort_migration(mut db sqlite.DB) ! {
	db.begin()!
	defer { db.rollback() or {} }
	add_column_if_missing(db, 'sessions', 'reasoning_effort', "TEXT NOT NULL DEFAULT ''")!
	add_column_if_missing(db, 'presets', 'reasoning_effort', "TEXT NOT NULL DEFAULT ''")!
	if sqlite_table_exists(db, 'person_configs') {
		add_column_if_missing(db, 'person_configs', 'reasoning_effort', "TEXT NOT NULL DEFAULT ''")!
	}
	db.exec('INSERT OR IGNORE INTO schema_migrations (version) VALUES (76)')!
	db.commit()!
}
