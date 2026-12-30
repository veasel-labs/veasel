import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { ReceiptsProvider } from '../../ui';
import People from './People';

const peopleState = vi.hoisted(() => ({
  sessionContext: { workspace: '/ws', project: '' } as { workspace: string; project?: string },
  projectsList: [{ name: 'demo', target: '/ws/demo', status: 'ok' }] as Array<{
    id?: string;
    name: string;
    target: string;
    status: string;
  }>,
  peopleCalls: [] as string[],
  createPerson: vi.fn(async (_ws: string, person: Record<string, unknown>, _opts?: Record<string, unknown>) => ({
    ok: true,
    person,
  })),
  startPersonSession: vi.fn(async () => ({
    ok: true,
    session: {
      id: 'ps_new',
      person_id: 'creator',
      person: 'Creator',
      role: 'director',
      provider: 'claude',
      status: 'running',
    },
    veasel_session: { id: 'vs_1', title: 'Director session', directory: '/ws', created_at: '' },
  })),
  stopPersonSession: vi.fn(async () => ({
    ok: true,
    status: 'stopped',
    session: { id: 'ps_active', status: 'stopped' },
  })),
  partialMode: false,
}));

vi.mock('../../data/backend', () => ({
  requireClient: (c: unknown) => c,
  useBackend: () => ({
    client: {
      people: async (workspace: string) => {
        peopleState.peopleCalls.push(workspace);
        if (peopleState.partialMode) return {} as never;
        return {
          ok: true,
          people: [
            {
              spec: 'agent-toolkit/person@1',
              id: 'director',
              name: 'Creative Director',
              role: 'creative-director',
              goal: 'Plan briefs and storyboards',
              archived: false,
              harness: 'agy',
              preferred_provider: 'claude',
            },
            {
              spec: 'agent-toolkit/person@1',
              id: 'copywriter',
              name: 'Social Copywriter',
              role: 'social-copywriter',
              goal: 'Draft brand-linted social updates',
              archived: false,
              preferred_provider: 'codex',
            },
          ],
        };
      },
      personBindings: async () =>
        peopleState.partialMode
          ? ({ ok: true, roles: [{ role: 'architect', person_id: '' }] } as never)
          : {
              ok: true,
              roles: [{ role: 'creative-director', person_id: 'director', preferred_people: ['director'] }],
            },
      personSessions: async () =>
        peopleState.partialMode
          ? ({} as never)
          : {
              ok: true,
              sessions: [
                {
                  id: 'ps_active',
                  workspace: '/ws',
                  person_id: 'director',
                  person: 'Creative Director',
                  role: 'creative-director',
                  project_id: 'demo-reel',
                  cwd: '/ws',
                  provider: 'claude',
                  model: 'sonnet',
                  status: 'running',
                  started_at: '2026-12-16T00:00:00Z',
                  ended_at: '',
                  exit_code: -1,
                },
              ],
            },
      agents: async (directory?: string) =>
        peopleState.partialMode
          ? ({} as never)
          : {
              ok: true,
              agents: [
                {
                  id: 'agent-toolkit-agents/architect',
                  name: 'architect',
                  plugin_name: 'agent-toolkit-agents',
                  description: 'System architect',
                },
                ...(directory === '/ws'
                  ? [
                      {
                        id: 'nanlabs-agents/nanlabs-architect',
                        name: 'nanlabs-architect',
                        plugin_name: 'nanlabs-agents',
                        description: 'Client engineering architect',
                      },
                    ]
                  : []),
              ],
            },
      pluginLibrary: async () => ({ name: 'veasel', entries: [] }),
      discoveredSkills: async () => ({ skills: [], diagnostics: [], roots: [] }),
      configuredMcpServers: async () => ({ scope: 'user', servers: [] }),
      cliProviders: async () => [
        {
          id: 'agy',
          name: 'Antigravity CLI',
          exec: 'agy',
          protocol: 'acp',
          installed: true,
          version: '1.5.30',
          auth_probe_present: true,
          auth_state: 'probe-present',
          permission_modes: ['ask', 'accept-edits', 'plan', 'bypass'],
          session_resume_verified: true,
          usage_reporting: 'adapter-reported',
          launchable: true,
        },
      ],
      modelSettings: async () => ({
        active_provider: 'anthropic',
        profiles: {},
        providers: [
          {
            id: 'anthropic',
            name: 'Anthropic',
            description: 'Claude API',
            protocol: 'anthropic',
            base_url: 'https://api.anthropic.com',
            environment_key: 'ANTHROPIC_API_KEY',
            requires_api_key: true,
          },
        ],
        secret_store: 'keychain',
        configured_providers: ['anthropic'],
      }),
      providerModels: async () => ({
        provider: 'anthropic',
        models: [{ id: 'claude-sonnet-4-5', name: 'Claude Sonnet 4.5' }],
      }),
      listStudios: async () => ({ ok: true, studios: [] }),
      projects: async () => ({ ok: true, projects: peopleState.projectsList }),
      createPerson: peopleState.createPerson,
      startPersonSession: peopleState.startPersonSession,
      stopPersonSession: peopleState.stopPersonSession,
      updatePerson: vi.fn(),
      archivePerson: vi.fn(),
      restorePerson: vi.fn(),
      previewMunderImport: vi.fn(),
      applyMunderImport: vi.fn(),
    },
  }),
}));

