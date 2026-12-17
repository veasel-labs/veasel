import { expect, test } from '@playwright/test';

/**
 * Renderer smoke tests against vite preview.
 * Backend-independent: asserts the app shell (nav, headings, fallbacks)
 * renders cleanly with no backend running.
 */
test.describe('desktop smoke', () => {
  test('Focus loads without page errors or failed stylesheets', async ({ page }) => {
    test.setTimeout(60_000);
    const pageErrors: string[] = [];
    const failedStylesheets: string[] = [];
    page.on('pageerror', (error) => {
      if (!error.message.includes('Failed to fetch')) pageErrors.push(error.message);
    });
    page.on('response', (response) => {
      if (response.request().resourceType() === 'stylesheet' && !response.ok()) {
        failedStylesheets.push(`${response.status()} ${response.url()}`);
      }
    });

    await page.goto('/#/focus', { waitUntil: 'commit' });
    await expect(page.getByRole('navigation', { name: 'Destinations' })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(failedStylesheets).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('World diorama renders Open World by default and switches to Engineering Village', async ({ page }) => {
    test.setTimeout(60_000);
    await page.goto('/#/world', { waitUntil: 'commit' });
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible({ timeout: 45_000 });
    await expect(page.getByTestId('diorama-scene-open-world')).toBeVisible();
    await page.getByRole('tab', { name: 'Village' }).click();
    await expect(page.getByTestId('diorama-scene-village')).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'World quick-action hotbar' })).toBeVisible();
  });

  test('Ctrl+K opens and closes the command palette', async ({ page }) => {
    await page.goto('/#/world', { waitUntil: 'commit' });
    await page.getByRole('button', { name: /Search commands, sessions/i }).click();
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog', { name: 'Commands' })).toBeHidden();
  });

  test('primary destinations navigate cleanly and hide contextual Creative/Social when disabled', async ({ page }) => {
    await page.goto('/#/focus', { waitUntil: 'commit' });
    const nav = page.getByRole('navigation', { name: 'Destinations' });
    await expect(nav).toBeVisible({ timeout: 45_000 });

    // Contextual /creative and /social remain hidden when studio profiles are disabled
    await expect(nav.locator('a[href="#/creative"]')).toHaveCount(0);
    await expect(nav.locator('a[href="#/social"]')).toHaveCount(0);

    for (const destination of [
      { label: 'Focus', path: 'focus' },
      { label: 'Projects', path: 'projects' },
      { label: 'Code', path: 'code' },
      { label: 'Mission', path: 'mission-control' },
      { label: 'World', path: 'world' },
      { label: 'Studios', path: 'studios' },
      { label: 'People', path: 'people' },
      { label: 'Providers', path: 'providers' },
      { label: 'Library', path: 'library' },
      { label: 'Terminal', path: 'terminal' },
    ]) {
      await nav.locator(`a[href="#/${destination.path}"]`).click();
      await expect(page).toHaveURL(new RegExp(`#/${destination.path}`));
      await expect(nav.locator(`a[href="#/${destination.path}"]`)).toHaveAttribute('aria-current', 'page');
    }
  });

  test('unknown routes redirect to Focus', async ({ page }) => {
    await page.goto('/#/nowhere', { waitUntil: 'commit' });
    await expect(page).toHaveURL(/#\/focus/);
  });
});
