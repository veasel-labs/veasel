import { useEffect, useState } from 'react';
import { HUB_CHANGED_EVENT } from '../shell/events';
import { FocusStore } from './focus';
import { createVeaselFocusBridge } from './veasel-bridge';

/**
 * Builds the FocusStore backed by the Veasel V backend (the only
 * runtime). The backend URL comes from the Vulpi native bridge; in
 * self-hosted browser mode without VITE_VEASEL_BACKEND_URL, default to
 * same-origin (`window.location.origin`) so `/v1/*` and SSE cookies match.
 */
export function useVeaselFocusStore(): FocusStore | null {
  const [store, setStore] = useState<FocusStore | null>(null);
  const [hubEpoch, setHubEpoch] = useState(0);

  useEffect(() => {
    const onHubChanged = () => setHubEpoch((prev) => prev + 1);
    window.addEventListener(HUB_CHANGED_EVENT, onHubChanged);
    return () => window.removeEventListener(HUB_CHANGED_EVENT, onHubChanged);
  }, []);

  useEffect(() => {
    let cancelled = false;
    void resolveVeaselBackendUrl().then((baseUrl) => {
      if (cancelled || !baseUrl) return;
      setStore(new FocusStore(createVeaselFocusBridge({ baseUrl })));
    });
    return () => {
      cancelled = true;
    };
  }, [hubEpoch]);
  return store;
}

export async function resolveVeaselBackendUrl(): Promise<string | null> {
  const desktop = typeof window !== 'undefined' ? window.veaselDesktop : undefined;
  if (desktop) {
    // The supervisor may still be starting; poll briefly instead of
    // falling through to a dead default port.
    const deadline = Date.now() + 30_000;
    while (Date.now() < deadline) {
      const ready = await desktop.getBackendUrl().catch(() => null);
      // Fetch through this page's own loopback origin: the main process
      // proxies /v1/* to the backend, so there is no cross-origin fetch.
      if (ready) return window.location.origin;
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
  }
  const fromEnv = (import.meta as { env?: Record<string, string | undefined> }).env?.VITE_VEASEL_BACKEND_URL;
  if (fromEnv) return fromEnv;
  if (typeof window !== 'undefined' && window.location?.origin && /^https?:\/\//i.test(window.location.origin)) {
    return window.location.origin.replace(/\/$/, '');
  }
  return 'http://127.0.0.1:4097';
}
