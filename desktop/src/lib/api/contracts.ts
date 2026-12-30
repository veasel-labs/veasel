/**
 * Typed client response/request DTOs mirrored from the Veasel V backend
 * (`docs/openapi.yaml` and V structs).
 */

export interface VersionResponse {
  ok: boolean;
  version: string;
  commit?: string;
  uptime_s?: number;
  ui_preset?: 'workshop' | 'executive' | string;
}

export type SelfcheckStatus = 'ok' | 'warn' | 'err';

export interface LoopInfo {
  name: string;
  description?: string;
  cadence?: string;
  enabled?: boolean;
}

export interface LoopListResponse {
  ok: boolean;
  loops: LoopInfo[];
}

export interface LoopStatusResponse {
  ok: boolean;
  name: string;
  status: string;
  last_run?: string;
}

export interface LoopHistoryResponse {
  ok: boolean;
  runs: Array<{ id: string; status: string; started_at: string; ended_at?: string }>;
}

export interface LoopAuditResponse {
  ok: boolean;
  entries: Array<{ timestamp: string; message: string }>;
}

export interface LoopCostResponse {
  ok: boolean;
  cost_usd?: number;
  tokens?: number;
}

export interface InstallPreviewResponse {
  ok: boolean;
  message: string;
  data: Record<string, string>;
}

export interface InstallReceiptSummary {
  tool: string;
  target: string;
  status: string;
  timestamp: string;
}

export interface InstallReceiptsResponse {
  ok: boolean;
  receipts: InstallReceiptSummary[];
}

export interface CopilotProjectInstallResponse {
  ok: boolean;
  message: string;
  project: string;
  path: string;
  status: string;
  review_token: string;
  files_written: number;
}

export interface McpProviderInfo {
  id: string;
  display_name?: string;
  transport?: string;
}

export interface McpProvidersResponse {
  ok: boolean;
  message: string;
  config_path: string;
  providers: McpProviderInfo[];
}

export interface LibrarySkill {
  id: string;
  name: string;
  domain: string;
  description?: string;
}

export interface LibrarySkillsResponse {
  ok: boolean;
  count: number;
  message: string;
  skills: LibrarySkill[];
}

export interface SelfcheckCheck {
  name: string;
  status: SelfcheckStatus;
  detail: string;
}

export interface SelfcheckResponse {
  ok: boolean;
  version: string;
  commit: string;
  checks: SelfcheckCheck[];
}

export type JobStatus = 'queued' | 'running' | 'completed' | 'failed' | 'canceled' | 'rejected';

const TERMINAL_JOB_STATUSES: ReadonlySet<string> = new Set(['completed', 'failed', 'canceled', 'rejected']);
const RETRYABLE_JOB_STATUSES: ReadonlySet<string> = new Set(['failed', 'canceled']);

export function isTerminalJobStatus(status: string): boolean {
  return TERMINAL_JOB_STATUSES.has(status);
}

export function isRetryableJobStatus(status: string): boolean {
  return RETRYABLE_JOB_STATUSES.has(status);
}

export interface Job {
  id: string;
  cmd: string;
  args: string[];
  status: JobStatus | (string & {});
  started_at: string;
  ended_at: string;
  exit_code: number;
  workspace: string;
  retry_of: string;
}

export type JobRegistry = Record<string, Job>;

export interface JobCreateRequest {
  cmd: string;
  args?: string[];
  workspace?: string;
}

export interface MessageResponse {
  ok: boolean;
  message: string;
}

export type PersonHarnessId =
  | 'veasel'
  | 'claude-code'
  | 'codex'
  | 'opencode'
  | 'agy'
  | 'copilot-cli'
  | 'cursor-agent'
  | 'muse'
  | 'pi'
  | 'goose'
  | 'aider'
  | 'qwen-code'
  | 'custom';

export type PersonPermissionMode = 'ask' | 'accept-edits' | 'plan' | 'bypass';

export interface PersonPermissions {
  allow_tools?: string[];
  deny_tools?: string[];
  allow_auto_edit?: boolean;
  allow_autonomous?: boolean;
}

export interface PersonAvatar {
  character?: string;
  accent?: string;
  sprite?: string;
  outfit?: string;
  hat?: string;
  accessory?: string;
}

export interface PersonBudget {
  max_tokens?: number;
  max_cost_usd?: number;
  max_seconds?: number;
}

/** Workspace people/<id>.json + Veasel SQLite person_configs, merged transparently by /v1/people*. */
export interface Person {
  spec: 'agent-toolkit/person@1';
  id: string;
  name: string;
  role: string;
  title?: string;
  department?: string;
  reports_to?: string;
  goal: string;
  notes?: string;
  archived: boolean;
  definition_id?: string;
  avatar?: PersonAvatar;
  harness?: PersonHarnessId;
  custom_command?: string;
  cli_flags?: string[];
  system_prompt?: string;
  preferred_provider?: string;
  preferred_model?: string;
  reasoning_effort?: string;
  permission_mode?: PersonPermissionMode;
  permissions?: PersonPermissions;
  capabilities?: string[];
  skills?: string[];
  mcp_servers?: string[];
  studio_bindings?: string[];
  project_bindings?: string[];
  isolation?: 'inherited' | 'worktree' | 'session';
  budget?: PersonBudget;
  import_source?: {
    spec: 'munder-difflin/hire@1';
    id?: string;
    review_required: true;
    auto_spawn: false;
    auto_install: false;
    live_sync: false;
    original_character?: string;
    original_accent?: string;
  };
}

export interface PersonWriteOptions {
  confirm_bypass?: boolean;
}

export interface PersonStartRequest {
  workspace: string;
  directory?: string;
  project_id?: string;
  provider?: string;
  model?: string;
  reasoning_effort?: string;
  harness?: PersonHarnessId | string;
  custom_command?: string;
  cli_flags?: string[];
  system_prompt?: string;
  permission_mode?: PersonPermissionMode;
  permissions?: PersonPermissions;
  skills?: string[];
  mcp_servers?: string[];
  budget?: PersonBudget;
  confirm_bypass?: boolean;
  pty_id?: string;
}

export interface PeopleResponse {
  ok: boolean;
  people: Person[];
}

export interface PersonResponse {
  ok: boolean;
  person: Person;
}

export interface PersonBindingsResponse {
  ok: boolean;
  roles: Array<{ role: string; person_id: string; preferred_people: string[] }>;
}

export interface PersonSession {
  id: string;
  workspace: string;
  person_id: string;
  person: string;
  role: string;
  project_id: string;
  cwd: string;
  provider: string;
  model: string;
  session_id?: string;
  pty_id?: string;
  status: string;
  started_at: string;
  ended_at: string;
  exit_code: number;
}

export interface PersonSessionsResponse {
  ok: boolean;
  sessions: PersonSession[];
}

export interface PersonSessionResponse {
  ok: boolean;
  session: PersonSession;
}

export interface PersonStartResponse {
  ok: boolean;
  session: PersonSession;
  veasel_session: {
    id: string;
    title: string;
    directory: string;
    created_at: string;
    preferred_provider?: string;
    preferred_model?: string;
    reasoning_effort?: string;
    permission_mode?: string;
    person_id?: string;
    harness?: string;
    custom_command?: string;
    cli_flags?: string[];
    system_prompt?: string;
    permissions?: PersonPermissions;
    skills?: string[];
    mcp_servers?: string[];
    budget?: PersonBudget;
  };
}

export interface MunderImportPreviewResponse {
  ok: boolean;
  person: Person;
  ignored: string[];
}

export interface GitFileChange {
  path: string;
  code: string;
}

export interface ProjectGitStatusResponse {
  ok: boolean;
  project: string;
  branch: string;
  staged: GitFileChange[];
  unstaged: GitFileChange[];
  untracked: GitFileChange[];
  detail: string;
}

export interface ProjectGitDiffResponse {
  ok: boolean;
  project: string;
  path: string;
  staged: boolean;
  diff: string;
  truncated: boolean;
  detail: string;
}

export interface GitCommitInfo {
  hash: string;
  short: string;
  subject: string;
  author: string;
  date: string;
  parents?: string[];
  refs?: string[];
  lane?: number;
}

export interface ProjectGitLogResponse {
  ok: boolean;
  project: string;
  commits: GitCommitInfo[];
  detail: string;
}

export interface ProjectGitGraphResponse {
  ok: boolean;
  project: string;
  commits: GitCommitInfo[];
  detail?: string;
}

export interface ProjectGitPushInput {
  workspace: string;
  repo?: string;
  remote?: string;
  branch?: string;
  force_with_lease?: boolean;
  confirm_default_branch?: boolean;
}

export interface ProjectGitPushResponse {
  ok: boolean;
  project?: string;
  remote?: string;
  branch?: string;
  requires_confirmation?: boolean;
  pre_push_hook_output?: string;
  detail: string;
}

export interface ProjectGitPrInput {
  workspace: string;
  repo?: string;
  title: string;
  body: string;
  base?: string;
  head?: string;
  draft?: boolean;
}

export interface ProjectGitPrResponse {
  ok: boolean;
  url?: string;
  number?: number;
  title: string;
  base: string;
  head: string;
  draft: boolean;
  detail?: string;
}

export interface ProjectGitShowResponse {
  ok: boolean;
  project: string;
  hash: string;
  diff: string;
  truncated: boolean;
  detail: string;
}

export interface MemoryEntry {
  id: string;
  kind: string;
  title: string;
  snippet: string;
  body: string;
  tags: string[];
  provenance: {
    file: string;
    author: string;
    timestamp: string;
    project: string;
    agent: string;
  };
}

export interface MemoryListResponse {
  ok: boolean;
  entries: MemoryEntry[];
}

export interface MemoryHit {
  path: string;
  line: number;
  snippet: string;
  kind: string;
}

export interface MemorySearchResponse {
  ok: boolean;
  query: string;
  hits: MemoryHit[];
}

export interface MemoryReadResponse {
  ok: boolean;
  entry: MemoryEntry;
}

