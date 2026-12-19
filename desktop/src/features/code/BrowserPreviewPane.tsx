import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useOptionalFocusStore } from '../../data/focus';
import {
  dispatchPromptToFocusComposer,
  formatPreviewElementPrompt,
  type PreviewElementBoundingBox,
  type PreviewElementMetadata,
} from '../focus/composerBridge';
import { Button, StatusBadge } from '../../ui';
import {
  buildCssSelector,
  captureElementSnapshot,
  formatGrabbedElementPrompt,
  type ElementBoundingBox,
  type GrabbedElementSnapshot,
} from './elementGrab';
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
const LEADING_TAG_RE = /^([a-z][a-z0-9-]*)/i;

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
      error: 'An explicit port (1-65535) is required for loopback preview URLs.',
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
  return buildCssSelector(element);
}

function isElementNode(value: unknown): value is Element {
  return (
    value !== null &&
    typeof value === 'object' &&
    'nodeType' in value &&
    (value as { nodeType?: unknown }).nodeType === 1 &&
    typeof (value as Element).getBoundingClientRect === 'function'
  );
}

function toElementBoundingBox(element: Element): ElementBoundingBox {
  const rect = element.getBoundingClientRect();
  const rawX = Number.isFinite(rect.x) ? rect.x : rect.left;
  const rawY = Number.isFinite(rect.y) ? rect.y : rect.top;
  return {
    x: Number.isFinite(rawX) ? Math.round(rawX) : 0,
    y: Number.isFinite(rawY) ? Math.round(rawY) : 0,
    width: Number.isFinite(rect.width) ? Math.round(rect.width) : 0,
    height: Number.isFinite(rect.height) ? Math.round(rect.height) : 0,
  };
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

interface HoverTarget {
  readonly selector: string;
  readonly tagName: string;
  readonly rect: ElementBoundingBox;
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
  const [pickMode, setPickMode] = useState(false);
  const [hoverTarget, setHoverTarget] = useState<HoverTarget | null>(null);
  const [grabbedSnapshot, setGrabbedSnapshot] = useState<GrabbedElementSnapshot | null>(null);
  const [quickNote, setQuickNote] = useState('');
  const [crossOriginNotice, setCrossOriginNotice] = useState(false);
  const [fallbackSelector, setFallbackSelector] = useState('');
  const [fallbackNote, setFallbackNote] = useState('');
  const [lastPicked, setLastPicked] = useState<{ element: PreviewElementMetadata; prompt: string } | null>(null);
  const [probedPorts, setProbedPorts] = useState<number[]>([]);
  const [scanningPorts, setScanningPorts] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const hoveredElementRef = useRef<Element | null>(null);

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

  const cancelPickMode = useCallback(() => {
    setPickMode(false);
    setHoverTarget(null);
    hoveredElementRef.current = null;
  }, []);

  const applyUrl = useCallback((rawUrl: string) => {
    const result = validateLoopbackPreviewUrl(rawUrl);
    if (!result.ok) {
      setUrlError(result.error);
      return false;
    }
    setUrlError(null);
    setCrossOriginNotice(false);
    setHoverTarget(null);
    hoveredElementRef.current = null;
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

  const dispatchFormattedPrompt = useCallback(
    (prompt: string, metadata: PreviewElementMetadata) => {
      setLastPicked({ element: metadata, prompt });
      onSendToPrompt?.(prompt, metadata);
      dispatchPromptToFocusComposer({
        text: prompt,
        focusStore,
        threadId,
        focusComposer: true,
        element: metadata,
      });
    },
    [focusStore, onSendToPrompt, threadId],
  );

  const emitSelectedElement = useCallback(
    (metadata: PreviewElementMetadata) => {
      const enriched: PreviewElementMetadata = {
        ...metadata,
        url: metadata.url ?? activeUrl,
      };
      const prompt = formatPreviewElementPrompt(enriched);
      dispatchFormattedPrompt(prompt, enriched);
    },
    [activeUrl, dispatchFormattedPrompt],
  );

  const handleSendGrabbed = (event: FormEvent) => {
    event.preventDefault();
    if (!grabbedSnapshot) return;
    const prompt = formatGrabbedElementPrompt(grabbedSnapshot, quickNote);
    const metadata: PreviewElementMetadata = {
      selector: grabbedSnapshot.cssSelector,
      tagName: grabbedSnapshot.tagName,
      ...(grabbedSnapshot.textSnippet ? { textSnippet: grabbedSnapshot.textSnippet } : {}),
      boundingBox: grabbedSnapshot.boundingBox,
      url: grabbedSnapshot.pageUrl ?? activeUrl,
    };
    dispatchFormattedPrompt(prompt, metadata);
    setGrabbedSnapshot(null);
    setQuickNote('');
  };

  const handleSendFallback = (event: FormEvent) => {
    event.preventDefault();
    const cleanSelector = fallbackSelector.trim();
    const cleanNote = fallbackNote.trim();
    if (!cleanSelector && !cleanNote) return;

    const effectiveSelector = cleanSelector || 'document';
    const tagMatch = LEADING_TAG_RE.exec(effectiveSelector);
    const tagName = tagMatch ? tagMatch[1]!.toLowerCase() : 'element';

    const snapshot: GrabbedElementSnapshot = {
      tagName,
      id: null,
      className: '',
      cssSelector: effectiveSelector,
      ariaRole: null,
      accessibleName: null,
      textSnippet: '',
      outerHtmlSnippet: '',
      boundingBox: { x: 0, y: 0, width: 0, height: 0 },
      pageUrl: activeUrl,
    };
    const prompt = formatGrabbedElementPrompt(snapshot, cleanNote);
    const metadata: PreviewElementMetadata = {
      selector: effectiveSelector,
      tagName,
      url: activeUrl,
    };
    dispatchFormattedPrompt(prompt, metadata);
    setFallbackSelector('');
    setFallbackNote('');
    cancelPickMode();
  };

  // Sync pick mode toggle to the preview iframe using its verified loopback origin.
  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ type: PREVIEW_INSPECT_MODE_MESSAGE, enabled: pickMode }, activeOrigin);
    } catch {
      // Ignore cross-origin postMessage errors if frame is still loading.
    }
  }, [activeOrigin, activeUrl, pickMode, reloadCount]);

  // Cancel picking mode on Escape from the host window.
  useEffect(() => {
    if (!pickMode) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelPickMode();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [cancelPickMode, pickMode]);

  // Listen for Click-to-Prompt selection events from the preview iframe (strict origin check).
  useEffect(() => {
    if (!pickMode) return;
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
  }, [activeOrigin, emitSelectedElement, pickMode]);

  // Same-origin picker: attach hover highlight + click capture listeners on iframe contentDocument.
  useEffect(() => {
    if (!pickMode) {
      setHoverTarget(null);
      hoveredElementRef.current = null;
      return;
    }

    const frame = iframeRef.current;
    if (!frame) return;

    let doc: Document | null = null;
    try {
      doc = frame.contentDocument;
    } catch {
      setCrossOriginNotice(true);
      setHoverTarget(null);
      return;
    }

    if (!doc) {
      if (frameLoadCount > 0) {
        setCrossOriginNotice(true);
      }
      return;
    }

    setCrossOriginNotice(false);

    const updateHover = (event: Event) => {
      const target = event.target;
      if (!isElementNode(target)) return;
      if (target === doc.documentElement || target === doc.body) {
        hoveredElementRef.current = null;
        setHoverTarget(null);
        return;
      }
      hoveredElementRef.current = target;
      setHoverTarget({
        selector: buildCssSelector(target),
        tagName: target.tagName.toLowerCase(),
        rect: toElementBoundingBox(target),
      });
    };

    const onDocLeave = () => {
      hoveredElementRef.current = null;
      setHoverTarget(null);
    };

    const onDocScroll = () => {
      const current = hoveredElementRef.current;
      if (!current || !current.isConnected) {
        hoveredElementRef.current = null;
        setHoverTarget(null);
        return;
      }
      const nextRect = toElementBoundingBox(current);
      setHoverTarget((prev) => (prev ? { ...prev, rect: nextRect } : null));
    };

    const onDocClick = (event: MouseEvent) => {
      const target = event.target;
      if (!isElementNode(target)) return;
      event.preventDefault();
      event.stopPropagation();
      event.stopImmediatePropagation?.();
      const snapshot = captureElementSnapshot(target, activeUrl);
      setGrabbedSnapshot(snapshot);
      setQuickNote('');
      cancelPickMode();
    };

    const onDocKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        cancelPickMode();
      }
    };

    doc.addEventListener('mouseover', updateHover, true);
    doc.addEventListener('mousemove', updateHover, true);
    doc.addEventListener('mouseleave', onDocLeave, true);
    doc.addEventListener('scroll', onDocScroll, true);
    doc.addEventListener('click', onDocClick, true);
    doc.addEventListener('keydown', onDocKeyDown, true);

    return () => {
      try {
        doc.removeEventListener('mouseover', updateHover, true);
        doc.removeEventListener('mousemove', updateHover, true);
        doc.removeEventListener('mouseleave', onDocLeave, true);
        doc.removeEventListener('scroll', onDocScroll, true);
        doc.removeEventListener('click', onDocClick, true);
        doc.removeEventListener('keydown', onDocKeyDown, true);
      } catch {
        // Ignore cleanup errors if the frame document was unloaded.
      }
    };
  }, [activeUrl, cancelPickMode, frameLoadCount, pickMode, reloadCount]);

  const handleIframeLoad = useCallback(() => {
    const frame = iframeRef.current;
    if (!frame) return;
    try {
      frame.contentWindow?.postMessage({ type: PREVIEW_INSPECT_MODE_MESSAGE, enabled: pickMode }, activeOrigin);
    } catch {
      // Ignore postMessage failures during navigation.
    }
    setFrameLoadCount((count) => count + 1);
  }, [activeOrigin, pickMode]);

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
              busyLabel="Scanning..."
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
            onClick={() => {
              setCrossOriginNotice(false);
              setHoverTarget(null);
              setReloadCount((count) => count + 1);
            }}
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
              variant={pickMode ? 'primary' : 'secondary'}
              aria-pressed={pickMode}
              onClick={() => {
                setCrossOriginNotice(false);
                setPickMode((current) => !current);
              }}
              title="Pick element from preview to inspect and send to Focus composer (Esc to cancel)"
            >
              Pick element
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

      {pickMode && !crossOriginNotice ? (
        <div className={styles.previewInspectBanner} role="status" aria-live="polite">
          <StatusBadge tone="info" label="Pick mode" live />
          <span>Hover to highlight and click any element in the preview. Press Esc to cancel.</span>
          <Button size="sm" variant="ghost" onClick={cancelPickMode}>
            Cancel
          </Button>
        </div>
      ) : null}

      {pickMode && crossOriginNotice ? (
        <section className={styles.previewCrossOriginNotice} role="status" aria-label="Cross-origin picker fallback">
          <div className={styles.previewCrossOriginHeader}>
            <StatusBadge tone="warn" label="Cross-origin" />
            <span>
              Direct element picking requires a same-origin localhost preview. Paste a CSS selector or note below to
              send to Focus.
            </span>
          </div>
          <form className={styles.previewGrabForm} onSubmit={handleSendFallback}>
            <input
              type="text"
              className={styles.previewGrabNoteInput}
              aria-label="Manual CSS selector"
              placeholder="CSS selector (e.g. button#checkout-submit)"
              value={fallbackSelector}
              onChange={(event) => setFallbackSelector(event.target.value)}
            />
            <input
              type="text"
              className={styles.previewGrabNoteInput}
              aria-label="Fallback element note"
              placeholder="Optional instruction..."
              value={fallbackNote}
              onChange={(event) => setFallbackNote(event.target.value)}
            />
            <Button
              type="submit"
              size="sm"
              variant="primary"
              disabled={!fallbackSelector.trim() && !fallbackNote.trim()}
            >
              Send to agent
            </Button>
          </form>
        </section>
      ) : null}

      {grabbedSnapshot ? (
        <section className={styles.previewGrabCard} aria-label="Grabbed element">
          <div className={styles.previewGrabHeader}>
            <StatusBadge tone="info" label={`<${grabbedSnapshot.tagName}>`} />
            <code className={styles.previewPickedSelector}>{grabbedSnapshot.cssSelector}</code>
            <span className={styles.previewGrabMeta}>
              {grabbedSnapshot.boundingBox.width}×{grabbedSnapshot.boundingBox.height}
            </span>
            {grabbedSnapshot.ariaRole ? (
              <span className={styles.previewGrabMeta}>role={grabbedSnapshot.ariaRole}</span>
            ) : null}
            {grabbedSnapshot.accessibleName ? (
              <span className={styles.previewGrabMeta}>&ldquo;{grabbedSnapshot.accessibleName}&rdquo;</span>
            ) : null}
            <div className={styles.previewGrabHeaderActions}>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setGrabbedSnapshot(null);
                  setQuickNote('');
                  setPickMode(true);
                }}
              >
                Re-pick
              </Button>
              <Button
                size="sm"
                variant="ghost"
                aria-label="Discard grabbed element"
                onClick={() => {
                  setGrabbedSnapshot(null);
                  setQuickNote('');
                }}
              >
                Dismiss
              </Button>
            </div>
          </div>

          {grabbedSnapshot.outerHtmlSnippet ? (
            <pre className={styles.previewGrabHtml}>
              <code>{grabbedSnapshot.outerHtmlSnippet}</code>
            </pre>
          ) : null}

          <form className={styles.previewGrabForm} onSubmit={handleSendGrabbed}>
            <input
              type="text"
              className={styles.previewGrabNoteInput}
              aria-label="Optional instruction"
              placeholder="Add an optional instruction for the agent..."
              value={quickNote}
              onChange={(event) => setQuickNote(event.target.value)}
            />
            <Button type="submit" size="sm" variant="primary">
              Send to agent
            </Button>
          </form>
        </section>
      ) : null}

      {lastPicked ? (
        <div className={styles.previewPickedBar} role="status" aria-live="polite">
          <StatusBadge tone="ok" label="Sent to Focus" />
          <code className={styles.previewPickedSelector}>{lastPicked.element.selector}</code>
          {lastPicked.element.textSnippet ? (
            <span className={styles.previewPickedText}>&ldquo;{lastPicked.element.textSnippet}&rdquo;</span>
          ) : null}
        </div>
      ) : null}

      <div className={styles.previewStage}>
        <div
          className={styles.previewFrameWrap}
          data-viewport={activePreset.id}
          data-inspect={pickMode ? 'true' : undefined}
          style={{ width: `${activePreset.width}px` }}
        >
          <div className={styles.previewOverlayStage}>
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
            {pickMode && hoverTarget ? (
              <div
                className={styles.previewHoverOverlay}
                data-testid="preview-hover-overlay"
                aria-hidden="true"
                style={{
                  left: `${hoverTarget.rect.x}px`,
                  top: `${hoverTarget.rect.y}px`,
                  width: `${Math.max(hoverTarget.rect.width, 2)}px`,
                  height: `${Math.max(hoverTarget.rect.height, 2)}px`,
                }}
              >
                <span className={styles.previewHoverTag} data-flip={hoverTarget.rect.y < 24 ? 'bottom' : undefined}>
                  {hoverTarget.selector} ({hoverTarget.rect.width}×{hoverTarget.rect.height})
                </span>
              </div>
            ) : null}
          </div>
        </div>
      </div>
    </section>
  );
}
