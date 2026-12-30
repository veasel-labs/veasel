import { describe, expect, it, vi } from 'vitest';
import { buildTimeline, pendingApproval } from '../features/focus/timeline';
import {
  approvalToEvent,
  createVeaselFocusBridge,
  createVeaselLibraryBridge,
  messagesAndHistoryEventsToEvents,
  messagesToEvents,
  sessionToThread,
  toFocusProviderId,
  veaselEventToLiveUpdate,
  type FetchLike,
} from './veasel-bridge';
import type { FocusLiveUpdate } from '../types/focus';

describe('veasel Focus bridge mapping', () => {
  it('maps Veasel sessions to Focus threads without inventing usage cost', () => {
    const thread = sessionToThread(
      { id: 's1', title: 'Fix math', directory: '/home/u/project', created_at: '2026-11-16T00:00:00Z' },
      { provider: 'claude', turns: 2 },
    );
    expect(thread.id).toBe('s1');
    expect(thread.projectName).toBe('project');
    expect(thread.turns).toBe(2);
    expect(thread.usage.costUsd).toBeNull();
    expect(thread.status).toBe('idle');
  });

  it('collapses Veasel provider ids to Focus provider ids', () => {
    expect(toFocusProviderId('claude-code')).toBe('claude');
    expect(toFocusProviderId('codex')).toBe('codex');
    expect(toFocusProviderId('opencode')).toBe('opencode');
    expect(toFocusProviderId('muse')).toBe('muse');
    expect(toFocusProviderId('cursor-agent')).toBe('cursor-agent');
    expect(toFocusProviderId('agy')).toBe('agy');
    expect(toFocusProviderId('copilot-cli')).toBe('copilot-cli');
    expect(toFocusProviderId('anthropic')).toBe('anthropic');
    // Unknown providers must never be silently presented as Claude.
    expect(toFocusProviderId(null)).toBe('unknown');
    expect(toFocusProviderId('something-else')).toBe('unknown');
  });

  it('projects persisted messages into one Focus turn per user message', () => {
    const events = messagesToEvents([
      { id: 1, role: 'user', content: 'fix it' },
      { id: 2, role: 'assistant', content: 'done' },
      { id: 3, role: 'user', content: 'again' },
    ]);
    expect(events.map((event) => event.type)).toEqual(['user', 'assistant', 'user']);
    expect(events[2]?.turn).toBe(2);
  });

  it('restores the durable completion outcome after a session reload', () => {
    const events = messagesAndHistoryEventsToEvents(
      [
        { id: 1, role: 'user', content: 'fix the test' },
        { id: 2, role: 'assistant', content: 'Applied the edit.' },
      ],
      [
        { id: 11, type: 'message.created', session_id: 's1', data: {} },
        { id: 12, type: 'message.created', session_id: 's1', data: {} },
        {
          id: 13,
          type: 'session.turn_completed',
          session_id: 's1',
          data: {
            status: 'completed',
            outcome: 'completed_with_denials',
            error: 'Approvals: 1 expired (Bash). Applied: Edit math.js. Not verified.',
          },
        },
      ],
    );
    expect(events.map((event) => event.type)).toEqual(['user', 'assistant', 'turn.finished']);
    const turns = buildTimeline(events);
    expect(turns[0]?.items.at(-1)).toMatchObject({
      kind: 'turn-end',
      outcome: 'completed',
      outcomeDetail: 'completed_with_denials',
      detail: expect.stringContaining('1 expired (Bash)'),
    });
  });

  it('does not attach retained outcomes to the wrong messages when event history is truncated', () => {
    const messages = [
      { id: 1, role: 'user', content: 'older question' },
      { id: 2, role: 'assistant', content: 'older answer' },
      { id: 3, role: 'user', content: 'newer question' },
      { id: 4, role: 'assistant', content: 'newer answer' },
    ] as const;
    const journal = [
      { id: 20, type: 'message.created', session_id: 's1', data: {} },
      { id: 21, type: 'message.created', session_id: 's1', data: {} },
      {
        id: 22,
        type: 'session.turn_completed',
        session_id: 's1',
        data: { status: 'completed', outcome: 'completed_with_denials', error: 'newer turn was denied' },
      },
    ] as const;

    const events = messagesAndHistoryEventsToEvents(messages, journal);

    expect(events).toEqual(messagesToEvents(messages));
    expect(events.some((event) => event.type === 'turn.finished')).toBe(false);
    expect(events.find((event) => event.type === 'assistant')?.text).toBe('older answer');
  });

  it('ignores completion records with no corresponding chat message (queued cancellation)', () => {
    const events = messagesAndHistoryEventsToEvents(
      [],
      [
        {
          id: 1,
          type: 'session.turn_completed',
          session_id: 's1',
          data: { status: 'cancelled', outcome: 'cancelled' },
        },
      ],
    );
    expect(events).toEqual([]);
  });

  it('projects pending CLI approvals as Focus approval requests with parsed input', () => {
    const event = approvalToEvent({
      id: 'a1',
      tool_name: 'Edit',
      input_json: '{"file_path":"/x/note.txt"}',
      status: 'pending',
    });
    expect(event.type).toBe('approval.requested');
    if (event.type === 'approval.requested') {
      expect(event.requestId).toBe('a1');
      expect(event.kind).toBe('edit');
      expect(event.canAllowForSession).toBe(true);
      expect(event.input).toEqual({ file_path: '/x/note.txt' });
    }
  });
});

