import fs from 'node:fs';
import { expect, test } from '@playwright/test';

const SESSION_ID = 'sess-ergo-1';

test.describe('Focus ergonomics end-to-end renderer flows', () => {
  test('BranchToolbar, ThreadFindBar (Ctrl+F), PromptStash across reload, file drop, and SessionChanges actions', async ({
    page,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/v1/**', async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      const method = request.method();

      if (path === '/v1/events') {
        await route.fulfill({
          status: 200,
          headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' },
          body: 'retry: 60000\n\n',
        });
        return;
      }

      if (path === '/v1/providers/cli') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            {
              id: 'claude-code',
              name: 'Claude Code',
              exec: 'claude',
              protocol: 'stream-json',
              installed: true,
              version: '1.0.0',
              auth_probe_present: true,
              auth_state: 'verified',
              auth_method: 'oauth',
              account_mode: 'pro',
              auth_error: '',
              permission_modes: ['ask', 'accept-edits', 'plan', 'bypass'],
              session_resume_verified: true,
              usage_reporting: 'session',
              launchable: true,
            },
          ]),
        });
        return;
      }

      if (path === '/v1/sessions' && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            {
              id: SESSION_ID,
              title: 'Ergonomics Session',
              directory: '/ws/wt-ergo',
              created_at: '2026-12-10T00:00:00.000Z',
              preferred_provider: 'claude-code',
              permission_mode: 'ask',
            },
          ]),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}` && method === 'GET') {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            id: SESSION_ID,
            title: 'Ergonomics Session',
            directory: '/ws/wt-ergo',
            created_at: '2026-12-10T00:00:00.000Z',
            preferred_provider: 'claude-code',
            permission_mode: 'ask',
          }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/messages`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify([
            { id: 1, role: 'user', content: 'Audit auth token refresh', created_at: '2026-12-10T00:00:01.000Z' },
            {
              id: 2,
              role: 'assistant',
              content: 'Checked auth.ts and verified token rotation.',
              created_at: '2026-12-10T00:00:02.000Z',
            },
            { id: 3, role: 'user', content: 'Update billing retry backoff', created_at: '2026-12-10T00:01:00.000Z' },
            {
              id: 4,
              role: 'assistant',
              content: 'Updated billing retry logic and token validation.',
              created_at: '2026-12-10T00:01:02.000Z',
            },
          ]),
        });
        return;
      }

      if (
        path === `/v1/sessions/${SESSION_ID}/events` ||
        path === `/v1/sessions/${SESSION_ID}/cli-approvals` ||
        path === `/v1/sessions/${SESSION_ID}/operations` ||
        path === `/v1/sessions/${SESSION_ID}/workspace/edits`
      ) {
        await route.fulfill({ status: 200, contentType: 'application/json', body: '[]' });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/teamwork`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ session_id: SESSION_ID, active: null, runs: [] }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/workspace/git/changes`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            branch: 'feat/focus-ergo',
            changes: [{ index: 'M', worktree: ' ', path: 'src/auth.ts', untracked: false }],
            truncated: false,
          }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/workspace/git/worktrees`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            worktrees: [
              { path: '/ws/repo', branch: 'main', locked: false, missing: false, is_main: true },
              { path: '/ws/wt-ergo', branch: 'feat/focus-ergo', locked: false, missing: false, is_main: false },
            ],
          }),
        });
        return;
      }

      if (path === `/v1/sessions/${SESSION_ID}/workspace/git/diff`) {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            path: 'src/auth.ts',
            staged: true,
            diff: [
              '--- a/src/auth.ts',
              '+++ b/src/auth.ts',
              '@@ -1,3 +1,3 @@',
              ' export function verify() {',
              '-  return false;',
              '+  return true;',
              ' }',
            ].join('\n'),
            truncated: false,
          }),
        });
        return;
      }

      await route.fulfill({ status: 404, contentType: 'application/json', body: '{}' });
    });

    await page.goto(`/#/focus?thread=${SESSION_ID}`);

    // 1. BranchToolbar shows repo, Worktree badge, branch, dirty count, and worktree popover
    const envStrip = page.getByRole('region', { name: 'Thread environment' });
    await expect(envStrip).toBeVisible();
    await expect(envStrip).toContainText('wt-ergo');
    await expect(envStrip).toContainText('Worktree');
    await expect(envStrip).toContainText('feat/focus-ergo');
    await expect(envStrip).toContainText('1 changes');

    await envStrip.getByRole('button', { name: /Worktrees \(2\)/ }).click();
    await expect(page.getByRole('region', { name: 'Linked worktrees' })).toContainText('/ws/repo');

    // 2. ThreadFindBar via Ctrl+F: counts matches, navigates prev/next, filters, and closes with Escape
    await page.keyboard.press('Control+f');
    const findInput = page.getByRole('searchbox', { name: 'Find in conversation' });
    await expect(findInput).toBeVisible();
    await expect(findInput).toBeFocused();
    await findInput.fill('token');
    await expect(page.getByText('1/3')).toBeVisible();
    await findInput.press('Enter');
    await expect(page.getByText('2/3')).toBeVisible();
    await findInput.press('Shift+Enter');
    await expect(page.getByText('1/3')).toBeVisible();
    await page.getByRole('button', { name: 'Filter' }).click();
    await expect(page.getByRole('log', { name: 'Conversation' })).toContainText('Audit auth token refresh');
    await findInput.press('Escape');
    await expect(findInput).toBeHidden();

    // 3. PromptStash: stash a prompt, type a draft, reload page, draft survives reload, restore stashed prompt
    const composer = page.getByLabel('Message');
    await composer.fill('Stashed refactoring plan');
    await page.getByRole('button', { name: 'Stash' }).click();
    await expect(composer).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Stashed (1)' })).toBeVisible();

    await composer.fill('Persistent unsent draft');
    await page.reload();
    await expect(page.getByLabel('Message')).toHaveValue('Persistent unsent draft');

    await page.getByRole('button', { name: 'Stashed (1)' }).click();
    await page.getByRole('button', { name: 'Restore' }).click();
    await expect(page.getByLabel('Message')).toHaveValue('Stashed refactoring plan');

    // 4. Drag-and-drop file overlay + attachment
    const form = page.locator('form').filter({ has: page.getByLabel('Message') });
    await form.evaluate((element) => {
      const dataTransfer = new DataTransfer();
      dataTransfer.items.add(new File(['export {}'], 'src/session.ts', { type: 'text/plain' }));
      element.dispatchEvent(new DragEvent('dragenter', { bubbles: true, cancelable: true, dataTransfer }));
      element.dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }));
    });
    await expect(page.getByLabel('Message')).toHaveValue(/src\/session\.ts/);

    // 5. SessionChanges quick actions: unified vs split diff toggle + copy path
    await envStrip.getByRole('button', { name: /1 changes/ }).click();
    await expect(page.getByLabel('Changes to src/auth.ts')).toContainText('+  return true;');
    await page.getByRole('button', { name: 'Split' }).click();
    await expect(page.getByRole('button', { name: 'Split' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('region', { name: 'Changes to src/auth.ts' })).toContainText(/-\s+return false;/);
    await expect(page.getByRole('button', { name: 'Copy hunk 1' })).toBeVisible();

    // 6. Verify zero axe-core accessibility violations with BranchToolbar, ThreadFindBar, PromptStash & Split diff active
    await page.keyboard.press('Control+f');
    await page.getByRole('button', { name: 'Stash', exact: true }).click();
    await page.getByRole('button', { name: 'Stashed (2)' }).click();
    const axeSource = fs.readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
    await page.evaluate((src) => {
      const fn = new Function(src);
      fn();
    }, axeSource);
    const axeViolations = await page.evaluate(async () => {
      const w = window as unknown as {
        axe: {
          run: (el: Document) => Promise<{
            violations: Array<{ id: string; impact: string | null; nodes: Array<{ target: string[] }> }>;
          }>;
        };
      };
      const res = await w.axe.run(document);
      return res.violations.map((v) => ({
        id: v.id,
        impact: v.impact,
        nodes: v.nodes.map((n) => n.target),
      }));
    });
    expect(axeViolations).toEqual([]);

    expect(pageErrors).toEqual([]);
  });
});
