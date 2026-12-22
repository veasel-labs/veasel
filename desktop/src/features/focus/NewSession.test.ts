import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ProjectListEntry } from '../../lib/api';
import type { AtkBridge } from '../../types/desktop-bridge';
import type { FocusBridge, FocusProviderStatus, FocusThread } from '../../types/focus';
import { NewSession, selectStartProject, titleFromTask } from './NewSession';

const projects = [
  { name: 'alpha', target: '/tmp/alpha', status: 'ok' },
  { name: 'beta', target: '/tmp/beta', status: 'ok' },
  { name: 'broken', target: '/tmp/broken', status: 'missing' },
] as unknown as ProjectListEntry[];

describe('selectStartProject', () => {
  it('does not silently switch to another repository when the requested project is absent', () => {
    expect(selectStartProject(projects, 'deleted')).toBeUndefined();
    expect(selectStartProject(projects, 'broken')).toBeUndefined();
  });

  it('honors an explicit project and only defaults when none was requested', () => {
    expect(selectStartProject(projects, 'beta')?.name).toBe('beta');
    expect(selectStartProject(projects, '')?.name).toBe('alpha');
  });

  it('does not choose an unavailable project', () => {
    expect(selectStartProject(projects.slice(2), '')).toBeUndefined();
  });
});

describe('titleFromTask', () => {
  it('uses the first non-empty line, stripped of control bytes and capped', () => {
    expect(titleFromTask('\n  Fix the add()\tbug \nmore')).toBe('Fix the add() bug');
    expect(titleFromTask('x'.repeat(200))).toHaveLength(80);
    expect(titleFromTask('   ')).toBe('New session');
  });
});