export interface MemoryWriteResponse {
  ok: boolean;
  message: string;
  path: string;
}

export interface WorkspaceFileNode {
  name: string;
  path: string;
  kind: 'file' | 'dir';
  size: number;
  depth: number;
  masked: boolean;
}

export interface WorkspaceFileListResponse {
  ok: boolean;
  root: string;
  nodes: WorkspaceFileNode[];
}

export interface WorkspaceFileReadResponse {
  ok: boolean;
  path: string;
  name: string;
  content: string;
  size: number;
  binary: boolean;
  truncated: boolean;
  masked: boolean;
}

export interface WorkspaceFileHit {
  path: string;
  line: number;
  snippet: string;
}

export interface WorkspaceFileSearchResponse {
  ok: boolean;
  query: string;
  hits: WorkspaceFileHit[];
}

export type ProjectKind = 'engineering' | 'creative' | 'research' | 'product' | 'multidisciplinary';

export interface ProjectRepositorySpec {
  id: string;
  name: string;
  path: string;
  remote?: string;
  default_branch?: string;
  vcs?: string;
}

export interface ProjectListEntry {
  id?: string;
  name: string;
  target: string;
  status: string;
  kind?: ProjectKind | string;
  parent_project_id?: string;
  workspace?: string;
  repositories?: ProjectRepositorySpec[];
  directories?: string[];
  workspace_root?: string;
  websites?: string[];
  brand_id?: string;
  social_accounts?: string[];
  knowledge_paths?: string[];
  goal_ids?: string[];
  intent_ids?: string[];
  person_ids?: string[];
  public_visibility?: 'private' | 'public' | 'internal' | string;
  social_enabled?: boolean;
  permission_scope?: string[];
  group_id?: string;
  memory_enabled?: boolean;
  memory_file_sync?: boolean;
  updated_at?: string;
}

export interface UniversalProject extends ProjectListEntry {
  id: string;
  kind: ProjectKind | string;
  repositories: ProjectRepositorySpec[];
  directories: string[];
  websites: string[];
  social_accounts: string[];
  knowledge_paths: string[];
  goal_ids: string[];
  intent_ids: string[];
  person_ids: string[];
  public_visibility: 'private' | 'public' | 'internal' | string;
  social_enabled: boolean;
  permission_scope: string[];
  updated_at: string;
}

export interface ProjectListResponse {
  ok: boolean;
  workspace?: string;
  projects: ProjectListEntry[];
}

export interface ProjectResponse {
  ok: boolean;
  project: UniversalProject;
}

export interface WorkspacePackSummary {
  path: string;
  name: string;
  description?: string;
  revision?: string;
  projects?: string[];
  notes?: string;
}

export interface WorkspacePacksResponse {
  ok: boolean;
  workspace: string;
  active_pack: string;
  packs: WorkspacePackSummary[];
}

export interface WorkspacePackActivateResponse {
  ok: boolean;
  active_pack: string;
  message?: string;
}

export interface WorkspacePackSaveResponse {
  ok: boolean;
  pack: WorkspacePackSummary;
  message: string;
}

export type ApiEventType =
  | 'backend.ready'
  | 'backend.resync'
  | 'job.created'
  | 'job.updated'
  | 'job.deleted'
  | 'loop.started'
  | 'loop.finished'
  | 'swarm.changed'
  | 'memory.changed'
  | 'install.started'
  | 'install.finished'
  | 'studio.updated'
  | 'people.updated'
  | 'intent.updated'
  | 'creative.updated'
  | 'social.updated'
  | 'social.account_paused'
  | 'social.paused'
  | 'attention.updated'
  | 'artifact.updated'
  | 'feedback.updated'
  | 'project.updated';

export interface ApiEvent {
  seq: number;
  boot: string;
  type: ApiEventType | (string & {});
  at: string;
  subject: string;
  status: string;
  exit_code: number;
  ref: string;
  message: string;
}

export interface AgentInfo {
  id: string;
  name: string;
  description?: string;
  plugin_name?: string;
  kind?: string;
  scope?: PluginLinkScope;
}

export interface AgentsResponse {
  ok: boolean;
  agents: AgentInfo[];
}

export interface ToolInfo {
  id: string;
  enabled: string;
  detected: boolean;
}

export interface ToolsResponse {
  ok: boolean;
  tools: ToolInfo[];
}

export interface ProviderInfo {
  id: string;
  available: boolean;
  bin?: string;
  display_name?: string;
}

export interface ProvidersResponse {
  ok: boolean;
  providers: ProviderInfo[];
}

export interface ModelInfo {
  runner: string;
  profile: string;
  model: string;
}

export interface ModelsResponse {
  ok: boolean;
  models: ModelInfo[];
}

export interface ModelProviderPreset {
  id: string;
  name: string;
  description: string;
  protocol: 'openai-compatible' | 'openai-responses' | 'anthropic' | 'gemini' | 'installed-cli' | string;
  base_url: string;
  environment_key: string;
  documentation_url?: string;
  requires_api_key: boolean;
}

export interface ModelProfileState {
  model: string;
  base_url: string;
  api_key_saved: boolean;
  max_output_tokens: number;
  reasoning_effort?: string;
}

export interface ProviderCliQuota {
  provider_id: string;
  window_5h_pct?: number;
  window_weekly_pct?: number;
  resets_at?: string;
  source?: string;
  status: 'live' | 'unavailable' | string;
}

export interface ProviderCliQuotasResponse {
  ok?: boolean;
  quotas: ProviderCliQuota[];
}

export interface ModelSettingsCliStatus {
  id: string;
  name: string;
  exec: string;
  protocol: string;
  installed: boolean;
  version: string;
  auth_probe_present: boolean;
  auth_state: 'verified' | 'signed-out' | 'probe-present' | 'probe-missing' | 'unknown';
  auth_method?: string;
  account_mode?: string;
  auth_error?: string;
  permission_modes: string[];
  session_resume_verified: boolean;
  usage_reporting: string;
  status?: 'verified' | 'experimental' | 'blocked' | string;
  launchable?: boolean;
  launch_reason?: string;
  quota?: ProviderCliQuota | null;
  supported_efforts?: string[];
  default_models?: Array<{ id: string; name?: string; supported_efforts?: string[] }>;
}

export interface ModelSettingsView {
  active_provider: string;
  active_model?: string;
  active_provider_source?: string;
  profiles: Record<string, ModelProfileState>;
  providers: ModelProviderPreset[];
  secret_store: 'keychain' | 'file' | string;
  secret_store_error?: string;
  configured_providers?: string[];
  cli_providers?: ModelSettingsCliStatus[];
  model_ready?: boolean;
}

export interface ModelSettingsInput {
  provider: string;
  model: string;
  base_url: string;
  api_key?: string;
  clear_api_key?: boolean;
  max_output_tokens?: number;
  reasoning_effort?: string;
}

export interface ModelCatalogEntry {
  id: string;
  name: string;
  input_per_mtok?: number;
  output_per_mtok?: number;
  cost_unit?: string;
  context_tokens?: number;
  data_use_notice?: string;
  supported_efforts?: string[];
}

export interface ModelCatalogView {
  provider: string;
  models: ModelCatalogEntry[];
}

export interface ModelCatalogInput {
  provider: string;
  base_url?: string;
  api_key?: string;
  clear_api_key?: boolean;
}

export interface DiscoveredSkillSummary {
  key: string;
  name: string;
  description: string;
  source: string;
  scope: string;
  root: string;
  allowed_tools_declared: boolean;
  allowed_tools: string[];
}

export interface DiscoveredSkillRoot {
  path: string;
  source: string;
  scope: string;
  label: string;
}

export interface DiscoveredSkillsCatalog {
  skills: DiscoveredSkillSummary[];
  diagnostics: Array<{ code?: string; message?: string; severity?: string }>;
  roots: DiscoveredSkillRoot[];
}

export interface ConfiguredMcpServerView {
  name: string;
  scope: 'user' | 'project' | 'project-import' | string;
  config_file?: string;
  enabled: boolean;
  transport: 'stdio' | 'streamable-http' | string;
  command?: string;
  args?: string[];
  cwd?: string;
  env_keys?: string[];
  url_origin?: string;
  header_names?: string[];
  credential?: string;
}

export interface ConfiguredMcpCatalog {
  scope: 'user' | 'mixed' | string;
  path?: string;
  project_path?: string;
  import_paths?: string[];
  servers: ConfiguredMcpServerView[];
}

export interface PluginLibraryEntryView {
  id: string;
  version: string;
  license: string;
  trust: string;
  review: string;
  installable: boolean;
  installable_reason: string;
  opt_in_required: boolean;
  permissions_summary: string;
  installed: boolean;
  review_provenance_valid?: boolean;
}

export interface PluginLibraryCatalogView {
  name: string;
  entries: PluginLibraryEntryView[];
}

export type PluginScopeKind = 'global' | 'group' | 'project' | 'social';

export interface PluginLinkScope {
  scope: PluginScopeKind | string;
  group_ids?: string[];
  project_ids?: string[];
  require_social_enabled?: boolean;
}

export interface PluginLinkScopeInput {
  scope?: PluginScopeKind | string;
  group_ids?: string[];
  project_ids?: string[];
  require_social_enabled?: boolean;
}

export interface PluginAgentSummary {
  name: string;
  description: string;
  kind?: string;
  tools?: string[];
  skills?: string[];
  model_tier?: string;
  effort?: string;
  enabled?: boolean;
}

export interface PluginAgentView {
  id: string;
  plugin_name: string;
  name: string;
  description: string;
  kind?: string;
  tools?: string[];
  skills?: string[];
  model_tier?: string;
  effort?: string;
  scope: PluginLinkScope;
  enabled: boolean;
}

export interface PluginAgentCatalog {
  ok: boolean;
  directory: string;
  agents: PluginAgentView[];
}

export interface SwarmRecipeView {
  id: string;
  name: string;
  description?: string;
}

