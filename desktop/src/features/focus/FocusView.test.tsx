import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusProvider, FocusStore } from '../../data/focus';
import { TerminalProvider } from '../../data/terminal';
import { selectFocusThreadIndex, toggleFocusRail } from '../../shell/events';
import type { FocusBridge, FocusThread } from '../../types/focus';
import FocusView from './FocusView';

vi.mock('../../data/veasel-focus', () => ({
  resolveVeaselBackendUrl: async () => 'http://127.0.0.1:4097',
}));

vi.mock('../../data/backend', () => ({
  requireClient: (c: unknown) => c,
  useBackend: () => ({
    client: {
      projects: async () => ({
        ok: true,
        workspace: '/ws',
        projects: [
          { id: 'proj-alpha', name: 'alpha', target: '/ws/alpha', status: 'ok' },
          {
            id: 'veasel',
            name: 'Veasel',
            target: '/repos/veasel-labs/veasel',
            workspace_root: '/data/workspaces/veasel',
            status: 'active',
            repositories: [
              { id: 'veasel-core', name: 'veasel-labs/veasel', path: '/repos/veasel-labs/veasel' },
              { id: 'veasel-website', name: 'veasel-labs/website', path: '/repos/veasel-labs/website' },
            ],
          },
        ],
      }),
    },
    backend: { harness: { path: '/ws' } },
    backendUrl: 'http://127.0.0.1:4097',
    restartBackend: async () => {},
  }),
}));

const makeThread = (id: string, title: string, patch: Partial<FocusThread> = {}): FocusThread => ({
  id,
  title,
  workspace: '/ws',
  projectName: 'alpha',
  cwd: '/ws/alpha',
  provider: 'claude',
  model: null,
  resolvedModel: null,
  permissionMode: 'ask',
  providerSessionId: null,
  status: 'idle',
  createdAt: '2026-12-17T00:00:00.000Z',
  updatedAt: '2026-12-17T00:00:00.000Z',
  turns: 1,
  lastError: null,
  usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
  ...patch,
});

function makeBridge(threads: FocusThread[]): FocusBridge {
  return {
    providers: async () => [],
    listThreads: async () => threads,
    listOperations: async () => [],
    createThread: async () => ({ ok: false, error: 'unused' }),
    readThread: async (id) => {
      const found = threads.find((t) => t.id === id);
      return found ? { thread: found, events: [] } : null;
    },
    updateThread: async () => ({ ok: false, error: 'unused' }),
    deleteThread: async () => ({ ok: true, value: true }),
    send: async () => ({ ok: true, value: true }),
    respondApproval: async () => ({ ok: true, value: true }),
    respondUserInput: async () => ({ ok: true, value: true }),
    interrupt: async () => ({ ok: true, value: true }),
    gitChanges: async () => ({ ok: true, value: { branch: 'main', changes: [], truncated: false } }),
    gitDiff: async () => ({ ok: true, value: { path: '', staged: false, diff: '', truncated: false } }),
    listSubagents: async () => ({ ok: true, value: [] }),
    onUpdate: () => () => undefined,
  };
}

