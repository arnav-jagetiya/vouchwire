import { chromium } from '../frontend/node_modules/playwright/index.mjs';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BASE_URL = process.env.E2E_BASE_URL || 'http://127.0.0.1:5173';
const OUT_DIR = path.resolve(process.env.VISUAL_OUT_DIR || 'visual-artifacts');
const SHOTS_DIR = path.join(OUT_DIR, 'screenshots');
fs.mkdirSync(SHOTS_DIR, { recursive: true });

const THEMES = ['solar-ember', 'abyssal-aurora', 'glacier'];
const VIEWPORTS = [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'tablet', width: 768, height: 1024 },
  { name: 'mobile', width: 375, height: 812 },
];

const browser = await chromium.launch({
  args: ['--use-gl=angle', '--use-angle=swiftshader-webgl', '--enable-webgl'],
});

// 1. Provision one isolated user + workspace + application via real UI for authenticated routes
const setupCtx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const setupPage = await setupCtx.newPage();
const username = `visual_${Date.now().toString(36)}`;
await setupPage.goto(`${BASE_URL}/register`, { waitUntil: 'networkidle' });
await setupPage.locator('#auth-username').fill(username);
await setupPage.locator('#auth-display-name').fill('Visual Auditor');
await setupPage.locator('#auth-password').fill('vouchwire-visual-pass-2026');
await setupPage.getByRole('button', { name: 'Create account' }).click();
await setupPage.waitForURL('**/console', { timeout: 15000 });

// Create workspace & application via UI
await setupPage.goto(`${BASE_URL}/workspaces`, { waitUntil: 'networkidle' });
await setupPage.getByLabel('Name', { exact: true }).fill('Acme Visual Audit');
await setupPage.getByLabel('Slug', { exact: true }).fill(`acme-visual-${Date.now().toString(36)}`);
await setupPage.getByRole('button', { name: 'Create workspace' }).click();
await setupPage.waitForURL('**/workspaces/*', { timeout: 15000 });
await setupPage.getByRole('heading', { name: 'Register an application' }).waitFor({ state: 'visible', timeout: 15000 });
const wsUrl = new URL(setupPage.url()).pathname;

await setupPage.getByLabel('Name', { exact: true }).fill('Billing Core');
await setupPage.getByLabel('Slug', { exact: true }).fill(`billing-${Date.now().toString(36)}`);
await setupPage.getByRole('button', { name: 'Register application' }).click();
await setupPage.getByRole('link', { name: 'Open console' }).first().click();
await setupPage.waitForURL('**/applications/*', { timeout: 15000 });
const appUrl = new URL(setupPage.url()).pathname;

const storageState = await setupCtx.storageState();
await setupCtx.close();

const ROUTES = [
  { slug: 'landing', path: '/', auth: false },
  { slug: 'login', path: '/login', auth: false },
  { slug: 'register', path: '/register', auth: false },
  { slug: 'console', path: '/console', auth: true },
  { slug: 'workspaces', path: '/workspaces', auth: true },
  { slug: 'workspace-detail', path: wsUrl, auth: true },
  { slug: 'application-console', path: appUrl, auth: true },
  { slug: 'inspector', path: '/inspector', auth: true },
  { slug: 'settings', path: '/settings', auth: true },
  { slug: 'playground', path: '/playground', auth: false },
  { slug: 'docs', path: '/docs', auth: false },
  { slug: 'evidence', path: '/evidence', auth: false },
  { slug: 'architecture', path: '/architecture', auth: true },
  { slug: 'proto-conduit-3d', path: '/proto/conduit-3d', auth: false },
];

const records = [];
let overflowFailures = 0;

for (const theme of THEMES) {
  for (const vp of VIEWPORTS) {
    for (const authMode of [false, true]) {
      const ctx = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        reducedMotion: 'no-preference',
        ...(authMode ? { storageState } : {}),
      });
      const page = await ctx.newPage();
      await page.addInitScript((t) => {
        window.localStorage.setItem('vouchwire-theme', t);
      }, theme);

      for (const route of ROUTES.filter((r) => r.auth === authMode)) {
        await page.goto(`${BASE_URL}${route.path}`, { waitUntil: 'networkidle' });
        if (route.slug === 'landing' || route.slug === 'proto-conduit-3d') {
          await page
            .locator('[data-testid="attested-conduit-3d"] canvas')
            .waitFor({ state: 'visible', timeout: 8000 })
            .catch(() => {});
        }
        await page.waitForTimeout(300);
        const overflowX = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        );
        if (overflowX > 1) overflowFailures++;

        const fileName = `${route.slug}__${theme}__${vp.name}.png`;
        const filePath = path.join(SHOTS_DIR, fileName);
        await page.screenshot({ path: filePath, fullPage: false });
        records.push({
          route: route.path,
          slug: route.slug,
          theme,
          viewport: vp.name,
          width: vp.width,
          height: vp.height,
          overflowX,
          file: path.relative(OUT_DIR, filePath).replace(/\\/g, '/'),
        });
      }
      await ctx.close();
    }
  }
}

await browser.close();

fs.writeFileSync(
  path.join(OUT_DIR, 'capture-manifest.json'),
  JSON.stringify({ baseUrl: BASE_URL, totalShots: records.length, overflowFailures, records }, null, 2),
);

execFileSync('python', [path.resolve('scripts/build-visual-contact-sheets.py'), OUT_DIR], {
  stdio: 'inherit',
});

console.log(`VISUAL_SUITE_COMPLETE: ${records.length} shots, overflowFailures=${overflowFailures}`);
if (overflowFailures > 0) process.exit(1);
