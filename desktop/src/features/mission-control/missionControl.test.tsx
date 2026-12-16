import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FocusThread } from '../../types/focus';
import { ReceiptsProvider } from '../../ui';
import MissionControlView, { attentionSyncFingerprint } from './MissionControlView';
import { decideMissionApproval, fetchMissionControlSnapshot } from './missionControlApi';

const viewMocks = vi.hoisted(() => ({
  threads: [] as FocusThread[],
  loopsRes: { data: { ok: true, loops: [] } },
  mobileDevicesRes: { data: [] },
  attentionFeed: {
    data: {
      ok: true,
      items: [
        {
          id: 'social_publish:ulises:camp-1',
          kind: 'social_publish',
          scope_id: 'ulises',
          item_id: 'camp-1',
          title: 'Launch post',
          summary: 'Ready',
          status: 'pending',
          priority: 1,
          revision_hash: 'hash_v1',
          source_route: '/v1/social/campaigns/camp-1',
          created_at: '2026-12-16T00:00:00Z',
        },
      ],
    },
    dataUpdatedAt: 100,
  },
}));

vi.mock('../../data/veasel-focus', () => ({
  resolveVeaselBackendUrl: async () => 'http://127.0.0.1:4097',
}));

vi.mock('../../data/focus', () => ({
  useFocusThreads: () => ({ threads: viewMocks.threads, loaded: true }),
  useOptionalFocusStore: () => null,
}));

vi.mock('../../data/studios', () => ({
  useContinuousLoops: () => viewMocks.loopsRes,
}));

vi.mock('../../data/unified', () => ({
  useAttentionFeed: () => viewMocks.attentionFeed,
  useMobileDevices: () => viewMocks.mobileDevicesRes,
}));

vi.mock('../../data/backend', () => {
  const client = {};
  const backend = { harness: { path: '/ws', source: 'env' } };
  return {
    requireClient: (c: unknown) => c,
    useBackend: () => ({ client, backend }),
  };
});

function makeThread(id: string, cwd: string): FocusThread {
  return {
    id,
    title: `Session ${id}`,
    workspace: cwd,
    projectName: 'veasel',
    cwd,
    provider: 'claude',
    model: 'claude-sonnet',
    resolvedModel: 'claude-sonnet',
    permissionMode: 'ask',
    providerSessionId: null,
    status: 'awaiting-approval',
    createdAt: '2026-12-14T15:00:00Z',
    updatedAt: '2026-12-14T16:00:00Z',
    turns: 1,
    lastError: null,
    usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
  };
}

