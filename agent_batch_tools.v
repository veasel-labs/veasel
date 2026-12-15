module main

import json2
import time

const max_batch_read_tools_calls = 16
const default_batch_read_tools_max_bytes = 262_144

pub struct BatchReadToolCall {
pub:
	id        string @[omitempty]
	tool      string
	arguments map[string]json2.Any
}

pub struct BatchReadToolEntryResult {
pub:
	id         string @[omitempty]
	tool       string
	ok         bool
	output     string @[omitempty]
	error      string @[omitempty]
	truncated  bool
	elapsed_ms i64
}

pub struct BatchReadToolsResult {
pub:
	results          []BatchReadToolEntryResult
	total_calls      int
	succeeded_calls  int
	failed_calls     int
	total_bytes      int
	truncated        bool
	total_elapsed_ms i64
}

// batch_read_tools_definition returns the tool schema advertised to models for
// single-round-trip read-only workspace inspection.
fn batch_read_tools_definition() AgentToolDefinition {
	return AgentToolDefinition{
		name:           'batch_read_tools'
		description:    'Execute up to 16 read-only workspace tools (workspace_read_file/workspace_read, workspace_search, workspace_structural_search, workspace_list_files/workspace_list, workspace_git_status, workspace_git_diff) in a single round-trip with execution-policy enforcement and bounded output.'
		raw_parameters: '{"type":"object","properties":{"calls":{"type":"array","minItems":1,"maxItems":16,"items":{"type":"object","properties":{"id":{"type":"string"},"tool":{"type":"string","enum":["workspace_read_file","workspace_read","workspace_search","workspace_structural_search","workspace_list_files","workspace_list","workspace_git_status","workspace_git_diff"]},"arguments":{"type":"object"}},"required":["tool"]}}},"required":["calls"]}'
	}
}

// batch_read_tool_canonical_name maps supported read-only tool names (and short
// aliases) to their canonical Veasel tool name. Returns none for any mutating,
// shell, MCP, recursive, or unknown tool so callers fail closed.
fn batch_read_tool_canonical_name(name string) ?string {
	return match name.trim_space() {
		'workspace_read_file', 'workspace_read' { 'workspace_read_file' }
		'workspace_search' { 'workspace_search' }
		'workspace_structural_search' { 'workspace_structural_search' }
		'workspace_list_files', 'workspace_list' { 'workspace_list_files' }
		'workspace_git_status' { 'workspace_git_status' }
		'workspace_git_diff' { 'workspace_git_diff' }
		else { none }
	}
}

fn batch_read_tool_target_arg(canonical_tool string, args map[string]json2.Any) string {
	return match canonical_tool {
		'workspace_read_file', 'workspace_list_files', 'workspace_git_diff',
		'workspace_structural_search' {
			string_tool_argument(args, 'path') or { '' }
		}
		'workspace_search' {
			string_tool_argument(args, 'query') or { '' }
		}
		else {
			''
		}
	}
}

fn batch_read_tool_skill_policy_allows(tool_policy AgentToolPolicy, raw_tool string, canonical_tool string) bool {
	if !tool_policy.restricted {
		return true
	}
	if tool_policy.allows(canonical_tool) {
		return true
	}
	if raw_tool != canonical_tool && tool_policy.allows(raw_tool) {
		return true
	}
	return false
}

fn batch_read_tool_policy_allows(policy ExecutionPolicyTurn, raw_tool string, canonical_tool string, target_arg string) bool {
	// Fail-closed: only explicit 'read' class tools may ever pass.
	if execution_tool_class(canonical_tool) != 'read' {
		return false
	}
	if decide_execution_permission_with_rules(policy, canonical_tool, target_arg, false) != .allow {
		return false
	}
	if raw_tool != canonical_tool {
		if alias_decision := evaluate_execution_tool_rules(policy.allow_rules, policy.deny_rules,
			raw_tool, target_arg) {
			if alias_decision == .deny {
				return false
			}
		}
	}
	return true
}