describe('FocusView M2 rail, search, hotkeys, and Subagents tab', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('78.0625rem'),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ active: null, runs: [] }), { status: 200 })),
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('toggles thread rail via Ctrl+B event, jumps threads via Alt+1..9 event, filters sessions, and opens Subagents tab', async () => {
    const threads = [
      makeThread('th-1', 'Alpha auth refactor', { updatedAt: '2026-12-17T02:00:00.000Z' }),
      makeThread('th-2', 'Beta billing cleanup', {
        projectName: 'beta',
        cwd: '/ws/beta',
        updatedAt: '2026-12-17T01:00:00.000Z',
      }),
    ];
    const store = new FocusStore(makeBridge(threads));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/focus?thread=th-1']}>
          <TerminalProvider>
            <FocusProvider store={store}>
              <Routes>
                <Route path="/focus" element={<FocusView />} />
              </Routes>
            </FocusProvider>
          </TerminalProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const nav = await screen.findByRole('navigation', { name: 'Sessions' });
    await waitFor(() => expect(within(nav).getByText('Alpha auth refactor')).toBeInTheDocument());
    expect(within(nav).getByText('Beta billing cleanup')).toBeInTheDocument();

    // Thread search filter
    const search = within(nav).getByRole('searchbox', { name: 'Filter sessions' });
    await user.type(search, 'billing');
    expect(within(nav).queryByText('Alpha auth refactor')).toBeNull();
    expect(within(nav).getByText('Beta billing cleanup')).toBeInTheDocument();
    await user.clear(search);

    // Collapsible rail via TOGGLE_FOCUS_RAIL_EVENT
    act(() => {
      toggleFocusRail();
    });
    expect(screen.getByRole('button', { name: 'Expand sessions rail' })).toBeInTheDocument();
    act(() => {
      toggleFocusRail();
    });
    expect(screen.getByRole('button', { name: 'Collapse sessions rail' })).toBeInTheDocument();

    // Jump to thread index 1 via SELECT_FOCUS_THREAD_INDEX_EVENT
    act(() => {
      selectFocusThreadIndex(1);
    });
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: 'Beta billing cleanup' })).toBeInTheDocument(),
    );

    // Jump back to thread 0 and check Open in Project Workbench + Subagents tab
    act(() => {
      selectFocusThreadIndex(0);
    });
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: 'Alpha auth refactor' })).toBeInTheDocument(),
    );
    expect(await screen.findByRole('link', { name: 'Open in Project Workbench' })).toHaveAttribute(
      'href',
      '/projects/proj-alpha?workspace=%2Fws&project=proj-alpha',
    );

    const tablist = screen.getByRole('tablist', { name: 'Inspector' });
    const subagentsTab = within(tablist).getByRole('tab', { name: 'Subagents' });
    await user.click(subagentsTab);
    expect(subagentsTab).toHaveAttribute('aria-selected', 'true');
    expect(await screen.findByText('No delegated subagents yet')).toBeInTheDocument();

    // Sync via detail.threadId from Shell.tsx Alt+1..9
    act(() => {
      window.dispatchEvent(
        new CustomEvent('atk:select-focus-thread-index', { detail: { index: 0, threadId: 'th-2' } }),
      );
    });
    await waitFor(() =>
      expect(screen.getByRole('heading', { level: 1, name: 'Beta billing cleanup' })).toBeInTheDocument(),
    );
  });

  it('supports mid-thread Header provider switching and BranchToolbar Push + Create PR', async () => {
    const t1 = makeThread('th-1', 'Alpha auth refactor', { provider: 'claude' });
    const updateThread = vi.fn(async () => ({
      ok: true as const,
      value: makeThread('th-1', 'Alpha auth refactor', { provider: 'codex' }),
    }));
    const gitPush = vi.fn(async () => ({
      ok: true as const,
      value: { ok: true, remote: 'origin', branch: 'feat/alpha' },
    }));
    const gitCreatePr = vi.fn(async () => ({
      ok: true as const,
      value: { ok: true, number: 99, title: 'feat: alpha', base: 'main', head: 'feat/alpha', draft: false },
    }));

    const bridge: FocusBridge = {
      ...makeBridge([t1]),
      providers: async () => [
        {
          id: 'claude',
          label: 'Claude',
          installed: true,
          binary: '/usr/bin/claude',
          version: '1.0',
          auth: 'ready',
          authDetail: 'ok',
          signInHint: null,
          launchable: true,
          capabilities: {
            sessions: true,
            approvals: true,
            interrupt: true,
            resume: true,
            modelSwitch: true,
            sendWhileRunning: true,
          },
          models: [{ id: 'sonnet', label: 'Sonnet' }],
          checkedAt: '2026-12-17T00:00:00Z',
        },
        {
          id: 'codex',
          label: 'Codex',
          installed: true,
          binary: '/usr/bin/codex',
          version: '1.0',
          auth: 'ready',
          authDetail: 'ok',
          signInHint: null,
          launchable: true,
          capabilities: {
            sessions: true,
            approvals: true,
            interrupt: true,
            resume: true,
            modelSwitch: true,
            sendWhileRunning: true,
          },
          models: [{ id: 'o3', label: 'o3' }],
          checkedAt: '2026-12-17T00:00:00Z',
        },
      ],
      updateThread,
      gitChanges: async () => ({ ok: true, value: { branch: 'feat/alpha', changes: [], truncated: false } }),
      gitPush,
      gitCreatePr,
    };

    const store = new FocusStore(bridge);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/focus?thread=th-1']}>
          <TerminalProvider>
            <FocusProvider store={store}>
              <Routes>
                <Route path="/focus" element={<FocusView />} />
              </Routes>
            </FocusProvider>
          </TerminalProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const providerSelect = await screen.findByLabelText('Provider');
    await user.selectOptions(providerSelect, 'codex');
    expect(updateThread).toHaveBeenCalledWith('th-1', { provider: 'codex', model: null });
    expect(await screen.findByText('Switched to Codex')).toBeInTheDocument();

    const pushBtn = await screen.findByRole('button', { name: 'Push' });
    await user.click(pushBtn);
    expect(gitPush).toHaveBeenCalledWith('th-1', { branch: 'feat/alpha', confirmDefaultBranch: false });
    expect(await screen.findByText('Pushed feat/alpha')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Create PR' }));
    const dialog = await screen.findByRole('dialog', { name: 'Create Pull Request' });
    await user.click(within(dialog).getByRole('button', { name: 'Create PR' }));
    expect(gitCreatePr).toHaveBeenCalled();
    expect(await screen.findByText('PR #99 opened')).toBeInTheDocument();
  });

  it('supports inline session rename in the rail, Export modal, and Shadow Checkpoints modal', async () => {
    const t1 = makeThread('th-1', 'Alpha auth refactor', { updatedAt: '2026-12-17T02:00:00.000Z' });
    const renameThread = vi.fn(async (_id: string, title: string) => ({
      ok: true as const,
      value: makeThread('th-1', title, { updatedAt: '2026-12-17T02:00:00.000Z' }),
    }));
    const checkpoints = [
      { id: 'cp_111122223333', label: 'initial', created_at: '2026-12-22T00:00:00Z', workspace: '/ws/alpha' },
    ];
    const listCheckpoints = vi.fn(async () => ({ ok: true as const, value: checkpoints }));
    const createCheckpoint = vi.fn(async (_id: string, label?: string) => ({
      ok: true as const,
      value: {
        id: 'cp_444455556666',
        label: label ?? 'manual',
        created_at: '2026-12-22T01:00:00Z',
        workspace: '/ws/alpha',
      },
    }));
    const restoreCheckpoint = vi.fn(async () => ({
      ok: true as const,
      value: { restored_id: 'cp_111122223333', safety_checkpoint: 'cp_999900001111', workspace: '/ws/alpha' },
    }));
    const pruneCheckpoints = vi.fn(async () => ({
      ok: true as const,
      value: { workspace: '/ws/alpha', kept: 20, pruned: 1 },
    }));

    const bridge: FocusBridge = {
      ...makeBridge([t1]),
      renameThread,
      listCheckpoints,
      createCheckpoint,
      restoreCheckpoint,
      pruneCheckpoints,
    };

    const store = new FocusStore(bridge);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/focus?thread=th-1']}>
          <TerminalProvider>
            <FocusProvider store={store}>
              <Routes>
                <Route path="/focus" element={<FocusView />} />
              </Routes>
            </FocusProvider>
          </TerminalProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const nav = await screen.findByRole('navigation', { name: 'Sessions' });
    const threadBtn = await within(nav).findByRole('button', { name: /Alpha auth refactor/ });
    threadBtn.focus();
    const renameBtn = within(nav).getByRole('button', { name: 'Rename Alpha auth refactor', hidden: true });
    await user.click(renameBtn);

    const renameInput = within(nav).getByLabelText('Rename session Alpha auth refactor');
    await user.clear(renameInput);
    await user.type(renameInput, 'Renamed in rail{Enter}');
    await waitFor(() => expect(renameThread).toHaveBeenCalledWith('th-1', 'Renamed in rail'));
    await waitFor(() => expect(screen.getByRole('heading', { level: 1, name: 'Renamed in rail' })).toBeInTheDocument());

    // Export modal via Header Export button
    await user.click(screen.getByRole('button', { name: 'Export' }));
    const exportDialog = await screen.findByRole('dialog', { name: 'Export Session' });
    expect(exportDialog).toHaveTextContent('# Renamed in rail');
    await user.click(within(exportDialog).getByRole('button', { name: 'Close' }));

    // Shadow Checkpoints modal via Session tools select
    await user.selectOptions(screen.getByLabelText('Session tools'), 'checkpoints');
    const cpDialog = await screen.findByRole('dialog', { name: 'Shadow Checkpoints' });
    expect(cpDialog).toHaveTextContent('cp_111122223');

    await user.type(within(cpDialog).getByLabelText('Checkpoint label'), 'before-deploy');
    await user.click(within(cpDialog).getByRole('button', { name: 'Create Checkpoint' }));
    await waitFor(() => expect(createCheckpoint).toHaveBeenCalledWith('th-1', 'before-deploy'));

    await user.click(within(cpDialog).getByRole('button', { name: 'Restore' }));
    const restoreConfirm = await screen.findByRole('dialog', { name: /Restore checkpoint/i });
    await user.click(within(restoreConfirm).getByRole('button', { name: 'Restore checkpoint' }));
    await waitFor(() => expect(restoreCheckpoint).toHaveBeenCalledWith('th-1', 'cp_111122223333'));

    await user.click(within(cpDialog).getByRole('button', { name: 'Prune Old Checkpoints' }));
    const pruneConfirm = await screen.findByRole('dialog', { name: 'Prune old checkpoints?' });
    await user.click(within(pruneConfirm).getByRole('button', { name: 'Prune checkpoints' }));
    await waitFor(() => expect(pruneCheckpoints).toHaveBeenCalledWith('th-1', 20));
  });

  it('matches a session in project workspace_root to its multi-repo Universal Project and defaults git inspection to the first repo', async () => {
    const gitChanges = vi.fn(async () => ({
      ok: true as const,
      value: { branch: 'main', changes: [], truncated: false },
    }));
    const tWs = makeThread('th-ws', 'Cross-repo workspace task', {
      projectName: 'Veasel',
      cwd: '/data/workspaces/veasel',
      updatedAt: '2026-12-17T03:00:00.000Z',
    });
    const bridge: FocusBridge = {
      ...makeBridge([tWs]),
      gitChanges,
    };
    const store = new FocusStore(bridge);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/focus?thread=th-ws']}>
          <TerminalProvider>
            <FocusProvider store={store}>
              <Routes>
                <Route path="/focus" element={<FocusView />} />
              </Routes>
            </FocusProvider>
          </TerminalProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByRole('button', { name: /2 repos/i })).toBeInTheDocument();
    await waitFor(() => expect(gitChanges).toHaveBeenCalledWith('th-ws', '/repos/veasel-labs/veasel'));
  });

  it('always renders Model and Reasoning effort selects in Header and persists reasoningEffort changes', async () => {
    const t1 = makeThread('th-effort', 'Effort session', { provider: 'codex', reasoningEffort: 'medium' });
    const updateThread = vi.fn(
      async (_id: string, patch: { model?: string | null; reasoningEffort?: string | null }) => ({
        ok: true as const,
        value: makeThread('th-effort', 'Effort session', {
          provider: 'codex',
          model: patch.model !== undefined ? patch.model : t1.model,
          reasoningEffort: patch.reasoningEffort !== undefined ? patch.reasoningEffort : t1.reasoningEffort,
        }),
      }),
    );
    const bridge: FocusBridge = {
      ...makeBridge([t1]),
      providers: async () => [
        {
          id: 'codex',
          label: 'Codex',
          installed: true,
          binary: '/usr/bin/codex',
          version: '1.0',
          auth: 'ready',
          authDetail: 'ok',
          signInHint: null,
          models: [],
          supportedEfforts: ['minimal', 'low', 'medium', 'high', 'xhigh'],
          capabilities: {
            sessions: true,
            approvals: true,
            interrupt: true,
            resume: true,
            modelSwitch: true,
            sendWhileRunning: true,
          },
          checkedAt: '2026-12-30T00:00:00Z',
        },
      ],
      updateThread,
    };

    const store = new FocusStore(bridge);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/focus?thread=th-effort']}>
          <TerminalProvider>
            <FocusProvider store={store}>
              <Routes>
                <Route path="/focus" element={<FocusView />} />
              </Routes>
            </FocusProvider>
          </TerminalProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const modelSelect = await screen.findByLabelText('Model');
    expect(modelSelect.tagName).toBe('SELECT');
    await user.selectOptions(modelSelect, 'gpt-5.3-codex');
    expect(updateThread).toHaveBeenCalledWith('th-effort', { model: 'gpt-5.3-codex' });

    const effortSelect = screen.getByLabelText('Reasoning effort');
    expect(effortSelect.tagName).toBe('SELECT');
    expect(effortSelect).toHaveValue('medium');
    await user.selectOptions(effortSelect, 'xhigh');
    expect(updateThread).toHaveBeenCalledWith('th-effort', { reasoningEffort: 'xhigh' });
  });
});
