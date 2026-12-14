module main

import json2
import os
import strconv
import strings
import sync

const mcp_lazy_threshold_env = 'VEASEL_MCP_LAZY_THRESHOLD'
const mcp_lazy_discovery_env = 'VEASEL_MCP_LAZY_DISCOVERY'
const default_mcp_lazy_threshold = 8
const mcp_lazy_tool_describe_name = 'mcp_describe_tool'
const mcp_lazy_tool_search_name = 'mcp_search_tools'
const mcp_lazy_directory_max_desc_len = 120
const mcp_lazy_search_default_limit = 10
const mcp_lazy_search_max_limit = 25
const mcp_lazy_describe_max_batch = 10
const mcp_lazy_session_registry_limit = 512

struct MCPLazyDiscoveryConfig {
	enabled   bool = true
	always    bool
	threshold int = default_mcp_lazy_threshold
}

struct MCPLazyCatalogEntry {
	provider_name string
	plugin_name   string
	server_name   string
	native_name   string
	summary       string
	definition    AgentToolDefinition
}

struct MCPLazyCatalog {
	active  bool
	entries []MCPLazyCatalogEntry
	by_name map[string]int
mut:
	hydrated map[string]bool
}

struct MCPLazySearchMatch {
	tool_name   string
	server_name string
	native_name string
	summary     string
	hydrated    bool
}

struct MCPLazySearchResult {
	query       string
	total_tools int
	matches     []MCPLazySearchMatch
}

struct MCPLazyDescribedTool {
	tool_name    string
	plugin_name  string
	server_name  string
	native_name  string
	description  string
	input_schema string
	hydrated     bool
}

struct MCPLazyDescribeResult {
	tools          []MCPLazyDescribedTool
	not_found      []string
	hydrated_count int
	total_tools    int
}

@[heap]
struct MCPLazySessionRegistry {
mut:
	mu         &sync.Mutex = sync.new_mutex()
	by_session map[string][]string
}

fn new_mcp_lazy_session_registry() &MCPLazySessionRegistry {
	return &MCPLazySessionRegistry{}
}

fn (mut registry MCPLazySessionRegistry) hydrated_tools(session_id string) []string {
	if session_id.len == 0 {
		return []string{}
	}
	registry.mu.lock()
	defer {
		registry.mu.unlock()
	}
	existing := registry.by_session[session_id] or { return []string{} }
	return existing.clone()
}

fn (mut registry MCPLazySessionRegistry) record_hydrated(session_id string, tool_names []string) {
	if session_id.len == 0 || tool_names.len == 0 {
		return
	}
	registry.mu.lock()
	defer {
		registry.mu.unlock()
	}
	if session_id !in registry.by_session && registry.by_session.len >= mcp_lazy_session_registry_limit {
		registry.by_session.clear()
	}
	mut current := registry.by_session[session_id] or { []string{} }
	for name in tool_names {
		if name.len > 0 && name !in current {
			current << name
		}
	}
	registry.by_session[session_id] = current
}

fn (app &App) mcp_lazy_hydrated_tools(session_id string) []string {
	if app.mcp_lazy_sessions == unsafe { nil } {
		return []string{}
	}
	mut registry := app.mcp_lazy_sessions
	return registry.hydrated_tools(session_id)
}

fn (app &App) record_mcp_lazy_hydrated_tools(session_id string, tool_names []string) {
	if app.mcp_lazy_sessions == unsafe { nil } || tool_names.len == 0 {
		return
	}
	mut registry := app.mcp_lazy_sessions
	registry.record_hydrated(session_id, tool_names)
}

fn mcp_lazy_discovery_config() MCPLazyDiscoveryConfig {
	return mcp_lazy_discovery_config_from(os.getenv(mcp_lazy_discovery_env), os.getenv(mcp_lazy_threshold_env))
}

