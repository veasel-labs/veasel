module main

import json2
import context as vcontext
import os
import strconv
import sync
import time
import veb
import veb.sse

const max_provider_concurrency = 8
// Keep one global provider slot available for parent and ordinary turns.
const max_subagent_provider_concurrency = max_provider_concurrency - 1
const max_active_turn_operations = 32
const max_active_shell_commands = 2
const session_turn_lock_stripes = 64
const max_agent_turn_duration = 10 * time.minute
const assistant_event_batch_bytes = 16

fn configured_max_provider_concurrency() int {
	return parse_positive_clamped_env_int('VEASEL_MAX_PROVIDER_CONCURRENCY', max_provider_concurrency,
		4, 32)
}

fn configured_max_compaction_source_messages() int {
	return parse_positive_clamped_env_int('VEASEL_MAX_COMPACTION_SOURCE_MESSAGES', 500,
		64, 2000)
}

enum ProviderPool {
	regular
	subagent
}

struct AssistantDeltaBuffer {
	store        &Store
	session_id   string
	operation_id string
	mu           sync.Mutex
mut:
	text   string
	closed bool
}

fn (mut buffer AssistantDeltaBuffer) append(delta string) ! {
	buffer.mu.lock()
	defer {
		buffer.mu.unlock()
	}
	if buffer.closed {
		return
	}
	buffer.text += delta
	if buffer.text.len >= assistant_event_batch_bytes {
		buffer.persist_pending()!
	}
}

fn (mut buffer AssistantDeltaBuffer) close_and_flush() ! {
	buffer.mu.lock()
	defer {
		buffer.mu.unlock()
	}
	buffer.closed = true
	buffer.persist_pending()!
}

fn (mut buffer AssistantDeltaBuffer) persist_pending() ! {
	if buffer.text.len == 0 {
		return
	}
	mut store := buffer.store
	store.record_assistant_delta(buffer.session_id, buffer.operation_id, buffer.text)!
	buffer.text = ''
}

struct APIError {
pub:
	error string
}

struct ChatMessageInput {
pub:
	content              string
	provider             string   @[omitempty]
	model                string   @[omitempty]
	permission_mode      string   @[json: 'permission_mode'; omitempty]
	reasoning_effort     string   @[json: 'reasoning_effort'; omitempty]
	collect_trace        bool     @[json: 'collect_trace'; omitempty]
	autonomous           bool     @[json: 'autonomous'; omitempty]
	execution_policy     string   @[json: 'execution_policy'; omitempty]
	non_interactive      bool     @[json: 'non_interactive'; omitempty]
	allow_tools          []string @[json: 'allow_tools'; omitempty]
	deny_tools           []string @[json: 'deny_tools'; omitempty]
	sandbox_edit         bool     @[json: 'sandbox_edit'; omitempty]
	allow_mcp            bool     @[json: 'allow_mcp'; omitempty]
	isolated             bool     @[json: 'isolated'; omitempty]
	output_schema        string   @[json: 'output_schema'; omitempty]
	assistant_ui_context string   @[json: 'assistant_ui_context'; omitempty]
}

// model_config_for_chat_input resolves a per-turn target without changing the
// session's global model default. An omitted target inherits that default.
fn (app &App) model_config_for_chat_input(session_id string, input ChatMessageInput) !ModelConfig {
	mut permission_mode := input.permission_mode.trim_space()
	if permission_mode.len > 0 && permission_mode !in ['ask', 'accept-edits', 'plan', 'bypass'] {
		return error('permission_mode is invalid')
	}
	mut store := app.store
	mut has_session := false
	session := store.get_session(session_id) or { Session{} }
	if session.id.len > 0 {
		has_session = true
	}
	if has_session && permission_mode.len == 0
		&& (session.permission_mode !in ['', 'ask'] || (session.harness.len > 0 && session.harness != 'veasel')) {
		permission_mode = session.permission_mode
	}
	mut config := if input.provider.len == 0 && input.model.len == 0 {
		if session.harness == 'custom' {
			cmd := validate_custom_command(session.custom_command)!
			ModelConfig{
				provider:       'custom'
				model:          if session.preferred_model.len > 0 {
					session.preferred_model
				} else {
					cmd
				}
				harness:        'custom'
				custom_command: cmd
				cli_flags:      session.cli_flags
			}
		} else if session.harness.len > 0 && session.harness != 'veasel' {
			app.resolve_explicit_target(session.harness, session.preferred_model)!
		} else if session.preferred_provider.len > 0 {
			app.resolve_explicit_target(session.preferred_provider, session.preferred_model)!
		} else {
			app.model_config_for_session(session_id)!
		}
	} else {
		app.resolve_explicit_target(input.provider, input.model)!
	}
	config.session_id = session_id
	config.permission_mode = permission_mode
	if input.reasoning_effort.trim_space().len > 0 {
		config.reasoning_effort = normalize_reasoning_effort(input.reasoning_effort)!
	} else if has_session && session.reasoning_effort.trim_space().len > 0 {
		config.reasoning_effort = normalize_reasoning_effort(session.reasoning_effort) or { '' }
	}
	if config.provider == 'custom' || (session.harness == 'custom' && input.provider.len == 0) {
		cmd := validate_custom_command(session.custom_command)!
		config.harness = 'custom'
		config.custom_command = cmd
		config.cli_flags = session.cli_flags
	} else if config.provider == session.harness
		|| config.provider == normalize_cli_provider_target(session.preferred_provider) {
		if config.harness.len == 0 {
			config.harness = session.harness
		}
		if config.cli_flags.len == 0 && session.cli_flags.len > 0 {
			config.cli_flags = session.cli_flags
		}
	}
	return config
}

struct PluginSkillSelectionInput {
pub:
	plugin_name string
	skill_name  string
	enabled     bool
}

struct SessionSkillInvokeResult {
pub:
	plugin_name string
	skill_name  string
	pending     []SessionPluginSkill
}

struct PluginMCPServerSelectionInput {
pub:
	plugin_name            string
	server_name            string
	trusted                bool
	workspace_write_access bool
}

struct WorkspaceFileInput {
pub:
	path string
}

struct SubagentTargetInput {
pub:
	provider string
	model    string
}

struct SubagentCreateInput {
pub:
	parent_operation_id string @[omitempty]
	request_id          string
	agent_id            string
	task                string
	target              ?SubagentTargetInput
	mode                string @[omitempty]
	workspace           string @[omitempty]
}

struct WorkspaceSearchInput {
pub:
	query          string
	case_sensitive ?bool @[json: 'case_sensitive']
	whole_word     bool  @[json: 'whole_word']
	regex          bool
}

struct StructuralSearchInput {
pub:
	session_id  string @[json: 'session_id'; omitempty]
	directory   string @[omitempty]
	pattern     string
	lang        string @[omitempty]
	path        string @[omitempty]
	max_results int    @[json: 'max_results'; omitempty]
}

struct LSPPositionInput {
pub:
	session_id string @[json: 'session_id'; omitempty]
	directory  string @[omitempty]
	path       string
	line       int
	character  int
}

struct WorkspaceRepositoryMapResponse {
pub:
	text                  string
	bytes                 int
	estimated_token_bound int
	budget_bytes          int
	file_count            int
	symbol_count          int
	files_scanned         int
	truncated             bool
	untrusted             bool
	ranked_paths          []string
}

struct WorkspaceEditInput {
pub:
	path    string
	content string
}

struct WorkspaceEditActionResponse {
pub:
	id     string
	status string
}

struct CancelTurnResponse {
	operation_id string
	status       string
}

struct ChatExchange {
pub:
	messages              []ChatTurn
	provider              string
	model                 string
	input_tokens          i64  @[omitempty]
	output_tokens         i64  @[omitempty]
	usage_reported        bool @[omitempty]
	cache_read_tokens     i64  @[omitempty]
	cache_creation_tokens i64  @[omitempty]
	cache_reported        bool @[omitempty]
	reasoning_tokens      i64  @[omitempty]
	reasoning_reported    bool @[omitempty]
}

struct SessionTurnAccepted {
pub:
	operation_id string
	status       string
}

struct SessionOperationResult {
pub:
	session_id            string
	operation_id          string
	status                string
	provider              string
	model                 string
	content               string
	trajectory            string @[omitempty]
	input_tokens          i64    @[omitempty]
	output_tokens         i64    @[omitempty]
	usage_reported        bool   @[omitempty]
	cache_read_tokens     i64    @[omitempty]
	cache_creation_tokens i64    @[omitempty]
	cache_reported        bool   @[omitempty]
	reasoning_tokens      i64    @[omitempty]
	reasoning_reported    bool   @[omitempty]
}

struct CompletionResponse {
pub:
	provider string
	model    string
	content  string
}

fn json_request_error(mut ctx Context, message string) veb.Result {
	ctx.res.set_status(.bad_request)
	return ctx.json(APIError{
		error: message
	})
}

fn json_server_error(mut ctx Context, message string) veb.Result {
	ctx.res.set_status(.internal_server_error)
	return ctx.json(APIError{
		error: message
	})
}

fn json_conflict_error(mut ctx Context, message string) veb.Result {
	ctx.res.set_status(.conflict)
	return ctx.json(APIError{
		error: message
	})
}

pub struct Context {
	veb.Context
pub mut:
	// Set by before_request once the bearer token verified. Handlers that
	// vary their output by caller (the liveness endpoint) read it; every
	// other route is unreachable without it.
	authenticated     bool
	auth_kind         string
	actor_id          string
	org_id            string
	user_id           string
	org_role          string
	is_instance_admin bool
	node_id           string
	node_org_id       string
	mobile_device_id  string
	worker_token_id   string
	worker_id         string
	worker_session_id string
}

// Gate for EVERY request (all methods, paths, and unknown routes): veb runs
// this before routing and skips the handler once a response was sent.
// Order: DNS-rebinding Host check, cross-origin check, bearer/cookie/proxy auth.
pub fn (mut ctx Context) before_request() {
	mut mobile := mobile_auth_state()
	mut enterprise := enterprise_auth_state()
	host := ctx.req.header.get_custom('Host', exact: false) or { '' }
	if !mobile.is_allowed_host(host) && !enterprise.is_allowed_host(host) {
		ctx.res.set_status(.forbidden)
		if mobile.is_pairing_enabled() || enterprise.is_self_hosted() {
			ctx.text('The API only accepts allowed Host values')
		} else {
			ctx.text('The API only accepts loopback Host values')
		}
		return
	}
	if origin := ctx.req.header.get_custom('Origin', exact: false) {
		if !mobile.is_allowed_origin(origin) && !enterprise.is_allowed_origin(origin) {
			ctx.res.set_status(.forbidden)
			if mobile.is_pairing_enabled() || enterprise.is_self_hosted() {
				ctx.text('The API only accepts allowed browser origins')
			} else {
				ctx.text('The API only accepts loopback browser origins')
			}
			return
		}
	}
	bearer := bearer_token_from_request(ctx.req.header)
	mut state := api_auth_state()
	if state.verify(bearer) {
		ctx.authenticated = true
		ctx.auth_kind = 'local_owner'
		ctx.actor_id = 'local-owner'
		ctx.user_id = 'local-owner'
		ctx.org_role = 'owner'
		ctx.is_instance_admin = true
		enforce_authenticated_request_observability(mut ctx)
		return
	}
	ok, device_id := mobile.verify_device_token(bearer)
	if ok {
		if !is_mobile_device_allowed_route(ctx.req.method, ctx.req.url) {
			ctx.res.set_status(.forbidden)
			ctx.json(APIError{
				error: 'mobile device token is scoped to /v1/mobile/* endpoints'
			})
			return
		}
		ctx.authenticated = true
		ctx.auth_kind = 'mobile_device'
		ctx.actor_id = 'mobile:${device_id}'
		ctx.mobile_device_id = device_id
		return
	}
	mut worker_state := worker_auth_state()
	w_ok, w_claims := worker_state.verify(bearer)
	if w_ok {
		if !is_worker_token_allowed_route(ctx.req.method, ctx.req.url, w_claims) {
			ctx.res.set_status(.forbidden)
			ctx.json(APIError{
				error: 'worker token is not permitted to access privileged endpoint or escalate MCP approvals'
			})
			return
		}
		ctx.authenticated = true
		ctx.auth_kind = 'worker'
		ctx.actor_id = 'worker:${w_claims.worker_id}'
		ctx.worker_token_id = w_claims.token_id
		ctx.worker_id = w_claims.worker_id
		ctx.worker_session_id = w_claims.session_id
		return
	}
	if enterprise.is_self_hosted() && bearer.len > 0 {
		res := enterprise.resolve_bearer(bearer, ctx.req.header, ctx.req.method, ctx.req.url)
		if res.matched {
			if res.status_code == 403 {
				ctx.res.set_status(.forbidden)
				ctx.json(APIError{
					error: res.error_msg
				})
				return
			}
			if res.status_code == 401 {
				if is_unauthenticated_liveness_request(ctx.req.method, ctx.req.url) {
					return
				}
				reject_unauthenticated(mut ctx)
				return
			}
			ctx.authenticated = true
			ctx.auth_kind = res.auth_kind
			ctx.actor_id = res.actor_id
			ctx.org_id = res.org_id
			ctx.user_id = res.user_id
			ctx.org_role = res.org_role
			ctx.is_instance_admin = res.is_instance_admin
			ctx.node_id = res.node_id
			ctx.node_org_id = res.node_org_id
			return
		}
	}
	if enterprise.is_self_hosted() && bearer.len == 0 {
		if cookie_val := ctx.get_cookie(enterprise_session_cookie_name) {
			if claims := enterprise.resolve_session_cookie(cookie_val) {
				if ctx.req.method !in [.get, .head, .options] {
					origin_hdr := ctx.req.header.get_custom('Origin', exact: false) or { '' }
					if origin_hdr.trim_space().len == 0 {
						ctx.res.set_status(.forbidden)
						ctx.json(APIError{
							error: 'Origin header is required for cookie-authenticated mutating requests'
						})
						return
					}
				}
				ctx.authenticated = true
				ctx.auth_kind = 'session_cookie'
				ctx.actor_id = claims.actor_id
				ctx.org_id = claims.org_id
				ctx.user_id = claims.user_id
				ctx.org_role = claims.org_role
				ctx.is_instance_admin = claims.is_instance_admin
				return
			}
		}
		if enterprise.has_trusted_proxies() {
			peer_ip := ctx.ip()
			proxy_res := enterprise.resolve_proxy_headers(peer_ip, ctx.req.header)
			if proxy_res.matched {
				if proxy_res.status_code == 403 {
					if is_unauthenticated_liveness_request(ctx.req.method, ctx.req.url)
						|| enterprise.is_self_hosted_exempt_request(ctx.req.method, ctx.req.url) {
						return
					}
					ctx.res.set_status(.forbidden)
					ctx.json(APIError{
						error: proxy_res.error_msg
					})
					return
				}
				if proxy_res.status_code == 401 {
					if is_unauthenticated_liveness_request(ctx.req.method, ctx.req.url)
						|| enterprise.is_self_hosted_exempt_request(ctx.req.method, ctx.req.url) {
						return
					}
					reject_unauthenticated(mut ctx)
					return
				}
				ctx.authenticated = true
				ctx.auth_kind = proxy_res.auth_kind
				ctx.actor_id = proxy_res.actor_id
				ctx.org_id = proxy_res.org_id
				ctx.user_id = proxy_res.user_id
				ctx.org_role = proxy_res.org_role
				return
			}
		}
	}
	if is_unauthenticated_liveness_request(ctx.req.method, ctx.req.url) {
		return
	}
	if is_autopilot_webhook_request(ctx.req.method, ctx.req.url)
		&& has_autopilot_webhook_auth_header(ctx.req.header) {
		return
	}
	if is_bot_inbound_webhook_request(ctx.req.method, ctx.req.url)
		&& has_bot_inbound_auth_header(ctx.req.header) {
		return
	}
	if mobile.is_pairing_exempt_request(ctx.req.method, ctx.req.url) {
		return
	}
	if enterprise.is_self_hosted_exempt_request(ctx.req.method, ctx.req.url) {
		return
	}
	reject_unauthenticated(mut ctx)
}

pub struct App {
	session_turn_locks          []&sync.Semaphore
	repository_map_symbol_cache &RepositoryMapSymbolCache
	operation_registry          &TurnOperationRegistry
	provider_slots              &sync.Semaphore
	subagent_provider_slots     &sync.Semaphore
	plugin_mcp_slots            &sync.Semaphore
	shell_command_slots         &sync.Semaphore
	shell_operation_registry    &ShellCommandRegistry
	goal_verifier_mutex         &sync.Mutex
	goal_verifier_dispatches    map[string]bool
	teamwork_mutex              &sync.Mutex
	teamwork_cancels            map[string]TeamworkCancelEntry
	refinery_mutex              &sync.Mutex
	refinery_locks              map[string]&sync.Mutex
	cli_provider_cache          &ProviderCliStatusCache
	editor_manager              &EditorSessionManager
	assistant_plan_mu           &sync.Mutex
	scheduler_mu                &sync.Mutex
mut:
	teamwork_closing     bool
	notifications        &NotificationDispatcher = unsafe { nil }
	listen_port          int
	assistant_plan_turns map[string]bool
	scheduler_running    bool
	scheduler_stop_ch    chan bool
	scheduler_done_ch    chan bool
	last_scheduler_tick  SchedulerTickSummary
pub:
	store                     &Store
	plugin_directory          string
	plugin_data_directory     string
	model_settings            &ModelSettingsState
	execution_policy_settings &ExecutionPolicySettingsState
	runtime_settings          &RuntimeSettingsState
	configured_mcp            &ConfiguredMCPState
	plugin_components         &PluginComponentState
	mcp_credentials           &MCPCredentialState
	mcp_oauth_pending         &MCPOAuthPendingState
	mcp_oauth_refresh         &MCPOAuthRefreshState
	allow_autonomous          bool
	allow_auto_edit           bool
	turn_facts                &TurnFactsRegistry
	lsp_manager               &LSPManager
	extension_host            &ExtensionHostManager
	mcp_lazy_sessions         &MCPLazySessionRegistry
}

fn new_app(store &Store, plugin_directory string) &App {
	mut session_turn_locks := []&sync.Semaphore{cap: session_turn_lock_stripes}
	for _ in 0 .. session_turn_lock_stripes {
		session_turn_locks << sync.new_semaphore_init(1)
	}
	exthost_data_dir := if store.path != ':memory:' && store.path.len > 0 {
		os.dir(store.path)
	} else {
		os.dir(os.real_path(plugin_directory))
	}
	editor_mgr := new_editor_session_manager()
	has_explicit_subagent_cap := (os.getenv_opt('VEASEL_MAX_SUBAGENTS_PER_PARENT') or { '' }).trim_space().len > 0
	has_explicit_teamwork_cap := (os.getenv_opt('VEASEL_MAX_TEAMWORK_WORKERS') or { '' }).trim_space().len > 0
	base_provider_concurrency := configured_max_provider_concurrency()
	mut scaled_subagent_slots := base_provider_concurrency - 1
	if has_explicit_subagent_cap {
		sub_cap := subagent_max_active_per_parent()
		if sub_cap > scaled_subagent_slots {
			scaled_subagent_slots = sub_cap
		}
	}
	if has_explicit_teamwork_cap {
		tw_cap := teamwork_max_concurrent_workers(0)
		if tw_cap > scaled_subagent_slots {
			scaled_subagent_slots = tw_cap
		}
	}
	scaled_provider_slots := scaled_subagent_slots + 1
	app := &App{
		store:                       store
		plugin_directory:            plugin_directory
		plugin_data_directory:       os.join_path(os.dir(os.real_path(plugin_directory)), 'plugin-data')
		model_settings:              new_model_settings_state(store.model_settings_path())
		execution_policy_settings:   new_execution_policy_settings_state(store.execution_policy_settings_path())
		runtime_settings:            new_runtime_settings_state(store.runtime_settings_path())
		configured_mcp:              new_configured_mcp_state(store.configured_mcp_path())
		plugin_components:           new_plugin_component_state(store.plugin_components_path())
		mcp_credentials:             new_mcp_credential_state(store.mcp_credentials_path())
		mcp_oauth_pending:           new_mcp_oauth_pending_state(store.mcp_oauth_pending_path())
		mcp_oauth_refresh:           new_mcp_oauth_refresh_state(store.mcp_oauth_refresh_path())
		allow_autonomous:            os.getenv('VEASEL_ALLOW_AUTONOMOUS_EXECUTION') == '1'
		allow_auto_edit:             os.getenv('VEASEL_ALLOW_AUTO_EDIT') == '1'
			|| os.getenv('VEASEL_ALLOW_AUTONOMOUS_EXECUTION') == '1'
		session_turn_locks:          session_turn_locks
		turn_facts:                  new_turn_facts_registry()
		lsp_manager:                 new_lsp_manager()
		extension_host:              new_extension_host_manager(exthost_data_dir, plugin_directory,
			editor_mgr)
		mcp_lazy_sessions:           new_mcp_lazy_session_registry()
		repository_map_symbol_cache: new_repository_map_symbol_cache()
		operation_registry:          &TurnOperationRegistry{
			mutex:            sync.new_mutex()
			operations:       map[string]ActiveTurnOperation{}
			provider_workers: sync.new_waitgroup()
		}
		provider_slots:              sync.new_semaphore_init(u32(scaled_provider_slots))
		subagent_provider_slots:     sync.new_semaphore_init(u32(scaled_subagent_slots))
		plugin_mcp_slots:            sync.new_semaphore_init(max_plugin_mcp_concurrency)
		shell_command_slots:         sync.new_semaphore_init(max_active_shell_commands)
		shell_operation_registry:    &ShellCommandRegistry{
			mutex:   sync.new_mutex()
			workers: sync.new_waitgroup()
		}
		goal_verifier_mutex:         sync.new_mutex()
		goal_verifier_dispatches:    map[string]bool{}
		teamwork_mutex:              sync.new_mutex()
		teamwork_cancels:            map[string]TeamworkCancelEntry{}
		refinery_mutex:              sync.new_mutex()
		refinery_locks:              map[string]&sync.Mutex{}
		cli_provider_cache:          new_provider_cli_status_cache()
		editor_manager:              editor_mgr
		assistant_plan_mu:           sync.new_mutex()
		assistant_plan_turns:        map[string]bool{}
		scheduler_mu:                sync.new_mutex()
		scheduler_stop_ch:           chan bool{cap: 1}
		scheduler_done_ch:           chan bool{cap: 1}
	}
	mut bridge := live_runtime_settings_bridge()
	bridge.bind(app.runtime_settings)
	mut exthost := app.extension_host
	exthost.apply_runtime_mode(app.effective_exthost_runtime_mode())
	// Queued Prefer: respond-async turns survive store reopen; resume workers now.
	mut mutable_store := store
	mutable_store.cleanup_unstarted_subagent_workspaces()
	mutable_store.cleanup_delivered_subagent_workspaces()
	app.resume_durable_queued_operations()
	app.resume_goal_task_verification_dispatches()
	return app
}

fn (app &App) effective_listen_port() int {
	if app.listen_port > 0 && app.listen_port < 65536 {
		return app.listen_port
	}
	env_port := os.getenv('VEASEL_PORT').trim_space().int()
	if env_port > 0 && env_port < 65536 {
		return env_port
	}
	return default_port
}

pub fn (mut app App) set_assistant_turn_plan_mode(session_id string, plan_mode bool) {
	sid := session_id.trim_space()
	if sid.len == 0 {
		return
	}
	mut mu := app.assistant_plan_mu
	mu.lock()
	defer {
		mu.unlock()
	}
	if plan_mode {
		app.assistant_plan_turns[sid] = true
	} else {
		app.assistant_plan_turns.delete(sid)
	}
}

pub fn (app &App) is_assistant_turn_plan_mode(session_id string) bool {
	sid := session_id.trim_space()
	if sid.len == 0 {
		return false
	}
	mut mu := app.assistant_plan_mu
	mu.lock()
	defer {
		mu.unlock()
	}
	return app.assistant_plan_turns[sid] or { false }
}

fn (app &App) session_turn_lock(id string) &sync.Semaphore {
	index := session_turn_lock_index(id)
	return app.session_turn_locks[index]
}

fn session_turn_lock_index(id string) int {
	return id.hash() % session_turn_lock_stripes
}

fn session_can_trust_plugin_mcp_server(active []SessionPluginMCPServer, plugin_name string,
	server_name string) bool {
	if active.any(it.plugin_name == plugin_name && it.server_name == server_name) {
		return true
	}
	return active.len < max_session_plugin_mcp_servers
}

fn (app &App) complete_with_provider_limit(mut turn_ctx vcontext.Context,
	input CompletionInput, request_deadline time.Time, pool ProviderPool) !CompletionOutput {
	return app.complete_with_provider_limit_for_operation(mut turn_ctx, input, request_deadline,
		pool, '')
}

fn (app &App) complete_with_provider_limit_for_operation(mut turn_ctx vcontext.Context,
	input CompletionInput, request_deadline time.Time, pool ProviderPool,
	operation_id string) !CompletionOutput {
	mut config := app.model_config()!
	config.operation_id = operation_id
	config.request_deadline = request_deadline
	on_delta := if operation_id.len > 0 {
		ProviderTextDeltaFn(fn [app, operation_id] (_ string) ! {
			app.touch_turn_operation_activity(operation_id)
		})
	} else {
		ProviderTextDeltaFn(ignore_provider_text_delta)
	}
	app.acquire_provider_slot(mut turn_ctx, pool)!
	mut slots := app.provider_slots
	mut subagent_slots := app.subagent_provider_slots
	workers := app.begin_provider_worker() or {
		slots.post()
		if pool == .subagent {
			subagent_slots.post()
		}
		return error('app_shutting_down')
	}
	result_chan := chan ProviderTurnResult{cap: 1}
	// Keep a worker-local copy of the interface value. Sharing the mutable
	// interface header with the waiting goroutine races method dispatch.
	spawn fn (slots &sync.Semaphore, subagent_slots &sync.Semaphore, pool ProviderPool,
		workers &sync.WaitGroup, turn_ctx vcontext.Context, input CompletionInput, config ModelConfig,
		on_delta ProviderTextDeltaFn, result_chan chan ProviderTurnResult) {
		defer {
			mut provider_slots := slots
			provider_slots.post()
			if pool == .subagent {
				mut child_slots := subagent_slots
				child_slots.post()
			}
			mut provider_workers := workers
			provider_workers.done()
		}
		mut worker_ctx := turn_ctx
		result := complete_with_turn_context_retry(mut worker_ctx, input.messages, [], on_delta, config)
		result_chan <- result
	}(slots, subagent_slots, pool, workers, turn_ctx, input, config, on_delta, result_chan)
	return wait_for_provider_turn(mut turn_ctx, result_chan)
}

fn (app &App) complete_agent_with_provider_limit(mut turn_ctx vcontext.Context,
	session_id string, messages []ChatMessage,
	tools []AgentToolDefinition, require_tool_choice bool, on_text_delta ProviderTextDeltaFn,
	request_deadline time.Time, pool ProviderPool) !CompletionOutput {
	return app.complete_agent_with_model_override(mut turn_ctx, session_id, messages, tools,
		require_tool_choice, on_text_delta, request_deadline, pool, none)
}

