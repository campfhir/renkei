/**
 * why: everyday Jira stays connected beside Jira Administration the whole
 * time, because its connected panel once took the whole page down: a
 * server-rendered card handing a function to a client component.
 *
 * why: the admin form's rules (which boxes start ticked, what Save sends,
 * how a stored secret reads) are
 * app/(app)/admin/connectors/forms/app-registration-form.model.test.ts's;
 * what the save route stores, and that GET never shows the secret, are
 * app/api/admin/connectors/atlassian-admin/route.test.ts's.
 *
 * invariant: nothing here reaches Atlassian. The consent is the app's own
 * fake OAuth (packages/provider-grants/src/fake-oauth.ts), whose code
 * carries the request Atlassian would have been sent (read with
 * `fakeConsentRequest`).
 *
 * invariant: the connector configs are organization-wide, one row each for
 * the whole server, so the flow runs once, in desktop-light. The Jira
 * Administration ceiling it narrows is put back afterwards; both
 * registrations are left on, since the Jira administration specs beside
 * this one connect through them.
 */

import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import {
  addConnectors,
  connectorConfig,
  connectJira,
  fakeConsentRequest,
  saveConnectorConfig,
  withDetails,
} from './support/connectors';
import { test, expect } from './fixtures';
import { reviewShot, SCREENS } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const MOBILE_VIEWPORT = { width: 390, height: 844 };

test.use({ roles: ['renkei-user', 'renkei-operator'] });

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, `${name}.png`),
    fullPage: true,
  });
}

test('jira administration: register the app, connect with narrowed classic scopes', async ({
  page,
  person: _person,
}, testInfo) => {
  test.skip(
    testInfo.project.name !== 'desktop-light',
    'The connector config is organization-wide: one writer, the dark theme as a screenshot.'
  );
  const before = await connectorConfig(page.request, 'atlassian-admin');
  try {
    await connectJira(page);

    await page.goto(`/admin/connectors/atlassian-admin`);
    await expect(
      page.getByRole('heading', { name: 'Jira Administration', level: 1 })
    ).toBeVisible();
    const form = page.locator('[data-coach="admin-connector-form"]');
    // why: a built app can hold a hidden copy of the form while the page streams
    // in (AGENTS.md, "Pitfalls"): the one on screen is the one meant.
    await expect(
      form.getByText('Atlassian (Jira Administration)').filter({ visible: true })
    ).toBeVisible();
    // why: the classic-scope setup note is the one thing an operator must not miss.
    await expect(form.getByText(/Classic scopes/)).toBeVisible();
    await expect(form.getByText('Site configuration')).toBeVisible();
    // why: the registration is the organization's, so every spec writes it the
    // same, with the whole ceiling. What a held-back box does to the picker is
    // lib/atlassian-scopes.test.ts's.
    await saveConnectorConfig(page.request, 'atlassian-admin', {
      clientId: 'e2e-admin-client',
      clientSecret: 'e2e-admin-secret',
      enabled: true,
      scopes:
        'read:jira-user read:jira-work manage:jira-configuration manage:jira-project offline_access',
    });
    await page.reload();
    await expect(form.getByLabel('Client secret')).toHaveAttribute(
      'placeholder',
      'Stored — leave blank to keep'
    );
    await shot(page, testInfo, 'jira-admin-01-registered');

    await addConnectors(page.request, ['jira-admin']);
    await page.goto(`/connectors`);
    const jiraPanel = page.locator('[data-coach="card-jira"]').filter({ visible: true });
    await expect(jiraPanel.getByText('Connected', { exact: true })).toBeVisible();
    await withDetails(page, jiraPanel);
    await expect(jiraPanel.getByRole('button', { name: 'Disconnect Jira' })).toBeVisible();
    const panel = page.locator('[data-coach="card-jira-admin"]').filter({ visible: true });
    await expect(panel.getByRole('heading', { name: 'Jira Administration' })).toBeVisible();
    await expect(panel.getByText('Not connected')).toBeVisible();

    await panel.getByText(/What Renkei may do/).click();
    const connect = panel.getByRole('link', { name: 'Connect Jira Administration' });
    await expect(connect).toHaveAttribute('href', /manage%3Ajira-configuration/);
    await panel.getByRole('checkbox', { name: /Site configuration/ }).uncheck();
    await expect(connect).not.toHaveAttribute('href', /manage%3Ajira-configuration/);
    await panel.getByRole('checkbox', { name: /Space screens/ }).uncheck();
    await expect(connect).not.toHaveAttribute('href', /manage%3Ajira-project/);
    await shot(page, testInfo, 'jira-admin-02-narrowed');
    if (SCREENS) {
      await page.emulateMedia({ colorScheme: 'dark' });
      await shot(page, testInfo, 'jira-admin-02-narrowed-dark');
      await page.emulateMedia({ colorScheme: 'light' });
    }

    const href = await connect.getAttribute('href');
    expect(href).toMatch(new RegExp(`^/api/atlassian-admin/authorize`));
    const authorize = await page.request.get(href ?? '', { maxRedirects: 0 });
    expect([302, 307]).toContain(authorize.status());
    const consent = fakeConsentRequest(authorize.headers()['location'] ?? '');
    expect(consent.origin + consent.pathname).toBe('https://auth.atlassian.com/authorize');
    expect(consent.searchParams.get('client_id')).toBe('e2e-admin-client');
    expect(consent.searchParams.get('scope')?.split(' ').sort()).toEqual(
      ['offline_access', 'read:jira-user', 'read:jira-work'].sort()
    );

    // why: a granular scope, because no Jira administration ceiling holds one.
    const widened = await page.request.get(
      `/api/atlassian-admin/authorize?scopes=read:jira-work+read:issue:jira`,
      { maxRedirects: 0 }
    );
    expect(widened.status()).toBe(400);

    await connect.click();
    await page.waitForURL(/\/connectors(\?|$)/, { timeout: 30_000 });
    await expect(panel).toHaveCount(1);
    await withDetails(page, panel);
    await expect(panel.getByText('Connected as')).toBeVisible();

    await expect(panel.getByText(/Atlassian user [0-9a-f]{6}/)).toBeVisible();
    await shot(page, testInfo, 'jira-admin-03-connected');

    await panel.getByRole('button', { name: 'Disconnect Jira Administration' }).click();
    await expect(panel.getByText(/Your Jira connection is not affected/)).toBeVisible();
    await panel.getByRole('button', { name: 'Yes, disconnect' }).click();
    await expect(panel.getByText('Not connected')).toBeVisible({ timeout: 30_000 });
    // invariant: separate apps, separate grants: everyday Jira is still connected.
    await page.reload();
    await expect(panel.getByText('Not connected')).toBeVisible();
    await expect(jiraPanel.getByText('Connected', { exact: true })).toBeVisible();

    await page.setViewportSize(MOBILE_VIEWPORT);
    await expect(panel.getByRole('heading', { name: 'Jira Administration' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Connect Jira Administration' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await shot(page, testInfo, 'jira-admin-04-mobile');
  } finally {
    const after = await connectorConfig(page.request, 'atlassian-admin');
    // why: nothing to put back when the test stopped before it saved one.
    if (after.configured === true)
      await saveConnectorConfig(page.request, 'atlassian-admin', {
        clientId: before.configured === true ? before.clientId : after.clientId,
        enabled: true,
        ...(typeof before.scopes === 'string' ? { scopes: before.scopes } : {}),
      });
  }
});
