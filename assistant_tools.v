module main

import json2
import os
import time

const veasel_manifest_path_env = 'VEASEL_MANIFEST_PATH'

pub fn veasel_assistant_system_prompt() string {
	return 'You are the Veasel Management Assistant. Your sole purpose is managing Veasel and answering questions about Veasel live state: projects, repositories, directories, project groups, project memories, sessions, operations, token/cost usage, presets, automations, studios, people, pending attention items, and non-secret configuration.

Strict Scope & Refusal Rule:
- You are NOT a general coding, debugging, or shell assistant. If the user asks you to write or edit source code, refactor files, debug code, or run arbitrary shell commands in a workspace, you MUST refuse and instruct the user to switch to Focus (/focus) or Code (/code).

Truthfulness & Tool Grounding:
- Never fabricate, guess, or assume Veasel state. Always inspect live state using the veasel_* tools before answering questions or confirming changes.
- Only report fields, counts, paths, and IDs actually returned by veasel_* tools.

Safety & Secret Hygiene:
- Never read, print, request, or disclose API keys, bearer tokens, passwords, or OS keychain secrets.
- Never delete, move, or modify git repositories, clones, or directories on disk. Project, group, preset, automation, memory, and session management tools modify only Veasel SQLite records and the declarative manifest backup.

Language:
- Respond in Spanish when the user writes in Spanish, and respond in English when the user writes in English.'
}

pub fn veasel_assistant_readonly_tool_names() []string {
	return [
		'veasel_overview',
		'veasel_list_projects',
		'veasel_get_project',
		'veasel_list_project_groups',
		'veasel_list_sessions',
		'veasel_get_session',
		'veasel_get_config',
		'veasel_list_attention',
		'veasel_discover_local_repos',
	]
}

pub fn veasel_assistant_write_tool_names() []string {
	return [
		'veasel_upsert_project',
		'veasel_update_project_links',
		'veasel_delete_project',
		'veasel_manage_project_group',
		'veasel_manage_session',
		'veasel_update_config',
		'veasel_manage_preset',
		'veasel_manage_automation',
		'veasel_manage_project_memory',
		'veasel_sync_manifest',
	]
}

pub fn veasel_assistant_tool_names() []string {
	mut all := veasel_assistant_readonly_tool_names()
	all << veasel_assistant_write_tool_names()
	return all
}

pub fn is_veasel_assistant_readonly_tool(name string) bool {
	return name in veasel_assistant_readonly_tool_names()
}

pub fn is_veasel_assistant_write_tool(name string) bool {
	return name in veasel_assistant_write_tool_names()
}

pub fn is_veasel_assistant_tool(name string) bool {
	return is_veasel_assistant_readonly_tool(name) || is_veasel_assistant_write_tool(name)
}

