module main

import os
import veb
import json2

struct Health {
pub:
	healthy     bool
	version     string
	pid         int
	status      string = 'ok'
	self_hosted bool   @[json: 'self_hosted']
	ui_preset   string @[json: 'ui_preset']
}

fn configured_ui_preset() string {
	raw := (os.getenv_opt('VEASEL_UI_PRESET') or { '' }).trim_space().to_lower()
	return match raw {
		'executive', 'minimal', 'enterprise' { 'executive' }
		'workshop' { 'workshop' }
		else { '' }
	}
}

struct ReadinessResponse {
pub:
	ready       bool
	self_hosted bool @[json: 'self_hosted']
}

// Unauthenticated liveness. `auth` and `protocol` let a client tell a current
// backend from a legacy one that never enforced authentication; they leak no
// pid, version or path.
struct HealthLiveness {
pub:
	healthy  bool
	auth     string
	protocol int
}

struct Capabilities {
pub:
	api_version string
	features    []string
}

@['/v1/health'; get]
pub fn (app &App) health(mut ctx Context) veb.Result {
	// Unauthenticated liveness leaks nothing but "a server answers here";
	// version and pid are only for callers holding the API token.
	if !ctx.authenticated {
		return ctx.json(HealthLiveness{
			healthy:  true
			auth:     'bearer'
			protocol: auth_protocol_version
		})
	}
	return ctx.json(Health{
		healthy:     true
		version:     product_version
		pid:         os.getpid()
		status:      'ok'
		self_hosted: enterprise_auth_state().is_self_hosted()
		ui_preset:   configured_ui_preset()
	})
}

@['/v1/readyz'; get]
pub fn (app &App) readyz(mut ctx Context) veb.Result {
	mut enterprise := enterprise_auth_state()
	sh := enterprise.is_self_hosted()
	mut store := app.store
	if store == unsafe { nil } || !store.check_ready() {
		ctx.res.set_status(.service_unavailable)
		return ctx.json({
			'ready': json2.Any(false)
		})
	}
	return ctx.json(ReadinessResponse{
		ready:       true
		self_hosted: sh
	})
}

@['/v1/metrics'; get]
pub fn (app &App) prometheus_metrics(mut ctx Context) veb.Result {
	mut obs := runtime_observability()
	mut sessions_count := -1
	if app.store != unsafe { nil } {
		mut store := app.store
		if sessions := store.list_sessions() {
			sessions_count = sessions.len
		}
	}
	active_ops := if app.operation_registry != unsafe { nil } {
		app.operation_registry.active_count()
	} else {
		0
	}
	body := obs.render_prometheus(sessions_count, active_ops)
	ctx.res.header.set_custom('Content-Type', 'text/plain; version=0.0.4; charset=utf-8') or {}
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	return ctx.text(body)
}

@['/v1/diagnostics/trace'; get]
pub fn (app &App) diagnostics_trace(mut ctx Context) veb.Result {
	obs := runtime_observability()
	format := (ctx.query['format'] or { '' }).trim_space().to_lower()
	ctx.res.header.set_custom('Cache-Control', 'no-store') or {}
	if format == 'chrome' {
		ctx.res.header.set_custom('Content-Type', 'application/json') or {}
		return ctx.text(obs.chrome_trace_json())
	}
	return ctx.json(obs.trace_summary())
}

