import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const axeScriptBody = fs.readFileSync(path.resolve(process.cwd(), 'node_modules/axe-core/axe.min.js'), 'utf8');

async function assertAxeClean(page: Page, label: string) {
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((anim) => anim.effect?.getComputedTiming().iterations !== Infinity)
        .map((anim) => anim.finished.catch(() => undefined)),
    ),
  );
  await page.addScriptTag({ url: '/__e2e_axe.js' });
  const results = await page.evaluate(async () => {
    const w = window as unknown as {
      axe: {
        run: (
          el: HTMLElement,
          opts: unknown,
        ) => Promise<{
          violations: Array<{ id: string; impact?: string; description: string; nodes?: Array<{ html: string }> }>;
        }>;
      };
    };
    return w.axe.run(document.body, {
      runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
    });
  });
  const blocking = results.violations.filter((v) => v.impact === 'critical' || v.impact === 'serious');
  expect(blocking, `WCAG 2.2 AA violations on ${label}`).toEqual([]);
}

async function assertNoOverflow(page: Page, label: string) {
  const metrics = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }));
  expect(metrics.scrollWidth, `Horizontal overflow on ${label}`).toBeLessThanOrEqual(metrics.innerWidth);
}

async function installAssistantMocks(page: Page) {
  const assistantState = {
    version: '0.147.5-unified',
    data_dir: '/ws/.veasel',
    manifest_path: '/ws/.veasel/veasel.manifest.json',
    manifest_exists: true,
    manifest_in_sync: true,
    project_count: 2,
    repo_count: 3,
    session_count: 1,
    group_count: 1,
    preset_count: 2,
    automation_count: 1,
    attention_count: 0,
    active_provider: 'claude-code',
    active_model: 'claude-sonnet-4-6',
    model_ready: true,
    execution_policy: {
      allow_auto_edit: true,
      allow_autonomous: false,
      default_policy: 'ask',
      effective_allow_auto_edit: true,
      effective_allow_autonomous: false,
      env_allow_auto_edit: false,
      env_allow_autonomous: false,
    },
    studios: [],
  };

  await page.route('**/*', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;

    if (pathname === '/__e2e_axe.js') {
      await route.fulfill({ status: 200, contentType: 'application/javascript', body: axeScriptBody });
      return;
    }

    if (!pathname.startsWith('/v1/') && !pathname.startsWith('/api/v1/')) {
      await route.continue();
      return;
    }

    const json = (payload: unknown, status = 200) =>
      route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify(payload),
      });

    if (pathname === '/v1/events' || pathname === '/api/v1/events') {
      await route.fulfill({
        status: 200,
        headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
        body: 'retry: 60000\n\n',
      });
      return;
    }

    if (pathname === '/v1/health' || pathname === '/api/v1/health' || pathname === '/api/v1/version') {
      await json({ healthy: true, status: 'ok', version: '0.147.5-unified', auth: 'bearer', protocol: 1 });
      return;
    }

    if (pathname === '/v1/auth/session') {
      await json({ ok: true, authenticated: true, self_hosted: false });
      return;
    }

    if (pathname === '/api/v1/assistant/state') {
      await json({ ok: true, state: assistantState });
      return;
    }

    if (pathname === '/api/v1/assistant/sessions') {
      await json({
        ok: true,
        active_session_id: 'sess-assistant',
        state: assistantState,
        sessions: [
          {
            id: 'sess-assistant',
            title: 'Veasel Management Assistant',
            message_count: 1,
            created_at: '2026-12-20T01:00:00.000Z',
            updated_at: '2026-12-20T01:00:00.000Z',
            preferred_provider: 'claude-code',
            preferred_model: 'claude-sonnet-4-6',
            permission_mode: 'ask',
            active_turn: false,
          },
        ],
      });
      return;
    }

    if (pathname === '/api/v1/assistant/session') {
      await json({
        ok: true,
        session: {
          id: 'sess-assistant',
          title: 'Veasel Management Assistant',
          directory: '/ws/veasel',
          created_at: '2026-12-20T01:00:00.000Z',
          preferred_provider: 'claude-code',
          preferred_model: 'claude-sonnet-4-6',
          permission_mode: 'ask',
          prefs_version: 1,
          last_provider: 'claude-code',
          last_model: 'claude-sonnet-4-6',
          session_kind: 'veasel_assistant',
        },
        messages: [
          {
            id: 1,
            session_id: 'sess-assistant',
            role: 'assistant',
            content: 'Ready to help with your Veasel workspace.',
            created_at: '2026-12-20T01:00:01.000Z',
          },
        ],
        state: assistantState,
      });
      return;
    }

    if (pathname === '/v1/sessions') {
      await json([]);
      return;
    }

    if (pathname === '/v1/operations/latest') {
      await json({ operations: [], next_before: '' });
      return;
    }

    if (pathname === '/v1/providers/cli') {
      await json([]);
      return;
    }

    if (pathname === '/v1/skills') {
      await json({ roots: [], diagnostics: [], skills: [] });
      return;
    }

    if (pathname === '/api/v1/projects' || pathname === '/v1/projects') {
      await json({ ok: true, workspace: '/ws/veasel', projects: [] });
      return;
    }

    if (pathname === '/api/v1/studios') {
      await json({
        ok: true,
        studios: [
          { id: 'engineering', name: 'Engineering', enabled: true, surfaces: ['/focus', '/code'] },
          { id: 'creative-studio', name: 'Creative Studio', enabled: true, surfaces: ['/creative'] },
          { id: 'social-studio', name: 'Social Studio', enabled: true, surfaces: ['/social'] },
        ],
      });
      return;
    }

    if (pathname === '/api/v1/people') {
      await json({ ok: true, people: [] });
      return;
    }

    if (pathname === '/api/v1/automations' || pathname === '/api/v1/autopilots') {
      await json({ ok: true, automations: [], autopilots: [] });
      return;
    }

    if (pathname === '/api/v1/board/issues') {
      await json({ ok: true, issues: [] });
      return;
    }

    if (pathname === '/api/v1/governance/budgets') {
      await json({ ok: true, policies: [] });
      return;
    }

    if (pathname === '/api/v1/governance/breakers') {
      await json({ ok: true, events: [] });
      return;
    }

    if (pathname === '/api/v1/manifest/export') {
      await json({ schema_version: 1, project_groups: [], projects: [], presets: [], automations: [] });
      return;
    }

    if (pathname === '/api/v1/activity') {
      await json({ ok: true, session_id: 'sess-assistant', items: [], has_more: false, total_in_page: 0 });
      return;
    }

    if (pathname === '/api/v1/attention' || pathname === '/api/v1/feedback' || pathname === '/api/v1/intents') {
      await json({ ok: true, items: [], intents: [] });
      return;
    }

    if (pathname === '/api/v1/loops') {
      await json({ ok: true, loops: [] });
      return;
    }

    if (pathname === '/api/v1/goals' || pathname === '/api/v1/mobile/devices') {
      await json([]);
      return;
    }

    if (pathname === '/api/v1/terminal/sessions') {
      await json({ ok: true, sessions: [] });
      return;
    }

    if (pathname === '/v1/orgs') {
      await json({ ok: true, orgs: [] });
      return;
    }

    if (pathname === '/v1/nodes') {
      await json({ ok: true, nodes: [] });
      return;
    }

    if (pathname === '/v1/fleets') {
      await json({ ok: true, fleets: [] });
      return;
    }

    if (pathname === '/v1/extensions') {
      await json({ extensions: [], activated_ids: [] });
      return;
    }

    if (pathname === '/v1/extensions/host') {
      await json({
        available: false,
        runtime: 'bun',
        runtime_mode: 'sidecar',
        state: 'stopped',
        pid: 0,
        loaded_count: 0,
        activated: [],
        activated_ids: [],
        commands: [],
        diagnostics_count: 0,
        notices: [],
      });
      return;
    }

    if (pathname === '/v1/lsp/diagnostics') {
      await json({ available: false, items: [] });
      return;
    }

    await json({ ok: true });
  });
}

