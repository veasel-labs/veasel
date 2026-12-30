// Loopback-only Veasel HTTP client shared by the Solid terminal entry.
// Safety checks match the retired imperative shell: unauthenticated loopback only.

import {
  admitAssistantDelta,
  appendStreamingDelta,
  isAssistantDeltaEvent,
  parseSseBlock,
} from "./stream-events"
import { mergeChatTurns, type ChatTurn } from "./chat-history"
import type { WorkspaceRepositoryMap } from "./repository-map"

export type SessionKind = "workspace" | "veasel_assistant"

export type ApiSession = {
  id: string
  title: string
  directory: string
  created_at: string
  session_kind?: SessionKind
  // Server-persisted choices (epic #689); absent on older backends.
  preferred_provider?: string
  preferred_model?: string
  permission_mode?: string
  reasoning_effort?: string
  prefs_version?: number
  last_provider?: string
  last_model?: string
}

export type SessionPreferencesPatch = {
  expected_prefs_version: number
  preferred_provider?: string
  preferred_model?: string
  permission_mode?: string
  reasoning_effort?: string
}

export type VeaselAssistantState = {
  version: string
  data_dir: string
  manifest_path: string
  manifest_exists: boolean
  manifest_in_sync: boolean
  project_count: number
  repo_count: number
  session_count: number
  group_count: number
  preset_count: number
  automation_count: number
  attention_count: number
  active_provider: string
  active_model: string
  model_ready: boolean
  execution_policy: ExecutionPolicySettingsView
  studios: ApiStudioProfile[]
}

export type AssistantSessionResponse = {
  ok: boolean
  session: ApiSession
  messages: ChatTurn[]
  state: VeaselAssistantState
}

export type AssistantResetResponse = {
  ok: boolean
  session: ApiSession
}

export type AssistantStateResponse = {
  ok: boolean
  state: VeaselAssistantState
}

export type AssistantManifestSyncResponse = {
  ok: boolean
  path: string
  project_groups: number
  projects: number
  presets: number
  automations: number
}

export type SendAssistantMessageInput = {
  content: string
  provider?: string
  model?: string
  permission_mode?: string
  collect_trace?: boolean
  operationId?: string
  turnSignal?: AbortSignal
  preferAsync?: boolean
}

export type SendAssistantMessageResult =
  | { kind: "async"; operationId: string }
  | { kind: "sync"; messages: ChatTurn[]; provider?: string; model?: string }

export type ApiCliDefaultModel = {
  id: string
  name?: string
  supported_efforts?: string[]
}

export type ApiCliProvider = {
  id: string
  name: string
  exec: string
  protocol: string
  installed: boolean
  version: string
  auth_probe_present: boolean
  auth_state: "verified" | "signed-out" | "probe-present" | "probe-missing" | "unknown"
  auth_method?: string
  account_mode?: string
  auth_error?: string
  permission_modes: string[]
  session_resume_verified: boolean
  usage_reporting: string
  launchable?: boolean
  launch_reason?: string
  supported_efforts?: string[]
  default_models?: ApiCliDefaultModel[]
}

export type ModelProfileView = {
  model: string
  base_url: string
  api_key_saved: boolean
  max_output_tokens: number
  reasoning_effort?: string
}

export type ModelProfile = ModelProfileView

export type ModelSettingsInput = {
  provider: string
  model: string
  base_url?: string
  api_key?: string
  clear_api_key?: boolean
  max_output_tokens?: number
  reasoning_effort?: string
}

export type ModelSettingsView = {
  active_provider: string
  active_model?: string
  active_provider_source?: string
  profiles: Record<string, ModelProfileView>
  providers: import("./model-providers").ModelProvider[]
  configured_providers?: string[]
  cli_providers?: ApiCliProvider[]
  model_ready?: boolean
}

export type ExecutionPolicySettingsView = {
  allow_auto_edit: boolean
  allow_autonomous: boolean
  default_policy: "ask" | "auto-edit" | "sandbox-auto"
  effective_allow_auto_edit: boolean
  effective_allow_autonomous: boolean
  env_allow_auto_edit: boolean
  env_allow_autonomous: boolean
}

export type ExecutionPolicySettingsInput = {
  allow_auto_edit?: boolean
  allow_autonomous?: boolean
  default_policy?: "ask" | "auto-edit" | "sandbox-auto"
}

export type RuntimeSettingsView = {
  shell_sandbox_network: "deny" | "allow"
  sandbox_provider: "os" | "docker" | "podman" | "apple-container"
  mcp_stdio_sandbox: "auto" | "off"
  architect_model: string
  editor_model: string
  prompt_caching: boolean
  session_compaction_summarizer: boolean
  parent_token_budget: number
  child_token_budget: number
  parent_cost_budget_usd: number
  child_cost_budget_usd: number
  allow_unpriced_models: boolean
  mcp_lazy_discovery: boolean
  mcp_lazy_threshold: number
  exthost_runtime: "auto" | "bun" | "node" | "disabled"
  include_legacy_user_skill_roots?: boolean
  legacy_skill_sources?: string[]
  effective_shell_sandbox_network: "deny" | "allow"
  effective_sandbox_provider: "os" | "docker" | "podman" | "apple-container"
  effective_mcp_stdio_sandbox: "auto" | "off"
  effective_architect_model: string
  effective_editor_model: string
  effective_prompt_caching: boolean
  effective_session_compaction_summarizer: boolean
  effective_parent_token_budget: number
  effective_child_token_budget: number
  effective_parent_cost_budget_usd: number
  effective_child_cost_budget_usd: number
  effective_allow_unpriced_models: boolean
  effective_mcp_lazy_discovery: boolean
  effective_mcp_lazy_threshold: number
  effective_exthost_runtime: "auto" | "bun" | "node" | "disabled"
  effective_include_legacy_user_skill_roots?: boolean
  effective_legacy_skill_sources?: string[]
  env_overrides: string[]
}

export type RuntimeSettingsInput = {
  shell_sandbox_network?: "deny" | "allow"
  sandbox_provider?: "os" | "docker" | "podman" | "apple-container"
  mcp_stdio_sandbox?: "auto" | "off"
  architect_model?: string
  editor_model?: string
  prompt_caching?: boolean
  session_compaction_summarizer?: boolean
  parent_token_budget?: number
  child_token_budget?: number
  parent_cost_budget_usd?: number
  child_cost_budget_usd?: number
  allow_unpriced_models?: boolean
  mcp_lazy_discovery?: boolean
  mcp_lazy_threshold?: number
  exthost_runtime?: "auto" | "bun" | "node" | "disabled"
  include_legacy_user_skill_roots?: boolean
  legacy_skill_sources?: string[]
}

export type SessionTurnAccepted = {
  operation_id: string
  status: "running"
}

export type SessionTurnCompletion = {
  operation_id?: string
  status?: string
  /** Fact-derived outcome (completed_with_denials, partial, ...); absent on older servers. */
  outcome?: string
  provider?: string
  model?: string
  error?: string
}

export type ApiSessionOperation = {
  id: string
  session_id: string
  status: "queued" | "running" | "cancelling" | "completed" | "failed" | "cancelled" | "uncertain" | string
  provider: string
  model: string
  error: string
  input_tokens?: number
  output_tokens?: number
  usage_reported?: boolean
  cache_read_tokens?: number
  cache_creation_tokens?: number
  cache_reported?: boolean
  reasoning_tokens?: number
  reasoning_reported?: boolean
  created_at: string
  updated_at: string
}

/** Durable child run from GET/POST /v1/sessions/{id}/subagents. */
export type ApiSubagentRun = {
  id: string
  request_id: string
  parent_session_id: string
  parent_operation_id: string
  child_session_id: string
  agent_id: string
  target_provider: string
  target_model: string
  provider: string
  model: string
  depth: number
  status: "queued" | "running" | "completed" | "failed" | "cancelled" | "uncertain"
  result: string
  error: string
  cancel_requested: boolean
  outcome_claimed: boolean
  workspace_ready: boolean
  workspace_started: boolean
  workspace_base_commit: string
  requested_title?: string
  task?: string
  input_tokens?: number
  output_tokens?: number
  usage_reported?: boolean
  cache_read_tokens?: number
  cache_creation_tokens?: number
  cache_reported?: boolean
  reasoning_tokens?: number
  reasoning_reported?: boolean
  /** Actual adapter-authoritative spend reported by the provider, when supplied. */
  reported_cost_usd?: number
  cost_reported?: boolean
}

export type CreateSubagentInput = {
  parent_operation_id?: string
  request_id: string
  agent_id: string
  task: string
  target?: { provider: string; model: string }
  mode?: "async"
  workspace?: string
}

export type ApiGlobalSessionOperation = {
  operation: ApiSessionOperation
  session_title: string
}

export type ApiGlobalOperationsPage = {
  operations: ApiGlobalSessionOperation[]
  next_before?: string
}

export type SendMessageResult =
  | { kind: "async"; operationId: string }
  | { kind: "sync"; messages: ChatTurn[] }

