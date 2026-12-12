import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { expect, test } from '@playwright/test';
import {
  assertIsolatedDisplay,
  backendBinaryUnderTest,
  launchFocusDesktop,
  vulpiDesktopBinaryUnderTest,
} from '../fixtures/journey-env';

test.describe('vulpi native desktop', () => {
  test('CLI flags --version and --headless-check report embedded assets and capabilities', () => {
    const appBin = vulpiDesktopBinaryUnderTest();
    const versionOut = execFileSync(appBin, ['--version'], { encoding: 'utf8' }).trim();
    expect(versionOut).toMatch(/^veasel-desktop \d+\.\d+\.\d+/);

    const checkOut = execFileSync(appBin, ['--headless-check'], { encoding: 'utf8' }).trim();
    const parsed = JSON.parse(checkOut) as { ok: boolean; version: string; assets: number; windows: number };
    expect(parsed.ok).toBe(true);
    expect(parsed.windows).toBeGreaterThanOrEqual(1);
    expect(parsed.assets).toBeGreaterThan(0);
  });

  test('boots under Xvfb, starts backend via VEASEL_BACKEND_BIN, and enforces loopback proxy security', async ({
    page,
  }) => {
    test.skip(
      !process.env['VEASEL_BACKEND_BIN'] || process.env['VEASEL_E2E_XVFB'] !== '1',
      'Requires Xvfb + VEASEL_BACKEND_BIN',
    );
    assertIsolatedDisplay();
    backendBinaryUnderTest();

    const { desktop, env } = await launchFocusDesktop();
    try {
      await expect
        .poll(
          () => {
            if (!fs.existsSync(desktop.smokeStatusFile)) return null;
            try {
              const raw = JSON.parse(fs.readFileSync(desktop.smokeStatusFile, 'utf8')) as {
                proxyUrl?: string;
                state?: { status?: string; url?: string | null };
              };
              return raw.state?.status === 'ready' ? (raw.proxyUrl ?? null) : null;
            } catch {
              return null;
            }
          },
          { timeout: 30_000, message: 'Timed out waiting for veasel-desktop proxy + backend ready status' },
        )
        .toBeTruthy();

      const status = JSON.parse(fs.readFileSync(desktop.smokeStatusFile, 'utf8')) as {
        proxyUrl: string;
        state: { status: string; url: string | null };
      };
      expect(status.state.url).toBe(status.proxyUrl);

      const parsedProxy = new URL(status.proxyUrl);
      expect(parsedProxy.protocol).toBe('http:');
      expect(parsedProxy.hostname).toBe('127.0.0.1');
      const proxyPort = Number(parsedProxy.port);
      expect(Number.isInteger(proxyPort) && proxyPort > 0 && proxyPort <= 65535).toBe(true);
      const loopbackOrigin = `http://127.0.0.1:${proxyPort}`;

      // Direct unauthenticated API call to the loopback proxy must fail closed with 403.
      const unauth = await fetch(`${loopbackOrigin}/v1/health`);
      expect(unauth.status).toBe(403);

      // Navigating via Chromium receives the HttpOnly SameSite=Strict proxy cookie on GET /
      // and loads the live app against the supervised V backend without leaking api-token.
      await page.goto(`${loopbackOrigin}/#/focus`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByRole('navigation', { name: 'Destinations' })).toBeVisible({ timeout: 20_000 });
      const cookies = await page.evaluate(() => document.cookie);
      expect(cookies).not.toContain(env.token);
      expect(cookies).not.toContain('__veasel_proxy');

      const healthRes = await page.evaluate(async () => {
        const resp = await fetch('/v1/health');
        return { ok: resp.ok, body: (await resp.json()) as { healthy?: boolean } };
      });
      expect(healthRes.ok).toBe(true);
      expect(healthRes.body.healthy).toBe(true);
    } finally {
      await desktop.close();
    }
  });
});