export interface SwarmBackendView {
  id: string;
  available: boolean;
}

export interface SwarmRunInfo {
  id: string;
  recipe?: string;
  run_state: string;
  project_id?: string;
  created_at?: string;
}

export interface SwarmListResponse {
  ok: boolean;
  runs: SwarmRunInfo[];
}

export interface SwarmRecipesResponse {
  ok: boolean;
  recipes: SwarmRecipeView[];
  backends: SwarmBackendView[];
}

export interface SwarmRunResponse {
  ok: boolean;
  run: SwarmRunInfo;
}

export interface SwarmActionResponse {
  ok: boolean;
  run_id: string;
  status: string;
  message: string;
}

export const API_EVENT_TYPES: readonly ApiEventType[] = [
  'backend.ready',
  'backend.resync',
  'job.created',
  'job.updated',
  'job.deleted',
  'loop.started',
  'loop.finished',
  'swarm.changed',
  'memory.changed',
  'install.started',
  'install.finished',
  'studio.updated',
  'people.updated',
  'intent.updated',
  'creative.updated',
  'social.updated',
  'social.account_paused',
  'social.paused',
  'attention.updated',
  'artifact.updated',
  'feedback.updated',
  'project.updated',
] as const;

// --- M1 Studios, Intents, Creative, Social & Continuous Loops Contracts ---

export type StudioReadiness = 'ready-verified' | 'installed-not-configured' | 'missing-deps' | 'disabled' | string;

export interface StudioProfile {
  id: string;
  name: string;
  description: string;
  builtin: boolean;
  enabled: boolean;
  readiness?: StudioReadiness;
  plugin_refs: string[];
  mcp_refs: string[];
  team_template: string;
  required_bins: string[];
  optional_bins: string[];
  surfaces: string[];
  default_policy: 'ask' | 'auto-edit' | 'sandbox-auto' | string;
  creative_root?: string;
  updated_at?: string;
}

export interface StudioListResponse {
  ok: boolean;
  workspace?: string;
  studios: StudioProfile[];
}

export interface StudioResponse {
  ok: boolean;
  studio: StudioProfile;
}

export interface StudioPatchInput {
  enabled?: boolean;
  name?: string;
  description?: string;
  default_policy?: string;
  creative_root?: string;
  surfaces?: string[];
  plugin_refs?: string[];
  mcp_refs?: string[];
  team_template?: string;
  workspace?: string;
}

export interface StudioCreateInput {
  id: string;
  name: string;
  description?: string;
  enabled: boolean;
  plugin_refs?: string[];
  mcp_refs?: string[];
  team_template?: string;
  required_bins?: string[];
  optional_bins?: string[];
  surfaces?: string[];
  default_policy?: string;
  creative_root?: string;
  workspace?: string;
}

export interface StudioDoctorCheck {
  id: string;
  category: 'binary' | 'mcp' | 'runtime' | 'hardware' | 'hornero' | 'pxl' | string;
  state:
    | 'ready-verified'
    | 'available'
    | 'installed-not-configured'
    | 'configured-unavailable'
    | 'unsupported'
    | 'experimental'
    | string;
  path?: string;
  detail: string;
  remediation?: string;
  requires_sudo: boolean;
}

export interface StudioDoctorHorneroDelegation {
  available: boolean;
  ok: boolean;
  checks?: Record<string, string>;
  message?: string;
}

export interface StudioDoctorReport {
  ok: boolean;
  studio_id: string;
  overall_state: string;
  checks: StudioDoctorCheck[];
  hornero: StudioDoctorHorneroDelegation;
  checked_at: string;
}

export interface StudioSetupStep {
  id: string;
  kind: 'plugin' | 'mcp' | 'binary' | 'config' | string;
  title: string;
  status: 'ready' | 'pending' | 'blocked' | 'manual_required' | string;
  detail: string;
  command?: string;
  requires_sudo: boolean;
}

export interface StudioSetupInput {
  workspace?: string;
  creative_root?: string;
  apply?: boolean;
  allow_community?: boolean;
  accept_dangerous?: boolean;
  enable_studio?: boolean;
}

export interface StudioSetupResult {
  ok: boolean;
  studio_id: string;
  applied: boolean;
  trust_gate: string;
  configured_mcps: string[];
  steps: StudioSetupStep[];
  studio: StudioProfile;
  warnings?: string[];
}

export interface StudioUninstallResult {
  ok: boolean;
  studio_id: string;
  disabled: boolean;
  removed_mcps: string[];
  preserved_paths: string[];
  studio: StudioProfile;
}

export interface IntentConstraints {
  public_source_allowlist: string[];
  auto_reply_enabled: boolean;
  review_required: boolean;
  max_budget_usd: number;
  max_daily_posts: number;
  channel_exclusions: string[];
  cadence?: string;
}

export interface IntentRevision {
  revision: number;
  summary: string;
  source: string;
  timestamp: string;
}

export type IntentKind = 'strategic' | 'campaign' | 'maintenance' | 'listening' | 'creative';
export type IntentStatus = 'active' | 'paused' | 'satisfied' | 'archived';

export interface PersistentIntent {
  id: string;
  title: string;
  kind: IntentKind | string;
  scope: string;
  priority: number;
  status: IntentStatus | string;
  natural_language_spec: string;
  constraints: IntentConstraints;
  linked_goal_ids: string[];
  linked_loop_ids: string[];
  revision_history: IntentRevision[];
  created_at: string;
  updated_at: string;
}

export interface IntentCreateInput {
  id?: string;
  title: string;
  kind?: string;
  scope?: string;
  priority?: number;
  status?: string;
  natural_language_spec?: string;
  constraints?: Partial<IntentConstraints>;
  linked_goal_ids?: string[];
  linked_loop_ids?: string[];
}

export interface IntentPatchInput {
  title?: string;
  kind?: string;
  scope?: string;
  priority?: number;
  status?: string;
  natural_language_spec?: string;
  constraints?: Partial<IntentConstraints>;
  linked_goal_ids?: string[];
  linked_loop_ids?: string[];
  summary?: string;
}

export interface IntentDiffChange {
  field: string;
  from: string;
  to: string;
}

export interface IntentDiffPreview {
  ok: boolean;
  intent_id: string;
  safe_to_apply: boolean;
  blocked_reasons: string[];
  changes: IntentDiffChange[];
  proposed: PersistentIntent;
}

export type CreativeStage =
  | 'brief'
  | 'research'
  | 'brand'
  | 'script'
  | 'capture'
  | 'edit'
  | 'revision'
  | 'render'
  | 'qa'
  | 'delivery'
  | 'archive';

export interface CreativeSourceEntry {
  id: string;
  rel_path: string;
  sha256: string;
  size: number;
  mtime_ns: number;
  mime: string;
  rights_status: 'first-party-oss' | 'authorized-capture' | 'cc-licensed' | 'unverified-hold' | string;
  origin?: string;
  immutable: boolean;
}

export interface CreativeOperationLog {
  id: string;
  kind: string;
  stage: string;
  detail: string;
  timestamp: string;
}

export interface CreativeArtifactEntry {
  id: string;
  rel_path: string;
  kind: string;
  sha256?: string;
  size?: number;
  mime?: string;
  created_at: string;
}

export interface CreativeProjectManifest {
  schema: number;
  id: string;
  title: string;
  stage: CreativeStage | string;
  root_path: string;
  goal_id?: string;
  intent_id?: string;
  brand_id?: string;
  aspect_ratio?: string;
  target_lufs: number;
  sources: CreativeSourceEntry[];
  operations: CreativeOperationLog[];
  artifacts: CreativeArtifactEntry[];
  created_at: string;
  updated_at: string;
}

export interface CreativeRenderJob {
  id: string;
  project_id: string;
  job_kind: 'kdenlive' | 'melt' | 'ffmpeg' | 'blender' | string;
  input_path: string;
  output_path: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled' | 'uncertain' | string;
  pid: number;
  pgid: number;
  error?: string;
  created_at: string;
  updated_at: string;
}

export interface CreativeQAReport {
  ok: boolean;
  project_id: string;
  artifact: string;
  checks: string[];
  warnings: string[];
  passed: boolean;
}

export interface CreativeAssetRecord {
  id: string;
  project_id?: string;
  root_path: string;
  rel_path: string;
  abs_path: string;
  mime: string;
  width: number;
  height: number;
  duration_ms: number;
  fps: number;
  lufs: number;
  sha256: string;
  origin_repo?: string;
  origin_commit_or_url?: string;
  license?: string;
  rights_status: string;
  tags: string[];
  thumbnail_path?: string;
  size_bytes: number;
  mtime_ns: number;
  indexed_at: string;
  duplicate_count?: number;
}

export interface SocialAdapterCapabilities {
  read_mentions: boolean;
  read_metrics: boolean;
  publish_text: boolean;
  publish_media: boolean;
  publish_thread: boolean;
  schedule_native: boolean;
  delete_post: boolean;
  auth_mode: string;
  cost_model: string;
  draft_only_fallback: boolean;
}

export interface SocialPlatformAdapter {
  id: string;
  name: string;
  tier: number;
  available: boolean;
  capabilities: SocialAdapterCapabilities;
  notes: string;
}

export interface SocialAccount {
  id: string;
  platform: string;
  handle: string;
  user_id?: string;
  verified: boolean;
  identity_label: string;
  auth_mode: string;
  status: string;
  paused: boolean;
  auto_reply_enabled: boolean;
  updated_at: string;
}

export interface SocialCostEstimateInput {
  platform?: string;
  action?: 'publish_post' | 'publish_thread' | 'listening_sweep' | 'summoned_reply' | string;
  text?: string;
  post_count?: number;
  post_reads?: number;
  user_reads?: number;
  has_external_url?: boolean;
  draft_only?: boolean;
}

export interface SocialCostEstimateResult {
  ok: boolean;
  platform: string;
  draft_only: boolean;
  estimated_cost_usd: number;
  has_url: boolean;
  warnings: string[];
  breakdown: string[];
  subscription_truth: string;
}