/** Git worktree row from GET /v1/sessions/{id}/workspace/git/worktrees. */
export type ApiGitWorktree = {
  path: string
  head?: string
  branch?: string
  locked: boolean
  missing: boolean
  is_main: boolean
}

export type ApiGitWorktreeCatalog = {
  worktrees: ApiGitWorktree[]
}

export type AddGitWorktreeInput = {
  path: string
  branch?: string
  new_branch?: string
}

export type ApiWorkspaceEditStatus =
  | "pending"
  | "applying"
  | "applied"
  | "rejected"
  | "conflict"
  | "interrupted"

export type ApiGlobalUsageSummary = {
  sessions: number
  completed_turns: number
  reported_turns: number
  input_tokens: number
  output_tokens: number
  usage_reported: boolean
  cache_read_tokens: number
  cache_creation_tokens: number
  cache_reported: boolean
  reasoning_tokens: number
  reasoning_reported: boolean
  allowance_usd: number
  allowance_reported: boolean
  cost: string
  models: ApiGlobalUsageModelSummary[]
}

export type ApiGlobalUsageModelSummary = {
  provider: string
  model: string
  completed_turns: number
  reported_turns: number
  input_tokens: number
  output_tokens: number
  cache_read_tokens: number
  cache_creation_tokens: number
  cache_reported: boolean
  cache_reported_turns: number
  reasoning_tokens: number
  reasoning_reported: boolean
  reasoning_reported_turns: number
  cost: string
}

export type ApiSessionUsageSummary = {
  session_id: string
  completed_turns: number
  reported_turns: number
  input_tokens: number
  output_tokens: number
  usage_reported: boolean
  cache_read_tokens: number
  cache_creation_tokens: number
  cache_reported: boolean
  reasoning_tokens: number
  reasoning_reported: boolean
  allowance_usd: number
  allowance_reported: boolean
  cost: string
}

export type ApiSessionPluginMcpServer = {
  plugin_name: string
  server_name: string
  workspace_write_access?: boolean
}

export type PluginLinkScope = {
  scope?: "global" | "group" | "project" | "social" | string
  group_ids?: string[]
  project_ids?: string[]
  require_social_enabled?: boolean
}

export type ApiPluginAgentSummary = {
  name: string
  description: string
  kind?: string
  tools?: string[]
  skills?: string[]
  model_tier?: string
  effort?: string
  enabled?: boolean
}

export type ApiPluginAgentView = {
  id: string
  plugin_name: string
  name: string
  description: string
  kind?: string
  tools?: string[]
  skills?: string[]
  model_tier?: string
  effort?: string
  scope?: PluginLinkScope
  enabled?: boolean
}

export type ApiPluginAgentCatalog = {
  ok: boolean
  directory: string
  agents: ApiPluginAgentView[]
}

export type ApiPreset = {
  id: string
  name: string
  role?: string
  goal?: string
  system_prompt?: string
  harness?: string
  preferred_provider?: string
  preferred_model?: string
  reasoning_effort?: string
  cli_flags?: string[]
  skills?: string[]
  mcp_servers?: string[]
  execution_policy?: string
  archived?: boolean
  updated_at?: number
}

export type CreateSessionOptions = {
  plugin_agent?: string
  system_prompt?: string
  skills?: string[]
}

export type ApiPluginCatalogEntry = {
  name: string
  skills: Array<{ name: string; description: string; source?: string; scope?: string }>
  mcp_servers?: Array<{ name: string; transport: string }>
  agents?: ApiPluginAgentSummary[]
  origin?: string
  scope?: PluginLinkScope
}

export type ApiPluginLink = {
  name: string
  path: string
  version?: string
  description?: string
  display_name?: string
  skill_count?: number
  mcp_server_count?: number
  agent_count?: number
  scope?: PluginLinkScope
}

export type ApiLibraryEntry = {
  id: string
  version: string
  license: string
  trust: string
  review: string
  installable: boolean
  installable_reason: string
  opt_in_required: boolean
  permissions_summary: string
  installed: boolean
  review_provenance_valid: boolean
}

export type ApiLibraryCatalog = {
  name: string
  entries: ApiLibraryEntry[]
}

export type LibraryInstallOptions = {
  allow_community?: boolean
  accept_dangerous?: boolean
  update?: boolean
}

export type ApiWorkspaceEditSummary = {
  id: string
  path: string
  status: ApiWorkspaceEditStatus
  created_at?: string
  updated_at?: string
}

export type ApiWorkspaceEditProposal = ApiWorkspaceEditSummary & {
  session_id?: string
  diff: string
}

export type ApiSubagentIntegration = {
  member_name?: string
  run_id: string
  status: string
  proposals: ApiWorkspaceEditProposal[]
  conflicts: Array<{ path: string; reason: string }>
}

export type ApiReviewSandboxPreview = {
  mode: string
  will_wrap: boolean
  backend: string
  network?: string
}

export type ApiShellCommandStatus =
  | "pending"
  | "running"
  | "succeeded"
  | "failed"
  | "timed_out"
  | "output_limited"
  | "rejected"
  | "uncertain"

export type ApiShellCommandSummary = {
  id: string
  command: string
  cwd: string
  timeout_seconds: number
  status: ApiShellCommandStatus
  exit_code?: number
  output?: string
  created_at?: string
  updated_at?: string
  sandbox?: ApiReviewSandboxPreview
}

export type ApiMcpToolCallStatus =
  | "pending"
  | "approved"
  | "running"
  | "completed"
  | "rejected"
  | "failed"
  | "cancelled"
  | "uncertain"

export type ApiMcpToolCallSummary = {
  id: string
  operation_id: string
  plugin_name: string
  server_name: string
  tool_name: string
  arguments_bytes?: number
  status: ApiMcpToolCallStatus
  reviewed_at?: string
  created_at?: string
  updated_at?: string
  stdio_sandbox?: ApiReviewSandboxPreview
}

export type ApiMcpToolCallApproval = ApiMcpToolCallSummary & {
  arguments_json: string
}

export type ApiCliToolApproval = {
  id: string
  session_id: string
  request_id: string
  tool_name: string
  input_json: string
  status: "pending" | "approved" | "denied" | "expired"
  created_at: string
  updated_at: string
}

export type ApiTeamworkStatus =
  | "interviewing"
  | "planning"
  | "running"
  | "verifying"
  | "completed"
  | "failed"
  | "cancelled"

export type ApiTeamworkMemberRole =
  | "coordinator"
  | "explorer"
  | "implementer"
  | "reviewer"

export type ApiTeamworkMemberStatus =
  | "queued"
  | "working"
  | "waiting"
  | "completed"
  | "failed"
  | "cancelled"
  | "uncertain"

export type ApiTeamworkTaskStatus =
  | "queued"
  | "running"
  | "verifying"
  | "completed"
  | "failed"
  | "cancelled"
  | "skipped"

export type ApiTeamworkBoardKind =
  | "brief"
  | "status"
  | "checkpoint"
  | "done"
  | "review"
  | "stall"
  | "system"
  | "interview"
  | "answer"

export type ApiTeamworkInterviewOption = {
  label: string
  description?: string
}

export type ApiTeamworkInterviewQuestion = {
  id: string
  header: string
  question: string
  options?: ApiTeamworkInterviewOption[]
  allow_other?: boolean
}

export type ApiTeamworkInterviewAnswer = {
  question_id: string
  answer: string
}

export type ApiTeamworkInterviewState = {
  generating: boolean
  round: number
  max_rounds: number
  ready_to_launch: boolean
  questions: ApiTeamworkInterviewQuestion[]
  answers: ApiTeamworkInterviewAnswer[]
  error?: string
}

export type ApiTeamworkMember = {
  id: string
  team_id: string
  name: string
  role: ApiTeamworkMemberRole | string
  agent_id: string
  subagent_run_id?: string
  task_id?: string
  status: ApiTeamworkMemberStatus | string
  activity?: string
  owned_paths: string[]
  provider?: string
  model?: string
  result_summary?: string
  error?: string
  created_at: string
  updated_at: string
}

export type ApiTeamworkTask = {
  id: string
  team_id: string
  seq: number
  title: string
  description: string
  role: string
  assigned_member?: string
  subagent_run_id?: string
  owned_paths: string[]
  depends_on: string[]
  status: ApiTeamworkTaskStatus | string
  note?: string
  created_at: string
  updated_at: string
}

export type ApiTeamworkBoardPost = {
  id: number
  team_id: string
  seq: number
  author: string
  kind: ApiTeamworkBoardKind | string
  body: string
  refs?: string[]
  created_at: string
}

export type ApiTeamworkRun = {
  id: string
  request_id: string
  session_id: string
  goal: string
  refined_brief: string
  status: ApiTeamworkStatus | string
  phase_label: string
  phase_index: number
  phase_total: number
  skip_interview: boolean
  execution_policy: string
  target_provider?: string
  target_model?: string
  summary?: string
  error?: string
  cancel_requested: boolean
  created_at: string
  updated_at: string
}