@['/v1/capabilities'; get]
pub fn (app &App) capabilities(mut ctx Context) veb.Result {
	mut features := ['sessions.create', 'sessions.list', 'sessions.get', 'events.sse', 'events.replay',
		'plugins.catalog', 'plugins.links', 'plugins.components', 'mcp.servers.configured',
		'mcp.credentials', 'mcp.oauth', 'mcp.registry.validate', 'sandbox.providers', 'skills.discovery',
		'skills.project.trust', 'sessions.skills', 'sessions.skills.invoke', 'sessions.mcp_servers',
		'workspace.files', 'workspace.read', 'workspace.search', 'workspace.read_batch',
		'workspace.hashline_edit', 'workspace.repository_map', 'workspace.git.worktrees',
		'workspace.edits.review', 'workspace.edits.approve', 'workspace.edits.reject',
		'workspace.commands.propose', 'workspace.commands.review', 'workspace.commands.approve',
		'workspace.commands.reject', 'sessions.operations.list', 'sessions.operations.global_list',
		'sessions.operations.result', 'sessions.operations.trace.atif_v1_8',
		'sessions.operations.durable_queue', 'sessions.teamwork', 'sessions.teamwork.refinery',
		'sessions.teamwork.ci_remediation', 'sessions.diff_comments', 'sessions.usage.prompt_cache',
		'sessions.usage.reasoning', 'session_tree', 'agent.acp.v2', 'agent.a2a.agent_card',
		'mcp.protocol.2026_07_28', 'editor', 'lsp', 'structural_search', 'extensions.host', 'studios',
		'people', 'intents', 'creative', 'social', 'loops', 'projects', 'attention', 'artifacts',
		'feedback', 'youtube', 'assistant.global', 'observability.prometheus_metrics',
		'observability.chrome_trace', 'security.ratelimit_token_bucket']
	if configured_ui_preset() == 'executive' {
		features << 'ui.preset.executive'
	}
	if cost_schedule_present() {
		features << 'sessions.usage.cost'
	}
	if anthropic_prompt_cache_enabled() {
		features << 'provider.anthropic.prompt_cache'
	}
	if openai_prompt_cache_enabled() {
		features << 'provider.openai.prompt_cache'
	}
	if gemini_prompt_cache_enabled() && gemini_cached_content_name().len > 0 {
		features << 'provider.gemini.prompt_cache'
	}
	if shell_sandbox_bubblewrap_capability() {
		features << 'shell.sandbox.bubblewrap'
	}
	if shell_sandbox_seatbelt_capability() {
		features << 'shell.sandbox.seatbelt'
	}
	if shell_sandbox_windows_capability() {
		features << 'shell.sandbox.windows'
	}
	if shell_unsandboxed_capability() {
		// Loud, explicit operator opt-in: approved shell runs with no OS sandbox.
		features << 'shell.sandbox.unsandboxed_opt_in'
	}
	features << 'agent.execution_policy'
	if app.auto_edit_allowed() {
		features << 'agent.execution_policy.auto_edit'
	}
	if app.autonomous_allowed() {
		features << 'agent.execution_policy.sandbox_auto'
	}
	if mcp_stdio_unsandboxed_capability() {
		features << 'mcp.stdio.sandbox.unsandboxed_opt_in'
	}
	if mcp_stdio_sandbox_bubblewrap_capability() {
		features << 'mcp.stdio.sandbox.bubblewrap'
	}
	if mcp_stdio_sandbox_seatbelt_capability() {
		features << 'mcp.stdio.sandbox.seatbelt'
	}
	if mcp_stdio_sandbox_windows_capability() {
		features << 'mcp.stdio.sandbox.windows'
	}
	if app.configured_model() != none {
		features << 'chat.complete'
		features << 'chat.cancel'
		features << 'agent.tools.workspace_readonly'
		features << 'agent.tools.workspace_edit_proposal'
		features << 'agent.tools.shell_command_proposal'
		features << 'agent.tools.skill_load'
		features << 'agent.tools.skill_read_resource'
		features << 'session.compaction'
		if session_compaction_summarizer_enabled() {
			features << 'session.compaction.summarizer'
		}
		features << 'session.repository_map'
	}
	if enterprise_auth_state().is_self_hosted() {
		features << 'enterprise.self_hosted'
		features << 'enterprise.orgs'
		features << 'enterprise.fleets'
		features << 'enterprise.nodes'
	}
	return ctx.json(Capabilities{
		api_version: 'v1'
		features:    features
	})
}

@['/v1/config/model'; get]
pub fn (app &App) get_model_settings(mut ctx Context) veb.Result {
	return ctx.json(app.model_settings_view())
}

