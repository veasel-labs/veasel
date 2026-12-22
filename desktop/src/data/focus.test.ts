import { describe, expect, it, vi } from 'vitest';
import type { FocusBridge, FocusEvent, FocusEventBody, FocusLiveUpdate, FocusThread } from '../types/focus';
import { FocusStore } from './focus';

const thread = (id: string, patch: Partial<FocusThread> = {}): FocusThread => ({
  id,
  title: id,
  workspace: '/ws',
  projectName: 'demo',
  cwd: '/ws/demo',
  provider: 'claude',
  model: null,
  resolvedModel: null,
  permissionMode: 'ask',
  providerSessionId: null,
  status: 'idle',
  createdAt: '2026-11-12T00:00:00.000Z',
  updatedAt: '2026-11-12T00:00:00.000Z',
  turns: 0,
  lastError: null,
  usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
  ...patch,
});

const event = (seq: number, body: FocusEventBody): FocusEvent =>
  ({ seq, at: '2026-11-12T00:00:00.000Z', turn: 1, ...body }) as FocusEvent;

function bridge(overrides: Partial<FocusBridge> = {}): {
  bridge: FocusBridge;
  push: (update: FocusLiveUpdate) => void;
} {
  let listener: ((update: FocusLiveUpdate) => void) | null = null;
  const base: FocusBridge = {
    providers: async () => [],
    listThreads: async () => [],
    listOperations: async () => [],
    createThread: async () => ({ ok: false, error: 'unused' }),
    readThread: async () => null,
    updateThread: async () => ({ ok: false, error: 'unused' }),
    deleteThread: async () => ({ ok: true, value: true }),
    send: async () => ({ ok: true, value: true }),
    respondApproval: async () => ({ ok: true, value: true }),
    respondUserInput: async () => ({ ok: true, value: true }),
    interrupt: async () => ({ ok: true, value: true }),
    gitChanges: async () => ({ ok: true, value: { branch: '', changes: [], truncated: false } }),
    gitDiff: async () => ({ ok: true, value: { path: '', staged: false, diff: '', truncated: false } }),
    onUpdate: (next) => {
      listener = next;
      return () => {
        listener = null;
      };
    },
    ...overrides,
  };
  return { bridge: base, push: (update) => listener?.(update) };
}

