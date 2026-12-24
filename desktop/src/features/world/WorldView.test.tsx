import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import WorldView from './WorldView';

const live = vi.hoisted(() => ({
  client: {} as object | null,
  session: { workspace: '/workspace' },
  backendDown: false,
  focus: { loaded: true, threads: [] as Array<Record<string, unknown>> },
  operations: {
    isPending: false,
    isError: false,
    isSuccess: true,
    data: [] as Array<Record<string, unknown>> | undefined,
  },
  providers: {
    isPending: false,
    isError: false,
    isSuccess: true,
    data: [] as Array<Record<string, unknown>> | undefined,
  },
  memory: {
    isPending: false,
    isError: false,
    isSuccess: true,
    data: { ok: true, entries: [] as Array<Record<string, unknown>> } as
      { ok: boolean; entries: Array<Record<string, unknown>> } | undefined,
  },
  memoryFile: {
    isPending: false,
    error: null as Error | null,
    data: undefined as unknown,
    refetch: vi.fn(),
  },
  snapshot: {
    fetchedAt: '2026-12-15T00:00:00.000Z',
    health: { online: true, version: '1.47.5', status: 'ok' },
    approvals: [] as Array<Record<string, unknown>>,
    goals: [] as Array<Record<string, unknown>>,
    teamwork: [] as Array<Record<string, unknown>>,
    worktrees: [] as Array<Record<string, unknown>>,
    cliProviders: [] as Array<Record<string, unknown>>,
    directProviders: [] as Array<Record<string, unknown>>,
    usage: { reported: false, inputTokens: 0, outputTokens: 0, costUsd: 0 },
  },
  decideApproval: vi.fn<(approval: unknown, decision: unknown) => Promise<void>>(async () => undefined),
}));

vi.mock('../../data/focus', () => ({
  useFocusThreads: () => live.focus,
  useFocusOperations: () => live.operations,
  useFocusProviders: () => live.providers,
  useFocusBackendDown: () => live.backendDown,
  useOptionalFocusStore: () => null,
}));
vi.mock('../../data/memory', () => ({ useMemoryList: () => live.memory, useMemoryFile: () => live.memoryFile }));
vi.mock('../../shell/useSessionContext', () => ({
  useSessionContext: () => ({ context: live.session, href: (path: string) => path }),
}));
vi.mock('../../data/backend', () => ({
  useBackend: () => ({ client: live.client }),
  requireClient: (c: unknown) => c,
}));
vi.mock('./useWorldDetailEscape', () => ({ useWorldDetailEscape: () => undefined }));
vi.mock('../mission-control/missionControlApi', () => ({
  fetchMissionControlSnapshot: vi.fn(async () => live.snapshot),
  decideMissionApproval: (approval: unknown, decision: unknown) => live.decideApproval(approval, decision),
}));

function renderWorld(entry = '/world') {
  return render(
    <MemoryRouter initialEntries={[entry]}>
      <WorldView />
    </MemoryRouter>,
  );
}

const thread = (status = 'idle') => ({
  id: 'thread-1',
  title: 'Veasel work',
  cwd: '/repo/veasel',
  workspace: '/repo/veasel',
  projectName: 'veasel',
  provider: 'codex',
  model: 'gpt-5.4',
  status,
  updatedAt: '2026-12-15T00:00:00.000Z',
});