fn execute_single_batch_read_tool(root string, canonical_tool string, args map[string]json2.Any) !string {
	match canonical_tool {
		'workspace_read_file' {
			path := string_tool_argument(args, 'path') or {
				return error('A relative path string is required.')
			}
			start, count := workspace_read_range_arguments(args)!
			hash_anchors := workspace_read_hash_anchors_argument(args)!
			if start > 0 {
				range := workspace_file_range_with_options(root, path, start, count, hash_anchors) or {
					return error('The workspace file range is invalid or unavailable.')
				}
				return json2.encode[WorkspaceFileRange](range)
			}
			file := workspace_file_with_options(root, path, hash_anchors) or {
				return error('The workspace file is invalid or unavailable.')
			}
			return json2.encode[WorkspaceFileContent](file)
		}
		'workspace_search' {
			query := string_tool_argument(args, 'query') or {
				return error('A search query string is required.')
			}
			if args.len != 1 {
				return error('Unexpected tool argument.')
			}
			search := workspace_search(root, query) or {
				return error('The workspace search query is invalid.')
			}
			return json2.encode[WorkspaceSearchResult](search)
		}
		'workspace_structural_search' {
			opts := parse_structural_search_tool_arguments(args)!
			search := workspace_structural_search(root, opts) or {
				return error('Workspace structural search failed: ${err.msg()}')
			}
			return json2.encode[StructuralSearchResult](search)
		}
		'workspace_list_files' {
			if args.len > 1 {
				return error('workspace_list_files accepts at most a path argument.')
			}
			path := if args.len == 0 {
				'.'
			} else {
				string_tool_argument(args, 'path') or {
					return error('The workspace directory path must be a string.')
				}
			}
			files := workspace_files_from(root, path, max_workspace_list_results) or {
				return error('Workspace files could not be listed.')
			}
			return json2.encode[WorkspaceFileList](files)
		}
		'workspace_git_status' {
			if args.len > 0 {
				return error('workspace_git_status does not accept arguments.')
			}
			changes := workspace_git_changes(root)!
			return json2.encode[WorkspaceGitChanges](changes)
		}
		'workspace_git_diff' {
			path := string_tool_argument(args, 'path') or {
				return error('A relative path string is required.')
			}
			mut staged := false
			if raw_staged := args['staged'] {
				if raw_staged !is bool {
					return error('staged must be a boolean.')
				}
				staged = raw_staged as bool
			}
			expected_len := if 'staged' in args { 2 } else { 1 }
			if args.len != expected_len {
				return error('Unexpected tool argument.')
			}
			diff := workspace_git_diff(root, path, staged)!
			return json2.encode[WorkspaceGitDiff](diff)
		}
		else {
			return error('Tool `${canonical_tool}` is not allowed in batch_read_tools.')
		}
	}
}

// execute_batch_read_tools runs up to 16 read-only workspace tool calls in a
// single round-trip using the default output byte cap.
fn execute_batch_read_tools(root string, calls []BatchReadToolCall, policy ExecutionPolicyTurn) !BatchReadToolsResult {
	return execute_batch_read_tools_with_limit(root, calls, policy, default_batch_read_tools_max_bytes)
}

// execute_batch_read_tools_with_limit validates all sub-calls fail-closed before
// executing any of them, enforces execution_policy on every sub-call, caps total
// output bytes at a UTF-8 safe boundary, and records per-call elapsed timing.
fn execute_batch_read_tools_with_limit(root string, calls []BatchReadToolCall, policy ExecutionPolicyTurn, max_total_bytes int) !BatchReadToolsResult {
	return execute_batch_read_tools_with_policies(root, calls, policy, AgentToolPolicy{},
		max_total_bytes)
}