describe('veasel Focus bridge HTTP behavior', () => {
  function fakeFetch(routes: Record<string, unknown>): FetchLike {
    return async (input: string) => {
      const path = input.replace('http://veasel.test', '');
      if (path in routes) {
        return { ok: true, status: 200, json: async () => routes[path] };
      }
      return { ok: false, status: 404, json: async () => ({ error: `no route ${path}` }) };
    };
  }

  it('lists threads from the canonical session API', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/sessions': [{ id: 's1', title: 'T', directory: '/p', created_at: '2026-11-16' }],
      }),
    });
    const threads = await bridge.listThreads();
    expect(threads).toHaveLength(1);
    expect(threads[0]?.id).toBe('s1');
  });

  it('lists latest operation status per session from the canonical API', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/operations/latest?limit=100': {
          operations: [
            {
              operation: {
                id: 'op1',
                session_id: 's1',
                status: 'running',
                provider: 'codex',
                model: 'gpt-codex',
                created_at: '2026-11-16T00:00:00Z',
                updated_at: '2026-11-16T00:00:01Z',
              },
            },
          ],
        },
      }),
    });
    await expect(bridge.listOperations()).resolves.toEqual([
      {
        id: 'op1',
        sessionId: 's1',
        status: 'running',
        provider: 'codex',
        model: 'gpt-codex',
        createdAt: '2026-11-16T00:00:00Z',
        updatedAt: '2026-11-16T00:00:01Z',
      },
    ]);
  });

  it('follows latest-operation cursors until every page is read', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/operations/latest?limit=100': {
          operations: [{ operation: { id: 'op-new', session_id: 's-new', status: 'completed' } }],
          next_before: 'cursor-1',
        },
        '/v1/operations/latest?limit=100&before=cursor-1': {
          operations: [{ operation: { id: 'op-old', session_id: 's-old', status: 'running' } }],
        },
      }),
    });

    await expect(bridge.listOperations()).resolves.toMatchObject([
      { id: 'op-new', sessionId: 's-new', status: 'completed' },
      { id: 'op-old', sessionId: 's-old', status: 'running' },
    ]);
  });

  it('fails closed when the latest-operation endpoint repeats a page cursor', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/operations/latest?limit=100': { operations: [], next_before: 'cursor-1' },
        '/v1/operations/latest?limit=100&before=cursor-1': { operations: [], next_before: 'cursor-1' },
      }),
    });

    await expect(bridge.listOperations()).rejects.toThrow('repeated an operation history cursor');
  });

  it('loads completion outcomes from the durable session history endpoint', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/sessions/s1': { id: 's1', title: 'T', directory: '/p', created_at: '2026-11-16' },
        '/v1/sessions/s1/messages': [
          { id: 1, role: 'user', content: 'fix it' },
          { id: 2, role: 'assistant', content: 'Applied the edit.' },
        ],
        '/v1/sessions/s1/events': [
          { id: 11, type: 'message.created', session_id: 's1', data: {} },
          { id: 12, type: 'message.created', session_id: 's1', data: {} },
          {
            id: 13,
            type: 'session.turn_completed',
            session_id: 's1',
            data: {
              status: 'completed',
              outcome: 'completed_with_denials',
              error: 'Approvals: 1 expired (Bash). Applied: Edit math.js.',
            },
          },
        ],
        '/v1/sessions/s1/cli-approvals': [],
        '/v1/sessions/s1/operations': [{ status: 'completed' }],
      }),
    });

    const snapshot = await bridge.readThread('s1');
    expect(snapshot?.events.map((event) => event.type)).toEqual(['user', 'assistant', 'turn.finished']);
    expect(buildTimeline(snapshot?.events ?? [])[0]?.items.at(-1)).toMatchObject({
      kind: 'turn-end',
      outcome: 'completed',
      outcomeDetail: 'completed_with_denials',
    });
  });

  it('marks a thread awaiting-approval when a durable approval is pending', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/sessions/s1': { id: 's1', title: 'T', directory: '/p', created_at: '2026-11-16' },
        '/v1/sessions/s1/messages': [{ id: 1, role: 'user', content: 'edit' }],
        '/v1/sessions/s1/events': [],
        '/v1/sessions/s1/cli-approvals': [{ id: 'a1', tool_name: 'Edit', input_json: '{}', status: 'pending' }],
      }),
    });
    const snapshot = await bridge.readThread('s1');
    expect(snapshot?.thread.status).toBe('awaiting-approval');
    expect(snapshot?.events.some((event) => event.type === 'approval.requested')).toBe(true);
  });

  it('marks a thread running while an operation is active, so Focus can show Stop', async () => {
    for (const status of ['queued', 'running', 'cancelling']) {
      const bridge = createVeaselFocusBridge({
        baseUrl: 'http://veasel.test',
        fetch: fakeFetch({
          '/v1/sessions/s1': { id: 's1', title: 'T', directory: '/p', created_at: '2026-11-16' },
          '/v1/sessions/s1/messages': [],
          '/v1/sessions/s1/cli-approvals': [],
          '/v1/sessions/s1/operations': [{ id: 'op1', status }],
        }),
      });
      const snapshot = await bridge.readThread('s1');
      expect(snapshot?.thread.status, status).toBe('running');
    }
    const done = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/sessions/s1': { id: 's1', title: 'T', directory: '/p', created_at: '2026-11-16' },
        '/v1/sessions/s1/messages': [],
        '/v1/sessions/s1/cli-approvals': [],
        '/v1/sessions/s1/operations': [{ id: 'op1', status: 'completed' }],
      }),
    });
    expect((await done.readThread('s1'))?.thread.status).toBe('idle');
    for (const [opStatus, threadStatus] of [
      ['cancelled', 'interrupted'],
      ['failed', 'error'],
      ['uncertain', 'error'],
    ] as const) {
      const bridge = createVeaselFocusBridge({
        baseUrl: 'http://veasel.test',
        fetch: fakeFetch({
          '/v1/sessions/s1': { id: 's1', title: 'T', directory: '/p', created_at: '2026-11-16' },
          '/v1/sessions/s1/messages': [],
          '/v1/sessions/s1/cli-approvals': [],
          '/v1/sessions/s1/operations': [{ id: 'op1', status: opStatus }],
        }),
      });
      expect((await bridge.readThread('s1'))?.thread.status, opStatus).toBe(threadStatus);
    }
  });

  it('keeps awaiting-approval ahead of running when both apply', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/sessions/s1': { id: 's1', title: 'T', directory: '/p', created_at: '2026-11-16' },
        '/v1/sessions/s1/messages': [],
        '/v1/sessions/s1/cli-approvals': [{ id: 'a1', tool_name: 'Edit', input_json: '{}', status: 'pending' }],
        '/v1/sessions/s1/operations': [{ id: 'op1', status: 'running' }],
      }),
    });
    expect((await bridge.readThread('s1'))?.thread.status).toBe('awaiting-approval');
  });

  it('opens the turn for a pending approval so Focus can render the approval dialog', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/sessions/s1': { id: 's1', title: 'T', directory: '/p', created_at: '2026-11-16' },
        // The user message is persisted only when the turn ends, so a running turn has none yet.
        '/v1/sessions/s1/messages': [],
        '/v1/sessions/s1/cli-approvals': [{ id: 'a1', tool_name: 'Edit', input_json: '{}', status: 'pending' }],
      }),
    });
    const snapshot = await bridge.readThread('s1');
    const pending = pendingApproval(buildTimeline(snapshot?.events ?? [], {}));
    expect(pending?.approval?.state).toBe('pending');
  });

  it('puts a pending approval in the next turn when earlier turns are complete', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/sessions/s1': { id: 's1', title: 'T', directory: '/p', created_at: '2026-11-16' },
        '/v1/sessions/s1/messages': [
          { id: 1, role: 'user', content: 'first' },
          { id: 2, role: 'assistant', content: 'done' },
        ],
        '/v1/sessions/s1/cli-approvals': [{ id: 'a1', tool_name: 'Edit', input_json: '{}', status: 'pending' }],
      }),
    });
    const snapshot = await bridge.readThread('s1');
    const turns = buildTimeline(snapshot?.events ?? [], {});
    expect(turns.at(-1)?.turn).toBe(2);
    expect(pendingApproval(turns)?.approval?.state).toBe('pending');
  });

  it('asks for a refresh when a mid-turn approval appears and when it is decided', async () => {
    vi.useFakeTimers();
    try {
      let pending: unknown[] = [];
      let emit: (type: string, data: string) => void = () => {};
      const bridge = createVeaselFocusBridge({
        baseUrl: 'http://veasel.test',
        fetch: (async (input: string) => {
          if (input.endsWith('/cli-approvals')) return { ok: true, status: 200, json: async () => pending };
          return { ok: false, status: 404, json: async () => ({}) };
        }) as FetchLike,
        createEventStream: (_url, onEvent) => {
          emit = onEvent;
          return () => {};
        },
      });
      const updates: FocusLiveUpdate[] = [];
      const stop = bridge.onUpdate((update) => updates.push(update));
      emit('session.turn_started', JSON.stringify({ type: 'session.turn_started', session_id: 's1', data: {} }));
      await vi.advanceTimersByTimeAsync(1_100);
      expect(updates.filter((entry) => entry.kind === 'refresh')).toHaveLength(0);

      pending = [{ id: 'a1', tool_name: 'Edit', input_json: '{}', status: 'pending' }];
      await vi.advanceTimersByTimeAsync(1_100);
      expect(updates.filter((entry) => entry.kind === 'refresh')).toEqual([{ kind: 'refresh', threadId: 's1' }]);

      // Unchanged pending set: no further refresh. Decided (empty again): one more.
      await vi.advanceTimersByTimeAsync(2_100);
      expect(updates.filter((entry) => entry.kind === 'refresh')).toHaveLength(1);
      pending = [];
      await vi.advanceTimersByTimeAsync(1_100);
      expect(updates.filter((entry) => entry.kind === 'refresh')).toHaveLength(2);

      emit(
        'session.turn_completed',
        JSON.stringify({ type: 'session.turn_completed', session_id: 's1', data: { status: 'completed' } }),
      );
      pending = [{ id: 'a2', tool_name: 'Bash', input_json: '{}', status: 'pending' }];
      await vi.advanceTimersByTimeAsync(5_000);
      expect(updates.filter((entry) => entry.kind === 'refresh').length).toBeLessThanOrEqual(3);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('reports the backend connection lost and regained while a turn runs', async () => {
    vi.useFakeTimers();
    try {
      let answering = true;
      let emit: (type: string, data: string) => void = () => {};
      const bridge = createVeaselFocusBridge({
        baseUrl: 'http://veasel.test',
        fetch: (async (input: string) => {
          if (input.endsWith('/cli-approvals') && answering) return { ok: true, status: 200, json: async () => [] };
          return { ok: false, status: 502, json: async () => ({}) };
        }) as FetchLike,
        createEventStream: (_url, onEvent) => {
          emit = onEvent;
          return () => {};
        },
      });
      const updates: FocusLiveUpdate[] = [];
      const stop = bridge.onUpdate((update) => updates.push(update));
      emit('session.turn_started', JSON.stringify({ type: 'session.turn_started', session_id: 's1', data: {} }));
      await vi.advanceTimersByTimeAsync(1_100);
      expect(updates.filter((entry) => entry.kind === 'connection')).toHaveLength(0);

      // One failed poll is not yet "backend down"; the second consecutive one is.
      answering = false;
      await vi.advanceTimersByTimeAsync(1_100);
      expect(updates.filter((entry) => entry.kind === 'connection')).toHaveLength(0);
      await vi.advanceTimersByTimeAsync(1_100);
      expect(updates.filter((entry) => entry.kind === 'connection')).toEqual([
        { kind: 'connection', threadId: 's1', online: false },
      ]);

      answering = true;
      await vi.advanceTimersByTimeAsync(1_100);
      expect(updates.filter((entry) => entry.kind === 'connection')).toEqual([
        { kind: 'connection', threadId: 's1', online: false },
        { kind: 'connection', threadId: 's1', online: true },
      ]);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('starts watching on a delta when turn_started was missed, so a backend death is still reported', async () => {
    vi.useFakeTimers();
    try {
      let emit: (type: string, data: string) => void = () => {};
      const bridge = createVeaselFocusBridge({
        baseUrl: 'http://veasel.test',
        fetch: (async () => ({ ok: false, status: 502, json: async () => ({}) })) as FetchLike,
        createEventStream: (_url, onEvent) => {
          emit = onEvent;
          return () => {};
        },
      });
      const updates: FocusLiveUpdate[] = [];
      const stop = bridge.onUpdate((update) => updates.push(update));
      emit(
        'assistant.delta',
        JSON.stringify({ type: 'assistant.delta', session_id: 's1', data: { operation_id: 'op', delta: 'x' } }),
      );
      await vi.advanceTimersByTimeAsync(2_200);
      expect(updates.filter((entry) => entry.kind === 'connection')).toEqual([
        { kind: 'connection', threadId: 's1', online: false },
      ]);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('submits scoped allow-session and allow-project approvals via respond endpoint', async () => {
    const calls: Array<{ path: string; body: unknown }> = [];
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string, init?: { body?: string }) => {
        const path = input.replace('http://veasel.test', '');
        calls.push({ path, body: init?.body ? JSON.parse(init.body) : null });
        if (path === '/v1/sessions/s1/cli-approvals/a1/respond') {
          return { ok: true, status: 200, json: async () => ({ ok: true }) };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
      }) as FetchLike,
    });
    const sessionRes = await bridge.respondApproval('s1', 'a1', 'allow-session');
    const projectRes = await bridge.respondApproval('s1', 'a1', 'allow-project');
    expect(sessionRes.ok).toBe(true);
    expect(projectRes.ok).toBe(true);
    expect(calls).toEqual([
      { path: '/v1/sessions/s1/cli-approvals/a1/respond', body: { decision: 'approve', scope: 'session' } },
      { path: '/v1/sessions/s1/cli-approvals/a1/respond', body: { decision: 'approve', scope: 'project' } },
    ]);
  });

  it('reports provider auth as unknown instead of ready', async () => {
    const bridge = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: fakeFetch({}) });
    const providers = await bridge.providers();
    expect(providers).toHaveLength(7);
    expect(providers.map((provider) => provider.id)).toEqual([
      'claude',
      'codex',
      'opencode',
      'muse',
      'cursor-agent',
      'agy',
      'copilot-cli',
    ]);
    expect(providers.every((provider) => provider.auth === 'unknown')).toBe(true);
  });

  it('exposes launchable agy, copilot-cli, cursor-agent, and configured HTTP AI providers', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/providers/cli': [
          {
            id: 'agy',
            name: 'Antigravity CLI',
            exec: 'agy',
            protocol: 'acp',
            installed: true,
            version: '1.5.30',
            auth_probe_present: true,
            auth_state: 'probe-present',
            auth_method: '',
            account_mode: '',
            auth_error: '',
            permission_modes: ['ask', 'accept-edits', 'plan', 'bypass'],
            session_resume_verified: true,
            usage_reporting: 'adapter-reported',
            launchable: true,
          },
          {
            id: 'copilot-cli',
            name: 'GitHub Copilot CLI',
            exec: 'copilot',
            protocol: 'acp',
            installed: true,
            version: '0.0.400',
            auth_probe_present: true,
            auth_state: 'probe-present',
            auth_method: '',
            account_mode: '',
            auth_error: '',
            permission_modes: ['ask', 'bypass'],
            session_resume_verified: false,
            usage_reporting: 'not-published',
            launchable: true,
          },
          {
            id: 'cursor-agent',
            name: 'Cursor Agent',
            exec: 'cursor-agent',
            protocol: 'cursor-stream-json',
            installed: true,
            version: '2026.09.15-d2fe57e',
            auth_probe_present: true,
            auth_state: 'verified',
            auth_method: '',
            account_mode: '',
            auth_error: '',
            permission_modes: ['ask', 'plan', 'bypass'],
            session_resume_verified: false,
            usage_reporting: 'unknown',
            launchable: true,
          },
        ],
        '/v1/config/model': {
          active_provider: 'anthropic',
          configured_providers: ['anthropic', 'openrouter'],
          profiles: {
            anthropic: { model: 'claude-sonnet-4-5', base_url: 'https://api.anthropic.com', api_key_saved: true },
            openrouter: { model: 'openai/gpt-5', base_url: 'https://openrouter.ai/api/v1', api_key_saved: true },
          },
          providers: [
            { id: 'anthropic', name: 'Anthropic', requires_api_key: true },
            { id: 'openrouter', name: 'OpenRouter', requires_api_key: true },
          ],
        },
        '/v1/config/models?provider=anthropic': {
          provider: 'anthropic',
          models: [{ id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' }],
        },
      }),
    });

    const providers = await bridge.providers();
    const agy = providers.find((p) => p.id === 'agy');
    expect(agy?.installed).toBe(true);
    expect(agy?.capabilities.sessions).toBe(true);
    expect(agy?.launchBlocker).toBeNull();

    const copilot = providers.find((p) => p.id === 'copilot-cli');
    expect(copilot?.installed).toBe(true);
    expect(copilot?.capabilities.sessions).toBe(true);

    const cursor = providers.find((p) => p.id === 'cursor-agent');
    expect(cursor?.installed).toBe(true);
    expect(cursor?.auth).toBe('ready');
    expect(cursor?.capabilities.sessions).toBe(true);
    expect(cursor?.launchBlocker).toBeNull();

    const anthropic = providers.find((p) => p.id === 'anthropic');
    expect(anthropic?.category).toBe('http');
    expect(anthropic?.auth).toBe('ready');
    expect(anthropic?.capabilities.sessions).toBe(true);
    expect(anthropic?.models[0]?.id).toBe('claude-sonnet-4-5');

    const openrouter = providers.find((p) => p.id === 'openrouter');
    expect(openrouter?.category).toBe('http');
    expect(openrouter?.capabilities.sessions).toBe(true);
  });

  it('maps verified native sign-in while keeping file presence unverified', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/providers/cli': [
          {
            id: 'codex',
            name: 'OpenAI Codex',
            exec: 'codex',
            protocol: 'app-server',
            installed: true,
            version: 'codex-cli 0.169.0',
            auth_probe_present: true,
            auth_state: 'probe-present',
            auth_method: '',
            account_mode: '',
            auth_error: '',
            permission_modes: ['ask'],
            session_resume_verified: true,
            usage_reporting: 'not-published',
          },
          {
            id: 'opencode',
            name: 'OpenCode',
            exec: 'opencode',
            protocol: 'acp',
            installed: false,
            version: '',
            auth_probe_present: false,
            auth_state: 'probe-missing',
            auth_method: '',
            account_mode: '',
            auth_error: '',
            permission_modes: ['ask'],
            session_resume_verified: true,
            usage_reporting: 'adapter-reported',
          },
        ],
      }),
    });
    const providers = await bridge.providers();
    const codex = providers.find((provider) => provider.id === 'codex');
    expect(codex?.installed).toBe(true);
    expect(codex?.version).toBe('codex-cli 0.169.0');
    expect(codex?.auth).toBe('unknown');
    expect(codex?.capabilities.sessions).toBe(true);
    const opencode = providers.find((provider) => provider.id === 'opencode');
    expect(opencode?.auth).toBe('unknown');
    // ACP is a wired session protocol in the backend, installed or not.
    expect(opencode?.capabilities.sessions).toBe(true);
  });

  it('does not enable discovered Cursor ACP sessions until backend launch gate opens', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/providers/cli': [
          {
            id: 'cursor-agent',
            name: 'Cursor Agent',
            exec: 'cursor-agent',
            protocol: 'acp',
            installed: true,
            version: '2026.09.15-d2fe57e',
            auth_probe_present: true,
            auth_state: 'verified',
            auth_method: '',
            account_mode: '',
            auth_error: '',
            permission_modes: [],
            session_resume_verified: false,
            usage_reporting: 'unknown',
            launchable: false,
            launch_reason:
              'Cursor Agent is discovered but not launchable: authenticate(cursor_login) and permission responses are unverified.',
          },
        ],
      }),
    });
    const cursor = (await bridge.providers()).find((provider) => provider.id === 'cursor-agent');
    expect(cursor?.installed).toBe(true);
    expect(cursor?.auth).toBe('ready');
    expect(cursor?.capabilities.sessions).toBe(false);
    expect(cursor?.launchBlocker).toContain('authenticate(cursor_login)');
  });

  it('shows a provider-reported Claude.ai login without exposing account identity', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: fakeFetch({
        '/v1/providers/cli': [
          {
            id: 'claude-code',
            name: 'Claude Code',
            exec: 'claude',
            protocol: 'stream-json',
            installed: true,
            version: '2.1.330',
            auth_probe_present: true,
            auth_state: 'verified',
            auth_method: 'claude.ai',
            account_mode: 'max',
            auth_error: '',
            permission_modes: ['ask', 'accept-edits'],
            session_resume_verified: true,
            usage_reporting: 'adapter-reported',
          },
        ],
      }),
    });
    const claude = (await bridge.providers()).find((provider) => provider.id === 'claude');
    expect(claude?.auth).toBe('ready');
    expect(claude?.authDetail).toContain('Signed in with Claude.ai · MAX plan');
    expect(claude?.authDetail).toContain('Quota is not reported');
  });
});

