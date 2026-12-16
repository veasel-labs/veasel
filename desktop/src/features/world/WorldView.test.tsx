import { render, screen, waitFor } from '@testing-library/react';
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
}));
vi.mock('../../data/memory', () => ({ useMemoryList: () => live.memory, useMemoryFile: () => live.memoryFile }));
vi.mock('../../shell/useSessionContext', () => ({
  useSessionContext: () => ({ context: live.session, href: (path: string) => path }),
}));
vi.mock('../../data/backend', () => ({ useBackend: () => ({ client: live.client }) }));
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
    document.documentElement.removeAttribute('data-motion');
    document.body.removeAttribute('data-motion');
  });

  afterEach(() => {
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

    // Switch to Refinery Forge via keyboard shortcut '3'
    await user.keyboard('3');
    expect(screen.getByTestId('diorama-scene-forge')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Merge Anvil/i })).toBeInTheDocument();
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

  it('renders Creative & Social Studio workstations with zero fake presence and seats real active TeamworkMembers', async () => {
    const user = userEvent.setup();
    renderWorld('/world?scene=creative-studio');

    expect(screen.getByTestId('diorama-scene-creative-studio')).toBeInTheDocument();
    expect(screen.getByTestId('creative-workstation-director-desk')).toHaveAttribute(
      'aria-label',
      expect.stringContaining("Director's Desk"),
    );
    expect(screen.getByTestId('creative-workstation-edit-suite')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Edit Suite'),
    );
    expect(screen.getByTestId('creative-workstation-motion-sound-booth')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Motion & Sound Booth'),
    );
    expect(screen.getByTestId('creative-workstation-social-dispatch-desk')).toHaveAttribute(
      'aria-label',
      expect.stringContaining('Social Dispatch Desk'),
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
    await user.click(seatedBtn);
    expect(screen.getByTestId('diorama-inspector')).toHaveTextContent('Dana Dispatch');
  });
});
