/**
 * Focus session model (ADR-044). One canonical thread/turn/event vocabulary
 * shared by the Electron session runtime and the renderer. Provider adapters
 * normalise their native streams into these events; the journal on disk is
 * the only source of truth for history.
 *
 * Declaration-only module: it is imported by both the commonjs Electron
 * build (whose rootDir is electron/) and the renderer bundle.
 */

export type FocusProviderId =
  | 'claude'
  | 'codex'
  | 'opencode'
  | 'muse'
  | 'cursor-agent'
  | 'agy'
  | 'copilot-cli'
  | 'pi'
  | 'goose'
  | 'aider'
  | 'qwen-code'
  | 'veasel'
  | (string & {});

/** Provider attached to an existing thread; canonical sessions may not record one. */
export type FocusThreadProviderId = FocusProviderId | 'unknown';

/** How much the agent may do without asking. Mapped per provider. */
export type FocusPermissionMode = 'ask' | 'accept-edits' | 'plan' | 'bypass';

export type FocusThreadStatus = 'idle' | 'running' | 'awaiting-approval' | 'awaiting-input' | 'interrupted' | 'error';

export interface FocusModelOption {
  id: string;
  label: string;
  description?: string;
  supportedEfforts?: string[];
}

export interface FocusProviderCapabilities {
  /** Structured Focus sessions are implemented for this provider. */
  sessions: boolean;
  approvals: boolean;
  interrupt: boolean;
  resume: boolean;
  modelSwitch: boolean;
  /** Whether a new message can be accepted during an active turn. Defaults to false. */
  sendWhileRunning?: boolean;
  /** Permission modes this adapter can actually apply for the provider. */
  permissionModes?: FocusPermissionMode[];
}

export interface FocusProviderStatus {
  id: FocusProviderId;
  label: string;
  installed: boolean;
  binary: string | null;
  version: string | null;
  /** `ready` only when the provider's own CLI reports a signed-in account. */
  auth: 'ready' | 'signed-out' | 'unknown';
  /** Human-readable, never contains account identifiers. */
  authDetail: string;
  /** Command the user can run to sign in, when signed out. */
  signInHint: string | null;
  /** Backend launch gate explanation for discovered but unavailable runners. */
  launchBlocker?: string | null;
  models: FocusModelOption[];
  supportedEfforts?: string[];
  capabilities: FocusProviderCapabilities;
  category?: 'cli' | 'http';
  checkedAt: string;
}

export interface FocusUsage {
  /** Fresh input tokens (including cache writes). */
  inputTokens: number;
  /** Input tokens served from the provider's prompt cache. */
  cachedInputTokens: number;
  outputTokens: number;
  /** Provider-reported API-equivalent cost; null when the provider reports none. */
  costUsd: number | null;
}

export interface FocusThread {
  id: string;
  title: string;
  workspace: string;
  projectName: string | null;
  cwd: string;
  provider: FocusThreadProviderId;
  /** The model the user picked; null means the provider's default. */
  model: string | null;
  /** The model the provider reported it is actually using. */
  resolvedModel: string | null;
  /** Canonical reasoning effort preference ('low', 'medium', 'high', 'xhigh', 'max', etc.); null means Default. */
  reasoningEffort?: string | null;
  permissionMode: FocusPermissionMode;
  /** Provider-native session/thread id used for resume; null until the provider reports one. */
  providerSessionId: string | null;
  status: FocusThreadStatus;
  createdAt: string;
  updatedAt: string;
  turns: number;
  lastError: string | null;
  usage: FocusUsage;
  sessionKind?: string;
  parentSessionId?: string;
  parentTurnIndex?: number;
  branchLabel?: string;
}

/** Canonical persisted operation state for a session, used by activity views. */
export interface FocusOperation {
  id: string;
  sessionId: string;
  status: string;
  provider: string;
  model: string;
  createdAt: string;
  updatedAt: string;
}

