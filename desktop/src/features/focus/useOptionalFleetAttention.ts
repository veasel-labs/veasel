import { useMemo, useSyncExternalStore } from 'react';
import { useOptionalFocusStore } from '../../data/focus';
import type { FocusOperation, FocusThread } from '../../types/focus';
import {
  classifySessionAttention,
  getCachedSessionSignals,
  summarizeFleetAttention,
  useAttentionCacheTick,
  type FleetAttentionCounts,
  type FleetAttentionSummary,
} from './attentionState';

const noopSubscribe = () => () => {};
const EMPTY_THREADS: readonly FocusThread[] = [];
const getEmptyThreads = (): readonly FocusThread[] => EMPTY_THREADS;

export interface FleetAttentionEntry {
  thread: FocusThread;
  summary: FleetAttentionSummary;
}

export function useOptionalFleetAttention(): {
  items: readonly FleetAttentionEntry[];
  counts: FleetAttentionCounts;
  nextUrgentThread: FocusThread | null;
} {
  const store = useOptionalFocusStore();
  const threads = useSyncExternalStore(
    store ? store.subscribe : noopSubscribe,
    store ? store.getThreads : getEmptyThreads,
  );
  const { queryClient, tick } = useAttentionCacheTick();

  const items = useMemo(() => {
    void tick;
    const ops = queryClient?.getQueryData<readonly FocusOperation[]>(['focus', 'operations']) ?? [];
    const latestOp = new Map<string, string>();
    for (const op of ops) {
      if (!latestOp.has(op.sessionId)) latestOp.set(op.sessionId, op.status);
    }
    return threads
      .map((thread) => {
        const signals = getCachedSessionSignals(queryClient, thread.id);
        const summary = classifySessionAttention({
          threadStatus: thread.status,
          operationStatus: latestOp.get(thread.id),
          teamworkStatus: signals.teamworkStatus,
          changedFileCount: signals.changedFileCount,
          pendingEditCount: signals.pendingEditCount,
        });
        return { thread, summary };
      })
      .sort((a, b) => a.summary.priority - b.summary.priority || b.thread.updatedAt.localeCompare(a.thread.updatedAt));
  }, [queryClient, threads, tick]);

  const counts = useMemo(() => summarizeFleetAttention(items.map((item) => item.summary)), [items]);
  const nextUrgentThread = items.find((item) => item.summary.state === 'needs_you')?.thread ?? null;

  return { items, counts, nextUrgentThread };
}
