import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { FocusProvider, FocusStore } from '../../data/focus';
import type { AtkBridge } from '../../types/desktop-bridge';
import type { FocusBridge } from '../../types/focus';
import { buildSplitDiffRows, parseDiffHunks, resolveSessionFilePath } from './diffFileActions';
import { SessionChanges } from './SessionChanges';

const SAMPLE_DIFF = [
  '--- a/src/math.ts',
  '+++ b/src/math.ts',
  '@@ -1,3 +1,3 @@',
  ' export function add(a: number, b: number) {',
  '-  return a - b;',
  '+  return a + b;',
  ' }',
].join('\n');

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
    gitChanges: async () => ({
      ok: true,
      value: {
        branch: 'feat/test',
        changes: [{ index: 'M', worktree: ' ', path: 'src/math.ts', untracked: false }],
        truncated: false,
      },
    }),
    gitDiff: async () => ({
      ok: true,
      value: { path: 'src/math.ts', staged: true, diff: SAMPLE_DIFF, truncated: false },
    }),
    onUpdate: () => () => undefined,
    ...overrides,
  };
}

describe('diffFileActions', () => {
  it('resolves safe workspace file paths and rejects traversal', () => {
    expect(resolveSessionFilePath('/ws/demo/', 'src/math.ts')).toBe('/ws/demo/src/math.ts');
    expect(resolveSessionFilePath('C:\\ws\\demo', 'src/math.ts')).toBe('C:\\ws\\demo\\src\\math.ts');
    expect(resolveSessionFilePath('/ws/demo', '../secret')).toBeNull();
    expect(resolveSessionFilePath('/ws/demo', '/etc/passwd')).toBeNull();
  });

  it('parses hunks and builds aligned split diff rows', () => {
    const hunks = parseDiffHunks(SAMPLE_DIFF);
    expect(hunks).toHaveLength(1);
    expect(hunks[0]?.header).toBe('@@ -1,3 +1,3 @@');
    expect(hunks[0]?.patchText).toContain('-  return a - b;');

    const rows = buildSplitDiffRows(SAMPLE_DIFF);
    const pairRows = rows.filter((row) => row.kind === 'pair');
    expect(pairRows).toHaveLength(3);
    expect(pairRows[1]?.left?.text).toBe('-  return a - b;');
    expect(pairRows[1]?.right?.text).toBe('+  return a + b;');
  });
});