export type ApiTeamworkRunSnapshot = {
  run: ApiTeamworkRun
  interview: ApiTeamworkInterviewState
  members: ApiTeamworkMember[]
  tasks: ApiTeamworkTask[]
  board: ApiTeamworkBoardPost[]
}

export type ApiTeamworkListResponse = {
  session_id: string
  active: ApiTeamworkRunSnapshot | null
  runs: ApiTeamworkRun[]
}

export type CreateTeamworkInput = {
  request_id?: string
  prompt: string
  skip_interview?: boolean
  execution_policy?: string
  target?: { provider: string; model: string }
}

export type TeamworkInterviewInput = {
  action: "answer" | "launch" | "skip"
  answers?: ApiTeamworkInterviewAnswer[]
  additional_notes?: string
}

export type ApiTeamworkIntegrateMemberResult = ApiSubagentIntegration & {
  member_name?: string
}

export type ApiTeamworkIntegrateResponse = {
  team_id: string
  results: ApiTeamworkIntegrateMemberResult[]
  total_proposals: number
  total_conflicts: number
}

export type ApiTeamworkSseEvent = {
  type: string
  session_id?: string
  data?: {
    teamwork_id?: string
    teamwork_status?: string
    teamwork_phase?: string
    teamwork_member?: string
    teamwork_task_id?: string
    teamwork_stage?: string
  }
}

export type ApiToolEvent = {
  type: "tool.started" | "tool.finished"
  session_id: string
  operation_id?: string
  call_id: string
  tool_name: string
  tool_kind?: string
  title?: string
  ok?: boolean
  output_preview?: string
  parent_item_id?: string
}

export type ApiSubagentUpdatedEvent = {
  session_id: string
  operation_id?: string
  subagent_run_id: string
  subagent_status: string
  error?: string
  subagent_untrusted?: boolean
}

export type ApiSessionCompactionEvent = {
  session_id: string
  operation_id?: string
  bytes_before?: number
  bytes_after?: number
  token_bound_before?: number
  token_bound_after?: number
  summarized_messages?: number
  kept_messages?: number
  reason?: string
  summary_preview?: string
  summarizer_mode?: string
  usage_reported?: boolean
  input_tokens?: number
  output_tokens?: number
}

export type ApiSessionSteeringEvent = {
  type: "session.steering_queued" | "session.steering_applied"
  session_id: string
  operation_id?: string
  steering_id?: string
  status?: string
  delta?: string
  steering_channel?: string
}

export type EventHandlers = {
  onAssistantDelta?: (delta: string) => void
  onTurnQueued?: (sessionId: string, operationId: string) => void
  onTurnStarted?: (sessionId: string, operationId: string) => void
  onTurnCompleted?: (sessionId: string, completion: SessionTurnCompletion) => void
  onToolStarted?: (event: ApiToolEvent) => void
  onToolFinished?: (event: ApiToolEvent) => void
  onSubagentUpdated?: (event: ApiSubagentUpdatedEvent) => void
  onSessionCompaction?: (event: ApiSessionCompactionEvent) => void
  onSteeringQueued?: (event: ApiSessionSteeringEvent) => void
  onSteeringApplied?: (event: ApiSessionSteeringEvent) => void
  onTeamworkEvent?: (event: ApiTeamworkSseEvent) => void
  onEvent?: (eventType: string) => void
  onReconnect?: () => void
  onConnected?: () => void
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]", "::1"])

/** Resolve VEASEL_API_URL / VEASEL_PORT and reject non-loopback targets. */
export function resolveLoopbackApiBase(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const port = env.VEASEL_PORT ?? "4097"
  const configuredApi = env.VEASEL_API_URL ?? `http://127.0.0.1:${port}`
  const apiUrl = new URL(configuredApi)
  if (
    apiUrl.protocol !== "http:"
    || !LOOPBACK_HOSTS.has(apiUrl.hostname)
    || apiUrl.username !== ""
    || apiUrl.password !== ""
    || apiUrl.pathname !== "/"
    || apiUrl.search !== ""
    || apiUrl.hash !== ""
  ) {
    throw new Error("Veasel TUI only connects to an unauthenticated loopback API")
  }
  return apiUrl.origin
}

// Backend errors are JSON (`{"error": "..."}`); surface that human-readable
// message instead of dumping raw JSON into toasts. Plain-text bodies keep
// their text, empty bodies keep the bare status.
async function httpError(response: Response): Promise<Error> {
  const text = (await response.text()).trim()
  if (text) {
    try {
      const parsed = JSON.parse(text) as { error?: unknown }
      if (typeof parsed.error === "string" && parsed.error) {
        return new Error(`HTTP ${response.status}: ${parsed.error}`)
      }
    } catch {
      // Plain-text body: fall through to the raw text.
    }
    return new Error(`HTTP ${response.status}: ${text}`)
  }
  return new Error(`HTTP ${response.status}`)
}

export class VeaselApiClient {
  readonly base: string
  private readonly signal: AbortSignal

  constructor(base: string, signal: AbortSignal = new AbortController().signal) {
    this.base = base
    this.signal = signal
  }