// turn_model_config resolves the config a turn runs with. An explicit per-turn
// override (an installed-CLI provider, or a provider/model chosen for this
// turn) is used as-is: the session/global default is consulted ONLY when there
// is no override, so a user whose only agent is a CLI subscription (no HTTP
// provider credentials) can still run turns.
fn (app &App) turn_model_config(session_id string, model_config_override ?ModelConfig) !ModelConfig {
	if override := model_config_override {
		mut config := override
		config.session_id = session_id
		return config
	}
	return app.model_config_for_session(session_id)!
}

fn (app &App) complete_agent_with_model_override(mut turn_ctx vcontext.Context,
	session_id string, messages []ChatMessage,
	tools []AgentToolDefinition, require_tool_choice bool, on_text_delta ProviderTextDeltaFn,
	request_deadline time.Time, pool ProviderPool, model_config_override ?ModelConfig) !CompletionOutput {
	operation_id := if override := model_config_override {
		override.operation_id
	} else {
		''
	}
	return app.complete_agent_with_operation_and_model_override(mut turn_ctx, session_id,
		operation_id, messages, tools, require_tool_choice, on_text_delta, request_deadline,
		pool, model_config_override)
}

fn (app &App) complete_agent_with_operation_and_model_override(mut turn_ctx vcontext.Context,
	session_id string, operation_id string, messages []ChatMessage,
	tools []AgentToolDefinition, require_tool_choice bool, on_text_delta ProviderTextDeltaFn,
	request_deadline time.Time, pool ProviderPool, model_config_override ?ModelConfig) !CompletionOutput {
	mut config := app.turn_model_config(session_id, model_config_override)!
	effective_op_id := if operation_id.len > 0 { operation_id } else { config.operation_id }
	config.operation_id = effective_op_id
	config.request_deadline = request_deadline
	config.require_tool_choice = require_tool_choice
	activity_delta_fn := fn [app, effective_op_id, on_text_delta] (delta string) ! {
		app.touch_turn_operation_activity(effective_op_id)
		on_text_delta(delta)!
	}
	// Installed-CLI providers (ADR-0001 dual plane) run their own agent
	// loop inside the CLI: route the whole session turn there instead of
	// the HTTP completion loop. The canonical Veasel history is flattened
	// into the prompt, streamed text reuses on_text_delta, and the
	// returned CompletionOutput is persisted by the same agent loop, so
	// sessions/events/usage stay single-sourced. API token-budget
	// reservation does not apply (no API call); actual usage is still
	// reported. Approvals are fail-closed inside the runner until the
	// interactive approval layer owns decisions.
	if config.harness == 'custom' || config.provider == 'custom'
		|| provider_cli_by_id(config.provider) != none {
		// Installed-CLI providers publish no trustworthy per-call pricing,
		// so a configured dollar ceiling cannot be enforced for them:
		// fail closed unless the operator explicitly allowed unpriced
		// routes (#637). Their usage stays reported-as-unknown either way.
		mut cli_store := app.store
		session := cli_store.get_session(session_id)!
		cli_policy := agent_token_budget_policy_for_session(session)!
		if cli_policy.cost_ceiling_configured() && !cli_policy.allow_unpriced_cost {
			return error('agent cost budget cannot be enforced: installed-CLI provider ${config.provider} has no trustworthy per-call pricing; unset the dollar ceiling or set VEASEL_AGENT_COST_BUDGET_ALLOW_UNPRICED=1 to run it without one')
		}
		// Approval decisions and CLI-reported side effects feed the durable
		// turn outcome (turn_outcome.v).
		mut registry := app.turn_facts
		turn_facts := registry.get_or_begin(session_id)
		config.turn_facts = turn_facts
		config.cli_cancel = fn [app, effective_op_id, mut turn_ctx] () ?string {
			if err_msg := turn_context_error(mut turn_ctx) {
				if err_msg == 'cancelled' && app.is_turn_operation_idle_expired(effective_op_id) {
					return 'idle_timeout'
				}
				return err_msg
			}
			return none
		}
		config.cli_activity_fn = fn [app, effective_op_id] () {
			app.touch_turn_operation_activity(effective_op_id)
		}
		config.cli_tool_event_fn = fn [app, session_id, effective_op_id] (event CliToolEvent) {
			app.touch_turn_operation_activity(effective_op_id)
			mut st := app.store
			if event.kind == 'started' {
				st.record_tool_started(session_id, effective_op_id, event.call_id, event.tool_name,
					'', event.title, '') or {}
			} else if event.kind == 'finished' {
				st.record_tool_finished(session_id, effective_op_id, event.call_id,
					event.tool_name, event.ok, event.output_preview, '') or {}
			}
		}
		config.cli_steer_drain_fn = fn [app, session_id, effective_op_id] () string {
			mut st := app.store
			drained := st.drain_pending_session_steering(session_id, effective_op_id, true) or {
				return ''
			}
			if drained.len == 0 {
				return ''
			}
			app.touch_turn_operation_activity(effective_op_id)
			return format_operator_steering_message(drained)
		}
		is_assistant := session.session_kind == session_kind_veasel_assistant
		if is_assistant {
			turn_facts.set_assistant_mode(true)
		}
		base_decide := if is_assistant {
			app.assistant_cli_approval_decider(config.permission_mode == 'plan', turn_facts)
		} else {
			app.cli_approval_decider_for_turn(session_id, config.permission_mode, request_deadline,
				turn_facts, config.cli_cancel)
		}
		decide := fn [app, effective_op_id, base_decide] (request_id string, tool_name string, input_json string) bool {
			app.begin_turn_approval_wait(effective_op_id)
			defer {
				app.end_turn_approval_wait(effective_op_id)
			}
			return base_decide(request_id, tool_name, input_json)
		}
		assistant_ctx := if is_assistant {
			has_mcp_bridge := config.provider in ['agy', 'opencode', 'muse', 'claude-code',
				'copilot-cli']
			snapshot_prompt := if has_mcp_bridge {
				''
			} else {
				veasel_assistant_system_prompt() + '\n\n' + build_veasel_state_snapshot_prompt(app)
			}
			CliAssistantContext{
				assistant_mode:  true
				veasel_data_dir: assistant_default_directory(app)
				veasel_port:     app.effective_listen_port()
				snapshot_prompt: snapshot_prompt
				ui_context:      cli_extract_ui_context_block(messages)
			}
		} else {
			project_dirs := resolve_authorized_project_roots(app.store, session.directory).filter(it != os.real_path(session.directory))
			project_ctx := app.resolve_session_project_context_for_session(session)
			mut sess_allow := []string{}
			mut sess_deny := []string{}
			if perms := session.permissions {
				sess_allow = perms.allow_tools.clone()
				sess_deny = perms.deny_tools.clone()
			}
			mut child_store := app.store
			is_child_worker := child_store.subagent_run_id_for_child_session(session_id).len > 0
			CliAssistantContext{
				assistant_mode:           false
				enable_control_plane_mcp: !is_child_worker && session.session_kind == session_kind_workspace
					&& app.listen_port > 0
					&& config.provider in ['agy', 'opencode', 'muse', 'claude-code', 'copilot-cli']
				veasel_data_dir:          assistant_default_directory(app)
				veasel_port:              app.effective_listen_port()
				project_context:          project_ctx
				project_add_dirs:         project_dirs
				allow_tools:              sess_allow
				deny_tools:               sess_deny
			}
		}
		mut resume_store := app.store
		output := complete_cli_provider_turn_with_resume_and_context(mut resume_store, session_id,
			messages, config, session.directory, activity_delta_fn, decide, assistant_ctx) or {
			// No approval may outlive the CLI process it belonged to.
			resume_store.expire_pending_cli_tool_approvals(session_id) or {}
			if err.msg() == 'cancelled' && app.is_turn_operation_idle_expired(effective_op_id) {
				return error('idle_timeout')
			}
			return err
		}
		resume_store.expire_pending_cli_tool_approvals(session_id) or {}
		return output
	}
	mut budget_store := app.store
	budget_session := budget_store.get_session(session_id) or { Session{} }
	policy := agent_token_budget_policy_for_session(budget_session)!
	reservation_tokens := provider_call_reservation_tokens(messages, tools, config)
	mut store := app.store
	// #637 dollar ceiling: price the reservation from the pinned schedule
	// before dispatch. Unpriced models fail closed unless the operator
	// explicitly allowed them; their spend then stays unknown.
	cost_bound := provider_call_cost_bound_usd(reservation_tokens, config)
	if policy.cost_ceiling_configured() && cost_bound == none
		&& !policy.allow_unpriced_cost {
		return error('agent cost budget cannot be enforced: no trustworthy pricing for ${config.provider}/${config.model} in the pinned cost schedule; choose a priced model or set VEASEL_AGENT_COST_BUDGET_ALLOW_UNPRICED=1 to run without a dollar ceiling for it')
	}
	reservation := store.reserve_agent_provider_call_with_cost(session_id, reservation_tokens,
		cost_bound, policy)!
	app.acquire_provider_slot(mut turn_ctx, pool) or {
		store.release_agent_provider_call(reservation)
		return err
	}
	mut slots := app.provider_slots
	mut subagent_slots := app.subagent_provider_slots
	workers := app.begin_provider_worker() or {
		slots.post()
		if pool == .subagent {
			subagent_slots.post()
		}
		store.release_agent_provider_call(reservation)
		return error('app_shutting_down')
	}
	result_chan := chan ProviderTurnResult{cap: 1}
	// As above, pass Context by value so this goroutine owns its interface
	// header while the caller waits on the operation.
	spawn fn (slots &sync.Semaphore, subagent_slots &sync.Semaphore, pool ProviderPool,
		workers &sync.WaitGroup, turn_ctx vcontext.Context, messages []ChatMessage,
		tools []AgentToolDefinition, on_text_delta ProviderTextDeltaFn, config ModelConfig,
		result_chan chan ProviderTurnResult) {
		defer {
			mut provider_slots := slots
			provider_slots.post()
			if pool == .subagent {
				mut child_slots := subagent_slots
				child_slots.post()
			}
			mut provider_workers := workers
			provider_workers.done()
		}
		mut worker_ctx := turn_ctx
		result := complete_with_turn_context_retry(mut worker_ctx, messages, tools, on_text_delta, config)
		result_chan <- result
	}(slots, subagent_slots, pool, workers, turn_ctx, messages.clone(), tools.clone(),
		activity_delta_fn, config, result_chan)
	output := wait_for_provider_turn(mut turn_ctx, result_chan) or {
		store.abandon_agent_provider_call(reservation)
		if err.msg() == 'cancelled' && app.is_turn_operation_idle_expired(effective_op_id) {
			return error('idle_timeout')
		}
		return err
	}
	store.settle_agent_provider_call(reservation, output.provider, output.usage,
		output.provider_attempts)!
	return output
}

fn (app &App) try_provider_slot(pool ProviderPool) bool {
	mut subagent_slots := app.subagent_provider_slots
	if pool == .subagent && !subagent_slots.try_wait() {
		return false
	}
	mut provider_slots := app.provider_slots
	if !provider_slots.try_wait() {
		if pool == .subagent {
			subagent_slots.post()
		}
		return false
	}
	return true
}

// Child workers wait for a bounded provider slot rather than failing just
// because other children are busy. Their separate semaphore caps active child
// calls below the global limit, preserving capacity for parent turns.
fn (app &App) acquire_provider_slot(mut turn_ctx vcontext.Context, pool ProviderPool) ! {
	if pool == .regular {
		if !app.try_provider_slot(pool) {
			return error('provider_busy')
		}
		return
	}
	for {
		if context_error := turn_context_error(mut turn_ctx) {
			return error(context_error)
		}
		if app.try_provider_slot(.subagent) {
			return
		}
		time.sleep(10 * time.millisecond)
	}
}

fn (app &App) try_plugin_mcp_slot() bool {
	mut slots := app.plugin_mcp_slots
	return slots.try_wait()
}

fn (mut app App) close() {
	mut bridge := live_runtime_settings_bridge()
	bridge.unbind(app.runtime_settings)
	stop_background_scheduler(mut app)
	if app.notifications != unsafe { nil } {
		mut dispatcher := app.notifications
		dispatcher.stop()
		app.notifications = unsafe { nil }
	}
	app.close_shell_operations()
	app.cancel_all_turn_operations()
	app.cancel_all_teamwork_runs()
	app.wait_for_turn_operations()
	app.wait_for_shell_operations()
	mut lsp := app.lsp_manager
	lsp.close()
	mut exthost := app.extension_host
	exthost.close()
	mut registry := app.operation_registry
	mut workers := registry.provider_workers
	workers.wait()
	for index in 0 .. app.session_turn_locks.len {
		mut lock_ref := app.session_turn_locks[index]
		lock_ref.destroy()
	}
	mut operation_lock := registry.mutex
	operation_lock.destroy()
	mut teamwork_lock := app.teamwork_mutex
	teamwork_lock.destroy()
	mut sched_lock := app.scheduler_mu
	sched_lock.destroy()
	mut slots := app.provider_slots
	slots.destroy()
	mut subagent_slots := app.subagent_provider_slots
	subagent_slots.destroy()
	mut mcp_slots := app.plugin_mcp_slots
	mcp_slots.destroy()
	mut shell_slots := app.shell_command_slots
	shell_slots.destroy()
}

fn (mut app App) close_sidecars_on_signal() {
	stop_background_scheduler(mut app)
	if app.notifications != unsafe { nil } {
		mut dispatcher := app.notifications
		dispatcher.stop()
		app.notifications = unsafe { nil }
	}
	app.close_shell_operations()
	mut lsp := app.lsp_manager
	lsp.close()
	mut exthost := app.extension_host
	exthost.close()
}

@['/v1/sessions/:id/workspace/edits'; get]
pub fn (app &App) list_workspace_edits(mut ctx Context, id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	return ctx.json(app.store.workspace_edits(id) or {
		return json_server_error(mut ctx, 'Unable to list workspace edit proposals')
	})
}

@['/v1/sessions/:id/workspace/edits'; post]
pub fn (app &App) propose_workspace_edit(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_workspace_edit_request_bytes {
		return json_request_error(mut ctx, 'Workspace edit proposal exceeds the request size limit')
	}
	input := json2.decode[WorkspaceEditInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a path and complete UTF-8 file content')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	draft := prepare_workspace_edit(session.directory, input.path, input.content) or {
		return json_request_error(mut ctx, 'Workspace edit proposal is invalid: ${err.msg()}')
	}
	mut conflict_store := app.store
	conflict_store.check_symbol_intent_conflicts_in_root(session.directory, draft.path,
		draft.content, id, ctx.worker_id) or {
		return json_conflict_error(mut ctx, err.msg())
	}
	proposal := app.store.create_workspace_edit(id, draft) or {
		if err.msg() == 'pending workspace edit limit reached' {
			ctx.res.set_status(.too_many_requests)
			return ctx.json(APIError{
				error: 'Too many pending workspace edits; review or reject an existing proposal'
			})
		}
		return json_server_error(mut ctx, 'Unable to save workspace edit proposal')
	}
	ctx.res.set_status(.created)
	return ctx.json(proposal)
}

@['/v1/sessions/:id/workspace/edits/:edit_id/approve'; post]
pub fn (app &App) approve_workspace_edit(mut ctx Context, id string, edit_id string) veb.Result {
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut turn_lock := app.session_turn_lock(id)
	turn_lock.wait()
	defer {
		turn_lock.post()
	}
	mut store := app.store
	if pending_edit := store.peek_pending_workspace_edit(id, edit_id) {
		store.check_symbol_intent_conflicts_in_root(session.directory, pending_edit.path,
			pending_edit.content, id, ctx.worker_id) or {
			return json_conflict_error(mut ctx, err.msg())
		}
	}
	mut begin_error := ''
	edit := store.begin_workspace_edit(id, edit_id) or {
		begin_error = err.msg()
		StoredWorkspaceEdit{}
	}
	if begin_error.len > 0 {
		if begin_error == 'workspace edit is not awaiting approval'
			|| begin_error == 'workspace edit diff has not been reviewed' {
			message := if begin_error == 'workspace edit diff has not been reviewed' {
				'Workspace edit diff has not been reviewed'
			} else {
				'Workspace edit is missing or no longer awaiting approval'
			}
			return json_conflict_error(mut ctx, message)
		}
		eprintln('veasel: failed to begin workspace edit approval: ${begin_error}')
		ctx.res.set_status(.internal_server_error)
		return ctx.json(APIError{
			error: 'Unable to record workspace edit approval'
		})
	}
	apply_workspace_edit(session.directory, edit) or {
		message := err.msg()
		status := if message.contains('changed after review') || message.contains('invalid segment')
			|| message.contains('symbolic link') || message.contains('escapes') {
			'conflict'
		} else {
			'interrupted'
		}
		store.finish_workspace_edit(id, edit_id, status) or {
			eprintln('veasel: failed to persist workspace edit outcome: ${err.msg()}')
		}
		ctx.res.set_status(if status == 'conflict' { .conflict } else { .internal_server_error })
		return ctx.json(APIError{
			error: if status == 'conflict' {
				'Workspace file changed or became unsafe after review; create a new proposal'
			} else {
				'Workspace edit outcome is uncertain; inspect the target and any .veasel-edit-*.tmp or .veasel-edit-*.bak recovery files before proposing another edit'
			}
		})
	}
	store.finish_workspace_edit(id, edit_id, 'applied') or {
		eprintln('veasel: workspace edit was written but its outcome is not persisted: ${err.msg()}')
		ctx.res.set_status(.internal_server_error)
		return ctx.json(APIError{
			error: 'Workspace edit was written, but its final status could not be recorded; inspect the file'
		})
	}
	return ctx.json(WorkspaceEditActionResponse{
		id:     edit_id
		status: 'applied'
	})
}

@['/v1/sessions/:id/workspace/edits/:edit_id'; get]
pub fn (app &App) get_workspace_edit(mut ctx Context, id string, edit_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut store := app.store
	mut review_error := ''
	proposal := store.review_workspace_edit(id, edit_id) or {
		review_error = err.msg()
		WorkspaceEditProposal{}
	}
	if review_error.len > 0 {
		if review_error == 'workspace edit proposal not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'workspace edit proposal not found'
			})
		}
		eprintln('veasel: failed to record workspace edit review: ${review_error}')
		ctx.res.set_status(.internal_server_error)
		return ctx.json(APIError{
			error: 'Unable to record workspace edit review'
		})
	}
	return ctx.json(proposal)
}

@['/v1/sessions/:id/workspace/edits/:edit_id/reject'; post]
pub fn (app &App) reject_workspace_edit(mut ctx Context, id string, edit_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut store := app.store
	store.reject_workspace_edit(id, edit_id) or {
		if err.msg() == 'workspace edit is not awaiting review' {
			ctx.res.set_status(.conflict)
			return ctx.json(APIError{
				error: 'Workspace edit is missing or no longer awaiting approval'
			})
		}
		eprintln('veasel: failed to reject workspace edit: ${err.msg()}')
		ctx.res.set_status(.internal_server_error)
		return ctx.json(APIError{
			error: 'Unable to record workspace edit rejection'
		})
	}
	return ctx.json(WorkspaceEditActionResponse{
		id:     edit_id
		status: 'rejected'
	})
}

@['/v1/sessions/:id/workspace/files'; get]
pub fn (app &App) list_workspace_files(mut ctx Context, id string) veb.Result {
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	files := workspace_files(session.directory, max_workspace_list_results) or {
		return json_server_error(mut ctx, 'Unable to list workspace files')
	}
	return ctx.json(files)
}

@['/v1/sessions/:id/workspace/file'; post]
pub fn (app &App) read_workspace_file(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Workspace file request exceeds the size limit')
	}
	input := json2.decode[WorkspaceFileInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with a path field')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	content := workspace_file(session.directory, input.path) or {
		return json_request_error(mut ctx, 'Workspace path is invalid or unavailable')
	}
	return ctx.json(content)
}

@['/v1/sessions/:id/workspace/search'; post]
pub fn (app &App) search_workspace(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Workspace search request exceeds the size limit')
	}
	input := json2.decode[WorkspaceSearchInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with a query field')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	result := workspace_search_with_options(session.directory, input.query, WorkspaceSearchOptions{
		case_sensitive: input.case_sensitive or { true }
		whole_word:     input.whole_word
		regex:          input.regex
	}) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(result)
}

