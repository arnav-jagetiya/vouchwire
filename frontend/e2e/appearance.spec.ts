import { expect, test } from '@playwright/test';

const grounds = [
  { palette: 'abyssal', theme: 'dark', canvas: '#080a16', rgb: 'rgb(8, 10, 22)' },
  { palette: 'abyssal', theme: 'light', canvas: '#f6f7fc', rgb: 'rgb(246, 247, 252)' },
  { palette: 'glacier', theme: 'dark', canvas: '#061019', rgb: 'rgb(6, 16, 25)' },
  { palette: 'glacier', theme: 'light', canvas: '#f3f9fc', rgb: 'rgb(243, 249, 252)' },
];

test.describe('aurora instrument appearance', () => {
  for (const ground of grounds) {
    test(`applies the ${ground.palette} ${ground.theme} ground`, async ({ page }) => {
      await page.addInitScript(
        ([palette, theme]) => {
          window.localStorage.setItem('vouchwire-palette', palette);
          window.localStorage.setItem('vouchwire-theme', theme);
        },
        [ground.palette, ground.theme],
      );

      await page.goto('/login');
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();

      const applied = await page.evaluate(() => ({
        theme: document.documentElement.dataset.theme,
        palette: document.documentElement.dataset.palette,
        canvasToken: getComputedStyle(document.documentElement)
          .getPropertyValue('--bg-canvas')
          .trim(),
        bodyBackground: getComputedStyle(document.body).backgroundColor,
      }));

      expect(applied.theme).toBe(ground.theme);
      expect(applied.palette).toBe(ground.palette);
      expect(applied.canvasToken.toLowerCase()).toBe(ground.canvas);
      expect(applied.bodyBackground).toBe(ground.rgb);
    });
  }
});
