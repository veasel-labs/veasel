import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useOptionalFocusStore } from '../../data/focus';
import {
  dispatchPromptToFocusComposer,
  formatPreviewElementPrompt,
  type PreviewElementBoundingBox,
  type PreviewElementMetadata,
} from '../focus/composerBridge';
import { Button, StatusBadge } from '../../ui';
import styles from './code.module.css';

export interface DevPortPreset {
  readonly port: number;
  readonly label: string;
}

export const COMMON_DEV_PORTS: readonly DevPortPreset[] = [
  { port: 5173, label: 'Vite' },
  { port: 3000, label: 'Dev' },
  { port: 4173, label: 'Preview' },
  { port: 4097, label: 'Veasel' },
  { port: 8080, label: 'HTTP' },
  { port: 8000, label: 'App' },
  { port: 4321, label: 'Astro' },
];

export type ViewportPresetId = 'desktop' | 'tablet' | 'mobile';

export interface ViewportPreset {
  readonly id: ViewportPresetId;
  readonly label: string;
  readonly shortLabel: string;
  readonly width: number;
}

export const VIEWPORT_PRESETS: readonly ViewportPreset[] = [
  { id: 'desktop', label: 'Desktop 1440', shortLabel: '1440', width: 1440 },
  { id: 'tablet', label: 'Tablet 768', shortLabel: '768', width: 768 },
  { id: 'mobile', label: 'Mobile 390', shortLabel: '390', width: 390 },
];

export const PREVIEW_INSPECT_MODE_MESSAGE = 'veasel:preview-inspect-mode';
export const PREVIEW_ELEMENT_SELECTED_MESSAGE = 'veasel:preview-element-selected';

export type LoopbackUrlValidationResult =
  | {
      readonly ok: true;
      readonly url: string;
      readonly origin: string;
      readonly port: number;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

const BARE_PORT_RE = /^\d{1,5}$/;
const BARE_LOOPBACK_HOST_PORT_RE = /^(localhost|127\.0\.0\.1):(\d{1,5})(\/.*)?$/i;
const SAFE_HOSTNAME_SET = new Set(['127.0.0.1', 'localhost']);

/**
 * Validates and normalizes a local preview URL.
 * Fail-closed: ONLY `http://127.0.0.1:<port>` and `http://localhost:<port>`
 * are permitted; `javascript:`, `file:`, `data:`, `https:`, credentials, and
 * non-loopback or portless URLs are strictly rejected.
 */
export function validateLoopbackPreviewUrl(raw: string): LoopbackUrlValidationResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      ok: false,
      error: 'Enter a loopback URL such as http://127.0.0.1:5173 or http://localhost:3000.',
    };
  }

  let candidate = trimmed;
  if (BARE_PORT_RE.test(trimmed)) {
    candidate = `http://127.0.0.1:${trimmed}`;
  } else if (BARE_LOOPBACK_HOST_PORT_RE.test(trimmed)) {
    candidate = `http://${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      ok: false,
      error: 'Invalid URL. Only http://127.0.0.1:<port> or http://localhost:<port> URLs are allowed.',
    };
  }

  if (parsed.protocol !== 'http:') {
    return {
      ok: false,
      error: `Blocked protocol "${parsed.protocol}". Only http:// loopback URLs are allowed in preview.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      error: 'Credentials in preview URLs are not allowed.',
    };
  }

  const host = parsed.hostname.toLowerCase();
  if (!SAFE_HOSTNAME_SET.has(host)) {
    return {
      ok: false,
      error: `Blocked host "${parsed.hostname}". Only 127.0.0.1 or localhost loopback previews are allowed.`,
    };
  }

  if (!parsed.port || !/^\d+$/.test(parsed.port)) {
    return {
      ok: false,
      error: 'An explicit port (1–65535) is required for loopback preview URLs.',
    };
  }

  const port = Number.parseInt(parsed.port, 10);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return {
      ok: false,
      error: 'Preview port must be between 1 and 65535.',
    };
  }

  const normalizedUrl = `${parsed.protocol}//${host}:${port}${parsed.pathname}${parsed.search}${parsed.hash}`;
  return {
    ok: true,
    url: normalizedUrl,
    origin: `${parsed.protocol}//${host}:${port}`,
    port,
  };
}

export function isAllowedLoopbackPreviewUrl(raw: string): boolean {
  return validateLoopbackPreviewUrl(raw).ok;
}

