import { spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';

function resolveBackendBinary(): string | null {
  const candidates = [
    process.env['VEASEL_BACKEND_BIN'] ?? '',
    path.resolve(__dirname, '../../veasel'),
    path.resolve(__dirname, '../../target/release/veasel'),
    path.resolve(__dirname, '../resources/backend/veasel'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return null;
}

async function allocateFreePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      if (!addr || typeof addr === 'string') {
        server.close(() => reject(new Error('Unable to allocate port')));
        return;
      }
      const { port } = addr;
      server.close((err) => (err ? reject(err) : resolve(port)));
    });
  });
}

async function startPairQrBackend(backendBin: string) {
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'veasel-mobile-e2e-'));
  const dataDir = path.join(tmpRoot, 'data');
  const workspaceDir = path.join(tmpRoot, 'workspace');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(workspaceDir, { recursive: true });
  fs.writeFileSync(path.join(workspaceDir, 'notes.txt'), 'initial\n', 'utf8');

  const port = await allocateFreePort();
  const token = crypto.randomBytes(32).toString('hex');
  const proc = spawn(backendBin, ['serve', '--pair-qr'], {
    env: {
      ...process.env,
      VEASEL_PORT: String(port),
      VEASEL_DATA_DIR: dataDir,
      VEASEL_API_TOKEN: token,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  proc.stdout.on('data', (chunk: Buffer) => {
    stdout += chunk.toString('utf8');
  });
  proc.stderr.on('data', (chunk: Buffer) => {
    stderr += chunk.toString('utf8');
  });

  const baseUrl = `http://127.0.0.1:${port}`;
  let pairUrl = '';
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    const match = stdout.match(/Pairing URL \([^)]+\): (http:\/\/[^\s]+)/);
    if (match?.[1]) {
      pairUrl = match[1];
    }
    try {
      const res = await fetch(`${baseUrl}/v1/health`);
      if (res.ok && pairUrl) {
        break;
      }
    } catch {
      // retry until ready
    }
    if (proc.exitCode !== null) {
      throw new Error(`Backend exited early (${proc.exitCode}): ${stderr}`);
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  if (!pairUrl) {
    proc.kill('SIGKILL');
    throw new Error(`Timed out waiting for pairing URL. stdout=${stdout} stderr=${stderr}`);
  }

  const stop = async () => {
    proc.kill('SIGTERM');
    await new Promise<void>((resolve) => {
      const timer = setTimeout(() => {
        proc.kill('SIGKILL');
        resolve();
      }, 3_000);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    fs.rmSync(tmpRoot, { recursive: true, force: true });
  };

  return { baseUrl, pairUrl, token, workspaceDir, stop };
}

test.describe('mobile E2E triage control plane', () => {
  test('pairs at 390x844 viewport with pure-JS P-256 fallback, reviews diff, and approves/rejects end-to-end', async ({
    page,
  }) => {
    const backendBin = resolveBackendBinary();
    test.skip(!backendBin, 'Requires compiled veasel backend binary');

    const backend = await startPairQrBackend(backendBin!);
    try {
      const headers = {
        Authorization: `Bearer ${backend.token}`,
        'Content-Type': 'application/json',
      };
      const sessionRes = await fetch(`${backend.baseUrl}/v1/sessions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ title: 'Mobile E2E', directory: backend.workspaceDir }),
      });
      expect(sessionRes.status).toBe(201);
      const session = (await sessionRes.json()) as { id: string };

      const editRes = await fetch(`${backend.baseUrl}/v1/sessions/${session.id}/workspace/edits`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: 'notes.txt', content: 'approved-from-mobile\n' }),
      });
      expect(editRes.status).toBe(201);

      // Force pure-JS P-256 ECDH + HKDF-SHA256 + AES-256-GCM fallback (simulating http://192.168.x.x).
      await page.setViewportSize({ width: 390, height: 844 });
      await page.addInitScript(() => {
        (window as unknown as Record<string, unknown>).__VEASEL_FORCE_PURE_JS_CRYPTO = true;
      });

      await page.goto(backend.pairUrl, { waitUntil: 'domcontentloaded' });

      await expect(page.locator('#cryptoBadge')).toHaveText('E2E Pure-JS P-256');
      await expect(page.locator('#needsBadge')).toHaveText('1 needs you', { timeout: 10_000 });
      await expect.poll(() => page.evaluate(() => window.location.hash)).toBe('');

      // Verify compact mobile layout fits 390px without horizontal overflow.
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      await expect(page.getByText('Edit: notes.txt')).toBeVisible();
      await expect(page.locator('pre.diff')).toContainText('approved-from-mobile');

      await page.getByRole('button', { name: 'Approve Edit' }).click();
      await expect(page.locator('#needsBadge')).toHaveText('0 needs you', { timeout: 10_000 });
      expect(fs.readFileSync(path.join(backend.workspaceDir, 'notes.txt'), 'utf8')).toBe('approved-from-mobile\n');

      // Propose another edit and reject it from mobile UI.
      const rejectRes = await fetch(`${backend.baseUrl}/v1/sessions/${session.id}/workspace/edits`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ path: 'notes.txt', content: 'should-be-rejected\n' }),
      });
      expect(rejectRes.status).toBe(201);

      await page.getByRole('button', { name: 'Refresh' }).click();
      await expect(page.locator('#needsBadge')).toHaveText('1 needs you', { timeout: 10_000 });
      await page.getByRole('button', { name: 'Reject' }).click();
      await expect(page.locator('#needsBadge')).toHaveText('0 needs you', { timeout: 10_000 });
      expect(fs.readFileSync(path.join(backend.workspaceDir, 'notes.txt'), 'utf8')).toBe('approved-from-mobile\n');

      // Verify device list & immediate revocation.
      const savedToken = await page.evaluate(() => {
        const raw = localStorage.getItem('veasel_mobile_e2e_v1');
        return raw ? ((JSON.parse(raw) as { deviceToken?: string }).deviceToken ?? '') : '';
      });
      expect(savedToken.length).toBe(64);
      await page.getByRole('button', { name: 'Devices' }).click();
      await expect(page.getByRole('button', { name: 'Revoke Device' })).toBeVisible();
      await page.getByRole('button', { name: 'Revoke Device' }).click();
      await expect(page.locator('#pairView')).toBeVisible({ timeout: 10_000 });
      const revokedRes = await fetch(`${backend.baseUrl}/v1/mobile/triage`, {
        headers: { Authorization: `Bearer ${savedToken}` },
      });
      expect(revokedRes.status).toBe(401);
      // Also verify WebCrypto P-256 pairing on localhost in a fresh browser context.
      const createRes = await fetch(`${backend.baseUrl}/v1/mobile/pair/create`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ ttl_seconds: 300 }),
      });
      expect(createRes.status).toBe(200);
      const created = (await createRes.json()) as { pair_url: string };
      const webCryptoCtx = await page
        .context()
        .browser()!
        .newContext({
          viewport: { width: 390, height: 844 },
        });
      try {
        const webCryptoPage = await webCryptoCtx.newPage();
        await webCryptoPage.goto(created.pair_url, { waitUntil: 'domcontentloaded' });
        await expect(webCryptoPage.locator('#cryptoBadge')).toHaveText('E2E WebCrypto P-256');
        await expect(webCryptoPage.locator('#needsBadge')).toHaveText('0 needs you', { timeout: 10_000 });
        await expect(webCryptoPage.locator('#triageView')).toBeVisible();
      } finally {
        await webCryptoCtx.close();
      }
    } finally {
      await backend.stop();
    }
  });
});
