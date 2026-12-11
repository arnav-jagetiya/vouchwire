import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { registerAccount, uniqueTag } from './helpers';

test.describe('foundation accessibility', () => {
  test('login and register pages are accessible to anonymous visitors', async ({ page }) => {
    await page.goto('/login');
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in to NEXORA' })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);

    await page.goto('/register');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Create your account' }),
    ).toBeVisible();
    const results2 = await new AxeBuilder({ page }).analyze();
    expect(results2.violations).toEqual([]);
  });

  test('protected routes have landmarks and an accessible theme control', async ({ page }) => {
    await registerAccount(page);

    for (const route of ['/', '/workspaces', '/inspector', '/architecture']) {
      await page.goto(route);
      await expect(
        page.getByRole('complementary').getByRole('link', { name: 'NEXORA overview' }),
      ).toBeVisible();
      await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeVisible();
      if (route === '/workspaces') {
        // Let the workspace list settle before scanning: while loading, the
        // page renders h1 -> h3 (create card) without the empty-state h2.
        await expect(page.getByText('No workspaces yet')).toBeVisible();
      }
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations).toEqual([]);
    }

    const theme = page.getByLabel('Color theme');
    await theme.selectOption('light');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
    await page.reload();
    await expect(page.getByLabel('Color theme')).toHaveValue('light');
    await theme.selectOption('dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await theme.selectOption('system');
    await expect(theme).toHaveValue('system');
  });

  test('the workspace detail page is accessible on desktop and mobile', async ({ page }) => {
    await registerAccount(page);
    const tag = uniqueTag();
    await page.goto('/workspaces');
    await page.getByLabel('Name', { exact: true }).fill(`A11y Workspace ${tag}`);
    await page.getByLabel('Slug', { exact: true }).fill(`a11y-ws-${tag}`);
    await page.getByRole('button', { name: 'Create workspace' }).click();
    await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]+$/);
    await expect(page.getByText('Your role here')).toContainText('OWNER');
    await expect(page.getByRole('heading', { level: 2, name: 'Applications' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Members' })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
  });

  test('mobile navigation is keyboard operable and closes with Escape', async ({
    page,
  }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'mobile-only interaction');
    await registerAccount(page);
    await page.goto('/architecture');
    const menu = page.getByRole('button', { name: 'Open navigation menu' });
    await menu.click();
    await expect(page.getByRole('button', { name: 'Close navigation menu' })).toHaveAttribute(
      'aria-expanded',
      'true',
    );
    await page.keyboard.press('Escape');
    await expect(page.getByRole('button', { name: 'Open navigation menu' })).toBeFocused();
  });
});