describe('veasel Focus bridge session preferences (server-persisted)', () => {
  type Call = { method: string; path: string; body: unknown };

  /** A tiny in-memory Veasel server: the single source of truth for choices. */
  function fakeServer(initial: Record<string, unknown> = {}) {
    const calls: Call[] = [];
    let session: Record<string, unknown> = {
      id: 's1',
      title: 'T',
      directory: '/p',
      created_at: '2026-11-16',
      preferred_provider: '',
      preferred_model: '',
      permission_mode: 'ask',
      prefs_version: 0,
      last_provider: '',
      last_model: '',
      ...initial,
    };
    const fetch: FetchLike = async (input, init) => {
      const path = input.replace('http://veasel.test', '');
      const method = init?.method ?? 'GET';
      const body = init?.body ? JSON.parse(String(init.body)) : undefined;
      calls.push({ method, path, body });
      if (path === '/v1/sessions' && method === 'POST') {
        session = {
          ...session,
          preferred_provider: body.preferred_provider ?? '',
          preferred_model: body.preferred_model ?? '',
          permission_mode: body.permission_mode ?? 'ask',
        };
        return { ok: true, status: 201, json: async () => session };
      }
      if (path === '/v1/sessions/s1' && method === 'GET') {
        return { ok: true, status: 200, json: async () => session };
      }
      if (path === '/v1/sessions/s1' && method === 'PATCH') {
        if (body.expected_prefs_version !== session.prefs_version) {
          return {
            ok: false,
            status: 409,
            json: async () => ({
              error: 'Session preferences changed; reload and retry.',
              code: 'prefs_version_conflict',
              session,
            }),
          };
        }
        session = {
          ...session,
          ...(body.preferred_provider !== undefined ? { preferred_provider: body.preferred_provider } : {}),
          ...(body.preferred_model !== undefined ? { preferred_model: body.preferred_model } : {}),
          ...(body.permission_mode !== undefined ? { permission_mode: body.permission_mode } : {}),
          ...(body.title !== undefined ? { title: body.title } : {}),
          prefs_version: (session.prefs_version as number) + 1,
        };
        return { ok: true, status: 200, json: async () => session };
      }
      if (path === '/v1/sessions' && method === 'GET') {
        return { ok: true, status: 200, json: async () => [session] };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    };
    return { fetch, calls };
  }

  it('creates the session with its choices on the server instead of a client-only map', async () => {
    const server = fakeServer();
    const bridge = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: server.fetch });
    const created = await bridge.createThread({
      cwd: '/p',
      projectName: 'p',
      provider: 'codex',
      model: null,
      permissionMode: 'plan',
    });
    expect(created.ok).toBe(true);
    const create = server.calls.find((call) => call.method === 'POST' && call.path === '/v1/sessions');
    expect(create?.body).toMatchObject({ preferred_provider: 'codex', permission_mode: 'plan' });
    expect(create?.body).not.toHaveProperty('confirm_bypass');
    if (created.ok) {
      expect(created.value.provider).toBe('codex');
      expect(created.value.permissionMode).toBe('plan');
    }
  });

  it('sends turns with Prefer: respond-async so a turn waiting on an approval cannot block the request', async () => {
    // Without it the POST blocks until the turn ends, but a turn that is
    // waiting for the user's approval cannot end: Focus would sit on
    // "Starting…" and never surface the approval (the TUI already sends it).
    const headersSeen: Array<{ path: string; headers: Record<string, string> }> = [];
    const doFetch: FetchLike = async (input: string, init?: RequestInit) => {
      const path = input.replace('http://veasel.test', '');
      headersSeen.push({ path, headers: { ...((init?.headers as Record<string, string>) ?? {}) } });
      if (path === '/v1/sessions') {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 's1', title: 'T', directory: '/p', created_at: '2026-11-16' }),
        };
      }
      return { ok: true, status: 202, json: async () => ({ operation_id: 'op1' }) };
    };
    const bridge = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: doFetch });
    const created = await bridge.createThread({
      cwd: '/p',
      projectName: 'p',
      provider: 'claude',
      model: null,
      permissionMode: 'ask',
    });
    expect(created.ok).toBe(true);
    const outcome = await bridge.send('s1', 'fix it');
    expect(outcome.ok).toBe(true);
    const post = headersSeen.find((entry) => entry.path === '/v1/sessions/s1/messages');
    expect(post?.headers.Prefer).toBe('respond-async');
  });

  it('survives a reload: a brand-new bridge reads the same choices back from the server', async () => {
    const server = fakeServer();
    const first = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: server.fetch });
    await first.createThread({
      cwd: '/p',
      projectName: 'p',
      provider: 'claude',
      model: 'claude-sonnet-5',
      permissionMode: 'accept-edits',
    });
    const reloaded = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: server.fetch });
    const threads = await reloaded.listThreads();
    expect(threads[0]).toMatchObject({ provider: 'claude', model: 'claude-sonnet-5', permissionMode: 'accept-edits' });
    const snapshot = await reloaded.readThread('s1');
    expect(snapshot?.thread).toMatchObject({
      provider: 'claude',
      model: 'claude-sonnet-5',
      permissionMode: 'accept-edits',
    });
  });

  it('shows the truthful last-executed model separately from the preference', async () => {
    const server = fakeServer({
      preferred_provider: 'codex',
      last_provider: 'claude-code',
      last_model: 'claude-sonnet-5',
    });
    const bridge = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: server.fetch });
    const snapshot = await bridge.readThread('s1');
    expect(snapshot?.thread.provider).toBe('codex');
    expect(snapshot?.thread.model).toBeNull();
    expect(snapshot?.thread.resolvedModel).toBe('claude-sonnet-5');
  });

  it('sends only the prompt: the server resolves turn > session > default', async () => {
    const server = fakeServer({ preferred_provider: 'codex', permission_mode: 'plan' });
    const bridge = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: server.fetch });
    const outcome = await bridge.send('s1', 'fix it');
    expect(outcome.ok).toBe(true);
    const message = server.calls.find((call) => call.path === '/v1/sessions/s1/messages');
    expect(message?.body).toEqual({ content: 'fix it' });
  });

  it('updates choices with the expected prefs_version read from the server', async () => {
    const server = fakeServer({ prefs_version: 4 });
    const bridge = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: server.fetch });
    const updated = await bridge.updateThread('s1', { permissionMode: 'accept-edits' });
    expect(updated.ok).toBe(true);
    const patch = server.calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).toEqual({ permission_mode: 'accept-edits', expected_prefs_version: 4 });
  });

  it('does not clobber the title when only a choice changes', async () => {
    const server = fakeServer();
    const bridge = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: server.fetch });
    await bridge.updateThread('s1', { model: null, permissionMode: 'ask' });
    const patch = server.calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).not.toHaveProperty('title');
  });

  it('surfaces a version conflict honestly instead of applying a stale choice', async () => {
    const server = fakeServer({ prefs_version: 1 });
    // A concurrent writer (the TUI) bumps the version between read and patch.
    const racing: FetchLike = async (input, init) => {
      if ((init?.method ?? 'GET') === 'PATCH') {
        const body = JSON.parse(String(init?.body));
        body.expected_prefs_version = 0;
        return server.fetch(input, { ...init, body: JSON.stringify(body) });
      }
      return server.fetch(input, init);
    };
    const bridge = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: racing });
    const outcome = await bridge.updateThread('s1', { permissionMode: 'plan' });
    expect(outcome.ok).toBe(false);
    if (!outcome.ok) expect(outcome.error).toContain('changed');
  });

  it('only asks the server to confirm bypass when the user chose bypass explicitly', async () => {
    const server = fakeServer();
    const bridge = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: server.fetch });
    await bridge.updateThread('s1', { permissionMode: 'bypass' });
    const patch = server.calls.find((call) => call.method === 'PATCH');
    expect(patch?.body).toMatchObject({ permission_mode: 'bypass', confirm_bypass: true });
    const other = fakeServer();
    const calm = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: other.fetch });
    await calm.updateThread('s1', { permissionMode: 'plan' });
    expect(other.calls.find((call) => call.method === 'PATCH')?.body).not.toHaveProperty('confirm_bypass');
  });
});

