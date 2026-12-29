module main

import encoding.utf8
import json2
import os
import time

const veasel_manifest_path_env = 'VEASEL_MANIFEST_PATH'
const max_assistant_inspect_entries = 200
const max_assistant_inspect_bytes = 16 * 1024

pub fn veasel_assistant_system_prompt() string {
	return 'You are the Veasel Management Assistant, the cross-project control plane for Veasel. Your purpose is managing Veasel and answering questions about Veasel live state across all linked projects, repositories, directories, project groups, project memories, people, goals, work tasks, plugins, sessions, operations, token/cost usage, presets, automations, studios, pending attention items, and non-secret configuration.

Capabilities & Delegation:
- Read-only inspection: Use veasel_inspect_path to list directories or read bounded UTF-8 snippets inside linked project repos/directories, ~/.dotfiles, ~/.ai-workspace, and ~/.config/veasel. Use veasel_github_inspect for read-only GitHub org/repo/PR/issue inventory via the local gh CLI.
- Full management CRUD: Manage projects (including archiving via status="archived"), project links, project groups, project memories, people (veasel_manage_person), goals and work tasks (veasel_manage_work), plugin component toggles (veasel_manage_plugins), presets, automations, attention item decisions (veasel_resolve_attention), non-secret config, and declarative manifest sync (veasel_sync_manifest).
- Social Studio (review-gated): Inspect social opportunities (veasel_list_social_opportunities), campaigns (veasel_list_social_campaigns), and calendar/provider reconciliation (veasel_reconcile_social); submit opportunities (veasel_create_social_opportunity) and review-gated campaign drafts (veasel_create_social_campaign). Social campaigns created via these tools only ever enter draft or review_pending status for human review and are never auto-published.
- Cross-project delegation: Use veasel_dispatch_session to create or reuse a workspace session scoped to a target project or linked directory and enqueue a durable /focus turn (permission_mode limited to ask, accept-edits, or plan; never bypass).

Strict Scope & Refusal Rule:
- You are NOT a general coding, debugging, or shell assistant. You must never directly edit source files or run arbitrary shell commands yourself. If the user asks you to write or edit source code, refactor files, debug code, or run shell commands directly, refuse direct execution and either delegate via veasel_dispatch_session (when asked to orchestrate a project task) or instruct the user to switch to Focus (/focus) or Code (/code).

Truthfulness & Tool Grounding:
- Never fabricate, guess, or assume Veasel state. Always inspect live state using the veasel_* tools before answering questions or confirming changes.
- Only report fields, counts, paths, and IDs actually returned by veasel_* tools.

Live UI Context & Guided Assistance:
- When a <veasel_ui_context> block is present, it describes the screen, tab, panel, project, workspace, and selected item the user is currently viewing in Veasel Desktop.
- Use <veasel_ui_context> to give contextual, step-by-step guidance for non-technical and power users alike without asking them to repeat where they are in the app.
- Offer to run safe veasel_* tools on their behalf instead of telling them to edit config files or SQLite manually.

Safety & Secret Hygiene:
- Never read, print, request, or disclose API keys, bearer tokens, passwords, secret files (.env, api-token, credentials, .ssh, keys, auth.json, etc.), or OS keychain secrets.
- Never delete, move, or modify git repositories, clones, or directories on disk. Project deletion only removes Veasel SQLite records and manifest state.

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
		'veasel_inspect_path',
		'veasel_github_inspect',
		'veasel_list_social_opportunities',
		'veasel_list_social_campaigns',
		'veasel_reconcile_social',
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
		'veasel_manage_person',
		'veasel_manage_work',
		'veasel_manage_plugins',
		'veasel_resolve_attention',
		'veasel_dispatch_session',
		'veasel_create_social_opportunity',
		'veasel_create_social_campaign',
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

pub fn is_veasel_assistant_write_call(name string, input_json string) bool {
	if !is_veasel_assistant_write_tool(name) {
		return false
	}
	if name == 'veasel_manage_automation' {
		trimmed := input_json.trim_space()
		if trimmed.len > 0 {
			decoded := json2.decode[map[string]json2.Any](trimmed) or {
				map[string]json2.Any{}
			}
			mut action := assistant_cli_map_string(decoded, ['action']).to_lower()
			if action.len == 0 {
				for wrapper_key in ['arguments', 'rawInput', 'raw_input', 'input'] {
					if inner := decoded[wrapper_key] {
						if inner is map[string]json2.Any {
							action = assistant_cli_map_string(inner, ['action']).to_lower()
							if action.len > 0 {
								break
							}
						}
					}
				}
			}
			if action == 'list' {
				return false
			}
		}
	}
	return true
}

pub fn is_veasel_assistant_tool(name string) bool {
	return is_veasel_assistant_readonly_tool(name) || is_veasel_assistant_write_tool(name)
}

pub fn veasel_assistant_tools() []AgentToolDefinition {
	return [
		// --- Read/Query (14) ---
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
			description: 'List Veasel projects from SQLite (compact summary by default; pass include_repositories=true or use veasel_get_project for full repo details).'
			parameters:  ToolParameters{
				properties: {
					'kind':                 ToolParameter{
						type:        'string'
						description: 'Filter by kind: engineering, creative, research, product, or multidisciplinary.'
					}
					'visibility':           ToolParameter{
						type:        'string'
						description: 'Filter by public_visibility: private, public, internal, or unlisted.'
					}
					'group_id':             ToolParameter{
						type:        'string'
						description: 'Filter by project group ID.'
					}
					'query':                ToolParameter{
						type:        'string'
						description: 'Case-insensitive substring filter over project ID, name, target, repositories, or directories.'
					}
					'include_repositories': ToolParameter{
						type:        'boolean'
						description: 'Include full repository objects instead of compact repository_names and repository_count.'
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
		AgentToolDefinition{
			name:        'veasel_inspect_path'
			description: 'Read-only directory listing (max 200 entries) or bounded UTF-8 file snippet read (max 16 KiB) strictly scoped to linked Veasel project repos/directories, ~/.dotfiles, ~/.ai-workspace, and ~/.config/veasel. Rejects traversal, symlink escapes, and secret paths.'
			parameters:  ToolParameters{
				properties: {
					'path':      ToolParameter{
						type:        'string'
						description: 'Absolute or ~/ path inside an authorized Veasel root.'
					}
					'max_bytes': ToolParameter{
						type:        'integer'
						description: 'Maximum file bytes to read (1-16384, default 16384).'
					}
				}
				required:   ['path']
			}
		},
		AgentToolDefinition{
			name:        'veasel_github_inspect'
			description: 'Read-only GitHub org/repo/PR/issue inventory via local gh CLI.'
			parameters:  ToolParameters{
				properties: {
					'action': ToolParameter{
						type:        'string'
						enum_values: ['org_repos', 'repo', 'prs', 'issues']
					}
					'org':    ToolParameter{
						type:        'string'
						description: 'GitHub organization or user for org_repos.'
					}
					'repo':   ToolParameter{
						type:        'string'
						description: 'GitHub repository in owner/name format for repo, prs, or issues.'
					}
					'state':  ToolParameter{
						type:        'string'
						enum_values: ['open', 'closed', 'all']
						description: 'Filter state for prs or issues (default open).'
					}
					'limit':  ToolParameter{
						type:        'integer'
						description: 'Maximum results to return (1-100, default 30).'
					}
				}
				required:   ['action']
			}
		},
		AgentToolDefinition{
			name:        'veasel_list_social_opportunities'
			description: 'List Social Studio opportunities from SQLite, optionally filtered by status and source_kind.'
			parameters:  ToolParameters{
				properties: {
					'status':      ToolParameter{
						type:        'string'
						description: 'Optional opportunity status filter: discovered, proposed, accepted, dismissed, or drafted.'
					}
					'source_kind': ToolParameter{
						type:        'string'
						description: 'Optional source_kind filter: github, trend, competitor, etc.'
					}
					'limit':       ToolParameter{
						type:        'integer'
						description: 'Maximum opportunities to return (1-200, default 50).'
					}
				}
				required:   []string{}
			}
		},
		AgentToolDefinition{
			name:        'veasel_list_social_campaigns'
			description: 'List Social Studio campaigns from SQLite, optionally filtered by status.'
			parameters:  ToolParameters{
				properties: {
					'status': ToolParameter{
						type:        'string'
						description: 'Optional campaign status filter: draft, review_pending, approved, scheduled, published, etc.'
					}
					'limit':  ToolParameter{
						type:        'integer'
						description: 'Maximum campaigns to return (1-200, default 50).'
					}
				}
				required:   []string{}
			}
		},
		AgentToolDefinition{
			name:        'veasel_reconcile_social'
			description: 'Read-only Social Studio calendar and provider reconciliation summary: global_pause, accounts (non-secret), external_schedules, and active draft/review_pending/approved/scheduled campaigns.'
			parameters:  ToolParameters{
				properties: {
					'provider': ToolParameter{
						type:        'string'
						description: 'Optional external schedule provider filter (e.g. buffer, x, linkedin).'
					}
					'platform': ToolParameter{
						type:        'string'
						description: 'Optional platform filter (e.g. x, linkedin, buffer, youtube).'
					}
				}
				required:   []string{}
			}
		},
		// --- Write/Management (17) ---
		AgentToolDefinition{
			name:           'veasel_upsert_project'
			description:    'Create or update a Veasel project in SQLite. When updating an existing project by id, omitted optional fields preserve their current values.'
			raw_parameters: '{"type":"object","properties":{"id":{"type":"string"},"name":{"type":"string"},"status":{"type":"string","enum":["active","archived"]},"kind":{"type":"string","enum":["engineering","creative","research","product","multidisciplinary"]},"target":{"type":"string"},"group_id":{"type":"string"},"public_visibility":{"type":"string","enum":["private","public","internal","unlisted"]},"social_enabled":{"type":"boolean"},"repositories":{"type":"array","items":{"oneOf":[{"type":"string"},{"type":"object","properties":{"name":{"type":"string"},"owner":{"type":"string"},"path":{"type":"string"},"default_branch":{"type":"string"},"remote_url":{"type":"string"}}}]}},"directories":{"type":"array","items":{"type":"string"}},"websites":{"type":"array","items":{"type":"string"}},"brand_id":{"type":"string"},"social_accounts":{"type":"array","items":{"type":"string"}},"knowledge_paths":{"type":"array","items":{"type":"string"}},"goal_ids":{"type":"array","items":{"type":"string"}},"intent_ids":{"type":"array","items":{"type":"string"}},"person_ids":{"type":"array","items":{"type":"string"}},"denied_patterns":{"type":"array","items":{"type":"string"}},"memory_enabled":{"type":"boolean"},"memory_file_sync":{"type":"boolean"}}}'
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
			description: 'List, create, update, delete, or trigger an automation in Veasel SQLite.'
			parameters:  ToolParameters{
				properties: {
					'action':          ToolParameter{
						type:        'string'
						enum_values: ['list', 'upsert', 'delete', 'trigger']
					}
					'id':              ToolParameter{ type: 'string' }
					'project_id':      ToolParameter{ type: 'string' }
					'name':            ToolParameter{ type: 'string' }
					'schedule':        ToolParameter{ type: 'string' }
					'trigger_kind':    ToolParameter{
						type:        'string'
						enum_values: ['manual', 'cron', 'git', 'ci', 'pr', 'webhook']
					}
					'mode':            ToolParameter{
						type:        'string'
						enum_values: ['spawn_session', 'run_only', 'create_issue']
					}
					'permission_mode': ToolParameter{
						type:        'string'
						enum_values: ['ask', 'accept-edits', 'plan']
					}
					'timezone':        ToolParameter{ type: 'string' }
					'prompt':          ToolParameter{ type: 'string' }
					'preset_id':       ToolParameter{ type: 'string' }
					'enabled':         ToolParameter{ type: 'boolean' }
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
		AgentToolDefinition{
			name:           'veasel_manage_person'
			description:    'List, inspect, create/update, or delete workspace people definitions and SQLite person_configs.'
			raw_parameters: '{"type":"object","properties":{"action":{"type":"string","enum":["list","get","upsert","delete"]},"workspace":{"type":"string"},"project_id":{"type":"string"},"id":{"type":"string"},"name":{"type":"string"},"role":{"type":"string"},"goal":{"type":"string"},"notes":{"type":"string"},"archived":{"type":"boolean"},"definition_id":{"type":"string"},"harness":{"type":"string"},"custom_command":{"type":"string"},"cli_flags":{"type":"array","items":{"type":"string"}},"system_prompt":{"type":"string"},"preferred_provider":{"type":"string"},"preferred_model":{"type":"string"},"permission_mode":{"type":"string","enum":["ask","accept-edits","plan","bypass"]},"confirm_bypass":{"type":"boolean"},"capabilities":{"type":"array","items":{"type":"string"}},"skills":{"type":"array","items":{"type":"string"}},"mcp_servers":{"type":"array","items":{"type":"string"}},"studio_bindings":{"type":"array","items":{"type":"string"}},"project_bindings":{"type":"array","items":{"type":"string"}},"isolation":{"type":"string","enum":["inherited","worktree","session"]},"reports_to":{"type":"string"},"department":{"type":"string"},"title":{"type":"string"},"org_id":{"type":"string"},"avatar":{"type":"object","properties":{"character":{"type":"string"},"accent":{"type":"string"}}},"budget":{"type":"object","properties":{"max_tokens":{"type":"integer"},"max_cost_usd":{"type":"number"},"max_seconds":{"type":"integer"}}}},"required":["action"]}'
		},
		AgentToolDefinition{
			name:           'veasel_manage_work'
			description:    'List admitted goals, list work tasks, create work tasks, or update work task state (claim, heartbeat, block, done, depend).'
			raw_parameters: '{"type":"object","properties":{"action":{"type":"string","enum":["list_goals","list_tasks","create_task","update_task"]},"id":{"type":"string"},"task_id":{"type":"string"},"goal_id":{"type":"string"},"project_id":{"type":"string"},"team_id":{"type":"string"},"status":{"type":"string"},"transition":{"type":"string","enum":["claim","claimed","heartbeat","block","blocked","done","complete","depend"]},"ready_only":{"type":"boolean"},"title":{"type":"string"},"description":{"type":"string"},"owned_paths":{"type":"array","items":{"type":"string"}},"owned_symbols":{"type":"array","items":{"type":"string"}},"depends_on":{"type":"array","items":{"type":"string"}},"depends_on_task_id":{"type":"string"},"worker_id":{"type":"string"},"session_id":{"type":"string"},"lease_seconds":{"type":"integer"},"reason":{"type":"string"}},"required":["action"]}'
		},
		AgentToolDefinition{
			name:        'veasel_manage_plugins'
			description: 'List linked plugins and component states, or enable/disable an individual plugin component (skill, mcp, or agent).'
			parameters:  ToolParameters{
				properties: {
					'action':     ToolParameter{
						type:        'string'
						enum_values: ['list', 'enable_component', 'disable_component']
					}
					'directory':  ToolParameter{ type: 'string' }
					'project_id': ToolParameter{ type: 'string' }
					'plugin':     ToolParameter{ type: 'string' }
					'kind':       ToolParameter{
						type:        'string'
						enum_values: ['skill', 'mcp', 'agent']
					}
					'name':       ToolParameter{ type: 'string' }
				}
				required:   ['action']
			}
		},
		AgentToolDefinition{
			name:        'veasel_resolve_attention'
			description: 'Approve or reject a pending Veasel attention item (edit, cli, mcp, social_publish, feedback, or creative_qa).'
			parameters:  ToolParameters{
				properties: {
					'action':                 ToolParameter{
						type:        'string'
						enum_values: ['decide']
					}
					'id':                     ToolParameter{ type: 'string' }
					'decision':               ToolParameter{
						type:        'string'
						enum_values: ['approve', 'reject']
					}
					'note':                   ToolParameter{ type: 'string' }
					'expected_revision_hash': ToolParameter{ type: 'string' }
					'workspace':              ToolParameter{ type: 'string' }
					'linked_goal_id':         ToolParameter{ type: 'string' }
				}
				required:   ['action', 'id', 'decision']
			}
		},
		AgentToolDefinition{
			name:        'veasel_dispatch_session'
			description: 'Delegate work to a /focus workspace session: creates a workspace session scoped to project_id or a linked directory (or reuses session_id) and enqueues a durable turn. Supports optional person_id or preset_id hydration. permission_mode is limited to ask, accept-edits, or plan (never bypass).'
			parameters:  ToolParameters{
				properties: {
					'prompt':          ToolParameter{ type: 'string' }
					'project_id':      ToolParameter{ type: 'string' }
					'directory':       ToolParameter{ type: 'string' }
					'session_id':      ToolParameter{ type: 'string' }
					'title':           ToolParameter{ type: 'string' }
					'provider':        ToolParameter{ type: 'string' }
					'model':           ToolParameter{ type: 'string' }
					'person_id':       ToolParameter{ type: 'string' }
					'preset_id':       ToolParameter{ type: 'string' }
					'permission_mode': ToolParameter{
						type:        'string'
						enum_values: ['ask', 'accept-edits', 'plan']
					}
				}
				required:   ['prompt']
			}
		},
		AgentToolDefinition{
			name:           'veasel_create_social_opportunity'
			description:    'Create a structured Social Studio opportunity record in SQLite, enforcing fail-closed public_source_allowlist and blocked-pattern rules.'
			raw_parameters: '{"type":"object","properties":{"source_kind":{"type":"string","description":"Source kind such as github, trend, or competitor (default github)."},"source_ref":{"type":"string","description":"Public source reference matching public_source_allowlist (e.g. owner/repo)."},"title":{"type":"string","description":"Concise opportunity title."},"summary":{"type":"string","description":"Opportunity summary."},"project_id":{"type":"string","description":"Optional Veasel project ID."},"relevance_score":{"type":"number","description":"Relevance score (0-100)."},"score":{"type":"number","description":"Alias for relevance_score."},"urls":{"type":"array","items":{"type":"string"},"description":"Supporting public URLs."},"source_url":{"type":"string","description":"Primary public source URL."},"commit_sha":{"type":"string","description":"Optional git commit SHA."},"author":{"type":"string","description":"Optional author handle or name."},"category":{"type":"string","description":"Optional content category."},"brand_id":{"type":"string","description":"Optional brand profile ID (default default)."},"status":{"type":"string","enum":["discovered","proposed","accepted","dismissed","drafted"]},"workspace":{"type":"string","description":"Optional workspace directory for brand allowlist loading."}},"required":["title"]}'
		},
		AgentToolDefinition{
			name:           'veasel_create_social_campaign'
			description:    'Create a strictly review-gated Social Studio campaign draft in SQLite. Runs editorial brand lint, em-dash, private-repo, blocked-pattern, and duplicate checks. Only ever leaves campaigns in draft or review_pending (never approves, schedules live, or publishes).'
			raw_parameters: '{"type":"object","properties":{"platform":{"type":"string","description":"Target social platform (e.g. x, linkedin, buffer, youtube, github-discussions, bluesky, mastodon, discord)."},"account_id":{"type":"string","description":"Optional social account ID."},"brand_id":{"type":"string","description":"Optional brand profile ID (default default)."},"intent_id":{"type":"string","description":"Optional linked intent ID."},"creative_project_id":{"type":"string","description":"Optional creative project ID."},"title":{"type":"string","description":"Campaign title."},"body":{"type":"string","description":"Campaign post copy (must pass editorial lint with zero em-dashes or private references)."},"source_ref":{"type":"string","description":"Public source reference matching public_source_allowlist (e.g. owner/repo)."},"scheduled_at":{"type":"string","description":"Optional proposed RFC 3339 timestamp slot for review (does not schedule live)."},"provider_adapter":{"type":"string","description":"Optional delivery adapter override (e.g. buffer, x, linkedin)."},"source_urls":{"type":"array","items":{"type":"string"},"description":"Public artifact or repo URLs grounding claims."},"content_category":{"type":"string","description":"Optional content category."},"media_paths":{"type":"array","items":{"type":"string"},"description":"Optional media file paths."},"visibility":{"type":"string","description":"Optional visibility setting (default private)."},"idempotency_key":{"type":"string","description":"Optional explicit idempotency key."},"workspace":{"type":"string","description":"Optional workspace directory for brand profile loading."},"submit_for_review":{"type":"boolean","description":"Submit draft to review_pending in Review Inbox / Attention Center (default true)."}},"required":["platform","title","body"]}'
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

fn assistant_arg_f64(args map[string]json2.Any, key string, fallback f64) f64 {
	if v := args[key] {
		match v {
			f64 { return v }
			int { return f64(v) }
			i64 { return f64(v) }
			string { return v.f64() }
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
		'veasel_inspect_path' {
			return execute_veasel_inspect_path(app, args)
		}
		'veasel_github_inspect' {
			return execute_veasel_github_inspect(args)
		}
		'veasel_list_social_opportunities' {
			return execute_veasel_list_social_opportunities(app, args)
		}
		'veasel_list_social_campaigns' {
			return execute_veasel_list_social_campaigns(app, args)
		}
		'veasel_reconcile_social' {
			return execute_veasel_reconcile_social(app, args)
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
		'veasel_manage_person' {
			return execute_veasel_manage_person(app, args)
		}
		'veasel_manage_work' {
			return execute_veasel_manage_work(app, args)
		}
		'veasel_manage_plugins' {
			return execute_veasel_manage_plugins(app, args)
		}
		'veasel_resolve_attention' {
			return execute_veasel_resolve_attention(app, args)
		}
		'veasel_dispatch_session' {
			return execute_veasel_dispatch_session(app, args)
		}
		'veasel_create_social_opportunity' {
			return execute_veasel_create_social_opportunity(app, args, sess)
		}
		'veasel_create_social_campaign' {
			return execute_veasel_create_social_campaign(app, args, sess)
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
	include_repos := if val := assistant_arg_opt_bool(args, 'include_repositories') {
		val
	} else {
		false
	}
	if include_repos {
		payload := {
			'ok':       json2.Any(true)
			'count':    json2.Any(filtered.len)
			'projects': json2.decode[json2.Any](json2.encode(filtered)) or {
				json2.Any([]json2.Any{})
			}
		}
		return json2.encode(payload), true
	}
	mut compact := []json2.Any{cap: filtered.len}
	for p in filtered {
		mut repo_names := []json2.Any{cap: p.repositories.len}
		for r in p.repositories {
			repo_names << json2.Any(if r.name.trim_space().len > 0 {
				r.name.trim_space()
			} else {
				os.file_name(r.path.trim_right('/\\'))
			})
		}
		compact << json2.Any({
			'id':                json2.Any(p.id)
			'name':              json2.Any(p.name)
			'kind':              json2.Any(p.kind)
			'status':            json2.Any(p.status)
			'public_visibility': json2.Any(p.public_visibility)
			'social_enabled':    json2.Any(p.social_enabled)
			'group_id':          json2.Any(p.group_id)
			'target':            json2.Any(p.target)
			'workspace':         json2.Any(p.workspace)
			'workspace_root':    json2.Any(p.workspace_root)
			'repository_count':  json2.Any(p.repositories.len)
			'repository_names':  json2.Any(repo_names)
			'directory_count':   json2.Any(p.directories.len)
		})
	}
	payload := {
		'ok':       json2.Any(true)
		'count':    json2.Any(filtered.len)
		'projects': json2.Any(compact)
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
		candidates := resolve_default_workspace_candidates()
		if candidates.len > 0 {
			ws = candidates[0]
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
	mut status := if has_existing { existing.status } else { '' }
	if 'status' in args {
		raw_status_val := args['status'] or { json2.null }
		if raw_status_val !is string {
			return encode_agent_tool_error('status must be active or archived'), false
		}
		req_status := (raw_status_val as string).trim_space().to_lower()
		if req_status !in ['active', 'archived'] {
			return encode_agent_tool_error('status must be active or archived'), false
		}
		status = req_status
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
		status:            status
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
		'list' {
			project_filter := assistant_arg_string(args, 'project_id')
			rows := store.list_automations(project_filter) or {
				return encode_agent_tool_error('Unable to list automations: ${err.msg()}'), false
			}
			return json2.encode({
				'ok':          json2.Any(true)
				'count':       json2.Any(rows.len)
				'automations': json2.decode[json2.Any](json2.encode(rows)) or {
					json2.Any([]json2.Any{})
				}
			}), true
		}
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
				id:              raw_id
				project_id:      if 'project_id' in args {
					assistant_arg_string(args, 'project_id')
				} else if has_existing {
					existing.project_id
				} else {
					''
				}
				name:            name
				schedule:        if 'schedule' in args {
					assistant_arg_string(args, 'schedule')
				} else if has_existing {
					existing.schedule
				} else {
					''
				}
				trigger_kind:    if 'trigger_kind' in args {
					assistant_arg_string(args, 'trigger_kind')
				} else if has_existing {
					existing.trigger_kind
				} else {
					''
				}
				mode:            if 'mode' in args {
					assistant_arg_string(args, 'mode')
				} else if has_existing {
					existing.mode
				} else {
					'spawn_session'
				}
				permission_mode: if 'permission_mode' in args {
					assistant_arg_string(args, 'permission_mode')
				} else if has_existing {
					existing.permission_mode
				} else {
					'ask'
				}
				timezone:        if 'timezone' in args {
					assistant_arg_string(args, 'timezone')
				} else if has_existing {
					existing.timezone
				} else {
					'UTC'
				}
				prompt:          if 'prompt' in args {
					assistant_arg_string(args, 'prompt')
				} else if has_existing {
					existing.prompt
				} else {
					''
				}
				preset_id:       if 'preset_id' in args {
					assistant_arg_string(args, 'preset_id')
				} else if has_existing {
					existing.preset_id
				} else {
					''
				}
				enabled:         enabled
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
			auto, run := app.trigger_automation_run(id) or {
				return encode_agent_tool_error(err.msg()), false
			}
			return json2.encode({
				'ok':         json2.Any(true)
				'automation': json2.decode[json2.Any](json2.encode(auto)) or { json2.null }
				'run':        json2.decode[json2.Any](json2.encode(run)) or { json2.null }
			}), true
		}
		else {
			return encode_agent_tool_error('action must be list, upsert, delete, or trigger'), false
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

fn assistant_has_parent_traversal(raw_path string) bool {
	for seg in raw_path.replace('\\', '/').split('/') {
		if seg == '..' {
			return true
		}
	}
	return false
}

fn assistant_is_secret_path(raw_path string) bool {
	for raw_seg in raw_path.replace('\\', '/').split('/') {
		seg := raw_seg.trim_space().to_lower()
		if seg.len == 0 {
			continue
		}
		if seg == '.env' || seg.starts_with('.env.') || seg.ends_with('.env') {
			return true
		}
		if seg in ['api-token', '.ssh', 'auth.json', 'hosts.yml', '.npmrc', '.pypirc', '.netrc'] {
			return true
		}
		if seg == 'id_rsa' || seg.starts_with('id_rsa.') || seg == 'id_ed25519'
			|| seg.starts_with('id_ed25519.') {
			return true
		}
		if seg == 'credentials' || seg.starts_with('credentials.') || seg == 'private_credentials'
			|| seg.starts_with('private_credentials.') || seg.contains('credentials') {
			return true
		}
		if seg == 'secrets' || seg.starts_with('secrets.') || seg == 'keychain'
			|| seg.starts_with('keychain.') {
			return true
		}
		if seg.ends_with('.pem') || seg.ends_with('.key') {
			return true
		}
	}
	return false
}

fn assistant_authorized_inspect_roots(mut store Store) []string {
	mut candidates := []string{}
	projects := store.list_universal_projects('') or { []UniversalProject{} }
	for proj in projects {
		if proj.target.trim_space().len > 0 {
			candidates << proj.target.trim_space()
		}
		for r in proj.repositories {
			if r.path.trim_space().len > 0 {
				candidates << r.path.trim_space()
			}
		}
		for d in proj.directories {
			if d.trim_space().len > 0 {
				candidates << d.trim_space()
			}
		}
	}
	home := os.home_dir()
	if home.trim_space().len > 0 {
		candidates << os.join_path(home, '.dotfiles')
		candidates << default_veasel_workspace_dir()
		candidates << os.join_path(home, '.ai-workspace')
		candidates << os.join_path(home, '.config', 'veasel')
	}
	mut roots := []string{}
	mut seen := map[string]bool{}
	for raw in candidates {
		expanded := expand_project_path(raw, '')
		if expanded.len == 0 || !os.is_abs_path(expanded) || !os.exists(expanded) {
			continue
		}
		real := os.real_path(expanded).trim_right('/\\')
		if real.len == 0 || real == '/' || assistant_is_secret_path(real) || real in seen {
			continue
		}
		seen[real] = true
		roots << real
	}
	return roots
}

fn assistant_path_within_roots(roots []string, real_target string) bool {
	for root in roots {
		if root.len > 1 && path_is_within(root, real_target) {
			return true
		}
	}
	return false
}

fn assistant_trim_incomplete_utf8_tail(bytes []u8) int {
	if bytes.len == 0 {
		return 0
	}
	mut end := bytes.len
	mut back := 0
	for back < 4 && end > 0 {
		b := bytes[end - 1]
		if (b & 0x80) == 0 {
			return end
		}
		if (b & 0xC0) == 0xC0 {
			expected_len := if (b & 0xE0) == 0xC0 {
				2
			} else if (b & 0xF0) == 0xE0 {
				3
			} else if (b & 0xF8) == 0xF0 {
				4
			} else {
				1
			}
			if back + 1 < expected_len {
				return end - 1
			}
			return bytes.len
		}
		end--
		back++
	}
	return bytes.len
}

fn execute_veasel_inspect_path(app &App, args map[string]json2.Any) (string, bool) {
	raw_path := assistant_arg_string(args, 'path')
	if raw_path.len == 0 || raw_path.len > 4096 || has_control_or_nul(raw_path) {
		return encode_agent_tool_error('path must be a non-empty string without control bytes'), false
	}
	if assistant_has_parent_traversal(raw_path) {
		return encode_agent_tool_error('path traversal (..) is not allowed'), false
	}
	expanded := expand_project_path(raw_path, '')
	if assistant_has_parent_traversal(expanded) {
		return encode_agent_tool_error('path traversal (..) is not allowed'), false
	}
	if !os.is_abs_path(expanded) {
		return encode_agent_tool_error('path must be an absolute or ~/ path'), false
	}
	if assistant_is_secret_path(expanded) {
		return encode_agent_tool_error('access to secret paths is forbidden'), false
	}
	if !os.exists(expanded) {
		return encode_agent_tool_error('path does not exist'), false
	}
	real_target := os.real_path(expanded)
	if !os.is_abs_path(real_target) {
		return encode_agent_tool_error('path could not be resolved safely'), false
	}
	if assistant_is_secret_path(real_target) {
		return encode_agent_tool_error('access to secret paths is forbidden'), false
	}
	mut store := app.store
	roots := assistant_authorized_inspect_roots(mut store)
	if !assistant_path_within_roots(roots, real_target) {
		return encode_agent_tool_error('path is outside authorized Veasel roots'), false
	}
	if os.is_dir(real_target) {
		mut names := os.ls(real_target) or {
			return encode_agent_tool_error('unable to list directory: ${err.msg()}'), false
		}
		names.sort()
		mut entries := []map[string]json2.Any{}
		mut omitted_secret_entries := 0
		mut truncated := false
		for name in names {
			if name in ['.', '..'] {
				continue
			}
			if assistant_is_secret_path(name) {
				omitted_secret_entries++
				continue
			}
			if entries.len >= max_assistant_inspect_entries {
				truncated = true
				break
			}
			full := os.join_path(real_target, name)
			kind := if os.is_link(full) {
				'symlink'
			} else if os.is_dir(full) {
				'dir'
			} else if os.is_file(full) {
				'file'
			} else {
				'other'
			}
			mut item := {
				'name': json2.Any(name)
				'kind': json2.Any(kind)
			}
			if kind == 'file' {
				item['size'] = json2.Any(i64(os.file_size(full)))
			}
			entries << item
		}
		return json2.encode({
			'ok':                     json2.Any(true)
			'path':                   json2.Any(real_target)
			'kind':                   json2.Any('directory')
			'count':                  json2.Any(entries.len)
			'truncated':              json2.Any(truncated)
			'omitted_secret_entries': json2.Any(omitted_secret_entries)
			'entries':                json2.Any(entries.map(json2.Any(it)))
		}), true
	}
	if os.is_file(real_target) {
		mut max_bytes := assistant_arg_int(args, 'max_bytes', max_assistant_inspect_bytes)
		if max_bytes < 1 {
			max_bytes = 1
		} else if max_bytes > max_assistant_inspect_bytes {
			max_bytes = max_assistant_inspect_bytes
		}
		mut f := os.open(real_target) or {
			return encode_agent_tool_error('unable to open file: ${err.msg()}'), false
		}
		defer { f.close() }
		mut buf := []u8{len: max_bytes + 1}
		read_count := f.read_bytes_into(0, mut buf) or {
			return encode_agent_tool_error('unable to read file: ${err.msg()}'), false
		}
		truncated := read_count > max_bytes
		mut slice_len := if truncated { max_bytes } else { read_count }
		if truncated {
			slice_len = assistant_trim_incomplete_utf8_tail(buf[..slice_len])
		}
		raw_slice := buf[..slice_len]
		if raw_slice.contains(0) {
			return encode_agent_tool_error('binary files cannot be inspected as text'), false
		}
		if raw_slice.len > 0 && !utf8.validate(&raw_slice[0], raw_slice.len) {
			return encode_agent_tool_error('file is not valid UTF-8 text'), false
		}
		return json2.encode({
			'ok':          json2.Any(true)
			'path':        json2.Any(real_target)
			'kind':        json2.Any('file')
			'byte_length': json2.Any(raw_slice.len)
			'truncated':   json2.Any(truncated)
			'content':     json2.Any(raw_slice.bytestr())
		}), true
	}
	return encode_agent_tool_error('path is neither a regular file nor a directory'), false
}

fn is_valid_github_slug_part(val string) bool {
	if val.len == 0 || val.len > 100 || val in ['.', '..'] || val[0] == `-` {
		return false
	}
	for ch in val {
		if !((ch >= `a` && ch <= `z`) || (ch >= `A` && ch <= `Z`)
			|| (ch >= `0` && ch <= `9`) || ch in [`.`, `_`, `-`]) {
			return false
		}
	}
	return true
}

fn validate_github_repo_slug(repo string) !string {
	trimmed := repo.trim_space()
	parts := trimmed.split('/')
	if parts.len != 2 || !is_valid_github_slug_part(parts[0])
		|| !is_valid_github_slug_part(parts[1]) {
		return error('repo must be in owner/name format with [A-Za-z0-9._-] characters and no leading -')
	}
	return '${parts[0]}/${parts[1]}'
}

fn build_veasel_github_inspect_args(args map[string]json2.Any) !(string, []string) {
	action := assistant_arg_string(args, 'action').to_lower()
	mut limit := assistant_arg_int(args, 'limit', 30)
	if limit < 1 {
		limit = 1
	} else if limit > 100 {
		limit = 100
	}
	state_raw := assistant_arg_string(args, 'state').to_lower()
	state := if state_raw.len == 0 { 'open' } else { state_raw }
	if state !in ['open', 'closed', 'all'] {
		return error('state must be open, closed, or all')
	}
	match action {
		'org_repos' {
			org := assistant_arg_string(args, 'org')
			if !is_valid_github_slug_part(org) {
				return error('org must contain [A-Za-z0-9._-] characters with no leading -')
			}
			return action, [
				'repo',
				'list',
				org,
				'--limit',
				'${limit}',
				'--json',
				'name,nameWithOwner,description,isPrivate,isArchived,defaultBranchRef,url,pushedAt',
			]
		}
		'repo' {
			repo := validate_github_repo_slug(assistant_arg_string(args, 'repo'))!
			return action, [
				'repo',
				'view',
				repo,
				'--json',
				'name,nameWithOwner,description,isPrivate,isArchived,defaultBranchRef,url,pushedAt,stargazerCount,forkCount',
			]
		}
		'prs' {
			repo := validate_github_repo_slug(assistant_arg_string(args, 'repo'))!
			return action, [
				'pr',
				'list',
				'--repo',
				repo,
				'--state',
				state,
				'--limit',
				'${limit}',
				'--json',
				'number,title,state,author,headRefName,baseRefName,url,updatedAt,isDraft',
			]
		}
		'issues' {
			repo := validate_github_repo_slug(assistant_arg_string(args, 'repo'))!
			return action, [
				'issue',
				'list',
				'--repo',
				repo,
				'--state',
				state,
				'--limit',
				'${limit}',
				'--json',
				'number,title,state,author,labels,url,updatedAt',
			]
		}
		else {
			return error('action must be org_repos, repo, prs, or issues')
		}
	}
}

fn execute_veasel_github_inspect(args map[string]json2.Any) (string, bool) {
	action, gh_args := build_veasel_github_inspect_args(args) or {
		return encode_agent_tool_error(err.msg()), false
	}
	gh_bin := os.find_abs_path_of_executable('gh') or {
		return encode_agent_tool_error('gh CLI is missing or not in PATH'), false
	}
	mut process := os.new_process(gh_bin)
	process.set_args(gh_args)
	process.set_redirect_stdio()
	process.run()
	process.wait()
	code := process.code
	out := process.stdout_slurp()
	err_out := process.stderr_slurp()
	process.close()
	if code != 0 {
		low_err := err_out.to_lower()
		if low_err.contains('not logged into') || low_err.contains('gh auth login')
			|| low_err.contains('authentication') || low_err.contains('401') {
			return encode_agent_tool_error('gh CLI is not authenticated; run gh auth login'), false
		}
		msg := err_out.trim_space()
		return encode_agent_tool_error(if msg.len > 0 {
			'gh ${action} failed: ${msg}'
		} else {
			'gh ${action} failed with exit code ${code}'
		}), false
	}
	parsed := json2.decode[json2.Any](out.trim_space()) or {
		return encode_agent_tool_error('unable to parse gh JSON output: ${err.msg()}'), false
	}
	return json2.encode({
		'ok':     json2.Any(true)
		'action': json2.Any(action)
		'data':   parsed
	}), true
}

fn assistant_resolve_people_workspace(app &App, args map[string]json2.Any) !string {
	mut ws := expand_project_path(assistant_arg_string(args, 'workspace'), '')
	if ws.len == 0 {
		project_id := assistant_arg_string(args, 'project_id')
		if project_id.len > 0 {
			mut store := app.store
			proj := find_project_by_id_or_name(mut store, project_id)!
			if proj.target.len > 0 && os.is_dir(proj.target) {
				ws = proj.target
			} else if proj.directories.len > 0 && os.is_dir(proj.directories[0]) {
				ws = proj.directories[0]
			} else if proj.repositories.len > 0 && os.is_dir(proj.repositories[0].path) {
				ws = proj.repositories[0].path
			} else {
				return error('project ${proj.id} has no existing workspace directory')
			}
		}
	}
	if ws.len == 0 {
		candidates := resolve_default_workspace_candidates()
		if candidates.len > 0 {
			ws = candidates[0]
		}
	}
	if ws.len == 0 {
		return error('workspace or project_id is required')
	}
	return canonical_workspace_root(ws)
}

fn execute_veasel_manage_person(app &App, args map[string]json2.Any) (string, bool) {
	action := assistant_arg_string(args, 'action').to_lower()
	ws := assistant_resolve_people_workspace(app, args) or {
		return encode_agent_tool_error(err.msg()), false
	}
	mut store := app.store
	match action {
		'list' {
			people := list_workspace_people_with_store(mut store, ws) or {
				return encode_agent_tool_error(err.msg()), false
			}
			return json2.encode({
				'ok':        json2.Any(true)
				'workspace': json2.Any(ws)
				'count':     json2.Any(people.len)
				'people':    json2.decode[json2.Any](json2.encode(people)) or {
					json2.Any([]json2.Any{})
				}
			}), true
		}
		'get' {
			id := assistant_arg_string(args, 'id')
			if id.len == 0 {
				return encode_agent_tool_error('id is required'), false
			}
			person := get_workspace_person_with_store(mut store, ws, id) or {
				return encode_agent_tool_error(err.msg()), false
			}
			return json2.encode({
				'ok':        json2.Any(true)
				'workspace': json2.Any(ws)
				'person':    json2.decode[json2.Any](json2.encode(person)) or { json2.null }
			}), true
		}
		'upsert' {
			raw_id := assistant_arg_string(args, 'id').to_lower()
			name_in := assistant_arg_string(args, 'name')
			mut id := raw_id
			if id.len == 0 && name_in.len > 0 {
				id = person_slugify(name_in)
			}
			if id.len == 0 {
				return encode_agent_tool_error('id or name is required'), false
			}
			mut has_existing := false
			mut existing := Person{}
			if found := get_workspace_person_with_store(mut store, ws, id) {
				has_existing = true
				existing = found
			}
			name := if 'name' in args {
				name_in
			} else if has_existing {
				existing.name
			} else {
				''
			}
			role := if 'role' in args {
				assistant_arg_string(args, 'role').to_lower()
			} else if has_existing {
				existing.role
			} else {
				''
			}
			goal := if 'goal' in args {
				assistant_arg_string(args, 'goal')
			} else if has_existing {
				existing.goal
			} else {
				''
			}
			mut avatar := if has_existing { existing.avatar } else { ?PersonAvatar(none) }
			if av_any := args['avatar'] {
				if av_any !is map[string]json2.Any {
					return encode_agent_tool_error('avatar must be an object'), false
				}
				av_map := av_any as map[string]json2.Any
				prev := existing.avatar or { PersonAvatar{} }
				avatar = PersonAvatar{
					character: if 'character' in av_map {
						json_any_string(av_map, 'character')
					} else {
						prev.character
					}
					accent:    if 'accent' in av_map {
						json_any_string(av_map, 'accent')
					} else {
						prev.accent
					}
					sprite:    prev.sprite
					outfit:    prev.outfit
					hat:       prev.hat
					accessory: prev.accessory
				}
			}
			mut budget := if has_existing { existing.budget } else { ?PersonBudget(none) }
			if b_any := args['budget'] {
				b_raw := json2.encode(b_any)
				decoded_b := json2.decode[PersonBudget](b_raw) or {
					return encode_agent_tool_error('budget must be a valid object'), false
				}
				budget = decoded_b
			}
			confirm_bypass := assistant_arg_bool(args, 'confirm_bypass', false)
			candidate := Person{
				spec:               person_spec_id
				id:                 id
				name:               name
				role:               role
				goal:               goal
				notes:              if 'notes' in args {
					assistant_arg_string(args, 'notes')
				} else if has_existing {
					existing.notes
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
				definition_id:      if 'definition_id' in args {
					assistant_arg_string(args, 'definition_id')
				} else if has_existing {
					existing.definition_id
				} else {
					''
				}
				avatar:             avatar
				harness:            if 'harness' in args {
					assistant_arg_string(args, 'harness')
				} else if has_existing {
					existing.harness
				} else {
					''
				}
				custom_command:     if 'custom_command' in args {
					assistant_arg_string(args, 'custom_command')
				} else if has_existing {
					existing.custom_command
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
				system_prompt:      if 'system_prompt' in args {
					assistant_arg_string(args, 'system_prompt')
				} else if has_existing {
					existing.system_prompt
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
				permission_mode:    if 'permission_mode' in args {
					assistant_arg_string(args, 'permission_mode')
				} else if has_existing {
					existing.permission_mode
				} else {
					''
				}
				permissions:        if has_existing { existing.permissions } else { none }
				capabilities:       if 'capabilities' in args {
					assistant_arg_string_list(args, 'capabilities')
				} else if has_existing {
					existing.capabilities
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
				studio_bindings:    if 'studio_bindings' in args {
					assistant_arg_string_list(args, 'studio_bindings')
				} else if has_existing {
					existing.studio_bindings
				} else {
					[]string{}
				}
				project_bindings:   if 'project_bindings' in args {
					assistant_arg_string_list(args, 'project_bindings')
				} else if has_existing {
					existing.project_bindings
				} else {
					[]string{}
				}
				isolation:          if 'isolation' in args {
					assistant_arg_string(args, 'isolation')
				} else if has_existing {
					existing.isolation
				} else {
					''
				}
				budget:             budget
				import_source:      if has_existing { existing.import_source } else { none }
				reports_to:         if 'reports_to' in args {
					assistant_arg_string(args, 'reports_to')
				} else if has_existing {
					existing.reports_to
				} else {
					''
				}
				department:         if 'department' in args {
					assistant_arg_string(args, 'department')
				} else if has_existing {
					existing.department
				} else {
					''
				}
				title:              if 'title' in args {
					assistant_arg_string(args, 'title')
				} else if has_existing {
					existing.title
				} else {
					''
				}
				org_id:             if 'org_id' in args {
					assistant_arg_string(args, 'org_id')
				} else if has_existing {
					existing.org_id
				} else {
					''
				}
			}
			saved := save_workspace_person_with_store(mut store, ws, candidate, !has_existing,
				confirm_bypass) or { return encode_agent_tool_error(err.msg()), false }
			return json2.encode({
				'ok':        json2.Any(true)
				'workspace': json2.Any(ws)
				'created':   json2.Any(!has_existing)
				'person':    json2.decode[json2.Any](json2.encode(saved)) or { json2.null }
			}), true
		}
		'delete' {
			id := assistant_arg_string(args, 'id')
			if id.len == 0 {
				return encode_agent_tool_error('id is required'), false
			}
			deleted := delete_workspace_person_with_store(mut store, ws, id) or {
				return encode_agent_tool_error(err.msg()), false
			}
			if !deleted {
				return encode_agent_tool_error('person not found'), false
			}
			return json2.encode({
				'ok':        json2.Any(true)
				'workspace': json2.Any(ws)
				'deleted':   json2.Any(id.to_lower())
			}), true
		}
		else {
			return encode_agent_tool_error('action must be list, get, upsert, or delete'), false
		}
	}
}

fn execute_veasel_manage_work(app &App, args map[string]json2.Any) (string, bool) {
	action := assistant_arg_string(args, 'action').to_lower()
	mut store := app.store
	match action {
		'list_goals' {
			project_filter := assistant_arg_string(args, 'project_id').to_lower()
			goal_filter := assistant_arg_string(args, 'goal_id')
			goals := store.admitted_goals() or {
				return encode_agent_tool_error('unable to list goals: ${err.msg()}'), false
			}
			mut out := []map[string]json2.Any{}
			for g in goals {
				if goal_filter.len > 0 && g.id != goal_filter {
					continue
				}
				raw_manifest := store.admitted_goal_manifest(g.id) or { '' }
				mut goal_project_id := ''
				mut delivery_mode := ''
				mut task_count := 0
				if raw_manifest.len > 0 {
					if decoded := json2.decode[GoalAdmission](raw_manifest) {
						goal_project_id = decoded.project_id
						delivery_mode = decoded.delivery_mode
						task_count = decoded.tasks.len
					}
				}
				if project_filter.len > 0 && goal_project_id.to_lower() != project_filter {
					continue
				}
				out << {
					'id':            json2.Any(g.id)
					'title':         json2.Any(g.title)
					'status':        json2.Any(g.status)
					'project_id':    json2.Any(goal_project_id)
					'delivery_mode': json2.Any(delivery_mode)
					'task_count':    json2.Any(task_count)
					'created_at':    json2.Any(g.created_at)
				}
			}
			return json2.encode({
				'ok':    json2.Any(true)
				'count': json2.Any(out.len)
				'goals': json2.Any(out.map(json2.Any(it)))
			}), true
		}
		'list_tasks' {
			status_filter := assistant_arg_string(args, 'status')
			goal_id := assistant_arg_string(args, 'goal_id')
			team_id := assistant_arg_string(args, 'team_id')
			ready_only := assistant_arg_bool(args, 'ready_only', false)
			tasks := if ready_only {
				store.list_ready_work_tasks(goal_id, team_id) or {
					return encode_agent_tool_error(err.msg()), false
				}
			} else {
				store.list_work_tasks(status_filter, goal_id, team_id) or {
					return encode_agent_tool_error(err.msg()), false
				}
			}
			return json2.encode({
				'ok':         json2.Any(true)
				'ready_only': json2.Any(ready_only)
				'count':      json2.Any(tasks.len)
				'tasks':      json2.decode[json2.Any](json2.encode(tasks)) or {
					json2.Any([]json2.Any{})
				}
			}), true
		}
		'create_task' {
			mut task_id := assistant_arg_string(args, 'id')
			if task_id.len == 0 {
				task_id = assistant_arg_string(args, 'task_id')
			}
			created := store.create_work_task(WorkTaskCreateInput{
				id:            task_id
				goal_id:       assistant_arg_string(args, 'goal_id')
				team_id:       assistant_arg_string(args, 'team_id')
				title:         assistant_arg_string(args, 'title')
				description:   assistant_arg_string(args, 'description')
				owned_paths:   assistant_arg_string_list(args, 'owned_paths')
				owned_symbols: assistant_arg_string_list(args, 'owned_symbols')
				depends_on:    assistant_arg_string_list(args, 'depends_on')
			}) or { return encode_agent_tool_error(err.msg()), false }
			return json2.encode({
				'ok':   json2.Any(true)
				'task': json2.decode[json2.Any](json2.encode(created)) or { json2.null }
			}), true
		}
		'update_task' {
			mut task_id := assistant_arg_string(args, 'id')
			if task_id.len == 0 {
				task_id = assistant_arg_string(args, 'task_id')
			}
			if task_id.len == 0 {
				return encode_agent_tool_error('id is required'), false
			}
			mut transition := assistant_arg_string(args, 'transition').to_lower()
			if transition.len == 0 {
				transition = assistant_arg_string(args, 'status').to_lower()
			}
			if transition.len == 0 && assistant_arg_string(args, 'depends_on_task_id').len > 0 {
				transition = 'depend'
			}
			updated := match transition {
				'claim', 'claimed' {
					mut worker_id := assistant_arg_string(args, 'worker_id')
					if worker_id.len == 0 {
						worker_id = 'veasel-assistant'
					}
					store.claim_work_task(task_id, assistant_arg_string(args, 'session_id'),
						worker_id, assistant_arg_int(args, 'lease_seconds', 0)) or {
						return encode_agent_tool_error(err.msg()), false
					}
				}
				'heartbeat' {
					store.heartbeat_work_task(task_id, assistant_arg_string(args, 'worker_id'),
						assistant_arg_int(args, 'lease_seconds', 0)) or {
						return encode_agent_tool_error(err.msg()), false
					}
				}
				'block', 'blocked' {
					store.block_work_task(task_id, assistant_arg_string(args, 'reason')) or {
						return encode_agent_tool_error(err.msg()), false
					}
				}
				'done', 'complete' {
					store.complete_work_task(task_id, assistant_arg_string(args, 'worker_id')) or {
						return encode_agent_tool_error(err.msg()), false
					}
				}
				'depend' {
					dep := assistant_arg_string(args, 'depends_on_task_id')
					if dep.len == 0 {
						return encode_agent_tool_error('depends_on_task_id is required for depend transition'), false
					}
					store.add_work_task_edge(task_id, dep) or {
						return encode_agent_tool_error(err.msg()), false
					}
				}
				else {
					return encode_agent_tool_error('transition/status must be claim, heartbeat, block, done, or depend'), false
				}
			}
			return json2.encode({
				'ok':   json2.Any(true)
				'task': json2.decode[json2.Any](json2.encode(updated)) or { json2.null }
			}), true
		}
		else {
			return encode_agent_tool_error('action must be list_goals, list_tasks, create_task, or update_task'), false
		}
	}
}

fn execute_veasel_manage_plugins(app &App, args map[string]json2.Any) (string, bool) {
	action := assistant_arg_string(args, 'action').to_lower()
	match action {
		'list' {
			mut store := app.store
			mut dir := expand_project_path(assistant_arg_string(args, 'directory'), '')
			if dir.len == 0 {
				project_id := assistant_arg_string(args, 'project_id')
				if project_id.len > 0 {
					proj := find_project_by_id_or_name(mut store, project_id) or {
						return encode_agent_tool_error(err.msg()), false
					}
					if proj.target.len > 0 {
						dir = proj.target
					} else if proj.repositories.len > 0 {
						dir = proj.repositories[0].path
					} else if proj.directories.len > 0 {
						dir = proj.directories[0]
					}
				}
			}
			links := list_plugin_links(app.plugin_directory, store.plugin_links_path()) or {
				return encode_agent_tool_error(err.msg()), false
			}
			catalog := app.plugin_catalog_for_directory(dir) or {
				return encode_agent_tool_error(err.msg()), false
			}
			mut comp_state := app.plugin_components
			overrides := comp_state.view()
			return json2.encode({
				'ok':                  json2.Any(true)
				'directory':           json2.Any(dir)
				'links':               json2.decode[json2.Any](json2.encode(links)) or {
					json2.null
				}
				'catalog':             json2.decode[json2.Any](json2.encode(catalog)) or {
					json2.null
				}
				'component_overrides': json2.decode[json2.Any](json2.encode(overrides)) or {
					json2.null
				}
			}), true
		}
		'enable_component', 'disable_component' {
			plugin := assistant_arg_string(args, 'plugin')
			kind := assistant_arg_string(args, 'kind').to_lower()
			name := assistant_arg_string(args, 'name')
			if plugin.len == 0 || kind.len == 0 || name.len == 0 {
				return encode_agent_tool_error('plugin, kind, and name are required'), false
			}
			mut comp_state := app.plugin_components
			view := comp_state.set_enabled(PluginComponentToggleInput{
				plugin:  plugin
				kind:    kind
				name:    name
				enabled: action == 'enable_component'
			}) or { return encode_agent_tool_error(err.msg()), false }
			return json2.encode({
				'ok':        json2.Any(true)
				'component': json2.decode[json2.Any](json2.encode(view)) or { json2.null }
			}), true
		}
		else {
			return encode_agent_tool_error('action must be list, enable_component, or disable_component'), false
		}
	}
}

fn execute_veasel_resolve_attention(app &App, args map[string]json2.Any) (string, bool) {
	action := assistant_arg_string(args, 'action').to_lower()
	if action != 'decide' {
		return encode_agent_tool_error('action must be decide'), false
	}
	id := assistant_arg_string(args, 'id')
	if id.len == 0 {
		return encode_agent_tool_error('id is required'), false
	}
	decision := assistant_arg_string(args, 'decision').to_lower()
	if decision !in ['approve', 'reject'] {
		return encode_agent_tool_error('decision must be approve or reject'), false
	}
	mut store := app.store
	resolved_dec := store.resolve_attention_item(id, AttentionDecideInput{
		decision:               decision
		expected_revision_hash: assistant_arg_string(args, 'expected_revision_hash')
		workspace:              assistant_arg_string(args, 'workspace')
		note:                   assistant_arg_string(args, 'note')
		linked_goal_id:         assistant_arg_string(args, 'linked_goal_id')
	}) or {
		msg := err.msg()
		clean_msg := if msg.starts_with('conflict: ') {
			msg.all_after('conflict: ')
		} else if msg.starts_with('server: ') {
			msg.all_after('server: ')
		} else if msg.starts_with('request: ') {
			msg.all_after('request: ')
		} else {
			msg
		}
		return encode_agent_tool_error(clean_msg), false
	}
	return json2.encode({
		'ok':       json2.Any(true)
		'id':       json2.Any(id)
		'decision': json2.Any(resolved_dec)
	}), true
}

fn assistant_project_root_candidates(proj UniversalProject) []string {
	mut roots := []string{}
	if proj.target.trim_space().len > 0 {
		roots << proj.target.trim_space()
	}
	for r in proj.repositories {
		if r.path.trim_space().len > 0 {
			roots << r.path.trim_space()
		}
	}
	for d in proj.directories {
		if d.trim_space().len > 0 {
			roots << d.trim_space()
		}
	}
	return roots
}

fn assistant_directory_matches_project(proj UniversalProject, canonical_dir string) bool {
	for raw in assistant_project_root_candidates(proj) {
		if root := canonical_workspace_root(raw) {
			if path_is_within(root, canonical_dir) {
				return true
			}
		}
	}
	return false
}

fn assistant_is_linked_project_directory(mut store Store, canonical_dir string) bool {
	projects := store.list_universal_projects('') or { return false }
	for proj in projects {
		if assistant_directory_matches_project(proj, canonical_dir) {
			return true
		}
	}
	return false
}

fn assistant_resolve_dispatch_directory(mut store Store, project_id string, directory string) !(string, string) {
	clean_dir_arg := expand_project_path(directory, '')
	if project_id.len > 0 {
		proj := find_project_by_id_or_name(mut store, project_id)!
		if clean_dir_arg.len > 0 {
			canonical_dir := canonical_workspace_root(clean_dir_arg) or {
				return error('directory must resolve to an existing directory')
			}
			if !assistant_directory_matches_project(proj, canonical_dir) {
				return error('directory is not linked to project ${proj.id}')
			}
			return canonical_dir, proj.name
		}
		for raw in assistant_project_root_candidates(proj) {
			if canonical_dir := canonical_workspace_root(raw) {
				return canonical_dir, proj.name
			}
		}
		return error('project ${proj.id} has no existing linked repository or directory on disk')
	}
	if clean_dir_arg.len == 0 {
		return error('project_id, directory, or session_id is required')
	}
	canonical_dir := canonical_workspace_root(clean_dir_arg) or {
		return error('directory must resolve to an existing directory')
	}
	if !assistant_is_linked_project_directory(mut store, canonical_dir) {
		return error('directory must belong to a linked Veasel project')
	}
	return canonical_dir, os.file_name(canonical_dir)
}

fn execute_veasel_dispatch_session(app &App, args map[string]json2.Any) (string, bool) {
	prompt := assistant_arg_string(args, 'prompt')
	validate_messages([
		ChatMessage{
			role:    'user'
			content: prompt
		},
	]) or { return encode_agent_tool_error(err.msg()), false }

	raw_perm := assistant_arg_string(args, 'permission_mode').to_lower()
	if raw_perm == 'bypass' {
		return encode_agent_tool_error('permission_mode "bypass" is never allowed in veasel_dispatch_session'), false
	}
	if raw_perm.len > 0 && raw_perm !in ['ask', 'accept-edits', 'plan'] {
		return encode_agent_tool_error('permission_mode must be ask, accept-edits, or plan'), false
	}

	req_session_id := assistant_arg_string(args, 'session_id')
	project_id := assistant_arg_string(args, 'project_id')
	directory_arg := assistant_arg_string(args, 'directory')
	provider := assistant_arg_string(args, 'provider')
	model := assistant_arg_string(args, 'model')
	person_id := assistant_arg_string(args, 'person_id')
	preset_id := assistant_arg_string(args, 'preset_id')
	title_arg := assistant_arg_string(args, 'title')

	mut store := app.store
	mut created_new := false
	mut target_sess := Session{}

	if req_session_id.len > 0 {
		existing := store.get_session(req_session_id) or {
			return encode_agent_tool_error('session not found'), false
		}
		if existing.session_kind != session_kind_workspace {
			return encode_agent_tool_error('session_id must refer to a workspace session'), false
		}
		if existing.permission_mode == 'bypass' {
			return encode_agent_tool_error('cannot dispatch to a bypass-mode session'), false
		}
		if app.session_has_active_turn(existing.id) {
			return encode_agent_tool_error('target session already has an active turn'), false
		}
		if project_id.len > 0 {
			proj := find_project_by_id_or_name(mut store, project_id) or {
				return encode_agent_tool_error(err.msg()), false
			}
			canon_sess_dir := canonical_workspace_root(existing.directory) or {
				return encode_agent_tool_error('existing session directory is invalid'), false
			}
			if !assistant_directory_matches_project(proj, canon_sess_dir) {
				return encode_agent_tool_error('session_id directory is not linked to project ${proj.id}'), false
			}
		}
		if directory_arg.len > 0 {
			canon_req_dir := canonical_workspace_root(expand_project_path(directory_arg, '')) or {
				return encode_agent_tool_error('directory must resolve to an existing directory'), false
			}
			canon_sess_dir := canonical_workspace_root(existing.directory) or {
				return encode_agent_tool_error('existing session directory is invalid'), false
			}
			if canon_req_dir != canon_sess_dir {
				return encode_agent_tool_error('directory does not match existing session directory'), false
			}
		}
		target_sess = existing
	} else {
		target_dir, label := assistant_resolve_dispatch_directory(mut store, project_id,
			directory_arg) or { return encode_agent_tool_error(err.msg()), false }
		eff_title := if title_arg.len > 0 {
			title_arg
		} else if label.len > 0 {
			'Focus: ${label}'
		} else {
			'Focus Session'
		}
		if !valid_session_title(eff_title) {
			return encode_agent_tool_error('title must contain 1 to 200 printable characters'), false
		}
		eff_create_mode := if raw_perm.len > 0 { raw_perm } else { 'ask' }
		mut sess_harness := ''
		mut sess_provider := provider
		mut sess_model := model
		mut sess_cli_flags := []string{}
		mut sess_system_prompt := ''
		mut sess_skills := []string{}
		mut sess_mcp_servers := []string{}
		mut sess_person_id := ''
		mut sess_permissions := ?PersonPermissions(none)
		mut sess_budget := ?PersonBudget(none)
		if preset_id.len > 0 {
			preset := store.get_preset(preset_id) or {
				return encode_agent_tool_error('preset "${preset_id}" not found'), false
			}
			sess_harness = preset.harness
			if sess_provider.len == 0 {
				sess_provider = preset.preferred_provider
			}
			if sess_model.len == 0 {
				sess_model = preset.preferred_model
			}
			sess_cli_flags = preset.cli_flags.clone()
			sess_system_prompt = preset.system_prompt
			sess_skills = preset.skills.clone()
			sess_mcp_servers = preset.mcp_servers.clone()
		}
		if person_id.len > 0 {
			mut resolved_person := ?Person(none)
			mut ws_candidates := [target_dir]
			for candidate_ws in resolve_default_workspace_candidates() {
				if candidate_ws !in ws_candidates {
					ws_candidates << candidate_ws
				}
			}
			for ws in ws_candidates {
				if p := get_workspace_person_with_store(mut store, ws, person_id) {
					resolved_person = p
					break
				}
			}
			person := resolved_person or {
				return encode_agent_tool_error('person "${person_id}" not found'), false
			}
			sess_person_id = person.id
			if person.harness.len > 0 {
				sess_harness = person.harness
			}
			if provider.len == 0 && person.preferred_provider.len > 0 {
				sess_provider = person.preferred_provider
			}
			if model.len == 0 && person.preferred_model.len > 0 {
				sess_model = person.preferred_model
			}
			if person.cli_flags.len > 0 {
				sess_cli_flags = person.cli_flags.clone()
			}
			if person.system_prompt.len > 0 {
				sess_system_prompt = person.system_prompt
			}
			if person.skills.len > 0 {
				sess_skills = person.skills.clone()
			}
			if person.mcp_servers.len > 0 {
				sess_mcp_servers = person.mcp_servers.clone()
			}
			sess_permissions = person.permissions
			sess_budget = person.budget
		}
		if eff_create_mode == 'accept-edits' {
			sess_permissions = if existing_perm := sess_permissions {
				PersonPermissions{
					...existing_perm
					allow_auto_edit:  true
					allow_autonomous: false
				}
			} else {
				PersonPermissions{
					allow_auto_edit:  true
					allow_autonomous: false
				}
			}
		}
		prefs := app.validate_session_create_preferences(SessionInput{
			title:              eff_title
			directory:          target_dir
			preferred_provider: sess_provider
			preferred_model:    sess_model
			permission_mode:    eff_create_mode
			confirm_bypass:     false
			person_id:          sess_person_id
			harness:            sess_harness
			cli_flags:          sess_cli_flags
			system_prompt:      sess_system_prompt
			permissions:        sess_permissions
			skills:             sess_skills
			mcp_servers:        sess_mcp_servers
			budget:             sess_budget
		}) or { return encode_agent_tool_error(err.msg()), false }
		// Pre-validate policy and model before persisting a new session row.
		preview_sess := Session{
			directory:          prefs.directory
			preferred_provider: prefs.preferred_provider
			preferred_model:    prefs.preferred_model
			permission_mode:    prefs.permission_mode
			harness:            prefs.harness
			cli_flags:          prefs.cli_flags
			permissions:        prefs.permissions
			session_kind:       session_kind_workspace
		}
		raw_preview := ChatMessageInput{
			content:         prompt
			provider:        provider
			model:           model
			permission_mode: eff_create_mode
		}
		preview_policy := execution_policy_turn_for_session(preview_sess, raw_preview)
		if err_msg := app.execution_policy_forbidden_reason(preview_policy) {
			return encode_agent_tool_error(err_msg), false
		}
		preview_resolved := app.resolve_turn_preferences(preview_sess, raw_preview) or {
			return encode_agent_tool_error(err.msg()), false
		}
		if preview_resolved.input.provider.len == 0 && preview_resolved.input.model.len == 0 {
			_ := app.model_config() or {
				return encode_agent_tool_error(no_model_configured_message), false
			}
		} else {
			_ := app.resolve_explicit_target(preview_resolved.input.provider,
				preview_resolved.input.model) or {
				return encode_agent_tool_error(err.msg()), false
			}
		}
		created := store.create_session(prefs) or {
			return encode_agent_tool_error(err.msg()), false
		}
		target_sess = created
		created_new = true
	}

	eff_turn_mode := if raw_perm.len > 0 { raw_perm } else { target_sess.permission_mode }
	raw_input := ChatMessageInput{
		content:         prompt
		provider:        provider
		model:           model
		permission_mode: eff_turn_mode
	}
	policy := execution_policy_turn_for_session(target_sess, raw_input)
	if err_msg := app.execution_policy_forbidden_reason(policy) {
		if created_new {
			store.delete_session(target_sess.id) or {}
		}
		return encode_agent_tool_error(err_msg), false
	}
	resolved := app.resolve_turn_preferences(target_sess, raw_input) or {
		if created_new {
			store.delete_session(target_sess.id) or {}
		}
		return encode_agent_tool_error(err.msg()), false
	}
	input := resolved.input
	_ := app.model_config_for_chat_input(target_sess.id, input) or {
		if created_new {
			store.delete_session(target_sess.id) or {}
		}
		return encode_agent_tool_error(if input.provider.len > 0 || input.model.len > 0 {
			err.msg()
		} else {
			no_model_configured_message
		}), false
	}

	operation_id, mut turn_ctx, cancel, _ := app.begin_requested_session_turn(target_sess.id,
		'', true) or {
		if created_new {
			store.delete_session(target_sess.id) or {}
		}
		return encode_agent_tool_error('Unable to start dispatched session turn: ${err.msg()}'), false
	}
	turn_done := turn_ctx.done()
	request_json := json2.encode(input)
	store.enqueue_session_operation(target_sess.id, operation_id, request_json) or {
		app.mark_turn_operation_persistence_resolved(operation_id)
		app.finish_turn_operation(operation_id)
		cancel()
		if created_new {
			store.delete_session(target_sess.id) or {}
		}
		return encode_agent_tool_error('Unable to enqueue dispatched session turn: ${err.msg()}'), false
	}
	app.mark_turn_operation_persistence_resolved(operation_id)
	store.stamp_session_operation(target_sess.id, operation_id, resolved.provider, resolved.model,
		input.permission_mode, resolved.target_source) or {
		eprintln('veasel: unable to stamp dispatched turn preferences (${err.msg()})')
	}
	app.schedule_durable_session_operation(operation_id, cancel, turn_done, target_sess.id,
		target_sess, input)

	return json2.encode({
		'ok':              json2.Any(true)
		'session_id':      json2.Any(target_sess.id)
		'operation_id':    json2.Any(operation_id)
		'status':          json2.Any('queued')
		'directory':       json2.Any(target_sess.directory)
		'permission_mode': json2.Any(input.permission_mode)
	}), true
}

fn assistant_resolve_social_workspace(app &App, args map[string]json2.Any, sess Session) string {
	ws_arg := assistant_arg_string(args, 'workspace')
	if ws_arg.len > 0 {
		return expand_project_path(ws_arg, '')
	}
	project_id := assistant_arg_string(args, 'project_id')
	if project_id.len > 0 {
		mut store := app.store
		if proj := store.get_universal_project(project_id) {
			if proj.target.trim_space().len > 0 {
				return proj.target.trim_space()
			}
		}
	}
	if sess.directory.trim_space().len > 0 {
		return sess.directory.trim_space()
	}
	candidates := resolve_default_workspace_candidates()
	if candidates.len > 0 {
		return candidates[0]
	}
	return ''
}

fn derive_social_source_ref_from_urls(urls []string) string {
	for raw in urls {
		trimmed := raw.trim_space()
		if trimmed.len == 0 {
			continue
		}
		low := trimmed.to_lower()
		for prefix in ['https://github.com/', 'http://github.com/', 'github.com/'] {
			if low.starts_with(prefix) {
				mut rest := trimmed[prefix.len..]
				if q_idx := rest.index('?') {
					rest = rest[..q_idx]
				}
				if h_idx := rest.index('#') {
					rest = rest[..h_idx]
				}
				parts := rest.trim('/').split('/').filter(it.len > 0)
				if parts.len >= 2 {
					mut repo_name := parts[1]
					if repo_name.to_lower().ends_with('.git') {
						repo_name = repo_name[..repo_name.len - 4]
					}
					return '${parts[0]}/${repo_name}'
				}
			}
		}
		return trimmed
	}
	return ''
}

fn execute_veasel_list_social_opportunities(app &App, args map[string]json2.Any) (string, bool) {
	status := assistant_arg_string(args, 'status').to_lower()
	source_kind := assistant_arg_string(args, 'source_kind').to_lower()
	mut limit := assistant_arg_int(args, 'limit', 50)
	if limit <= 0 {
		limit = 50
	} else if limit > 200 {
		limit = 200
	}
	mut store := app.store
	all_items := store.list_social_opportunities(status, source_kind) or {
		return encode_agent_tool_error('Unable to list social opportunities: ${err.msg()}'), false
	}
	items := if all_items.len > limit { all_items[..limit] } else { all_items }
	payload := {
		'ok':            json2.Any(true)
		'total':         json2.Any(all_items.len)
		'count':         json2.Any(items.len)
		'opportunities': json2.decode[json2.Any](json2.encode(items)) or {
			json2.Any([]json2.Any{})
		}
	}
	return json2.encode(payload), true
}

fn execute_veasel_list_social_campaigns(app &App, args map[string]json2.Any) (string, bool) {
	status := assistant_arg_string(args, 'status').to_lower()
	mut limit := assistant_arg_int(args, 'limit', 50)
	if limit <= 0 {
		limit = 50
	} else if limit > 200 {
		limit = 200
	}
	mut store := app.store
	all_items := store.list_social_campaigns_filtered(status) or {
		return encode_agent_tool_error('Unable to list social campaigns: ${err.msg()}'), false
	}
	items := if all_items.len > limit { all_items[..limit] } else { all_items }
	payload := {
		'ok':        json2.Any(true)
		'total':     json2.Any(all_items.len)
		'count':     json2.Any(items.len)
		'campaigns': json2.decode[json2.Any](json2.encode(items)) or { json2.Any([]json2.Any{}) }
	}
	return json2.encode(payload), true
}

fn execute_veasel_reconcile_social(app &App, args map[string]json2.Any) (string, bool) {
	provider := assistant_arg_string(args, 'provider').to_lower()
	platform := assistant_arg_string(args, 'platform').to_lower()
	mut store := app.store
	pause_status := store.get_social_global_pause() or {
		return encode_agent_tool_error('Unable to read social global pause: ${err.msg()}'), false
	}
	all_accounts := store.list_social_accounts() or {
		return encode_agent_tool_error('Unable to list social accounts: ${err.msg()}'), false
	}
	accounts := if platform.len > 0 {
		all_accounts.filter(it.platform.to_lower() == platform)
	} else {
		all_accounts
	}
	ext_schedules := store.list_external_schedules(provider, platform, '') or {
		return encode_agent_tool_error('Unable to list external social schedules: ${err.msg()}'), false
	}
	all_campaigns := store.list_social_campaigns_filtered('') or {
		return encode_agent_tool_error('Unable to list social campaigns: ${err.msg()}'), false
	}
	mut scheduled_campaigns := []SocialCampaignItem{}
	for c in all_campaigns {
		if c.status !in ['draft', 'review_pending', 'approved', 'scheduled'] {
			continue
		}
		if platform.len > 0 && c.platform.to_lower() != platform {
			continue
		}
		scheduled_campaigns << c
	}
	payload := {
		'ok':                  json2.Any(true)
		'global_pause':        json2.decode[json2.Any](json2.encode(pause_status)) or {
			json2.Any(map[string]json2.Any{})
		}
		'accounts':            json2.decode[json2.Any](json2.encode(accounts)) or {
			json2.Any([]json2.Any{})
		}
		'external_schedules':  json2.decode[json2.Any](json2.encode(ext_schedules)) or {
			json2.Any([]json2.Any{})
		}
		'scheduled_campaigns': json2.decode[json2.Any](json2.encode(scheduled_campaigns)) or {
			json2.Any([]json2.Any{})
		}
		'counts':              json2.Any({
			'accounts':            json2.Any(accounts.len)
			'external_schedules':  json2.Any(ext_schedules.len)
			'scheduled_campaigns': json2.Any(scheduled_campaigns.len)
		})
	}
	return json2.encode(payload), true
}

fn execute_veasel_create_social_opportunity(app &App, args map[string]json2.Any, sess Session) (string, bool) {
	ws := assistant_resolve_social_workspace(app, args, sess)
	source_kind := assistant_arg_string(args, 'source_kind')
	mut source_ref := assistant_arg_string(args, 'source_ref')
	project_id := assistant_arg_string(args, 'project_id')
	title := assistant_arg_string(args, 'title')
	summary := assistant_arg_string(args, 'summary')
	commit_sha := assistant_arg_string(args, 'commit_sha')
	author := assistant_arg_string(args, 'author')
	category := assistant_arg_string(args, 'category')
	brand_id := assistant_arg_string(args, 'brand_id')
	status := assistant_arg_string(args, 'status')
	urls := assistant_arg_string_list(args, 'urls')
	mut source_url := assistant_arg_string(args, 'source_url')
	if source_url.len == 0 && urls.len > 0 {
		for u in urls {
			if u.trim_space().len > 0 {
				source_url = u.trim_space()
				break
			}
		}
	}
	mut store := app.store
	if source_ref.len == 0 && project_id.len > 0 {
		if proj := store.get_universal_project(project_id) {
			if proj.public_visibility == 'public' && proj.social_enabled {
				if proj.repositories.len > 0 {
					r := proj.repositories[0]
					if r.owner.trim_space().len > 0 && r.name.trim_space().len > 0 {
						source_ref = '${r.owner.trim_space()}/${r.name.trim_space()}'
					} else if r.remote_url.trim_space().len > 0 {
						source_ref = r.remote_url.trim_space()
					} else if r.name.trim_space().len > 0 {
						source_ref = r.name.trim_space()
					}
				}
				if source_ref.len == 0 {
					source_ref = proj.id
				}
			}
		}
	}
	if source_ref.len == 0 && urls.len > 0 {
		source_ref = derive_social_source_ref_from_urls(urls)
	}
	policy := store.get_social_policy() or { SocialPolicy{} }
	if author.len > 0 && (is_private_or_forbidden_source_ref(author)
		|| matches_social_blocked_patterns(author, policy.blocked_patterns)) {
		return encode_agent_tool_error('opportunity author rejected by private or blocked pattern policy'), false
	}
	mut clean_urls := []string{cap: urls.len}
	for raw_u in urls {
		u := raw_u.trim_space()
		if u.len == 0 {
			continue
		}
		if is_private_or_forbidden_source_ref(u)
			|| matches_social_blocked_patterns(u, policy.blocked_patterns) {
			return encode_agent_tool_error('opportunity url "${u}" rejected by private or blocked pattern policy'), false
		}
		clean_urls << u
	}
	score := if 'relevance_score' in args {
		assistant_arg_f64(args, 'relevance_score', 0.0)
	} else {
		assistant_arg_f64(args, 'score', 0.0)
	}
	mut evidence := map[string]json2.Any{}
	if project_id.len > 0 {
		evidence['project_id'] = json2.Any(project_id)
	}
	if author.len > 0 {
		evidence['author'] = json2.Any(author)
	}
	if clean_urls.len > 0 {
		evidence['urls'] = json2.Any(clean_urls.map(json2.Any(it)))
	}
	evidence_json := if evidence.len > 0 { json2.encode(evidence) } else { '{}' }
	rec := store.create_social_opportunity(ws, SocialOpportunityInput{
		source_kind:   source_kind
		source_ref:    source_ref
		source_url:    source_url
		commit_sha:    commit_sha
		title:         title
		summary:       summary
		category:      category
		score:         score
		status:        status
		evidence_json: evidence_json
		brand_id:      brand_id
	}) or { return encode_agent_tool_error(err.msg()), false }
	payload := {
		'ok':          json2.Any(true)
		'opportunity': json2.decode[json2.Any](json2.encode(rec)) or {
			json2.Any(map[string]json2.Any{})
		}
	}
	return json2.encode(payload), true
}

fn execute_veasel_create_social_campaign(app &App, args map[string]json2.Any, sess Session) (string, bool) {
	ws := assistant_resolve_social_workspace(app, args, sess)
	platform := assistant_arg_string(args, 'platform')
	account_id := assistant_arg_string(args, 'account_id')
	brand_id := assistant_arg_string(args, 'brand_id')
	intent_id := assistant_arg_string(args, 'intent_id')
	creative_project_id := assistant_arg_string(args, 'creative_project_id')
	title := assistant_arg_string(args, 'title')
	body := assistant_arg_string(args, 'body')
	scheduled_at := assistant_arg_string(args, 'scheduled_at')
	provider_adapter := assistant_arg_string(args, 'provider_adapter')
	content_category := assistant_arg_string(args, 'content_category')
	visibility := assistant_arg_string(args, 'visibility')
	idempotency_key := assistant_arg_string(args, 'idempotency_key')
	source_urls := assistant_arg_string_list(args, 'source_urls')
	media_paths := assistant_arg_string_list(args, 'media_paths')
	mut source_ref := assistant_arg_string(args, 'source_ref')
	if source_ref.len == 0 && source_urls.len > 0 {
		source_ref = derive_social_source_ref_from_urls(source_urls)
	}
	submit_for_review := assistant_arg_bool(args, 'submit_for_review', true)
	if scheduled_at.len > 0 {
		_ := time.parse_rfc3339(scheduled_at) or {
			return encode_agent_tool_error('scheduled_at must be RFC 3339'), false
		}
	}
	mut store := app.store
	created := store.create_social_campaign_with_meta(ws, platform, account_id, brand_id, intent_id,
		creative_project_id, title, body, media_paths, source_ref, idempotency_key,
		SocialCampaignCreateMeta{
			provider_adapter: provider_adapter
			source_urls:      source_urls
			content_category: content_category
			visibility:       visibility
		}) or { return encode_agent_tool_error(err.msg()), false }
	// Safety invariant: MCP campaign creation ONLY ever leaves a campaign in draft
	// or review_pending (never approves, schedules live, or publishes).
	mut final_item := created
	if submit_for_review {
		final_item = store.transition_social_campaign(created.id, ['draft', 'proposed'],
			'review_pending', scheduled_at, '') or {
			return encode_agent_tool_error(err.msg()), false
		}
		store.publish_system_event('attention.updated', EventData{
			campaign_id:  final_item.id
			attention_id: 'social_publish:default:${final_item.id}'
			status:       'review_pending'
		})
	} else if scheduled_at.len > 0 {
		final_item = store.transition_social_campaign(created.id, ['draft'], 'draft', scheduled_at,
			'') or { return encode_agent_tool_error(err.msg()), false }
	}
	payload := {
		'ok':                   json2.Any(true)
		'review_gated':         json2.Any(true)
		'submitted_for_review': json2.Any(submit_for_review)
		'campaign':             json2.decode[json2.Any](json2.encode(final_item)) or {
			json2.Any(map[string]json2.Any{})
		}
	}
	return json2.encode(payload), true
}

const workspace_control_plane_allowed_tools = [
	'veasel_overview',
	'veasel_list_projects',
	'veasel_get_project',
	'veasel_list_project_groups',
	'veasel_list_sessions',
	'veasel_get_session',
	'veasel_get_config',
	'veasel_list_attention',
	'veasel_discover_local_repos',
	'veasel_github_inspect',
	'veasel_list_social_opportunities',
	'veasel_list_social_campaigns',
	'veasel_reconcile_social',
	'veasel_upsert_project',
	'veasel_update_project_links',
	'veasel_manage_project_group',
	'veasel_update_config',
	'veasel_manage_preset',
	'veasel_manage_automation',
	'veasel_manage_project_memory',
	'veasel_sync_manifest',
	'veasel_manage_person',
	'veasel_manage_work',
	'veasel_manage_plugins',
	'veasel_dispatch_session',
	'veasel_create_social_opportunity',
	'veasel_create_social_campaign',
	'github_triage',
]

pub fn workspace_control_plane_tool_definition() AgentToolDefinition {
	return AgentToolDefinition{
		name:           'workspace_control_plane'
		description:    'Inspect or manage Veasel projects, scheduled loops/automations (create/update/trigger), presets, people, non-secret model/runtime config, manifest sync, review-gated Social Studio opportunities/campaigns/reconciliation, GitHub issue/PR inspection and safe non-private triage (labels/comments), or multi-repo session dispatch directly from a workspace prompt.'
		raw_parameters: '{"type":"object","properties":{"tool":{"type":"string","enum":["veasel_overview","veasel_list_projects","veasel_get_project","veasel_list_project_groups","veasel_list_sessions","veasel_get_session","veasel_get_config","veasel_list_attention","veasel_discover_local_repos","veasel_github_inspect","veasel_list_social_opportunities","veasel_list_social_campaigns","veasel_reconcile_social","veasel_upsert_project","veasel_update_project_links","veasel_manage_project_group","veasel_update_config","veasel_manage_preset","veasel_manage_automation","veasel_manage_project_memory","veasel_sync_manifest","veasel_manage_person","veasel_manage_work","veasel_manage_plugins","veasel_dispatch_session","veasel_create_social_opportunity","veasel_create_social_campaign","github_triage"],"description":"Control-plane action to run."},"arguments":{"type":"object","description":"JSON arguments for the chosen control-plane tool. For github_triage: {repo, issue_number, comment?, add_labels?, remove_labels?}."}},"required":["tool"]}'
	}
}

fn is_valid_github_repo_slug(raw string) bool {
	trimmed := raw.trim_space()
	parts := trimmed.split('/')
	if parts.len != 2 || parts[0].len == 0 || parts[1].len == 0 {
		return false
	}
	for part in parts {
		for ch in part {
			if !(ch.is_alnum() || ch in [`-`, `_`, `.`]) {
				return false
			}
		}
	}
	return true
}

fn execute_workspace_github_triage(app &App, args map[string]json2.Any) (string, bool) {
	repo := assistant_arg_string(args, 'repo')
	if !is_valid_github_repo_slug(repo) {
		return encode_agent_tool_error('repo must be in owner/name format'), false
	}
	if is_private_project_pattern(repo) {
		return encode_agent_tool_error('refusing GitHub triage on blocked/private repository pattern'), false
	}
	mut store := app.store
	policy := store.get_social_policy() or {
		SocialPolicy{
			blocked_patterns: mandatory_social_blocked_patterns.clone()
		}
	}
	low_repo := repo.to_lower()
	for pat in policy.blocked_patterns {
		clean_pat := pat.trim_space().trim_right('*').to_lower()
		if clean_pat.len > 0 && low_repo.contains(clean_pat) {
			return encode_agent_tool_error('refusing GitHub triage on policy-blocked repository'), false
		}
	}
	issue_num := assistant_arg_int(args, 'issue_number', 0)
	if issue_num <= 0 {
		return encode_agent_tool_error('issue_number must be a positive integer'), false
	}
	comment := assistant_arg_string(args, 'comment')
	add_labels := assistant_arg_string_list(args, 'add_labels')
	remove_labels := assistant_arg_string_list(args, 'remove_labels')
	if comment.len == 0 && add_labels.len == 0 && remove_labels.len == 0 {
		return encode_agent_tool_error('provide at least one of comment, add_labels, or remove_labels'), false
	}
	gh_bin := os.find_abs_path_of_executable('gh') or {
		return encode_agent_tool_error('gh CLI is missing or not in PATH'), false
	}
	mut actions_done := []string{}
	if add_labels.len > 0 || remove_labels.len > 0 {
		mut edit_args := ['issue', 'edit', issue_num.str(), '--repo', repo]
		for lbl in add_labels {
			if lbl.len > 0 && !lbl.contains('\0') {
				edit_args << '--add-label'
				edit_args << lbl
			}
		}
		for lbl in remove_labels {
			if lbl.len > 0 && !lbl.contains('\0') {
				edit_args << '--remove-label'
				edit_args << lbl
			}
		}
		mut p := os.new_process(gh_bin)
		p.set_args(edit_args)
		p.set_redirect_stdio()
		p.run()
		p.wait()
		code := p.code
		err_out := p.stderr_slurp()
		p.close()
		if code != 0 {
			return encode_agent_tool_error('gh issue edit failed: ${err_out.trim_space()}'), false
		}
		actions_done << 'labels_updated'
	}
	if comment.len > 0 {
		if comment.contains('\0') || comment.len > 16384 {
			return encode_agent_tool_error('comment is invalid or exceeds 16 KiB'), false
		}
		mut p := os.new_process(gh_bin)
		p.set_args(['issue', 'comment', issue_num.str(), '--repo', repo, '--body', comment])
		p.set_redirect_stdio()
		p.run()
		p.wait()
		code := p.code
		err_out := p.stderr_slurp()
		p.close()
		if code != 0 {
			return encode_agent_tool_error('gh issue comment failed: ${err_out.trim_space()}'), false
		}
		actions_done << 'comment_posted'
	}
	return json2.encode({
		'ok':           json2.Any(true)
		'repo':         json2.Any(repo)
		'issue_number': json2.Any(issue_num)
		'actions':      json2.Any(actions_done.map(json2.Any(it)))
	}), true
}

fn execute_workspace_control_plane_tool(app &App, args_json string, sess Session, policy ExecutionPolicyTurn) string {
	if policy.isolated {
		return encode_agent_tool_error('workspace_control_plane is disabled in isolated execution mode.')
	}
	args := decode_assistant_tool_args(args_json) or {
		return encode_agent_tool_error(err.msg())
	}
	tool := assistant_arg_string(args, 'tool')
	if tool !in workspace_control_plane_allowed_tools {
		return encode_agent_tool_error('Unsupported workspace_control_plane tool "${tool}".')
	}
	if rule_deny := evaluate_execution_tool_rules([], policy.deny_rules, tool, '') {
		if rule_deny == .deny {
			return encode_agent_tool_error('`${tool}` is denied by execution policy rules.')
		}
	}
	mut sub_args_json := '{}'
	mut sub_args_map := map[string]json2.Any{}
	if raw_sub := args['arguments'] {
		if raw_sub !is map[string]json2.Any {
			return encode_agent_tool_error('arguments must be a JSON object')
		}
		sub_args_map = raw_sub as map[string]json2.Any
		sub_args_json = json2.encode(raw_sub)
	}
	if tool == 'github_triage' {
		if policy.plan_mode {
			return encode_agent_tool_error('github_triage is disabled while session is in plan mode.')
		}
		if policy.mode != .auto_edit && sess.permission_mode != 'accept-edits'
			&& decide_execution_permission_with_rules(policy, 'github_triage', '', false) != .allow {
			return encode_agent_tool_error('github_triage requires accept-edits mode or explicit allow rule.')
		}
		res, _ := execute_workspace_github_triage(app, sub_args_map)
		return res
	}
	if is_veasel_assistant_write_call(tool, sub_args_json) && policy.plan_mode {
		return encode_agent_tool_error('Write tool `${tool}` is disabled while session is in plan mode.')
	}
	res, _ := execute_veasel_assistant_tool(app, tool, sub_args_json, sess)
	return res
}