describe('WorldView HD-2D Isometric Diorama', () => {
  beforeEach(() => {
    live.client = {};
    live.session = { workspace: '/workspace' };
    live.backendDown = false;
    live.focus = { loaded: true, threads: [] };
    live.operations = { isPending: false, isError: false, isSuccess: true, data: [] };
    live.providers = { isPending: false, isError: false, isSuccess: true, data: [] };
    live.memory = { isPending: false, isError: false, isSuccess: true, data: { ok: true, entries: [] } };
    live.memoryFile = { isPending: false, error: null, data: undefined, refetch: vi.fn() };
    live.snapshot = {
      fetchedAt: '2026-12-15T00:00:00.000Z',
      health: { online: true, version: '1.47.5', status: 'ok' },
      approvals: [],
      goals: [],
      teamwork: [],
      worktrees: [],
      cliProviders: [],
      directProviders: [],
      usage: { reported: false, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    };
    live.decideApproval.mockClear();
    window.localStorage.removeItem('veasel:world-label-mode');
    document.documentElement.removeAttribute('data-motion');
    document.body.removeAttribute('data-motion');
  });

  afterEach(() => {
    window.localStorage.removeItem('veasel:world-label-mode');
    document.documentElement.removeAttribute('data-motion');
    document.body.removeAttribute('data-motion');
  });

  it('opens a memory-file inspector from a deep link', () => {
    live.memoryFile.data = {
      entry: {
        id: 'notes.md',
        kind: 'note',
        title: 'Real note',
        body: 'from the typed memory endpoint',
        snippet: '',
        tags: [],
        provenance: { file: 'notes.md', author: 'user', timestamp: '', project: '', agent: '' },
      },
    };
    renderWorld('/world?memory=notes.md');
    expect(screen.getByRole('region', { name: 'Memory record notes.md' })).toBeInTheDocument();
    expect(screen.getByText('from the typed memory endpoint')).toBeInTheDocument();
  });

  it('opens provider details from the canonical CLI probe', () => {
    live.providers.data = [
      {
        id: 'claude',
        label: 'Claude Code',
        installed: true,
        binary: '/bin/claude',
        version: '1.0',
        auth: 'ready',
        authDetail: 'Signed in',
        signInHint: null,
        models: [],
        capabilities: {},
        checkedAt: '',
      },
    ];
    renderWorld('/world?tool=claude');
    expect(screen.getByRole('region', { name: 'Coding agent claude' })).toBeInTheDocument();
    expect(screen.getByText('Signed in')).toBeInTheDocument();
  });

  it('renders Engineering Village by default and drills into Guild Studio and Refinery Forge', async () => {
    const user = userEvent.setup();
    live.focus.threads = [{ ...thread('running') }];
    live.operations.data = [{ id: 'op-1', sessionId: 'thread-1', status: 'running' }];
    live.providers.data = [
      {
        id: 'codex',
        label: 'Codex CLI',
        installed: true,
        binary: '/bin/codex',
        version: '1.0',
        auth: 'ready',
        authDetail: '',
        signInHint: null,
        models: [],
        capabilities: {},
        checkedAt: '',
      },
    ];

    renderWorld();

    expect(screen.getByTestId('diorama-scene-open-world')).toBeInTheDocument();
    expect(screen.getByTestId('open-world-district-citadel-observatory')).toBeInTheDocument();
    expect(screen.getByTestId('open-world-district-guild-town-square')).toBeInTheDocument();
    expect(screen.getByTestId('open-world-district-refinery-forge')).toBeInTheDocument();
    expect(screen.getByTestId('open-world-district-creative-atelier')).toBeInTheDocument();

    // Switch to Engineering Village via keyboard shortcut '1'
    await user.keyboard('1');
    expect(screen.getByTestId('diorama-scene-village')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Guild Studio — Active Project & Agents/i })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Refinery Forge — CI, Merge Queue & Builds/i })).toBeInTheDocument();

    // Click Guild Studio building to drill into the isometric cutaway studio
    await user.click(screen.getByRole('button', { name: /Guild Studio — Active Project & Agents/i }));
    expect(screen.getByTestId('diorama-scene-studio')).toBeInTheDocument();
    expect(screen.getByTestId('studio-agent-thread-1')).toBeInTheDocument();

    // Click the live agent token to open the Floating RPG-Instrument Inspector Panel
    await user.click(screen.getByTestId('studio-agent-thread-1'));
    const inspector = screen.getByTestId('diorama-inspector');
    expect(inspector).toHaveTextContent('Veasel work');
    expect(inspector).toHaveTextContent('/repo/veasel');
    expect(inspector).toHaveTextContent('Codex CLI');

    // Switch to Refinery Forge via keyboard shortcut '3', then back to Open World via '0'
    await user.keyboard('3');
    expect(screen.getByTestId('diorama-scene-forge')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Merge Anvil/i })).toBeInTheDocument();

    await user.keyboard('0');
    expect(screen.getByTestId('diorama-scene-open-world')).toBeInTheDocument();
  });

  it('wires real Approve and Deny actions inside the floating inspector', async () => {
    const user = userEvent.setup();
    live.focus.threads = [{ ...thread('awaiting-approval') }];
    live.snapshot.approvals = [
      {
        id: 'appr-1',
        sessionId: 'thread-1',
        sessionTitle: 'Veasel work',
        kind: 'command',
        title: 'Run pnpm test',
        detail: 'vitest run in desktop/',
      },
    ];

    renderWorld('/world?scene=studio');

    await waitFor(() => {
      expect(screen.getByTestId('studio-agent-thread-1')).toBeInTheDocument();
    });

    await user.click(screen.getByTestId('studio-agent-thread-1'));
    const approveBtn = await screen.findByRole('button', { name: 'Approve' });
    await user.click(approveBtn);

    expect(live.decideApproval).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'appr-1', sessionId: 'thread-1', kind: 'command' }),
      'approve',
    );
  });

  it('toggles accessible Table view via hotbar button and keyboard shortcut T', async () => {
    const user = userEvent.setup();
    live.focus.threads = [thread('running')];
    renderWorld();

    expect(screen.queryByTestId('diorama-table-view')).not.toBeInTheDocument();
    await user.keyboard('t');
    expect(screen.getByTestId('diorama-table-view')).toBeInTheDocument();
    expect(screen.getAllByRole('table').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByTestId('diorama-table-view')).toHaveTextContent('Veasel work');

    await user.keyboard('t');
    expect(screen.queryByTestId('diorama-table-view')).not.toBeInTheDocument();
  });

  it('disables atmospheric canvas particles when data-motion="reduced" is active', () => {
    document.documentElement.setAttribute('data-motion', 'reduced');
    renderWorld();
    expect(screen.queryByTestId('diorama-particles')).not.toBeInTheDocument();
  });

  it('surfaces error status when live operations or providers are unavailable', () => {
    live.focus.threads = [{ ...thread('error') }];
    live.operations = { isPending: false, isError: true, isSuccess: false, data: undefined };
    live.providers = { isPending: false, isError: true, isSuccess: false, data: undefined };

    renderWorld();

    expect(screen.getByRole('status')).toHaveTextContent('Some live runtime details are unavailable');
  });

  it('offers the real workspace picker when there is no workspace context', () => {
    live.session = { workspace: '' };
    renderWorld();
    expect(screen.getByRole('heading', { name: 'Your valley is waiting for a workspace' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Focus to choose a workspace' })).toHaveAttribute('href', '/focus');
  });

  it('does not leave a loading banner when the backend is disconnected', () => {
    live.client = null;
    live.focus = { loaded: false, threads: [] };
    live.operations = { isPending: false, isError: false, isSuccess: false, data: undefined };
    live.providers = { isPending: false, isError: false, isSuccess: false, data: undefined };
    renderWorld();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('labels cached canonical activity as last known after disconnect', () => {
    live.client = null;
    live.backendDown = true;
    live.focus = { loaded: false, threads: [thread('running')] };
    live.operations.data = [{ id: 'op-1', sessionId: 'thread-1', status: 'running' }];

    renderWorld();

    expect(screen.getByRole('status')).toHaveTextContent('Connection lost; showing last known workspace data.');
  });

  it('renders Creative Atelier map and workstations with zero fake presence and seats real active TeamworkMembers', async () => {
    const user = userEvent.setup();
    renderWorld('/world?scene=creative');

    const sceneEl = screen.getByTestId('diorama-scene-creative-studio');
    expect(sceneEl).toBeInTheDocument();
    const img = within(sceneEl).getByRole('img');
    expect(img.getAttribute('src')).toContain('creative-atelier.webp');
    expect(img.getAttribute('src')).not.toContain('studio.webp');

    expect(screen.getByTestId('creative-workstation-edit-suite')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Video & Color Bay'),
    );
    expect(screen.getByTestId('creative-workstation-motion-sound-booth')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Sound & Foley Booth'),
    );
    expect(screen.getByTestId('creative-workstation-director-desk')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Design Workbench'),
    );
    expect(screen.getByTestId('creative-workstation-social-dispatch-desk')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Social Broadcast Deck'),
    );
    expect(screen.getByRole('status')).toHaveTextContent('no active PersonSessions or TeamworkMembers seated');

    // Now provide a real active TeamworkMember for Social Dispatch
    live.snapshot.teamwork = [
      {
        sessionId: 'thread-social',
        sessionTitle: 'Launch Dispatch',
        mergeQueue: [],
        ciRemediations: [],
        snapshot: {
          run: { status: 'running' },
          tasks: [],
          members: [
            {
              id: 'm-social',
              team_id: 'team-1',
              name: 'Dana Dispatch',
              role: 'social-copywriter',
              agent_id: 'social',
              status: 'working',
              owned_paths: [],
              provider: 'claude',
              created_at: '',
              updated_at: '',
            },
          ],
        },
      },
    ];

    renderWorld('/world?scene=creative-studio');
    const seatedBtn = await screen.findByTestId('creative-seat-tw:thread-social:m-social');
    expect(seatedBtn).toHaveAttribute('data-workstation', 'social-dispatch-desk');
    expect(within(seatedBtn).getByTestId('world-npc-sprite')).toHaveAttribute('data-npc-state', 'working');
    await user.click(seatedBtn);
    expect(screen.getByTestId('diorama-inspector')).toHaveTextContent('Dana Dispatch');
  });

  it('renders full-body animated HD-2D NPCs with speech bubbles across all 4 rooms including forge & village', async () => {
    const user = userEvent.setup();
    live.focus.threads = [{ ...thread('running') }];
    live.operations.data = [{ id: 'op-1', sessionId: 'thread-1', status: 'running' }];
    live.snapshot.worktrees = [
      {
        sessionId: 'thread-1',
        sessionTitle: 'Veasel work',
        path: '/repo/veasel/.wt/feat',
        branch: 'feat/npc',
        locked: false,
        missing: false,
        is_main: false,
      },
    ];

    renderWorld('/world?scene=village');

    // Village displays full-body NPC sprite + contextual speech bubble
    const villageNpc = screen.getByTestId('village-agent-thread-1');
    expect(within(villageNpc).getByTestId('world-npc-sprite')).toHaveAttribute('data-npc-state', 'working');
    expect(villageNpc).toHaveTextContent(/Running/i);
    expect(villageNpc).toHaveTextContent(/codex/i);

    // Studio displays full-body NPC sprite (replacing portrait-only pin)
    await user.keyboard('2');
    const studioNpc = screen.getByTestId('studio-agent-thread-1');
    expect(within(studioNpc).getByTestId('world-npc-sprite')).toHaveAttribute('data-npc-state', 'working');

    // Forge displays active worktree NPC alongside Merge Anvil
    await user.keyboard('3');
    expect(screen.getByTestId('diorama-scene-forge')).toBeInTheDocument();
    const forgeNpc = screen.getByTestId('forge-agent-thread-1');
    expect(within(forgeNpc).getByTestId('world-npc-sprite')).toHaveAttribute('data-npc-state', 'working');

    // Keyboard shortcut '4' switches cleanly to Creative Atelier with dedicated artwork
    await user.keyboard('4');
    const creativeScene = screen.getByTestId('diorama-scene-creative-studio');
    expect(creativeScene).toBeInTheDocument();
    expect(within(creativeScene).getByRole('img').getAttribute('src')).toContain('creative-atelier.webp');
  });

  it('renders standby bound People across all 4 rooms without faking active presence and supports click-to-converse', async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });

    const messagesBySession: Record<
      string,
      Array<{ id: number; role: string; content: string; created_at: string }>
    > = {
      'vs-standby-1': [],
    };
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/sessions/vs-standby-1') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'vs-standby-1',
            title: 'Aria Architect',
            directory: '/workspace',
            created_at: '2026-12-16T00:00:00Z',
            preferred_provider: 'agy',
            preferred_model: 'gemini-4-neon',
          }),
        };
      }
      if (url.endsWith('/v1/sessions/vs-standby-1/messages') && init?.method === 'POST') {
        const parsed = JSON.parse(String(init.body ?? '{}')) as { content?: string };
        messagesBySession['vs-standby-1']!.push(
          { id: 1, role: 'user', content: parsed.content ?? '', created_at: '2026-12-16T00:00:01Z' },
          { id: 2, role: 'assistant', content: 'Design review complete!', created_at: '2026-12-16T00:00:02Z' },
        );
        return { ok: true, status: 200, json: async () => ({ ok: true }) };
      }
      if (url.endsWith('/v1/sessions/vs-standby-1/messages')) {
        return { ok: true, status: 200, json: async () => messagesBySession['vs-standby-1'] };
      }
      if (url.endsWith('/v1/sessions/vs-standby-1/events')) return { ok: true, status: 200, json: async () => [] };
      if (url.endsWith('/v1/sessions/vs-standby-1/cli-approvals'))
        return { ok: true, status: 200, json: async () => [] };
      if (url.endsWith('/v1/sessions/vs-standby-1/operations')) return { ok: true, status: 200, json: async () => [] };
      return { ok: true, status: 200, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);

    const startPersonSession = vi.fn(async () => ({
      ok: true,
      session: {
        id: 'ps-aria-1',
        workspace: '/workspace',
        person_id: 'aria',
        person: 'Aria Architect',
        role: 'architect',
        project_id: '',
        cwd: '/workspace',
        provider: 'agy',
        model: 'gemini-4-neon',
        session_id: 'vs-standby-1',
        status: 'running',
        started_at: '2026-12-16T00:00:00Z',
        ended_at: '',
        exit_code: -1,
      },
      veasel_session: {
        id: 'vs-standby-1',
        title: 'Aria Architect',
        directory: '/workspace',
        created_at: '2026-12-16T00:00:00Z',
        preferred_provider: 'agy',
        preferred_model: 'gemini-4-neon',
      },
    }));

    live.client = {
      url: 'http://127.0.0.1:4097',
      listStudios: vi.fn(async () => ({ ok: true, studios: [] })),
      personSessions: vi.fn(async () => ({ ok: true, sessions: [] })),
      people: vi.fn(async () => ({
        ok: true,
        people: [
          {
            spec: 'agent-toolkit/person@1',
            id: 'aria',
            name: 'Aria Architect',
            role: 'architect',
            goal: 'Keep systems clean across rooms',
            archived: false,
            harness: 'agy',
            preferred_provider: 'agy',
            preferred_model: 'gemini-4-neon',
            studio_bindings: ['engineering-village', 'guild-studio', 'refinery-forge', 'creative-studio'],
            avatar: {
              character: 'scholar',
              accent: '#6CC4F0',
              sprite: 'architect',
              outfit: 'hearth-robe',
              hat: 'hood',
              accessory: 'crystal',
            },
          },
        ],
      })),
      projects: vi.fn(async () => ({ ok: true, projects: [] })),
      startPersonSession,
      eventsUrl: () => 'http://127.0.0.1:4097/v1/events',
    };

    try {
      render(
        <QueryClientProvider client={queryClient}>
          <MemoryRouter initialEntries={['/world?scene=creative-studio']}>
            <WorldView />
          </MemoryRouter>
        </QueryClientProvider>,
      );

      // Standby NPC appears with truthful Standby · Idle badge and zero creative-seat-*
      const standbyNpc = await screen.findByTestId('standby-npc-aria');
      expect(standbyNpc).toHaveAttribute('data-standby', 'true');
      expect(standbyNpc).toHaveTextContent('Standby · Idle');
      expect(within(standbyNpc).getByTestId('world-npc-sprite')).toHaveAttribute('data-npc-state', 'idle');
      expect(screen.queryByTestId(/creative-seat-/)).not.toBeInTheDocument();
      expect(screen.getByText(/no active PersonSessions or TeamworkMembers seated/i)).toBeVisible();

      // Click standby NPC -> opens drawer -> send prompt -> starts PersonSession + sends message + renders reply
      await user.click(standbyNpc);
      const inspector = screen.getByTestId('diorama-inspector');
      expect(inspector).toHaveTextContent('Aria Architect');
      expect(within(inspector).getByTestId('world-npc-chat-drawer')).toBeInTheDocument();

      const input = within(inspector).getByLabelText('Message Aria Architect');
      await user.type(input, 'Review the room layout');
      await user.click(within(inspector).getByRole('button', { name: 'Send' }));

      await waitFor(() => {
        expect(startPersonSession).toHaveBeenCalledWith(
          'aria',
          expect.objectContaining({
            workspace: '/workspace',
            harness: 'agy',
            provider: 'agy',
            model: 'gemini-4-neon',
          }),
        );
      });
      expect(await within(inspector).findByText('Design review complete!')).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('preserves the optimistic user prompt while an async turn is in flight before persistence', async () => {
    const user = userEvent.setup();
    live.focus.threads = [{ ...thread('running') }];
    const fetchMock = vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/v1/sessions/thread-1') && (!init?.method || init.method === 'GET')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'thread-1',
            title: 'Veasel work',
            directory: '/repo/veasel',
            created_at: '2026-12-15T00:00:00Z',
            preferred_provider: 'codex',
          }),
        };
      }
      if (url.endsWith('/v1/sessions/thread-1/messages') && init?.method === 'POST') {
        // Prefer: respond-async returns 202 before the backend persists the turn to /messages
        return { ok: true, status: 202, json: async () => ({ accepted: true }) };
      }
      if (url.endsWith('/v1/sessions/thread-1/messages')) {
        return { ok: true, status: 200, json: async () => [] };
      }
      if (url.endsWith('/v1/sessions/thread-1/events')) return { ok: true, status: 200, json: async () => [] };
      if (url.endsWith('/v1/sessions/thread-1/cli-approvals')) return { ok: true, status: 200, json: async () => [] };
      if (url.endsWith('/v1/sessions/thread-1/operations')) {
        return { ok: true, status: 200, json: async () => [{ operation: { id: 'op-1', status: 'running' } }] };
      }
      return { ok: true, status: 200, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);
    live.client = { url: 'http://127.0.0.1:4097', eventsUrl: () => 'http://127.0.0.1:4097/v1/events' };

    try {
      renderWorld('/world?scene=studio');
      await user.click(screen.getByTestId('studio-agent-thread-1'));
      const inspector = screen.getByTestId('diorama-inspector');
      await user.type(within(inspector).getByLabelText('Message Veasel work'), 'Check the forge queue');
      await user.click(within(inspector).getByRole('button', { name: 'Send' }));

      // Wait for send + subsequent refreshThread to settle, then confirm the user prompt is not wiped out
      await waitFor(() => {
        expect(fetchMock).toHaveBeenCalledWith(
          'http://127.0.0.1:4097/v1/sessions/thread-1/messages',
          expect.objectContaining({ method: 'POST' }),
        );
      });
      expect(within(inspector).getByText('Check the forge queue')).toBeInTheDocument();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('deduplicates replayed SSE assistant.delta frames by event id and clears streaming text on snapshot completion', async () => {
    const user = userEvent.setup();
    live.focus.threads = [{ ...thread('running') }];
    const listeners = new Map<string, Array<(ev: MessageEvent) => void>>();
    class MockEventSource {
      addEventListener(type: string, fn: (ev: MessageEvent) => void) {
        const list = listeners.get(type) ?? [];
        list.push(fn);
        listeners.set(type, list);
      }
      removeEventListener(type: string, fn: (ev: MessageEvent) => void) {
        const list = listeners.get(type) ?? [];
        listeners.set(
          type,
          list.filter((entry) => entry !== fn),
        );
      }
      close() {}
    }
    vi.stubGlobal('EventSource', MockEventSource);
    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith('/v1/sessions/thread-1')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 'thread-1',
            title: 'Veasel work',
            directory: '/repo/veasel',
            created_at: '2026-12-15T00:00:00Z',
            preferred_provider: 'codex',
          }),
        };
      }
      if (url.endsWith('/v1/sessions/thread-1/messages')) return { ok: true, status: 200, json: async () => [] };
      if (url.endsWith('/v1/sessions/thread-1/events')) return { ok: true, status: 200, json: async () => [] };
      if (url.endsWith('/v1/sessions/thread-1/cli-approvals')) return { ok: true, status: 200, json: async () => [] };
      if (url.endsWith('/v1/sessions/thread-1/operations')) return { ok: true, status: 200, json: async () => [] };
      return { ok: true, status: 200, json: async () => ({}) };
    });
    vi.stubGlobal('fetch', fetchMock);
    live.client = { url: 'http://127.0.0.1:4097', eventsUrl: () => 'http://127.0.0.1:4097/v1/events' };

    try {
      renderWorld('/world?scene=studio');
      await user.click(screen.getByTestId('studio-agent-thread-1'));
      const inspector = screen.getByTestId('diorama-inspector');

      const frame = JSON.stringify({
        id: 101,
        type: 'assistant.delta',
        session_id: 'thread-1',
        data: { delta: 'Hello world' },
      });
      await act(async () => {
        for (const fn of listeners.get('assistant.delta') ?? []) {
          fn({ data: frame } as MessageEvent);
          fn({ data: frame } as MessageEvent);
        }
      });

      const log = within(inspector).getByRole('log', { name: 'Conversation history' });
      expect(log).toHaveTextContent('Hello world');
      expect(log).not.toHaveTextContent('Hello worldHello world');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('ignores stale async readThread responses after switching to another NPC', async () => {
    const user = userEvent.setup();
    live.focus.threads = [
      { ...thread('idle'), id: 'thread-a', title: 'Alpha Agent' },
      { ...thread('idle'), id: 'thread-b', title: 'Architect Beta' },
    ];
    let resolveAlphaMessages!: (val: unknown) => void;
    const alphaMessagesPromise = new Promise((resolve) => {
      resolveAlphaMessages = resolve;
    });

    const fetchMock = vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith('/v1/sessions/thread-a')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 'thread-a', title: 'Alpha Agent', directory: '/repo/a', created_at: '' }),
        };
      }
      if (url.endsWith('/v1/sessions/thread-a/messages')) {
        return { ok: true, status: 200, json: async () => alphaMessagesPromise };
      }
      if (url.endsWith('/v1/sessions/thread-b')) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ id: 'thread-b', title: 'Architect Beta', directory: '/repo/b', created_at: '' }),
        };
      }
      if (url.endsWith('/v1/sessions/thread-b/messages')) {
        return { ok: true, status: 200, json: async () => [] };
      }
      return { ok: true, status: 200, json: async () => [] };
    });
    vi.stubGlobal('fetch', fetchMock);
    live.client = { url: 'http://127.0.0.1:4097', eventsUrl: () => 'http://127.0.0.1:4097/v1/events' };

    try {
      renderWorld('/world?scene=studio');
      await user.click(screen.getByTestId('studio-agent-thread-a'));
      await user.click(screen.getByTestId('studio-agent-thread-b'));

      const inspector = screen.getByTestId('diorama-inspector');
      expect(inspector).toHaveTextContent('Architect Beta');

      resolveAlphaMessages([{ id: 1, role: 'assistant', content: 'SECRET_FROM_ALPHA', created_at: '' }]);
      await waitFor(() =>
        expect(fetchMock).toHaveBeenCalledWith(
          'http://127.0.0.1:4097/v1/sessions/thread-b/messages',
          expect.anything(),
        ),
      );
      expect(inspector).not.toHaveTextContent('SECRET_FROM_ALPHA');
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('renders all active agents in Guild Studio even when multiple share the implementer archetype', () => {
    live.focus.threads = [
      { ...thread('idle'), id: 'thread-1', title: 'Alpha Implementer', provider: 'codex' },
      { ...thread('idle'), id: 'thread-2', title: 'Beta Implementer', provider: 'codex' },
    ];

    renderWorld('/world?scene=studio');

    expect(screen.getByTestId('studio-agent-thread-1')).toBeInTheDocument();
    expect(screen.getByTestId('studio-agent-thread-2')).toBeInTheDocument();
  });

  it('surfaces startPersonSession failure and preserves the typed draft in WorldNpcChatDrawer', async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const startPersonSession = vi.fn(async () => {
      throw new Error('Provider agy is not authenticated');
    });
    live.client = {
      url: 'http://127.0.0.1:4097',
      listStudios: vi.fn(async () => ({ ok: true, studios: [] })),
      personSessions: vi.fn(async () => ({ ok: true, sessions: [] })),
      people: vi.fn(async () => ({
        ok: true,
        people: [
          {
            spec: 'agent-toolkit/person@1',
            id: 'aria',
            name: 'Aria Architect',
            role: 'architect',
            goal: 'Keep systems clean',
            archived: false,
            harness: 'agy',
            studio_bindings: ['guild-studio'],
          },
        ],
      })),
      projects: vi.fn(async () => ({ ok: true, projects: [] })),
      startPersonSession,
    };

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/world?scene=studio']}>
          <WorldView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    await user.click(await screen.findByTestId('standby-npc-aria'));
    const inspector = screen.getByTestId('diorama-inspector');
    const input = within(inspector).getByLabelText('Message Aria Architect');
    await user.type(input, 'Check architecture');
    await user.click(within(inspector).getByRole('button', { name: 'Send' }));

    expect(await within(inspector).findByRole('alert')).toHaveTextContent('Provider agy is not authenticated');
    expect(input).toHaveValue('Check architecture');
  });

  it('does not duplicate an active TeamworkMember with person_id as a standby NPC in the same room', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    live.snapshot.teamwork = [
      {
        sessionId: 'thread-social',
        sessionTitle: 'Launch Dispatch',
        mergeQueue: [],
        ciRemediations: [],
        snapshot: {
          run: { status: 'running' },
          tasks: [],
          members: [
            {
              id: 'm-social',
              person_id: 'dana',
              team_id: 'team-1',
              name: 'Dana Dispatch',
              role: 'social-copywriter',
              agent_id: 'social',
              status: 'working',
              owned_paths: [],
              provider: 'claude',
              created_at: '',
              updated_at: '',
            },
          ],
        },
      },
    ];
    live.client = {
      url: 'http://127.0.0.1:4097',
      listStudios: vi.fn(async () => ({ ok: true, studios: [] })),
      personSessions: vi.fn(async () => ({ ok: true, sessions: [] })),
      people: vi.fn(async () => ({
        ok: true,
        people: [
          {
            spec: 'agent-toolkit/person@1',
            id: 'dana',
            name: 'Dana Dispatch',
            role: 'social-copywriter',
            goal: 'Publish verified updates',
            archived: false,
            studio_bindings: ['creative-studio'],
          },
        ],
      })),
      projects: vi.fn(async () => ({ ok: true, projects: [] })),
    };

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/world?scene=creative-studio']}>
          <WorldView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByTestId('creative-seat-tw:thread-social:m-social')).toBeInTheDocument();
    expect(screen.queryByTestId('standby-npc-dana')).not.toBeInTheDocument();
  });

  it('supports Cozy MMO Camera zoom, Follow-Agent toggle, Ambience Switcher, and Interactive Minimap in Open World', async () => {
    const user = userEvent.setup();
    live.focus.threads = [thread('running')];

    renderWorld();

    expect(screen.getByTestId('diorama-scene-open-world')).toBeInTheDocument();
    expect(screen.getByTestId('world-zoom-readout')).toHaveTextContent('100%');
    expect(screen.getByTestId('world-minimap')).toBeInTheDocument();
    expect(screen.getByTestId('minimap-dot-agent:thread-1')).toBeInTheDocument();

    // Zoom in and reset
    await user.click(screen.getByTestId('world-zoom-in'));
    expect(screen.getByTestId('world-zoom-readout')).toHaveTextContent('125%');
    await user.click(screen.getByTestId('world-zoom-reset'));
    expect(screen.getByTestId('world-zoom-readout')).toHaveTextContent('100%');

    // Cozy Ambience Switcher
    const floor = screen.getByTestId('diorama-walkable-floor');
    expect(floor).toHaveAttribute('data-ambience', 'twilight');
    await user.click(screen.getByRole('button', { name: 'Golden Hour' }));
    expect(floor).toHaveAttribute('data-ambience', 'golden-hour');
    await user.click(screen.getByRole('button', { name: 'Midnight' }));
    expect(floor).toHaveAttribute('data-ambience', 'midnight');

    // Select NPC then toggle Follow-Agent camera
    const followBtn = screen.getByTestId('world-follow-toggle');
    expect(followBtn).toBeDisabled();
    await user.click(screen.getByTestId('open-world-agent-thread-1'));
    expect(followBtn).toBeEnabled();
    await user.click(followBtn);
    expect(followBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('world-zoom-readout')).toHaveTextContent('150%');

    // Interactive minimap click pans and releases follow lock
    await user.click(screen.getByTestId('world-minimap-canvas'));
    expect(followBtn).toHaveAttribute('aria-pressed', 'false');
  });

  it('renders cleanly when snapshot teamwork, approvals, or agent arrays are omitted or null', async () => {
    const user = userEvent.setup();
    live.focus.threads = [thread('running')];
    live.snapshot = {
      fetchedAt: '2026-12-21T00:00:00.000Z',
      health: { online: true, version: '0.156.0', status: 'ok' },
      approvals: null as unknown as Array<Record<string, unknown>>,
      goals: null as unknown as Array<Record<string, unknown>>,
      teamwork: [
        {
          sessionId: 'thread-1',
          sessionTitle: 'Veasel work',
          mergeQueue: null as unknown as Array<Record<string, unknown>>,
          ciRemediations: null as unknown as Array<Record<string, unknown>>,
          snapshot: {
            run: { status: 'running' },
            tasks: null as unknown as Array<Record<string, unknown>>,
            members: null as unknown as Array<Record<string, unknown>>,
          },
        },
      ],
      worktrees: null as unknown as Array<Record<string, unknown>>,
      cliProviders: null as unknown as Array<Record<string, unknown>>,
      directProviders: null as unknown as Array<Record<string, unknown>>,
      usage: { reported: false, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    };

    renderWorld();

    expect(await screen.findByTestId('open-world-agent-thread-1')).toBeInTheDocument();
    await user.click(screen.getByTestId('open-world-agent-thread-1'));
    expect(screen.getByTestId('diorama-inspector')).toBeInTheDocument();
  });

  it('renders cleanly when snapshot teamwork members omit status or snapshot.run is omitted', async () => {
    live.focus.threads = [thread('running')];
    live.snapshot = {
      fetchedAt: '2026-12-21T00:00:00.000Z',
      health: { online: true, version: '0.156.0', status: 'ok' },
      approvals: [],
      goals: [],
      teamwork: [
        {
          sessionId: 'thread-1',
          sessionTitle: 'Veasel work',
          mergeQueue: [],
          ciRemediations: [],
          snapshot: {
            run: undefined as unknown as { status: string },
            tasks: [],
            members: [
              {
                id: 'mem-1',
                name: 'Worker',
                role: 'implementer',
                status: undefined as unknown as string,
              },
            ],
          },
        },
      ],
      worktrees: [],
      cliProviders: [],
      directProviders: [],
      usage: { reported: false, inputTokens: 0, outputTokens: 0, costUsd: 0 },
    };

    renderWorld();
    expect(await screen.findByTestId('open-world-agent-thread-1')).toBeInTheDocument();
  });

  it('renders forge and smithing-bench inspector cleanly when snapshot.worktrees is null', async () => {
    const user = userEvent.setup();
    live.focus.threads = [thread('running')];
    live.snapshot = {
      ...live.snapshot,
      worktrees: null as unknown as Array<Record<string, unknown>>,
    };

    renderWorld('/world?scene=forge');

    expect(await screen.findByTestId('diorama-scene-forge')).toBeInTheDocument();
    const bench = screen.getByRole('button', { name: /Patch & Worktree Bench: 0 worktrees/i });
    await user.click(bench);
    const inspector = screen.getByTestId('diorama-inspector');
    expect(inspector).toHaveTextContent('Active Worktrees (0)');
  });

  it('toggles Smart, Minimal, and All label modes, persists choice, and hides idle clutter pills by default in Smart mode', async () => {
    const user = userEvent.setup();
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    live.focus.threads = [{ ...thread('running'), id: 'thread-active', title: 'Active Runner' }];
    live.operations.data = [{ id: 'op-1', sessionId: 'thread-active', status: 'running' }];
    live.client = {
      url: 'http://127.0.0.1:4097',
      listStudios: vi.fn(async () => ({ ok: true, studios: [] })),
      personSessions: vi.fn(async () => ({ ok: true, sessions: [] })),
      people: vi.fn(async () => ({
        ok: true,
        people: [
          {
            spec: 'agent-toolkit/person@1',
            id: 'aria',
            name: 'Aria Architect',
            role: 'architect',
            goal: 'Keep systems clean',
            archived: false,
            harness: 'claude-code',
            preferred_provider: 'claude-code',
            preferred_model: 'default',
            studio_bindings: ['open-world'],
          },
        ],
      })),
      projects: vi.fn(async () => ({ ok: true, projects: [] })),
    };

    const view = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/world']}>
          <WorldView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const floor = screen.getByTestId('diorama-walkable-floor');
    const switcher = screen.getByTestId('world-label-mode-switcher');
    const smartBtn = within(switcher).getByRole('button', { name: 'Smart' });
    const minimalBtn = within(switcher).getByRole('button', { name: 'Minimal' });
    const allBtn = within(switcher).getByRole('button', { name: 'All' });

    // Default is Smart
    expect(floor).toHaveAttribute('data-label-mode', 'smart');
    expect(smartBtn).toHaveAttribute('aria-pressed', 'true');

    const activeToken = screen.getByTestId('open-world-agent-thread-active');
    const standbyToken = await screen.findByTestId('standby-npc-aria');
    const activePill = within(activeToken)
      .getByText(/Running/i)
      .closest('span[data-tone]') as HTMLElement;
    const standbyPill = within(standbyToken).getByText('Standby · Idle').closest('span[data-tone]') as HTMLElement;
    const standbyName = within(standbyToken).getByText('Aria Architect');

    // Active NPC always shows status pill; idle standby NPC hides status pill in Smart mode while keeping compact nameplate
    expect(activePill).toBeVisible();
    expect(standbyPill).not.toBeVisible();
    expect(standbyName).toBeVisible();

    // Selecting idle standby NPC reveals its status pill cleanly
    await user.click(standbyToken);
    expect(standbyToken).toHaveAttribute('data-selected', 'true');
    expect(standbyPill).toBeVisible();
    await user.click(screen.getByRole('button', { name: 'Close inspector' }));
    expect(standbyPill).not.toBeVisible();

    // Minimal mode hides idle nameplates and keeps active status pills
    await user.click(minimalBtn);
    expect(floor).toHaveAttribute('data-label-mode', 'minimal');
    expect(window.localStorage.getItem('veasel:world-label-mode')).toBe('minimal');
    expect(standbyName).not.toBeVisible();
    expect(standbyPill).not.toBeVisible();
    expect(activePill).toBeVisible();

    // All mode shows both nameplates and status pills for idle NPCs
    await user.click(allBtn);
    expect(floor).toHaveAttribute('data-label-mode', 'all');
    expect(window.localStorage.getItem('veasel:world-label-mode')).toBe('all');
    expect(standbyName).toBeVisible();
    expect(standbyPill).toBeVisible();

    // Persisted choice survives remount
    view.unmount();
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/world']}>
          <WorldView />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByTestId('diorama-walkable-floor')).toHaveAttribute('data-label-mode', 'all');
  });

  it('deduplicates identical harness and provider labels and keeps distinct models', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    live.client = {
      url: 'http://127.0.0.1:4097',
      listStudios: vi.fn(async () => ({ ok: true, studios: [] })),
      personSessions: vi.fn(async () => ({ ok: true, sessions: [] })),
      people: vi.fn(async () => ({
        ok: true,
        people: [
          {
            spec: 'agent-toolkit/person@1',
            id: 'p-claude',
            name: 'Claude Builder',
            role: 'implementer',
            archived: false,
            harness: 'claude-code',
            preferred_provider: 'claude-code',
            preferred_model: 'default',
            studio_bindings: ['open-world'],
          },
          {
            spec: 'agent-toolkit/person@1',
            id: 'p-codex',
            name: 'Codex Reviewer',
            role: 'reviewer',
            archived: false,
            harness: 'codex',
            preferred_provider: 'codex',
            preferred_model: 'default',
            studio_bindings: ['open-world'],
          },
          {
            spec: 'agent-toolkit/person@1',
            id: 'p-muse',
            name: 'Muse Designer',
            role: 'creative-director',
            archived: false,
            harness: 'muse',
            preferred_provider: 'muse',
            preferred_model: 'default',
            studio_bindings: ['open-world'],
          },
          {
            spec: 'agent-toolkit/person@1',
            id: 'p-agy',
            name: 'Agy Planner',
            role: 'architect',
            archived: false,
            harness: 'agy',
            preferred_provider: 'agy',
            preferred_model: 'gemini-4-neon',
            studio_bindings: ['open-world'],
          },
          {
            spec: 'agent-toolkit/person@1',
            id: 'p-veasel',
            name: 'Veasel Default',
            role: 'security',
            archived: false,
            harness: 'veasel',
            preferred_provider: 'default',
            preferred_model: 'default',
            studio_bindings: ['open-world'],
          },
        ],
      })),
      projects: vi.fn(async () => ({ ok: true, projects: [] })),
    };

    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/world']}>
          <WorldView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const claudeToken = await screen.findByTestId('standby-npc-p-claude');
    const codexToken = screen.getByTestId('standby-npc-p-codex');
    const museToken = screen.getByTestId('standby-npc-p-muse');
    const agyToken = screen.getByTestId('standby-npc-p-agy');
    const veaselToken = screen.getByTestId('standby-npc-p-veasel');

    expect(claudeToken).toHaveTextContent('claude-code');
    expect(claudeToken).not.toHaveTextContent('claude-code · claude-code');
    expect(codexToken).toHaveTextContent('codex');
    expect(codexToken).not.toHaveTextContent('codex · codex');
    expect(museToken).toHaveTextContent('muse');
    expect(museToken).not.toHaveTextContent('muse · muse');
    expect(agyToken).toHaveTextContent('agy · gemini-4-neon');
    expect(agyToken).not.toHaveTextContent('agy · agy');
    expect(veaselToken).toHaveTextContent('veasel');
    expect(veaselToken).not.toHaveTextContent('default');
  });

  it('distributes 15 NPCs across the map and caps ambient chatter bubbles to max 1 at a time', async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const roles = ['architect', 'implementer', 'reviewer', 'creative-director', 'security'];
    live.client = {
      url: 'http://127.0.0.1:4097',
      listStudios: vi.fn(async () => ({ ok: true, studios: [] })),
      personSessions: vi.fn(async () => ({ ok: true, sessions: [] })),
      people: vi.fn(async () => ({
        ok: true,
        people: Array.from({ length: 15 }, (_, idx) => ({
          spec: 'agent-toolkit/person@1',
          id: `npc-${idx}`,
          name: `Member ${idx}`,
          role: roles[idx % roles.length],
          archived: false,
          harness: 'claude-code',
          preferred_provider: 'claude-code',
          studio_bindings: ['open-world', 'studio'],
        })),
      })),
      projects: vi.fn(async () => ({ ok: true, projects: [] })),
    };

    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/world']}>
          <WorldView />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const firstNpc = await screen.findByTestId('standby-npc-npc-0');
    expect(firstNpc).toBeInTheDocument();

    // Verify all 15 NPCs spawn with distinct non-stacked coordinates across the map
    const coords: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 15; i += 1) {
      const el = screen.getByTestId(`standby-npc-npc-${i}`);
      coords.push({
        x: Number.parseFloat(el.style.left),
        y: Number.parseFloat(el.style.top),
      });
    }
    let minDist = Infinity;
    for (let i = 0; i < coords.length; i += 1) {
      for (let j = i + 1; j < coords.length; j += 1) {
        minDist = Math.min(minDist, Math.hypot(coords[i]!.x - coords[j]!.x, coords[i]!.y - coords[j]!.y));
      }
    }
    expect(minDist).toBeGreaterThan(5.0);

    // Run simulated animation ticks and verify at most 1 banter bubble renders at any moment
    vi.useFakeTimers();
    try {
      for (let step = 0; step < 30; step += 1) {
        await act(async () => {
          vi.advanceTimersByTime(400);
        });
        expect(container.querySelectorAll('[data-banter="true"]').length).toBeLessThanOrEqual(1);
      }

      // Switching to Minimal mode hides all ambient chatter bubbles
      const switcher = screen.getByTestId('world-label-mode-switcher');
      await act(async () => {
        within(switcher).getByRole('button', { name: 'Minimal' }).click();
      });
      expect(container.querySelectorAll('[data-banter="true"]').length).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('renders the three twilight workshop critters in Open World and Studio scenes', () => {
    renderWorld('/world?scene=open-world');
    expect(screen.getByTestId('world-critter-owl')).toBeInTheDocument();
    expect(screen.getByTestId('world-critter-cat')).toBeInTheDocument();
    expect(screen.getByTestId('world-critter-hedgehog')).toBeInTheDocument();

    renderWorld('/world?scene=studio');
    expect(screen.getAllByTestId('world-critter-owl').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTestId('world-critter-cat').length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByTestId('world-critter-hedgehog').length).toBeGreaterThanOrEqual(1);
  });
});
