/**
 * why: the card's rules (which panels show, everything ticked for a first
 * connection, the "N of M" summaries, a product the org withheld hidden,
 * the consent URL, "Not approved yet" and "Approve changes" after a changed
 * checkbox, the disconnect question) are
 * connectors/microsoft-product-card.model.test.ts's and
 * connectors/microsoft-connect-body.model.test.ts's.
 *
 * invariant: the org's app registration is left on, because other specs
 * connect through it too.
 */

import path from 'node:path';
import type { Locator, Page, TestInfo } from '@playwright/test';
import {
  addConnectors,
  connectThrough,
  registerConnector,
  showDetails,
} from './support/connectors';
import { createPerson, signIn } from './support/person';
import { test, expect } from './fixtures';
import { reviewShot } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const MOBILE_VIEWPORT = { width: 390, height: 844 };

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, `${name}.png`),
    fullPage: true,
  });
}

/**
 * vendor: Playwright resolves a `has` locator relative to each candidate,
 * so one chained off the card would look for the card inside the panel. The
 * `has` locator is page-rooted on purpose.
 */
function panel(page: Page, card: Locator, title: string): Locator {
  return card
    .locator('div.rounded-lg')
    .filter({ has: page.getByRole('heading', { level: 3, name: title, exact: true }) })
    .last();
}

test('Teams and OneNote: two panels on the one Microsoft consent', async ({
  browser,
  page,
  request,
  person: _person,
}, testInfo) => {
  // why: Microsoft 365 is set up for the org by an operator.
  const operator = await createPerson(request, {
    roles: ['renkei-user', 'renkei-operator'],
    displayName: 'Microsoft operator',
  });
  const asOperator = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    await signIn(asOperator, operator);
    await registerConnector(
      asOperator.request,
      'microsoft',
      {
        clientId: 'e2e-microsoft-client',
        clientSecret: 'e2e-microsoft-secret',
        directoryTenantId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
      },
      ['directoryTenantId']
    );
    const admin = await asOperator.newPage();
    await admin.goto('/admin/connectors/microsoft');
    const form = admin.getByRole('main');
    await expect(form.getByText('Teams', { exact: true }).first()).toBeVisible({ timeout: 30_000 });
    await expect(form.getByText('OneNote', { exact: true }).first()).toBeVisible();

    await expect(form.getByRole('checkbox', { name: 'Teams', exact: true })).toBeVisible();
    await expect(form.getByRole('checkbox', { name: 'OneNote', exact: true })).toBeVisible();
    await form.getByRole('button', { name: 'OneNote tools' }).click();
    await expect(form.getByRole('checkbox', { name: 'onenote_read_page' })).toBeVisible();
    await expect(form.getByRole('checkbox', { name: /^Write in shared notebooks/ })).toBeVisible();
    await admin.close();
  } finally {
    await asOperator.close();
  }

  await addConnectors(page.request, ['teams', 'onenote']);
  await page.goto('/connectors');
  await expect(page.getByRole('heading', { name: 'Connect what you use' })).toBeVisible();
  const card = page.locator('[data-coach="card-microsoft"]').filter({ visible: true });
  await expect(card).toBeVisible();
  await expect(card.getByText('Not connected', { exact: true })).toBeVisible();

  const teams = panel(page, card, 'Teams');
  const onenote = panel(page, card, 'OneNote');
  await expect(teams).toBeVisible();
  await expect(onenote).toBeVisible();

  await expect(card.getByRole('heading', { level: 3, name: 'Outlook', exact: true })).toHaveCount(
    0
  );
  await expect(card.getByRole('heading', { level: 3, name: 'SharePoint' })).toHaveCount(0);

  await shot(page, testInfo, 'microsoft-teams-onenote-01-before-connect');

  await connectThrough(page, '/api/microsoft/authorize');
  await expect(card.getByText('Connected', { exact: true })).toBeVisible();
  // why: connected, the card is one line; its panels are under it.
  await showDetails(page, card);
  await expect(teams.getByText('5 of 5 on')).toBeVisible();
  await expect(onenote.getByText('4 of 4 on')).toBeVisible();
  await expect(teams.getByText(/Chats and channels are read live as you/)).toBeVisible();
  await expect(onenote.getByText(/Pages are read live as you/)).toBeVisible();
  await shot(page, testInfo, 'microsoft-teams-onenote-02-connected');

  await page.setViewportSize(MOBILE_VIEWPORT);
  await expect(teams.getByText('5 of 5 on')).toBeVisible();
  await expect(onenote.getByText('4 of 4 on')).toBeVisible();
  const bodyWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(bodyWidth).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);
  await shot(page, testInfo, 'microsoft-teams-onenote-03-mobile');
});
