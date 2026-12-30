/**
 * Focus <-> Veasel bridge (issue #692 step 2, epic #689).
 *
 * Implements the copied Focus `FocusBridge` contract against the canonical
 * Veasel session API (`/v1/sessions`, `/v1/sessions/:id/messages`,
 * `/v1/sessions/:id/events`, `/v1/sessions/:id/cli-approvals`) so the GUI and the TUI share ONE
 * persistent session store - no duplicate engine (ADR-0001 decision 1).
 * The copied components under `gui/focus/` are unmodified; this adapter is
 * the new wiring layer beside them.
 *
 * Honesty rules: usage cost is `null` unless the server reports it; provider
 * sign-in is `ready` only when its native CLI status command verifies it;
 * approval decisions map onto the durable CLI-approvals API (approve =
 * `allow`, reject = `deny`; `allow-session` is rejected rather than widened).
 */
import type {
  PluginAgentCatalog,
  PluginAgentSummary,
  PluginAgentView,
  PluginLinkScope,
  PluginLinkScopeInput,
} from '../lib/api/contracts';
import type {
  FocusAgentTokenBudgetSummary,
  FocusAnalyticsSummary,
  FocusApprovalDecision,
  FocusApprovalRule,
  FocusBridge,
  FocusCompactResult,
  FocusContextHandoff,
  FocusCreateThreadInput,
  FocusCreateWorktreeInput,
  FocusDelegateSubagentInput,
  FocusDeterministicReviewInput,
  FocusDeterministicReviewResult,
  FocusGitChanges,
  FocusGitCompareResult,
  FocusGitDiff,
  FocusGitPrResult,
  FocusGitPushResult,
  FocusGitWorktree,
  FocusGitWorktreeCatalog,
  FocusGlobalUsageSummary,
  FocusEvent,
  FocusLiveUpdate,
  FocusLockWorktreeInput,
  FocusOperationDetail,
  FocusOperationResult,
  FocusPermissionMode,
  FocusProviderId,
  FocusThreadProviderId,
  FocusProviderStatus,
  FocusRemoveWorktreeInput,
  FocusResult,
  FocusSessionForkInput,
  FocusSessionHandoffInput,
  FocusSessionHandoffResult,
  FocusSessionMcpServerSelection,
  FocusSessionRewindInput,
  FocusSessionRewindResult,
  FocusSessionSkillInvokeResult,
  FocusSessionSkillSelection,
  FocusSessionTree,
  FocusSessionUsageSummary,
  FocusShadowCheckpoint,
  FocusShadowCheckpointPruneResult,
  FocusShadowCheckpointRestoreResult,
  FocusSkillSummary,
  FocusSteerResult,
  FocusSubagentRun,
  FocusThread,
  FocusThreadPatch,
  FocusThreadSnapshot,
  FocusToolKind,
  FocusUsage,
  FocusUsageBundle,
  FocusWorkspaceMap,
  FocusWorktreeAdminEntry,
} from '../types/focus';
import { TEAMWORK_SSE_EVENT_TYPES } from './teamwork';
import { getSupportedEffortsForHarness, mergeHarnessModels } from './harnessCatalog';

export interface VeaselSession {
  id: string;
  title: string;
  directory: string;
  created_at: string;
  /** Server-persisted choices (epic #689); absent on pre-v31 backends. */
  preferred_provider?: string;
  preferred_model?: string;
  reasoning_effort?: string;
  permission_mode?: string;
  /** Optimistic-concurrency token for PATCH /v1/sessions/:id. */
  prefs_version?: number;
  /** Provider/model of the latest completed turn: what actually ran. */
  last_provider?: string;
  last_model?: string;
  session_kind?: string;
  parent_session_id?: string;
  parent_turn_index?: number;
  branch_label?: string;
}

export interface VeaselMessage {
  id?: number;
  role: string;
  content: string;
  created_at?: string;
}

interface VeaselGlobalOperation {
  operation: {
    id: string;
    session_id: string;
    status: string;
    provider?: string;
    model?: string;
    created_at?: string;
    updated_at?: string;
  };
}

interface VeaselSessionOperation {
  id: string;
  session_id: string;
  status: string;
  provider?: string;
  model?: string;
  error?: string;
  resolved_provider?: string;
  resolved_model?: string;
  permission_mode?: string;
  outcome?: string;
  outcome_summary?: string;
  input_tokens?: number;
  output_tokens?: number;
  usage_reported?: boolean;
  created_at?: string;
  updated_at?: string;
}

