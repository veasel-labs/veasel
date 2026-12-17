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

export const SLASH_COMMAND_SUGGESTIONS: readonly ComposerSuggestionItem[] = [
  {
    id: 'cmd-teamwork',
    trigger: '/',
    category: 'command',
    label: '/teamwork',
    insertText: '/teamwork',
    detail: 'Launch multi-agent Teamwork interview & team',
    appendSpace: true,
  },
  {
    id: 'cmd-teamwork-skip',
    trigger: '/',
    category: 'command',
    label: '/teamwork --skip-interview',
    insertText: '/teamwork --skip-interview',
    detail: 'Launch Teamwork immediately without scoping interview',
    appendSpace: true,
  },
  {
    id: 'cmd-steer',
    trigger: '/',
    category: 'command',
    label: '/steer',
    insertText: '/steer',
    detail: 'Enqueue a live mid-run steering directive',
    appendSpace: true,
  },
  {
    id: 'cmd-fork',
    trigger: '/',
    category: 'command',
    label: '/fork',
    insertText: '/fork',
    detail: 'Fork a new branch session from the latest turn',
    appendSpace: false,
  },
  {
    id: 'cmd-rewind',
    trigger: '/',
    category: 'command',
    label: '/rewind',
    insertText: '/rewind',
    detail: 'Rewind conversation and optional shadow checkpoint',
    appendSpace: false,
  },
  {
    id: 'cmd-side',
    trigger: '/',
    category: 'command',
    label: '/side',
    insertText: '/side',
    detail: 'Open the Subagents & side tasks panel',
    appendSpace: false,
  },
  {
    id: 'cmd-compact',
    trigger: '/',
    category: 'command',
    label: '/compact',
    insertText: '/compact',
    detail: 'Ask the agent to summarize and compact context',
    appendSpace: true,
  },
  {
    id: 'cmd-clear',
    trigger: '/',
    category: 'command',
    label: '/clear',
    insertText: '/clear',
    detail: 'Clear the current composer draft',
    appendSpace: false,
  },
];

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
