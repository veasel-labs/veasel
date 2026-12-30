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

async function installObservatoryMocks(page: Page) {
  const sseBody = [
    'retry: 60000',
    '',
    'id: 101',
    'event: session.turn_started',
    'data: {"id":101,"type":"session.turn_started","session_id":"sess-live-1","created_at":"2026-12-29T12:00:00.000Z","data":{"operation_id":"op-1","provider":"claude","model":"claude-sonnet-4-6"}}',
    '',
    'id: 102',
    'event: tool.started',
    'data: {"id":102,"type":"tool.started","session_id":"sess-live-1","created_at":"2026-12-29T12:00:01.000Z","data":{"operation_id":"op-1","tool_call_id":"tc-1","tool_name":"vitest","tool_title":"Run desktop test suite","tool_kind":"command"}}',
    '',
    'id: 103',
    'event: assistant.delta',
    'data: {"id":103,"type":"assistant.delta","session_id":"sess-live-1","created_at":"2026-12-29T12:00:02.000Z","data":{"operation_id":"op-1","delta":"Streaming real-time tool activity over /v1/events."}}',
    '',
    'id: 104',
    'event: autopilot.run.finished',
    'data: {"id":104,"type":"autopilot.run.finished","created_at":"2026-12-29T12:00:03.000Z","subject":"nightly-review","status":"completed"}',
    '',
    'id: 105',
    'event: board.issue.updated',
    'data: {"id":105,"type":"board.issue.updated","created_at":"2026-12-29T12:00:04.000Z","subject":"VEA-1044","status":"in_progress"}',
    '',
  ].join('\n');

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
        body: sseBody,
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

    if (pathname === '/v1/sessions') {
      await json([
        {
          id: 'sess-live-1',
          title: 'Realtime SSE session',
          directory: '/ws/veasel',
          created_at: '2026-12-29T11:55:00.000Z',
          preferred_provider: 'claude-code',
          preferred_model: 'claude-sonnet-4-6',
          permission_mode: 'ask',
        },
      ]);
      return;
    }

    if (pathname === '/v1/operations/latest') {
      await json({ operations: [], next_before: '' });
      return;
    }

    if (pathname === '/v1/providers/cli' || pathname === '/api/v1/goals' || pathname === '/api/v1/mobile/devices') {
      await json([]);
      return;
    }

    if (pathname === '/v1/goals') {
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
        studios: [{ id: 'engineering', name: 'Engineering', enabled: true, surfaces: ['/focus', '/code'] }],
      });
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

    if (pathname === '/api/v1/attention' || pathname === '/api/v1/feedback' || pathname === '/api/v1/intents') {
      await json({ ok: true, items: [], intents: [] });
      return;
    }

    if (pathname === '/api/v1/loops') {
      await json({ ok: true, loops: [] });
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

    if (pathname === '/api/v1/assistant/state') {
      await json({
        ok: true,
        state: {
          version: '0.147.5-unified',
          project_count: 1,
          model_ready: true,
          manifest_exists: true,
          manifest_in_sync: true,
        },
      });
      return;
    }

    await json({ ok: true });
  });
}

test.describe('Real-Time Live Activity Observatory and PipelineRail', () => {
  test('streams /v1/events into TopBar trigger, Observatory drawer, Alt+L shortcut, filters, and Mission Control PipelineRail', async ({
    page,
  }) => {
    test.setTimeout(60_000);
    await installObservatoryMocks(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.goto('/#/mission-control', { waitUntil: 'domcontentloaded' });

    const trigger = page.getByTestId('live-activity-trigger');
    await expect(trigger).toBeVisible({ timeout: 30_000 });
    await expect(page.getByTestId('live-activity-active-count')).toHaveText('2', { timeout: 15_000 });

    // Inline PipelineRail in Mission Control Live Fleet reflects the streamed running tool
    const pipelineRail = page.getByTestId('pipeline-rail');
    await expect(pipelineRail).toBeVisible();
    await expect(pipelineRail).toContainText('Run desktop test suite');

    // Open Observatory via TopBar trigger click
    await trigger.click();
    const observatory = page.getByTestId('live-activity-observatory');
    await expect(observatory).toBeVisible();
    await expect(observatory.getByTestId('active-tool-card')).toContainText('Run desktop test suite');
    await expect(observatory.getByTestId('active-session-card')).toContainText(
      'Streaming real-time tool activity over /v1/events.',
    );

    // Filter pills narrow feed
    await expect(observatory.getByTestId('live-event-item')).toHaveCount(4);
    await observatory.getByTestId('live-filter-tool').click();
    await expect(observatory.getByTestId('live-event-item')).toHaveCount(1);
    await observatory.getByTestId('live-filter-autopilot').click();
    await expect(observatory.getByTestId('live-event-item')).toHaveCount(1);
    await observatory.getByTestId('live-filter-board-social').click();
    await expect(observatory.getByTestId('live-event-item')).toHaveCount(1);
    await observatory.getByTestId('live-filter-all').click();
    await expect(observatory.getByTestId('live-event-item')).toHaveCount(4);

    // WCAG 2.2 AA and zero-overflow checks on dark (dusk) and light (meadow) themes
    await assertNoOverflow(page, 'observatory-dusk-1440');
    await assertAxeClean(page, 'observatory-dusk-1440');

    await page.getByRole('button', { name: 'Switch to Daylight light theme' }).click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'meadow');
    await assertNoOverflow(page, 'observatory-meadow-1440');
    await assertAxeClean(page, 'observatory-meadow-1440');

    // Close via Alt+L and reopen via Alt+L, then close via Escape
    await page.keyboard.press('Alt+l');
    await expect(observatory).toBeHidden();
    await page.keyboard.press('Alt+l');
    await expect(observatory).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(observatory).toBeHidden();

    // Responsive viewports: Tablet 768x900 and Mobile 390x844 with Observatory open & closed
    await page.setViewportSize({ width: 768, height: 900 });
    await expect(trigger).toBeVisible();
    await assertNoOverflow(page, 'observatory-closed-768');
    await trigger.click();
    await expect(observatory).toBeVisible();
    await assertNoOverflow(page, 'observatory-open-768');
    await assertAxeClean(page, 'observatory-open-768');
    await page.keyboard.press('Escape');

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(trigger).toBeVisible();
    await assertNoOverflow(page, 'observatory-closed-390');
    await trigger.click();
    await expect(observatory).toBeVisible();
    await assertNoOverflow(page, 'observatory-open-390');
    await assertAxeClean(page, 'observatory-open-390');
  });
});
