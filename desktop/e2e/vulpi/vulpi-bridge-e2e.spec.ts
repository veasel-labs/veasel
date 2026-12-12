import { expect, test } from '@playwright/test';

/**
 * Verifies the Vulpi renderer bridge (`src/lib/vulpi-bridge.ts`) in a real
 * Chromium browser against `vite preview` when `window.__vulpi__` is injected.
 */
test.describe('vulpi renderer bridge', () => {
  test('installs window.atk + window.veaselDesktop when __vulpi__ is present and routes backend + PTY calls', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const listeners = new Map<string, Set<(payload: unknown) => void>>();
      const invoked: Array<{ cmd: string; args: unknown }> = [];
      (window as unknown as Record<string, unknown>).__vulpi_invoked__ = invoked;
      (window as unknown as Record<string, unknown>).__vulpi_emit__ = (event: string, payload: unknown) => {
        for (const cb of listeners.get(event) ?? []) cb(payload);
      };
      (window as unknown as Record<string, unknown>).__vulpi__ = {
        invoke: async (cmd: string, args?: unknown) => {
          invoked.push({ cmd, args });
          if (cmd === 'desktop.backend.status') {
            return JSON.stringify({
              status: 'ready',
              url: window.location.origin,
              version: '1.47.5',
              detail: null,
              restarts: 0,
              harness: {
                path: '/tmp/ws',
                source: 'default',
                defaultPath: '/tmp/ws',
                overrideVar: null,
                notice: null,
              },
              binary: null,
              rejected: [],
              problem: null,
              attached: false,
            });
          }
          if (cmd === 'desktop.backend.url') return JSON.stringify({ url: window.location.origin });
          if (cmd === 'desktop.pty.list') return JSON.stringify([]);
          if (cmd === 'desktop.open_external') return JSON.stringify({ ok: true });
          return JSON.stringify({ ok: true });
        },
        listen: (event: string, cb: (payload: unknown) => void) => {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event)!.add(cb);
          return () => listeners.get(event)?.delete(cb);
        },
      };
    });

    await page.route('**/v1/health', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ healthy: true, version: '1.47.5' }),
      }),
    );

    await page.goto('/#/focus', { waitUntil: 'commit' });
    await expect(page.getByRole('navigation', { name: 'Destinations' })).toBeVisible({ timeout: 30_000 });

    const bridgePresent = await page.evaluate(() => ({
      hasAtk: typeof window.atk === 'object' && typeof window.atk?.backendStatus === 'function',
      hasVeaselDesktop:
        typeof window.veaselDesktop === 'object' && typeof window.veaselDesktop?.getBackendUrl === 'function',
    }));
    expect(bridgePresent).toEqual({ hasAtk: true, hasVeaselDesktop: true });

    const backendUrl = await page.evaluate(() => window.veaselDesktop?.getBackendUrl());
    expect(backendUrl).toMatch(/^http:\/\/127\.0\.0\.1:\d+$/);

    const invoked = await page.evaluate(
      () => (window as unknown as { __vulpi_invoked__: Array<{ cmd: string }> }).__vulpi_invoked__,
    );
    expect(invoked.some((entry) => entry.cmd === 'desktop.backend.status')).toBe(true);
    expect(invoked.some((entry) => entry.cmd === 'desktop.backend.url')).toBe(true);
  });
});
