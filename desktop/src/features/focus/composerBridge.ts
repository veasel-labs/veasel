import type { FocusStore } from '../../data/focus';

export const FOCUS_INJECT_PROMPT_EVENT = 'veasel:focus-inject-prompt';

export interface PreviewElementBoundingBox {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

export interface PreviewElementMetadata {
  readonly selector: string;
  readonly tagName?: string;
  readonly textSnippet?: string;
  readonly boundingBox?: PreviewElementBoundingBox;
  readonly url?: string;
}

export interface FocusInjectPromptDetail {
  readonly text: string;
  readonly threadId?: string;
  readonly focusComposer?: boolean;
  readonly persistedToStore?: boolean;
  readonly element?: PreviewElementMetadata;
}

let pendingPromptInjection: FocusInjectPromptDetail | null = null;

function cleanSnippet(value: string | undefined, maxLen = 120): string {
  if (!value) return '';
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen - 1)}…`;
}

/** Formats clicked preview DOM element metadata into a structured prompt snippet. */
export function formatPreviewElementPrompt(meta: PreviewElementMetadata): string {
  const lines = [`[Preview Element: \`${meta.selector.trim()}\`]`];
  if (meta.url) {
    lines.push(`URL: ${meta.url}`);
  }
  if (meta.tagName) {
    lines.push(`Tag: <${meta.tagName.toLowerCase()}>`);
  }
  if (meta.boundingBox) {
    const { x, y, width, height } = meta.boundingBox;
    lines.push(`Bounds: ${Math.round(width)}×${Math.round(height)} @ (${Math.round(x)}, ${Math.round(y)})`);
  }
  const snippet = cleanSnippet(meta.textSnippet);
  if (snippet) {
    lines.push(`Text: "${snippet}"`);
  }
  return lines.join('\n');
}

export function appendPromptText(existingDraft: string, addition: string): string {
  const cleanAddition = addition.trim();
  if (!cleanAddition) return existingDraft;
  const trimmedExisting = existingDraft.trimEnd();
  if (!trimmedExisting) return cleanAddition;
  return `${trimmedExisting}\n\n${cleanAddition}`;
}

export function dispatchPromptToFocusComposer(options: {
  text: string;
  focusStore?: FocusStore | null;
  threadId?: string | null;
  focusComposer?: boolean;
  element?: PreviewElementMetadata;
}): void {
  const cleanText = options.text.trim();
  if (!cleanText) return;

  const targetThreadId = options.threadId ?? undefined;
  let storedInDraft = false;
  if (options.focusStore && targetThreadId) {
    const current = options.focusStore.getDraft(targetThreadId);
    options.focusStore.setDraft(targetThreadId, appendPromptText(current, cleanText));
    storedInDraft = true;
  }

  const detail: FocusInjectPromptDetail = {
    text: cleanText,
    threadId: targetThreadId,
    focusComposer: options.focusComposer ?? true,
    persistedToStore: storedInDraft,
    element: options.element,
  };

  if (!storedInDraft) {
    pendingPromptInjection = detail;
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<FocusInjectPromptDetail>(FOCUS_INJECT_PROMPT_EVENT, { detail }));
  }
}

export function consumePendingPromptInjection(threadId?: string | null): FocusInjectPromptDetail | null {
  if (!pendingPromptInjection) return null;
  if (pendingPromptInjection.threadId && threadId && pendingPromptInjection.threadId !== threadId) {
    return null;
  }
  const item = pendingPromptInjection;
  pendingPromptInjection = null;
  return item;
}

export function resetPendingPromptInjectionForTest(): void {
  pendingPromptInjection = null;
}
