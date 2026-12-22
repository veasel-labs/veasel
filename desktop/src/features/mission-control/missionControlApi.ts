import { resolveVeaselBackendUrl } from '../../data/veasel-focus';
import type { CliProviderStatus } from '../../data/workspace-capabilities';
import type {
  CIRemediationListResponse,
  CIRemediationRun,
  RefineryQueueEntry,
  RefineryQueueResponse,
  TeamworkRunSnapshot,
} from '../../data/teamwork';
import type {
  AttentionItem,
  AttentionKind,
  BotGatewayDeleteResponse,
  BotGatewayInput,
  BotGatewayListResponse,
  BotGatewayResponse,
  EvalExportInput,
  EvalGradeInput,
  EvalGradeReport,
  EvalInspectInput,
  EvalOtlpExportResponse,
  EvalScoreInput,
  EvalScoreReport,
  EvalTraceSummary,
  GoalAdmission,
  GoalAdmittedSummary,
  GoalNonGitAcceptanceRequest,
  GoalPreflightReport,
  GoalTaskAcceptanceRequest,
  GoalTaskDispatchResponse,
  GoalTaskReceiptProjection,
  GoalTaskStartRequest,
  GoalTasksProjection,
  WorkTask,
  WorkTaskClaimInput,
  WorkTaskCreateInput,
  WorkTaskGraph,
  WorkspaceWorktreesAdminResponse,
} from '../../lib/api/contracts';
import type { FocusGitWorktree, FocusThread } from '../../types/focus';

export type ApprovalKind = AttentionKind | 'command' | string;

export interface PendingApprovalItem {
  id: string;
  attentionId?: string;
  sessionId: string;
  sessionTitle: string;
  projectId?: string;
  kind: ApprovalKind;
  title: string;
  detail: string;
  revisionHash?: string;
  invalidatedReason?: string;
  sourceRoute?: string;
  createdAt?: string;
}

export interface GoalSummary {
  id: string;
  title: string;
  status: string;
  created_at?: string;
  delivery_mode?: string;
  deadline?: string;
  taskCount: number;
  completedTaskCount: number;
}

export interface DirectProviderModelStatus {
  provider: string;
  model: string;
  configured: boolean;
  isDefault: boolean;
}

export interface WorktreeEntry extends FocusGitWorktree {
  sessionId: string;
  sessionTitle: string;
}

export interface TeamworkEntry {
  sessionId: string;
  sessionTitle: string;
  snapshot: TeamworkRunSnapshot;
  mergeQueue: RefineryQueueEntry[];
  ciRemediations: CIRemediationRun[];
}

export interface BackendHealthSummary {
  online: boolean;
  version: string;
  status: string;
}

export interface MissionUsageSummary {
  reported: boolean;
  inputTokens: number;
  outputTokens: number;
  costUsd: number;
}

export interface MissionControlSnapshot {
  fetchedAt: string;
  health: BackendHealthSummary;
  approvals: PendingApprovalItem[];
  goals: GoalSummary[];
  teamwork: TeamworkEntry[];
  worktrees: WorktreeEntry[];
  cliProviders: CliProviderStatus[];
  directProviders: DirectProviderModelStatus[];
  usage: MissionUsageSummary;
}

async function veaselJson<T>(path: string, init: RequestInit = {}, fetcher: typeof fetch = fetch): Promise<T> {
  const base = await resolveVeaselBackendUrl();
  if (!base) throw new Error('Veasel backend is not connected.');
  const headers = new Headers(init.headers);
  if (!headers.has('Accept')) headers.set('Accept', 'application/json');
  if (init.body !== undefined && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  const response = await fetcher(`${base.replace(/\/$/, '')}${path}`, { ...init, headers });
  const text = await response.text();
  let parsed: unknown = null;
  if (text.trim().length > 0) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!response.ok) {
    const errObj = parsed && typeof parsed === 'object' ? (parsed as { error?: unknown }) : null;
    throw new Error(typeof errObj?.error === 'string' ? errObj.error : `HTTP ${response.status}`);
  }
  return parsed as T;
}

function asArray<T>(value: unknown, key?: string): T[] {
  if (Array.isArray(value)) return value as T[];
  if (value && typeof value === 'object' && key) {
    const nested = (value as Record<string, unknown>)[key];
    if (Array.isArray(nested)) return nested as T[];
  }
  return [];
}