@['/v1/sessions/:id/workspace/git/changes'; get]
pub fn (app &App) list_session_git_changes(mut ctx Context, id string) veb.Result {
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	git_dir := app.resolve_session_git_directory(session, ctx.query['directory'] or { '' }) or {
		if err.msg().starts_with('access denied:') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	changes := workspace_git_changes(git_dir) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(changes)
}

@['/v1/sessions/:id/workspace/git/diff'; get]
pub fn (app &App) read_session_git_diff(mut ctx Context, id string) veb.Result {
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	git_dir := app.resolve_session_git_directory(session, ctx.query['directory'] or { '' }) or {
		if err.msg().starts_with('access denied:') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	diff := workspace_git_diff_with_scope(git_dir, ctx.query['path'] or { '' },
		(ctx.query['staged'] or { '' }) == 'true', ctx.query['scope'] or { 'working' }) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(diff)
}

@['/v1/sessions/:id/workspace/fs/create'; post]
pub fn (app &App) create_session_workspace_fs(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 1_048_576 {
		return json_request_error(mut ctx, 'Workspace file request exceeds the size limit')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	input := json2.decode[WorkspaceFsCreateInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with path and kind')
	}
	res := workspace_fs_create(session.directory, input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/sessions/:id/workspace/fs/rename'; post]
pub fn (app &App) rename_session_workspace_fs(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_000 {
		return json_request_error(mut ctx, 'Workspace rename request exceeds the size limit')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	input := json2.decode[WorkspaceFsRenameInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with from and to')
	}
	res := workspace_fs_rename(session.directory, input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/sessions/:id/workspace/fs/delete'; post]
pub fn (app &App) delete_session_workspace_fs(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_000 {
		return json_request_error(mut ctx, 'Workspace delete request exceeds the size limit')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	input := json2.decode[WorkspaceFsDeleteInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with path')
	}
	res := workspace_fs_delete(session.directory, input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/sessions/:id/workspace/fs/raw'; get]
pub fn (app &App) read_session_workspace_fs_raw(mut ctx Context, id string) veb.Result {
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	raw_path := ctx.query['path'] or { '' }
	res := workspace_fs_raw_image(session.directory, raw_path) or {
		msg := err.msg()
		if msg == 'workspace file not found' || msg == 'workspace file does not exist' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: msg
			})
		}
		if msg.contains('refused') || msg.contains('symbolic') || msg.contains('must not leave') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: msg
			})
		}
		return json_request_error(mut ctx, msg)
	}
	ctx.res.header.add_custom('X-Content-Type-Options', 'nosniff') or {}
	return ctx.send_response_to_client(res.content_type, res.bytes.bytestr())
}

@['/v1/sessions/:id/workspace/git/compare'; get]
pub fn (app &App) compare_session_git_refs(mut ctx Context, id string) veb.Result {
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	git_dir := app.resolve_session_git_directory(session, ctx.query['directory'] or { '' }) or {
		if err.msg().starts_with('access denied:') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	base := ctx.query['base'] or { '' }
	head := ctx.query['head'] or { 'HEAD' }
	mode := ctx.query['mode'] or { 'three' }
	res := workspace_git_compare(git_dir, base, head, mode) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/sessions/:id/workspace/git/graph'; get]
pub fn (app &App) read_session_git_graph(mut ctx Context, id string) veb.Result {
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	git_dir := app.resolve_session_git_directory(session, ctx.query['directory'] or { '' }) or {
		if err.msg().starts_with('access denied:') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	raw_limit := (ctx.query['limit'] or { '100' }).int()
	res := workspace_git_graph(git_dir, raw_limit) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/sessions/:id/workspace/git/push'; post]
pub fn (app &App) push_session_git_branch(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_000 {
		return json_request_error(mut ctx, 'Git push request exceeds the size limit')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	input := if ctx.req.data.trim_space().len == 0 {
		WorkspaceGitPushInput{}
	} else {
		json2.decode[WorkspaceGitPushInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected a JSON object for git push')
		}
	}
	requested_dir := if input.directory.trim_space().len > 0 {
		input.directory
	} else {
		ctx.query['directory'] or { '' }
	}
	git_dir := app.resolve_session_git_directory(session, requested_dir) or {
		if err.msg().starts_with('access denied:') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	res := workspace_git_push(git_dir, input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/sessions/:id/workspace/git/pr'; post]
pub fn (app &App) create_session_git_pr(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 65_536 {
		return json_request_error(mut ctx, 'Pull request payload exceeds the size limit')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	input := json2.decode[WorkspaceGitPrInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with title and optional body/base/draft')
	}
	requested_dir := if input.directory.trim_space().len > 0 {
		input.directory
	} else {
		ctx.query['directory'] or { '' }
	}
	git_dir := app.resolve_session_git_directory(session, requested_dir) or {
		if err.msg().starts_with('access denied:') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	res := workspace_git_create_pr(git_dir, input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/sessions/:id/workspace/git/worktrees'; get]
pub fn (app &App) list_session_git_worktrees(mut ctx Context, id string) veb.Result {
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	git_dir := app.resolve_session_git_directory(session, ctx.query['directory'] or { '' }) or {
		if err.msg().starts_with('access denied:') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	catalog := list_workspace_git_worktrees(git_dir) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(catalog)
}

@['/v1/sessions/:id/workspace/git/worktrees'; post]
pub fn (app &App) add_session_git_worktree(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_000 {
		return json_request_error(mut ctx, 'Worktree request exceeds the size limit')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	input := json2.decode[WorkspaceGitWorktreeAddInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected path and branch or new_branch, or prune')
	}
	requested_dir := if input.directory.trim_space().len > 0 {
		input.directory
	} else {
		ctx.query['directory'] or { '' }
	}
	git_dir := app.resolve_session_git_directory(session, requested_dir) or {
		if err.msg().starts_with('access denied:') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	if input.prune {
		if input.path.trim_space().len > 0 || input.branch.trim_space().len > 0
			|| input.new_branch.trim_space().len > 0 {
			return json_request_error(mut ctx, 'prune cannot be combined with path, branch, or new_branch')
		}
		catalog := prune_workspace_git_worktrees(git_dir) or {
			return json_request_error(mut ctx, err.msg())
		}
		return ctx.json(catalog)
	}
	worktree := add_workspace_git_worktree(git_dir, input) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut store := app.store
	_ = apply_project_config_on_worktree_create(mut store, git_dir, worktree.path) or {
		ProjectWorktreeApplyResult{}
	}
	return ctx.json(worktree)
}

@['/v1/sessions/:id/workspace/git/worktrees'; delete]
pub fn (app &App) remove_session_git_worktree(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_000 {
		return json_request_error(mut ctx, 'Worktree request exceeds the size limit')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	input := json2.decode[WorkspaceGitWorktreeRemoveInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected path field')
	}
	requested_dir := if input.directory.trim_space().len > 0 {
		input.directory
	} else {
		ctx.query['directory'] or { '' }
	}
	git_dir := app.resolve_session_git_directory(session, requested_dir) or {
		if err.msg().starts_with('access denied:') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	mut store := app.store
	_ = execute_project_config_hooks(mut store, git_dir, input.path, 'settle') or {
		ProjectHookExecutionResult{}
	}
	sessions := store.list_sessions() or { []Session{} }
	active_cwds := sessions.map(it.directory)
	remove_workspace_git_worktree_with_active_cwds(git_dir, input, active_cwds) or {
		if err.msg() == 'linked worktree not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(WorkspaceGitWorktreeRemoval{
		removed: input.path
		force:   input.force
	})
}

@['/v1/worktrees/admin'; get]
pub fn (app &App) list_admin_worktrees(mut ctx Context) veb.Result {
	dir_override := (ctx.query['directory'] or { ctx.query['path'] or { '' } }).trim_space()
	project_id := (ctx.query['project_id'] or { '' }).trim_space()
	if dir_override.len > 0 {
		entries := list_worktrees_admin(dir_override) or {
			return json_request_error(mut ctx, err.msg())
		}
		return ctx.json(WorkspaceWorktreesAdminResponse{
			ok:        true
			worktrees: entries
		})
	}
	mut store := app.store
	if project_id.len > 0 {
		rows := store.db.exec_param('SELECT target FROM projects WHERE id = ?', project_id) or {
			return json_request_error(mut ctx, err.msg())
		}
		if rows.len == 0 || rows[0].vals.len == 0 {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'project not found'
			})
		}
		entries := list_worktrees_admin(rows[0].vals[0]) or {
			return json_request_error(mut ctx, err.msg())
		}
		return ctx.json(WorkspaceWorktreesAdminResponse{
			ok:        true
			worktrees: entries
		})
	}
	sessions := store.list_sessions() or { []Session{} }
	mut seen_roots := map[string]bool{}
	mut seen_paths := map[string]bool{}
	mut entries := []WorkspaceWorktreeAdminEntry{}
	for session in sessions {
		if session.directory.len == 0 || !os.is_dir(session.directory) {
			continue
		}
		root := workspace_git_main_checkout(session.directory) or { continue }
		if root in seen_roots {
			continue
		}
		seen_roots[root] = true
		for item in (list_worktrees_admin(root) or { []WorkspaceWorktreeAdminEntry{} }) {
			if item.path in seen_paths {
				continue
			}
			seen_paths[item.path] = true
			entries << item
		}
	}
	return ctx.json(WorkspaceWorktreesAdminResponse{
		ok:        true
		worktrees: entries
	})
}

@['/v1/sessions/:id/workspace/git/worktrees'; patch]
pub fn (app &App) patch_session_git_worktree(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_000 {
		return json_request_error(mut ctx, 'Worktree request exceeds the size limit')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	input := json2.decode[WorkspaceGitWorktreeLockInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected path and locked fields')
	}
	requested_dir := if input.directory.trim_space().len > 0 {
		input.directory
	} else {
		ctx.query['directory'] or { '' }
	}
	git_dir := app.resolve_session_git_directory(session, requested_dir) or {
		if err.msg().starts_with('access denied:') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	worktree := set_workspace_git_worktree_locked(git_dir, input) or {
		if err.msg() == 'worktree not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(worktree)
}

struct WorkspaceGitReviewInput {
pub:
	scope     string @[omitempty]
	base_ref  string @[json: 'base_ref'; omitempty]
	commit    string @[omitempty]
	directory string @[omitempty]
}

@['/v1/sessions/:id/workspace/git/review'; post]
pub fn (app &App) review_session_git(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_000 {
		return json_request_error(mut ctx, 'Git review request exceeds the size limit')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	ok, err_res := app.authorize_session_access(mut ctx, session, false)
	if !ok {
		return err_res
	}
	input := if ctx.req.data.trim_space().len == 0 {
		WorkspaceGitReviewInput{}
	} else {
		json2.decode[WorkspaceGitReviewInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected a JSON object with optional scope and base_ref')
		}
	}
	requested_dir := if input.directory.trim_space().len > 0 {
		input.directory
	} else {
		ctx.query['directory'] or { '' }
	}
	git_dir := app.resolve_session_git_directory(session, requested_dir) or {
		if err.msg().starts_with('access denied:') {
			ctx.res.set_status(.forbidden)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	raw_scope := input.scope.trim_space().to_lower()
	mut mode := 'uncommitted'
	mut target := ''
	match raw_scope {
		'', 'uncommitted' {
			mode = 'uncommitted'
		}
		'unstaged' {
			mode = 'unstaged'
		}
		'staged' {
			mode = 'staged'
		}
		'branch', 'base' {
			mode = 'base'
			if input.base_ref.trim_space().len == 0 {
				return json_request_error(mut ctx, 'base_ref is required for branch/base review scope')
			}
			target = validate_review_git_ref(input.base_ref) or {
				return json_request_error(mut ctx, err.msg())
			}
		}
		'commit' {
			mode = 'commit'
			raw_commit := if input.commit.trim_space().len > 0 {
				input.commit
			} else {
				input.base_ref
			}
			if raw_commit.trim_space().len == 0 {
				return json_request_error(mut ctx, 'commit is required for commit review scope')
			}
			target = validate_review_git_ref(raw_commit) or {
				return json_request_error(mut ctx, err.msg())
			}
		}
		else {
			return json_request_error(mut ctx, 'invalid review scope "${input.scope}"; expected uncommitted, unstaged, staged, branch, base, or commit')
		}
	}
	bundle := collect_review_diff(ReviewCliOptions{
		mode:      mode
		target:    target
		workspace: git_dir
	}) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(analyze_review_diff(bundle))
}

@['/v1/sessions/:id/workspace/map'; get]
pub fn (app &App) get_workspace_repository_map(mut ctx Context, id string) veb.Result {
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	hint := ctx.query['hint'] or { '' }
	if hint.len > max_workspace_query_bytes {
		return json_request_error(mut ctx, 'Repository map hint exceeds the size limit')
	}
	budget := repository_map_default_budget_bytes
	mut map_cache := app.repository_map_symbol_cache
	result := build_repository_map_with_cache(session.directory, hint, budget, mut map_cache) or {
		return json_server_error(mut ctx, 'Unable to build the workspace repository map')
	}
	return ctx.json(WorkspaceRepositoryMapResponse{
		text:                  result.text
		bytes:                 result.measurement.bytes
		estimated_token_bound: result.measurement.estimated_token_bound
		budget_bytes:          result.measurement.budget_bytes
		file_count:            result.measurement.file_count
		symbol_count:          result.measurement.symbol_count
		files_scanned:         result.measurement.files_scanned
		truncated:             result.measurement.truncated
		untrusted:             true
		ranked_paths:          result.ranked_paths
	})
}

fn (app &App) resolve_lsp_workspace_root(session_id string, directory string) !(string, bool) {
	sid := session_id.trim_space()
	if sid.len > 0 {
		session := app.store.get_session(sid) or { return error('session not found') }
		return session.directory, false
	}
	dir := directory.trim_space()
	if dir.len == 0 {
		return '', false
	}
	if !os.is_dir(dir) {
		return error('workspace directory does not exist')
	}
	real_dir := os.real_path(dir)
	mut store := app.store
	sessions := store.list_sessions_filtered(session_kind_workspace) or {
		return error('unable to verify registered session workspaces')
	}
	for session in sessions {
		if session.directory.len > 0 && os.real_path(session.directory) == real_dir {
			return real_dir, false
		}
	}
	return error('directory is not a registered session workspace; pass a valid session_id')
}

@['/v1/lsp/status'; get]
pub fn (app &App) get_lsp_status(mut ctx Context) veb.Result {
	session_id := ctx.query['session_id'] or { '' }
	directory := ctx.query['directory'] or { '' }
	root, _ := app.resolve_lsp_workspace_root(session_id, directory) or {
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	mut lsp := app.lsp_manager
	return ctx.json(lsp.status(root))
}

@['/v1/lsp/diagnostics'; get]
pub fn (app &App) get_lsp_diagnostics(mut ctx Context) veb.Result {
	session_id := ctx.query['session_id'] or { '' }
	directory := ctx.query['directory'] or { '' }
	path := ctx.query['path'] or { '' }
	root, _ := app.resolve_lsp_workspace_root(session_id, directory) or {
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	if root.len == 0 {
		return json_request_error(mut ctx, 'session_id or directory is required')
	}
	mut lsp := app.lsp_manager
	result := lsp.diagnostics(root, path) or { return json_request_error(mut ctx, err.msg()) }
	mut exthost := app.extension_host
	ext_diags := exthost.diagnostics_for_workspace(root, path)
	if ext_diags.len == 0 {
		return ctx.json(result)
	}
	mut combined := result.diagnostics.clone()
	combined << ext_diags
	return ctx.json(LSPDiagnosticsResponse{
		workspace_root: result.workspace_root
		path:           result.path
		language_id:    result.language_id
		server_name:    if result.server_name.len > 0 {
			result.server_name
		} else {
			'extension-host'
		}
		available:      true
		note:           result.note
		diagnostics:    combined
	})
}

@['/v1/lsp/hover'; post]
pub fn (app &App) post_lsp_hover(mut ctx Context) veb.Result {
	input := json2.decode[LSPPositionInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Request body must be valid JSON')
	}
	root, _ := app.resolve_lsp_workspace_root(input.session_id, input.directory) or {
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	if root.len == 0 {
		return json_request_error(mut ctx, 'session_id or directory is required')
	}
	if input.path.trim_space().len == 0 {
		return json_request_error(mut ctx, 'path is required')
	}
	mut lsp := app.lsp_manager
	result := lsp.hover(root, input.path, input.line, input.character) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(result)
}

@['/v1/lsp/definition'; post]
pub fn (app &App) post_lsp_definition(mut ctx Context) veb.Result {
	input := json2.decode[LSPPositionInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Request body must be valid JSON')
	}
	root, _ := app.resolve_lsp_workspace_root(input.session_id, input.directory) or {
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	if root.len == 0 {
		return json_request_error(mut ctx, 'session_id or directory is required')
	}
	if input.path.trim_space().len == 0 {
		return json_request_error(mut ctx, 'path is required')
	}
	mut lsp := app.lsp_manager
	result := lsp.definition(root, input.path, input.line, input.character) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(result)
}

@['/v1/workspace/structural-search'; post]
pub fn (app &App) post_workspace_structural_search(mut ctx Context) veb.Result {
	if ctx.req.data.len > 16_384 {
		return json_request_error(mut ctx, 'Structural search request exceeds the size limit')
	}
	input := json2.decode[StructuralSearchInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Request body must be valid JSON')
	}
	root, _ := app.resolve_lsp_workspace_root(input.session_id, input.directory) or {
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	if root.len == 0 {
		return json_request_error(mut ctx, 'session_id or directory is required')
	}
	result := workspace_structural_search(root, StructuralSearchOptions{
		pattern:     input.pattern
		lang:        input.lang
		path:        input.path
		max_results: input.max_results
	}) or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json(result)
}

@['/v1/plugins'; get]
pub fn (app &App) list_plugins(mut ctx Context) veb.Result {
	project_directory := project_directory_for_skills(ctx.query['directory'] or { '' })
	catalog := app.plugin_catalog_for_directory(project_directory) or {
		return json_server_error(mut ctx, 'Unable to read the plugin directory')
	}
	return ctx.json(catalog)
}

@['/v1/plugins/agents'; get]
pub fn (app &App) list_plugin_agents(mut ctx Context) veb.Result {
	directory := ctx.query['directory'] or { '' }
	catalog := app.list_scoped_plugin_agents(directory) or {
		return json_server_error(mut ctx, 'Unable to list plugin agents')
	}
	return ctx.json(catalog)
}

@['/v1/plugins/components'; get]
pub fn (app &App) list_plugin_components(mut ctx Context) veb.Result {
	mut state := app.plugin_components
	return ctx.json(state.view())
}

@['/v1/plugins/components'; patch]
pub fn (app &App) patch_plugin_component(mut ctx Context) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Plugin component update exceeds the size limit')
	}
	input := decode_plugin_component_toggle_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut state := app.plugin_components
	view := state.set_enabled(input) or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json(view)
}

@['/v1/mcp-credentials'; get]
pub fn (app &App) list_mcp_credentials(mut ctx Context) veb.Result {
	return ctx.json(app.mcp_credential_catalog())
}

@['/v1/mcp-credentials'; post]
pub fn (app &App) upsert_mcp_credential(mut ctx Context) veb.Result {
	if ctx.req.data.len > 64_000 {
		return json_request_error(mut ctx, 'MCP credential exceeds the size limit')
	}
	input := decode_mcp_credential_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut state := app.mcp_credentials
	view := state.upsert(input) or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json(app.with_mcp_oauth_refresh_flag(view))
}

@['/v1/mcp-credentials/:name'; delete]
pub fn (app &App) remove_mcp_credential(mut ctx Context, name string) veb.Result {
	app.remove_mcp_credential_and_oauth(name) or {
		if err.msg() == 'MCP credential not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(MCPCredentialRemoval{
		removed: name
	})
}

@['/v1/mcp-oauth/authorize'; post]
pub fn (app &App) start_mcp_oauth(mut ctx Context) veb.Result {
	if ctx.req.data.len > 16_000 {
		return json_request_error(mut ctx, 'OAuth authorize request exceeds the size limit')
	}
	input := decode_mcp_oauth_authorize_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	view := app.start_mcp_oauth_authorize(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(view)
}

@['/v1/mcp-oauth/complete'; post]
pub fn (app &App) complete_mcp_oauth(mut ctx Context) veb.Result {
	if ctx.req.data.len > 16_000 {
		return json_request_error(mut ctx, 'OAuth complete request exceeds the size limit')
	}
	input := decode_mcp_oauth_complete_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	view := app.complete_mcp_oauth_authorize(input) or {
		if err.msg() == 'OAuth pending session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(view)
}

@['/v1/mcp-oauth/refresh'; post]
pub fn (app &App) refresh_mcp_oauth(mut ctx Context) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'OAuth refresh request exceeds the size limit')
	}
	input := decode_mcp_oauth_refresh_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	view := app.refresh_mcp_oauth_authorize(input) or {
		if err.msg().contains('not found') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(view)
}

@['/v1/mcp-oauth/refresh'; delete]
pub fn (app &App) clear_mcp_oauth_refresh_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'OAuth refresh clear request exceeds the size limit')
	}
	input := decode_mcp_oauth_refresh_clear_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	result := app.clear_mcp_oauth_refresh(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(result)
}

@['/v1/mcp-servers'; get]
pub fn (app &App) list_configured_mcp_servers(mut ctx Context) veb.Result {
	workspace := ctx.query['directory'] or { '' }
	return ctx.json(app.list_configured_mcp_catalog(workspace))
}

@['/v1/mcp-servers'; post]
pub fn (app &App) upsert_configured_mcp_server(mut ctx Context) veb.Result {
	if ctx.req.data.len > 64_000 {
		return json_request_error(mut ctx, 'Configured MCP server exceeds the size limit')
	}
	input := decode_configured_mcp_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	scope := normalize_configured_mcp_scope(input.scope) or {
		return json_request_error(mut ctx, err.msg())
	}
	directory := if scope == configured_mcp_scope_project {
		input.directory
	} else {
		''
	}
	mut state := app.configured_mcp_state_for_scope(scope, directory) or {
		return json_request_error(mut ctx, err.msg())
	}
	view := state.upsert_scoped(input, scope) or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json(view)
}

@['/v1/mcp-servers/:name'; patch]
pub fn (app &App) patch_configured_mcp_server(mut ctx Context, name string) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Configured MCP update exceeds the size limit')
	}
	input := decode_configured_mcp_enable_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	scope := normalize_configured_mcp_scope(ctx.query['scope'] or { configured_mcp_scope_user }) or {
		return json_request_error(mut ctx, err.msg())
	}
	directory := ctx.query['directory'] or { '' }
	mut state := app.configured_mcp_state_for_scope(scope, directory) or {
		return json_request_error(mut ctx, err.msg())
	}
	view := state.set_enabled_scoped(name, input.enabled, scope) or {
		if err.msg() == 'configured MCP server not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(view)
}

@['/v1/mcp-servers/:name'; delete]
pub fn (app &App) remove_configured_mcp_server(mut ctx Context, name string) veb.Result {
	scope := normalize_configured_mcp_scope(ctx.query['scope'] or { configured_mcp_scope_user }) or {
		return json_request_error(mut ctx, err.msg())
	}
	directory := ctx.query['directory'] or { '' }
	mut state := app.configured_mcp_state_for_scope(scope, directory) or {
		return json_request_error(mut ctx, err.msg())
	}
	state.remove(name) or {
		if err.msg() == 'configured MCP server not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(ConfiguredMCPRemoval{
		removed: name
	})
}

@['/v1/mcp/registry/validate'; get]
pub fn (app &App) validate_mcp_registry(mut ctx Context) veb.Result {
	result := validate_mcp_registry_query_params(ctx.query) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(result)
}

@['/v1/mcp/registry/parse'; post]
pub fn (app &App) parse_mcp_registry(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_mcp_registry_document_bytes {
		return json_request_error(mut ctx, 'MCP registry document exceeds the size limit')
	}
	query_expected := ctx.query['expected_sha256'] or { '' }
	raw_doc, expected_sha256 := decode_mcp_registry_parse_request(ctx.req.data, query_expected) or {
		return json_request_error(mut ctx, err.msg())
	}
	result := parse_and_verify_mcp_registry_server_json(raw_doc, expected_sha256) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(result)
}

@['/v1/sandbox/providers'; get]
pub fn (app &App) list_sandbox_providers(mut ctx Context) veb.Result {
	return ctx.json(probe_sandbox_providers())
}

@['/v1/plugins/links'; get]
pub fn (app &App) list_plugin_links_route(mut ctx Context) veb.Result {
	catalog := list_plugin_links(app.plugin_directory, app.store.plugin_links_path()) or {
		return json_server_error(mut ctx, 'Unable to read plugin links')
	}
	return ctx.json(catalog)
}

@['/v1/plugins/links'; post]
pub fn (app &App) add_plugin_link_route(mut ctx Context) veb.Result {
	input := decode_plugin_link_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	raw_scope := PluginLinkScope{
		scope:                  input.scope
		group_ids:              input.group_ids
		project_ids:            input.project_ids
		require_social_enabled: input.require_social_enabled
	}
	link := add_plugin_link_with_scope(app.plugin_directory, app.store.plugin_links_path(),
		input.path, input.replace, raw_scope, app.store) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(link)
}

@['/v1/plugins/links/:name/scope'; patch]
pub fn (app &App) update_plugin_link_scope_route(mut ctx Context, name string) veb.Result {
	if ctx.req.data.len > 16_384 {
		return json_request_error(mut ctx, 'Plugin link scope update exceeds the size limit')
	}
	raw_scope := decode_plugin_link_scope_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	link := update_plugin_link_scope(app.plugin_directory, app.store.plugin_links_path(),
		name, raw_scope, app.store) or {
		if err.msg() == 'plugin link not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(link)
}

@['/v1/plugins/links/:name'; delete]
pub fn (app &App) remove_plugin_link_route(mut ctx Context, name string) veb.Result {
	remove_plugin_link(app.plugin_directory, app.store.plugin_links_path(), name) or {
		if err.msg() == 'plugin link not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(PluginLinkRemoval{
		removed: name
	})
}

@['/v1/plugins/library'; get]
pub fn (app &App) list_plugin_library(mut ctx Context) veb.Result {
	resolved := resolve_library_catalog() or { return json_server_error(mut ctx, err.msg()) }
	view := library_catalog_view_from_catalog(app.plugin_directory, app.store.plugin_links_path(),
		resolved.catalog) or { return json_server_error(mut ctx, err.msg()) }
	return ctx.json(view)
}

@['/v1/plugins/library/:id/install'; post]
pub fn (app &App) install_plugin_library_entry(mut ctx Context, id string) veb.Result {
	resolved := resolve_library_catalog() or { return json_server_error(mut ctx, err.msg()) }
	input := decode_library_install_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	entry := resolved.catalog.entry(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'library entry not found'
		})
	}
	link := install_library_entry(app.plugin_directory, app.store.plugin_links_path(),
		resolved.catalog_directory, entry, LibraryInstallOptions{
			allow_community:  input.allow_community
			accept_dangerous: input.accept_dangerous
			update:           input.update
			cache_directory:  os.join_path(os.dir(os.real_path(app.plugin_directory)),
				'library-cache')
		}) or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json(link)
}

@['/v1/plugins/library/:id'; delete]
pub fn (app &App) remove_plugin_library_entry(mut ctx Context, id string) veb.Result {
	remove_plugin_link(app.plugin_directory, app.store.plugin_links_path(), id) or {
		if err.msg() == 'plugin link not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(PluginLinkRemoval{
		removed: id
	})
}

@['/v1/skills'; get]
pub fn (app &App) list_discovered_skills(mut ctx Context) veb.Result {
	project_directory := project_directory_for_skills(ctx.query['directory'] or { '' })
	discovery := discover_standalone_agent_skills(project_directory)
	return ctx.json(skills_catalog_from_discovery(discovery))
}

@['/v1/skills/import-url'; post]
pub fn (app &App) import_skill_from_url(mut ctx Context) veb.Result {
	if ctx.req.data.len > 32_768 {
		return json_request_error(mut ctx, 'Skill import payload exceeds the size limit')
	}
	input := json2.decode[SkillUrlImportInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with url')
	}
	mut store := app.store
	rec := import_url_skill(mut store, app.plugin_data_directory, 'api', input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(ImportedUrlSkillResponse{
		ok:    true
		skill: rec
	})
}

@['/v1/skills/:id/refresh'; post]
pub fn (app &App) refresh_imported_skill(mut ctx Context, id string) veb.Result {
	mut store := app.store
	rec := refresh_imported_url_skill(mut store, app.plugin_data_directory, id) or {
		if err.msg().contains('not found') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(ImportedUrlSkillResponse{
		ok:    true
		skill: rec
	})
}

@['/v1/extensions'; get]
pub fn (app &App) list_extensions(mut ctx Context) veb.Result {
	mut exthost := app.extension_host
	catalog := exthost.scan_catalog()
	host_status := exthost.status()
	return ctx.json(ExtensionCatalogWithHost{
		extensions:    catalog.extensions
		roots:         catalog.roots
		diagnostics:   catalog.diagnostics
		host_status:   host_status
		activated_ids: host_status.activated_ids
	})
}

@['/v1/extensions/host'; get]
pub fn (app &App) get_extension_host(mut ctx Context) veb.Result {
	mut exthost := app.extension_host
	return ctx.json(exthost.status())
}

@['/v1/extensions/activate'; post]
pub fn (app &App) activate_extension_host(mut ctx Context) veb.Result {
	if ctx.req.data.len > 8_192 {
		return json_request_error(mut ctx, 'Extension activation request exceeds the size limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Request body must be valid JSON')
	}
	session_id := json_string_field(fields, 'session_id')
	directory := json_string_field(fields, 'directory')
	mut workspace_root := ''
	if session_id.len > 0 || directory.len > 0 {
		workspace_root, _ = app.resolve_lsp_workspace_root(session_id, directory) or {
			if err.msg() == 'session not found' {
				ctx.res.set_status(.not_found)
				return ctx.json(APIError{
					error: 'session not found'
				})
			}
			return json_request_error(mut ctx, err.msg())
		}
	}
	event := json_string_field(fields, 'event')
	extension_id := json_string_field(fields, 'extension_id')
	mut exthost := app.extension_host
	if event.len > 0 {
		res := exthost.activate_by_event(event, workspace_root) or {
			return json_request_error(mut ctx, err.msg())
		}
		return ctx.json(res)
	}
	if extension_id.len > 0 {
		res := exthost.activate_extension(extension_id, workspace_root) or {
			return json_request_error(mut ctx, err.msg())
		}
		return ctx.json(res)
	}
	return json_request_error(mut ctx, 'event or extension_id is required')
}

@['/v1/extensions/commands/execute'; post]
pub fn (app &App) execute_extension_command(mut ctx Context) veb.Result {
	if ctx.req.data.len > 65_536 {
		return json_request_error(mut ctx, 'Extension command request exceeds the size limit')
	}
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Request body must be valid JSON')
	}
	command := json_string_field(fields, 'command')
	if command.len == 0 {
		return json_request_error(mut ctx, 'command is required')
	}
	session_id := json_string_field(fields, 'session_id')
	directory := json_string_field(fields, 'directory')
	mut workspace_root := ''
	if session_id.len > 0 || directory.len > 0 {
		workspace_root, _ = app.resolve_lsp_workspace_root(session_id, directory) or {
			if err.msg() == 'session not found' {
				ctx.res.set_status(.not_found)
				return ctx.json(APIError{
					error: 'session not found'
				})
			}
			return json_request_error(mut ctx, err.msg())
		}
	}
	mut args_json := '[]'
	if args_val := fields['args'] {
		if args_val !is []json2.Any {
			return json_request_error(mut ctx, 'args must be a JSON array')
		}
		args_json = json2.encode(args_val)
	}
	mut exthost := app.extension_host
	res := exthost.execute_command(command, args_json, workspace_root) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/extensions/host/restart'; post]
pub fn (app &App) restart_extension_host(mut ctx Context) veb.Result {
	mut workspace_root := ''
	if ctx.req.data.trim_space().len > 0 {
		if ctx.req.data.len > 8_192 {
			return json_request_error(mut ctx, 'Extension host restart request exceeds the size limit')
		}
		fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
			return json_request_error(mut ctx, 'Request body must be valid JSON')
		}
		session_id := json_string_field(fields, 'session_id')
		directory := json_string_field(fields, 'directory')
		if session_id.len > 0 || directory.len > 0 {
			workspace_root, _ = app.resolve_lsp_workspace_root(session_id, directory) or {
				if err.msg() == 'session not found' {
					ctx.res.set_status(.not_found)
					return ctx.json(APIError{
						error: 'session not found'
					})
				}
				return json_request_error(mut ctx, err.msg())
			}
		}
	}
	mut exthost := app.extension_host
	status := exthost.restart(workspace_root) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(status)
}

@['/v1/extensions/host/stop'; post]
pub fn (app &App) stop_extension_host(mut ctx Context) veb.Result {
	mut exthost := app.extension_host
	exthost.stop()
	return ctx.json(exthost.status())
}

@['/v1/sessions/:id/skills'; get]
pub fn (app &App) get_session_skills(mut ctx Context, id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	skills := app.store.session_plugin_skills(id) or {
		return json_server_error(mut ctx, 'Unable to read session skills')
	}
	return ctx.json(skills)
}

@['/v1/sessions/:id/skills'; post]
pub fn (app &App) set_session_skill(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected plugin_name, skill_name, and enabled fields')
	}
	plugin_value := fields['plugin_name'] or {
		return json_request_error(mut ctx, 'Expected plugin_name, skill_name, and enabled fields')
	}
	skill_value := fields['skill_name'] or {
		return json_request_error(mut ctx, 'Expected plugin_name, skill_name, and enabled fields')
	}
	enabled_value := fields['enabled'] or {
		return json_request_error(mut ctx, 'Expected plugin_name, skill_name, and enabled fields')
	}
	if plugin_value !is string || skill_value !is string || enabled_value !is bool {
		return json_request_error(mut ctx, 'Expected plugin_name, skill_name, and enabled fields')
	}
	input := PluginSkillSelectionInput{
		plugin_name: plugin_value as string
		skill_name:  skill_value as string
		enabled:     enabled_value as bool
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	if input.enabled {
		mut components := app.plugin_components
		if !components.is_enabled(input.plugin_name, plugin_component_kind_skill, input.skill_name) {
			return json_request_error(mut ctx, 'Skill is disabled for this plugin')
		}
		project_directory := project_directory_for_skills(session.directory)
		app.check_plugin_scope_for_directory(input.plugin_name.trim_space().to_lower(),
			project_directory) or { return json_request_error(mut ctx, err.msg()) }
		resolved_scope := app.resolve_directory_scope(project_directory)
		root, skill := find_scoped_session_skill(app.plugin_directory,
			app.store.plugin_links_path(), resolved_scope, project_directory, input.plugin_name,
			input.skill_name) or {
			msg := err.msg()
			if msg.contains('outside current project scope')
				|| msg.contains('requires a public, social-enabled project') {
				return json_request_error(mut ctx, msg)
			}
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'plugin skill not found'
			})
		}
		_ = load_skill_instructions(root, skill) or {
			return json_request_error(mut ctx, 'Skill instructions could not be safely loaded')
		}
	} else if !is_valid_plugin_name(input.plugin_name) || !is_valid_skill_name(input.skill_name) {
		return json_request_error(mut ctx, 'Plugin and skill names are invalid')
	}
	mut turn_lock := app.session_turn_lock(id)
	turn_lock.wait()
	defer {
		turn_lock.post()
	}
	app.store.set_session_plugin_skill(id, input.plugin_name, input.skill_name, input.enabled) or {
		return json_server_error(mut ctx, 'Unable to update session skill selection')
	}
	return ctx.json(app.store.session_plugin_skills(id) or {
		return json_server_error(mut ctx, 'Unable to read session skills')
	})
}

// One-shot skill invoke queues instruction injection for the next turn only
// without lasting /skill on. Explicit user invoke is the trust act for project
// skills; bodies stay untrusted reference text and are never executed.
@['/v1/sessions/:id/skills/invoke'; post]
pub fn (app &App) invoke_session_skill(mut ctx Context, id string) veb.Result {
	fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected plugin_name and skill_name fields')
	}
	plugin_value := fields['plugin_name'] or {
		return json_request_error(mut ctx, 'Expected plugin_name and skill_name fields')
	}
	skill_value := fields['skill_name'] or {
		return json_request_error(mut ctx, 'Expected plugin_name and skill_name fields')
	}
	if plugin_value !is string || skill_value !is string {
		return json_request_error(mut ctx, 'Expected plugin_name and skill_name fields')
	}
	plugin_name := plugin_value as string
	skill_name := skill_value as string
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut components := app.plugin_components
	if !components.is_enabled(plugin_name, plugin_component_kind_skill, skill_name) {
		return json_request_error(mut ctx, 'Skill is disabled for this plugin')
	}
	project_directory := project_directory_for_skills(session.directory)
	app.check_plugin_scope_for_directory(plugin_name.trim_space().to_lower(), project_directory) or {
		return json_request_error(mut ctx, err.msg())
	}
	resolved_scope := app.resolve_directory_scope(project_directory)
	root, skill := find_scoped_session_skill(app.plugin_directory, app.store.plugin_links_path(),
		resolved_scope, project_directory, plugin_name, skill_name) or {
		msg := err.msg()
		if msg.contains('outside current project scope')
			|| msg.contains('requires a public, social-enabled project') {
			return json_request_error(mut ctx, msg)
		}
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'plugin skill not found'
		})
	}
	_ = load_skill_instructions(root, skill) or {
		return json_request_error(mut ctx, 'Skill instructions could not be safely loaded')
	}
	mut turn_lock := app.session_turn_lock(id)
	turn_lock.wait()
	defer {
		turn_lock.post()
	}
	pending := app.store.enqueue_session_skill_invoke(id, plugin_name, skill_name) or {
		if err.msg().contains('at most') {
			ctx.res.set_status(.conflict)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_server_error(mut ctx, 'Unable to queue skill invoke')
	}
	return ctx.json(SessionSkillInvokeResult{
		plugin_name: plugin_name
		skill_name:  skill_name
		pending:     pending
	})
}

@['/v1/sessions/:id/mcp-servers'; get]
pub fn (app &App) get_session_mcp_servers(mut ctx Context, id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	servers := app.store.session_plugin_mcp_servers(id) or {
		return json_server_error(mut ctx, 'Unable to read session MCP servers')
	}
	return ctx.json(servers)
}

@['/v1/sessions/:id/mcp-servers'; post]
pub fn (app &App) set_session_mcp_server(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'MCP server selection exceeds the size limit')
	}
	input := json2.decode[PluginMCPServerSelectionInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected plugin_name, server_name, and trusted fields')
	}
	if input.plugin_name.trim_space().len == 0 || input.server_name.trim_space().len == 0
		|| input.plugin_name.len > 64 || input.server_name.len > 256 {
		return json_request_error(mut ctx, 'Plugin and MCP server names are invalid')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut workspace_write_access := false
	if input.trusted {
		_, server := app.find_session_mcp_server(input.plugin_name, input.server_name, session.directory) or {
			return json_request_error(mut ctx, 'MCP server is invalid or its transport is not supported')
		}
		if server.transport == 'stdio' {
			$if linux {
				if !input.workspace_write_access {
					current_trust := app.store.session_plugin_mcp_servers(id) or {
						return json_server_error(mut ctx, 'Unable to read session MCP workspace access')
					}
					has_workspace_grant := current_trust.any(it.plugin_name == input.plugin_name
						&& it.server_name == input.server_name && it.workspace_write_access)
					if !has_workspace_grant {
						return json_request_error(mut ctx, 'Linux trusted stdio MCP requires explicit workspace write access; review the path and confirm this scope')
					}
					workspace_write_access = false
				} else {
					workspace_write_access = true
				}
			} $else {
				workspace_write_access = input.workspace_write_access
			}
		}
	}
	mut turn_lock := app.session_turn_lock(id)
	turn_lock.wait()
	defer {
		turn_lock.post()
	}
	if input.trusted {
		trusted := app.store.session_plugin_mcp_servers(id) or {
			return json_server_error(mut ctx, 'Unable to read session MCP trust')
		}
		if !session_can_trust_plugin_mcp_server(trusted, input.plugin_name, input.server_name) {
			ctx.res.set_status(.conflict)
			return ctx.json(APIError{
				error: 'A session can trust at most ${max_session_plugin_mcp_servers} MCP servers'
			})
		}
	}
	app.store.set_session_plugin_mcp_server(id, input.plugin_name, input.server_name, input.trusted,
		input.trusted && workspace_write_access) or {
		return json_server_error(mut ctx, 'Unable to update session MCP trust')
	}
	return ctx.json(app.store.session_plugin_mcp_servers(id) or {
		return json_server_error(mut ctx, 'Unable to read session MCP servers')
	})
}

@['/v1/chat/completions'; post]
pub fn (app &App) complete_chat(mut ctx Context) veb.Result {
	if ctx.req.data.len > chat_input_byte_limit() + 8192 {
		return json_request_error(mut ctx, 'Request body exceeds the size limit')
	}
	input := json2.decode[CompletionInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with a messages array')
	}
	validate_messages(input.messages) or {
		return json_request_error(mut ctx, err.msg())
	}
	if app.configured_model() == none {
		ctx.res.set_status(.service_unavailable)
		return ctx.json(APIError{
			error: no_model_configured_message
		})
	}
	requested_id := ctx.req.header.get_custom('X-Veasel-Operation-ID', exact: false) or { '' }
	if !validate_operation_id(requested_id) {
		return json_request_error(mut ctx, 'X-Veasel-Operation-ID must be a non-nil UUID')
	}
	operation_id, mut turn_ctx, cancel, request_deadline := app.begin_turn_operation('', requested_id) or {
		if err.msg() == 'operations_busy' {
			ctx.res.set_status(.service_unavailable)
			ctx.res.header.add_custom('Retry-After', '1') or {}
			return ctx.json(APIError{
				error: 'Too many active operations; retry shortly'
			})
		}
		ctx.res.set_status(.conflict)
		return ctx.json(APIError{
			error: 'Operation identifier is already active or invalid'
		})
	}
	defer {
		app.finish_turn_operation(operation_id)
		cancel()
	}
	app.activate_turn_operation_idle_watchdog(operation_id)
	output := app.complete_with_provider_limit_for_operation(mut turn_ctx, input, request_deadline,
		.regular, operation_id) or {
		effective_err := if err.msg() == 'cancelled'
			&& app.is_turn_operation_idle_expired(operation_id) {
			'idle_timeout'
		} else {
			err.msg()
		}
		if effective_err in ['cancelled', 'deadline_exceeded', 'idle_timeout']
			|| effective_err.contains('deadline exceeded') {
			if effective_err == 'cancelled' {
				return json_conflict_error(mut ctx, effective_err)
			}
			ctx.res.set_status(.gateway_timeout)
			return ctx.json(APIError{
				error: if effective_err.contains('deadline exceeded') {
					'deadline_exceeded'
				} else {
					effective_err
				}
			})
		}
		if err.msg() in ['provider_busy', 'app_shutting_down'] {
			ctx.res.set_status(.service_unavailable)
			ctx.res.header.add_custom('Retry-After', '1') or {}
			return ctx.json(APIError{
				error: 'Model provider is at capacity; retry shortly'
			})
		}
		eprintln('veasel: model provider request failed (${err.msg()})')
		ctx.res.set_status(.bad_gateway)
		return ctx.json(APIError{
			error: 'Model provider request failed'
		})
	}
	if context_error := turn_context_error(mut turn_ctx) {
		if context_error == 'cancelled' {
			return json_conflict_error(mut ctx, context_error)
		}
		ctx.res.set_status(.gateway_timeout)
		return ctx.json(APIError{
			error: context_error
		})
	}
	return ctx.json(CompletionResponse{
		provider: output.provider
		model:    output.model
		content:  output.content
	})
}

@['/v1/sessions/:id/subagents'; post]
pub fn (app &App) create_session_subagent(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_384 {
		return json_request_error(mut ctx, 'Child task request exceeds the size limit')
	}
	input := json2.decode[SubagentCreateInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected request_id, agent_id, task, and optional target')
	}
	if input.request_id.trim_space().len == 0 || input.request_id.len > 128
		|| input.request_id.contains('\0') || input.agent_id.trim_space().len == 0
		|| input.agent_id.len > 128 || input.task.trim_space().len == 0 || input.task.len > 8192 {
		return json_request_error(mut ctx, 'Child task identifiers and task text are invalid')
	}
	mode := if input.mode.trim_space().len == 0 { 'async' } else { input.mode.trim_space() }
	if mode != 'async' {
		return json_request_error(mut ctx, 'Child tasks currently support mode "async" only')
	}
	workspace := if input.workspace.trim_space().len == 0 {
		'isolated-worktree'
	} else {
		input.workspace.trim_space()
	}
	if workspace != 'isolated-worktree' {
		return json_request_error(mut ctx, 'Child tasks require an isolated-worktree workspace')
	}
	parent_operation_id := if input.parent_operation_id.trim_space().len == 0 {
		''
	} else {
		canonical_operation_id(input.parent_operation_id) or {
			return json_request_error(mut ctx, 'Parent operation identifier must be a non-nil UUID')
		}
	}
	mut target_provider := ''
	mut target_model := ''
	if target := input.target {
		target_provider = target.provider.trim_space()
		target_model = target.model.trim_space()
		if target_provider.len == 0 || target_provider.len > 100 || target_model.len == 0
			|| target_model.len > 200 {
			return json_request_error(mut ctx, 'Target provider and model must both be valid')
		}
	}
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	run := app.delegate_subagent_task(id, parent_operation_id, input.request_id.trim_space(),
		input.agent_id.trim_space(), input.task, target_provider, target_model) or {
		if err.msg().contains('capacity') || err.msg().contains('limit') {
			ctx.res.set_status(.too_many_requests)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		ctx.res.set_status(.unprocessable_entity)
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	ctx.res.set_status(.accepted)
	return ctx.json(run)
}

@['/v1/sessions/:id/subagents'; get]
pub fn (app &App) list_session_subagents(mut ctx Context, id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut store := app.store
	return ctx.json(store.list_subagent_runs(id) or {
		return json_server_error(mut ctx, 'Unable to list child agent runs')
	})
}

@['/v1/sessions/:id/subagents/:run_id'; get]
pub fn (app &App) get_session_subagent(mut ctx Context, id string, run_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_id := canonical_operation_id(run_id) or {
		return json_request_error(mut ctx, 'Child run identifier must be a non-nil UUID')
	}
	mut store := app.store
	run := store.get_subagent_run(canonical_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'child agent run not found'
		})
	}
	if run.parent_session_id != id {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'child agent run not found'
		})
	}
	return ctx.json(run)
}

@['/v1/sessions/:id/subagents/:run_id/cancel'; post]
pub fn (app &App) cancel_session_subagent(mut ctx Context, id string, run_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_id := canonical_operation_id(run_id) or {
		return json_request_error(mut ctx, 'Child run identifier must be a non-nil UUID')
	}
	run := app.cancel_subagent_run(id, canonical_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'child agent run not found'
		})
	}
	return ctx.json(run)
}

@['/v1/sessions/:id/subagents/:run_id/integrate'; post]
pub fn (app &App) integrate_session_subagent(mut ctx Context, id string, run_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_id := canonical_operation_id(run_id) or {
		return json_request_error(mut ctx, 'Child run identifier must be a non-nil UUID')
	}
	response := app.propose_subagent_integration(id, canonical_id) or {
		if err.msg().contains('terminal state') || err.msg().contains('implementer child') {
			ctx.res.set_status(.conflict)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		if err.msg().contains('not found') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'child agent run not found'
			})
		}
		return json_server_error(mut ctx, 'Unable to prepare child changes for review')
	}
	return ctx.json(response)
}

@['/v1/sessions/:id/operations'; get]
pub fn (app &App) list_session_operations(mut ctx Context, id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut store := app.store
	operations := store.list_session_operations(id) or {
		return json_server_error(mut ctx, 'Unable to list session operations')
	}
	return ctx.json(operations)
}

@['/v1/operations'; get]
pub fn (app &App) list_global_operations(mut ctx Context) veb.Result {
	limit, before, search := parse_global_operation_history_query(ctx.query) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut store := app.store
	page := store.list_global_session_operations(limit, before, search) or {
		if err.msg() == 'operation cursor not found' {
			return json_request_error(mut ctx, 'Operation cursor was not found; restart history from the newest page')
		}
		return json_server_error(mut ctx, 'Unable to list global session operations')
	}
	return ctx.json(page)
}

@['/v1/operations/latest'; get]
pub fn (app &App) list_latest_global_operations(mut ctx Context) veb.Result {
	limit, before, _ := parse_global_operation_history_query(ctx.query) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut store := app.store
	page := store.list_latest_session_operations(limit, before) or {
		if err.msg() == 'operation cursor not found' {
			return json_request_error(mut ctx, 'Operation cursor was not found; restart history from the newest page')
		}
		return json_server_error(mut ctx, 'Unable to list latest session operations')
	}
	return ctx.json(page)
}

fn parse_global_operation_history_query(query map[string]string) !(int, string, string) {
	mut limit := max_global_operation_history_page_size
	if raw_limit := query['limit'] {
		limit = strconv.atoi(raw_limit) or {
			return error('limit must be an integer from 1 to ${max_global_operation_history_page_size}')
		}
		if limit < 1 || limit > max_global_operation_history_page_size {
			return error('limit must be an integer from 1 to ${max_global_operation_history_page_size}')
		}
	}
	mut before := ''
	if raw_before := query['before'] {
		before = canonical_operation_id(raw_before) or {
			return error('before must be a non-nil operation UUID')
		}
	}
	search := (query['search'] or { '' }).trim_space()
	if search.len > 160 {
		return error('search must be 160 characters or fewer')
	}
	return limit, before, search
}

@['/v1/sessions/:id/operations/:operation_id'; get]
pub fn (app &App) get_session_operation(mut ctx Context, id string, operation_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_id := canonical_operation_id(operation_id) or {
		return json_request_error(mut ctx, 'Operation identifier must be a non-nil UUID')
	}
	mut store := app.store
	operation := store.get_session_operation(id, canonical_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session operation not found'
		})
	}
	return ctx.json(operation)
}

@['/v1/sessions/:id/cli-approvals'; get]
pub fn (app &App) list_session_cli_approvals(mut ctx Context, id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut store := app.store
	return ctx.json(store.list_pending_cli_tool_approvals(id) or {
		return json_server_error(mut ctx, 'Unable to list CLI tool approvals')
	})
}

@['/v1/sessions/:id/cli-approvals/:approval_id/approve'; post]
pub fn (app &App) approve_session_cli_approval(mut ctx Context, id string,
	approval_id string) veb.Result {
	return app.decide_session_cli_approval(mut ctx, id, approval_id, true)
}

@['/v1/sessions/:id/cli-approvals/:approval_id/reject'; post]
pub fn (app &App) reject_session_cli_approval(mut ctx Context, id string,
	approval_id string) veb.Result {
	return app.decide_session_cli_approval(mut ctx, id, approval_id, false)
}

fn (app &App) decide_session_cli_approval(mut ctx Context, id string,
	approval_id string, approved bool) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut store := app.store
	approval := store.decide_cli_tool_approval(id, approval_id, approved) or {
		if err.msg().contains('not found') {
			ctx.res.set_status(.not_found)
		} else {
			ctx.res.set_status(.conflict)
		}
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	return ctx.json(approval)
}

@['/v1/sessions/:id/cli-approvals/:approval_id/respond'; post]
pub fn (app &App) respond_session_cli_approval(mut ctx Context, id string,
	approval_id string) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Approval response exceeds size limit')
	}
	input := json2.decode[CliApprovalRespondInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with decision and optional scope')
	}
	mut store := app.store
	approval, rule := store.respond_cli_tool_approval(id, approval_id, input.decision, input.scope,
		input.tool_name) or {
		if err.msg().contains('not found') {
			ctx.res.set_status(.not_found)
		} else if err.msg().contains('already') {
			ctx.res.set_status(.conflict)
		} else {
			ctx.res.set_status(.bad_request)
		}
		return ctx.json(APIError{
			error: err.msg()
		})
	}
	return ctx.json(CliApprovalRespondResponse{
		ok:       true
		approval: approval
		rule:     rule
	})
}

@['/v1/sessions/:id/approval-rules'; get]
pub fn (app &App) list_session_approval_rules(mut ctx Context, id string) veb.Result {
	mut store := app.store
	rules := store.list_tool_approval_rules(id) or {
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(ToolApprovalRulesResponse{
		ok:    true
		rules: rules
	})
}

@['/v1/approval-rules/:rule_id'; delete]
pub fn (app &App) delete_approval_rule(mut ctx Context, rule_id string) veb.Result {
	mut store := app.store
	deleted := store.delete_tool_approval_rule(rule_id) or {
		return json_request_error(mut ctx, err.msg())
	}
	if !deleted {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'approval rule not found'
		})
	}
	return ctx.json({
		'ok':      json2.Any(true)
		'deleted': json2.Any(rule_id)
	})
}

@['/v1/sessions/:id/context-handoffs'; get]
pub fn (app &App) list_session_context_handoffs(mut ctx Context, id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut store := app.store
	return ctx.json(store.list_retained_context_handoffs(id) or {
		return json_server_error(mut ctx, 'Unable to list session context handoffs')
	})
}

@['/v1/sessions/:id/operations/:operation_id/result'; get]
pub fn (app &App) get_session_operation_result(mut ctx Context, id string,
	operation_id string) veb.Result {
	canonical_id := canonical_operation_id(operation_id) or {
		return json_request_error(mut ctx, 'Operation identifier must be a non-nil UUID')
	}
	mut store := app.store
	operation := store.get_session_operation(id, canonical_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session operation not found'
		})
	}
	if operation.status != 'completed' {
		// A failed or cancelled turn has no assistant result, but its partial
		// trajectory (when one was collected) remains available on its own.
		if operation.status in ['failed', 'cancelled'] {
			if trace := app.store.operation_trace(id, canonical_id) {
				return ctx.json(SessionOperationResult{
					session_id:   id
					operation_id: canonical_id
					status:       operation.status
					provider:     operation.provider
					model:        operation.model
					trajectory:   trace
				})
			}
		}
		ctx.res.set_status(.conflict)
		return ctx.json(APIError{
			error: 'session operation is ${operation.status}'
		})
	}
	content := store.assistant_text_for_operation(id, canonical_id) or {
		return json_server_error(mut ctx, 'Unable to read assistant operation result')
	}
	return ctx.json(SessionOperationResult{
		session_id:            id
		operation_id:          canonical_id
		status:                operation.status
		provider:              operation.provider
		model:                 operation.model
		content:               content
		trajectory:            app.store.operation_trace(id, canonical_id) or { '' }
		input_tokens:          if operation.usage_reported { operation.input_tokens } else { 0 }
		output_tokens:         if operation.usage_reported { operation.output_tokens } else { 0 }
		usage_reported:        operation.usage_reported
		cache_read_tokens:     if operation.cache_reported {
			operation.cache_read_tokens
		} else {
			0
		}
		cache_creation_tokens: if operation.cache_reported {
			operation.cache_creation_tokens
		} else {
			0
		}
		cache_reported:        operation.cache_reported
		reasoning_tokens:      if operation.reasoning_reported {
			operation.reasoning_tokens
		} else {
			0
		}
		reasoning_reported:    operation.reasoning_reported
	})
}

@['/v1/sessions/:id/operations/:operation_id/cancel'; post]
pub fn (app &App) cancel_session_turn(mut ctx Context, id string, operation_id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	canonical_id := canonical_operation_id(operation_id) or {
		return json_request_error(mut ctx, 'Operation identifier must be a non-nil UUID')
	}
	mut store := app.store
	operation := store.get_session_operation(id, canonical_id) or {
		// Synchronous turns are process-local; async turns may still be persisting
		// their durable row, so cancellation waits for that write to resolve.
		cancelled, status := app.cancel_turn_operation(id, canonical_id) or {
			return json_server_error(mut ctx, 'Unable to persist cancellation state')
		}
		if !cancelled {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'active operation not found'
			})
		}
		ctx.res.set_status(.accepted)
		return ctx.json(CancelTurnResponse{
			operation_id: canonical_id
			status:       status
		})
	}
	if operation.status in ['completed', 'failed', 'cancelled', 'uncertain'] {
		ctx.res.set_status(.accepted)
		return ctx.json(CancelTurnResponse{
			operation_id: canonical_id
			status:       operation.status
		})
	}
	cancelled, status := app.cancel_turn_operation(id, canonical_id) or {
		return json_server_error(mut ctx, 'Unable to persist cancellation state')
	}
	final_status := if cancelled {
		status
	} else {
		store.cancel_session_operation(id, canonical_id) or {
			return json_server_error(mut ctx, 'Unable to persist cancellation state')
		}
	}
	ctx.res.set_status(.accepted)
	return ctx.json(CancelTurnResponse{
		operation_id: canonical_id
		status:       final_status
	})
}

@['/v1/operations/:operation_id/cancel'; post]
pub fn (app &App) cancel_chat_completion(mut ctx Context, operation_id string) veb.Result {
	canonical_id := canonical_operation_id(operation_id) or {
		return json_request_error(mut ctx, 'Operation identifier must be a non-nil UUID')
	}
	cancelled, status := app.cancel_turn_operation('', canonical_id) or {
		return json_server_error(mut ctx, 'Unable to persist cancellation state')
	}
	if !cancelled {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'active operation not found'
		})
	}
	ctx.res.set_status(.accepted)
	return ctx.json(CancelTurnResponse{
		operation_id: canonical_id
		status:       status
	})
}

