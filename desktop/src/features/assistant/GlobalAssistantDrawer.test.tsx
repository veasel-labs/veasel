import type { ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FocusStore } from '../../data/focus';
import type {
  AssistantActivityPage,
  AssistantChatTurn,
  AssistantCreateSessionInput,
  AssistantDeleteSessionResponse,
  AssistantManifestSyncResponse,
  AssistantRenameSessionResponse,
  AssistantResetResponse,
  AssistantSendMessageInput,
  AssistantSendMessageResponse,
  AssistantSession,
  AssistantSessionOperation,
  AssistantSessionResponse,
  AssistantSessionsListResponse,
  AssistantStateResponse,
  CleanSlateManifest,
  VeaselAssistantState,
} from '../../lib/api';
import Shell from '../../shell/Shell';
import type { FocusBridge, FocusLiveUpdate } from '../../types/focus';

const assistantMocks = vi.hoisted(() => {
  const focusStore = { current: null as FocusStore | null };

  const makeState = (overrides: Partial<VeaselAssistantState> = {}): VeaselAssistantState => ({
    version: '0.145.0-unified',
    data_dir: '/home/ulisesjcf/.local/share/veasel',
    manifest_path: '/home/ulisesjcf/.config/veasel/veasel.manifest.json',
    manifest_exists: true,
    manifest_in_sync: true,
    project_count: 10,
    repo_count: 70,
    session_count: 3,
    group_count: 4,
    preset_count: 6,
    automation_count: 0,
    attention_count: 0,
    active_provider: 'agy',
    active_model: 'default',
    model_ready: true,
    execution_policy: {
      allow_auto_edit: true,
      allow_autonomous: false,
      default_policy: 'auto-edit',
      effective_allow_auto_edit: true,
      effective_allow_autonomous: false,
      env_allow_auto_edit: false,
      env_allow_autonomous: false,
    },
    studios: [],
    ...overrides,
  });

  const baseSession: AssistantSession = {
    id: 'assistant-sess-1',
    title: 'Veasel Management Assistant',
    directory: '/home/ulisesjcf/.local/share/veasel',
    created_at: '2026-12-17T12:00:00Z',
    preferred_provider: 'agy',
    preferred_model: 'default',
    permission_mode: 'accept-edits',
    prefs_version: 1,
    last_provider: 'agy',
    last_model: 'default',
    session_kind: 'veasel_assistant',
  };

  let stateSnapshot: VeaselAssistantState = makeState();
  let sessionsMap = new Map<string, { session: AssistantSession; messages: AssistantChatTurn[] }>();
  let activeSessionId = baseSession.id;
  let sessionSeq = 2;
  let turnSeq = 1;

  const ensureSession = (id?: string) => {
    const targetId = id && sessionsMap.has(id) ? id : activeSessionId;
    const found = sessionsMap.get(targetId);
    if (found) return found;
    const first = Array.from(sessionsMap.values())[0];
    if (first) return first;
    const fallback = { session: { ...baseSession }, messages: [] as AssistantChatTurn[] };
    sessionsMap.set(fallback.session.id, fallback);
    activeSessionId = fallback.session.id;
    return fallback;
  };

  const listAssistantSessions = vi.fn(async (): Promise<AssistantSessionsListResponse> => ({
    ok: true,
    active_session_id: activeSessionId,
    state: stateSnapshot,
    sessions: Array.from(sessionsMap.values()).map(({ session, messages }) => ({
      id: session.id,
      title: session.title,
      message_count: messages.length,
      created_at: session.created_at,
      updated_at: messages.at(-1)?.created_at || session.created_at,
      preferred_provider: session.preferred_provider,
      preferred_model: session.preferred_model,
      permission_mode: session.permission_mode,
      active_turn: false,
    })),
  }));

  const createAssistantSession = vi.fn(
    async (input: AssistantCreateSessionInput = {}): Promise<AssistantSessionResponse> => {
      const id = `assistant-sess-${sessionSeq++}`;
      const created: AssistantSession = {
        ...baseSession,
        id,
        title: input.title?.trim() || `Chat ${sessionSeq - 1}`,
        created_at: '2026-12-17T12:04:00Z',
      };
      sessionsMap.set(id, { session: created, messages: [] });
      activeSessionId = id;
      return {
        ok: true,
        session: created,
        messages: [],
        state: stateSnapshot,
      };
    },
  );

  const renameAssistantSession = vi.fn(async (id: string, title: string): Promise<AssistantRenameSessionResponse> => {
    const entry = ensureSession(id);
    entry.session = { ...entry.session, title };
    return { ok: true, session: entry.session };
  });

  const deleteAssistantSession = vi.fn(async (id: string): Promise<AssistantDeleteSessionResponse> => {
    sessionsMap.delete(id);
    if (activeSessionId === id) {
      activeSessionId = Array.from(sessionsMap.keys())[0] ?? baseSession.id;
    }
    return { ok: true, deleted_id: id };
  });

  const getAssistantSession = vi.fn(async (sessionId?: string): Promise<AssistantSessionResponse> => {
    const entry = ensureSession(sessionId);
    return {
      ok: true,
      session: entry.session,
      messages: [...entry.messages],
      state: stateSnapshot,
    };
  });

  const getAssistantState = vi.fn(async (): Promise<AssistantStateResponse> => ({
    ok: true,
    state: stateSnapshot,
  }));

  const sendAssistantMessage = vi.fn(
    async (input: AssistantSendMessageInput): Promise<AssistantSendMessageResponse> => {
      const entry = ensureSession(input.session_id);
      const userTurn: AssistantChatTurn = {
        id: turnSeq++,
        session_id: entry.session.id,
        role: 'user',
        content: input.content,
        created_at: '2026-12-17T12:01:00Z',
      };
      const replyContent =
        input.content === '/overview'
          ? 'Live Veasel overview: 10 projects, 70 repos, 4 groups, manifest synced.'
          : `Assistant reply to: ${input.content}`;
      const assistantTurn: AssistantChatTurn = {
        id: turnSeq++,
        session_id: entry.session.id,
        role: 'assistant',
        content: replyContent,
        created_at: '2026-12-17T12:01:01Z',
      };
      entry.messages = [...entry.messages, userTurn, assistantTurn];
      return {
        messages: [userTurn, assistantTurn],
        provider: 'agy',
        model: 'default',
      };
    },
  );

  const getSessionOperation = vi.fn(
    async (sessionId: string, operationId: string): Promise<AssistantSessionOperation> => ({
      id: operationId,
      session_id: sessionId,
      status: 'running',
      provider: 'agy',
      model: 'default',
    }),
  );

  const appendSessionTurns = (turns: AssistantChatTurn[], sessionId?: string) => {
    const entry = ensureSession(sessionId);
    entry.messages = [...entry.messages, ...turns];
  };

  const syncAssistantManifest = vi.fn(async (): Promise<AssistantManifestSyncResponse> => {
    stateSnapshot = makeState({ manifest_exists: true, manifest_in_sync: true });
    return {
      ok: true,
      path: '/home/ulisesjcf/.config/veasel/veasel.manifest.json',
      project_groups: 4,
      projects: 10,
      presets: 6,
      automations: 0,
    };
  });

  const resetAssistantSession = vi.fn(async (): Promise<AssistantResetResponse> => {
    const fresh: AssistantSession = {
      ...baseSession,
      id: `assistant-sess-${sessionSeq++}`,
      created_at: '2026-12-17T12:05:00Z',
    };
    sessionsMap.clear();
    sessionsMap.set(fresh.id, { session: fresh, messages: [] });
    activeSessionId = fresh.id;
    return { ok: true, session: fresh };
  });

  const listAssistantActivity = vi.fn(async (sessionId: string): Promise<AssistantActivityPage> => ({
    ok: true,
    session_id: sessionId,
    items: [],
    has_more: false,
    total_in_page: 0,
  }));

  const exportManifest = vi.fn(async (): Promise<CleanSlateManifest> => ({
    schema_version: 1,
    project_groups: [
      { id: 'core-platforms', name: 'Core Platforms & Research', description: 'Flagship ecosystems' },
      { id: 'create-app', name: 'Create App Scaffolding', description: 'Scaffolding CLIs' },
    ],
    projects: [],
    presets: [],
    automations: [],
  }));

  const projects = vi.fn(async () => ({
    ok: true,
    projects: [
      {
        id: 'hornero-os',
        name: 'HorneroOS',
        target: '/repos/HorneroOS/hornero',
        status: 'active',
        kind: 'multidisciplinary',
        repositories: [{ id: 'hornero', name: 'hornero', path: '/repos/HorneroOS/hornero' }],
      },
      {
        id: 'veasel',
        name: 'Veasel Labs',
        target: '/repos/veasel-labs/veasel',
        status: 'active',
        kind: 'multidisciplinary',
        repositories: [{ id: 'veasel', name: 'veasel', path: '/repos/veasel-labs/veasel' }],
      },
    ],
  }));

  const resetFixtures = (stateOverrides: Partial<VeaselAssistantState> = {}) => {
    stateSnapshot = makeState(stateOverrides);
    sessionsMap = new Map([[baseSession.id, { session: { ...baseSession }, messages: [] }]]);
    activeSessionId = baseSession.id;
    sessionSeq = 2;
    turnSeq = 1;
  };

  return {
    focusStore,
    listAssistantSessions,
    createAssistantSession,
    renameAssistantSession,
    deleteAssistantSession,
    getAssistantSession,
    getAssistantState,
    sendAssistantMessage,
    getSessionOperation,
    appendSessionTurns,
    syncAssistantManifest,
    resetAssistantSession,
    listAssistantActivity,
    exportManifest,
    projects,
    resetFixtures,
  };
});