function parseUsage(raw: unknown): MissionUsageSummary {
  if (!raw || typeof raw !== 'object') {
    return { reported: false, inputTokens: 0, outputTokens: 0, costUsd: 0 };
  }
  const obj = raw as Record<string, unknown>;
  const inputTokens = Number(obj.input_tokens ?? obj.prompt_tokens ?? 0) || 0;
  const outputTokens = Number(obj.output_tokens ?? obj.completion_tokens ?? 0) || 0;
  const costUsd = Number(obj.cost_usd ?? obj.total_cost_usd ?? 0) || 0;
  const reported = Boolean(obj.reported) || inputTokens > 0 || outputTokens > 0 || costUsd > 0;
  return { reported, inputTokens, outputTokens, costUsd };
}

function parseDirectProviders(raw: unknown): DirectProviderModelStatus[] {
  if (!raw || typeof raw !== 'object') return [];
  const obj = raw as Record<string, unknown>;
  const defaultProvider = typeof obj.default_provider === 'string' ? obj.default_provider : '';
  const providers = asArray<Record<string, unknown>>(obj.providers ?? raw, 'providers');
  return providers
    .filter((entry): entry is Record<string, unknown> =>
      Boolean(
        entry && typeof entry === 'object' && (typeof entry.id === 'string' || typeof entry.provider === 'string'),
      ),
    )
    .map((entry) => {
      const provider = String(entry.id ?? entry.provider ?? '');
      const model = String(entry.default_model ?? entry.model ?? '');
      const configured = Boolean(entry.configured ?? entry.has_key ?? entry.available ?? false);
      return {
        provider,
        model,
        configured,
        isDefault: provider !== '' && provider === defaultProvider,
      };
    });
}

