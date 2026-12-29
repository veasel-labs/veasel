import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusProvider, FocusStore } from '../../data/focus';
import type { TeamworkRunSnapshot } from '../../data/teamwork';
import { TerminalProvider } from '../../data/terminal';
import { CommandPalette } from '../../shell/CommandPalette';
import type { FocusBridge, FocusProviderStatus, FocusThread } from '../../types/focus';
import { Conversation } from './Conversation';
import FocusView from './FocusView';
import { SessionChanges } from './SessionChanges';
import { TeamworkModal, TeamworkPanel } from './TeamworkPanel';

const baseThread = (patch: Partial<FocusThread> = {}): FocusThread => ({
  id: 'th_team00001',
  title: 'Teamwork demo',
  workspace: '/ws/demo',
  projectName: 'demo',
  cwd: '/ws/demo',
  provider: 'claude',
  model: null,
  resolvedModel: 'claude-sonnet',
  permissionMode: 'ask',
  providerSessionId: 's1',
  status: 'idle',
  createdAt: '2026-12-10T00:00:00.000Z',
  updatedAt: '2026-12-10T00:00:00.000Z',
  turns: 0,
  lastError: null,
  usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
  ...patch,
});

const readyProvider: FocusProviderStatus = {
  id: 'claude',
  label: 'Claude Code',
  installed: true,
  binary: '/usr/bin/claude',
  version: '1.0.0',
  auth: 'ready',
  authDetail: 'Signed in',
  signInHint: null,
  models: [{ id: 'claude-sonnet', label: 'Claude Sonnet' }],
  capabilities: { sessions: true, approvals: true, interrupt: true, resume: true, modelSwitch: true },
  checkedAt: '2026-12-10T00:00:00.000Z',
};

function makeSnapshot(patch: Partial<TeamworkRunSnapshot> = {}): TeamworkRunSnapshot {
  return {
    run: {
      id: 'team-1',
      request_id: 'req-1',
      session_id: 'th_team00001',
      goal: 'Build teamwork support',
      refined_brief: 'Build teamwork support with tests and docs.',
      status: 'running',
      phase_label: 'Executing',
      phase_index: 3,
      phase_total: 4,
      skip_interview: false,
      execution_policy: 'ask',
      summary: '',
      error: '',
      cancel_requested: false,
      created_at: '2026-12-10T00:00:00.000Z',
      updated_at: '2026-12-10T00:01:00.000Z',
      ...(patch.run ?? {}),
    },
    interview: {
      generating: false,
      round: 1,
      max_rounds: 2,
      ready_to_launch: false,
      questions: [],
      answers: [],
      ...(patch.interview ?? {}),
    },
    members: patch.members ?? [
      {
        id: 'm-coord',
        team_id: 'team-1',
        name: 'coordinator',
        role: 'coordinator',
        agent_id: '',
        status: 'working',
        activity: 'Dispatching implementer',
        owned_paths: [],
        created_at: '2026-12-10T00:00:00.000Z',
        updated_at: '2026-12-10T00:01:00.000Z',
      },
      {
        id: 'm-impl',
        team_id: 'team-1',
        name: 'implementer-1',
        role: 'implementer',
        agent_id: 'implementer',
        subagent_run_id: 'sub-run-1',
        task_id: 't-1',
        status: 'completed',
        owned_paths: ['src/auth.ts'],
        model: 'claude-sonnet',
        result_summary: 'Added auth module',
        created_at: '2026-12-10T00:00:00.000Z',
        updated_at: '2026-12-10T00:01:00.000Z',
      },
    ],
    tasks: patch.tasks ?? [
      {
        id: 't-1',
        team_id: 'team-1',
        seq: 1,
        title: 'Implement auth module',
        description: 'Write auth.ts and unit tests',
        role: 'implementer',
        assigned_member: 'implementer-1',
        subagent_run_id: 'sub-run-1',
        owned_paths: ['src/auth.ts'],
        depends_on: [],
        status: 'completed',
        note: 'All unit tests passing',
        created_at: '2026-12-10T00:00:00.000Z',
        updated_at: '2026-12-10T00:01:00.000Z',
      },
    ],
    board: patch.board ?? [
      {
        id: 1,
        team_id: 'team-1',
        seq: 1,
        author: 'coordinator',
        kind: 'brief',
        body: 'Assigned #1 to implementer-1',
        refs: ['src/auth.ts'],
        created_at: '2026-12-10T00:00:00.000Z',
      },
      {
        id: 2,
        team_id: 'team-1',
        seq: 2,
        author: 'implementer-1',
        kind: 'done',
        body: '[done] Completed auth module',
        created_at: '2026-12-10T00:01:00.000Z',
      },
    ],
  };
}