export type FocusToolKind = 'command' | 'edit' | 'read' | 'search' | 'web' | 'agent' | 'other';

export type FocusApprovalDecision = 'allow' | 'allow-session' | 'allow-project' | 'deny';

export interface FocusApprovalRule {
  id: string;
  scope: 'session' | 'project' | string;
  scope_kind?: 'session' | 'project' | string;
  scope_id?: string;
  tool: string;
  tool_name?: string;
  pattern?: string;
  createdAt: string;
}

export interface FocusGitCompareCommit {
  hash: string;
  short: string;
  subject: string;
  author: string;
  date: string;
}

export interface FocusGitCompareResult {
  base: string;
  head: string;
  mode: 'two' | 'three';
  merge_base?: string;
  ahead: number;
  behind: number;
  files: Array<{
    path: string;
    status: string;
    additions?: number;
    deletions?: number;
    diff?: string;
  }>;
  commits?: FocusGitCompareCommit[];
  diff?: string;
  truncated?: boolean;
}

export interface FocusGitPushResult {
  ok: boolean;
  remote: string;
  branch: string;
  requiresConfirmation?: boolean;
  confirmationKind?: 'push_hooks' | 'default_branch';
  prePushHookOutput?: string;
  detail?: string;
  output?: string;
}

export interface FocusGitPrResult {
  ok: boolean;
  url?: string;
  number?: number;
  title: string;
  base: string;
  head: string;
  draft: boolean;
  detail?: string;
}

export interface FocusUserInputOption {
  label: string;
  description: string;
}

export interface FocusUserInputQuestion {
  id: string;
  header: string;
  question: string;
  isOther: boolean;
  isSecret: boolean;
  options: FocusUserInputOption[];
}

export type FocusEventBody =
  | { type: 'user'; text: string }
  | { type: 'turn.started'; model: string | null }
  | { type: 'assistant'; itemId: string; text: string }
  | { type: 'reasoning'; itemId: string; text: string }
  | {
      type: 'tool.started';
      itemId: string;
      name: string;
      kind: FocusToolKind;
      title: string;
      input: unknown;
      /** Set when the call was made by a provider-native subagent. */
      parentItemId: string | null;
    }
  | { type: 'tool.finished'; itemId: string; ok: boolean; output: string; truncated: boolean }
  | {
      type: 'approval.requested';
      requestId: string;
      itemId: string | null;
      tool: string;
      kind: FocusToolKind;
      title: string;
      input: unknown;
      canAllowForSession: boolean;
    }
  | {
      type: 'approval.resolved';
      requestId: string;
      decision: FocusApprovalDecision;
      by: 'user' | 'interrupt' | 'shutdown';
    }
  | { type: 'userInput.requested'; requestId: string; questions: FocusUserInputQuestion[] }
  | { type: 'userInput.resolved'; requestId: string; by: 'user' | 'provider' | 'interrupt' | 'shutdown' }
  | {
      type: 'turn.finished';
      outcome: 'completed' | 'interrupted' | 'failed';
      /**
       * The server's finer, fact-derived outcome when it differs from the
       * three-way lifecycle above: a failed lifecycle that applied edits is
       * 'partial', a completed one with denied/expired approvals is
       * 'completed_with_denials'. Absent on older servers.
       */
      outcomeDetail?: 'completed_with_denials' | 'partial' | 'uncertain';
      detail: string | null;
      durationMs: number | null;
      usage: FocusUsage | null;
    }
  | { type: 'notice'; level: 'info' | 'warning' | 'error'; text: string };

export type FocusEvent = { seq: number; at: string; turn: number } & FocusEventBody;

export interface FocusThreadSnapshot {
  thread: FocusThread;
  events: FocusEvent[];
}

