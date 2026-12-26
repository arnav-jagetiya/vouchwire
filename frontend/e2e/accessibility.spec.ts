import { test, expect } from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import { registerAccount, uniqueTag } from './helpers';

test.describe('foundation accessibility', () => {
  test('login and register pages are accessible to anonymous visitors', async ({
    page,
  }, testInfo) => {
    for (const route of [
      { path: '/login', heading: 'Sign in to Vouchwire' },
      { path: '/register', heading: 'Create your account' },
    ]) {
      await page.goto(route.path);
      await expect(page.getByRole('heading', { level: 1, name: route.heading })).toBeVisible();
      await expect(page.locator('#main-content')).toHaveCount(1);

      const skip = page.getByRole('link', { name: 'Skip to main content' });
      await expect(skip).toHaveAttribute('href', '#main-content');
      if (testInfo.project.name === 'desktop') {
        await page.keyboard.press('Tab');
      } else {
        await skip.focus();
      }
      await expect(skip).toBeFocused();
      await page.keyboard.press('Enter');
      await expect(page.locator('#main-content')).toBeFocused();

      const theme = page.getByLabel('Color theme');
      await theme.selectOption('abyssal-aurora');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'abyssal-aurora');
      const abyssalResults = await new AxeBuilder({ page }).analyze();
      expect(abyssalResults.violations).toEqual([]);

      await theme.selectOption('glacier');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'glacier');
      const glacierResults = await new AxeBuilder({ page }).analyze();
      expect(glacierResults.violations).toEqual([]);

      await theme.selectOption('solar-ember');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'solar-ember');
      const emberResults = await new AxeBuilder({ page }).analyze();
      expect(emberResults.violations).toEqual([]);

      await theme.selectOption('system');
    }
  });

  test('protected routes have landmarks and an accessible theme control', async ({
    page,
  }, testInfo) => {
    await registerAccount(page);

    const routeHeadings: Record<string, string> = {
      '/console': 'Clarity for every delivery',
      '/workspaces': 'Workspaces',
      '/inspector': 'Delivery Inspector',
      '/architecture': 'Designed for trust',
    };
    for (const route of Object.keys(routeHeadings)) {
      await page.goto(route);
      await expect(
        page.getByRole('banner').getByRole('link', { name: 'Vouchwire overview' }),
      ).toBeVisible();
      if (testInfo.project.name === 'mobile') {
        const menu = page.getByRole('button', { name: 'Open navigation menu' });
        await expect(menu).toBeVisible();
        await menu.click();
        await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
        await page.keyboard.press('Escape');
      } else {
        await expect(page.getByRole('navigation', { name: 'Primary navigation' })).toBeVisible();
      }
      await expect(page.getByRole('main')).toBeVisible();
      await expect(page.getByRole('link', { name: 'Skip to main content' })).toBeVisible();
      // The shell renders while the lazy-route fallback is still mounted;
      // only the route's own completed heading proves there is content to audit.
      await expect(
        page.getByRole('heading', { level: 1, name: routeHeadings[route] }),
      ).toBeVisible();
      if (route === '/workspaces') {
        // Let the workspace list settle before scanning: while loading, the
        // page renders h1 -> h3 (create card) without the empty-state h2.
        await expect(page.getByText('No workspaces yet')).toBeVisible();
      }
      const results = await new AxeBuilder({ page }).analyze();
      expect(results.violations).toEqual([]);
    }

    const theme = page.getByLabel('Color theme');
    await theme.selectOption('glacier');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'glacier');
    await page.reload();
    await expect(page.getByLabel('Color theme')).toHaveValue('glacier');
    await theme.selectOption('abyssal-aurora');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'abyssal-aurora');
    await theme.selectOption('solar-ember');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'solar-ember');
    await theme.selectOption('system');
    await expect(theme).toHaveValue('system');
  });

  test('the lazy route fallback exposes an accessible heading while a chunk is held', async ({
    page,
  }) => {
    // Deterministic guard for the hosted race: hold the overview chunk so the
    // Suspense fallback stays on screen, audit it, then release the route.
    let release: (() => void) | undefined;
    await page.route('**/OverviewPage-*.js', async (route) => {
      release = () => void route.continue().catch(() => {});
    });
    await registerAccount(page);
    await expect(page.getByText('Loading workspace')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1, name: 'Loading workspace' })).toBeVisible();
    const results = await new AxeBuilder({ page }).analyze();
    expect(results.violations).toEqual([]);
    release?.();
    await expect(
      page.getByRole('heading', { level: 1, name: 'Clarity for every delivery' }),
    ).toBeVisible();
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
    await expect(
      page.getByRole('heading', { level: 1, name: new RegExp('^A11y Workspace ') }),
    ).toBeVisible();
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

  test('skip link scrolls and moves keyboard focus to main without pointer outline leakage', async ({
    page,
  }, testInfo) => {
    await page.goto('/');
    await page
      .getByRole('heading', { level: 1, name: /Every event accounted for/i })
      .waitFor({ state: 'visible' });

    const skip = page.getByRole('link', { name: 'Skip to main content' });
    // Desktop Chromium focuses anchors on plain Tab; iPhone 13 WebKit skips anchors on plain Tab.
    if (testInfo.project.name === 'desktop') {
      await page.keyboard.press('Tab');
    } else {
      await skip.focus();
    }
    await expect(skip).toBeFocused();
    await page.keyboard.press('Enter');

    const main = page.locator('#main-content');
    await expect(main).toBeFocused();
    if (testInfo.project.name === 'desktop') {
      const keyboardFocusState = await main.evaluate((el) => ({
        matchesFocusVisible: el.matches(':focus-visible'),
        outlineStyle: window.getComputedStyle(el).outlineStyle,
      }));
      expect(keyboardFocusState.matchesFocusVisible).toBe(true);
      expect(keyboardFocusState.outlineStyle).not.toBe('none');
    }

    // Pointer click on text inside main focuses tabIndex=-1 ancestor without triggering :focus-visible
    await page.locator('header').click({ position: { x: 10, y: 10 } });
    await main.locator('p').first().click();
    await expect(main).toBeFocused();
    const pointerOutlineStyle = await main.evaluate((el) => ({
      matchesFocusVisible: el.matches(':focus-visible'),
      outlineStyle: window.getComputedStyle(el).outlineStyle,
    }));
    expect(pointerOutlineStyle.matchesFocusVisible).toBe(false);
    expect(pointerOutlineStyle.outlineStyle).toBe('none');

    // Verify authenticated AppShell layout as well
    await registerAccount(page);
    await page.goto('/architecture');
    await page
      .getByRole('heading', { level: 1, name: 'Designed for trust' })
      .waitFor({ state: 'visible' });
    const authSkip = page.getByRole('link', { name: 'Skip to main content' });
    if (testInfo.project.name === 'desktop') {
      await page.keyboard.press('Tab');
    } else {
      await authSkip.focus();
    }
    await expect(authSkip).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('#main-content')).toBeFocused();
  });
});