function makeMockBridge(overrides: Partial<FocusBridge> = {}): FocusBridge {
  return {
    providers: vi.fn(async () => [readyProvider]),
    listThreads: vi.fn(async () => []),
    listOperations: vi.fn(async () => []),
    createThread: vi.fn(async () => ({ ok: false as const, error: 'not mocked' })),
    readThread: vi.fn(async () => null),
    updateThread: vi.fn(async () => ({ ok: false as const, error: 'not mocked' })),
    deleteThread: vi.fn(async () => ({ ok: true as const, value: true as const })),
    send: vi.fn(async () => ({ ok: true as const, value: true as const })),
    respondApproval: vi.fn(async () => ({ ok: true as const, value: true as const })),
    respondUserInput: vi.fn(async () => ({ ok: true as const, value: true as const })),
    interrupt: vi.fn(async () => ({ ok: true as const, value: true as const })),
    gitChanges: vi.fn(async () => ({ ok: true as const, value: { branch: 'main', changes: [], truncated: false } })),
    gitDiff: vi.fn(async (_id, path, staged) => ({
      ok: true as const,
      value: { path, staged, diff: '', truncated: false },
    })),
    onUpdate: vi.fn(() => () => undefined),
    ...overrides,
  };
}

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
}

function createFakeEventSource() {
  return class FakeEventSource {
    addEventListener() {}
    removeEventListener() {}
    close() {}
  } as unknown as typeof EventSource;
}

beforeEach(() => {
  Element.prototype.scrollBy ??= () => undefined;
  vi.stubGlobal('matchMedia', () => ({
    matches: true,
    addEventListener: () => undefined,
    removeEventListener: () => undefined,
  }));
  vi.stubGlobal('EventSource', createFakeEventSource());
});

afterEach(() => {
  delete window.atk;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Conversation /teamwork slash interception', () => {
  it('shows the /teamwork hint pill and intercepts submit without calling bridge.send', async () => {
    const thread = baseThread();
    const api = {
      listThreads: vi.fn(async () => [thread]),
      readThread: vi.fn(async () => ({ thread, events: [] })),
      send: vi.fn(async () => ({ ok: true as const, value: true as const })),
      respondApproval: vi.fn(async () => ({ ok: true as const, value: true as const })),
      respondUserInput: vi.fn(async () => ({ ok: true as const, value: true as const })),
      interrupt: vi.fn(async () => ({ ok: true as const, value: true as const })),
      onUpdate: vi.fn(() => () => undefined),
    };
    const store = new FocusStore(api as unknown as FocusBridge);
    const onTeamworkCommand = vi.fn();
    const user = userEvent.setup();

    render(
      <FocusProvider store={store}>
        <Conversation
          thread={thread}
          provider={readyProvider}
          onError={vi.fn()}
          onTeamworkCommand={onTeamworkCommand}
        />
      </FocusProvider>,
    );

    const box = await screen.findByLabelText('Message');
    await user.type(box, '/teamwork --skip-interview Build feature X');
    expect(screen.getByText('/teamwork')).toBeInTheDocument();
    expect(screen.getByText(/Scoping interview & multi-agent team/)).toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(api.send).not.toHaveBeenCalled();
    expect(onTeamworkCommand).toHaveBeenCalledWith({
      kind: 'launch',
      prompt: 'Build feature X',
      skipInterview: true,
    });
    expect(box).toHaveValue('');
  });
});

