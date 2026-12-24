import { expect, test } from '@playwright/test';

const grounds = [
  { name: 'Charcoal Slate', theme: 'dark', canvas: '#0d0e11', rgb: 'rgb(13, 14, 17)' },
  { name: 'Warm Alabaster', theme: 'light', canvas: '#f5f3ee', rgb: 'rgb(245, 243, 238)' },
];

test.describe('Abyssal Observatory consolidated appearance', () => {
  for (const ground of grounds) {
    test(`applies ${ground.name} (${ground.theme}) ground and migrates legacy palette cleanly`, async ({
      page,
    }) => {
      await page.addInitScript((theme) => {
        window.localStorage.setItem('vouchwire-theme', theme);
        window.localStorage.setItem('vouchwire-palette', 'glacier');
      }, ground.theme);

      await page.goto('/login');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

      const applied = await page.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        palette: document.documentElement.dataset.palette,
        storedTheme: window.localStorage.getItem('vouchwire-theme'),
        storedPalette: window.localStorage.getItem('vouchwire-palette'),
        canvasToken: getComputedStyle(document.documentElement)
          .getPropertyValue('--bg-canvas')
          .trim(),
        bodyBackground: getComputedStyle(document.body).backgroundColor,
      }));

      expect(applied.theme).toBe(ground.theme);
      expect(applied.palette).toBeUndefined();
      expect(applied.storedTheme).toBe(ground.theme);
      expect(applied.storedPalette).toBeNull();
      expect(applied.canvasToken.toLowerCase()).toBe(ground.canvas);
      expect(applied.bodyBackground).toBe(ground.rgb);
    });
  }
});