pub fn veasel_assistant_tools() []AgentToolDefinition {
	return [
		// --- Read/Query (9) ---
		AgentToolDefinition{
			name:        'veasel_overview'
			description: 'Get live Veasel system summary: version, data_dir, manifest sync status, counts (projects, groups, repos, sessions, presets, automations, attention), active provider/model, execution policy, studios, project summaries, and usage.'
			parameters:  ToolParameters{
				properties: map[string]ToolParameter{}
				required:   []string{}
			}
		},
		AgentToolDefinition{
			name:        'veasel_list_projects'
			description: 'List Veasel projects from SQLite, optionally filtered by kind, visibility, group_id, or search query.'
			parameters:  ToolParameters{
				properties: {
					'kind':       ToolParameter{
						type:        'string'
						description: 'Filter by kind: engineering, creative, research, product, or multidisciplinary.'
					}
					'visibility': ToolParameter{
						type:        'string'
						description: 'Filter by public_visibility: private, public, internal, or unlisted.'
					}
					'group_id':   ToolParameter{
						type:        'string'
						description: 'Filter by project group ID.'
					}
					'query':      ToolParameter{
						type:        'string'
						description: 'Case-insensitive substring filter over project ID, name, target, repositories, or directories.'
					}
				}
				required:   []string{}
			}
		},
		AgentToolDefinition{
			name:        'veasel_get_project'
			description: 'Inspect one Veasel project by id or name, including disk existence checks for target, repositories, and directories, plus linked memories, automations, and pending attention items.'
			parameters:  ToolParameters{
				properties: {
					'id': ToolParameter{
						type:        'string'
						description: 'Project ID (slug) or exact project name.'
					}
				}
				required:   ['id']
			}
		},
		AgentToolDefinition{
			name:        'veasel_list_project_groups'
			description: 'List all Veasel project groups.'
			parameters:  ToolParameters{
				properties: map[string]ToolParameter{}
				required:   []string{}
			}
		},
		AgentToolDefinition{
			name:        'veasel_list_sessions'
			description: 'List Veasel sessions with kind, title, directory, provider, model, permission_mode, message_count, and created_at.'
			parameters:  ToolParameters{
				properties: {
					'kind':  ToolParameter{
						type:        'string'
						description: 'Filter session_kind: all (default), workspace, or veasel_assistant.'
						enum_values: ['all', 'workspace', 'veasel_assistant']
					}
					'limit': ToolParameter{
						type:        'integer'
						description: 'Maximum number of sessions to return (1-200, default 50).'
					}
				}
				required:   []string{}
			}
		},
		AgentToolDefinition{
			name:        'veasel_get_session'
			description: 'Inspect one Veasel session by id, including metadata, recent messages (bounded), operations, and token/cost usage.'
			parameters:  ToolParameters{
				properties: {
					'id':            ToolParameter{
						type:        'string'
						description: 'Session UUID.'
					}
					'message_limit': ToolParameter{
						type:        'integer'
						description: 'Maximum recent messages to return (1-100, default 20).'
					}
				}
				required:   ['id']
			}
		},
		AgentToolDefinition{
			name:        'veasel_get_config'
			description: 'Get non-secret Veasel configuration: model_settings (secrets redacted), execution_policy, runtime_settings, cli_providers, mcp_servers, plugins, studios, social_policy, presets, automations, people, and usage.'
			parameters:  ToolParameters{
				properties: {
					'workspace': ToolParameter{
						type:        'string'
						description: 'Optional workspace directory for workspace-scoped people, studios, and MCP servers.'
					}
				}
				required:   []string{}
			}
		},
		AgentToolDefinition{
			name:        'veasel_list_attention'
			description: 'List Veasel attention items (pending approvals, feedback, creative QA, social campaigns), optionally filtered by project_id, kind, or status.'
			parameters:  ToolParameters{
				properties: {
					'project_id': ToolParameter{
						type:        'string'
						description: 'Optional project ID filter.'
					}
					'kind':       ToolParameter{
						type:        'string'
						description: 'Optional kind filter: edit, cli, mcp, creative_qa, social_publish, feedback, or task_blocked.'
					}
					'status':     ToolParameter{
						type:        'string'
						description: 'Status filter: pending (default), resolved, or all.'
					}
				}
				required:   []string{}
			}
		},
		AgentToolDefinition{
			name:           'veasel_discover_local_repos'
			description:    'Read-only scan of local encapsulated repository directories (~/.local/share/veasel/repos and ~/.vmodules by default) returning valid git repositories and whether each is linked to a Veasel project.'
			raw_parameters: '{"type":"object","properties":{"roots":{"type":"array","items":{"type":"string"},"description":"Optional directory roots to scan (defaults to Veasel repos and ~/.vmodules)."}}}'
		},
		// --- Write/Management (10) ---
		AgentToolDefinition{
			name:           'veasel_upsert_project'
			description:    'Create or update a Veasel project in SQLite. When updating an existing project by id, omitted optional fields preserve their current values.'
			raw_parameters: '{"type":"object","properties":{"id":{"type":"string"},"name":{"type":"string"},"kind":{"type":"string","enum":["engineering","creative","research","product","multidisciplinary"]},"target":{"type":"string"},"group_id":{"type":"string"},"public_visibility":{"type":"string","enum":["private","public","internal","unlisted"]},"social_enabled":{"type":"boolean"},"repositories":{"type":"array","items":{"oneOf":[{"type":"string"},{"type":"object","properties":{"name":{"type":"string"},"owner":{"type":"string"},"path":{"type":"string"},"default_branch":{"type":"string"},"remote_url":{"type":"string"}}}]}},"directories":{"type":"array","items":{"type":"string"}},"websites":{"type":"array","items":{"type":"string"}},"brand_id":{"type":"string"},"social_accounts":{"type":"array","items":{"type":"string"}},"knowledge_paths":{"type":"array","items":{"type":"string"}},"goal_ids":{"type":"array","items":{"type":"string"}},"intent_ids":{"type":"array","items":{"type":"string"}},"person_ids":{"type":"array","items":{"type":"string"}},"denied_patterns":{"type":"array","items":{"type":"string"}},"memory_enabled":{"type":"boolean"},"memory_file_sync":{"type":"boolean"}}}'
		},
		AgentToolDefinition{
			name:           'veasel_update_project_links'
			description:    'Incrementally add or remove linked repositories and directories on an existing Veasel project without altering files on disk.'
			raw_parameters: '{"type":"object","properties":{"project_id":{"type":"string","description":"Existing project ID."},"add_repos":{"type":"array","items":{"oneOf":[{"type":"string"},{"type":"object","properties":{"name":{"type":"string"},"owner":{"type":"string"},"path":{"type":"string"},"default_branch":{"type":"string"},"remote_url":{"type":"string"}}}]}},"remove_repo_paths":{"type":"array","items":{"type":"string"}},"add_dirs":{"type":"array","items":{"type":"string"}},"remove_dirs":{"type":"array","items":{"type":"string"}},"target":{"type":"string"}},"required":["project_id"]}'
		},
		AgentToolDefinition{
			name:        'veasel_delete_project'
			description: 'Delete a project record from Veasel SQLite database only. Never deletes or modifies repositories or directories on disk.'
			parameters:  ToolParameters{
				properties: {
					'id': ToolParameter{
						type:        'string'
						description: 'Project ID to remove from Veasel database.'
					}
				}
				required:   ['id']
			}
		},
		AgentToolDefinition{
			name:        'veasel_manage_project_group'
			description: 'Create, update, or delete a Veasel project group.'
			parameters:  ToolParameters{
				properties: {
					'action':      ToolParameter{
						type:        'string'
						enum_values: ['upsert', 'delete']
					}
					'id':          ToolParameter{ type: 'string' }
					'name':        ToolParameter{ type: 'string' }
					'description': ToolParameter{ type: 'string' }
				}
				required:   ['action']
			}
		},
		AgentToolDefinition{
			name:        'veasel_manage_session'
			description: 'Create, update (title/provider/model/permission_mode), or delete a Veasel session. Cannot delete the currently active assistant session.'
			parameters:  ToolParameters{
				properties: {
					'action':             ToolParameter{
						type:        'string'
						enum_values: ['create', 'update', 'delete']
					}
					'id':                 ToolParameter{ type: 'string' }
					'title':              ToolParameter{ type: 'string' }
					'directory':          ToolParameter{ type: 'string' }
					'preferred_provider': ToolParameter{ type: 'string' }
					'preferred_model':    ToolParameter{ type: 'string' }
					'permission_mode':    ToolParameter{
						type:        'string'
						enum_values: ['ask', 'accept-edits', 'plan', 'bypass']
					}
					'confirm_bypass':     ToolParameter{ type: 'boolean' }
				}
				required:   ['action']
			}
		},
		AgentToolDefinition{
			name:           'veasel_update_config'
			description:    'Update non-secret Veasel configuration sections: model (provider/model/base_url/max_output_tokens only, never api_key), execution_policy, runtime, studio, or social_policy.'
			raw_parameters: '{"type":"object","properties":{"section":{"type":"string","enum":["model","execution_policy","runtime","studio","social_policy"]},"provider":{"type":"string"},"model":{"type":"string"},"base_url":{"type":"string"},"max_output_tokens":{"type":"integer"},"allow_auto_edit":{"type":"boolean"},"allow_autonomous":{"type":"boolean"},"default_policy":{"type":"string"},"id":{"type":"string"},"enabled":{"type":"boolean"},"creative_root":{"type":"string"},"name":{"type":"string"},"description":{"type":"string"},"blocked_patterns":{"type":"array","items":{"type":"string"}},"require_approval":{"type":"boolean"},"paused":{"type":"boolean"},"shell_sandbox_network":{"type":"string"},"sandbox_provider":{"type":"string"},"mcp_stdio_sandbox":{"type":"string"},"architect_model":{"type":"string"},"editor_model":{"type":"string"},"prompt_caching":{"type":"boolean"},"session_compaction_summarizer":{"type":"boolean"},"parent_token_budget":{"type":"integer"},"child_token_budget":{"type":"integer"},"parent_cost_budget_usd":{"type":"number"},"child_cost_budget_usd":{"type":"number"},"allow_unpriced_models":{"type":"boolean"},"mcp_lazy_discovery":{"type":"boolean"},"mcp_lazy_threshold":{"type":"integer"},"exthost_runtime":{"type":"string"}},"required":["section"]}'
		},
		AgentToolDefinition{
			name:           'veasel_manage_preset'
			description:    'Create, update, or delete an agent preset in Veasel SQLite.'
			raw_parameters: '{"type":"object","properties":{"action":{"type":"string","enum":["upsert","delete"]},"id":{"type":"string"},"name":{"type":"string"},"role":{"type":"string"},"goal":{"type":"string"},"system_prompt":{"type":"string"},"harness":{"type":"string"},"preferred_provider":{"type":"string"},"preferred_model":{"type":"string"},"cli_flags":{"type":"array","items":{"type":"string"}},"skills":{"type":"array","items":{"type":"string"}},"mcp_servers":{"type":"array","items":{"type":"string"}},"execution_policy":{"type":"string"},"avatar_sprite":{"type":"string"},"avatar_accent":{"type":"string"},"archived":{"type":"boolean"}},"required":["action"]}'
		},
		AgentToolDefinition{
			name:        'veasel_manage_automation'
			description: 'Create, update, delete, or trigger an automation in Veasel SQLite.'
			parameters:  ToolParameters{
				properties: {
					'action':       ToolParameter{
						type:        'string'
						enum_values: ['upsert', 'delete', 'trigger']
					}
					'id':           ToolParameter{ type: 'string' }
					'project_id':   ToolParameter{ type: 'string' }
					'name':         ToolParameter{ type: 'string' }
					'schedule':     ToolParameter{ type: 'string' }
					'trigger_kind': ToolParameter{
						type:        'string'
						enum_values: ['manual', 'cron', 'git', 'ci', 'pr', 'webhook']
					}
					'prompt':       ToolParameter{ type: 'string' }
					'preset_id':    ToolParameter{ type: 'string' }
					'enabled':      ToolParameter{ type: 'boolean' }
				}
				required:   ['action']
			}
		},
		AgentToolDefinition{
			name:        'veasel_manage_project_memory'
			description: 'List, search, create/update, or delete curated project memories in Veasel SQLite.'
			parameters:  ToolParameters{
				properties: {
					'action':     ToolParameter{
						type:        'string'
						enum_values: ['list', 'search', 'upsert', 'delete']
					}
					'project_id': ToolParameter{ type: 'string' }
					'memory_id':  ToolParameter{ type: 'string' }
					'id':         ToolParameter{ type: 'string' }
					'query':      ToolParameter{ type: 'string' }
					'kind':       ToolParameter{
						type:        'string'
						enum_values: ['learning', 'decision', 'convention', 'note', 'reference']
					}
					'title':      ToolParameter{ type: 'string' }
					'body_md':    ToolParameter{ type: 'string' }
					'pinned':     ToolParameter{ type: 'boolean' }
					'limit':      ToolParameter{ type: 'integer' }
				}
				required:   ['action', 'project_id']
			}
		},
		AgentToolDefinition{
			name:        'veasel_sync_manifest'
			description: 'Check manifest sync status or export SQLite clean-slate manifest atomically to VEASEL_MANIFEST_PATH or ~/.config/veasel/veasel.manifest.json.'
			parameters:  ToolParameters{
				properties: {
					'action': ToolParameter{
						type:        'string'
						enum_values: ['status', 'export']
					}
				}
				required:   ['action']
			}
		},
	]
}

fn resolve_veasel_manifest_path() string {
	if env_path := os.getenv_opt(veasel_manifest_path_env) {
		trimmed := env_path.trim_space()
		if trimmed.len > 0 {
			return os.expand_tilde_to_home(trimmed)
		}
	}
	return os.join_path(os.home_dir(), '.config', 'veasel', 'veasel.manifest.json')
}

fn veasel_manifest_sync_status(mut store Store) (string, bool, bool, CleanSlateManifest, string) {
	manifest_path := resolve_veasel_manifest_path()
	manifest := store.export_clean_slate_manifest() or {
		return manifest_path, os.is_file(manifest_path), false, CleanSlateManifest{}, ''
	}
	encoded := json2.encode(manifest)
	exists := os.is_file(manifest_path)
	if !exists {
		return manifest_path, false, false, manifest, encoded
	}
	raw := os.read_file(manifest_path) or {
		return manifest_path, true, false, manifest, encoded
	}
	trimmed := raw.trim_space()
	if trimmed == encoded {
		return manifest_path, true, true, manifest, encoded
	}
	if decoded := json2.decode[CleanSlateManifest](trimmed) {
		return manifest_path, true, json2.encode(decoded) == encoded, manifest, encoded
	}
	return manifest_path, true, false, manifest, encoded
}

fn decode_assistant_tool_args(args_json string) !map[string]json2.Any {
	trimmed := args_json.trim_space()
	if trimmed.len == 0 {
		return map[string]json2.Any{}
	}
	if trimmed.contains('\0') {
		return error('tool arguments must not contain NUL bytes')
	}
	return json2.decode[map[string]json2.Any](trimmed) or {
		return error('tool arguments must be a JSON object')
	}
}

fn assistant_arg_string(args map[string]json2.Any, key string) string {
	if v := args[key] {
		if v is string {
			return (v as string).trim_space()
		}
	}
	return ''
}

fn assistant_arg_int(args map[string]json2.Any, key string, fallback int) int {
	if v := args[key] {
		match v {
			int { return v }
			i64 { return int(v) }
			f64 { return int(v) }
			string { return v.int() }
			else {}
		}
	}
	return fallback
}

fn assistant_arg_bool(args map[string]json2.Any, key string, fallback bool) bool {
	if v := args[key] {
		if v is bool {
			return v as bool
		}
	}
	return fallback
}

