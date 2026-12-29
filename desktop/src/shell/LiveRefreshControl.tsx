import { useIsFetching, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useHealth } from '../data/backend';
import { useOptionalFocusStore } from '../data/focus';
import { GLOBAL_RELOAD_EVENT, requestGlobalReload } from './events';
import styles from './shell.module.css';

export const AUTO_RELOAD_STORAGE_KEY = 'veasel:auto-reload-interval:v1';
export const DEFAULT_AUTO_RELOAD_MS = 30_000;
export const SPIN_FEEDBACK_MS = 450;

export const AUTO_RELOAD_OPTIONS = [
  { value: 0, label: 'Manual' },
  { value: 15_000, label: '15s' },
  { value: 30_000, label: '30s' },
  { value: 60_000, label: '60s' },
] as const;

export type AutoReloadIntervalMs = (typeof AUTO_RELOAD_OPTIONS)[number]['value'];

function parseAutoReloadInterval(raw: string | null): AutoReloadIntervalMs {
  if (raw === null || raw.trim() === '') return DEFAULT_AUTO_RELOAD_MS;
  const parsed = Number(raw);
  const match = AUTO_RELOAD_OPTIONS.find((opt) => opt.value === parsed);
  return match ? match.value : DEFAULT_AUTO_RELOAD_MS;
}

export function readAutoReloadInterval(): AutoReloadIntervalMs {
  try {
    if (typeof window === 'undefined') return DEFAULT_AUTO_RELOAD_MS;
    return parseAutoReloadInterval(window.localStorage.getItem(AUTO_RELOAD_STORAGE_KEY));
  } catch {
    return DEFAULT_AUTO_RELOAD_MS;
  }
}

export function writeAutoReloadInterval(intervalMs: AutoReloadIntervalMs): void {
  try {
    if (typeof window === 'undefined') return;
    window.localStorage.setItem(AUTO_RELOAD_STORAGE_KEY, String(intervalMs));
  } catch {
    // localStorage unavailable
  }
}

function isEditableElement(target: EventTarget | null): boolean {
  const el = target instanceof Element ? target : null;
  return (
    el !== null &&
    (el.tagName === 'INPUT' ||
      el.tagName === 'TEXTAREA' ||
      el.tagName === 'SELECT' ||
      (el instanceof HTMLElement && el.isContentEditable) ||
      Boolean(el.closest('.xterm')))
  );
}

function hasOpenModal(): boolean {
  return Boolean(document.querySelector('dialog[open], [role="dialog"][aria-modal="true"]'));
}

function formatLastRefreshed(epochMs: number): string {
  try {
    return new Date(epochMs).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return '';
  }
}

export function LiveRefreshControl() {
  const queryClient = useQueryClient();
  const focusStore = useOptionalFocusStore();
  const health = useHealth();
  const isFetching = useIsFetching();

  const [intervalMs, setIntervalMs] = useState<AutoReloadIntervalMs>(() => readAutoReloadInterval());
  const [lastRefreshedAt, setLastRefreshedAt] = useState<number | null>(null);
  const [spinActive, setSpinActive] = useState(false);

  const lastRefreshedAtRef = useRef<number>(Date.now());
  const spinTimerRef = useRef<number | null>(null);
  const isOfflineRef = useRef<boolean>(Boolean(health.isError));
  isOfflineRef.current = Boolean(health.isError);

  const triggerRefresh = useCallback(() => {
    const now = Date.now();
    lastRefreshedAtRef.current = now;
    setLastRefreshedAt(now);
    setSpinActive(true);
    if (spinTimerRef.current !== null) {
      window.clearTimeout(spinTimerRef.current);
    }
    spinTimerRef.current = window.setTimeout(() => {
      spinTimerRef.current = null;
      setSpinActive(false);
    }, SPIN_FEEDBACK_MS);

    void queryClient.invalidateQueries({ refetchType: 'active' });
    void focusStore?.reload();
  }, [focusStore, queryClient]);

  useEffect(() => {
    return () => {
      if (spinTimerRef.current !== null) {
        window.clearTimeout(spinTimerRef.current);
        spinTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const onGlobalReload = () => triggerRefresh();
    window.addEventListener(GLOBAL_RELOAD_EVENT, onGlobalReload);
    return () => window.removeEventListener(GLOBAL_RELOAD_EVENT, onGlobalReload);
  }, [triggerRefresh]);

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing) return;
      if (!event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key.toLowerCase() !== 'r' && event.code !== 'KeyR') return;
      if (isEditableElement(event.target) || hasOpenModal()) return;
      event.preventDefault();
      requestGlobalReload();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    if (intervalMs <= 0) return;

    const tick = () => {
      if (document.visibilityState === 'hidden') return;
      if (hasOpenModal()) return;
      if (isOfflineRef.current) return;
      triggerRefresh();
    };

    const timerId = window.setInterval(tick, intervalMs);

    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') return;
      if (hasOpenModal()) return;
      if (isOfflineRef.current) return;
      if (Date.now() - lastRefreshedAtRef.current >= intervalMs) {
        triggerRefresh();
      }
    };

    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.clearInterval(timerId);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [intervalMs, triggerRefresh]);

  const handleIntervalChange = (nextRaw: string) => {
    const next = parseAutoReloadInterval(nextRaw);
    setIntervalMs(next);
    writeAutoReloadInterval(next);
  };

  const isSpinning = spinActive || isFetching > 0;
  const refreshedSuffix = lastRefreshedAt ? ` · Last refreshed ${formatLastRefreshed(lastRefreshedAt)}` : '';
  const buttonTitle = `Reload current view (Alt+R)${refreshedSuffix}`;
  const selectTitle =
    intervalMs > 0 ? `Auto-reload every ${intervalMs / 1000}s` : 'Auto-reload off (manual reload only)';

  return (
    <div
      className={styles.liveRefreshControl}
      data-auto-reload={intervalMs > 0 ? 'on' : 'off'}
      data-last-refreshed={lastRefreshedAt ?? undefined}
    >
      <button
        type="button"
        className={styles.liveRefreshButton}
        data-testid="global-reload-btn"
        aria-label="Reload current view"
        title={buttonTitle}
        onClick={() => requestGlobalReload()}
      >
        <svg
          width={13}
          height={13}
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth={1.6}
          strokeLinecap="round"
          strokeLinejoin="round"
          className={styles.liveRefreshIcon}
          data-spinning={isSpinning ? 'true' : undefined}
          aria-hidden="true"
        >
          <path d="M13.25 8a5.25 5.25 0 1 1-1.35-3.5" />
          <path d="M13.5 2.75v2.75h-2.75" />
        </svg>
      </button>
      <select
        className={styles.liveRefreshSelect}
        data-testid="auto-reload-select"
        aria-label="Auto-reload interval"
        title={selectTitle}
        value={String(intervalMs)}
        onChange={(event) => handleIntervalChange(event.target.value)}
      >
        {AUTO_RELOAD_OPTIONS.map((opt) => (
          <option key={opt.value} value={String(opt.value)}>
            {opt.label}
          </option>
        ))}
      </select>
    </div>
  );
}