function generateRequestId(prefix = 'req'): string {
  const randomUuid = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto?.randomUUID?.();
  if (randomUuid) return randomUuid;
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export interface VeaselCliProviderStatus {
  id: string;
  name: string;
  exec: string;
  protocol: string;
  installed: boolean;
  version: string;
  auth_probe_present: boolean;
  auth_state: string;
  auth_method: string;
  account_mode: string;
  /** Stable code only; never contains provider output or credential data. */
  auth_error: string;
  permission_modes: string[];
  session_resume_verified: boolean;
  usage_reporting: string;
  launchable?: boolean;
  launch_reason?: string;
  supported_efforts?: string[];
  default_models?: Array<{ id: string; name?: string; supported_efforts?: string[] }>;
}

export interface VeaselCliApproval {
  id: string;
  tool_name: string;
  input_json: string;
  status: string;
  created_at?: string;
}

export type FetchLike = (
  input: string,
  init?: RequestInit,
) => Promise<{
  ok: boolean;
  status: number;
  json: () => Promise<unknown>;
}>;

export interface VeaselServerEvent {
  id: number;
  type: string;
  session_id: string;
  created_at?: string;
  data: {
    operation_id?: string;
    delta?: string;
    status?: string;
    /** Durable fact-derived outcome (completed_with_denials, partial, uncertain, ...). */
    outcome?: string;
    error?: string;
    usage_reported?: boolean;
    input_tokens?: number;
    output_tokens?: number;
    cache_read_tokens?: number;
    tool_call_id?: string;
    tool_name?: string;
    tool_kind?: string;
    tool_title?: string;
    tool_ok?: boolean;
    tool_output_preview?: string;
    parent_item_id?: string;
    steering_channel?: string;
    steering_id?: string;
    subagent_run_id?: string;
    subagent_status?: string;
    compaction_bytes_before?: number;
    compaction_bytes_after?: number;
    compaction_summarized_messages?: number;
    compaction_kept_messages?: number;
    compaction_reason?: string;
    compaction_summarizer_mode?: string;
    teamwork_id?: string;
    teamwork_status?: string;
    teamwork_phase?: string;
    teamwork_member?: string;
    teamwork_task_id?: string;
    teamwork_stage?: string;
    refinery_status?: string;
    refinery_branch?: string;
    ok?: boolean;
  };
}

/** Subscribe to a server-sent event stream; returns an unsubscribe fn. */
export type EventStreamFactory = (url: string, onEvent: (type: string, data: string) => void) => () => void;

function toFocusToolKind(kind?: string, toolName?: string): FocusToolKind {
  const cleanKind = (kind ?? '').trim().toLowerCase();
  if (
    cleanKind === 'command' ||
    cleanKind === 'edit' ||
    cleanKind === 'read' ||
    cleanKind === 'search' ||
    cleanKind === 'web' ||
    cleanKind === 'agent' ||
    cleanKind === 'other'
  ) {
    return cleanKind;
  }
  if (cleanKind === 'shell' || cleanKind === 'bash' || cleanKind === 'exec') return 'command';
  if (cleanKind === 'write' || cleanKind === 'patch' || cleanKind === 'diff') return 'edit';
  if (cleanKind === 'grep' || cleanKind === 'glob' || cleanKind === 'find') return 'search';
  if (cleanKind === 'fetch' || cleanKind === 'browser') return 'web';
  if (cleanKind === 'subagent' || cleanKind === 'task') return 'agent';

  const name = (toolName ?? '').trim().toLowerCase();
  if (
    name === 'bash' ||
    name.includes('shell') ||
    name.includes('command') ||
    name === 'exec' ||
    name.endsWith('_exec')
  ) {
    return 'command';
  }
  if (name.includes('edit') || name.includes('write') || name.includes('patch') || name.includes('notebook')) {
    return 'edit';
  }
  if (name === 'read' || name.includes('read_file') || name.includes('view')) return 'read';
  if (name.includes('grep') || name.includes('glob') || name.includes('search') || name.includes('find')) {
    return 'search';
  }
  if (name.includes('web') || name.includes('fetch') || name.includes('http')) return 'web';
  if (name.includes('agent') || name.includes('subagent') || name === 'task') return 'agent';
  return 'other';
}

function formatTeamworkNotice(event: VeaselServerEvent): { level: 'info' | 'warning' | 'error'; text: string } {
  const d = event.data ?? {};
  const status = d.teamwork_status || d.status || '';
  const phase = d.teamwork_phase || '';
  const member = d.teamwork_member || '';
  const taskId = d.teamwork_task_id || '';
  const stage = d.teamwork_stage || '';
  const err = d.error || '';
  const refineryStatus = d.refinery_status || status;
  const branch = d.refinery_branch || '';

  const level: 'info' | 'warning' | 'error' =
    event.type === 'teamwork.failed' ||
    status === 'failed' ||
    refineryStatus === 'failed' ||
    refineryStatus === 'conflict'
      ? 'error'
      : event.type === 'teamwork.cancelled' || status === 'cancelled' || Boolean(err)
        ? 'warning'
        : 'info';

  switch (event.type) {
    case 'teamwork.started':
      return { level, text: `Teamwork started${phase ? ` (${phase})` : ''}.` };
    case 'teamwork.interview_ready':
      return { level, text: `Teamwork interview ready${err ? `: ${err}` : '.'}` };
    case 'teamwork.phase_changed':
      return { level, text: `Teamwork phase: ${phase || status || 'updated'}.` };
    case 'teamwork.member_updated':
      return { level, text: `Teamwork member ${member || 'worker'}: ${status || 'updated'}.` };
    case 'teamwork.task_updated':
      return {
        level,
        text: `Teamwork task ${taskId || 'item'}: ${status || 'updated'}${member ? ` (${member})` : ''}.`,
      };
    case 'teamwork.board_posted':
      return { level, text: `Teamwork update posted${member ? ` by ${member}` : ''}.` };
    case 'teamwork.verification_updated':
      return {
        level,
        text: `Teamwork verification${stage ? ` (${stage})` : ''}: ${status || 'updated'}${err ? `: ${err}` : '.'}`,
      };
    case 'teamwork.refinery_updated':
      return {
        level,
        text: `Teamwork refinery${branch ? ` (${branch})` : ''}: ${refineryStatus || 'updated'}${err ? `: ${err}` : '.'}`,
      };
    case 'teamwork.ci_remediation_updated':
      return { level, text: `Teamwork CI remediation: ${status || 'updated'}${err ? `: ${err}` : '.'}` };
    case 'teamwork.completed':
      return { level, text: `Teamwork completed${phase ? ` (${phase})` : ''}.` };
    case 'teamwork.ready_to_merge':
      return { level, text: 'Teamwork ready to merge.' };
    case 'teamwork.failed':
      return { level, text: `Teamwork failed${err ? `: ${err}` : '.'}` };
    case 'teamwork.cancelled':
      return { level, text: `Teamwork cancelled${err ? `: ${err}` : '.'}` };
    default: {
      const action = event.type.slice('teamwork.'.length).replace(/_/g, ' ');
      return { level, text: `Teamwork ${action}${status ? `: ${status}` : ''}.` };
    }
  }
}

/**
 * Maps one canonical Veasel SSE event to a Focus live update. Deltas are
 * live-only (history still comes from readThread); unknown or heartbeat
 * events map to null - nothing is invented. Turn outcomes map from the
 * recorded status; cost stays null because the event stream never
 * reports it.
 */
export function veaselEventToLiveUpdate(event: VeaselServerEvent): FocusLiveUpdate | null {
  if (!event || typeof event.session_id !== 'string' || event.session_id.length === 0) return null;
  if (event.type === 'assistant.delta') {
    if (!event.data || typeof event.data.delta !== 'string' || event.data.delta.length === 0) return null;
    return {
      kind: 'delta',
      threadId: event.session_id,
      itemId: event.data.operation_id ?? 'assistant',
      channel: 'assistant',
      text: event.data.delta,
    };
  }
  if (event.type === 'session.turn_started' || event.type === 'session.turn_queued') {
    // Without this the thread stays 'idle' for the whole turn and Focus never shows a Stop button.
    return { kind: 'status', threadId: event.session_id, status: 'running' };
  }
  if (event.type === 'tool.started') {
    const name = event.data?.tool_name || 'tool';
    const itemId = event.data?.tool_call_id || `${event.data?.operation_id ?? 'tool'}:${name}`;
    return {
      kind: 'event',
      threadId: event.session_id,
      event: {
        seq: event.id,
        at: event.created_at ?? '',
        turn: 1,
        type: 'tool.started',
        itemId,
        name,
        kind: toFocusToolKind(event.data?.tool_kind, name),
        title: event.data?.tool_title || name,
        input: {},
        parentItemId: event.data?.parent_item_id || null,
      },
    };
  }
  if (event.type === 'tool.finished') {
    const name = event.data?.tool_name || 'tool';
    const itemId = event.data?.tool_call_id || `${event.data?.operation_id ?? 'tool'}:${name}`;
    const ok =
      event.data?.tool_ok === true ||
      event.data?.ok === true ||
      event.data?.status === 'ok' ||
      event.data?.status === 'completed';
    return {
      kind: 'event',
      threadId: event.session_id,
      event: {
        seq: event.id,
        at: event.created_at ?? '',
        turn: 1,
        type: 'tool.finished',
        itemId,
        ok,
        output: event.data?.tool_output_preview ?? '',
        truncated: false,
      },
    };
  }
  if (event.type === 'subagent.updated') {
    const runId = event.data?.subagent_run_id || '';
    const status = event.data?.subagent_status || event.data?.status || 'updated';
    const detail = event.data?.error || '';
    const level: 'info' | 'warning' | 'error' =
      status === 'failed' || status === 'error'
        ? 'error'
        : status === 'cancelled' || status === 'uncertain'
          ? 'warning'
          : 'info';
    return {
      kind: 'event',
      threadId: event.session_id,
      event: {
        seq: event.id,
        at: event.created_at ?? '',
        turn: 1,
        type: 'notice',
        level,
        text: `Subagent ${runId ? `${runId} ` : ''}${status}${detail ? `: ${detail}` : ''}.`,
      },
    };
  }
  if (event.type === 'session.compaction') {
    const summarized = event.data?.compaction_summarized_messages ?? 0;
    const kept = event.data?.compaction_kept_messages ?? 0;
    const reason = event.data?.compaction_reason || '';
    const text =
      summarized > 0 || kept > 0
        ? `Session compacted (${summarized} summarized, ${kept} kept${reason ? `, ${reason}` : ''}).`
        : `Session context compacted${reason ? ` (${reason})` : ''}.`;
    return {
      kind: 'event',
      threadId: event.session_id,
      event: {
        seq: event.id,
        at: event.created_at ?? '',
        turn: 1,
        type: 'notice',
        level: 'info',
        text,
      },
    };
  }
  if (event.type === 'session.steering_queued') {
    const preview = event.data?.delta?.trim() ?? '';
    return {
      kind: 'event',
      threadId: event.session_id,
      event: {
        seq: event.id,
        at: event.created_at ?? '',
        turn: 1,
        type: 'notice',
        level: 'info',
        text: preview ? `Steering queued: ${preview}` : 'Steering directive queued.',
      },
    };
  }
  if (event.type === 'session.steering_applied') {
    const preview = event.data?.delta?.trim() ?? '';
    const status = event.data?.status ?? '';
    const modeLabel =
      status === 'injected_mid_turn' ? 'mid-turn' : status === 'delivered_next_turn' ? 'next-turn' : status;
    return {
      kind: 'event',
      threadId: event.session_id,
      event: {
        seq: event.id,
        at: event.created_at ?? '',
        turn: 1,
        type: 'notice',
        level: 'info',
        text: `Steering applied${modeLabel ? ` (${modeLabel})` : ''}${preview ? `: ${preview}` : '.'}`,
      },
    };
  }
  if (event.type.startsWith('teamwork.')) {
    const notice = formatTeamworkNotice(event);
    return {
      kind: 'event',
      threadId: event.session_id,
      event: {
        seq: event.id,
        at: event.created_at ?? '',
        turn: 1,
        type: 'notice',
        level: notice.level,
        text: notice.text,
      },
    };
  }
  if (event.type === 'session.turn_completed') {
    const status = event.data?.status ?? '';
    const outcome = status === 'completed' ? 'completed' : status === 'failed' ? 'failed' : 'interrupted';
    return {
      kind: 'event',
      threadId: event.session_id,
      event: {
        seq: event.id,
        at: event.created_at ?? '',
        turn: 1,
        type: 'turn.finished',
        outcome,
        ...outcomeDetailOf(event.data?.outcome),
        detail: event.data?.error ? event.data.error : null,
        durationMs: null,
        usage: event.data?.usage_reported
          ? {
              inputTokens: event.data.input_tokens ?? 0,
              cachedInputTokens: event.data.cache_read_tokens ?? 0,
              outputTokens: event.data.output_tokens ?? 0,
              costUsd: null,
            }
          : null,
      },
    };
  }
  return null;
}

function outcomeDetailOf(
  outcome: string | undefined,
): { outcomeDetail: 'completed_with_denials' | 'partial' | 'uncertain' } | Record<string, never> {
  if (outcome === 'completed_with_denials' || outcome === 'partial' || outcome === 'uncertain') {
    return { outcomeDetail: outcome };
  }
  return {};
}

function defaultEventStream(url: string, onEvent: (type: string, data: string) => void): () => void {
  const EventSourceCtor = (globalThis as { EventSource?: typeof EventSource }).EventSource;
  if (!EventSourceCtor) return () => {};
  const source = new EventSourceCtor(url);
  const types = [
    'assistant.delta',
    'session.turn_started',
    'session.turn_queued',
    'session.turn_completed',
    'tool.started',
    'tool.finished',
    'subagent.updated',
    'session.compaction',
    'session.steering_queued',
    'session.steering_applied',
    ...TEAMWORK_SSE_EVENT_TYPES,
  ];
  const listeners = types.map((type) => {
    const listener = (message: MessageEvent) => onEvent(type, String(message.data ?? ''));
    source.addEventListener(type, listener);
    return { type, listener };
  });
  return () => {
    for (const { type, listener } of listeners) source.removeEventListener(type, listener);
    source.close();
  };
}

/** How often a running turn is checked for new or decided approvals. */
const APPROVAL_POLL_MS = 1_000;

const PROVIDER_IDS: FocusProviderId[] = ['claude', 'codex', 'opencode', 'muse', 'cursor-agent', 'agy', 'copilot-cli'];

const CLI_LABELS: Record<string, string> = {
  claude: 'Claude Code',
  'claude-code': 'Claude Code',
  codex: 'Codex',
  opencode: 'OpenCode',
  muse: 'Muse Code',
  'cursor-agent': 'Cursor Agent',
  agy: 'Antigravity CLI (agy)',
  'copilot-cli': 'GitHub Copilot CLI',
  pi: 'Pi',
  goose: 'Goose',
  aider: 'Aider',
  'qwen-code': 'Qwen Code',
  veasel: 'Veasel',
};

const WIRED_CLI_PROTOCOLS = new Set([
  'stream-json',
  'app-server',
  'acp',
  'cursor-stream-json',
  'agy-stream-json',
  'copilot-headless',
  'pi-json',
  'goose-headless',
  'aider-headless',
  'qwen-stream-json',
]);

const KNOWN_PROVIDER_IDS = new Set<string>([
  'claude',
  'claude-code',
  'codex',
  'opencode',
  'muse',
  'cursor-agent',
  'agy',
  'gemini-cli',
  'copilot-cli',
  'pi',
  'goose',
  'aider',
  'qwen-code',
  'veasel',
  'custom',
  // Catalog HTTP providers (synced with docs/openapi.yaml ModelSettings provider enum)
  '302-ai',
  '302ai',
  'abacus',
  'abliteration-ai',
  'above',
  'agentrouter',
  'agnes',
  'ai-router',
  'ai21',
  'aiand',
  'aimlapi',
  'ainetcafe',
  'aixy',
  'aki-io',
  'alibaba',
  'alibaba-cn',
  'alibaba-coding-plan',
  'alibaba-coding-plan-cn',
  'alibaba-token-plan',
  'alibaba-token-plan-cn',
  'ambient',
  'amd',
  'anthropic',
  'anyapi',
  'arcee',
  'atomic-chat',
  'auriko',
  'bailing',
  'baseten',
  'bee',
  'berget',
  'blueclaw',
  'bothub',
  'cerebras',
  'chutes',
  'clarifai',
  'claudinio',
  'cline-pass',
  'cloudferro-sherlock',
  'cloudflare-workers-ai',
  'coralbricks',
  'cortecs',
  'crof',
  'crossmodel',
  'crusoe',
  'daoxe',
  'dashscope',
  'deepinfra',
  'deepseek',
  'digitalocean',
  'dinference',
  'drun',
  'ebcloud',
  'echo',
  'edenai',
  'empiriolabs',
  'engy',
  'evroc',
  'fastrouter',
  'fireworks',
  'fireworks-ai',
  'friendli',
  'frogbot',
  'gemini',
  'github-copilot',
  'gmi-cloud',
  'gmicloud',
  'greenpt',
  'groq',
  'helicone',
  'hetzner',
  'hpc-ai',
  'huggingface',
  'hyper',
  'hyperbolic',
  'iflowcn',
  'impossibl',
  'inception',
  'inceptron',
  'inco',
  'inference',
  'inferx',
  'io-net',
  'iteracompute',
  'jalapeno',
  'jiekou',
  'kenari',
  'kilo',
  'kimi-code-plan-cn',
  'kimi-code-plan-global',
  'klokintegration',
  'kosmik',
  'kuae-cloud-coding-plan',
  'lilac',
  'llama',
  'llama-cpp',
  'llmgateway',
  'llmgateway-providers',
  'llmtech',
  'llmtr',
  'lmstudio',
  'localai',
  'longcat',
  'lowrouter',
  'lucidquery',
  'meganova',
  'melious',
  'meta',
  'minimax',
  'mistral',
  'mixlayer',
  'moark',
  'modal',
  'model-oracle-ai',
  'modelis',
  'modelscope',
  'moonshot',
  'moonshotai',
  'moonshotai-cn',
  'morph',
  'nan',
  'nano-gpt',
  'nearai',
  'nebius',
  'neuralwatt',
  'nova',
  'novita',
  'novita-ai',
  'nvidia',
  'oci',
  'ofox',
  'ollama',
  'ollama-cloud',
  'openai',
  'openai-compatible',
  'openai-responses',
  'opencode-go',
  'openreason',
  'openrouter',
  'opper',
  'orcarouter',
  'ovhcloud',
  'pareto',
  'pendra',
  'perplexity',
  'pioneer',
  'poe',
  'poolside',
  'prime',
  'qihang-ai',
  'qiniu-ai',
  'regolo-ai',
  'requesty',
  'routing-run',
  'runinfra',
  'sakana',
  'sambanova',
  'sarvam',
  'scaleway',
  'scnet-token-plan',
  'scx-ai',
  'sensenova',
  'siliconflow',
  'siliconflow-cn',
  'stackit',
  'stepfun',
  'stepfun-ai',
  'stepfun-ai-step-plan',
  'stepfun-step-plan',
  'submodel',
  'synthetic',
  'tempr',
  'tencent-coding-plan',
  'tencent-token-plan',
  'tencent-tokenhub',
  'tensorx',
  'the-grid-ai',
  'tinfoil',
  'together',
  'tokengo',
  'tokenrouter',
  'trustedrouter',
  'umans-ai',
  'umans-ai-coding-plan',
  'unorouter',
  'upstage',
  'vancine',
  'venice',
  'vercel',
  'vispark',
  'vllm',
  'volcengine',
  'volcengine-coding-plan',
  'vultr',
  'wallaby',
  'wandb',
  'xai',
  'xiaomi',
  'xiaomi-token-plan-ams',
  'xiaomi-token-plan-cn',
  'xiaomi-token-plan-sgp',
  'xpersona',
  'zai',
  'zai-coding-plan',
  'zeldoc',
  'zenifra',
  'zenmux',
  'zhipuai',
  'zhipuai-coding-plan',
]);

const PERMISSION_MODES: FocusPermissionMode[] = ['ask', 'accept-edits', 'plan', 'bypass'];

function toVeaselProviderId(provider: FocusThreadProviderId): string | null {
  if (!provider || provider === 'unknown') return null;
  if (provider === 'claude') return 'claude-code';
  return provider;
}

/** Veasel CLI provider ids (`claude-code`, …) and configured HTTP provider ids collapse to Focus provider ids. */
export function toFocusProviderId(veaselProvider: string | null | undefined): FocusProviderId | 'unknown' {
  if (!veaselProvider) return 'unknown';
  if (veaselProvider === 'claude-code' || veaselProvider === 'claude') return 'claude';
  if (veaselProvider === 'gemini-cli' || veaselProvider === 'agy') return 'agy';
  if (KNOWN_PROVIDER_IDS.has(veaselProvider)) return veaselProvider as FocusProviderId;
  return 'unknown';
}

export function sessionToThread(
  session: VeaselSession,
  options: { provider?: FocusThreadProviderId; turns?: number; usage?: FocusUsage | null } = {},
): FocusThread {
  const cwd = session.directory ?? '';
  const projectName = cwd ? (cwd.split('/').filter(Boolean).pop() ?? null) : null;
  // Choices come from the server session, never from client memory. An unset
  // preference follows the server's global default, so the provider stays the
  // caller's fallback ('unknown' by default) rather than being guessed.
  const preferred = session.preferred_provider ? toFocusProviderId(session.preferred_provider) : null;
  const permissionMode = PERMISSION_MODES.find((mode) => mode === session.permission_mode) ?? 'ask';
  return {
    id: session.id,
    title: session.title || 'Untitled session',
    workspace: cwd,
    projectName,
    cwd,
    provider: preferred ?? options.provider ?? 'unknown',
    model: session.preferred_model ? session.preferred_model : null,
    // The model of the latest completed turn: what actually ran, which may
    // differ from the preference if the preference changed afterwards.
    resolvedModel: session.last_model ? session.last_model : null,
    reasoningEffort: session.reasoning_effort ? session.reasoning_effort : null,
    permissionMode,
    providerSessionId: null,
    status: 'idle',
    createdAt: session.created_at ?? '',
    updatedAt: session.created_at ?? '',
    turns: options.turns ?? 0,
    lastError: null,
    usage: options.usage ?? { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
    ...(session.session_kind ? { sessionKind: session.session_kind } : {}),
    ...(session.parent_session_id ? { parentSessionId: session.parent_session_id } : {}),
    ...(session.parent_turn_index !== undefined ? { parentTurnIndex: session.parent_turn_index } : {}),
    ...(session.branch_label ? { branchLabel: session.branch_label } : {}),
  };
}

/** Messages become the Focus journal: one turn per user message. */
export function messagesToEvents(messages: readonly VeaselMessage[]): FocusEvent[] {
  const events: FocusEvent[] = [];
  let turn = 0;
  let seq = 0;
  for (const message of messages) {
    seq += 1;
    const at = message.created_at ?? '';
    if (message.role === 'user') {
      turn += 1;
      events.push({ seq, at, turn, type: 'user', text: message.content });
    } else if (message.role === 'assistant') {
      events.push({
        seq,
        at,
        turn: Math.max(turn, 1),
        type: 'assistant',
        itemId: `message-${message.id ?? seq}`,
        text: message.content,
      });
    }
  }
  return events;
}

const REPLAYED_HISTORY_EVENT_TYPES = new Set([
  'tool.started',
  'tool.finished',
  'subagent.updated',
  'session.compaction',
  'session.steering_queued',
  'session.steering_applied',
]);

function isReplayedHistoryEvent(type: string): boolean {
  return REPLAYED_HISTORY_EVENT_TYPES.has(type) || type.startsWith('teamwork.');
}

/**
 * Rebuild the persisted Focus timeline from chat messages and durable server
 * event markers. Operation completion is journaled separately from chat text;
 * reading both is what keeps the final result visible after reconnect/restart.
 */
export function messagesAndHistoryEventsToEvents(
  messages: readonly VeaselMessage[],
  journal: readonly VeaselServerEvent[],
): FocusEvent[] {
  const markers = journal.filter((event) => event.type === 'message.created');
  if (markers.length === 0) {
    const baseEvents = messagesToEvents(messages);
    const replayed: FocusEvent[] = [];
    for (const event of journal) {
      if (!isReplayedHistoryEvent(event.type)) continue;
      const update = veaselEventToLiveUpdate(event);
      if (update?.kind === 'event') {
        replayed.push({ ...update.event, turn: 1 });
      }
    }
    if (replayed.length === 0) return baseEvents;
    const firstUserIndex = baseEvents.findIndex((event) => event.type === 'user');
    if (firstUserIndex === -1) return [...baseEvents, ...replayed];
    return [...baseEvents.slice(0, firstUserIndex + 1), ...replayed, ...baseEvents.slice(firstUserIndex + 1)];
  }

  // Event retention may prune markers while chat history keeps messages. If
  // the retained journal has fewer markers than the messages page, their positions
  // cannot be correlated safely: attaching the retained tail to the page head
  // would show an operation result on the wrong turn. Preserve the chat text
  // and omit inferred outcomes until the API exposes stable message IDs here.
  if (markers.length < messages.length) return messagesToEvents(messages);

  // The messages endpoint is paginated. Align the returned page with the tail
  // of the retained marker journal, ignoring completion records before it.
  const markerOffset = markers.length - messages.length;
  // Markers are written for each persisted message. An odd offset means the
  // journal/page boundary split a turn (or a legacy empty-message case); keep
  // the text rather than risk attaching one turn's outcome to another.
  if (markerOffset > 0 && markerOffset % 2 !== 0) return messagesToEvents(messages);
  let markersToSkip = Math.max(0, markerOffset);
  let messageIndex = 0;
  let turn = 0;
  let hasUnfinishedMessage = false;
  let matched = false;
  const events: FocusEvent[] = [];
  const pendingTurnEvents: VeaselServerEvent[] = [];

  const pushReplayed = (rawEvent: VeaselServerEvent, targetTurn: number) => {
    const update = veaselEventToLiveUpdate(rawEvent);
    if (update?.kind === 'event') {
      events.push({ ...update.event, turn: targetTurn });
    }
  };

  for (const event of journal) {
    if (event.type === 'message.created') {
      if (markersToSkip > 0) {
        markersToSkip -= 1;
        pendingTurnEvents.length = 0;
        continue;
      }
      const message = messages[messageIndex++];
      if (!message) continue;
      matched = true;
      const at = message.created_at ?? event.created_at ?? '';
      if (message.role === 'user') {
        turn += 1;
        hasUnfinishedMessage = true;
        events.push({ seq: event.id, at, turn, type: 'user', text: message.content });
        for (const buffered of pendingTurnEvents.splice(0)) {
          pushReplayed(buffered, turn);
        }
      } else if (message.role === 'assistant') {
        for (const buffered of pendingTurnEvents.splice(0)) {
          pushReplayed(buffered, Math.max(turn, 1));
        }
        events.push({
          seq: event.id,
          at,
          turn: Math.max(turn, 1),
          type: 'assistant',
          itemId: `message-${message.id ?? event.id}`,
          text: message.content,
        });
      }
      continue;
    }

    if (markersToSkip > 0) continue;

    if (event.type === 'session.turn_completed') {
      if (hasUnfinishedMessage) {
        for (const buffered of pendingTurnEvents.splice(0)) {
          pushReplayed(buffered, turn);
        }
        const update = veaselEventToLiveUpdate(event);
        if (update?.kind === 'event' && update.event.type === 'turn.finished') {
          events.push({ ...update.event, turn });
        }
        hasUnfinishedMessage = false;
      } else {
        pendingTurnEvents.length = 0;
      }
      continue;
    }

    if (isReplayedHistoryEvent(event.type)) {
      if (hasUnfinishedMessage) {
        pushReplayed(event, turn);
      } else {
        pendingTurnEvents.push(event);
      }
    }
  }

  if (matched && messageIndex >= messages.length) {
    if (pendingTurnEvents.length > 0) {
      const nextTurn = hasUnfinishedMessage ? Math.max(turn, 1) : turn + 1;
      for (const buffered of pendingTurnEvents.splice(0)) {
        pushReplayed(buffered, nextTurn);
      }
    }
    return events;
  }

  return messagesToEvents(messages);
}

/** A pending durable CLI approval becomes a Focus approval request. */
export function approvalToEvent(approval: VeaselCliApproval, turn = 1, seq = 1): FocusEvent {
  let input: unknown = approval.input_json;
  try {
    input = JSON.parse(approval.input_json);
  } catch {
    // Keep the raw string; never drop the request.
  }
  return {
    seq,
    at: approval.created_at ?? '',
    turn,
    type: 'approval.requested',
    requestId: approval.id,
    itemId: null,
    tool: approval.tool_name,
    kind: approval.tool_name === 'Edit' || approval.tool_name === 'Write' ? 'edit' : 'other',
    title: approval.tool_name,
    input,
    canAllowForSession: true,
  };
}

function asArray<T>(payload: unknown): T[] {
  if (Array.isArray(payload)) return payload as T[];
  if (payload && typeof payload === 'object') {
    const record = payload as Record<string, unknown>;
    for (const key of ['messages', 'sessions', 'approvals', 'items']) {
      if (Array.isArray(record[key])) return record[key] as T[];
    }
  }
  return [];
}

export interface VeaselLibraryEntry {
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

export interface VeaselLibraryCatalog {
  name: string;
  entries: VeaselLibraryEntry[];
}

export interface VeaselLibraryInstallInput {
  allow_community?: boolean;
  accept_dangerous?: boolean;
  update?: boolean;
}

export type {
  PluginAgentCatalog,
  PluginAgentSummary,
  PluginAgentView,
  PluginLinkScope,
  PluginLinkScopeInput,
  PluginScopeKind,
} from '../lib/api/contracts';

export interface VeaselPluginLink {
  name: string;
  path: string;
  version?: string;
  description?: string;
  display_name?: string;
  skill_count: number;
  mcp_server_count: number;
  agent_count?: number;
  scope?: PluginLinkScope;
}

export interface VeaselPluginDiagnostic {
  component: string;
  message: string;
}

export interface VeaselPluginLinkCatalog {
  links: VeaselPluginLink[];
  diagnostics: VeaselPluginDiagnostic[];
}

export interface VeaselPluginLinkRemoval {
  removed: string;
}

export interface VeaselPluginSkillSummary {
  name: string;
  description: string;
  allowed_tools?: string;
  allowed_tools_declared?: boolean;
  disable_model_invocation?: boolean;
}

export interface VeaselPluginMcpServerSummary {
  name: string;
  transport: string;
  command?: string;
  url?: string;
}

export interface VeaselPluginCatalogEntry {
  name: string;
  version: string;
  description: string;
  skills: VeaselPluginSkillSummary[];
  mcp_servers: VeaselPluginMcpServerSummary[];
  agents?: PluginAgentSummary[];
  diagnostics: VeaselPluginDiagnostic[];
  origin?: string;
  scope?: PluginLinkScope;
  veasel_extension?: {
    display_name?: string;
  };
}

export interface VeaselPluginCatalog {
  plugins: VeaselPluginCatalogEntry[];
  diagnostics: VeaselPluginDiagnostic[];
}

export interface VeaselLibraryBridge {
  listLibrary: () => Promise<VeaselLibraryCatalog>;
  listPluginLinks: () => Promise<VeaselPluginLinkCatalog>;
  listPlugins: (directory?: string) => Promise<VeaselPluginCatalog>;
  listPluginAgents?: (directory?: string) => Promise<PluginAgentCatalog>;
  installLibraryEntry: (id: string, input?: VeaselLibraryInstallInput) => Promise<VeaselPluginLink>;
  removeLibraryEntry: (id: string) => Promise<VeaselPluginLinkRemoval>;
  addPluginLink: (path: string, replace?: boolean, scope?: PluginLinkScopeInput) => Promise<VeaselPluginLink>;
  updatePluginLinkScope?: (name: string, scope: PluginLinkScopeInput) => Promise<VeaselPluginLink>;
  removePluginLink: (name: string) => Promise<VeaselPluginLinkRemoval>;
}

class VeaselHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function createVeaselRequest(baseUrl: string, fetchImpl?: FetchLike) {
  const base = baseUrl.replace(/\/$/, '');
  const doFetch: FetchLike = fetchImpl ?? ((input, init) => fetch(input, init));
  async function request<T>(path: string, init?: RequestInit): Promise<T> {
    const response = await doFetch(`${base}${path}`, {
      ...init,
      credentials: init?.credentials ?? 'same-origin',
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
    });
    const rawPayload = await response.json().catch(() => ({}));
    const payload = rawPayload !== null && typeof rawPayload === 'object' ? rawPayload : {};
    if (!response.ok) {
      const errorRecord = !Array.isArray(payload) ? (payload as Record<string, unknown>) : null;
      throw new VeaselHttpError(
        errorRecord && typeof errorRecord.error === 'string' ? errorRecord.error : `HTTP ${response.status}`,
        response.status,
      );
    }
    return payload as T;
  }
  return { base, request };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

function asOptionalString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function asArrayOf<T>(value: unknown, normalize: (item: unknown) => T | null): T[] {
  if (!Array.isArray(value)) return [];
  const out: T[] = [];
  for (const item of value) {
    const normalized = normalize(item);
    if (normalized !== null) out.push(normalized);
  }
  return out;
}

function normalizeDiagnostics(value: unknown): VeaselPluginDiagnostic[] {
  if (!Array.isArray(value)) return [];
  const out: VeaselPluginDiagnostic[] = [];
  for (const item of value) {
    if (typeof item === 'string') {
      out.push({ component: 'plugin', message: item });
      continue;
    }
    const rec = asRecord(item);
    if (!rec) continue;
    out.push({
      component: asString(rec.component, 'plugin'),
      message: asString(rec.message),
    });
  }
  return out;
}

function normalizePluginScope(value: unknown): PluginLinkScope | undefined {
  const rec = asRecord(value);
  if (!rec) return undefined;
  const rawScope = asOptionalString(rec.scope);
  const scope: PluginLinkScope['scope'] =
    rawScope === 'global' || rawScope === 'group' || rawScope === 'project' || rawScope === 'social'
      ? rawScope
      : 'global';
  return {
    scope,
    ...(Array.isArray(rec.group_ids) ? { group_ids: asStringArray(rec.group_ids) } : {}),
    ...(Array.isArray(rec.project_ids) ? { project_ids: asStringArray(rec.project_ids) } : {}),
    ...(typeof rec.require_social_enabled === 'boolean' ? { require_social_enabled: rec.require_social_enabled } : {}),
  };
}

function normalizeLibraryEntry(value: unknown): VeaselLibraryEntry | null {
  const rec = asRecord(value);
  if (!rec) return null;
  return {
    id: asString(rec.id),
    version: asString(rec.version),
    license: asString(rec.license),
    trust: asString(rec.trust),
    review: asString(rec.review),
    installable: asBoolean(rec.installable),
    installable_reason: asString(rec.installable_reason),
    opt_in_required: asBoolean(rec.opt_in_required),
    permissions_summary: asString(rec.permissions_summary),
    installed: asBoolean(rec.installed),
    ...(typeof rec.review_provenance_valid === 'boolean'
      ? { review_provenance_valid: rec.review_provenance_valid }
      : {}),
  };
}

function normalizePluginLink(value: unknown): VeaselPluginLink | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const scope = normalizePluginScope(rec.scope);
  return {
    name: asString(rec.name),
    path: asString(rec.path),
    ...(typeof rec.version === 'string' ? { version: rec.version } : {}),
    ...(typeof rec.description === 'string' ? { description: rec.description } : {}),
    ...(typeof rec.display_name === 'string' ? { display_name: rec.display_name } : {}),
    skill_count: asNumber(rec.skill_count),
    mcp_server_count: asNumber(rec.mcp_server_count),
    ...(typeof rec.agent_count === 'number' && Number.isFinite(rec.agent_count)
      ? { agent_count: rec.agent_count }
      : {}),
    ...(scope ? { scope } : {}),
  };
}

function normalizePluginSkill(value: unknown): VeaselPluginSkillSummary | null {
  const rec = asRecord(value);
  if (!rec) return null;
  return {
    name: asString(rec.name),
    description: asString(rec.description),
    ...(typeof rec.allowed_tools === 'string' ? { allowed_tools: rec.allowed_tools } : {}),
    ...(typeof rec.allowed_tools_declared === 'boolean' ? { allowed_tools_declared: rec.allowed_tools_declared } : {}),
    ...(typeof rec.disable_model_invocation === 'boolean'
      ? { disable_model_invocation: rec.disable_model_invocation }
      : {}),
  };
}

function normalizePluginMcpServer(value: unknown): VeaselPluginMcpServerSummary | null {
  const rec = asRecord(value);
  if (!rec) return null;
  return {
    name: asString(rec.name),
    transport: asString(rec.transport),
    ...(typeof rec.command === 'string' ? { command: rec.command } : {}),
    ...(typeof rec.url === 'string' ? { url: rec.url } : {}),
  };
}

function normalizePluginAgentSummary(value: unknown): PluginAgentSummary | null {
  const rec = asRecord(value);
  if (!rec) return null;
  return {
    name: asString(rec.name),
    description: asString(rec.description),
    ...(typeof rec.kind === 'string' ? { kind: rec.kind } : {}),
    ...(Array.isArray(rec.tools) ? { tools: asStringArray(rec.tools) } : {}),
    ...(Array.isArray(rec.skills) ? { skills: asStringArray(rec.skills) } : {}),
    ...(typeof rec.model_tier === 'string' ? { model_tier: rec.model_tier } : {}),
    ...(typeof rec.effort === 'string' ? { effort: rec.effort } : {}),
  };
}

function normalizePlugin(value: unknown): VeaselPluginCatalogEntry | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const extRec = asRecord(rec.veasel_extension);
  const scope = normalizePluginScope(rec.scope);
  return {
    name: asString(rec.name),
    version: asString(rec.version),
    description: asString(rec.description),
    skills: asArrayOf(rec.skills, normalizePluginSkill),
    mcp_servers: asArrayOf(rec.mcp_servers, normalizePluginMcpServer),
    agents: asArrayOf(rec.agents, normalizePluginAgentSummary),
    diagnostics: normalizeDiagnostics(rec.diagnostics),
    ...(typeof rec.origin === 'string' ? { origin: rec.origin } : {}),
    ...(scope ? { scope } : {}),
    ...(extRec
      ? {
          veasel_extension: {
            ...(typeof extRec.display_name === 'string' ? { display_name: extRec.display_name } : {}),
          },
        }
      : {}),
  };
}

function normalizePluginAgentView(value: unknown): PluginAgentView | null {
  const rec = asRecord(value);
  if (!rec) return null;
  const scope = normalizePluginScope(rec.scope) ?? { scope: 'global' };
  return {
    id: asString(rec.id),
    plugin_name: asString(rec.plugin_name),
    name: asString(rec.name),
    description: asString(rec.description),
    ...(typeof rec.kind === 'string' ? { kind: rec.kind } : {}),
    ...(Array.isArray(rec.tools) ? { tools: asStringArray(rec.tools) } : {}),
    ...(Array.isArray(rec.skills) ? { skills: asStringArray(rec.skills) } : {}),
    ...(typeof rec.model_tier === 'string' ? { model_tier: rec.model_tier } : {}),
    ...(typeof rec.effort === 'string' ? { effort: rec.effort } : {}),
    scope,
    enabled: asBoolean(rec.enabled, true),
  };
}

export function createVeaselLibraryBridge(options: { baseUrl: string; fetch?: FetchLike }): VeaselLibraryBridge {
  const { request } = createVeaselRequest(options.baseUrl, options.fetch);
  return {
    listLibrary: async () => {
      const raw = asRecord(await request<unknown>('/v1/plugins/library'));
      return {
        name: asString(raw?.name),
        entries: asArrayOf(raw?.entries, normalizeLibraryEntry),
      };
    },
    listPluginLinks: async () => {
      const raw = asRecord(await request<unknown>('/v1/plugins/links'));
      return {
        links: asArrayOf(raw?.links, normalizePluginLink),
        diagnostics: normalizeDiagnostics(raw?.diagnostics),
      };
    },
    listPlugins: async (directory?: string) => {
      const trimmed = directory?.trim() ?? '';
      const query = trimmed ? `?directory=${encodeURIComponent(trimmed)}` : '';
      const raw = asRecord(await request<unknown>(`/v1/plugins${query}`));
      return {
        plugins: asArrayOf(raw?.plugins, normalizePlugin),
        diagnostics: normalizeDiagnostics(raw?.diagnostics),
      };
    },
    listPluginAgents: async (directory?: string) => {
      const trimmed = directory?.trim() ?? '';
      const query = trimmed ? `?directory=${encodeURIComponent(trimmed)}` : '';
      const raw = asRecord(await request<unknown>(`/v1/plugins/agents${query}`));
      return {
        ok: typeof raw?.ok === 'boolean' ? raw.ok : true,
        directory: asString(raw?.directory),
        agents: asArrayOf(raw?.agents, normalizePluginAgentView),
      };
    },
    installLibraryEntry: (id: string, input: VeaselLibraryInstallInput = {}) =>
      request<VeaselPluginLink>(`/v1/plugins/library/${encodeURIComponent(id)}/install`, {
        method: 'POST',
        body: JSON.stringify({
          allow_community: Boolean(input.allow_community),
          accept_dangerous: Boolean(input.accept_dangerous),
          update: Boolean(input.update),
        }),
      }),
    removeLibraryEntry: (id: string) =>
      request<VeaselPluginLinkRemoval>(`/v1/plugins/library/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    addPluginLink: (path: string, replace = false, scope?: PluginLinkScopeInput) => {
      const hasCustomScope =
        Boolean(scope) &&
        ((scope?.scope && scope.scope !== 'global') ||
          (scope?.group_ids?.length ?? 0) > 0 ||
          (scope?.project_ids?.length ?? 0) > 0 ||
          Boolean(scope?.require_social_enabled));
      const body: Record<string, unknown> = { path, replace };
      if (hasCustomScope && scope) {
        if (scope.scope) body.scope = scope.scope;
        if (scope.group_ids?.length) body.group_ids = scope.group_ids;
        if (scope.project_ids?.length) body.project_ids = scope.project_ids;
        if (scope.require_social_enabled) body.require_social_enabled = true;
      }
      return request<VeaselPluginLink>('/v1/plugins/links', {
        method: 'POST',
        body: JSON.stringify(body),
      });
    },
    updatePluginLinkScope: (name: string, scope: PluginLinkScopeInput) =>
      request<VeaselPluginLink>(`/v1/plugins/links/${encodeURIComponent(name)}/scope`, {
        method: 'PATCH',
        body: JSON.stringify({
          scope: scope.scope ?? 'global',
          group_ids: scope.group_ids ?? [],
          project_ids: scope.project_ids ?? [],
          require_social_enabled: Boolean(scope.require_social_enabled),
        }),
      }),
    removePluginLink: (name: string) =>
      request<VeaselPluginLinkRemoval>(`/v1/plugins/links/${encodeURIComponent(name)}`, {
        method: 'DELETE',
      }),
  };
}

export function createVeaselFocusBridge(options: {
  baseUrl: string;
  fetch?: FetchLike;
  provider?: FocusThreadProviderId;
  createEventStream?: EventStreamFactory;
}): FocusBridge {
  const { base, request } = createVeaselRequest(options.baseUrl, options.fetch);
  const provider = options.provider ?? 'unknown';

  function result<T>(fn: () => Promise<T>): Promise<FocusResult<T>> {
    return fn()
      .then((value): FocusResult<T> => ({ ok: true, value }))
      .catch((error: unknown): FocusResult<T> => ({
        ok: false,
        error: error instanceof Error ? error.message : String(error),
        ...(error instanceof VeaselHttpError ? { status: error.status } : {}),
      }));
  }

  async function readThreadSnapshot(id: string): Promise<FocusThreadSnapshot | null> {
    const session = await request<VeaselSession>(`/v1/sessions/${encodeURIComponent(id)}`).catch(() => null);
    if (!session || typeof session !== 'object' || !('id' in session)) return null;
    const messages = asArray<VeaselMessage>(
      await request(`/v1/sessions/${encodeURIComponent(id)}/messages`).catch(() => []),
    );
    const journal = asArray<VeaselServerEvent>(
      await request(`/v1/sessions/${encodeURIComponent(id)}/events`).catch(() => []),
    );
    const events = messagesAndHistoryEventsToEvents(messages, journal);
    const approvals = asArray<VeaselCliApproval>(
      await request(`/v1/sessions/${encodeURIComponent(id)}/cli-approvals`).catch(() => []),
    );
    const users = events.filter((event) => event.type === 'user').length;
    // The running turn's user message is persisted only when the turn ends, so a pending approval belongs to
    // the NEXT turn unless the latest persisted message is already that turn's user message.
    const turn = Math.max(1, messages.at(-1)?.role === 'user' ? users : users + 1);
    const pending = approvals.filter((approval) => approval.status === 'pending');
    // A pending approval means the turn is still running. The timeline only treats a turn as open after
    // `turn.started`, and pendingApproval() ignores closed turns, so without this the approval dialog
    // never renders from a snapshot (the user message is persisted only when the turn ends).
    if (pending.length > 0)
      events.push({
        seq: events.length + 1,
        at: pending[0]?.created_at ?? '',
        turn,
        type: 'turn.started',
        model: null,
      });
    pending.forEach((approval, index) => events.push(approvalToEvent(approval, turn, events.length + index + 1)));
    const thread = sessionToThread(session as VeaselSession, {
      provider,
      turns: events.filter((event) => event.type === 'user').length,
    });
    // A snapshot taken mid-turn (reopen, approval refresh) must still show the turn as running, or the
    // Stop button disappears. Pending approvals stay the more specific status.
    const operations = asArray<{ status?: string }>(
      await request(`/v1/sessions/${encodeURIComponent(id)}/operations`).catch(() => []),
    );
    if (
      operations.some(
        (operation) =>
          operation.status === 'queued' || operation.status === 'running' || operation.status === 'cancelling',
      )
    )
      thread.status = 'running';
    else if (operations.at(-1)?.status === 'cancelled') thread.status = 'interrupted';
    else if (operations.at(-1)?.status === 'failed' || operations.at(-1)?.status === 'uncertain')
      thread.status = 'error';
    if (approvals.some((approval) => approval.status === 'pending')) thread.status = 'awaiting-approval';
    return { thread, events };
  }

  return {
    // Provider facts come from GET /v1/providers/cli and GET /v1/config/model.
    // Only native CLI status commands can map sign-in to 'ready'; file presence alone stays unknown.
    async providers(): Promise<FocusProviderStatus[]> {
      const checkedAt = new Date().toISOString();
      const fallback: FocusProviderStatus[] = PROVIDER_IDS.map((id) => ({
        id,
        label: CLI_LABELS[id] ?? id,
        installed: false,
        binary: null,
        version: null,
        auth: 'unknown' as const,
        authDetail: 'Provider status route is unavailable.',
        signInHint: null,
        models: mergeHarnessModels(id),
        supportedEfforts: getSupportedEffortsForHarness(id),
        capabilities: {
          sessions: id !== 'cursor-agent',
          approvals: true,
          interrupt: true,
          resume: id !== 'cursor-agent',
          modelSwitch: true,
          sendWhileRunning: true,
        },
        launchBlocker: id === 'cursor-agent' ? 'Cursor Agent requires verified launch gate.' : null,
        category: 'cli',
        checkedAt,
      }));
      const [statuses, modelSettings] = await Promise.all([
        request<VeaselCliProviderStatus[]>('/v1/providers/cli').catch(() => null),
        request<{
          active_provider?: string;
          active_model?: string;
          configured_providers?: string[];
          profiles?: Record<string, { model?: string; base_url?: string; api_key_saved?: boolean }>;
          providers?: Array<{ id: string; name: string; requires_api_key?: boolean }>;
        }>('/v1/config/model').catch(() => null),
      ]);

      const cliList: FocusProviderStatus[] = [];
      if (statuses && Array.isArray(statuses)) {
        const seenCli = new Set<string>();
        const mapCliStatus = (status: VeaselCliProviderStatus): FocusProviderStatus => {
          const focusId: FocusProviderId =
            status.id === 'claude-code'
              ? 'claude'
              : status.id === 'gemini-cli'
                ? 'agy'
                : (status.id as FocusProviderId);
          const launchable = status.id === 'cursor-agent' ? status.launchable === true : status.launchable !== false;
          const wired = WIRED_CLI_PROTOCOLS.has(status.protocol);
          return {
            id: focusId,
            label: status.name || CLI_LABELS[focusId] || focusId,
            installed: status.installed,
            binary: status.installed ? status.exec : null,
            version: status.version || null,
            auth:
              status.auth_state === 'verified'
                ? ('ready' as const)
                : status.auth_state === 'signed-out'
                  ? ('signed-out' as const)
                  : ('unknown' as const),
            authDetail: providerAuthDetail(status),
            launchBlocker: !launchable
              ? status.launch_reason ||
                (status.id === 'cursor-agent'
                  ? 'Cursor Agent launch gate is not verified.'
                  : 'This runner is not launchable.')
              : null,
            signInHint:
              status.auth_state === 'signed-out'
                ? status.id === 'claude-code'
                  ? 'claude'
                  : status.id === 'codex'
                    ? 'codex login'
                    : status.id === 'agy'
                      ? 'agy login'
                      : status.id === 'copilot-cli'
                        ? 'copilot'
                        : status.id === 'cursor-agent'
                          ? 'cursor-agent login'
                          : status.id === 'muse'
                            ? 'muse login'
                            : null
                : null,
            models: mergeHarnessModels(status.id, status.default_models),
            supportedEfforts: getSupportedEffortsForHarness(status.id, status.supported_efforts),
            capabilities: {
              sessions: launchable && wired,
              approvals: true,
              interrupt: true,
              resume: status.session_resume_verified,
              modelSwitch: true,
              sendWhileRunning: true,
              permissionModes: Array.isArray(status.permission_modes)
                ? PERMISSION_MODES.filter((mode) => status.permission_modes.includes(mode))
                : [],
            },
            category: 'cli',
            checkedAt,
          };
        };

        for (const base of fallback) {
          const status = statuses.find(
            (entry) => entry.id === base.id || (entry.id === 'claude-code' && base.id === 'claude'),
          );
          if (status) {
            seenCli.add(status.id);
            cliList.push(mapCliStatus(status));
          } else {
            cliList.push(base);
          }
        }
        for (const status of statuses) {
          if (seenCli.has(status.id)) continue;
          seenCli.add(status.id);
          KNOWN_PROVIDER_IDS.add(status.id);
          cliList.push(mapCliStatus(status));
        }
      } else {
        cliList.push(...fallback);
      }

      const cliModelTargets = cliList.filter((item) => item.installed && item.capabilities.sessions);
      if (cliModelTargets.length > 0) {
        const fetchedCliModels = await Promise.all(
          cliModelTargets.map(async (item) => {
            const queryProvider = toVeaselProviderId(item.id) ?? item.id;
            const cat = await request<{
              models?: Array<{ id: string; name?: string; supported_efforts?: string[] }>;
            }>(`/v1/config/models?provider=${encodeURIComponent(queryProvider)}`).catch(() => null);
            return {
              item,
              models: Array.isArray(cat?.models) ? cat.models : [],
            };
          }),
        );
        for (const { item, models } of fetchedCliModels) {
          item.models = mergeHarnessModels(item.id, [...models, ...item.models]);
          item.capabilities.modelSwitch = item.models.length > 0;
        }
      }

      if (modelSettings && Array.isArray(modelSettings.providers)) {
        const installedCliIds = new Set(cliList.filter((item) => item.installed).map((item) => item.id));
        const configured = new Set(modelSettings.configured_providers ?? []);
        if (modelSettings.active_provider) configured.add(modelSettings.active_provider);

        const httpPresets = modelSettings.providers.filter((preset) => {
          KNOWN_PROVIDER_IDS.add(preset.id);
          return !installedCliIds.has(preset.id) && configured.has(preset.id);
        });

        const httpCatalogResults = await Promise.all(
          httpPresets.map(async (preset) => {
            const cat = await request<{
              models?: Array<{ id: string; name?: string; supported_efforts?: string[] }>;
            }>(`/v1/config/models?provider=${encodeURIComponent(preset.id)}`).catch(() => null);
            return [preset.id, Array.isArray(cat?.models) ? cat.models : []] as const;
          }),
        );
        const httpCatalogMap = new Map<string, Array<{ id: string; name?: string; supported_efforts?: string[] }>>(
          httpCatalogResults,
        );

        for (const preset of httpPresets) {
          const profile = modelSettings.profiles?.[preset.id];
          const rawApiModels: Array<{ id: string; name?: string; supported_efforts?: string[] }> = [];
          if (profile?.model) {
            rawApiModels.push({ id: profile.model, name: profile.model });
          }
          for (const entry of httpCatalogMap.get(preset.id) ?? []) {
            rawApiModels.push(entry);
          }
          const models = mergeHarnessModels(preset.id, rawApiModels);
          cliList.push({
            id: preset.id as FocusProviderId,
            label: preset.name,
            installed: true,
            binary: null,
            version: null,
            auth: 'ready',
            authDetail:
              preset.id === modelSettings.active_provider ? 'Active HTTP AI provider' : 'Configured HTTP AI provider',
            signInHint: null,
            models,
            supportedEfforts: getSupportedEffortsForHarness(preset.id),
            capabilities: {
              sessions: true,
              approvals: true,
              interrupt: true,
              resume: true,
              modelSwitch: true,
              sendWhileRunning: true,
              permissionModes: ['ask', 'accept-edits', 'plan', 'bypass'],
            },
            launchBlocker: null,
            category: 'http',
            checkedAt,
          });
        }
      }

      return cliList;
    },

    async listThreads(): Promise<FocusThread[]> {
      const sessions = asArray<VeaselSession>(await request('/v1/sessions'));
      return sessions.map((session) => sessionToThread(session, { provider }));
    },

    async listOperations(threadId?: string): Promise<FocusOperationDetail[]> {
      if (threadId && threadId.trim().length > 0) {
        const rows = asArray<VeaselSessionOperation>(
          await request(`/v1/sessions/${encodeURIComponent(threadId)}/operations`),
        );
        return rows.map((op) => ({
          id: op.id,
          sessionId: op.session_id || threadId,
          status: op.status,
          provider: op.provider ?? '',
          model: op.model ?? '',
          createdAt: op.created_at ?? '',
          updatedAt: op.updated_at ?? '',
          ...(op.error ? { error: op.error } : {}),
          ...(op.resolved_provider ? { resolvedProvider: op.resolved_provider } : {}),
          ...(op.resolved_model ? { resolvedModel: op.resolved_model } : {}),
          ...(op.permission_mode ? { permissionMode: op.permission_mode } : {}),
          ...(op.outcome ? { outcome: op.outcome } : {}),
          ...(op.outcome_summary ? { outcomeSummary: op.outcome_summary } : {}),
          ...(typeof op.input_tokens === 'number' ? { inputTokens: op.input_tokens } : {}),
          ...(typeof op.output_tokens === 'number' ? { outputTokens: op.output_tokens } : {}),
          ...(typeof op.usage_reported === 'boolean' ? { usageReported: op.usage_reported } : {}),
        }));
      }

      const operations: VeaselGlobalOperation[] = [];
      const seenCursors = new Set<string>();
      let before: string | null = '';
      while (before !== null) {
        const cursorParam: string = before ? `&before=${encodeURIComponent(before)}` : '';
        const page: { operations?: VeaselGlobalOperation[]; next_before?: string } = await request<{
          operations?: VeaselGlobalOperation[];
          next_before?: string;
        }>(`/v1/operations/latest?limit=100${cursorParam}`);
        operations.push(...asArray<VeaselGlobalOperation>(page.operations));
        const nextCursor: string = page.next_before ?? '';
        if (!nextCursor) {
          before = null;
          continue;
        }
        if (seenCursors.has(nextCursor)) throw new Error('Veasel repeated an operation history cursor');
        seenCursors.add(nextCursor);
        before = nextCursor;
      }

      return operations.map(({ operation }) => ({
        id: operation.id,
        sessionId: operation.session_id,
        status: operation.status,
        provider: operation.provider ?? '',
        model: operation.model ?? '',
        createdAt: operation.created_at ?? '',
        updatedAt: operation.updated_at ?? '',
      }));
    },

    getOperationResult(threadId: string, opId: string): Promise<FocusResult<FocusOperationResult>> {
      return result(() =>
        request<FocusOperationResult>(
          `/v1/sessions/${encodeURIComponent(threadId)}/operations/${encodeURIComponent(opId)}/result`,
        ),
      );
    },

    cancelOperation(threadId: string, opId: string): Promise<FocusResult<{ operation_id: string; status: string }>> {
      return result(() =>
        request<{ operation_id: string; status: string }>(
          `/v1/sessions/${encodeURIComponent(threadId)}/operations/${encodeURIComponent(opId)}/cancel`,
          { method: 'POST', body: '{}' },
        ),
      );
    },

    createThread(input: FocusCreateThreadInput): Promise<FocusResult<FocusThread>> {
      return result(async () => {
        const veaselProvider = toVeaselProviderId(input.provider);
        const trimmedAgent = input.pluginAgent?.trim();
        const trimmedPrompt = input.systemPrompt?.trim();
        const cleanSkills = Array.isArray(input.skills) ? input.skills.map((item) => item.trim()).filter(Boolean) : [];
        const session = await request<VeaselSession>('/v1/sessions', {
          method: 'POST',
          body: JSON.stringify({
            title: input.title ?? '',
            directory: input.cwd,
            ...(veaselProvider ? { preferred_provider: veaselProvider } : {}),
            ...(veaselProvider && input.model ? { preferred_model: input.model } : {}),
            ...(input.reasoningEffort ? { reasoning_effort: input.reasoningEffort } : {}),
            permission_mode: input.permissionMode,
            // Bypass is only ever sent because the caller chose it explicitly.
            ...(input.permissionMode === 'bypass' ? { confirm_bypass: true } : {}),
            ...(trimmedAgent ? { plugin_agent: trimmedAgent } : {}),
            ...(trimmedPrompt ? { system_prompt: trimmedPrompt } : {}),
            ...(cleanSkills.length > 0 ? { skills: cleanSkills } : {}),
          }),
        });
        return sessionToThread(session, { provider: input.provider });
      });
    },

    async readThread(id: string): Promise<FocusThreadSnapshot | null> {
      return readThreadSnapshot(id);
    },

    readOlderMessages(
      id: string,
      beforeMessageId?: number,
      limit = 50,
    ): Promise<FocusResult<{ events: FocusEvent[]; oldestMessageId: number | null; hasMore: boolean }>> {
      return result(async () => {
        let cursor = beforeMessageId;
        if (!cursor) {
          const latest = asArray<VeaselMessage>(
            await request(`/v1/sessions/${encodeURIComponent(id)}/messages`).catch(() => []),
          );
          const firstId = latest.find((m) => typeof m.id === 'number' && m.id > 0)?.id;
          if (!firstId) return { events: [], oldestMessageId: null, hasMore: false };
          cursor = firstId;
        }
        const older = asArray<VeaselMessage>(
          await request(
            `/v1/sessions/${encodeURIComponent(id)}/messages?before=${encodeURIComponent(String(cursor))}&limit=${encodeURIComponent(String(limit))}`,
          ),
        );
        const events = messagesToEvents(older);
        const oldestMessageId = older.find((m) => typeof m.id === 'number' && m.id > 0)?.id ?? null;
        return {
          events,
          oldestMessageId,
          hasMore: older.length >= limit,
        };
      });
    },

    updateThread(id: string, patch: FocusThreadPatch): Promise<FocusResult<FocusThread>> {
      return result(async () => {
        const path = `/v1/sessions/${encodeURIComponent(id)}`;
        const body: Record<string, unknown> = {};
        if (patch.title !== undefined) body.title = patch.title;
        if (patch.permissionMode !== undefined) {
          body.permission_mode = patch.permissionMode;
          if (patch.permissionMode === 'bypass') body.confirm_bypass = true;
        }
        if (
          patch.provider !== undefined ||
          patch.model !== undefined ||
          patch.permissionMode !== undefined ||
          patch.reasoningEffort !== undefined
        ) {
          const current = await request<VeaselSession>(path);
          body.expected_prefs_version = current.prefs_version ?? 0;
          if (patch.provider !== undefined || patch.model !== undefined) {
            body.preferred_provider =
              patch.provider !== undefined ? (patch.provider ?? '') : (current.preferred_provider ?? '');
            body.preferred_model =
              patch.model !== undefined
                ? (patch.model ?? '')
                : patch.provider !== undefined
                  ? ''
                  : (current.preferred_model ?? '');
          }
          if (patch.reasoningEffort !== undefined) {
            body.reasoning_effort = patch.reasoningEffort ?? '';
          }
        }
        const session = await request<VeaselSession>(path, { method: 'PATCH', body: JSON.stringify(body) });
        return sessionToThread(session, { provider });
      });
    },

    renameThread(threadId: string, title: string): Promise<FocusResult<FocusThread>> {
      return result(async () => {
        const trimmed = title.trim();
        if (!trimmed) throw new Error('Session title cannot be empty.');
        const session = await request<VeaselSession>(`/v1/sessions/${encodeURIComponent(threadId)}`, {
          method: 'PATCH',
          body: JSON.stringify({ title: trimmed }),
        });
        return sessionToThread(session, { provider });
      });
    },

    compactThread(threadId: string, reason?: string): Promise<FocusResult<FocusCompactResult>> {
      const trimmed = reason?.trim() ?? '';
      const maybeKeep = /^[1-9]\d*$/.test(trimmed) ? Number.parseInt(trimmed, 10) : null;
      const body =
        maybeKeep !== null && maybeKeep >= 1 && maybeKeep <= 64
          ? { keep_recent: maybeKeep }
          : trimmed
            ? { reason: trimmed }
            : {};
      return result(() =>
        request<FocusCompactResult>(`/v1/sessions/${encodeURIComponent(threadId)}/compact`, {
          method: 'POST',
          body: JSON.stringify(body),
        }),
      );
    },

    getUsage(threadId?: string): Promise<FocusResult<FocusUsageBundle>> {
      return result(async () => {
        const [global, session, budget] = await Promise.all([
          request<FocusGlobalUsageSummary>('/v1/usage'),
          threadId
            ? request<FocusSessionUsageSummary>(`/v1/sessions/${encodeURIComponent(threadId)}/usage`).catch(() => null)
            : Promise.resolve(null),
          threadId
            ? request<FocusAgentTokenBudgetSummary>(`/v1/sessions/${encodeURIComponent(threadId)}/agent-budget`).catch(
                () => null,
              )
            : Promise.resolve(null),
        ]);
        return { global, session, budget };
      });
    },

    getAnalyticsSummary(window = '7d'): Promise<FocusResult<FocusAnalyticsSummary>> {
      return result(() => request<FocusAnalyticsSummary>(`/v1/analytics/summary?window=${encodeURIComponent(window)}`));
    },

    getWorkspaceMap(threadId: string, hint?: string): Promise<FocusResult<FocusWorkspaceMap>> {
      const hintQuery = hint?.trim() ? `?hint=${encodeURIComponent(hint.trim())}` : '';
      return result(() =>
        request<FocusWorkspaceMap>(`/v1/sessions/${encodeURIComponent(threadId)}/workspace/map${hintQuery}`),
      );
    },

    listContextHandoffs(threadId: string): Promise<FocusResult<FocusContextHandoff[]>> {
      return result(async () => {
        const raw = await request<unknown>(`/v1/sessions/${encodeURIComponent(threadId)}/context-handoffs`);
        return Array.isArray(raw) ? (raw as FocusContextHandoff[]) : [];
      });
    },

    createContextHandoff(
      threadId: string,
      body?: FocusSessionHandoffInput,
    ): Promise<FocusResult<FocusSessionHandoffResult>> {
      return result(() =>
        request<FocusSessionHandoffResult>(`/v1/sessions/${encodeURIComponent(threadId)}/handoff`, {
          method: 'POST',
          body: JSON.stringify(body ?? {}),
        }),
      );
    },

    deleteThread(id: string): Promise<FocusResult<true>> {
      return result(async () => {
        await request(`/v1/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
        return true as const;
      });
    },

    send(id: string, text: string): Promise<FocusResult<true>> {
      return result(async () => {
        // Only the prompt travels: the server resolves the target and the
        // permission mode (per-turn override > session preference > default)
        // and stamps the result on the operation, so Focus can never run a
        // different provider than the session displays.
        await request(`/v1/sessions/${encodeURIComponent(id)}/messages`, {
          method: 'POST',
          // Same as the TUI: do not hold the request open for the whole turn.
          // A turn waiting on the user's approval cannot finish, so a blocking
          // POST would hide the approval and leave Focus on "Starting…".
          headers: { Prefer: 'respond-async' },
          body: JSON.stringify({ content: text }),
        });
        return true as const;
      });
    },

    respondApproval(id: string, requestId: string, decision: FocusApprovalDecision): Promise<FocusResult<true>> {
      return result(async () => {
        const scope = decision === 'allow-project' ? 'project' : decision === 'allow-session' ? 'session' : 'once';
        const verdict = decision === 'deny' ? 'reject' : 'approve';
        try {
          await request(
            `/v1/sessions/${encodeURIComponent(id)}/cli-approvals/${encodeURIComponent(requestId)}/respond`,
            {
              method: 'POST',
              body: JSON.stringify({ decision: verdict, scope }),
            },
          );
          return true as const;
        } catch (err) {
          const status = (err as { status?: number } | null)?.status;
          if (status === 404 && scope === 'once') {
            await request(
              `/v1/sessions/${encodeURIComponent(id)}/cli-approvals/${encodeURIComponent(requestId)}/${verdict}`,
              { method: 'POST', body: '{}' },
            );
            return true as const;
          }
          throw err;
        }
      });
    },

    listApprovalRules(id: string): Promise<FocusResult<FocusApprovalRule[]>> {
      return result(async () => {
        const raw = await request<{
          rules?: Array<
            Partial<FocusApprovalRule> & {
              scope_kind?: string;
              scope_id?: string;
              tool_name?: string;
              created_at?: string;
            }
          >;
        }>(`/v1/sessions/${encodeURIComponent(id)}/approval-rules`);
        const rows = Array.isArray(raw) ? raw : Array.isArray(raw?.rules) ? raw.rules : [];
        return rows.map((r) => ({
          id: String(r.id ?? ''),
          scope: String(r.scope_kind ?? r.scope ?? 'session'),
          scope_kind: r.scope_kind,
          scope_id: r.scope_id,
          tool: String(r.tool_name ?? r.tool ?? 'tool'),
          tool_name: r.tool_name,
          pattern: r.pattern,
          createdAt: String(r.created_at ?? r.createdAt ?? ''),
        }));
      });
    },

    revokeApprovalRule(_id: string, ruleId: string): Promise<FocusResult<true>> {
      return result(async () => {
        await request(`/v1/approval-rules/${encodeURIComponent(ruleId)}`, {
          method: 'DELETE',
        });
        return true as const;
      });
    },

    respondUserInput(_id: string, _requestId: string, _answers: Record<string, string[]>): Promise<FocusResult<true>> {
      // Veasel runners decline interactive questions fail-closed; there is
      // no user-input channel to answer through yet. Never invent answers.
      return Promise.resolve({
        ok: false,
        error: 'Interactive questions are declined by the Veasel backend; no answer channel exists yet.',
      });
    },

    interrupt(id: string): Promise<FocusResult<true>> {
      return result(async () => {
        const operations = asArray<{ id: string; status?: string }>(
          await request(`/v1/sessions/${encodeURIComponent(id)}/operations`),
        );
        const active =
          operations.find((operation) => operation.status === 'running') ?? operations[operations.length - 1];
        if (!active) throw new Error('No active operation to interrupt.');
        await request(`/v1/sessions/${encodeURIComponent(id)}/operations/${encodeURIComponent(active.id)}/cancel`, {
          method: 'POST',
          body: '{}',
        });
        return true as const;
      });
    },

    gitChanges(id: string, directory?: string): Promise<FocusResult<FocusGitChanges>> {
      const dirParam = directory?.trim() ? `?directory=${encodeURIComponent(directory.trim())}` : '';
      return result(async () => {
        const raw = await request<Partial<FocusGitChanges>>(
          `/v1/sessions/${encodeURIComponent(id)}/workspace/git/changes${dirParam}`,
        );
        return { branch: raw.branch ?? '', changes: raw.changes ?? [], truncated: raw.truncated ?? false };
      });
    },

    gitDiff(
      id: string,
      path: string,
      staged: boolean,
      scope: 'working' | 'merge-base' = 'working',
      directory?: string,
    ): Promise<FocusResult<FocusGitDiff>> {
      const scopeParam = scope === 'merge-base' ? '&scope=merge-base' : '';
      const dirParam = directory?.trim() ? `&directory=${encodeURIComponent(directory.trim())}` : '';
      return result(() =>
        request<FocusGitDiff>(
          `/v1/sessions/${encodeURIComponent(id)}/workspace/git/diff?path=${encodeURIComponent(path)}&staged=${staged}${scopeParam}${dirParam}`,
        ),
      );
    },

    gitWorktrees(id: string, directory?: string): Promise<FocusResult<FocusGitWorktreeCatalog>> {
      const dirParam = directory?.trim() ? `?directory=${encodeURIComponent(directory.trim())}` : '';
      return result(async () => {
        const raw = await request<Partial<FocusGitWorktreeCatalog>>(
          `/v1/sessions/${encodeURIComponent(id)}/workspace/git/worktrees${dirParam}`,
        );
        return { worktrees: Array.isArray(raw.worktrees) ? raw.worktrees : [] };
      });
    },

    createWorktree(id: string, input: FocusCreateWorktreeInput): Promise<FocusResult<FocusGitWorktree>> {
      return result(() =>
        request<FocusGitWorktree>(`/v1/sessions/${encodeURIComponent(id)}/workspace/git/worktrees`, {
          method: 'POST',
          body: JSON.stringify({
            ...(input.directory?.trim() ? { directory: input.directory.trim() } : {}),
            path: input.path,
            ...(input.new_branch ? { new_branch: input.new_branch } : {}),
            ...(input.branch ? { branch: input.branch } : {}),
          }),
        }),
      );
    },

    removeWorktree(
      id: string,
      input: FocusRemoveWorktreeInput,
    ): Promise<FocusResult<{ removed: string; force: boolean }>> {
      return result(() =>
        request<{ removed: string; force: boolean }>(`/v1/sessions/${encodeURIComponent(id)}/workspace/git/worktrees`, {
          method: 'DELETE',
          body: JSON.stringify({
            ...(input.directory?.trim() ? { directory: input.directory.trim() } : {}),
            path: input.path,
            force: Boolean(input.force),
          }),
        }),
      );
    },

    lockWorktree(id: string, input: FocusLockWorktreeInput): Promise<FocusResult<FocusGitWorktree>> {
      return result(() =>
        request<FocusGitWorktree>(`/v1/sessions/${encodeURIComponent(id)}/workspace/git/worktrees`, {
          method: 'PATCH',
          body: JSON.stringify({
            ...(input.directory?.trim() ? { directory: input.directory.trim() } : {}),
            path: input.path,
            locked: input.locked,
            ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
          }),
        }),
      );
    },

    pruneWorktrees(id: string, directory?: string): Promise<FocusResult<FocusGitWorktreeCatalog>> {
      return result(async () => {
        const raw = await request<Partial<FocusGitWorktreeCatalog>>(
          `/v1/sessions/${encodeURIComponent(id)}/workspace/git/worktrees`,
          {
            method: 'POST',
            body: JSON.stringify({
              prune: true,
              ...(directory?.trim() ? { directory: directory.trim() } : {}),
            }),
          },
        );
        return { worktrees: Array.isArray(raw.worktrees) ? raw.worktrees : [] };
      });
    },

    adminWorktrees(options?: {
      directory?: string;
      projectId?: string;
    }): Promise<FocusResult<FocusWorktreeAdminEntry[]>> {
      return result(async () => {
        const params = new URLSearchParams();
        if (options?.directory?.trim()) params.set('directory', options.directory.trim());
        if (options?.projectId?.trim()) params.set('project_id', options.projectId.trim());
        const qs = params.toString();
        const raw = await request<{ worktrees?: FocusWorktreeAdminEntry[] }>(
          `/v1/worktrees/admin${qs ? `?${qs}` : ''}`,
        );
        return Array.isArray(raw.worktrees) ? raw.worktrees : [];
      });
    },

    createCheckpoint(id: string, label?: string): Promise<FocusResult<FocusShadowCheckpoint>> {
      return result(() =>
        request<FocusShadowCheckpoint>(`/v1/sessions/${encodeURIComponent(id)}/checkpoints`, {
          method: 'POST',
          body: JSON.stringify(label?.trim() ? { label: label.trim() } : {}),
        }),
      );
    },

    listCheckpoints(id: string): Promise<FocusResult<FocusShadowCheckpoint[]>> {
      return result(async () => {
        const raw = await request<unknown>(`/v1/sessions/${encodeURIComponent(id)}/checkpoints`);
        if (Array.isArray(raw)) return raw as FocusShadowCheckpoint[];
        if (raw && typeof raw === 'object' && Array.isArray((raw as { checkpoints?: unknown }).checkpoints)) {
          return (raw as { checkpoints: FocusShadowCheckpoint[] }).checkpoints;
        }
        return [];
      });
    },

    restoreCheckpoint(id: string, cpId: string): Promise<FocusResult<FocusShadowCheckpointRestoreResult>> {
      return result(() =>
        request<FocusShadowCheckpointRestoreResult>(
          `/v1/sessions/${encodeURIComponent(id)}/checkpoints/${encodeURIComponent(cpId)}/restore`,
          { method: 'POST', body: '{}' },
        ),
      );
    },

    pruneCheckpoints(id: string, keep?: number): Promise<FocusResult<FocusShadowCheckpointPruneResult>> {
      return result(() =>
        request<FocusShadowCheckpointPruneResult>(`/v1/sessions/${encodeURIComponent(id)}/checkpoints/prune`, {
          method: 'POST',
          body: JSON.stringify(typeof keep === 'number' ? { keep } : {}),
        }),
      );
    },

    runDeterministicReview(
      id: string,
      input?: FocusDeterministicReviewInput,
    ): Promise<FocusResult<FocusDeterministicReviewResult>> {
      return result(() =>
        request<FocusDeterministicReviewResult>(`/v1/sessions/${encodeURIComponent(id)}/workspace/git/review`, {
          method: 'POST',
          body: JSON.stringify({
            ...(input?.scope ? { scope: input.scope } : {}),
            ...(input?.base_ref?.trim() ? { base_ref: input.base_ref.trim() } : {}),
            ...(input?.commit?.trim() ? { commit: input.commit.trim() } : {}),
          }),
        }),
      );
    },

    gitGraph(id: string, limit = 40, directory?: string) {
      const dirParam = directory?.trim() ? `&directory=${encodeURIComponent(directory.trim())}` : '';
      return result(async () => {
        const raw = await request<{
          commits?: Array<{
            hash: string;
            parents?: string[];
            author: string;
            date: string;
            subject: string;
            refs?: string[];
            worktree_paths?: string[];
          }>;
        }>(`/v1/sessions/${encodeURIComponent(id)}/workspace/git/graph?limit=${limit}${dirParam}`);
        const rows = Array.isArray(raw?.commits) ? raw.commits : [];
        return rows.map((c) => ({
          hash: c.hash,
          short: c.hash.slice(0, 7),
          parents: Array.isArray(c.parents) ? c.parents : [],
          author: c.author,
          date: c.date,
          subject: c.subject,
          refs: Array.isArray(c.refs) ? c.refs : [],
          worktree_paths: Array.isArray(c.worktree_paths) ? c.worktree_paths : [],
        }));
      });
    },

    gitCompare(
      id: string,
      base: string,
      head: string,
      mode: 'two' | 'three' = 'three',
      directory?: string,
    ): Promise<FocusResult<FocusGitCompareResult>> {
      const dirParam = directory?.trim() ? `&directory=${encodeURIComponent(directory.trim())}` : '';
      return result(() =>
        request<FocusGitCompareResult>(
          `/v1/sessions/${encodeURIComponent(id)}/workspace/git/compare?base=${encodeURIComponent(base)}&head=${encodeURIComponent(head)}&mode=${encodeURIComponent(mode)}${dirParam}`,
        ),
      );
    },

    gitPush(
      id: string,
      options: {
        directory?: string;
        remote?: string;
        branch?: string;
        confirmDefaultBranch?: boolean;
        confirmPushHooks?: boolean;
      } = {},
    ): Promise<FocusResult<FocusGitPushResult>> {
      return result(async () => {
        try {
          return await request<FocusGitPushResult>(`/v1/sessions/${encodeURIComponent(id)}/workspace/git/push`, {
            method: 'POST',
            body: JSON.stringify({
              ...(options.directory?.trim() ? { directory: options.directory.trim() } : {}),
              ...(options.remote ? { remote: options.remote } : {}),
              ...(options.branch ? { branch: options.branch } : {}),
              ...(options.confirmDefaultBranch ? { confirm_default_branch: true } : {}),
              ...(options.confirmPushHooks ? { confirm_push_hooks: true } : {}),
            }),
          });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const isHooks = msg.includes('push_hooks_confirmation_required');
          const isDefaultBranch = msg.includes('default_branch_push_confirmation_required');
          if (isHooks || isDefaultBranch) {
            return {
              ok: false,
              remote: options.remote ?? '',
              branch: options.branch ?? '',
              requiresConfirmation: true,
              confirmationKind: isHooks ? 'push_hooks' : 'default_branch',
              prePushHookOutput: msg,
              detail: msg,
            };
          }
          throw err;
        }
      });
    },

    gitCreatePr(
      id: string,
      input: { directory?: string; title: string; body: string; base?: string; draft?: boolean },
    ): Promise<FocusResult<FocusGitPrResult>> {
      return result(() =>
        request<FocusGitPrResult>(`/v1/sessions/${encodeURIComponent(id)}/workspace/git/pr`, {
          method: 'POST',
          body: JSON.stringify(input),
        }),
      );
    },

    steer(
      id: string,
      text: string,
      options?: { priority?: 'normal' | 'high' | 'urgent' },
    ): Promise<FocusResult<FocusSteerResult>> {
      return result(async () => {
        const raw = await request<Partial<FocusSteerResult> | null>(`/v1/sessions/${encodeURIComponent(id)}/steer`, {
          method: 'POST',
          body: JSON.stringify({
            directive: text,
            priority: options?.priority ?? 'high',
          }),
        });
        if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length === 0) {
          throw new Error('Invalid steering response from server.');
        }
        return {
          ok: typeof raw.ok === 'boolean' ? raw.ok : true,
          session_id: typeof raw.session_id === 'string' ? raw.session_id : id,
          supports_mid_run_steer: Boolean(raw.supports_mid_run_steer),
          ...(raw.directive && typeof raw.directive === 'object' ? { directive: raw.directive } : {}),
          ...(Array.isArray(raw.directives) ? { directives: raw.directives } : {}),
          pending_count: typeof raw.pending_count === 'number' ? raw.pending_count : 0,
        };
      });
    },

    listSteer(id: string): Promise<FocusResult<FocusSteerResult>> {
      return result(async () => {
        const raw = await request<Partial<FocusSteerResult> | null>(`/v1/sessions/${encodeURIComponent(id)}/steer`);
        if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).length === 0) {
          throw new Error('Invalid steering queue response from server.');
        }
        return {
          ok: typeof raw.ok === 'boolean' ? raw.ok : true,
          session_id: typeof raw.session_id === 'string' ? raw.session_id : id,
          supports_mid_run_steer: Boolean(raw.supports_mid_run_steer),
          directives: Array.isArray(raw.directives) ? raw.directives : [],
          pending_count: typeof raw.pending_count === 'number' ? raw.pending_count : 0,
        };
      });
    },

    forkThread(id: string, input?: FocusSessionForkInput): Promise<FocusResult<FocusThread>> {
      return result(async () => {
        const body =
          input && (input.turn_index !== undefined || input.label || input.checkpoint_id)
            ? JSON.stringify({
                ...(input.turn_index !== undefined ? { turn_index: input.turn_index } : {}),
                ...(input.label ? { label: input.label } : {}),
                ...(input.checkpoint_id ? { checkpoint_id: input.checkpoint_id } : {}),
              })
            : '';
        const session = await request<VeaselSession>(`/v1/sessions/${encodeURIComponent(id)}/fork`, {
          method: 'POST',
          body,
        });
        return sessionToThread(session, { provider });
      });
    },

    rewindThread(id: string, input: FocusSessionRewindInput): Promise<FocusResult<FocusSessionRewindResult>> {
      return result(() =>
        request<FocusSessionRewindResult>(`/v1/sessions/${encodeURIComponent(id)}/rewind`, {
          method: 'POST',
          body: JSON.stringify({
            turn_index: input.turn_index,
            ...(input.checkpoint_id ? { checkpoint_id: input.checkpoint_id } : {}),
            ...(input.restore_checkpoint !== undefined ? { restore_checkpoint: input.restore_checkpoint } : {}),
          }),
        }),
      );
    },

    getThreadTree(id: string): Promise<FocusResult<FocusSessionTree>> {
      return result(() => request<FocusSessionTree>(`/v1/sessions/${encodeURIComponent(id)}/tree`));
    },

    listSubagents(id: string): Promise<FocusResult<FocusSubagentRun[]>> {
      return result(async () => {
        const raw = await request<unknown>(`/v1/sessions/${encodeURIComponent(id)}/subagents`);
        return Array.isArray(raw) ? (raw as FocusSubagentRun[]) : [];
      });
    },

    delegateSubagent(id: string, payload: FocusDelegateSubagentInput): Promise<FocusResult<FocusSubagentRun>> {
      return result(() =>
        request<FocusSubagentRun>(`/v1/sessions/${encodeURIComponent(id)}/subagents`, {
          method: 'POST',
          body: JSON.stringify({
            request_id: payload.request_id?.trim() || generateRequestId('subagent'),
            agent_id: payload.agent_id?.trim() || 'implementer',
            task: payload.task,
            mode: 'async',
            workspace: 'isolated-worktree',
            ...(payload.parent_operation_id?.trim() ? { parent_operation_id: payload.parent_operation_id.trim() } : {}),
            ...(payload.reasoning_effort?.trim() ? { reasoning_effort: payload.reasoning_effort.trim() } : {}),
            ...(payload.target?.provider && payload.target?.model ? { target: payload.target } : {}),
          }),
        }),
      );
    },

    cancelSubagent(id: string, runId: string): Promise<FocusResult<FocusSubagentRun>> {
      return result(() =>
        request<FocusSubagentRun>(
          `/v1/sessions/${encodeURIComponent(id)}/subagents/${encodeURIComponent(runId)}/cancel`,
          { method: 'POST', body: '{}' },
        ),
      );
    },

    integrateSubagent(id: string, runId: string): Promise<FocusResult<Record<string, unknown>>> {
      return result(() =>
        request<Record<string, unknown>>(
          `/v1/sessions/${encodeURIComponent(id)}/subagents/${encodeURIComponent(runId)}/integrate`,
          { method: 'POST', body: '{}' },
        ),
      );
    },

    listSkills(directory?: string): Promise<FocusResult<FocusSkillSummary[]>> {
      return result(async () => {
        const query = directory?.trim() ? `?directory=${encodeURIComponent(directory.trim())}` : '';
        const raw = await request<{ skills?: FocusSkillSummary[] }>(`/v1/skills${query}`);
        return Array.isArray(raw.skills) ? raw.skills : [];
      });
    },

    listPlugins(directory?: string) {
      return result(async () => {
        const query = directory?.trim() ? `?directory=${encodeURIComponent(directory.trim())}` : '';
        const raw = asRecord(await request<unknown>(`/v1/plugins${query}`));
        return asArrayOf(raw?.plugins, normalizePlugin).map((plugin) => ({
          name: plugin.name,
          version: plugin.version,
          description: plugin.description,
          skills: plugin.skills.map((s) => ({ name: s.name, description: s.description })),
          mcp_servers: plugin.mcp_servers.map((m) => ({
            name: m.name,
            transport: m.transport,
            ...(m.command ? { command: m.command } : {}),
            ...(m.url ? { url: m.url } : {}),
          })),
        }));
      });
    },

    getSessionSkills(id: string): Promise<FocusResult<FocusSessionSkillSelection[]>> {
      return result(async () => {
        const raw = await request<unknown>(`/v1/sessions/${encodeURIComponent(id)}/skills`);
        return Array.isArray(raw) ? (raw as FocusSessionSkillSelection[]) : [];
      });
    },

    setSessionSkill(
      id: string,
      pluginName: string,
      skillName: string,
      enabled: boolean,
    ): Promise<FocusResult<FocusSessionSkillSelection[]>> {
      return result(async () => {
        const raw = await request<unknown>(`/v1/sessions/${encodeURIComponent(id)}/skills`, {
          method: 'POST',
          body: JSON.stringify({ plugin_name: pluginName, skill_name: skillName, enabled }),
        });
        return Array.isArray(raw) ? (raw as FocusSessionSkillSelection[]) : [];
      });
    },

    invokeSessionSkill(
      id: string,
      pluginName: string,
      skillName: string,
    ): Promise<FocusResult<FocusSessionSkillInvokeResult>> {
      return result(() =>
        request<FocusSessionSkillInvokeResult>(`/v1/sessions/${encodeURIComponent(id)}/skills/invoke`, {
          method: 'POST',
          body: JSON.stringify({ plugin_name: pluginName, skill_name: skillName }),
        }),
      );
    },

    getSessionMcpTrust(id: string): Promise<FocusResult<FocusSessionMcpServerSelection[]>> {
      return result(async () => {
        const raw = await request<unknown>(`/v1/sessions/${encodeURIComponent(id)}/mcp-servers`);
        return Array.isArray(raw) ? (raw as FocusSessionMcpServerSelection[]) : [];
      });
    },

    setSessionMcpTrust(
      id: string,
      pluginName: string,
      serverName: string,
      trusted: boolean,
      workspaceWriteAccess = false,
    ): Promise<FocusResult<FocusSessionMcpServerSelection[]>> {
      return result(async () => {
        const raw = await request<unknown>(`/v1/sessions/${encodeURIComponent(id)}/mcp-servers`, {
          method: 'POST',
          body: JSON.stringify({
            plugin_name: pluginName,
            server_name: serverName,
            trusted,
            workspace_write_access: workspaceWriteAccess,
          }),
        });
        return Array.isArray(raw) ? (raw as FocusSessionMcpServerSelection[]) : [];
      });
    },

    listWorkspaceFiles(id: string): Promise<FocusResult<string[]>> {
      return result(async () => {
        const raw = await request<{ files?: string[] }>(`/v1/sessions/${encodeURIComponent(id)}/workspace/files`);
        return Array.isArray(raw.files) ? raw.files : [];
      });
    },

    onUpdate(listener: (update: FocusLiveUpdate) => void): () => void {
      // Live updates ride the canonical /v1/events SSE stream. Without an
      // EventSource (non-browser host, tests without a factory) this is
      // an honest no-op: readThread polling remains correct, just slower.
      const createStream = options.createEventStream ?? defaultEventStream;
      // Approvals are not pushed by the server: while a turn runs, watch the pending set and ask the store to
      // re-read the thread whenever it changes, so a request made mid-turn shows without reopening the session.
      const pollers = new Map<string, ReturnType<typeof setInterval>>();
      const watchApprovals = (threadId: string, operationId?: string): (() => Promise<void>) => {
        let known = '';
        let failures = 0;
        let reportedDown = false;
        let terminalRefreshSent = false;
        const tick = async (): Promise<void> => {
          let approvalsNotFound = false;
          const [approvals, operations] = await Promise.all([
            request(`/v1/sessions/${encodeURIComponent(threadId)}/cli-approvals`).catch((err: unknown) => {
              if (err instanceof VeaselHttpError && err.status === 404) {
                approvalsNotFound = true;
              }
              return null;
            }),
            request(`/v1/sessions/${encodeURIComponent(threadId)}/operations`).catch(() => null),
          ]);
          if (approvalsNotFound) {
            // Session was deleted or does not exist (HTTP 404): cleanly stop polling
            // without counting this as a backend outage.
            const timer = pollers.get(threadId);
            if (timer) clearInterval(timer);
            pollers.delete(threadId);
            finals.delete(threadId);
            return;
          }
          if (approvals === null) {
            // The poll is also the only sign of life while a turn runs: two consecutive
            // failures mean the backend is gone, and Focus must say so instead of
            // leaving the turn "Working" in silence.
            failures += 1;
            if (failures >= 2 && !reportedDown) {
              reportedDown = true;
              listener({ kind: 'connection', threadId, online: false });
            }
            return;
          }
          failures = 0;
          if (reportedDown) {
            reportedDown = false;
            listener({ kind: 'connection', threadId, online: true });
          }
          const key = asArray<VeaselCliApproval>(approvals)
            .filter((approval) => approval.status === 'pending')
            .map((approval) => approval.id)
            .sort()
            .join(',');
          if (key !== known) {
            known = key;
            listener({ kind: 'refresh', threadId });
          }

          // SSE is the fast path. Poll the durable operation as a recovery path
          // so a missed turn_completed frame cannot leave Focus showing only
          // the assistant text forever. The refresh reads the durable history
          // markers and renders the same fact-derived outcome.
          const operation = operationId
            ? asArray<{ id: string; status?: string }>(operations).find((entry) => entry.id === operationId)
            : undefined;
          if (
            !terminalRefreshSent &&
            operation &&
            ['completed', 'failed', 'cancelled', 'uncertain'].includes(operation.status ?? '')
          ) {
            terminalRefreshSent = true;
            listener({ kind: 'refresh', threadId });
            const timer = pollers.get(threadId);
            if (timer) clearInterval(timer);
            pollers.delete(threadId);
            finals.delete(threadId);
          }
        };
        pollers.set(
          threadId,
          setInterval(() => void tick(), APPROVAL_POLL_MS),
        );
        return tick;
      };
      const finals = new Map<string, () => Promise<void>>();
      const unsubscribe = createStream(`${base}/v1/events?since=latest`, (_type, raw) => {
        let parsed: VeaselServerEvent;
        try {
          parsed = JSON.parse(raw) as VeaselServerEvent;
        } catch {
          return;
        }
        const threadId = parsed.session_id;
        if (typeof threadId === 'string' && threadId.length > 0) {
          if (
            // A delta also proves a turn is running: if turn_started was missed
            // (stream reconnect), the watcher must still start or a backend
            // death mid-turn would never be noticed.
            (parsed.type === 'session.turn_started' ||
              parsed.type === 'session.turn_queued' ||
              parsed.type === 'assistant.delta') &&
            !pollers.has(threadId)
          ) {
            const tick = watchApprovals(threadId, parsed.data?.operation_id);
            finals.set(threadId, tick);
            void tick();
          } else if (parsed.type === 'session.turn_completed' && pollers.has(threadId)) {
            const timer = pollers.get(threadId);
            const tick = finals.get(threadId);
            if (timer) clearInterval(timer);
            pollers.delete(threadId);
            finals.delete(threadId);
            void tick?.();
          }
        }
        const update = veaselEventToLiveUpdate(parsed);
        if (update) listener(update);
      });
      return () => {
        for (const timer of pollers.values()) clearInterval(timer);
        pollers.clear();
        finals.clear();
        unsubscribe();
      };
    },
  };
}

