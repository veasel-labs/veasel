import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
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
  client: {} as Record<string, unknown>,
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
  useUniversalProjects: () => ({ data: { ok: true, projects: [] } }),
}));

vi.mock('../../data/backend', () => {
  const backend = { harness: { path: '/ws', source: 'env' } };
  return {
    requireClient: (c: unknown) => c,
    useBackend: () => ({ client: viewMocks.client, backend }),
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
    viewMocks.client = {};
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

describe('Mission Control 2.0: Ops Board, Autopilots & Governance', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    viewMocks.client = {};
  });

  function stubIdleFetch() {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/v1/health')) {
          return new Response(JSON.stringify({ status: 'ok', version: '0.145.0' }), { status: 200 });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }),
    );
  }

  it('supports Ops Board Kanban + List view, issue creation, status transitions, comments, and wakeups', async () => {
    stubIdleFetch();
    const user = userEvent.setup();
    const issues = [
      {
        id: 'iss-1',
        project_id: 'veasel',
        title: 'Harden SSE reconnect',
        body: 'Ensure backoff resets cleanly.',
        status: 'todo',
        priority: 'high',
        assignee_preset_id: 'reviewer',
        linked_session_id: '',
        wakeup_at: '',
        wakeup_reason: '',
        created_at: '2026-12-17T10:00:00Z',
        updated_at: '2026-12-17T10:00:00Z',
      },
    ];
    const comments: Array<Record<string, unknown>> = [];

    const createBoardIssue = vi.fn(async (input: Record<string, unknown>) => {
      const created = {
        id: 'iss-2',
        project_id: String(input.project_id),
        title: String(input.title),
        body: String(input.body ?? ''),
        status: String(input.status ?? 'todo'),
        priority: String(input.priority ?? 'medium'),
        assignee_preset_id: String(input.assignee_preset_id ?? ''),
        linked_session_id: '',
        wakeup_at: '',
        wakeup_reason: '',
        created_at: '2026-12-17T11:00:00Z',
        updated_at: '2026-12-17T11:00:00Z',
      };
      issues.push(created);
      return { ok: true, issue: created };
    });
    const updateBoardIssue = vi.fn(async (id: string, patch: Record<string, unknown>) => {
      const target = issues.find((i) => i.id === id)!;
      Object.assign(target, patch);
      return { ok: true, issue: target, wakeup_triggered: false };
    });
    const addBoardIssueComment = vi.fn(async (id: string, input: Record<string, unknown>) => {
      const c = {
        id: 'cmt-1',
        issue_id: id,
        author_kind: 'human',
        author_id: 'operator',
        body: String(input.body),
        mentions: ['reviewer'],
        created_at: '2026-12-17T11:05:00Z',
      };
      comments.push(c);
      return { ok: true, comment: c, wakeup_triggered: true };
    });
    const scheduleBoardIssueWakeup = vi.fn(async (id: string, input: Record<string, unknown> = {}) => {
      const target = issues.find((i) => i.id === id)!;
      target.wakeup_at = '2026-12-17T12:00:00Z';
      target.wakeup_reason = String(input.wakeup_reason ?? 'manual_wakeup');
      return { ok: true, issue: target, wakeup_triggered: true };
    });

    viewMocks.client = {
      projects: async () => ({ ok: true, projects: [{ id: 'veasel', name: 'Veasel Labs', repositories: [] }] }),
      listBoardIssues: async () => ({ ok: true, issues: [...issues] }),
      listBoardIssueComments: async (id: string) => ({ ok: true, issue_id: id, comments: [...comments] }),
      createBoardIssue,
      updateBoardIssue,
      deleteBoardIssue: async (id: string) => ({ ok: true, deleted: true, id }),
      addBoardIssueComment,
      scheduleBoardIssueWakeup,
      listAutomations: async () => ({ ok: true, automations: [] }),
      listGovernanceBreakers: async () => ({ ok: true, events: [] }),
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter initialEntries={['/mission-control?tab=board']}>
            <MissionControlView />
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Harden SSE reconnect')).toBeInTheDocument();

    // Transition status from Kanban card select
    await user.selectOptions(screen.getByLabelText('Move Harden SSE reconnect status'), 'in_progress');
    await waitFor(() => {
      expect(updateBoardIssue).toHaveBeenCalledWith('iss-1', { status: 'in_progress' });
    });

    // Open Issue Detail Drawer, post @mention comment, and schedule wakeup
    await user.click(screen.getByRole('button', { name: 'Harden SSE reconnect' }));
    const drawer = await screen.findByRole('dialog', { name: /Issue details: Harden SSE reconnect/i });
    await user.type(within(drawer).getByLabelText('Add comment'), 'Check with @reviewer');
    await user.click(within(drawer).getByRole('button', { name: 'Post Comment' }));
    await waitFor(() => {
      expect(addBoardIssueComment).toHaveBeenCalledWith(
        'iss-1',
        expect.objectContaining({ body: 'Check with @reviewer' }),
      );
    });
    expect(await within(drawer).findByText('@reviewer')).toBeInTheDocument();

    await user.type(within(drawer).getByLabelText('Wakeup reason'), 'nightly_check');
    await user.click(within(drawer).getByRole('button', { name: 'Schedule Wakeup' }));
    await waitFor(() => {
      expect(scheduleBoardIssueWakeup).toHaveBeenCalledWith(
        'iss-1',
        expect.objectContaining({ wakeup_reason: 'nightly_check' }),
      );
    });
    await user.click(within(drawer).getByRole('button', { name: 'Close' }));

    // Create new issue via dialog
    await user.click(screen.getByRole('button', { name: '+ New Issue' }));
    await user.type(screen.getByLabelText('Title'), 'Verify Windows packaging');
    await user.click(screen.getByRole('button', { name: 'Create Issue' }));
    await waitFor(() => {
      expect(createBoardIssue).toHaveBeenCalledWith(
        expect.objectContaining({ title: 'Verify Windows packaging', project_id: 'veasel' }),
      );
    });

    // Switch to List view
    await user.click(screen.getByRole('button', { name: 'List' }));
    expect(await screen.findByRole('heading', { name: 'Ops Board Issues' })).toBeInTheDocument();
  });

  it('supports Autopilots tab with Run Now, creation, and Run History inspection', async () => {
    stubIdleFetch();
    const user = userEvent.setup();
    const automations = [
      {
        id: 'nightly-triage',
        project_id: 'veasel',
        name: 'Nightly Triage',
        schedule: '0 2 * * *',
        trigger_kind: 'cron',
        prompt: 'Inspect CI failures.',
        preset_id: 'reviewer',
        enabled: true,
        last_run_at: 1765972800,
        updated_at: 1765972800,
      },
    ];
    const runs = [
      {
        id: 'run-1',
        automation_id: 'nightly-triage',
        project_id: 'veasel',
        status: 'completed',
        summary: 'All 42 checks passed',
        artifact_path: 'reports/nightly.md',
        started_at: 1765972800,
        finished_at: 1765972860,
      },
    ];

    const runAutomation = vi.fn(async (id: string) => {
      const nextRun = {
        id: 'run-2',
        automation_id: id,
        project_id: 'veasel',
        status: 'queued',
        summary: 'Triggered automation "Nightly Triage" (cron)',
        artifact_path: '',
        started_at: 1765976400,
        finished_at: 0,
      };
      runs.unshift(nextRun);
      return { ok: true, automation: automations[0]!, run: nextRun };
    });
    const createAutomation = vi.fn(async (input: Record<string, unknown>) => {
      const created = {
        id: 'pr-guard',
        project_id: String(input.project_id ?? ''),
        name: String(input.name),
        schedule: String(input.schedule ?? ''),
        trigger_kind: String(input.trigger_kind ?? 'manual'),
        prompt: String(input.prompt ?? ''),
        preset_id: String(input.preset_id ?? ''),
        enabled: input.enabled !== false,
        last_run_at: 0,
        updated_at: 1765976400,
      };
      automations.push(created);
      return { ok: true, automation: created };
    });

    viewMocks.client = {
      listBoardIssues: async () => ({ ok: true, issues: [] }),
      listGovernanceBreakers: async () => ({ ok: true, events: [] }),
      listAutomations: async () => ({ ok: true, automations: [...automations] }),
      listAutomationRuns: async () => ({ ok: true, runs: [...runs] }),
      runAutomation,
      createAutomation,
      updateAutomation: async (_id: string, input: Record<string, unknown>) => ({ ok: true, automation: input }),
      deleteAutomation: async (id: string) => ({ ok: true, deleted: id }),
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter initialEntries={['/mission-control?tab=autopilots']}>
            <MissionControlView />
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('All 42 checks passed')).toBeInTheDocument();
    expect(screen.getByText(/reports\/nightly\.md/)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Run Now' }));
    await waitFor(() => {
      expect(runAutomation).toHaveBeenCalledWith('nightly-triage');
    });

    await user.click(screen.getByRole('button', { name: '+ New Autopilot' }));
    await user.type(screen.getByLabelText('Autopilot name'), 'PR Guard');
    await user.selectOptions(screen.getByLabelText('Trigger kind'), 'pr_comment');
    await user.click(screen.getByRole('button', { name: 'Create Autopilot' }));
    await waitFor(() => {
      expect(createAutomation).toHaveBeenCalledWith(
        expect.objectContaining({ name: 'PR Guard', trigger_kind: 'pr_comment' }),
      );
    });
  });

  it('supports Governance tab with budget policy creation and one-click circuit breaker resolution', async () => {
    stubIdleFetch();
    const user = userEvent.setup();
    const policies = [
      {
        id: 'pol-global',
        scope_kind: 'global',
        scope_id: '',
        max_tokens: 500000,
        max_usd_cents: 1000,
        max_consecutive_errors: 5,
        max_identical_tool_calls: 6,
        action_on_trip: 'escalate_ask',
        enabled: true,
        updated_at: '2026-12-17T10:00:00Z',
      },
    ];
    const events = [
      {
        id: 'brk-1',
        session_id: 'sess-9',
        project_id: 'veasel',
        preset_id: 'coder',
        reason: 'identical_tool_loop',
        detail: 'Repeated shell call 6 times',
        action_taken: 'pause',
        resolved: false,
        created_at: '2026-12-17T10:30:00Z',
      },
    ];

    const createGovernanceBudget = vi.fn(async (input: Record<string, unknown>) => {
      const created = {
        id: 'pol-proj',
        scope_kind: String(input.scope_kind),
        scope_id: String(input.scope_id ?? ''),
        max_tokens: Number(input.max_tokens ?? 0),
        max_usd_cents: Number(input.max_usd_cents ?? 0),
        max_consecutive_errors: Number(input.max_consecutive_errors ?? 0),
        max_identical_tool_calls: Number(input.max_identical_tool_calls ?? 0),
        action_on_trip: String(input.action_on_trip ?? 'escalate_ask'),
        enabled: true,
        updated_at: '2026-12-17T11:00:00Z',
      };
      policies.push(created);
      return { ok: true, policy: created };
    });
    const resolveGovernanceBreaker = vi.fn(async (id: string) => {
      const evt = events.find((e) => e.id === id)!;
      evt.resolved = true;
      return { ok: true, event: evt };
    });

    viewMocks.client = {
      listBoardIssues: async () => ({ ok: true, issues: [] }),
      listAutomations: async () => ({ ok: true, automations: [] }),
      listGovernanceBudgets: async () => ({ ok: true, policies: [...policies] }),
      listGovernanceBreakers: async (params: { include_resolved?: boolean } = {}) => ({
        ok: true,
        events: params.include_resolved ? [...events] : events.filter((e) => !e.resolved),
      }),
      createGovernanceBudget,
      updateGovernanceBudget: async (input: Record<string, unknown>) => ({ ok: true, policy: input }),
      deleteGovernanceBudget: async (id: string) => ({ ok: true, deleted: true, id }),
      resolveGovernanceBreaker,
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter initialEntries={['/mission-control?tab=governance']}>
            <MissionControlView />
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Global workspace')).toBeInTheDocument();
    expect(await screen.findByText('identical_tool_loop')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Resolve Breaker' }));
    await waitFor(() => {
      expect(resolveGovernanceBreaker).toHaveBeenCalledWith('brk-1');
    });

    await user.click(screen.getByRole('button', { name: '+ New Budget Policy' }));
    await user.type(screen.getByLabelText('Scope ID (required unless global)'), 'veasel');
    await user.click(screen.getByRole('button', { name: 'Save Policy' }));
    await waitFor(() => {
      expect(createGovernanceBudget).toHaveBeenCalledWith(
        expect.objectContaining({ scope_kind: 'project', scope_id: 'veasel' }),
      );
    });
  });

  it('renders clean empty states instead of infinite skeletons when optional client methods are absent', async () => {
    stubIdleFetch();
    const user = userEvent.setup();
    viewMocks.client = {};

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter initialEntries={['/mission-control?tab=board']}>
            <MissionControlView />
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    expect(screen.queryByLabelText('Loading Ops Board')).not.toBeInTheDocument();
    expect(await screen.findByText('0 issues')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Autopilots' }));
    expect(await screen.findByText('No autopilots configured yet.')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'Governance' }));
    expect(await screen.findByText('No governance budget policies configured.')).toBeInTheDocument();
    expect(screen.getByText('No tripped circuit breakers.')).toBeInTheDocument();
  });

  it('supports p0-p3 priorities and handles priority update rejections gracefully in Issue Detail Drawer', async () => {
    stubIdleFetch();
    const user = userEvent.setup();
    const updateBoardIssue = vi.fn(async () => {
      throw new Error('priority update rejected');
    });

    viewMocks.client = {
      listBoardIssues: async () => ({
        ok: true,
        issues: [
          {
            id: 'iss-p0',
            project_id: 'veasel',
            title: 'Critical kernel panic',
            body: 'Investigate panic.',
            status: 'todo',
            priority: 'p0',
            assignee_preset_id: '',
            linked_session_id: '',
            wakeup_at: '',
            wakeup_reason: '',
            created_at: '2026-12-17T10:00:00Z',
            updated_at: '2026-12-17T10:00:00Z',
          },
        ],
      }),
      listBoardIssueComments: async () => ({ ok: true, issue_id: 'iss-p0', comments: [] }),
      updateBoardIssue,
      listAutomations: async () => ({ ok: true, automations: [] }),
      listGovernanceBreakers: async () => ({ ok: true, events: [] }),
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter initialEntries={['/mission-control?tab=board']}>
            <MissionControlView />
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole('button', { name: 'Critical kernel panic' }));
    const drawer = await screen.findByRole('dialog', { name: /Issue details: Critical kernel panic/i });
    const prioritySelect = within(drawer).getByLabelText('Priority');
    expect(prioritySelect).toHaveValue('p0');

    await user.selectOptions(prioritySelect, 'p1');
    await waitFor(() => {
      expect(updateBoardIssue).toHaveBeenCalledWith('iss-p0', { priority: 'p1' });
    });
    expect(await screen.findByText('Failed to update issue priority')).toBeInTheDocument();
  });

  it('supports Ops Board Table & Timeline views, Saved Views, Trigger Preview opt-out, 4-mode delivery, read receipt, and Analytics', async () => {
    stubIdleFetch();
    window.localStorage.clear();
    const user = userEvent.setup();
    const addBoardIssueComment = vi.fn(async (_id: string, input: Record<string, unknown>) => ({
      ok: true,
      wakeup_triggered: true,
      comment: {
        id: 'cmt-m2',
        issue_id: 'iss-m2',
        author_kind: 'human',
        author_id: 'operator',
        body: String(input.body ?? ''),
        mentions: ['reviewer'],
        read_by_agent_at: '2026-12-19T02:00:00Z',
        created_at: '2026-12-19T01:59:00Z',
      },
    }));

    viewMocks.client = {
      listBoardIssues: async () => ({
        ok: true,
        issues: [
          {
            id: 'iss-m2',
            project_id: 'veasel',
            title: 'Verify wakeup timeline',
            body: 'Check schedule spans',
            status: 'in_progress',
            priority: 'high',
            assignee_preset_id: 'reviewer',
            linked_session_id: '',
            wakeup_at: '2026-12-20T09:00:00Z',
            wakeup_reason: 'scheduled_audit',
            created_at: '2026-12-18T10:00:00Z',
            updated_at: '2026-12-18T11:00:00Z',
          },
        ],
      }),
      listBoardIssueComments: async () => ({
        ok: true,
        issue_id: 'iss-m2',
        comments: [
          {
            id: 'cmt-read',
            issue_id: 'iss-m2',
            author_kind: 'human',
            author_id: 'operator',
            body: 'Initial note',
            mentions: [],
            read_by_agent_at: '2026-12-18T12:00:00Z',
            created_at: '2026-12-18T11:30:00Z',
          },
        ],
      }),
      addBoardIssueComment,
      previewBoardIssueTrigger: vi.fn(async () => ({
        ok: true,
        issue_id: 'iss-m2',
        targets: [{ id: 'reviewer', name: 'reviewer', kind: 'mention', will_trigger: true, reason: 'mention' }],
      })),
      getAnalyticsSummary: vi.fn(async () => ({
        ok: true,
        window: '7d',
        total_runs: 20,
        failed_runs: 1,
        total_tokens: 45000,
        total_cost_cents: 125,
        error_buckets: [{ kind: 'timeout', count: 1 }],
        daily_activity: [{ date: '2026-12-18', runs: 20, tokens: 45000 }],
      })),
      listAutomations: async () => ({ ok: true, automations: [] }),
      listGovernanceBreakers: async () => ({ ok: true, events: [] }),
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter initialEntries={['/mission-control?tab=board']}>
            <MissionControlView />
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole('button', { name: 'Table' }));
    expect(await screen.findByRole('table', { name: 'Ops Board table' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Timeline' }));
    expect(await screen.findByRole('list', { name: 'Ops Board schedule timeline' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Save View' }));
    await user.type(screen.getByLabelText('Saved view name'), 'My Timeline');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(screen.getByRole('button', { name: 'My Timeline (timeline)' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Analytics' }));
    expect(await screen.findByText('95% success')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Verify wakeup timeline' }));
    const drawer = await screen.findByRole('dialog', { name: /Issue details: Verify wakeup timeline/i });
    expect(within(drawer).getByText(/Read by agent/i)).toBeInTheDocument();

    await user.type(within(drawer).getByLabelText('Add comment'), 'Check @reviewer ');
    const preview = await within(drawer).findByLabelText('Trigger preview');
    await user.click(within(preview).getByRole('checkbox', { name: /Wake @reviewer/i }));
    await user.selectOptions(within(drawer).getByLabelText('Active run delivery mode'), 'add_to_run');
    await user.click(within(drawer).getByRole('button', { name: 'Post Comment' }));

    await waitFor(() =>
      expect(addBoardIssueComment).toHaveBeenCalledWith(
        'iss-m2',
        expect.objectContaining({
          delivery_mode: 'add_to_run',
          suppress_targets: ['reviewer'],
        }),
      ),
    );
  });

  it('supports unified Autopilots TZ, next-runs, HMAC secret rotation, webhook filters, and run replay', async () => {
    stubIdleFetch();
    const user = userEvent.setup();
    const replayAutopilotRun = vi.fn(async () => ({
      ok: true,
      run: {
        id: 'run-replay-1',
        autopilot_id: 'ap-1',
        trigger_source: 'replay',
        status: 'succeeded',
        payload_summary: 'Replayed',
        started_at: '2026-12-18T10:01:00Z',
        finished_at: '2026-12-18T10:01:10Z',
      },
    }));

    viewMocks.client = {
      listAutopilots: async () => ({
        ok: true,
        autopilots: [
          {
            id: 'ap-1',
            project_id: 'veasel',
            name: 'PR Webhook Watcher',
            cron_expr: '0 9 * * 1-5',
            timezone: 'America/New_York',
            mode: 'create_issue',
            max_runs_per_hour: 5,
            trigger_kind: 'webhook',
            prompt: 'Inspect PR diff',
            preset_id: 'reviewer',
            enabled: true,
            has_webhook_secret: true,
            last_triggered_at: '2026-12-18T10:00:00Z',
            updated_at: '2026-12-18T10:00:00Z',
          },
        ],
      }),
      listAutopilotRuns: async () => ({
        ok: true,
        runs: [
          {
            id: 'run-1',
            autopilot_id: 'ap-1',
            trigger_source: 'webhook',
            status: 'filtered',
            payload_summary: 'Filtered branch mismatch',
            started_at: '2026-12-18T10:00:00Z',
          },
        ],
      }),
      rotateAutopilotSecret: vi.fn(async () => ({
        ok: true,
        webhook_secret: 'whsec_rotated_secret_99',
        webhook_signing_key: 'whsec_rotated_secret_99',
        has_webhook_secret: true,
      })),
      replayAutopilotRun,
      listBoardIssues: async () => ({ ok: true, issues: [] }),
      listGovernanceBreakers: async () => ({ ok: true, events: [] }),
    };

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter initialEntries={['/mission-control?tab=autopilots']}>
            <MissionControlView />
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/mode:create_issue/)).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Rotate HMAC Secret' }));
    expect(await screen.findByText(/whsec_rotated_secret_99/)).toBeInTheDocument();

    await user.click(await screen.findByRole('button', { name: 'Replay' }));
    expect(replayAutopilotRun).toHaveBeenCalledWith('ap-1', 'run-1');
  });

  it('renders cleanly when teamwork, board comments/trigger-preview, and shared fleets omit nested arrays', async () => {
    const partialFetcher = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/health')) {
        return new Response(JSON.stringify({ status: 'ok', version: '0.156.0' }), { status: 200 });
      }
      if (url.includes('/v1/fleets')) {
        return new Response(
          JSON.stringify({
            ok: true,
            fleets: [
              {
                id: 'flt-partial',
                name: 'Partial Fleet',
                slug: 'partial-fleet',
                handoff_mode: 'leader',
                visibility: 'org',
                execution_policy: 'ask',
                max_handoff_rounds: 3,
              },
            ],
          }),
          { status: 200 },
        );
      }
      if (url.includes('/teamwork')) {
        return new Response(
          JSON.stringify({
            runs: [
              {
                run: { id: 'run-partial', status: 'running', goal: 'Partial teamwork' },
                tasks: null,
                members: null,
              },
            ],
          }),
          { status: 200 },
        );
      }
      return new Response('{}', { status: 200 });
    });
    vi.stubGlobal('fetch', partialFetcher);

    viewMocks.threads = [makeThread('t-partial', '/ws')];
    viewMocks.client = {
      listBoardIssues: async () => ({
        ok: true,
        issues: [
          {
            id: 'iss-partial',
            project_id: 'veasel',
            title: 'Partial issue',
            status: 'todo',
            priority: 'medium',
          },
        ],
      }),
      listBoardIssueComments: async () => ({
        ok: true,
        comments: [
          {
            id: 'c-partial',
            body: 'Comment without mentions',
            author_kind: 'human',
            author_id: 'operator',
            created_at: '2026-12-21T00:00:00Z',
          },
        ],
      }),
      previewBoardIssueTrigger: async () => ({ ok: true }),
      listSharedFleets: async () => ({
        ok: true,
        fleets: [
          {
            id: 'flt-partial',
            name: 'Partial Fleet',
            slug: 'partial-fleet',
            handoff_mode: 'leader',
            visibility: 'org',
            execution_policy: 'ask',
            max_handoff_rounds: 3,
          },
        ],
      }),
      listGovernanceBreakers: async () => ({ ok: true, events: [] }),
    };

    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    try {
      render(
        <QueryClientProvider client={qc}>
          <ReceiptsProvider>
            <MemoryRouter initialEntries={['/mission-control']}>
              <MissionControlView />
            </MemoryRouter>
          </ReceiptsProvider>
        </QueryClientProvider>,
      );

      expect(await screen.findByText('Partial teamwork')).toBeInTheDocument();
      expect(screen.getByText(/0 members \(none\) · 0\/0 tasks complete/)).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: /Ops Board/i }));
      await user.click(await screen.findByRole('button', { name: 'Partial issue' }));
      expect(await screen.findByText('Comment without mentions')).toBeInTheDocument();

      await user.click(screen.getByRole('tab', { name: /Sharing & Nodes/i }));
      expect(await screen.findByText('Partial Fleet')).toBeInTheDocument();
      expect(screen.getByText(/0 member\(s\)/)).toBeInTheDocument();
    } finally {
      viewMocks.threads = [];
      viewMocks.client = {};
      vi.unstubAllGlobals();
    }
  });

  it('ignores null provider entries returned by /v1/config/models in fetchMissionControlSnapshot', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.endsWith('/v1/config/models')) {
          return new Response(JSON.stringify({ providers: [null] }), { status: 200 });
        }
        return new Response('{}', { status: 200 });
      }),
    );
    try {
      const snap = await fetchMissionControlSnapshot([]);
      expect(snap.directProviders).toEqual([]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe('Mission Control M3 parity: Goals, Task Ledger, Bot Gateways, Worktrees Admin, ATIF Evals, Org Secrets & Invites', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    viewMocks.client = {};
  });

  it('supports Goals workspace admit, preflight, start task, accept task, and receipts', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push(`${method} ${url}`);

        if (url.endsWith('/v1/goals') && method === 'GET') {
          return new Response(
            JSON.stringify([{ id: 'goal-1', title: 'Ship Release', status: 'admitted', created_at: '2026-12-22' }]),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/goals') && method === 'POST') {
          return new Response(JSON.stringify({ id: 'goal-2', title: 'New Goal' }), { status: 201 });
        }
        if (url.endsWith('/v1/goals/goal-1/preflight')) {
          return new Response(
            JSON.stringify({ goal_id: 'goal-1', checkouts_validated: true, repositories: [], diagnostics: [] }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/goals/goal-1/tasks')) {
          return new Response(
            JSON.stringify({
              goal_id: 'goal-1',
              status: 'admitted',
              tasks: [
                {
                  id: 't1',
                  title: 'Verify tests',
                  repository: 'repo',
                  base_sha: 'abc',
                  paths: ['src/'],
                  depends_on: [],
                  recipe: 'verify',
                  runner: 'veasel',
                  verifier: 'deterministic',
                  status: 'pending',
                  attempt_count: 1,
                  attempts: [],
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/goals/goal-1/tasks/t1/start')) {
          return new Response(
            JSON.stringify({ goal_id: 'goal-1', task_id: 't1', attempt: 1, session_id: 's-1', operation_id: 'op-1' }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/goals/goal-1/tasks/t1/accept')) {
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        if (url.endsWith('/v1/goals/goal-1/tasks/t1/attempts/1/receipts')) {
          return new Response(
            JSON.stringify({
              schema_version: 1,
              goal_id: 'goal-1',
              task_id: 't1',
              attempt: 1,
              verification_receipt: {
                repository: 'repo',
                base_sha: 'abc',
                candidate_sha: 'def',
                verifier_id: 'v1',
                verifier_version: '1',
                reviewer_provider: 'anthropic',
                reviewer_model: 'sonnet',
                reviewer_run_id: 'r1',
                lease_generation: 1,
                verdict: 'passed',
                changed_paths: [],
                created_at: '2026-12-22',
              },
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }),
    );

    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter initialEntries={['/mission-control?tab=goals']}>
            <MissionControlView />
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Ship Release')).toBeInTheDocument();
    expect(await screen.findByText('Validated')).toBeInTheDocument();
    expect(await screen.findByText('Verify tests')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Start Task' }));
    const startDialog = await screen.findByRole('dialog', { name: 'Start Goal Task: t1' });
    await user.type(within(startDialog).getByLabelText('Explicit dispatch prompt'), 'Run full checks');
    await user.click(within(startDialog).getByRole('button', { name: 'Dispatch Task' }));
    await waitFor(() => {
      expect(calls.some((c) => c.startsWith('POST ') && c.endsWith('/v1/goals/goal-1/tasks/t1/start'))).toBe(true);
    });

    await user.click(screen.getByRole('button', { name: 'Receipts' }));
    const receiptDialog = await screen.findByRole('dialog', { name: /Verifier Receipt/i });
    expect(within(receiptDialog).getByText('passed')).toBeInTheDocument();
    expect(within(receiptDialog).getByRole('button', { name: 'Copy JSON' })).toBeInTheDocument();
    await user.click(within(receiptDialog).getByRole('button', { name: 'Close' }));

    await user.click(screen.getByRole('button', { name: 'Accept' }));
    const acceptDialog = await screen.findByRole('dialog', { name: 'Accept Goal Task: t1' });
    await user.type(within(acceptDialog).getByLabelText('Candidate commit SHA'), 'deadbeef');
    await user.click(within(acceptDialog).getByRole('button', { name: 'Submit Acceptance' }));
    await waitFor(() => {
      expect(calls.some((c) => c.startsWith('POST ') && c.endsWith('/v1/goals/goal-1/tasks/t1/accept'))).toBe(true);
    });

    await user.click(screen.getByRole('button', { name: '+ Admit Goal' }));
    const admitDialog = await screen.findByRole('dialog', { name: 'Admit Goal Manifest' });
    await user.click(within(admitDialog).getByRole('button', { name: 'Admit Goal' }));
    await waitFor(() => {
      expect(calls.some((c) => c.startsWith('POST ') && c.endsWith('/v1/goals'))).toBe(true);
    });
  });

  it('supports Persistent Task Ledger, Bot Gateways, ATIF Eval Inspector, and Sharing secrets/invites', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push(`${method} ${url}`);

        if (url.endsWith('/v1/tasks') && method === 'GET') {
          return new Response(
            JSON.stringify([
              {
                id: 'wt-1',
                title: 'Wire task graph',
                description: 'Add dependency edge',
                status: 'open',
                owned_paths: ['api.v'],
                owned_symbols: [],
                depends_on: [],
                created_at: '2026-12-22',
                updated_at: '2026-12-22',
              },
            ]),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/tasks/ready')) {
          return new Response(JSON.stringify([]), { status: 200 });
        }
        if (url.endsWith('/v1/tasks/graph')) {
          return new Response(JSON.stringify({ tasks: [], edges: [], ready_ids: ['wt-1'] }), { status: 200 });
        }
        if (url.endsWith('/v1/tasks/wt-1/claim') || url.endsWith('/v1/tasks/wt-1/done')) {
          return new Response(JSON.stringify({ id: 'wt-1', title: 'Wire task graph', status: 'done' }), {
            status: 200,
          });
        }
        if (url.endsWith('/api/v1/bots/gateways') && method === 'GET') {
          return new Response(
            JSON.stringify({
              ok: true,
              gateways: [
                {
                  id: 'gw-1',
                  provider: 'slack',
                  name: 'Eng Slack',
                  enabled: true,
                  permission_mode: 'ask',
                  allowed_sender_ids: [],
                  allowed_channel_ids: [],
                  local_dev_allow_all: false,
                  has_bot_token: true,
                  has_signing_secret: true,
                  created_at: '2026-12-22',
                  updated_at: '2026-12-22',
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/v1/bots/gateways/gw-1')) {
          return new Response(
            JSON.stringify({
              ok: true,
              gateway: {
                id: 'gw-1',
                provider: 'slack',
                name: 'Eng Slack',
                enabled: true,
                permission_mode: 'ask',
                allowed_sender_ids: [],
                allowed_channel_ids: [],
                local_dev_allow_all: false,
                has_bot_token: true,
                has_signing_secret: true,
                created_at: '2026-12-22',
                updated_at: '2026-12-22',
              },
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/evals/inspect')) {
          return new Response(
            JSON.stringify({
              schema_version: 'ATIF-v1.8',
              session_id: 's1',
              agent_name: 'veasel',
              agent_version: '0.160.0',
              model_name: 'claude-sonnet',
              outcome: 'completed',
              step_count: 3,
              tool_call_count: 1,
              tool_sequence: ['read_file'],
              tool_errors: 0,
              max_consecutive_repeat_calls: 1,
              tokens_reported: true,
              prompt_tokens: 100,
              completion_tokens: 50,
              assistant_messages: [],
              tool_calls: [],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/evals/export')) {
          return new Response(
            JSON.stringify({
              trace_path: 'inline',
              trace_id: 'tr-1',
              span_count: 2,
              format: 'otlp',
              exported_to: 'inline',
              otlp: { resourceSpans: [] },
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/orgs')) {
          return new Response(
            JSON.stringify({ orgs: [{ id: 'org-1', slug: 'acme', name: 'Acme', sso_mode: 'token' }] }),
            {
              status: 200,
            },
          );
        }
        if (url.endsWith('/v1/orgs/org-1/secrets') && method === 'GET') {
          return new Response(
            JSON.stringify({
              ok: true,
              secrets: [
                {
                  id: 'sec-1',
                  org_id: 'org-1',
                  scope_kind: 'org',
                  scope_id: 'org-1',
                  name: 'GH_TOKEN',
                  key_id: 'k1',
                  updated_at: '2026-12-22',
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/orgs/invites/vs_inv_123/accept')) {
          return new Response(JSON.stringify({ ok: true, member: { user_id: 'u1' }, token: 'tok_new' }), {
            status: 200,
          });
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }),
    );

    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter initialEntries={['/mission-control?tab=tasks']}>
            <MissionControlView />
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Wire task graph')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Claim' }));
    await waitFor(() => {
      expect(calls.some((c) => c.endsWith('/v1/tasks/wt-1/claim'))).toBe(true);
    });

    await user.click(screen.getByRole('tab', { name: 'Bot Gateways' }));
    expect(await screen.findByText('Eng Slack')).toBeInTheDocument();
    expect(await screen.findByText(/\/api\/v1\/bots\/inbound\/slack\?gateway_id=gw-1/)).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: 'ATIF Evals' }));
    await user.type(screen.getByLabelText('Confined trace path (relative to workspace)'), 'artifacts/trace.json');
    await user.click(screen.getByRole('button', { name: 'Inspect Trace' }));
    expect(await screen.findByText('completed')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Export Redacted OTLP' }));
    expect(await screen.findByText('Redacted OTLP Export')).toBeInTheDocument();

    await user.click(screen.getByRole('tab', { name: /Sharing & Nodes/i }));
    await user.click(screen.getByRole('tab', { name: /Org & Access/i }));
    expect(await screen.findByText('GH_TOKEN')).toBeInTheDocument();
    await user.click(screen.getAllByRole('button', { name: 'Accept Invite' })[0]!);
    const inviteDialog = await screen.findByRole('dialog', { name: 'Accept Organization Invite' });
    await user.type(within(inviteDialog).getByLabelText('Accept invite code'), 'vs_inv_123');
    await user.click(within(inviteDialog).getByRole('button', { name: 'Accept Invite' }));
    expect(await screen.findByText(/Save your issued member token once: tok_new/i)).toBeInTheDocument();
  });

  it('supports Live Fleet right-rail sub-tabs, Governance edit + Resolve All Active, and Task Ledger clickable Ready pills', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push(`${method} ${url}`);
        if (url.endsWith('/v1/health')) {
          return new Response(JSON.stringify({ status: 'ok', version: '0.165.0' }), { status: 200 });
        }
        if (url.endsWith('/v1/tasks') && method === 'GET') {
          return new Response(
            JSON.stringify([
              {
                id: 'wt-alpha',
                title: 'Alpha Task',
                description: 'Ready task',
                status: 'open',
                owned_paths: [],
                owned_symbols: [],
                depends_on: [],
                created_at: '2026-12-22',
                updated_at: '2026-12-22',
              },
              {
                id: 'wt-beta',
                title: 'Beta Task',
                description: 'Blocked task',
                status: 'blocked',
                owned_paths: [],
                owned_symbols: [],
                depends_on: ['wt-alpha'],
                created_at: '2026-12-22',
                updated_at: '2026-12-22',
              },
            ]),
            { status: 200 },
          );
        }
        if (url.endsWith('/v1/tasks/graph')) {
          return new Response(
            JSON.stringify({
              tasks: [
                { id: 'wt-alpha', title: 'Alpha Task', status: 'open' },
                { id: 'wt-beta', title: 'Beta Task', status: 'blocked' },
              ],
              edges: [{ task_id: 'wt-beta', depends_on_task_id: 'wt-alpha' }],
              ready_ids: ['wt-alpha'],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify([]), { status: 200 });
      }),
    );

    const resolveGovernanceBreaker = vi.fn(async (id: string) => ({
      ok: true,
      event: { id, reason: 'loop', resolved: true },
    }));
    const updateGovernanceBudget = vi.fn(async (input: Record<string, unknown>) => ({
      ok: true,
      policy: input,
    }));

    viewMocks.client = {
      listBoardIssues: async () => ({ ok: true, issues: [] }),
      listAutomations: async () => ({ ok: true, automations: [] }),
      listGovernanceBudgets: async () => ({
        ok: true,
        policies: [
          {
            id: 'pol-1',
            scope_kind: 'project',
            scope_id: 'veasel',
            max_tokens: 100000,
            max_usd_cents: 500,
            max_consecutive_errors: 4,
            max_identical_tool_calls: 6,
            action_on_trip: 'pause',
            enabled: true,
            updated_at: '2026-12-22T00:00:00Z',
          },
        ],
      }),
      listGovernanceBreakers: async () => ({
        ok: true,
        events: [
          {
            id: 'brk-a',
            session_id: 'sess-1',
            reason: 'identical_tool_loop',
            detail: 'Loop A',
            action_taken: 'pause',
            resolved: false,
            created_at: '2026-12-22T00:00:00Z',
          },
          {
            id: 'brk-b',
            session_id: 'sess-2',
            reason: 'token_cap',
            detail: 'Cap B',
            action_taken: 'abort',
            resolved: false,
            created_at: '2026-12-22T00:01:00Z',
          },
        ],
      }),
      updateGovernanceBudget,
      resolveGovernanceBreaker,
    };

    const user = userEvent.setup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ReceiptsProvider>
          <MemoryRouter initialEntries={['/mission-control']}>
            <MissionControlView />
          </MemoryRouter>
        </ReceiptsProvider>
      </QueryClientProvider>,
    );

    // Live Fleet right rail sub-tabs
    expect(screen.getByRole('tab', { name: /Overview & Loops/i })).toHaveAttribute('aria-selected', 'true');
    await user.click(screen.getByRole('tab', { name: /Worktrees/i }));
    expect(await screen.findByText(/No Git worktrees reported/i)).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Providers & Mobile/i }));
    expect(await screen.findByText('Mobile Companion Pairing')).toBeInTheDocument();

    // Governance edit policy + Resolve All Active
    await user.click(screen.getByRole('tab', { name: /Governance/i }));
    expect(await screen.findByText('veasel')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Edit' }));
    const editDialog = await screen.findByRole('dialog', { name: 'Edit Budget Policy' });
    await user.click(within(editDialog).getByRole('button', { name: 'Save Policy' }));
    await waitFor(() => {
      expect(updateGovernanceBudget).toHaveBeenCalledWith(expect.objectContaining({ id: 'pol-1', scope_id: 'veasel' }));
    });

    await user.click(screen.getByRole('button', { name: 'Resolve All Active' }));
    const confirmDialog = await screen.findByRole('dialog', { name: /Resolve all 2 active circuit breakers/i });
    await user.click(within(confirmDialog).getByRole('button', { name: 'Resolve all (2)' }));
    await waitFor(() => {
      expect(resolveGovernanceBreaker).toHaveBeenCalledWith('brk-a');
      expect(resolveGovernanceBreaker).toHaveBeenCalledWith('brk-b');
    });

    // Task Ledger clickable ready pill filters list
    await user.click(screen.getByRole('tab', { name: /Task Ledger/i }));
    expect(await screen.findByText('Alpha Task')).toBeInTheDocument();
    expect(screen.getByText('Beta Task')).toBeInTheDocument();
    const readyPills = screen.getByLabelText('Ready task pills');
    await user.click(within(readyPills).getByRole('button', { name: 'wt-alpha' }));
    expect(screen.getByLabelText('Search tasks')).toHaveValue('wt-alpha');
  });
});