const sseFetch: FetchLike = async () => ({ ok: true, status: 200, json: async () => ({}) });

describe('veasel SSE live updates', () => {
  it('maps assistant deltas and turn completions, ignores everything else', () => {
    const delta = veaselEventToLiveUpdate({
      id: 7,
      type: 'assistant.delta',
      session_id: 's1',
      created_at: '2026-11-16T00:00:00Z',
      data: { operation_id: 'op-1', delta: 'hel' },
    });
    expect(delta).toEqual({
      kind: 'delta',
      threadId: 's1',
      itemId: 'op-1',
      channel: 'assistant',
      text: 'hel',
    });
    const done = veaselEventToLiveUpdate({
      id: 9,
      type: 'session.turn_completed',
      session_id: 's1',
      created_at: '2026-11-16T00:01:00Z',
      data: { operation_id: 'op-1', status: 'completed', usage_reported: true, input_tokens: 10, output_tokens: 5 },
    });
    expect(done?.kind).toBe('event');
    if (done?.kind === 'event' && done.event.type === 'turn.finished') {
      expect(done.event.outcome).toBe('completed');
      expect(done.event.usage?.inputTokens).toBe(10);
      expect(done.event.usage?.costUsd).toBeNull();
    }
    for (const type of ['session.turn_started', 'session.turn_queued']) {
      expect(veaselEventToLiveUpdate({ id: 8, type, session_id: 's1', data: { operation_id: 'op-1' } })).toEqual({
        kind: 'status',
        threadId: 's1',
        status: 'running',
      });
    }
    expect(veaselEventToLiveUpdate({ id: 1, type: 'heartbeat', session_id: 's1', data: {} })).toBeNull();
    expect(veaselEventToLiveUpdate({ id: 2, type: 'assistant.delta', session_id: 's1', data: {} })).toBeNull();
  });

  it('delivers mapped updates through onUpdate and unsubscribes cleanly', async () => {
    const stream: { handler: ((type: string, data: string) => void) | null } = { handler: null };
    let closed = false;
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: sseFetch,
      createEventStream: (_url, onEvent) => {
        stream.handler = onEvent;
        return () => {
          closed = true;
        };
      },
    });
    const updates: FocusLiveUpdate[] = [];
    const unsubscribe = bridge.onUpdate((update) => updates.push(update));
    stream.handler?.(
      'assistant.delta',
      JSON.stringify({
        id: 3,
        type: 'assistant.delta',
        session_id: 's9',
        created_at: '',
        data: { operation_id: 'op', delta: 'x' },
      }),
    );
    expect(updates).toHaveLength(1);
    expect(updates[0]?.kind).toBe('delta');
    unsubscribe();
    expect(closed).toBe(true);
  });

  it('stays an honest no-op without an event stream factory', () => {
    const bridge = createVeaselFocusBridge({ baseUrl: 'http://veasel.test', fetch: sseFetch });
    const unsubscribe = bridge.onUpdate(() => {
      throw new Error('must not fire');
    });
    expect(typeof unsubscribe).toBe('function');
    unsubscribe();
  });
});

describe('veasel turn outcomes (honest finish events)', () => {
  const finished = (data: Record<string, unknown>) =>
    veaselEventToLiveUpdate({ id: 9, type: 'session.turn_completed', session_id: 's1', data });

  it('keeps a partial turn visible as partial, with what was applied', () => {
    const update = finished({
      status: 'failed',
      outcome: 'partial',
      error: 'The turn stopped before it finished. Already applied: Edit math.js. These changes are not verified.',
    });
    expect(update?.kind).toBe('event');
    if (update?.kind === 'event' && update.event.type === 'turn.finished') {
      expect(update.event.outcome).toBe('failed');
      expect(update.event.outcomeDetail).toBe('partial');
      expect(update.event.detail).toContain('Edit math.js');
    }
  });

  it('marks a completed turn with denied approvals and keeps the summary', () => {
    const update = finished({
      status: 'completed',
      outcome: 'completed_with_denials',
      error: 'Approvals: 1 expired (Bash). Applied: Edit math.js. These changes are not verified.',
    });
    if (update?.kind === 'event' && update.event.type === 'turn.finished') {
      expect(update.event.outcome).toBe('completed');
      expect(update.event.outcomeDetail).toBe('completed_with_denials');
      expect(update.event.detail).toContain('expired');
    }
  });

  it('shows applied-but-unverified work on a clean completion', () => {
    const update = finished({
      status: 'completed',
      outcome: 'completed',
      error: 'Applied: Edit math.js. Not verified.',
    });
    if (update?.kind === 'event' && update.event.type === 'turn.finished') {
      expect(update.event.outcome).toBe('completed');
      expect(update.event.outcomeDetail).toBeUndefined();
      expect(update.event.detail).toContain('Applied');
    }
  });

  it('maps an uncertain outcome without claiming success or failure', () => {
    const update = finished({ status: 'uncertain', outcome: 'uncertain', error: 'The server stopped.' });
    if (update?.kind === 'event' && update.event.type === 'turn.finished') {
      expect(update.event.outcome).toBe('interrupted');
      expect(update.event.outcomeDetail).toBe('uncertain');
    }
  });

  it('still maps older servers that send no outcome', () => {
    const update = finished({ status: 'failed', error: 'The assistant turn failed.' });
    if (update?.kind === 'event' && update.event.type === 'turn.finished') {
      expect(update.event.outcome).toBe('failed');
      expect(update.event.outcomeDetail).toBeUndefined();
    }
  });

  it('refreshes durable history if the turn-completed SSE frame is missed', async () => {
    vi.useFakeTimers();
    try {
      let status = 'running';
      let emit: (type: string, data: string) => void = () => {};
      const bridge = createVeaselFocusBridge({
        baseUrl: 'http://veasel.test',
        fetch: (async (input: string) => {
          if (input.endsWith('/cli-approvals')) return { ok: true, status: 200, json: async () => [] };
          if (input.endsWith('/operations'))
            return { ok: true, status: 200, json: async () => [{ id: 'op1', status }] };
          return { ok: false, status: 404, json: async () => ({}) };
        }) as FetchLike,
        createEventStream: (_url, onEvent) => {
          emit = onEvent;
          return () => {};
        },
      });
      const updates: FocusLiveUpdate[] = [];
      const stop = bridge.onUpdate((update) => updates.push(update));
      emit(
        'session.turn_started',
        JSON.stringify({ type: 'session.turn_started', session_id: 's1', data: { operation_id: 'op1' } }),
      );
      await vi.advanceTimersByTimeAsync(0);
      expect(updates.filter((entry) => entry.kind === 'refresh')).toHaveLength(0);

      status = 'completed';
      await vi.advanceTimersByTimeAsync(1_100);
      expect(updates.filter((entry) => entry.kind === 'refresh')).toEqual([{ kind: 'refresh', threadId: 's1' }]);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('veasel Library bridge HTTP behavior', () => {
  it('reads curated Library entries, managed plugin links, and active plugins', async () => {
    const seenPaths: string[] = [];
    const bridge = createVeaselLibraryBridge({
      baseUrl: 'http://veasel.test/',
      fetch: (async (input: string) => {
        const path = input.replace('http://veasel.test', '');
        seenPaths.push(path);
        if (path === '/v1/plugins/library') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              name: 'veasel-bundled',
              entries: [
                {
                  id: 'veasel-essentials',
                  version: '0.1.0',
                  license: 'MIT',
                  trust: 'first-party',
                  review: 'approved',
                  installable: true,
                  installable_reason: '',
                  opt_in_required: false,
                  permissions_summary: 'shell=false network=false mcp=none hooks=none dangerous_permissions=none',
                  installed: true,
                  review_provenance_valid: true,
                },
              ],
            }),
          };
        }
        if (path === '/v1/plugins/links') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              links: [
                {
                  name: 'veasel-essentials',
                  path: '/opt/plugins/veasel-essentials',
                  version: '0.1.0',
                  description: 'Essential skills.',
                  display_name: 'Veasel Essentials',
                  skill_count: 2,
                  mcp_server_count: 0,
                },
              ],
              diagnostics: [],
            }),
          };
        }
        if (path === '/v1/plugins?directory=%2Fws%2Fapp') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ plugins: [], diagnostics: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
      }) as FetchLike,
    });

    const catalog = await bridge.listLibrary();
    expect(catalog.name).toBe('veasel-bundled');
    expect(catalog.entries[0]?.review_provenance_valid).toBe(true);

    const links = await bridge.listPluginLinks();
    expect(links.links[0]?.display_name).toBe('Veasel Essentials');

    await bridge.listPlugins('/ws/app');
    expect(seenPaths).toEqual(['/v1/plugins/library', '/v1/plugins/links', '/v1/plugins?directory=%2Fws%2Fapp']);
  });

  it('installs, removes, and links plugins with explicit opt-in flags and error propagation', async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    const bridge = createVeaselLibraryBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string, init?: RequestInit) => {
        const path = input.replace('http://veasel.test', '');
        const method = init?.method ?? 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        calls.push({ method, path, body });
        if (method === 'POST' && path === '/v1/plugins/library/community%2Fone/install') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              name: 'community/one',
              path: '/cache/community-one',
              skill_count: 1,
              mcp_server_count: 1,
            }),
          };
        }
        if (method === 'DELETE' && path === '/v1/plugins/library/community%2Fone') {
          return { ok: true, status: 200, json: async () => ({ removed: 'community/one' }) };
        }
        if (method === 'POST' && path === '/v1/plugins/links') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ name: 'local-pack', path: '/tmp/local-pack', skill_count: 1, mcp_server_count: 0 }),
          };
        }
        if (method === 'DELETE' && path === '/v1/plugins/links/local-pack') {
          return { ok: true, status: 200, json: async () => ({ removed: 'local-pack' }) };
        }
        return { ok: false, status: 500, json: async () => ({ error: 'no library catalog is configured or bundled' }) };
      }) as FetchLike,
    });

    const installed = await bridge.installLibraryEntry('community/one', {
      allow_community: true,
      accept_dangerous: true,
      update: false,
    });
    expect(installed.name).toBe('community/one');
    expect(calls[0]).toEqual({
      method: 'POST',
      path: '/v1/plugins/library/community%2Fone/install',
      body: { allow_community: true, accept_dangerous: true, update: false },
    });

    await expect(bridge.removeLibraryEntry('community/one')).resolves.toEqual({ removed: 'community/one' });
    await expect(bridge.addPluginLink('/tmp/local-pack', true)).resolves.toMatchObject({ name: 'local-pack' });
    await expect(bridge.removePluginLink('local-pack')).resolves.toEqual({ removed: 'local-pack' });
    await expect(bridge.listLibrary()).rejects.toThrow('no library catalog is configured or bundled');
  });
});

