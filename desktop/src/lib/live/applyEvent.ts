import type { QueryClient } from '@tanstack/react-query';
import type { ApiEvent, JobRegistry } from '../api';
import { qk } from '../query/keys';
import type { LiveEvent } from './jobStreams';

export const MAX_LIVE_LINES = 500;

function setJobStatus(queryClient: QueryClient, jobId: string, status: string): void {
  queryClient.setQueryData<JobRegistry>(qk.jobs.list(), (registry) => {
    const job = registry?.[jobId];
    if (!registry || !job || job.status === status) return registry;
    return { ...registry, [jobId]: { ...job, status } };
  });
}

function dropJob(queryClient: QueryClient, jobId: string): void {
  queryClient.setQueryData<JobRegistry>(qk.jobs.list(), (registry) => {
    if (!registry || !(jobId in registry)) return registry;
    const next = { ...registry };
    delete next[jobId];
    return next;
  });
  queryClient.removeQueries({ queryKey: qk.jobs.log(jobId) });
  queryClient.removeQueries({ queryKey: qk.jobs.live(jobId) });
}

export const BUS_TYPE_FILTER =
  'backend.,job.,loop.,swarm.,memory.,install.,studio.,people.,intent.,creative.,social.,attention.,artifact.,feedback.,project.,autopilot.,board.,goal.,task.,session.,tool.,permission.,approval.,subagent.,teamwork.,assistant.';

function refetchWorldDomains(queryClient: QueryClient): void {
  void queryClient.invalidateQueries({ queryKey: qk.domain('jobs') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('memory') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('loops') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('swarms') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('doctor') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('studios') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('people') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('person-sessions') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('intents') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('creative') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('social') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('artifacts') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('feedback') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('projects') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('automations') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('board') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('governance') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('mission-control') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('sessions') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('focus') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('analytics') });
  void queryClient.invalidateQueries({ queryKey: qk.domain('assistant') });
}

export function applyLiveEvent(queryClient: QueryClient, { jobId, event }: LiveEvent): void {
  switch (event.type) {
    case 'reset':
      queryClient.setQueryData<string[]>(qk.jobs.live(jobId), []);
      return;
    case 'status':
      setJobStatus(queryClient, jobId, event.status);
      return;
    case 'log':
      queryClient.setQueryData<string[]>(qk.jobs.live(jobId), (lines = []) =>
        lines.length >= MAX_LIVE_LINES
          ? [...lines.slice(lines.length - MAX_LIVE_LINES + 1), event.line]
          : [...lines, event.line],
      );
      return;
    case 'done':
      setJobStatus(queryClient, jobId, event.status);
      void queryClient.invalidateQueries({ queryKey: qk.jobs.list() });
      void queryClient.invalidateQueries({ queryKey: qk.jobs.log(jobId) });
      return;
    case 'unknown':
      return;
  }
}

