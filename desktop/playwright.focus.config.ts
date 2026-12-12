import { defineConfig, devices } from '@playwright/test';

/**
 * Acceptance: Vulpi native desktop Xvfb + loopback proxy + backend supervision specs.
 */
export default defineConfig({
  testDir: './e2e',
  testMatch: ['vulpi/vulpi-desktop.spec.ts'],
  workers: 1,
  retries: 0,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  outputDir: process.env['VEASEL_E2E_OUTPUT_DIR'] ?? '/out/test-results',
  reporter: [['list'], ['json']],
  use: { ...devices['Desktop Chrome'], trace: 'on-first-retry' },
});
