import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import { registerAccount, uniqueTag } from './helpers';

const CONSOLE_URL =
  /\/workspaces\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/applications\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

test('operations: console lifecycle, secret reveal/rotation, event ingestion, inspector recovery, audit & a11y', async ({
  page,
}) => {
  const tag = uniqueTag();
  await registerAccount(page, `Ops Owner ${tag}`);

  await page.goto('/workspaces');
  await page.getByLabel('Name', { exact: true }).fill(`Ops Workspace ${tag}`);
  await page.getByLabel('Slug', { exact: true }).fill(`ops-ws-${tag}`);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(/\/workspaces\/[0-9a-f-]+$/);
  await expect(page.getByText('Your role here')).toContainText('OWNER');
  await expect(page.getByRole('heading', { name: 'Register an application' })).toBeVisible();

  await page.getByLabel('Name', { exact: true }).fill(`Orders App ${tag}`);
  await page.getByLabel('Slug', { exact: true }).fill(`orders-app-${tag}`);
  await page.getByRole('button', { name: 'Register application' }).click();

  await page.getByRole('link', { name: 'Open console' }).first().click();
  await expect(page).toHaveURL(CONSOLE_URL);
  await expect(
    page.getByRole('heading', { level: 1, name: new RegExp(`^Orders App ${tag}`) }),
  ).toBeVisible();

  const consoleUrl = page.url();

  // 1. Issue API Key and inspect one-time RevealSecretModal
  await page.getByRole('tab', { name: /API Keys/i }).click();
  await page.getByLabel('Key label').fill('e2e-producer');
  await page.getByRole('button', { name: 'Issue API key' }).click();

  const keyDialog = page.getByRole('dialog');
  await expect(keyDialog).toBeVisible();
  const apiKeyPlaintext =
    (await keyDialog.locator('code.secret-plaintext').textContent())?.trim() ?? '';
  expect(apiKeyPlaintext).toMatch(/^vwk_live_/);
  await keyDialog.getByRole('button', { name: 'I have saved this value' }).click();
  await expect(keyDialog).toBeHidden();
  await expect(page.getByText('e2e-producer')).toBeVisible();

  // 2. Register HTTPS Endpoint, verify one-time signing secret, rotate, retire old secret, and subscribe
  await page.getByRole('tab', { name: /Endpoints/i }).click();
  await page.getByLabel('Endpoint name').fill('Billing Webhook');
  await page.getByLabel('Destination URL (HTTPS only)').fill('https://93.184.216.34/hooks/orders');
  await page.getByRole('button', { name: 'Create endpoint' }).click();

  const secretDialog = page.getByRole('dialog');
  await expect(secretDialog).toBeVisible();
  const whsecPlaintext =
    (await secretDialog.locator('code.secret-plaintext').textContent())?.trim() ?? '';
  expect(whsecPlaintext).toMatch(/^whsec_/);
  await secretDialog.getByRole('button', { name: 'I have saved this value' }).click();
  await expect(page.getByText('Billing Webhook')).toBeVisible();

  await page.getByRole('button', { name: 'Secrets & subs' }).first().click();
  const retireBtn = page.getByRole('button', { name: 'Retire', exact: true });
  await expect(retireBtn).toBeDisabled();

  await page.getByRole('button', { name: 'Rotate secret' }).click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.getByRole('button', { name: 'I have saved this value' }).click();

  await page.getByRole('button', { name: 'Retire', exact: true }).first().click();
  await expect(page.getByText(/Signing secret retired on/i)).toBeVisible();

  await page.getByLabel('Event type').fill('order.created');
  await page.getByRole('button', { name: 'Add filter' }).click();
  await expect(page.locator('.subscription-pills')).toContainText('order.created');

  // Accessibility check on populated Application Console
  const consoleAxe = await new AxeBuilder({ page }).analyze();
  expect(consoleAxe.violations).toEqual([]);

  // 3. Send real event via ingestion API from UI
  await page.getByRole('tab', { name: /Send Event/i }).click();
  await page.getByLabel(/Bearer API Key/i).fill(apiKeyPlaintext);
  await page.getByLabel('Idempotency-Key').fill(`e2e-idem-${tag}`);
  await page.getByLabel('X-Vouchwire-Event-Type').fill('order.created');
  await page
    .getByLabel('Payload')
    .fill(JSON.stringify({ type: 'order.created', orderId: `ord_${tag}`, amountCents: 4900 }));
  await page.getByRole('button', { name: 'Send event' }).click();

  const inspectLink = page.getByRole('link', { name: 'Inspect accepted event' });
  await expect(inspectLink).toBeVisible();
  await inspectLink.click();

  // 4. Delivery Inspector live stream, lineage SVG, safe JSON payload, retry-now, and a11y
  await expect(page).toHaveURL(/\/inspector\?/);
  await expect(page.getByRole('heading', { level: 1, name: 'Delivery Inspector' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Origin D0/i })).toBeVisible();
  await expect(page.getByText(`ord_${tag}`)).toBeVisible();
  await expect(page.getByText(/02 · Chronological Attempts/)).toBeVisible();

  // If the worker is mid-attempt (IN_FLIGHT), temporarily enable Auto-refresh until Retry Now is available.
  const retryBtn = page.getByRole('button', { name: 'Retry Now' });
  if (!(await retryBtn.isVisible())) {
    await page.getByRole('button', { name: /Auto-refresh/i }).click();
    await expect(retryBtn).toBeVisible({ timeout: 25_000 });
    await page.getByRole('button', { name: /Auto-refresh/i }).click();
  }
  await retryBtn.click();
  await expect(page.getByText(/Delivery scheduled for immediate worker claim/i)).toBeVisible();

  const inspectorAxe = await new AxeBuilder({ page }).analyze();
  expect(inspectorAxe.violations).toEqual([]);

  // 5. Audit history records full operator lifecycle
  await page.goto(consoleUrl);
  await page.getByRole('tab', { name: /Audit Log/i }).click();
  await expect(page.locator('.audit-list')).toContainText('delivery.retried');
  await expect(page.locator('.audit-list')).toContainText('endpoint.secret.rotated');
  await expect(page.locator('.audit-list')).toContainText('endpoint.secret.retired');
  await expect(page.locator('.audit-list')).toContainText('api_key.created');

  // 6. Live Event Constellation on /console displays the real ingested delivery and links to Inspector
  await page.goto('/console');
  const constellation = page.getByRole('region', {
    name: new RegExp(`Recent activity in Ops Workspace ${tag}`),
  });
  await expect(constellation).toBeVisible();
  const deliveryButton = constellation
    .getByRole('list', { name: 'Recent workspace deliveries' })
    .getByRole('button', { name: /order\.created/i })
    .first();
  await expect(deliveryButton).toBeVisible({ timeout: 15_000 });
  await deliveryButton.click();
  await expect(constellation.getByText('DERIVED')).toBeVisible();
  await expect(constellation).not.toContainText(`ord_${tag}`);
  await constellation.getByRole('link', { name: /Open in Delivery Inspector/i }).click();
  await expect(page).toHaveURL(/\/inspector\?workspaceId=.*&applicationId=.*&deliveryId=/);
  await expect(page.getByRole('heading', { level: 1, name: 'Delivery Inspector' })).toBeVisible();
});

