/** Narrow typed desktop shell bridge (backed by Vulpi IPC in desktop/src-vulpi/). */

export type BackendStatus = 'starting' | 'ready' | 'version-mismatch' | 'crashed' | 'stopped' | 'failed';

/** Precedence: override (env) > user (saved Desktop choice) > default (~/.ai-workspace) > isolated setup fallback. */
export type HarnessSource = 'override' | 'user' | 'default' | 'fallback';

export interface HarnessResolution {
  path: string;
  source: HarnessSource;
  defaultPath: string;
  overrideVar: string | null;
  notice: string | null;
}

export type BackendBinarySource = 'env' | 'bundled' | 'staged' | 'path';

export interface BackendBinaryInfo {
  path: string;
  source: BackendBinarySource;
  version: string | null;
}

export interface RejectedBackendBinary extends BackendBinaryInfo {
  reason: string;
}

/** Cause behind a non-ready status (see desktop/src-vulpi/backend_supervisor.v for each meaning). */
export type BackendProblem =
  | 'no-backend'
  | 'binary-rejected'
  | 'spawn-error'
  | 'exited-during-start'
  | 'health-timeout'
  | 'major-mismatch'
  | 'desktop-gate-missing'
  | 'exited'
  | 'port';

export interface BackendState {
  status: BackendStatus;
  url: string | null;
  version: string | null;
  detail: string | null;
  restarts: number;
  harness: HarnessResolution | null;
  binary: BackendBinaryInfo | null;
  rejected: RejectedBackendBinary[];
  problem: BackendProblem | null;
  /** True when the shared server was started by the TUI or another Veasel client. */
  attached?: boolean;
  /** Active hub identifier ('local' or saved remote hub id). */
  hubId?: string | null;
  /** Human-readable name for the active hub. */
  hubName?: string | null;
  /** True when connected to a remote Veasel hub rather than local loopback. */
  isRemote?: boolean;
}

export type HubTokenSource = 'local' | 'saved' | 'cli' | 'flag' | 'none';

export interface HubProfile {
  id: string;
  name: string;
  url: string;
  isRemote: boolean;
  hasToken: boolean;
  hasSavedToken?: boolean;
  hasCliAuthToken?: boolean;
  tokenSource: HubTokenSource;
  createdAt: string;
}

export interface HubListResponse {
  activeHubId: string;
  activeHub: HubProfile;
  hubs: HubProfile[];
}

export interface HubUpsertInput {
  id?: string;
  name: string;
  url: string;
  token?: string;
  clearToken?: boolean;
}

export type HubUpsertResult = { ok: true; updated: boolean; hub: HubProfile } | { ok: false; error: string };

export type HubRemoveResult =
  | { ok: true; activeHubId: string }
  | { ok: false; error: string; activeHubId?: string };

export type HubSelectResult =
  | { ok: true; activeHubId: string; activeHub: HubProfile; backend: BackendState | null }
  | { ok: false; error: string; activeHubId?: string };

export interface HarnessRecentEntry {
  path: string;
  exists: boolean;
  current: boolean;
}

export interface HarnessStatus {
  resolution: HarnessResolution;
  recent: HarnessRecentEntry[];
  switching: boolean;
  lockedBy: string | null;
}

export type HarnessSwitchError =
  | 'invalid-path'
  | 'not-found'
  | 'not-a-directory'
  | 'not-accessible'
  | 'cancelled'
  | 'env-override'
  | 'busy'
  | 'persist-failed'
  | 'unavailable';

export type HarnessSwitchResult =
  | { ok: true; restarted: boolean; harness: HarnessResolution; backend: BackendState }
  | { ok: false; error: HarnessSwitchError; message: string };

export interface PtyCreateOptions {
  agent: string;
  personId?: string;
  /** Durable V-owned AgentSession associated with this PTY, when launched from People. */
  agentSessionId?: string;
  /** Workspace that owns agentSessionId, even if the user later switches workspace. */
  sessionWorkspace?: string;
  projectId?: string;
  provider?: string;
  model?: string;
  cmd: string;
  args?: string[];
  /** Defaults to the resolved harness; relative paths resolve against it; must exist. */
  cwd?: string;
  /** Person runtime budget in seconds. The PTY supervisor terminates the process when reached. */
  maxSeconds?: number;
  cols?: number;
  rows?: number;
  engine?: 'auto' | 'witty' | 'legacy';
}

export interface PtySessionInfo {
  id: string;
  agent: string;
  personId?: string;
  agentSessionId?: string;
  sessionWorkspace?: string;
  projectId?: string;
  provider?: string;
  model?: string;
  cmd: string;
  args: string[];
  cwd: string;
  maxSeconds?: number;
  exitReason?: 'time-budget' | 'user-stop' | 'app-shutdown';
  cols: number;
  rows: number;
  exitCode: number | null;
  createdAt: string;
}

export interface PtyDataEvent {
  id: string;
  chunk: string;
  seq?: number;
}

export interface PtyVtCell {
  x: number;
  text: string;
  fg: string;
  bg: string;
  bold: boolean;
  italic: boolean;
  underline: boolean;
  faint: boolean;
  inverse: boolean;
  strikethrough: boolean;
  selected: boolean;
}

export interface PtyVtRow {
  y: number;
  text: string;
  cells: PtyVtCell[];
}

export interface PtyVtCursor {
  x: number;
  y: number;
  visible: boolean;
  blinking: boolean;
  style: 'block' | 'bar' | 'underline' | 'block_hollow';
}

export interface PtyVtOscEvent {
  kind: string;
  value: string;
  title: string;
  body: string;
}

