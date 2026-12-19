import { QueryClientContext, type QueryClient } from '@tanstack/react-query';
import { useContext, useEffect, useState } from 'react';
import type { FocusOperation, FocusThread } from '../../types/focus';
import type { TeamworkRunSnapshot, TeamworkStatus } from '../../data/teamwork';

export type FleetAttentionState = 'needs_you' | 'working' | 'in_review' | 'stalled' | 'idle';

export type FleetAttentionFilter = 'all' | FleetAttentionState;

export type AttentionTone = 'err' | 'warn' | 'info' | 'idle';

export interface FleetAttentionSummary {
  state: FleetAttentionState;
  label: string;
  reason: string;
  priority: number;
  tone: AttentionTone;
}

export interface FleetAttentionCounts {
  all: number;
  needs_you: number;
  working: number;
  in_review: number;
  stalled: number;
  idle: number;
}

export interface SessionAttentionInput {
  threadStatus?: FocusThread['status'] | string | null;
  operationStatus?: FocusOperation['status'] | string | null;
  teamworkStatus?: TeamworkStatus | string | null;
  changedFileCount?: number;
  pendingEditCount?: number;
}

export const ATTENTION_LABEL: Record<FleetAttentionState, string> = {
  needs_you: 'Needs you',
  working: 'Working',
  in_review: 'In review',
  stalled: 'Stalled',
  idle: 'Idle',
};

export const ATTENTION_PRIORITY: Record<FleetAttentionState, number> = {
  needs_you: 0,
  working: 1,
  in_review: 2,
  stalled: 3,
  idle: 4,
};

export const ATTENTION_FILTERS: ReadonlyArray<{ id: FleetAttentionFilter; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'needs_you', label: 'Needs you' },
  { id: 'working', label: 'Working' },
  { id: 'in_review', label: 'In review' },
  { id: 'stalled', label: 'Stalled' },
];

export function classifySessionAttention({
  threadStatus,
  operationStatus,
  teamworkStatus,
  changedFileCount = 0,
  pendingEditCount = 0,
}: SessionAttentionInput): FleetAttentionSummary {
  if (threadStatus === 'awaiting-approval') {
    return {
      state: 'needs_you',
      label: ATTENTION_LABEL.needs_you,
      reason: 'Approval required',
      priority: ATTENTION_PRIORITY.needs_you,
      tone: 'warn',
    };
  }
  if (threadStatus === 'awaiting-input') {
    return {
      state: 'needs_you',
      label: ATTENTION_LABEL.needs_you,
      reason: 'Waiting for your reply',
      priority: ATTENTION_PRIORITY.needs_you,
      tone: 'warn',
    };
  }
  if (teamworkStatus === 'interviewing') {
    return {
      state: 'needs_you',
      label: ATTENTION_LABEL.needs_you,
      reason: 'Teamwork interview waiting',
      priority: ATTENTION_PRIORITY.needs_you,
      tone: 'warn',
    };
  }
  if (
    threadStatus === 'error' ||
    operationStatus === 'failed' ||
    operationStatus === 'uncertain' ||
    teamworkStatus === 'failed'
  ) {
    return {
      state: 'needs_you',
      label: ATTENTION_LABEL.needs_you,
      reason: teamworkStatus === 'failed' ? 'Teamwork run failed' : 'Turn failed or blocked',
      priority: ATTENTION_PRIORITY.needs_you,
      tone: 'err',
    };
  }

  if (
    threadStatus === 'running' ||
    operationStatus === 'running' ||
    operationStatus === 'queued' ||
    operationStatus === 'cancelling' ||
    teamworkStatus === 'planning' ||
    teamworkStatus === 'running' ||
    teamworkStatus === 'verifying'
  ) {
    const reason =
      teamworkStatus === 'planning' || teamworkStatus === 'running' || teamworkStatus === 'verifying'
        ? `Teamwork ${teamworkStatus}`
        : operationStatus === 'queued'
          ? 'Queued'
          : operationStatus === 'cancelling'
            ? 'Stopping'
            : 'Working';
    return {
      state: 'working',
      label: ATTENTION_LABEL.working,
      reason,
      priority: ATTENTION_PRIORITY.working,
      tone: 'info',
    };
  }

  if (pendingEditCount > 0 || changedFileCount > 0) {
    const total = pendingEditCount > 0 ? pendingEditCount : changedFileCount;
    const noun = pendingEditCount > 0 ? 'proposed edit' : 'changed file';
    return {
      state: 'in_review',
      label: ATTENTION_LABEL.in_review,
      reason: `${total} ${noun}${total === 1 ? '' : 's'}`,
      priority: ATTENTION_PRIORITY.in_review,
      tone: 'warn',
    };
  }

  if (threadStatus === 'interrupted' || operationStatus === 'cancelled' || teamworkStatus === 'cancelled') {
    return {
      state: 'stalled',
      label: ATTENTION_LABEL.stalled,
      reason: 'Stopped early',
      priority: ATTENTION_PRIORITY.stalled,
      tone: 'idle',
    };
  }

  return {
    state: 'idle',
    label: ATTENTION_LABEL.idle,
    reason: 'Ready',
    priority: ATTENTION_PRIORITY.idle,
    tone: 'idle',
  };
}