export async function fetchMissionControlSnapshot(
  threads: readonly FocusThread[],
  fetcher: typeof fetch = fetch,
): Promise<MissionControlSnapshot> {
  const [healthRaw, goalsRaw, cliProvidersRaw, modelsRaw, usageRaw, attentionRaw] = await Promise.all([
    veaselJson<Record<string, unknown>>('/v1/health', {}, fetcher).catch(() => null),
    veaselJson<unknown>('/v1/goals', {}, fetcher).catch(() => []),
    veaselJson<unknown>('/v1/providers/cli', {}, fetcher).catch(() => []),
    veaselJson<unknown>('/v1/config/models', {}, fetcher).catch(() => null),
    veaselJson<unknown>('/v1/usage', {}, fetcher).catch(() => null),
    veaselJson<{ items?: AttentionItem[] }>('/v1/attention?status=pending', {}, fetcher).catch(() => null),
  ]);

  const health: BackendHealthSummary = healthRaw
    ? {
        online: true,
        version: typeof healthRaw.version === 'string' ? healthRaw.version : '',
        status: typeof healthRaw.status === 'string' ? healthRaw.status : 'ok',
      }
    : { online: false, version: '', status: 'offline' };

  const rawGoals = asArray<Record<string, unknown>>(goalsRaw, 'goals').filter((g): g is Record<string, unknown> =>
    Boolean(g && typeof g === 'object'),
  );
  const goals: GoalSummary[] = await Promise.all(
    rawGoals.slice(0, 12).map(async (g) => {
      const id = String(g.id ?? '');
      let taskCount = 0;
      let completedTaskCount = 0;
      if (id) {
        const tasksProj = await veaselJson<{ tasks?: Array<{ status?: string }> }>(
          `/v1/goals/${encodeURIComponent(id)}/tasks`,
          {},
          fetcher,
        ).catch(() => null);
        const tasks = Array.isArray(tasksProj?.tasks)
          ? tasksProj.tasks.filter((t): t is { status?: string } => Boolean(t && typeof t === 'object'))
          : [];
        taskCount = tasks.length;
        completedTaskCount = tasks.filter(
          (t) => t.status === 'completed' || t.status === 'accepted' || t.status === 'passed',
        ).length;
      }
      return {
        id,
        title: String(g.title ?? id),
        status: String(g.status ?? 'unknown'),
        created_at: typeof g.created_at === 'string' ? g.created_at : undefined,
        delivery_mode: typeof g.delivery_mode === 'string' ? g.delivery_mode : undefined,
        deadline: typeof g.deadline === 'string' ? g.deadline : undefined,
        taskCount,
        completedTaskCount,
      };
    }),
  );

  // Inspect up to 12 most recent sessions for live approvals, teamwork runs, and worktrees.
  const sampledThreads = threads.slice(0, 12);
  const seenWorktreeDirs = new Set<string>();
  const approvals: PendingApprovalItem[] = [];
  const teamwork: TeamworkEntry[] = [];
  const worktrees: WorktreeEntry[] = [];

  const threadTitleById = new Map(threads.map((t) => [t.id, t.title || t.cwd || t.id]));
  const attentionItems = Array.isArray(attentionRaw?.items) ? attentionRaw.items : [];
  for (const item of attentionItems) {
    if (!item || typeof item !== 'object') continue;
    approvals.push({
      id: item.item_id || item.id,
      attentionId: item.id,
      sessionId: item.scope_id,
      sessionTitle: threadTitleById.get(item.scope_id) ?? item.project_id ?? item.scope_id,
      projectId: item.project_id,
      kind: item.kind,
      title: item.title,
      detail: item.summary,
      revisionHash: item.revision_hash,
      invalidatedReason: item.invalidated_reason,
      sourceRoute: item.source_route,
      createdAt: item.created_at,
    });
  }

  await Promise.all(
    sampledThreads.map(async (thread) => {
      const encodedId = encodeURIComponent(thread.id);
      const sessionTitle = thread.title || thread.cwd || thread.id;
      const shouldQueryWorktrees = Boolean(thread.cwd && !seenWorktreeDirs.has(thread.cwd));
      if (thread.cwd) seenWorktreeDirs.add(thread.cwd);

      const [teamworkRaw, worktreesRaw, cliApprovalsRaw] = await Promise.all([
        veaselJson<unknown>(`/v1/sessions/${encodedId}/teamwork`, {}, fetcher).catch(() => []),
        shouldQueryWorktrees
          ? veaselJson<{ worktrees?: FocusGitWorktree[] }>(
              `/v1/sessions/${encodedId}/workspace/git/worktrees`,
              {},
              fetcher,
            ).catch(() => null)
          : Promise.resolve(null),
        thread.status === 'awaiting-approval'
          ? veaselJson<
              Array<{ id: string; tool_name?: string; input_json?: string; status?: string; created_at?: string }>
            >(`/v1/sessions/${encodedId}/cli-approvals`, {}, fetcher).catch(() => [])
          : Promise.resolve([]),
      ]);

      for (const cliApp of asArray<{
        id: string;
        tool_name?: string;
        input_json?: string;
        status?: string;
        created_at?: string;
      }>(cliApprovalsRaw)) {
        if (!cliApp || typeof cliApp !== 'object') continue;
        if (cliApp.status !== 'pending') continue;
        if (approvals.some((a) => a.id === cliApp.id && a.sessionId === thread.id)) continue;
        approvals.push({
          id: cliApp.id,
          sessionId: thread.id,
          sessionTitle,
          kind: 'cli',
          title: cliApp.tool_name ? `${cliApp.tool_name} approval` : 'CLI tool approval',
          detail: cliApp.input_json || '',
          createdAt: cliApp.created_at,
        });
      }

      for (const snap of asArray<TeamworkRunSnapshot>(teamworkRaw, 'runs')) {
        if (snap && snap.run && snap.run.id) {
          let mergeQueue = Array.isArray(snap.merge_queue) ? snap.merge_queue : [];
          let ciRemediations = Array.isArray(snap.ci_remediations) ? snap.ci_remediations : [];
          if (mergeQueue.length === 0) {
            const qRes = await veaselJson<RefineryQueueResponse>(
              `/v1/sessions/${encodedId}/teamwork/${encodeURIComponent(snap.run.id)}/refinery/queue`,
              {},
              fetcher,
            ).catch(() => null);
            if (qRes && Array.isArray(qRes.entries)) mergeQueue = qRes.entries;
          }
          if (ciRemediations.length === 0) {
            const ciRes = await veaselJson<CIRemediationListResponse>(
              `/v1/sessions/${encodedId}/teamwork/${encodeURIComponent(snap.run.id)}/remediate-ci`,
              {},
              fetcher,
            ).catch(() => null);
            if (ciRes && Array.isArray(ciRes.runs)) ciRemediations = ciRes.runs;
          }
          teamwork.push({ sessionId: thread.id, sessionTitle, snapshot: snap, mergeQueue, ciRemediations });
        }
      }

      if (worktreesRaw && Array.isArray(worktreesRaw.worktrees)) {
        for (const wt of worktreesRaw.worktrees) {
          if (!wt || typeof wt !== 'object') continue;
          worktrees.push({
            ...wt,
            sessionId: thread.id,
            sessionTitle,
          });
        }
      }
    }),
  );

  // Deduplicate worktrees by canonical path.
  const uniqueWorktrees = Array.from(new Map(worktrees.map((wt) => [wt.path, wt])).values());
  const cliProviders = asArray<CliProviderStatus>(cliProvidersRaw, 'providers').filter(
    (entry): entry is CliProviderStatus => Boolean(entry && typeof entry === 'object' && typeof entry.id === 'string'),
  );

  return {
    fetchedAt: new Date().toISOString(),
    health,
    approvals,
    goals,
    teamwork,
    worktrees: uniqueWorktrees,
    cliProviders,
    directProviders: parseDirectProviders(modelsRaw),
    usage: parseUsage(usageRaw),
  };
}

