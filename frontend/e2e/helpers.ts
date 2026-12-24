import { expect, type Page } from '@playwright/test';

export const PASSWORD = 'Sup3r-Secret!2026';

export function uniqueTag(): string {
  return `${Date.now().toString(36)}${Math.floor(Math.random() * 46656).toString(36)}`;
}

export async function registerAccount(page: Page, displayName = 'E2E Tester'): Promise<string> {
  const username = `e2e${uniqueTag()}`;
  await page.goto('/register');
  await page.getByLabel('Username', { exact: true }).fill(username);
  await page.getByLabel('Display name').fill(displayName);
  await page.getByLabel('Password').fill(PASSWORD);
  await page.getByRole('button', { name: 'Create account' }).click();
  await expect(page.getByText(/Signed in as/)).toBeVisible({ timeout: 20_000 });
  return username;
}

export async function signOut(page: Page): Promise<void> {
  const accountTrigger = page.getByRole('button', { name: /Signed in as/ });
  if (await accountTrigger.isVisible()) {
    await accountTrigger.click();
    await page.getByRole('menuitem', { name: 'Sign out' }).click();
  } else {
    await page.getByRole('button', { name: 'Sign out' }).click();
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Sign in to Vouchwire' })).toBeVisible();
}