@['/v1/sessions/:id/messages'; get]
pub fn (app &App) get_session_messages(mut ctx Context, id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	before_id, limit := parse_session_history_query(ctx.query) or {
		return json_request_error(mut ctx, err.msg())
	}
	messages := app.store.messages_page_for_session(id, limit, before_id) or {
		return json_server_error(mut ctx, 'Unable to read session messages')
	}
	return ctx.json(messages)
}

@['/v1/sessions/:id/events'; get]
pub fn (app &App) get_session_history_events(mut ctx Context, id string) veb.Result {
	_ := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut store := app.store
	events := store.session_history_events(id) or {
		return json_server_error(mut ctx, 'Unable to read session history events')
	}
	return ctx.json(events)
}

@['/v1/sessions/:id/steer'; post]
pub fn (app &App) post_session_steer(mut ctx Context, id string) veb.Result {
	return handle_post_session_steer(app, mut ctx, id)
}

@['/v1/sessions/:id/steer'; get]
pub fn (app &App) get_session_steer(mut ctx Context, id string) veb.Result {
	return handle_get_session_steer(app, mut ctx, id)
}

@['/v1/activity'; get]
pub fn (app &App) get_activity_replay(mut ctx Context) veb.Result {
	return handle_get_activity_replay(app, mut ctx, '')
}

@['/v1/projects/:id/activity'; get]
pub fn (app &App) get_project_activity_replay(mut ctx Context, id string) veb.Result {
	return handle_get_activity_replay(app, mut ctx, id)
}