vi.mock('../../data/veasel-focus', () => ({
  useVeaselFocusStore: () => assistantMocks.focusStore.current,
  resolveVeaselBackendUrl: async () => 'http://127.0.0.1:4097',
}));

vi.mock('../../data/backend', () => {
  const client = {
    listStudios: async () => ({ ok: true, studios: [] }),
    projects: assistantMocks.projects,
    eventsUrl: () => 'http://127.0.0.1:4097/api/v1/events',
    listAssistantSessions: assistantMocks.listAssistantSessions,
    createAssistantSession: assistantMocks.createAssistantSession,
    renameAssistantSession: assistantMocks.renameAssistantSession,
    deleteAssistantSession: assistantMocks.deleteAssistantSession,
    getAssistantSession: assistantMocks.getAssistantSession,
    getAssistantState: assistantMocks.getAssistantState,
    sendAssistantMessage: assistantMocks.sendAssistantMessage,
    getSessionOperation: assistantMocks.getSessionOperation,
    syncAssistantManifest: assistantMocks.syncAssistantManifest,
    resetAssistantSession: assistantMocks.resetAssistantSession,
    listAssistantActivity: assistantMocks.listAssistantActivity,
    exportManifest: assistantMocks.exportManifest,
  };
  const backendState = {
    client,
    backend: { harness: { path: '/home/ulisesjcf/.local/share/veasel', source: 'env' } },
    backendUrl: 'http://127.0.0.1:4097',
    restartBackend: async () => {},
  };
  return {
    requireClient: (c: unknown) => c,
    useBackend: () => backendState,
    useHealth: () => ({ data: { version: '0.145.0-unified' } }),
  };
});

