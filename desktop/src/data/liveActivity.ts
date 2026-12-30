import { useSyncExternalStore } from 'react';
import type { RawLiveEvent } from '../lib/api/eventStream';

export const MAX_LIVE_ACTIVITY_EVENTS = 150;
const MAX_SNIPPET_CHARS = 180;
const MAX_SEEN_IDS = 600;

export type LiveActivityCategory = 'tool' | 'agent' | 'autopilot' | 'approval' | 'board' | 'social' | 'system';

export type LiveActivityStatus = 'running' | 'ok' | 'warn' | 'err' | 'info';

export type LiveStreamConnectionState = 'idle' | 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface LiveActivityEntry {
  id: string;
  seq?: number;
  type: string;
  category: LiveActivityCategory;
  sessionId?: string;
  title: string;
  detail: string;
  status: LiveActivityStatus;
  toolName?: string;
  timestamp: string;
  epochMs: number;
}

export interface ActiveToolExecution {
  key: string;
  callId: string;
  sessionId: string;
  toolName: string;
  title: string;
  kind?: string;
  startedAt: number;
  operationId?: string;
}

export interface ActiveAgentSession {
  sessionId: string;
  operationId?: string;
  provider?: string;
  model?: string;
  startedAt: number;
  updatedAt: number;
  latestSnippet: string;
  activeToolCount: number;
  status: 'queued' | 'running';
}

