/**
 * Typed client response/request DTOs mirrored from the Veasel V backend
 * (`docs/openapi.yaml` and V structs).
 */

export interface VersionResponse {
  ok: boolean;
  version: string;
  commit?: string;
  uptime_s?: number;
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

/** Workspace people/<id>.json, validated by the V backend before persistence. */
export interface Person {
  spec: 'agent-toolkit/person@1';
  id: string;
  name: string;
  role: string;
  goal: string;
  archived: boolean;
  definition_id?: string;
  avatar?: { character?: string; accent?: string };
  preferred_provider?: string;
  preferred_model?: string;
  capabilities?: string[];
  skills?: string[];
  mcp_servers?: string[];
  isolation?: 'inherited' | 'worktree' | 'session';
  budget?: { max_tokens?: number; max_cost_usd?: number; max_seconds?: number };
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
}

export interface ProjectGitLogResponse {
  ok: boolean;
  project: string;
  commits: GitCommitInfo[];
  detail: string;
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

export interface ProjectListEntry {
  name: string;
  target: string;
  status: string;
}

export interface ProjectListResponse {
  ok: boolean;
  projects: ProjectListEntry[];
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
  | 'social.paused';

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
    | 'draft'
    | 'review_pending'
    | 'approved'
    | 'scheduled'
    | 'publishing'
    | 'published'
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
