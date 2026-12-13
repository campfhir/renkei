/**
 * Microsoft Fabric, end to end in a browser: the operator's page renders
 * on the real server; the registration is staged through the admin route
 * its form calls; the authorize route asks Microsoft for Fabric's own
 * scopes and nothing of Graph; the person connects for real from the
 * Fabric card. Fabric has no page of its own: the card carries no link
 * and the menu no row; its tools do the reading. A phone-width pass
 * closes it.
 *
 * Where the rules went: following an operation and reporting its end
 * once is packages/connector-fabric/src/operations.test.ts; the
 * notification when nobody watches is apps/worker's
 * health/fabric-operations.test.ts; the tools are
 * lib/mcp-tools/fabric/tools.test.ts.
 *
 * Fabric is the sandbox stub's stand-in (e2e/sandbox-stub.mjs,
 * handleFabric, reached through FABRIC_API_BASE_URL). The connect flow is
 * the suite's fake OAuth. The Fabric registration is organization-wide
 * and only this spec writes it; it is switched on and left on, as every
 * registration is.
 */

import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import {
  addConnectors,
  connectThrough,
  fakeConsentRequest,
  registerConnector,
  withDetails,
} from './support/connectors';
import { test, expect } from './fixtures';
import { reviewShot } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const DIRECTORY_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, `${name}.png`),
    fullPage: true,
  });
}

test('fabric: register, connect from the card, and no page of its own', async ({
  page,
  person: _person,
}, testInfo) => {
  // --- The operator's page renders; the registration is staged through its route. ---
  await page.goto('/admin/connectors/fabric');
  await expect(page.getByRole('heading', { name: 'Microsoft Fabric', level: 1 })).toBeVisible();
  const form = page.locator('[data-coach="admin-connector-form"]');
  // Read-only: changes go through CI, so nothing that changes a workspace is offered.
  await expect(
    form.getByRole('checkbox', { name: 'fabric_get_notebook_definition' })
  ).toBeVisible();
  await expect(form.getByRole('checkbox', { name: /^Create and change workspaces/ })).toHaveCount(
    0
  );
  await registerConnector(
    page.request,
    'fabric',
    {
      clientId: 'e2e-fabric-client',
      clientSecret: 'e2e-fabric-secret',
      directoryTenantId: DIRECTORY_ID,
    },
    ['directoryTenantId']
  );

  // --- Fabric's own scopes go to Microsoft, and no Graph scope with them. ---
  await addConnectors(page.request, ['fabric']);
  const authorize = await page.request.get('/api/fabric/authorize', { maxRedirects: 0 });
  expect([302, 307]).toContain(authorize.status());
  const consent = fakeConsentRequest(authorize.headers()['location'] ?? '');
  expect(consent.origin + consent.pathname).toBe(
    `https://login.microsoftonline.com/${DIRECTORY_ID}/oauth2/v2.0/authorize`
  );
  const scopes = consent.searchParams.get('scope')?.split(' ') ?? [];
  expect(scopes).toContain('https://api.fabric.microsoft.com/Notebook.ReadWrite.All');
  expect(scopes).not.toContain('User.Read');

  // --- Connected from its card; Fabric has no page, so no menu row and no link. ---
  await connectThrough(page, '/api/fabric/authorize');
  const card = page.locator('[data-coach="card-fabric"]').filter({ visible: true });
  await withDetails(page, card);
  await expect(card.getByText('Connected as')).toBeVisible();
  await expect(card.getByRole('link', { name: 'Open Fabric' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Account menu' }).click();
  await expect(page.getByRole('menuitem', { name: 'Fabric', exact: true })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await shot(page, testInfo, 'fabric-01-connected');

  // --- Phone width: nothing scrolls sideways. ---
  await page.setViewportSize(MOBILE_VIEWPORT);
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, testInfo, 'fabric-02-mobile');
});