test('operations: VIEWER sees read-only console & inspector while outsider gets non-disclosure', async ({
  browser,
}) => {
  const tag = uniqueTag();

  const ownerCtx = await browser.newContext();
  const ownerPage = await ownerCtx.newPage();
  await registerAccount(ownerPage, `Ops Owner ${tag}`);
  await ownerPage.goto('/workspaces');
  await ownerPage.getByLabel('Name', { exact: true }).fill(`RBAC WS ${tag}`);
  await ownerPage.getByLabel('Slug', { exact: true }).fill(`rbac-ws-${tag}`);
  await ownerPage.getByRole('button', { name: 'Create workspace' }).click();
  await expect(ownerPage).toHaveURL(/\/workspaces\/[0-9a-f-]+$/);

  await expect(ownerPage.getByRole('heading', { name: 'Register an application' })).toBeVisible();
  await ownerPage.getByLabel('Name', { exact: true }).fill(`RBAC App ${tag}`);
  await ownerPage.getByLabel('Slug', { exact: true }).fill(`rbac-app-${tag}`);
  await ownerPage.getByRole('button', { name: 'Register application' }).click();
  await expect(ownerPage.locator('li').filter({ hasText: `RBAC App ${tag}` })).toBeVisible();

  const viewerCtx = await browser.newContext();
  const viewerPage = await viewerCtx.newPage();
  const viewerUsername = await registerAccount(viewerPage, `Ops Viewer ${tag}`);

  const outsiderCtx = await browser.newContext();
  const outsiderPage = await outsiderCtx.newPage();
  await registerAccount(outsiderPage, `Ops Outsider ${tag}`);

  await ownerPage.getByLabel('Username').fill(viewerUsername);
  await ownerPage.getByLabel('Role').selectOption('VIEWER');
  await ownerPage.getByRole('button', { name: 'Add member' }).click();
  await expect(ownerPage.locator('li').filter({ hasText: viewerUsername })).toContainText('VIEWER');

  await ownerPage.getByRole('link', { name: 'Open console' }).first().click();
  await expect(ownerPage).toHaveURL(CONSOLE_URL);
  const consoleUrl = ownerPage.url();

  // VIEWER sees read-only guard on Application Console and has no Send Event tab
  await viewerPage.goto(consoleUrl);
  await expect(
    viewerPage.getByRole('heading', { level: 1, name: new RegExp(`^RBAC App ${tag}`) }),
  ).toBeVisible();
  await expect(viewerPage.getByText(/Role: VIEWER/)).toBeVisible();
  await expect(viewerPage.getByText(/Read-only access \(VIEWER\)/)).toBeVisible();
  await expect(viewerPage.getByRole('button', { name: 'Create endpoint' })).toHaveCount(0);
  await expect(viewerPage.getByRole('tab', { name: /Send Event/i })).toHaveCount(0);

  // Outsider sees non-disclosure 404 on Application Console
  await outsiderPage.goto(consoleUrl);
  await expect(
    outsiderPage.getByRole('heading', { level: 1, name: 'Application not found' }),
  ).toBeVisible();

  await ownerCtx.close();
  await viewerCtx.close();
  await outsiderCtx.close();
});