  async listSessions(): Promise<ApiSession[]> {
    const response = await fetch(`${this.base}/v1/sessions`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSession[]
  }

  async createSession(
    title: string,
    directory: string,
    options?: CreateSessionOptions,
  ): Promise<ApiSession> {
    const body: {
      title: string
      directory: string
      plugin_agent?: string
      system_prompt?: string
      skills?: string[]
    } = { title, directory }
    if (options?.plugin_agent) body.plugin_agent = options.plugin_agent
    if (options?.system_prompt !== undefined) body.system_prompt = options.system_prompt
    if (options?.skills !== undefined) body.skills = options.skills
    const response = await fetch(`${this.base}/v1/sessions`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSession
  }

  async listCliProviders(): Promise<ApiCliProvider[]> {
    const response = await fetch(`${this.base}/v1/providers/cli`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiCliProvider[]
  }

  async updateSessionPreferences(
    sessionId: string,
    patch: SessionPreferencesPatch,
  ): Promise<ApiSession> {
    const body: SessionPreferencesPatch = {
      expected_prefs_version: patch.expected_prefs_version,
    }
    if (patch.preferred_provider !== undefined) body.preferred_provider = patch.preferred_provider
    if (patch.preferred_model !== undefined) body.preferred_model = patch.preferred_model
    if (patch.permission_mode !== undefined) body.permission_mode = patch.permission_mode
    if (patch.reasoning_effort !== undefined) body.reasoning_effort = patch.reasoning_effort
    const response = await fetch(`${this.base}/v1/sessions/${encodeURIComponent(sessionId)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSession
  }

  async updateSessionTarget(
    session: Pick<ApiSession, "id" | "prefs_version">,
    preferredProvider: string,
  ): Promise<ApiSession> {
    return this.updateSessionPreferences(session.id, {
      preferred_provider: preferredProvider,
      preferred_model: "",
      expected_prefs_version: session.prefs_version ?? 0,
    })
  }

  async renameSession(sessionId: string, title: string): Promise<ApiSession> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ title }),
        signal: this.signal,
      },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSession
  }

  async forkSession(sessionId: string): Promise<ApiSession> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/fork`,
      { method: "POST", signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSession
  }

  async deleteSession(sessionId: string): Promise<{ deleted: string }> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}`,
      { method: "DELETE", signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as { deleted: string }
  }

  async listMessages(
    sessionId: string,
    options?: { before?: number | string; limit?: number },
  ): Promise<ChatTurn[]> {
    const params = new URLSearchParams()
    if (options?.before !== undefined) params.set("before", String(options.before))
    if (options?.limit !== undefined) params.set("limit", String(options.limit))
    const query = params.size > 0 ? `?${params}` : ""
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/messages${query}`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ChatTurn[]
  }

  async getHealth(): Promise<{ healthy: boolean; version: string }> {
    const response = await fetch(`${this.base}/v1/health`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { healthy: boolean; version: string }
  }

  async getModelSettings(): Promise<ModelSettingsView> {
    const response = await fetch(`${this.base}/v1/config/model`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ModelSettingsView
  }

  async getExecutionPolicy(): Promise<ExecutionPolicySettingsView> {
    const response = await fetch(`${this.base}/v1/config/execution-policy`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ExecutionPolicySettingsView
  }

  async getRuntimeSettings(): Promise<RuntimeSettingsView> {
    const response = await fetch(`${this.base}/v1/config/runtime`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as RuntimeSettingsView
  }

  async listSubagents(sessionId: string): Promise<ApiSubagentRun[]> {
    const response = await fetch(`${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/subagents`, {
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSubagentRun[]
  }

  async createSubagent(sessionId: string, input: CreateSubagentInput): Promise<ApiSubagentRun> {
    const response = await fetch(`${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/subagents`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSubagentRun
  }

  async getSubagent(sessionId: string, runId: string): Promise<ApiSubagentRun> {
    const response = await fetch(`${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/subagents/${encodeURIComponent(runId)}`, {
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSubagentRun
  }

  async cancelSubagent(sessionId: string, runId: string): Promise<ApiSubagentRun> {
    const response = await fetch(`${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/subagents/${encodeURIComponent(runId)}/cancel`, {
      method: "POST",
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSubagentRun
  }

  async integrateSubagent(sessionId: string, runId: string): Promise<ApiSubagentIntegration> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/subagents/${encodeURIComponent(runId)}/integrate`,
      { method: "POST", signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSubagentIntegration
  }

  async createTeamwork(sessionId: string, input: CreateTeamworkInput): Promise<ApiTeamworkRunSnapshot> {
    const response = await fetch(`${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/teamwork`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiTeamworkRunSnapshot
  }

  async listTeamwork(sessionId: string): Promise<ApiTeamworkListResponse> {
    const response = await fetch(`${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/teamwork`, {
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiTeamworkListResponse
  }

  async getTeamwork(sessionId: string, teamId: string): Promise<ApiTeamworkRunSnapshot> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiTeamworkRunSnapshot
  }

  async submitTeamworkInterview(
    sessionId: string,
    teamId: string,
    input: TeamworkInterviewInput,
  ): Promise<ApiTeamworkRunSnapshot> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}/interview`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
        signal: this.signal,
      },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiTeamworkRunSnapshot
  }

  async cancelTeamwork(sessionId: string, teamId: string): Promise<ApiTeamworkRunSnapshot> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}/cancel`,
      { method: "POST", signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiTeamworkRunSnapshot
  }

  async integrateTeamwork(sessionId: string, teamId: string): Promise<ApiTeamworkIntegrateResponse> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/teamwork/${encodeURIComponent(teamId)}/integrate`,
      { method: "POST", signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiTeamworkIntegrateResponse
  }

  async updateModelSettings(input: ModelSettingsInput): Promise<ModelSettingsView> {
    const response = await fetch(`${this.base}/v1/config/model`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ModelSettingsView
  }

  async updateExecutionPolicy(input: ExecutionPolicySettingsInput): Promise<ExecutionPolicySettingsView> {
    const response = await fetch(`${this.base}/v1/config/execution-policy`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ExecutionPolicySettingsView
  }

  async updateRuntimeSettings(input: RuntimeSettingsInput): Promise<RuntimeSettingsView> {
    const response = await fetch(`${this.base}/v1/config/runtime`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as RuntimeSettingsView
  }

  async listProviderModels(provider: string): Promise<{
    provider: string
    models: import("./model-providers").ModelCatalogEntry[]
  }> {
    const query = new URLSearchParams({ provider })
    const response = await fetch(`${this.base}/v1/config/models?${query}`, {
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as {
      provider: string
      models: import("./model-providers").ModelCatalogEntry[]
    }
  }

  /** Discover models with optional in-body credentials (not persisted by this call). */
  async discoverProviderModels(input: {
    provider: string
    base_url?: string
    api_key?: string
    clear_api_key?: boolean
  }): Promise<{
    provider: string
    models: import("./model-providers").ModelCatalogEntry[]
  }> {
    const response = await fetch(`${this.base}/v1/config/models`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as {
      provider: string
      models: import("./model-providers").ModelCatalogEntry[]
    }
  }

  async getUsage(): Promise<ApiGlobalUsageSummary> {
    const response = await fetch(`${this.base}/v1/usage`, {
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiGlobalUsageSummary
  }

  async getSessionUsage(sessionId: string): Promise<ApiSessionUsageSummary> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/usage`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSessionUsageSummary
  }

  async listSessionOperations(sessionId: string): Promise<ApiSessionOperation[]> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/operations`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSessionOperation[]
  }

  async listGlobalOperations(options: { before?: string; limit?: number; search?: string } = {}): Promise<ApiGlobalOperationsPage> {
    const query = new URLSearchParams()
    if (options.before) query.set("before", options.before)
    if (options.limit !== undefined) query.set("limit", String(options.limit))
    if (options.search?.trim()) query.set("search", options.search.trim())
    const suffix = query.size > 0 ? `?${query}` : ""
    const response = await fetch(`${this.base}/v1/operations${suffix}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiGlobalOperationsPage
  }

  async listSessionMcpServers(sessionId: string): Promise<ApiSessionPluginMcpServer[]> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/mcp-servers`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSessionPluginMcpServer[]
  }

  async setSessionMcpServerTrust(
    sessionId: string,
    pluginName: string,
    serverName: string,
    trusted: boolean,
    workspaceWriteAccess = false,
  ): Promise<ApiSessionPluginMcpServer[]> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/mcp-servers`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          plugin_name: pluginName,
          server_name: serverName,
          trusted,
          workspace_write_access: workspaceWriteAccess,
        }),
        signal: this.signal,
      },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSessionPluginMcpServer[]
  }

  async listConfiguredMcpServers(directory: string): Promise<{
    servers: Array<{
      name: string
      scope?: string
      enabled: boolean
      transport: string
      command?: string
      url_origin?: string
    }>
  }> {
    const query = new URLSearchParams({ directory })
    const response = await fetch(`${this.base}/v1/mcp-servers?${query}`, {
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as {
      servers: Array<{
        name: string
        scope?: string
        enabled: boolean
        transport: string
        command?: string
        url_origin?: string
      }>
    }
  }

  async addConfiguredMcpServer(input: {
    name: string
    transport: "stdio" | "streamable-http"
    command?: string
    args?: string[]
    url?: string
    scope: "user" | "project"
    directory?: string
  }): Promise<{ name: string; transport: string; scope?: string }> {
    const response = await fetch(`${this.base}/v1/mcp-servers`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...input, enabled: true }),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { name: string; transport: string; scope?: string }
  }

  async updateConfiguredMcpServer(name: string, input: {
    enabled: boolean
    scope: "user" | "project"
    directory?: string
  }): Promise<{ name: string; enabled: boolean }> {
    const query = new URLSearchParams()
    if (input.scope === "project") {
      query.set("scope", "project")
      if (input.directory) query.set("directory", input.directory)
    }
    const suffix = query.size ? `?${query}` : ""
    const response = await fetch(`${this.base}/v1/mcp-servers/${encodeURIComponent(name)}${suffix}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: input.enabled }),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { name: string; enabled: boolean }
  }

  async removeConfiguredMcpServer(name: string, scope: "user" | "project", directory?: string): Promise<void> {
    const query = new URLSearchParams()
    if (scope === "project") {
      query.set("scope", "project")
      if (directory) query.set("directory", directory)
    }
    const suffix = query.size ? `?${query}` : ""
    const response = await fetch(`${this.base}/v1/mcp-servers/${encodeURIComponent(name)}${suffix}`, {
      method: "DELETE",
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
  }

  async listPlugins(directory: string): Promise<{ plugins: ApiPluginCatalogEntry[] }> {
    const query = new URLSearchParams({ directory })
    const response = await fetch(`${this.base}/v1/plugins?${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { plugins: ApiPluginCatalogEntry[] }
  }

  async listPluginLinks(): Promise<{
    links: ApiPluginLink[]
    diagnostics?: Array<{ component: string; message: string }>
  }> {
    const response = await fetch(`${this.base}/v1/plugins/links`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as {
      links: ApiPluginLink[]
      diagnostics?: Array<{ component: string; message: string }>
    }
  }

  async addPluginLink(
    path: string,
    replace = false,
    scope?: PluginLinkScope,
  ): Promise<ApiPluginLink> {
    const body: {
      path: string
      replace: boolean
      scope?: string
      group_ids?: string[]
      project_ids?: string[]
      require_social_enabled?: boolean
    } = { path, replace }
    const normalizedScope = scope?.scope?.trim().toLowerCase() ?? ""
    const groupIds = scope?.group_ids?.filter((id) => id.trim().length > 0) ?? []
    const projectIds = scope?.project_ids?.filter((id) => id.trim().length > 0) ?? []
    const requireSocial = Boolean(scope?.require_social_enabled)
    const hasConstraints = groupIds.length > 0 || projectIds.length > 0 || requireSocial
    const isNonDefaultScope = normalizedScope !== "" && normalizedScope !== "global"
    if (scope && (hasConstraints || isNonDefaultScope)) {
      if (normalizedScope) body.scope = normalizedScope
      if (groupIds.length > 0) body.group_ids = groupIds
      if (projectIds.length > 0) body.project_ids = projectIds
      if (requireSocial) body.require_social_enabled = true
    }
    const response = await fetch(`${this.base}/v1/plugins/links`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiPluginLink
  }

  async updatePluginLinkScope(
    name: string,
    scope: PluginLinkScope,
  ): Promise<ApiPluginLink> {
    const normalizedScope = scope.scope?.trim().toLowerCase() || "global"
    const groupIds = scope.group_ids?.filter((id) => id.trim().length > 0) ?? []
    const projectIds = scope.project_ids?.filter((id) => id.trim().length > 0) ?? []
    const body: {
      scope: string
      group_ids?: string[]
      project_ids?: string[]
      require_social_enabled?: boolean
    } = { scope: normalizedScope }
    if (groupIds.length > 0) body.group_ids = groupIds
    if (projectIds.length > 0) body.project_ids = projectIds
    if (scope.require_social_enabled || normalizedScope === "social") {
      body.require_social_enabled = true
    }
    const response = await fetch(`${this.base}/v1/plugins/links/${encodeURIComponent(name)}/scope`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiPluginLink
  }

  async listPluginAgents(directory = ""): Promise<ApiPluginAgentCatalog> {
    const trimmed = directory.trim()
    const query = trimmed ? `?${new URLSearchParams({ directory: trimmed })}` : ""
    const response = await fetch(`${this.base}/v1/plugins/agents${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiPluginAgentCatalog
  }

  async listPresets(includeArchived = false): Promise<{ ok: boolean; presets: ApiPreset[] }> {
    const query = includeArchived ? "?include_archived=true" : ""
    const response = await fetch(`${this.base}/v1/presets${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; presets: ApiPreset[] }
  }

  async removePluginLink(name: string): Promise<void> {
    const response = await fetch(`${this.base}/v1/plugins/links/${encodeURIComponent(name)}`, {
      method: "DELETE",
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
  }

  async listLibraryPlugins(): Promise<ApiLibraryCatalog> {
    const response = await fetch(`${this.base}/v1/plugins/library`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiLibraryCatalog
  }

  async installLibraryPlugin(
    id: string,
    options: LibraryInstallOptions = {},
  ): Promise<ApiPluginLink> {
    const response = await fetch(
      `${this.base}/v1/plugins/library/${encodeURIComponent(id)}/install`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          allow_community: Boolean(options.allow_community),
          accept_dangerous: Boolean(options.accept_dangerous),
          update: Boolean(options.update),
        }),
        signal: this.signal,
      },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiPluginLink
  }

  async removeLibraryPlugin(id: string): Promise<{ removed: string }> {
    const response = await fetch(`${this.base}/v1/plugins/library/${encodeURIComponent(id)}`, {
      method: "DELETE",
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    if (response.status === 204) return { removed: id }
    const text = (await response.text()).trim()
    if (!text) return { removed: id }
    return JSON.parse(text) as { removed: string }
  }

  async getWorkspaceMap(sessionId: string, hint = ""): Promise<WorkspaceRepositoryMap> {
    const query = hint.trim().length > 0 ? `?hint=${encodeURIComponent(hint.trim())}` : ""
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/workspace/map${query}`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as WorkspaceRepositoryMap
  }

  async listSessionSkills(sessionId: string): Promise<Array<{ plugin_name: string; skill_name: string }>> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/skills`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as Array<{ plugin_name: string; skill_name: string }>
  }

  async setSessionSkill(
    sessionId: string,
    pluginName: string,
    skillName: string,
    enabled: boolean,
  ): Promise<Array<{ plugin_name: string; skill_name: string }>> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/skills`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plugin_name: pluginName, skill_name: skillName, enabled }),
        signal: this.signal,
      },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as Array<{ plugin_name: string; skill_name: string }>
  }

  async invokeSessionSkill(
    sessionId: string,
    pluginName: string,
    skillName: string,
  ): Promise<{ plugin_name: string; skill_name: string; pending: Array<{ plugin_name: string; skill_name: string }> }> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/skills/invoke`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ plugin_name: pluginName, skill_name: skillName }),
        signal: this.signal,
      },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as {
      plugin_name: string
      skill_name: string
      pending: Array<{ plugin_name: string; skill_name: string }>
    }
  }

  async listGitWorktrees(sessionId: string): Promise<ApiGitWorktreeCatalog> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/workspace/git/worktrees`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiGitWorktreeCatalog
  }

  async addGitWorktree(
    sessionId: string,
    input: AddGitWorktreeInput,
  ): Promise<ApiGitWorktree> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/workspace/git/worktrees`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(input),
        signal: this.signal,
      },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiGitWorktree
  }

  async listWorkspaceEdits(sessionId: string): Promise<ApiWorkspaceEditSummary[]> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/workspace/edits`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiWorkspaceEditSummary[]
  }

  async getWorkspaceEdit(sessionId: string, editId: string): Promise<ApiWorkspaceEditProposal> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/workspace/edits/${encodeURIComponent(editId)}`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiWorkspaceEditProposal
  }

  async decideWorkspaceEdit(
    sessionId: string,
    editId: string,
    decision: "approve" | "reject",
  ): Promise<{ id: string; status: string }> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/workspace/edits/${encodeURIComponent(editId)}/${decision}`,
      { method: "POST", signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as { id: string; status: string }
  }

  async listWorkspaceCommands(sessionId: string): Promise<ApiShellCommandSummary[]> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/workspace/commands`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiShellCommandSummary[]
  }

  async getWorkspaceCommand(
    sessionId: string,
    commandId: string,
  ): Promise<ApiShellCommandSummary> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/workspace/commands/${encodeURIComponent(commandId)}`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiShellCommandSummary
  }

  async decideWorkspaceCommand(
    sessionId: string,
    commandId: string,
    decision: "approve" | "reject",
  ): Promise<{ id: string; status: string }> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/workspace/commands/${encodeURIComponent(commandId)}/${decision}`,
      { method: "POST", signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as { id: string; status: string }
  }

  async listMcpToolCalls(sessionId: string): Promise<ApiMcpToolCallSummary[]> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/mcp-tool-calls`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiMcpToolCallSummary[]
  }

  async getMcpToolCall(sessionId: string, callId: string): Promise<ApiMcpToolCallApproval> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/mcp-tool-calls/${encodeURIComponent(callId)}`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiMcpToolCallApproval
  }

  async decideMcpToolCall(
    sessionId: string,
    callId: string,
    decision: "approve" | "reject",
  ): Promise<{ id: string; status: string }> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/mcp-tool-calls/${encodeURIComponent(callId)}/${decision}`,
      { method: "POST", signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as { id: string; status: string }
  }

  async listCliToolApprovals(sessionId: string): Promise<ApiCliToolApproval[]> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/cli-approvals`,
      { signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiCliToolApproval[]
  }

  async decideCliToolApproval(
    sessionId: string,
    approvalId: string,
    decision: "approve" | "reject",
  ): Promise<ApiCliToolApproval> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/cli-approvals/${encodeURIComponent(approvalId)}/${decision}`,
      { method: "POST", signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiCliToolApproval
  }

  async sendMessage(
    sessionId: string,
    content: string,
    operationId: string,
    turnSignal?: AbortSignal,
    executionPolicy?: string,
  ): Promise<SendMessageResult> {
    const signal = turnSignal
      ? AbortSignal.any([this.signal, turnSignal])
      : this.signal
    const body: { content: string; execution_policy?: string } = { content }
    if (executionPolicy && executionPolicy !== "ask") {
      body.execution_policy = executionPolicy
    }
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/messages`,
      {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-veasel-operation-id": operationId,
          prefer: "respond-async",
        },
        body: JSON.stringify(body),
        signal,
      },
    )
    if (response.status === 202) {
      const accepted = await response.json() as SessionTurnAccepted
      if (accepted.operation_id !== operationId) {
        throw new Error("Server returned a different operation ID")
      }
      return { kind: "async", operationId }
    }
    if (!response.ok) throw await httpError(response)
    const messages = await this.listMessages(sessionId)
    return { kind: "sync", messages }
  }

  async cancelOperation(sessionId: string, operationId: string): Promise<SessionTurnCompletion> {
    const response = await fetch(
      `${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/operations/${encodeURIComponent(operationId)}/cancel`,
      { method: "POST", signal: this.signal },
    )
    if (!response.ok) throw await httpError(response)
    const result = await response.json() as SessionTurnCompletion
    if (result.operation_id !== operationId
      || !["cancelling", "completed", "failed", "cancelled", "uncertain"].includes(result.status ?? "")) {
      throw new Error("Invalid cancellation response")
    }
    return result
  }

  async consumeEvents(
    handlers: EventHandlers,
    context: {
      activeSessionId: () => string | undefined
      activeTurnId: () => string | undefined
    },
  ): Promise<void> {
    let lastEventId = "0"
    while (!this.signal.aborted) {
      try {
        const response = await fetch(`${this.base}/v1/events`, {
          headers: { "Last-Event-ID": lastEventId, accept: "text/event-stream" },
          signal: this.signal,
        })
        if (!response.ok || !response.body) throw await httpError(response)
        handlers.onConnected?.()
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ""
        while (true) {
          const { done, value } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const blocks = buffer.split(/\r?\n\r?\n/)
          buffer = blocks.pop() ?? ""
          for (const block of blocks) {
            const parsed = parseSseBlock(block)
            if (parsed.id) lastEventId = parsed.id
            const eventType = parsed.event
            if (!eventType || eventType === "heartbeat") continue
            if (!isAssistantDeltaEvent(eventType)) handlers.onEvent?.(eventType)
            if (eventType.startsWith("teamwork.")) {
              try {
                const event = JSON.parse(parsed.data) as {
                  session_id?: string
                  data?: ApiTeamworkSseEvent["data"]
                }
                const activeSessionId = context.activeSessionId()
                if (activeSessionId && event.session_id === activeSessionId) {
                  handlers.onTeamworkEvent?.({
                    type: eventType,
                    session_id: event.session_id,
                    data: event.data,
                  })
                }
              } catch {
                // Malformed payloads are ignored; persisted teamwork state stays authoritative.
              }
            }
            if (eventType === "tool.started" || eventType === "tool.finished") {
              try {
                const event = JSON.parse(parsed.data) as {
                  session_id?: string
                  data?: {
                    operation_id?: string
                    tool_call_id?: string
                    tool_name?: string
                    tool_kind?: string
                    tool_title?: string
                    tool_ok?: boolean
                    tool_output_preview?: string
                    parent_item_id?: string
                    status?: string
                  }
                }
                const activeSessionId = context.activeSessionId()
                if (!activeSessionId || event.session_id !== activeSessionId) continue
                const data = event.data ?? {}
                const toolName = typeof data.tool_name === "string" ? data.tool_name.trim() : ""
                const callId = typeof data.tool_call_id === "string" ? data.tool_call_id.trim() : ""
                if (!toolName && !callId) continue
                const resolvedOk = typeof data.tool_ok === "boolean"
                  ? data.tool_ok
                  : (data.status === "error" || data.status === "failed" ? false : undefined)
                const payload: ApiToolEvent = {
                  type: eventType,
                  session_id: event.session_id,
                  operation_id: data.operation_id,
                  call_id: callId || `${toolName}-${data.operation_id ?? "live"}`,
                  tool_name: toolName || "tool",
                  tool_kind: data.tool_kind,
                  title: data.tool_title,
                  ok: resolvedOk,
                  output_preview: data.tool_output_preview,
                  parent_item_id: data.parent_item_id,
                }
                if (eventType === "tool.started") handlers.onToolStarted?.(payload)
                else handlers.onToolFinished?.(payload)
              } catch {
                // Malformed payloads are ignored.
              }
            }
            if (eventType === "subagent.updated") {
              try {
                const event = JSON.parse(parsed.data) as {
                  session_id?: string
                  data?: {
                    operation_id?: string
                    subagent_run_id?: string
                    subagent_status?: string
                    error?: string
                    subagent_untrusted?: boolean
                  }
                }
                const activeSessionId = context.activeSessionId()
                if (!activeSessionId || event.session_id !== activeSessionId) continue
                const data = event.data ?? {}
                const runId = typeof data.subagent_run_id === "string" ? data.subagent_run_id.trim() : ""
                const subagentStatus = typeof data.subagent_status === "string" ? data.subagent_status.trim() : ""
                if (!runId && !subagentStatus) continue
                handlers.onSubagentUpdated?.({
                  session_id: event.session_id,
                  operation_id: data.operation_id,
                  subagent_run_id: runId || "subagent",
                  subagent_status: subagentStatus || "updated",
                  error: data.error,
                  subagent_untrusted: data.subagent_untrusted,
                })
              } catch {
                // Malformed payloads are ignored.
              }
            }
            if (eventType === "session.compaction") {
              try {
                const event = JSON.parse(parsed.data) as {
                  session_id?: string
                  data?: {
                    operation_id?: string
                    compaction_bytes_before?: number
                    compaction_bytes_after?: number
                    compaction_token_bound_before?: number
                    compaction_token_bound_after?: number
                    compaction_summarized_messages?: number
                    compaction_kept_messages?: number
                    compaction_reason?: string
                    compaction_summary_preview?: string
                    compaction_summarizer_mode?: string
                    compaction_usage_reported?: boolean
                    compaction_input_tokens?: number
                    compaction_output_tokens?: number
                  }
                }
                const activeSessionId = context.activeSessionId()
                if (!activeSessionId || event.session_id !== activeSessionId) continue
                const data = event.data ?? {}
                handlers.onSessionCompaction?.({
                  session_id: event.session_id,
                  operation_id: data.operation_id,
                  bytes_before: data.compaction_bytes_before,
                  bytes_after: data.compaction_bytes_after,
                  token_bound_before: data.compaction_token_bound_before,
                  token_bound_after: data.compaction_token_bound_after,
                  summarized_messages: data.compaction_summarized_messages,
                  kept_messages: data.compaction_kept_messages,
                  reason: data.compaction_reason,
                  summary_preview: data.compaction_summary_preview,
                  summarizer_mode: data.compaction_summarizer_mode,
                  usage_reported: data.compaction_usage_reported,
                  input_tokens: data.compaction_input_tokens,
                  output_tokens: data.compaction_output_tokens,
                })
              } catch {
                // Malformed payloads are ignored.
              }
            }
            if (eventType === "session.steering_queued" || eventType === "session.steering_applied") {
              try {
                const event = JSON.parse(parsed.data) as {
                  session_id?: string
                  data?: {
                    operation_id?: string
                    steering_id?: string
                    status?: string
                    delta?: string
                    steering_channel?: string
                  }
                }
                const activeSessionId = context.activeSessionId()
                if (!activeSessionId || event.session_id !== activeSessionId) continue
                const data = event.data ?? {}
                const payload: ApiSessionSteeringEvent = {
                  type: eventType,
                  session_id: event.session_id,
                  operation_id: data.operation_id,
                  steering_id: data.steering_id,
                  status: data.status,
                  delta: data.delta,
                  steering_channel: data.steering_channel,
                }
                if (eventType === "session.steering_queued") handlers.onSteeringQueued?.(payload)
                else handlers.onSteeringApplied?.(payload)
              } catch {
                // Malformed payloads are ignored.
              }
            }
            if (
              isAssistantDeltaEvent(eventType)
              || eventType === "session.turn_queued"
              || eventType === "session.turn_started"
              || eventType === "session.turn_completed"
            ) {
              try {
                const event = JSON.parse(parsed.data) as {
                  session_id?: string
                  data?: SessionTurnCompletion & { delta?: string; operation_id?: string }
                }
                if (isAssistantDeltaEvent(eventType)) {
                  const delta = admitAssistantDelta({
                    sessionId: event.session_id,
                    activeSessionId: context.activeSessionId(),
                    operationId: event.data?.operation_id,
                    activeTurnId: context.activeTurnId(),
                    delta: event.data?.delta,
                  })
                  if (delta) handlers.onAssistantDelta?.(delta)
                } else if (eventType === "session.turn_completed" && event.session_id) {
                  handlers.onTurnCompleted?.(event.session_id, event.data ?? {})
                } else if (event.session_id && event.data?.operation_id) {
                  if (eventType === "session.turn_queued") {
                    handlers.onTurnQueued?.(event.session_id, event.data.operation_id)
                  } else {
                    handlers.onTurnStarted?.(event.session_id, event.data.operation_id)
                  }
                }
              } catch {
                // Malformed payloads are ignored; persisted history stays authoritative.
              }
            }
          }
        }
        if (!this.signal.aborted) {
          handlers.onReconnect?.()
          await sleep(1200, this.signal)
        }
      } catch {
        if (this.signal.aborted) return
        handlers.onReconnect?.()
        await sleep(1200, this.signal)
      }
    }
  }

  async listStudios(workspace?: string): Promise<{ ok: boolean; studios: ApiStudioProfile[] }> {
    const query = workspace ? `?workspace=${encodeURIComponent(workspace)}` : ""
    const response = await fetch(`${this.base}/v1/studios${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; studios: ApiStudioProfile[] }
  }

  async patchStudio(
    id: string,
    patch: { enabled?: boolean; default_policy?: string; creative_root?: string; workspace?: string },
  ): Promise<{ ok: boolean; studio: ApiStudioProfile }> {
    const response = await fetch(`${this.base}/v1/studios/${encodeURIComponent(id)}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(patch),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; studio: ApiStudioProfile }
  }

  async getStudioDoctor(id = "creative-studio", workspace?: string): Promise<ApiStudioDoctorReport> {
    const query = workspace ? `?workspace=${encodeURIComponent(workspace)}` : ""
    const response = await fetch(`${this.base}/v1/studios/${encodeURIComponent(id)}/doctor${query}`, {
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiStudioDoctorReport
  }

  async listPeople(workspace?: string): Promise<{ ok: boolean; people: ApiPerson[] }> {
    const query = workspace ? `?workspace=${encodeURIComponent(workspace)}` : ""
    const response = await fetch(`${this.base}/v1/people${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; people: ApiPerson[] }
  }

  async createPerson(
    person: ApiPersonCreateInput,
    options?: ApiPersonWriteOptions,
  ): Promise<{ ok: boolean; person: ApiPerson }> {
    const workspace = typeof options === "string" ? options : options?.workspace
    const confirmBypass = Boolean(
      (typeof options === "object" ? options?.confirm_bypass : undefined) ?? person.confirm_bypass,
    )
    const { confirm_bypass: _omit, ...personBody } = person
    const payload = {
      ...(workspace ? { workspace } : {}),
      ...(confirmBypass ? { confirm_bypass: true } : {}),
      person: {
        spec: "agent-toolkit/person@1" as const,
        archived: false,
        ...personBody,
      },
    }
    const response = await fetch(`${this.base}/v1/people`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; person: ApiPerson }
  }

  async updatePerson(
    personId: string,
    person: ApiPersonUpdateInput,
    options?: ApiPersonWriteOptions,
  ): Promise<{ ok: boolean; person: ApiPerson }> {
    const workspace = typeof options === "string" ? options : options?.workspace
    const confirmBypass = Boolean(
      (typeof options === "object" ? options?.confirm_bypass : undefined) ?? person.confirm_bypass,
    )
    const { confirm_bypass: _omit, ...personBody } = person
    const payload = {
      ...(workspace ? { workspace } : {}),
      ...(confirmBypass ? { confirm_bypass: true } : {}),
      person: {
        ...personBody,
        spec: "agent-toolkit/person@1" as const,
        id: personId,
      },
    }
    const response = await fetch(`${this.base}/v1/people/${encodeURIComponent(personId)}`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(payload),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; person: ApiPerson }
  }

  async archivePerson(
    personId: string,
    workspace?: string,
  ): Promise<{ ok: boolean; person: ApiPerson }> {
    const response = await fetch(`${this.base}/v1/people/${encodeURIComponent(personId)}/archive`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(workspace ? { workspace } : {}),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; person: ApiPerson }
  }

  async restorePerson(
    personId: string,
    workspace?: string,
  ): Promise<{ ok: boolean; person: ApiPerson }> {
    const response = await fetch(`${this.base}/v1/people/${encodeURIComponent(personId)}/restore`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(workspace ? { workspace } : {}),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; person: ApiPerson }
  }

  async listModels(provider?: string): Promise<{
    provider: string
    models: import("./model-providers").ModelCatalogEntry[]
  }> {
    const trimmed = provider?.trim()
    const query = trimmed ? `?${new URLSearchParams({ provider: trimmed })}` : ""
    const response = await fetch(`${this.base}/v1/config/models${query}`, {
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as {
      provider: string
      models: import("./model-providers").ModelCatalogEntry[]
    }
  }

  async listSkills(directory?: string): Promise<ApiSkillsCatalog> {
    const query = directory?.trim() ? `?${new URLSearchParams({ directory: directory.trim() })}` : ""
    const response = await fetch(`${this.base}/v1/skills${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSkillsCatalog
  }

  async listMcpServers(directory = ""): Promise<{
    servers: ApiConfiguredMcpServer[]
  }> {
    const query = directory.trim() ? `?${new URLSearchParams({ directory: directory.trim() })}` : ""
    const response = await fetch(`${this.base}/v1/mcp-servers${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { servers: ApiConfiguredMcpServer[] }
  }

  async listPersonSessions(workspace?: string): Promise<{ ok: boolean; sessions: ApiPersonSession[] }> {
    const query = workspace ? `?workspace=${encodeURIComponent(workspace)}` : ""
    const response = await fetch(`${this.base}/v1/people/sessions${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; sessions: ApiPersonSession[] }
  }

  async startPersonSession(
    personId: string,
    input: ApiStartPersonInput = {},
  ): Promise<{ ok: boolean; session: ApiPersonSession; veasel_session?: ApiSession }> {
    const response = await fetch(`${this.base}/v1/people/${encodeURIComponent(personId)}/start`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; session: ApiPersonSession; veasel_session?: ApiSession }
  }

  async listIntents(workspace?: string): Promise<{ ok: boolean; intents: ApiIntent[] }> {
    const query = workspace ? `?workspace=${encodeURIComponent(workspace)}` : ""
    const response = await fetch(`${this.base}/v1/intents${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; intents: ApiIntent[] }
  }

  async pauseIntent(id: string): Promise<{ ok: boolean; intent: ApiIntent }> {
    const response = await fetch(`${this.base}/v1/intents/${encodeURIComponent(id)}/pause`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; intent: ApiIntent }
  }

  async resumeIntent(id: string): Promise<{ ok: boolean; intent: ApiIntent }> {
    const response = await fetch(`${this.base}/v1/intents/${encodeURIComponent(id)}/resume`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; intent: ApiIntent }
  }

  async parseIntentDiff(instruction: string, intentId?: string): Promise<ApiIntentDiffPreview> {
    const response = await fetch(`${this.base}/v1/intents/parse-diff`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ instruction, ...(intentId ? { intent_id: intentId } : {}) }),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiIntentDiffPreview
  }

  async applyIntentDiff(id: string, instruction: string): Promise<{ ok: boolean; intent: ApiIntent }> {
    const response = await fetch(`${this.base}/v1/intents/${encodeURIComponent(id)}/apply-diff`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ instruction }),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; intent: ApiIntent }
  }

  async listProjects(workspace?: string): Promise<{ ok: boolean; projects: ApiUniversalProject[] }> {
    const query = workspace ? `?workspace=${encodeURIComponent(workspace)}` : ""
    const response = await fetch(`${this.base}/v1/projects${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; projects: ApiUniversalProject[] }
  }

  async createProject(
    input: Partial<ApiUniversalProject> & { name: string },
  ): Promise<{ ok: boolean; project: ApiUniversalProject }> {
    const response = await fetch(`${this.base}/v1/projects`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; project: ApiUniversalProject }
  }

  async listAttention(
    options: { project_id?: string; kind?: string; status?: string } = {},
  ): Promise<{ ok: boolean; items: ApiAttentionItem[] }> {
    const params = new URLSearchParams()
    if (options.project_id) params.set("project_id", options.project_id)
    if (options.kind) params.set("kind", options.kind)
    if (options.status) params.set("status", options.status)
    const query = params.toString() ? `?${params.toString()}` : ""
    const response = await fetch(`${this.base}/v1/attention${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; items: ApiAttentionItem[] }
  }

  async decideAttention(
    id: string,
    input: ApiAttentionDecideInput,
  ): Promise<{ ok: boolean; id: string; decision: "approve" | "reject" }> {
    const response = await fetch(`${this.base}/v1/attention/${encodeURIComponent(id)}/decide`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; id: string; decision: "approve" | "reject" }
  }

  async getAssistantSession(): Promise<AssistantSessionResponse> {
    const response = await fetch(`${this.base}/v1/assistant/session`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as AssistantSessionResponse
  }

  async resetAssistantSession(): Promise<AssistantResetResponse> {
    const response = await fetch(`${this.base}/v1/assistant/session/reset`, {
      method: "POST",
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as AssistantResetResponse
  }

  async getAssistantState(): Promise<AssistantStateResponse> {
    const response = await fetch(`${this.base}/v1/assistant/state`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as AssistantStateResponse
  }

  async syncAssistantManifest(): Promise<AssistantManifestSyncResponse> {
    const response = await fetch(`${this.base}/v1/assistant/manifest/sync`, {
      method: "POST",
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as AssistantManifestSyncResponse
  }

  async sendAssistantMessage(
    input: SendAssistantMessageInput,
  ): Promise<SendAssistantMessageResult> {
    const signal = input.turnSignal
      ? AbortSignal.any([this.signal, input.turnSignal])
      : this.signal
    const preferAsync = input.preferAsync ?? Boolean(input.operationId)
    const headers: Record<string, string> = { "content-type": "application/json" }
    if (input.operationId) headers["x-veasel-operation-id"] = input.operationId
    if (preferAsync) headers.prefer = "respond-async"
    const body: {
      content: string
      provider?: string
      model?: string
      permission_mode?: string
      collect_trace?: boolean
    } = { content: input.content }
    if (input.provider) body.provider = input.provider
    if (input.model) body.model = input.model
    if (input.permission_mode) body.permission_mode = input.permission_mode
    if (input.collect_trace !== undefined) body.collect_trace = input.collect_trace
    const response = await fetch(`${this.base}/v1/assistant/messages`, {
      method: "POST",
      headers,
      body: JSON.stringify(body),
      signal,
    })
    if (response.status === 202) {
      const accepted = await response.json() as SessionTurnAccepted
      if (input.operationId && accepted.operation_id !== input.operationId) {
        throw new Error("Server returned a different operation ID")
      }
      return { kind: "async", operationId: accepted.operation_id }
    }
    if (!response.ok) throw await httpError(response)
    const exchange = await response.json() as {
      messages?: ChatTurn[]
      provider?: string
      model?: string
    }
    return {
      kind: "sync",
      messages: Array.isArray(exchange.messages) ? exchange.messages : [],
      provider: exchange.provider,
      model: exchange.model,
    }
  }

  async steerSession(
    sessionId: string,
    content: string,
    options?: { priority?: "normal" | "high" | "urgent"; author?: string },
  ): Promise<ApiSteeringQueueResponse> {
    const directive = content.trim()
    if (!directive) throw new Error("Steering directive cannot be empty")
    const response = await fetch(`${this.base}/v1/sessions/${encodeURIComponent(sessionId)}/steer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        directive,
        message: directive,
        author: options?.author ?? "tui-operator",
        priority: options?.priority ?? "high",
      }),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiSteeringQueueResponse
  }

  async listBoardIssues(
    projectId?: string,
    status?: string,
  ): Promise<{ ok: boolean; issues: ApiBoardIssue[] }> {
    const params = new URLSearchParams()
    if (projectId?.trim()) params.set("project_id", projectId.trim())
    if (status?.trim()) params.set("status", status.trim())
    const query = params.toString() ? `?${params.toString()}` : ""
    const response = await fetch(`${this.base}/v1/board/issues${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; issues: ApiBoardIssue[] }
  }

  async listOrgs(): Promise<{ orgs: ApiOrgRecord[] }> {
    const response = await fetch(`${this.base}/v1/orgs`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { orgs: ApiOrgRecord[] }
  }

  async getAuthSession(): Promise<ApiAuthSession> {
    const response = await fetch(`${this.base}/v1/auth/session`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as ApiAuthSession
  }

  async listSharedFleets(orgId?: string): Promise<{ fleets: ApiSharedFleet[] }> {
    const query = orgId?.trim() ? `?org_id=${encodeURIComponent(orgId.trim())}` : ""
    const response = await fetch(`${this.base}/v1/fleets${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { fleets: ApiSharedFleet[] }
  }

  async launchSharedFleet(
    fleetId: string,
    input: { prompt: string; project_id?: string; node_id?: string },
  ): Promise<{ ok: boolean; session_id?: string; lease_id?: string }> {
    const response = await fetch(`${this.base}/v1/fleets/${encodeURIComponent(fleetId)}/launch`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(input),
      signal: this.signal,
    })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { ok: boolean; session_id?: string; lease_id?: string }
  }

  async listRunnerNodes(orgId?: string): Promise<{ nodes: ApiRunnerNode[] }> {
    const query = orgId?.trim() ? `?org_id=${encodeURIComponent(orgId.trim())}` : ""
    const response = await fetch(`${this.base}/v1/nodes${query}`, { signal: this.signal })
    if (!response.ok) throw await httpError(response)
    return await response.json() as { nodes: ApiRunnerNode[] }
  }
}

export type ApiOrgRecord = {
  id: string
  slug: string
  name: string
  sso_mode: string
}

export type ApiAuthSession = {
  authenticated: boolean
  org_id?: string
  org_name?: string
  org_role?: string
  role?: string
  user_id?: string
}

export type ApiSharedFleet = {
  id: string
  org_id: string
  slug: string
  name: string
  description: string
  handoff_mode: string
  visibility: string
  members: Array<{ name: string; role: string }>
}

export type ApiRunnerNode = {
  id: string
  name: string
  hostname: string
  os: string
  arch: string
  status: string
  active_runs: number
  max_concurrent_runs: number
  labels?: string[]
}

export type ApiStudioProfile = {
  id: string
  name: string
  description: string
  enabled: boolean
  surfaces: string[]
  plugins: string[]
  mcps: string[]
  default_policy?: string
  creative_root?: string
  installed?: boolean
}

export type ApiStudioDoctorCheck = {
  id: string
  category: string
  state: string
  path?: string
  detail: string
  remediation?: string
  requires_sudo?: boolean
}

export type ApiStudioDoctorReport = {
  ok: boolean
  studio_id: string
  overall_state: string
  checks: ApiStudioDoctorCheck[]
  hornero?: {
    available: boolean
    ok: boolean
    message?: string
  }
  checked_at: string
}

export type PersonHarnessId =
  | "veasel"
  | "claude-code"
  | "codex"
  | "opencode"
  | "agy"
  | "copilot-cli"
  | "cursor-agent"
  | "muse"
  | "pi"
  | "goose"
  | "aider"
  | "qwen-code"
  | "custom"

export type PersonPermissionMode = "ask" | "accept-edits" | "plan" | "bypass"

export type PersonPermissions = {
  allow_tools?: string[]
  deny_tools?: string[]
  allow_auto_edit?: boolean
  allow_autonomous?: boolean
}

export type PersonAvatar = {
  character?: string
  accent?: string
  sprite?: string
  outfit?: string
  hat?: string
  accessory?: string
}

export type PersonBudget = {
  max_tokens?: number
  max_cost_usd?: number
  max_seconds?: number
}

export type PersonImportSource = {
  spec: "munder-difflin/hire@1"
  id?: string
  review_required: true
  auto_spawn: false
  auto_install: false
  live_sync: false
  original_character?: string
  original_accent?: string
}

export type ApiPerson = {
  spec?: "agent-toolkit/person@1"
  id: string
  name: string
  role: string
  goal: string
  notes?: string
  archived: boolean
  definition_id?: string
  avatar?: PersonAvatar
  harness?: PersonHarnessId
  custom_command?: string
  cli_flags?: string[]
  system_prompt?: string
  preferred_provider?: string
  preferred_model?: string
  reasoning_effort?: string
  permission_mode?: PersonPermissionMode
  permissions?: PersonPermissions
  capabilities?: string[]
  skills?: string[]
  mcp_servers?: string[]
  isolation?: "inherited" | "worktree" | "session"
  budget?: PersonBudget
  studio_bindings?: string[]
  project_bindings?: string[]
  import_source?: PersonImportSource
}

export type ApiPersonCreateInput = Omit<ApiPerson, "archived"> & {
  archived?: boolean
  confirm_bypass?: boolean
}

export type ApiPersonUpdateInput = ApiPerson & {
  confirm_bypass?: boolean
}

export type ApiPersonWriteOptions =
  | string
  | {
      workspace?: string
      confirm_bypass?: boolean
    }

export type ApiStartPersonInput = {
  workspace?: string
  project_id?: string
  provider?: string
  model?: string
  reasoning_effort?: string
  harness?: PersonHarnessId | string
  custom_command?: string
  cli_flags?: string[]
  system_prompt?: string
  permission_mode?: PersonPermissionMode
  confirm_bypass?: boolean
  pty_id?: string
}

export type ApiConfiguredMcpServer = {
  name: string
  scope?: string
  enabled: boolean
  transport: string
  command?: string
  url_origin?: string
}

export type ApiDiscoveredSkill = {
  key: string
  name: string
  description: string
  source: string
  scope: string
  root: string
  allowed_tools_declared?: boolean
  allowed_tools?: string[]
}

export type ApiSkillsCatalog = {
  skills: ApiDiscoveredSkill[]
  diagnostics?: Array<{ component: string; message: string }>
  roots?: Array<{ path: string; source: string; scope: string; label: string }>
}

export type ApiPersonSession = {
  id: string
  person_id: string
  person: string
  role: string
  project_id: string
  provider: string
  model?: string
  harness?: string
  session_id?: string
  pty_id?: string
  cwd?: string
  status: string
  started_at: string
  ended_at?: string
}

export type ApiIntent = {
  id: string
  title: string
  kind: string
  scope: string
  priority: number
  status: string
  natural_language_spec: string
}

export type ApiIntentDiffPreview = {
  ok: boolean
  action: string
  intent_id?: string
  summary: string
  diff: string[]
  warnings: string[]
  requires_confirmation: boolean
}

export type ApiUniversalProject = {
  id: string
  name: string
  target: string
  status: string
  kind?: string
  workspace?: string
  repositories?: Array<{ id: string; name: string; path: string }>
  directories?: string[]
  public_visibility?: string
  social_enabled?: boolean
}

export type ApiAttentionItem = {
  id: string
  kind: string
  scope_id: string
  item_id: string
  project_id?: string
  title: string
  summary: string
  status: string
  priority: number
  revision_hash?: string
  invalidated_reason?: string
  source_route: string
  created_at: string
}

export type ApiAttentionDecideInput = {
  decision: "approve" | "reject"
  expected_revision_hash?: string
  workspace?: string
  note?: string
  linked_goal_id?: string
}

export type ApiSteeringDirective = {
  id: string
  session_id: string
  operation_id?: string
  project_id?: string
  person_id?: string
  issue_id?: string
  author: string
  priority: string
  directive: string
  status: string
  delivery_channel: string
  created_at: string
  applied_at?: string
}

export type ApiSteeringQueueResponse = {
  ok: boolean
  session_id: string
  supports_mid_run_steer: boolean
  directive?: ApiSteeringDirective
  directives?: ApiSteeringDirective[]
  pending_count: number
}

export type ApiBoardIssue = {
  id: string
  project_id: string
  title: string
  body: string
  status: string
  priority: string
  assignee_preset_id: string
  linked_session_id: string
  wakeup_at: string
  wakeup_reason: string
  created_at: string
  updated_at: string
}

export function mergeIncomingMessages(existing: ChatTurn[], incoming: ChatTurn[]): ChatTurn[] {
  return mergeChatTurns(existing, incoming)
}

export { appendStreamingDelta }

function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal.aborted) {
      resolve()
      return
    }
    const timer = setTimeout(resolve, ms)
    signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer)
        resolve()
      },
      { once: true },
    )
  })
}