export function classifyJobAttention(status: string): FleetAttentionSummary {
  const normalized = status.toLowerCase();
  if (normalized === 'failed' || normalized === 'error' || normalized === 'broken') {
    return {
      state: 'needs_you',
      label: ATTENTION_LABEL.needs_you,
      reason: 'Job failed',
      priority: ATTENTION_PRIORITY.needs_you,
      tone: 'err',
    };
  }
  if (normalized === 'running' || normalized === 'queued' || normalized === 'pending') {
    return {
      state: 'working',
      label: ATTENTION_LABEL.working,
      reason: normalized === 'queued' ? 'Queued' : 'Running',
      priority: ATTENTION_PRIORITY.working,
      tone: 'info',
    };
  }
  if (normalized === 'cancelled' || normalized === 'interrupted') {
    return {
      state: 'stalled',
      label: ATTENTION_LABEL.stalled,
      reason: 'Cancelled',
      priority: ATTENTION_PRIORITY.stalled,
      tone: 'idle',
    };
  }
  return {
    state: 'idle',
    label: ATTENTION_LABEL.idle,
    reason: normalized || 'Done',
    priority: ATTENTION_PRIORITY.idle,
    tone: 'idle',
  };
}

export function summarizeFleetAttention(items: readonly FleetAttentionSummary[]): FleetAttentionCounts {
  const counts: FleetAttentionCounts = {
    all: items.length,
    needs_you: 0,
    working: 0,
    in_review: 0,
    stalled: 0,
    idle: 0,
  };
  for (const item of items) {
    counts[item.state] += 1;
  }
  return counts;
}

export function matchesAttentionFilter(summary: FleetAttentionSummary, filter: FleetAttentionFilter): boolean {
  return filter === 'all' || summary.state === filter;
}

export type FocusRailFilter = FleetAttentionFilter | 'settled';

const SETTLED_THREADS_KEY = 'veasel.focus.settledThreads';
const SNOOZED_THREADS_KEY = 'veasel.focus.snoozedThreads';

export function readSettledThreadIds(): string[] {
  try {
    if (typeof window === 'undefined') return [];
    const raw = window.localStorage.getItem(SETTLED_THREADS_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string' && id.length > 0) : [];
  } catch {
    return [];
  }
}

export function writeSettledThreadIds(ids: readonly string[]): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(SETTLED_THREADS_KEY, JSON.stringify([...new Set(ids)]));
  } catch {
    // localStorage unavailable
  }
}

export function readSnoozedThreads(): Record<string, number> {
  try {
    if (typeof window === 'undefined') return {};
    const raw = window.localStorage.getItem(SNOOZED_THREADS_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const now = Date.now();
    const out: Record<string, number> = {};
    for (const [id, until] of Object.entries(parsed)) {
      if (typeof until === 'number' && until > now) {
        out[id] = until;
      }
    }
    return out;
  } catch {
    return {};
  }
}

export function writeSnoozedThreads(map: Readonly<Record<string, number>>): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(SNOOZED_THREADS_KEY, JSON.stringify(map));
  } catch {
    // localStorage unavailable
  }
}

export interface RepoThreadGroupInfo {
  groupKey: string;
  repoLabel: string;
  worktreeLabel: string | null;
}

