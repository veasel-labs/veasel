module main

import context as vcontext
import json2
import os

fn sample_rich_mcp_schema(server string, action string) string {
	return '{"type":"object","properties":{"workspace_id":{"type":"string","description":"Unique identifier of the target ${server} workspace or organization."},"resource_id":{"type":"string","description":"Primary resource identifier for ${action} operations."},"filter":{"type":"object","description":"Structured filter predicates for ${action}.","properties":{"status":{"type":"string","enum":["open","closed","pending","archived"]},"assignee":{"type":"string","description":"Optional user handle or email."},"labels":{"type":"array","items":{"type":"string"},"description":"Filter by matching label names."},"updated_after":{"type":"string","description":"ISO-8601 timestamp lower bound."}}},"options":{"type":"object","description":"Execution and pagination options.","properties":{"limit":{"type":"integer","description":"Maximum items to return per page."},"cursor":{"type":"string","description":"Opaque pagination cursor."},"dry_run":{"type":"boolean","description":"Validate parameters without mutating state."},"include_metadata":{"type":"boolean","description":"Include audit timestamps and revision hashes."}}}},"required":["workspace_id","resource_id"]}'
}

fn build_sample_mcp_catalog_fixture(count int) ([]AgentToolDefinition, map[string]PluginMCPToolBinding) {
	servers := ['github', 'linear', 'postgres']
	verbs := [
		'list_items',
		'get_item',
		'create_item',
		'update_item',
		'delete_item',
		'search_records',
		'add_comment',
		'list_comments',
		'assign_owner',
		'export_report',
	]
	mut defs := []AgentToolDefinition{cap: count}
	mut bindings := map[string]PluginMCPToolBinding{}
	for idx in 0 .. count {
		server := servers[idx % servers.len]
		verb := verbs[(idx / servers.len) % verbs.len]
		suffix := idx / (servers.len * verbs.len)
		native_name := if suffix == 0 {
			'${server}_${verb}'
		} else {
			'${server}_${verb}_${suffix}'
		}
		provider_name := 'mcp__plug__${server}__${native_name}'
		defs << AgentToolDefinition{
			name:           provider_name
			description:    'Untrusted plugin metadata: Perform ${verb.replace('_', ' ')} against ${server} resources with structured filters and audit metadata.\nSecond line with verbose usage notes that should not appear in compact directory.'
			raw_parameters: sample_rich_mcp_schema(server, native_name)
		}
		bindings[provider_name] = PluginMCPToolBinding{
			connection_index: idx % servers.len
			native_name:      native_name
			plugin_name:      'plug'
			server_name:      server
		}
	}
	return defs, bindings
}

fn test_mcp_lazy_discovery_config_parsing() {
	default_cfg := mcp_lazy_discovery_config_from('', '')
	assert default_cfg.enabled
	assert !default_cfg.always
	assert default_cfg.threshold == 8
	assert !default_cfg.should_activate(0)
	assert !default_cfg.should_activate(8)
	assert default_cfg.should_activate(9)

	custom_cfg := mcp_lazy_discovery_config_from('', '12')
	assert custom_cfg.enabled
	assert custom_cfg.threshold == 12
	assert !custom_cfg.should_activate(12)
	assert custom_cfg.should_activate(13)

	zero_cfg := mcp_lazy_discovery_config_from('', '0')
	assert zero_cfg.enabled
	assert !zero_cfg.should_activate(0)
	assert zero_cfg.should_activate(1)

	always_cfg := mcp_lazy_discovery_config_from('always', '20')
	assert always_cfg.enabled
	assert always_cfg.always
	assert always_cfg.should_activate(1)
	assert !always_cfg.should_activate(0)

	off_mode := mcp_lazy_discovery_config_from('off', '4')
	assert !off_mode.enabled
	assert !off_mode.should_activate(30)

	off_thresh := mcp_lazy_discovery_config_from('', '-1')
	assert !off_thresh.enabled
	assert !off_thresh.should_activate(30)

	invalid_thresh := mcp_lazy_discovery_config_from('', 'not-a-number')
	assert invalid_thresh.enabled
	assert invalid_thresh.threshold == 8
}

