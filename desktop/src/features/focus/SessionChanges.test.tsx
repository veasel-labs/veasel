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
});