/** Pushed from main to the renderer. Deltas are live-only and never journaled. */
export type FocusLiveUpdate =
  | { kind: 'event'; threadId: string; event: FocusEvent }
  | { kind: 'delta'; threadId: string; itemId: string; channel: 'assistant' | 'reasoning'; text: string }
  | { kind: 'thread'; thread: FocusThread }
  /** The thread's lifecycle status changed (for example a turn started). */
  | { kind: 'status'; threadId: string; status: FocusThreadStatus }
  /** The backend stopped answering (or answered again) while a turn was being watched. */
  | { kind: 'connection'; threadId: string; online: boolean }
  | { kind: 'removed'; threadId: string }
  /** The server-side state changed (for example a new pending approval): re-read this thread. */
  | { kind: 'refresh'; threadId: string };

export interface FocusCreateThreadInput {
  cwd: string;
  projectName: string | null;
  provider: FocusProviderId;
  model: string | null;
  reasoningEffort?: string | null;
  permissionMode: FocusPermissionMode;
  title?: string;
  pluginAgent?: string;
  systemPrompt?: string;
  skills?: string[];
}

export interface FocusThreadPatch {
  title?: string;
  provider?: FocusProviderId | string | null;
  model?: string | null;
  reasoningEffort?: string | null;
  permissionMode?: FocusPermissionMode;
}

export type FocusResult<T> = { ok: true; value: T } | { ok: false; error: string; status?: number };

export interface FocusProjectRepo {
  id?: string;
  name: string;
  path: string;
  defaultBranch?: string;
}

export interface FocusGitChange {
  path: string;
  /** Porcelain index (staged) column; ' ' when unchanged. */
  index: string;
  /** Porcelain working-tree column; ' ' when unchanged. */
  worktree: string;
  untracked: boolean;
}

export interface FocusGitChanges {
  branch: string;
  changes: FocusGitChange[];
  truncated: boolean;
}

export interface FocusGitDiff {
  path: string;
  staged: boolean;
  diff: string;
  truncated: boolean;
}

export interface FocusGitWorktree {
  path: string;
  head?: string;
  branch?: string;
  locked: boolean;
  missing: boolean;
  is_main: boolean;
}

export interface FocusGitWorktreeCatalog {
  worktrees: FocusGitWorktree[];
}

export interface FocusCreateWorktreeInput {
  directory?: string;
  path: string;
  branch?: string;
  new_branch?: string;
}

export interface FocusSteeringDirective {
  id: string;
  session_id: string;
  operation_id?: string;
  project_id?: string;
  person_id?: string;
  issue_id?: string;
  author: string;
  priority: 'normal' | 'high' | 'urgent' | string;
  directive: string;
  status: 'queued' | 'injected_mid_turn' | 'delivered_next_turn' | 'cancelled' | string;
  delivery_channel: string;
  created_at: string;
  applied_at?: string;
}

export interface FocusSteerResult {
  ok: boolean;
  session_id: string;
  supports_mid_run_steer: boolean;
  directive?: FocusSteeringDirective;
  directives?: FocusSteeringDirective[];
  pending_count: number;
}

export interface FocusSessionTreeCheckpoint {
  turn_index: number;
  checkpoint_id: string;
  label: string;
  created_at: string;
}

export interface FocusSessionTreeNode {
  id: string;
  title: string;
  directory: string;
  created_at: string;
  parent_session_id: string;
  parent_turn_index: number;
  branch_label: string;
  turn_count: number;
  status: string;
  checkpoint_id: string;
  checkpoint_ids: string[];
  checkpoints: FocusSessionTreeCheckpoint[];
  depth: number;
  is_current: boolean;
  children: FocusSessionTreeNode[];
}

export interface FocusSessionTree {
  root_session_id: string;
  current_session_id: string;
  total_nodes: number;
  ancestors: string[];
  root: FocusSessionTreeNode;
}

export interface FocusSessionForkInput {
  turn_index?: number;
  label?: string;
  checkpoint_id?: string;
}

export interface FocusSessionRewindInput {
  turn_index: number;
  checkpoint_id?: string;
  restore_checkpoint?: boolean;
}