vi.mock('../../data/terminal', () => ({
  useTerminalSessions: () => ({
    available: true,
    sessions: [],
    create: vi.fn(),
    stop: vi.fn(),
    close: vi.fn(),
  }),
}));

vi.mock('../../shell/useSessionContext', () => ({
  useSessionContext: () => ({ context: peopleState.sessionContext, href: (p: string) => p }),
}));

function renderPeople() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ReceiptsProvider>
        <MemoryRouter>
          <People />
        </MemoryRouter>
      </ReceiptsProvider>
    </QueryClientProvider>,
  );
}

describe('PeopleView', () => {
  it('shows truthful active vs idle presence, stops a running PersonSession, and quick-adds team templates', async () => {
    const user = userEvent.setup();
    renderPeople();

    expect((await screen.findAllByText('Creative Director')).length).toBeGreaterThan(0);
    expect(screen.getByText('Social Copywriter')).toBeInTheDocument();

    // Director has an active running session; Copywriter has Idle
    expect(screen.getAllByText('Running').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Idle').length).toBeGreaterThan(0);

    // Stop active session via canonical /api/v1/people/sessions/:id/stop
    await user.click(screen.getByRole('button', { name: 'Stop Session' }));
    await waitFor(() => {
      expect(peopleState.stopPersonSession).toHaveBeenCalledWith('ps_active');
    });

    // Quick-add Creative & Social team templates
    await user.click(screen.getByRole('button', { name: 'Add Creative & Social Team' }));
    await waitFor(() => {
      expect(peopleState.createPerson).toHaveBeenCalled();
    });
  });

  it('creates a Person with full in-app harness (agy), system prompt, CLI flags, and studio bindings', async () => {
    const user = userEvent.setup();
    renderPeople();

    await screen.findAllByText('Creative Director');
    await user.click(screen.getByRole('button', { name: 'Create Person' }));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Antigravity Architect' } });
    fireEvent.change(screen.getByLabelText('ID'), { target: { value: 'agy-architect' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'architect' } });
    fireEvent.change(screen.getByLabelText('Goal'), { target: { value: 'Design resilient systems with agy' } });

    await user.selectOptions(screen.getByLabelText('Harness'), 'agy');
    fireEvent.change(screen.getByLabelText('CLI flags'), { target: { value: '--effort high' } });
    fireEvent.change(screen.getByLabelText('System prompt'), { target: { value: 'Verify every boundary.' } });

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Create Person' }));

    await waitFor(() => {
      expect(peopleState.createPerson).toHaveBeenCalledWith(
        '/ws',
        expect.objectContaining({
          id: 'agy-architect',
          name: 'Antigravity Architect',
          role: 'architect',
          harness: 'agy',
          cli_flags: ['--effort', 'high'],
          system_prompt: 'Verify every boundary.',
        }),
        { confirm_bypass: false },
      );
    });
  });

  it('hides Start local PTY for custom harness and HTTP providers while keeping canonical Start Session primary', async () => {
    const user = userEvent.setup();
    renderPeople();

    await screen.findAllByText('Creative Director');
    // Select Copywriter (idle) or use director's Start button? Wait: director has active session, so select Copywriter!
    await user.click(screen.getByRole('button', { name: /Social Copywriter/ }));
    await user.click(screen.getByRole('button', { name: 'Start Social Copywriter' }));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Start Session' })).toBeInTheDocument();
    await user.selectOptions(within(dialog).getByLabelText('Harness'), 'agy');
    await user.selectOptions(within(dialog).getByLabelText('Provider / Runner'), 'agy');
    expect(within(dialog).getByRole('button', { name: 'Start local PTY' })).toBeInTheDocument();

    await user.selectOptions(within(dialog).getByLabelText('Harness'), 'custom');
    expect(within(dialog).queryByRole('button', { name: 'Start local PTY' })).not.toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: 'Start Session' })).toBeEnabled();

    await user.selectOptions(within(dialog).getByLabelText('Harness'), 'veasel');
    await user.selectOptions(within(dialog).getByLabelText('Provider / Runner'), 'anthropic');
    expect(within(dialog).queryByRole('button', { name: 'Start local PTY' })).not.toBeInTheDocument();
    await user.click(within(dialog).getByRole('button', { name: 'Start Session' }));

    await waitFor(() => {
      expect(peopleState.startPersonSession).toHaveBeenCalledWith(
        'copywriter',
        expect.objectContaining({
          workspace: '/ws',
          harness: 'veasel',
          provider: 'anthropic',
        }),
      );
    });
  });

  it('preserves spaces and newlines while typing in Notes, Preferred model, Custom command, and System prompt', async () => {
    const user = userEvent.setup();
    renderPeople();

    await screen.findAllByText('Creative Director');
    await user.click(screen.getByRole('button', { name: 'Create Person' }));

    await user.type(screen.getByLabelText('Name'), 'Field Architect');
    await user.type(screen.getByLabelText('ID'), 'field-architect');
    await user.type(screen.getByLabelText('Role'), 'architect');
    await user.type(screen.getByLabelText('Goal'), 'Verify interactive typing');
    await user.type(screen.getByLabelText('Notes'), 'Line one{Enter}Line two with spaces');

    await user.selectOptions(screen.getByLabelText('Harness'), 'custom');
    await user.type(screen.getByLabelText('Custom command'), '/usr/bin/my-agent --mode fast');
    await user.type(screen.getByLabelText('Preferred model'), 'claude sonnet custom');
    await user.type(screen.getByLabelText('System prompt'), 'First instruction{Enter}Second instruction');

    expect(screen.getByLabelText('Notes')).toHaveValue('Line one\nLine two with spaces');
    expect(screen.getByLabelText('Custom command')).toHaveValue('/usr/bin/my-agent --mode fast');
    expect(screen.getByLabelText('Preferred model')).toHaveValue('claude sonnet custom');
    expect(screen.getByLabelText('System prompt')).toHaveValue('First instruction\nSecond instruction');

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Create Person' }));

    await waitFor(() => {
      expect(peopleState.createPerson).toHaveBeenCalledWith(
        '/ws',
        expect.objectContaining({
          id: 'field-architect',
          harness: 'custom',
          notes: 'Line one\nLine two with spaces',
          custom_command: '/usr/bin/my-agent --mode fast',
          preferred_model: 'claude sonnet custom',
          system_prompt: 'First instruction\nSecond instruction',
        }),
        { confirm_bypass: false },
      );
    });
  });

  it('lists real scoped plugin agents in Agent definition and saves definition_id', async () => {
    const user = userEvent.setup();
    renderPeople();

    await screen.findAllByText('Creative Director');
    await user.click(screen.getByRole('button', { name: 'Create Person' }));

    const agentSelect = await screen.findByLabelText('Agent definition');
    expect(within(agentSelect).getByRole('option', { name: 'architect (agent-toolkit-agents)' })).toBeInTheDocument();
    expect(within(agentSelect).getByRole('option', { name: 'nanlabs-architect (nanlabs-agents)' })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Nanlabs Architect' } });
    fireEvent.change(screen.getByLabelText('ID'), { target: { value: 'nan-arch' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'architect' } });
    fireEvent.change(screen.getByLabelText('Goal'), { target: { value: 'Review client architecture' } });
    await user.selectOptions(agentSelect, 'nanlabs-agents/nanlabs-architect');

    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Create Person' }));

    await waitFor(() => {
      expect(peopleState.createPerson).toHaveBeenCalledWith(
        '/ws',
        expect.objectContaining({
          id: 'nan-arch',
          definition_id: 'nanlabs-agents/nanlabs-architect',
        }),
        { confirm_bypass: false },
      );
    });
  });

  it('prefers the selected or first active project target when workspace is a fallback-harness path', async () => {
    const prevContext = peopleState.sessionContext;
    const prevProjects = peopleState.projectsList;
    peopleState.peopleCalls.length = 0;
    peopleState.projectsList = [
      { id: 'broken', name: 'Broken', target: '/ws/broken', status: 'missing' },
      { id: 'alpha', name: 'Alpha', target: '/ws/alpha', status: 'ok' },
      { id: 'beta', name: 'Beta', target: '/ws/beta', status: 'ok' },
    ];
    peopleState.sessionContext = {
      workspace: '/home/tester/.local/share/veasel-desktop/fallback-harness',
      project: 'beta',
    };

    try {
      const { unmount } = renderPeople();
      await waitFor(() => {
        expect(peopleState.peopleCalls).toContain('/ws/beta');
      });
      unmount();

      peopleState.peopleCalls.length = 0;
      peopleState.sessionContext = {
        workspace: '/home/tester/.local/share/veasel-desktop/fallback-harness',
        project: '',
      };
      renderPeople();
      await waitFor(() => {
        expect(peopleState.peopleCalls).toContain('/ws/alpha');
      });
    } finally {
      peopleState.sessionContext = prevContext;
      peopleState.projectsList = prevProjects;
    }
  });

  it('renders cleanly when people, personBindings, personSessions, and agents omit arrays', async () => {
    const user = userEvent.setup();
    peopleState.partialMode = true;
    try {
      renderPeople();
      expect(await screen.findByText('No People yet.')).toBeInTheDocument();
      await user.click(screen.getByRole('button', { name: /Role Bindings/i }));
      expect(await screen.findByText('architect')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'Create Person' }));
      expect(await screen.findByLabelText('Agent definition')).toBeInTheDocument();
    } finally {
      peopleState.partialMode = false;
    }
  });

  it('supports Org Chart sub-view and Company Blueprints modal (templates, export, import)', async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = init?.method ?? 'GET';
        calls.push(`${method} ${url}`);
        if (url.includes('/api/v1/people/org-chart')) {
          return new Response(
            JSON.stringify({
              ok: true,
              total: 2,
              nodes: [
                {
                  person: {
                    spec: 'agent-toolkit/person@1',
                    id: 'director',
                    name: 'Creative Director',
                    role: 'director',
                    goal: 'Lead',
                    archived: false,
                  },
                  department: 'Creative',
                  title: 'VP Creative',
                  depth: 0,
                  direct_reports_count: 1,
                  direct_report_ids: ['copywriter'],
                },
                {
                  person: {
                    spec: 'agent-toolkit/person@1',
                    id: 'copywriter',
                    name: 'Social Copywriter',
                    role: 'writer',
                    goal: 'Write',
                    archived: false,
                  },
                  reports_to: 'director',
                  department: 'Creative',
                  title: 'Writer',
                  depth: 1,
                  direct_reports_count: 0,
                  direct_report_ids: [],
                },
              ],
              escalation_chain: [{ id: 'director', name: 'Creative Director' }],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/v1/company/blueprint/templates')) {
          return new Response(
            JSON.stringify({
              ok: true,
              total: 1,
              templates: [
                {
                  schema_version: '1.0',
                  kind: 'veasel.company.json',
                  template_id: 'engineering-core',
                  org: { name: 'Engineering Core', slug: 'eng-core', description: 'Starter eng org' },
                  people: [{ id: 'lead' }],
                  teams: [{ id: 'core' }],
                  fleets: [],
                  budget_policies: [],
                  autopilots: [],
                  starter_intents: [],
                  starter_goals: [],
                },
              ],
            }),
            { status: 200 },
          );
        }
        if (url.includes('/api/v1/company/blueprint/export')) {
          return new Response(
            JSON.stringify({
              schema_version: '1.0',
              kind: 'veasel.company.json',
              org: { name: 'Exported Org', slug: 'exported-org' },
              people: [],
              teams: [],
              fleets: [],
              budget_policies: [],
              autopilots: [],
              starter_intents: [],
              starter_goals: [],
            }),
            { status: 200 },
          );
        }
        if (url.endsWith('/api/v1/company/blueprint/import')) {
          return new Response(
            JSON.stringify({
              ok: true,
              dry_run: true,
              applied: false,
              org_slug: 'eng-core',
              effective_permission_mode: 'ask',
              validation: { valid: true, errors: [], warnings: [], summary: {} },
              actions: [],
              created_count: 2,
              updated_count: 0,
              unchanged_count: 0,
            }),
            { status: 200 },
          );
        }
        return new Response('{}', { status: 200 });
      }),
    );

    const user = userEvent.setup();
    renderPeople();

    await user.click(screen.getByRole('button', { name: 'Org Chart' }));
    expect(await screen.findByText('Creative Director (VP Creative)')).toBeInTheDocument();
    expect(screen.getByText(/Escalation chain: Creative Director/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Company Blueprints' }));
    const dialog = await screen.findByRole('dialog', { name: /Company Blueprints/i });
    expect(await within(dialog).findByText('Engineering Core')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: 'Dry-Run Preview' }));
    expect(await within(dialog).findByText(/Dry-run preview \(eng-core\): 2 created/i)).toBeInTheDocument();

    await user.click(within(dialog).getByRole('tab', { name: 'Export JSON' }));
    await user.click(within(dialog).getByRole('button', { name: 'Export Current Workspace Blueprint' }));
    expect(await within(dialog).findByText(/"exported-org"/)).toBeInTheDocument();

    vi.unstubAllGlobals();
  });

  it('renders populated Model and Reasoning effort selects in PersonForm and PersonStartDialog and persists reasoning_effort', async () => {
    const user = userEvent.setup();
    renderPeople();

    await screen.findAllByText('Creative Director');
    await user.click(screen.getByRole('button', { name: 'Create Person' }));

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: 'Codex Reviewer' } });
    fireEvent.change(screen.getByLabelText('ID'), { target: { value: 'codex-reviewer' } });
    fireEvent.change(screen.getByLabelText('Role'), { target: { value: 'reviewer' } });
    fireEvent.change(screen.getByLabelText('Goal'), { target: { value: 'Deep code reviews' } });
    await user.selectOptions(screen.getByLabelText('Harness'), 'codex');

    const modelSelect = screen.getByLabelText('Preferred model');
    expect(modelSelect.tagName).toBe('SELECT');
    await user.selectOptions(modelSelect, 'gpt-5.3-codex');

    const effortSelect = screen.getByLabelText('Reasoning effort');
    expect(effortSelect.tagName).toBe('SELECT');
    await user.selectOptions(effortSelect, 'xhigh');

    const createDialog = screen.getByRole('dialog');
    await user.click(within(createDialog).getByRole('button', { name: 'Create Person' }));

    await waitFor(() => {
      expect(peopleState.createPerson).toHaveBeenCalledWith(
        '/ws',
        expect.objectContaining({
          id: 'codex-reviewer',
          harness: 'codex',
          preferred_model: 'gpt-5.3-codex',
          reasoning_effort: 'xhigh',
        }),
        { confirm_bypass: false },
      );
    });

    // Now test PersonStartDialog model + reasoning_effort selects
    await user.click(screen.getByRole('button', { name: /Social Copywriter/ }));
    await user.click(screen.getByRole('button', { name: 'Start Social Copywriter' }));

    const startDialog = await screen.findByRole('dialog');
    const startModel = within(startDialog).getByLabelText('Model');
    expect(startModel.tagName).toBe('SELECT');
    const startEffort = within(startDialog).getByLabelText('Reasoning effort');
    expect(startEffort.tagName).toBe('SELECT');
    await user.selectOptions(startEffort, 'high');
    await user.click(within(startDialog).getByRole('button', { name: 'Start Session' }));

    await waitFor(() => {
      expect(peopleState.startPersonSession).toHaveBeenCalledWith(
        'copywriter',
        expect.objectContaining({
          workspace: '/ws',
          reasoning_effort: 'high',
        }),
      );
    });
  });
});