@['/v1/projects/:id/git/graph'; get]
pub fn (app &App) project_git_graph_route(mut ctx Context, id string) veb.Result {
	ok, err_res := app.authorize_project_access(mut ctx, id, false)
	if !ok {
		return err_res
	}
	ws := ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	repo := (ctx.query['repo'] or { '' }).trim_space()
	raw_limit := (ctx.query['limit'] or { '100' }).int()
	mut store := app.store
	res := project_git_graph_for_project(mut store, id, ws, repo, raw_limit) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/projects/:id/git/push'; post]
pub fn (app &App) project_git_push_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_000 {
		return json_request_error(mut ctx, 'Project git push request exceeds the size limit')
	}
	ok, err_res := app.authorize_project_access(mut ctx, id, false)
	if !ok {
		return err_res
	}
	raw_input := if ctx.req.data.trim_space().len == 0 {
		ProjectGitPushApiInput{}
	} else {
		json2.decode[ProjectGitPushApiInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'Expected a JSON object for project git push')
		}
	}
	ws := if raw_input.workspace.trim_space().len > 0 {
		raw_input.workspace
	} else {
		ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	}
	repo := if raw_input.repo.trim_space().len > 0 {
		raw_input.repo
	} else {
		ctx.query['repo'] or { '' }
	}
	input := ProjectGitPushApiInput{
		...raw_input
		workspace: ws
		repo:      repo
	}
	mut store := app.store
	res := project_git_push_for_project(mut store, id, input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/projects/:id/git/pr'; post]
pub fn (app &App) project_git_pr_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 65_536 {
		return json_request_error(mut ctx, 'Project PR payload exceeds the size limit')
	}
	ok, err_res := app.authorize_project_access(mut ctx, id, false)
	if !ok {
		return err_res
	}
	raw_input := json2.decode[ProjectGitPrApiInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with title and optional body/base/draft')
	}
	ws := if raw_input.workspace.trim_space().len > 0 {
		raw_input.workspace
	} else {
		ctx.query['workspace'] or { ctx.query['directory'] or { '' } }
	}
	repo := if raw_input.repo.trim_space().len > 0 {
		raw_input.repo
	} else {
		ctx.query['repo'] or { '' }
	}
	input := ProjectGitPrApiInput{
		...raw_input
		workspace: ws
		repo:      repo
	}
	mut store := app.store
	res := project_git_create_pr_for_project(mut store, id, input) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

fn parse_session_history_query(query map[string]string) !(int, int) {
	mut limit := max_session_history_page_size
	if raw_limit := query['limit'] {
		limit = strconv.atoi(raw_limit) or {
			return error('limit must be an integer from 1 to ${max_session_history_page_size}')
		}
		if limit < 1 || limit > max_session_history_page_size {
			return error('limit must be an integer from 1 to ${max_session_history_page_size}')
		}
	}
	mut before_id := 0
	if raw_before_id := query['before'] {
		before_id = strconv.atoi(raw_before_id) or { return error('before must be a positive message ID') }
		if before_id < 1 {
			return error('before must be a positive message ID')
		}
	}
	return before_id, limit
}

@['/v1/sessions/:id/messages'; post]
pub fn (app &App) send_session_message(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > chat_input_byte_limit() + 1024 {
		return json_request_error(mut ctx, 'Request body exceeds the size limit')
	}
	decoded_input := json2.decode[ChatMessageInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with a content field')
	}
	raw_input := ChatMessageInput{
		...decoded_input
		assistant_ui_context: ''
	}
	for rule in raw_input.allow_tools {
		_ = parse_execution_tool_rule('allow', rule) or {
			return json_request_error(mut ctx, err.msg())
		}
	}
	for rule in raw_input.deny_tools {
		_ = parse_execution_tool_rule('deny', rule) or {
			return json_request_error(mut ctx, err.msg())
		}
	}
	if raw_input.output_schema.trim_space().len > 0 {
		validate_json_schema_definition(raw_input.output_schema) or {
			return json_request_error(mut ctx, err.msg())
		}
	}
	user_message := ChatMessage{
		role:    'user'
		content: raw_input.content
	}
	validate_messages([user_message]) or {
		return json_request_error(mut ctx, err.msg())
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	policy := execution_policy_turn_for_session(session, raw_input)
	if err_msg := app.execution_policy_forbidden_reason(policy) {
		ctx.res.set_status(.forbidden)
		return ctx.json(APIError{
			error: err_msg
		})
	}
	if handoff_cmd := parse_handoff_slash_command(raw_input.content) {
		mut handoff_store := app.store
		handoff := handoff_store.create_handoff_session(id, SessionHandoffCreateInput{
			note: handoff_cmd.note
		}) or { return json_server_error(mut ctx, 'Unable to create handoff session: ${err.msg()}') }
		reply := 'Created linked handoff session ${handoff.target_session.id} (${handoff.target_session.title}) with crisp summary (${handoff.touched_files.len} touched file(s), ${handoff.verified_receipts.len} verified receipt(s), ${handoff.remaining_tasks.len} remaining task(s)).'
		persisted := handoff_store.append_exchange(id, '', raw_input.content, reply,
			'veasel', 'handoff', '', ProviderUsage{}) or {
			return json_server_error(mut ctx, 'Unable to persist handoff exchange')
		}
		return ctx.json(ChatExchange{
			messages: persisted
			provider: 'veasel'
			model:    'handoff'
		})
	}
	if teamwork_cmd := parse_teamwork_slash_command(raw_input.content) {
		return handle_session_teamwork_slash_command(app, mut ctx, id, session, raw_input,
			policy, teamwork_cmd)
	}
	resolved := app.resolve_turn_preferences(session, raw_input) or {
		return session_preference_error_response(mut ctx, err)
	}
	input := resolved.input
	_ := app.model_config_for_chat_input(id, input) or {
		ctx.res.set_status(if input.provider.len > 0 || input.model.len > 0 {
			.bad_request
		} else {
			.service_unavailable
		})
		return ctx.json(APIError{
			error: if input.provider.len > 0 || input.model.len > 0 {
				err.msg()
			} else {
				no_model_configured_message
			}
		})
	}
	requested_id := ctx.req.header.get_custom('X-Veasel-Operation-ID', exact: false) or { '' }
	if !validate_operation_id(requested_id) {
		return json_request_error(mut ctx, 'X-Veasel-Operation-ID must be a non-nil UUID')
	}
	respond_async := request_prefers_async(mut ctx)
	operation_id, mut turn_ctx, cancel, request_deadline := app.begin_requested_session_turn(id, requested_id,
		respond_async) or {
		if err.msg() == 'operations_busy' {
			ctx.res.set_status(.service_unavailable)
			ctx.res.header.add_custom('Retry-After', '1') or {}
			return ctx.json(APIError{
				error: 'Too many active operations; retry shortly'
			})
		}
		ctx.res.set_status(.conflict)
		return ctx.json(APIError{
			error: 'Operation identifier is already active or invalid'
		})
	}
	if respond_async {
		// Capture the cancellation signal before the operation context crosses
		// into the durable worker. The worker must not dispatch Context.done()
		// on the shared interface value.
		turn_done := turn_ctx.done()
		mut store := app.store
		request_json := json2.encode(input)
		store.enqueue_session_operation(id, operation_id, request_json) or {
			app.mark_turn_operation_persistence_resolved(operation_id)
			app.finish_turn_operation(operation_id)
			cancel()
			if err.msg() == 'session operation already exists' {
				return json_conflict_error(mut ctx, 'Operation identifier has already been used by this session')
			}
			if err.msg() == 'queued_operations_full' {
				ctx.res.set_status(.service_unavailable)
				ctx.res.header.add_custom('Retry-After', '1') or {}
				return ctx.json(APIError{
					error: 'Too many queued operations for this session; retry shortly'
				})
			}
			return json_server_error(mut ctx, 'Unable to persist session operation')
		}
		app.mark_turn_operation_persistence_resolved(operation_id)
		store.stamp_session_operation(id, operation_id, resolved.provider, resolved.model,
			input.permission_mode, resolved.target_source) or {
			eprintln('veasel: unable to stamp resolved turn preferences (${err.msg()})')
		}
		app.schedule_durable_session_operation(operation_id, cancel, turn_done, id, session, input)
		ctx.res.set_status(.accepted)
		ctx.res.header.add_custom('Preference-Applied', 'respond-async') or {}
		return ctx.json(SessionTurnAccepted{
			operation_id: operation_id
			status:       'queued'
		})
	}
	defer {
		app.finish_turn_operation(operation_id)
		cancel()
	}
	mut sync_store := app.store
	sync_store.stamp_session_operation(id, operation_id, resolved.provider, resolved.model,
		input.permission_mode, resolved.target_source) or {
		eprintln('veasel: unable to stamp resolved turn preferences (${err.msg()})')
	}
	exchange := app.run_session_message(mut turn_ctx, id, session, input, operation_id,
		request_deadline or { return json_server_error(mut ctx, 'Turn deadline was unavailable') }) or {
		app.record_session_turn_failure(id, operation_id, err.msg(), input.content)
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		if err.msg() in ['cancelled', 'deadline_exceeded', 'idle_timeout']
			|| err.msg().contains('deadline exceeded') {
			if err.msg() == 'cancelled' {
				return json_conflict_error(mut ctx, err.msg())
			}
			ctx.res.set_status(.gateway_timeout)
			return ctx.json(APIError{
				error: if err.msg().contains('deadline exceeded') {
					'deadline_exceeded'
				} else {
					err.msg()
				}
			})
		}
		if err.msg() in ['provider_busy', 'plugin_mcp_busy', 'app_shutting_down'] {
			ctx.res.set_status(.service_unavailable)
			ctx.res.header.add_custom('Retry-After', '1') or {}
			return ctx.json(APIError{
				error: if err.msg() == 'plugin_mcp_busy' {
					'MCP plugin runtime is at capacity; retry shortly'
				} else {
					'Model provider is at capacity; retry shortly'
				}
			})
		}
		if err.msg().starts_with('unable to persist') || err.msg().starts_with('Unable to') {
			return json_server_error(mut ctx, err.msg())
		}
		eprintln('veasel: session completion failed (${err.msg()})')
		ctx.res.set_status(.bad_gateway)
		return ctx.json(APIError{
			error: 'Model provider request failed'
		})
	}
	return ctx.json(exchange)
}

fn request_prefers_async(mut ctx Context) bool {
	preference := ctx.req.header.get_custom('Prefer', exact: false) or { return false }
	return prefer_header_includes_respond_async(preference)
}

// RFC 7240 preference names are case-insensitive; parameters after ';' are ignored.
fn prefer_header_includes_respond_async(preference string) bool {
	for directive in preference.split(',') {
		name := directive.split(';')[0].trim_space().to_lower()
		if name == 'respond-async' {
			return true
		}
	}
	return false
}

// persist_partial_trace keeps the steps captured before a turn failed or was
// cancelled, marked with that outcome. The original turn error is unchanged;
// a trace persistence problem is only logged.
fn (app &App) persist_partial_trace(id string, operation_id string, steps []ATIFStep, message string) {
	status, _ := session_turn_failure(message)
	outcome := if status == 'cancelled' { 'cancelled' } else { 'failed' }
	mut model := ''
	for step in steps {
		if step.model_name.len > 0 {
			model = step.model_name
		}
	}
	trace_json := encode_atif_trace_with_outcome(id, product_version, model, steps, outcome) or {
		eprintln('veasel: unable to encode partial ATIF trajectory (${err.msg()})')
		return
	}
	mut store := app.store
	store.record_operation_trace(id, operation_id, trace_json) or {
		eprintln('veasel: unable to persist partial ATIF trajectory (${err.msg()})')
	}
}

fn (app &App) record_session_turn_failure(id string, operation_id string, message string, user_content string) {
	effective_message := if message == 'cancelled' && app.is_turn_operation_idle_expired(operation_id) {
		'idle_timeout'
	} else {
		message
	}
	eprintln('veasel: assistant turn failed (${effective_message})')
	status, generic_error := session_turn_failure(effective_message)
	// The recorded facts decide what the turn is called: a turn that applied
	// edits is partial (or cancelled/uncertain with the edits listed), never a
	// generic failure that hides them.
	mut facts_registry := app.turn_facts
	outcome := derive_turn_outcome(status, facts_registry.snapshot(id), generic_error)
	public_error := if outcome.summary.len > 1000 {
		outcome.summary[..1000]
	} else {
		outcome.summary
	}
	mut store := app.store
	streamed := store.assistant_text_for_operation(id, operation_id) or { '' }
	store.record_session_turn_completion_with_outcome(id, operation_id, status, public_error,
		user_content, visible_failed_turn(streamed, public_error), outcome) or {
		eprintln('veasel: unable to persist session turn completion (${err.msg()})')
	}
	store.reconcile_goal_task_operation(operation_id, if status == 'cancelled' {
		.uncertain
	} else {
		.failed
	}) or {
		eprintln('veasel: unable to reconcile goal task operation (${err.msg()})')
	}
	facts_registry.finish(id)
	store.cleanup_unstarted_subagent_workspaces()
}

// visible_failed_turn keeps any text already streamed and puts the public
// error on its own line, so a failed prompt remains readable in history.
fn visible_failed_turn(streamed string, public_error string) string {
	if streamed.len == 0 {
		return public_error
	}
	if streamed.ends_with('\n') {
		return streamed + public_error
	}
	return streamed + '\n' + public_error
}

fn session_turn_failure(message string) (string, string) {
	if message == 'cancelled' {
		return 'cancelled', 'Turn cancelled.'
	}
	if message == 'empty_response' {
		return 'failed', 'The model returned an empty response. Retry; if this repeats, check provider and model compatibility.'
	}
	if message == 'deadline_exceeded' || message.contains('deadline exceeded') {
		return 'failed', 'The assistant turn exceeded its time limit.'
	}
	if message == 'idle_timeout' {
		return 'failed', 'The assistant turn timed out due to inactivity.'
	}
	if message == 'provider_busy' {
		return 'failed', 'Model provider is at capacity; retry shortly.'
	}
	if message == 'plugin_mcp_busy' {
		return 'failed', 'MCP plugin runtime is at capacity; retry shortly.'
	}
	if message == 'app_shutting_down' {
		return 'cancelled', 'The server is shutting down.'
	}
	if message.starts_with('governance circuit breaker tripped') {
		return 'failed', message
	}
	// Configuration can change between the submit-time guard and turn
	// execution (key cleared, profile removed). These internal strings are
	// generated only by model_settings/provider code, never by provider
	// response text, so matching them cannot leak anything untrusted.
	if message == 'model is not configured' || message == no_model_configured_message {
		return 'failed', 'No model is configured yet. Connect a provider and pick a model, then try again.'
	}
	if message.starts_with('model credentials are not configured') {
		return 'failed', 'Model credentials are not configured. Add the provider API key and try again.'
	}
	if message == 'unsupported model provider' {
		return 'failed', 'The configured model provider is not supported. Pick a different provider and try again.'
	}
	// Provider HTTP failures name the status so a wrong key or bad model ID
	// is diagnosable from the transcript alone. The public text is built
	// from the numeric status only; provider response text never passes
	// through, so nothing untrusted (or secret) can leak here.
	if status := provider_http_status_from_error(message) {
		return 'failed', public_provider_http_failure(status)
	}
	// Connection-level failures (refused, reset, DNS/dial errors) mean the
	// endpoint never answered; say so instead of the generic fallback. The
	// internal message carries socket addresses and errno prose, so only
	// the classified kind is surfaced, never the raw text.
	if message.to_lower().contains('response body ended early') {
		return 'failed', 'Model provider connection dropped before the response completed; retry shortly.'
	}
	// V's HTTP client reports socket read deadlines as "net: op timed out".
	// Keep the transport details private while distinguishing a stalled
	// provider response from an unknown assistant failure.
	if message.to_lower().contains('net: op timed out') {
		return 'failed', 'Model provider timed out before the response completed; retry shortly or check the provider service.'
	}
	if _ := provider_socket_errno_from_error(message) {
		return 'failed', 'Could not reach the model provider endpoint. Check the provider base URL and that the service is running, then try again.'
	}
	if message.contains('dial_tcp failed') {
		return 'failed', 'Could not reach the model provider endpoint. Check the provider base URL and that the service is running, then try again.'
	}
	// Installed-CLI providers report exhausted quota/balance and missing
	// sign-in as free-form error text (measured: OpenCode "Insufficient
	// balance...", Codex "You've hit your usage limit...", Claude spend
	// limit). Classify by keyword only — provider text carries billing
	// URLs and account ids that must never reach the transcript.
	lower := message.to_lower()
	if lower.contains('insufficient balance') || lower.contains('usage limit') || lower.contains('spend limit') || lower.contains('quota') {
		return 'failed', 'The installed CLI provider reports its usage or spending limit is exhausted. Check the provider account or pick another provider/model, then try again.'
	}
	if lower.contains('authentication required') || lower.contains('not authenticated') || lower.contains('please log in') || lower.contains('login required') {
		return 'failed', 'The installed CLI provider is not signed in. Run its login command in a terminal, then try again.'
	}
	return 'failed', 'The assistant turn failed.'
}

fn public_provider_http_failure(status int) string {
	return match status {
		401 {
			'Model provider rejected the API key (HTTP 401). Check the saved provider key and try again.'
		}
		403 { 'Model provider denied access (HTTP 403). Check account permissions for this model.' }
		404 {
			'Model provider could not find the model or endpoint (HTTP 404). Check the model ID and provider base URL.'
		}
		408 { 'Model provider request timed out (HTTP 408); retry shortly.' }
		429 { 'Model provider rate-limited the request (HTTP 429); retry shortly.' }
		else {
			if status >= 500 {
				'Model provider request failed (HTTP ${status}); retry shortly.'
			} else {
				'Model provider request failed (HTTP ${status}).'
			}
		}
	}
}

fn (app &App) run_session_message(mut turn_ctx vcontext.Context, id string, session Session,
	input ChatMessageInput, operation_id string, request_deadline time.Time) !ChatExchange {
	mut turn_lock := app.session_turn_lock(id)
	app.acquire_session_turn(mut turn_ctx, id) or {
		return err
	}
	defer {
		turn_lock.post()
	}
	return app.run_session_message_locked(mut turn_ctx, id, session, input, operation_id,
		request_deadline)
}

fn (app &App) run_session_message_locked(mut turn_ctx vcontext.Context, id string, session Session,
	input ChatMessageInput, operation_id string, request_deadline time.Time) !ChatExchange {
	app.activate_turn_operation_idle_watchdog(operation_id)
	mut turn_facts_registry := app.turn_facts
	turn_facts_registry.begin(id)
	effective_deadline := clamp_turn_deadline_with_budget(request_deadline, session.budget,
		time.now())
	model_config := app.model_config_for_chat_input(id, input)!
	user_message := ChatMessage{
		role:    'user'
		content: input.content
	}
	policy := execution_policy_turn_for_session(session, input)
	mut handoff_store := app.store
	prior_operations := handoff_store.list_session_operations(id)!
	mut source_operation := SessionOperation{}
	for prior in prior_operations {
		if prior.id != operation_id && prior.status == 'completed' && prior.provider.len > 0
			&& prior.model.len > 0 {
			source_operation = prior
		}
	}
	if source_operation.id.len > 0
		&& (source_operation.provider != model_config.provider || source_operation.model != model_config.model) {
		handoff_store.persist_context_handoff_retained(id, operation_id, model_config.provider,
			model_config.model, policy, 'parent_turn')!
	}
	is_assistant := session.session_kind == session_kind_veasel_assistant
	if is_assistant {
		mut mutable_app := unsafe { app }
		mutable_app.set_assistant_turn_plan_mode(id, policy.plan_mode
			|| model_config.permission_mode == 'plan')
	}
	defer {
		if is_assistant {
			mut mutable_app := unsafe { app }
			mutable_app.set_assistant_turn_plan_mode(id, false)
		}
	}
	system_message := if is_assistant {
		mut assistant_prompt := veasel_assistant_system_prompt()
		if policy.plan_mode {
			assistant_prompt += '\n\nSession Mode: plan (read-only). Only read-only veasel_* tools are enabled; do not claim to apply mutations.'
		}
		if input.assistant_ui_context.trim_space().len > 0 {
			assistant_prompt += '\n\n' + input.assistant_ui_context.trim_space()
		}
		assistant_prompt
	} else {
		base_system_message := agent_system_message_for_provider(model_config.provider,
			model_config.permission_mode, policy,
			explicit_agent_code_change_request([user_message]))
		if session.system_prompt.trim_space().len > 0 {
			session.system_prompt.trim_space() + '\n\n' + base_system_message
		} else {
			base_system_message
		}
	}
	mut messages := [ChatMessage{
		role:    'system'
		content: system_message
	}]
	mut symbolic_skills := []string{}
	mut skill_context := if policy.isolated || is_assistant {
		SessionSkillContext{}
	} else {
		active_skills := app.store.session_plugin_skills(id) or {
			return error('Unable to read session skills')
		}
		invoked_skills := app.store.take_session_skill_invokes(id) or {
			return error('Unable to read one-shot skill invokes')
		}
		mut turn_skills := active_skills.clone()
		for invoked in invoked_skills {
			if !turn_skills.any(it.plugin_name == invoked.plugin_name
				&& it.skill_name == invoked.skill_name) {
				turn_skills << invoked
			}
		}
		session_for_skills := app.store.get_session(id) or {
			return error('Unable to read session')
		}
		skill_proj_dir := project_directory_for_skills(session_for_skills.directory)
		registry_path := app.store.plugin_links_path()
		resolved_scope := app.resolve_directory_scope(skill_proj_dir)
		for skill_ref in session_for_skills.skills {
			trimmed_ref := skill_ref.trim_space()
			if trimmed_ref.len == 0 {
				continue
			}
			resolved_plugin, resolved_skill := app.resolve_session_turn_skill_ref(registry_path,
				resolved_scope, skill_proj_dir, trimmed_ref)!
			if resolved_plugin.len > 0 && resolved_skill.len > 0 {
				if !turn_skills.any(it.plugin_name == resolved_plugin
					&& it.skill_name == resolved_skill) {
					turn_skills << SessionPluginSkill{
						plugin_name: resolved_plugin
						skill_name:  resolved_skill
					}
				}
			} else {
				symbolic_skills << trimmed_ref
			}
		}
		load_scoped_session_skill_context(app.plugin_directory, registry_path, resolved_scope,
			skill_proj_dir, turn_skills) or {
			return error('Unable to load an enabled plugin skill')
		}
	}
	if skill_context.instructions.len > 0 {
		messages[0] = ChatMessage{
			role:    'system'
			content: messages[0].content + '\n\n' + skill_context.instructions
		}
	}
	if symbolic_skills.len > 0 {
		messages[0] = ChatMessage{
			role:    'system'
			content: messages[0].content + '\n\nConfigured session skills: ' +
				symbolic_skills.join(', ')
		}
	}
	if !is_assistant && !has_veasel_project_context_block(input.content) {
		project_context := app.resolve_session_project_context_for_session_with_query(session,
			input.content)
		inject_universal_project_context_into_messages(mut messages, project_context)
	}
	// Sticky hint-free map on system keeps the prompt-cacheable prefix stable
	// across turns; mention focus (if any) lands on the user message below.
	mut map_cache := app.repository_map_symbol_cache
	if !is_assistant {
		map_result := maybe_attach_repository_map_with_cache(mut messages, session.directory,
			input.content, repository_map_default_budget_bytes, mut map_cache) or {
			return error('Unable to build the workspace repository map')
		}
		if map_result.measurement.injected {
			mut store := app.store
			store.record_session_repository_map(id, operation_id, map_result.measurement,
				map_result.text) or {
				return error('Unable to record repository map event')
			}
		}
	}
	history := app.store.messages_for_session_paginated(id, configured_max_compaction_source_messages()) or {
		return error('Unable to read session messages')
	}
	for turn in history {
		messages << ChatMessage{
			role:    turn.role
			content: turn.content
		}
	}
	messages << user_message
	if !is_assistant {
		volatile_ctx := agent_collect_volatile_context(session.directory)
		if volatile_ctx.git_branch.len > 0 {
			attach_volatile_context_to_user_message(mut messages, volatile_ctx)
		}
		focus_result := maybe_attach_repository_map_focus_with_cache(mut messages, session.directory,
			input.content, repository_map_focus_budget_bytes, mut map_cache) or {
			return error('Unable to build the workspace repository map focus')
		}
		if focus_result.measurement.injected {
			mut focus_store := app.store
			focus_store.record_session_repository_map(id, operation_id, focus_result.measurement,
				focus_result.text) or {
				return error('Unable to record repository map focus event')
			}
		}
	}
	mut delta_buffer := &AssistantDeltaBuffer{
		store:        app.store
		session_id:   id
		operation_id: operation_id
	}
	pre_gov_decision, _ := app.evaluate_live_governance_for_session(session, 0, 0, CircuitBreakerState{
		session_id: id
	}) or {
		CircuitBreakerDecision{}, ?CircuitBreakerEvent(none)
	}
	if pre_gov_decision.tripped && pre_gov_decision.action in ['pause', 'abort', 'escalate_ask'] {
		return error('governance circuit breaker tripped (${pre_gov_decision.reason}): ${pre_gov_decision.detail}')
	}
	on_text_delta := fn [mut delta_buffer] (delta string) ! {
		delta_buffer.append(delta)!
	}
	mut partial_trace_steps := []ATIFStep{}
	result := app.run_workspace_agent_turn_with_model_override(mut turn_ctx, mut messages,
		session.directory, id, operation_id, effective_deadline, mut skill_context, on_text_delta,
		mut partial_trace_steps, input.collect_trace, policy, .regular, model_config) or {
		delta_buffer.close_and_flush() or {
			eprintln('veasel: unable to persist streamed assistant text (${err.msg()})')
		}
		if input.collect_trace && partial_trace_steps.len > 0 {
			app.persist_partial_trace(id, operation_id, partial_trace_steps, err.msg())
		}
		if err.msg() == 'cancelled' && app.is_turn_operation_idle_expired(operation_id) {
			return error('idle_timeout')
		}
		return err
	}
	delta_buffer.close_and_flush() or {
		eprintln('veasel: unable to persist streamed assistant text (${err.msg()})')
		return error('unable to persist streamed assistant response')
	}
	if context_error := turn_context_error(mut turn_ctx) {
		if context_error == 'cancelled' && app.is_turn_operation_idle_expired(operation_id) {
			return error('idle_timeout')
		}
		return error(context_error)
	}
	output := result.output
	mut trace_json := ''
	if input.collect_trace {
		trace_json = encode_atif_trace_with_usage(id, product_version, output.model, result.steps,
			'completed', result.usage) or {
			return error('unable to encode ATIF trajectory')
		}
	}
	visible := app.store.assistant_text_for_operation(id, operation_id) or { output.content }
	assistant_content := if visible.len > 0 { visible } else { output.content }
	if input.output_schema.trim_space().len > 0 {
		validate_json_against_schema(assistant_content, input.output_schema)!
	}
	outcome := derive_turn_outcome('completed', turn_facts_registry.snapshot(id), '')
	persisted := app.store.append_exchange_with_outcome(id, operation_id, input.content,
		assistant_content, output.provider, output.model, trace_json, result.usage, outcome) or {
		return error('unable to persist session messages')
	}
	// A successful model turn advances a linked goal attempt only to verifying.
	// Model completion alone is never acceptance, draft_ready, or succeeded; an
	// independent verifier must later emit a candidate-SHA-bound receipt.
	turn_facts_registry.finish(id)
	mut store := app.store
	store.reconcile_goal_task_operation(operation_id, .verifying) or {
		eprintln('veasel: unable to reconcile successful goal task operation (${err.msg()})')
	}
	app.resume_goal_task_verification_dispatches()
	// Finishing a parent turn cancels any queued children; only clean workspaces
	// that have never been claimed, preserving any child that may have executed.
	store.cleanup_unstarted_subagent_workspaces()
	return ChatExchange{
		messages:              persisted
		provider:              output.provider
		model:                 output.model
		input_tokens:          if result.usage.reported { result.usage.input_tokens } else { 0 }
		output_tokens:         if result.usage.reported { result.usage.output_tokens } else { 0 }
		usage_reported:        result.usage.reported
		cache_read_tokens:     if result.usage.cache_reported {
			result.usage.cache_read_tokens
		} else {
			0
		}
		cache_creation_tokens: if result.usage.cache_reported {
			result.usage.cache_creation_tokens
		} else {
			0
		}
		cache_reported:        result.usage.cache_reported
		reasoning_tokens:      if result.usage.reasoning_reported {
			result.usage.reasoning_tokens
		} else {
			0
		}
		reasoning_reported:    result.usage.reasoning_reported
	}
}

@['/v1/sessions'; get]
pub fn (app &App) list_sessions(mut ctx Context) veb.Result {
	kind := ctx.query['kind'] or { 'workspace' }
	include_children := (ctx.query['include_children'] or { '' }) in ['1', 'true']
	sessions := app.store.list_sessions_by_kind_with_options(kind, include_children) or {
		if err.msg().starts_with('invalid session kind') {
			return json_request_error(mut ctx, err.msg())
		}
		return json_server_error(mut ctx, 'Unable to list sessions')
	}
	return ctx.json(sessions)
}

fn (app &App) resolve_session_turn_skill_ref(registry_path string, resolved_scope ResolvedDirectoryScope, skill_proj_dir string, trimmed_ref string) !(string, string) {
	norm_ref := trimmed_ref.trim_space().to_lower()
	if norm_ref.len == 0 {
		return '', ''
	}
	if slash := norm_ref.index('/') {
		p := norm_ref[..slash].trim_space()
		s := norm_ref[slash + 1..].trim_space()
		app.check_plugin_scope_for_directory(p, skill_proj_dir)!
		_, _ := find_scoped_session_skill(app.plugin_directory, registry_path, resolved_scope,
			skill_proj_dir, p, s) or {
			if err.msg().contains('outside current project scope')
				|| err.msg().contains('requires a public, social-enabled project') {
				return error(err.msg())
			}
			app.check_bare_skill_not_in_out_of_scope_plugin(skill_proj_dir, s)!
			return '', ''
		}
		return p, s
	}
	app.check_plugin_scope_for_directory(norm_ref, skill_proj_dir)!
	mut direct_found := true
	_, _ := find_scoped_session_skill(app.plugin_directory, registry_path, resolved_scope,
		skill_proj_dir, norm_ref, norm_ref) or {
		if err.msg().contains('outside current project scope')
			|| err.msg().contains('requires a public, social-enabled project') {
			return error(err.msg())
		}
		direct_found = false
		'', PluginSkill{}
	}
	if direct_found {
		return norm_ref, norm_ref
	}
	if _, _ := find_scoped_session_skill(app.plugin_directory, registry_path, resolved_scope,
		skill_proj_dir, 'standalone-agents', norm_ref) {
		return 'standalone-agents', norm_ref
	}
	app.check_bare_skill_not_in_out_of_scope_plugin(skill_proj_dir, norm_ref)!
	return '', ''
}

fn (app &App) resolve_session_plugin_agent(directory string, raw_plugin_agent string, caller_prompt string, caller_skills []string) !(string, []string) {
	trimmed := raw_plugin_agent.trim_space()
	if trimmed.len == 0 {
		return caller_prompt, caller_skills
	}
	slash := trimmed.index('/') or {
		return error('plugin_agent must use <plugin_name>/<agent_name> format')
	}
	plugin_name := trimmed[..slash].trim_space()
	agent_name := trimmed[slash + 1..].trim_space()
	if plugin_name.len == 0 || agent_name.len == 0 || agent_name.contains('/') {
		return error('plugin_agent must use <plugin_name>/<agent_name> format')
	}
	app.check_plugin_scope_for_directory(plugin_name.to_lower(), directory)!
	plugin_root, agent, _ := app.find_scoped_plugin_agent(directory, plugin_name, agent_name)!
	agent_body := load_plugin_agent_instructions(plugin_root, agent) or {
		return error('plugin agent instructions could not be safely loaded')
	}
	trimmed_body := agent_body.trim_space()
	if trimmed_body.len > 0 {
		if has_control_or_nul(trimmed_body) {
			return error('plugin agent instructions contain invalid control bytes')
		}
		if contains_secret_like_token(trimmed_body) {
			return error('plugin agent instructions must not contain API keys or secrets')
		}
	}
	trimmed_caller := caller_prompt.trim_space()
	merged_prompt := if trimmed_body.len > 0 && trimmed_caller.len > 0 {
		'${trimmed_body}\n\n${trimmed_caller}'
	} else if trimmed_body.len > 0 {
		trimmed_body
	} else {
		caller_prompt
	}
	if merged_prompt.len > max_person_system_prompt_bytes {
		return error('system_prompt must be 1 to ${max_person_system_prompt_bytes} printable characters')
	}
	mut resolved_skills := caller_skills.clone()
	if agent.skills.len > 0 {
		scoped_catalog := app.plugin_catalog_for_directory(directory) or { PluginCatalog{} }
		for raw_skill in agent.skills {
			trimmed_skill := raw_skill.trim_space()
			if trimmed_skill.len == 0 {
				continue
			}
			skill_name := if s_slash := trimmed_skill.last_index('/') {
				trimmed_skill[s_slash + 1..].trim_space()
			} else {
				trimmed_skill
			}
			if !is_valid_skill_name(skill_name) {
				continue
			}
			mut matched_ref := ''
			for p in scoped_catalog.plugins {
				if p.name == plugin_name {
					if p.skills.any(it.name == skill_name && it.enabled) {
						matched_ref = '${p.name}/${skill_name}'
					}
					break
				}
			}
			if matched_ref.len == 0 {
				for p in scoped_catalog.plugins {
					if p.name == plugin_name {
						continue
					}
					if p.skills.any(it.name == skill_name && it.enabled
						&& !(p.origin == 'standalone' && it.scope == 'project')) {
						matched_ref = '${p.name}/${skill_name}'
						break
					}
				}
			}
			if matched_ref.len > 0 && matched_ref !in resolved_skills && resolved_skills.len < 32 {
				resolved_skills << matched_ref
			}
		}
	}
	return merged_prompt, resolved_skills
}

@['/v1/sessions'; post]
pub fn (app &App) create_session(mut ctx Context) veb.Result {
	raw_fields := json2.decode[map[string]json2.Any](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with title and directory')
	}
	mut plugin_agent := ''
	if pa_val := raw_fields['plugin_agent'] {
		if pa_val is string {
			plugin_agent = pa_val as string
		} else if pa_val !is json2.Null {
			return json_request_error(mut ctx, 'plugin_agent must be a string')
		}
	}
	input := json2.decode[SessionInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with title and directory')
	}
	title := input.title.trim_space()
	if !valid_session_title(title) {
		return json_request_error(mut ctx, 'Title must contain 1 to 200 printable characters without control bytes')
	}
	mut raw_directory := input.directory.trim_space()
	project_id := input.project_id.trim_space().to_lower()
	if project_id.len > 0 {
		ok, err_res := app.authorize_project_access(mut ctx, project_id, false)
		if !ok {
			return err_res
		}
		mut store := app.store
		proj := store.get_universal_project(project_id) or {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'project not found'
			})
		}
		if raw_directory.len == 0 {
			if project_needs_workspace_root(proj) {
				raw_directory = ensure_project_workspace_root(store_data_dir(store), proj) or {
					return json_request_error(mut ctx, 'Unable to prepare project workspace root: ${err.msg()}')
				}
			} else {
				raw_directory = proj.target.trim_space()
			}
		} else {
			_ = store.verify_project_path_access(proj.id, raw_directory, false) or {
				return json_forbidden(mut ctx, err.msg())
			}
		}
	}
	if raw_directory.len == 0 || raw_directory.len > 4096 || raw_directory.contains('\0') {
		return json_request_error(mut ctx, 'Directory must contain 1 to 4096 characters')
	}
	directory := canonical_workspace_root(raw_directory) or {
		return json_request_error(mut ctx, 'Directory must resolve to an existing workspace directory')
	}
	resolved_prompt, resolved_skills := app.resolve_session_plugin_agent(directory, plugin_agent,
		input.system_prompt, input.skills) or {
		msg := err.msg()
		if msg.contains('outside current project scope')
			|| msg.contains('requires a public, social-enabled project')
			|| msg.contains('disabled') {
			return json_conflict_error(mut ctx, msg)
		}
		return json_request_error(mut ctx, msg)
	}
	prefs := app.validate_session_create_preferences(SessionInput{
		title:              title
		directory:          directory
		preferred_provider: input.preferred_provider
		preferred_model:    input.preferred_model
		permission_mode:    input.permission_mode
		reasoning_effort:   input.reasoning_effort
		confirm_bypass:     input.confirm_bypass
		person_id:          input.person_id
		harness:            input.harness
		custom_command:     input.custom_command
		cli_flags:          input.cli_flags
		system_prompt:      resolved_prompt
		permissions:        input.permissions
		skills:             resolved_skills
		mcp_servers:        input.mcp_servers
		budget:             input.budget
	}) or {
		msg := err.msg()
		if msg.contains('does not support permission mode') || msg.contains('not launchable')
			|| msg.contains('unavailable') || msg.contains('blocked') {
			return json_conflict_error(mut ctx, msg)
		}
		return json_request_error(mut ctx, msg)
	}
	session := app.store.create_session(prefs) or {
		eprintln('veasel: create session failed: ${err}')
		return json_server_error(mut ctx, 'Unable to create session')
	}
	ctx.res.set_status(.created)
	return ctx.json(session)
}

