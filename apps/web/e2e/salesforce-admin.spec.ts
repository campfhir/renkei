import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { addConnectors } from './support/connectors';
import { test, expect } from './fixtures';
import { reviewShot, SCREENS } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const PRODUCTION = 'acme-e2e-admin.my.salesforce.com';
const UAT = 'acme-e2e-admin--uat.sandbox.my.salesforce.com';
const CONFIG = '/api/admin/connectors/salesforce-admin';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, `${name}.png`),
    fullPage: true,
  });
}

interface StoredOrg {
  key: string;
  myDomain: string;
}

async function storedOrgs(page: Page): Promise<StoredOrg[]> {
  const response = await page.request.get(CONFIG);
  expect(response.ok()).toBe(true);
  const body: { connectors: StoredOrg[] } = await response.json();
  return body.connectors;
}

/** This spec's orgs go, through the route's own DELETE. */
async function removeOwnOrgs(page: Page): Promise<void> {
  for (const org of await storedOrgs(page)) {
    if (org.myDomain === `https://${PRODUCTION}` || org.myDomain === `https://${UAT}`) {
      const removed = await page.request.delete(`${CONFIG}?key=${encodeURIComponent(org.key)}`);
      expect(removed.ok()).toBe(true);
    }
  }
}

test.beforeEach(async ({ page, person: _person }, testInfo) => {
  test.skip(
    testInfo.project.name !== 'desktop-light',
    'The salesforce-admin connector config is organization-wide: one writer, the dark theme as a screenshot.'
  );
  await removeOwnOrgs(page);
});

test.afterEach(async ({ page, person: _person }, testInfo) => {
  if (testInfo.project.name === 'desktop-light') await removeOwnOrgs(page);
});

test('salesforce admin: per-org connectors and connect', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(300_000);

  // --- The operator adds a sandbox to build in, and production left read only. ---
  await page.route(`**${CONFIG}`, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: {
            connector: 'salesforce-admin',
            configured: false,
            enabled: false,
            connectors: [],
          },
        })
      : route.fallback()
  );
  await page.goto('/admin/connectors/salesforce-admin');
  await expect(page.getByRole('heading', { name: 'Salesforce Admin', level: 1 })).toBeVisible();
  const form = page.locator('[data-coach="admin-connector-form"]');
  await expect(form.getByText('No Salesforce Admin connectors yet.')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.unroute(`**${CONFIG}`);
  await form.getByRole('button', { name: 'Add your first org' }).click();
  await form.locator('#salesforce-admin-new-name').fill('UAT');
  await form.locator('#salesforce-admin-new-domain').fill(UAT);
  await form.locator('#salesforce-admin-new-client-id').fill('e2e-admin-uat-client');
  await form.locator('#salesforce-admin-new-client-secret').fill('e2e-admin-uat-client-secret');
  await form.getByRole('button', { name: 'Save' }).click();
  await expect(form.getByRole('heading', { name: 'Salesforce Admin · UAT' })).toBeVisible({
    timeout: 30_000,
  });

  // Production, read only, through the same route.
  const added = await page.request.put(CONFIG, {
    data: {
      name: 'Production',
      myDomain: PRODUCTION,
      sandbox: false,
      clientId: 'e2e-admin-production-client',
      clientSecret: 'e2e-admin-production-client-secret',
      enabled: true,
    },
  });
  expect(added.ok()).toBe(true);
  await page.reload();
  await expect(form.getByRole('heading', { name: 'Salesforce Admin · Production' })).toBeVisible();
  await shot(page, testInfo, 'salesforce-admin-01-registered');

  // --- The person's cards: one per org, and the sandbox's connect link. ---
  await addConnectors(page.request, ['salesforce-admin:production', 'salesforce-admin:uat']);
  const cards = page.locator('[data-coach="card-salesforce-admin"]').filter({ visible: true });
  // The connectors page reads the config through a 60-second cache
  // (@renkei/connector-config) that a save in another module instance does
  // not clear: a run soon after the last one may first see its leftovers.
  await expect(async () => {
    await page.goto('/preferences/connectors');
    await expect(cards).toHaveCount(2, { timeout: 2_000 });
  }).toPass({ timeout: 90_000, intervals: [5_000] });
  const uat = cards.filter({ has: page.getByRole('heading', { name: /Salesforce Admin · UAT/ }) });
  await expect(uat.getByText('Sandbox', { exact: true })).toBeVisible();
  const connectLink = uat.getByRole('link', { name: 'Connect Salesforce Admin · UAT' });
  await expect(connectLink).toHaveAttribute('href', /^\/api\/salesforce-admin\/uat\/authorize/);

  // --- Connected to the sandbox, through its link. ---
  await connectLink.click();
  await page.waitForURL(/\/connectors(\?|$)/, { timeout: 30_000 });
  const production = cards.filter({
    has: page.getByRole('heading', { name: /Salesforce Admin · Production/ }),
  });
  await expect(uat.getByText('Connected', { exact: true })).toBeVisible();
  await expect(production.getByText('Not connected')).toBeVisible();
  await shot(page, testInfo, 'salesforce-admin-02-cards');
  if (SCREENS) {
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot(page, testInfo, 'salesforce-admin-02-cards-dark');
    await page.emulateMedia({ colorScheme: 'light' });
  }

  // Mobile: a resized Chromium viewport.
  await page.setViewportSize(MOBILE_VIEWPORT);
  await expect(uat.getByRole('heading', { name: /Salesforce Admin · UAT/ })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, testInfo, 'salesforce-admin-03-cards-mobile');
  await page.setViewportSize({ width: 1440, height: 900 });
});
