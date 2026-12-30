import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createElement } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FocusBridge, FocusProviderStatus, FocusThread } from '../../types/focus';
import type { AtkBridge } from '../../types/desktop-bridge';
import { NewSession } from './NewSession';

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
  checkedAt: '2026-11-12T00:00:00.000Z',
};

const created: FocusThread = {
  id: 'th_test000001',
  title: 'Fix the test',
  workspace: '/ws',
  projectName: 'demo',
  cwd: '/ws/demo',
  provider: 'claude',
  model: null,
  resolvedModel: null,
  permissionMode: 'ask',
  providerSessionId: null,
  status: 'idle',
  createdAt: '2026-11-12T00:00:00.000Z',
  updatedAt: '2026-11-12T00:00:00.000Z',
  turns: 0,
  lastError: null,
  usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
};

afterEach(() => {
  delete window.atk;
  vi.clearAllMocks();
});

describe('NewSession', () => {
  it('explains the task requirement and enables start when text is entered', async () => {
    window.atk = { focus: {} as FocusBridge } as unknown as AtkBridge;
    const user = userEvent.setup();
    render(
      createElement(NewSession, {
        projects: [{ name: 'demo', target: '/ws/demo', status: 'ok' }],
        projectsLoading: false,
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted: vi.fn(),
      }),
    );

    expect(screen.getByRole('button', { name: 'Start session' })).toBeDisabled();
    expect(screen.getByText('Enter a task to start.')).toBeVisible();
    await user.type(screen.getByLabelText('Task'), 'Fix the test');
    expect(screen.getByRole('button', { name: 'Start session' })).toBeEnabled();
    expect(screen.getByText('Ctrl + Enter')).toBeVisible();
  });

  it('explains when the backend bridge is unavailable', () => {
    render(
      createElement(NewSession, {
        projects: [{ name: 'demo', target: '/ws/demo', status: 'ok' }],
        projectsLoading: false,
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted: vi.fn(),
      }),
    );

    expect(screen.getByRole('button', { name: 'Start session' })).toBeDisabled();
    expect(screen.getByText('Veasel backend is not connected.')).toBeVisible();
  });

  it('announces provider discovery while the first agent check is pending', () => {
    render(
      createElement(NewSession, {
        projects: [],
        projectsLoading: true,
        providers: [],
        providersLoading: true,
        onRefreshProviders: vi.fn(),
        onStarted: vi.fn(),
      }),
    );

    expect(screen.getByText('Checking installed agents…')).toBeVisible();
  });

  it('explains the sign-in blocker beside the provider choices and disabled start action', () => {
    window.atk = { focus: {} as FocusBridge } as unknown as AtkBridge;
    const signedOut = {
      ...provider,
      auth: 'signed-out' as const,
      authDetail: 'Not signed in',
      signInHint: 'claude auth login',
    };

    render(
      createElement(NewSession, {
        projects: [{ name: 'demo', target: '/ws/demo', status: 'ok' }],
        projectsLoading: false,
        providers: [signedOut],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted: vi.fn(),
      }),
    );

    expect(screen.getByText(/No coding agent is signed in/)).toBeVisible();
    expect(screen.getByText(/claude auth login/)).toBeVisible();
    expect(screen.getByRole('button', { name: 'Start session' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Start session' })).toHaveAttribute(
      'aria-describedby',
      'focus-start-hint',
    );
    expect(screen.getByText(/Sign in to an agent to start/)).toBeVisible();
  });

  it('creates only one session when keyboard and pointer submissions overlap', async () => {
    let finishCreate: ((result: Awaited<ReturnType<FocusBridge['createThread']>>) => void) | undefined;
    const createThread = vi.fn(
      () => new Promise<Awaited<ReturnType<FocusBridge['createThread']>>>((resolve) => (finishCreate = resolve)),
    );
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const onStarted = vi.fn();
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [{ name: 'demo', target: '/ws/demo', status: 'ok' }],
        projectsLoading: false,
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted,
      }),
    );

    const task = screen.getByLabelText('Task');
    await user.type(task, 'Fix the test');
    fireEvent.keyDown(task, { key: 'Enter', ctrlKey: true });
    fireEvent.keyDown(task, { key: 'Enter', ctrlKey: true });

    expect(createThread).toHaveBeenCalledTimes(1);
    finishCreate?.({ ok: true, value: created });
    await waitFor(() => expect(send).toHaveBeenCalledOnce());
    expect(onStarted).toHaveBeenCalledWith(created.id);
  });

  it('keeps an unavailable explicit project blocked instead of substituting another repository', async () => {
    const createThread = vi.fn();
    const send = vi.fn();
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const onStarted = vi.fn();
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [{ name: 'available', target: '/ws/available', status: 'ok' }],
        projectsLoading: false,
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        defaults: { project: 'deleted-project' },
        onStarted,
      }),
    );

    await user.type(screen.getByLabelText('Task'), 'Inspect this project safely');
    expect(screen.getByRole('alert')).toHaveTextContent('selected repository is unavailable');
    expect(screen.getByRole('button', { name: 'Start session' })).toBeDisabled();
    expect(createThread).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('retains the task and project when provider dispatch returns an error', async () => {
    const createThread = vi.fn(async () => ({ ok: true as const, value: created }));
    const send = vi.fn(async () => ({ ok: false as const, error: 'Provider rejected the task.' }));
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const onStarted = vi.fn();
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [{ name: 'demo', target: '/ws/demo', status: 'ok' }],
        projectsLoading: false,
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted,
      }),
    );

    const task = screen.getByLabelText('Task');
    await user.type(task, 'Keep this task after an error');
    await user.click(screen.getByRole('button', { name: 'Start session' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Provider rejected the task.');
    expect(task).toHaveValue('Keep this task after an error');
    expect(screen.getByLabelText('Project')).toHaveValue('__auto__');
    expect(createThread).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith(created.id, 'Keep this task after an error');
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('defaults to Auto mode and live-routes to a matching repository mentioned in the task', async () => {
    const createThread = vi.fn(async () => ({ ok: true as const, value: created }));
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [
          {
            id: 'veasel',
            name: 'Veasel',
            target: '/ws/veasel',
            status: 'ok',
            repositories: [
              { id: 'veasel-core', name: 'veasel-labs/veasel', path: '/ws/veasel' },
              { id: 'veasel-website', name: 'veasel-labs/website', path: '/ws/website' },
            ],
          },
        ],
        projectsLoading: false,
        workspaceFallback: {
          id: 'workspace',
          name: 'Veasel Workspace',
          target: '/ws',
          status: 'ok',
          isWorkspaceFallback: true,
        },
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted: vi.fn(),
      }),
    );

    expect(screen.getByLabelText('Project')).toHaveValue('__auto__');
    await user.type(screen.getByLabelText('Task'), 'Polish the hero layout on website');
    expect(screen.getByText('Matched veasel-labs/website')).toBeVisible();

    await user.click(screen.getByRole('button', { name: 'Start session' }));
    expect(createThread).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/ws/website',
        projectName: 'veasel-labs/website',
      }),
    );
  });

  it('lets the user recover from an unavailable deep-linked project in one click with Auto', async () => {
    const createThread = vi.fn(async () => ({ ok: true as const, value: created }));
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [{ name: 'available', target: '/ws/available', status: 'ok' }],
        projectsLoading: false,
        workspaceFallback: {
          id: 'workspace',
          name: 'Veasel Workspace',
          target: '/ws',
          status: 'ok',
          isWorkspaceFallback: true,
        },
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        defaults: { project: 'deleted-project' },
        onStarted: vi.fn(),
      }),
    );

    await user.type(screen.getByLabelText('Task'), 'Inspect workspace');
    expect(screen.getByRole('button', { name: 'Start session' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: 'Let Veasel decide (Auto)' }));
    expect(screen.getByRole('button', { name: 'Start session' })).toBeEnabled();
  });

  it('shows thrown IPC errors without clearing the task or leaving the composer', async () => {
    const createThread = vi.fn(async () => {
      throw new Error('Desktop bridge disconnected.');
    });
    const send = vi.fn();
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const onStarted = vi.fn();
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [{ name: 'demo', target: '/ws/demo', status: 'ok' }],
        projectsLoading: false,
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted,
      }),
    );

    const task = screen.getByLabelText('Task');
    await user.type(task, 'Keep this task after disconnect');
    await user.click(screen.getByRole('button', { name: 'Start session' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Desktop bridge disconnected.');
    expect(task).toHaveValue('Keep this task after disconnect');
    expect(createThread).toHaveBeenCalledOnce();
    expect(send).not.toHaveBeenCalled();
    expect(onStarted).not.toHaveBeenCalled();
  });

  it('supports selecting agy CLI harness and configured HTTP providers with model selection', async () => {
    const createThread = vi.fn(async () => ({ ok: true as const, value: { ...created, provider: 'agy' as const } }));
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const onStarted = vi.fn();
    const user = userEvent.setup();

    const agyProvider: FocusProviderStatus = {
      ...provider,
      id: 'agy',
      label: 'Antigravity CLI (agy)',
      binary: '/usr/bin/agy',
      version: '1.5.30',
      category: 'cli',
      models: [{ id: 'gemini-3-pro', label: 'Gemini 3 Pro' }],
    };
    const httpProvider: FocusProviderStatus = {
      ...provider,
      id: 'anthropic',
      label: 'Anthropic',
      binary: null,
      version: null,
      category: 'http',
      models: [{ id: 'claude-sonnet-4-5', label: 'Claude Sonnet 4.5' }],
    };

    render(
      createElement(NewSession, {
        projects: [{ name: 'demo', target: '/ws/demo', status: 'ok' }],
        projectsLoading: false,
        providers: [agyProvider, httpProvider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted,
      }),
    );

    expect(screen.getByText('HTTP API')).toBeVisible();
    await user.click(screen.getByRole('radio', { name: /Antigravity CLI/ }));
    await user.selectOptions(screen.getByLabelText('Model'), 'gemini-3-pro');
    await user.type(screen.getByLabelText('Task'), 'Audit with agy');
    await user.click(screen.getByRole('button', { name: 'Start session' }));

    await waitFor(() =>
      expect(createThread).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'agy',
          model: 'gemini-3-pro',
        }),
      ),
    );
    expect(onStarted).toHaveBeenCalledWith(created.id);
  });

  it('populates starter chips and segmented permission pills while preserving Auto live routing', async () => {
    const createThread = vi.fn(async () => ({ ok: true as const, value: created }));
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [{ name: 'demo', target: '/ws/demo', status: 'ok' }],
        projectsLoading: false,
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted: vi.fn(),
      }),
    );

    expect(screen.getByLabelText('Project')).toHaveValue('__auto__');
    await user.click(screen.getByRole('button', { name: 'Fix failing tests' }));
    expect(screen.getByLabelText('Task')).toHaveValue('Find and fix the failing tests, then re-run the test suite.');

    await user.click(screen.getByRole('button', { name: 'Auto-edit' }));
    expect(screen.getByRole('button', { name: 'Auto-edit' })).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Permissions')).toHaveValue('accept-edits');

    await user.click(screen.getByRole('button', { name: 'Start session' }));
    await waitFor(() =>
      expect(createThread).toHaveBeenCalledWith(
        expect.objectContaining({
          permissionMode: 'accept-edits',
        }),
      ),
    );
  });

  it('passes __auto__ to onStartTeamwork when Start Teamwork is clicked in Auto mode with workspaceFallback', async () => {
    window.atk = { focus: {} as FocusBridge } as unknown as AtkBridge;
    const onStartTeamwork = vi.fn();
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [],
        projectsLoading: false,
        workspaceFallback: {
          id: 'veasel-workspace',
          name: 'Veasel Workspace',
          target: '/ws',
          status: 'ok',
          isWorkspaceFallback: true,
        },
        providers: [provider],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted: vi.fn(),
        onStartTeamwork,
      }),
    );

    await user.type(screen.getByLabelText('Task'), 'Build feature');
    await user.click(screen.getByRole('button', { name: 'Start Teamwork' }));

    expect(onStartTeamwork).toHaveBeenCalledWith(
      expect.objectContaining({
        initialPrompt: 'Build feature',
        project: '__auto__',
      }),
    );
  });

  it('fans out multiple worktree sessions on multi-model fan-out submission', async () => {
    const createThread = vi
      .fn()
      .mockResolvedValueOnce({
        ok: true,
        value: {
          id: 'th-fan-1',
          cwd: '/repo',
          provider: 'claude',
          model: 'sonnet',
          resolvedModel: null,
          title: 'Fanout (sonnet)',
          permissionMode: 'ask',
          status: 'idle',
          usage: null,
          createdAt: '',
          updatedAt: '',
        },
      })
      .mockResolvedValueOnce({
        ok: true,
        value: {
          id: 'th-fan-2',
          cwd: '/repo/.worktrees/fanout-codex-2',
          provider: 'codex',
          model: 'o3',
          resolvedModel: null,
          title: 'Fanout (o3)',
          permissionMode: 'ask',
          status: 'idle',
          usage: null,
          createdAt: '',
          updatedAt: '',
        },
      });
    const createWorktree = vi.fn(async () => ({
      ok: true as const,
      value: { path: '/repo/.worktrees/fanout-codex-2', branch: 'fanout/codex-2', head: 'abc', is_main: false },
    }));
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    const onStarted = vi.fn();

    window.atk = {
      focus: {
        createThread,
        createWorktree,
        send,
      } as unknown as FocusBridge,
    } as unknown as AtkBridge;

    const user = userEvent.setup();
    render(
      createElement(NewSession, {
        projects: [{ id: 'p1', name: 'Repo', target: '/repo', status: 'ok' }],
        projectsLoading: false,
        providers: [
          provider,
          {
            ...provider,
            id: 'codex',
            label: 'Codex',
            models: [{ id: 'o3', label: 'o3' }],
          },
        ],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted,
      }),
    );

    await user.type(screen.getByLabelText('Task'), 'Benchmark sorting');
    await user.click(screen.getByRole('button', { name: /Multi-model fan-out/i }));
    await user.click(screen.getByLabelText('Claude Code: Default'));
    await user.click(screen.getByLabelText('Codex: o3'));
    await user.click(screen.getByRole('button', { name: 'Fan out (2 worktrees)' }));

    await waitFor(() => expect(createThread).toHaveBeenCalledTimes(2));
    expect(createWorktree).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(2);
    expect(onStarted).toHaveBeenCalledWith('th-fan-1');
  });

  it('rejects /teamwork when multiple fan-out targets are selected without launching duplicate runs', async () => {
    const createThread = vi.fn();
    const send = vi.fn();
    const onStartTeamwork = vi.fn();
    window.atk = {
      focus: {
        createThread,
        send,
      } as unknown as FocusBridge,
    } as unknown as AtkBridge;

    const user = userEvent.setup();
    render(
      createElement(NewSession, {
        projects: [{ name: 'demo', target: '/repo', status: 'ok' }],
        projectsLoading: false,
        providers: [
          provider,
          {
            ...provider,
            id: 'codex',
            label: 'Codex',
            models: [{ id: 'o3', label: 'o3' }],
          },
        ],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted: vi.fn(),
        onStartTeamwork,
      }),
    );

    await user.type(screen.getByLabelText('Task'), '/teamwork --skip-interview Audit repo');
    await user.click(screen.getByRole('button', { name: /Multi-model fan-out/i }));
    await user.click(screen.getByLabelText('Claude Code: Default'));
    await user.click(screen.getByLabelText('Codex: o3'));
    await user.click(screen.getByRole('button', { name: 'Fan out (2 worktrees)' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Multi-model fan-out cannot be combined with /teamwork');
    expect(createThread).not.toHaveBeenCalled();
    expect(send).not.toHaveBeenCalled();
    expect(onStartTeamwork).not.toHaveBeenCalled();
  });

  it('launches multi-repo projects in workspaceRoot by default and allows optional 1-click single-repo pinning', async () => {
    const createThread = vi.fn(async () => ({ ok: true as const, value: created }));
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [
          {
            id: 'veasel',
            name: 'Veasel',
            target: '/data/workspaces/veasel',
            workspaceRoot: '/data/workspaces/veasel',
            status: 'ok',
            repositories: [
              { id: 'veasel-core', name: 'veasel-labs/veasel', path: '/repos/veasel-labs/veasel' },
              { id: 'veasel-website', name: 'veasel-labs/website', path: '/repos/veasel-labs/website' },
            ],
          },
        ],
        projectsLoading: false,
        providers: [provider],
        providersLoading: false,
        defaults: { project: 'Veasel' },
        onRefreshProviders: vi.fn(),
        onStarted: vi.fn(),
      }),
    );

    const allReposBtn = screen.getByRole('button', { name: 'All 2 repos' });
    expect(allReposBtn).toHaveAttribute('aria-pressed', 'true');

    await user.type(screen.getByLabelText('Task'), 'Coordinate backend and website changes');
    await user.click(screen.getByRole('button', { name: 'Start session' }));

    expect(createThread).toHaveBeenCalledWith(
      expect.objectContaining({
        cwd: '/data/workspaces/veasel',
        projectName: 'Veasel',
      }),
    );

    // Clicking a single repo chip narrows scope to that repo.
    const websiteBtn = screen.getByRole('button', { name: 'veasel-labs/website' });
    await user.click(websiteBtn);
    expect(websiteBtn).toHaveAttribute('aria-pressed', 'true');
    expect(allReposBtn).toHaveAttribute('aria-pressed', 'false');

    await user.click(screen.getByRole('button', { name: 'Start session' }));
    expect(createThread).toHaveBeenLastCalledWith(
      expect.objectContaining({
        cwd: '/repos/veasel-labs/website',
        projectName: 'veasel-labs/website',
      }),
    );

    // Clicking All 2 repos returns to the project workspace root.
    await user.click(allReposBtn);
    expect(allReposBtn).toHaveAttribute('aria-pressed', 'true');
  });

  it('always renders Model select (even when provider models are empty) and Reasoning effort select and persists both', async () => {
    const createThread = vi.fn(async () => ({ ok: true as const, value: created }));
    const send = vi.fn(async () => ({ ok: true as const, value: true as const }));
    window.atk = { focus: { createThread, send } as unknown as FocusBridge } as unknown as AtkBridge;
    const user = userEvent.setup();

    render(
      createElement(NewSession, {
        projects: [{ name: 'demo', target: '/ws/demo', status: 'ok' }],
        projectsLoading: false,
        providers: [{ ...provider, id: 'codex', label: 'OpenAI Codex', models: [] }],
        providersLoading: false,
        onRefreshProviders: vi.fn(),
        onStarted: vi.fn(),
      }),
    );

    const modelSelect = screen.getByLabelText('Model');
    expect(modelSelect.tagName).toBe('SELECT');
    await user.selectOptions(modelSelect, 'gpt-5.3-codex');

    const effortSelect = screen.getByLabelText('Reasoning effort');
    expect(effortSelect.tagName).toBe('SELECT');
    await user.selectOptions(effortSelect, 'xhigh');

    await user.type(screen.getByLabelText('Task'), 'Audit with codex xhigh');
    await user.click(screen.getByRole('button', { name: 'Start session' }));

    await waitFor(() =>
      expect(createThread).toHaveBeenCalledWith(
        expect.objectContaining({
          provider: 'codex',
          model: 'gpt-5.3-codex',
          reasoningEffort: 'xhigh',
        }),
      ),
    );
  });
});