export interface SocialBrandFeedback {
  original: string;
  edited: string;
  reason: string;
  timestamp: string;
}

export interface SocialBrandProfile {
  id: string;
  owner: string;
  voice_traits: string[];
  languages: string[];
  banned_phrases: string[];
  ban_em_dashes: boolean;
  require_claim_links: boolean;
  public_source_allowlist: string[];
  feedback_log: SocialBrandFeedback[];
}

export interface SocialLintViolation {
  rule: 'em_dash' | 'double_hyphen_dash' | 'ai_hype' | 'unlinked_claim' | 'private_source_leak' | string;
  message: string;
  match_text?: string;
}

export interface SocialLintResult {
  ok: boolean;
  passed: boolean;
  violations: SocialLintViolation[];
}

export interface SocialCampaignItem {
  id: string;
  platform: string;
  account_id: string;
  brand_id: string;
  intent_id?: string;
  creative_project_id?: string;
  title: string;
  body: string;
  media_paths: string[];
  content_hash: string;
  idempotency_key: string;
  status:
    | 'discovered'
    | 'proposed'
    | 'draft'
    | 'review_pending'
    | 'approved'
    | 'scheduled'
    | 'dispatching'
    | 'publishing'
    | 'published'
    | 'exported'
    | 'simulated'
    | 'rejected'
    | 'uncertain'
    | 'cancelled'
    | 'failed'
    | 'missed_window'
    | string;
  scheduled_at?: string;
  published_at?: string;
  external_post_id?: string;
  external_url?: string;
  lint_warnings: string[];
  cost_estimate_usd: number;
  approval_revision_hash?: string;
  approval_invalidated_reason?: string;
  youtube_video_id?: string;
  upload_session_uri?: string;
  bytes_uploaded?: number;
  checkpoints_json?: string;
  thumbnail_path?: string;
  captions_paths?: string[];
  tags?: string[];
  visibility?: string;
  delivery_receipt_json?: string;
  provider_adapter?: string;
  retry_count?: number;
  next_retry_at?: number;
  source_urls?: string[];
  content_category?: string;
  error?: string;
  created_at: string;
  updated_at: string;
}

export interface SocialPauseStatus {
  ok: boolean;
  paused: boolean;
  pause_reason?: string;
  updated_at: string;
}

export interface SocialMetricRecord {
  id: string;
  campaign_id?: string;
  platform: string;
  metric_name: string;
  metric_value: number;
  source: 'direct_api' | 'estimate' | string;
  reported: boolean;
  window_label: string;
  recorded_at: string;
}

export interface SocialExperimentRecord {
  id: string;
  hypothesis: string;
  variant_a: string;
  variant_b: string;
  metric_window: string;
  sample_size: number;
  outcome: string;
  reported: boolean;
  created_at: string;
  updated_at: string;
}

export interface LoopWorkspaceLease {
  lease_id: string;
  fencing_token: number;
  host_id: string;
  pid: number;
  proc_start_ticks: string;
  acquired_at_wall: number;
  heartbeat_wall: number;
  heartbeat_monotonic_ns: number;
  expires_at_wall: number;
}

export interface ContinuousLoopRecord {
  id: string;
  workspace: string;
  name: string;
  cadence: string;
  status: 'idle' | 'running' | 'paused' | 'fenced' | 'missed_window' | 'failed' | string;
  fencing_token: number;
  last_run_wall: number;
  next_due_wall: number;
  last_heartbeat_wall: number;
  last_heartbeat_mono_ns: number;
  missed_windows: number;
  checkpoint_json: string;
  last_error?: string;
  updated_at: string;
}

export interface LoopTickOutcome {
  ok: boolean;
  loop: ContinuousLoopRecord;
  lease?: LoopWorkspaceLease;
  action: string;
  missed_detected: boolean;
}

// --- M7/M8 Unified Project Artifacts, Attention, Feedback, YouTube & Mobile Pairing ---

export type ArtifactKind =
  | 'code_diff'
  | 'document'
  | 'research_report'
  | 'image'
  | 'svg'
  | 'video'
  | 'audio'
  | 'native_project'
  | 'storyboard'
  | 'diagram'
  | 'benchmark'
  | 'release_package'
  | 'social_draft'
  | 'publication_receipt'
  | 'qa_report';

export interface ArtifactRecord {
  id: string;
  project_id: string;
  kind: ArtifactKind | string;
  title: string;
  rel_path: string;
  abs_path: string;
  mime: string;
  sha256: string;
  size_bytes: number;
  source_ref?: string;
  parent_artifact_id?: string;
  metadata: Record<string, string>;
  created_at: string;
  updated_at: string;
}

export interface ArtifactListResponse {
  ok: boolean;
  project_id: string;
  artifacts: ArtifactRecord[];
}

export interface ArtifactResponse {
  ok: boolean;
  artifact: ArtifactRecord;
}

export type AttentionKind = 'edit' | 'cli' | 'mcp' | 'creative_qa' | 'social_publish' | 'feedback' | 'task_blocked';

export interface AttentionItem {
  id: string;
  kind: AttentionKind | string;
  scope_id: string;
  item_id: string;
  project_id?: string;
  title: string;
  summary: string;
  status: string;
  priority: number;
  revision_hash?: string;
  invalidated_reason?: string;
  source_route: string;
  created_at: string;
}

export interface AttentionListResponse {
  ok: boolean;
  items: AttentionItem[];
}

export interface AttentionDecideInput {
  decision: 'approve' | 'reject';
  expected_revision_hash?: string;
  workspace?: string;
  note?: string;
  linked_goal_id?: string;
}

export interface AttentionDecideResponse {
  ok: boolean;
  id: string;
  decision: 'approve' | 'reject';
}

export type FeedbackSource = 'youtube_comment' | 'x_mention' | 'github_issue' | 'manual';
export type FeedbackClassification = 'bug' | 'feature_request' | 'ux_friction' | 'question' | 'praise';
export type FeedbackStatus = 'pending_review' | 'approved' | 'rejected' | 'linked' | 'resolved';

export interface FeedbackItemRecord {
  id: string;
  project_id: string;
  source: FeedbackSource | string;
  external_id?: string;
  author: string;
  raw_summary: string;
  sanitized_payload: string;
  classification: FeedbackClassification | string;
  confidence: number;
  cluster_key: string;
  duplicate_count: number;
  status: FeedbackStatus | string;
  proposed_goal_id?: string;
  linked_goal_id?: string;
  follow_up_draft_id?: string;
  decision_note?: string;
  created_at: string;
  updated_at: string;
}

export interface FeedbackTraceLink {
  id: string;
  feedback_id: string;
  target_kind: 'goal' | 'intent' | 'task' | 'social_campaign' | 'creative_project' | string;
  target_id: string;
  created_at: string;
}

export interface FeedbackListResponse {
  ok: boolean;
  items: FeedbackItemRecord[];
}

export interface FeedbackDetailResponse {
  ok: boolean;
  item: FeedbackItemRecord;
  links: FeedbackTraceLink[];
}

export interface FeedbackDecideResponse {
  ok: boolean;
  item: FeedbackItemRecord;
}

export interface FeedbackFollowupResponse {
  ok: boolean;
  item: FeedbackItemRecord;
  draft: SocialCampaignItem;
}

export interface PromoteEphemeralInput {
  workspace: string;
  id?: string;
  name: string;
  role: string;
  goal?: string;
  preferred_provider?: string;
  preferred_model?: string;
  skills?: string[];
  mcp_servers?: string[];
}

export interface YouTubeQuotaEstimateInput {
  include_video?: boolean;
  include_thumbnail?: boolean;
  caption_tracks?: number;
  include_playlist?: boolean;
  status_poll_calls?: number;
  daily_used_units?: number;
}

export interface YouTubeQuotaEstimateResult {
  ok: boolean;
  total_units: number;
  daily_limit_units: number;
  remaining_after_run: number;
  max_full_uploads_day: number;
  breakdown: string[];
  warnings: string[];
}

export interface YouTubeDiagnostics {
  ok: boolean;
  oauth_configured: boolean;
  auth_mode: string;
  unverified_app_notice: string;
  effective_visibility: string;
  daily_quota_limit: number;
}

export interface YouTubeUploadCheckpoints {
  upload_session_uri?: string;
  bytes_uploaded?: number;
  total_bytes?: number;
  youtube_video_id?: string;
  thumbnail_done?: boolean;
  captions_done?: string[];
  playlist_done?: boolean;
  processing_status?: string;
  verified_privacy?: string;
  unverified_app_private?: boolean;
}

export interface YouTubeUploadResponse {
  ok: boolean;
  campaign: SocialCampaignItem;
}

export interface YouTubeIngestCommentsResponse {
  ok: boolean;
  ingested: FeedbackItemRecord[];
}

export interface PairedDevice {
  id: string;
  device_name: string;
  platform: string;
  created_at: string;
  last_seen: string;
  revoked: number;
}

export interface MobilePairCreateResponse {
  nonce: string;
  code: string;
  expires_at: string;
  server_pubkey: string;
  pair_url: string;
}

export interface MobileDeviceRevokeResponse {
  id: string;
  revoked: boolean;
}

// --- Clean-Slate SQLite Core Contracts (Presets, Project Memories, Automations, Manifest, Artifact GC) ---

export interface Preset {
  id: string;
  name: string;
  role: string;
  title?: string;
  department?: string;
  reports_to?: string;
  goal: string;
  system_prompt: string;
  harness: string;
  preferred_provider: string;
  preferred_model: string;
  reasoning_effort?: string;
  cli_flags: string[];
  skills: string[];
  mcp_servers: string[];
  execution_policy: string;
  avatar_sprite: string;
  avatar_accent: string;
  archived: boolean;
  updated_at: number;
}

