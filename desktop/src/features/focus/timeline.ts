import type {
  FocusApprovalDecision,
  FocusEvent,
  FocusToolKind,
  FocusUsage,
  FocusUserInputQuestion,
} from '../../types/focus';
import type { WorkGroupData } from './WorkGroupRow';

/**
 * Pure projection from the journal (plus live-only deltas) to what Focus
 * draws. Nothing here invents state: a tool is "running" only between its
 * start event and the end of its turn, and a turn is open only until its
 * `turn.finished` event.
 */

export interface LiveText {
  channel: 'assistant' | 'reasoning';
  text: string;
}

export type ToolState = 'running' | 'awaiting-approval' | 'ok' | 'failed' | 'denied' | 'cancelled';

export interface ToolItem {
  kind: 'tool';
  key: string;
  itemId: string;
  name: string;
  toolKind: FocusToolKind;
  title: string;
  input: unknown;
  state: ToolState;
  output: string;
  truncated: boolean;
  startedAt?: string;
  durationMs?: number | null;
  approval: {
    requestId: string;
    state: 'pending' | FocusApprovalDecision;
    by: 'user' | 'interrupt' | 'shutdown' | null;
    canAllowForSession: boolean;
  } | null;
  /** Calls made by a provider-native subagent started by this tool. */
  children: ToolItem[];
}

export type TimelineItem =
  | { kind: 'user'; key: string; text: string; at: string }
  | { kind: 'assistant'; key: string; text: string; streaming: boolean }
  | { kind: 'reasoning'; key: string; text: string; streaming: boolean }
  | ToolItem
  | { kind: 'notice'; key: string; level: 'info' | 'warning' | 'error'; text: string }
  | {
      kind: 'user-input';
      key: string;
      requestId: string;
      questions: FocusUserInputQuestion[];
      pending: boolean;
      resolvedBy: 'user' | 'provider' | 'interrupt' | 'shutdown' | null;
    }
  | {
      kind: 'turn-end';
      key: string;
      outcome: 'completed' | 'interrupted' | 'failed';
      outcomeDetail?: 'completed_with_denials' | 'partial' | 'uncertain';
      detail: string | null;
      durationMs: number | null;
      usage: FocusUsage | null;
    };

export interface TimelineTurn {
  turn: number;
  open: boolean;
  items: TimelineItem[];
}

const APPROVAL_TARGET_PATH_FIELDS = ['file_path', 'notebook_path', 'path'] as const;

