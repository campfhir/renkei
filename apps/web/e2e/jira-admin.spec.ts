/**
 * Jira Administration, end to end in a browser: the fifth Atlassian app's
 * admin page renders on the real server; the registration is staged
 * through the admin save route the form calls, with the org holding its
 * newest box back; a person finds its card on the connectors page,
 * narrows its classic scopes in the live picker, and the authorize route
 * turns that into a consent request carrying exactly those scopes — and
 * refuses a scope the org held back. Then the person connects for real
 * and disconnects again, without touching their everyday Jira, which is
 * connected alongside it the whole time (and whose connected panel once
 * took the whole page down: a server-rendered card handing a function to
 * a client component).
 *
 * Where the admin form's rules went: which boxes start ticked, what Save
 * sends (the ceiling without a held-back box, offline_access always in, a
 * blank secret kept) and how a stored secret reads are
 * app/(app)/admin/connectors/forms/app-registration-form.model.test.ts;
 * what the save route stores and that GET never shows the secret are
 * app/api/admin/connectors/atlassian-admin/route.test.ts.
 *
 * Nothing here reaches Atlassian: on the suite's app the consent is the
 * app's own fake OAuth (packages/provider-grants/src/fake-oauth.ts), whose
 * code carries the request Atlassian would have been sent (read with
 * `fakeConsentRequest`); the delegate trades it for a fake token set, and
 * the callback stores the grant as production does.
 *
 * The connector configs are organization-wide (one row each for the whole
 * server): the flow runs once, in desktop-light, with the dark theme as an
 * `emulateMedia` screenshot in a review run (`E2E_SCREENS`). The Jira
 * Administration ceiling it narrows is put back afterwards; both
 * registrations are left on, since the Jira administration specs beside
 * this one connect through them.
 *
 * Pinned Chromium; "mobile" is a resized viewport, per AGENTS.md.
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
    // Everyday Jira, the first Atlassian app, registered and connected first.
    await connectJira(page);

    // --- The operator's page renders; the registration is staged through its route. ---
    await page.goto(`/admin/connectors/atlassian-admin`);
    await expect(
      page.getByRole('heading', { name: 'Jira Administration', level: 1 })
    ).toBeVisible();
    const form = page.locator('[data-coach="admin-connector-form"]');
    // A built app can hold a hidden copy of the form while the page streams
    // in (AGENTS.md, "Pitfalls"): the one on screen is the one meant.
    await expect(
      form.getByText('Atlassian (Jira Administration)').filter({ visible: true })
    ).toBeVisible();
    // The classic-scope setup note is the one thing an operator must not miss.
    await expect(form.getByText(/Classic scopes/)).toBeVisible();
    await expect(form.getByText('Site configuration')).toBeVisible();
    // What the form's Save sends, with the whole ceiling: the registration
    // is the organization's, and the Jira administration specs beside this
    // one connect through it (e2e/support/jira-admin.ts), so every spec
    // writes it the same. What a held-back box does to the picker is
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

    // --- The person connects it from its card. ---
    await addConnectors(page.request, ['jira-admin']);
    await page.goto(`/connectors`);
    const jiraPanel = page.locator('[data-coach="card-jira"]').filter({ visible: true });
    await expect(jiraPanel.getByText('Connected', { exact: true })).toBeVisible();
    await withDetails(page, jiraPanel);
    await expect(jiraPanel.getByRole('button', { name: 'Disconnect Jira' })).toBeVisible();
    const panel = page.locator('[data-coach="card-jira-admin"]').filter({ visible: true });
    await expect(panel.getByRole('heading', { name: 'Jira Administration' })).toBeVisible();
    await expect(panel.getByText('Not connected')).toBeVisible();

    // The live picker narrows the classic scopes before any round trip:
    // leaving out site configuration and the space settings drops their
    // scopes from the authorize link.
    await panel.getByText(/What Renkei may do/).click();
    const connect = panel.getByRole('link', { name: 'Connect Jira Administration' });
    await expect(connect).toHaveAttribute('href', /manage%3Ajira-configuration/);
    await panel.getByRole('checkbox', { name: /Site configuration/ }).uncheck();
    await expect(connect).not.toHaveAttribute('href', /manage%3Ajira-configuration/);
    await panel.getByRole('checkbox', { name: /Space components, versions and screens/ }).uncheck();
    await expect(connect).not.toHaveAttribute('href', /manage%3Ajira-project/);
    await shot(page, testInfo, 'jira-admin-02-narrowed');
    if (SCREENS) {
      await page.emulateMedia({ colorScheme: 'dark' });
      await shot(page, testInfo, 'jira-admin-02-narrowed-dark');
      await page.emulateMedia({ colorScheme: 'light' });
    }

    // The authorize route turns the narrowed choice into Atlassian's consent
    // request — read with redirects off, from the fake consent's code.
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

    // A scope beyond the org's ceiling is refused, not silently dropped:
    // a granular one, which no Jira administration ceiling holds.
    const widened = await page.request.get(
      `/api/atlassian-admin/authorize?scopes=read:jira-work+read:issue:jira`,
      { maxRedirects: 0 }
    );
    expect(widened.status()).toBe(400);

    // --- Connected through the card's own link, then the real disconnect. ---
    await connect.click();
    await page.waitForURL(/\/connectors(\?|$)/, { timeout: 30_000 });
    await expect(panel).toHaveCount(1);
    await withDetails(page, panel);
    await expect(panel.getByText('Connected as')).toBeVisible();
    // The fake Atlassian account, the same one everyday Jira connected as.
    await expect(panel.getByText(/Atlassian user [0-9a-f]{6}/)).toBeVisible();
    await shot(page, testInfo, 'jira-admin-03-connected');

    await panel.getByRole('button', { name: 'Disconnect Jira Administration' }).click();
    await expect(panel.getByText(/Your Jira connection is not affected/)).toBeVisible();
    await panel.getByRole('button', { name: 'Yes, disconnect' }).click();
    await expect(panel.getByText('Not connected')).toBeVisible({ timeout: 30_000 });
    // Separate apps, separate grants: everyday Jira is still connected.
    await page.reload();
    await expect(panel.getByText('Not connected')).toBeVisible();
    await expect(jiraPanel.getByText('Connected', { exact: true })).toBeVisible();

    // Mobile: a resized Chromium viewport, not a device descriptor.
    await page.setViewportSize(MOBILE_VIEWPORT);
    await expect(panel.getByRole('heading', { name: 'Jira Administration' })).toBeVisible();
    await expect(panel.getByRole('link', { name: 'Connect Jira Administration' })).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await shot(page, testInfo, 'jira-admin-04-mobile');
  } finally {
    // Its ceiling as it was (the whole default one when none was saved),
    // and on: the Jira administration specs beside this one connect
    // through the same registration (e2e/support/jira-admin.ts).
    const after = await connectorConfig(page.request, 'atlassian-admin');
    // Nothing to put back when the test stopped before it saved one.
    if (after.configured === true)
      await saveConnectorConfig(page.request, 'atlassian-admin', {
        clientId: before.configured === true ? before.clientId : after.clientId,
        enabled: true,
        ...(typeof before.scopes === 'string' ? { scopes: before.scopes } : {}),
      });
  }
});
