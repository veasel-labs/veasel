import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FocusProvider, FocusStore } from '../../data/focus';
import type { FocusBridge, FocusThread } from '../../types/focus';
import { BranchToolbar, defaultWorktreePath, resolveBranchEnvironment, validateGitBranchName } from './BranchToolbar';

const makeThread = (patch: Partial<FocusThread> = {}): FocusThread => ({
  id: 'th_branch_1',
  title: 'Branch test session',
  workspace: '/ws/repo',
  projectName: 'repo',
  cwd: '/ws/repo',
  provider: 'claude',
  model: null,
  resolvedModel: null,
  permissionMode: 'ask',
  providerSessionId: null,
  status: 'idle',
  createdAt: '2026-12-10T00:00:00.000Z',
  updatedAt: '2026-12-10T00:00:00.000Z',
  turns: 0,
  lastError: null,
  usage: { inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costUsd: null },
  ...patch,
});

function makeQueryClient() {
  return new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
}

function makeBridge(overrides: Partial<FocusBridge> = {}): FocusBridge {
  return {
    providers: async () => [],
    listThreads: async () => [],
    listOperations: async () => [],
    createThread: async () => ({ ok: false, error: 'unused' }),
    readThread: async () => null,
    updateThread: async () => ({ ok: false, error: 'unused' }),
    deleteThread: async () => ({ ok: true, value: true }),
    send: async () => ({ ok: true, value: true }),
    respondApproval: async () => ({ ok: true, value: true }),
    respondUserInput: async () => ({ ok: true, value: true }),
    interrupt: async () => ({ ok: true, value: true }),
    gitChanges: async () => ({ ok: true, value: { branch: 'main', changes: [], truncated: false } }),
    gitDiff: async () => ({ ok: true, value: { path: '', staged: false, diff: '', truncated: false } }),
    onUpdate: () => () => undefined,
    ...overrides,
  };
}

describe('resolveBranchEnvironment', () => {
  it('identifies Local vs Worktree mode from worktree catalog', () => {
    const localEnv = resolveBranchEnvironment({
      thread: { cwd: '/ws/repo', projectName: 'repo' },
      gitChanges: {
        branch: 'main',
        changes: [{ index: 'M', worktree: ' ', path: 'a.ts', untracked: false }],
        truncated: false,
      },
      worktrees: [
        { path: '/ws/repo', branch: 'main', locked: false, missing: false, is_main: true },
        { path: '/ws/wt-feat', branch: 'feat/ui', locked: false, missing: false, is_main: false },
      ],
    });
    expect(localEnv.envMode).toBe('local');
    expect(localEnv.branch).toBe('main');
    expect(localEnv.changeCount).toBe(1);
    expect(localEnv.isGitRepo).toBe(true);

    const worktreeEnv = resolveBranchEnvironment({
      thread: { cwd: '/ws/wt-feat/', projectName: 'wt-feat' },
      gitChanges: { branch: 'feat/ui', changes: [], truncated: false },
      worktrees: [
        { path: '/ws/repo', branch: 'main', locked: false, missing: false, is_main: true },
        { path: '/ws/wt-feat', branch: 'feat/ui', locked: false, missing: false, is_main: false },
      ],
    });
    expect(worktreeEnv.envMode).toBe('worktree');
    expect(worktreeEnv.branch).toBe('feat/ui');
    expect(worktreeEnv.changeCount).toBe(0);
  });

  it('handles non-git folders cleanly without errors', () => {
    const nonGit = resolveBranchEnvironment({
      thread: { cwd: '/tmp/notes', projectName: null },
      gitError: 'the session directory must be a git repository top level',
      worktrees: [],
    });
    expect(nonGit.isGitRepo).toBe(false);
    expect(nonGit.envMode).toBe('local');
    expect(nonGit.repoLabel).toBe('notes');
    expect(nonGit.branch).toBe('');
  });
});