export interface PresetInput {
  id?: string;
  name: string;
  role?: string;
  goal?: string;
  system_prompt?: string;
  harness?: string;
  preferred_provider?: string;
  preferred_model?: string;
  reasoning_effort?: string;
  cli_flags?: string[];
  skills?: string[];
  mcp_servers?: string[];
  execution_policy?: string;
  avatar_sprite?: string;
  avatar_accent?: string;
  archived?: boolean;
}

export interface PresetListResponse {
  ok: boolean;
  presets: Preset[];
}

export interface PresetResponse {
  ok: boolean;
  preset: Preset;
}

export interface PresetSeedResponse {
  ok: boolean;
  seeded: number;
  presets: Preset[];
}

export interface ProjectMemory {
  id: string;
  project_id: string;
  kind: string;
  title: string;
  body_md: string;
  pinned: boolean;
  updated_at: number;
}

export interface ProjectMemoryInput {
  id?: string;
  kind?: string;
  title: string;
  body_md: string;
  pinned?: boolean;
}

export interface ProjectMemoryListResponse {
  ok: boolean;
  project_id: string;
  memories: ProjectMemory[];
}

export interface ProjectMemoryResponse {
  ok: boolean;
  memory: ProjectMemory;
}

export interface ProjectMemorySettingsInput {
  memory_enabled?: boolean;
  memory_file_sync?: boolean;
}

export interface ProjectMemorySettingsResponse {
  ok: boolean;
  project_id: string;
  memory_enabled: boolean;
  memory_file_sync: boolean;
  synced_path?: string;
}

export type AutopilotFilterOp = 'equals' | 'not_equals' | 'contains' | 'in' | 'exists';

export interface AutopilotWebhookCondition {
  path: string;
  op: AutopilotFilterOp;
  value?: string;
  values?: string[];
}

export interface AutopilotWebhookFilters {
  event?: string;
  action?: string;
  conditions?: AutopilotWebhookCondition[];
}

export type AutopilotTriggerKind = 'cron' | 'webhook' | 'ci_failure' | 'pr_comment' | 'git' | 'manual';

export type AutopilotRunMode = 'create_issue' | 'run_only';

export type AutopilotDeliveryStatus =
  'queued' | 'running' | 'succeeded' | 'failed' | 'rate_limited' | 'needs_you' | 'filtered';

export interface Automation {
  id: string;
  project_id: string;
  name: string;
  trigger_kind: AutopilotTriggerKind | string;
  cron_expr: string;
  timezone?: string;
  webhook_filters?: AutopilotWebhookFilters;
  has_webhook_secret?: boolean;
  mode?: AutopilotRunMode | string;
  prompt: string;
  preset_id: string;
  max_runs_per_hour?: number;
  enabled: boolean;
  consecutive_failures?: number;
  auto_paused_reason?: string;
  last_triggered_at?: string;
  created_at?: string;
  updated_at?: string | number;
}

export interface AutomationInput {
  id?: string;
  project_id?: string;
  name: string;
  trigger_kind?: AutopilotTriggerKind | string;
  cron_expr?: string;
  timezone?: string;
  webhook_filters?: AutopilotWebhookFilters;
  webhook_secret?: string;
  mode?: AutopilotRunMode | string;
  prompt?: string;
  preset_id?: string;
  max_runs_per_hour?: number;
  enabled?: boolean;
}

export interface AutomationRun {
  id: string;
  autopilot_id?: string;
  trigger_source?: string;
  status: AutopilotDeliveryStatus | string;
  payload_summary?: string;
  summary?: string;
  artifact_path?: string;
  created_issue_id?: string;
  session_id?: string;
  started_at: string | number;
  finished_at?: string | number;
}

export interface AutopilotNextRunsResponse {
  ok: boolean;
  autopilot_id?: string;
  timezone: string;
  jitter_seconds?: number;
  next_runs: string[];
}

export interface AutopilotRotateSecretResponse {
  ok: boolean;
  webhook_secret?: string;
  webhook_signing_key?: string;
  hmac_key_preview?: string;
  has_webhook_secret?: boolean;
}

export interface AutomationListResponse {
  ok?: boolean;
  automations?: Automation[];
  autopilots?: Automation[];
}

export interface AutomationResponse {
  ok?: boolean;
  automation?: Automation;
  autopilot?: Automation;
  webhook_signing_key?: string;
}

export interface AutomationRunResponse {
  ok?: boolean;
  automation?: Automation;
  autopilot?: Automation;
  run: AutomationRun;
  framed_prompt?: string;
  rate_limited?: boolean;
  filtered?: boolean;
}

export interface AutomationRunsResponse {
  ok?: boolean;
  runs: AutomationRun[];
}

export interface ManifestProjectGroup {
  id: string;
  name: string;
  description?: string;
}

export interface ManifestProject {
  id: string;
  name: string;
  target: string;
  kind: string;
  group_id?: string;
  public_visibility: string;
  memory_enabled: boolean;
  memory_file_sync: boolean;
  repositories: ProjectRepositorySpec[];
  directories: string[];
}

export interface ManifestPreset {
  id: string;
  name: string;
  role?: string;
  goal?: string;
  system_prompt?: string;
  harness?: string;
  preferred_provider?: string;
  preferred_model?: string;
  cli_flags: string[];
  skills: string[];
  mcp_servers: string[];
  execution_policy: string;
  avatar_sprite?: string;
  avatar_accent?: string;
}

export interface ManifestAutomation {
  id: string;
  project_id?: string;
  name: string;
  schedule?: string;
  trigger_kind: string;
  prompt?: string;
  preset_id?: string;
  enabled: boolean;
}

export interface CleanSlateManifest {
  schema_version: number;
  project_groups: ManifestProjectGroup[];
  projects: ManifestProject[];
  presets: ManifestPreset[];
  automations: ManifestAutomation[];
}

export interface ManifestApplyResult {
  ok: boolean;
  project_groups: number;
  projects: number;
  presets: number;
  automations: number;
}

export interface ArtifactGCInput {
  days?: number;
}

export interface ArtifactGCResult {
  ok: boolean;
  days: number;
  cache_dir: string;
  deleted_files: number;
  reclaimed_bytes: number;
}

// --- Global Veasel Management Assistant (/api/v1/assistant/*) ---

export interface ExecutionPolicySettingsView {
  allow_auto_edit: boolean;
  allow_autonomous: boolean;
  default_policy: string;
  effective_allow_auto_edit: boolean;
  effective_allow_autonomous: boolean;
  env_allow_auto_edit: boolean;
  env_allow_autonomous: boolean;
}

export interface VeaselAssistantState {
  version: string;
  data_dir: string;
  manifest_path: string;
  manifest_exists: boolean;
  manifest_in_sync: boolean;
  project_count: number;
  repo_count: number;
  session_count: number;
  group_count: number;
  preset_count: number;
  automation_count: number;
  attention_count: number;
  active_provider: string;
  active_model: string;
  model_ready: boolean;
  execution_policy: ExecutionPolicySettingsView;
  studios: StudioProfile[];
}

export interface AssistantSession {
  id: string;
  title: string;
  directory: string;
  created_at: string;
  preferred_provider: string;
  preferred_model: string;
  reasoning_effort?: string;
  permission_mode: 'ask' | 'accept-edits' | 'plan' | 'bypass' | string;
  prefs_version: number;
  last_provider: string;
  last_model: string;
  session_kind: 'workspace' | 'veasel_assistant' | string;
}

export interface SessionPreferencesPatchInput {
  expected_prefs_version: number;
  preferred_provider?: string;
  preferred_model?: string;
  reasoning_effort?: string;
  permission_mode?: string;
  title?: string;
}

export interface AssistantUIContext {
  route?: string;
  view_title?: string;
  active_tab?: string;
  panel?: string;
  workspace?: string;
  project_id?: string;
  project_name?: string;
  selected_entity_kind?: string;
  selected_entity_id?: string;
  selected_entity_label?: string;
  summary?: string;
}

export interface AssistantSessionSummary {
  id: string;
  title: string;
  message_count: number;
  created_at: string;
  updated_at: string;
  preferred_provider?: string;
  preferred_model?: string;
  reasoning_effort?: string;
  permission_mode?: string;
  active_turn?: boolean;
}

export interface AssistantSessionsListResponse {
  ok: boolean;
  sessions: AssistantSessionSummary[];
  active_session_id: string;
  state: VeaselAssistantState;
}

export interface AssistantCreateSessionInput {
  title?: string;
}

export interface AssistantRenameSessionResponse {
  ok: boolean;
  session: AssistantSession;
}

export interface AssistantDeleteSessionResponse {
  ok: boolean;
  deleted_id: string;
}

export interface AssistantChatTurn {
  id: number;
  session_id: string;
  role: 'user' | 'assistant' | string;
  content: string;
  created_at: string;
}

export interface AssistantSendMessageInput {
  content: string;
  session_id?: string;
  ui_context?: AssistantUIContext;
  provider?: string;
  model?: string;
  reasoning_effort?: string;
  permission_mode?: string;
  collect_trace?: boolean;
}

export interface AssistantChatExchange {
  messages: AssistantChatTurn[];
  provider: string;
  model: string;
  input_tokens?: number;
  output_tokens?: number;
  usage_reported?: boolean;
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
  cache_reported?: boolean;
}

export interface AssistantTurnAccepted {
  operation_id: string;
  status: 'queued' | 'running' | string;
}

export type AssistantSendMessageResponse = AssistantChatExchange | AssistantTurnAccepted;

export function isAssistantTurnAccepted(value: AssistantSendMessageResponse): value is AssistantTurnAccepted {
  return 'operation_id' in value && typeof value.operation_id === 'string';
}

export interface AssistantSessionResponse {
  ok: boolean;
  session: AssistantSession;
  messages: AssistantChatTurn[];
  state: VeaselAssistantState;
}

export interface AssistantResetResponse {
  ok: boolean;
  session: AssistantSession;
}

export interface AssistantStateResponse {
  ok: boolean;
  state: VeaselAssistantState;
}