export interface FocusSessionRewindResult {
  session_id: string;
  previous_turn_count: number;
  rewound_turn_count: number;
  removed_messages: number;
  checkpoint_restored: boolean;
  restored_checkpoint_id: string;
  safety_checkpoint_id: string;
}

export interface FocusSubagentRun {
  id: string;
  request_id: string;
  parent_session_id: string;
  parent_operation_id: string;
  child_session_id: string;
  child_operation_id: string;
  agent_id: string;
  requested_title: string;
  task: string;
  target_provider: string;
  target_model: string;
  provider: string;
  model: string;
  depth: number;
  status: string;
  result: string;
  error: string;
  cancel_requested: boolean;
  outcome_claimed: boolean;
  workspace_ready: boolean;
  workspace_started: boolean;
  workspace_base_commit: string;
  input_tokens: number;
  output_tokens: number;
  usage_reported: boolean;
  reported_cost_usd?: number | null;
}

export interface FocusSkillSummary {
  key: string;
  name: string;
  description: string;
  source: string;
  scope: string;
  root: string;
  allowed_tools_declared?: boolean;
  allowed_tools?: string[];
}

export interface FocusCompactResult {
  compacted: boolean;
  bytes_before: number;
  bytes_after: number;
  summarized_messages: number;
  kept_messages: number;
  summary?: string;
  reason?: string;
  summary_preview?: string;
}

export interface FocusSessionUsageSummary {
  session_id: string;
  completed_turns: number;
  reported_turns: number;
  input_tokens: number;
  output_tokens: number;
  usage_reported: boolean;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  cache_reported: boolean;
  reasoning_tokens: number;
  reasoning_reported: boolean;
  allowance_usd: number;
  allowance_reported: boolean;
  cost: string;
}

export interface FocusGlobalUsageModelSummary {
  provider: string;
  model: string;
  completed_turns: number;
  reported_turns: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  cache_reported: boolean;
  cache_reported_turns: number;
  reasoning_tokens: number;
  reasoning_reported: boolean;
  reasoning_reported_turns: number;
  cost: string;
}

export interface FocusGlobalUsageSummary {
  sessions: number;
  completed_turns: number;
  reported_turns: number;
  input_tokens: number;
  output_tokens: number;
  usage_reported: boolean;
  cache_read_tokens: number;
  cache_creation_tokens: number;
  cache_reported: boolean;
  reasoning_tokens: number;
  reasoning_reported: boolean;
  allowance_usd: number;
  allowance_reported: boolean;
  cost: string;
  models: FocusGlobalUsageModelSummary[];
}

export interface FocusAgentTokenBudgetSummary {
  root_session_id: string;
  per_child_token_limit: number;
  parent_token_limit: number;
  reserved_tokens: number;
  accounted_tokens: number;
  actual_tokens: number;
  provider_calls: number;
  usage_reported_calls: number;
  usage_complete: boolean;
  reported_cost_usd?: number | null;
  cost_reported_calls: number;
  cost_reported: boolean;
  parent_cost_limit_usd?: number | null;
  reserved_cost_usd: number;
  cost_bounded: boolean;
}

export interface FocusUsageBundle {
  global: FocusGlobalUsageSummary;
  session?: FocusSessionUsageSummary | null;
  budget?: FocusAgentTokenBudgetSummary | null;
}

export interface FocusAnalyticsErrorBucket {
  kind: string;
  count: number;
}

export interface FocusAnalyticsDailyActivity {
  date: string;
  runs: number;
  tokens: number;
}

export interface FocusAnalyticsSummary {
  window: string;
  total_runs: number;
  total_tokens: number;
  total_cost_cents: number;
  failed_runs: number;
  error_buckets: FocusAnalyticsErrorBucket[];
  daily_activity: FocusAnalyticsDailyActivity[];
}

