import { describe, expect, it } from 'vitest';
import type { FocusEvent, FocusEventBody } from '../../types/focus';
import { buildTimeline, formatDuration, formatTokens, groupTurnTimelineItems, pendingApproval } from './timeline';

function journal(bodies: Array<FocusEventBody & { turn?: number }>): FocusEvent[] {
  return bodies.map(
    (body, index) => ({ seq: index + 1, at: '2026-11-12T00:00:00.000Z', turn: body.turn ?? 1, ...body }) as FocusEvent,
  );
}

const tool = (itemId: string, parentItemId: string | null = null): FocusEventBody => ({
  type: 'tool.started',
  itemId,
  name: 'Edit',
  kind: 'edit',
  title: 'math.js',
  input: {},
  parentItemId,
});

describe('buildTimeline', () => {
  it('shows streamed text in a new open turn when no turn is open yet', () => {
    const turns = buildTimeline(
      journal([
        { type: 'user', text: 'first' },
        { type: 'assistant', itemId: 'm1', text: 'ok' },
      ]),
      {
        op2: { channel: 'assistant', text: 'streaming now' },
      },
    );
    expect(turns.at(-1)).toMatchObject({ turn: 2, open: true });
    expect(turns.at(-1)?.items).toEqual([{ kind: 'assistant', key: 'op2', text: 'streaming now', streaming: true }]);
  });

  it('merges a tool call, its approval and its result into one item', () => {
    const turns = buildTimeline(
      journal([
        { type: 'user', text: 'fix it' },
        { type: 'turn.started', model: null },
        tool('t1'),
        {
          type: 'approval.requested',
          requestId: 'r1',
          itemId: 't1',
          tool: 'Edit',
          kind: 'edit',
          title: 'math.js',
          input: {},
          canAllowForSession: true,
        },
      ]),
    );
    expect(turns).toHaveLength(1);
    expect(turns[0]?.open).toBe(true);
    expect(pendingApproval(turns)).toMatchObject({ itemId: 't1', state: 'awaiting-approval' });

    const done = buildTimeline(
      journal([
        { type: 'user', text: 'fix it' },
        { type: 'turn.started', model: null },
        tool('t1'),
        {
          type: 'approval.requested',
          requestId: 'r1',
          itemId: 't1',
          tool: 'Edit',
          kind: 'edit',
          title: 'math.js',
          input: {},
          canAllowForSession: true,
        },
        { type: 'approval.resolved', requestId: 'r1', decision: 'allow', by: 'user' },
        { type: 'tool.finished', itemId: 't1', ok: true, output: 'updated', truncated: false },
        { type: 'assistant', itemId: 'a1', text: 'Fixed.' },
        { type: 'turn.finished', outcome: 'completed', detail: null, durationMs: 1200, usage: null },
      ]),
    );
    expect(done[0]?.items.map((item) => item.kind)).toEqual(['user', 'tool', 'assistant', 'turn-end']);
    expect(done[0]?.items[1]).toMatchObject({
      state: 'ok',
      output: 'updated',
      approval: { state: 'allow', by: 'user' },
    });
    expect(pendingApproval(done)).toBeNull();
  });

  it('keeps the explicit target path from approval input when the tool event has only a diff', () => {
    const turns = buildTimeline(
      journal([
        { type: 'turn.started', model: null },
        {
          type: 'tool.started',
          itemId: 't1',
          name: 'Edit',
          kind: 'edit',
          title: 'CONTRIBUTING.md',
          input: { old_string: 'before', new_string: 'after' },
          parentItemId: null,
        },
        {
          type: 'approval.requested',
          requestId: 'r1',
          itemId: 't1',
          tool: 'Edit',
          kind: 'edit',
          title: 'CONTRIBUTING.md',
          input: { file_path: '/tmp/project/CONTRIBUTING.md' },
          canAllowForSession: false,
        },
      ]),
    );

    expect(turns[0]?.items[0]).toMatchObject({
      kind: 'tool',
      input: {
        file_path: '/tmp/project/CONTRIBUTING.md',
        old_string: 'before',
        new_string: 'after',
      },
      state: 'awaiting-approval',
    });
  });

  it('shows a denied call as denied even though the provider reports a tool error', () => {
    const turns = buildTimeline(
      journal([
        { type: 'turn.started', model: null },
        tool('t1'),
        {
          type: 'approval.requested',
          requestId: 'r1',
          itemId: 't1',
          tool: 'Edit',
          kind: 'edit',
          title: 'math.js',
          input: {},
          canAllowForSession: false,
        },
        { type: 'approval.resolved', requestId: 'r1', decision: 'deny', by: 'user' },
        { type: 'tool.finished', itemId: 't1', ok: false, output: 'The user denied this action.', truncated: false },
      ]),
    );
    expect(turns[0]?.items[0]).toMatchObject({ state: 'denied' });
  });

  it('never leaves a tool spinning after its turn ended', () => {
    const turns = buildTimeline(
      journal([
        { type: 'turn.started', model: null },
        tool('t1'),
        tool('t2', 't1'),
        { type: 'turn.finished', outcome: 'interrupted', detail: 'Stopped by you.', durationMs: null, usage: null },
      ]),
    );
    const parent = turns[0]?.items[0];
    expect(parent).toMatchObject({ state: 'cancelled' });
    expect(parent?.kind === 'tool' && parent.children[0]?.state).toBe('cancelled');
    expect(turns[0]?.open).toBe(false);
  });

  it('nests subagent calls under the call that started them', () => {
    const turns = buildTimeline(
      journal([{ type: 'turn.started', model: null }, tool('agent'), tool('child', 'agent')]),
    );
    expect(turns[0]?.items).toHaveLength(1);
    const parent = turns[0]?.items[0];
    expect(parent?.kind === 'tool' && parent.children.map((child) => child.itemId)).toEqual(['child']);
  });

  it('appends live text to the open turn and drops it once the item is committed', () => {
    const events = journal([
      { type: 'user', text: 'hi' },
      { type: 'turn.started', model: null },
    ]);
    const streaming = buildTimeline(events, { live1: { channel: 'assistant', text: 'Hel' } });
    expect(streaming[0]?.items.at(-1)).toMatchObject({ kind: 'assistant', key: 'live1', text: 'Hel', streaming: true });

    const committed = buildTimeline(
      [
        ...events,
        ...journal([{ type: 'assistant', itemId: 'live1', text: 'Hello' }]).map((event) => ({ ...event, seq: 3 })),
      ],
      { live1: { channel: 'assistant', text: 'Hel' } },
    );
    expect(committed[0]?.items.filter((item) => item.kind === 'assistant')).toEqual([
      { kind: 'assistant', key: 'live1', text: 'Hello', streaming: false },
    ]);
  });

  it('ignores live text when no turn is open', () => {
    const turns = buildTimeline(
      journal([
        { type: 'turn.started', model: null },
        { type: 'turn.finished', outcome: 'completed', detail: null, durationMs: 5, usage: null },
      ]),
      { stale: { channel: 'assistant', text: 'ghost' } },
    );
    expect(turns[0]?.items.map((item) => item.kind)).toEqual(['turn-end']);
  });

  it('keeps turns separate', () => {
    const turns = buildTimeline(
      journal([
        { type: 'user', text: 'one' },
        { type: 'turn.started', model: null },
        { type: 'turn.finished', outcome: 'completed', detail: null, durationMs: 5, usage: null },
        { type: 'user', text: 'two', turn: 2 },
        { type: 'turn.started', model: null, turn: 2 },
      ]),
    );
    expect(turns.map((turn) => [turn.turn, turn.open])).toEqual([
      [1, false],
      [2, true],
    ]);
  });
});

