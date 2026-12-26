import { expect, test } from '@playwright/test';

const grounds = [
  {
    name: 'Abyssal Aurora',
    theme: 'abyssal-aurora',
    canvas: '#070b12',
    rgb: 'rgb(7, 11, 18)',
  },
  { name: 'Glacier', theme: 'glacier', canvas: '#f4f7fa', rgb: 'rgb(244, 247, 250)' },
  { name: 'Solar Ember', theme: 'solar-ember', canvas: '#110d0b', rgb: 'rgb(17, 13, 11)' },
];

test.describe('Flagship three-theme appearance (ADR-0014)', () => {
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
