import { FOCUS_SLASH_COMMANDS } from './slashCommands';

export type ComposerTriggerKind = '@' | '/' | '$';

export interface ComposerTriggerMatch {
  trigger: ComposerTriggerKind;
  query: string;
  startIndex: number;
  endIndex: number;
}

export type ComposerSuggestionCategory = 'file' | 'project' | 'agent' | 'thread' | 'command' | 'skill';

export interface ComposerSuggestionItem {
  id: string;
  trigger: ComposerTriggerKind;
  category: ComposerSuggestionCategory;
  label: string;
  insertText: string;
  detail?: string;
  appendSpace?: boolean;
}

export const SLASH_COMMAND_SUGGESTIONS: readonly ComposerSuggestionItem[] = FOCUS_SLASH_COMMANDS.map((cmd) => ({
  id: `cmd-${cmd.name.slice(1).replace(/[^a-z0-9-]+/gi, '-')}`,
  trigger: '/',
  category: 'command',
  label: cmd.name,
  insertText: cmd.name,
  detail: cmd.description,
  appendSpace: Boolean(cmd.appendSpace),
}));

export function detectComposerTrigger(text: string, cursorPos: number): ComposerTriggerMatch | null {
  const clamped = Math.max(0, Math.min(cursorPos, text.length));
  let start = clamped;
  while (start > 0 && !/\s/.test(text.charAt(start - 1))) {
    start -= 1;
  }
  if (start >= clamped) return null;
  const triggerChar = text.charAt(start);
  if (triggerChar !== '@' && triggerChar !== '/' && triggerChar !== '$') {
    return null;
  }
  if (triggerChar === '/') {
    const before = text.slice(0, start);
    const lineStart = before.lastIndexOf('\n') + 1;
    const prefixOnLine = before.slice(lineStart);
    if (prefixOnLine.trim().length > 0) {
      return null;
    }
  }
  const query = text.slice(start + 1, clamped);
  if (triggerChar === '$' && query.length > 0 && !/^[a-zA-Z_-][a-zA-Z0-9_:-]*$/.test(query)) {
    return null;
  }
  return {
    trigger: triggerChar,
    query,
    startIndex: start,
    endIndex: clamped,
  };
}

export function applyComposerCompletion(
  text: string,
  match: ComposerTriggerMatch,
  item: Pick<ComposerSuggestionItem, 'insertText' | 'appendSpace'>,
): { nextText: string; nextCursor: number } {
  const hasTrailingSpace = text.slice(match.endIndex).startsWith(' ');
  const suffix = item.appendSpace !== false && !hasTrailingSpace ? ' ' : '';
  const inserted = `${item.insertText}${suffix}`;
  const nextText = `${text.slice(0, match.startIndex)}${inserted}${text.slice(match.endIndex)}`;
  const nextCursor = match.startIndex + inserted.length + (item.appendSpace !== false && hasTrailingSpace ? 1 : 0);
  return { nextText, nextCursor };
}

export function filterComposerSuggestions(
  items: readonly ComposerSuggestionItem[],
  trigger: ComposerTriggerKind,
  query: string,
  limit = 12,
): ComposerSuggestionItem[] {
  const needle = query.trim().toLowerCase();
  const matching = items.filter((item) => item.trigger === trigger);
  if (!needle) return matching.slice(0, limit);

  const scored: Array<{ item: ComposerSuggestionItem; score: number }> = [];
  for (const item of matching) {
    const labelLower = item.label.toLowerCase();
    const cleanLabel = labelLower.replace(/^[@/$]/, '');
    const detailLower = (item.detail ?? '').toLowerCase();
    let score = 0;
    if (cleanLabel === needle || labelLower === `${trigger}${needle}`) {
      score = 100;
    } else if (cleanLabel.startsWith(needle) || labelLower.startsWith(`${trigger}${needle}`)) {
      score = 80;
    } else if (cleanLabel.includes(needle)) {
      score = 50;
    } else if (detailLower.includes(needle)) {
      score = 20;
    }
    if (score > 0) {
      scored.push({ item, score });
    }
  }
  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));
  return scored.slice(0, limit).map((entry) => entry.item);
}
