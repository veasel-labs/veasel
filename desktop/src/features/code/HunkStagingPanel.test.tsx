import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import {
  applyReverseHunkToText,
  buildCombinedPatch,
  HunkStagingPanel,
  parseUnifiedDiffHunks,
} from './HunkStagingPanel';

const MULTI_HUNK_DIFF = [
  'diff --git a/src/math.ts b/src/math.ts',
  'index 1111111..2222222 100644',
  '--- a/src/math.ts',
  '+++ b/src/math.ts',
  '@@ -1,4 +1,4 @@ export function add',
  ' export function add(a: number, b: number) {',
  '-  return a - b;',
  '+  return a + b;',
  ' }',
  '@@ -10 +10,2 @@ export function mul',
  ' export function mul(a: number, b: number) {',
  '+  // multiply numbers',
  '   return a * b;',
  '\\ No newline at end of file',
].join('\n');

describe('HunkStagingPanel unified diff helpers', () => {
  it('parses multi-hunk unified git diffs with line numbers, counts, and patchText', () => {
    const hunks = parseUnifiedDiffHunks(MULTI_HUNK_DIFF, 'src/math.ts');
    expect(hunks).toHaveLength(2);

    expect(hunks[0]).toMatchObject({
      index: 0,
      oldStart: 1,
      oldCount: 4,
      newStart: 1,
      newCount: 4,
      contextHeading: 'export function add',
      addedCount: 1,
      removedCount: 1,
    });
    expect(hunks[0]?.lines.find((line) => line.kind === 'removed')).toMatchObject({
      oldLine: 2,
      newLine: null,
      text: '-  return a - b;',
    });
    expect(hunks[0]?.lines.find((line) => line.kind === 'added')).toMatchObject({
      oldLine: null,
      newLine: 2,
      text: '+  return a + b;',
    });
    expect(hunks[0]?.patchText).toContain('--- a/src/math.ts\n+++ b/src/math.ts\n@@ -1,4 +1,4 @@');

    expect(hunks[1]).toMatchObject({
      index: 1,
      oldStart: 10,
      oldCount: 1,
      newStart: 10,
      newCount: 2,
      contextHeading: 'export function mul',
      addedCount: 1,
      removedCount: 0,
    });
    expect(hunks[1]?.lines.at(-1)).toMatchObject({
      kind: 'no-newline',
      oldLine: null,
      newLine: null,
      text: '\\ No newline at end of file',
    });
  });

  it('builds a clean combined patch from selected hunks only', () => {
    const hunks = parseUnifiedDiffHunks(MULTI_HUNK_DIFF, 'src/math.ts');
    const patch = buildCombinedPatch('src/math.ts', hunks, new Set([1]));
    expect(patch).toContain('@@ -10 +10,2 @@');
    expect(patch).not.toContain('@@ -1,4 +1,4 @@');
    expect(patch).toContain('+  // multiply numbers');
  });

  it('reverses a single working-tree hunk cleanly and fails closed on diverged content', () => {
    const hunks = parseUnifiedDiffHunks(MULTI_HUNK_DIFF, 'src/math.ts');
    const currentFile = ['export function add(a: number, b: number) {', '  return a + b;', '}', 'const gap = 1;'].join(
      '\n',
    );

    const reverted = applyReverseHunkToText(currentFile, hunks[0]!);
    expect(reverted).toBe(
      ['export function add(a: number, b: number) {', '  return a - b;', '}', 'const gap = 1;'].join('\n'),
    );

    expect(applyReverseHunkToText('completely different content', hunks[0]!)).toBeNull();
  });
});

describe('HunkStagingPanel component and keyboard actions', () => {
  it('supports j/k navigation, Space stage/unstage via backend callback, and r discard with confirmation', async () => {
    const user = userEvent.setup();
    const onStageHunk = vi.fn(async () => undefined);
    const onDiscardHunk = vi.fn(async () => undefined);
    const onSelectionChange = vi.fn();

    render(
      <HunkStagingPanel
        path="src/math.ts"
        diff={MULTI_HUNK_DIFF}
        onStageHunk={onStageHunk}
        onDiscardHunk={onDiscardHunk}
        onSelectionChange={onSelectionChange}
      />,
    );

    const listbox = screen.getByRole('listbox', { name: 'Diff hunks' });
    const options = screen.getAllByRole('option');
    expect(options).toHaveLength(2);
    expect(options[0]).toHaveAttribute('aria-selected', 'true');
    expect(options[1]).toHaveAttribute('aria-selected', 'false');

    // Navigate down with 'j' to hunk 2
    listbox.focus();
    await user.keyboard('j');
    expect(options[1]).toHaveAttribute('aria-selected', 'true');
    expect(options[0]).toHaveAttribute('aria-selected', 'false');

    // Stage hunk 2 with Space
    await user.keyboard(' ');
    await waitFor(() => expect(onStageHunk).toHaveBeenCalledWith(expect.objectContaining({ index: 1 }), true));
    expect(onSelectionChange).toHaveBeenLastCalledWith([1], expect.stringContaining('@@ -10 +10,2 @@'));
    expect(within(options[1]!).getByText('Staged')).toBeInTheDocument();

    // Unstage hunk 2 with Space
    await user.keyboard(' ');
    await waitFor(() => expect(onStageHunk).toHaveBeenCalledWith(expect.objectContaining({ index: 1 }), false));
    expect(onSelectionChange).toHaveBeenLastCalledWith([], '');

    // Navigate back up with 'k' to hunk 1
    await user.keyboard('k');
    expect(options[0]).toHaveAttribute('aria-selected', 'true');

    // Press 'r' to open discard confirmation; Escape cancels safely
    await user.keyboard('r');
    const confirmDialog = screen.getByRole('alertdialog', { name: 'Confirm discard hunk' });
    expect(confirmDialog).toHaveTextContent('Discard hunk #1?');
    expect(onDiscardHunk).not.toHaveBeenCalled();

    await user.keyboard('{Escape}');
    expect(screen.queryByRole('alertdialog', { name: 'Confirm discard hunk' })).toBeNull();
    expect(onDiscardHunk).not.toHaveBeenCalled();

    // Press 'r' again and click Confirm discard
    await user.keyboard('r');
    await user.click(screen.getByRole('button', { name: 'Confirm discard' }));
    await waitFor(() => expect(onDiscardHunk).toHaveBeenCalledWith(expect.objectContaining({ index: 0 })));
    expect(screen.getAllByRole('option')).toHaveLength(1);
  });

  it('supports clean patch selection mode without a backend stage callback', async () => {
    const user = userEvent.setup();
    const onSelectionChange = vi.fn();
    const onCopyPatch = vi.fn();

    render(
      <HunkStagingPanel
        path="src/math.ts"
        diff={MULTI_HUNK_DIFF}
        onSelectionChange={onSelectionChange}
        onCopyPatch={onCopyPatch}
      />,
    );

    await user.click(screen.getAllByRole('button', { name: 'Stage hunk' })[0]!);
    expect(onSelectionChange).toHaveBeenCalledWith([0], expect.stringContaining('@@ -1,4 +1,4 @@'));

    await user.click(screen.getByRole('button', { name: 'Copy selected patch' }));
    expect(onCopyPatch).toHaveBeenCalledWith(expect.stringContaining('+  return a + b;'), '1 selected hunk(s)');
  });
});