describe('TeamworkModal', () => {
  it('supports goal entry and multi-turn scoping interview with Skip & Launch, Submit Answers, and Launch Team', async () => {
    const executionPolicyPayload = {
      allow_auto_edit: true,
      allow_autonomous: false,
      default_policy: 'ask',
      effective_allow_auto_edit: true,
      effective_allow_autonomous: false,
      env_allow_auto_edit: false,
      env_allow_autonomous: false,
    };
    let postCall = 0;
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/v1/config/execution-policy')) {
        return new Response(JSON.stringify(executionPolicyPayload), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/nodes')) {
        return new Response(JSON.stringify({ ok: true, nodes: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      postCall += 1;
      if (postCall === 1) {
        return new Response(
          JSON.stringify(
            makeSnapshot({
              run: {
                ...makeSnapshot().run,
                status: 'interviewing',
                phase_label: 'Scoping Interview',
                phase_index: 1,
              },
              interview: {
                generating: true,
                round: 1,
                max_rounds: 2,
                ready_to_launch: false,
                questions: [],
                answers: [],
              },
            }),
          ),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify(
          makeSnapshot({
            run: {
              ...makeSnapshot().run,
              status: 'planning',
              phase_label: 'Planning',
              phase_index: 2,
            },
          }),
        ),
        { status: 202, headers: { 'Content-Type': 'application/json' } },
      );
    });

    vi.stubGlobal('fetch', fetchMock);
    const queryClient = makeQueryClient();
    const store = new FocusStore(undefined);
    const onLaunched = vi.fn();
    const onClose = vi.fn();
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={queryClient}>
        <FocusProvider store={store}>
          <TeamworkModal
            open
            onClose={onClose}
            thread={baseThread()}
            snapshot={null}
            baseUrl="http://127.0.0.1:4097"
            forceGoalEntry
            onLaunched={onLaunched}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await user.type(screen.getByLabelText('Teamwork goal'), 'Implement OAuth login');
    await user.click(screen.getByRole('button', { name: 'Start with Scoping Interview' }));

    expect(await screen.findByText('Preparing scoping questions…')).toBeInTheDocument();
    const skipBtn = screen.getByRole('button', { name: 'Skip Interview & Launch' });
    expect(skipBtn).toBeEnabled();

    await user.click(skipBtn);
    await waitFor(() => expect(onLaunched).toHaveBeenCalledTimes(1));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4097/v1/sessions/th_team00001/teamwork/team-1/interview',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'skip' }),
      }),
    );
  });

  it('renders interview questions, collects answers, and submits Launch Team', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify(
            makeSnapshot({
              run: {
                ...makeSnapshot().run,
                status: 'interviewing',
                phase_index: 1,
              },
              interview: {
                generating: false,
                round: 2,
                max_rounds: 2,
                ready_to_launch: true,
                questions: [],
                answers: [{ question_id: 'q1', answer: 'JWT' }],
              },
            }),
          ),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify(
            makeSnapshot({
              run: {
                ...makeSnapshot().run,
                status: 'planning',
                phase_index: 2,
              },
            }),
          ),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        ),
      );
    vi.stubGlobal('fetch', fetchMock);

    const interviewingSnapshot = makeSnapshot({
      run: {
        ...makeSnapshot().run,
        status: 'interviewing',
        phase_index: 1,
      },
      interview: {
        generating: false,
        round: 1,
        max_rounds: 2,
        ready_to_launch: false,
        questions: [
          {
            id: 'q1',
            header: 'Auth Strategy',
            question: 'Which token format should be used?',
            options: [
              { label: 'JWT', description: 'Stateless bearer tokens' },
              { label: 'Opaque', description: 'Server-side sessions' },
            ],
            allow_other: true,
          },
        ],
        answers: [],
      },
    });

    const queryClient = makeQueryClient();
    const store = new FocusStore(undefined);
    const onLaunched = vi.fn();
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={queryClient}>
        <FocusProvider store={store}>
          <TeamworkModal
            open
            onClose={vi.fn()}
            thread={baseThread()}
            snapshot={interviewingSnapshot}
            baseUrl="http://127.0.0.1:4097"
            onLaunched={onLaunched}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByText('Auth Strategy')).toBeInTheDocument();
    await user.click(screen.getByRole('radio', { name: 'JWT' }));
    await user.click(screen.getByRole('button', { name: 'Submit Answers' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenNthCalledWith(
        1,
        'http://127.0.0.1:4097/v1/sessions/th_team00001/teamwork/team-1/interview',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({
            action: 'answer',
            answers: [{ question_id: 'q1', answer: 'JWT' }],
          }),
        }),
      ),
    );

    // Regression: localSnapshot must override stale round-1 prop snapshot immediately.
    await waitFor(() => expect(screen.queryByText('Auth Strategy')).not.toBeInTheDocument());
    expect(screen.getByText(/Round 2 of 2/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Submit Answers' })).not.toBeInTheDocument();

    // Regression: clicking Launch Team in ready_to_launch state must fire exactly one POST /interview.
    await user.click(screen.getByRole('button', { name: 'Launch Team' }));
    await waitFor(() => expect(onLaunched).toHaveBeenCalledTimes(1));
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      'http://127.0.0.1:4097/v1/sessions/th_team00001/teamwork/team-1/interview',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ action: 'launch' }),
      }),
    );
  });

  it('shows generating state immediately from localSnapshot after round-1 answer while stale snapshot prop remains round-1', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify(
          makeSnapshot({
            run: {
              ...makeSnapshot().run,
              status: 'interviewing',
              phase_index: 1,
            },
            interview: {
              generating: true,
              round: 1,
              max_rounds: 2,
              ready_to_launch: false,
              questions: [],
              answers: [{ question_id: 'q1', answer: 'JWT' }],
            },
          }),
        ),
        { status: 202, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const staleRound1Snapshot = makeSnapshot({
      run: {
        ...makeSnapshot().run,
        status: 'interviewing',
        phase_index: 1,
      },
      interview: {
        generating: false,
        round: 1,
        max_rounds: 2,
        ready_to_launch: false,
        questions: [
          {
            id: 'q1',
            header: 'Auth Strategy',
            question: 'Which token format should be used?',
            options: [{ label: 'JWT' }],
          },
        ],
        answers: [],
      },
    });

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={new FocusStore(undefined)}>
          <TeamworkModal
            open
            onClose={vi.fn()}
            thread={baseThread()}
            snapshot={staleRound1Snapshot}
            baseUrl="http://127.0.0.1:4097"
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('radio', { name: 'JWT' }));
    await user.click(screen.getByRole('button', { name: 'Submit Answers' }));

    expect(await screen.findByText('Preparing scoping questions…')).toBeInTheDocument();
    expect(screen.queryByText('Auth Strategy')).not.toBeInTheDocument();
  });

  it('creates a thread via bridge.createThread before POST /teamwork when no thread is active', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith('/v1/config/execution-policy')) {
        return new Response(
          JSON.stringify({
            allow_auto_edit: true,
            allow_autonomous: false,
            default_policy: 'ask',
            effective_allow_auto_edit: true,
            effective_allow_autonomous: false,
            env_allow_auto_edit: false,
            env_allow_autonomous: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(JSON.stringify(makeSnapshot({ run: { ...makeSnapshot().run, status: 'planning' } })), {
        status: 202,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    vi.stubGlobal('fetch', fetchMock);

    const createdThread = baseThread({ id: 'th_created_1' });
    const createThread = vi.fn(async () => ({ ok: true as const, value: createdThread }));
    const store = new FocusStore(makeMockBridge({ createThread }));
    const onThreadCreated = vi.fn();
    const onLaunched = vi.fn();
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={store}>
          <TeamworkModal
            open
            onClose={vi.fn()}
            thread={null}
            snapshot={null}
            baseUrl="http://127.0.0.1:4097"
            projects={[{ name: 'demo', target: '/ws/demo', status: 'ok' }]}
            providers={[readyProvider]}
            onThreadCreated={onThreadCreated}
            onLaunched={onLaunched}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await user.type(screen.getByLabelText('Teamwork goal'), 'Add dark mode');
    await user.click(screen.getByRole('button', { name: 'Skip Interview & Launch' }));

    await waitFor(() => expect(createThread).toHaveBeenCalledTimes(1));
    expect(onThreadCreated).toHaveBeenCalledWith('th_created_1');
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4097/v1/sessions/th_created_1/teamwork',
      expect.objectContaining({ method: 'POST' }),
    );
    await waitFor(() => expect(onLaunched).toHaveBeenCalledTimes(1));
  });

  it('auto-enables Auto-Edit via POST /v1/config/execution-policy before launching Teamwork when effective_allow_auto_edit is false', async () => {
    const callOrder: string[] = [];
    let policyState = {
      allow_auto_edit: false,
      allow_autonomous: false,
      default_policy: 'ask',
      effective_allow_auto_edit: false,
      effective_allow_autonomous: false,
      env_allow_auto_edit: false,
      env_allow_autonomous: false,
    };
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      callOrder.push(`${method} ${url}`);
      if (url.endsWith('/v1/config/execution-policy') && method === 'GET') {
        return new Response(JSON.stringify(policyState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith('/v1/config/execution-policy') && method === 'POST') {
        policyState = {
          ...policyState,
          allow_auto_edit: true,
          effective_allow_auto_edit: true,
        };
        return new Response(JSON.stringify(policyState), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(
        JSON.stringify(
          makeSnapshot({
            run: {
              ...makeSnapshot().run,
              status: 'planning',
              execution_policy: 'auto-edit',
            },
          }),
        ),
        { status: 202, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const store = new FocusStore(undefined);
    const onLaunched = vi.fn();
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={store}>
          <TeamworkModal
            open
            onClose={vi.fn()}
            thread={baseThread({ permissionMode: 'accept-edits' })}
            snapshot={null}
            baseUrl="http://127.0.0.1:4097"
            forceGoalEntry
            onLaunched={onLaunched}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    const toggle = await screen.findByRole('checkbox', {
      name: /Teamwork edits files in isolated Git worktrees \(requires Auto-Edit\)/,
    });
    expect(toggle).toBeChecked();

    await user.type(screen.getByLabelText('Teamwork goal'), 'Refactor API routes');
    await user.click(screen.getByRole('button', { name: 'Skip Interview & Launch' }));

    await waitFor(() => expect(onLaunched).toHaveBeenCalledTimes(1));
    expect(callOrder.filter((entry) => !entry.endsWith('/v1/nodes'))).toEqual([
      'GET http://127.0.0.1:4097/v1/config/execution-policy',
      'POST http://127.0.0.1:4097/v1/config/execution-policy',
      'POST http://127.0.0.1:4097/v1/sessions/th_team00001/teamwork',
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      'http://127.0.0.1:4097/v1/config/execution-policy',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({ allow_auto_edit: true }),
      }),
    );
  });

  it('offers 1-click Enable Auto-Edit & Retry when Teamwork launch fails with a policy error', async () => {
    let policyEnabled = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith('/v1/config/execution-policy') && method === 'GET') {
        return new Response(
          JSON.stringify({
            allow_auto_edit: policyEnabled,
            allow_autonomous: false,
            default_policy: 'ask',
            effective_allow_auto_edit: policyEnabled,
            effective_allow_autonomous: false,
            env_allow_auto_edit: false,
            env_allow_autonomous: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith('/v1/config/execution-policy') && method === 'POST') {
        policyEnabled = true;
        return new Response(
          JSON.stringify({
            allow_auto_edit: true,
            allow_autonomous: false,
            default_policy: 'ask',
            effective_allow_auto_edit: true,
            effective_allow_autonomous: false,
            env_allow_auto_edit: false,
            env_allow_autonomous: false,
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (!policyEnabled) {
        return new Response(
          JSON.stringify({
            error:
              'Auto-edit execution policy is disabled; enable Auto-Edit in Settings → Execution Policy or start Veasel with VEASEL_ALLOW_AUTO_EDIT=1',
          }),
          { status: 403, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response(
        JSON.stringify(
          makeSnapshot({
            run: {
              ...makeSnapshot().run,
              status: 'planning',
              execution_policy: 'auto-edit',
            },
          }),
        ),
        { status: 202, headers: { 'Content-Type': 'application/json' } },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const store = new FocusStore(undefined);
    const onLaunched = vi.fn();
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={store}>
          <TeamworkModal
            open
            onClose={vi.fn()}
            thread={baseThread({ permissionMode: 'accept-edits' })}
            snapshot={null}
            baseUrl="http://127.0.0.1:4097"
            forceGoalEntry
            onLaunched={onLaunched}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    const toggle = await screen.findByRole('checkbox', {
      name: /Teamwork edits files in isolated Git worktrees \(requires Auto-Edit\)/,
    });
    await user.click(toggle);
    expect(toggle).not.toBeChecked();

    await user.type(screen.getByLabelText('Teamwork goal'), 'Build retry flow');
    await user.click(screen.getByRole('button', { name: 'Skip Interview & Launch' }));

    const retryBtn = await screen.findByRole('button', { name: 'Enable Auto-Edit & Retry' });
    await user.click(retryBtn);

    await waitFor(() => expect(onLaunched).toHaveBeenCalledTimes(1));
  });
});

describe('TeamworkPanel', () => {
  it('renders phase stepper, brief, roster, tasks, #seq board, and integrates changes', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          team_id: 'team-1',
          results: [],
          total_proposals: 1,
          total_conflicts: 0,
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const completedSnapshot = makeSnapshot({
      run: {
        ...makeSnapshot().run,
        status: 'completed',
        phase_label: 'Completed',
        phase_index: 4,
        summary: 'Implemented and verified auth module.',
      },
    });
    const queryClient = makeQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const onIntegrated = vi.fn();
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={queryClient}>
        <TeamworkPanel
          threadId="th_team00001"
          snapshot={completedSnapshot}
          isLoading={false}
          error={null}
          baseUrl="http://127.0.0.1:4097"
          onStartNew={vi.fn()}
          onResumeInterview={vi.fn()}
          onIntegrated={onIntegrated}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText('Build teamwork support')).toBeInTheDocument();
    expect(screen.getByText('1. Interview')).toBeInTheDocument();
    expect(screen.getByText('Refined brief')).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: 'Team roster' })).getByText('implementer-1')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Tasks \(1\)/i }));
    expect(screen.getByText('#1 Implement auth module')).toBeInTheDocument();
    await user.click(screen.getByRole('tab', { name: /Board \(2\)/i }));
    expect(screen.getByText('[done] Completed auth module')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Integrate Changes' }));
    await waitFor(() => expect(onIntegrated).toHaveBeenCalledTimes(1));
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['workspace-edits', 'th_team00001'] });
  });
});

describe('SessionChanges pending WorkspaceEditProposals', () => {
  it('lists pending proposals, fetches diff on click, and invalidates workspace-edits and git on Approve', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify([
            {
              id: 'edit-1',
              path: 'src/auth.ts',
              status: 'pending',
              created_at: '2026-12-10T00:00:00.000Z',
              updated_at: '2026-12-10T00:00:00.000Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: 'edit-1',
            session_id: 'th_team00001',
            path: 'src/auth.ts',
            diff: '--- a/src/auth.ts\n+++ b/src/auth.ts\n+export const ok = true;',
            status: 'pending',
            created_at: '2026-12-10T00:00:00.000Z',
            updated_at: '2026-12-10T00:00:00.000Z',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: 'edit-1', status: 'applied' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const store = new FocusStore(makeMockBridge());
    const queryClient = makeQueryClient();
    const invalidateSpy = vi.spyOn(queryClient, 'invalidateQueries');
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={queryClient}>
        <FocusProvider store={store}>
          <SessionChanges threadId="th_team00001" />
        </FocusProvider>
      </QueryClientProvider>,
    );

    const proposalBtn = await screen.findByRole('button', { name: /src\/auth\.ts/ });
    await user.click(proposalBtn);

    expect(await screen.findByLabelText('Changes to src/auth.ts')).toHaveTextContent('+export const ok = true;');
    await user.click(screen.getByRole('button', { name: 'Approve' }));

    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        `${window.location.origin}/v1/sessions/th_team00001/workspace/edits/edit-1/approve`,
        expect.objectContaining({ method: 'POST' }),
      ),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['workspace-edits', 'th_team00001'] });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['focus', 'git', 'th_team00001'] });
  });
});

describe('FocusView and CommandPalette teamwork entrypoints', () => {
  it('renders Teamwork button in Header, accessible Working tree/Teamwork tabs, and Start Teamwork in NewSession', async () => {
    const thread = baseThread();
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ session_id: thread.id, active: null, runs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const store = new FocusStore(
      makeMockBridge({
        listThreads: vi.fn(async () => [thread]),
        readThread: vi.fn(async () => ({ thread, events: [] })),
      }),
    );
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={[`/focus?thread=${thread.id}`]}>
          <TerminalProvider>
            <FocusProvider store={store}>
              <FocusView />
            </FocusProvider>
          </TerminalProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('button', { name: 'Teamwork' })).toBeInTheDocument();
    const tablist = await screen.findByRole('tablist', { name: 'Inspector' });
    const changesTab = within(tablist).getByRole('tab', { name: 'Working tree' });
    const teamworkTab = within(tablist).getByRole('tab', { name: 'Teamwork' });
    expect(changesTab).toHaveAttribute('aria-selected', 'true');
    expect(changesTab).toHaveAttribute('tabindex', '0');
    expect(teamworkTab).toHaveAttribute('tabindex', '-1');

    changesTab.focus();
    await user.keyboard('{ArrowRight}');
    expect(teamworkTab).toHaveAttribute('aria-selected', 'true');
    expect(teamworkTab).toHaveFocus();
    expect(await screen.findByRole('button', { name: 'Start Teamwork' })).toBeInTheDocument();

    await user.keyboard('{ArrowLeft}');
    expect(changesTab).toHaveAttribute('aria-selected', 'true');
    expect(changesTab).toHaveFocus();

    // Navigate to NewSession and confirm Start Teamwork is visible there too
    await user.click(screen.getByRole('button', { name: 'New session' }));
    expect(await screen.findByRole('button', { name: 'Start Teamwork' })).toBeInTheDocument();
  });

  it('seeds teamwork query cache on /teamwork <prompt> when a prior terminal run exists so Scoping Interview opens directly', async () => {
    const thread = baseThread();
    const priorTerminal = makeSnapshot({
      run: {
        ...makeSnapshot().run,
        id: 'team-old',
        status: 'completed',
        phase_label: 'Completed',
        phase_index: 4,
      },
    });
    const newInterview = makeSnapshot({
      run: {
        ...makeSnapshot().run,
        id: 'team-new',
        goal: 'Implement caching layer',
        status: 'interviewing',
        phase_label: 'Scoping Interview',
        phase_index: 1,
      },
      interview: {
        generating: true,
        round: 1,
        max_rounds: 2,
        ready_to_launch: false,
        questions: [],
        answers: [],
      },
    });

    let createdNew = false;
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const method = init?.method ?? 'GET';
      if (url.endsWith(`/v1/sessions/${thread.id}/teamwork`) && method === 'GET') {
        const snap = createdNew ? newInterview : priorTerminal;
        return new Response(
          JSON.stringify({
            session_id: thread.id,
            active: createdNew ? snap : null,
            runs: [snap.run],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.endsWith(`/v1/sessions/${thread.id}/teamwork/team-old`) && method === 'GET') {
        return new Response(JSON.stringify(priorTerminal), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.endsWith(`/v1/sessions/${thread.id}/teamwork`) && method === 'POST') {
        createdNew = true;
        return new Response(JSON.stringify(newInterview), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });
    vi.stubGlobal('fetch', fetchMock);

    const store = new FocusStore(
      makeMockBridge({
        listThreads: vi.fn(async () => [thread]),
        readThread: vi.fn(async () => ({ thread, events: [] })),
      }),
    );
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={[`/focus?thread=${thread.id}`]}>
          <TerminalProvider>
            <FocusProvider store={store}>
              <FocusView />
            </FocusProvider>
          </TerminalProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const composer = await screen.findByLabelText('Message');
    // Wait until prior terminal run is loaded in cache
    await user.click(await screen.findByRole('tab', { name: 'Teamwork' }));
    await screen.findByRole('button', { name: 'New Teamwork Run' });

    await user.type(composer, '/teamwork Implement caching layer{Enter}');

    const dialog = await screen.findByRole('dialog', { name: 'Teamwork Scoping Interview' });
    expect(within(dialog).getByText('Implement caching layer')).toBeInTheDocument();
    expect(within(dialog).getByText('Preparing scoping questions…')).toBeInTheDocument();
  });

  it('navigates from /world via CommandPalette "Start Teamwork (/teamwork)" and opens the modal', async () => {
    const fetchMock = vi.fn(
      async () =>
        new Response(JSON.stringify({ session_id: '', active: null, runs: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    vi.stubGlobal('fetch', fetchMock);

    const store = new FocusStore(makeMockBridge());
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <MemoryRouter initialEntries={['/world']}>
          <TerminalProvider>
            <FocusProvider store={store}>
              <CommandPalette />
              <Routes>
                <Route path="/world" element={<div>World</div>} />
                <Route path="/focus" element={<FocusView />} />
              </Routes>
            </FocusProvider>
          </TerminalProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    window.dispatchEvent(new Event('atk:open-palette'));
    const filter = await screen.findByLabelText('Filter commands');
    await user.type(filter, 'teamwork');
    await user.click(screen.getByRole('option', { name: /Start Teamwork \(\/\s*teamwork\s*\)/ }));

    expect(await screen.findByRole('dialog', { name: 'New Teamwork Session' })).toBeInTheDocument();
  });

  it('supports per-task Hold and Release actions in TeamworkPanel', async () => {
    const queuedSnap = makeSnapshot({
      tasks: [
        {
          id: 't-queued',
          team_id: 'team-1',
          seq: 1,
          title: 'Write API tests',
          description: 'Add integration tests',
          role: 'implementer',
          assigned_member: 'implementer-1',
          owned_paths: ['api_test.v'],
          depends_on: [],
          status: 'queued',
          held: false,
          created_at: '2026-12-10T00:00:00.000Z',
          updated_at: '2026-12-10T00:01:00.000Z',
        },
      ],
    });
    const heldSnap = makeSnapshot({
      tasks: [
        {
          ...queuedSnap.tasks[0]!,
          held: true,
          hold_reason: 'Paused by operator',
        },
      ],
    });

    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify(heldSnap), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify(queuedSnap), { status: 200, headers: { 'Content-Type': 'application/json' } }),
      );
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    const qc = makeQueryClient();
    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <TeamworkPanel
          threadId="th_team00001"
          snapshot={queuedSnap}
          isLoading={false}
          error={null}
          baseUrl="http://127.0.0.1:4097"
          onStartNew={vi.fn()}
          onResumeInterview={vi.fn()}
          onIntegrated={vi.fn()}
        />
      </QueryClientProvider>,
    );

    await user.click(screen.getByRole('tab', { name: /Tasks \(1\)/i }));
    await user.click(screen.getByRole('button', { name: 'Hold' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        'http://127.0.0.1:4097/v1/sessions/th_team00001/teamwork/team-1/tasks/t-queued/hold',
        expect.objectContaining({ method: 'POST' }),
      ),
    );

    rerender(
      <QueryClientProvider client={qc}>
        <TeamworkPanel
          threadId="th_team00001"
          snapshot={heldSnap}
          isLoading={false}
          error={null}
          baseUrl="http://127.0.0.1:4097"
          onStartNew={vi.fn()}
          onResumeInterview={vi.fn()}
          onIntegrated={vi.fn()}
        />
      </QueryClientProvider>,
    );

    expect(screen.getByText('Held')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Release' }));
    await waitFor(() =>
      expect(fetchMock).toHaveBeenCalledWith(
        'http://127.0.0.1:4097/v1/sessions/th_team00001/teamwork/team-1/tasks/t-queued/release',
        expect.objectContaining({ method: 'POST' }),
      ),
    );
  });
});