export interface AssistantManifestSyncResponse {
  ok: boolean;
  path: string;
  project_groups: number;
  projects: number;
  presets: number;
  automations: number;
}

export interface AssistantActivityEntry {
  id: number;
  project_id?: string;
  session_id?: string;
  operation_id?: string;
  person_id?: string;
  issue_id?: string;
  event_kind: string;
  title: string;
  summary: string;
  detail?: string;
  detail_json?: string;
  input_tokens?: number;
  output_tokens?: number;
  cost_usd?: number;
  created_at: string;
}

export interface AssistantActivityPage {
  ok: boolean;
  project_id?: string;
  session_id?: string;
  items: AssistantActivityEntry[];
  next_before?: number;
  has_more: boolean;
  total_in_page: number;
}

export type ProjectActivityEntry = AssistantActivityEntry;
export type ProjectActivityPage = AssistantActivityPage;

export interface ProjectActivityQuery {
  session_id?: string;
  person_id?: string;
  issue_id?: string;
  event_kind?: string;
  after?: number;
  before?: number;
  limit?: number;
}

export interface AssistantSessionOperation {
  id: string;
  session_id: string;
  status: 'queued' | 'running' | 'cancelling' | 'completed' | 'failed' | 'cancelled' | 'uncertain' | string;
  provider: string;
  model: string;
  error?: string;
  outcome?: string;
  outcome_summary?: string;
  created_at?: string;
  updated_at?: string;
}

// --- Ops Kanban Board (/api/v1/board/*) ---

export type BoardIssueStatus = 'backlog' | 'todo' | 'in_progress' | 'in_review' | 'done' | 'cancelled';

export type BoardIssuePriority = 'low' | 'medium' | 'high' | 'urgent' | 'p0' | 'p1' | 'p2' | 'p3';

export type BoardIssueAuthorKind = 'human' | 'agent' | 'system';

export interface BoardIssue {
  id: string;
  project_id: string;
  title: string;
  body: string;
  status: BoardIssueStatus | string;
  priority: BoardIssuePriority | string;
  assignee_preset_id: string;
  linked_session_id: string;
  wakeup_at: string;
  wakeup_reason: string;
  created_at: string;
  updated_at: string;
}

export type BoardDeliveryMode = 'add_to_run' | 'after_run' | 'restart' | 'comment_only';

export interface BoardIssueComment {
  id: string;
  issue_id: string;
  author_kind: BoardIssueAuthorKind | string;
  author_id: string;
  body: string;
  mentions: string[];
  delivery_mode?: BoardDeliveryMode | string;
  read_by_agent_at?: string;
  created_at: string;
}

export interface CreateBoardIssueInput {
  project_id: string;
  title: string;
  body?: string;
  status?: BoardIssueStatus | string;
  priority?: BoardIssuePriority | string;
  assignee_preset_id?: string;
  linked_session_id?: string;
  wakeup_at?: string;
  wakeup_reason?: string;
}

export interface BoardIssuePatch {
  project_id?: string;
  title?: string;
  body?: string;
  status?: BoardIssueStatus | string;
  priority?: BoardIssuePriority | string;
  assignee_preset_id?: string;
  linked_session_id?: string;
  wakeup_at?: string;
  wakeup_reason?: string;
}

export interface CreateBoardIssueCommentInput {
  author_kind?: BoardIssueAuthorKind | string;
  author_id?: string;
  body: string;
  delivery_mode?: BoardDeliveryMode | string;
  suppress_targets?: string[];
}

export interface BoardWorkflowStep {
  id: string;
  status: BoardIssueStatus | string;
  label?: string;
  auto_handoff_target?: string;
  target_kind?: 'preset' | 'fleet' | 'member' | string;
  on_done_status?: BoardIssueStatus | string;
  on_reject_status?: BoardIssueStatus | string;
  instructions?: string;
}

export interface BoardProjectWorkflow {
  project_id: string;
  steps: BoardWorkflowStep[];
  updated_at: string;
}

export interface BoardWorkflowResponse {
  ok: boolean;
  workflow: BoardProjectWorkflow;
}

export interface BoardIssueTransitionInput {
  to_status?: BoardIssueStatus | string;
  outcome?: string;
  reason?: string;
}

export interface BoardIssueTransitionResponse {
  ok: boolean;
  issue: BoardIssue;
  handoff_target?: string;
  ping_pong_rounds: number;
  handoffs_24h: number;
  wakeup_triggered: boolean;
}

export interface BoardTriggerPreviewInput {
  body?: string;
  mentions?: string[];
  suppressed_targets?: string[];
}

export interface BoardTriggerPreviewTarget {
  id: string;
  kind: 'preset' | 'fleet' | 'member' | string;
  name: string;
  will_trigger: boolean;
  reason: string;
  active_run_id?: string;
}

export interface BoardTriggerPreviewResponse {
  ok: boolean;
  issue_id: string;
  targets: BoardTriggerPreviewTarget[];
}

export interface ScheduleBoardIssueWakeupInput {
  wakeup_at?: string;
  wakeup_reason?: string;
}

export interface BoardIssuesResponse {
  ok: boolean;
  issues: BoardIssue[];
}

export interface BoardIssueResponse {
  ok: boolean;
  issue: BoardIssue;
  wakeup_triggered?: boolean;
}

export interface BoardIssueDeleteResponse {
  ok: boolean;
  deleted: boolean;
  id: string;
}

export interface BoardIssueCommentsResponse {
  ok: boolean;
  issue_id: string;
  comments: BoardIssueComment[];
}

export interface BoardIssueCommentResponse {
  ok: boolean;
  comment: BoardIssueComment;
  wakeup_triggered?: boolean;
}

export interface BoardWakeupsResponse {
  ok: boolean;
  wakeups: BoardIssue[];
}

// --- Governance Budgets & Behavioral Circuit Breakers (/api/v1/governance/*) ---

export type BudgetScopeKind = 'global' | 'project' | 'preset' | 'session';

export type BreakerActionOnTrip = 'escalate_ask' | 'pause' | 'abort';
export type BreakerEscalationState = 'healthy' | 'steering' | 'constrained' | 'paused';

export interface BudgetPolicy {
  id: string;
  scope_kind: BudgetScopeKind | string;
  scope_id: string;
  max_tokens: number;
  max_usd_cents: number;
  max_consecutive_errors: number;
  max_identical_tool_calls: number;
  max_output_tokens_per_min?: number;
  no_progress_minutes?: number;
  steer_first?: boolean;
  action_on_trip: BreakerActionOnTrip | string;
  enabled: boolean;
  updated_at: string;
}

export interface BudgetPolicyInput {
  id?: string;
  scope_kind: BudgetScopeKind | string;
  scope_id?: string;
  max_tokens?: number;
  max_usd_cents?: number;
  max_consecutive_errors?: number;
  max_identical_tool_calls?: number;
  max_output_tokens_per_min?: number;
  no_progress_minutes?: number;
  steer_first?: boolean;
  action_on_trip?: BreakerActionOnTrip | string;
  enabled?: boolean;
}

export interface CircuitBreakerEvent {
  id: string;
  session_id: string;
  project_id: string;
  preset_id: string;
  reason: string;
  detail: string;
  action_taken: BreakerActionOnTrip | string;
  resolved: boolean;
  created_at: string;
}

export interface GovernanceBudgetsResponse {
  ok: boolean;
  policies: BudgetPolicy[];
}

export interface GovernanceBudgetResponse {
  ok: boolean;
  policy: BudgetPolicy;
}

export interface GovernanceBudgetDeleteResponse {
  ok: boolean;
  deleted: boolean;
  id: string;
}

export interface GovernanceBreakersResponse {
  ok: boolean;
  events: CircuitBreakerEvent[];
}

export interface GovernanceBreakerEventResponse {
  ok: boolean;
  event: CircuitBreakerEvent;
}

// --- Analytics Summary (/api/v1/analytics/summary) ---

export interface AnalyticsDailyActivity {
  date: string;
  runs: number;
  tokens: number;
}

export interface AnalyticsErrorBucket {
  kind: string;
  count: number;
}

export interface AnalyticsSummaryResponse {
  ok?: boolean;
  window: string;
  total_runs: number;
  total_tokens: number;
  total_cost_cents: number;
  failed_runs: number;
  error_buckets: AnalyticsErrorBucket[];
  daily_activity: AnalyticsDailyActivity[];
}

// --- M1 Parity Contracts (Compaction, Checkpoints, Deterministic Review, Triage, ATIF Evals) ---

export interface SessionCompactInput {
  keep_recent?: number;
}

export interface SessionCompactionResponse {
  compacted: boolean;
  bytes_before: number;
  bytes_after: number;
  summarized_messages: number;
  kept_messages: number;
  summary: string;
}

export interface ShadowCheckpointInfo {
  id: string;
  label: string;
  created_at: string;
  workspace: string;
}

export interface ShadowCheckpointListResponse {
  workspace: string;
  checkpoints: ShadowCheckpointInfo[];
}

export interface ShadowCheckpointCreateInput {
  label?: string;
}

export interface ShadowCheckpointPruneInput {
  keep?: number;
}

export interface ShadowCheckpointPruneResult {
  workspace: string;
  kept: number;
  pruned: number;
}

export interface ShadowCheckpointRestoreResult {
  restored_id: string;
  safety_checkpoint: string;
  workspace: string;
}

export interface WorkspaceGitReviewInput {
  scope?: 'uncommitted' | 'unstaged' | 'staged' | 'branch' | 'base' | 'commit' | string;
  base_ref?: string;
  commit?: string;
  directory?: string;
}

export interface ReviewFinding {
  severity: string;
  confidence: string;
  path: string;
  line: number;
  title: string;
  detail: string;
}

export interface ReviewReport {
  mode: string;
  target?: string;
  workspace: string;
  files_changed: string[];
  additions: number;
  deletions: number;
  truncated: boolean;
  findings: ReviewFinding[];
  summary: string;
}