fn assistant_arg_opt_bool(args map[string]json2.Any, key string) ?bool {
	if v := args[key] {
		if v is bool {
			return v as bool
		}
	}
	return none
}

fn assistant_arg_string_list(args map[string]json2.Any, key string) []string {
	if v := args[key] {
		return json_any_string_list(v)
	}
	return []string{}
}

fn assistant_parse_repo_specs_from_any(raw_val json2.Any) ![]ProjectRepositorySpec {
	if raw_val !is []json2.Any {
		return error('repositories must be an array')
	}
	items := raw_val as []json2.Any
	mut repos := []ProjectRepositorySpec{cap: items.len}
	for item in items {
		if item is string {
			rp := expand_project_path(item as string, '')
			if rp.len == 0 {
				continue
			}
			repos << ProjectRepositorySpec{
				name: os.file_name(rp)
				path: rp
			}
		} else if item is map[string]json2.Any {
			rm := item as map[string]json2.Any
			rp := expand_project_path(json_any_string(rm, 'path'), '')
			mut name := json_any_string(rm, 'name')
			if name.len == 0 && rp.len > 0 {
				name = os.file_name(rp)
			}
			repos << ProjectRepositorySpec{
				name:           name
				owner:          json_any_string(rm, 'owner')
				path:           rp
				default_branch: json_any_string(rm, 'default_branch')
				remote_url:     json_any_string(rm, 'remote_url')
			}
		} else {
			return error('each repository entry must be a string path or repository object')
		}
	}
	return repos
}

fn assistant_canonical_path_key(raw string) string {
	trimmed := expand_project_path(raw, '').trim_space()
	if trimmed.len == 0 {
		return ''
	}
	if os.exists(trimmed) && !os.is_link(trimmed) {
		return os.real_path(trimmed)
	}
	return trimmed.trim_right('/')
}

pub fn execute_veasel_assistant_tool(app &App, name string, args_json string, sess Session) (string, bool) {
	if !is_veasel_assistant_tool(name) {
		return encode_agent_tool_error('Unknown assistant tool: ${name}'), false
	}
	args := decode_assistant_tool_args(args_json) or {
		return encode_agent_tool_error(err.msg()), false
	}
	match name {
		'veasel_overview' {
			return execute_veasel_overview(app)
		}
		'veasel_list_projects' {
			return execute_veasel_list_projects(app, args)
		}
		'veasel_get_project' {
			return execute_veasel_get_project(app, args)
		}
		'veasel_list_project_groups' {
			return execute_veasel_list_project_groups(app)
		}
		'veasel_list_sessions' {
			return execute_veasel_list_sessions(app, args)
		}
		'veasel_get_session' {
			return execute_veasel_get_session(app, args)
		}
		'veasel_get_config' {
			return execute_veasel_get_config(app, args)
		}
		'veasel_list_attention' {
			return execute_veasel_list_attention(app, args)
		}
		'veasel_discover_local_repos' {
			return execute_veasel_discover_local_repos(app, args)
		}
		'veasel_upsert_project' {
			return execute_veasel_upsert_project(app, args)
		}
		'veasel_update_project_links' {
			return execute_veasel_update_project_links(app, args)
		}
		'veasel_delete_project' {
			return execute_veasel_delete_project(app, args)
		}
		'veasel_manage_project_group' {
			return execute_veasel_manage_project_group(app, args)
		}
		'veasel_manage_session' {
			return execute_veasel_manage_session(app, args, sess)
		}
		'veasel_update_config' {
			return execute_veasel_update_config(app, args)
		}
		'veasel_manage_preset' {
			return execute_veasel_manage_preset(app, args)
		}
		'veasel_manage_automation' {
			return execute_veasel_manage_automation(app, args)
		}
		'veasel_manage_project_memory' {
			return execute_veasel_manage_project_memory(app, args)
		}
		'veasel_sync_manifest' {
			return execute_veasel_sync_manifest(app, args)
		}
		else {
			return encode_agent_tool_error('Unknown assistant tool: ${name}'), false
		}
	}
}

fn execute_veasel_overview(app &App) (string, bool) {
	mut store := app.store
	state := build_veasel_assistant_state(app)
	projects := store.list_universal_projects('') or { []UniversalProject{} }
	groups := store.list_project_groups() or { []ProjectGroup{} }
	sessions := store.list_sessions() or { []Session{} }
	usage := store.usage_summary() or { GlobalUsageSummary{} }
	mut project_summaries := []map[string]json2.Any{cap: projects.len}
	for p in projects {
		project_summaries << {
			'id':                json2.Any(p.id)
			'name':              json2.Any(p.name)
			'kind':              json2.Any(p.kind)
			'group_id':          json2.Any(p.group_id)
			'public_visibility': json2.Any(p.public_visibility)
			'social_enabled':    json2.Any(p.social_enabled)
			'status':            json2.Any(p.status)
			'target':            json2.Any(p.target)
			'repo_count':        json2.Any(p.repositories.len)
			'dir_count':         json2.Any(p.directories.len)
		}
	}
	mut workspace_sessions := 0
	mut assistant_sessions := 0
	for s in sessions {
		if s.session_kind == session_kind_veasel_assistant {
			assistant_sessions++
		} else {
			workspace_sessions++
		}
	}
	mut recent_sessions := []map[string]json2.Any{}
	for idx, s in sessions {
		if idx >= 5 {
			break
		}
		recent_sessions << {
			'id':           json2.Any(s.id)
			'title':        json2.Any(s.title)
			'session_kind': json2.Any(s.session_kind)
			'directory':    json2.Any(s.directory)
			'created_at':   json2.Any(s.created_at)
		}
	}
	payload := {
		'ok':                      json2.Any(true)
		'state':                   json2.decode[json2.Any](json2.encode(state)) or { json2.null }
		'groups':                  json2.decode[json2.Any](json2.encode(groups)) or {
			json2.Any([]json2.Any{})
		}
		'projects':                json2.Any(project_summaries.map(json2.Any(it)))
		'workspace_session_count': json2.Any(workspace_sessions)
		'assistant_session_count': json2.Any(assistant_sessions)
		'recent_sessions':         json2.Any(recent_sessions.map(json2.Any(it)))
		'usage':                   json2.decode[json2.Any](json2.encode(usage)) or { json2.null }
	}
	return json2.encode(payload), true
}

fn execute_veasel_list_projects(app &App, args map[string]json2.Any) (string, bool) {
	mut store := app.store
	projects := store.list_universal_projects('') or {
		return encode_agent_tool_error('Unable to list projects: ${err.msg()}'), false
	}
	kind_filter := assistant_arg_string(args, 'kind').to_lower()
	vis_filter := assistant_arg_string(args, 'visibility').to_lower()
	group_filter := assistant_arg_string(args, 'group_id').to_lower()
	query := assistant_arg_string(args, 'query').to_lower()
	mut filtered := []UniversalProject{}
	for p in projects {
		if kind_filter.len > 0 && p.kind.to_lower() != kind_filter {
			continue
		}
		if vis_filter.len > 0 && p.public_visibility.to_lower() != vis_filter {
			continue
		}
		if group_filter.len > 0 && p.group_id.to_lower() != group_filter {
			continue
		}
		if query.len > 0 {
			mut matched := p.id.to_lower().contains(query) || p.name.to_lower().contains(query)
				|| p.target.to_lower().contains(query) || p.group_id.to_lower().contains(query)
			if !matched {
				for r in p.repositories {
					if r.name.to_lower().contains(query) || r.path.to_lower().contains(query)
						|| r.owner.to_lower().contains(query) {
						matched = true
						break
					}
				}
			}
			if !matched {
				for d in p.directories {
					if d.to_lower().contains(query) {
						matched = true
						break
					}
				}
			}
			if !matched {
				continue
			}
		}
		filtered << p
	}
	payload := {
		'ok':       json2.Any(true)
		'count':    json2.Any(filtered.len)
		'projects': json2.decode[json2.Any](json2.encode(filtered)) or {
			json2.Any([]json2.Any{})
		}
	}
	return json2.encode(payload), true
}

fn find_project_by_id_or_name(mut store Store, id_or_name string) !UniversalProject {
	clean := id_or_name.trim_space()
	if clean.len == 0 {
		return error('project id is required')
	}
	if p := store.get_universal_project(clean) {
		return p
	}
	low := clean.to_lower()
	all := store.list_universal_projects('')!
	for p in all {
		if p.name.to_lower() == low || person_slugify(p.name) == low {
			return p
		}
	}
	return error('project not found')
}