export interface LiveActivitySnapshot {
  events: readonly LiveActivityEntry[];
  activeTools: readonly ActiveToolExecution[];
  activeSessions: readonly ActiveAgentSession[];
  paused: boolean;
  connectionState: LiveStreamConnectionState;
  totalReceived: number;
  bufferedWhilePaused: number;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function truncateText(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, Math.max(0, maxLen - 3))}...`;
}

function appendSnippet(prev: string, delta: string): string {
  const combined = `${prev}${delta}`.replace(/\s+/g, ' ').trimStart();
  if (combined.length <= MAX_SNIPPET_CHARS) return combined;
  return `...${combined.slice(combined.length - (MAX_SNIPPET_CHARS - 3))}`;
}

export function categorizeLiveEvent(type: string): LiveActivityCategory {
  if (type.startsWith('tool.')) return 'tool';
  if (
    type.startsWith('session.') ||
    type.startsWith('assistant.') ||
    type.startsWith('subagent.') ||
    type.startsWith('teamwork.') ||
    type.startsWith('people.') ||
    type.startsWith('swarm.')
  ) {
    return 'agent';
  }
  if (type.startsWith('autopilot.') || type.startsWith('loop.') || type.startsWith('automation.')) {
    return 'autopilot';
  }
  if (
    type.startsWith('permission.') ||
    type.startsWith('approval.') ||
    type.startsWith('attention.') ||
    type.startsWith('feedback.')
  ) {
    return 'approval';
  }
  if (
    type.startsWith('board.') ||
    type.startsWith('goal.') ||
    type.startsWith('task.') ||
    type.startsWith('project.') ||
    type.startsWith('intent.')
  ) {
    return 'board';
  }
  if (
    type.startsWith('social.') ||
    type.startsWith('creative.') ||
    type.startsWith('artifact.') ||
    type.startsWith('studio.')
  ) {
    return 'social';
  }
  return 'system';
}

function describeEvent(event: RawLiveEvent): {
  title: string;
  detail: string;
  status: LiveActivityStatus;
  toolName?: string;
} {
  const d = event.data ?? {};
  const toolName = asString(d['tool_name']) || undefined;
  const toolTitle = asString(d['tool_title']);
  const err = asString(d['error']);
  const statusStr = (event.status || asString(d['status']) || '').toLowerCase();

  if (event.type === 'tool.started') {
    const label = toolName || 'tool';
    return {
      title: toolTitle || `Running ${label}`,
      detail: asString(d['tool_kind']) ? `${label} (${asString(d['tool_kind'])})` : `Tool ${label} started`,
      status: 'running',
      toolName: label,
    };
  }

  if (event.type === 'tool.finished') {
    const label = toolName || 'tool';
    const explicitFail =
      d['tool_ok'] === false || d['ok'] === false || statusStr === 'failed' || statusStr === 'error' || Boolean(err);
    const preview = asString(d['tool_output_preview']) || err;
    return {
      title: toolTitle
        ? `${toolTitle} ${explicitFail ? 'failed' : 'finished'}`
        : `${label} ${explicitFail ? 'failed' : 'finished'}`,
      detail: preview ? truncateText(preview, 140) : explicitFail ? 'Tool execution failed' : 'Tool completed',
      status: explicitFail ? 'err' : 'ok',
      toolName: label,
    };
  }

  if (event.type === 'session.turn_started' || event.type === 'session.turn_queued') {
    const provider = asString(d['provider']);
    const model = asString(d['model']);
    const runner = [provider, model].filter(Boolean).join(' / ');
    return {
      title: event.type === 'session.turn_queued' ? 'Agent turn queued' : 'Agent turn started',
      detail: runner || (event.sessionId ? `Session ${event.sessionId}` : 'Executing turn'),
      status: 'running',
    };
  }

  if (
    event.type === 'session.turn_completed' ||
    event.type === 'session.turn_failed' ||
    event.type === 'session.turn_cancelled'
  ) {
    const failed = event.type === 'session.turn_failed' || statusStr === 'failed' || statusStr === 'error';
    const cancelled =
      event.type === 'session.turn_cancelled' ||
      statusStr === 'cancelled' ||
      statusStr === 'interrupted' ||
      statusStr === 'uncertain';
    const outcome = asString(d['outcome']);
    const provider = asString(d['provider']);
    const model = asString(d['model']);
    const meta = [provider, model, outcome].filter(Boolean).join(' · ');
    return {
      title: failed ? 'Agent turn failed' : cancelled ? 'Agent turn interrupted' : 'Agent turn completed',
      detail: err ? truncateText(err, 140) : meta || (event.sessionId ? `Session ${event.sessionId}` : 'Turn settled'),
      status: failed ? 'err' : cancelled ? 'warn' : 'ok',
    };
  }

  if (event.type.startsWith('permission.') || event.type.startsWith('approval.')) {
    const action = event.type.split('.').slice(1).join(' ').replace(/_/g, ' ') || 'updated';
    const isPending = action.includes('request') || action.includes('pending') || statusStr === 'pending';
    return {
      title: toolName ? `Approval ${action}: ${toolName}` : `Approval ${action}`,
      detail: truncateText(
        event.message || toolTitle || (event.sessionId ? `Session ${event.sessionId}` : 'Requires review'),
        140,
      ),
      status: isPending ? 'warn' : statusStr === 'denied' || statusStr === 'rejected' ? 'err' : 'ok',
      toolName,
    };
  }

  if (event.type.startsWith('autopilot.') || event.type.startsWith('loop.')) {
    const action = event.type.replace(/_/g, ' ');
    const isRunning = action.includes('started') || statusStr === 'running';
    const isErr = action.includes('failed') || statusStr === 'failed' || statusStr === 'error';
    return {
      title: event.subject ? `${action}: ${event.subject}` : action,
      detail: truncateText(event.message || statusStr || 'Autopilot lifecycle event', 140),
      status: isErr ? 'err' : isRunning ? 'running' : 'ok',
    };
  }

  if (event.type.startsWith('subagent.')) {
    const runId = asString(d['subagent_run_id']);
    const subStatus = asString(d['subagent_status']) || statusStr || 'updated';
    const isErr = subStatus === 'failed' || subStatus === 'error';
    const isRunning = subStatus === 'running' || subStatus === 'started' || subStatus === 'queued';
    return {
      title: runId ? `Subagent ${runId} (${subStatus})` : `Subagent ${subStatus}`,
      detail: truncateText(
        err || event.message || (event.sessionId ? `Session ${event.sessionId}` : 'Subagent update'),
        140,
      ),
      status: isErr ? 'err' : isRunning ? 'running' : 'ok',
    };
  }

  if (event.type.startsWith('teamwork.')) {
    const action = event.type.slice('teamwork.'.length).replace(/_/g, ' ');
    const member = asString(d['teamwork_member']);
    const phase = asString(d['teamwork_phase']);
    const isErr = event.type === 'teamwork.failed' || statusStr === 'failed' || statusStr === 'conflict';
    const isRunning = event.type === 'teamwork.started' || statusStr === 'running';
    return {
      title: `Teamwork ${action}${member ? ` (${member})` : ''}`,
      detail: truncateText(err || phase || statusStr || event.message || 'Multi-agent coordination update', 140),
      status: isErr ? 'err' : isRunning ? 'running' : 'info',
    };
  }

  const cleanType = event.type.replace(/_/g, ' ');
  const isErr = statusStr === 'failed' || statusStr === 'error' || cleanType.includes('failed');
  const isWarn = statusStr === 'pending' || statusStr === 'paused' || statusStr === 'blocked';
  const isRunning = statusStr === 'running' || statusStr === 'active' || cleanType.includes('started');
  const isOk =
    statusStr === 'ok' ||
    statusStr === 'completed' ||
    cleanType.includes('completed') ||
    cleanType.includes('finished');

  return {
    title: event.subject ? `${cleanType}: ${event.subject}` : cleanType,
    detail: truncateText(
      event.message || statusStr || (event.sessionId ? `Session ${event.sessionId}` : 'Live event'),
      140,
    ),
    status: isErr ? 'err' : isWarn ? 'warn' : isRunning ? 'running' : isOk ? 'ok' : 'info',
    toolName,
  };
}

export class LiveActivityStore {
  private events: LiveActivityEntry[] = [];
  private activeToolsMap = new Map<string, ActiveToolExecution>();
  private activeSessionsMap = new Map<string, ActiveAgentSession>();
  private seenIds = new Set<string>();
  private seenIdOrder: string[] = [];
  private paused = false;
  private connectionState: LiveStreamConnectionState = 'idle';
  private totalReceived = 0;
  private bufferedWhilePaused = 0;
  private synthCounter = 0;
  private listeners = new Set<() => void>();
  private cachedSnapshot: LiveActivitySnapshot;

  constructor(private readonly maxEvents = MAX_LIVE_ACTIVITY_EVENTS) {
    this.cachedSnapshot = this.buildSnapshot();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshot = (): LiveActivitySnapshot => this.cachedSnapshot;

  setConnectionState(next: LiveStreamConnectionState): void {
    if (this.connectionState === next) return;
    this.connectionState = next;
    this.emit();
  }

  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    if (!paused) {
      this.bufferedWhilePaused = 0;
    }
    this.emit();
  }

  togglePaused(): void {
    this.setPaused(!this.paused);
  }

  clear(): void {
    if (this.events.length === 0 && this.bufferedWhilePaused === 0) return;
    this.events = [];
    this.bufferedWhilePaused = 0;
    this.emit();
  }

  /** Reset all state (intended for tests). */
  reset(): void {
    this.events = [];
    this.activeToolsMap.clear();
    this.activeSessionsMap.clear();
    this.seenIds.clear();
    this.seenIdOrder = [];
    this.paused = false;
    this.connectionState = 'idle';
    this.totalReceived = 0;
    this.bufferedWhilePaused = 0;
    this.synthCounter = 0;
    this.emit();
  }

  ingest(event: RawLiveEvent, now = Date.now()): void {
    if (!event || !event.type || event.type === 'heartbeat') return;

    // Deduplicate replayed server events that carry a concrete event ID.
    if (event.id) {
      if (this.seenIds.has(event.id)) return;
      this.seenIds.add(event.id);
      this.seenIdOrder.push(event.id);
      if (this.seenIdOrder.length > MAX_SEEN_IDS) {
        const oldest = this.seenIdOrder.shift();
        if (oldest !== undefined) this.seenIds.delete(oldest);
      }
    }

    const epochMs = event.at ? Date.parse(event.at) || now : now;
    const timestamp = event.at || new Date(epochMs).toISOString();
    const d = event.data ?? {};
    const sessionId = event.sessionId;

    // Always maintain accurate live execution state for active tools & sessions.
    if (event.type === 'assistant.delta') {
      const delta = typeof d['delta'] === 'string' ? d['delta'] : '';
      if (!sessionId || !delta) return;
      const existing = this.activeSessionsMap.get(sessionId);
      const nextSession: ActiveAgentSession = existing
        ? {
            ...existing,
            operationId: asString(d['operation_id']) || existing.operationId,
            updatedAt: now,
            latestSnippet: appendSnippet(existing.latestSnippet, delta),
            status: 'running',
          }
        : {
            sessionId,
            operationId: asString(d['operation_id']) || undefined,
            startedAt: epochMs,
            updatedAt: now,
            latestSnippet: appendSnippet('', delta),
            activeToolCount: this.countToolsForSession(sessionId),
            status: 'running',
          };
      this.activeSessionsMap.set(sessionId, nextSession);
      this.totalReceived += 1;
      // Intentionally do NOT spam the 150-event ring buffer with per-token deltas.
      this.emit();
      return;
    }

    if (event.type === 'session.turn_started' || event.type === 'session.turn_queued') {
      if (sessionId) {
        const prev = this.activeSessionsMap.get(sessionId);
        const opId = asString(d['operation_id']) || prev?.operationId;
        const sameOp = prev && opId && prev.operationId === opId;
        this.activeSessionsMap.set(sessionId, {
          sessionId,
          operationId: opId,
          provider: asString(d['provider']) || prev?.provider,
          model: asString(d['model']) || prev?.model,
          startedAt: sameOp ? prev.startedAt : epochMs,
          updatedAt: now,
          latestSnippet: sameOp ? prev.latestSnippet : '',
          activeToolCount: this.countToolsForSession(sessionId),
          status: event.type === 'session.turn_queued' ? 'queued' : 'running',
        });
      }
    } else if (
      event.type === 'session.turn_completed' ||
      event.type === 'session.turn_failed' ||
      event.type === 'session.turn_cancelled'
    ) {
      if (sessionId) {
        this.activeSessionsMap.delete(sessionId);
        for (const [key, tool] of this.activeToolsMap.entries()) {
          if (tool.sessionId === sessionId) {
            this.activeToolsMap.delete(key);
          }
        }
      }
    } else if (event.type === 'tool.started') {
      const toolName = asString(d['tool_name']) || 'tool';
      const callId = asString(d['tool_call_id']) || `${asString(d['operation_id']) || 'op'}:${toolName}`;
      const key = `${sessionId || 'global'}:${callId}`;
      this.activeToolsMap.set(key, {
        key,
        callId,
        sessionId: sessionId || 'global',
        toolName,
        title: asString(d['tool_title']) || toolName,
        kind: asString(d['tool_kind']) || undefined,
        startedAt: epochMs,
        operationId: asString(d['operation_id']) || undefined,
      });
      if (sessionId) {
        this.syncSessionToolCount(sessionId, now, epochMs);
      }
    } else if (event.type === 'tool.finished') {
      const toolName = asString(d['tool_name']) || 'tool';
      const callId = asString(d['tool_call_id']) || `${asString(d['operation_id']) || 'op'}:${toolName}`;
      const directKey = `${sessionId || 'global'}:${callId}`;
      if (!this.activeToolsMap.delete(directKey)) {
        // Fallback match by sessionId + toolName if call_id was omitted on finish
        for (const [key, tool] of this.activeToolsMap.entries()) {
          if (tool.sessionId === (sessionId || 'global') && tool.toolName === toolName) {
            this.activeToolsMap.delete(key);
            break;
          }
        }
      }
      if (sessionId) {
        this.syncSessionToolCount(sessionId, now, epochMs, false);
      }
    }

    this.totalReceived += 1;

    // Pausing freezes the chronological event feed while active tools/sessions stay accurate.
    if (this.paused) {
      this.bufferedWhilePaused += 1;
      this.emit();
      return;
    }

    const described = describeEvent(event);
    const entryId = event.id || `live-${++this.synthCounter}-${now}`;
    const entry: LiveActivityEntry = {
      id: entryId,
      seq: event.seq > 0 ? event.seq : undefined,
      type: event.type,
      category: categorizeLiveEvent(event.type),
      sessionId: sessionId || undefined,
      title: described.title,
      detail: described.detail,
      status: described.status,
      toolName: described.toolName,
      timestamp,
      epochMs,
    };

    this.events = [entry, ...this.events].slice(0, this.maxEvents);
    this.emit();
  }

  private countToolsForSession(sessionId: string): number {
    let count = 0;
    for (const tool of this.activeToolsMap.values()) {
      if (tool.sessionId === sessionId) count += 1;
    }
    return count;
  }

  private syncSessionToolCount(sessionId: string, now: number, epochMs: number, createIfMissing = true): void {
    const count = this.countToolsForSession(sessionId);
    const existing = this.activeSessionsMap.get(sessionId);
    if (existing) {
      this.activeSessionsMap.set(sessionId, {
        ...existing,
        updatedAt: now,
        activeToolCount: count,
      });
    } else if (createIfMissing && count > 0) {
      this.activeSessionsMap.set(sessionId, {
        sessionId,
        startedAt: epochMs,
        updatedAt: now,
        latestSnippet: '',
        activeToolCount: count,
        status: 'running',
      });
    }
  }

  private buildSnapshot(): LiveActivitySnapshot {
    return {
      events: this.events,
      activeTools: Array.from(this.activeToolsMap.values()).sort((a, b) => b.startedAt - a.startedAt),
      activeSessions: Array.from(this.activeSessionsMap.values()).sort((a, b) => b.updatedAt - a.updatedAt),
      paused: this.paused,
      connectionState: this.connectionState,
      totalReceived: this.totalReceived,
      bufferedWhilePaused: this.bufferedWhilePaused,
    };
  }

  private emit(): void {
    this.cachedSnapshot = this.buildSnapshot();
    for (const listener of this.listeners) {
      listener();
    }
  }
}

export const liveActivityStore = new LiveActivityStore();

export function useLiveActivity(): LiveActivitySnapshot {
  return useSyncExternalStore(
    liveActivityStore.subscribe,
    liveActivityStore.getSnapshot,
    liveActivityStore.getSnapshot,
  );
}

export function clearLiveActivity(): void {
  liveActivityStore.clear();
}

export function toggleLiveActivityPaused(): void {
  liveActivityStore.togglePaused();
}

export function setLiveActivityPaused(paused: boolean): void {
  liveActivityStore.setPaused(paused);
}