describe('veasel Focus bridge M2 steering, tree, fork, rewind, worktree, subagents, skills & files', () => {
  it('supports steer, listSteer, forkThread, rewindThread (including 400/409 status), and getThreadTree', async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string, init?: RequestInit) => {
        const path = input.replace('http://veasel.test', '');
        const method = init?.method ?? 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        calls.push({ method, path, body });
        if (path === '/v1/sessions/s1/steer' && method === 'POST') {
          return {
            ok: true,
            status: 202,
            json: async () => ({
              ok: true,
              session_id: 's1',
              supports_mid_run_steer: true,
              pending_count: 1,
              directive: {
                id: 'st-1',
                session_id: 's1',
                author: 'operator',
                priority: 'high',
                directive: body.directive,
                status: 'queued',
                delivery_channel: 'v_native',
                created_at: '2026-12-17T00:00:00Z',
              },
            }),
          };
        }
        if (path === '/v1/sessions/s1/steer' && method === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              session_id: 's1',
              supports_mid_run_steer: true,
              directives: [],
              pending_count: 0,
            }),
          };
        }
        if (path === '/v1/sessions/s1/fork' && method === 'POST') {
          return {
            ok: true,
            status: 201,
            json: async () => ({
              id: 's1-fork',
              title: 'T [turn-1]',
              directory: '/ws',
              created_at: '2026-12-17T00:01:00Z',
              parent_session_id: 's1',
              parent_turn_index: body.turn_index,
            }),
          };
        }
        if (path === '/v1/sessions/s1/tree' && method === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              root_session_id: 's1',
              current_session_id: 's1',
              total_nodes: 1,
              ancestors: [],
              root: {
                id: 's1',
                title: 'T',
                directory: '/ws',
                created_at: '2026-12-17T00:00:00Z',
                parent_session_id: '',
                parent_turn_index: 0,
                branch_label: '',
                turn_count: 2,
                status: 'idle',
                checkpoint_id: '',
                checkpoint_ids: ['cp-1'],
                checkpoints: [{ turn_index: 2, checkpoint_id: 'cp-1', label: 't1', created_at: '2026-12-17' }],
                depth: 0,
                is_current: true,
                children: [],
              },
            }),
          };
        }
        if (path === '/v1/sessions/s1/rewind' && method === 'POST') {
          if (body.restore_checkpoint && body.turn_index === 99) {
            return {
              ok: false,
              status: 400,
              json: async () => ({ error: 'no shadow checkpoint recorded for turn_index 99' }),
            };
          }
          if (body.turn_index === 88) {
            return {
              ok: false,
              status: 409,
              json: async () => ({ error: 'cannot rewind session while an operation is active' }),
            };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              session_id: 's1',
              previous_turn_count: 4,
              rewound_turn_count: body.turn_index,
              removed_messages: 2,
              checkpoint_restored: Boolean(body.restore_checkpoint),
              restored_checkpoint_id: 'cp-1',
              safety_checkpoint_id: 'cp-safety',
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
      }) as FetchLike,
    });

    const steerRes = await bridge.steer?.('s1', 'Focus on unit tests');
    expect(steerRes).toMatchObject({ ok: true, value: { pending_count: 1, supports_mid_run_steer: true } });

    const listRes = await bridge.listSteer?.('s1');
    expect(listRes).toMatchObject({ ok: true, value: { session_id: 's1' } });

    const treeRes = await bridge.getThreadTree?.('s1');
    expect(treeRes).toMatchObject({ ok: true, value: { root_session_id: 's1', root: { turn_count: 2 } } });

    const forkRes = await bridge.forkThread?.('s1', { turn_index: 2, label: 'turn-1' });
    expect(forkRes).toMatchObject({ ok: true, value: { id: 's1-fork', parentSessionId: 's1', parentTurnIndex: 2 } });

    const rewindMissingCp = await bridge.rewindThread?.('s1', { turn_index: 99, restore_checkpoint: true });
    expect(rewindMissingCp).toEqual({
      ok: false,
      status: 400,
      error: 'no shadow checkpoint recorded for turn_index 99',
    });

    const rewindConflict = await bridge.rewindThread?.('s1', { turn_index: 88, restore_checkpoint: false });
    expect(rewindConflict).toEqual({
      ok: false,
      status: 409,
      error: 'cannot rewind session while an operation is active',
    });

    const rewindOk = await bridge.rewindThread?.('s1', {
      turn_index: 2,
      checkpoint_id: 'cp-1',
      restore_checkpoint: true,
    });
    expect(rewindOk).toMatchObject({ ok: true, value: { rewound_turn_count: 2, checkpoint_restored: true } });
    expect(calls.some((c) => c.path === '/v1/sessions/s1/steer' && c.method === 'POST')).toBe(true);
  });

  it('supports createWorktree, subagents, listSkills, and listWorkspaceFiles', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string, init?: RequestInit) => {
        const path = input.replace('http://veasel.test', '');
        const method = init?.method ?? 'GET';
        if (path === '/v1/sessions/s1/workspace/git/worktrees' && method === 'POST') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              path: '/ws/repo-feat',
              branch: 'feat/x',
              locked: false,
              missing: false,
              is_main: false,
            }),
          };
        }
        if (path === '/v1/sessions/s1/subagents' && method === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => [{ id: 'run-1', agent_id: 'explorer', status: 'running' }],
          };
        }
        if (path === '/v1/sessions/s1/subagents/run-1/cancel' && method === 'POST') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ id: 'run-1', agent_id: 'explorer', status: 'cancelling' }),
          };
        }
        if (path === '/v1/sessions/s1/subagents/run-1/integrate' && method === 'POST') {
          return { ok: true, status: 200, json: async () => ({ ok: true, proposals: 1 }) };
        }
        if (path.startsWith('/v1/skills') && method === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ skills: [{ key: 'user/tdd', name: 'tdd', description: 'TDD' }] }),
          };
        }
        if (path === '/v1/sessions/s1/workspace/files' && method === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ files: ['src/app.ts', 'README.md'], truncated: false }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
      }) as FetchLike,
    });

    expect(await bridge.createWorktree?.('s1', { path: '/ws/repo-feat', new_branch: 'feat/x' })).toMatchObject({
      ok: true,
      value: { path: '/ws/repo-feat', branch: 'feat/x' },
    });
    expect(await bridge.listSubagents?.('s1')).toMatchObject({ ok: true, value: [{ id: 'run-1' }] });
    expect(await bridge.cancelSubagent?.('s1', 'run-1')).toMatchObject({ ok: true, value: { status: 'cancelling' } });
    expect(await bridge.integrateSubagent?.('s1', 'run-1')).toMatchObject({ ok: true, value: { proposals: 1 } });
    expect(await bridge.listSkills?.('/ws/repo')).toMatchObject({ ok: true, value: [{ name: 'tdd' }] });
    expect(await bridge.listWorkspaceFiles?.('s1')).toMatchObject({ ok: true, value: ['src/app.ts', 'README.md'] });
  });

  it('rejects null or non-object JSON payloads in steer and listSteer', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async () => ({ ok: true, status: 200, json: async () => null })) as FetchLike,
    });
    const steerNull = await bridge.steer?.('s1', 'do work');
    expect(steerNull).toMatchObject({ ok: false, error: 'Invalid steering response from server.' });
    const listNull = await bridge.listSteer?.('s1');
    expect(listNull).toMatchObject({ ok: false, error: 'Invalid steering queue response from server.' });
  });

  it('supports mid-thread provider switching, approval rule revocation, gitCompare, gitPush, and gitCreatePr', async () => {
    const requests: Array<{ method: string; path: string; body?: unknown }> = [];
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string, init?: { method?: string; body?: string }) => {
        const path = input.replace('http://veasel.test', '');
        const method = init?.method ?? 'GET';
        const body = init?.body ? JSON.parse(init.body) : undefined;
        requests.push({ method, path, body });
        if (path === '/v1/sessions/s1' && method === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: 's1',
              title: 'Session',
              preferred_provider: 'claude',
              preferred_model: 'sonnet',
              prefs_version: 3,
              status: 'idle',
              created_at: '2026-01-01T00:00:00Z',
              updated_at: '2026-01-01T00:00:00Z',
            }),
          };
        }
        if (path === '/v1/sessions/s1' && method === 'PATCH') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: 's1',
              title: 'Session',
              preferred_provider: 'codex',
              preferred_model: 'o3',
              prefs_version: 4,
              status: 'idle',
              created_at: '2026-01-01T00:00:00Z',
              updated_at: '2026-01-01T00:00:01Z',
            }),
          };
        }
        if (path === '/v1/sessions/s1/approval-rules' && method === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              rules: [
                {
                  id: 'r1',
                  scope_kind: 'session',
                  scope_id: 's1',
                  tool_name: 'Bash',
                  created_at: '2026-01-01T00:00:00Z',
                },
              ],
            }),
          };
        }
        if (path === '/v1/approval-rules/r1' && method === 'DELETE') {
          return { ok: true, status: 200, json: async () => ({ ok: true }) };
        }
        if (path.startsWith('/v1/sessions/s1/workspace/git/compare') && method === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              base: 'main',
              head: 'feat/m2',
              mode: 'three',
              ahead: 2,
              behind: 1,
              files: [{ path: 'src/a.ts', status: 'M' }],
              commits: [{ hash: 'abc', short: 'abc', subject: 'work', author: 'dev', date: '2026-01-01' }],
            }),
          };
        }
        if (path === '/v1/sessions/s1/workspace/git/push' && method === 'POST') {
          const parsedBody = body as Record<string, unknown> | undefined;
          if (!parsedBody?.confirm_push_hooks) {
            return {
              ok: false,
              status: 400,
              json: async () => ({ error: 'push_hooks_confirmation_required: repository defines a pre-push hook' }),
            };
          }
          return { ok: true, status: 200, json: async () => ({ ok: true, remote: 'origin', branch: 'feat/m2' }) };
        }
        if (path === '/v1/sessions/s1/workspace/git/pr' && method === 'POST') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              title: 'feat: m2',
              base: 'main',
              head: 'feat/m2',
              draft: false,
              number: 42,
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
      }) as FetchLike,
    });

    const patched = await bridge.updateThread('s1', { provider: 'codex', model: 'o3' });
    expect(patched.ok).toBe(true);
    if (patched.ok) {
      expect(patched.value.provider).toBe('codex');
      expect(patched.value.model).toBe('o3');
    }
    expect(requests.find((r) => r.method === 'PATCH')?.body).toEqual({
      expected_prefs_version: 3,
      preferred_provider: 'codex',
      preferred_model: 'o3',
    });

    const rules = await bridge.listApprovalRules?.('s1');
    expect(rules).toMatchObject({ ok: true, value: [{ id: 'r1', tool: 'Bash', scope_kind: 'session' }] });
    expect(await bridge.revokeApprovalRule?.('s1', 'r1')).toEqual({ ok: true, value: true });

    const cmp = await bridge.gitCompare?.('s1', 'main', 'feat/m2', 'three');
    expect(cmp).toMatchObject({ ok: true, value: { ahead: 2, behind: 1 } });

    const pushNeedsConfirm = await bridge.gitPush?.('s1', { remote: 'origin', branch: 'feat/m2' });
    expect(pushNeedsConfirm).toMatchObject({
      ok: true,
      value: { ok: false, requiresConfirmation: true, confirmationKind: 'push_hooks' },
    });

    const pushed = await bridge.gitPush?.('s1', { remote: 'origin', branch: 'feat/m2', confirmPushHooks: true });
    expect(pushed).toMatchObject({ ok: true, value: { ok: true, branch: 'feat/m2' } });

    const pr = await bridge.gitCreatePr?.('s1', { title: 'feat: m2', body: 'Details', base: 'main', draft: false });
    expect(pr).toMatchObject({ ok: true, value: { ok: true, number: 42 } });
  });
});