vi.mock('../../data/live', () => ({
  LiveProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock('../../data/terminal', () => ({
  TerminalProvider: ({ children }: { children: ReactNode }) => <>{children}</>,
  useTerminalSessions: () => ({
    available: false,
    loading: false,
    sessions: [],
    extras: {},
    activeId: null,
    creating: false,
    setCreating: () => {},
    setActiveId: () => {},
    focusSession: () => false,
    create: async () => null,
    stop: async () => false,
    close: async () => {},
    restart: async () => {},
  }),
}));

vi.mock('../focus/FocusView', () => ({
  default: () => (
    <div>
      <h1>Focus workspace</h1>
      <input aria-label="Mock focus input" />
      <div className="xterm">
        <div data-testid="xterm-terminal" />
      </div>
    </div>
  ),
}));

function noopFocusBridge(): FocusBridge {
  return {
    providers: async () => [],
    listThreads: async () => [],
    listOperations: async () => [],
    createThread: async () => ({ ok: false, error: 'noop' }),
    readThread: async () => null,
    updateThread: async () => ({ ok: false, error: 'noop' }),
    deleteThread: async () => ({ ok: true, value: true }),
    send: async () => ({ ok: true, value: true }),
    respondApproval: async () => ({ ok: true, value: true }),
    respondUserInput: async () => ({ ok: false, error: 'noop' }),
    interrupt: async () => ({ ok: true, value: true }),
    gitChanges: async () => ({ ok: true, value: { branch: 'main', changes: [], truncated: false } }),
    gitDiff: async (_id, path, staged) => ({ ok: true, value: { path, staged, diff: '', truncated: false } }),
    onUpdate: () => () => {},
  };
}

function renderShell(initialHash = '#/focus') {
  window.location.hash = initialHash;
  const qc = new QueryClient({
    defaultOptions: {
      queries: { retry: false },
      mutations: { retry: false },
    },
  });
  return render(
    <QueryClientProvider client={qc}>
      <Shell />
    </QueryClientProvider>,
  );
}

class MockEventSource {
  static instances: MockEventSource[] = [];
  readonly url: string;
  closed = false;
  private listeners = new Map<string, Set<(event: MessageEvent) => void>>();

  constructor(url: string) {
    this.url = url;
    MockEventSource.instances.push(this);
  }

  addEventListener(type: string, listener: (event: MessageEvent) => void) {
    let set = this.listeners.get(type);
    if (!set) {
      set = new Set();
      this.listeners.set(type, set);
    }
    set.add(listener);
  }

  removeEventListener(type: string, listener: (event: MessageEvent) => void) {
    this.listeners.get(type)?.delete(listener);
  }

  close() {
    this.closed = true;
  }

  emit(type: string, payload?: unknown, lastEventId = '') {
    const event = {
      type,
      data: payload !== undefined ? JSON.stringify(payload) : '',
      lastEventId,
    } as MessageEvent;
    for (const listener of this.listeners.get(type) ?? []) {
      listener(event);
    }
  }
}

const originalEventSource = (globalThis as { EventSource?: unknown }).EventSource;

describe('GlobalAssistantDrawer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    MockEventSource.instances = [];
    assistantMocks.resetFixtures();
    assistantMocks.focusStore.current = new FocusStore(noopFocusBridge());
  });

  afterEach(() => {
    if (originalEventSource === undefined) {
      delete (globalThis as { EventSource?: unknown }).EventSource;
    } else {
      (globalThis as { EventSource?: unknown }).EventSource = originalEventSource;
    }
  });

  it('opens from TopBar Assistant button and Ctrl+Shift+A, while ignoring Ctrl+Shift+A inside input or .xterm', async () => {
    const user = userEvent.setup();
    renderShell('#/focus');

    expect(await screen.findByRole('heading', { level: 1, name: 'Focus workspace' })).toBeInTheDocument();

    // Ignored when target is an <input>
    const plainInput = screen.getByLabelText('Mock focus input');
    fireEvent.keyDown(plainInput, { key: 'a', ctrlKey: true, shiftKey: true });
    expect(screen.queryByRole('dialog', { name: 'Veasel Management Assistant' })).not.toBeInTheDocument();

    // Ignored when target is inside .xterm
    const xtermInner = screen.getByTestId('xterm-terminal');
    fireEvent.keyDown(xtermInner, { key: 'A', ctrlKey: true, shiftKey: true });
    expect(screen.queryByRole('dialog', { name: 'Veasel Management Assistant' })).not.toBeInTheDocument();

    // Opens via Ctrl+Shift+A outside editable / .xterm elements (key events bubble from document.body to window)
    fireEvent.keyDown(document.body, { key: 'A', ctrlKey: true, shiftKey: true });
    expect(await screen.findByRole('dialog', { name: 'Veasel Management Assistant' })).toBeInTheDocument();

    // Closes via Ctrl+Shift+A toggle
    fireEvent.keyDown(document.body, { key: 'a', ctrlKey: true, shiftKey: true });
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Veasel Management Assistant' })).not.toBeInTheDocument();
    });

    // Opens from TopBar "Assistant" button
    await user.click(screen.getByRole('button', { name: 'Assistant' }));
    expect(await screen.findByRole('dialog', { name: 'Veasel Management Assistant' })).toBeInTheDocument();
  });

  it('renders live state chips, quick action chips, sends messages via POST /v1/assistant/messages, syncs manifest, resets, and opens /assistant', async () => {
    const user = userEvent.setup();
    assistantMocks.resetFixtures({ manifest_in_sync: false, manifest_exists: true });
    renderShell('#/focus');

    await user.click(await screen.findByRole('button', { name: 'Assistant' }));
    const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });

    // Live state chips
    const stateStrip = await within(drawer).findByLabelText('Live Veasel state');
    expect(within(stateStrip).getByText('10 projects')).toBeInTheDocument();
    expect(within(stateStrip).getByText('70 repos')).toBeInTheDocument();
    expect(within(stateStrip).getByText('4 groups')).toBeInTheDocument();
    expect(within(stateStrip).getByText('3 sessions')).toBeInTheDocument();
    expect(within(stateStrip).getByText('Provider: agy / default')).toBeInTheDocument();
    expect(within(stateStrip).getByText('Manifest: out of sync')).toBeInTheDocument();

    // Quick action chips
    const quickActions = within(drawer).getByRole('group', { name: 'Quick assistant actions' });
    expect(within(quickActions).getByRole('button', { name: 'Overview' })).toBeInTheDocument();
    expect(within(quickActions).getByRole('button', { name: 'List Projects' })).toBeInTheDocument();
    expect(within(quickActions).getByRole('button', { name: 'Discover Unlinked Repos' })).toBeInTheDocument();
    expect(within(quickActions).getByRole('button', { name: 'Sync Manifest' })).toBeInTheDocument();
    expect(within(quickActions).getByRole('button', { name: 'Show Config' })).toBeInTheDocument();

    // Click Overview quick action chip -> sends /overview via sendAssistantMessage with session_id & ui_context
    await user.click(within(quickActions).getByRole('button', { name: 'Overview' }));
    await waitFor(() => {
      expect(assistantMocks.sendAssistantMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          content: '/overview',
          session_id: 'assistant-sess-1',
          ui_context: expect.objectContaining({ route: '/focus', view_title: 'Focus' }),
        }),
        expect.objectContaining({ preferAsync: expect.any(Boolean) }),
      );
    });
    expect(
      await within(drawer).findByText('Live Veasel overview: 10 projects, 70 repos, 4 groups, manifest synced.'),
    ).toBeInTheDocument();

    // Send a custom prompt via composer
    const composer = within(drawer).getByLabelText('Message Veasel Management Assistant');
    await user.type(composer, 'Show HorneroOS details');
    await user.click(within(drawer).getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(assistantMocks.sendAssistantMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          content: 'Show HorneroOS details',
          session_id: 'assistant-sess-1',
          ui_context: expect.objectContaining({ route: '/focus', view_title: 'Focus' }),
        }),
        expect.objectContaining({ preferAsync: expect.any(Boolean) }),
      );
    });
    expect(await within(drawer).findByText('Assistant reply to: Show HorneroOS details')).toBeInTheDocument();

    // Sync Manifest header button
    const drawerHeader = drawer.querySelector('header')!;
    await user.click(within(drawerHeader).getByRole('button', { name: 'Sync Manifest' }));
    await waitFor(() => {
      expect(assistantMocks.syncAssistantManifest).toHaveBeenCalledTimes(1);
    });
    expect(
      await within(drawer).findByText(
        'Synced manifest to /home/ulisesjcf/.config/veasel/veasel.manifest.json (10 projects, 4 groups).',
      ),
    ).toBeInTheDocument();
    await waitFor(() => {
      expect(within(stateStrip).getByText('Manifest: synced')).toBeInTheDocument();
    });

    // Reset header button opens confirmation dialog before resetting
    await user.click(within(drawer).getByRole('button', { name: 'Reset' }));
    const confirmResetDialog = await screen.findByRole('dialog', { name: 'Reset assistant session?' });
    await user.click(within(confirmResetDialog).getByRole('button', { name: 'Reset session' }));
    await waitFor(() => {
      expect(assistantMocks.resetAssistantSession).toHaveBeenCalledTimes(1);
    });
    expect(await within(drawer).findByText('Started a fresh assistant session.')).toBeInTheDocument();
    await waitFor(() => {
      expect(within(drawer).queryByText('Assistant reply to: Show HorneroOS details')).not.toBeInTheDocument();
    });

    // Open Full View navigates to /assistant and renders AssistantView
    await user.click(within(drawer).getByRole('button', { name: 'Open Full View' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Veasel Management Assistant' })).not.toBeInTheDocument();
    });
    expect(await screen.findByRole('heading', { level: 1, name: 'Veasel Management Assistant' })).toBeInTheDocument();
    const stateSummary = screen.getByLabelText('Live Veasel state summary');
    await user.click(within(stateSummary).getByRole('tab', { name: /Projects & Groups/i }));
    expect(await within(stateSummary).findByText('Core Platforms & Research')).toBeInTheDocument();
    expect(await within(stateSummary).findByRole('link', { name: 'HorneroOS' })).toBeInTheDocument();
  });

  it('scopes EventSource to active operation_id, deduplicates repeated event IDs, and ignores stale completions', async () => {
    (globalThis as { EventSource?: unknown }).EventSource = MockEventSource;
    const user = userEvent.setup();

    assistantMocks.sendAssistantMessage.mockResolvedValueOnce({
      accepted: true,
      session_id: 'assistant-sess-1',
      operation_id: 'op-live-1',
      status: 'queued',
    } as AssistantSendMessageResponse);

    renderShell('#/focus');
    await user.click(await screen.findByRole('button', { name: 'Assistant' }));
    const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });

    // No EventSource is opened while idle before an async turn starts
    expect(MockEventSource.instances).toHaveLength(0);

    const composer = within(drawer).getByLabelText('Message Veasel Management Assistant');
    await user.type(composer, 'Audit projects');
    await user.click(within(drawer).getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(MockEventSource.instances).toHaveLength(1);
    });
    expect(await within(drawer).findByText('Veasel Assistant · Working…')).toBeInTheDocument();

    const source = MockEventSource.instances[0]!;

    // Historical / wrong-operation completion must be ignored
    act(() => {
      source.emit(
        'session.turn_completed',
        {
          id: 900,
          session_id: 'assistant-sess-1',
          data: { operation_id: 'op-old-999', status: 'completed' },
        },
        'evt-old-999',
      );
    });
    expect(within(drawer).getByText('Veasel Assistant · Working…')).toBeInTheDocument();
    expect(source.closed).toBe(false);

    // Duplicate assistant.delta event IDs must not append twice
    act(() => {
      source.emit(
        'assistant.delta',
        {
          id: 101,
          session_id: 'assistant-sess-1',
          data: { operation_id: 'op-live-1', delta: 'Chunk 1 ' },
        },
        'evt-delta-1',
      );
      source.emit(
        'assistant.delta',
        {
          id: 101,
          session_id: 'assistant-sess-1',
          data: { operation_id: 'op-live-1', delta: 'Chunk 1 ' },
        },
        'evt-delta-1',
      );
      source.emit(
        'assistant.delta',
        {
          id: 102,
          session_id: 'assistant-sess-1',
          data: { operation_id: 'op-live-1', delta: 'done.' },
        },
        'evt-delta-2',
      );
    });

    expect(await within(drawer).findByText('Chunk 1 done.')).toBeInTheDocument();
    expect(within(drawer).queryByText(/Chunk 1\s+Chunk 1/)).not.toBeInTheDocument();

    // Persisted messages are ready when completion invalidates session query
    assistantMocks.appendSessionTurns([
      {
        id: 10,
        session_id: 'assistant-sess-1',
        role: 'user',
        content: 'Audit projects',
        created_at: '2026-12-17T12:10:00Z',
      },
      {
        id: 11,
        session_id: 'assistant-sess-1',
        role: 'assistant',
        content: 'Chunk 1 done.',
        created_at: '2026-12-17T12:10:02Z',
      },
    ]);

    act(() => {
      source.emit(
        'session.turn_completed',
        {
          id: 103,
          session_id: 'assistant-sess-1',
          data: { operation_id: 'op-live-1', status: 'completed' },
        },
        'evt-done-1',
      );
    });

    await waitFor(() => {
      expect(within(drawer).queryByText('Veasel Assistant · Working…')).not.toBeInTheDocument();
    });
    expect(source.closed).toBe(true);
    expect(await within(drawer).findByText('Chunk 1 done.')).toBeInTheDocument();
  });

  it('settles busy state via 1500ms fallback polling when EventSource drops with error', async () => {
    (globalThis as { EventSource?: unknown }).EventSource = MockEventSource;
    const user = userEvent.setup();

    assistantMocks.sendAssistantMessage.mockResolvedValueOnce({
      accepted: true,
      session_id: 'assistant-sess-1',
      operation_id: 'op-live-2',
      status: 'queued',
    } as AssistantSendMessageResponse);

    assistantMocks.getSessionOperation.mockResolvedValueOnce({
      id: 'op-live-2',
      session_id: 'assistant-sess-1',
      status: 'completed',
      provider: 'agy',
      model: 'default',
    });

    renderShell('#/focus');
    await user.click(await screen.findByRole('button', { name: 'Assistant' }));
    const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });

    const composer = within(drawer).getByLabelText('Message Veasel Management Assistant');
    await user.type(composer, 'Sync status');
    await user.click(within(drawer).getByRole('button', { name: 'Send' }));

    await waitFor(() => {
      expect(MockEventSource.instances).toHaveLength(1);
    });
    expect(await within(drawer).findByText('Veasel Assistant · Working…')).toBeInTheDocument();

    const source = MockEventSource.instances[0]!;
    act(() => {
      source.emit('error');
    });
    expect(source.closed).toBe(true);

    // 1500ms fallback poll queries getSessionOperation and settles busy state cleanly
    await waitFor(
      () => {
        expect(assistantMocks.getSessionOperation).toHaveBeenCalledWith('assistant-sess-1', 'op-live-2');
        expect(within(drawer).queryByText('Veasel Assistant · Working…')).not.toBeInTheDocument();
      },
      { timeout: 3500 },
    );
  });

  it('renders copy buttons on code blocks and tool receipts plus clickable project deep-link chips', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    assistantMocks.appendSessionTurns([
      {
        id: 21,
        session_id: 'assistant-sess-1',
        role: 'assistant',
        content: 'Inspect HorneroOS build:\n```bash\nv test .\n```',
        created_at: '2026-12-17T12:15:00Z',
      },
    ]);
    assistantMocks.listAssistantActivity.mockResolvedValueOnce({
      ok: true,
      session_id: 'assistant-sess-1',
      items: [
        {
          id: 9,
          event_kind: 'tool',
          title: 'Tool call: list_projects',
          summary: '10 projects found',
          detail: '{"count":10}',
          created_at: '2026-12-17T12:15:01Z',
        },
      ],
      has_more: false,
      total_in_page: 1,
    });

    renderShell('#/focus');
    await user.click(await screen.findByRole('button', { name: 'Assistant' }));
    const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });

    const copyCodeBtn = await within(drawer).findByRole('button', { name: 'Copy bash block' });
    await user.click(copyCodeBtn);
    expect(writeText).toHaveBeenCalledWith('v test .');

    const receiptsToggle = await within(drawer).findByRole('button', { name: /Tool receipts \(1\)/i });
    await user.click(receiptsToggle);
    const copyReceiptBtn = await within(drawer).findByRole('button', { name: 'Copy receipt list_projects' });
    await user.click(copyReceiptBtn);
    expect(writeText).toHaveBeenCalledWith('{"count":10}');

    const deepLinkChip = await within(drawer).findByRole('button', { name: 'Open project: HorneroOS' });
    await user.click(deepLinkChip);
    await waitFor(() => {
      expect(window.location.hash).toContain('/projects/hornero-os');
    });
  });

  it('reactively updates session deep-link chips when focusStore threads change and cleans up CopyButton timer on unmount', async () => {
    const user = userEvent.setup();
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });

    let emitUpdate: ((event: FocusLiveUpdate) => void) | null = null;
    const dynamicThreads = [
      {
        id: 'thread-alpha-99',
        title: 'Alpha Thread',
        workspace: '/ws',
        projectName: 'veasel',
        cwd: '/ws',
        provider: 'claude' as const,
        model: 'claude-sonnet',
        resolvedModel: 'claude-sonnet',
        permissionMode: 'ask' as const,
        providerSessionId: null,
        status: 'idle' as const,
        createdAt: '2026-12-17T12:00:00Z',
        updatedAt: '2026-12-17T12:00:00Z',
        turns: 0,
        lastError: null,
        usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
      },
    ];
    const bridge = noopFocusBridge();
    bridge.listThreads = async () => [];
    bridge.onUpdate = (listener) => {
      emitUpdate = (ev) => listener(ev);
      return () => {
        emitUpdate = null;
      };
    };
    assistantMocks.focusStore.current = new FocusStore(bridge);

    assistantMocks.appendSessionTurns([
      {
        id: 31,
        session_id: 'assistant-sess-1',
        role: 'assistant',
        content: 'Check thread-alpha-99:\n```ts\nconst x = 1;\n```',
        created_at: '2026-12-17T12:20:00Z',
      },
    ]);

    const view = renderShell('#/focus');
    await user.click(await screen.findByRole('button', { name: 'Assistant' }));
    const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });

    expect(within(drawer).queryByRole('button', { name: 'Open session: thread-alpha-99' })).not.toBeInTheDocument();

    await act(async () => {
      emitUpdate?.({ kind: 'thread', thread: dynamicThreads[0]! });
    });

    expect(await within(drawer).findByRole('button', { name: 'Open session: thread-alpha-99' })).toBeInTheDocument();

    const copyBtn = within(drawer).getByRole('button', { name: 'Copy ts block' });
    await user.click(copyBtn);
    expect(within(drawer).getByRole('button', { name: 'Copy ts block' })).toHaveTextContent('Copied');

    const clearTimeoutSpy = vi.spyOn(globalThis, 'clearTimeout');
    view.unmount();
    expect(clearTimeoutSpy).toHaveBeenCalled();
    clearTimeoutSpy.mockRestore();
  });

  it('renders RPG nameplate, companion portrait with fallback, and closes on Escape while restoring focus', async () => {
    const user = userEvent.setup();
    renderShell('#/focus');

    const triggerBtn = await screen.findByRole('button', { name: 'Assistant' });
    await user.click(triggerBtn);
    const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });

    // Full-screen non-skippable cutscene modal: aria-modal="true" and clicking backdrop does not dismiss
    expect(drawer).toHaveAttribute('aria-modal', 'true');
    fireEvent.click(drawer);
    expect(screen.getByRole('dialog', { name: 'Veasel Management Assistant' })).toBeInTheDocument();

    // Nameplate and initial Ready status
    expect(within(drawer).getByText('VEASEL · ASSISTANT')).toBeInTheDocument();
    expect(within(drawer).getByText('Ready')).toBeInTheDocument();

    // Companion portrait with image fallback to architect portrait
    const portrait = within(drawer).getByRole('img', { name: 'Veasel Companion' });
    expect(portrait).toHaveAttribute('data-status', 'idle');
    const portraitImg = portrait.querySelector('img');
    expect(portraitImg).not.toBeNull();
    expect(portraitImg).toHaveAttribute('src', './veasel-companion.png');
    fireEvent.error(portraitImg!);
    expect(portraitImg).toHaveAttribute('src', './world-art/portrait-architect.webp');

    // Escape closes even while focus is inside the composer and restores focus to trigger
    const composer = within(drawer).getByLabelText('Message Veasel Management Assistant');
    expect(composer).toHaveFocus();
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Veasel Management Assistant' })).not.toBeInTheDocument();
    });
    expect(triggerBtn).toHaveFocus();

    // Reopen and close via Close button, then verify scrim click-to-dismiss
    await user.click(triggerBtn);
    const reopened = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });
    await user.click(within(reopened).getByRole('button', { name: 'Close assistant' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Veasel Management Assistant' })).not.toBeInTheDocument();
    });

    await user.click(triggerBtn);
    const reopenedForScrim = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });
    fireEvent.click(within(reopenedForScrim).getByTestId('assistant-scrim'));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Veasel Management Assistant' })).not.toBeInTheDocument();
    });
  });

  it('defaults to compact RPG dialogue showing latest exchange and toggles full History (N)', async () => {
    const user = userEvent.setup();
    assistantMocks.appendSessionTurns([
      {
        id: 1,
        session_id: 'assistant-sess-1',
        role: 'user',
        content: 'First turn prompt',
        created_at: '2026-12-17T12:00:00Z',
      },
      {
        id: 2,
        session_id: 'assistant-sess-1',
        role: 'assistant',
        content: 'First turn answer',
        created_at: '2026-12-17T12:00:05Z',
      },
      {
        id: 3,
        session_id: 'assistant-sess-1',
        role: 'user',
        content: 'Latest turn prompt',
        created_at: '2026-12-17T12:01:00Z',
      },
      {
        id: 4,
        session_id: 'assistant-sess-1',
        role: 'assistant',
        content: 'Latest turn answer',
        created_at: '2026-12-17T12:01:05Z',
      },
    ]);

    renderShell('#/focus');
    await user.click(await screen.findByRole('button', { name: 'Assistant' }));
    const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });

    const timeline = await within(drawer).findByLabelText('Assistant conversation');
    expect(timeline).toHaveAttribute('data-view-mode', 'compact');

    // Only latest exchange is visible in compact RPG dialogue mode
    expect(await within(timeline).findByText('Latest turn prompt')).toBeInTheDocument();
    expect(within(timeline).getByText('Latest turn answer')).toBeInTheDocument();
    expect(within(timeline).queryByText('First turn prompt')).not.toBeInTheDocument();
    expect(within(timeline).queryByText('First turn answer')).not.toBeInTheDocument();

    const historyToggle = within(drawer).getByRole('button', { name: 'History (4)' });
    expect(historyToggle).toHaveAttribute('aria-expanded', 'false');

    // Expand full history
    await user.click(historyToggle);
    expect(historyToggle).toHaveAttribute('aria-expanded', 'true');
    expect(timeline).toHaveAttribute('data-view-mode', 'history');
    expect(within(timeline).getByText('First turn prompt')).toBeInTheDocument();
    expect(within(timeline).getByText('First turn answer')).toBeInTheDocument();
    expect(within(timeline).getByText('Latest turn prompt')).toBeInTheDocument();
    expect(within(timeline).getByText('Latest turn answer')).toBeInTheDocument();

    // Collapse back to compact mode
    await user.click(historyToggle);
    expect(historyToggle).toHaveAttribute('aria-expanded', 'false');
    expect(timeline).toHaveAttribute('data-view-mode', 'compact');
    expect(within(timeline).queryByText('First turn prompt')).not.toBeInTheDocument();
  });

  it('transitions nameplate & portrait across thinking, speaking, and error states, and supports Enter/Shift+Enter + slash chips', async () => {
    (globalThis as { EventSource?: unknown }).EventSource = MockEventSource;
    const user = userEvent.setup();

    assistantMocks.sendAssistantMessage.mockResolvedValueOnce({
      accepted: true,
      session_id: 'assistant-sess-1',
      operation_id: 'op-rpg-1',
      status: 'queued',
    } as AssistantSendMessageResponse);

    renderShell('#/focus');
    await user.click(await screen.findByRole('button', { name: 'Assistant' }));
    const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });
    const portrait = within(drawer).getByRole('img', { name: 'Veasel Companion' });

    const composer = within(drawer).getByLabelText('Message Veasel Management Assistant');

    // Typing "/" shows slash hint pills and filters by what user types after "/"
    await user.type(composer, '/pro');
    const slashRow = within(drawer).getByLabelText('Slash commands');
    expect(within(slashRow).getByRole('button', { name: '/projects' })).toBeInTheDocument();
    expect(within(slashRow).queryByRole('button', { name: '/help' })).not.toBeInTheDocument();
    await user.clear(composer);

    // Shift+Enter inserts newline without submitting; Enter submits
    await user.type(composer, 'Line 1{Shift>}{Enter}{/Shift}Line 2');
    expect(assistantMocks.sendAssistantMessage).not.toHaveBeenCalled();
    await user.keyboard('{Enter}');

    await waitFor(() => {
      expect(assistantMocks.sendAssistantMessage).toHaveBeenCalledWith(
        expect.objectContaining({ content: 'Line 1\nLine 2' }),
        expect.objectContaining({ preferAsync: expect.any(Boolean) }),
      );
    });

    // Thinking state before first delta
    expect(await within(drawer).findByText('Thinking...')).toBeInTheDocument();
    expect(portrait).toHaveAttribute('data-status', 'thinking');

    // Speaking state once streaming delta arrives
    const source = MockEventSource.instances[0]!;
    act(() => {
      source.emit(
        'assistant.delta',
        {
          id: 501,
          session_id: 'assistant-sess-1',
          data: { operation_id: 'op-rpg-1', delta: 'Streaming insight...' },
        },
        'evt-rpg-1',
      );
    });
    expect(await within(drawer).findByText('Replying')).toBeInTheDocument();
    expect(portrait).toHaveAttribute('data-status', 'speaking');

    // Settle turn back to Ready / idle
    act(() => {
      source.emit(
        'session.turn_completed',
        {
          id: 502,
          session_id: 'assistant-sess-1',
          data: { operation_id: 'op-rpg-1', status: 'completed' },
        },
        'evt-rpg-2',
      );
    });
    await waitFor(() => {
      expect(within(drawer).getByText('Ready')).toBeInTheDocument();
    });
    expect(portrait).toHaveAttribute('data-status', 'idle');

    // Error state on failed send
    assistantMocks.sendAssistantMessage.mockRejectedValueOnce(new Error('Backend unreachable'));
    await user.click(within(drawer).getByRole('button', { name: 'Sessions' }));
    const alert = await within(drawer).findByRole('alert');
    expect(alert).toHaveTextContent('Backend unreachable');
    expect(within(drawer).getByText('Error')).toBeInTheDocument();
    expect(portrait).toHaveAttribute('data-status', 'error');
  });

  it('supports multi-chat creation, switching, inline rename, delete, and Share screen context toggle', async () => {
    const user = userEvent.setup();
    assistantMocks.appendSessionTurns([
      {
        id: 101,
        session_id: 'assistant-sess-1',
        role: 'user',
        content: 'First chat question',
        created_at: '2026-12-17T12:00:00Z',
      },
      {
        id: 102,
        session_id: 'assistant-sess-1',
        role: 'assistant',
        content: 'First chat answer',
        created_at: '2026-12-17T12:00:05Z',
      },
    ]);

    renderShell('#/focus');
    await user.click(await screen.findByRole('button', { name: 'Assistant' }));
    const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });
    expect(await within(drawer).findByText('First chat answer')).toBeInTheDocument();

    // Create a second chat via + New Chat
    await user.click(within(drawer).getByRole('button', { name: '+ New Chat' }));
    await waitFor(() => {
      expect(assistantMocks.createAssistantSession).toHaveBeenCalledTimes(1);
    });
    await waitFor(() => {
      expect(within(drawer).getByRole('button', { name: 'Chats (2)' })).toBeInTheDocument();
    });

    // Send a message in the new chat with Share screen context ON
    const composer = within(drawer).getByLabelText('Message Veasel Management Assistant');
    await user.type(composer, 'Plan new feature');
    await user.click(within(drawer).getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      expect(assistantMocks.sendAssistantMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          content: 'Plan new feature',
          session_id: 'assistant-sess-2',
          ui_context: expect.objectContaining({ route: '/focus', view_title: 'Focus' }),
        }),
        expect.anything(),
      );
    });

    // Toggle Share screen context OFF and verify ui_context is omitted
    const contextToggle = within(drawer).getByRole('switch', { name: /Share screen context/i });
    expect(contextToggle).toHaveAttribute('aria-checked', 'true');
    await user.click(contextToggle);
    expect(contextToggle).toHaveAttribute('aria-checked', 'false');

    await user.type(composer, 'Private note');
    await user.click(within(drawer).getByRole('button', { name: 'Send' }));
    await waitFor(() => {
      const lastCall = assistantMocks.sendAssistantMessage.mock.calls.at(-1)?.[0];
      expect(lastCall).toEqual({
        content: 'Private note',
        session_id: 'assistant-sess-2',
      });
    });

    // Open Chats switcher, rename the new chat, switch back to first chat, and delete second chat
    await user.click(within(drawer).getByRole('button', { name: 'Chats (2)' }));
    const chatsPanel = within(drawer).getByLabelText('Assistant chats');
    await user.click(within(chatsPanel).getByRole('button', { name: 'Rename Chat 2' }));
    const titleInput = within(chatsPanel).getByLabelText('Chat title');
    await user.clear(titleInput);
    await user.type(titleInput, 'Release Checklist');
    await user.click(within(chatsPanel).getByRole('button', { name: 'Save' }));
    await waitFor(() => {
      expect(assistantMocks.renameAssistantSession).toHaveBeenCalledWith('assistant-sess-2', 'Release Checklist');
    });

    // Switch back to first chat and verify its messages load
    await user.click(within(chatsPanel).getByRole('button', { name: /^Veasel Management Assistant/i }));
    expect(await within(drawer).findByText('First chat answer')).toBeInTheDocument();

    // Reopen Chats switcher and delete Release Checklist
    await user.click(within(drawer).getByRole('button', { name: 'Chats (2)' }));
    const chatsPanelAgain = within(drawer).getByLabelText('Assistant chats');
    const releaseRow = within(chatsPanelAgain).getByText('Release Checklist').closest('li')!;
    await user.click(within(releaseRow).getByRole('button', { name: 'Delete' }));
    const confirmDelete = await screen.findByRole('dialog', { name: /Delete "Release Checklist"\?/i });
    await user.click(within(confirmDelete).getByRole('button', { name: 'Delete chat' }));
    await waitFor(() => {
      expect(assistantMocks.deleteAssistantSession).toHaveBeenCalledWith('assistant-sess-2');
    });
  });

  it('adapts live screen context pill and contextual quick actions to the active route', async () => {
    const user = userEvent.setup();
    renderShell('#/providers?panel=mcp');

    await user.click(await screen.findByRole('button', { name: 'Assistant' }));
    const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });

    expect(within(drawer).getByText(/Viewing: Settings & Providers · MCP Manager/)).toBeInTheDocument();
    const quickActions = within(drawer).getByRole('group', { name: 'Quick assistant actions' });
    expect(within(quickActions).getByRole('button', { name: 'Help me connect a provider' })).toBeInTheDocument();
    expect(within(quickActions).getByRole('button', { name: 'Set up an MCP server' })).toBeInTheDocument();
    expect(within(quickActions).getByRole('button', { name: 'Run diagnostics' })).toBeInTheDocument();

    await user.click(within(quickActions).getByRole('button', { name: 'Set up an MCP server' }));
    await waitFor(() => {
      expect(assistantMocks.sendAssistantMessage).toHaveBeenCalledWith(
        expect.objectContaining({
          ui_context: expect.objectContaining({
            route: '/providers',
            panel: 'mcp',
            view_title: 'Settings & Providers',
          }),
        }),
        expect.anything(),
      );
    });
  });

  it('shows TopBar Setup Guide when provider or project is missing and opens Assistant help from GuidedSetupModal', async () => {
    const user = userEvent.setup();
    assistantMocks.resetFixtures({ model_ready: false, project_count: 0, repo_count: 0 });
    renderShell('#/focus');

    const setupPill = await screen.findByRole('button', { name: 'Setup Guide' });
    await user.click(setupPill);

    const setupDialog = await screen.findByRole('dialog', { name: 'Veasel Guided Setup' });
    expect(within(setupDialog).getByText('Connect an AI provider or CLI')).toBeInTheDocument();
    expect(within(setupDialog).getByText('Add or link a Project')).toBeInTheDocument();
    expect(within(setupDialog).getAllByText('Needs setup').length).toBeGreaterThanOrEqual(2);

    // Click "Ask Assistant" on step 1 -> closes modal and opens Assistant drawer with prefilled prompt
    await user.click(within(setupDialog).getByRole('button', { name: 'Ask Assistant' }));
    await waitFor(() => {
      expect(screen.queryByRole('dialog', { name: 'Veasel Guided Setup' })).not.toBeInTheDocument();
    });
    const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });
    const composer = within(drawer).getByLabelText('Message Veasel Management Assistant') as HTMLTextAreaElement;
    await waitFor(() => {
      expect(composer.value).toContain('connect and verify an AI provider');
    });
  });

  it('syncs companion mascot selection from the Clippy launcher into the Assistant drawer portrait and nameplate', async () => {
    const user = userEvent.setup();
    renderShell('#/focus');

    const switcher = await screen.findByTestId('companion-mascot-picker-trigger');
    await user.click(switcher);
    await user.click(screen.getByTestId('companion-option-owl'));

    const launcher = screen.getByTestId('floating-assistant-launcher');
    expect(launcher).toHaveAttribute('data-mascot-id', 'owl');
    await user.click(launcher);

    const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });
    expect(within(drawer).getByText('PIP · ASSISTANT')).toBeInTheDocument();
    const portrait = within(drawer).getByRole('img', { name: 'Pip Companion' });
    expect(portrait.querySelector('img')).toHaveAttribute('src', './world-art/critter-owl.webp');
  });

  it('renders inline Provider, Model, and Reasoning effort selects in Assistant drawer and patches session prefs', async () => {
    const patchCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      const url = String(input);
      if (url.includes('/api/v1/sessions/') && init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as Record<string, unknown>;
        patchCalls.push({ url, body });
        return new Response(
          JSON.stringify({
            id: 'assistant-sess-1',
            title: 'Veasel Management Assistant',
            directory: '/home/ulisesjcf/.local/share/veasel',
            created_at: '2026-12-17T12:00:00Z',
            preferred_provider: String(body.preferred_provider ?? 'agy'),
            preferred_model: String(body.preferred_model ?? ''),
            reasoning_effort: String(body.reasoning_effort ?? ''),
            permission_mode: 'accept-edits',
            prefs_version: Number(body.expected_prefs_version ?? 1) + 1,
            last_provider: 'agy',
            last_model: 'default',
            session_kind: 'veasel_assistant',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
    });

    try {
      const user = userEvent.setup();
      renderShell('#/focus');

      await user.click(await screen.findByTestId('floating-assistant-launcher'));
      const drawer = await screen.findByRole('dialog', { name: 'Veasel Management Assistant' });

      const providerSelect = await within(drawer).findByLabelText('Assistant provider');
      const modelSelect = within(drawer).getByLabelText('Assistant model');
      const effortSelect = within(drawer).getByLabelText('Assistant reasoning effort');

      expect(providerSelect.tagName).toBe('SELECT');
      expect(modelSelect.tagName).toBe('SELECT');
      expect(effortSelect.tagName).toBe('SELECT');

      await user.selectOptions(effortSelect, 'high');
      await waitFor(() =>
        expect(patchCalls).toContainEqual(
          expect.objectContaining({
            url: expect.stringContaining('/api/v1/sessions/assistant-sess-1'),
            body: expect.objectContaining({
              expected_prefs_version: 1,
              reasoning_effort: 'high',
            }),
          }),
        ),
      );
    } finally {
      fetchSpy.mockRestore();
    }
  });
});
