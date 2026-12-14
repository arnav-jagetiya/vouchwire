import { expect, test } from '@playwright/test';
import { PASSWORD, registerAccount, signOut, uniqueTag } from './helpers';

const WORKSPACE_URL = /\/workspaces\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

test('lifecycle: register, create workspace and application, sign out and back in', async ({
  page,
}) => {
  const tag = uniqueTag();
  const username = await registerAccount(page, `E2E Tester ${tag}`);

  await page.goto('/workspaces');
  await expect(page.getByRole('heading', { name: 'No workspaces yet' })).toBeVisible();

  await page.getByLabel('Name', { exact: true }).fill(`E2E Workspace ${tag}`);
  await page.getByLabel('Slug', { exact: true }).fill(`e2e-ws-${tag}`);
  await page.getByRole('button', { name: 'Create workspace' }).click();
  await expect(page).toHaveURL(WORKSPACE_URL);

  await expect(page.getByText('Your role here')).toContainText('OWNER');
  await expect(page.getByRole('heading', { name: 'Register an application' })).toBeVisible();

  await page.getByLabel('Name', { exact: true }).fill('E2E Application');
  await page.getByLabel('Slug', { exact: true }).fill(`e2e-app-${tag}`);
  await page.getByRole('button', { name: 'Register application' }).click();

  const appRow = page.locator('li').filter({ hasText: 'E2E Application' }).first();
  await expect(appRow).toBeVisible();
  await appRow.getByRole('button', { name: 'Disable' }).click();
  await expect(appRow.getByRole('button', { name: 'Enable' })).toBeVisible();
  await appRow.getByRole('button', { name: 'Enable' }).click();
  await expect(appRow.getByRole('button', { name: 'Disable' })).toBeVisible();

  await signOut(page);
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByText(/Signed in as/)).toBeVisible();

  await page.goto('/workspaces');
  await expect(
    page
      .locator('li')
      .filter({ hasText: `E2E Workspace ${tag}` })
      .first(),
  ).toBeVisible();
  await page.getByRole('button', { name: 'Manage' }).click();
  await expect(page.getByText('Your role here')).toContainText('OWNER');
});

test('tenants stay isolated between accounts', async ({ browser }) => {
  const contextA = await browser.newContext();
  const pageA = await contextA.newPage();
  const tag = uniqueTag();
  await registerAccount(pageA, `Tenant A ${tag}`);
  await pageA.goto('/workspaces');
  await pageA.getByLabel('Name', { exact: true }).fill(`Private Workspace ${tag}`);
  await pageA.getByLabel('Slug', { exact: true }).fill(`e2e-tenant-a-${tag}`);
  await pageA.getByRole('button', { name: 'Create workspace' }).click();
  await expect(pageA).toHaveURL(WORKSPACE_URL);
  const workspaceUrl = pageA.url();

  const contextB = await browser.newContext();
  const pageB = await contextB.newPage();
  await registerAccount(pageB, `Tenant B ${tag}`);
  await pageB.goto('/workspaces');
  await expect(pageB.getByRole('heading', { name: 'No workspaces yet' })).toBeVisible();
  await pageB.goto(workspaceUrl);
  await expect(pageB.getByRole('heading', { name: 'Workspace not found' })).toBeVisible();

  const contextC = await browser.newContext();
  const pageC = await contextC.newPage();
  await pageC.goto('/workspaces');
  await expect(pageC).toHaveURL(/\/login$/);
  await expect(
    pageC.getByRole('heading', { level: 1, name: 'Sign in to Vouchwire' }),
  ).toBeVisible();

  await contextA.close();
  await contextB.close();
  await contextC.close();
});

test('a VIEWER reads workspace content but sees no management controls', async ({ browser }) => {
  const tag = uniqueTag();

  const ownerContext = await browser.newContext();
  const ownerPage = await ownerContext.newPage();
  await registerAccount(ownerPage, `Viewer Owner ${tag}`);
  await ownerPage.goto('/workspaces');
  await ownerPage.getByLabel('Name', { exact: true }).fill(`Viewer Workspace ${tag}`);
  await ownerPage.getByLabel('Slug', { exact: true }).fill(`e2e-viewer-${tag}`);
  await ownerPage.getByRole('button', { name: 'Create workspace' }).click();
  await expect(ownerPage).toHaveURL(WORKSPACE_URL);

  const viewerContext = await browser.newContext();
  const viewerPage = await viewerContext.newPage();
  const viewer = await registerAccount(viewerPage, `View Only ${tag}`);

  await ownerPage.getByLabel('Username').fill(viewer);
  await ownerPage.getByLabel('Role').selectOption('VIEWER');
  await ownerPage.getByRole('button', { name: 'Add member' }).click();
  await expect(ownerPage.locator('li').filter({ hasText: viewer }).first()).toContainText('VIEWER');

  await viewerPage.goto(ownerPage.url());
  await expect(viewerPage.getByText('Your role here')).toContainText('VIEWER');
  await expect(
    viewerPage.getByText('Only owners and maintainers can register or modify applications.'),
  ).toBeVisible();
  await expect(viewerPage.getByRole('heading', { name: 'Register an application' })).toHaveCount(0);
  await expect(viewerPage.getByRole('heading', { name: 'Add a member' })).toHaveCount(0);
  await expect(viewerPage.getByRole('button', { name: 'Remove' })).toHaveCount(0);

  await ownerContext.close();
  await viewerContext.close();
});

test('sign-in errors surface as an accessible alert', async ({ page }) => {
  const tag = uniqueTag();
  const username = await registerAccount(page, `Error Tester ${tag}`);
  await signOut(page);
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Password').fill('Wrong-Password-2026');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page).toHaveURL(/\/login$/);
});