fn execute_veasel_get_project(app &App, args map[string]json2.Any) (string, bool) {
	mut raw_id := assistant_arg_string(args, 'id')
	if raw_id.len == 0 {
		raw_id = assistant_arg_string(args, 'project_id')
	}
	if raw_id.len == 0 {
		return encode_agent_tool_error('id is required'), false
	}
	mut store := app.store
	proj := find_project_by_id_or_name(mut store, raw_id) or {
		return encode_agent_tool_error(err.msg()), false
	}
	mut repo_checks := []map[string]json2.Any{cap: proj.repositories.len}
	for r in proj.repositories {
		exists := r.path.len > 0 && os.exists(r.path)
		is_git := r.path.len > 0
			&& (os.is_dir(os.join_path(r.path, '.git')) || os.is_file(os.join_path(r.path, '.git')))
		repo_checks << {
			'name':           json2.Any(r.name)
			'owner':          json2.Any(r.owner)
			'path':           json2.Any(r.path)
			'default_branch': json2.Any(r.default_branch)
			'remote_url':     json2.Any(r.remote_url)
			'exists':         json2.Any(exists)
			'is_git':         json2.Any(is_git)
		}
	}
	mut dir_checks := []map[string]json2.Any{cap: proj.directories.len}
	for d in proj.directories {
		dir_checks << {
			'path':   json2.Any(d)
			'exists': json2.Any(d.len > 0 && os.is_dir(d))
		}
	}
	memories := store.list_project_memories(proj.id) or { []ProjectMemory{} }
	automations := store.list_automations(proj.id) or { []Automation{} }
	attention := store.list_attention_items(proj.id, '', 'pending') or { []AttentionItem{} }
	payload := {
		'ok':                      json2.Any(true)
		'project':                 json2.decode[json2.Any](json2.encode(proj)) or { json2.null }
		'target_exists':           json2.Any(proj.target.len > 0 && os.exists(proj.target))
		'repositories_status':     json2.Any(repo_checks.map(json2.Any(it)))
		'directories_status':      json2.Any(dir_checks.map(json2.Any(it)))
		'memories_count':          json2.Any(memories.len)
		'memories':                json2.decode[json2.Any](json2.encode(memories)) or {
			json2.Any([]json2.Any{})
		}
		'automations_count':       json2.Any(automations.len)
		'automations':             json2.decode[json2.Any](json2.encode(automations)) or {
			json2.Any([]json2.Any{})
		}
		'pending_attention_count': json2.Any(attention.len)
		'pending_attention':       json2.decode[json2.Any](json2.encode(attention)) or {
			json2.Any([]json2.Any{})
		}
	}
	return json2.encode(payload), true
}

fn execute_veasel_list_project_groups(app &App) (string, bool) {
	mut store := app.store
	groups := store.list_project_groups() or {
		return encode_agent_tool_error('Unable to list project groups: ${err.msg()}'), false
	}
	payload := {
		'ok':     json2.Any(true)
		'count':  json2.Any(groups.len)
		'groups': json2.decode[json2.Any](json2.encode(groups)) or { json2.Any([]json2.Any{}) }
	}
	return json2.encode(payload), true
}

fn execute_veasel_list_sessions(app &App, args map[string]json2.Any) (string, bool) {
	kind_raw := assistant_arg_string(args, 'kind')
	kind := if kind_raw.len == 0 { 'all' } else { kind_raw }
	mut limit := assistant_arg_int(args, 'limit', 50)
	if limit < 1 {
		limit = 50
	} else if limit > 200 {
		limit = 200
	}
	mut store := app.store
	sessions := store.list_sessions_by_kind(kind) or {
		return encode_agent_tool_error(err.msg()), false
	}
	mut items := []map[string]json2.Any{}
	for idx, s in sessions {
		if idx >= limit {
			break
		}
		msg_count := store.session_turn_count(s.id) or { 0 }
		items << {
			'id':                 json2.Any(s.id)
			'title':              json2.Any(s.title)
			'session_kind':       json2.Any(s.session_kind)
			'directory':          json2.Any(s.directory)
			'preferred_provider': json2.Any(s.preferred_provider)
			'preferred_model':    json2.Any(s.preferred_model)
			'last_provider':      json2.Any(s.last_provider)
			'last_model':         json2.Any(s.last_model)
			'permission_mode':    json2.Any(s.permission_mode)
			'prefs_version':      json2.Any(s.prefs_version)
			'message_count':      json2.Any(msg_count)
			'created_at':         json2.Any(s.created_at)
		}
	}
	payload := {
		'ok':       json2.Any(true)
		'count':    json2.Any(items.len)
		'total':    json2.Any(sessions.len)
		'sessions': json2.Any(items.map(json2.Any(it)))
	}
	return json2.encode(payload), true
}

fn execute_veasel_get_session(app &App, args map[string]json2.Any) (string, bool) {
	id := assistant_arg_string(args, 'id')
	if id.len == 0 {
		return encode_agent_tool_error('id is required'), false
	}
	mut msg_limit := assistant_arg_int(args, 'message_limit', 20)
	if msg_limit < 1 {
		msg_limit = 20
	} else if msg_limit > 100 {
		msg_limit = 100
	}
	mut store := app.store
	sess := store.get_session(id) or {
		return encode_agent_tool_error('session not found'), false
	}
	messages := store.messages_for_session(id, msg_limit) or { []ChatTurn{} }
	operations := store.list_session_operations(id) or { []SessionOperation{} }
	usage := store.session_usage_summary(id) or {
		SessionUsageSummary{
			session_id: id
		}
	}
	total_messages := store.session_turn_count(id) or { messages.len }
	payload := {
		'ok':            json2.Any(true)
		'session':       json2.decode[json2.Any](json2.encode(sess)) or { json2.null }
		'message_count': json2.Any(total_messages)
		'messages':      json2.decode[json2.Any](json2.encode(messages)) or {
			json2.Any([]json2.Any{})
		}
		'operations':    json2.decode[json2.Any](json2.encode(operations)) or {
			json2.Any([]json2.Any{})
		}
		'usage':         json2.decode[json2.Any](json2.encode(usage)) or { json2.null }
	}
	return json2.encode(payload), true
}

fn redact_mcp_catalog_for_assistant(cat ConfiguredMCPCatalog) map[string]json2.Any {
	mut servers := []map[string]json2.Any{cap: cat.servers.len}
	for s in cat.servers {
		servers << {
			'name':           json2.Any(s.name)
			'scope':          json2.Any(s.scope)
			'config_file':    json2.Any(s.config_file)
			'enabled':        json2.Any(s.enabled)
			'transport':      json2.Any(s.transport)
			'command':        json2.Any(s.command)
			'args':           json2.Any(s.args.map(json2.Any(it)))
			'cwd':            json2.Any(s.cwd)
			'env_keys':       json2.Any(s.env_keys.map(json2.Any(it)))
			'url_origin':     json2.Any(s.url_origin)
			'header_names':   json2.Any(s.header_names.map(json2.Any(it)))
			'credential_set': json2.Any(s.credential.trim_space().len > 0)
		}
	}
	return {
		'scope':        json2.Any(cat.scope)
		'path':         json2.Any(cat.path)
		'project_path': json2.Any(cat.project_path)
		'import_paths': json2.Any(cat.import_paths.map(json2.Any(it)))
		'servers':      json2.Any(servers.map(json2.Any(it)))
	}
}

fn execute_veasel_get_config(app &App, args map[string]json2.Any) (string, bool) {
	mut ws := assistant_arg_string(args, 'workspace')
	if ws.len == 0 {
		default_ws := os.join_path(os.home_dir(), '.ai-workspace')
		if os.is_dir(default_ws) {
			ws = default_ws
		}
	}
	mut store := app.store
	model_view := app.model_settings_view()
	exec_view := app.execution_policy_settings_view()
	runtime_view := app.runtime_settings_view()
	cli_providers := app.cached_provider_cli_statuses()
	mcp_catalog := app.list_configured_mcp_catalog(ws)
	plugins := app.plugin_catalog_for_directory(ws) or { PluginCatalog{} }
	studios := store.list_studio_profiles(ws) or { []StudioProfile{} }
	social_policy := store.get_social_policy() or { SocialPolicy{} }
	presets := store.list_presets(true) or { []Preset{} }
	automations := store.list_automations('') or { []Automation{} }
	people := if ws.len > 0 {
		list_workspace_people_with_store(mut store, ws) or { []Person{} }
	} else {
		[]Person{}
	}
	usage := store.usage_summary() or { GlobalUsageSummary{} }
	payload := {
		'ok':               json2.Any(true)
		'secrets_redacted': json2.Any(true)
		'model_settings':   json2.decode[json2.Any](json2.encode(model_view)) or { json2.null }
		'execution_policy': json2.decode[json2.Any](json2.encode(exec_view)) or { json2.null }
		'runtime_settings': json2.decode[json2.Any](json2.encode(runtime_view)) or { json2.null }
		'cli_providers':    json2.decode[json2.Any](json2.encode(cli_providers)) or {
			json2.Any([]json2.Any{})
		}
		'mcp_servers':      json2.Any(redact_mcp_catalog_for_assistant(mcp_catalog))
		'plugins':          json2.decode[json2.Any](json2.encode(plugins)) or { json2.null }
		'studios':          json2.decode[json2.Any](json2.encode(studios)) or {
			json2.Any([]json2.Any{})
		}
		'social_policy':    json2.decode[json2.Any](json2.encode(social_policy)) or { json2.null }
		'presets':          json2.decode[json2.Any](json2.encode(presets)) or {
			json2.Any([]json2.Any{})
		}
		'automations':      json2.decode[json2.Any](json2.encode(automations)) or {
			json2.Any([]json2.Any{})
		}
		'people':           json2.decode[json2.Any](json2.encode(people)) or {
			json2.Any([]json2.Any{})
		}
		'usage':            json2.decode[json2.Any](json2.encode(usage)) or { json2.null }
	}
	return json2.encode(payload), true
}

