/**
 * Organization → Organization accounts: an admin adds a service account
 * for Jira, says who can use it and the most a bot can do through it,
 * signs the service account in, changes it and removes it. What the
 * dialog allows is accounts.model.test.ts's and who may use an account
 * is lib/organization-accounts/rules.test.ts's; this is the path end to
 * end — the page on the real server, the sign-in through the
 * organization's Jira app and back, and the page on a phone.
 *
 * Accounts are organization-wide: this one carries the test's own tag
 * and is removed through the page again.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { registerJira } from './support/connectors';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('an admin adds an organization account, signs it in, and removes it @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(180_000);
  const name = `Robot ${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  await registerJira(page.request);

  await page.goto('/admin/organization-accounts');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Organization accounts' })).toBeVisible();
  await hydrated(page);

  await main.getByRole('button', { name: 'Add an account' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByLabel('Add to Groups').fill('service-desk');
  await dialog.getByLabel('Add to Groups').press('Enter');
  const created = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/admin/organization-accounts') &&
      response.request().method() === 'POST'
  );
  await dialog.getByRole('button', { name: 'Add account' }).click();
  expect((await created).ok()).toBe(true);
  await expect(dialog).toBeHidden();

  const row = main.getByRole('listitem').filter({ hasText: name });
  await expect(row).toContainText('Not signed in yet');
  await expect(row).toContainText('Read only');
  await expect(row).toContainText('service-desk');

  try {
    // The sign-in goes out through the organization's Jira app and comes
    // back here, the account now the service account's.
    await row.getByRole('link', { name: `Sign in for ${name}` }).click();
    await page.waitForURL(/\/admin\/organization-accounts$/, { timeout: 60_000 });
    await expect(row).toContainText('Signed in as');
    await hydrated(page);

    await row.getByRole('button', { name: `Change ${name}` }).click();
    await dialog.getByLabel('May make changes').check();
    await dialog.getByRole('button', { name: 'Save' }).click();
    await expect(dialog).toBeHidden();
    await expect(row).toContainText('May make changes');

    // On a phone the row's presses wrap under its name; nothing runs off the page.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(row.getByRole('button', { name: `Remove ${name}` })).toBeVisible();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
  } finally {
    await row.getByRole('button', { name: `Remove ${name}` }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Remove', exact: true }).click();
    await expect(row).toHaveCount(0);
  }
});