export interface TriageSandboxReport {
  platform: string;
  default_provider: string;
  selected_provider: string;
  os_native_available: boolean;
  os_native_provider: string;
  os_native_executable?: string;
  shell_sandbox_mode: string;
  mcp_sandbox_mode: string;
  shell_network_policy: string;
  fail_closed: boolean;
  container_providers: string[];
  status: string;
  detail: string;
}

export interface TriageHarnessItem {
  id: string;
  name: string;
  exec: string;
  protocol: string;
  status: string;
  installed: boolean;
  version?: string;
  auth_state: string;
  launchable: boolean;
  launch_reason?: string;
}

export interface TriageHarnessesReport {
  total_registered: number;
  verified_count: number;
  experimental_count: number;
  blocked_count: number;
  installed_count: number;
  ready_count: number;
  probes_skipped: boolean;
  api_keys_configured: Record<string, boolean>;
  harnesses: TriageHarnessItem[];
}

export interface TriageSqliteReport {
  db_path: string;
  exists: boolean;
  db_bytes: number;
  wal_bytes: number;
  shm_bytes: number;
  journal_mode: string;
  integrity_ok: boolean;
  schema_version: number;
  expected_schema: number;
  sessions_count: number;
  status: string;
  detail: string;
}

export interface TriageSelfHostedReport {
  self_hosted_enabled: boolean;
  data_dir: string;
  data_dir_exists: boolean;
  api_token_configured: boolean;
  api_token_file_private: boolean;
  master_key_configured: boolean;
  public_url?: string;
  allow_hosts_configured: boolean;
  allow_origins_configured: boolean;
  magic_code_enabled: boolean;
  smtp_configured: boolean;
  oidc_configured: boolean;
  trusted_proxies_configured: boolean;
  web_dir_ready: boolean;
  issues: string[];
}

export interface TriageAudienceStatus {
  id: string;
  label: string;
  ready: boolean;
  status: string;
  summary: string;
  next_steps: string[];
}

export interface TriageReport {
  ok: boolean;
  version: string;
  os: string;
  checked_at: string;
  sandbox: TriageSandboxReport;
  harnesses: TriageHarnessesReport;
  sqlite: TriageSqliteReport;
  self_hosted: TriageSelfHostedReport;
  audiences: TriageAudienceStatus[];
  redaction_guard: string;
}

export interface EvalToolCallInfo {
  name: string;
  signature: string;
  errored: boolean;
  has_exit: boolean;
  exit_code: number;
  command_text: string;
}

export interface EvalTraceSummary {
  schema_version: string;
  session_id: string;
  agent_name: string;
  agent_version: string;
  model_name: string;
  outcome: string;
  step_count: number;
  tool_call_count: number;
  tool_sequence: string[];
  tool_errors: number;
  max_consecutive_repeat_calls: number;
  tokens_reported: boolean;
  prompt_tokens: number;
  completion_tokens: number;
  assistant_messages: string[];
  tool_calls: EvalToolCallInfo[];
}

export interface EvalInspectInput {
  session_id?: string;
  project_id?: string;
  workspace?: string;
  trace_path?: string;
  trace_json?: string;
}

export interface EvalGradeInput {
  session_id?: string;
  project_id?: string;
  workspace?: string;
  trace_path?: string;
  trace_json?: string;
  suite_path?: string;
  suite_json?: string;
  case_id?: string;
  require_completed?: boolean;
  required_tools?: string[];
  forbidden_tools?: string[];
  ordered_tools?: string[];
  max_steps?: number;
  max_tool_errors?: number;
  max_repeat_tool_calls?: number;
  max_prompt_tokens?: number;
  max_completion_tokens?: number;
  require_verified_claims?: boolean;
}

export interface EvalGradeReport {
  trace_path: string;
  suite_id: string;
  case_id: string;
  passed: boolean;
  failures: string[];
  summary: EvalTraceSummary;
}

export interface EvalTrialOutcomeInput {
  case_id: string;
  passed: boolean;
}

export interface EvalScoreInput {
  session_id?: string;
  project_id?: string;
  workspace?: string;
  paths?: string[];
  outcomes?: EvalTrialOutcomeInput[];
  traces?: string[];
  suite_path?: string;
  suite_json?: string;
  case_id?: string;
  k?: number;
  min_pass_at_k?: number;
  min_pass_pow_k?: number;
  promote_threshold?: number;
}

export interface EvalCaseScore {
  case_id: string;
  trials: number;
  passes: number;
  raw_pass_rate: number;
  k: number;
  pass_at_k: number;
  pass_pow_k: number;
  ready_for_regression_promotion: boolean;
}

export interface EvalScoreReport {
  suite_id: string;
  suite_type: string;
  k: number;
  cases_total: number;
  mean_pass_at_k: number;
  mean_pass_pow_k: number;
  promotion_candidates: string[];
  gate_passed: boolean;
  gate_failures: string[];
  cases: EvalCaseScore[];
}

export interface EvalExportInput {
  session_id?: string;
  project_id?: string;
  workspace?: string;
  trace_path?: string;
  trace_json?: string;
}

export interface EvalOtlpExportResponse {
  trace_path: string;
  trace_id: string;
  span_count: number;
  format: string;
  exported_to: string;
  otlp: Record<string, unknown>;
}

// --- M3 Parity Contracts (MCP CRUD/OAuth/Registry, Skills Import, Auth Rotate, Components/ExtHost, Goals, Tasks, Bots, Worktrees Admin, Org Chart & Blueprints) ---

export interface ConfiguredMcpServerInput {
  name: string;
  transport: 'stdio' | 'streamable-http' | string;
  command?: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  url?: string;
  headers?: Record<string, string>;
  credential?: string;
  enabled?: boolean;
  scope?: 'user' | 'project' | string;
  directory?: string;
}

export interface ConfiguredMcpRemoval {
  removed: string;
}

export interface McpCredentialView {
  name: string;
  header_names: string[];
  oauth_refresh?: boolean;
}

export interface McpCredentialCatalog {
  path?: string;
  credentials: McpCredentialView[];
}

export interface McpCredentialInput {
  name: string;
  headers: Record<string, string>;
}

export interface McpCredentialRemoval {
  removed: string;
}

export interface McpOAuthAuthorizeInput {
  credential: string;
  authorization_endpoint: string;
  token_endpoint: string;
  client_id: string;
  redirect_uri: string;
  scope?: string;
  resource?: string;
}

export interface McpOAuthAuthorizeView {
  credential: string;
  state: string;
  authorize_url: string;
  redirect_uri: string;
  code_challenge_method: string;
}

export interface McpOAuthCompleteInput {
  credential: string;
  state?: string;
  code?: string;
  callback_url?: string;
}

export interface McpOAuthRefreshInput {
  credential: string;
}

export interface McpOAuthRefreshClearResult {
  cleared: string;
}

export interface McpRegistryServer {
  schema?: string;
  name: string;
  title?: string;
  description?: string;
  version: string;
  website_url?: string;
  packages: Array<{
    registry_type: string;
    registry_base_url?: string;
    identifier: string;
    version?: string;
    file_sha256?: string;
    runtime_hint?: string;
    transport_type: string;
    transport_url?: string;
  }>;
  remotes: Array<{
    transport_type: string;
    url: string;
    headers?: Array<{ name: string; description?: string; is_required?: boolean; is_secret?: boolean }>;
  }>;
  document_sha256: string;
  verified_digest: boolean;
}

export interface McpRegistryParseResult {
  valid: boolean;
  server: McpRegistryServer;
  sha256: string;
  digest_verified: boolean;
  warnings: string[];
}

export interface McpRegistryValidationResult {
  valid: boolean;
  mode: string;
  name?: string;
  version?: string;
  url?: string;
  sha256?: string;
  digest_verified?: boolean;
  https_only: boolean;
  allow_template_versions: boolean;
  supported_registry_types: string[];
  supported_remote_transports: string[];
  server?: McpRegistryServer;
  warnings?: string[];
}

export interface SkillUrlImportInput {
  url: string;
  ref?: string;
  sha?: string;
  accept_unreviewed: boolean;
}

export interface ImportedUrlSkillRecord {
  id: string;
  schema_version: number;
  source_url: string;
  ref: string;
  resolved_sha: string;
  skill_name: string;
  description: string;
  content_sha256: string;
  permissions: {
    shell: boolean;
    network: boolean;
    filesystem?: string;
    allowed_tools?: string[];
    dangerous_permissions?: string[];
  };
  script_execution: string;
  local_path: string;
  provenance: {
    imported_at: string;
    imported_by?: string;
    review_status: string;
    unreviewed_accepted: boolean;
    refreshed_at?: string;
  };
}

export interface ImportedUrlSkillResponse {
  ok: boolean;
  skill: ImportedUrlSkillRecord;
}

export interface AuthRotationResponse {
  rotated: boolean;
}

export interface PluginComponentView {
  plugin: string;
  kind: 'skill' | 'mcp' | 'agent' | string;
  name: string;
  enabled: boolean;
}

export interface PluginComponentCatalog {
  path?: string;
  components: PluginComponentView[];
}

export interface PluginComponentToggleInput {
  plugin: string;
  kind: 'skill' | 'mcp' | 'agent' | string;
  name: string;
  enabled: boolean;
}

export interface ExtensionHostActivatedInfo {
  id: string;
  version: string;
  code_loading_ms: number;
  activate_ms: number;
  failed: boolean;
  error?: string;
}

export interface ExtensionHostCommandInfo {
  command: string;
  extension_id?: string;
  title?: string;
  registered: boolean;
}

export interface ExtensionHostNotice {
  severity: string;
  message: string;
  created_at: string;
}

export interface ExtensionHostStatus {
  available: boolean;
  runtime: string;
  runtime_mode: string;
  runtime_path?: string;
  state: string;
  pid: number;
  socket_path?: string;
  last_error?: string;
  loaded_count: number;
  activated: ExtensionHostActivatedInfo[];
  activated_ids: string[];
  commands: ExtensionHostCommandInfo[];
  diagnostics_count: number;
  notices: ExtensionHostNotice[];
  output_channels: Array<{ id: string; label: string; bytes: number }>;
}