@['/v1/sessions/:id/fork'; post]
pub fn (app &App) fork_session(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_384 {
		return json_request_error(mut ctx, 'Fork request exceeds the 16 KiB limit')
	}
	trimmed_body := ctx.req.data.trim_space()
	mut store := app.store
	if existing := store.get_session(id) {
		if existing.session_kind == session_kind_veasel_assistant {
			return json_request_error(mut ctx, 'veasel_assistant sessions cannot be forked')
		}
	}
	if trimmed_body.len == 0 {
		session := store.fork_session(id) or {
			if err.msg() == 'session not found' {
				ctx.res.set_status(.not_found)
				return ctx.json(APIError{
					error: 'session not found'
				})
			}
			if err.msg() == 'veasel_assistant sessions cannot be forked' {
				return json_request_error(mut ctx, err.msg())
			}
			eprintln('veasel: fork session failed: ${err}')
			return json_server_error(mut ctx, 'Unable to fork session')
		}
		ctx.res.set_status(.created)
		return ctx.json(session)
	}
	input := json2.decode[SessionForkInput](trimmed_body) or {
		return json_request_error(mut ctx, 'Expected optional JSON object with turn_index, label, or checkpoint_id')
	}
	target_turn := if idx := input.turn_index {
		idx
	} else {
		store.session_turn_count(id) or {
			if err.msg() == 'session not found' {
				ctx.res.set_status(.not_found)
				return ctx.json(APIError{
					error: 'session not found'
				})
			}
			eprintln('veasel: fork session turn count failed: ${err}')
			return json_server_error(mut ctx, 'Unable to fork session')
		}
	}
	session := store.fork_session_at_turn_with_checkpoint(id, target_turn, input.label,
		input.checkpoint_id) or {
		msg := err.msg()
		if msg == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		if msg.starts_with('invalid ') {
			return json_request_error(mut ctx, msg)
		}
		eprintln('veasel: fork session at turn failed: ${err}')
		return json_server_error(mut ctx, 'Unable to fork session')
	}
	ctx.res.set_status(.created)
	return ctx.json(session)
}

@['/v1/sessions/:id/tree'; get]
pub fn (app &App) get_session_tree(mut ctx Context, id string) veb.Result {
	mut store := app.store
	tree := store.get_session_tree(id) or {
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		eprintln('veasel: get session tree failed: ${err}')
		return json_server_error(mut ctx, 'Unable to load session tree')
	}
	return ctx.json(tree)
}

@['/v1/sessions/:id/rewind'; post]
pub fn (app &App) rewind_session(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_384 {
		return json_request_error(mut ctx, 'Rewind request exceeds the 16 KiB limit')
	}
	input := json2.decode[SessionRewindInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with turn_index and optional checkpoint_id / restore_checkpoint')
	}
	mut turn_lock := app.session_turn_lock(id)
	if !turn_lock.try_wait() {
		ctx.res.set_status(.conflict)
		return ctx.json(APIError{
			error: 'cannot rewind session while an operation is active'
		})
	}
	defer {
		turn_lock.post()
	}
	mut store := app.store
	result := store.rewind_session(id, input, store.checkpoint_data_dir()) or {
		msg := err.msg()
		if msg == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		if msg.starts_with('cannot rewind ') {
			ctx.res.set_status(.conflict)
			return ctx.json(APIError{
				error: msg
			})
		}
		if msg.starts_with('invalid ') || msg.starts_with('no shadow checkpoint')
			|| msg.starts_with('checkpoint ') || msg.starts_with('workspace directory') {
			return json_request_error(mut ctx, msg)
		}
		eprintln('veasel: rewind session failed: ${err}')
		return json_server_error(mut ctx, 'Unable to rewind session')
	}
	return ctx.json(result)
}

@['/v1/sessions/:id/handoff'; post]
pub fn (app &App) create_session_handoff(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_384 {
		return json_request_error(mut ctx, 'Handoff request exceeds the 16 KiB limit')
	}
	mut input := SessionHandoffCreateInput{}
	trimmed_body := ctx.req.data.trim_space()
	if trimmed_body.len > 0 {
		input = json2.decode[SessionHandoffCreateInput](trimmed_body) or {
			return json_request_error(mut ctx, 'Expected optional JSON object with title, goal, or note')
		}
	}
	if input.title.contains('\0') || input.goal.contains('\0') || input.note.contains('\0')
		|| model_settings_text_has_unsafe_controls(input.title) {
		return json_request_error(mut ctx, 'Handoff fields contain invalid control bytes')
	}
	if input.title.trim_space().len > 0 && !valid_session_title(input.title.trim_space()) {
		return json_request_error(mut ctx, 'Title must contain 1 to 200 printable characters without control bytes')
	}
	mut store := app.store
	response := store.create_handoff_session(id, input) or {
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		eprintln('veasel: create handoff session failed: ${err}')
		return json_server_error(mut ctx, 'Unable to create handoff session')
	}
	ctx.res.set_status(.created)
	return ctx.json(response)
}

fn (app &App) authorize_session_access(mut ctx Context, session Session, require_write bool) (bool, veb.Result) {
	if !enterprise_auth_state().is_self_hosted() || (ctx.is_instance_admin && ctx.org_id == '') {
		return true, veb.no_result()
	}
	if !ctx.authenticated {
		ctx.res.set_status(.forbidden)
		return false, ctx.json(APIError{
			error: 'authentication required to access workspace sessions'
		})
	}
	if ctx.org_role !in ['owner', 'admin', 'member', 'viewer'] {
		ctx.res.set_status(.forbidden)
		return false, ctx.json(APIError{
			error: 'caller role is not permitted to access workspace sessions'
		})
	}
	if require_write && ctx.org_role !in ['owner', 'admin', 'member'] {
		ctx.res.set_status(.forbidden)
		return false, ctx.json(APIError{
			error: 'read-only role cannot modify session'
		})
	}
	scope := resolve_directory_scope(app.store, session.directory)
	if scope.matched && scope.project_id.len > 0 {
		return app.authorize_project_access(mut ctx, scope.project_id, require_write)
	}
	return true, veb.no_result()
}

struct SessionCompactInput {
pub:
	keep_recent ?int @[json: 'keep_recent']
}

