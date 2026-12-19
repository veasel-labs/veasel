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
});
