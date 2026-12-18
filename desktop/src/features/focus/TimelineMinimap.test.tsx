import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { TimelineTurn } from './timeline';
import { summarizeMinimapTurns, TimelineMinimap } from './TimelineMinimap';

function makeTurns(count: number): TimelineTurn[] {
  return Array.from({ length: count }, (_, idx) => ({
    turn: idx + 1,
    open: idx === count - 1,
    items: [
      { kind: 'user', key: `u-${idx}`, text: `Prompt number ${idx + 1}`, at: '2026-12-17T00:00:00Z' },
      ...(idx === 1
        ? [
            {
              kind: 'tool' as const,
              key: `t-${idx}`,
              itemId: `t-${idx}`,
              name: 'Bash',
              toolKind: 'command' as const,
              title: 'npm test',
              input: { command: 'npm test' },
              state: 'failed' as const,
              output: 'failed',
              truncated: false,
              approval: null,
              children: [],
            },
          ]
        : []),
    ],
  }));
}

describe('TimelineMinimap', () => {
  it('stays hidden when there are fewer than 4 turns and renders at 4+ turns', () => {
    const { rerender } = render(
      <TimelineMinimap turns={makeTurns(3)} activeTurn={3} viewportRatio={0.5} onSelectTurn={vi.fn()} />,
    );
    expect(screen.queryByRole('navigation', { name: 'Conversation minimap' })).toBeNull();

    rerender(<TimelineMinimap turns={makeTurns(4)} activeTurn={2} viewportRatio={0.5} onSelectTurn={vi.fn()} />);
    expect(screen.getByRole('navigation', { name: 'Conversation minimap' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Jump to turn 2/ })).toHaveAttribute('aria-current', 'location');
  });

  it('summarizes turn tones, shows hover preview, and jumps on click', async () => {
    const turns = makeTurns(5);
    const meta = summarizeMinimapTurns(turns);
    expect(meta[1]?.tone).toBe('error');
    expect(meta[1]?.toolCount).toBe(1);
    expect(meta[4]?.tone).toBe('running');

    const onSelectTurn = vi.fn();
    const user = userEvent.setup();
    render(<TimelineMinimap turns={turns} activeTurn={5} onSelectTurn={onSelectTurn} />);

    const turn2Btn = screen.getByRole('button', { name: /Jump to turn 2/ });
    await user.hover(turn2Btn);
    expect(screen.getByRole('tooltip')).toHaveTextContent('Turn 2');
    expect(screen.getByRole('tooltip')).toHaveTextContent('Prompt number 2');

    await user.click(turn2Btn);
    expect(onSelectTurn).toHaveBeenCalledWith(2);
  });
});
