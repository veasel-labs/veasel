import { requestTrayNavigate } from '../shell/events';
import { invoke, isBridgeAvailable, listen } from './vulpi-sdk';
import type {
  AtkBridge,
  BackendState,
  HarnessRecentEntry,
  HarnessStatus,
  HarnessSwitchResult,
  HubListResponse,
  HubRemoveResult,
  HubSelectResult,
  HubUpsertInput,
  HubUpsertResult,
  McpSecretMutationResult,
  McpSecretStatus,
  PtyCreateOptions,
  PtyDataEvent,
  PtyEncodeKeyInput,
  PtyEncodeKeyResult,
  PtyEngineStatus,
  PtyExitEvent,
  PtySessionInfo,
  PtyVtSnapshot,
  TrayStatus,
} from '../types/desktop-bridge';

export function parseJsonPayload<T>(payload: unknown): T {
  if (typeof payload === 'string') {
    return JSON.parse(payload) as T;
  }
  return payload as T;
}

async function invokeJson<T>(command: string, args?: unknown): Promise<T> {
  const raw = await invoke<unknown>(command, args);
  return parseJsonPayload<T>(raw);
}

export function createVulpiAtkBridge(): AtkBridge {
  return {
    backendStatus: () => invokeJson<BackendState | null>('desktop.backend.status'),
    backendRestart: async () => (await invokeJson<{ ok: boolean }>('desktop.backend.restart')).ok,
    hubList: () => invokeJson<HubListResponse>('desktop.hub.list'),
    hubUpsert: (input: HubUpsertInput) => invokeJson<HubUpsertResult>('desktop.hub.upsert', input),
    hubRemove: (id: string) => invokeJson<HubRemoveResult>('desktop.hub.remove', { id }),
    hubSelect: (id: string) => invokeJson<HubSelectResult>('desktop.hub.select', { id }),
    mcpSecretStatus: () => invokeJson<McpSecretStatus>('desktop.secrets.status'),
    mcpSecretSet: (name, value) => invokeJson<McpSecretMutationResult>('desktop.secrets.set', { name, value }),
    mcpSecretRemove: (name) => invokeJson<McpSecretMutationResult>('desktop.secrets.remove', { name }),
    onBackendState: (listener) =>
      listen<string | BackendState>('atk:backend-state', (payload) => {
        try {
          listener(parseJsonPayload<BackendState>(payload));
        } catch {
          // Ignore malformed event payloads across the native boundary.
        }
      }),
    harnessStatus: () => invokeJson<HarnessStatus | null>('desktop.harness.status'),
    harnessRecent: () => invokeJson<HarnessRecentEntry[]>('desktop.harness.recent'),
    harnessSet: (path, options) =>
      invokeJson<HarnessSwitchResult>('desktop.harness.set', options?.create ? { path, create: true } : { path }),
    harnessChoose: () => invokeJson<HarnessSwitchResult>('desktop.harness.choose'),
    harnessReset: () => invokeJson<HarnessSwitchResult>('desktop.harness.reset'),
    projectChooseDirectory: async (defaultPath) =>
      (await invokeJson<{ path: string | null }>('desktop.dialog.choose_directory', { defaultPath })).path,
    openPath: async (targetPath) => (await invokeJson<{ ok: boolean }>('desktop.open_path', { path: targetPath })).ok,
    ptyList: () => invokeJson<PtySessionInfo[]>('desktop.pty.list'),
    ptyTail: async (id) => (await invokeJson<{ tail: string }>('desktop.pty.tail', { id })).tail,
    ptyEngineStatus: () => invokeJson<PtyEngineStatus>('desktop.pty.engine_status'),
    ptySnapshot: (id, options) =>
      invokeJson<PtyVtSnapshot | null>('desktop.pty.snapshot', {
        id,
        includeCells: Boolean(options?.includeCells),
        ...(options?.sinceSeq !== undefined ? { sinceSeq: options.sinceSeq } : {}),
      }),
    ptyEncodeKey: (id, input: PtyEncodeKeyInput) =>
      invokeJson<PtyEncodeKeyResult>('desktop.pty.encode_key', { id, ...input }),
    ptyCreate: (options: PtyCreateOptions) => invokeJson<PtySessionInfo | null>('desktop.pty.create', options),
    ptyWrite: async (id, data) => (await invokeJson<{ ok: boolean }>('desktop.pty.write', { id, data })).ok,
    ptyResize: async (id, cols, rows) =>
      (await invokeJson<{ ok: boolean }>('desktop.pty.resize', { id, cols, rows })).ok,
    ptySignal: async (id, signal) => (await invokeJson<{ ok: boolean }>('desktop.pty.signal', { id, signal })).ok,
    ptyClose: async (id) => (await invokeJson<{ ok: boolean }>('desktop.pty.close', { id })).ok,
    onPtyData: (listener) =>
      listen<string | PtyDataEvent>('atk:pty-data', (payload) => {
        try {
          listener(parseJsonPayload<PtyDataEvent>(payload));
        } catch {
          // Ignore malformed PTY chunk events.
        }
      }),
    onPtyExit: (listener) =>
      listen<string | PtyExitEvent>('atk:pty-exit', (payload) => {
        try {
          listener(parseJsonPayload<PtyExitEvent>(payload));
        } catch {
          // Ignore malformed PTY exit events.
        }
      }),
  };
}