function structuredObject(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function mergeApprovalTargetPaths(input: unknown, approvalInput: unknown): unknown {
  const approval = structuredObject(approvalInput);
  if (!approval) return input;
  const paths = Object.fromEntries(
    APPROVAL_TARGET_PATH_FIELDS.flatMap((key) =>
      typeof approval[key] === 'string' && approval[key].length > 0 ? [[key, approval[key]]] : [],
    ),
  );
  if (Object.keys(paths).length === 0) return input;
  return { ...(structuredObject(input) ?? {}), ...paths };
}

export function buildTimeline(
  events: readonly FocusEvent[],
  live: Readonly<Record<string, LiveText>> = {},
): TimelineTurn[] {
  const turns: TimelineTurn[] = [];
  const tools = new Map<string, ToolItem>();
  const approvals = new Map<string, ToolItem>();
  const committed = new Set<string>();

  const turnFor = (number: number): TimelineTurn => {
    const last = turns.at(-1);
    if (last && last.turn === number) return last;
    const created: TimelineTurn = { turn: number, open: false, items: [] };
    turns.push(created);
    return created;
  };

  for (const event of events) {
    const turn = turnFor(event.turn);
    const key = `e${event.seq}`;
    switch (event.type) {
      case 'user':
        turn.items.push({ kind: 'user', key, text: event.text, at: event.at });
        break;
      case 'turn.started':
        turn.open = true;
        break;
      case 'assistant':
      case 'reasoning':
        committed.add(event.itemId);
        turn.items.push({ kind: event.type, key: event.itemId, text: event.text, streaming: false });
        break;
      case 'tool.started': {
        turn.open = true;
        const item: ToolItem = {
          kind: 'tool',
          key: event.itemId,
          itemId: event.itemId,
          name: event.name,
          toolKind: event.kind,
          title: event.title,
          input: event.input,
          state: 'running',
          output: '',
          truncated: false,
          startedAt: event.at,
          durationMs: null,
          approval: null,
          children: [],
        };
        tools.set(event.itemId, item);
        const parent = event.parentItemId ? tools.get(event.parentItemId) : undefined;
        if (parent) parent.children.push(item);
        else turn.items.push(item);
        break;
      }
      case 'tool.finished': {
        const item = tools.get(event.itemId);
        if (!item) break;
        item.output = event.output;
        item.truncated = event.truncated;
        item.state = item.approval?.state === 'deny' ? 'denied' : event.ok ? 'ok' : 'failed';
        if (item.startedAt && event.at) {
          const startMs = Date.parse(item.startedAt);
          const endMs = Date.parse(event.at);
          if (Number.isFinite(startMs) && Number.isFinite(endMs) && endMs >= startMs) {
            item.durationMs = endMs - startMs;
          }
        }
        break;
      }
      case 'approval.requested': {
        let item = event.itemId ? tools.get(event.itemId) : undefined;
        if (!item) {
          // The provider asked before announcing the call: draw the request on its own.
          item = {
            kind: 'tool',
            key: `approval-${event.requestId}`,
            itemId: event.itemId ?? `approval-${event.requestId}`,
            name: event.tool,
            toolKind: event.kind,
            title: event.title,
            input: event.input,
            state: 'running',
            output: '',
            truncated: false,
            approval: null,
            children: [],
          };
          tools.set(item.itemId, item);
          turn.items.push(item);
        } else {
          // The durable approval input is the exact operation awaiting the
          // user's decision. Preserve only its explicit target path fields;
          // tool.started may carry the diff while omitting the target path.
          item.input = mergeApprovalTargetPaths(item.input, event.input);
        }
        item.approval = {
          requestId: event.requestId,
          state: 'pending',
          by: null,
          canAllowForSession: event.canAllowForSession,
        };
        item.state = 'awaiting-approval';
        approvals.set(event.requestId, item);
        break;
      }
      case 'approval.resolved': {
        const item = approvals.get(event.requestId);
        if (!item?.approval) break;
        item.approval = { ...item.approval, state: event.decision, by: event.by };
        item.state = event.decision === 'deny' ? 'denied' : 'running';
        break;
      }
      case 'userInput.requested':
        turn.items.push({
          kind: 'user-input',
          key,
          requestId: event.requestId,
          questions: event.questions,
          pending: true,
          resolvedBy: null,
        });
        break;
      case 'userInput.resolved': {
        const request = turn.items.find(
          (item): item is Extract<TimelineItem, { kind: 'user-input' }> =>
            item.kind === 'user-input' && item.requestId === event.requestId,
        );
        if (request) {
          request.pending = false;
          request.resolvedBy = event.by;
        }
        break;
      }
      case 'notice':
        turn.items.push({ kind: 'notice', key, level: event.level, text: event.text });
        break;
      case 'turn.finished': {
        turn.open = false;
        const settle = (item: TimelineItem): void => {
          if (item.kind !== 'tool') return;
          if (item.state === 'running' || item.state === 'awaiting-approval') item.state = 'cancelled';
          item.children.forEach(settle);
        };
        turn.items.forEach(settle);
        turn.items.push({
          kind: 'turn-end',
          key,
          outcome: event.outcome,
          outcomeDetail: event.outcomeDetail,
          detail: event.detail,
          durationMs: event.durationMs,
          usage: event.usage,
        });
        break;
      }
    }
  }

  // Live text streams before the turn's user message is persisted, so there may be no open turn to hold it yet:
  // it then starts the next turn rather than being dropped.
  const streaming = Object.entries(live).filter(([itemId, text]) => !committed.has(itemId) && text.text);
  if (streaming.length > 0) {
    let last = turns.at(-1);
    const hasFinishedOrAnswered =
      last?.items.some((item) => item.kind === 'turn-end' || item.kind === 'assistant') ?? true;
    if (!last || (!last.open && hasFinishedOrAnswered)) {
      last = { turn: (last?.turn ?? 0) + 1, open: true, items: [] };
      turns.push(last);
    } else {
      last.open = true;
    }
    for (const [itemId, text] of streaming) {
      last.items.push({ kind: text.channel, key: itemId, text: text.text, streaming: true });
    }
  }
  return turns;
}

/** The approval the user must answer now, if any (oldest first). */
export function pendingApproval(turns: readonly TimelineTurn[]): ToolItem | null {
  const last = turns.at(-1);
  if (!last?.open) return null;
  const find = (items: readonly TimelineItem[]): ToolItem | null => {
    for (const item of items) {
      if (item.kind !== 'tool') continue;
      if (item.approval?.state === 'pending') return item;
      const nested = find(item.children);
      if (nested) return nested;
    }
    return null;
  };
  return find(last.items);
}

export function pendingUserInput(turns: readonly TimelineTurn[]): Extract<TimelineItem, { kind: 'user-input' }> | null {
  const last = turns.at(-1);
  if (!last?.open) return null;
  return (
    [...last.items]
      .reverse()
      .find(
        (item): item is Extract<TimelineItem, { kind: 'user-input' }> => item.kind === 'user-input' && item.pending,
      ) ?? null
  );
}

export interface TeamworkActivityGroupData {
  kind: 'teamwork-activity';
  key: string;
  items: Array<Extract<TimelineItem, { kind: 'notice' }>>;
  latestText: string;
  hasError: boolean;
}

export type GroupedTimelineEntry = TimelineItem | WorkGroupData | TeamworkActivityGroupData;

function isTeamworkActivityNotice(item: TimelineItem): item is Extract<TimelineItem, { kind: 'notice' }> {
  if (item.kind !== 'notice') return false;
  return item.text.startsWith('Teamwork ') || item.text.startsWith('Subagent ');
}

/**
 * Collapse 2+ consecutive reasoning/tool steps into a compact expandable
 * Work Group bar, and collapse 2+ consecutive Teamwork/Subagent status notices
 * into a single expandable activity strip so assistant prose stays front-and-center.
 */
export function groupTurnTimelineItems(items: readonly TimelineItem[]): GroupedTimelineEntry[] {
  const result: GroupedTimelineEntry[] = [];
  let buffer: Array<Extract<TimelineItem, { kind: 'reasoning' | 'tool' }>> = [];
  let activityBuffer: Array<Extract<TimelineItem, { kind: 'notice' }>> = [];

  const flushActivity = () => {
    if (activityBuffer.length === 0) return;
    if (activityBuffer.length === 1) {
      result.push(activityBuffer[0]!);
      activityBuffer = [];
      return;
    }
    const latest = activityBuffer[activityBuffer.length - 1]!;
    result.push({
      kind: 'teamwork-activity',
      key: `twa:${activityBuffer[0]!.key}:${activityBuffer.length}`,
      items: activityBuffer,
      latestText: latest.text,
      hasError: activityBuffer.some((n) => n.level === 'error'),
    });
    activityBuffer = [];
  };

  const flush = () => {
    if (buffer.length === 0) return;
    if (buffer.length === 1) {
      result.push(buffer[0]!);
      buffer = [];
      return;
    }
    let reasoningCount = 0;
    let toolCount = 0;
    let okCount = 0;
    let failedCount = 0;
    let totalDurationMs = 0;
    let running = false;
    let hasPendingApproval = false;

    for (const step of buffer) {
      if (step.kind === 'reasoning') {
        reasoningCount += 1;
        if (step.streaming) running = true;
      } else {
        toolCount += 1;
        if (step.durationMs && step.durationMs > 0) totalDurationMs += step.durationMs;
        if (step.state === 'ok') okCount += 1;
        else if (step.state === 'failed' || step.state === 'denied') failedCount += 1;
        else if (step.state === 'running') running = true;
        else if (step.state === 'awaiting-approval') {
          running = true;
          hasPendingApproval = true;
        }
      }
    }

    result.push({
      kind: 'work-group',
      key: `wg:${buffer[0]!.key}:${buffer.length}`,
      items: buffer,
      stepCount: buffer.length,
      reasoningCount,
      toolCount,
      okCount,
      failedCount,
      totalDurationMs,
      running,
      hasPendingApproval,
    });
    buffer = [];
  };

  for (const item of items) {
    if (item.kind === 'reasoning' || item.kind === 'tool') {
      flushActivity();
      buffer.push(item);
    } else if (isTeamworkActivityNotice(item)) {
      flush();
      activityBuffer.push(item);
    } else {
      flush();
      flushActivity();
      result.push(item);
    }
  }
  flush();
  flushActivity();
  return result;
}

export function formatDuration(ms: number | null): string {
  if (ms === null) return '';
  if (ms < 1_000) return `${ms} ms`;
  const seconds = Math.round(ms / 1_000);
  if (seconds < 60) return `${seconds}s`;
  return `${Math.floor(seconds / 60)}m ${String(seconds % 60).padStart(2, '0')}s`;
}

export function formatTokens(count: number): string {
  if (count < 1_000) return String(count);
  if (count < 1_000_000) return `${(count / 1_000).toFixed(count < 10_000 ? 1 : 0)}k`;
  return `${(count / 1_000_000).toFixed(1)}M`;
}