export interface PtyEngineStatus {
  configuredMode: 'auto' | 'witty' | 'native' | 'legacy' | string;
  activeEngine: 'witty-vt' | 'witty-vt-native' | string;
  legacyBackend: 'witty-vt-native' | string;
  wittyAvailable: boolean;
  wittyLibPath: string;
  sgrTagLayout: string;
  wittyVersion: string;
  wittyAbiVersion: string;
  wittyTerminalAbi: boolean;
  fallbackReason: string;
}

export interface PtyVtSnapshot {
  backend: 'witty-vt' | 'witty-vt-native' | 'libghostty-vt' | 'fallback' | string;
  seq: number;
  cols: number;
  rows: number;
  screen: 'primary' | 'alternate' | string;
  scrollbackRows: number;
  totalRows: number;
  title: string;
  pwd: string;
  fgDefault: string;
  bgDefault: string;
  cursor: PtyVtCursor;
  plainText: string;
  vtSequence: string;
  rowsData: PtyVtRow[];
  oscEvents: PtyVtOscEvent[];
  diffOnly?: boolean;
  dirtyRows?: number[];
}

export type PtyKeyAction = 'press' | 'repeat' | 'release';

export interface PtyEncodeKeyInput {
  key: string;
  action?: PtyKeyAction;
  mods?: string[];
  utf8?: string;
  composing?: boolean;
  unshiftedCodepoint?: number;
  write?: boolean;
}

export interface PtyEncodeKeyResult {
  ok: boolean;
  data: string;
  bytes: number[];
}

export interface PtyExitEvent {
  id: string;
  exitCode: number;
  exitReason?: 'time-budget' | 'user-stop' | 'app-shutdown';
}

export type Unsubscribe = () => void;

export interface AtkBridge {
  /** Legacy Focus runtime slot; Veasel Desktop injects a FocusStore instead. */
  focus?: import('./focus').FocusBridge;
  backendStatus: () => Promise<BackendState | null>;
  backendRestart: () => Promise<boolean>;
  hubList?: () => Promise<HubListResponse>;
  hubUpsert?: (input: HubUpsertInput) => Promise<HubUpsertResult>;
  hubRemove?: (id: string) => Promise<HubRemoveResult>;
  hubSelect?: (id: string) => Promise<HubSelectResult>;
  mcpSecretStatus: () => Promise<McpSecretStatus>;
  mcpSecretSet: (name: string, value: string) => Promise<McpSecretMutationResult>;
  mcpSecretRemove: (name: string) => Promise<McpSecretMutationResult>;
  onBackendState: (listener: (state: BackendState) => void) => Unsubscribe;
  harnessStatus: () => Promise<HarnessStatus | null>;
  harnessRecent: () => Promise<HarnessRecentEntry[]>;
  /**
   * Validate, persist, and restart the backend in `path`. Never mkdirs unless
   * `create: true`, which is allowed only for the default ~/.ai-workspace path
   * after the renderer confirmed.
   */
  harnessSet: (path: string, options?: { create?: boolean }) => Promise<HarnessSwitchResult>;
  /** Native folder picker, then the same flow as harnessSet. */
  harnessChoose: () => Promise<HarnessSwitchResult>;
  /** Forget the Desktop choice; back to ~/.ai-workspace (or fallback). */
  harnessReset: () => Promise<HarnessSwitchResult>;
  /** Native project folder picker; selection is reviewed before the renderer links it. */
  projectChooseDirectory: (defaultPath: string) => Promise<string | null>;
  /** Open an existing local file in the OS default editor. */
  openPath?: (targetPath: string) => Promise<boolean>;
  ptyList: () => Promise<PtySessionInfo[]>;
  ptyTail: (id: string) => Promise<string>;
  ptyEngineStatus?: () => Promise<PtyEngineStatus>;
  ptySnapshot?: (id: string, options?: { includeCells?: boolean; sinceSeq?: number }) => Promise<PtyVtSnapshot | null>;
  ptyEncodeKey?: (id: string, input: PtyEncodeKeyInput) => Promise<PtyEncodeKeyResult>;
  ptyCreate: (options: PtyCreateOptions) => Promise<PtySessionInfo | null>;
  ptyWrite: (id: string, data: string) => Promise<boolean>;
  ptyResize: (id: string, cols: number, rows: number) => Promise<boolean>;
  ptySignal: (id: string, signal: 'int' | 'term' | 'kill') => Promise<boolean>;
  ptyClose: (id: string) => Promise<boolean>;
  onPtyData: (listener: (event: PtyDataEvent) => void) => Unsubscribe;
  onPtyExit: (listener: (event: PtyExitEvent) => void) => Unsubscribe;
}

/** Preferred alias for the Vulpi desktop IPC bridge (`window.atk`). */
export type VeaselDesktopBridge = AtkBridge;

export interface McpSecretStatus {
  available: boolean;
  storage: string;
  names: string[];
  error: string | null;
}

export type McpSecretMutationResult = { ok: true } | { ok: false; message: string };

export interface TrayStatus {
  enabled: boolean;
  active: boolean;
  closeToTray: boolean;
}

declare global {
  interface Window {
    atk?: AtkBridge;
    /** Veasel Desktop shell bridge (backed by Vulpi IPC). */
    veaselDesktop?: {
      getBackendUrl: () => Promise<string | null>;
      openExternal?: (url: string) => Promise<boolean>;
      deepLinkCurrent?: () => Promise<string | null>;
      clipboardRead?: () => Promise<{ hasText: boolean; text: string }>;
      clipboardWrite?: (text: string) => Promise<boolean>;
      notify?: (title: string, body: string) => Promise<boolean>;
      trayStatus?: () => Promise<TrayStatus>;
      traySetCloseToTray?: (enabled: boolean) => Promise<{ ok: boolean; closeToTray: boolean }>;
      quitApp?: () => Promise<boolean>;
    };
  }
}

export {};
