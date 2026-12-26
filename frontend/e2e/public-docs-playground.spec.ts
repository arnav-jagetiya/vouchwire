import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { registerAccount } from './helpers';

test.describe('public website, docs hub, simulator & smart routing', () => {
  test('anonymous root renders public landing page, playground, and docs with zero axe violations', async ({
    page,
  }, testInfo) => {
    await page.goto('/');
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: /Every event accounted for\. Every delivery understood\./i,
      }),
    ).toBeVisible();

    // Verify Reset 06 EditorialIndexRail, EventFolio disclosure, egress probe, and replay D0 -> D1
    await page.getByRole('tab', { name: /04\s*SSRF blocked/i }).click();
    await expect(page.getByRole('tabpanel').getByText(/SSRF_BLOCKED · 0 B SENT/)).toBeVisible();
    await page.getByRole('button', { name: /Inspect claim & wire details/i }).click();
    await expect(page.getByText(/NO WIRE DISPATCH · 0 B TRANSMITTED/)).toBeVisible();
    await page.getByRole('button', { name: 'Probe 93.184.216.34' }).click();
    await expect(page.getByText(/93\.184\.216\.34 -> PUBLIC IP VERIFIED/)).toBeVisible();
    await page.getByRole('button', { name: 'Simulate Replay D0 -> D1' }).click();
    await expect(
      page.getByText(/Replay simulated: Parent D0 history preserved untouched/),
    ).toBeVisible();

    const homeAxe = await new AxeBuilder({ page }).analyze();
    expect(homeAxe.violations).toEqual([]);

    if (testInfo.project.name === 'mobile') {
      await page.getByRole('button', { name: 'Open navigation menu' }).click();
    }
    await page
      .getByRole('navigation', { name: 'Public navigation' })
      .getByRole('link', { name: 'Playground', exact: true })
      .click();
    await expect(page).toHaveURL(/\/playground$/);
    await expect(page.getByText(/Client-Side Simulation Only/i)).toBeVisible();
    await page.getByRole('button', { name: '169.254.169.254 SSRF block' }).click();
    await page.getByRole('button', { name: 'Step next transition' }).click();
    await expect(page.getByText('REVALIDATION_REQUIRED')).toBeVisible();
    const playAxe = await new AxeBuilder({ page }).analyze();
    expect(playAxe.violations).toEqual([]);

    if (testInfo.project.name === 'mobile') {
      await page.getByRole('button', { name: 'Open navigation menu' }).click();
    }
    await page
      .getByRole('navigation', { name: 'Public navigation' })
      .getByRole('link', { name: 'Documentation', exact: true })
      .click();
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

    await page
      .getByRole('contentinfo')
      .getByRole('link', { name: 'Engineering Evidence', exact: true })
      .click();
    await expect(page).toHaveURL(/\/evidence$/);
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: /Every verification claim pinned to its provenance/i,
      }),
    ).toBeVisible();
    await expect(page.getByText('NOT_DEPLOYED').first()).toBeVisible();
    await expect(page.getByRole('table', { name: 'Flyway migrations' })).toBeVisible();
    const evidenceAxe = await new AxeBuilder({ page }).analyze();
    expect(evidenceAxe.violations).toEqual([]);

    // Anonymous unknown URL renders public 404 without redirecting to /login
    await page.goto('/nonexistent-public-route');
    await expect(page).toHaveURL(/\/nonexistent-public-route$/);
    await expect(
      page.getByRole('heading', { level: 1, name: /This route is off the map/i }),
    ).toBeVisible();
    await expect(page.getByRole('link', { name: /Return to overview/i })).toHaveAttribute(
      'href',
      '/',
    );
  });

  test('authenticated root remains accessible at / with Operations Console CTA and narrow 375px + 640px have zero horizontal overflow', async ({
    page,
  }) => {
    for (const width of [375, 640]) {
      await page.setViewportSize({ width, height: 812 });
      for (const route of ['/', '/evidence']) {
        await page.goto(route);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth > window.innerWidth,
        );
        expect(overflow).toBe(false);
      }
    }

    await registerAccount(page);
    await page.goto('/');
    await expect(page).toHaveURL(/\/$/);
    await expect(
      page.getByRole('link', { name: /Open Operations Console/i }).first(),
    ).toBeVisible();
    await page
      .getByRole('link', { name: /Open Operations Console/i })
      .first()
      .click();
    await expect(page).toHaveURL(/\/console$/);
    await expect(
      page.getByRole('heading', { level: 1, name: 'Clarity for every delivery' }),
    ).toBeVisible();
  });
});