describe('FocusStore', () => {
  it('loads threads on connect and keeps them ordered by last activity', async () => {
    const { bridge: api, push } = bridge({
      listThreads: async () => [thread('th_a', { updatedAt: '2026-11-12T01:00:00.000Z' })],
    });
    const store = new FocusStore(api);
    const disconnect = store.connect();
    await vi.waitFor(() => expect(store.getThreadsLoaded()).toBe(true));
    push({ kind: 'thread', thread: thread('th_b', { updatedAt: '2026-11-12T02:00:00.000Z' }) });
    expect(store.getThreads().map((entry) => entry.id)).toEqual(['th_b', 'th_a']);
    push({ kind: 'removed', threadId: 'th_b' });
    expect(store.getThreads().map((entry) => entry.id)).toEqual(['th_a']);
    disconnect();
  });

  it('re-reads a thread when the server says its state changed (mid-turn approval)', async () => {
    const readThread = vi.fn(async () => ({
      thread: thread('th_a', { status: 'awaiting-approval' }),
      events: [event(1, { type: 'user', text: 'go' } as FocusEventBody)],
    }));
    const { bridge: api, push } = bridge({ readThread });
    const store = new FocusStore(api);
    store.connect();
    push({ kind: 'refresh', threadId: 'th_a' });
    await vi.waitFor(() => expect(store.getTimeline('th_a').loaded).toBe(true));
    expect(readThread).toHaveBeenCalledWith('th_a');
    expect(store.getThreads()[0]?.status).toBe('awaiting-approval');
  });

  it('tracks a running turn from status updates and clears it when the turn finishes', async () => {
    const { bridge: api, push } = bridge({
      listThreads: async () => [thread('th_a')],
    });
    const store = new FocusStore(api);
    store.connect();
    await vi.waitFor(() => expect(store.getThreadsLoaded()).toBe(true));
    expect(store.getThreads()[0]?.status).toBe('idle');
    push({ kind: 'status', threadId: 'th_a', status: 'running' });
    expect(store.getThreads()[0]?.status).toBe('running');
    push({
      kind: 'event',
      threadId: 'th_a',
      event: event(7, { type: 'turn.finished', outcome: 'interrupted', detail: null, durationMs: null, usage: null }),
    });
    expect(store.getThreads()[0]?.status).toBe('interrupted');
    push({
      kind: 'event',
      threadId: 'th_a',
      event: event(9, { type: 'turn.finished', outcome: 'completed', detail: null, durationMs: null, usage: null }),
    });
    expect(store.getThreads()[0]?.status).toBe('idle');
  });

  it('surfaces a lost backend connection and re-reads the thread when it returns', async () => {
    const readThread = vi.fn(async () => ({ thread: thread('th_a', { status: 'error' }), events: [] }));
    const { bridge: api, push } = bridge({ readThread });
    const store = new FocusStore(api);
    store.connect();
    expect(store.getBackendDown()).toBe(false);
    push({ kind: 'connection', threadId: 'th_a', online: false });
    expect(store.getBackendDown()).toBe(true);
    push({ kind: 'connection', threadId: 'th_a', online: true });
    expect(store.getBackendDown()).toBe(false);
    await vi.waitFor(() => expect(readThread).toHaveBeenCalledWith('th_a'));
  });

  it('accumulates live text, then drops it when the item is committed', async () => {
    const { bridge: api, push } = bridge();
    const store = new FocusStore(api);
    store.connect();
    push({ kind: 'delta', threadId: 'th_a', itemId: 'i1', channel: 'assistant', text: 'Hel' });
    push({ kind: 'delta', threadId: 'th_a', itemId: 'i1', channel: 'assistant', text: 'lo' });
    await vi.waitFor(() => expect(store.getTimeline('th_a').live['i1']?.text).toBe('Hello'));
    push({ kind: 'event', threadId: 'th_a', event: event(1, { type: 'assistant', itemId: 'i1', text: 'Hello' }) });
    expect(store.getTimeline('th_a').live).toEqual({});
    expect(store.getTimeline('th_a').events).toHaveLength(1);
  });

  it('never shows the same journaled event twice', () => {
    const { bridge: api, push } = bridge();
    const store = new FocusStore(api);
    store.connect();
    const first = event(1, { type: 'user', text: 'hi' });
    push({ kind: 'event', threadId: 'th_a', event: first });
    push({ kind: 'event', threadId: 'th_a', event: first });
    expect(store.getTimeline('th_a').events).toHaveLength(1);
  });

  it('merges a snapshot with events that arrived while it was loading', async () => {
    let resolve: (value: { thread: FocusThread; events: FocusEvent[] }) => void = () => undefined;
    const { bridge: api, push } = bridge({
      readThread: () => new Promise((done) => (resolve = done)),
    });
    const store = new FocusStore(api);
    store.connect();
    store.ensureTimeline('th_a');
    push({ kind: 'event', threadId: 'th_a', event: event(2, { type: 'turn.started', model: null }) });
    resolve({ thread: thread('th_a'), events: [event(1, { type: 'user', text: 'hi' })] });
    await vi.waitFor(() => expect(store.getTimeline('th_a').loaded).toBe(true));
    expect(store.getTimeline('th_a').events.map((entry) => entry.seq)).toEqual([1, 2]);
  });

  it('keeps a session created while the list was loading', async () => {
    let resolve: (value: FocusThread[]) => void = () => undefined;
    const { bridge: api, push } = bridge({ listThreads: () => new Promise((done) => (resolve = done)) });
    const store = new FocusStore(api);
    store.connect();
    push({ kind: 'thread', thread: thread('th_new', { updatedAt: '2026-11-12T03:00:00.000Z' }) });
    resolve([thread('th_old')]);
    await vi.waitFor(() => expect(store.getThreadsLoaded()).toBe(true));
    expect(store.getThreads().map((entry) => entry.id)).toEqual(['th_new', 'th_old']);
  });

  it('ignores an older thread-list reload after a newer reload applies', async () => {
    const pending: Array<(value: FocusThread[]) => void> = [];
    const { bridge: api, push } = bridge({
      listThreads: () => new Promise((resolve) => pending.push(resolve)),
    });
    const store = new FocusStore(api);
    store.connect();
    await vi.waitFor(() => expect(pending).toHaveLength(1));
    const newerReload = store.reload();
    await vi.waitFor(() => expect(pending).toHaveLength(2));
    push({ kind: 'thread', thread: thread('th_live', { updatedAt: '2026-11-12T02:00:00.000Z' }) });

    pending[1]?.([thread('th_listed')]);
    await newerReload;
    expect(store.getThreads().map((entry) => entry.id)).toEqual(['th_live', 'th_listed']);

    pending[0]?.([]);
    await Promise.resolve();
    expect(store.getThreads().map((entry) => entry.id)).toEqual(['th_live', 'th_listed']);
  });

  it('clears live text when the turn ends', async () => {
    const { bridge: api, push } = bridge();
    const store = new FocusStore(api);
    store.connect();
    push({ kind: 'delta', threadId: 'th_a', itemId: 'i1', channel: 'reasoning', text: 'hmm' });
    push({
      kind: 'event',
      threadId: 'th_a',
      event: event(1, { type: 'turn.finished', outcome: 'interrupted', detail: null, durationMs: null, usage: null }),
    });
    expect(store.getTimeline('th_a').live).toEqual({});
  });

  it('keeps streamed text when the turn ends and numbers the end after earlier turns', async () => {
    const { bridge: api, push } = bridge({
      readThread: async () => ({
        thread: thread('th_a'),
        events: [
          event(1, { type: 'user', text: 'first' }),
          event(2, { type: 'assistant', itemId: 'm1', text: 'done' }),
        ],
      }),
    });
    const store = new FocusStore(api);
    store.connect();
    store.ensureTimeline('th_a');
    await vi.waitFor(() => expect(store.getTimeline('th_a').loaded).toBe(true));
    push({ kind: 'delta', threadId: 'th_a', itemId: 'op2', channel: 'assistant', text: 'second answer' });
    push({
      kind: 'event',
      threadId: 'th_a',
      event: event(40, { type: 'turn.finished', outcome: 'completed', detail: null, durationMs: null, usage: null }),
    });
    const events = store.getTimeline('th_a').events;
    expect(events.find((entry) => entry.type === 'assistant' && entry.turn === 2)).toMatchObject({
      text: 'second answer',
    });
    expect(events.at(-1)).toMatchObject({ type: 'turn.finished', turn: 2 });
    expect(store.getTimeline('th_a').live).toEqual({});
  });

  it('normalizes turn numbers via liveTurnNumber for live tool and notice events on turn > 1', async () => {
    const { bridge: api, push } = bridge({
      readThread: async () => ({
        thread: thread('th_a', { status: 'running' }),
        events: [
          event(1, { type: 'user', text: 'turn 1' }),
          event(2, { type: 'assistant', itemId: 'm1', text: 'reply 1' }),
          event(3, { type: 'turn.finished', outcome: 'completed', detail: null, durationMs: null, usage: null }),
          event(4, { type: 'user', text: 'turn 2' }),
        ],
      }),
    });
    const store = new FocusStore(api);
    store.connect();
    store.ensureTimeline('th_a');
    await vi.waitFor(() => expect(store.getTimeline('th_a').loaded).toBe(true));

    push({
      kind: 'event',
      threadId: 'th_a',
      event: event(5, {
        type: 'tool.started',
        itemId: 'call-t2',
        name: 'Bash',
        kind: 'command',
        title: 'Bash',
        input: {},
        parentItemId: null,
      }),
    });
    push({
      kind: 'event',
      threadId: 'th_a',
      event: event(6, {
        type: 'tool.finished',
        itemId: 'call-t2',
        ok: true,
        output: 'ok',
        truncated: false,
      }),
    });
    push({
      kind: 'event',
      threadId: 'th_a',
      event: event(7, {
        type: 'notice',
        level: 'info',
        text: 'Session compacted (10 summarized, 5 kept).',
      }),
    });

    const events = store.getTimeline('th_a').events;
    expect(events.slice(-3).map((e) => ({ type: e.type, turn: e.turn }))).toEqual([
      { type: 'tool.started', turn: 2 },
      { type: 'tool.finished', turn: 2 },
      { type: 'notice', turn: 2 },
    ]);
  });

  it('is inert without a runtime', () => {
    const store = new FocusStore(undefined);
    store.connect();
    expect(store.available).toBe(false);
    expect(store.getThreadsLoaded()).toBe(true);
    expect(store.getThreads()).toEqual([]);
  });
});