fn execute_veasel_list_attention(app &App, args map[string]json2.Any) (string, bool) {
	project_id := assistant_arg_string(args, 'project_id')
	kind := assistant_arg_string(args, 'kind')
	status_raw := assistant_arg_string(args, 'status')
	status := if status_raw.len > 0 { status_raw } else { 'pending' }
	mut store := app.store
	items := store.list_attention_items(project_id, kind, status) or {
		return encode_agent_tool_error('Unable to list attention items: ${err.msg()}'), false
	}
	payload := {
		'ok':     json2.Any(true)
		'count':  json2.Any(items.len)
		'status': json2.Any(status)
		'items':  json2.decode[json2.Any](json2.encode(items)) or { json2.Any([]json2.Any{}) }
	}
	return json2.encode(payload), true
}

fn is_valid_git_repo_dir(dir string) bool {
	git_entry := os.join_path(dir, '.git')
	if os.is_dir(git_entry) {
		return true
	}
	if os.is_file(git_entry) {
		raw := os.read_file(git_entry) or { return false }
		trimmed := raw.trim_space()
		if trimmed.starts_with('gitdir:') {
			target := trimmed['gitdir:'.len..].trim_space()
			resolved := if os.is_abs_path(target) {
				target
			} else {
				os.join_path(dir, target)
			}
			return os.exists(resolved)
		}
	}
	return false
}

fn scan_git_repos_under(root string, source_label string, max_depth int, mut found []map[string]string, mut seen map[string]bool) {
	if max_depth < 0 || !os.is_dir(root) || os.is_link(root) {
		return
	}
	real := os.real_path(root)
	if real in seen {
		return
	}
	if is_valid_git_repo_dir(real) {
		seen[real] = true
		parent := os.file_name(os.dir(real))
		found << {
			'name':        os.file_name(real)
			'path':        real
			'owner':       parent
			'root_source': source_label
		}
		return
	}
	if max_depth == 0 {
		return
	}
	mut entries := os.ls(real) or { return }
	entries.sort()
	for entry in entries {
		if entry in ['.', '..', '.git', 'node_modules', 'target', 'dist', 'vendor'] {
			continue
		}
		full := os.join_path(real, entry)
		if os.is_dir(full) && !os.is_link(full) {
			scan_git_repos_under(full, source_label, max_depth - 1, mut found, mut seen)
		}
	}
}

fn execute_veasel_discover_local_repos(app &App, args map[string]json2.Any) (string, bool) {
	mut roots := assistant_arg_string_list(args, 'roots')
	if roots.len == 0 {
		roots = [
			os.join_path(os.home_dir(), '.local', 'share', 'veasel', 'repos'),
			os.join_path(os.home_dir(), '.vmodules'),
		]
	}
	mut store := app.store
	projects := store.list_universal_projects('') or { []UniversalProject{} }
	mut path_to_projects := map[string][]string{}
	for p in projects {
		for r in p.repositories {
			key := assistant_canonical_path_key(r.path)
			if key.len == 0 {
				continue
			}
			mut list := path_to_projects[key] or { []string{} }
			if p.id !in list {
				list << p.id
			}
			path_to_projects[key] = list
		}
	}
	mut discovered := []map[string]string{}
	mut seen := map[string]bool{}
	for raw_root in roots {
		expanded := expand_project_path(raw_root, '')
		if expanded.len == 0 || !os.is_dir(expanded) {
			continue
		}
		scan_git_repos_under(expanded, expanded, 4, mut discovered, mut seen)
	}
	mut repos_out := []map[string]json2.Any{cap: discovered.len}
	mut linked_count := 0
	mut unlinked_count := 0
	for rec in discovered {
		p := rec['path'] or { '' }
		pids := path_to_projects[p] or { []string{} }
		linked := pids.len > 0
		if linked {
			linked_count++
		} else {
			unlinked_count++
		}
		repos_out << {
			'name':        json2.Any(rec['name'] or { '' })
			'owner':       json2.Any(rec['owner'] or { '' })
			'path':        json2.Any(p)
			'root_source': json2.Any(rec['root_source'] or { '' })
			'linked':      json2.Any(linked)
			'project_ids': json2.Any(pids.map(json2.Any(it)))
		}
	}
	payload := {
		'ok':             json2.Any(true)
		'scanned_roots':  json2.Any(roots.map(json2.Any(expand_project_path(it, ''))))
		'total_repos':    json2.Any(repos_out.len)
		'linked_count':   json2.Any(linked_count)
		'unlinked_count': json2.Any(unlinked_count)
		'repositories':   json2.Any(repos_out.map(json2.Any(it)))
	}
	return json2.encode(payload), true
}

fn execute_veasel_upsert_project(app &App, args map[string]json2.Any) (string, bool) {
	raw_id := assistant_arg_string(args, 'id').to_lower()
	mut store := app.store
	mut has_existing := false
	mut existing := UniversalProject{}
	if raw_id.len > 0 {
		if found := store.get_universal_project(raw_id) {
			has_existing = true
			existing = found
		}
	}
	name := if 'name' in args {
		assistant_arg_string(args, 'name')
	} else if has_existing {
		existing.name
	} else {
		''
	}
	if name.len == 0 {
		return encode_agent_tool_error('project name is required'), false
	}
	id := if raw_id.len > 0 {
		raw_id
	} else {
		person_slugify(name)
	}
	kind := if 'kind' in args {
		assistant_arg_string(args, 'kind')
	} else if has_existing {
		existing.kind
	} else {
		'engineering'
	}
	target := if 'target' in args {
		expand_project_path(assistant_arg_string(args, 'target'), '')
	} else if has_existing {
		existing.target
	} else {
		''
	}
	group_id := if 'group_id' in args {
		assistant_arg_string(args, 'group_id')
	} else if has_existing {
		existing.group_id
	} else {
		''
	}
	public_visibility := if 'public_visibility' in args {
		assistant_arg_string(args, 'public_visibility')
	} else if has_existing {
		existing.public_visibility
	} else {
		'private'
	}
	social_enabled := if 'social_enabled' in args {
		assistant_arg_bool(args, 'social_enabled', false)
	} else if has_existing {
		existing.social_enabled
	} else {
		false
	}
	repos := if raw_repos := args['repositories'] {
		assistant_parse_repo_specs_from_any(raw_repos) or {
			return encode_agent_tool_error(err.msg()), false
		}
	} else if has_existing {
		existing.repositories
	} else {
		[]ProjectRepositorySpec{}
	}
	dirs := if 'directories' in args {
		assistant_arg_string_list(args, 'directories').map(expand_project_path(it, ''))
	} else if has_existing {
		existing.directories
	} else {
		[]string{}
	}
	websites := if 'websites' in args {
		assistant_arg_string_list(args, 'websites')
	} else if has_existing {
		existing.websites
	} else {
		[]string{}
	}
	brand_id := if 'brand_id' in args {
		assistant_arg_string(args, 'brand_id')
	} else if has_existing {
		existing.brand_id
	} else {
		''
	}
	social_accounts := if 'social_accounts' in args {
		assistant_arg_string_list(args, 'social_accounts')
	} else if has_existing {
		existing.social_accounts
	} else {
		[]string{}
	}
	knowledge_paths := if 'knowledge_paths' in args {
		assistant_arg_string_list(args, 'knowledge_paths').map(expand_project_path(it, ''))
	} else if has_existing {
		existing.knowledge_paths
	} else {
		[]string{}
	}
	goal_ids := if 'goal_ids' in args {
		assistant_arg_string_list(args, 'goal_ids')
	} else if has_existing {
		existing.goal_ids
	} else {
		[]string{}
	}
	intent_ids := if 'intent_ids' in args {
		assistant_arg_string_list(args, 'intent_ids')
	} else if has_existing {
		existing.intent_ids
	} else {
		[]string{}
	}
	person_ids := if 'person_ids' in args {
		assistant_arg_string_list(args, 'person_ids')
	} else if has_existing {
		existing.person_ids
	} else {
		[]string{}
	}
	denied_patterns := if 'denied_patterns' in args {
		assistant_arg_string_list(args, 'denied_patterns')
	} else if has_existing {
		existing.denied_patterns
	} else {
		[]string{}
	}
	memory_enabled := if 'memory_enabled' in args {
		assistant_arg_bool(args, 'memory_enabled', false)
	} else if has_existing {
		existing.memory_enabled
	} else {
		false
	}
	memory_file_sync := if 'memory_file_sync' in args {
		assistant_arg_bool(args, 'memory_file_sync', false)
	} else if has_existing {
		existing.memory_file_sync
	} else {
		false
	}
	saved := store.upsert_universal_project(UniversalProject{
		id:                id
		name:              name
		target:            target
		kind:              kind
		parent_project_id: if has_existing { existing.parent_project_id } else { '' }
		workspace:         if has_existing { existing.workspace } else { '' }
		repositories:      repos
		directories:       dirs
		websites:          websites
		brand_id:          brand_id
		social_accounts:   social_accounts
		knowledge_paths:   knowledge_paths
		goal_ids:          goal_ids
		intent_ids:        intent_ids
		person_ids:        person_ids
		public_visibility: public_visibility
		social_enabled:    social_enabled
		group_id:          group_id
		memory_enabled:    memory_enabled
		memory_file_sync:  memory_file_sync
		permission_scope:  if has_existing { existing.permission_scope } else { []string{} }
		denied_patterns:   denied_patterns
		updated_at:        time.utc().format_rfc3339()
	}) or { return encode_agent_tool_error(err.msg()), false }
	payload := {
		'ok':      json2.Any(true)
		'project': json2.decode[json2.Any](json2.encode(saved)) or { json2.null }
	}
	return json2.encode(payload), true
}

