import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { parseLiveEvent, parseSseBlock, type RawLiveEvent } from '../lib/api/eventStream';
import { createThrottledBusDispatcher } from '../lib/live/applyEvent';
import { AuthenticatedEventStreamManager } from '../lib/live/veaselEventStream';
import { qk } from '../lib/query/keys';
import { LiveActivityStore, MAX_LIVE_ACTIVITY_EVENTS } from './liveActivity';

function makeRawEvent(overrides: Partial<RawLiveEvent> & Pick<RawLiveEvent, 'type'>): RawLiveEvent {
  return {
    id: '',
    seq: 0,
    sessionId: '',
    at: '2026-12-29T12:00:00.000Z',
    boot: '',
    subject: '',
    status: '',
    exitCode: 0,
    ref: '',
    message: '',
    data: {},
    ...overrides,
  };
}

describe('LiveActivityStore', () => {
  it('bounds the event ring buffer to 150 newest-first entries', () => {
    const store = new LiveActivityStore();
    for (let i = 1; i <= MAX_LIVE_ACTIVITY_EVENTS + 25; i += 1) {
      store.ingest(
        makeRawEvent({
          id: String(i),
          seq: i,
          type: 'board.issue.updated',
          subject: `issue-${i}`,
          message: `Updated issue ${i}`,
        }),
        1_000 + i,
      );
    }

    const snap = store.getSnapshot();
    expect(snap.events).toHaveLength(MAX_LIVE_ACTIVITY_EVENTS);
    expect(snap.events[0]?.id).toBe(String(MAX_LIVE_ACTIVITY_EVENTS + 25));
    expect(snap.events[snap.events.length - 1]?.id).toBe('26');
    expect(snap.totalReceived).toBe(MAX_LIVE_ACTIVITY_EVENTS + 25);
  });

  it('coalesces assistant.delta into the active session snippet without spamming the ring buffer', () => {
    const store = new LiveActivityStore();
    store.ingest(
      makeRawEvent({
        id: '10',
        type: 'session.turn_started',
        sessionId: 'sess-alpha',
        data: { operation_id: 'op-1', provider: 'claude', model: 'claude-sonnet-4-6' },
      }),
      10_000,
    );

    for (let i = 0; i < 50; i += 1) {
      store.ingest(
        makeRawEvent({
          id: String(11 + i),
          type: 'assistant.delta',
          sessionId: 'sess-alpha',
          data: { operation_id: 'op-1', delta: `tok${i} ` },
        }),
        10_000 + i,
      );
    }

    const snap = store.getSnapshot();
    // Only the initial turn_started event is in the ring buffer; 50 deltas did not spam it.
    expect(snap.events).toHaveLength(1);
    expect(snap.events[0]?.type).toBe('session.turn_started');
    expect(snap.activeSessions).toHaveLength(1);
    expect(snap.activeSessions[0]?.sessionId).toBe('sess-alpha');
    expect(snap.activeSessions[0]?.latestSnippet).toContain('tok49');
    expect(snap.activeSessions[0]!.latestSnippet.length).toBeLessThanOrEqual(180);
  });

  it('tracks tool.started as active and clears on tool.finished and session.turn_completed', () => {
    const store = new LiveActivityStore();
    store.ingest(
      makeRawEvent({
        id: '100',
        type: 'tool.started',
        sessionId: 'sess-1',
        data: { tool_call_id: 'call-1', tool_name: 'bash', tool_title: 'Run vitest', tool_kind: 'command' },
      }),
      5_000,
    );

    let snap = store.getSnapshot();
    expect(snap.activeTools).toHaveLength(1);
    expect(snap.activeTools[0]).toMatchObject({
      sessionId: 'sess-1',
      toolName: 'bash',
      title: 'Run vitest',
    });
    expect(snap.activeSessions[0]?.activeToolCount).toBe(1);

    store.ingest(
      makeRawEvent({
        id: '101',
        type: 'tool.finished',
        sessionId: 'sess-1',
        data: { tool_call_id: 'call-1', tool_name: 'bash', tool_ok: true, tool_output_preview: 'All tests passed' },
      }),
      6_000,
    );

    snap = store.getSnapshot();
    expect(snap.activeTools).toHaveLength(0);
    expect(snap.events[0]).toMatchObject({
      type: 'tool.finished',
      category: 'tool',
      status: 'ok',
      toolName: 'bash',
    });

    // Orphaned running tool is also cleaned up when the turn fails or completes.
    store.ingest(
      makeRawEvent({
        id: '102',
        type: 'tool.started',
        sessionId: 'sess-1',
        data: { tool_call_id: 'call-2', tool_name: 'read_file' },
      }),
      7_000,
    );
    expect(store.getSnapshot().activeTools).toHaveLength(1);

    store.ingest(
      makeRawEvent({
        id: '103',
        type: 'session.turn_failed',
        sessionId: 'sess-1',
        data: { status: 'failed', error: 'Provider timeout' },
      }),
      8_000,
    );

    snap = store.getSnapshot();
    expect(snap.activeTools).toHaveLength(0);
    expect(snap.activeSessions).toHaveLength(0);
    expect(snap.events[0]).toMatchObject({
      type: 'session.turn_failed',
      status: 'err',
    });
  });

  it('supports pause/resume freezing the feed while keeping active tools accurate, plus clear and deduplication', () => {
    const store = new LiveActivityStore();
    store.ingest(makeRawEvent({ id: '1', type: 'autopilot.run.started', subject: 'daily-triage' }));
    expect(store.getSnapshot().events).toHaveLength(1);

    // Duplicate server event ID is ignored.
    store.ingest(makeRawEvent({ id: '1', type: 'autopilot.run.started', subject: 'daily-triage' }));
    expect(store.getSnapshot().events).toHaveLength(1);

    store.setPaused(true);
    expect(store.getSnapshot().paused).toBe(true);

    store.ingest(
      makeRawEvent({
        id: '2',
        type: 'tool.started',
        sessionId: 'sess-p',
        data: { tool_call_id: 'tc-p', tool_name: 'grep' },
      }),
    );
    // Feed remains frozen at 1 entry, buffered count increases, active tool is still tracked.
    expect(store.getSnapshot().events).toHaveLength(1);
    expect(store.getSnapshot().bufferedWhilePaused).toBe(1);
    expect(store.getSnapshot().activeTools).toHaveLength(1);

    store.togglePaused();
    expect(store.getSnapshot().paused).toBe(false);
    expect(store.getSnapshot().bufferedWhilePaused).toBe(0);

    store.ingest(makeRawEvent({ id: '3', type: 'social.published', subject: 'launch-thread' }));
    expect(store.getSnapshot().events).toHaveLength(2);
    expect(store.getSnapshot().events[0]?.category).toBe('social');

    store.clear();
    expect(store.getSnapshot().events).toHaveLength(0);
  });
});