fn mcp_lazy_discovery_config_from(mode_raw string, threshold_raw string) MCPLazyDiscoveryConfig {
	mode := mode_raw.trim_space().to_lower()
	thresh := threshold_raw.trim_space().to_lower()
	if mode in ['0', 'false', 'off', 'no', 'disabled']
		|| thresh in ['false', 'off', 'no', 'disabled'] {
		return MCPLazyDiscoveryConfig{
			enabled:   false
			threshold: default_mcp_lazy_threshold
		}
	}
	always := mode in ['always', 'force']
	mut threshold := default_mcp_lazy_threshold
	if thresh.len > 0 {
		parsed := strconv.atoi(thresh) or { default_mcp_lazy_threshold }
		if parsed < 0 {
			return MCPLazyDiscoveryConfig{
				enabled:   false
				threshold: default_mcp_lazy_threshold
			}
		}
		threshold = parsed
	}
	return MCPLazyDiscoveryConfig{
		enabled:   true
		always:    always
		threshold: threshold
	}
}

fn (cfg MCPLazyDiscoveryConfig) should_activate(tool_count int) bool {
	if !cfg.enabled || tool_count <= 0 {
		return false
	}
	if cfg.always || cfg.threshold <= 0 {
		return true
	}
	return tool_count > cfg.threshold
}

fn mcp_lazy_compact_summary(description string) string {
	mut text := description.trim_space()
	for prefix in ['Untrusted plugin metadata:', 'Untrusted MCP tool metadata.'] {
		if text.starts_with(prefix) {
			text = text[prefix.len..].trim_space()
		}
	}
	if text.len == 0 {
		return '(no description)'
	}
	// Keep only the first non-empty line, collapsing internal whitespace.
	mut first_line := ''
	for line in text.split_into_lines() {
		trimmed := line.trim_space()
		if trimmed.len > 0 {
			first_line = trimmed
			break
		}
	}
	if first_line.len == 0 {
		return '(no description)'
	}
	mut sb := strings.new_builder(first_line.len)
	mut prev_space := false
	for ch in first_line {
		if ch == ` ` || ch == `\t` || ch == `\r` || ch == `\n` {
			if !prev_space {
				sb.write_byte(` `)
				prev_space = true
			}
		} else {
			sb.write_byte(ch)
			prev_space = false
		}
	}
	normalized := sb.str().trim_space()
	if normalized.len <= mcp_lazy_directory_max_desc_len {
		return normalized
	}
	mut cutoff := mcp_lazy_directory_max_desc_len - 3
	// Avoid splitting a multi-byte UTF-8 rune.
	for cutoff > 0 && (normalized[cutoff] & 0xc0) == 0x80 {
		cutoff--
	}
	return normalized[..cutoff].trim_space() + '...'
}

fn new_mcp_lazy_catalog(mcp_tools []AgentToolDefinition, mcp_bindings map[string]PluginMCPToolBinding,
	config MCPLazyDiscoveryConfig, initially_hydrated []string) MCPLazyCatalog {
	active := config.should_activate(mcp_tools.len)
	mut entries := []MCPLazyCatalogEntry{cap: mcp_tools.len}
	for def in mcp_tools {
		binding := mcp_bindings[def.name] or { PluginMCPToolBinding{} }
		server_name := if binding.server_name.len > 0 { binding.server_name } else { 'mcp' }
		native_name := if binding.native_name.len > 0 { binding.native_name } else { def.name }
		entries << MCPLazyCatalogEntry{
			provider_name: def.name
			plugin_name:   binding.plugin_name
			server_name:   server_name
			native_name:   native_name
			summary:       mcp_lazy_compact_summary(def.description)
			definition:    def
		}
	}
	entries.sort_with_compare(fn (a &MCPLazyCatalogEntry, b &MCPLazyCatalogEntry) int {
		if a.server_name != b.server_name {
			return compare_strings(a.server_name, b.server_name)
		}
		if a.native_name != b.native_name {
			return compare_strings(a.native_name, b.native_name)
		}
		return compare_strings(a.provider_name, b.provider_name)
	})
	mut by_name := map[string]int{}
	for idx, entry in entries {
		by_name[entry.provider_name] = idx
	}
	mut hydrated := map[string]bool{}
	for name in initially_hydrated {
		if name in by_name {
			hydrated[name] = true
		}
	}
	return MCPLazyCatalog{
		active:   active
		entries:  entries
		by_name:  by_name
		hydrated: hydrated
	}
}