export async function decideMissionApproval(
  approval: PendingApprovalItem,
  decision: 'approve' | 'reject',
  fetcher: typeof fetch = fetch,
  workspace = '',
): Promise<void> {
  if (approval.attentionId) {
    await veaselJson(
      `/v1/attention/${encodeURIComponent(approval.attentionId)}/decide`,
      {
        method: 'POST',
        body: JSON.stringify({
          decision,
          ...(approval.revisionHash ? { expected_revision_hash: approval.revisionHash } : {}),
          ...(workspace ? { workspace } : {}),
        }),
      },
      fetcher,
    );
    return;
  }

  const sessionId = encodeURIComponent(approval.sessionId);
  const itemId = encodeURIComponent(approval.id);
  const action = decision === 'approve' ? 'approve' : 'reject';

  switch (approval.kind) {
    case 'cli':
      await veaselJson(
        `/v1/sessions/${sessionId}/cli-approvals/${itemId}/${action}`,
        {
          method: 'POST',
          body: '{}',
        },
        fetcher,
      );
      return;
    case 'edit':
      if (decision === 'approve') {
        // Veasel requires diff review before edit approval.
        await veaselJson(`/v1/sessions/${sessionId}/workspace/edits/${itemId}`, {}, fetcher);
      }
      await veaselJson(
        `/v1/sessions/${sessionId}/workspace/edits/${itemId}/${action}`,
        {
          method: 'POST',
          body: '{}',
        },
        fetcher,
      );
      return;
    case 'command':
      await veaselJson(
        `/v1/sessions/${sessionId}/workspace/commands/${itemId}/${action}`,
        {
          method: 'POST',
          body: '{}',
        },
        fetcher,
      );
      return;
    case 'mcp':
      await veaselJson(
        `/v1/sessions/${sessionId}/mcp-tool-calls/${itemId}/${action}`,
        {
          method: 'POST',
          body: '{}',
        },
        fetcher,
      );
      return;
  }
}

// --- M3 Mission Control Parity Helpers (Goals, Task Ledger, Bot Gateways, Worktrees Admin, ATIF Evals) ---

export function listGoals(fetcher: typeof fetch = fetch): Promise<GoalAdmittedSummary[]> {
  return veaselJson<GoalAdmittedSummary[]>('/v1/goals', {}, fetcher);
}

export function admitGoal(goal: GoalAdmission, fetcher: typeof fetch = fetch): Promise<GoalAdmission> {
  return veaselJson<GoalAdmission>('/v1/goals', { method: 'POST', body: JSON.stringify(goal) }, fetcher);
}

export function getGoalPreflight(id: string, fetcher: typeof fetch = fetch): Promise<GoalPreflightReport> {
  return veaselJson<GoalPreflightReport>(`/v1/goals/${encodeURIComponent(id)}/preflight`, {}, fetcher);
}