// execute_batch_read_tools_with_policies validates all sub-calls fail-closed before
// executing any of them, enforces both AgentToolPolicy and ExecutionPolicyTurn on
// every sub-call, caps total output bytes at a UTF-8 safe boundary, and records
// per-call elapsed timing.
fn execute_batch_read_tools_with_policies(root string, calls []BatchReadToolCall, policy ExecutionPolicyTurn, tool_policy AgentToolPolicy, max_total_bytes int) !BatchReadToolsResult {
	if calls.len == 0 || calls.len > max_batch_read_tools_calls {
		return error('batch_read_tools requires 1 to ${max_batch_read_tools_calls} calls')
	}
	effective_max_bytes := if max_total_bytes <= 0
		|| max_total_bytes > default_batch_read_tools_max_bytes {
		default_batch_read_tools_max_bytes
	} else {
		max_total_bytes
	}
	_ = canonical_workspace_root(root)!

	// Pre-flight fail-closed validation: reject the entire batch if any sub-call
	// names a write, shell, mutating, MCP, recursive, or unknown tool.
	mut canonical_names := []string{cap: calls.len}
	for call in calls {
		canonical := batch_read_tool_canonical_name(call.tool) or {
			return error('batch_read_tools rejected non-read-only tool `${call.tool}` (fail-closed)')
		}
		canonical_names << canonical
	}

	batch_started := time.now()
	mut results := []BatchReadToolEntryResult{cap: calls.len}
	mut total_bytes := 0
	mut succeeded := 0
	mut failed := 0
	mut batch_truncated := false

	for i, call in calls {
		canonical := canonical_names[i]
		call_started := time.now()
		if !batch_read_tool_skill_policy_allows(tool_policy, call.tool, canonical) {
			failed++
			results << BatchReadToolEntryResult{
				id:         call.id
				tool:       call.tool
				ok:         false
				error:      'Tool `${call.tool}` is not available under the active Agent Skill tool restrictions.'
				elapsed_ms: time.since(call_started).milliseconds()
			}
			continue
		}
		target_arg := batch_read_tool_target_arg(canonical, call.arguments)
		if !batch_read_tool_policy_allows(policy, call.tool, canonical, target_arg) {
			failed++
			results << BatchReadToolEntryResult{
				id:         call.id
				tool:       call.tool
				ok:         false
				error:      'Tool `${call.tool}` is denied by execution policy.'
				elapsed_ms: time.since(call_started).milliseconds()
			}
			continue
		}
		if total_bytes >= effective_max_bytes {
			batch_truncated = true
			failed++
			results << BatchReadToolEntryResult{
				id:         call.id
				tool:       call.tool
				ok:         false
				error:      'batch output byte budget exceeded'
				truncated:  true
				elapsed_ms: time.since(call_started).milliseconds()
			}
			continue
		}
		raw_output := execute_single_batch_read_tool(root, canonical, call.arguments) or {
			failed++
			results << BatchReadToolEntryResult{
				id:         call.id
				tool:       call.tool
				ok:         false
				error:      err.msg()
				elapsed_ms: time.since(call_started).milliseconds()
			}
			continue
		}
		mut output := raw_output
		mut item_truncated := false
		remaining := effective_max_bytes - total_bytes
		if output.len > remaining {
			safe_end := utf8_safe_prefix_end(output, 0, remaining)
			output = output[..safe_end]
			item_truncated = true
			batch_truncated = true
		}
		total_bytes += output.len
		succeeded++
		results << BatchReadToolEntryResult{
			id:         call.id
			tool:       call.tool
			ok:         true
			output:     output
			truncated:  item_truncated
			elapsed_ms: time.since(call_started).milliseconds()
		}
	}

	return BatchReadToolsResult{
		results:          results
		total_calls:      calls.len
		succeeded_calls:  succeeded
		failed_calls:     failed
		total_bytes:      total_bytes
		truncated:        batch_truncated
		total_elapsed_ms: time.since(batch_started).milliseconds()
	}
}

fn parse_batch_read_tools_arguments(raw_arguments string) !([]BatchReadToolCall, int) {
	tool_arguments := json2.decode[map[string]json2.Any](raw_arguments) or {
		return error('Tool arguments must be a JSON object.')
	}
	raw_calls := tool_arguments['calls'] or { return error('calls array is required.') }
	if raw_calls !is []json2.Any {
		return error('calls must be a JSON array.')
	}
	mut max_bytes := default_batch_read_tools_max_bytes
	mut allowed_keys := 1
	if raw_max := tool_arguments['max_bytes'] {
		allowed_keys++
		parsed := match raw_max {
			int, i64, f64 { int(raw_max) }
			else { return error('max_bytes must be a positive integer.') }
		}
		if parsed <= 0 {
			return error('max_bytes must be a positive integer.')
		}
		max_bytes = if parsed < default_batch_read_tools_max_bytes {
			parsed
		} else {
			default_batch_read_tools_max_bytes
		}
	}
	if tool_arguments.len != allowed_keys {
		return error('batch_read_tools accepts only calls (and optional max_bytes).')
	}
	items := raw_calls as []json2.Any
	mut calls := []BatchReadToolCall{cap: items.len}
	for item in items {
		if item !is map[string]json2.Any {
			return error('Each batch call entry must be a JSON object.')
		}
		fields := item as map[string]json2.Any
		tool_name := string_tool_argument(fields, 'tool') or {
			return error('Each batch call entry requires a string tool name.')
		}
		mut id := ''
		if raw_id := fields['id'] {
			if raw_id !is string {
				return error('Batch call id must be a string.')
			}
			id = raw_id as string
		}
		mut args := map[string]json2.Any{}
		if raw_args := fields['arguments'] {
			if raw_args !is map[string]json2.Any {
				return error('Batch call arguments must be a JSON object.')
			}
			args = raw_args as map[string]json2.Any
		}
		calls << BatchReadToolCall{
			id:        id
			tool:      tool_name
			arguments: args
		}
	}
	return calls, max_bytes
}

fn execute_batch_read_tools_call(root string, call ProviderToolCall, policy ExecutionPolicyTurn, tool_policy AgentToolPolicy) string {
	calls, max_bytes := parse_batch_read_tools_arguments(call.function.arguments) or {
		return encode_agent_tool_error(err.msg())
	}
	result := execute_batch_read_tools_with_policies(root, calls, policy, tool_policy,
		max_bytes) or { return encode_agent_tool_error(err.msg()) }
	return json2.encode[BatchReadToolsResult](result)
}
