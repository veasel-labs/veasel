import path from 'node:path';
import { defineConfig, devices } from '@playwright/test';

const APP_DIR = path.resolve(__dirname);
const packagedApp = Boolean(process.env.VEASEL_E2E_APP_PATH ?? process.env.ATK_E2E_APP_PATH);
// Avoid colliding with sibling worktrees that reuse :3000.
const PORT = process.env.PORT ?? '3177';

/**
 * Two projects:
 * - renderer: production renderer bundle under vite preview, including simulated Vulpi bridge checks.
 * - vulpi: native `veasel-desktop` binary checks and live Xvfb backend/proxy specs.
 */
export default defineConfig({
  testDir: './e2e',
  workers: 1,
  retries: process.env.CI ? 2 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'on-first-retry',
  },
  webServer: packagedApp
    ? undefined
    : {
        command: `pnpm --dir "${APP_DIR}" build && pnpm --dir "${APP_DIR}" preview --host 127.0.0.1 --port ${PORT}`,
        cwd: APP_DIR,
        url: `http://127.0.0.1:${PORT}`,
        reuseExistingServer: !process.env.CI,
        timeout: 180_000,
      },
  projects: [
    ...(packagedApp
      ? []
      : [
          {
            name: 'renderer',
            testIgnore: ['fixtures/**', 'vulpi/vulpi-desktop.spec.ts'],
            use: { ...devices['Desktop Chrome'] },
          },
        ]),
    {
      name: 'vulpi',
      testMatch: ['vulpi/**/*.spec.ts', 'fixtures/focus-fixture.api.spec.ts'],
      use: { ...devices['Desktop Chrome'] },
      timeout: 90_000,
      expect: { timeout: 20_000 },
    },
  ],
});