export function getGoalTasks(id: string, fetcher: typeof fetch = fetch): Promise<GoalTasksProjection> {
  return veaselJson<GoalTasksProjection>(`/v1/goals/${encodeURIComponent(id)}/tasks`, {}, fetcher);
}

export function startGoalTask(
  goalId: string,
  taskId: string,
  input: GoalTaskStartRequest,
  fetcher: typeof fetch = fetch,
): Promise<GoalTaskDispatchResponse> {
  return veaselJson<GoalTaskDispatchResponse>(
    `/v1/goals/${encodeURIComponent(goalId)}/tasks/${encodeURIComponent(taskId)}/start`,
    { method: 'POST', body: JSON.stringify(input) },
    fetcher,
  );
}

export function acceptGoalTask(
  goalId: string,
  taskId: string,
  input: GoalTaskAcceptanceRequest,
  fetcher: typeof fetch = fetch,
): Promise<Record<string, unknown>> {
  return veaselJson<Record<string, unknown>>(
    `/v1/goals/${encodeURIComponent(goalId)}/tasks/${encodeURIComponent(taskId)}/accept`,
    { method: 'POST', body: JSON.stringify(input) },
    fetcher,
  );
}

export function acceptGoalTaskArtifact(
  goalId: string,
  taskId: string,
  input: GoalNonGitAcceptanceRequest,
  fetcher: typeof fetch = fetch,
): Promise<Record<string, unknown>> {
  return veaselJson<Record<string, unknown>>(
    `/v1/goals/${encodeURIComponent(goalId)}/tasks/${encodeURIComponent(taskId)}/accept-artifact`,
    { method: 'POST', body: JSON.stringify(input) },
    fetcher,
  );
}

export function getGoalTaskReceipts(
  goalId: string,
  taskId: string,
  attempt: number,
  fetcher: typeof fetch = fetch,
): Promise<GoalTaskReceiptProjection> {
  return veaselJson<GoalTaskReceiptProjection>(
    `/v1/goals/${encodeURIComponent(goalId)}/tasks/${encodeURIComponent(taskId)}/attempts/${attempt}/receipts`,
    {},
    fetcher,
  );
}

export function listWorkTasks(
  params: { status?: string; goal_id?: string; team_id?: string } = {},
  fetcher: typeof fetch = fetch,
): Promise<WorkTask[]> {
  const query = new URLSearchParams();
  if (params.status) query.set('status', params.status);
  if (params.goal_id) query.set('goal_id', params.goal_id);
  if (params.team_id) query.set('team_id', params.team_id);
  const qs = query.toString();
  return veaselJson<WorkTask[]>(`/v1/tasks${qs ? `?${qs}` : ''}`, {}, fetcher);
}

export function listReadyWorkTasks(
  params: { goal_id?: string; team_id?: string } = {},
  fetcher: typeof fetch = fetch,
): Promise<WorkTask[]> {
  const query = new URLSearchParams();
  if (params.goal_id) query.set('goal_id', params.goal_id);
  if (params.team_id) query.set('team_id', params.team_id);
  const qs = query.toString();
  return veaselJson<WorkTask[]>(`/v1/tasks/ready${qs ? `?${qs}` : ''}`, {}, fetcher);
}

export function getWorkTaskGraph(
  params: { goal_id?: string; team_id?: string } = {},
  fetcher: typeof fetch = fetch,
): Promise<WorkTaskGraph> {
  const query = new URLSearchParams();
  if (params.goal_id) query.set('goal_id', params.goal_id);
  if (params.team_id) query.set('team_id', params.team_id);
  const qs = query.toString();
  return veaselJson<WorkTaskGraph>(`/v1/tasks/graph${qs ? `?${qs}` : ''}`, {}, fetcher);
}

export function createWorkTask(input: WorkTaskCreateInput, fetcher: typeof fetch = fetch): Promise<WorkTask> {
  return veaselJson<WorkTask>('/v1/tasks', { method: 'POST', body: JSON.stringify(input) }, fetcher);
}

export function addWorkTaskEdge(
  taskId: string,
  dependsOnTaskId: string,
  fetcher: typeof fetch = fetch,
): Promise<WorkTask> {
  return veaselJson<WorkTask>(
    `/v1/tasks/${encodeURIComponent(taskId)}/edges`,
    { method: 'POST', body: JSON.stringify({ depends_on_task_id: dependsOnTaskId }) },
    fetcher,
  );
}

