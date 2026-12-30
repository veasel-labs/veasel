import { parseLiveEvent, parseSseBlock, type RawLiveEvent } from '../api/eventStream';
import { backoffDelay, type BackoffOptions } from './backoff';
import type { LiveSnapshot, LiveState } from './jobStreams';

export interface AuthenticatedEventStreamOptions {
  /** Canonical Veasel SSE URL, e.g. `http://127.0.0.1:4097/v1/events`. */
  url: string;
  /** Optional auth bearer token supplier (cookies / Vulpi proxy work automatically via credentials: 'same-origin'). */
  getAuthToken?: () => string | null | undefined;
  fetchImpl?: typeof fetch;
  onEvent: (event: RawLiveEvent) => void;
  onSnapshot: (snapshot: LiveSnapshot) => void;
  backoff?: BackoffOptions;
  now?: () => number;
  setTimer?: (callback: () => void, ms: number) => unknown;
  clearTimer?: (handle: unknown) => void;
}

/**
 * Authenticated fetch-based SSE client for canonical `GET /v1/events`.
 *
 * Unlike native `EventSource`:
 * - Hits `/v1/events` directly with `credentials: 'same-origin'` and optional `Authorization: Bearer <token>`
 * - Sends `Last-Event-ID` on reconnect for lossless catch-up replay
 * - Receives every named SSE event type (`tool.started`, `session.turn_*`, `autopilot.*`, `board.*`, etc.)
 * - Cleanly aborts via `AbortController` on unmount or offline transition
 */
export class AuthenticatedEventStreamManager {
  private phase: 'idle' | 'connecting' | 'open' | 'waiting' = 'idle';
  private attempt = 0;
  private timer: unknown = null;
  private retryAt: number | null = null;
  private serverRetryMs: number | null = null;
  private lastEventId = '';
  private offline = false;
  private disposed = false;
  private controller: AbortController | null = null;
  private lastSnapshot: LiveSnapshot = { state: 'idle', streams: 0, nextRetryAt: null };

  constructor(private readonly options: AuthenticatedEventStreamOptions) {}

  snapshot(): LiveSnapshot {
    return this.lastSnapshot;
  }

  start(): void {
    if (this.disposed || this.phase === 'open' || this.phase === 'connecting') return;
    if (this.offline) {
      this.phase = 'waiting';
      this.publish();
      return;
    }
    void this.connect();
  }

  setOffline(offline: boolean): void {
    if (this.disposed) return;
    if (offline === this.offline) {
      if (!offline && this.phase === 'idle' && this.timer === null) {
        this.attempt = 0;
        void this.connect();
      }
      return;
    }
    this.offline = offline;
    if (offline) {
      this.clearTimer();
      this.abortActive();
      this.phase = 'waiting';
      this.retryAt = null;
    } else if ((this.phase === 'waiting' || this.phase === 'idle') && this.timer === null) {
      this.attempt = 0;
      void this.connect();
    }
    this.publish();
  }

  dispose(): void {
    this.clearTimer();
    this.abortActive();
    this.disposed = true;
  }

  private abortActive(): void {
    if (this.controller) {
      this.controller.abort();
      this.controller = null;
    }
  }

  private async connect(): Promise<void> {
    if (this.disposed || this.offline) return;
    this.clearTimer();
    this.abortActive();
    this.retryAt = null;
    this.phase = 'connecting';
    this.publish();

    const controller = new AbortController();
    this.controller = controller;

    const headers: Record<string, string> = {
      Accept: 'text/event-stream',
      'Cache-Control': 'no-cache',
    };
    if (this.lastEventId) {
      headers['Last-Event-ID'] = this.lastEventId;
    }
    const token = this.options.getAuthToken?.()?.trim();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const fetchImpl = this.options.fetchImpl ?? ((...args: Parameters<typeof fetch>) => fetch(...args));

    try {
      const response = await fetchImpl(this.options.url, {
        method: 'GET',
        credentials: 'same-origin',
        headers,
        signal: controller.signal,
      });

      if (this.disposed || this.controller !== controller) return;
      if (!response.ok) {
        throw new Error(`SSE HTTP ${response.status}`);
      }

      this.phase = 'open';
      this.attempt = 0;
      this.publish();

      if (!response.body) {
        // Environment without streaming body (e.g. simple mock Response.text())
        const text = await response.text();
        if (this.disposed || this.controller !== controller) return;
        this.processBuffer(text, true);
        this.controller = null;
        this.scheduleReconnect();
        this.publish();
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      try {
        while (!this.disposed && this.controller === controller) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            buffer += decoder.decode(value, { stream: true });
            buffer = this.processBuffer(buffer, false);
          }
        }
        buffer += decoder.decode();
        if (buffer.trim()) {
          this.processBuffer(buffer, true);
        }
      } finally {
        try {
          reader.releaseLock();
        } catch {
          // ignore release errors on aborted streams
        }
      }

      if (this.disposed || this.controller !== controller) return;
      this.controller = null;
      this.scheduleReconnect();
      this.publish();
    } catch {
      if (this.disposed || this.controller !== controller || controller.signal.aborted) return;
      this.controller = null;
      this.scheduleReconnect();
      this.publish();
    }
  }

  private processBuffer(buffer: string, flushRemainder: boolean): string {
    const blocks = buffer.split(/\r?\n\r?\n/);
    const remainder = flushRemainder ? '' : (blocks.pop() ?? '');

    for (const block of blocks) {
      if (!block.trim()) continue;
      const frame = parseSseBlock(block);
      if (frame.retryMs !== null) {
        this.serverRetryMs = frame.retryMs;
      }
      if (frame.id) {
        this.lastEventId = frame.id;
      }
      if (!frame.data) continue;
      const parsed = parseLiveEvent(frame.data, frame.event, frame.id);
      if (parsed) {
        this.options.onEvent(parsed);
      }
    }

    return remainder;
  }

  private scheduleReconnect(): void {
    if (this.offline || this.disposed) {
      this.phase = 'waiting';
      return;
    }
    const baseDelay = backoffDelay(this.attempt, this.options.backoff);
    const delay = this.serverRetryMs !== null ? Math.max(baseDelay, this.serverRetryMs) : baseDelay;
    this.attempt += 1;
    this.phase = 'waiting';
    this.retryAt = this.now() + delay;
    this.timer = this.setTimer(() => {
      this.timer = null;
      void this.connect();
    }, delay);
  }

  private clearTimer(): void {
    if (this.timer !== null) {
      (this.options.clearTimer ?? ((handle) => clearTimeout(handle as ReturnType<typeof setTimeout>)))(this.timer);
      this.timer = null;
    }
  }

  private setTimer(callback: () => void, ms: number): unknown {
    return (this.options.setTimer ?? ((cb, delay) => setTimeout(cb, delay)))(callback, ms);
  }

  private now(): number {
    return (this.options.now ?? Date.now)();
  }

  private publish(): void {
    if (this.disposed) return;
    let state: LiveState;
    if (this.offline) state = 'offline';
    else if (this.phase === 'idle') state = 'idle';
    else if (this.phase === 'waiting') state = 'reconnecting';
    else if (this.phase === 'connecting') state = 'connecting';
    else state = 'live';

    const next: LiveSnapshot = {
      state,
      streams: this.phase === 'idle' ? 0 : 1,
      nextRetryAt: this.retryAt,
    };
    const prev = this.lastSnapshot;
    if (prev.state === next.state && prev.streams === next.streams && prev.nextRetryAt === next.nextRetryAt) return;
    this.lastSnapshot = next;
    this.options.onSnapshot(next);
  }
}