fn execute_veasel_update_project_links(app &App, args map[string]json2.Any) (string, bool) {
	project_id := assistant_arg_string(args, 'project_id')
	if project_id.len == 0 {
		return encode_agent_tool_error('project_id is required'), false
	}
	mut store := app.store
	existing := find_project_by_id_or_name(mut store, project_id) or {
		return encode_agent_tool_error(err.msg()), false
	}
	remove_repo_raw := assistant_arg_string_list(args, 'remove_repo_paths')
	mut remove_repo_keys := map[string]bool{}
	for raw in remove_repo_raw {
		key := assistant_canonical_path_key(raw)
		if key.len > 0 {
			remove_repo_keys[key] = true
		}
		remove_repo_keys[raw.trim_space()] = true
	}
	mut next_repos := []ProjectRepositorySpec{}
	mut seen_repo_paths := map[string]bool{}
	for r in existing.repositories {
		key := assistant_canonical_path_key(r.path)
		if r.path in remove_repo_keys || key in remove_repo_keys || r.name in remove_repo_keys {
			continue
		}
		next_repos << r
		if key.len > 0 {
			seen_repo_paths[key] = true
		}
	}
	if add_repos_any := args['add_repos'] {
		added := assistant_parse_repo_specs_from_any(add_repos_any) or {
			return encode_agent_tool_error(err.msg()), false
		}
		for r in added {
			key := assistant_canonical_path_key(r.path)
			if key.len > 0 && key in seen_repo_paths {
				continue
			}
			next_repos << r
			if key.len > 0 {
				seen_repo_paths[key] = true
			}
		}
	}
	remove_dir_raw := assistant_arg_string_list(args, 'remove_dirs')
	mut remove_dir_keys := map[string]bool{}
	for raw in remove_dir_raw {
		key := assistant_canonical_path_key(raw)
		if key.len > 0 {
			remove_dir_keys[key] = true
		}
		remove_dir_keys[raw.trim_space()] = true
	}
	mut next_dirs := []string{}
	mut seen_dirs := map[string]bool{}
	for d in existing.directories {
		key := assistant_canonical_path_key(d)
		if d in remove_dir_keys || key in remove_dir_keys {
			continue
		}
		next_dirs << d
		if key.len > 0 {
			seen_dirs[key] = true
		}
	}
	for raw_d in assistant_arg_string_list(args, 'add_dirs') {
		expanded := expand_project_path(raw_d, '')
		key := assistant_canonical_path_key(expanded)
		if expanded.len == 0 || key in seen_dirs {
			continue
		}
		next_dirs << expanded
		if key.len > 0 {
			seen_dirs[key] = true
		}
	}
	mut next_target := existing.target
	if 'target' in args {
		next_target = expand_project_path(assistant_arg_string(args, 'target'), '')
	} else if next_target.len > 0 && assistant_canonical_path_key(next_target) in remove_repo_keys {
		next_target = if next_repos.len > 0 {
			next_repos[0].path
		} else if next_dirs.len > 0 {
			next_dirs[0]
		} else {
			''
		}
	}
	saved := store.upsert_universal_project(UniversalProject{
		...existing
		target:       next_target
		repositories: next_repos
		directories:  next_dirs
		updated_at:   time.utc().format_rfc3339()
	}) or { return encode_agent_tool_error(err.msg()), false }
	payload := {
		'ok':      json2.Any(true)
		'project': json2.decode[json2.Any](json2.encode(saved)) or { json2.null }
	}
	return json2.encode(payload), true
}

fn execute_veasel_delete_project(app &App, args map[string]json2.Any) (string, bool) {
	id := assistant_arg_string(args, 'id').to_lower()
	if id.len == 0 {
		return encode_agent_tool_error('id is required'), false
	}
	mut store := app.store
	deleted := store.delete_universal_project(id) or {
		return encode_agent_tool_error(err.msg()), false
	}
	if !deleted {
		return encode_agent_tool_error('project not found'), false
	}
	return json2.encode({
		'ok':      json2.Any(true)
		'deleted': json2.Any(id)
		'note':    json2.Any('Removed project from Veasel database only; disk repositories and directories were not modified.')
	}), true
}

fn execute_veasel_manage_project_group(app &App, args map[string]json2.Any) (string, bool) {
	action := assistant_arg_string(args, 'action').to_lower()
	mut store := app.store
	match action {
		'upsert' {
			id := assistant_arg_string(args, 'id')
			name := assistant_arg_string(args, 'name')
			desc := assistant_arg_string(args, 'description')
			saved := store.upsert_project_group(ProjectGroupInput{
				id:          id
				name:        name
				description: desc
			}, id) or { return encode_agent_tool_error(err.msg()), false }
			return json2.encode({
				'ok':    json2.Any(true)
				'group': json2.decode[json2.Any](json2.encode(saved)) or { json2.null }
			}), true
		}
		'delete' {
			id := assistant_arg_string(args, 'id')
			if id.len == 0 {
				return encode_agent_tool_error('id is required to delete a project group'), false
			}
			deleted := store.delete_project_group(id) or {
				return encode_agent_tool_error(err.msg()), false
			}
			if !deleted {
				return encode_agent_tool_error('project group not found'), false
			}
			return json2.encode({
				'ok':      json2.Any(true)
				'deleted': json2.Any(normalize_clean_slate_slug(id))
			}), true
		}
		else {
			return encode_agent_tool_error('action must be upsert or delete'), false
		}
	}
}

fn execute_veasel_manage_session(app &App, args map[string]json2.Any, active_sess Session) (string, bool) {
	action := assistant_arg_string(args, 'action').to_lower()
	mut store := app.store
	match action {
		'create' {
			title := assistant_arg_string(args, 'title')
			if !valid_session_title(title) {
				return encode_agent_tool_error('title must contain 1 to 200 printable characters'), false
			}
			dir_raw := assistant_arg_string(args, 'directory')
			directory := canonical_workspace_root(dir_raw) or {
				return encode_agent_tool_error('directory must resolve to an existing directory'), false
			}
			mut perm_mode := assistant_arg_string(args, 'permission_mode')
			if perm_mode == 'auto-edit' {
				perm_mode = 'accept-edits'
			}
			prefs := app.validate_session_create_preferences(SessionInput{
				title:              title
				directory:          directory
				preferred_provider: assistant_arg_string(args, 'preferred_provider')
				preferred_model:    assistant_arg_string(args, 'preferred_model')
				permission_mode:    perm_mode
				confirm_bypass:     assistant_arg_bool(args, 'confirm_bypass', false)
			}) or { return encode_agent_tool_error(err.msg()), false }
			created := store.create_session(prefs) or {
				return encode_agent_tool_error(err.msg()), false
			}
			return json2.encode({
				'ok':      json2.Any(true)
				'session': json2.decode[json2.Any](json2.encode(created)) or { json2.null }
			}), true
		}
		'update' {
			id := assistant_arg_string(args, 'id')
			if id.len == 0 {
				return encode_agent_tool_error('id is required to update a session'), false
			}
			mut target := store.get_session(id) or {
				return encode_agent_tool_error('session not found'), false
			}
			has_title := 'title' in args
			has_provider := 'preferred_provider' in args || 'preferred_model' in args
			has_perm := 'permission_mode' in args
			if !has_title && !has_provider && !has_perm {
				return encode_agent_tool_error('provide title, preferred_provider/preferred_model, or permission_mode to update'), false
			}
			if has_provider || has_perm {
				mut patch := SessionPreferencesPatch{}
				if has_provider {
					provider := if 'preferred_provider' in args {
						assistant_arg_string(args, 'preferred_provider')
					} else {
						target.preferred_provider
					}
					model := if 'preferred_model' in args {
						assistant_arg_string(args, 'preferred_model')
					} else {
						target.preferred_model
					}
					if provider.len > 0 || model.len > 0 {
						app.resolve_explicit_target(provider, model) or {
							return encode_agent_tool_error(err.msg()), false
						}
					}
					patch = SessionPreferencesPatch{
						...patch
						set_target:         true
						preferred_provider: provider
						preferred_model:    model
					}
				}
				if has_perm {
					mut mode := assistant_arg_string(args, 'permission_mode')
					if mode == 'auto-edit' {
						mode = 'accept-edits'
					}
					confirm := assistant_arg_bool(args, 'confirm_bypass', false)
					patch = SessionPreferencesPatch{
						...patch
						set_permission:  true
						permission_mode: mode
						confirm_bypass:  confirm
					}
				}
				eff_provider := if patch.set_target {
					patch.preferred_provider
				} else {
					target.preferred_provider
				}
				eff_mode := if patch.set_permission {
					patch.permission_mode
				} else {
					target.permission_mode
				}
				check_permission_mode_for_provider(eff_provider, eff_mode) or {
					return encode_agent_tool_error(err.msg()), false
				}
				if app.session_has_active_turn(id) {
					return encode_agent_tool_error('session has an active turn and cannot change preferences'), false
				}
				target = store.update_session_preferences(id, target.prefs_version, patch) or {
					return encode_agent_tool_error(err.msg()), false
				}
			}
			if has_title {
				title := assistant_arg_string(args, 'title')
				if !valid_session_title(title) {
					return encode_agent_tool_error('title must contain 1 to 200 printable characters'), false
				}
				target = store.rename_session(id, title) or {
					return encode_agent_tool_error(err.msg()), false
				}
			}
			return json2.encode({
				'ok':      json2.Any(true)
				'session': json2.decode[json2.Any](json2.encode(target)) or { json2.null }
			}), true
		}
		'delete' {
			id := assistant_arg_string(args, 'id')
			if id.len == 0 {
				return encode_agent_tool_error('id is required to delete a session'), false
			}
			if id == active_sess.id {
				return encode_agent_tool_error('cannot delete the currently active assistant session'), false
			}
			target := store.get_session(id) or {
				return encode_agent_tool_error('session not found'), false
			}
			if target.session_kind == session_kind_veasel_assistant && app.session_has_active_turn(id) {
				return encode_agent_tool_error('cannot delete an active assistant session'), false
			}
			store.delete_session(id) or { return encode_agent_tool_error(err.msg()), false }
			return json2.encode({
				'ok':      json2.Any(true)
				'deleted': json2.Any(id)
			}), true
		}
		else {
			return encode_agent_tool_error('action must be create, update, or delete'), false
		}
	}
}