describe('SessionChanges quick actions', () => {
  afterEach(() => {
    delete window.atk;
    vi.restoreAllMocks();
  });

  it('supports copy path, copy full path, copy hunk, open in editor, and unified/split toggle', async () => {
    const openPath = vi.fn(async () => true);
    window.atk = { openPath } as unknown as AtkBridge;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );

    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText').mockResolvedValue(undefined);
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={new FocusStore(makeBridge())}>
          <SessionChanges threadId="th_changes_1" threadCwd="/ws/demo" />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await screen.findByLabelText('Changes to src/math.ts');

    await user.click(screen.getByRole('button', { name: 'Copy path' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('src/math.ts'));

    await user.click(screen.getByRole('button', { name: 'Copy full path' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('/ws/demo/src/math.ts'));

    await user.click(screen.getByRole('button', { name: 'Copy hunk 1' }));
    await waitFor(() => expect(writeText).toHaveBeenLastCalledWith(expect.stringContaining('@@ -1,3 +1,3 @@')));

    await user.click(screen.getByRole('button', { name: 'Open in editor' }));
    expect(openPath).toHaveBeenCalledWith('/ws/demo/src/math.ts');

    const splitBtn = screen.getByRole('button', { name: 'Split' });
    await user.click(splitBtn);
    expect(splitBtn).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByRole('region', { name: 'Changes to src/math.ts' })).toHaveTextContent(/-\s+return a - b;/);
    expect(screen.getByRole('region', { name: 'Changes to src/math.ts' })).toHaveTextContent(/\+\s+return a \+ b;/);
  });

  it('opens inline Ask Worker composer on unified and split diff lines, submits comment, and surfaces 409 conflict', async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith('/workspace/edits')) {
        return new Response('[]', { status: 200 });
      }
      if (url.endsWith('/diff-comments') && (!init?.method || init.method === 'GET')) {
        return new Response('[]', { status: 200 });
      }
      if (url.endsWith('/diff-comments') && init?.method === 'POST') {
        const body = JSON.parse(String(init.body ?? '{}')) as { comment?: string; path?: string; line?: number };
        if (body.comment === 'conflict-turn') {
          return new Response(JSON.stringify({ error: 'Target session already has an active turn running' }), {
            status: 409,
          });
        }
        return new Response(
          JSON.stringify({
            id: 'dc-1',
            session_id: 'th_changes_1',
            worker_id: 'implementer-1',
            path: body.path,
            line: body.line,
            hunk: '@@ -1,3 +1,3 @@',
            comment: body.comment,
            status: 'dispatched',
            created_at: '2026-12-14T00:00:00Z',
            target_session_id: 'child-sess-1',
            dispatched: true,
            routed_to: 'teamwork_worker',
          }),
          { status: 201 },
        );
      }
      return new Response('{}', { status: 404 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={new FocusStore(makeBridge())}>
          <SessionChanges threadId="th_changes_1" threadCwd="/ws/demo" />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await screen.findByLabelText('Changes to src/math.ts');

    // Click unified diff line (+  return a + b;)
    const unifiedLineBtn = screen.getByRole('button', { name: 'Ask worker about src/math.ts line 2' });
    await user.click(unifiedLineBtn);
    expect(screen.getByRole('form', { name: 'Ask Worker diff comment' })).toBeInTheDocument();

    await user.type(screen.getByLabelText('Diff comment'), 'conflict-turn');
    await user.click(screen.getByRole('button', { name: 'Ask Worker' }));
    await screen.findByText(/Active turn running \(409\)/);

    // Retry with valid comment
    const textarea = screen.getByLabelText('Diff comment');
    await user.clear(textarea);
    await user.type(textarea, 'Please add overflow guard');
    await user.click(screen.getByRole('button', { name: 'Ask Worker' }));

    await screen.findByText(/routed to worker implementer-1/);

    // Switch to Split mode and verify clicking a split diff line opens the composer
    await user.click(screen.getByRole('button', { name: 'Split' }));
    const splitLineBtn = screen.getByRole('button', { name: 'Ask worker about src/math.ts left line 2' });
    await user.click(splitLineBtn);
    expect(screen.getByRole('form', { name: 'Ask Worker diff comment' })).toBeInTheDocument();
  });

  it('supports Hide test files toggle, Find in diff search, and Compare refs', async () => {
    const bridge = makeBridge({
      gitChanges: vi.fn(async () => ({
        ok: true as const,
        value: {
          branch: 'feat/m2',
          truncated: false,
          changes: [
            { path: 'src/math.ts', index: ' ', worktree: 'M', untracked: false },
            { path: 'src/math.test.ts', index: ' ', worktree: 'M', untracked: false },
          ],
        },
      })),
      gitCompare: vi.fn(async () => ({
        ok: true as const,
        value: {
          base: 'main',
          head: 'feat/m2',
          mode: 'three' as const,
          ahead: 3,
          behind: 1,
          files: [{ path: 'src/math.ts', status: 'M', diff: '@@ -1 +1 @@\n+export const x = 42;' }],
          commits: [],
        },
      })),
    });

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={new FocusStore(bridge)}>
          <SessionChanges threadId="th_changes_m2" threadCwd="/ws/demo" />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await screen.findByText('src/math.test.ts');
    await user.click(screen.getByRole('button', { name: 'Hide test files' }));
    expect(screen.queryByText('src/math.test.ts')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Find in diff' }));
    await user.type(screen.getByLabelText('Search diff query'), 'return a + b');
    expect(await screen.findByText(/1 match/)).toBeInTheDocument();

    await user.selectOptions(screen.getByLabelText('Diff compare scope'), 'compare');
    expect(await screen.findByText('+3 / -1')).toBeInTheDocument();
  });

  it('allows comparing git refs even when working tree is clean', async () => {
    const gitCompare = vi.fn(async () => ({
      ok: true as const,
      value: {
        base: 'main',
        head: 'HEAD',
        mode: 'two' as const,
        ahead: 1,
        behind: 0,
        files: [{ path: 'README.md', status: 'M' }],
        diff: '@@ -1 +1 @@\n+Updated docs',
        commits: [],
      },
    }));
    const bridge = makeBridge({
      gitChanges: vi.fn(async () => ({
        ok: true as const,
        value: { branch: 'main', truncated: false, changes: [] },
      })),
      gitCompare,
    });

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={new FocusStore(bridge)}>
          <SessionChanges threadId="th_clean_compare" threadCwd="/ws/demo" />
        </FocusProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('No changes on main.')).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText('Diff compare scope'), 'compare');
    expect(await screen.findByText('+1 / -0')).toBeInTheDocument();
    expect(await screen.findByText(/Updated docs/)).toBeInTheDocument();
  });

  it('supports adding, editing, removing, clearing, and sending inline diff annotations to composer', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );
    const store = new FocusStore(makeBridge());
    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={store}>
          <SessionChanges threadId="th_ann_1" threadCwd="/ws/demo" />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await screen.findByLabelText('Changes to src/math.ts');

    // Add note on unified added line 2
    await user.click(screen.getByRole('button', { name: 'Annotate src/math.ts line 2' }));
    expect(screen.getByRole('form', { name: 'Inline note for src/math.ts:2' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('Inline diff note'), 'Check integer overflow');
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    expect(screen.getByText('Check integer overflow')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Diff review notes' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Send 1 review note to agent' })).toBeInTheDocument();

    // Edit the existing note
    await user.click(screen.getByRole('button', { name: 'Edit note on src/math.ts line 2' }));
    const editBox = screen.getByLabelText('Inline diff note');
    await user.clear(editBox);
    await user.type(editBox, 'Check overflow and NaN');
    await user.click(screen.getByRole('button', { name: 'Update note' }));
    expect(screen.getByText('Check overflow and NaN')).toBeInTheDocument();

    // Switch to Split mode and add note on left line 2
    await user.click(screen.getByRole('button', { name: 'Split' }));
    await user.click(screen.getByRole('button', { name: 'Annotate src/math.ts left line 2' }));
    await user.type(screen.getByLabelText('Inline diff note'), 'Explain old subtraction');
    await user.click(screen.getByRole('button', { name: 'Save note' }));

    expect(screen.getByRole('button', { name: 'Send 2 review notes to agent' })).toBeInTheDocument();

    // Remove the left line note
    await user.click(screen.getAllByRole('button', { name: 'Remove note on src/math.ts line 2' })[0]!);
    expect(screen.getByRole('button', { name: 'Send 1 review note to agent' })).toBeInTheDocument();

    // Send remaining note to Focus composer draft
    await user.click(screen.getByRole('button', { name: 'Send 1 review note to agent' }));
    expect(store.getDraft('th_ann_1')).toBe(
      'Review notes from diff:\n\nFile: src/math.ts\n- Line 2: Check overflow and NaN',
    );
    expect(screen.queryByRole('region', { name: 'Diff review notes' })).not.toBeInTheDocument();

    // Add and Clear
    await user.click(screen.getByRole('button', { name: 'Annotate src/math.ts line 2' }));
    await user.type(screen.getByLabelText('Inline diff note'), 'Temporary note');
    await user.click(screen.getByRole('button', { name: 'Save note' }));
    expect(screen.getByRole('region', { name: 'Diff review notes' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('region', { name: 'Diff review notes' })).not.toBeInTheDocument();
  });

  it('renders multi-repo switcher only for >1 repo and switches gitChanges/gitDiff target', async () => {
    const gitChanges = vi.fn(async (_id: string, directory?: string) => ({
      ok: true as const,
      value:
        directory === '/ws/web'
          ? {
              branch: 'feat/web',
              changes: [{ index: 'M', worktree: ' ', path: 'src/Header.tsx', untracked: false }],
              truncated: false,
            }
          : {
              branch: 'main',
              changes: [{ index: 'M', worktree: ' ', path: 'src/math.ts', untracked: false }],
              truncated: false,
            },
    }));
    const gitDiff = vi.fn(
      async (_id: string, path: string, staged: boolean, _scope?: 'working' | 'merge-base', directory?: string) => ({
        ok: true as const,
        value: {
          path,
          staged,
          diff:
            directory === '/ws/web'
              ? '--- a/src/Header.tsx\n+++ b/src/Header.tsx\n@@ -1 +1 @@\n-old\n+new'
              : SAMPLE_DIFF,
          truncated: false,
        },
      }),
    );
    const repos = [
      { id: 'api', name: 'platform-api', path: '/ws/api' },
      { id: 'web', name: 'platform-web', path: '/ws/web' },
    ];
    const bridge = makeBridge({ gitChanges, gitDiff });
    const qc = makeQueryClient();
    const onSelectRepo = vi.fn();
    const user = userEvent.setup();

    const { rerender } = render(
      <QueryClientProvider client={qc}>
        <FocusProvider store={new FocusStore(bridge)}>
          <SessionChanges
            threadId="th_multi_1"
            threadCwd="/ws/api"
            projectRepos={[repos[0]!]}
            activeRepoPath="/ws/api"
            onSelectRepo={onSelectRepo}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await screen.findByText('src/math.ts');
    expect(screen.queryByRole('tablist', { name: 'Project repositories' })).not.toBeInTheDocument();

    rerender(
      <QueryClientProvider client={qc}>
        <FocusProvider store={new FocusStore(bridge)}>
          <SessionChanges
            threadId="th_multi_1"
            threadCwd="/ws/api"
            projectRepos={repos}
            activeRepoPath="/ws/api"
            onSelectRepo={onSelectRepo}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    const webTab = await screen.findByRole('tab', { name: /platform-web/ });
    expect(screen.getByRole('tab', { name: /platform-api/ })).toHaveAttribute('aria-selected', 'true');
    await user.click(webTab);
    expect(onSelectRepo).toHaveBeenCalledWith('/ws/web');

    rerender(
      <QueryClientProvider client={qc}>
        <FocusProvider store={new FocusStore(bridge)}>
          <SessionChanges
            threadId="th_multi_1"
            threadCwd="/ws/api"
            projectRepos={repos}
            activeRepoPath="/ws/web"
            onSelectRepo={onSelectRepo}
          />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await screen.findByText('src/Header.tsx');
    await waitFor(() =>
      expect(gitDiff).toHaveBeenCalledWith('th_multi_1', 'src/Header.tsx', true, 'working', '/ws/web'),
    );
  });

  it('runs deterministic diff review and supports click-to-jump-file on findings', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('[]', { status: 200 })),
    );
    const runDeterministicReview = vi.fn(async () => ({
      ok: true as const,
      value: {
        mode: 'uncommitted',
        workspace: '/ws/demo',
        files_changed: ['src/math.ts', 'src/app.ts'],
        additions: 12,
        deletions: 4,
        truncated: false,
        summary: '1 warning found',
        findings: [
          {
            severity: 'warn',
            confidence: 'high',
            path: 'src/app.ts',
            line: 14,
            title: 'Unchecked error path',
            detail: 'Handle missing token case',
          },
        ],
      },
    }));
    const gitDiff = vi.fn(async (_id: string, filePath: string) => ({
      ok: true as const,
      value: { path: filePath, staged: false, diff: SAMPLE_DIFF, truncated: false },
    }));
    const bridge = makeBridge({
      gitChanges: async () => ({
        ok: true,
        value: {
          branch: 'main',
          changes: [
            { index: ' ', worktree: 'M', path: 'src/math.ts', untracked: false },
            { index: ' ', worktree: 'M', path: 'src/app.ts', untracked: false },
          ],
          truncated: false,
        },
      }),
      gitDiff,
      runDeterministicReview,
    });

    const user = userEvent.setup();
    render(
      <QueryClientProvider client={makeQueryClient()}>
        <FocusProvider store={new FocusStore(bridge)}>
          <SessionChanges threadId="th_review_1" threadCwd="/ws/demo" />
        </FocusProvider>
      </QueryClientProvider>,
    );

    await user.click(await screen.findByRole('button', { name: 'Run Deterministic Review' }));
    expect(runDeterministicReview).toHaveBeenCalledWith('th_review_1', { scope: 'uncommitted' });

    const findingsSection = await screen.findByRole('region', { name: 'Deterministic review findings' });
    expect(findingsSection).toHaveTextContent('Unchecked error path');

    await user.click(screen.getByRole('button', { name: 'src/app.ts:14' }));
    await waitFor(() => expect(gitDiff).toHaveBeenCalledWith('th_review_1', 'src/app.ts', false, 'working'));
  });
});