export interface ExtensionManifestSummary {
  id: string;
  name: string;
  display_name?: string;
  version: string;
  description?: string;
  publisher?: string;
  root?: string;
  activation_events?: string[];
  contributes?: {
    commands?: Array<{ command: string; title?: string }>;
  };
}

export interface ExtensionCatalogWithHost {
  extensions: ExtensionManifestSummary[];
  roots: Array<{ path: string; source?: string; scope?: string; count?: number }>;
  diagnostics: Array<{ extension_id?: string; path?: string; message: string; severity?: string }>;
  host_status: ExtensionHostStatus;
  activated_ids: string[];
}

export interface ExtensionActivationResult {
  event?: string;
  extension_id?: string;
  activated: string[];
  activated_ids: string[];
  deduplicated: boolean;
  runtime: string;
  state: string;
}

export interface ExtensionCommandResult {
  command: string;
  executed: boolean;
  result_json?: string;
  runtime: string;
}

export interface GoalRepositorySpec {
  owner: string;
  name: string;
  path: string;
}

export interface GoalCriterionSpec {
  id: string;
  description: string;
  verification: string;
}

export interface GoalTaskSpec {
  id: string;
  title: string;
  repository: string;
  base_sha: string;
  paths: string[];
  depends_on: string[];
  recipe: string;
  runner: string;
  verifier: string;
  permissions?: string[];
  verifier_provider?: string;
  verifier_model?: string;
  evidence_type?: string;
  artifact_digest?: string;
}

export interface GoalAdmission {
  schema_version: 1 | 2;
  id: string;
  title: string;
  project_id?: string;
  authorized_repositories: GoalRepositorySpec[];
  authorized_paths?: string[];
  acceptance_criteria: GoalCriterionSpec[];
  deadline: string;
  budget: {
    max_attempts: number;
    wall_seconds: number;
    provider_turns: number;
  };
  delivery_mode: string;
  policy_ceiling?: string[];
  tasks: GoalTaskSpec[];
}

export interface GoalAdmittedSummary {
  id: string;
  title: string;
  status: string;
  created_at: string;
}

export interface GoalPreflightReport {
  goal_id: string;
  checkouts_validated: boolean;
  repositories: Array<{
    owner?: string;
    name?: string;
    path?: string;
    valid?: boolean;
    head_sha?: string;
    detail?: string;
  }>;
  diagnostics: Array<{
    code?: string;
    message: string;
  }>;
}

export interface GoalTaskAttemptProjection {
  attempt: number;
  status: string;
  session_id?: string;
  operation_id?: string;
  worktree_path?: string;
  base_sha?: string;
  candidate_sha?: string;
  verification_verdict?: string;
  accepted?: boolean;
  created_at?: string;
}

export interface GoalTaskProjectionItem {
  id: string;
  title: string;
  repository: string;
  base_sha: string;
  paths: string[];
  depends_on: string[];
  recipe: string;
  runner: string;
  verifier: string;
  permissions?: string[];
  status: string;
  attempt_count: number;
  attempts: GoalTaskAttemptProjection[];
  verifier_provider?: string;
  verifier_model?: string;
}

export interface GoalTasksProjection {
  goal_id: string;
  status: string;
  policy_ceiling?: string[];
  tasks: GoalTaskProjectionItem[];
}

export interface GoalTaskStartRequest {
  title: string;
  prompt: string;
  preferred_model?: string;
  permission_mode?: string;
}

export interface GoalTaskDispatchResponse {
  goal_id: string;
  task_id: string;
  attempt: number;
  session_id: string;
  operation_id: string;
  worktree_path: string;
  base_sha: string;
  operation_status: string;
}

export interface GoalTaskAcceptanceRequest {
  attempt: number;
  candidate_sha: string;
  decision: 'accept' | 'reject';
}

export interface GoalNonGitAcceptanceRequest {
  attempt: number;
  evidence_type: 'creative' | 'research' | 'distribution' | 'media_qa';
  artifact_path?: string;
  artifact_digest: string;
  root_path?: string;
  receipt: Record<string, unknown>;
  decision: 'accept';
}

export interface GoalTaskReceiptProjection {
  schema_version: number;
  goal_id: string;
  task_id: string;
  attempt: number;
  verification_receipt?: {
    repository: string;
    base_sha: string;
    candidate_sha: string;
    verifier_id: string;
    verifier_version: string;
    reviewer_provider: string;
    reviewer_model: string;
    reviewer_run_id: string;
    lease_generation: number;
    verdict: string;
    changed_paths: string[];
    created_at: string;
  };
  acceptance_receipt?: {
    repository: string;
    base_sha: string;
    candidate_sha: string;
    decision: string;
    actor: string;
    integrity_checks: string[];
    created_at: string;
  };
}

export type WorkTaskStatus = 'open' | 'claimed' | 'blocked' | 'done' | 'cancelled';

export interface WorkTask {
  id: string;
  goal_id?: string;
  team_id?: string;
  title: string;
  description: string;
  status: WorkTaskStatus | string;
  owner_session_id?: string;
  owner_worker_id?: string;
  lease_expires_at?: string;
  owned_paths: string[];
  owned_symbols: string[];
  depends_on: string[];
  created_at: string;
  updated_at: string;
}

export interface WorkTaskEdge {
  task_id: string;
  depends_on_task_id: string;
}

export interface WorkTaskGraph {
  tasks: WorkTask[];
  edges: WorkTaskEdge[];
  ready_ids: string[];
}

export interface WorkTaskCreateInput {
  id?: string;
  goal_id?: string;
  team_id?: string;
  title: string;
  description?: string;
  owned_paths?: string[];
  owned_symbols?: string[];
  depends_on?: string[];
}

export interface WorkTaskClaimInput {
  session_id?: string;
  worker_id: string;
  lease_seconds?: number;
}

export interface BotGatewayConfig {
  id: string;
  provider: 'slack' | 'discord' | 'telegram' | string;
  name: string;
  enabled: boolean;
  project_id?: string;
  workspace?: string;
  person_id?: string;
  permission_mode: string;
  allowed_sender_ids: string[];
  allowed_channel_ids: string[];
  local_dev_allow_all: boolean;
  has_bot_token: boolean;
  has_signing_secret: boolean;
  telegram_api_base_url?: string;
  created_at: string;
  updated_at: string;
}

export interface BotGatewayInput {
  id?: string;
  provider: 'slack' | 'discord' | 'telegram' | string;
  name: string;
  enabled?: boolean;
  project_id?: string;
  workspace?: string;
  person_id?: string;
  permission_mode?: string;
  allowed_sender_ids?: string[];
  allowed_channel_ids?: string[];
  local_dev_allow_all?: boolean;
  bot_token?: string;
  signing_secret?: string;
  telegram_api_base_url?: string;
}

export interface BotGatewayListResponse {
  ok: boolean;
  gateways: BotGatewayConfig[];
}

export interface BotGatewayResponse {
  ok: boolean;
  gateway: BotGatewayConfig;
}

export interface BotGatewayDeleteResponse {
  ok: boolean;
  deleted: boolean;
  id: string;
}

export interface WorkspaceWorktreeAdminEntry {
  path: string;
  branch?: string;
  base_commit?: string;
  is_main: boolean;
  locked: boolean;
  missing: boolean;
  dirty: boolean;
  unmerged: boolean;
  disk_bytes: number;
}

export interface WorkspaceWorktreesAdminResponse {
  ok: boolean;
  worktrees: WorkspaceWorktreeAdminEntry[];
}

export interface OrgChartNode {
  person: Person;
  reports_to?: string;
  department?: string;
  title?: string;
  org_id?: string;
  depth: number;
  direct_reports_count: number;
  direct_report_ids: string[];
  manager_missing?: boolean;
}

export interface PeopleOrgChartResponse {
  ok: boolean;
  nodes: OrgChartNode[];
  escalation_chain?: Person[];
  total: number;
}

export interface CompanyBlueprint {
  schema_version: string;
  kind: string;
  template_id?: string;
  org: {
    name?: string;
    slug?: string;
    description?: string;
    mission?: string;
  };
  people: Array<Record<string, unknown>>;
  teams: Array<Record<string, unknown>>;
  fleets: Array<Record<string, unknown>>;
  budget_policies: Array<Record<string, unknown>>;
  autopilots: Array<Record<string, unknown>>;
  starter_intents: Array<Record<string, unknown>>;
  starter_goals: Array<Record<string, unknown>>;
}

export interface CompanyBlueprintTemplatesResponse {
  ok: boolean;
  templates: CompanyBlueprint[];
  total: number;
}

export interface CompanyBlueprintTemplateResponse {
  ok: boolean;
  template: CompanyBlueprint;
}

export interface CompanyBlueprintImportResult {
  ok: boolean;
  dry_run: boolean;
  applied: boolean;
  org_id?: string;
  org_slug: string;
  effective_permission_mode: string;
  validation: {
    valid: boolean;
    errors: string[];
    warnings: string[];
    summary: {
      people_count: number;
      teams_count: number;
      fleets_count: number;
      budget_policies_count: number;
      autopilots_count: number;
      starter_intents_count: number;
      starter_goals_count: number;
    };
  };
  actions: Array<{ kind: string; id: string; action: string; permission_mode?: string }>;
  created_count: number;
  updated_count: number;
  unchanged_count: number;
}

export interface EnterpriseSecretRecord {
  id: string;
  org_id: string;
  scope_kind: string;
  scope_id: string;
  name: string;
  key_id: string;
  updated_at: string;
}

export interface OrgSecretsListResponse {
  ok: boolean;
  secrets: EnterpriseSecretRecord[];
}

export interface OrgSecretResponse {
  ok: boolean;
  secret: EnterpriseSecretRecord;
}

export interface OrgInviteAcceptResponse {
  ok: boolean;
  member: Record<string, unknown>;
  token?: string;
}
