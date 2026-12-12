import { test } from '@playwright/test';
import { PASSWORD, registerAccount, signOut, uniqueTag } from './helpers';

test('debug lifecycle', async ({ page }) => {
  const events: string[] = [];
  page.on('console', (m) => events.push(`console ${m.type()}: ${m.text()}`));
  page.on('pageerror', (e) => events.push(`pageerror: ${e.message}`));
  page.on('response', (r) => {
    if (r.url().includes('/api/')) {
      events.push(`resp ${r.status()} ${r.request().method()} ${new URL(r.url()).pathname}`);
    }
  });

  const tag = uniqueTag();
  const username = await registerAccount(page, `Dbg ${tag}`);
  await signOut(page);
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await page.waitForTimeout(4000);

  console.log('DEBUG_URL:', page.url());
  const body = (await page.locator('body').innerText()).slice(0, 700).replace(/\s+/g, ' ');
  console.log('DEBUG_BODY:', body);
  console.log('DEBUG_SIGNEDIN_COUNT:', await page.getByText(/Signed in as/).count());
  console.log('DEBUG_ALERTS:', JSON.stringify(await page.locator('[role=alert]').allInnerTexts()));
  console.log('DEBUG_EVENTS:\n' + events.slice(-25).join('\n'));
});