fn test_mcp_lazy_discovery_backward_compatibility_at_or_below_threshold() {
	defs, bindings := build_sample_mcp_catalog_fixture(8)
	cfg := mcp_lazy_discovery_config_from('', '8')
	catalog := new_mcp_lazy_catalog(defs, bindings, cfg, [])
	assert !catalog.active

	projected := catalog.projected_tools()
	assert projected.len == 8
	names := projected.map(it.name)
	assert mcp_lazy_tool_describe_name !in names
	assert mcp_lazy_tool_search_name !in names
	for def in defs {
		assert def.name in names
	}

	// Also verify disabled mode with 30 tools keeps full backward compatibility.
	defs30, bindings30 := build_sample_mcp_catalog_fixture(30)
	disabled_catalog := new_mcp_lazy_catalog(defs30, bindings30, mcp_lazy_discovery_config_from('off',
		'8'), [])
	assert !disabled_catalog.active
	assert disabled_catalog.projected_tools().len == 30
}

fn test_mcp_lazy_discovery_30_tool_catalog_reduces_payload_by_at_least_70_percent() {
	defs, bindings := build_sample_mcp_catalog_fixture(30)
	cfg := mcp_lazy_discovery_config_from('', '8')
	catalog := new_mcp_lazy_catalog(defs, bindings, cfg, [])
	assert catalog.active

	full_bytes := mcp_tool_definitions_json_bytes(defs)
	projected := catalog.projected_tools()
	assert projected.len == 2
	assert projected[0].name == mcp_lazy_tool_search_name
	assert projected[1].name == mcp_lazy_tool_describe_name

	lazy_bytes := mcp_tool_definitions_json_bytes(projected)
	reduction_pct := f64(full_bytes - lazy_bytes) * 100.0 / f64(full_bytes)
	assert full_bytes > 25_000
	assert lazy_bytes < full_bytes
	assert reduction_pct >= 70.0, 'expected >=70% reduction, got ${reduction_pct:.1f}% (full=${full_bytes}, lazy=${lazy_bytes})'

	// Compact directory lists servers and 1-line summaries without schema bloat.
	directory := catalog.format_compact_directory()
	assert directory.contains('[github]')
	assert directory.contains('[linear]')
	assert directory.contains('[postgres]')
	assert !directory.contains('Second line with verbose usage notes')
	assert !directory.contains('workspace_id')
}

fn test_mcp_lazy_search_and_hydration_lifecycle() {
	defs, bindings := build_sample_mcp_catalog_fixture(30)
	mut catalog := new_mcp_lazy_catalog(defs, bindings, mcp_lazy_discovery_config_from('',
		'8'), [])
	assert catalog.active
	assert catalog.projected_tools().len == 2

	// Search by keyword + server filter.
	search_raw := execute_mcp_search_tools(catalog, '{"query":"search records","server":"postgres","limit":5}')
	search_res := json2.decode[MCPLazySearchResult](search_raw) or { panic(err) }
	assert search_res.total_tools == 30
	assert search_res.matches.len >= 1
	assert search_res.matches[0].server_name == 'postgres'
	assert search_res.matches[0].native_name == 'postgres_search_records'
	assert !search_res.matches[0].hydrated

	// Hydrate single tool via server:native_name alias.
	describe_raw, newly_hydrated := execute_mcp_describe_tool(mut catalog, '{"tool_name":"postgres:postgres_search_records"}')
	describe_res := json2.decode[MCPLazyDescribeResult](describe_raw) or { panic(err) }
	assert describe_res.tools.len == 1
	assert describe_res.not_found.len == 0
	assert describe_res.hydrated_count == 1
	assert newly_hydrated == ['mcp__plug__postgres__postgres_search_records']
	assert describe_res.tools[0].input_schema.contains('"workspace_id"')
	assert describe_res.tools[0].hydrated

	// Projected tools now include the 2 discovery tools + 1 hydrated full schema.
	projected_after_one := catalog.projected_tools()
	assert projected_after_one.len == 3
	assert projected_after_one[2].name == 'mcp__plug__postgres__postgres_search_records'
	assert projected_after_one[2].raw_parameters.contains('"workspace_id"')

	// Search now reflects hydrated=true.
	search_after := json2.decode[MCPLazySearchResult](execute_mcp_search_tools(catalog,
		'{"query":"postgres_search_records"}')) or { panic(err) }
	assert search_after.matches.len >= 1
	assert search_after.matches[0].hydrated

	// Batch hydrate 2 more tools + 1 unknown tool.
	batch_raw, batch_new := execute_mcp_describe_tool(mut catalog, '{"tool_names":["mcp__plug__github__github_create_item","linear_add_comment","nonexistent_tool"]}')
	batch_res := json2.decode[MCPLazyDescribeResult](batch_raw) or { panic(err) }
	assert batch_res.tools.len == 2
	assert batch_res.not_found == ['nonexistent_tool']
	assert batch_res.hydrated_count == 3
	assert batch_new.len == 2
	assert catalog.projected_tools().len == 5

	// Re-describing an already hydrated tool reports no new hydrations.
	_, repeat_new := execute_mcp_describe_tool(mut catalog, '{"tool_name":"mcp__plug__github__github_create_item"}')
	assert repeat_new.len == 0
}