@['/v1/sessions/:id/compact'; post]
pub fn (app &App) compact_session(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_384 {
		return json_request_error(mut ctx, 'Compaction request exceeds the 16 KiB limit')
	}
	mut keep_recent := 0
	trimmed_body := ctx.req.data.trim_space()
	if trimmed_body.len > 0 {
		input := json2.decode[SessionCompactInput](trimmed_body) or {
			return json_request_error(mut ctx, 'Expected optional JSON object with keep_recent')
		}
		if kr := input.keep_recent {
			if kr < 1 || kr > 64 {
				return json_request_error(mut ctx, 'keep_recent must be between 1 and 64')
			}
			keep_recent = kr
		}
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	ok, err_res := app.authorize_session_access(mut ctx, session, true)
	if !ok {
		return err_res
	}
	mut turn_lock := app.session_turn_lock(id)
	if !turn_lock.try_wait() {
		return json_conflict_error(mut ctx, 'cannot compact session while an operation is active')
	}
	defer {
		turn_lock.post()
	}
	mut store := app.store
	result := store.compact_session(id, keep_recent, '') or {
		msg := err.msg()
		if msg == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		if msg.starts_with('cannot compact ') {
			return json_conflict_error(mut ctx, msg)
		}
		if msg.starts_with('keep_recent ') {
			return json_request_error(mut ctx, msg)
		}
		eprintln('veasel: compact session failed: ${err}')
		return json_server_error(mut ctx, 'Unable to compact session')
	}
	return ctx.json(result)
}

struct ShadowCheckpointCreateInput {
pub:
	label string @[omitempty]
}

struct ShadowCheckpointPruneInput {
pub:
	keep ?int
}

struct ShadowCheckpointListResponse {
pub:
	workspace   string
	checkpoints []ShadowCheckpointInfo
}

@['/v1/sessions/:id/checkpoints'; get]
pub fn (app &App) list_session_checkpoints(mut ctx Context, id string) veb.Result {
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	ok, err_res := app.authorize_session_access(mut ctx, session, false)
	if !ok {
		return err_res
	}
	mut limit := 20
	if raw_limit := ctx.query['limit'] {
		parsed := strconv.atoi(raw_limit) or {
			return json_request_error(mut ctx, 'limit must be an integer from 1 to 500')
		}
		if parsed < 1 || parsed > 500 {
			return json_request_error(mut ctx, 'limit must be an integer from 1 to 500')
		}
		limit = parsed
	}
	items := list_shadow_checkpoints(app.store.checkpoint_data_dir(), session.directory,
		limit) or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json(ShadowCheckpointListResponse{
		workspace:   session.directory
		checkpoints: items
	})
}

@['/v1/sessions/:id/checkpoints'; post]
pub fn (app &App) create_session_checkpoint(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_384 {
		return json_request_error(mut ctx, 'Checkpoint request exceeds the 16 KiB limit')
	}
	mut label := ''
	trimmed_body := ctx.req.data.trim_space()
	if trimmed_body.len > 0 {
		input := json2.decode[ShadowCheckpointCreateInput](trimmed_body) or {
			return json_request_error(mut ctx, 'Expected optional JSON object with label')
		}
		if input.label.contains('\0') || model_settings_text_has_unsafe_controls(input.label)
			|| !valid_branch_label(input.label.trim_space()) {
			return json_request_error(mut ctx, 'label must be 0 to 200 printable characters without control bytes')
		}
		label = input.label.trim_space()
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	ok, err_res := app.authorize_session_access(mut ctx, session, true)
	if !ok {
		return err_res
	}
	mut turn_lock := app.session_turn_lock(id)
	if !turn_lock.try_wait() {
		return json_conflict_error(mut ctx, 'cannot create checkpoint while a session operation is active')
	}
	defer {
		turn_lock.post()
	}
	mut store := app.store
	store.mu.lock()
	active_ops := store.db.exec_param("SELECT COUNT(*) FROM session_operations WHERE session_id = ? AND status IN ('running', 'cancelling', 'queued')",
		id) or {
		store.mu.unlock()
		return json_server_error(mut ctx, 'Unable to verify active session operations')
	}
	store.mu.unlock()
	if active_ops.len == 1 && active_ops[0].val(0).int() > 0 {
		return json_conflict_error(mut ctx, 'cannot create checkpoint while a session operation is active')
	}
	info := create_shadow_checkpoint(store.checkpoint_data_dir(), session.directory,
		label) or { return json_request_error(mut ctx, err.msg()) }
	ctx.res.set_status(.created)
	return ctx.json(info)
}

@['/v1/sessions/:id/checkpoints/prune'; post]
pub fn (app &App) prune_session_checkpoints(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > 16_384 {
		return json_request_error(mut ctx, 'Checkpoint prune request exceeds the 16 KiB limit')
	}
	mut keep := 20
	trimmed_body := ctx.req.data.trim_space()
	if trimmed_body.len > 0 {
		input := json2.decode[ShadowCheckpointPruneInput](trimmed_body) or {
			return json_request_error(mut ctx, 'Expected optional JSON object with keep')
		}
		if k := input.keep {
			if k < 1 || k > 1000 {
				return json_request_error(mut ctx, 'keep must be between 1 and 1000')
			}
			keep = k
		}
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	ok, err_res := app.authorize_session_access(mut ctx, session, true)
	if !ok {
		return err_res
	}
	mut turn_lock := app.session_turn_lock(id)
	if !turn_lock.try_wait() {
		return json_conflict_error(mut ctx, 'cannot prune checkpoints while a session operation is active')
	}
	defer {
		turn_lock.post()
	}
	mut store := app.store
	store.mu.lock()
	ws_busy := store.has_active_workspace_operation_unlocked(session.directory) or { false }
	store.mu.unlock()
	if ws_busy {
		return json_conflict_error(mut ctx, 'cannot prune workspace checkpoints while an operation is active')
	}
	res := prune_shadow_checkpoints(store.checkpoint_data_dir(), session.directory, keep) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/sessions/:id/checkpoints/:cp_id/restore'; post]
pub fn (app &App) restore_session_checkpoint(mut ctx Context, id string, cp_id string) veb.Result {
	if !valid_shadow_checkpoint_id(cp_id) {
		return json_request_error(mut ctx, 'invalid checkpoint id "${cp_id}" (expected hex SHA)')
	}
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	ok, err_res := app.authorize_session_access(mut ctx, session, true)
	if !ok {
		return err_res
	}
	mut turn_lock := app.session_turn_lock(id)
	if !turn_lock.try_wait() {
		return json_conflict_error(mut ctx, 'cannot restore checkpoint while a session operation is active')
	}
	defer {
		turn_lock.post()
	}
	mut store := app.store
	store.mu.lock()
	ws_busy := store.has_active_workspace_operation_unlocked(session.directory) or { false }
	store.mu.unlock()
	if ws_busy {
		return json_conflict_error(mut ctx, 'cannot restore workspace checkpoint while an operation is active')
	}
	res := restore_shadow_checkpoint(store.checkpoint_data_dir(), session.directory,
		cp_id) or {
		if err.msg().contains('not found') {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/triage'; get]
pub fn (app &App) get_triage_report(mut ctx Context) veb.Result {
	if !(ctx.is_instance_admin || ctx.org_role in ['owner', 'admin']) {
		ctx.res.set_status(.forbidden)
		return ctx.json(APIError{
			error: 'owner or admin role required to run system triage'
		})
	}
	aud := (ctx.query['audience'] or { 'all' }).trim_space().to_lower()
	if aud !in ['all', 'individual', 'team', 'homelab'] {
		return json_request_error(mut ctx, 'audience must be one of all, individual, team, homelab')
	}
	skip_cli := (ctx.query['skip_cli_probes'] or { '' }).trim_space().to_lower() in [
		'1',
		'true',
		'yes',
	]
	data_dir := app.store.checkpoint_data_dir()
	db_path := if app.store.path != '' && app.store.path != ':memory:' {
		app.store.path
	} else {
		''
	}
	report := collect_triage_report(TriageCliOptions{
		data_dir:        data_dir
		db_path:         db_path
		audience:        aud
		skip_cli_probes: skip_cli
		json:            true
	}, TriageEnvInput{})
	return ctx.json(report)
}

const max_eval_http_payload_bytes = 16 * 1024 * 1024
const max_eval_score_files = 200

struct EvalInspectApiInput {
pub:
	session_id string @[json: 'session_id'; omitempty]
	project_id string @[json: 'project_id'; omitempty]
	workspace  string @[omitempty]
	trace_path string @[json: 'trace_path'; omitempty]
	trace_json string @[json: 'trace_json'; omitempty]
}

struct EvalGradeApiInput {
pub:
	session_id              string   @[json: 'session_id'; omitempty]
	project_id              string   @[json: 'project_id'; omitempty]
	workspace               string   @[omitempty]
	trace_path              string   @[json: 'trace_path'; omitempty]
	trace_json              string   @[json: 'trace_json'; omitempty]
	suite_path              string   @[json: 'suite_path'; omitempty]
	suite_json              string   @[json: 'suite_json'; omitempty]
	case_id                 string   @[json: 'case_id'; omitempty]
	require_completed       bool     @[json: 'require_completed'; omitempty]
	required_tools          []string @[json: 'required_tools'; omitempty]
	forbidden_tools         []string @[json: 'forbidden_tools'; omitempty]
	ordered_tools           []string @[json: 'ordered_tools'; omitempty]
	max_steps               ?int     @[json: 'max_steps']
	max_tool_errors         ?int     @[json: 'max_tool_errors']
	max_repeat_tool_calls   ?int     @[json: 'max_repeat_tool_calls']
	max_prompt_tokens       ?int     @[json: 'max_prompt_tokens']
	max_completion_tokens   ?int     @[json: 'max_completion_tokens']
	require_verified_claims bool     @[json: 'require_verified_claims'; omitempty]
}

struct EvalTrialOutcomeApiInput {
pub:
	case_id string @[json: 'case_id']
	passed  bool
}

struct EvalScoreApiInput {
pub:
	session_id        string                     @[json: 'session_id'; omitempty]
	project_id        string                     @[json: 'project_id'; omitempty]
	workspace         string                     @[omitempty]
	paths             []string                   @[omitempty]
	outcomes          []EvalTrialOutcomeApiInput @[omitempty]
	traces            []string                   @[omitempty]
	suite_path        string                     @[json: 'suite_path'; omitempty]
	suite_json        string                     @[json: 'suite_json'; omitempty]
	case_id           string                     @[json: 'case_id'; omitempty]
	k                 ?int
	min_pass_at_k     ?f64 @[json: 'min_pass_at_k']
	min_pass_pow_k    ?f64 @[json: 'min_pass_pow_k']
	promote_threshold ?f64 @[json: 'promote_threshold']
}

struct EvalExportApiInput {
pub:
	session_id string @[json: 'session_id'; omitempty]
	project_id string @[json: 'project_id'; omitempty]
	workspace  string @[omitempty]
	trace_path string @[json: 'trace_path'; omitempty]
	trace_json string @[json: 'trace_json'; omitempty]
	endpoint   string @[omitempty]
	out_path   string @[json: 'out_path'; omitempty]
	out        string @[omitempty]
}

fn eval_http_error_result(mut ctx Context, err_msg string) veb.Result {
	if err_msg.starts_with('forbidden:') {
		ctx.res.set_status(.forbidden)
		return ctx.json(APIError{
			error: err_msg.all_after('forbidden:').trim_space()
		})
	}
	if err_msg.starts_with('not_found:') {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: err_msg.all_after('not_found:').trim_space()
		})
	}
	if err_msg.starts_with('too_large:') {
		ctx.res.set_status(.request_entity_too_large)
		return ctx.json(APIError{
			error: err_msg.all_after('too_large:').trim_space()
		})
	}
	return json_request_error(mut ctx, err_msg)
}

fn (app &App) resolve_eval_registered_workspace(ctx &Context, session_id string, project_id string, workspace string) !string {
	is_sh := enterprise_auth_state().is_self_hosted()
		&& !(ctx.is_instance_admin && ctx.org_id == '')
	if is_sh && (!ctx.authenticated || ctx.org_role !in ['owner', 'admin', 'member', 'viewer']) {
		return error('forbidden: caller role is not permitted to access evals')
	}
	mut store := app.store
	sid := session_id.trim_space()
	if sid.len > 0 {
		sess := store.get_session(sid) or { return error('not_found: session not found') }
		if is_sh {
			scope := resolve_directory_scope(app.store, sess.directory)
			if scope.matched && scope.project_id.len > 0 {
				proj := store.get_universal_project(scope.project_id) or {
					return error('not_found: project not found')
				}
				share := store.get_project_share(proj.id)
				allowed, _ := app.can_view_project_with_role(ctx, proj, share)
				if !allowed {
					return error('forbidden: not authorized to access this project workspace')
				}
			}
		}
		real_ws := canonical_workspace_root(sess.directory) or {
			return error('session workspace directory does not exist')
		}
		return real_ws
	}
	pid := project_id.trim_space()
	if pid.len > 0 {
		proj := store.get_universal_project(pid) or { return error('not_found: project not found') }
		if is_sh {
			share := store.get_project_share(proj.id)
			allowed, _ := app.can_view_project_with_role(ctx, proj, share)
			if !allowed {
				return error('forbidden: not authorized to access this project')
			}
		}
		real_ws := canonical_workspace_root(proj.target) or {
			return error('project workspace directory does not exist')
		}
		return real_ws
	}
	raw_ws := workspace.trim_space()
	if raw_ws.len > 0 {
		real_ws := canonical_workspace_root(raw_ws) or {
			return error('workspace directory does not exist')
		}
		scope := resolve_directory_scope(app.store, real_ws)
		if scope.matched && scope.project_id.len > 0 {
			if is_sh {
				proj := store.get_universal_project(scope.project_id) or {
					return error('not_found: project not found')
				}
				share := store.get_project_share(proj.id)
				allowed, _ := app.can_view_project_with_role(ctx, proj, share)
				if !allowed {
					return error('forbidden: not authorized to access this project workspace')
				}
			}
			return real_ws
		}
		sessions := store.list_sessions() or { []Session{} }
		for sess in sessions {
			if sess.directory.len > 0 && os.is_dir(sess.directory)
				&& os.real_path(sess.directory) == real_ws {
				if is_sh {
					sess_scope := resolve_directory_scope(app.store, sess.directory)
					if sess_scope.matched && sess_scope.project_id.len > 0 {
						proj := store.get_universal_project(sess_scope.project_id) or {
							return error('not_found: project not found')
						}
						share := store.get_project_share(proj.id)
						allowed, _ := app.can_view_project_with_role(ctx, proj, share)
						if !allowed {
							return error('forbidden: not authorized to access this project workspace')
						}
					}
				}
				return real_ws
			}
		}
		return error('forbidden: workspace is not a registered session or project workspace')
	}
	return ''
}

fn eval_resolve_confined_path(real_root string, raw_path string, allow_dir bool) !(string, bool) {
	if real_root.len == 0 {
		return error('session_id, project_id, or registered workspace is required when reading files')
	}
	trimmed := raw_path.trim_space()
	if trimmed.len == 0 || trimmed.len > 4096 || trimmed.contains('\0') {
		return error('eval path must be 1 to 4096 non-NUL characters')
	}
	for segment in trimmed.replace('\\', '/').split('/') {
		if segment == '..' {
			return error('forbidden: path traversal ("..") is not allowed')
		}
	}
	candidate := if os.is_abs_path(trimmed) {
		trimmed
	} else {
		os.join_path(real_root, trimmed)
	}
	if os.is_link(candidate) {
		if !os.exists(candidate) {
			return error('forbidden: dangling symlink escapes or cannot be resolved')
		}
		resolved_link := os.real_path(candidate)
		if !os.is_abs_path(resolved_link) || !path_is_within(real_root, resolved_link) {
			return error('forbidden: symlink escapes registered workspace root')
		}
	}
	if !os.exists(candidate) {
		return error('not_found: target path does not exist')
	}
	real_target := os.real_path(candidate)
	if !os.is_abs_path(real_target) || !path_is_within(real_root, real_target) {
		return error('forbidden: target path escapes registered workspace root')
	}
	if os.is_dir(real_target) {
		if !allow_dir {
			return error('target path must be a regular file, not a directory')
		}
		return real_target, true
	}
	if real_target == real_root {
		return error('target path must be a regular file inside the workspace')
	}
	return real_target, false
}

fn eval_read_confined_regular_file(real_target string, max_bytes int) !string {
	if max_bytes <= 0 {
		return error('too_large: eval input exceeds the 16 MiB limit')
	}
	$if !windows {
		bytes := confined_read_file(real_target, max_bytes) or {
			msg := err.msg()
			if msg.contains('limit') {
				return error('too_large: eval file exceeds the 16 MiB limit')
			}
			if msg.contains('not a regular file') {
				return error('target path is not a regular file')
			}
			if msg.contains('symbolic link') {
				return error('forbidden: target path must not be a symbolic link')
			}
			return error(msg)
		}
		return bytes.bytestr()
	} $else {
		if !os.is_file(real_target) {
			return error('target path is not a regular file')
		}
		size := os.file_size(real_target)
		if size > u64(max_bytes) {
			return error('too_large: eval file exceeds the 16 MiB limit')
		}
		bytes := os.read_bytes(real_target) or { return error('unable to read eval file: ${err}') }
		if bytes.len > max_bytes {
			return error('too_large: eval file exceeds the 16 MiB limit')
		}
		return bytes.bytestr()
	}
}

fn eval_load_trace_input(real_ws string, trace_path string, trace_json string) !(string, string) {
	if trace_path.trim_space().len > 0 {
		real_target, _ := eval_resolve_confined_path(real_ws, trace_path, false)!
		content := eval_read_confined_regular_file(real_target, max_eval_http_payload_bytes)!
		return content, trace_path.trim_space()
	}
	if trace_json.trim_space().len > 0 {
		if trace_json.len > max_eval_http_payload_bytes {
			return error('too_large: trace_json exceeds the 16 MiB limit')
		}
		return trace_json, 'inline'
	}
	return error('trace_path or trace_json is required')
}

@['/v1/evals/inspect'; post]
pub fn (app &App) eval_inspect_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_eval_http_payload_bytes {
		ctx.res.set_status(.request_entity_too_large)
		return ctx.json(APIError{
			error: 'Eval request payload exceeds the 16 MiB limit'
		})
	}
	input := json2.decode[EvalInspectApiInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with trace_path or trace_json')
	}
	real_ws := app.resolve_eval_registered_workspace(&ctx, input.session_id, input.project_id,
		input.workspace) or { return eval_http_error_result(mut ctx, err.msg()) }
	trace_raw, _ := eval_load_trace_input(real_ws, input.trace_path, input.trace_json) or {
		return eval_http_error_result(mut ctx, err.msg())
	}
	summary := parse_atif_trace_summary(trace_raw) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(summary)
}

@['/v1/evals/grade'; post]
pub fn (app &App) eval_grade_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_eval_http_payload_bytes {
		ctx.res.set_status(.request_entity_too_large)
		return ctx.json(APIError{
			error: 'Eval request payload exceeds the 16 MiB limit'
		})
	}
	input := json2.decode[EvalGradeApiInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with trace_path or trace_json')
	}
	real_ws := app.resolve_eval_registered_workspace(&ctx, input.session_id, input.project_id,
		input.workspace) or { return eval_http_error_result(mut ctx, err.msg()) }
	trace_raw, trace_label := eval_load_trace_input(real_ws, input.trace_path, input.trace_json) or {
		return eval_http_error_result(mut ctx, err.msg())
	}
	mut policy := EvalTrajectoryPolicy{
		require_completed:       input.require_completed
		required_tools:          input.required_tools
		forbidden_tools:         input.forbidden_tools
		ordered_tools:           input.ordered_tools
		require_verified_claims: input.require_verified_claims
	}
	if v := input.max_steps {
		policy.max_steps = v
	}
	if v := input.max_tool_errors {
		policy.max_tool_errors = v
	}
	if v := input.max_repeat_tool_calls {
		policy.max_repeat_tool_calls = v
	}
	if v := input.max_prompt_tokens {
		policy.max_prompt_tokens = v
	}
	if v := input.max_completion_tokens {
		policy.max_completion_tokens = v
	}

	mut suite_id := ''
	mut resolved_case := input.case_id.trim_space()
	if input.suite_path.trim_space().len > 0 || input.suite_json.trim_space().len > 0 {
		suite_raw, suite_label := if input.suite_path.trim_space().len > 0 {
			real_suite, _ := eval_resolve_confined_path(real_ws, input.suite_path, false) or {
				return eval_http_error_result(mut ctx, err.msg())
			}
			content := eval_read_confined_regular_file(real_suite, max_eval_http_payload_bytes) or {
				return eval_http_error_result(mut ctx, err.msg())
			}
			content, input.suite_path.trim_space()
		} else {
			if input.suite_json.len > max_eval_http_payload_bytes {
				return eval_http_error_result(mut ctx, 'too_large: suite_json exceeds the 16 MiB limit')
			}
			input.suite_json, 'inline-suite'
		}
		loaded := parse_eval_suite_case(suite_raw, suite_label, resolved_case) or {
			return json_request_error(mut ctx, err.msg())
		}
		suite_id = loaded.suite_id
		resolved_case = loaded.case_id
		mut merged := loaded.policy
		if policy.require_completed {
			merged.require_completed = true
		}
		merged.required_tools << policy.required_tools
		merged.forbidden_tools << policy.forbidden_tools
		if policy.ordered_tools.len > 0 {
			merged.ordered_tools = policy.ordered_tools
		}
		if policy.max_steps >= 0 {
			merged.max_steps = policy.max_steps
		}
		if policy.max_tool_errors >= 0 {
			merged.max_tool_errors = policy.max_tool_errors
		}
		if policy.max_repeat_tool_calls >= 1 {
			merged.max_repeat_tool_calls = policy.max_repeat_tool_calls
		}
		if policy.max_prompt_tokens >= 0 {
			merged.max_prompt_tokens = policy.max_prompt_tokens
		}
		if policy.max_completion_tokens >= 0 {
			merged.max_completion_tokens = policy.max_completion_tokens
		}
		if policy.require_verified_claims {
			merged.require_verified_claims = true
		}
		policy = merged
	}
	summary := parse_atif_trace_summary(trace_raw) or {
		return json_request_error(mut ctx, err.msg())
	}
	report := grade_atif_summary(summary, policy, trace_label, suite_id, resolved_case)
	return ctx.json(report)
}

@['/v1/evals/score'; post]
pub fn (app &App) eval_score_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_eval_http_payload_bytes {
		ctx.res.set_status(.request_entity_too_large)
		return ctx.json(APIError{
			error: 'Eval request payload exceeds the 16 MiB limit'
		})
	}
	input := json2.decode[EvalScoreApiInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with paths, outcomes, or traces')
	}
	if input.paths.len == 0 && input.outcomes.len == 0 && input.traces.len == 0 {
		return json_request_error(mut ctx, 'at least one of paths, outcomes, or traces is required')
	}
	real_ws := app.resolve_eval_registered_workspace(&ctx, input.session_id, input.project_id,
		input.workspace) or { return eval_http_error_result(mut ctx, err.msg()) }

	mut suite_id := 'ad-hoc'
	mut suite_type := 'regression'
	mut suite_k := 1
	mut policy := EvalTrajectoryPolicy{
		require_completed: true
	}
	mut thresholds := EvalSuiteThresholds{}
	mut resolved_case := if input.case_id.trim_space().len > 0 {
		input.case_id.trim_space()
	} else {
		'default'
	}
	if input.suite_path.trim_space().len > 0 || input.suite_json.trim_space().len > 0 {
		suite_raw, suite_label := if input.suite_path.trim_space().len > 0 {
			real_suite, _ := eval_resolve_confined_path(real_ws, input.suite_path, false) or {
				return eval_http_error_result(mut ctx, err.msg())
			}
			content := eval_read_confined_regular_file(real_suite, max_eval_http_payload_bytes) or {
				return eval_http_error_result(mut ctx, err.msg())
			}
			content, input.suite_path.trim_space()
		} else {
			if input.suite_json.len > max_eval_http_payload_bytes {
				return eval_http_error_result(mut ctx, 'too_large: suite_json exceeds the 16 MiB limit')
			}
			input.suite_json, 'inline-suite'
		}
		loaded := parse_eval_suite_case(suite_raw, suite_label, input.case_id.trim_space()) or {
			return json_request_error(mut ctx, err.msg())
		}
		suite_id = loaded.suite_id
		suite_type = loaded.suite_type
		suite_k = loaded.trials
		policy = loaded.policy
		thresholds = loaded.thresholds
		resolved_case = loaded.case_id
	}
	if min_pak := input.min_pass_at_k {
		thresholds = EvalSuiteThresholds{
			...thresholds
			has_pass_at_k_min: true
			pass_at_k_min:     min_pak
		}
	}
	if min_ppk := input.min_pass_pow_k {
		thresholds = EvalSuiteThresholds{
			...thresholds
			has_pass_pow_k_min: true
			pass_pow_k_min:     min_ppk
		}
	}

	mut outcomes := []EvalTrialOutcome{}
	for o in input.outcomes {
		cid := o.case_id.trim_space()
		if cid.len == 0 {
			return json_request_error(mut ctx, 'each trial outcome requires a non-empty case_id')
		}
		outcomes << EvalTrialOutcome{
			case_id: cid
			passed:  o.passed
		}
	}
	for raw_trace in input.traces {
		summary := parse_atif_trace_summary(raw_trace) or {
			return json_request_error(mut ctx, err.msg())
		}
		graded := grade_atif_summary(summary, policy, 'inline', suite_id, resolved_case)
		outcomes << EvalTrialOutcome{
			case_id: resolved_case
			passed:  graded.passed
		}
	}

	mut total_file_bytes := 0
	mut resolved_files := []string{}
	for p in input.paths {
		real_target, is_dir := eval_resolve_confined_path(real_ws, p, true) or {
			return eval_http_error_result(mut ctx, err.msg())
		}
		if is_dir {
			entries := os.ls(real_target) or {
				return json_request_error(mut ctx, 'unable to list directory')
			}
			mut sorted_entries := entries.clone()
			sorted_entries.sort()
			for e in sorted_entries {
				if !e.ends_with('.json') {
					continue
				}
				if resolved_files.len >= max_eval_score_files {
					return json_request_error(mut ctx, 'too many JSON files in score input (max ${max_eval_score_files})')
				}
				child_real, child_is_dir := eval_resolve_confined_path(real_ws, os.join_path(real_target,
					e), false) or { return eval_http_error_result(mut ctx, err.msg()) }
				if !child_is_dir {
					resolved_files << child_real
				}
			}
		} else {
			if resolved_files.len >= max_eval_score_files {
				return json_request_error(mut ctx, 'too many JSON files in score input (max ${max_eval_score_files})')
			}
			resolved_files << real_target
		}
	}
	for file_path in resolved_files {
		remaining_budget := max_eval_http_payload_bytes - total_file_bytes
		raw := eval_read_confined_regular_file(file_path, remaining_budget) or {
			return eval_http_error_result(mut ctx, err.msg())
		}
		total_file_bytes += raw.len
		if parsed := parse_trial_outcomes_json(raw) {
			outcomes << parsed
			continue
		}
		summary := parse_atif_trace_summary(raw) or {
			return json_request_error(mut ctx, err.msg())
		}
		graded := grade_atif_summary(summary, policy, file_path, suite_id, resolved_case)
		outcomes << EvalTrialOutcome{
			case_id: resolved_case
			passed:  graded.passed
		}
	}

	k := if k_val := input.k { k_val } else { suite_k }
	promote_override := if pt := input.promote_threshold { pt } else { -1.0 }
	report := compute_eval_score_report(outcomes, k, suite_id, suite_type, thresholds,
		promote_override) or { return json_request_error(mut ctx, err.msg()) }
	return ctx.json(report)
}

@['/v1/evals/export'; post]
pub fn (app &App) eval_export_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_eval_http_payload_bytes {
		ctx.res.set_status(.request_entity_too_large)
		return ctx.json(APIError{
			error: 'Eval request payload exceeds the 16 MiB limit'
		})
	}
	input := json2.decode[EvalExportApiInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with trace_path or trace_json')
	}
	if input.endpoint.trim_space().len > 0 {
		return json_request_error(mut ctx, 'outbound OTLP endpoint push is disabled on the HTTP API')
	}
	if input.out_path.trim_space().len > 0 || input.out.trim_space().len > 0 {
		return json_request_error(mut ctx, 'server-side file output is disabled on the HTTP API')
	}
	real_ws := app.resolve_eval_registered_workspace(&ctx, input.session_id, input.project_id,
		input.workspace) or { return eval_http_error_result(mut ctx, err.msg()) }
	trace_raw, trace_label := eval_load_trace_input(real_ws, input.trace_path, input.trace_json) or {
		return eval_http_error_result(mut ctx, err.msg())
	}
	payload, report := atif_to_otlp_payload(trace_raw, trace_label) or {
		return json_request_error(mut ctx, err.msg())
	}
	otlp_obj := json2.decode[map[string]json2.Any](payload) or {
		return json_server_error(mut ctx, 'Unable to encode OTLP export payload')
	}
	return ctx.json({
		'trace_path':  json2.Any(report.trace_path)
		'trace_id':    json2.Any(report.trace_id)
		'span_count':  json2.Any(report.span_count)
		'format':      json2.Any(report.format)
		'exported_to': json2.Any('response')
		'otlp':        json2.Any(otlp_obj)
	})
}

fn valid_session_title(title string) bool {
	if title.len == 0 || title.len > 200 {
		return false
	}
	for c in title {
		if c < 32 || c == 127 {
			return false
		}
	}
	return true
}

fn canonical_workspace_root(path string) !string {
	if path.len == 0 || path.len > 4096 || path.contains('\0') {
		return error('invalid workspace directory')
	}
	canonical := os.real_path(path)
	if !os.is_abs_path(canonical) || !os.is_dir(canonical) {
		return error('workspace directory does not exist')
	}
	return canonical
}

@['/v1/sessions/:id'; get]
pub fn (app &App) get_session(mut ctx Context, id string) veb.Result {
	session := app.store.get_session(id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	return ctx.json(session)
}

@['/v1/sessions/:id'; patch]
pub fn (app &App) rename_session(mut ctx Context, id string) veb.Result {
	return app.patch_session(mut ctx, id)
}

struct SessionDeletion {
pub:
	deleted string
}

@['/v1/sessions/:id'; delete]
pub fn (app &App) delete_session(mut ctx Context, id string) veb.Result {
	mut store := app.store
	store.delete_session(id) or {
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		eprintln('veasel: delete session failed: ${err}')
		return json_server_error(mut ctx, 'Unable to delete session')
	}
	return ctx.json(SessionDeletion{
		deleted: id
	})
}

@['/v1/providers/cli'; get]
pub fn (app &App) list_cli_providers(mut ctx Context) veb.Result {
	mut cache := app.cli_provider_cache
	return ctx.json(cache.get(true))
}

@['/v1/providers/cli/quotas'; get]
pub fn (app &App) list_cli_provider_quotas(mut ctx Context) veb.Result {
	return ctx.json(get_provider_cli_quotas())
}

@['/v1/analytics/summary'; get]
pub fn (app &App) read_analytics_summary(mut ctx Context) veb.Result {
	mut store := app.store
	window := ctx.query['window'] or { '7d' }
	summary := store.analytics_summary(window) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(summary)
}

@['/v1/usage'; get]
pub fn (app &App) get_usage(mut ctx Context) veb.Result {
	mut store := app.store
	summary := store.usage_summary() or {
		return json_server_error(mut ctx, 'Unable to read usage summary')
	}
	return ctx.json(summary)
}

@['/v1/sessions/:id/usage'; get]
pub fn (app &App) get_session_usage(mut ctx Context, id string) veb.Result {
	mut store := app.store
	summary := store.session_usage_summary(id) or {
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		return json_server_error(mut ctx, 'Unable to read session usage')
	}
	return ctx.json(summary)
}

@['/v1/sessions/:id/agent-budget'; get]
pub fn (app &App) get_session_agent_budget(mut ctx Context, id string) veb.Result {
	policy := agent_token_budget_policy() or {
		return json_server_error(mut ctx, 'Agent token budget policy is invalid: ${err.msg()}')
	}
	mut store := app.store
	summary := store.agent_token_budget_summary(id, policy) or {
		if err.msg() == 'session not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: 'session not found'
			})
		}
		return json_server_error(mut ctx, 'Unable to read agent token budget summary')
	}
	return ctx.json(summary)
}

@['/v1/events'; get]
pub fn (app &App) event_stream(mut ctx Context) veb.Result {
	after := if raw_last_id := ctx.req.header.get_custom('Last-Event-ID', exact: false) {
		parse_sse_last_event_id(raw_last_id) or {
			return json_request_error(mut ctx, 'Last-Event-ID must be a non-negative integer')
		}
	} else if (ctx.query['since'] or { '' }).trim_space().to_lower() == 'latest' {
		mut st := app.store
		st.latest_event_id()
	} else {
		0
	}
	ctx.takeover_conn()
	spawn stream_events(mut ctx, app.store, after)
	return veb.no_result()
}

// SSE Last-Event-ID is digit-only (no sign, spaces, or leading zeros except "0").
fn parse_sse_last_event_id(raw string) !int {
	if raw.len == 0 {
		return error('Last-Event-ID must be a non-negative integer')
	}
	for c in raw {
		if c < `0` || c > `9` {
			return error('Last-Event-ID must be a non-negative integer')
		}
	}
	if raw.len > 1 && raw[0] == `0` {
		return error('Last-Event-ID must be a non-negative integer')
	}
	return strconv.atoi(raw) or { return error('Last-Event-ID must be a non-negative integer') }
}

const sse_heartbeat_interval = 15 * time.second

fn drain_sse_events(mut stream sse.SSEConnection, store &Store, start_cursor int) !int {
	mut cursor := start_cursor
	for {
		events := store.events_after(cursor) or {
			stream.send_message(event: 'error', data: 'event store unavailable') or {}
			return error('event store unavailable')
		}
		if events.len == 0 {
			break
		}
		for event in events {
			if event.id <= cursor {
				continue
			}
			payload := json2.encode[Event](event)
			stream.send_message(id: event.id.str(), event: event.type, data: payload) or {
				return error('client disconnected')
			}
			cursor = event.id
		}
		if events.len < max_event_stream_page_size {
			break
		}
	}
	return cursor
}

fn stream_events(mut ctx Context, store &Store, start_after int) {
	mut stream := sse.start_connection(mut ctx.Context)
	defer {
		// Give fasthttp worker time to finish detach_conn() before closing the fd
		// so epoll_ctl(DEL) never races with kernel fd reuse on immediate disconnect.
		time.sleep(10 * time.millisecond)
		stream.close()
	}
	mut sub := store.subscribe_events(EventFilter{})
	defer {
		store.unsubscribe_events(sub.id)
	}
	mut cursor := start_after
	mut last_heartbeat := time.now()
	// Initial replay from SQLite after subscribing so no concurrent event is missed.
	cursor = drain_sse_events(mut stream, store, cursor) or { return }
	for {
		mut ev := Event{}
		mut received := false
		select {
			e := <-sub.ch {
				ev = e
				received = true
			}
			sse_heartbeat_interval {
			}
		}
		if sub.is_closed() {
			break
		}
		if !received {
			if time.since(last_heartbeat) >= sse_heartbeat_interval {
				stream.send_message(event: 'heartbeat', data: '{}') or { return }
				last_heartbeat = time.now()
			}
			continue
		}
		overflowed := sub.take_overflow()
		if !overflowed && ev.id > 0 && ev.type.len > 0 && ev.created_at.len > 0
			&& ev.id == cursor + 1 {
			payload := json2.encode[Event](ev)
			stream.send_message(id: ev.id.str(), event: ev.type, data: payload) or { return }
			cursor = ev.id
		} else if ev.id == 0 && ev.type.len > 0 {
			payload := json2.encode[Event](ev)
			stream.send_message(event: ev.type, data: payload) or { return }
		} else if overflowed || (ev.id == 0 && ev.type.len == 0) || ev.id > cursor {
			// Coalesce any already-queued wakeup notifications before querying SQLite
			// so an N-event burst does not trigger N-1 redundant empty queries.
			mut pending := Event{}
			for sub.ch.try_pop(mut pending) == .success {
			}
			_ = sub.take_overflow()
			cursor = drain_sse_events(mut stream, store, cursor) or { return }
		}
		if time.since(last_heartbeat) >= sse_heartbeat_interval {
			stream.send_message(event: 'heartbeat', data: '{}') or { return }
			last_heartbeat = time.now()
		}
	}
}

// --- Native Code Editor Engine HTTP API ---

const max_editor_edit_request_bytes = 2_097_152

struct EditorOpenInput {
pub:
	session_id string @[json: 'session_id']
	path       string
	start_line int @[json: 'start_line'; omitempty]
	end_line   int @[json: 'end_line'; omitempty]
}

struct EditorBufferIDInput {
pub:
	buffer_id string @[json: 'buffer_id']
}

struct EditorEditInput {
pub:
	buffer_id        string @[json: 'buffer_id']
	expected_version ?u64   @[json: 'expected_version']
	edits            []TextEdit
	selections       []SelectionRange @[omitempty]
	primary          int              @[omitempty]
}

struct EditorSaveInput {
pub:
	buffer_id string @[json: 'buffer_id']
	force     bool   @[omitempty]
}

struct EditorCloseResult {
pub:
	closed    bool
	buffer_id string @[json: 'buffer_id']
}

@['/v1/editor/open'; post]
pub fn (app &App) editor_open(mut ctx Context) veb.Result {
	if ctx.req.data.len > 8_192 {
		return json_request_error(mut ctx, 'Editor open request exceeds the size limit')
	}
	input := json2.decode[EditorOpenInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with session_id and path fields')
	}
	session_id := input.session_id.trim_space()
	if session_id.len == 0 {
		return json_request_error(mut ctx, 'session_id is required')
	}
	session := app.store.get_session(session_id) or {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'session not found'
		})
	}
	mut mgr := app.editor_manager
	snapshot := mgr.open_buffer(session.id, session.directory, input.path, input.start_line,
		input.end_line) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut exthost := app.extension_host
	abs_path := os.join_path(session.directory, snapshot.path)
	full_text := if doc_state := mgr.get_full_document_state(snapshot.buffer_id) {
		doc_state.text
	} else if snapshot.start_line == 0 && snapshot.end_line >= snapshot.line_count {
		snapshot.lines.join('\n')
	} else {
		read_editor_text_file(abs_path) or { snapshot.lines.join('\n') }
	}
	exthost.notify_document_opened(session.directory, abs_path, full_text, snapshot.version)
	return ctx.json(snapshot)
}

@['/v1/editor/buffer'; get]
pub fn (app &App) editor_get_buffer(mut ctx Context) veb.Result {
	buffer_id := ctx.query['buffer_id'] or { '' }.trim_space()
	if buffer_id.len == 0 {
		return json_request_error(mut ctx, 'buffer_id query parameter is required')
	}
	start_line := strconv.atoi(ctx.query['start_line'] or { '0' }) or {
		return json_request_error(mut ctx, 'start_line must be an integer')
	}
	end_line := strconv.atoi(ctx.query['end_line'] or { '0' }) or {
		return json_request_error(mut ctx, 'end_line must be an integer')
	}
	mut mgr := app.editor_manager
	snapshot := mgr.get_buffer(buffer_id, start_line, end_line) or {
		if err.msg() == 'editor buffer not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(snapshot)
}

@['/v1/editor/edit'; post]
pub fn (app &App) editor_edit(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_editor_edit_request_bytes {
		return json_request_error(mut ctx, 'Editor edit request exceeds the 2 MiB limit')
	}
	input := json2.decode[EditorEditInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with buffer_id and edits fields')
	}
	buffer_id := input.buffer_id.trim_space()
	if buffer_id.len == 0 {
		return json_request_error(mut ctx, 'buffer_id is required')
	}
	sel := if input.selections.len > 0 {
		s := new_selection(input.selections, input.primary) or {
			return json_request_error(mut ctx, err.msg())
		}
		?Selection(s)
	} else {
		?Selection(none)
	}
	mut mgr := app.editor_manager
	result := mgr.apply_edits(buffer_id, input.expected_version, input.edits, sel) or {
		if err.msg() == 'editor buffer not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		if err.msg().starts_with('editor_version_conflict:') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	app.sync_exthost_buffer_changed(buffer_id)
	return ctx.json(result)
}

@['/v1/editor/undo'; post]
pub fn (app &App) editor_undo(mut ctx Context) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Editor undo request exceeds the size limit')
	}
	input := json2.decode[EditorBufferIDInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with a buffer_id field')
	}
	buffer_id := input.buffer_id.trim_space()
	if buffer_id.len == 0 {
		return json_request_error(mut ctx, 'buffer_id is required')
	}
	mut mgr := app.editor_manager
	result := mgr.undo(buffer_id) or {
		if err.msg() == 'editor buffer not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_server_error(mut ctx, err.msg())
	}
	if result.applied {
		app.sync_exthost_buffer_changed(buffer_id)
	}
	return ctx.json(result)
}