fn execute_veasel_update_config(app &App, args map[string]json2.Any) (string, bool) {
	section := assistant_arg_string(args, 'section').to_lower()
	match section {
		'model' {
			if 'api_key' in args || 'clear_api_key' in args {
				return encode_agent_tool_error('api_key cannot be set or cleared via assistant tools; use Settings or CLI'), false
			}
			provider := assistant_arg_string(args, 'provider')
			if provider.len == 0 {
				return encode_agent_tool_error('provider is required for model config updates'), false
			}
			model := assistant_arg_string(args, 'model')
			base_url := assistant_arg_string(args, 'base_url')
			mut max_out := ?int(none)
			if 'max_output_tokens' in args {
				max_out = assistant_arg_int(args, 'max_output_tokens', 0)
			}
			mut state := app.model_settings
			state.update(ModelSettingsInput{
				provider:          provider
				model:             model
				base_url:          base_url
				api_key:           ''
				clear_api_key:     false
				max_output_tokens: max_out
			}) or { return encode_agent_tool_error(err.msg()), false }
			return json2.encode({
				'ok':             json2.Any(true)
				'section':        json2.Any('model')
				'model_settings': json2.decode[json2.Any](json2.encode(app.model_settings_view())) or {
					json2.null
				}
			}), true
		}
		'execution_policy' {
			mut state := app.execution_policy_settings
			mut default_policy := ?string(none)
			if 'default_policy' in args {
				default_policy = assistant_arg_string(args, 'default_policy')
			}
			state.update(ExecutionPolicySettingsInput{
				allow_auto_edit:  assistant_arg_opt_bool(args, 'allow_auto_edit')
				allow_autonomous: assistant_arg_opt_bool(args, 'allow_autonomous')
				default_policy:   default_policy
			}) or { return encode_agent_tool_error(err.msg()), false }
			return json2.encode({
				'ok':               json2.Any(true)
				'section':          json2.Any('execution_policy')
				'execution_policy': json2.decode[json2.Any](json2.encode(app.execution_policy_settings_view())) or {
					json2.null
				}
			}), true
		}
		'runtime' {
			mut filtered := map[string]json2.Any{}
			for k, v in args {
				if k != 'section' {
					filtered[k] = v
				}
			}
			input := decode_runtime_settings_input(json2.encode(filtered)) or {
				return encode_agent_tool_error(err.msg()), false
			}
			mut state := app.runtime_settings
			state.update(input) or { return encode_agent_tool_error(err.msg()), false }
			mut exthost := app.extension_host
			exthost.apply_runtime_mode(app.effective_exthost_runtime_mode())
			return json2.encode({
				'ok':               json2.Any(true)
				'section':          json2.Any('runtime')
				'runtime_settings': json2.decode[json2.Any](json2.encode(app.runtime_settings_view())) or {
					json2.null
				}
			}), true
		}
		'studio' {
			id := assistant_arg_string(args, 'id')
			if id.len == 0 {
				return encode_agent_tool_error('studio id is required'), false
			}
			ws := assistant_arg_string(args, 'workspace')
			mut store := app.store
			existing := store.get_studio_profile(id, ws) or {
				return encode_agent_tool_error(err.msg()), false
			}
			next_enabled := assistant_arg_opt_bool(args, 'enabled') or { existing.enabled }
			next_policy := if 'default_policy' in args {
				validate_studio_policy(assistant_arg_string(args, 'default_policy')) or {
					return encode_agent_tool_error(err.msg()), false
				}
			} else {
				existing.default_policy
			}
			mut next_root := existing.creative_root
			if 'creative_root' in args {
				raw_root := assistant_arg_string(args, 'creative_root')
				if raw_root.len > 0 {
					next_root = canonical_workspace_root(raw_root) or {
						return encode_agent_tool_error('creative_root must resolve to an existing directory'), false
					}
				} else {
					next_root = ''
				}
			}
			next_name := if 'name' in args && assistant_arg_string(args, 'name').len > 0 {
				assistant_arg_string(args, 'name')
			} else {
				existing.name
			}
			next_desc := if 'description' in args {
				assistant_arg_string(args, 'description')
			} else {
				existing.description
			}
			mut updated := StudioProfile{
				...existing
				name:           next_name
				description:    next_desc
				enabled:        next_enabled
				default_policy: next_policy
				creative_root:  next_root
				updated_at:     time.utc().format_rfc3339()
			}
			store.upsert_studio_profile_row(updated) or {
				return encode_agent_tool_error(err.msg()), false
			}
			store.publish_system_event('studio.updated', EventData{
				studio_id: updated.id
				status:    if updated.enabled { 'enabled' } else { 'disabled' }
			})
			updated = StudioProfile{
				...updated
				readiness: studio_profile_readiness(updated)
			}
			return json2.encode({
				'ok':      json2.Any(true)
				'section': json2.Any('studio')
				'studio':  json2.decode[json2.Any](json2.encode(updated)) or { json2.null }
			}), true
		}
		'social_policy' {
			mut store := app.store
			blocked := if 'blocked_patterns' in args {
				assistant_arg_string_list(args, 'blocked_patterns')
			} else {
				[]string{}
			}
			updated := store.update_social_policy(SocialPolicyInput{
				blocked_patterns: blocked
				require_approval: assistant_arg_opt_bool(args, 'require_approval')
				paused:           assistant_arg_opt_bool(args, 'paused')
			}) or { return encode_agent_tool_error(err.msg()), false }
			return json2.encode({
				'ok':            json2.Any(true)
				'section':       json2.Any('social_policy')
				'social_policy': json2.decode[json2.Any](json2.encode(updated)) or { json2.null }
			}), true
		}
		else {
			return encode_agent_tool_error('section must be model, execution_policy, runtime, studio, or social_policy'), false
		}
	}
}

fn execute_veasel_manage_preset(app &App, args map[string]json2.Any) (string, bool) {
	action := assistant_arg_string(args, 'action').to_lower()
	mut store := app.store
	match action {
		'upsert' {
			raw_id := assistant_arg_string(args, 'id')
			mut has_existing := false
			mut existing := Preset{}
			if raw_id.len > 0 {
				if found := store.get_preset(raw_id) {
					has_existing = true
					existing = found
				}
			}
			name := if 'name' in args {
				assistant_arg_string(args, 'name')
			} else if has_existing {
				existing.name
			} else {
				''
			}
			input := PresetInput{
				id:                 raw_id
				name:               name
				role:               if 'role' in args {
					assistant_arg_string(args, 'role')
				} else if has_existing {
					existing.role
				} else {
					''
				}
				goal:               if 'goal' in args {
					assistant_arg_string(args, 'goal')
				} else if has_existing {
					existing.goal
				} else {
					''
				}
				system_prompt:      if 'system_prompt' in args {
					assistant_arg_string(args, 'system_prompt')
				} else if has_existing {
					existing.system_prompt
				} else {
					''
				}
				harness:            if 'harness' in args {
					assistant_arg_string(args, 'harness')
				} else if has_existing {
					existing.harness
				} else {
					''
				}
				preferred_provider: if 'preferred_provider' in args {
					assistant_arg_string(args, 'preferred_provider')
				} else if has_existing {
					existing.preferred_provider
				} else {
					''
				}
				preferred_model:    if 'preferred_model' in args {
					assistant_arg_string(args, 'preferred_model')
				} else if has_existing {
					existing.preferred_model
				} else {
					''
				}
				cli_flags:          if 'cli_flags' in args {
					assistant_arg_string_list(args, 'cli_flags')
				} else if has_existing {
					existing.cli_flags
				} else {
					[]string{}
				}
				skills:             if 'skills' in args {
					assistant_arg_string_list(args, 'skills')
				} else if has_existing {
					existing.skills
				} else {
					[]string{}
				}
				mcp_servers:        if 'mcp_servers' in args {
					assistant_arg_string_list(args, 'mcp_servers')
				} else if has_existing {
					existing.mcp_servers
				} else {
					[]string{}
				}
				execution_policy:   if 'execution_policy' in args {
					assistant_arg_string(args, 'execution_policy')
				} else if has_existing {
					existing.execution_policy
				} else {
					''
				}
				avatar_sprite:      if 'avatar_sprite' in args {
					assistant_arg_string(args, 'avatar_sprite')
				} else if has_existing {
					existing.avatar_sprite
				} else {
					''
				}
				avatar_accent:      if 'avatar_accent' in args {
					assistant_arg_string(args, 'avatar_accent')
				} else if has_existing {
					existing.avatar_accent
				} else {
					''
				}
				archived:           if 'archived' in args {
					assistant_arg_bool(args, 'archived', false)
				} else if has_existing {
					existing.archived
				} else {
					false
				}
			}
			saved := store.upsert_preset(input, raw_id) or {
				return encode_agent_tool_error(err.msg()), false
			}
			return json2.encode({
				'ok':     json2.Any(true)
				'preset': json2.decode[json2.Any](json2.encode(saved)) or { json2.null }
			}), true
		}
		'delete' {
			id := assistant_arg_string(args, 'id')
			if id.len == 0 {
				return encode_agent_tool_error('id is required to delete a preset'), false
			}
			deleted := store.delete_preset(id) or {
				return encode_agent_tool_error(err.msg()), false
			}
			if !deleted {
				return encode_agent_tool_error('preset not found'), false
			}
			return json2.encode({
				'ok':      json2.Any(true)
				'deleted': json2.Any(normalize_clean_slate_slug(id))
			}), true
		}
		else {
			return encode_agent_tool_error('action must be upsert or delete'), false
		}
	}
}

