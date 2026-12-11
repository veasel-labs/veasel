import type { TimelineItem, TimelineTurn, ToolItem } from './timeline';

export interface ThreadFindMatch {
  readonly turn: number;
  readonly itemKey: string;
  readonly occurrences: number;
  readonly preview: string;
}

function collectToolText(tool: ToolItem): string[] {
  const parts = [tool.name, tool.title, tool.output];
  for (const child of tool.children) {
    parts.push(...collectToolText(child));
  }
  return parts;
}

export function extractTimelineItemText(item: TimelineItem): string {
  switch (item.kind) {
    case 'user':
    case 'assistant':
    case 'reasoning':
    case 'notice':
      return item.text;
    case 'tool':
      return collectToolText(item).filter(Boolean).join('\n');
    case 'user-input':
      return item.questions.map((q) => `${q.header} ${q.question}`).join('\n');
    case 'turn-end':
      return item.detail ?? '';
  }
}

export function extractTurnSearchText(turn: TimelineTurn): string {
  return turn.items.map(extractTimelineItemText).filter(Boolean).join('\n');
}

function countOccurrences(haystackLower: string, needleLower: string): number {
  if (!needleLower) return 0;
  let count = 0;
  let offset = 0;
  while (offset <= haystackLower.length - needleLower.length) {
    const index = haystackLower.indexOf(needleLower, offset);
    if (index === -1) break;
    count += 1;
    offset = index + needleLower.length;
  }
  return count;
}

export function findThreadMatches(turns: readonly TimelineTurn[], query: string): ThreadFindMatch[] {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return [];
  const matches: ThreadFindMatch[] = [];
  for (const turn of turns) {
    for (const item of turn.items) {
      const text = extractTimelineItemText(item);
      if (!text) continue;
      const occurrences = countOccurrences(text.toLowerCase(), normalized);
      if (occurrences > 0) {
        const preview = text.trim().replace(/\s+/g, ' ').slice(0, 120);
        matches.push({
          turn: turn.turn,
          itemKey: item.key,
          occurrences,
          preview,
        });
      }
    }
  }
  return matches;
}

function clampThreadFindIndex(index: number, total: number): number {
  if (total <= 0 || !Number.isFinite(index) || index < 0) return 0;
  return Math.min(Math.trunc(index), total - 1);
}

export function stepThreadFindIndex(index: number, total: number, delta: number): number {
  if (total <= 0) return 0;
  const clamped = clampThreadFindIndex(index, total);
  return (((clamped + delta) % total) + total) % total;
}

export function formatThreadFindCount(index: number, total: number): string {
  return total <= 0 ? '0/0' : `${clampThreadFindIndex(index, total) + 1}/${total}`;
}