fn test_mcp_lazy_policy_and_runtime_dispatch() {
	assert execution_tool_class(mcp_lazy_tool_describe_name) == 'read'
	assert execution_tool_class(mcp_lazy_tool_search_name) == 'read'
	assert agent_tool_is_readonly_exploration(mcp_lazy_tool_describe_name)
	assert agent_tool_is_readonly_exploration(mcp_lazy_tool_search_name)

	defs, bindings := build_sample_mcp_catalog_fixture(12)
	assert !agent_tool_may_mutate_workspace(mcp_lazy_tool_describe_name, bindings)
	assert !agent_tool_may_mutate_workspace(mcp_lazy_tool_search_name, bindings)

	temp_dir := os.join_path(os.temp_dir(), 'veasel-lazy-mcp-test-${os.getpid()}')
	os.mkdir_all(temp_dir) or { panic(err) }
	defer {
		os.rmdir_all(temp_dir) or {}
	}
	store := open_store(os.join_path(temp_dir, 'veasel.db')) or { panic(err) }
	defer {
		store.close() or {}
	}
	app := new_app(store, os.join_path(temp_dir, 'plugins'))

	mut catalog := new_mcp_lazy_catalog(defs, bindings, mcp_lazy_discovery_config_from('',
		'8'), [])
	mut skill_context := SessionSkillContext{}
	mut connections := []PluginMCPConnection{}
	mut read_paths := map[string]bool{}
	mut inspected := map[string]bool{}
	mut turn_ctx := vcontext.background()
	policy := ExecutionPolicyTurn{
		mode:        .ask
		interactive: true
	}

	calls := [
		ProviderToolCall{
			id:       'call-search'
			function: ProviderFunctionCall{
				name:      mcp_lazy_tool_search_name
				arguments: '{"query":"github","limit":3}'
			}
		},
		ProviderToolCall{
			id:       'call-describe'
			function: ProviderFunctionCall{
				name:      mcp_lazy_tool_describe_name
				arguments: '{"tool_name":"mcp__plug__github__github_list_items"}'
			}
		},
	]
	results := execute_agent_tool_batch_with_mcp_catalog(app, mut turn_ctx, temp_dir,
		'sess-lazy-1', 'op-1', calls, mut skill_context, bindings, mut connections, mut catalog,
		policy, mut read_paths, mut inspected, map[string]string{}) or { panic(err) }
	assert results.len == 2
	assert results[0].contains('mcp__plug__github__')
	described_batch := json2.decode[MCPLazyDescribeResult](results[1]) or { panic(err) }
	assert described_batch.tools.len == 1
	assert described_batch.tools[0].tool_name == 'mcp__plug__github__github_list_items'
	assert described_batch.tools[0].input_schema.contains('"workspace_id"')

	// Verify session registry persisted hydration for subsequent turns.
	persisted := app.mcp_lazy_hydrated_tools('sess-lazy-1')
	assert persisted == ['mcp__plug__github__github_list_items']

	next_turn_catalog := new_mcp_lazy_catalog(defs, bindings, mcp_lazy_discovery_config_from('',
		'8'), persisted)
	assert next_turn_catalog.active
	assert next_turn_catalog.projected_tools().len == 3

	// Verify explicit execution policy deny rule blocks mcp_describe_tool.
	deny_policy := ExecutionPolicyTurn{
		mode:        .ask
		interactive: true
		deny_rules:  ['mcp_describe_tool']
	}
	denied_res := execute_agent_tool_if_allowed_with_mcp_catalog(app, mut turn_ctx, temp_dir,
		'sess-lazy-1', 'op-2', calls[1], mut skill_context, bindings, mut connections,
		mut catalog, deny_policy) or { panic(err) }
	assert denied_res.contains('denied by execution policy')
}