function isExternalHref(href: string): boolean {
  const lower = href.trim().toLowerCase();
  return lower.startsWith('https://') || lower.startsWith('http://') || lower.startsWith('mailto:');
}

export function installVulpiBridge(): () => void {
  if (typeof window === 'undefined' || !isBridgeAvailable()) {
    return () => {};
  }
  if (!window.atk) {
    window.atk = createVulpiAtkBridge();
  }
  if (!window.veaselDesktop) {
    window.veaselDesktop = {
      getBackendUrl: async () => (await invokeJson<{ url: string | null }>('desktop.backend.url')).url,
      openExternal: async (url: string) => (await invokeJson<{ ok: boolean }>('desktop.open_external', { url })).ok,
      deepLinkCurrent: async () => (await invokeJson<{ url: string | null }>('desktop.deep_link.current')).url,
      clipboardRead: () => invokeJson<{ hasText: boolean; text: string }>('desktop.clipboard.read'),
      clipboardWrite: async (text: string) =>
        (await invokeJson<{ ok: boolean }>('desktop.clipboard.write', { text })).ok,
      notify: async (title: string, body: string) =>
        (await invokeJson<{ ok: boolean }>('desktop.notify', { title, body })).ok,
      trayStatus: () => invokeJson<TrayStatus>('desktop.tray.status'),
      traySetCloseToTray: (enabled: boolean) =>
        invokeJson<{ ok: boolean; closeToTray: boolean }>('desktop.tray.set_close_to_tray', { enabled }),
      quitApp: async () => (await invokeJson<{ ok: boolean }>('desktop.app.quit')).ok,
    };
  }

  const unlistenMenu = listen<string>('menu:action', (actionId) => {
    const id = typeof actionId === 'string' ? actionId.replace(/^"|"$/g, '') : '';
    if (id === 'app.restart-backend') {
      void invokeJson<{ ok: boolean }>('desktop.backend.restart').catch(() => undefined);
    } else if (id === 'app.quit') {
      void invokeJson<{ ok: boolean }>('desktop.app.quit').catch(() => undefined);
    }
  });

  const unlistenTrayNav = listen<string | { route?: string }>('atk:tray-navigate', (payload) => {
    try {
      const parsed = parseJsonPayload<{ route?: string }>(payload);
      if (parsed?.route && typeof parsed.route === 'string') {
        requestTrayNavigate(parsed.route);
      }
    } catch {
      // Ignore malformed tray navigation payloads.
    }
  });

  const onDocumentClick = (event: MouseEvent) => {
    const target = event.target;
    if (!(target instanceof Element)) return;
    const anchor = target.closest('a[href]');
    if (!anchor) return;
    const href = anchor.getAttribute('href');
    if (!href || !isExternalHref(href)) return;
    const isBlank = anchor.getAttribute('target') === '_blank' || anchor.hasAttribute('download');
    const sameOrigin = href.startsWith(window.location.origin);
    if (!sameOrigin || isBlank) {
      event.preventDefault();
      void invokeJson<{ ok: boolean }>('desktop.open_external', { url: href }).catch(() => undefined);
    }
  };

  document.addEventListener('click', onDocumentClick, true);
  return () => {
    unlistenMenu();
    unlistenTrayNav();
    document.removeEventListener('click', onDocumentClick, true);
  };
}