describe('Mission Control live API aggregation', () => {
  it('collects live health, goals, approvals, teamwork, worktrees, and providers without inventing metrics', async () => {
    const fetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/health')) {
        return new Response(JSON.stringify({ status: 'ok', version: '0.129.2' }), { status: 200 });
      }
      if (url.endsWith('/v1/goals')) {
        return new Response(JSON.stringify([{ id: 'goal-1', title: 'Ship IDE', status: 'active' }]), { status: 200 });
      }
      if (url.endsWith('/v1/goals/goal-1/tasks')) {
        return new Response(
          JSON.stringify({
            tasks: [
              { id: 't1', status: 'completed' },
              { id: 't2', status: 'running' },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/providers/cli')) {
        return new Response(
          JSON.stringify([
            {
              id: 'claude-code',
              name: 'Claude Code',
              exec: 'claude',
              protocol: 'stream-json',
              installed: true,
              version: '2.0.0',
              auth_probe_present: true,
              auth_state: 'verified',
              auth_method: 'oauth',
              account_mode: 'user',
              auth_error: '',
              permission_modes: ['ask'],
              session_resume_verified: true,
              usage_reporting: 'reported',
              launchable: true,
            },
          ]),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/config/models')) {
        return new Response(
          JSON.stringify({
            default_provider: 'anthropic',
            providers: [{ id: 'anthropic', default_model: 'claude-sonnet', configured: true }],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/v1/usage')) {
        return new Response(JSON.stringify({ reported: false, input_tokens: 0, output_tokens: 0 }), { status: 200 });
      }
      if (url.includes('/v1/attention')) {
        return new Response(
          JSON.stringify({
            ok: true,
            items: [
              {
                id: 'cli:s1:req-1',
                kind: 'cli',
                scope_id: 's1',
                item_id: 'req-1',
                title: 'bash',
                summary: 'v test .',
                status: 'pending',
                priority: 1,
                revision_hash: 'rev123',
                source_route: '/v1/sessions/s1/cli-approvals/req-1',
                created_at: '2026-12-15T00:00:00Z',
              },
              {
                id: 'edit:s1:ed-1',
                kind: 'edit',
                scope_id: 's1',
                item_id: 'ed-1',
                title: 'Edit api.v',
                summary: 'Pending workspace edit',
                status: 'pending',
                priority: 2,
                revision_hash: 'reved1',
                source_route: '/v1/sessions/s1/workspace/edits/ed-1',
                created_at: '2026-12-15T00:00:01Z',
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.endsWith('/workspace/git/worktrees')) {
        return new Response(
          JSON.stringify({
            worktrees: [
              { path: '/repo/main', branch: 'main', head: 'a9047eab', locked: false, missing: false, is_main: true },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });

    const snapshot = await fetchMissionControlSnapshot(
      [makeThread('s1', '/repo/main')],
      fetcher as unknown as typeof fetch,
    );

    expect(snapshot.health).toEqual({ online: true, version: '0.129.2', status: 'ok' });
    expect(snapshot.goals).toEqual([
      expect.objectContaining({ id: 'goal-1', title: 'Ship IDE', taskCount: 2, completedTaskCount: 1 }),
    ]);
    expect(snapshot.approvals).toHaveLength(2);
    expect(snapshot.approvals.map((a) => `${a.kind}:${a.id}`)).toEqual(['cli:req-1', 'edit:ed-1']);
    expect(snapshot.approvals[0]?.revisionHash).toBe('rev123');
    expect(snapshot.worktrees).toHaveLength(1);
    expect(snapshot.cliProviders).toHaveLength(1);
    expect(snapshot.directProviders).toEqual([
      { provider: 'anthropic', model: 'claude-sonnet', configured: true, isDefault: true },
    ]);
    expect(snapshot.usage.reported).toBe(false);
  });

  it('submits expected_revision_hash to /v1/attention/:id/decide when attentionId is present', async () => {
    const calls: Array<{ url: string; body?: string }> = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: `${init?.method ?? 'GET'} ${String(input)}`,
        body: init?.body ? String(init.body) : undefined,
      });
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    await decideMissionApproval(
      {
        id: 'camp-1',
        attentionId: 'social_publish:ulises:camp-1',
        sessionId: 'ulises',
        sessionTitle: 'Launch',
        kind: 'social_publish',
        title: 'Publish thread',
        detail: 'Ready',
        revisionHash: 'hash_abc',
      },
      'approve',
      fetcher as unknown as typeof fetch,
      '/ws',
    );

    expect(calls[0]?.url).toBe('POST http://127.0.0.1:4097/v1/attention/social_publish%3Aulises%3Acamp-1/decide');
    expect(calls[0]?.body).toBe('{"decision":"approve","expected_revision_hash":"hash_abc","workspace":"/ws"}');
  });

  it('routes legacy workspace edit approval through review then approve endpoints', async () => {
    const calls: string[] = [];
    const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method ?? 'GET'} ${String(input)}`);
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    });

    await decideMissionApproval(
      {
        id: 'ed-1',
        sessionId: 's1',
        sessionTitle: 'Session s1',
        kind: 'edit',
        title: 'Edit api.v',
        detail: 'Pending',
      },
      'approve',
      fetcher as unknown as typeof fetch,
    );

    expect(calls).toEqual([
      'GET http://127.0.0.1:4097/v1/sessions/s1/workspace/edits/ed-1',
      'POST http://127.0.0.1:4097/v1/sessions/s1/workspace/edits/ed-1/approve',
    ]);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('refreshes MissionControlView on same-count SSE updates (TOCTOU invalidation / 1-for-1 swap)', async () => {
    let attentionFetchCount = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/v1/attention')) {
        attentionFetchCount += 1;
        return new Response(JSON.stringify({ ok: true, items: viewMocks.attentionFeed.data.items }), { status: 200 });
      }
      if (url.endsWith('/v1/health')) {
        return new Response(JSON.stringify({ status: 'ok', version: '0.141.0' }), { status: 200 });
      }
      return new Response(JSON.stringify([]), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    expect(attentionSyncFingerprint([{ id: 'a1', status: 'pending', revision_hash: 'h1' }], 100)).not.toBe(
      attentionSyncFingerprint(
        [{ id: 'a1', status: 'pending', revision_hash: 'h2', invalidated_reason: 'body_changed' }],
        100,
      ),
    );

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter>
            <MissionControlView />
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(attentionFetchCount).toBeGreaterThanOrEqual(1);
    });
    const beforeCount = attentionFetchCount;

    // Simulate SSE attention.updated with the SAME item count (length = 1) but new revision_hash & invalidated_reason
    const nextItems = [
      {
        id: 'social_publish:ulises:camp-1',
        kind: 'social_publish',
        scope_id: 'ulises',
        item_id: 'camp-1',
        title: 'Launch post',
        summary: 'Updated copy',
        status: 'pending',
        priority: 1,
        revision_hash: 'hash_v2',
        invalidated_reason: 'body_changed',
        source_route: '/v1/social/campaigns/camp-1',
        created_at: '2026-12-16T00:00:01Z',
      } as (typeof viewMocks.attentionFeed.data.items)[number],
    ];
    viewMocks.attentionFeed = {
      data: {
        ok: true,
        items: nextItems,
      },
      dataUpdatedAt: 200,
    };

    rerender(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter>
            <MissionControlView />
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(attentionFetchCount).toBeGreaterThan(beforeCount);
    });
    expect(await screen.findByText(/Approval invalidated \(body_changed\)/i)).toBeInTheDocument();
  });
});
