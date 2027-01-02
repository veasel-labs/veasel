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

export type FocusParityActionName =
  | 'export'
  | 'compact'
  | 'status'
  | 'usage'
  | 'map'
  | 'runs'
  | 'checkpoints'
  | 'review'
  | 'skills'
  | 'mcp'
  | 'help'
  | 'rename'
  | 'delegate';

export interface FocusParityActionDetail {
  action: FocusParityActionName;
  arg?: string;
}

export const FOCUS_PARITY_ACTION_EVENT = 'veasel:focus-parity-action';
export const OPEN_THEME_STUDIO_EVENT = 'veasel:open-theme-studio';
export const TRAY_NAVIGATE_EVENT = 'veasel:tray-navigate';
export const GLOBAL_RELOAD_EVENT = 'veasel:global-reload';
export const OPEN_LIVE_ACTIVITY_EVENT = 'veasel:open-live-activity';
export const TOGGLE_LIVE_ACTIVITY_EVENT = 'veasel:toggle-live-activity';
export const HUB_CHANGED_EVENT = 'veasel:hub-changed';

export interface HubChangedDetail {
  hubId: string;
}

export function notifyHubChanged(hubId: string): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent<HubChangedDetail>(HUB_CHANGED_EVENT, { detail: { hubId } }));
  }
}

export function requestGlobalReload(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(GLOBAL_RELOAD_EVENT));
  }
}

export function openLiveActivityObservatory(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(OPEN_LIVE_ACTIVITY_EVENT));
  }
}

export function toggleLiveActivityObservatory(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(TOGGLE_LIVE_ACTIVITY_EVENT));
  }
}

export interface TrayNavigateDetail {
  route: string;
}

export function requestTrayNavigate(route: string): void {
  if (typeof window !== 'undefined' && route.startsWith('/')) {
    window.dispatchEvent(new CustomEvent<TrayNavigateDetail>(TRAY_NAVIGATE_EVENT, { detail: { route } }));
  }
}

export function openThemeStudio(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event(OPEN_THEME_STUDIO_EVENT));
  }
}

let pendingOpenCodeQuickOpen = false;
let pendingFocusParityAction: FocusParityActionDetail | null = null;

export function requestFocusParityAction(detail: FocusParityActionDetail): void {
  pendingFocusParityAction = detail;
  window.dispatchEvent(new CustomEvent<FocusParityActionDetail>(FOCUS_PARITY_ACTION_EVENT, { detail }));
}

export function consumePendingFocusParityAction(): FocusParityActionDetail | null {
  const pending = pendingFocusParityAction;
  pendingFocusParityAction = null;
  return pending;
}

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