describe('NewSession specialist agent and preset selector', () => {
  const provider: FocusProviderStatus = {
    id: 'claude',
    label: 'Claude Code',
    installed: true,
    binary: '/usr/bin/claude',
    version: '1.0',
    auth: 'ready',
    authDetail: 'Signed in',
    signInHint: null,
    models: [],
    capabilities: { sessions: true, approvals: true, interrupt: true, resume: true, modelSwitch: true },
    checkedAt: '2026-12-19T00:00:00.000Z',
  };

  const createdThread: FocusThread = {
    id: 'th_spec_1',
    title: 'Specialist session',
    workspace: '/ws/nanlabs',
    projectName: 'nanlabs',
    cwd: '/ws/nanlabs',
    provider: 'claude',
    model: null,
    resolvedModel: null,
    permissionMode: 'ask',
    providerSessionId: null,
    status: 'idle',
    createdAt: '2026-12-19T00:00:00.000Z',
    updatedAt: '2026-12-19T00:00:00.000Z',
    turns: 0,
    lastError: null,
    usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
  };

  afterEach(() => {
    delete window.atk;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function stubCatalogFetch() {
    return vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v1/presets')) {
        return new Response(
          JSON.stringify({
            ok: true,
            presets: [
              {
                id: 'security-auditor',
                name: 'Security Auditor',
                role: 'security',
                goal: 'Audit trust boundaries',
                system_prompt: 'Inspect all boundaries carefully.',
                harness: 'veasel',
                preferred_provider: '',
                preferred_model: '',
                cli_flags: [],
                skills: ['agent-toolkit-core/security-review'],
                mcp_servers: [],
                execution_policy: 'ask',
                avatar_sprite: '',
                avatar_accent: '',
                archived: false,
                updated_at: 1,
              },
            ],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/api/v1/plugins/agents')) {
        const parsed = new URL(url, 'http://127.0.0.1');
        const dir = parsed.searchParams.get('directory') ?? '';
        const agents = [
          {
            id: 'agent-toolkit-agents/architect',
            plugin_name: 'agent-toolkit-agents',
            name: 'architect',
            description: 'Global systems architect',
            scope: { scope: 'global' },
            enabled: true,
          },
          ...(dir === '/ws/nanlabs'
            ? [
                {
                  id: 'nanlabs-agents/nanlabs-architect',
                  plugin_name: 'nanlabs-agents',
                  name: 'nanlabs-architect',
                  description: 'Client engineering specialist',
                  scope: { scope: 'group', group_ids: ['client-engineering'] },
                  enabled: true,
                },
              ]
            : []),
        ];
        return new Response(JSON.stringify({ ok: true, directory: dir, agents }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    });
  }

  it('loads scoped plugin agents and presets on project switch, clears stale selection, and passes pluginAgent', async () => {
    const fetchMock = stubCatalogFetch();
    vi.stubGlobal('fetch', fetchMock);
    const createThread = vi.fn(async () => ({ ok: true as const, value: createdThread }));
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [
          { id: 'nanlabs', name: 'nanlabs', target: '/ws/nanlabs', status: 'ok' },
          { id: 'personal', name: 'personal', target: '/ws/personal', status: 'ok' },
        ],
        projectsLoading: false,
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        defaults: { project: 'nanlabs' },
        onStarted: vi.fn(),
      }),
    );

    const specialistSelect = screen.getByLabelText('Specialist / Preset');
    expect(specialistSelect).toHaveValue('');

    const nanlabsOption = await screen.findByRole('option', {
      name: 'nanlabs-architect (nanlabs-agents · group)',
    });
    expect(nanlabsOption).toBeInTheDocument();

    await user.selectOptions(specialistSelect, 'plugin:nanlabs-agents/nanlabs-architect');
    expect(specialistSelect).toHaveValue('plugin:nanlabs-agents/nanlabs-architect');

    // Switching to personal removes nanlabs-architect and clears the stale selection.
    await user.selectOptions(screen.getByLabelText('Project'), 'personal');
    await waitFor(() => {
      expect(
        screen.queryByRole('option', { name: 'nanlabs-architect (nanlabs-agents · group)' }),
      ).not.toBeInTheDocument();
      expect(specialistSelect).toHaveValue('');
    });

    // Switch back to nanlabs, select nanlabs-architect, and submit.
    await user.selectOptions(screen.getByLabelText('Project'), 'nanlabs');
    await screen.findByRole('option', { name: 'nanlabs-architect (nanlabs-agents · group)' });
    await user.selectOptions(specialistSelect, 'plugin:nanlabs-agents/nanlabs-architect');
    await user.type(screen.getByLabelText('Task'), 'Audit nanlabs architecture');
    await user.click(screen.getByRole('button', { name: 'Start session' }));

    await waitFor(() => {
      expect(createThread).toHaveBeenCalledWith(
        expect.objectContaining({
          cwd: '/ws/nanlabs',
          pluginAgent: 'nanlabs-agents/nanlabs-architect',
        }),
      );
    });
  });

  it('passes preset systemPrompt and skills to bridge.createThread when a preset is selected', async () => {
    vi.stubGlobal('fetch', stubCatalogFetch());
    const createThread = vi.fn(async () => ({ ok: true as const, value: createdThread }));
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [{ id: 'personal', name: 'personal', target: '/ws/personal', status: 'ok' }],
        projectsLoading: false,
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted: vi.fn(),
      }),
    );

    await screen.findByRole('option', { name: 'Security Auditor (security)' });
    await user.selectOptions(screen.getByLabelText('Specialist / Preset'), 'preset:security-auditor');
    await user.type(screen.getByLabelText('Task'), 'Check auth boundaries');
    await user.click(screen.getByRole('button', { name: 'Start session' }));

    await waitFor(() => {
      expect(createThread).toHaveBeenCalledWith(
        expect.objectContaining({
          systemPrompt: 'Inspect all boundaries carefully.',
          skills: ['agent-toolkit-core/security-review'],
        }),
      );
    });
  });

  it('clears stale scoped plugin agents immediately while the next project request is pending', async () => {
    let resolvePersonalAgents: ((res: Response) => void) | undefined;
    const fetchMock = vi.fn((input: RequestInfo | URL) => {
      const url = String(input);
      if (url.includes('/api/v1/presets')) {
        return Promise.resolve(
          new Response(JSON.stringify({ ok: true, presets: [] }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          }),
        );
      }
      if (url.includes('/api/v1/plugins/agents')) {
        const parsed = new URL(url, 'http://127.0.0.1');
        const dir = parsed.searchParams.get('directory') ?? '';
        if (dir === '/ws/personal') {
          return new Promise<Response>((resolve) => {
            resolvePersonalAgents = resolve;
          });
        }
        return Promise.resolve(
          new Response(
            JSON.stringify({
              ok: true,
              directory: dir,
              agents: [
                {
                  id: 'nanlabs-agents/nanlabs-architect',
                  plugin_name: 'nanlabs-agents',
                  name: 'nanlabs-architect',
                  description: 'Client engineering specialist',
                  scope: { scope: 'group', group_ids: ['client-engineering'] },
                  enabled: true,
                },
              ],
            }),
            { status: 200, headers: { 'Content-Type': 'application/json' } },
          ),
        );
      }
      return Promise.resolve(new Response('{}', { status: 404 }));
    });
    vi.stubGlobal('fetch', fetchMock);
    const createThread = vi.fn(async () => ({ ok: true as const, value: createdThread }));
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [
          { id: 'nanlabs', name: 'nanlabs', target: '/ws/nanlabs', status: 'ok' },
          { id: 'personal', name: 'personal', target: '/ws/personal', status: 'ok' },
        ],
        projectsLoading: false,
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        defaults: { project: 'nanlabs' },
        onStarted: vi.fn(),
      }),
    );

    const specialistSelect = screen.getByLabelText('Specialist / Preset');
    await screen.findByRole('option', { name: 'nanlabs-architect (nanlabs-agents · group)' });
    await user.selectOptions(specialistSelect, 'plugin:nanlabs-agents/nanlabs-architect');

    // Switch to personal while /ws/personal agents request is still pending.
    await user.selectOptions(screen.getByLabelText('Project'), 'personal');

    expect(
      screen.queryByRole('option', { name: 'nanlabs-architect (nanlabs-agents · group)' }),
    ).not.toBeInTheDocument();
    expect(specialistSelect).toHaveValue('');

    // Resolve /ws/personal with global agent only.
    resolvePersonalAgents?.(
      new Response(
        JSON.stringify({
          ok: true,
          directory: '/ws/personal',
          agents: [
            {
              id: 'agent-toolkit-agents/architect',
              plugin_name: 'agent-toolkit-agents',
              name: 'architect',
              description: 'Global systems architect',
              scope: { scope: 'global' },
              enabled: true,
            },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      ),
    );

    expect(await screen.findByRole('option', { name: 'architect (agent-toolkit-agents)' })).toBeInTheDocument();
    expect(
      screen.queryByRole('option', { name: 'nanlabs-architect (nanlabs-agents · group)' }),
    ).not.toBeInTheDocument();
  });

  it('handles /teamwork status and cancel inline without creating a session, /teamwork <goal> via launcher, and /teamwork --skip-interview <goal> directly', async () => {
    const teamworkPayloads: Array<{ url: string; body: unknown }> = [];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes('/v1/presets')) {
        return new Response(JSON.stringify({ ok: true, presets: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/v1/plugins/agents')) {
        return new Response(JSON.stringify({ ok: true, directory: '/ws/personal', agents: [] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/v1/sessions/th_spec_1/teamwork')) {
        teamworkPayloads.push({
          url,
          body: init?.body ? JSON.parse(String(init.body)) : null,
        });
        return new Response(
          JSON.stringify({
            run: { id: 'tw-1', session_id: 'th_spec_1', status: 'running', phase_label: 'Planning' },
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);
    const createThread = vi.fn(async () => ({ ok: true as const, value: createdThread }));
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const onStarted = vi.fn();
    const onStartTeamwork = vi.fn();
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [{ id: 'personal', name: 'personal', target: '/ws/personal', status: 'ok' }],
        projectsLoading: false,
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted,
        onStartTeamwork,
      }),
    );

    const taskBox = screen.getByLabelText('Task');

    // 1. /teamwork status shows inline error without creating a session.
    await user.type(taskBox, '/teamwork status');
    await user.click(screen.getByRole('button', { name: 'Start session' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No active session yet');
    expect(createThread).not.toHaveBeenCalled();

    // 2. /teamwork cancel shows inline error without creating a session.
    await user.clear(taskBox);
    await user.type(taskBox, '/teamwork cancel');
    await user.click(screen.getByRole('button', { name: 'Start session' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('No active session or teamwork run to cancel');
    expect(createThread).not.toHaveBeenCalled();

    // 3. /teamwork <prompt> opens the teamwork launcher without creating a session.
    await user.clear(taskBox);
    await user.type(taskBox, '/teamwork Build feature');
    await user.click(screen.getByRole('button', { name: 'Start session' }));
    expect(onStartTeamwork).toHaveBeenCalledWith(
      expect.objectContaining({
        initialPrompt: 'Build feature',
        skipInterview: false,
      }),
    );
    expect(createThread).not.toHaveBeenCalled();

    // 4. /teamwork --skip-interview <prompt> creates session, starts teamwork run, and calls onStarted.
    await user.clear(taskBox);
    await user.type(taskBox, '/teamwork --skip-interview Audit codebase');
    await user.click(screen.getByRole('button', { name: 'Start session' }));

    await waitFor(() => expect(onStarted).toHaveBeenCalledWith('th_spec_1'));
    expect(createThread).toHaveBeenCalledWith(expect.objectContaining({ title: 'Audit codebase' }));
    expect(send).not.toHaveBeenCalled();
    expect(teamworkPayloads).toHaveLength(1);
    expect(teamworkPayloads[0]?.body).toMatchObject({
      prompt: 'Audit codebase',
      skip_interview: true,
      execution_policy: 'ask',
    });
  });
});