export interface FocusWorkspaceMap {
  text: string;
  bytes: number;
  estimated_token_bound: number;
  budget_bytes: number;
  file_count: number;
  symbol_count: number;
  files_scanned: number;
  truncated: boolean;
  untrusted: boolean;
  ranked_paths: string[];
}

export interface FocusOperationDetail extends FocusOperation {
  error?: string;
  resolvedProvider?: string;
  resolvedModel?: string;
  permissionMode?: string;
  outcome?: string;
  outcomeSummary?: string;
  inputTokens?: number;
  outputTokens?: number;
  usageReported?: boolean;
}

export interface FocusOperationResult {
  session_id: string;
  operation_id: string;
  status: string;
  provider: string;
  model: string;
  content: string;
  trajectory?: string;
  input_tokens?: number;
  output_tokens?: number;
  usage_reported?: boolean;
  cache_read_tokens?: number;
  cache_creation_tokens?: number;
  cache_reported?: boolean;
  reasoning_tokens?: number;
  reasoning_reported?: boolean;
}

export interface FocusContextHandoff {
  artifact_id: string;
  session_id: string;
  source_operation_id: string;
  next_operation_id: string;
  source_provider: string;
  source_model: string;
  target_provider: string;
  target_model: string;
  context_mode: string;
  transcript_bytes: number;
  omitted_message_count: number;
  transcript_complete: boolean;
  fallback_reason: string;
  workspace_snapshot_ref: string;
  workspace_snapshot_scope: string;
  created_at: string;
}

export interface FocusSessionHandoffInput {
  title?: string;
  goal?: string;
  note?: string;
}

export interface FocusSessionHandoffResult {
  source_session_id: string;
  target_session: {
    id: string;
    title: string;
    directory: string;
    created_at: string;
  };
  summary: string;
  goal: string;
  touched_files: string[];
  verified_receipts: string[];
  remaining_tasks: string[];
  git_branch: string;
  git_head: string;
  seeded_message_id: number;
}

export interface FocusDelegateSubagentInput {
  task: string;
  agent_id?: string;
  request_id?: string;
  parent_operation_id?: string;
  reasoning_effort?: string;
  target?: {
    provider: string;
    model: string;
    reasoning_effort?: string;
  };
}

export interface FocusRemoveWorktreeInput {
  directory?: string;
  path: string;
  force?: boolean;
}

export interface FocusLockWorktreeInput {
  directory?: string;
  path: string;
  locked: boolean;
  reason?: string;
}

