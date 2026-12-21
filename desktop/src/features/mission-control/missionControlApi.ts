import { resolveVeaselBackendUrl } from '../../data/veasel-focus';
import type { CliProviderStatus } from '../../data/workspace-capabilities';
import type {
  CIRemediationListResponse,
  CIRemediationRun,
  RefineryQueueEntry,
  RefineryQueueResponse,
  TeamworkRunSnapshot,
} from '../../data/teamwork';
import type { AttentionItem, AttentionKind } from '../../lib/api/contracts';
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