export function applyBusEvent(queryClient: QueryClient, event: ApiEvent): void {
  if (event.type.startsWith('studio.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('studios') });
    return;
  }
  if (event.type.startsWith('people.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('people') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('person-sessions') });
    return;
  }
  if (event.type.startsWith('intent.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('intents') });
    return;
  }
  if (event.type.startsWith('creative.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('creative') });
    return;
  }
  if (event.type.startsWith('social.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('social') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
    return;
  }
  if (event.type.startsWith('attention.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
    return;
  }
  if (event.type.startsWith('artifact.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('artifacts') });
    return;
  }
  if (event.type.startsWith('feedback.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('feedback') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
    return;
  }
  if (event.type.startsWith('project.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('projects') });
    return;
  }
  if (event.type.startsWith('autopilot.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('automations') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('governance') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
    return;
  }
  if (event.type.startsWith('board.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('board') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('analytics') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
    return;
  }
  if (event.type.startsWith('goal.')) {
    void queryClient.invalidateQueries({ queryKey: ['mission-control', 'goals'] });
    void queryClient.invalidateQueries({ queryKey: ['mission-control', 'tasks'] });
    void queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
    return;
  }
  if (event.type.startsWith('task.')) {
    void queryClient.invalidateQueries({ queryKey: ['mission-control', 'tasks'] });
    void queryClient.invalidateQueries({ queryKey: ['mission-control', 'goals'] });
    void queryClient.invalidateQueries({ queryKey: qk.domain('board') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
    return;
  }
  if (event.type.startsWith('session.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('person-sessions') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('sessions') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('focus') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('assistant') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('mission-control') });
    return;
  }
  if (event.type.startsWith('tool.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('focus') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('sessions') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('mission-control') });
    return;
  }
  if (event.type.startsWith('permission.') || event.type.startsWith('approval.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('attention') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('focus') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('mission-control') });
    return;
  }
  if (event.type.startsWith('subagent.') || event.type.startsWith('teamwork.')) {
    void queryClient.invalidateQueries({ queryKey: qk.domain('focus') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('sessions') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('mission-control') });
    void queryClient.invalidateQueries({ queryKey: qk.domain('swarms') });
    return;
  }
  if (event.type.startsWith('assistant.')) {
    // Streaming tokens update LiveActivityStore and active chat streams directly;
    // do not hammer React Query on every token delta.
    if (event.type === 'assistant.delta') return;
    void queryClient.invalidateQueries({ queryKey: qk.domain('assistant') });
    return;
  }

  switch (event.type) {
    case 'backend.ready':
    case 'backend.resync':
      refetchWorldDomains(queryClient);
      return;
    case 'job.created':
      void queryClient.invalidateQueries({ queryKey: qk.jobs.list() });
      return;
    case 'job.updated':
      if (event.subject && event.status) setJobStatus(queryClient, event.subject, event.status);
      void queryClient.invalidateQueries({ queryKey: qk.jobs.list() });
      return;
    case 'job.deleted':
      if (event.subject) dropJob(queryClient, event.subject);
      void queryClient.invalidateQueries({ queryKey: qk.jobs.list() });
      return;
    case 'loop.started':
    case 'loop.finished':
      void queryClient.invalidateQueries({ queryKey: qk.domain('loops') });
      if (event.ref) void queryClient.invalidateQueries({ queryKey: qk.jobs.list() });
      return;
    case 'swarm.changed':
      void queryClient.invalidateQueries({ queryKey: qk.domain('swarms') });
      return;
    case 'memory.changed':
      void queryClient.invalidateQueries({ queryKey: qk.domain('memory') });
      return;
    case 'install.started':
    case 'install.finished':
      void queryClient.invalidateQueries({ queryKey: qk.domain('doctor') });
      void queryClient.invalidateQueries({ queryKey: qk.domain('inventory') });
      return;
  }
}

export interface ThrottledBusDispatcher {
  dispatch: (event: ApiEvent) => void;
  dispose: () => void;
}

function busDomainKey(eventType: string): string {
  const dot = eventType.indexOf('.');
  return dot > 0 ? eventType.slice(0, dot) : eventType;
}

function isImmediateBusEvent(eventType: string): boolean {
  return (
    eventType === 'tool.started' ||
    eventType === 'tool.finished' ||
    eventType.startsWith('session.turn_') ||
    eventType.startsWith('autopilot.') ||
    eventType.startsWith('board.') ||
    eventType.startsWith('goal.') ||
    eventType.startsWith('task.') ||
    eventType.startsWith('social.') ||
    eventType.startsWith('attention.') ||
    eventType.startsWith('permission.') ||
    eventType.startsWith('approval.') ||
    eventType.startsWith('backend.') ||
    eventType.startsWith('job.')
  );
}

/**
 * Coalesces rapid bursts per domain (default 250ms) so high-frequency events
 * never hammer React Query, while critical lifecycle transitions refresh active
 * views immediately. Always skips React Query invalidation for `assistant.delta`.
 */
export function createThrottledBusDispatcher(queryClient: QueryClient, delayMs = 250): ThrottledBusDispatcher {
  const timers = new Map<string, ReturnType<typeof setTimeout>>();
  const pending = new Map<string, ApiEvent>();
  const lastImmediate = new Map<string, number>();

  const flushDomain = (domain: string) => {
    const timer = timers.get(domain);
    if (timer !== undefined) {
      clearTimeout(timer);
      timers.delete(domain);
    }
    const ev = pending.get(domain);
    if (ev) {
      pending.delete(domain);
      applyBusEvent(queryClient, ev);
    }
  };

  return {
    dispatch(event: ApiEvent): void {
      if (!event.type || event.type === 'assistant.delta' || event.type === 'heartbeat') {
        return;
      }
      const domain = busDomainKey(event.type);
      if (isImmediateBusEvent(event.type)) {
        const now = Date.now();
        const prev = lastImmediate.get(domain) ?? 0;
        // Leading-edge immediate refresh; if another event in the exact same
        // domain arrives within the window, schedule a single trailing flush.
        if (now - prev >= delayMs) {
          lastImmediate.set(domain, now);
          const timer = timers.get(domain);
          if (timer !== undefined) {
            clearTimeout(timer);
            timers.delete(domain);
          }
          pending.delete(domain);
          applyBusEvent(queryClient, event);
          return;
        }
      }

      pending.set(domain, event);
      if (!timers.has(domain)) {
        timers.set(
          domain,
          setTimeout(() => {
            flushDomain(domain);
          }, delayMs),
        );
      }
    },
    dispose(): void {
      for (const timer of timers.values()) clearTimeout(timer);
      timers.clear();
      pending.clear();
      lastImmediate.clear();
    },
  };
}