@['/v1/editor/redo'; post]
pub fn (app &App) editor_redo(mut ctx Context) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Editor redo request exceeds the size limit')
	}
	input := json2.decode[EditorBufferIDInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with a buffer_id field')
	}
	buffer_id := input.buffer_id.trim_space()
	if buffer_id.len == 0 {
		return json_request_error(mut ctx, 'buffer_id is required')
	}
	mut mgr := app.editor_manager
	result := mgr.redo(buffer_id) or {
		if err.msg() == 'editor buffer not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_server_error(mut ctx, err.msg())
	}
	if result.applied {
		app.sync_exthost_buffer_changed(buffer_id)
	}
	return ctx.json(result)
}

fn (app &App) sync_exthost_buffer_changed(buffer_id string) {
	mut exthost := app.extension_host
	if !exthost.is_running() {
		return
	}
	mut mgr := app.editor_manager
	if state := mgr.get_full_document_state(buffer_id) {
		if session := app.store.get_session(state.session_id) {
			exthost.notify_document_changed(os.join_path(session.directory, state.path),
				state.text, state.version, state.dirty)
		}
	}
}

@['/v1/editor/save'; post]
pub fn (app &App) editor_save(mut ctx Context) veb.Result {
	if ctx.req.data.len > 4_096 {
		return json_request_error(mut ctx, 'Editor save request exceeds the size limit')
	}
	input := json2.decode[EditorSaveInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected a JSON object with a buffer_id field')
	}
	buffer_id := input.buffer_id.trim_space()
	if buffer_id.len == 0 {
		return json_request_error(mut ctx, 'buffer_id is required')
	}
	mut mgr := app.editor_manager
	result := mgr.save(buffer_id, input.force) or {
		if err.msg() == 'editor buffer not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		if err.msg().starts_with('editor_external_modification:') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	mut exthost := app.extension_host
	if exthost.is_running() {
		if snap := mgr.get_buffer(buffer_id, 0, 1) {
			if session := app.store.get_session(snap.session_id) {
				exthost.notify_document_saved(os.join_path(session.directory, snap.path))
			}
		}
	}
	return ctx.json(result)
}

@['/v1/editor/buffer'; delete]
pub fn (app &App) editor_close_buffer(mut ctx Context) veb.Result {
	mut buffer_id := ctx.query['buffer_id'] or { '' }.trim_space()
	if buffer_id.len == 0 && ctx.req.data.len > 0 && ctx.req.data.len <= 4_096 {
		if input := json2.decode[EditorBufferIDInput](ctx.req.data) {
			buffer_id = input.buffer_id.trim_space()
		}
	}
	if buffer_id.len == 0 {
		return json_request_error(mut ctx, 'buffer_id is required')
	}
	mut mgr := app.editor_manager
	mut closed_abs_path := ''
	mut exthost := app.extension_host
	if exthost.is_running() {
		if snap := mgr.get_buffer(buffer_id, 0, 1) {
			if session := app.store.get_session(snap.session_id) {
				closed_abs_path = os.join_path(session.directory, snap.path)
			}
		}
	}
	mgr.close_buffer(buffer_id) or {
		if err.msg() == 'editor buffer not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_server_error(mut ctx, err.msg())
	}
	if closed_abs_path.len > 0 {
		exthost.notify_document_closed(closed_abs_path)
	}
	return ctx.json(EditorCloseResult{
		closed:    true
		buffer_id: buffer_id
	})
}

@['/v1/projects/config'; get]
pub fn (app &App) get_project_config_route(mut ctx Context) veb.Result {
	raw_path := ctx.query['path'] or {
		ctx.query['directory'] or { ctx.query['repo'] or { '' } }
	}.trim_space()
	if raw_path.len == 0 {
		return json_request_error(mut ctx, 'path query parameter is required')
	}
	loaded := load_project_config(raw_path) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut trusted := false
	if loaded.exists {
		mut store := app.store
		trusted = store.is_project_config_trusted(loaded.repo_root, loaded.sha256) or { false }
	}
	return ctx.json(ProjectConfigResponse{
		ok:          true
		exists:      loaded.exists
		path:        loaded.repo_root
		config_path: loaded.config_path
		sha256:      loaded.sha256
		trusted:     trusted
		has_hooks:   loaded.has_hooks
		config:      loaded.config
	})
}

@['/v1/projects/config/trust'; post]
pub fn (app &App) trust_project_config_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > 16_000 {
		return json_request_error(mut ctx, 'Project config trust request exceeds size limit')
	}
	input := json2.decode[ProjectConfigTrustInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON with path and sha256 fields')
	}
	raw_path := input.path.trim_space()
	if raw_path.len == 0 {
		return json_request_error(mut ctx, 'path is required')
	}
	mut store := app.store
	if input.revoke {
		real_root := os.real_path(raw_path)
		store.revoke_project_config_trust(real_root) or {
			return json_request_error(mut ctx, err.msg())
		}
		return ctx.json(ProjectConfigTrustResponse{
			ok:      true
			path:    real_root
			trusted: false
		})
	}
	loaded := load_project_config(raw_path) or {
		return json_request_error(mut ctx, err.msg())
	}
	if !loaded.exists {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: '.veasel/project.json not found'
		})
	}
	expected_sha := input.sha256.trim_space().to_lower()
	if expected_sha.len == 0 {
		return json_request_error(mut ctx, 'sha256 is required to trust .veasel/project.json')
	}
	if expected_sha != loaded.sha256 {
		return json_conflict_error(mut ctx, 'sha256 mismatch: .veasel/project.json changed (current: ${loaded.sha256})')
	}
	record := store.trust_project_config(loaded.repo_root, loaded.sha256, input.trusted_by) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(ProjectConfigTrustResponse{
		ok:            true
		path:          record.repo_root
		config_sha256: record.config_sha256
		trusted:       true
		trusted_by:    record.trusted_by
		trusted_at:    record.trusted_at
	})
}

// --- Agent Ops Kanban Board & Declarative Issue Wakeups (issue #951) ---

@['/v1/board/issues'; get]
pub fn (app &App) list_board_issues(mut ctx Context) veb.Result {
	return app.handle_list_board_issues(mut ctx)
}

@['/v1/board/issues'; post]
pub fn (app &App) create_board_issue(mut ctx Context) veb.Result {
	return app.handle_create_board_issue(mut ctx)
}

@['/v1/board/wakeups/due'; get]
pub fn (app &App) list_due_board_wakeups(mut ctx Context) veb.Result {
	return app.handle_list_due_board_wakeups(mut ctx)
}

@['/v1/board/issues/:id'; get]
pub fn (app &App) get_board_issue(mut ctx Context, id string) veb.Result {
	return app.handle_get_board_issue(mut ctx, id)
}

@['/v1/board/issues/:id'; patch]
pub fn (app &App) patch_board_issue(mut ctx Context, id string) veb.Result {
	return app.handle_patch_board_issue(mut ctx, id)
}

@['/v1/board/issues/:id'; delete]
pub fn (app &App) delete_board_issue(mut ctx Context, id string) veb.Result {
	return app.handle_delete_board_issue(mut ctx, id)
}

@['/v1/board/issues/:id/comments'; get]
pub fn (app &App) list_board_issue_comments(mut ctx Context, id string) veb.Result {
	return app.handle_list_board_issue_comments(mut ctx, id)
}

@['/v1/board/issues/:id/comments'; post]
pub fn (app &App) create_board_issue_comment(mut ctx Context, id string) veb.Result {
	return app.handle_create_board_issue_comment(mut ctx, id)
}

@['/v1/board/issues/:id/wakeup'; post]
pub fn (app &App) schedule_board_issue_wakeup(mut ctx Context, id string) veb.Result {
	return app.handle_schedule_board_issue_wakeup(mut ctx, id)
}

@['/v1/board/workflows/:project_id'; get]
pub fn (app &App) get_board_workflow(mut ctx Context, project_id string) veb.Result {
	return app.handle_get_board_workflow(mut ctx, project_id)
}

@['/v1/board/workflows/:project_id'; put]
pub fn (app &App) put_board_workflow(mut ctx Context, project_id string) veb.Result {
	return app.handle_put_board_workflow(mut ctx, project_id)
}

@['/v1/board/issues/:id/transition'; post]
pub fn (app &App) transition_board_issue(mut ctx Context, id string) veb.Result {
	return app.handle_transition_board_issue(mut ctx, id)
}

@['/v1/board/issues/:id/trigger-preview'; post]
pub fn (app &App) preview_board_issue_triggers(mut ctx Context, id string) veb.Result {
	return app.handle_preview_board_issue_triggers(mut ctx, id)
}

@['/v1/board/issues/:id/comments/:comment_id/read'; post]
pub fn (app &App) mark_board_issue_comment_read(mut ctx Context, id string, comment_id string) veb.Result {
	return app.handle_mark_board_comment_read(mut ctx, id, comment_id)
}

@['/v1/governance/budgets'; get]
pub fn (app &App) governance_list_budgets(mut ctx Context) veb.Result {
	scope_kind := ctx.query['scope_kind'] or { '' }
	scope_id := ctx.query['scope_id'] or { '' }
	mut store := app.store
	policies := store.list_budget_policies(scope_kind, scope_id) or {
		if err.msg().contains('scope_kind must be') {
			return json_request_error(mut ctx, err.msg())
		}
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(GovernanceBudgetsResponse{
		ok:       true
		policies: policies
	})
}

@['/v1/governance/budgets'; post]
pub fn (app &App) governance_create_budget(mut ctx Context) veb.Result {
	input := decode_budget_policy_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut store := app.store
	policy := store.create_budget_policy(input) or {
		if err.msg().contains('already exists') {
			return json_conflict_error(mut ctx, err.msg())
		}
		if err.msg().contains('must be') || err.msg().contains('is required')
			|| err.msg().contains('cannot exceed') {
			return json_request_error(mut ctx, err.msg())
		}
		return json_server_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(GovernanceBudgetResponse{
		ok:     true
		policy: policy
	})
}

@['/v1/governance/budgets'; put]
pub fn (app &App) governance_update_budget(mut ctx Context) veb.Result {
	input := decode_budget_policy_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut store := app.store
	policy := store.update_budget_policy(input) or {
		if err.msg() == 'budget policy not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		if err.msg().contains('must be') || err.msg().contains('is required')
			|| err.msg().contains('cannot exceed') {
			return json_request_error(mut ctx, err.msg())
		}
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(GovernanceBudgetResponse{
		ok:     true
		policy: policy
	})
}

@['/v1/governance/budgets'; delete]
pub fn (app &App) governance_delete_budget(mut ctx Context) veb.Result {
	mut id := ctx.query['id'] or { '' }.trim_space()
	if id.len == 0 && ctx.req.data.len > 0 && ctx.req.data.len <= 4_096 {
		if input := json2.decode[BudgetPolicyDeleteInput](ctx.req.data) {
			id = input.id.trim_space()
		}
	}
	if id.len == 0 {
		return json_request_error(mut ctx, 'budget policy id is required')
	}
	mut store := app.store
	deleted := store.delete_budget_policy(id) or {
		return json_server_error(mut ctx, err.msg())
	}
	if !deleted {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'budget policy not found'
		})
	}
	return ctx.json(GovernanceBudgetDeleteResponse{
		ok:      true
		deleted: true
		id:      id
	})
}

@['/v1/governance/breakers'; get]
pub fn (app &App) governance_list_breakers(mut ctx Context) veb.Result {
	session_id := ctx.query['session_id'] or { '' }
	include_raw := (ctx.query['include_resolved'] or { '' }).trim_space().to_lower()
	include_resolved := include_raw in ['1', 'true', 'yes']
	mut store := app.store
	events := store.list_circuit_breaker_events(session_id, include_resolved) or {
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(GovernanceBreakersResponse{
		ok:     true
		events: events
	})
}

@['/v1/governance/breakers/:id/resolve'; post]
pub fn (app &App) governance_resolve_breaker(mut ctx Context, id string) veb.Result {
	mut store := app.store
	event := store.resolve_circuit_breaker_event(id) or {
		if err.msg() == 'circuit breaker event not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		if err.msg().contains('is required') {
			return json_request_error(mut ctx, err.msg())
		}
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(GovernanceBreakerEventResponse{
		ok:    true
		event: event
	})
}

@['/v1/world/squads'; get]
pub fn (app &App) world_list_squads(mut ctx Context) veb.Result {
	district := ctx.query['district'] or { '' }
	mut store := app.store
	squads := store.list_world_squads(district) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(WorldSquadsResponse{
		ok:     true
		squads: squads
	})
}

@['/v1/world/squads'; post]
pub fn (app &App) world_create_squad(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_world_request_bytes {
		return json_request_error(mut ctx, 'World squad request exceeds 64 KiB limit')
	}
	input := json2.decode[WorldSquadInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON body for world squad')
	}
	mut store := app.store
	squad := store.create_world_squad(input) or {
		if err.msg() == 'world squad already exists' {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(WorldSquadResponse{
		ok:    true
		squad: squad
	})
}

@['/v1/world/squads'; delete]
pub fn (app &App) world_delete_squad(mut ctx Context) veb.Result {
	id := extract_world_id_from_query_or_body(ctx)
	if id.len == 0 {
		return json_request_error(mut ctx, 'squad id is required')
	}
	return app.world_delete_squad_by_id(mut ctx, id)
}

@['/v1/world/squads/:id'; delete]
pub fn (app &App) world_delete_squad_by_id(mut ctx Context, id string) veb.Result {
	mut store := app.store
	deleted := store.delete_world_squad(id) or {
		return json_request_error(mut ctx, err.msg())
	}
	if !deleted {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'world squad not found'
		})
	}
	return ctx.json(WorldDeleteResponse{
		ok:      true
		deleted: true
		id:      id.trim_space()
	})
}

@['/v1/world/quests'; get]
pub fn (app &App) world_list_quests(mut ctx Context) veb.Result {
	filter := WorldQuestFilter{
		project_id:         ctx.query['project_id'] or { '' }
		district:           ctx.query['district'] or { '' }
		squad_id:           ctx.query['squad_id'] or { '' }
		assignee_preset_id: ctx.query['assignee_preset_id'] or { '' }
		status:             ctx.query['status'] or { '' }
	}
	mut store := app.store
	quests := store.list_world_quests(filter) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(WorldQuestsResponse{
		ok:     true
		quests: quests
	})
}

@['/v1/world/quests'; post]
pub fn (app &App) world_create_quest(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_world_request_bytes {
		return json_request_error(mut ctx, 'World quest request exceeds 64 KiB limit')
	}
	input := json2.decode[WorldQuestInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON body for world quest')
	}
	mut store := app.store
	quest := store.create_world_quest(input) or {
		if err.msg() == 'world quest already exists' {
			return json_conflict_error(mut ctx, err.msg())
		}
		if err.msg() == 'world squad not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(WorldQuestResponse{
		ok:    true
		quest: quest
	})
}

@['/v1/world/quests'; patch]
pub fn (app &App) world_patch_quest(mut ctx Context) veb.Result {
	body_id, patch := decode_world_quest_patch_json(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	id := if body_id.len > 0 { body_id } else { ctx.query['id'] or { '' }.trim_space() }
	if id.len == 0 {
		return json_request_error(mut ctx, 'quest id is required')
	}
	return world_apply_quest_patch(app, mut ctx, id, patch)
}

@['/v1/world/quests/:id'; patch]
pub fn (app &App) world_patch_quest_by_id(mut ctx Context, id string) veb.Result {
	_, patch := decode_world_quest_patch_json(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	return world_apply_quest_patch(app, mut ctx, id, patch)
}

fn world_apply_quest_patch(app &App, mut ctx Context, id string, patch WorldQuestPatch) veb.Result {
	mut store := app.store
	quest := store.update_world_quest(id, patch) or {
		if err.msg() == 'world quest not found' || err.msg() == 'world squad not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(WorldQuestResponse{
		ok:    true
		quest: quest
	})
}

@['/v1/world/quests'; delete]
pub fn (app &App) world_delete_quest(mut ctx Context) veb.Result {
	id := extract_world_id_from_query_or_body(ctx)
	if id.len == 0 {
		return json_request_error(mut ctx, 'quest id is required')
	}
	return app.world_delete_quest_by_id(mut ctx, id)
}

@['/v1/world/quests/:id'; delete]
pub fn (app &App) world_delete_quest_by_id(mut ctx Context, id string) veb.Result {
	mut store := app.store
	deleted := store.delete_world_quest(id) or {
		return json_request_error(mut ctx, err.msg())
	}
	if !deleted {
		ctx.res.set_status(.not_found)
		return ctx.json(APIError{
			error: 'world quest not found'
		})
	}
	return ctx.json(WorldDeleteResponse{
		ok:      true
		deleted: true
		id:      id.trim_space()
	})
}

@['/v1/world/events'; get]
pub fn (app &App) world_list_events(mut ctx Context) veb.Result {
	limit_str := ctx.query['limit'] or { '' }.trim_space()
	limit := if limit_str.len > 0 { limit_str.int() } else { 0 }
	filter := WorldSpatialEventFilter{
		district:   ctx.query['district'] or { '' }
		event_kind: ctx.query['event_kind'] or { '' }
		limit:      limit
	}
	mut store := app.store
	events := store.list_world_spatial_events(filter) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(WorldSpatialEventsResponse{
		ok:     true
		events: events
	})
}

@['/v1/world/events'; post]
pub fn (app &App) world_create_event(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_world_request_bytes {
		return json_request_error(mut ctx, 'World spatial event request exceeds 64 KiB limit')
	}
	input := json2.decode[WorldSpatialEventInput](ctx.req.data) or {
		return json_request_error(mut ctx, 'Expected JSON body for world spatial event')
	}
	mut store := app.store
	ev := store.record_world_spatial_event(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(WorldSpatialEventResponse{
		ok:    true
		event: ev
	})
}

@['/v1/autopilots'; get]
pub fn (app &App) list_autopilots_route(mut ctx Context) veb.Result {
	project_id := ctx.query['project_id'] or { '' }
	trigger_kind := ctx.query['trigger_kind'] or { '' }
	enabled := ctx.query['enabled'] or { '' }
	mut store := app.store
	list := store.list_autopilots(project_id, trigger_kind, enabled) or {
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(AutopilotListResponse{
		autopilots: list
	})
}

@['/v1/autopilots'; post]
pub fn (app &App) create_autopilot_route(mut ctx Context) veb.Result {
	if ctx.req.data.len > max_autopilot_prompt_bytes + 8192 {
		return json_request_error(mut ctx, 'request body too large')
	}
	input := decode_autopilot_create_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut store := app.store
	def, signing_key := store.create_autopilot(input) or {
		return json_request_error(mut ctx, err.msg())
	}
	ctx.res.set_status(.created)
	return ctx.json(AutopilotCreateResponse{
		autopilot:           def
		webhook_signing_key: signing_key
	})
}

@['/v1/autopilots/:id'; get]
pub fn (app &App) get_autopilot_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	def := store.get_autopilot(id) or {
		if err.msg() == 'autopilot not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(def)
}

@['/v1/autopilots/:id'; put]
pub fn (app &App) update_autopilot_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_autopilot_prompt_bytes + 8192 {
		return json_request_error(mut ctx, 'request body too large')
	}
	input := decode_autopilot_update_input(ctx.req.data) or {
		return json_request_error(mut ctx, err.msg())
	}
	mut store := app.store
	def, signing_key := store.update_autopilot(id, input) or {
		if err.msg() == 'autopilot not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(AutopilotCreateResponse{
		autopilot:           def
		webhook_signing_key: signing_key
	})
}

@['/v1/autopilots/:id'; delete]
pub fn (app &App) delete_autopilot_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	store.delete_autopilot(id) or {
		if err.msg() == 'autopilot not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(AutopilotDeleteResponse{
		deleted: true
		id:      id
	})
}

@['/v1/autopilots/:id/trigger'; post]
pub fn (app &App) trigger_autopilot_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_autopilot_webhook_payload_bytes + 4096 {
		return json_request_error(mut ctx, 'request body too large')
	}
	mut input := AutopilotTriggerInput{}
	if ctx.req.data.trim_space().len > 0 {
		input = json2.decode[AutopilotTriggerInput](ctx.req.data) or {
			return json_request_error(mut ctx, 'invalid JSON request body')
		}
	}
	source := if input.trigger_source.trim_space().len > 0 {
		input.trigger_source.trim_space()
	} else {
		'manual'
	}
	res := app.execute_autopilot_trigger(id, source, input.payload, input.session_id) or {
		if err.msg() == 'autopilot not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		if err.msg().starts_with('autopilot_disabled:') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	if res.rate_limited {
		ctx.res.set_status(.too_many_requests)
	}
	return ctx.json(res)
}

@['/v1/autopilots/:id/webhook'; post]
pub fn (app &App) webhook_autopilot_route(mut ctx Context, id string) veb.Result {
	if ctx.req.data.len > max_autopilot_webhook_payload_bytes {
		ctx.res.set_status(.request_entity_too_large)
		return ctx.json(APIError{
			error: 'webhook payload exceeds maximum allowed size (${max_autopilot_webhook_payload_bytes} bytes)'
		})
	}
	mut store := app.store
	def := store.get_autopilot(id) or {
		if err.msg() == 'autopilot not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_server_error(mut ctx, err.msg())
	}
	if !def.has_webhook_secret {
		ctx.res.set_status(.unauthorized)
		return ctx.json(APIError{
			error: 'webhook authentication is not configured for this autopilot'
		})
	}
	if !verify_autopilot_http_webhook(def, ctx.req.header, ctx.req.data, time.utc().unix()) {
		ctx.res.set_status(.unauthorized)
		return ctx.json(APIError{
			error: 'invalid or missing webhook signature'
		})
	}
	event_header := extract_autopilot_event_header(def.source, ctx.req.header, ctx.req.data)
	res := app.execute_autopilot_webhook(id, event_header, ctx.req.data) or {
		if err.msg().starts_with('autopilot_disabled:') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_server_error(mut ctx, err.msg())
	}
	if res.rate_limited {
		ctx.res.set_status(.too_many_requests)
	}
	return ctx.json(res)
}

@['/v1/autopilots/:id/next-runs'; get]
pub fn (app &App) next_runs_autopilot_route(mut ctx Context, id string) veb.Result {
	count := (ctx.query['count'] or { '5' }).int()
	mut store := app.store
	def := store.get_autopilot(id) or {
		if err.msg() == 'autopilot not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_server_error(mut ctx, err.msg())
	}
	mut cron_expr := def.cron_expr
	mut tz := def.timezone
	if cron_expr.len == 0 {
		for t in def.triggers {
			if t.kind == 'cron' && t.cron_expr.len > 0 {
				cron_expr = t.cron_expr
				if t.timezone.len > 0 {
					tz = t.timezone
				}
				break
			}
		}
	}
	if cron_expr.len == 0 {
		return ctx.json(AutopilotNextRunsResponse{
			ok:             true
			autopilot_id:   def.id
			timezone:       if tz.len > 0 { tz } else { 'UTC' }
			jitter_seconds: 0
			next_runs:      []string{}
		})
	}
	runs, jitter := compute_autopilot_next_runs_from(cron_expr, tz, time.utc(), count, def.id) or {
		return json_request_error(mut ctx, err.msg())
	}
	return ctx.json(AutopilotNextRunsResponse{
		ok:             true
		autopilot_id:   def.id
		timezone:       if tz.len > 0 { tz } else { 'UTC' }
		jitter_seconds: jitter
		next_runs:      runs
	})
}

@['/v1/autopilots/:id/runs/:run_id/replay'; post]
pub fn (app &App) replay_autopilot_run_route(mut ctx Context, id string, run_id string) veb.Result {
	res := app.replay_autopilot_run(id, run_id) or {
		if err.msg() == 'autopilot not found' || err.msg() == 'autopilot run not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		if err.msg().starts_with('autopilot_disabled:') {
			return json_conflict_error(mut ctx, err.msg())
		}
		return json_request_error(mut ctx, err.msg())
	}
	if res.rate_limited {
		ctx.res.set_status(.too_many_requests)
	}
	return ctx.json(res)
}

@['/v1/autopilots/:id/rotate-secret'; post]
pub fn (app &App) rotate_autopilot_secret_route(mut ctx Context, id string) veb.Result {
	mut store := app.store
	res := store.rotate_autopilot_webhook_secret(id) or {
		if err.msg() == 'autopilot not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(res)
}

@['/v1/autopilots/:id/runs'; get]
pub fn (app &App) list_autopilot_runs_route(mut ctx Context, id string) veb.Result {
	limit := (ctx.query['limit'] or { '50' }).int()
	mut store := app.store
	runs := store.list_autopilot_runs(id, limit) or {
		if err.msg() == 'autopilot not found' {
			ctx.res.set_status(.not_found)
			return ctx.json(APIError{
				error: err.msg()
			})
		}
		return json_server_error(mut ctx, err.msg())
	}
	return ctx.json(AutopilotRunsResponse{
		autopilot_id: id
		runs:         runs
	})
}

@['/v1/assistant/sessions'; get]
pub fn (app &App) list_assistant_sessions(mut ctx Context) veb.Result {
	return handle_assistant_list_sessions(app, mut ctx)
}

@['/v1/assistant/sessions'; post]
pub fn (app &App) create_assistant_session_endpoint(mut ctx Context) veb.Result {
	return handle_assistant_create_session(app, mut ctx)
}

@['/v1/assistant/sessions/:id'; patch]
pub fn (app &App) patch_assistant_session(mut ctx Context, id string) veb.Result {
	return handle_assistant_patch_session(app, mut ctx, id)
}

@['/v1/assistant/sessions/:id'; delete]
pub fn (app &App) delete_assistant_session(mut ctx Context, id string) veb.Result {
	return handle_assistant_delete_session(app, mut ctx, id)
}

@['/v1/assistant/session'; get]
pub fn (app &App) get_assistant_session(mut ctx Context) veb.Result {
	return handle_assistant_get_session(app, mut ctx)
}

@['/v1/assistant/session/reset'; post]
pub fn (app &App) reset_assistant_session(mut ctx Context) veb.Result {
	return handle_assistant_reset_session(app, mut ctx)
}

@['/v1/assistant/messages'; post]
pub fn (app &App) post_assistant_message(mut ctx Context) veb.Result {
	return handle_assistant_post_message(app, mut ctx)
}

@['/v1/assistant/state'; get]
pub fn (app &App) get_assistant_state(mut ctx Context) veb.Result {
	return handle_assistant_get_state(app, mut ctx)
}

@['/v1/assistant/manifest/sync'; post]
pub fn (app &App) post_assistant_manifest_sync(mut ctx Context) veb.Result {
	return handle_assistant_manifest_sync(app, mut ctx)
}

@['/v1/assistant/tools/execute'; post]
pub fn (app &App) post_assistant_execute_tool(mut ctx Context) veb.Result {
	return handle_assistant_execute_tool(app, mut ctx)
}