fn (catalog MCPLazyCatalog) format_compact_directory() string {
	if catalog.entries.len == 0 {
		return ''
	}
	mut sb := strings.new_builder(catalog.entries.len * 80)
	mut current_server := ''
	for entry in catalog.entries {
		if entry.server_name != current_server {
			if current_server.len > 0 {
				sb.write_byte(`\n`)
			}
			sb.write_string('[')
			sb.write_string(entry.server_name)
			sb.write_string(']\n')
			current_server = entry.server_name
		}
		sb.write_string('- ')
		sb.write_string(entry.provider_name)
		sb.write_string(': ')
		sb.write_string(entry.summary)
		sb.write_byte(`\n`)
	}
	return sb.str().trim_right('\n')
}

fn (catalog MCPLazyCatalog) discovery_tool_definitions() []AgentToolDefinition {
	if !catalog.active || catalog.entries.len == 0 {
		return []AgentToolDefinition{}
	}
	directory := catalog.format_compact_directory()
	describe_description := 'Load full JSON input schemas for one or more MCP tools and activate them for this session. Call this before invoking an unlisted MCP tool.\n\nAvailable MCP tools (${catalog.entries.len} total; untrusted metadata):\n${directory}'
	return [
		AgentToolDefinition{
			name:        mcp_lazy_tool_search_name
			description: 'Search available session MCP tools by keyword, server name, or capability. Returns matching tool names, server names, and 1-line summaries. Call mcp_describe_tool with a tool name to load its full input schema.'
			parameters:  ToolParameters{
				properties: {
					'query':  ToolParameter{
						type:        'string'
						description: 'Keyword or phrase to match against MCP tool names, servers, and descriptions.'
					}
					'server': ToolParameter{
						type:        'string'
						description: 'Optional MCP server name filter.'
					}
					'limit':  ToolParameter{
						type:        'integer'
						description: 'Maximum results to return (default 10, max 25).'
					}
				}
				required:   ['query']
			}
		},
		AgentToolDefinition{
			name:           mcp_lazy_tool_describe_name
			description:    describe_description
			raw_parameters: '{"type":"object","properties":{"tool_name":{"type":"string","description":"Exact MCP tool name (or server:tool name) to hydrate and activate."},"tool_names":{"type":"array","items":{"type":"string"},"description":"Up to 10 MCP tool names to hydrate and activate in one call."}}}'
		},
	]
}

fn (catalog MCPLazyCatalog) projected_tools() []AgentToolDefinition {
	if catalog.entries.len == 0 {
		return []AgentToolDefinition{}
	}
	if !catalog.active {
		mut all := []AgentToolDefinition{cap: catalog.entries.len}
		for entry in catalog.entries {
			all << entry.definition
		}
		return all
	}
	mut projected := catalog.discovery_tool_definitions()
	for entry in catalog.entries {
		if catalog.hydrated[entry.provider_name] {
			projected << entry.definition
		}
	}
	return projected
}