@['/v1/config/model'; post]
pub fn (app &App) update_model_settings(mut ctx Context) veb.Result {
	if ctx.req.data.len > 8_192 {
		return json_request_error(mut ctx, 'model settings request is too large')
	}
	input := json2.decode[ModelSettingsInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'model settings request is invalid')
	}
	mut state := app.model_settings
	state.update(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(app.model_settings_view())
}

@['/v1/config/execution-policy'; get]
pub fn (app &App) get_execution_policy_settings(mut ctx Context) veb.Result {
	return ctx.json(app.execution_policy_settings_view())
}

@['/v1/config/execution-policy'; post]
pub fn (app &App) update_execution_policy_settings(mut ctx Context) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'execution policy settings request is too large')
	}
	input := json2.decode[ExecutionPolicySettingsInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'execution policy settings request is invalid')
	}
	mut state := app.execution_policy_settings
	state.update(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(app.execution_policy_settings_view())
}

@['/v1/config/runtime'; get]
pub fn (app &App) get_runtime_settings(mut ctx Context) veb.Result {
	return ctx.json(app.runtime_settings_view())
}

@['/v1/config/runtime'; post]
pub fn (app &App) update_runtime_settings(mut ctx Context) veb.Result {
	if ctx.req.data.len > 16_384 {
		return json_request_error(mut ctx, 'runtime settings request is too large')
	}
	input := decode_runtime_settings_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut state := app.runtime_settings
	state.update(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut exthost := app.extension_host
	exthost.apply_runtime_mode(app.effective_exthost_runtime_mode())
	return ctx.json(app.runtime_settings_view())
}

@['/v1/config/models'; get]
pub fn (app &App) get_provider_models(mut ctx Context) veb.Result {
	provider := ctx.query['provider'] or {
		return json_request_error(mut ctx, 'provider query parameter is required')
	}
	if provider.len > 100 {
		return json_request_error(mut ctx, 'provider identifier is invalid')
	}
	if is_llama_v_provider(provider) {
		return ctx.json(ModelCatalogView{
			provider: llama_v_provider_id
			models:   llama_v_model_catalog_entries()
		})
	}
	if spec := provider_cli_by_id(provider) {
		if is_launchable_cli_provider(provider) {
			return ctx.json(ModelCatalogView{
				provider: provider
				models:   cli_provider_model_catalog_entries(spec)
			})
		}
	}
	config := app.provider_model_config(provider, '') or {
		return json_request_error(mut ctx, 'Configure credentials for this provider before listing models')
	}
	models := fetch_provider_models(config) or {
		ctx.res.set_status(.bad_gateway)
		return ctx.json(APIError{
			error: model_catalog_error_message(provider, err.msg())
		})
	}
	return ctx.json(ModelCatalogView{
		provider: provider
		models:   annotate_model_catalog_with_data_use_notice(provider, annotate_model_catalog_with_context_schedule(provider, annotate_model_catalog_with_cost_schedule(provider, models)))
	})
}

@['/v1/config/models'; post]
pub fn (app &App) discover_provider_models(mut ctx Context) veb.Result {
	if ctx.req.data.len > 8_192 {
		return json_request_error(mut ctx, 'model catalog request is too large')
	}
	input := json2.decode[ModelCatalogInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'model catalog request is invalid')
	}
	if is_llama_v_provider(input.provider) {
		return ctx.json(ModelCatalogView{
			provider: llama_v_provider_id
			models:   llama_v_model_catalog_entries()
		})
	}
	if spec := provider_cli_by_id(input.provider.trim_space()) {
		if is_launchable_cli_provider(spec.id) && input.base_url.trim_space().len == 0
			&& input.api_key.trim_space().len == 0 {
			return ctx.json(ModelCatalogView{
				provider: spec.id
				models:   cli_provider_model_catalog_entries(spec)
			})
		}
	}
	config := app.provider_catalog_model_config(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	models := fetch_provider_models(config) or {
		ctx.res.set_status(.bad_gateway)
		return ctx.json(APIError{
			error: model_catalog_error_message(config.provider, err.msg())
		})
	}
	return ctx.json(ModelCatalogView{
		provider: config.provider
		models:   annotate_model_catalog_with_data_use_notice(config.provider, annotate_model_catalog_with_context_schedule(config.provider, annotate_model_catalog_with_cost_schedule(config.provider, models)))
	})
}

fn model_catalog_error_message(provider string, provider_error string) string {
	if provider == 'opencode-go' {
		for status_code in [401, 403, 429] {
			if provider_error == provider_http_error_message(provider, status_code, '') {
				return provider_error
			}
		}
	}
	match provider_error {
		'model catalog endpoint returned HTTP 401' {
			if provider in ['opencode', 'opencode-go'] {
				return 'OpenCode rejected the API key (HTTP 401). Console keys can expire; signing in again will not renew it. Veasel does not reuse the OpenCode CLI login; check the key in OpenCode Console and create a new key if it expired.'
			}
			return 'Provider rejected the API key (HTTP 401). Check the key and account.'
		}
		'model catalog endpoint returned HTTP 403' {
			if provider == 'opencode-go' {
				return 'OpenCode Go denied model-list access (HTTP 403). Check Go plan/workspace access and the OpenCode Console API key; enter a model ID manually if catalog access is unavailable.'
			}
			if provider == 'opencode' {
				return 'OpenCode denied model-list access (HTTP 403). Check account and model access; OpenCode Go subscriptions for coding agents use the Go preset and Console API key.'
			}
			return 'Provider denied model-list access (HTTP 403). Check model access and account permissions.'
		}
		'model catalog endpoint returned HTTP 404' {
			return 'Provider model-list endpoint returned HTTP 404. Check the endpoint or enter a model ID manually.'
		}
		'model catalog endpoint returned HTTP 429' {
			return 'Provider rate-limited model discovery (HTTP 429). Wait before trying again.'
		}
		else {
			return 'Unable to retrieve model list from the configured provider endpoint.'
		}
	}
}

struct ModelCatalogView {
pub:
	provider string
	models   []ModelCatalogEntry
}

const muse_default_models = [
	'muse-wonder-1.0',
	'muse-wonder-full-1.0',
	'muse-ember-1.1',
	'muse-ember-1.0',
	'muse-spark-1.3',
	'muse-spark-1.2',
]

pub fn parse_muse_list_models_output(stdout string) []string {
	mut seen := map[string]bool{}
	mut models := []string{}
	for raw in stdout.split_into_lines() {
		id := raw.trim_space()
		if id.len == 0 || id == 'default' || id in seen || !is_safe_cli_model_id(id) {
			continue
		}
		seen[id] = true
		models << id
	}
	return models
}

fn muse_discovered_models(spec ProviderCliSpec) []string {
	_, bin_path := provider_cli_resolve_binary(spec, fn (candidate string) ?string {
		return os.find_abs_path_of_executable(candidate) or { return none }
	})
	if bin_path.len > 0 {
		result := run_provider_cli_status_command(bin_path, ['exec', '--list-models']) or {
			ProviderCliStatusCommandResult{
				code: 1
			}
		}
		if result.code == 0 {
			parsed := parse_muse_list_models_output(result.stdout)
			if parsed.len > 0 {
				return parsed
			}
		}
	}
	return muse_default_models.clone()
}

pub fn cli_provider_model_catalog_entries(spec ProviderCliSpec) []ModelCatalogEntry {
	mut entries := [
		ModelCatalogEntry{
			id:   'default'
			name: '${spec.name} default (managed by local CLI)'
		},
	]
	if spec.id == 'muse' {
		mut muse_entries := []ModelCatalogEntry{}
		for model_id in muse_discovered_models(spec) {
			muse_entries << ModelCatalogEntry{
				id:   model_id
				name: model_id
			}
		}
		entries << annotate_model_catalog_with_context_schedule('meta', muse_entries)
	}
	return entries
}

// Keep privacy disclosures curated by provider and exact model ID. Provider
// catalogs are remote input, so they cannot supply or override these notices.
fn annotate_model_catalog_with_data_use_notice(provider string, models []ModelCatalogEntry) []ModelCatalogEntry {
	return models.map(fn [provider] (model ModelCatalogEntry) ModelCatalogEntry {
		notice := if provider == 'opencode-go' {
			match model.id {
				'iceman-contributor-free' {
					'Prompts may be used to improve this model.'
				}
				'muse-spark-1.3-contributor', 'muse-spark-1.2-contributor' {
					'Prompts may be used to train future Meta models.'
				}
				else { '' }
			}
		} else {
			''
		}
		return ModelCatalogEntry{
			...model
			data_use_notice: if notice.len > 0 { notice } else { none }
		}
	})
}

pub struct AgentCardCapabilities {
pub:
	streaming                bool
	push_notifications       bool     @[json: 'pushNotifications']
	state_transition_history bool     @[json: 'stateTransitionHistory']
	acp_v2                   bool     @[json: 'acpV2']
	mcp_protocol_versions    []string @[json: 'mcpProtocolVersions']
	atif_eval                string   @[json: 'atifEval']
}

pub struct AgentCardSkill {
pub:
	id          string
	name        string
	description string
	tags        []string
}

pub struct AgentCardSecurityScheme {
pub:
	type_  string @[json: 'type']
	scheme string
}

pub struct AgentCard {
pub:
	name                 string
	description          string
	version              string
	protocol_version     string @[json: 'protocolVersion']
	url                  string
	capabilities         AgentCardCapabilities
	default_input_modes  []string @[json: 'defaultInputModes']
	default_output_modes []string @[json: 'defaultOutputModes']
	security_schemes     map[string]AgentCardSecurityScheme @[json: 'securitySchemes']
	skills               []AgentCardSkill
}

fn (app &App) build_agent_card() AgentCard {
	mut skills := [
		AgentCardSkill{
			id:          'workspace-coding'
			name:        'Confined Workspace Coding'
			description: 'Bounded file inspection, batch reads, hash-anchored LINE#HH editing, and diff review.'
			tags:        ['coding', 'hashline', 'sandbox']
		},
		AgentCardSkill{
			id:          'teamwork-orchestration'
			name:        'Native /teamwork Multi-Agent Orchestration'
			description: 'Structured interview, task planning, isolated worktree workers, and reviewer verification.'
			tags:        ['teamwork', 'subagents', 'worktrees']
		},
		AgentCardSkill{
			id:          'atif-eval'
			name:        'ATIF-v1.8 Trajectory Evals'
			description: 'Inspect, grade, and score ATIF-v1.8 agent trajectories with unbiased pass@k and pass^k.'
			tags:        ['eval', 'atif-v1.8', 'pass@k']
		},
		AgentCardSkill{
			id:          'code-review'
			name:        'Deterministic Git Diff Review'
			description: 'Hardened git diff inspection with structured severity and confidence findings.'
			tags:        ['review', 'security', 'git']
		},
	]
	return AgentCard{
		name:                 'Veasel Code'
		description:          'Local-first multi-provider coding agent with bounded workspace tools, durable approvals, /teamwork orchestration, ACP v2, MCP 2026-07-28, and ATIF-v1.8 evals.'
		version:              product_version
		protocol_version:     '0.3'
		url:                  'http://127.0.0.1:${default_port}'
		capabilities:         AgentCardCapabilities{
			streaming:                true
			push_notifications:       false
			state_transition_history: true
			acp_v2:                   true
			mcp_protocol_versions:    ['2025-11-25', '2026-07-28']
			atif_eval:                'ATIF-v1.8'
		}
		default_input_modes:  ['text/plain', 'application/json']
		default_output_modes: ['text/plain', 'application/json']
		security_schemes:     {
			'bearerAuth': AgentCardSecurityScheme{
				type_:  'http'
				scheme: 'bearer'
			}
		}
		skills:               skills
	}
}

@['/.well-known/agent-card.json'; get]
pub fn (app &App) agent_card(mut ctx Context) veb.Result {
	return ctx.json(app.build_agent_card())
}
