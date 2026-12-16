/**
 * why: the PUT to /api/microsoft/indexing enqueues a bootstrap event that
 * the in-process dispatcher takes up and gives up on, with no Graph here.
 *
 * why: the section's rules are
 * connectors/outlook-indexing-prefs.model.test.ts's and the route's are
 * app/api/microsoft/indexing/route.test.ts's, which replaced this spec's two
 * polls of the route.
 *
 * why: on the suite's app the consent is the app's own fake OAuth
 * (packages/provider-grants/src/fake-oauth.ts), and the callback stores the
 * grant as production does. The org's app registration is left on: other
 * specs connect through it too.
 */

import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import {
  addConnectors,
  connectThrough,
  registerConnector,
  withDetails,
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

test('Outlook opt-in: Mail wakes bots, saved for real', async ({
  browser,
  page,
  request,
  person: _person,
}, testInfo) => {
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
  } finally {
    await asOperator.close();
  }
  await addConnectors(page.request, ['microsoft']);
  await connectThrough(page, '/api/microsoft/authorize');

  await expect(page.getByRole('heading', { name: 'Connect what you use' })).toBeVisible();
  const card = page.locator('[data-coach="card-microsoft"]').filter({ visible: true });
  await expect(card.getByText('Connected', { exact: true })).toBeVisible();
  await withDetails(page, card);
  const prefs = card.locator('[data-coach="outlook-indexing"]');
  await expect(prefs.getByText('What runs in the background')).toBeVisible();

  const mail = prefs.getByRole('checkbox', { name: /^Mail/ });
  await expect(prefs.getByRole('checkbox')).toHaveCount(1);
  await expect(mail).toBeEnabled();
  await expect(mail).not.toBeChecked();
  // why: nothing in Outlook indexes, so the card carries no indexing progress
  // and no re-index control.
  await expect(card.getByText('Indexing', { exact: true })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Re-index' })).toHaveCount(0);
  await shot(page, testInfo, 'outlook-indexing-01-off');

  await mail.check();
  await expect(prefs.getByText(/start waking bots/)).toBeVisible({ timeout: 30_000 });
  await shot(page, testInfo, 'outlook-indexing-02-mail-on');
  await page.reload();
  await withDetails(page, card);
  await expect(prefs.getByRole('checkbox', { name: /^Mail/ })).toBeChecked();

  await page.setViewportSize(MOBILE_VIEWPORT);
  await expect(prefs.getByText('What runs in the background')).toBeVisible();
  await expect(mail).toBeVisible();
  await shot(page, testInfo, 'outlook-indexing-03-mobile');
});