describe('formatting', () => {
  it('formats durations and token counts compactly', () => {
    expect(formatDuration(null)).toBe('');
    expect(formatDuration(450)).toBe('450 ms');
    expect(formatDuration(12_400)).toBe('12s');
    expect(formatDuration(125_000)).toBe('2m 05s');
    expect(formatTokens(856)).toBe('856');
    expect(formatTokens(1_250)).toBe('1.3k');
    expect(formatTokens(135_859)).toBe('136k');
    expect(formatTokens(2_400_000)).toBe('2.4M');
  });
});

describe('groupTurnTimelineItems', () => {
  it('collapses 2+ consecutive reasoning/tool items into a work-group and preserves single items', () => {
    const turns = buildTimeline(
      journal([
        { type: 'user', text: 'inspect and fix' },
        { type: 'turn.started', model: null },
        { type: 'reasoning', itemId: 'r1', text: 'Scanning files...' },
        tool('t1'),
        { type: 'tool.finished', itemId: 't1', ok: true, output: 'done', truncated: false },
        { type: 'assistant', itemId: 'a1', text: 'Fixed cleanly.' },
        { type: 'turn.finished', outcome: 'completed', detail: null, durationMs: 500, usage: null },
      ]),
    );
    const grouped = groupTurnTimelineItems(turns[0]!.items);
    expect(grouped.map((entry) => entry.kind)).toEqual(['user', 'work-group', 'assistant', 'turn-end']);
    const wg = grouped[1];
    expect(wg).toMatchObject({
      kind: 'work-group',
      stepCount: 2,
      reasoningCount: 1,
      toolCount: 1,
      okCount: 1,
      failedCount: 0,
      running: false,
    });
  });
});