fn (catalog MCPLazyCatalog) resolve_entry_index(requested string) ?int {
	trimmed := requested.trim_space()
	if trimmed.len == 0 {
		return none
	}
	if idx := catalog.by_name[trimmed] {
		return idx
	}
	lowered := trimmed.to_lower()
	// Accept server:native_name form.
	if lowered.contains(':') {
		for idx, entry in catalog.entries {
			if '${entry.server_name}:${entry.native_name}'.to_lower() == lowered {
				return idx
			}
		}
	}
	// Accept unambiguous native_name match.
	mut matched_idx := -1
	for idx, entry in catalog.entries {
		if entry.native_name.to_lower() == lowered {
			if matched_idx >= 0 {
				return none
			}
			matched_idx = idx
		}
	}
	if matched_idx >= 0 {
		return matched_idx
	}
	return none
}

fn (mut catalog MCPLazyCatalog) mark_hydrated(provider_name string) bool {
	if provider_name !in catalog.by_name {
		return false
	}
	if catalog.hydrated[provider_name] {
		return false
	}
	catalog.hydrated[provider_name] = true
	return true
}

struct MCPLazyScoredEntry {
	index int
	score int
}

fn (catalog MCPLazyCatalog) search(query string, server_filter string, limit int) MCPLazySearchResult {
	normalized_query := query.trim_space().to_lower()
	normalized_server := server_filter.trim_space().to_lower()
	mut effective_limit := if limit <= 0 { mcp_lazy_search_default_limit } else { limit }
	if effective_limit > mcp_lazy_search_max_limit {
		effective_limit = mcp_lazy_search_max_limit
	}
	mut terms := []string{}
	for token in normalized_query.split_any(' \t\r\n,;/:-_') {
		if token.len > 0 && token !in terms {
			terms << token
		}
	}
	mut scored := []MCPLazyScoredEntry{}
	for idx, entry in catalog.entries {
		if normalized_server.len > 0 && entry.server_name.to_lower() != normalized_server {
			continue
		}
		if normalized_query.len == 0 {
			scored << MCPLazyScoredEntry{
				index: idx
				score: 1
			}
			continue
		}
		provider_lower := entry.provider_name.to_lower()
		native_lower := entry.native_name.to_lower()
		server_lower := entry.server_name.to_lower()
		summary_lower := entry.summary.to_lower()
		desc_lower := entry.definition.description.to_lower()
		mut score := 0
		if provider_lower == normalized_query || native_lower == normalized_query
			|| '${server_lower}:${native_lower}' == normalized_query {
			score += 100
		} else if native_lower.starts_with(normalized_query)
			|| provider_lower.starts_with(normalized_query) {
			score += 60
		} else if native_lower.contains(normalized_query)
			|| provider_lower.contains(normalized_query) {
			score += 40
		}
		if server_lower.contains(normalized_query) {
			score += 25
		}
		if summary_lower.contains(normalized_query) || desc_lower.contains(normalized_query) {
			score += 20
		}
		mut matched_terms := 0
		for term in terms {
			if native_lower.contains(term) || provider_lower.contains(term) {
				score += 12
				matched_terms++
			} else if server_lower.contains(term) {
				score += 8
				matched_terms++
			} else if summary_lower.contains(term) || desc_lower.contains(term) {
				score += 5
				matched_terms++
			}
		}
		if terms.len > 1 && matched_terms == terms.len {
			score += 15
		}
		if score > 0 {
			scored << MCPLazyScoredEntry{
				index: idx
				score: score
			}
		}
	}
	scored.sort_with_compare(fn [catalog] (a &MCPLazyScoredEntry, b &MCPLazyScoredEntry) int {
		if a.score != b.score {
			return if a.score > b.score { -1 } else { 1 }
		}
		return compare_strings(catalog.entries[a.index].provider_name,
			catalog.entries[b.index].provider_name)
	})
	mut matches := []MCPLazySearchMatch{cap: if scored.len < effective_limit {
		scored.len
	} else {
		effective_limit
	}}
	for item in scored {
		if matches.len >= effective_limit {
			break
		}
		entry := catalog.entries[item.index]
		matches << MCPLazySearchMatch{
			tool_name:   entry.provider_name
			server_name: entry.server_name
			native_name: entry.native_name
			summary:     entry.summary
			hydrated:    catalog.hydrated[entry.provider_name]
		}
	}
	return MCPLazySearchResult{
		query:       query.trim_space()
		total_tools: catalog.entries.len
		matches:     matches
	}
}

