/** Ask the terminal drawer to open, from anywhere in the app. */
export const OPEN_TERMINAL_DOCK_EVENT = 'atk:open-terminal-dock';

/** Toggle the Focus left thread rail (Ctrl+B / Cmd+B). */
export const TOGGLE_FOCUS_RAIL_EVENT = 'atk:toggle-focus-rail';

/** Jump to active Focus thread at 0-based index (Alt+1..9). */
export const SELECT_FOCUS_THREAD_INDEX_EVENT = 'atk:select-focus-thread-index';

/** Open the Code Workbench Quick-Open modal (Ctrl+P). */
export const OPEN_CODE_QUICK_OPEN_EVENT = 'atk:open-code-quick-open';

/** Navigate to Code Workbench and open a specific file (optionally at line/col). */
export const OPEN_CODE_FILE_EVENT = 'atk:open-code-file';

export interface OpenCodeFileDetail {
  path: string;
  line?: number;
  col?: number;
}

let pendingOpenCodeQuickOpen = false;

export function toggleFocusRail(): void {
  window.dispatchEvent(new Event(TOGGLE_FOCUS_RAIL_EVENT));
}

export function selectFocusThreadIndex(index: number, threadId?: string): void {
  window.dispatchEvent(
    new CustomEvent<{ index: number; threadId?: string }>(SELECT_FOCUS_THREAD_INDEX_EVENT, {
      detail: { index, threadId },
    }),
  );
}

export function requestOpenCodeQuickOpen(): void {
  pendingOpenCodeQuickOpen = true;
  window.dispatchEvent(new Event(OPEN_CODE_QUICK_OPEN_EVENT));
}

export function consumePendingOpenCodeQuickOpen(): boolean {
  const pending = pendingOpenCodeQuickOpen;
  pendingOpenCodeQuickOpen = false;
  return pending;
}

export function openCodeQuickOpen(): void {
  requestOpenCodeQuickOpen();
}

export function requestOpenCodeFile(detail: OpenCodeFileDetail): void {
  window.dispatchEvent(new CustomEvent<OpenCodeFileDetail>(OPEN_CODE_FILE_EVENT, { detail }));
}