export interface FocusWorktreeAdminEntry {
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

export interface FocusShadowCheckpoint {
  id: string;
  label: string;
  created_at: string;
  workspace: string;
}

export interface FocusShadowCheckpointRestoreResult {
  restored_id: string;
  safety_checkpoint: string;
  workspace: string;
}

export interface FocusShadowCheckpointPruneResult {
  workspace: string;
  kept: number;
  pruned: number;
}

export interface FocusReviewFinding {
  severity: string;
  confidence: string;
  path: string;
  line: number;
  title: string;
  detail: string;
}

export interface FocusDeterministicReviewInput {
  scope?: 'uncommitted' | 'base' | 'commit';
  base_ref?: string;
  commit?: string;
}

export interface FocusDeterministicReviewResult {
  mode: string;
  target?: string;
  workspace: string;
  files_changed: string[];
  additions: number;
  deletions: number;
  truncated: boolean;
  findings: FocusReviewFinding[];
  summary: string;
}

export interface FocusSessionSkillSelection {
  plugin_name: string;
  skill_name: string;
}

export interface FocusSessionSkillInvokeResult {
  plugin_name: string;
  skill_name: string;
  pending: FocusSessionSkillSelection[];
}

export interface FocusSessionMcpServerSelection {
  plugin_name: string;
  server_name: string;
  workspace_write_access: boolean;
}

export interface FocusBridge {
  providers: (options?: { refresh?: boolean }) => Promise<FocusProviderStatus[]>;
  listThreads: () => Promise<FocusThread[]>;
  listOperations: (threadId?: string) => Promise<FocusOperationDetail[]>;
  getOperationResult?: (threadId: string, opId: string) => Promise<FocusResult<FocusOperationResult>>;
  cancelOperation?: (threadId: string, opId: string) => Promise<FocusResult<{ operation_id: string; status: string }>>;
  createThread: (input: FocusCreateThreadInput) => Promise<FocusResult<FocusThread>>;
  readThread: (id: string) => Promise<FocusThreadSnapshot | null>;
  readOlderMessages?: (
    id: string,
    beforeMessageId?: number,
    limit?: number,
  ) => Promise<FocusResult<{ events: FocusEvent[]; oldestMessageId: number | null; hasMore: boolean }>>;
  updateThread: (id: string, patch: FocusThreadPatch) => Promise<FocusResult<FocusThread>>;
  renameThread?: (id: string, title: string) => Promise<FocusResult<FocusThread>>;
  compactThread?: (id: string, reason?: string) => Promise<FocusResult<FocusCompactResult>>;
  deleteThread: (id: string) => Promise<FocusResult<true>>;
  send: (id: string, text: string) => Promise<FocusResult<true>>;
  respondApproval: (id: string, requestId: string, decision: FocusApprovalDecision) => Promise<FocusResult<true>>;
  listApprovalRules?: (id: string) => Promise<FocusResult<FocusApprovalRule[]>>;
  revokeApprovalRule?: (id: string, ruleId: string) => Promise<FocusResult<true>>;
  respondUserInput: (id: string, requestId: string, answers: Record<string, string[]>) => Promise<FocusResult<true>>;
  interrupt: (id: string) => Promise<FocusResult<true>>;
  getUsage?: (threadId?: string) => Promise<FocusResult<FocusUsageBundle>>;
  getAnalyticsSummary?: (window?: string) => Promise<FocusResult<FocusAnalyticsSummary>>;
  getWorkspaceMap?: (threadId: string, hint?: string) => Promise<FocusResult<FocusWorkspaceMap>>;
  listContextHandoffs?: (threadId: string) => Promise<FocusResult<FocusContextHandoff[]>>;
  createContextHandoff?: (
    threadId: string,
    body?: FocusSessionHandoffInput,
  ) => Promise<FocusResult<FocusSessionHandoffResult>>;
  /** Read-only git working-tree view of the session's directory (or a sibling repo in the same project). */
  gitChanges: (id: string, directory?: string) => Promise<FocusResult<FocusGitChanges>>;
  gitDiff: (
    id: string,
    path: string,
    staged: boolean,
    scope?: 'working' | 'merge-base',
    directory?: string,
  ) => Promise<FocusResult<FocusGitDiff>>;
  gitGraph?: (
    id: string,
    limit?: number,
    directory?: string,
  ) => Promise<
    FocusResult<
      Array<{
        hash: string;
        short: string;
        parents: string[];
        author: string;
        date: string;
        subject: string;
        refs: string[];
        worktree_paths?: string[];
      }>
    >
  >;
  gitCompare?: (
    id: string,
    base: string,
    head: string,
    mode?: 'two' | 'three',
    directory?: string,
  ) => Promise<FocusResult<FocusGitCompareResult>>;
  gitPush?: (
    id: string,
    options?: {
      directory?: string;
      remote?: string;
      branch?: string;
      confirmDefaultBranch?: boolean;
      confirmPushHooks?: boolean;
    },
  ) => Promise<FocusResult<FocusGitPushResult>>;
  gitCreatePr?: (
    id: string,
    input: { directory?: string; title: string; body: string; base?: string; draft?: boolean },
  ) => Promise<FocusResult<FocusGitPrResult>>;
  gitWorktrees?: (id: string, directory?: string) => Promise<FocusResult<FocusGitWorktreeCatalog>>;
  createWorktree?: (id: string, input: FocusCreateWorktreeInput) => Promise<FocusResult<FocusGitWorktree>>;
  removeWorktree?: (
    id: string,
    input: FocusRemoveWorktreeInput,
  ) => Promise<FocusResult<{ removed: string; force: boolean }>>;
  lockWorktree?: (id: string, input: FocusLockWorktreeInput) => Promise<FocusResult<FocusGitWorktree>>;
  pruneWorktrees?: (id: string, directory?: string) => Promise<FocusResult<FocusGitWorktreeCatalog>>;
  adminWorktrees?: (options?: {
    directory?: string;
    projectId?: string;
  }) => Promise<FocusResult<FocusWorktreeAdminEntry[]>>;
  createCheckpoint?: (id: string, label?: string) => Promise<FocusResult<FocusShadowCheckpoint>>;
  listCheckpoints?: (id: string) => Promise<FocusResult<FocusShadowCheckpoint[]>>;
  restoreCheckpoint?: (id: string, cpId: string) => Promise<FocusResult<FocusShadowCheckpointRestoreResult>>;
  pruneCheckpoints?: (id: string, keep?: number) => Promise<FocusResult<FocusShadowCheckpointPruneResult>>;
  runDeterministicReview?: (
    id: string,
    input?: FocusDeterministicReviewInput,
  ) => Promise<FocusResult<FocusDeterministicReviewResult>>;
  steer?: (
    id: string,
    text: string,
    options?: { priority?: 'normal' | 'high' | 'urgent' },
  ) => Promise<FocusResult<FocusSteerResult>>;
  listSteer?: (id: string) => Promise<FocusResult<FocusSteerResult>>;
  forkThread?: (id: string, input?: FocusSessionForkInput) => Promise<FocusResult<FocusThread>>;
  rewindThread?: (id: string, input: FocusSessionRewindInput) => Promise<FocusResult<FocusSessionRewindResult>>;
  getThreadTree?: (id: string) => Promise<FocusResult<FocusSessionTree>>;
  listSubagents?: (id: string) => Promise<FocusResult<FocusSubagentRun[]>>;
  delegateSubagent?: (id: string, payload: FocusDelegateSubagentInput) => Promise<FocusResult<FocusSubagentRun>>;
  cancelSubagent?: (id: string, runId: string) => Promise<FocusResult<FocusSubagentRun>>;
  integrateSubagent?: (id: string, runId: string) => Promise<FocusResult<Record<string, unknown>>>;
  listSkills?: (directory?: string) => Promise<FocusResult<FocusSkillSummary[]>>;
  listPlugins?: (directory?: string) => Promise<
    FocusResult<
      Array<{
        name: string;
        version: string;
        description: string;
        skills: Array<{ name: string; description: string }>;
        mcp_servers: Array<{ name: string; transport: string; command?: string; url?: string }>;
      }>
    >
  >;
  getSessionSkills?: (id: string) => Promise<FocusResult<FocusSessionSkillSelection[]>>;
  setSessionSkill?: (
    id: string,
    pluginName: string,
    skillName: string,
    enabled: boolean,
  ) => Promise<FocusResult<FocusSessionSkillSelection[]>>;
  invokeSessionSkill?: (
    id: string,
    pluginName: string,
    skillName: string,
  ) => Promise<FocusResult<FocusSessionSkillInvokeResult>>;
  getSessionMcpTrust?: (id: string) => Promise<FocusResult<FocusSessionMcpServerSelection[]>>;
  setSessionMcpTrust?: (
    id: string,
    pluginName: string,
    serverName: string,
    trusted: boolean,
    workspaceWriteAccess?: boolean,
  ) => Promise<FocusResult<FocusSessionMcpServerSelection[]>>;
  listWorkspaceFiles?: (id: string) => Promise<FocusResult<string[]>>;
  onUpdate: (listener: (update: FocusLiveUpdate) => void) => () => void;
}