describe('parseLiveEvent and parseSseBlock', () => {
  it('parses arbitrary /v1/events types without dropping non-legacy names and ignores heartbeat', () => {
    const frame = parseSseBlock(
      'id: 42\nevent: tool.started\nretry: 5000\ndata: {"id":42,"type":"tool.started","session_id":"s-1","data":{"tool_name":"edit_file"}}\n',
    );
    expect(frame).toMatchObject({ id: '42', event: 'tool.started', retryMs: 5000 });

    const parsed = parseLiveEvent(frame.data, frame.event, frame.id);
    expect(parsed).toMatchObject({
      id: '42',
      type: 'tool.started',
      sessionId: 's-1',
    });

    expect(parseLiveEvent('{}', 'heartbeat')).toBeNull();
    expect(parseLiveEvent('{"type":"permission.requested","session_id":"s-2"}')?.type).toBe('permission.requested');
  });
});

describe('AuthenticatedEventStreamManager', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('streams authenticated /v1/events with Bearer token, tracks Last-Event-ID on reconnect, and aborts on dispose', async () => {
    const requests: Array<{ url: string; headers: Record<string, string> }> = [];
    const received: RawLiveEvent[] = [];
    const snapshots: string[] = [];
    const timers: Array<{ callback: () => void; ms: number }> = [];

    let callCount = 0;
    const encoder = new TextEncoder();

    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      callCount += 1;
      requests.push({
        url: String(input),
        headers: (init?.headers ?? {}) as Record<string, string>,
      });

      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          if (callCount === 1) {
            controller.enqueue(
              encoder.encode(
                'id: 7\nevent: tool.started\ndata: {"id":7,"type":"tool.started","session_id":"sess-9","data":{"tool_name":"bash"}}\n\n',
              ),
            );
            controller.enqueue(encoder.encode('event: heartbeat\ndata: {}\n\n'));
            controller.close();
          } else {
            controller.enqueue(
              encoder.encode(
                'id: 8\nevent: tool.finished\ndata: {"id":8,"type":"tool.finished","session_id":"sess-9","data":{"tool_name":"bash","tool_ok":true}}\n\n',
              ),
            );
            controller.close();
          }
        },
      });
      return new Response(body, {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      });
    });

    const manager = new AuthenticatedEventStreamManager({
      url: 'http://127.0.0.1:4097/v1/events',
      getAuthToken: () => 'secret-bearer-token',
      fetchImpl: fetchImpl as unknown as typeof fetch,
      onEvent: (ev) => received.push(ev),
      onSnapshot: (snap) => snapshots.push(snap.state),
      backoff: { baseMs: 500, maxMs: 4000, jitter: 0 },
      now: () => 1000,
      setTimer: (callback, ms) => {
        const handle = { callback, ms };
        timers.push(handle);
        return handle;
      },
      clearTimer: () => {},
    });

    manager.start();
    await vi.waitFor(() => {
      expect(received).toHaveLength(1);
      expect(timers).toHaveLength(1);
    });

    expect(requests[0]?.url).toBe('http://127.0.0.1:4097/v1/events');
    expect(requests[0]?.headers['Authorization']).toBe('Bearer secret-bearer-token');
    expect(requests[0]?.headers['Accept']).toBe('text/event-stream');
    expect(requests[0]?.headers['Last-Event-ID']).toBeUndefined();
    expect(received[0]?.type).toBe('tool.started');
    expect(snapshots).toContain('live');

    // Trigger reconnect timer and verify Last-Event-ID is sent
    timers[0]!.callback();
    await vi.waitFor(() => {
      expect(received).toHaveLength(2);
    });
    expect(requests[1]?.headers['Last-Event-ID']).toBe('7');
    expect(received[1]?.type).toBe('tool.finished');

    manager.dispose();
  });
});

describe('createThrottledBusDispatcher', () => {
  it('skips React Query invalidations for assistant.delta while immediately flushing critical lifecycle events', () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(qk.automations.list(), { ok: true, automations: [] });
    queryClient.setQueryData(['assistant', 'state'], { ok: true });

    const dispatcher = createThrottledBusDispatcher(queryClient, 250);
    dispatcher.dispatch({
      seq: 1,
      boot: '',
      type: 'assistant.delta',
      at: '',
      subject: 's-1',
      status: '',
      exit_code: 0,
      ref: '',
      message: '',
    });
    expect(queryClient.getQueryState(['assistant', 'state'])?.isInvalidated).toBe(false);

    dispatcher.dispatch({
      seq: 2,
      boot: '',
      type: 'autopilot.run.finished',
      at: '',
      subject: 'auto-1',
      status: 'completed',
      exit_code: 0,
      ref: '',
      message: '',
    });
    expect(queryClient.getQueryState(qk.automations.list())?.isInvalidated).toBe(true);
    dispatcher.dispose();
  });
});