export function claimWorkTask(
  taskId: string,
  input: WorkTaskClaimInput,
  fetcher: typeof fetch = fetch,
): Promise<WorkTask> {
  return veaselJson<WorkTask>(
    `/v1/tasks/${encodeURIComponent(taskId)}/claim`,
    { method: 'POST', body: JSON.stringify(input) },
    fetcher,
  );
}

export function heartbeatWorkTask(
  taskId: string,
  input: { worker_id?: string; lease_seconds?: number } = {},
  fetcher: typeof fetch = fetch,
): Promise<WorkTask> {
  return veaselJson<WorkTask>(
    `/v1/tasks/${encodeURIComponent(taskId)}/heartbeat`,
    { method: 'POST', body: JSON.stringify(input) },
    fetcher,
  );
}

export function blockWorkTask(taskId: string, reason?: string, fetcher: typeof fetch = fetch): Promise<WorkTask> {
  return veaselJson<WorkTask>(
    `/v1/tasks/${encodeURIComponent(taskId)}/block`,
    { method: 'POST', body: JSON.stringify(reason ? { reason } : {}) },
    fetcher,
  );
}

export function completeWorkTask(taskId: string, workerId?: string, fetcher: typeof fetch = fetch): Promise<WorkTask> {
  return veaselJson<WorkTask>(
    `/v1/tasks/${encodeURIComponent(taskId)}/done`,
    { method: 'POST', body: JSON.stringify(workerId ? { worker_id: workerId } : {}) },
    fetcher,
  );
}

export function listBotGateways(fetcher: typeof fetch = fetch): Promise<BotGatewayListResponse> {
  return veaselJson<BotGatewayListResponse>('/api/v1/bots/gateways', {}, fetcher);
}

export function createBotGateway(input: BotGatewayInput, fetcher: typeof fetch = fetch): Promise<BotGatewayResponse> {
  return veaselJson<BotGatewayResponse>(
    '/api/v1/bots/gateways',
    { method: 'POST', body: JSON.stringify(input) },
    fetcher,
  );
}

export function getBotGateway(id: string, fetcher: typeof fetch = fetch): Promise<BotGatewayResponse> {
  return veaselJson<BotGatewayResponse>(`/api/v1/bots/gateways/${encodeURIComponent(id)}`, {}, fetcher);
}

export function deleteBotGateway(id: string, fetcher: typeof fetch = fetch): Promise<BotGatewayDeleteResponse> {
  return veaselJson<BotGatewayDeleteResponse>(
    `/api/v1/bots/gateways/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
    fetcher,
  );
}

export function listAdminWorktrees(
  params: { directory?: string; project_id?: string } = {},
  fetcher: typeof fetch = fetch,
): Promise<WorkspaceWorktreesAdminResponse> {
  const query = new URLSearchParams();
  if (params.directory) query.set('directory', params.directory);
  if (params.project_id) query.set('project_id', params.project_id);
  const qs = query.toString();
  return veaselJson<WorkspaceWorktreesAdminResponse>(`/v1/worktrees/admin${qs ? `?${qs}` : ''}`, {}, fetcher);
}

export function inspectEval(input: EvalInspectInput, fetcher: typeof fetch = fetch): Promise<EvalTraceSummary> {
  return veaselJson<EvalTraceSummary>('/v1/evals/inspect', { method: 'POST', body: JSON.stringify(input) }, fetcher);
}

export function gradeEval(input: EvalGradeInput, fetcher: typeof fetch = fetch): Promise<EvalGradeReport> {
  return veaselJson<EvalGradeReport>('/v1/evals/grade', { method: 'POST', body: JSON.stringify(input) }, fetcher);
}

export function scoreEval(input: EvalScoreInput, fetcher: typeof fetch = fetch): Promise<EvalScoreReport> {
  return veaselJson<EvalScoreReport>('/v1/evals/score', { method: 'POST', body: JSON.stringify(input) }, fetcher);
}

export function exportEval(input: EvalExportInput, fetcher: typeof fetch = fetch): Promise<EvalOtlpExportResponse> {
  return veaselJson<EvalOtlpExportResponse>(
    '/v1/evals/export',
    { method: 'POST', body: JSON.stringify(input) },
    fetcher,
  );
}
