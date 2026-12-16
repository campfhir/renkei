/**
 * why: only one press goes through the form here. The form's rules are
 * app/(app)/admin/code-services/image-rule-forms.model.test.ts; what the
 * routes hand the worker and pass back is
 * app/api/admin/code-services/rules/route.test.ts.
 *
 * invariant: the sandbox worker is the stub in sandbox-stub.mjs, which seeds
 * the same public images migration 122 does and normalizes a rule the way the
 * worker would.
 */

import path from 'node:path';
import type { APIRequestContext } from '@playwright/test';
import { test, expect } from './fixtures';
import { prepareCodeHost } from './support/code-host';
import { reviewShot } from './support/screens';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

/**
 * why: the Playwright projects share one stub tenant, so each gets a registry
 * of its own.
 */
function registryFor(space: string): string {
  const digit = { 'desktop-light': '1', 'desktop-dark': '2', mobile: '3' }[space] ?? '4';
  return `acme${digit}.azurecr.io`;
}

/** why: the stub keeps rules across runs. */
async function removeRule(request: APIRequestContext, pattern: string): Promise<void> {
  const listed: { rules: { id: string; pattern: string }[] } = await (
    await request.get('/api/admin/code-services/rules')
  ).json();
  for (const rule of listed.rules.filter((row) => row.pattern === pattern)) {
    expect((await request.delete(`/api/admin/code-services/rules/${rule.id}`)).ok()).toBe(true);
  }
}

test.describe('code services', () => {
  test('the allow-list: seeded images, and a private registry added with a credential', async ({
    page,
    request,
    person: _person,
  }, testInfo) => {
    // why: the page manages the rules only while services are switched on.
    await prepareCodeHost(request);
    const registry = registryFor(testInfo.project.name);
    const shot = (name: string) =>
      reviewShot(page, {
        path: path.join(
          import.meta.dirname,
          '..',
          'test-results',
          'screens',
          testInfo.project.name,
          name
        ),
        fullPage: false,
      });
    await removeRule(page.request, registry);

    try {
      await page.goto(`/admin/code-services`);
      await expect(page.getByRole('heading', { level: 1, name: 'Code services' })).toBeVisible();
      const list = page.getByRole('list', { name: 'Allowed images' });
      /**
       * why: an exact match, because `acme.azurecr.io` is not
       * `acme.azurecr.io/platform/*`.
       */
      const rowFor = (pattern: string) =>
        list.locator('li').filter({ has: page.getByText(pattern, { exact: true }) });
      await expect(list.getByText('docker.io/library/postgres')).toBeVisible();
      await expect(list.getByText('mcr.microsoft.com/azure-storage/azurite')).toBeVisible();
      await expect(rowFor('docker.io/library/redis')).toContainText('repository');
      await shot('code-services-admin-list.png');

      await page.getByRole('button', { name: '+ New rule' }).click();
      await page.getByLabel('Rule', { exact: true }).fill(`${registry.toUpperCase()}/`);
      await page.getByLabel(/^Note/).fill('Our platform team’s registry');
      await page.getByLabel('Username').fill('sp-renkei-pull');
      await page.getByLabel('Secret').fill('super-secret-value');
      await shot('code-services-admin-new-registry.png');
      await page.getByRole('button', { name: 'Add rule' }).click();
      const registryRow = rowFor(registry);
      await expect(registryRow).toBeVisible();
      await expect(registryRow).toContainText('whole registry');
      await expect(registryRow).toContainText('Pulled as sp-renkei-pull');
      await expect(page.getByText('super-secret-value')).toHaveCount(0);
      await shot('code-services-admin-list-with-registry.png');

      await page.goto(`/admin`);
      await expect(
        page
          .getByRole('navigation', { name: 'Organization areas' })
          .getByRole('link', { name: 'Code services' })
      ).toBeVisible();

      await page.setViewportSize({ width: 390, height: 844 });
      await page.goto(`/admin/code-services`);
      await expect(page.getByRole('heading', { level: 1, name: 'Code services' })).toBeVisible();
      await expect(list.getByText('docker.io/library/postgres')).toBeVisible();
      await page.getByRole('button', { name: '+ New rule' }).click();
      await expect(page.getByLabel('Rule', { exact: true })).toBeVisible();
      const scrollWidth = await page.evaluate(() => document.documentElement.scrollWidth);
      expect(scrollWidth).toBeLessThanOrEqual(390);
      await shot('code-services-admin-mobile.png');
    } finally {
      await removeRule(page.request, registry);
    }
  });
});