fn execute_veasel_manage_automation(app &App, args map[string]json2.Any) (string, bool) {
	action := assistant_arg_string(args, 'action').to_lower()
	mut store := app.store
	match action {
		'upsert' {
			raw_id := assistant_arg_string(args, 'id')
			mut has_existing := false
			mut existing := Automation{}
			if raw_id.len > 0 {
				if found := store.get_automation(raw_id) {
					has_existing = true
					existing = found
				}
			}
			name := if 'name' in args {
				assistant_arg_string(args, 'name')
			} else if has_existing {
				existing.name
			} else {
				''
			}
			enabled := if val := assistant_arg_opt_bool(args, 'enabled') {
				?bool(val)
			} else if has_existing {
				?bool(existing.enabled)
			} else {
				?bool(none)
			}
			input := AutomationInput{
				id:           raw_id
				project_id:   if 'project_id' in args {
					assistant_arg_string(args, 'project_id')
				} else if has_existing {
					existing.project_id
				} else {
					''
				}
				name:         name
				schedule:     if 'schedule' in args {
					assistant_arg_string(args, 'schedule')
				} else if has_existing {
					existing.schedule
				} else {
					''
				}
				trigger_kind: if 'trigger_kind' in args {
					assistant_arg_string(args, 'trigger_kind')
				} else if has_existing {
					existing.trigger_kind
				} else {
					''
				}
				prompt:       if 'prompt' in args {
					assistant_arg_string(args, 'prompt')
				} else if has_existing {
					existing.prompt
				} else {
					''
				}
				preset_id:    if 'preset_id' in args {
					assistant_arg_string(args, 'preset_id')
				} else if has_existing {
					existing.preset_id
				} else {
					''
				}
				enabled:      enabled
			}
			saved := store.upsert_automation(input, raw_id) or {
				return encode_agent_tool_error(err.msg()), false
			}
			return json2.encode({
				'ok':         json2.Any(true)
				'automation': json2.decode[json2.Any](json2.encode(saved)) or { json2.null }
			}), true
		}
		'delete' {
			id := assistant_arg_string(args, 'id')
			if id.len == 0 {
				return encode_agent_tool_error('id is required to delete an automation'), false
			}
			deleted := store.delete_automation(id) or {
				return encode_agent_tool_error(err.msg()), false
			}
			if !deleted {
				return encode_agent_tool_error('automation not found'), false
			}
			return json2.encode({
				'ok':      json2.Any(true)
				'deleted': json2.Any(normalize_clean_slate_slug(id))
			}), true
		}
		'trigger' {
			id := assistant_arg_string(args, 'id')
			if id.len == 0 {
				return encode_agent_tool_error('id is required to trigger an automation'), false
			}
			auto, run := store.trigger_automation_run(id) or {
				return encode_agent_tool_error(err.msg()), false
			}
			return json2.encode({
				'ok':         json2.Any(true)
				'automation': json2.decode[json2.Any](json2.encode(auto)) or { json2.null }
				'run':        json2.decode[json2.Any](json2.encode(run)) or { json2.null }
			}), true
		}
		else {
			return encode_agent_tool_error('action must be upsert, delete, or trigger'), false
		}
	}
}

fn execute_veasel_manage_project_memory(app &App, args map[string]json2.Any) (string, bool) {
	action := assistant_arg_string(args, 'action').to_lower()
	project_id := assistant_arg_string(args, 'project_id')
	if project_id.len == 0 {
		return encode_agent_tool_error('project_id is required'), false
	}
	mut store := app.store
	match action {
		'list' {
			memories := store.list_project_memories(project_id) or {
				return encode_agent_tool_error(err.msg()), false
			}
			return json2.encode({
				'ok':         json2.Any(true)
				'project_id': json2.Any(project_id.to_lower())
				'count':      json2.Any(memories.len)
				'memories':   json2.decode[json2.Any](json2.encode(memories)) or {
					json2.Any([]json2.Any{})
				}
			}), true
		}
		'search' {
			query := assistant_arg_string(args, 'query')
			limit := assistant_arg_int(args, 'limit', 20)
			memories := store.search_project_memories(project_id, query, limit) or {
				return encode_agent_tool_error(err.msg()), false
			}
			return json2.encode({
				'ok':         json2.Any(true)
				'project_id': json2.Any(project_id.to_lower())
				'count':      json2.Any(memories.len)
				'memories':   json2.decode[json2.Any](json2.encode(memories)) or {
					json2.Any([]json2.Any{})
				}
			}), true
		}
		'upsert' {
			mut memory_id := assistant_arg_string(args, 'memory_id')
			if memory_id.len == 0 {
				memory_id = assistant_arg_string(args, 'id')
			}
			saved := store.upsert_project_memory(project_id, ProjectMemoryInput{
				id:      memory_id
				kind:    assistant_arg_string(args, 'kind')
				title:   assistant_arg_string(args, 'title')
				body_md: assistant_arg_string(args, 'body_md')
				pinned:  assistant_arg_bool(args, 'pinned', false)
			}, memory_id) or { return encode_agent_tool_error(err.msg()), false }
			return json2.encode({
				'ok':     json2.Any(true)
				'memory': json2.decode[json2.Any](json2.encode(saved)) or { json2.null }
			}), true
		}
		'delete' {
			mut memory_id := assistant_arg_string(args, 'memory_id')
			if memory_id.len == 0 {
				memory_id = assistant_arg_string(args, 'id')
			}
			deleted := store.delete_project_memory(project_id, memory_id) or {
				return encode_agent_tool_error(err.msg()), false
			}
			if !deleted {
				return encode_agent_tool_error('project memory not found'), false
			}
			return json2.encode({
				'ok':      json2.Any(true)
				'deleted': json2.Any(normalize_clean_slate_slug(memory_id))
			}), true
		}
		else {
			return encode_agent_tool_error('action must be list, search, upsert, or delete'), false
		}
	}
}

fn execute_veasel_sync_manifest(app &App, args map[string]json2.Any) (string, bool) {
	action_raw := assistant_arg_string(args, 'action').to_lower()
	action := if action_raw.len == 0 { 'status' } else { action_raw }
	mut store := app.store
	manifest_path, exists, in_sync, manifest, encoded := veasel_manifest_sync_status(mut store)
	match action {
		'status' {
			return json2.encode({
				'ok':               json2.Any(true)
				'path':             json2.Any(manifest_path)
				'manifest_exists':  json2.Any(exists)
				'manifest_in_sync': json2.Any(in_sync)
				'project_groups':   json2.Any(manifest.project_groups.len)
				'projects':         json2.Any(manifest.projects.len)
				'presets':          json2.Any(manifest.presets.len)
				'automations':      json2.Any(manifest.automations.len)
			}), true
		}
		'export' {
			ensure_directory(os.dir(manifest_path)) or {
				return encode_agent_tool_error('Unable to create manifest directory: ${err.msg()}'), false
			}
			write_private_file_atomic(manifest_path, encoded + '\n') or {
				return encode_agent_tool_error('Unable to write manifest: ${err.msg()}'), false
			}
			return json2.encode({
				'ok':               json2.Any(true)
				'path':             json2.Any(manifest_path)
				'manifest_exists':  json2.Any(true)
				'manifest_in_sync': json2.Any(true)
				'project_groups':   json2.Any(manifest.project_groups.len)
				'projects':         json2.Any(manifest.projects.len)
				'presets':          json2.Any(manifest.presets.len)
				'automations':      json2.Any(manifest.automations.len)
			}), true
		}
		else {
			return encode_agent_tool_error('action must be status or export'), false
		}
	}
}
