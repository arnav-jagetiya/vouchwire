import { expect, test } from '@playwright/test';

async function assertUnifiedAnchorsMatchCards(page: import('@playwright/test').Page) {
  const metrics = await page.evaluate(() => {
    const stage = document.querySelector('.vw-proto-conduit-col');
    const folio = document.querySelector('.vw-proto-event-card');
    const lineage = document.querySelector('.vw-lineage-panel');
    const canvas = document.querySelector('[data-testid="attested-conduit-3d"] canvas');
    if (!stage || !folio || !lineage || !canvas) {
      return null;
    }
    const stageRect = stage.getBoundingClientRect();
    const folioRect = folio.getBoundingClientRect();
    const lineageRect = lineage.getBoundingClientRect();
    const canvasRect = canvas.getBoundingClientRect();

    return {
      folioTargetX: Number(stage.getAttribute('data-folio-target-x')),
      folioTargetY: Number(stage.getAttribute('data-folio-target-y')),
      expectedFolioY: folioRect.top - stageRect.top,
      expectedFolioMinX: folioRect.left - stageRect.left,
      expectedFolioMaxX: folioRect.right - stageRect.left,
      lineageTargetX: Number(stage.getAttribute('data-lineage-target-x')),
      lineageTargetY: Number(stage.getAttribute('data-lineage-target-y')),
      expectedLineageY: lineageRect.top - stageRect.top,
      expectedLineageMinX: lineageRect.left - stageRect.left,
      expectedLineageMaxX: lineageRect.right - stageRect.left,
      canvasCoversStage:
        Math.abs(canvasRect.width - stageRect.width) <= 2 &&
        Math.abs(canvasRect.height - stageRect.height) <= 2,
      overflowX: document.documentElement.scrollWidth - window.innerWidth,
    };
  });

  expect(metrics).not.toBeNull();
  if (!metrics) return;
  expect(metrics.overflowX).toBeLessThanOrEqual(1);
  expect(metrics.canvasCoversStage).toBe(true);
  expect(Math.abs(metrics.folioTargetY - metrics.expectedFolioY)).toBeLessThanOrEqual(2);
  expect(metrics.folioTargetX).toBeGreaterThanOrEqual(metrics.expectedFolioMinX);
  expect(metrics.folioTargetX).toBeLessThanOrEqual(metrics.expectedFolioMaxX);

  expect(Math.abs(metrics.lineageTargetY - metrics.expectedLineageY)).toBeLessThanOrEqual(2);
  expect(metrics.lineageTargetX).toBeGreaterThanOrEqual(metrics.expectedLineageMinX);
  expect(metrics.lineageTargetX).toBeLessThanOrEqual(metrics.expectedLineageMaxX);
}

test.describe('Conduit 3D Prototype (/proto/conduit-3d)', () => {
  test('renders unified transparent 3D scene anchored to both cards across desktop, tablet, and mobile resizes', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/proto/conduit-3d');
    await expect(page.locator('[data-testid="attested-conduit-3d"] canvas')).toBeVisible();
    const toggle = page.getByRole('button', { name: /cycle/i });
    if ((await toggle.getAttribute('aria-pressed')) === 'true') {
      await toggle.click();
    }
    await assertUnifiedAnchorsMatchCards(page);

    await page.setViewportSize({ width: 768, height: 1024 });
    await page.waitForTimeout(450);
    await assertUnifiedAnchorsMatchCards(page);

    await page.setViewportSize({ width: 375, height: 812 });
    await page.waitForTimeout(450);
    await assertUnifiedAnchorsMatchCards(page);
  });

  test('synchronizes lifecycle step controls and honors prefers-reduced-motion', async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto('/proto/conduit-3d');

    const toggle = page.getByRole('button', { name: /cycle/i });
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await page.getByRole('button', { name: '03 · Lease Expired & Fenced' }).click();
    await expect(page.getByText('FENCED · LATE_SEND', { exact: true })).toBeVisible();
    await expect(page.getByText('v1 fenced -> Re-claim eligible', { exact: true })).toBeVisible();
  });
});
