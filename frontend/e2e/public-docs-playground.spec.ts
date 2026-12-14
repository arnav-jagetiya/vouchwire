import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { registerAccount } from './helpers';

test.describe('public website, docs hub, simulator & smart routing', () => {
  test('anonymous root renders public landing page, playground, and docs with zero axe violations', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: /Every event accounted for\. Every delivery understood\./i,
      }),
    ).toBeVisible();
    const homeAxe = await new AxeBuilder({ page }).analyze();
    expect(homeAxe.violations).toEqual([]);

    await page.getByRole('link', { name: 'Playground', exact: true }).click();
    await expect(page).toHaveURL(/\/playground$/);
    await expect(page.getByText(/Client-Side Simulation Only/i)).toBeVisible();
    await page.getByRole('button', { name: '169.254.169.254 SSRF block' }).click();
    await page.getByRole('button', { name: 'Step next transition' }).click();
    await expect(page.getByText('REVALIDATION_REQUIRED')).toBeVisible();
    const playAxe = await new AxeBuilder({ page }).analyze();
    expect(playAxe.violations).toEqual([]);

    await page.getByRole('link', { name: 'Docs', exact: true }).click();
    await expect(page).toHaveURL(/\/docs$/);
    await page.getByLabel('Filter documentation guides').fill('Signing');
    await page.getByRole('link', { name: /Standard Webhooks Signing/i }).click();
    await expect(page).toHaveURL(/\/docs\/signing$/);
    // Verify SPA deep-link reload works directly (e.g. nginx try_files /index.html fallback).
    await page.reload();
    await expect(
      page.getByRole('heading', { level: 1, name: /Standard Webhooks Signing/i }),
    ).toBeVisible();
    const docsAxe = await new AxeBuilder({ page }).analyze();
    expect(docsAxe.violations).toEqual([]);
  });

  test('authenticated root redirects cleanly to /console and narrow 375px + 640px have zero horizontal overflow', async ({
    page,
  }) => {
    for (const width of [375, 640]) {
      await page.setViewportSize({ width, height: 812 });
      await page.goto('/');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow).toBe(false);
    }

    await registerAccount(page);
    await page.goto('/');
    await expect(page).toHaveURL(/\/console$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Clarity for every delivery' }),
    ).toBeVisible();
  });
});