export function buildCssSelectorFromElement(element: Element): string {
  const tag = element.tagName.toLowerCase();
  const id = element.id?.trim();
  if (id) {
    return `${tag}#${id}`;
  }
  const classes = Array.from(element.classList ?? [])
    .map((cls) => cls.trim())
    .filter(Boolean)
    .slice(0, 3);
  if (classes.length > 0) {
    return `${tag}.${classes.join('.')}`;
  }
  const role = element.getAttribute('role')?.trim();
  const ariaLabel = element.getAttribute('aria-label')?.trim();
  if (ariaLabel) {
    return `${tag}[aria-label="${ariaLabel.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
  }
  if (role) {
    return `${tag}[role="${role.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"]`;
  }
  return tag;
}

function parseIncomingElementMessage(data: unknown): PreviewElementMetadata | null {
  if (!data || typeof data !== 'object') return null;
  const record = data as Record<string, unknown>;
  if (record.type !== PREVIEW_ELEMENT_SELECTED_MESSAGE) return null;
  if (typeof record.selector !== 'string' || !record.selector.trim()) return null;

  let boundingBox: PreviewElementBoundingBox | undefined;
  if (record.boundingBox && typeof record.boundingBox === 'object') {
    const box = record.boundingBox as Record<string, unknown>;
    if (
      typeof box.x === 'number' &&
      Number.isFinite(box.x) &&
      typeof box.y === 'number' &&
      Number.isFinite(box.y) &&
      typeof box.width === 'number' &&
      Number.isFinite(box.width) &&
      typeof box.height === 'number' &&
      Number.isFinite(box.height)
    ) {
      boundingBox = { x: box.x, y: box.y, width: box.width, height: box.height };
    }
  }

  return {
    selector: record.selector.trim().slice(0, 256),
    ...(typeof record.tagName === 'string' && record.tagName.trim() ? { tagName: record.tagName.trim() } : {}),
    ...(typeof record.textSnippet === 'string' && record.textSnippet.trim()
      ? { textSnippet: record.textSnippet.trim().slice(0, 240) }
      : {}),
    ...(boundingBox ? { boundingBox } : {}),
    ...(typeof record.url === 'string' && isAllowedLoopbackPreviewUrl(record.url) ? { url: record.url.trim() } : {}),
  };
}

export interface BrowserPreviewPaneProps {
  readonly initialUrl?: string;
  readonly worktreePort?: number | null;
  readonly detectedPorts?: readonly number[];
  readonly probePort?: (port: number) => Promise<boolean>;
  readonly threadId?: string | null;
  readonly onSendToPrompt?: (prompt: string, element: PreviewElementMetadata) => void;
  readonly onClose?: () => void;
}

export function BrowserPreviewPane({
  initialUrl,
  worktreePort = null,
  detectedPorts = [],
  probePort,
  threadId = null,
  onSendToPrompt,
  onClose,
}: BrowserPreviewPaneProps) {
  const focusStore = useOptionalFocusStore();

  const initialValidation = useMemo(() => {
    if (initialUrl) {
      const checked = validateLoopbackPreviewUrl(initialUrl);
      if (checked.ok) return checked;
    }
    if (worktreePort && worktreePort >= 1 && worktreePort <= 65535) {
      return validateLoopbackPreviewUrl(`http://127.0.0.1:${worktreePort}`);
    }
    return validateLoopbackPreviewUrl('http://127.0.0.1:5173');
  }, [initialUrl, worktreePort]);

  const initialOk = initialValidation.ok
    ? initialValidation
    : { ok: true as const, url: 'http://127.0.0.1:5173', origin: 'http://127.0.0.1:5173', port: 5173 };

  const [activeUrl, setActiveUrl] = useState(initialOk.url);
  const [activeOrigin, setActiveOrigin] = useState(initialOk.origin);
  const [activePort, setActivePort] = useState(initialOk.port);
  const [urlInput, setUrlInput] = useState(initialOk.url);
  const [urlError, setUrlError] = useState<string | null>(null);
  const [reloadCount, setReloadCount] = useState(0);
  const [frameLoadCount, setFrameLoadCount] = useState(0);
  const [viewport, setViewport] = useState<ViewportPresetId>('desktop');
  const [inspectMode, setInspectMode] = useState(false);
  const [lastPicked, setLastPicked] = useState<{ element: PreviewElementMetadata; prompt: string } | null>(null);
  const [probedPorts, setProbedPorts] = useState<number[]>([]);
  const [scanningPorts, setScanningPorts] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);

  const portOptions = useMemo(() => {
    const map = new Map<number, string>();
    if (worktreePort && worktreePort >= 1 && worktreePort <= 65535) {
      map.set(worktreePort, `${worktreePort} · Worktree`);
    }
    for (const p of probedPorts) {
      if (!map.has(p)) map.set(p, `${p} · Active`);
    }
    for (const p of detectedPorts) {
      if (p >= 1 && p <= 65535 && !map.has(p)) map.set(p, `${p} · Detected`);
    }
    for (const preset of COMMON_DEV_PORTS) {
      if (!map.has(preset.port)) map.set(preset.port, `${preset.port} · ${preset.label}`);
    }
    if (!map.has(activePort)) {
      map.set(activePort, `${activePort} · Custom`);
    }
    return Array.from(map.entries()).map(([port, label]) => ({ port, label }));
  }, [activePort, detectedPorts, probedPorts, worktreePort]);

  const activePreset = useMemo(
    () => VIEWPORT_PRESETS.find((preset) => preset.id === viewport) ?? VIEWPORT_PRESETS[0]!,
    [viewport],
  );

  const applyUrl = useCallback((rawUrl: string) => {
    const result = validateLoopbackPreviewUrl(rawUrl);
    if (!result.ok) {
      setUrlError(result.error);
      return false;
    }
    setUrlError(null);
    setActiveUrl(result.url);
    setActiveOrigin(result.origin);
    setActivePort(result.port);
    setUrlInput(result.url);
    return true;
  }, []);

  const handleSubmitUrl = (event: FormEvent) => {
    event.preventDefault();
    applyUrl(urlInput);
  };

  const handleSelectPort = (portText: string) => {
    const port = Number.parseInt(portText, 10);
    if (!Number.isInteger(port) || port < 1 || port > 65535) return;
    let host = '127.0.0.1';
    try {
      const parsed = new URL(activeUrl);
      if (SAFE_HOSTNAME_SET.has(parsed.hostname.toLowerCase())) {
        host = parsed.hostname.toLowerCase();
      }
    } catch {
      // Keep default loopback host.
    }
    applyUrl(`http://${host}:${port}`);
  };

  const handleScanPorts = useCallback(async () => {
    if (!probePort || scanningPorts) return;
    setScanningPorts(true);
    try {
      const candidates = Array.from(
        new Set([
          ...(worktreePort && worktreePort >= 1 && worktreePort <= 65535 ? [worktreePort] : []),
          ...COMMON_DEV_PORTS.map((item) => item.port),
        ]),
      );
      const checks = await Promise.all(
        candidates.map(async (port) => ({ port, alive: await probePort(port).catch(() => false) })),
      );
      const alive = checks.filter((item) => item.alive).map((item) => item.port);
      setProbedPorts(alive);
      if (alive.length > 0 && !alive.includes(activePort)) {
        applyUrl(`http://127.0.0.1:${alive[0]}`);
      }
    } finally {
      setScanningPorts(false);
    }
  }, [activePort, applyUrl, probePort, scanningPorts, worktreePort]);

  const emitSelectedElement = useCallback(
    (metadata: PreviewElementMetadata) => {
      const enriched: PreviewElementMetadata = {
        ...metadata,
        url: metadata.url ?? activeUrl,
      };
      const prompt = formatPreviewElementPrompt(enriched);
      setLastPicked({ element: enriched, prompt });
      onSendToPrompt?.(prompt, enriched);
      dispatchPromptToFocusComposer({
        text: prompt,
        focusStore,
        threadId,
        focusComposer: true,
        element: enriched,
      });
    },
    [activeUrl, focusStore, onSendToPrompt, threadId],
  );

  // Sync inspect mode toggle to the preview iframe using its verified loopback origin.
  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ type: PREVIEW_INSPECT_MODE_MESSAGE, enabled: inspectMode }, activeOrigin);
    } catch {
      // Ignore cross-origin postMessage errors if frame is still loading.
    }
  }, [activeOrigin, activeUrl, inspectMode, reloadCount]);

  // Listen for Click-to-Prompt selection events from the preview iframe (strict origin check).
  useEffect(() => {
    if (!inspectMode) return;
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== activeOrigin) return;
      const frameWin = iframeRef.current?.contentWindow ?? null;
      if (event.source && frameWin && event.source !== frameWin) return;
      const parsed = parseIncomingElementMessage(event.data);
      if (!parsed) return;
      emitSelectedElement(parsed);
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [activeOrigin, emitSelectedElement, inspectMode]);

  // Same-origin fallback: attach click listener on accessible iframe contentDocument while inspectMode is active.
  useEffect(() => {
    if (!inspectMode) return;
    const frame = iframeRef.current;
    if (!frame) return;
    let doc: Document | null = null;
    try {
      doc = frame.contentDocument;
    } catch {
      return;
    }
    if (!doc) return;
    const onDocClick = (event: MouseEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      event.preventDefault();
      event.stopPropagation();
      const rect = target.getBoundingClientRect();
      emitSelectedElement({
        selector: buildCssSelectorFromElement(target),
        tagName: target.tagName.toLowerCase(),
        textSnippet: target.textContent ?? '',
        boundingBox: {
          x: rect.x,
          y: rect.y,
          width: rect.width,
          height: rect.height,
        },
        url: activeUrl,
      });
    };
    doc.addEventListener('click', onDocClick, true);
    return () => {
      try {
        doc?.removeEventListener('click', onDocClick, true);
      } catch {
        // Ignore cleanup errors if the frame document was unloaded.
      }
    };
  }, [activeUrl, emitSelectedElement, frameLoadCount, inspectMode, reloadCount]);

  const handleIframeLoad = useCallback(() => {
    const frame = iframeRef.current;
    if (!frame) return;
    try {
      frame.contentWindow?.postMessage({ type: PREVIEW_INSPECT_MODE_MESSAGE, enabled: inspectMode }, activeOrigin);
    } catch {
      // Ignore postMessage failures during navigation.
    }
    setFrameLoadCount((count) => count + 1);
  }, [activeOrigin, inspectMode]);

  return (
    <section className={styles.previewPane} aria-label="Browser Preview">
      <div className={styles.previewToolbar}>
        <div className={styles.previewToolbarRow}>
          <label className={styles.previewPortPill}>
            <span className={styles.previewPortLabel}>Port</span>
            <select
              aria-label="Local dev port"
              className={styles.previewPortSelect}
              value={String(activePort)}
              onChange={(event) => handleSelectPort(event.target.value)}
            >
              {portOptions.map((option) => (
                <option key={option.port} value={String(option.port)}>
                  {option.label}
                </option>
              ))}
            </select>
          </label>

          {probePort ? (
            <Button
              size="sm"
              variant="ghost"
              disabled={scanningPorts}
              busy={scanningPorts}
              busyLabel="Scanning…"
              onClick={() => void handleScanPorts()}
              title="Scan common local dev server ports"
            >
              Scan
            </Button>
          ) : null}

          <form className={styles.previewUrlForm} onSubmit={handleSubmitUrl}>
            <input
              type="text"
              className={styles.previewUrlInput}
              aria-label="Preview URL"
              placeholder="http://127.0.0.1:5173"
              value={urlInput}
              onChange={(event) => {
                setUrlInput(event.target.value);
                if (urlError) setUrlError(null);
              }}
            />
            <Button type="submit" size="sm" variant="secondary">
              Go
            </Button>
          </form>

          <Button
            size="sm"
            variant="ghost"
            aria-label="Reload preview"
            title="Reload preview"
            onClick={() => setReloadCount((count) => count + 1)}
          >
            Reload
          </Button>
        </div>

        <div className={styles.previewToolbarRow}>
          <div className={styles.previewViewportGroup} role="group" aria-label="Viewport preset">
            {VIEWPORT_PRESETS.map((preset) => (
              <button
                key={preset.id}
                type="button"
                className={styles.previewViewportBtn}
                aria-pressed={viewport === preset.id}
                onClick={() => setViewport(preset.id)}
              >
                {preset.label}
              </button>
            ))}
          </div>

          <div className={styles.previewActionsGroup}>
            <Button
              size="sm"
              variant={inspectMode ? 'primary' : 'secondary'}
              aria-pressed={inspectMode}
              onClick={() => setInspectMode((current) => !current)}
              title="Click-to-Prompt Inspector Mode: select an element to send to Focus composer"
            >
              {inspectMode ? 'Inspecting' : 'Click-to-Prompt'}
            </Button>
            {onClose ? (
              <Button size="sm" variant="ghost" aria-label="Close preview" onClick={onClose}>
                Close
              </Button>
            ) : null}
          </div>
        </div>
      </div>

      {urlError ? (
        <p className={styles.previewError} role="alert">
          {urlError}
        </p>
      ) : null}

      {inspectMode ? (
        <div className={styles.previewInspectBanner} role="status" aria-live="polite">
          <StatusBadge tone="info" label="Inspect" live />
          <span>Click an element in the preview to inject its selector &amp; bounds into the Focus composer.</span>
        </div>
      ) : null}

      {lastPicked ? (
        <div className={styles.previewPickedBar} role="status" aria-live="polite">
          <StatusBadge tone="ok" label="Sent to Focus" />
          <code className={styles.previewPickedSelector}>{lastPicked.element.selector}</code>
          {lastPicked.element.textSnippet ? (
            <span className={styles.previewPickedText}>“{lastPicked.element.textSnippet}”</span>
          ) : null}
        </div>
      ) : null}

      <div className={styles.previewStage}>
        <div
          className={styles.previewFrameWrap}
          data-viewport={activePreset.id}
          data-inspect={inspectMode ? 'true' : undefined}
          style={{ width: `${activePreset.width}px` }}
        >
          <iframe
            ref={iframeRef}
            key={`${activeUrl}:${reloadCount}`}
            className={styles.previewIframe}
            title={`Local dev preview (${activeUrl})`}
            src={activeUrl}
            sandbox="allow-scripts allow-same-origin allow-forms allow-popups"
            referrerPolicy="no-referrer"
            onLoad={handleIframeLoad}
          />
        </div>
      </div>
    </section>
  );
}