export function resolveRepoGroup(thread: Pick<FocusThread, 'cwd' | 'projectName' | 'workspace'>): RepoThreadGroupInfo {
  const normalized = (thread.cwd || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const wtMarker = '/.worktrees/';
  const gitWtMarker = '/.git/worktrees/';
  let parentPath = normalized;
  let worktreeLabel: string | null = null;

  const wtIdx = normalized.indexOf(wtMarker);
  const gitWtIdx = normalized.indexOf(gitWtMarker);
  if (wtIdx > 0) {
    parentPath = normalized.slice(0, wtIdx);
    worktreeLabel = normalized.slice(wtIdx + wtMarker.length).split('/')[0] || 'worktree';
  } else if (gitWtIdx > 0) {
    parentPath = normalized.slice(0, gitWtIdx);
    worktreeLabel = normalized.slice(gitWtIdx + gitWtMarker.length).split('/')[0] || 'worktree';
  }

  const baseName = parentPath.split('/').filter(Boolean).pop();
  const repoLabel = worktreeLabel
    ? baseName || thread.projectName || 'Other folders'
    : thread.projectName || baseName || 'Other folders';
  const groupKey = worktreeLabel ? parentPath || repoLabel : repoLabel;
  return { groupKey, repoLabel, worktreeLabel };
}

export function attentionToWorldActivity(state: FleetAttentionState): 'blocked' | 'working' | 'calm' {
  if (state === 'needs_you') return 'blocked';
  if (state === 'working') return 'working';
  return 'calm';
}

const LAST_FOCUS_THREAD_KEY = 'veasel.lastFocusThreadId';

export function saveLastFocusThreadId(threadId: string | null): void {
  try {
    if (typeof window === 'undefined') return;
    if (threadId) {
      window.sessionStorage.setItem(LAST_FOCUS_THREAD_KEY, threadId);
    } else {
      window.sessionStorage.removeItem(LAST_FOCUS_THREAD_KEY);
    }
  } catch {
    // sessionStorage unavailable
  }
}

export function readLastFocusThreadId(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const raw = window.sessionStorage.getItem(LAST_FOCUS_THREAD_KEY);
    return raw && raw.trim() ? raw : null;
  } catch {
    return null;
  }
}

export interface CachedSessionSignals {
  changedFileCount: number;
  pendingEditCount: number;
  teamworkStatus: TeamworkStatus | null;
}

export function getCachedSessionSignals(queryClient: QueryClient | undefined, threadId: string): CachedSessionSignals {
  if (!queryClient) {
    return { changedFileCount: 0, pendingEditCount: 0, teamworkStatus: null };
  }
  const gitChanges = queryClient.getQueryData<{ changes?: ReadonlyArray<unknown> }>([
    'focus',
    'git',
    threadId,
    'changes',
  ]);
  const workspaceEdits = queryClient.getQueryData<ReadonlyArray<{ status?: string }>>(['workspace-edits', threadId]);
  const teamwork = queryClient.getQueryData<TeamworkRunSnapshot | null>(['teamwork', threadId]);
  const changedFileCount = Array.isArray(gitChanges?.changes) ? gitChanges.changes.length : 0;
  const pendingEditCount = Array.isArray(workspaceEdits)
    ? workspaceEdits.filter((edit) => edit.status === 'pending').length
    : 0;
  const teamworkStatus = (teamwork?.run.status as TeamworkStatus | undefined) ?? null;
  return { changedFileCount, pendingEditCount, teamworkStatus };
}

/** Re-renders consumers only when git changes, workspace edits, or teamwork caches update. */
export function useAttentionCacheTick(): { queryClient: QueryClient | undefined; tick: number } {
  const queryClient = useContext(QueryClientContext);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!queryClient) return;
    return queryClient.getQueryCache().subscribe((event) => {
      if (event.type !== 'removed' && (event.type !== 'updated' || event.action.type === 'fetch')) {
        return;
      }
      const key = event.query?.queryKey;
      if (!Array.isArray(key) || key.length === 0) return;
      const head = key[0];
      if (
        (head === 'focus' && key[1] === 'git' && key[3] === 'changes') ||
        (head === 'focus' && key[1] === 'operations') ||
        (head === 'workspace-edits' && key.length === 2) ||
        (head === 'teamwork' && key.length === 2)
      ) {
        setTick((n) => (n + 1) % 1_000_000);
      }
    });
  }, [queryClient]);

  return { queryClient, tick };
}