fn execute_mcp_search_tools(catalog MCPLazyCatalog, raw_arguments string) string {
	fields := json2.decode[map[string]json2.Any](raw_arguments) or {
		return encode_agent_tool_error('Tool arguments must be a JSON object.')
	}
	query := string_tool_argument(fields, 'query') or { '' }
	server := string_tool_argument(fields, 'server') or { '' }
	mut limit := mcp_lazy_search_default_limit
	if raw_limit := fields['limit'] {
		match raw_limit {
			int { limit = raw_limit }
			i64 { limit = int(raw_limit) }
			f64 { limit = int(raw_limit) }
			string {
				limit = strconv.atoi(raw_limit.trim_space()) or { mcp_lazy_search_default_limit }
			}
			else {}
		}
	}
	result := catalog.search(query, server, limit)
	return json2.encode(result)
}

fn execute_mcp_describe_tool(mut catalog MCPLazyCatalog, raw_arguments string) (string, []string) {
	fields := json2.decode[map[string]json2.Any](raw_arguments) or {
		return encode_agent_tool_error('Tool arguments must be a JSON object.'), []string{}
	}
	mut requested := []string{}
	if single := string_tool_argument(fields, 'tool_name') {
		trimmed := single.trim_space()
		if trimmed.len > 0 {
			requested << trimmed
		}
	}
	if batch_val := fields['tool_names'] {
		if batch_val is []json2.Any {
			for item in batch_val as []json2.Any {
				if item is string {
					trimmed := (item as string).trim_space()
					if trimmed.len > 0 && trimmed !in requested {
						requested << trimmed
					}
				}
			}
		}
	}
	if requested.len == 0 {
		return encode_agent_tool_error('Provide `tool_name` or `tool_names` with at least one MCP tool name.'), []string{}
	}
	if requested.len > mcp_lazy_describe_max_batch {
		requested = requested[..mcp_lazy_describe_max_batch].clone()
	}
	mut described := []MCPLazyDescribedTool{cap: requested.len}
	mut not_found := []string{}
	mut newly_hydrated := []string{}
	mut seen_resolved := map[string]bool{}
	for name in requested {
		idx := catalog.resolve_entry_index(name) or {
			not_found << name
			continue
		}
		entry := catalog.entries[idx]
		if seen_resolved[entry.provider_name] {
			continue
		}
		seen_resolved[entry.provider_name] = true
		if catalog.mark_hydrated(entry.provider_name) {
			newly_hydrated << entry.provider_name
		}
		described << MCPLazyDescribedTool{
			tool_name:    entry.provider_name
			plugin_name:  entry.plugin_name
			server_name:  entry.server_name
			native_name:  entry.native_name
			description:  entry.definition.description
			input_schema: entry.definition.raw_parameters
			hydrated:     true
		}
	}
	payload := MCPLazyDescribeResult{
		tools:          described
		not_found:      not_found
		hydrated_count: catalog.hydrated.len
		total_tools:    catalog.entries.len
	}
	return json2.encode(payload), newly_hydrated
}

// mcp_tool_definitions_json_bytes approximates the serialized JSON payload size
// of tool definitions sent to LLM providers (including raw JSON Schemas).
fn mcp_tool_definitions_json_bytes(tools []AgentToolDefinition) int {
	mut total := 2 // []
	for idx, tool in tools {
		if idx > 0 {
			total++
		}
		params_json := if tool.raw_parameters.len > 0 {
			tool.raw_parameters
		} else {
			json2.encode(tool.parameters)
		}
		total += json2.encode(tool.name).len + json2.encode(tool.description).len + params_json.len +
			48
	}
	return total
}