describe('BranchToolbar', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('shows Worktree badge, branch, dirty change count, and worktree popover', async () => {
    const onOpenChanges = vi.fn();
    const onOpenFind = vi.fn();
    const thread = makeThread({ cwd: '/ws/wt-feat', projectName: 'demo' });
    const bridge = makeBridge({
      gitChanges: async () => ({
        ok: true,
        value: {
          branch: 'feat/ergonomics',
          changes: [
            { index: 'M', worktree: ' ', path: 'src/a.ts', untracked: false },
            { index: '?', worktree: '?', path: 'src/b.ts', untracked: true },
          ],
          truncated: false,
        },
      }),
      gitWorktrees: async () => ({
        ok: true,
        value: {
          worktrees: [
            { path: '/ws/repo', branch: 'main', locked: false, missing: false, is_main: true },
            { path: '/ws/wt-feat', branch: 'feat/ergonomics', locked: false, missing: false, is_main: false },
          ],
        },
      }),
    });

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={new FocusStore(bridge)}>
          <BranchToolbar thread={thread} onOpenChanges={onOpenChanges} onOpenFind={onOpenFind} />
        </FocusProvider>
      </QueryClientProvider>,
    );

    const region = screen.getByRole('region', { name: 'Thread environment' });
    expect(region).toHaveTextContent('demo');
    await waitFor(() => expect(region).toHaveTextContent('Worktree'));
    expect(region).toHaveTextContent('feat/ergonomics');
    expect(region).toHaveTextContent('2 changes');

    await user.click(screen.getByRole('button', { name: /2 changes/ }));
    expect(onOpenChanges).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Find' }));
    expect(onOpenFind).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: /Worktrees \(2\)/ }));
    const popover = screen.getByRole('region', { name: 'Linked worktrees' });
    expect(popover).toHaveTextContent('/ws/repo');
    expect(popover).toHaveTextContent('/ws/wt-feat');
  });

  it('falls back gracefully to Folder badge on non-git directories', async () => {
    const bridge = makeBridge({
      gitChanges: async () => ({ ok: false, error: 'not a git repository' }),
      gitWorktrees: async () => ({ ok: false, error: 'not a git repository' }),
    });

    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={new FocusStore(bridge)}>
          <BranchToolbar
            thread={makeThread({ cwd: '/tmp/plain', projectName: null })}
            onOpenChanges={vi.fn()}
            onOpenFind={vi.fn()}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    const region = screen.getByRole('region', { name: 'Thread environment' });
    expect(region).toHaveTextContent('plain');
    expect(region).toHaveTextContent('Local');
    await waitFor(() => expect(region).toHaveTextContent('Folder'));
  });

  it('computes deterministic sibling worktree paths and validates git branch names', () => {
    expect(defaultWorktreePath('/ws/veasel', 'feat/m2-steer')).toBe('/ws/veasel-feat-m2-steer');
    expect(validateGitBranchName('')).toBe('Branch name is required.');
    expect(validateGitBranchName('bad branch')).toBe('Invalid git branch name.');
    expect(validateGitBranchName('feat/valid-1.0')).toBeNull();
  });

  it('creates a new worktree from the Worktrees popover and opens a Focus session in it', async () => {
    const worktrees = [
      { path: '/ws/repo', branch: 'main', locked: false, missing: false, is_main: true },
      { path: '/ws/repo-feat-existing', branch: 'feat/existing', locked: false, missing: false, is_main: false },
    ];
    const createWorktree = vi.fn(async (_id: string, input: { path: string; new_branch?: string }) => {
      const created = {
        path: input.path,
        branch: input.new_branch ?? '',
        locked: false,
        missing: false,
        is_main: false,
      };
      worktrees.push(created);
      return { ok: true as const, value: created };
    });
    const createThread = vi.fn(async () => ({
      ok: true as const,
      value: makeThread({ id: 'th_wt_new', cwd: '/ws/repo-feat-auth' }),
    }));
    const onSelectThread = vi.fn();

    const bridge = makeBridge({
      gitWorktrees: async () => ({
        ok: true,
        value: { worktrees: [...worktrees] },
      }),
      createWorktree,
      createThread,
    });

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={new FocusStore(bridge)}>
          <BranchToolbar
            thread={makeThread({ cwd: '/ws/repo' })}
            onOpenChanges={vi.fn()}
            onOpenFind={vi.fn()}
            onSelectThread={onSelectThread}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole('button', { name: /Worktrees \(2\)/ }));
    await user.click(screen.getByRole('button', { name: '+ New Worktree' }));

    await user.type(screen.getByLabelText('Branch name'), 'feat/auth');
    expect(screen.getByLabelText('Worktree path')).toHaveValue('/ws/repo-feat-auth');
    await user.click(screen.getByRole('button', { name: 'Create worktree' }));

    await waitFor(() =>
      expect(createWorktree).toHaveBeenCalledWith('th_branch_1', {
        path: '/ws/repo-feat-auth',
        new_branch: 'feat/auth',
      }),
    );

    await screen.findByText('/ws/repo-feat-auth');
    const openButtons = screen.getAllByRole('button', { name: 'Open' });
    await user.click(openButtons.at(-1)!);
    await waitFor(() =>
      expect(createThread).toHaveBeenCalledWith(expect.objectContaining({ cwd: '/ws/repo-feat-auth' })),
    );
    expect(onSelectThread).toHaveBeenCalledWith('th_wt_new');
  });

  it('shows multi-repo switcher only when project has >1 repo and targets selected sibling repo', async () => {
    const gitChanges = vi.fn(async (_id: string, directory?: string) => ({
      ok: true as const,
      value:
        directory === '/ws/web'
          ? {
              branch: 'feat/ui',
              changes: [
                { index: 'M', worktree: ' ', path: 'src/App.tsx', untracked: false },
                { index: 'M', worktree: ' ', path: 'src/nav.tsx', untracked: false },
              ],
              truncated: false,
            }
          : {
              branch: 'main',
              changes: [],
              truncated: false,
            },
    }));
    const gitPush = vi.fn(async () => ({
      ok: true as const,
      value: { ok: true, remote: 'origin', branch: 'feat/ui' },
    }));
    const onSelectRepo = vi.fn();
    const repos = [
      { id: 'api', name: 'platform-api', path: '/ws/api' },
      { id: 'web', name: 'platform-web', path: '/ws/web' },
    ];
    const bridge = makeBridge({ gitChanges, gitPush });
    const qc = makeQueryClient();
    const user = userEvent.setup();

    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <FocusProvider store={new FocusStore(bridge)}>
          <BranchToolbar
            thread={makeThread({ cwd: '/ws/api', projectName: 'Platform Suite' })}
            projectName="Platform Suite"
            projectRepos={[repos[0]!]}
            activeRepoPath="/ws/api"
            onSelectRepo={onSelectRepo}
            onOpenChanges={vi.fn()}
            onOpenFind={vi.fn()}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    // Single-repo project stays uncluttered with no extra repo switcher select.
    expect(screen.queryByLabelText('Active repository')).not.toBeInTheDocument();

    // Multi-repo project renders switcher and updates target repo on change.
    rerender(
      <QueryClientProvider client={qc}>
        <FocusProvider store={new FocusStore(bridge)}>
          <BranchToolbar
            thread={makeThread({ cwd: '/ws/api', projectName: 'Platform Suite' })}
            projectName="Platform Suite"
            projectRepos={repos}
            activeRepoPath="/ws/api"
            onSelectRepo={onSelectRepo}
            onOpenChanges={vi.fn()}
            onOpenFind={vi.fn()}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    const select = screen.getByLabelText('Active repository');
    expect(select).toHaveValue('/ws/api');
    expect(screen.getByText('2 repos')).toBeInTheDocument();

    await user.selectOptions(select, '/ws/web');
    expect(onSelectRepo).toHaveBeenCalledWith('/ws/web');

    // Re-render with the newly selected sibling repo active.
    rerender(
      <QueryClientProvider client={qc}>
        <FocusProvider store={new FocusStore(bridge)}>
          <BranchToolbar
            thread={makeThread({ cwd: '/ws/api', projectName: 'Platform Suite' })}
            projectName="Platform Suite"
            projectRepos={repos}
            activeRepoPath="/ws/web"
            onSelectRepo={onSelectRepo}
            onOpenChanges={vi.fn()}
            onOpenFind={vi.fn()}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await screen.findByText('feat/ui');
    expect(screen.getByText('2 changes')).toBeInTheDocument();
    expect(gitChanges).toHaveBeenCalledWith('th_branch_1', '/ws/web');

    await user.click(screen.getByRole('button', { name: 'Push' }));
    await waitFor(() =>
      expect(gitPush).toHaveBeenCalledWith('th_branch_1', {
        directory: '/ws/web',
        branch: 'feat/ui',
        confirmDefaultBranch: false,
      }),
    );
  });

  it('supports worktree lock/unlock, remove with force confirm, prune, and admin dialog', async () => {
    const lockWorktree = vi.fn(async () => ({
      ok: true as const,
      value: { path: '/ws/wt-feat', branch: 'feat/ui', locked: true, missing: false, is_main: false },
    }));
    const removeWorktree = vi
      .fn()
      .mockResolvedValueOnce({ ok: false as const, error: 'worktree has modified or untracked files' })
      .mockResolvedValueOnce({ ok: true as const, value: { removed: '/ws/wt-feat', force: true } });
    const pruneWorktrees = vi.fn(async () => ({
      ok: true as const,
      value: { worktrees: [{ path: '/ws/repo', branch: 'main', locked: false, missing: false, is_main: true }] },
    }));
    const adminWorktrees = vi.fn(async () => ({
      ok: true as const,
      value: [
        {
          path: '/ws/wt-feat',
          branch: 'feat/ui',
          base_commit: 'deadbeef1234',
          is_main: false,
          locked: true,
          missing: false,
          dirty: true,
          unmerged: false,
          disk_bytes: 4096,
        },
      ],
    }));

    const bridge = makeBridge({
      gitChanges: async () => ({ ok: true, value: { branch: 'main', changes: [], truncated: false } }),
      gitWorktrees: async () => ({
        ok: true,
        value: {
          worktrees: [
            { path: '/ws/repo', branch: 'main', locked: false, missing: false, is_main: true },
            { path: '/ws/wt-feat', branch: 'feat/ui', locked: false, missing: false, is_main: false },
          ],
        },
      }),
      lockWorktree,
      removeWorktree,
      pruneWorktrees,
      adminWorktrees,
    });

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={new FocusStore(bridge)}>
          <BranchToolbar thread={makeThread({ cwd: '/ws/repo' })} onOpenChanges={vi.fn()} onOpenFind={vi.fn()} />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole('button', { name: /Worktrees \(2\)/ }));
    await user.click(screen.getByRole('button', { name: 'Lock' }));
    expect(lockWorktree).toHaveBeenCalledWith('th_branch_1', { path: '/ws/wt-feat', locked: true });

    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(removeWorktree).toHaveBeenCalledWith('th_branch_1', { path: '/ws/wt-feat', force: false });
    await user.click(await screen.findByRole('button', { name: 'Force Remove' }));
    expect(removeWorktree).toHaveBeenLastCalledWith('th_branch_1', { path: '/ws/wt-feat', force: true });

    await user.click(screen.getByRole('button', { name: 'Prune' }));
    expect(pruneWorktrees).toHaveBeenCalledWith('th_branch_1', undefined);

    await user.click(screen.getByRole('button', { name: 'Admin' }));
    const dialog = await screen.findByRole('dialog', { name: 'Worktree Admin' });
    expect(dialog).toHaveTextContent('/ws/wt-feat');
    expect(dialog).toHaveTextContent('dirty');
  });
});
