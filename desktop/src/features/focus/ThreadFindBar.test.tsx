import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { findThreadMatches, formatThreadFindCount, stepThreadFindIndex } from './threadFind';
import { ThreadFindBar } from './ThreadFindBar';
import type { TimelineTurn } from './timeline';

const sampleTurns: TimelineTurn[] = [
  {
    turn: 1,
    open: false,
    items: [
      { kind: 'user', key: 'u1', text: 'Inspect AuthService token refresh', at: '' },
      { kind: 'assistant', key: 'a1', text: 'Checked AuthService and found a stale expiry check.', streaming: false },
    ],
  },
  {
    turn: 2,
    open: false,
    items: [
      {
        kind: 'tool',
        key: 't1',
        itemId: 't1',
        name: 'Read',
        toolKind: 'read',
        title: 'src/auth.ts',
        input: {},
        state: 'ok',
        output: 'export function refreshToken() {}',
        truncated: false,
        approval: null,
        children: [],
      },
      { kind: 'assistant', key: 'a2', text: 'Updated refreshToken logic.', streaming: false },
    ],
  },
];

describe('threadFind helpers', () => {
  it('finds case-insensitive matches across user, assistant, and tool items', () => {
    const authMatches = findThreadMatches(sampleTurns, 'authservice');
    expect(authMatches).toHaveLength(2);
    expect(authMatches.map((m) => m.turn)).toEqual([1, 1]);

    const tokenMatches = findThreadMatches(sampleTurns, 'refreshToken');
    expect(tokenMatches).toHaveLength(2);
    expect(tokenMatches.map((m) => m.itemKey)).toEqual(['t1', 'a2']);
  });

  it('wraps navigation index and formats counts', () => {
    expect(stepThreadFindIndex(0, 3, -1)).toBe(2);
    expect(stepThreadFindIndex(2, 3, 1)).toBe(0);
    expect(stepThreadFindIndex(0, 0, 1)).toBe(0);
    expect(formatThreadFindCount(1, 4)).toBe('2/4');
    expect(formatThreadFindCount(0, 0)).toBe('0/0');
  });
});

describe('ThreadFindBar', () => {
  it('handles query changes, Enter/Shift+Enter navigation, filter toggle, and Escape close', async () => {
    const user = userEvent.setup();
    const onQueryChange = vi.fn();
    const onNext = vi.fn();
    const onPrevious = vi.fn();
    const onToggleFilter = vi.fn();
    const onClose = vi.fn();

    render(
      <ThreadFindBar
        open
        query="token"
        matchCount={3}
        activeIndex={1}
        focusRequestId={1}
        filterOnly={false}
        onQueryChange={onQueryChange}
        onToggleFilter={onToggleFilter}
        onNext={onNext}
        onPrevious={onPrevious}
        onClose={onClose}
      />,
    );

    const input = screen.getByRole('searchbox', { name: 'Find in conversation' });
    expect(input).toHaveFocus();
    expect(screen.getByText('2/3')).toBeInTheDocument();

    await user.keyboard('{Enter}');
    expect(onNext).toHaveBeenCalledTimes(1);

    await user.keyboard('{Shift>}{Enter}{/Shift}');
    expect(onPrevious).toHaveBeenCalledTimes(1);

    await user.click(screen.getByRole('button', { name: 'Filter' }));
    expect(onToggleFilter).toHaveBeenCalledTimes(1);

    await user.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('disables prev/next navigation when query has zero matches', () => {
    render(
      <ThreadFindBar
        open
        query="missing"
        matchCount={0}
        activeIndex={0}
        focusRequestId={1}
        filterOnly={false}
        onQueryChange={vi.fn()}
        onToggleFilter={vi.fn()}
        onNext={vi.fn()}
        onPrevious={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.getByText('0/0')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous match' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Next match' })).toBeDisabled();
  });
});