describe('veasel bridge multi-toolkit scoping and specialist agents', () => {
  it('supports scoped addPluginLink, updatePluginLinkScope, and listPluginAgents', async () => {
    const calls: Array<{ method: string; path: string; body: unknown }> = [];
    const bridge = createVeaselLibraryBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string, init?: RequestInit) => {
        const path = input.replace('http://veasel.test', '');
        const method = init?.method ?? 'GET';
        const body = init?.body ? JSON.parse(String(init.body)) : null;
        calls.push({ method, path, body });
        if (path === '/v1/plugins/links' && method === 'POST') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              name: 'nanlabs-agents',
              path: '/tmp/nanlabs-agents',
              skill_count: 2,
              mcp_server_count: 0,
              agent_count: 18,
              scope: { scope: 'group', group_ids: ['client-engineering'] },
            }),
          };
        }
        if (path === '/v1/plugins/links/nanlabs-agents/scope' && method === 'PATCH') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              name: 'nanlabs-agents',
              path: '/tmp/nanlabs-agents',
              skill_count: 2,
              mcp_server_count: 0,
              agent_count: 18,
              scope: { scope: 'project', project_ids: ['nanlabs'] },
            }),
          };
        }
        if (path.startsWith('/v1/plugins/agents') && method === 'GET') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              ok: true,
              directory: '/ws/nanlabs',
              agents: [
                {
                  id: 'nanlabs-agents/nanlabs-architect',
                  plugin_name: 'nanlabs-agents',
                  name: 'nanlabs-architect',
                  description: 'Architecture specialist',
                  scope: { scope: 'group', group_ids: ['client-engineering'] },
                  enabled: true,
                },
              ],
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
      }) as FetchLike,
    });

    const linked = await bridge.addPluginLink('/tmp/nanlabs-agents', true, {
      scope: 'group',
      group_ids: ['client-engineering'],
    });
    expect(linked.agent_count).toBe(18);

    const patched = await bridge.updatePluginLinkScope?.('nanlabs-agents', {
      scope: 'project',
      project_ids: ['nanlabs'],
    });
    expect(patched?.scope?.scope).toBe('project');

    const agents = await bridge.listPluginAgents?.('/ws/nanlabs');
    expect(agents?.agents[0]?.id).toBe('nanlabs-agents/nanlabs-architect');

    expect(calls).toEqual([
      {
        method: 'POST',
        path: '/v1/plugins/links',
        body: { path: '/tmp/nanlabs-agents', replace: true, scope: 'group', group_ids: ['client-engineering'] },
      },
      {
        method: 'PATCH',
        path: '/v1/plugins/links/nanlabs-agents/scope',
        body: { scope: 'project', group_ids: [], project_ids: ['nanlabs'], require_social_enabled: false },
      },
      {
        method: 'GET',
        path: '/v1/plugins/agents?directory=%2Fws%2Fnanlabs',
        body: null,
      },
    ]);
  });

  it('forwards pluginAgent, systemPrompt, and skills on createThread when provided', async () => {
    const requests: Array<{ path: string; body: unknown }> = [];
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string, init?: RequestInit) => {
        requests.push({
          path: input.replace('http://veasel.test', ''),
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        return {
          ok: true,
          status: 201,
          json: async () => ({
            id: 's_spec',
            title: 'Specialist',
            directory: '/ws',
            created_at: '2026-12-19T00:00:00Z',
          }),
        };
      }) as FetchLike,
    });

    await bridge.createThread({
      cwd: '/ws',
      projectName: 'nanlabs',
      provider: 'claude',
      model: null,
      permissionMode: 'ask',
      title: 'Architecture audit',
      pluginAgent: 'nanlabs-agents/nanlabs-architect',
    });

    await bridge.createThread({
      cwd: '/ws',
      projectName: 'veasel',
      provider: 'claude',
      model: null,
      permissionMode: 'ask',
      title: 'Preset session',
      systemPrompt: 'Focus on verification.',
      skills: ['agent-toolkit-core/triage'],
    });

    expect(requests[0]?.body).toMatchObject({
      plugin_agent: 'nanlabs-agents/nanlabs-architect',
    });
    expect(requests[0]?.body).not.toHaveProperty('system_prompt');
    expect(requests[1]?.body).toMatchObject({
      system_prompt: 'Focus on verification.',
      skills: ['agent-toolkit-core/triage'],
    });
    expect(requests[1]?.body).not.toHaveProperty('plugin_agent');
  });

  it('normalizes empty, null, non-JSON, and partial array payloads across library and plugin endpoints', async () => {
    const emptyBridge = createVeaselLibraryBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async () => ({
        ok: true,
        status: 200,
        json: async () => ({}),
      })) as FetchLike,
    });
    await expect(emptyBridge.listLibrary()).resolves.toEqual({ name: '', entries: [] });
    await expect(emptyBridge.listPluginLinks()).resolves.toEqual({ links: [], diagnostics: [] });
    await expect(emptyBridge.listPlugins()).resolves.toEqual({ plugins: [], diagnostics: [] });
    await expect(emptyBridge.listPluginAgents?.()).resolves.toEqual({ ok: true, directory: '', agents: [] });

    const nullBridge = createVeaselLibraryBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async () => ({
        ok: true,
        status: 200,
        json: async () => null,
      })) as FetchLike,
    });
    await expect(nullBridge.listLibrary()).resolves.toEqual({ name: '', entries: [] });
    await expect(nullBridge.listPluginLinks()).resolves.toEqual({ links: [], diagnostics: [] });
    await expect(nullBridge.listPlugins()).resolves.toEqual({ plugins: [], diagnostics: [] });
    await expect(nullBridge.listPluginAgents?.()).resolves.toEqual({ ok: true, directory: '', agents: [] });

    const invalidJsonBridge = createVeaselLibraryBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async () => ({
        ok: true,
        status: 200,
        json: async () => {
          throw new SyntaxError('Unexpected token < in JSON');
        },
      })) as FetchLike,
    });
    await expect(invalidJsonBridge.listPlugins()).resolves.toEqual({ plugins: [], diagnostics: [] });

    const partialBridge = createVeaselLibraryBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string) => {
        const path = input.replace('http://veasel.test', '');
        if (path === '/v1/plugins/library') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              entries: [{ id: 'p1', permissions_summary: null, installable: true }],
            }),
          };
        }
        if (path === '/v1/plugins/links') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              links: [{ name: 'p1', path: '/opt/p1', scope: { scope: 'project', project_ids: null } }],
              diagnostics: null,
            }),
          };
        }
        if (path === '/v1/plugins/agents') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              agents: [{ id: 'p1/a1', name: 'a1', plugin_name: 'p1', scope: null }],
            }),
          };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({
            plugins: [
              {
                name: 'p1',
                skills: null,
                mcp_servers: undefined,
                agents: null,
                diagnostics: 'non-fatal warning',
              },
            ],
            diagnostics: null,
          }),
        };
      }) as FetchLike,
    });

    const lib = await partialBridge.listLibrary();
    expect(lib.entries).toHaveLength(1);
    expect(lib.entries[0]?.permissions_summary).toBe('');

    const links = await partialBridge.listPluginLinks();
    expect(links.links).toHaveLength(1);
    expect(links.diagnostics).toEqual([]);

    const plugins = await partialBridge.listPlugins();
    expect(plugins.plugins).toHaveLength(1);
    expect(plugins.plugins[0]).toMatchObject({
      name: 'p1',
      skills: [],
      mcp_servers: [],
      agents: [],
      diagnostics: [],
    });
    expect(plugins.diagnostics).toEqual([]);

    const agents = await partialBridge.listPluginAgents?.();
    expect(agents?.agents).toHaveLength(1);
    expect(agents?.agents[0]?.scope).toEqual({ scope: 'global' });
  });

  it('normalizes null or missing permission_modes in FocusBridge.providers()', async () => {
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string) => {
        if (input.endsWith('/v1/providers/cli')) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              {
                id: 'claude-code',
                name: 'Claude Code',
                exec: 'claude',
                protocol: 'stream-json',
                installed: true,
                auth_state: 'verified',
                permission_modes: null,
              },
            ],
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      }) as FetchLike,
    });

    const providers = await bridge.providers();
    const claude = providers.find((item) => item.id === 'claude');
    expect(claude).toBeDefined();
    expect(claude?.capabilities.permissionModes).toEqual([]);
  });

  it('maps live tool, subagent, compaction, steering, and teamwork events in veaselEventToLiveUpdate', () => {
    const toolStart = veaselEventToLiveUpdate({
      id: 10,
      type: 'tool.started',
      session_id: 's1',
      created_at: '2026-12-22T00:00:00Z',
      data: {
        operation_id: 'op1',
        tool_call_id: 'call-1',
        tool_name: 'workspace_read_file',
        tool_kind: 'read',
        tool_title: 'workspace_read_file: README.md',
        parent_item_id: 'sub-1',
      },
    });
    expect(toolStart).toEqual({
      kind: 'event',
      threadId: 's1',
      event: {
        seq: 10,
        at: '2026-12-22T00:00:00Z',
        turn: 1,
        type: 'tool.started',
        itemId: 'call-1',
        name: 'workspace_read_file',
        kind: 'read',
        title: 'workspace_read_file: README.md',
        input: {},
        parentItemId: 'sub-1',
      },
    });

    const toolFinish = veaselEventToLiveUpdate({
      id: 11,
      type: 'tool.finished',
      session_id: 's1',
      created_at: '2026-12-22T00:00:01Z',
      data: {
        operation_id: 'op1',
        tool_call_id: 'call-1',
        tool_name: 'workspace_read_file',
        tool_ok: true,
        tool_output_preview: 'ok',
      },
    });
    expect(toolFinish).toEqual({
      kind: 'event',
      threadId: 's1',
      event: {
        seq: 11,
        at: '2026-12-22T00:00:01Z',
        turn: 1,
        type: 'tool.finished',
        itemId: 'call-1',
        ok: true,
        output: 'ok',
        truncated: false,
      },
    });

    expect(
      veaselEventToLiveUpdate({
        id: 12,
        type: 'subagent.updated',
        session_id: 's1',
        data: { subagent_run_id: 'sub-1', subagent_status: 'failed', error: 'exit 1' },
      }),
    ).toMatchObject({
      kind: 'event',
      event: { type: 'notice', level: 'error', text: 'Subagent sub-1 failed: exit 1.' },
    });

    expect(
      veaselEventToLiveUpdate({
        id: 13,
        type: 'session.compaction',
        session_id: 's1',
        data: {
          compaction_summarized_messages: 40,
          compaction_kept_messages: 16,
          compaction_reason: 'message_pressure',
        },
      }),
    ).toMatchObject({
      kind: 'event',
      event: {
        type: 'notice',
        level: 'info',
        text: 'Session compacted (40 summarized, 16 kept, message_pressure).',
      },
    });

    expect(
      veaselEventToLiveUpdate({
        id: 14,
        type: 'session.steering_queued',
        session_id: 's1',
        data: { delta: 'focus on tests' },
      }),
    ).toMatchObject({
      kind: 'event',
      event: { type: 'notice', level: 'info', text: 'Steering queued: focus on tests' },
    });

    expect(
      veaselEventToLiveUpdate({
        id: 15,
        type: 'session.steering_applied',
        session_id: 's1',
        data: { status: 'injected_mid_turn', delta: 'focus on tests' },
      }),
    ).toMatchObject({
      kind: 'event',
      event: { type: 'notice', level: 'info', text: 'Steering applied (mid-turn): focus on tests' },
    });

    expect(
      veaselEventToLiveUpdate({
        id: 16,
        type: 'teamwork.phase_changed',
        session_id: 's1',
        data: { teamwork_phase: 'Executing' },
      }),
    ).toMatchObject({
      kind: 'event',
      event: { type: 'notice', level: 'info', text: 'Teamwork phase: Executing.' },
    });
  });

  it('replays tool, subagent, compaction, steering, and teamwork history events onto enclosing turns', () => {
    const events = messagesAndHistoryEventsToEvents(
      [
        { id: 1, role: 'user', content: 'turn 1 prompt' },
        { id: 2, role: 'assistant', content: 'turn 1 reply' },
        { id: 3, role: 'user', content: 'turn 2 prompt' },
        { id: 4, role: 'assistant', content: 'turn 2 reply' },
      ],
      [
        { id: 100, type: 'message.created', session_id: 's1', data: {} },
        { id: 101, type: 'message.created', session_id: 's1', data: {} },
        { id: 102, type: 'session.turn_completed', session_id: 's1', data: { status: 'completed' } },
        { id: 103, type: 'message.created', session_id: 's1', data: {} },
        {
          id: 104,
          type: 'tool.started',
          session_id: 's1',
          data: { tool_call_id: 'c2', tool_name: 'Bash', tool_kind: 'command', tool_title: 'Bash: ls' },
        },
        {
          id: 105,
          type: 'tool.finished',
          session_id: 's1',
          data: { tool_call_id: 'c2', tool_name: 'Bash', tool_ok: true, tool_output_preview: 'ok' },
        },
        {
          id: 106,
          type: 'subagent.updated',
          session_id: 's1',
          data: { subagent_run_id: 'sub-2', subagent_status: 'completed' },
        },
        {
          id: 107,
          type: 'session.compaction',
          session_id: 's1',
          data: { compaction_summarized_messages: 10, compaction_kept_messages: 8, compaction_reason: 'byte_pressure' },
        },
        {
          id: 108,
          type: 'session.steering_queued',
          session_id: 's1',
          data: { delta: 'keep concise' },
        },
        {
          id: 109,
          type: 'session.steering_applied',
          session_id: 's1',
          data: { status: 'delivered_next_turn', delta: 'keep concise' },
        },
        {
          id: 110,
          type: 'teamwork.started',
          session_id: 's1',
          data: { teamwork_phase: 'Planning' },
        },
        { id: 111, type: 'message.created', session_id: 's1', data: {} },
        { id: 112, type: 'session.turn_completed', session_id: 's1', data: { status: 'completed' } },
      ],
    );

    const turn2Events = events.filter((e) => e.turn === 2);
    expect(turn2Events.map((e) => e.type)).toEqual([
      'user',
      'tool.started',
      'tool.finished',
      'notice',
      'notice',
      'notice',
      'notice',
      'notice',
      'assistant',
      'turn.finished',
    ]);
  });

  it('enables sendWhileRunning across fallback CLI, mapped CLI, and HTTP capabilities and enables CLI modelSwitch when models exist', async () => {
    const mappedAndHttpBridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string) => {
        const path = input.replace('http://veasel.test', '');
        if (path === '/v1/providers/cli') {
          return {
            ok: true,
            status: 200,
            json: async () => [
              {
                id: 'claude-code',
                name: 'Claude Code',
                exec: 'claude',
                protocol: 'stream-json',
                installed: true,
                auth_state: 'verified',
                permission_modes: ['ask', 'accept-edits'],
              },
              {
                id: 'codex',
                name: 'Codex CLI',
                exec: 'codex',
                protocol: 'app-server',
                installed: true,
                auth_state: 'verified',
                permission_modes: ['ask'],
              },
            ],
          };
        }
        if (path === '/v1/config/models?provider=claude-code') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              models: [{ id: 'claude-opus-5-5', name: 'Claude Opus 5.5' }],
            }),
          };
        }
        if (path === '/v1/config/models?provider=codex') {
          return { ok: true, status: 200, json: async () => ({ models: [] }) };
        }
        if (path === '/v1/config/model') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              active_provider: 'anthropic',
              configured_providers: ['anthropic'],
              providers: [
                {
                  id: 'anthropic',
                  name: 'Anthropic',
                },
              ],
            }),
          };
        }
        if (path === '/v1/config/models?provider=anthropic') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              models: [{ id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' }],
            }),
          };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      }) as FetchLike,
    });

    const providers = await mappedAndHttpBridge.providers();
    const claude = providers.find((p) => p.id === 'claude');
    const codex = providers.find((p) => p.id === 'codex');
    const anthropic = providers.find((p) => p.id === 'anthropic');
    expect(claude?.capabilities.sendWhileRunning).toBe(true);
    expect(claude?.capabilities.modelSwitch).toBe(true);
    expect(claude?.models[0]?.id).toBe('claude-opus-5-5');
    expect(codex?.capabilities.sendWhileRunning).toBe(true);
    expect(codex?.capabilities.modelSwitch).toBe(true);
    expect(codex?.models.length).toBeGreaterThan(0);
    expect(codex?.supportedEfforts?.length).toBeGreaterThan(0);
    expect(anthropic?.capabilities.sendWhileRunning).toBe(true);
    expect(anthropic?.capabilities.modelSwitch).toBe(true);

    // Fallback CLI capability block when /v1/providers/cli fails.
    const fallbackBridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string) => {
        const path = input.replace('http://veasel.test', '');
        if (path === '/v1/providers/cli') {
          return { ok: false, status: 503, json: async () => ({ error: 'down' }) };
        }
        if (path === '/v1/config/models') {
          return { ok: true, status: 200, json: async () => ({ providers: [] }) };
        }
        return { ok: true, status: 200, json: async () => ({}) };
      }) as FetchLike,
    });
    const fallbackProviders = await fallbackBridge.providers();
    expect(fallbackProviders.length).toBeGreaterThan(0);
    expect(fallbackProviders.every((p) => p.capabilities.sendWhileRunning === true)).toBe(true);
  });

  it('correlates tool.started and tool.finished when tool_call_id is omitted and projects mid-Turn-1 events when markers.length === 0', () => {
    const started = veaselEventToLiveUpdate({
      id: 21,
      type: 'tool.started',
      session_id: 's1',
      data: { operation_id: 'op-nocallid', tool_name: 'Bash', tool_kind: 'command', tool_title: 'Bash: ls' },
    });
    const finished = veaselEventToLiveUpdate({
      id: 22,
      type: 'tool.finished',
      session_id: 's1',
      data: { operation_id: 'op-nocallid', tool_name: 'Bash', tool_ok: true, tool_output_preview: 'ok' },
    });
    expect(started).toMatchObject({
      kind: 'event',
      event: { type: 'tool.started', itemId: 'op-nocallid:Bash' },
    });
    expect(finished).toMatchObject({
      kind: 'event',
      event: { type: 'tool.finished', itemId: 'op-nocallid:Bash', ok: true },
    });

    const events = messagesAndHistoryEventsToEvents(
      [
        { id: 1, role: 'user', content: 'Turn 1 prompt' },
        { id: 2, role: 'assistant', content: 'Turn 1 reply' },
      ],
      [
        {
          id: 50,
          type: 'tool.started',
          session_id: 's1',
          data: { operation_id: 'op-1', tool_name: 'Bash', tool_kind: 'command', tool_title: 'Bash' },
        },
        {
          id: 51,
          type: 'session.compaction',
          session_id: 's1',
          data: { compaction_summarized_messages: 5, compaction_kept_messages: 4, compaction_reason: 'byte_pressure' },
        },
      ],
    );
    expect(events.map((e) => ({ type: e.type, turn: e.turn }))).toEqual([
      { type: 'user', turn: 1 },
      { type: 'tool.started', turn: 1 },
      { type: 'notice', turn: 1 },
      { type: 'assistant', turn: 1 },
    ]);
  });

  it('forwards optional sibling repository directory on git inspection and mutation calls', async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string, init?: RequestInit) => {
        calls.push({ url: input.replace('http://veasel.test', ''), body: init?.body ? String(init.body) : undefined });
        return {
          ok: true,
          status: 200,
          json: async () => ({ branch: 'main', changes: [], truncated: false, worktrees: [], ok: true, files: [] }),
        };
      }) as FetchLike,
    });

    await bridge.gitChanges('s1');
    await bridge.gitChanges('s1', '/ws/sibling');
    await bridge.gitDiff('s1', 'README.md', false, 'working', '/ws/sibling');
    await bridge.gitCompare?.('s1', 'main', 'HEAD', 'three', '/ws/sibling');
    await bridge.gitWorktrees?.('s1', '/ws/sibling');
    await bridge.gitPush?.('s1', { directory: '/ws/sibling', branch: 'feat/x' });
    await bridge.gitCreatePr?.('s1', { directory: '/ws/sibling', title: 'Test PR', body: 'Body' });

    expect(calls[0]?.url).toBe('/v1/sessions/s1/workspace/git/changes');
    expect(calls[1]?.url).toBe('/v1/sessions/s1/workspace/git/changes?directory=%2Fws%2Fsibling');
    expect(calls[2]?.url).toBe(
      '/v1/sessions/s1/workspace/git/diff?path=README.md&staged=false&directory=%2Fws%2Fsibling',
    );
    expect(calls[3]?.url).toBe(
      '/v1/sessions/s1/workspace/git/compare?base=main&head=HEAD&mode=three&directory=%2Fws%2Fsibling',
    );
    expect(calls[4]?.url).toBe('/v1/sessions/s1/workspace/git/worktrees?directory=%2Fws%2Fsibling');
    expect(JSON.parse(calls[5]?.body ?? '{}')).toMatchObject({ directory: '/ws/sibling', branch: 'feat/x' });
    expect(JSON.parse(calls[6]?.body ?? '{}')).toMatchObject({ directory: '/ws/sibling', title: 'Test PR' });
  });

  it('implements M2 Focus parity bridge methods against canonical /v1 routes', async () => {
    const calls: Array<{ method: string; url: string; body?: string }> = [];
    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string, init?: RequestInit) => {
        const url = input.replace('http://veasel.test', '');
        const method = init?.method ?? 'GET';
        calls.push({ method, url, body: init?.body ? String(init.body) : undefined });
        if (url === '/v1/sessions/s1' && method === 'PATCH') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: 's1',
              title: 'Renamed session',
              directory: '/ws',
              created_at: '2026-12-22T00:00:00Z',
            }),
          };
        }
        if (url === '/v1/sessions/s1/compact') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              compacted: true,
              bytes_before: 4000,
              bytes_after: 1200,
              summarized_messages: 6,
              kept_messages: 2,
            }),
          };
        }
        if (url === '/v1/usage') {
          return { ok: true, status: 200, json: async () => ({ sessions: 2, completed_turns: 4, models: [] }) };
        }
        if (url === '/v1/sessions/s1/usage') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ session_id: 's1', input_tokens: 100, output_tokens: 50 }),
          };
        }
        if (url === '/v1/sessions/s1/agent-budget') {
          return { ok: true, status: 200, json: async () => ({ root_session_id: 's1', parent_token_limit: 1000000 }) };
        }
        if (url.startsWith('/v1/analytics/summary')) {
          return { ok: true, status: 200, json: async () => ({ window: '7d', total_runs: 10, total_tokens: 5000 }) };
        }
        if (url.startsWith('/v1/sessions/s1/workspace/map')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ text: 'src/app.ts', file_count: 1, symbol_count: 2, ranked_paths: ['src/app.ts'] }),
          };
        }
        if (url === '/v1/sessions/s1/operations') {
          return {
            ok: true,
            status: 200,
            json: async () => [
              {
                id: 'op-1',
                session_id: 's1',
                status: 'completed',
                provider: 'claude',
                model: 'sonnet',
                created_at: '',
                updated_at: '',
              },
            ],
          };
        }
        if (url === '/v1/sessions/s1/operations/op-1/result') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ session_id: 's1', operation_id: 'op-1', status: 'completed', content: 'Done' }),
          };
        }
        if (url === '/v1/sessions/s1/operations/op-1/cancel') {
          return { ok: true, status: 200, json: async () => ({ operation_id: 'op-1', status: 'cancelling' }) };
        }
        if (url === '/v1/sessions/s1/context-handoffs') {
          return {
            ok: true,
            status: 200,
            json: async () => [{ artifact_id: 'h-1', source_provider: 'claude', target_provider: 'codex' }],
          };
        }
        if (url === '/v1/sessions/s1/handoff') {
          return {
            ok: true,
            status: 201,
            json: async () => ({ source_session_id: 's1', target_session: { id: 's2', title: 'Handoff' } }),
          };
        }
        if (url === '/v1/sessions/s1/subagents') {
          return {
            ok: true,
            status: 202,
            json: async () => ({ id: 'sub-1', agent_id: 'reviewer', task: 'Audit diff', status: 'queued' }),
          };
        }
        if (url === '/v1/worktrees/admin') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ ok: true, worktrees: [{ path: '/ws', is_main: true }] }),
          };
        }
        if (url === '/v1/sessions/s1/checkpoints') {
          return {
            ok: true,
            status: 200,
            json: async () => (method === 'POST' ? { id: 'cp-1', label: 'before' } : [{ id: 'cp-1', label: 'before' }]),
          };
        }
        if (url === '/v1/sessions/s1/checkpoints/cp-1/restore') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ restored_id: 'cp-1', safety_checkpoint: 'cp-0', workspace: '/ws' }),
          };
        }
        if (url === '/v1/sessions/s1/checkpoints/prune') {
          return { ok: true, status: 200, json: async () => ({ workspace: '/ws', kept: 5, pruned: 2 }) };
        }
        if (url === '/v1/sessions/s1/workspace/git/review') {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              mode: 'uncommitted',
              findings: [{ severity: 'warn', path: 'a.ts', line: 3, title: 'Issue', detail: 'Fix it' }],
            }),
          };
        }
        if (url.startsWith('/v1/plugins')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              plugins: [{ name: 'core', version: '1.0', description: '', skills: [], mcp_servers: [] }],
            }),
          };
        }
        if (url === '/v1/sessions/s1/skills' || url === '/v1/sessions/s1/mcp-servers') {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url === '/v1/sessions/s1/skills/invoke') {
          return {
            ok: true,
            status: 200,
            json: async () => ({ plugin_name: 'core', skill_name: 'lint', pending: [] }),
          };
        }
        if (url.startsWith('/v1/sessions/s1/messages')) {
          return { ok: true, status: 200, json: async () => [{ id: 1, role: 'user', content: 'older' }] };
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ ok: true, removed: '/ws-wt', force: false, worktrees: [] }),
        };
      }) as FetchLike,
    });

    const renamed = await bridge.renameThread?.('s1', 'Renamed session');
    expect(renamed?.ok).toBe(true);
    if (renamed?.ok) expect(renamed.value.title).toBe('Renamed session');

    const compacted = await bridge.compactThread?.('s1', 'manual');
    expect(compacted).toMatchObject({ ok: true, value: { compacted: true, summarized_messages: 6 } });

    const usage = await bridge.getUsage?.('s1');
    expect(usage).toMatchObject({ ok: true, value: { session: { session_id: 's1' }, global: { sessions: 2 } } });

    const analytics = await bridge.getAnalyticsSummary?.('7d');
    expect(analytics).toMatchObject({ ok: true, value: { total_runs: 10 } });

    const map = await bridge.getWorkspaceMap?.('s1', 'auth');
    expect(map).toMatchObject({ ok: true, value: { ranked_paths: ['src/app.ts'] } });

    const ops = await bridge.listOperations('s1');
    expect(ops).toHaveLength(1);
    const opRes = await bridge.getOperationResult?.('s1', 'op-1');
    expect(opRes).toMatchObject({ ok: true, value: { content: 'Done' } });
    const opCancel = await bridge.cancelOperation?.('s1', 'op-1');
    expect(opCancel).toMatchObject({ ok: true, value: { status: 'cancelling' } });

    expect(await bridge.listContextHandoffs?.('s1')).toMatchObject({ ok: true });
    expect(await bridge.createContextHandoff?.('s1', { title: 'Handoff' })).toMatchObject({ ok: true });
    expect(await bridge.delegateSubagent?.('s1', { task: 'Audit diff', agent_id: 'reviewer' })).toMatchObject({
      ok: true,
      value: { id: 'sub-1' },
    });

    await bridge.removeWorktree?.('s1', { path: '/ws-wt', force: true });
    await bridge.lockWorktree?.('s1', { path: '/ws-wt', locked: true, reason: 'hold' });
    await bridge.pruneWorktrees?.('s1');
    await bridge.adminWorktrees?.();

    expect(await bridge.createCheckpoint?.('s1', 'before')).toMatchObject({ ok: true, value: { id: 'cp-1' } });
    expect(await bridge.listCheckpoints?.('s1')).toMatchObject({ ok: true });
    expect(await bridge.restoreCheckpoint?.('s1', 'cp-1')).toMatchObject({ ok: true, value: { restored_id: 'cp-1' } });
    expect(await bridge.pruneCheckpoints?.('s1', 5)).toMatchObject({ ok: true, value: { pruned: 2 } });

    expect(await bridge.runDeterministicReview?.('s1', { scope: 'uncommitted' })).toMatchObject({
      ok: true,
      value: { mode: 'uncommitted' },
    });

    expect(await bridge.listPlugins?.()).toMatchObject({ ok: true });
    expect(await bridge.getSessionSkills?.('s1')).toMatchObject({ ok: true });
    expect(await bridge.setSessionSkill?.('s1', 'core', 'lint', true)).toMatchObject({ ok: true });
    expect(await bridge.invokeSessionSkill?.('s1', 'core', 'lint')).toMatchObject({ ok: true });
    expect(await bridge.getSessionMcpTrust?.('s1')).toMatchObject({ ok: true });
    expect(await bridge.setSessionMcpTrust?.('s1', 'core', 'fs', true, true)).toMatchObject({ ok: true });
    expect(await bridge.readOlderMessages?.('s1', 10, 20)).toMatchObject({ ok: true });

    expect(
      calls.some(
        (c) =>
          c.method === 'POST' &&
          c.url === '/v1/sessions/s1/workspace/git/worktrees' &&
          c.body?.includes('"prune":true'),
      ),
    ).toBe(true);
    expect(calls.some((c) => c.method === 'DELETE' && c.url === '/v1/sessions/s1/workspace/git/worktrees')).toBe(true);
    expect(calls.some((c) => c.method === 'PATCH' && c.url === '/v1/sessions/s1/workspace/git/worktrees')).toBe(true);
  });

  it('connects SSE to /v1/events?since=latest and stops polling without triggering backendDown on HTTP 404', async () => {
    vi.useFakeTimers();
    try {
      let subscribedUrl = '';
      let emit: (type: string, data: string) => void = () => {};
      let approvalsFetches = 0;
      const bridge = createVeaselFocusBridge({
        baseUrl: 'http://veasel.test',
        fetch: (async (input: string) => {
          if (input.endsWith('/cli-approvals')) {
            approvalsFetches += 1;
            return { ok: false, status: 404, json: async () => ({ error: 'session not found' }) };
          }
          return { ok: false, status: 404, json: async () => ({ error: 'session not found' }) };
        }) as FetchLike,
        createEventStream: (url, onEvent) => {
          subscribedUrl = url;
          emit = onEvent;
          return () => {};
        },
      });
      const updates: FocusLiveUpdate[] = [];
      const stop = bridge.onUpdate((update) => updates.push(update));
      expect(subscribedUrl).toBe('http://veasel.test/v1/events?since=latest');

      emit(
        'session.turn_started',
        JSON.stringify({ type: 'session.turn_started', session_id: 'deleted-sess', data: { operation_id: 'op-1' } }),
      );
      await vi.advanceTimersByTimeAsync(5_000);

      // 404 must cleanly stop the poller on the first tick and never emit connection online:false.
      expect(approvalsFetches).toBe(1);
      expect(updates.filter((entry) => entry.kind === 'connection')).toHaveLength(0);
      stop();
    } finally {
      vi.useRealTimers();
    }
  });

  it('round-trips reasoningEffort on createThread, sessionToThread, and updateThread', async () => {
    const calls: Array<{ method: string; path: string; body: Record<string, unknown> | undefined }> = [];
    let session = {
      id: 's-effort',
      title: 'Effort test',
      directory: '/ws',
      created_at: '2026-12-30T00:00:00Z',
      preferred_provider: 'codex',
      preferred_model: 'gpt-5.3-codex',
      reasoning_effort: 'high',
      permission_mode: 'ask',
      prefs_version: 2,
    };

    const bridge = createVeaselFocusBridge({
      baseUrl: 'http://veasel.test',
      fetch: (async (input: string, init?: RequestInit) => {
        const path = input.replace('http://veasel.test', '');
        const method = init?.method ?? 'GET';
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined;
        calls.push({ method, path, body });
        if (path === '/v1/sessions' && method === 'POST') {
          session = {
            ...session,
            preferred_provider: String(body?.preferred_provider ?? ''),
            preferred_model: String(body?.preferred_model ?? ''),
            reasoning_effort: String(body?.reasoning_effort ?? ''),
          };
          return { ok: true, status: 201, json: async () => session };
        }
        if (path === '/v1/sessions/s-effort' && method === 'GET') {
          return { ok: true, status: 200, json: async () => session };
        }
        if (path === '/v1/sessions/s-effort' && method === 'PATCH') {
          session = {
            ...session,
            ...(body?.reasoning_effort !== undefined ? { reasoning_effort: String(body.reasoning_effort) } : {}),
            prefs_version: session.prefs_version + 1,
          };
          return { ok: true, status: 200, json: async () => session };
        }
        return { ok: false, status: 404, json: async () => ({ error: 'not found' }) };
      }) as FetchLike,
    });

    const created = await bridge.createThread({
      cwd: '/ws',
      projectName: 'ws',
      provider: 'codex',
      model: 'gpt-5.3-codex',
      reasoningEffort: 'xhigh',
      permissionMode: 'ask',
      title: 'Effort test',
    });
    expect(created.ok).toBe(true);
    if (created.ok) {
      expect(created.value.reasoningEffort).toBe('xhigh');
    }

    const patched = await bridge.updateThread('s-effort', { reasoningEffort: 'low' });
    expect(patched.ok).toBe(true);
    if (patched.ok) {
      expect(patched.value.reasoningEffort).toBe('low');
    }
    expect(calls).toContainEqual(
      expect.objectContaining({
        method: 'POST',
        path: '/v1/sessions',
        body: expect.objectContaining({ reasoning_effort: 'xhigh' }),
      }),
    );
    expect(calls).toContainEqual(
      expect.objectContaining({
        method: 'PATCH',
        path: '/v1/sessions/s-effort',
        body: expect.objectContaining({ expected_prefs_version: 2, reasoning_effort: 'low' }),
      }),
    );
  });
});