function providerAuthDetail(status: VeaselCliProviderStatus): string {
  if (status.auth_state === 'verified') {
    if (status.auth_method === 'claude.ai') {
      const plan = status.account_mode ? ` · ${status.account_mode.toUpperCase()} plan` : '';
      return `Signed in with Claude.ai${plan}. Quota is not reported here.`;
    }
    if (status.auth_method === 'console') return 'Signed in with Claude Console. Quota is not reported here.';
    if (status.auth_method === 'chatgpt')
      return 'Signed in with ChatGPT. Plan and quota are not reported by Codex CLI.';
    if (status.auth_method === 'meta-oauth') {
      const plan =
        status.account_mode === 'subscription'
          ? ' · Subscription'
          : status.account_mode
            ? ` · ${status.account_mode.toUpperCase()}`
            : '';
      return `Signed in with Meta account${plan}.`;
    }
    if (status.auth_method === 'api-key')
      return 'Authenticated with an API key. Billing mode and quota are not reported.';
    return 'Sign-in verified by the provider CLI. Plan and quota are unknown.';
  }
  if (status.auth_state === 'signed-out') return 'The provider CLI reports that you are signed out.';
  if (status.auth_error === 'status-command-timeout')
    return 'The local sign-in check timed out; sign-in state is unknown.';
  if (status.auth_error) return 'The local sign-in check failed; sign-in state is unknown.';
  if (status.auth_state === 'probe-present')
    return 'Credentials were detected, but this CLI does not expose a verified sign-in check.';
  if (status.auth_state === 'probe-missing')
    return 'No credential file was detected; environment or native-store sign-in may still be available.';
  return 'Sign-in state is unknown until the provider CLI can verify it.';
}