test.describe('Clippy-style Veasel Companion Mascot', () => {
  test('renders mascot, switches character with persistence, dismisses speech bubble, snoozes/wakes, and opens Assistant Drawer', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await installAssistantMocks(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto('/#/focus', { waitUntil: 'domcontentloaded' });
    const launcher = page.getByTestId('floating-assistant-launcher');
    await expect(launcher).toBeVisible({ timeout: 30_000 });
    await expect(launcher).toHaveAttribute('data-mascot-id', 'veasel');
    await expect(page.getByTestId('companion-speech-bubble')).toBeVisible();

    // Switch mascot to Mochi (Atelier Cat) and verify persistence across reload
    await page.getByTestId('companion-mascot-picker-trigger').click();
    await expect(page.getByTestId('companion-mascot-picker')).toBeVisible();
    await assertAxeClean(page, 'companion-picker-dusk');
    await page.getByTestId('companion-option-cat').click();
    await expect(page.getByTestId('companion-mascot-picker')).toBeHidden();
    await expect(launcher).toHaveAttribute('data-mascot-id', 'cat');

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('floating-assistant-launcher')).toHaveAttribute('data-mascot-id', 'cat');

    // Dismiss speech bubble and verify it stays dismissed for the session
    await expect(page.getByTestId('companion-speech-bubble')).toBeVisible();
    await page.getByTestId('companion-dismiss-tip-btn').click();
    await expect(page.getByTestId('companion-speech-bubble')).toBeHidden();
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('companion-speech-bubble')).toBeHidden();

    // Route-specific tip appears on /providers
    await page.goto('/#/providers', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('companion-speech-bubble')).toContainText(
      'Need help connecting a provider or MCP server?',
    );

    // Snooze mascot and verify 1-click wake + open Assistant Drawer
    await page.getByTestId('companion-snooze-btn').click();
    const snoozedLauncher = page.getByTestId('floating-assistant-launcher');
    await expect(snoozedLauncher).toHaveAttribute('data-snoozed', 'true');
    await expect(snoozedLauncher).toContainText('Zzz');
    await snoozedLauncher.click();

    const drawer = page.getByRole('dialog', { name: 'Veasel Management Assistant' });
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText('MOCHI · ASSISTANT');
    await expect(drawer.getByRole('img', { name: 'Mochi Companion' }).locator('img')).toHaveAttribute(
      'src',
      './world-art/critter-cat.webp',
    );
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();

    // After waking via snoozed click, mascot is back in active state
    await expect(page.getByTestId('floating-assistant-launcher')).not.toHaveAttribute('data-snoozed', 'true');
  });

  test('passes WCAG 2.2 AA contrast and zero-overflow checks in dusk and meadow themes across desktop, tablet, and mobile viewports', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await installAssistantMocks(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/#/focus', { waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('floating-assistant-launcher')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('companion-speech-bubble')).toBeVisible();
    await assertNoOverflow(page, 'companion-dusk-1440');
    await assertAxeClean(page, 'companion-dusk-1440');

    // Switch to Daylight (meadow) light theme and verify contrast with speech bubble and picker
    await page.getByRole('button', { name: 'Switch to Daylight light theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'meadow');
    await assertNoOverflow(page, 'companion-meadow-1440');
    await assertAxeClean(page, 'companion-meadow-1440');

    await page.getByTestId('companion-mascot-picker-trigger').click();
    await expect(page.getByTestId('companion-mascot-picker')).toBeVisible();
    await assertAxeClean(page, 'companion-picker-meadow-1440');
    await page.keyboard.press('Escape');

    // Tablet 768x900
    await page.setViewportSize({ width: 768, height: 900 });
    await assertNoOverflow(page, 'companion-768');

    // Mobile 390x844: speech bubble is hidden and zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('companion-speech-bubble')).toBeHidden();
    await expect(page.getByTestId('floating-assistant-launcher')).toBeVisible();
    await assertNoOverflow(page, 'companion-390');
  });

  test('renders TopBar LiveRefreshControl, persists auto-reload interval, and passes WCAG 2.2 AA and zero-overflow checks', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await installAssistantMocks(page);

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/#/focus', { waitUntil: 'domcontentloaded' });

    const reloadBtn = page.getByTestId('global-reload-btn');
    const intervalSelect = page.getByTestId('auto-reload-select');
    await expect(reloadBtn).toBeVisible({ timeout: 30_000 });
    await expect(intervalSelect).toBeVisible();
    await expect(intervalSelect).toHaveValue('30000');

    // Change interval to 15s and verify persistence across reload
    await intervalSelect.selectOption('15000');
    await expect(intervalSelect).toHaveValue('15000');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(page.getByTestId('auto-reload-select')).toHaveValue('15000');

    // Manual click and Alt+R trigger refresh without layout issues
    await page.getByTestId('global-reload-btn').click();
    await page.keyboard.press('Alt+r');

    // WCAG 2.2 AA and zero-overflow on 1440x900 (dusk + meadow)
    await assertNoOverflow(page, 'live-refresh-dusk-1440');
    await assertAxeClean(page, 'live-refresh-dusk-1440');

    await page.getByRole('button', { name: 'Switch to Daylight light theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'meadow');
    await assertNoOverflow(page, 'live-refresh-meadow-1440');
    await assertAxeClean(page, 'live-refresh-meadow-1440');

    // Tablet 768x900
    await page.setViewportSize({ width: 768, height: 900 });
    await expect(page.getByTestId('global-reload-btn')).toBeVisible();
    await expect(page.getByTestId('auto-reload-select')).toBeVisible();
    await assertNoOverflow(page, 'live-refresh-768');
    await assertAxeClean(page, 'live-refresh-768');

    // Mobile 390x844: reload button stays visible with zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(page.getByTestId('global-reload-btn')).toBeVisible();
    await assertNoOverflow(page, 'live-refresh-390');
    await assertAxeClean(page, 'live-refresh-390');
  });
});
