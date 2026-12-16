/**
 * why: the rules are tested in node, so this spec only walks the path:
 * - the form's defaults (a first CRM org is Production, not a sandbox;
 *   deleting and reassigning start off), the secret kept when blank, the
 *   summary lines and what Save sends: salesforce-form.model.test.ts
 *   beside app/(app)/admin/connectors/forms/salesforce-form.tsx;
 * - the save route's refusals (a login.salesforce.com address, two
 *   connectors on one org, a hidden field without its object), the stored
 *   origin, ceiling and kept-away lists, and removal:
 *   app/api/admin/connectors/salesforce/route.test.ts;
 * - the authorize redirect's query (the org's own My Domain, its consumer
 *   key, PKCE, the fixed scopes), a capability beyond the ceiling (400)
 *   and an unknown connector (503):
 *   app/api/salesforce/[connector]/authorize/route.test.ts;
 * - which orgs a list names once one is unticked (every one on until one
 *   is named, the last stays ticked): lib/connectors/instance-keys.test.ts,
 *   tools-dialog.model.test.ts and agent-builder.model.test.ts; that a call
 *   to an org left out is refused: lib/mcp-tools/salesforce/open-orgs.test.ts.
 *
 * invariant: nothing here reaches Salesforce. On the suite's app the consent
 * is the app's own fake OAuth (packages/provider-grants/src/fake-oauth.ts);
 * the delegate trades its code for a fake token set naming the sandbox's own
 * instance, and the callback stores the grant as production does.
 *
 * invariant: connector configs are organization-wide. The `salesforce` row
 * is this spec's alone on the server, its two orgs are removed again through
 * the route's own DELETE ?key= before and after, and the flow runs once, in
 * desktop-light. The empty list it starts from is the config's GET answered
 * empty at the browser edge.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { createAgent } from './support/agents';
import { createChat, send } from './support/chat';
import { createPerson, signIn } from './support/person';
import { addConnectors, showDetails, withDetails } from './support/connectors';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted } from './support/stub-model';
import { openToolsDialog } from './support/tools-dialog';
import { test, expect } from './fixtures';
import { reviewShot, SCREENS } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const PRODUCTION = 'acme-e2e.my.salesforce.com';
const UAT = 'acme-e2e--uat.sandbox.my.salesforce.com';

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

const CONFIG = '/api/admin/connectors/salesforce';

async function removeOwnOrgs(page: Page): Promise<void> {
  const response = await page.request.get(CONFIG);
  expect(response.ok()).toBe(true);
  const { connectors }: { connectors: StoredOrg[] } = await response.json();
  for (const org of connectors) {
    if (org.myDomain === `https://${PRODUCTION}` || org.myDomain === `https://${UAT}`) {
      const removed = await page.request.delete(`${CONFIG}?key=${encodeURIComponent(org.key)}`);
      expect(removed.ok()).toBe(true);
    }
  }
}

test.beforeEach(async ({ page, person: _person }, testInfo) => {
  test.skip(
    testInfo.project.name !== 'desktop-light',
    'The salesforce connector config is organization-wide: one writer, the dark theme as a screenshot.'
  );
  await removeOwnOrgs(page);
});

test.afterEach(async ({ page, person: _person }, testInfo) => {
  if (testInfo.project.name === 'desktop-light') await removeOwnOrgs(page);
});

test('salesforce: one connector per org — register, narrow a sandbox’s connect, connect', async ({
  page,
  browser,
  request,
  person: _person,
}, testInfo) => {
  test.setTimeout(300_000);

  await page.route(`**${CONFIG}`, (route) =>
    route.request().method() === 'GET'
      ? route.fulfill({
          json: { connector: 'salesforce', configured: false, enabled: false, connectors: [] },
        })
      : route.fallback()
  );
  await page.goto('/admin/connectors/salesforce');
  await expect(page.getByRole('heading', { name: 'Salesforce', level: 1 })).toBeVisible();
  const form = page.locator('[data-coach="admin-connector-form"]');
  await expect(form.getByText('No Salesforce connectors yet.')).toBeVisible();
  await page.waitForLoadState('networkidle');
  await page.unroute(`**${CONFIG}`);
  await form.getByRole('button', { name: 'Add your production org' }).click();
  await form.locator('#salesforce-new-domain').fill(`https://${PRODUCTION}/lightning/page/home`);
  await form.locator('#salesforce-new-client-id').fill('e2e-sf-client');
  await form.locator('#salesforce-new-client-secret').fill('e2e-sf-secret');
  // why: the switch goes back on so every run leaves this org as it started.
  const count = form.getByTestId('tool-count');
  await expect(count).toHaveText(/^\d+ of \d+ on$/);
  const before = (await count.textContent()) ?? '';
  await form.getByRole('button', { name: 'Records tools' }).click();
  const query = form.getByRole('checkbox', { name: 'salesforce_query', exact: true });
  await query.uncheck();
  await expect(count).not.toHaveText(before);
  await query.check();
  await expect(count).toHaveText(before);
  const [saved] = await Promise.all([
    page.waitForRequest((request) => request.url().endsWith(CONFIG) && request.method() === 'PUT'),
    form.getByRole('button', { name: 'Save' }).click(),
  ]);

  const off: string[] = saved.postDataJSON().disabledTools;
  expect(off).not.toContain('salesforce_query');
  expect(off).toContain('salesforce_delete_records_preview');
  await expect(form.getByRole('heading', { name: 'Salesforce · Production' })).toBeVisible({
    timeout: 30_000,
  });

  await expect(form.getByText(`https://${PRODUCTION}`, { exact: true })).toBeVisible();

  const added = await page.request.put(CONFIG, {
    data: {
      name: 'UAT',
      myDomain: UAT,
      sandbox: true,
      clientId: 'e2e-uat-client',
      clientSecret: 'e2e-uat-secret',
      enabled: true,
      scopes: 'sf-records-read sf-records-write sf-reports',
      excludedObjects: 'Case_Note__c',
      excludedFields: 'Contact.Diagnosis__c',
      hideRestricted: true,
    },
  });
  expect(added.ok()).toBe(true);
  await page.reload();
  await expect(form.getByRole('heading', { name: 'Salesforce · UAT' })).toBeVisible();
  await shot(page, testInfo, 'salesforce-01-registered');
  await form.getByRole('button', { name: 'Edit UAT' }).click();
  await expect(form.locator('#salesforce-uat-excluded-objects')).toHaveValue('Case_Note__c');
  await shot(page, testInfo, 'salesforce-01b-kept-away');
  await form.getByRole('button', { name: 'Cancel' }).click();

  await addConnectors(page.request, ['salesforce:production', 'salesforce:uat']);
  const cards = page.locator('[data-coach="card-salesforce"]').filter({ visible: true });
  // why: no polling here: the connectors page's config cache is a minute in
  // production and zero in the suite (e2e/server-env.ts).
  await page.goto('/connectors');
  await expect(cards).toHaveCount(2);
  const production = cards.filter({
    has: page.getByRole('heading', { name: /Salesforce · Production/ }),
  });
  const uat = cards.filter({ has: page.getByRole('heading', { name: /Salesforce · UAT/ }) });
  await expect(production.getByText('Not connected')).toBeVisible();
  await expect(production.getByText(PRODUCTION)).toBeVisible();
  await expect(production.getByText('Sandbox', { exact: true })).toHaveCount(0);
  await expect(uat.getByText('Sandbox', { exact: true })).toBeVisible();
  await expect(uat.getByText(UAT)).toBeVisible();

  await uat.getByText(/What Renkei may do/).click();

  await expect(uat.getByRole('checkbox', { name: /Delete records/ })).toHaveCount(0);
  const connect = uat.getByRole('link', { name: 'Connect Salesforce · UAT' });
  await expect(connect).toHaveAttribute('href', /sf-records-write/);
  await uat.getByRole('checkbox', { name: /Create and update records/ }).uncheck();
  await expect(connect).not.toHaveAttribute('href', /sf-records-write/);
  await shot(page, testInfo, 'salesforce-02-narrowed');
  if (SCREENS) {
    await page.emulateMedia({ colorScheme: 'dark' });
    await shot(page, testInfo, 'salesforce-02-narrowed-dark');
    await page.emulateMedia({ colorScheme: 'light' });
  }

  await connect.click();
  await page.waitForURL(/\/connectors(\?|$)/, { timeout: 30_000 });
  await expect(uat.getByText('Connected', { exact: true })).toBeVisible();
  await showDetails(page, uat);

  await expect(uat.getByText(/Salesforce user [0-9a-f]{6}/)).toBeVisible();
  await expect(uat.getByText(/\(fake-[0-9a-f]{8}@example\.com\)/)).toBeVisible();

  await expect(uat.getByText(/2 permissions/)).toBeVisible();
  await expect(production.getByText('Not connected')).toBeVisible();
  await shot(page, testInfo, 'salesforce-03-connected');

  await production.getByText(/What Renkei may do/).click();
  await production.getByRole('link', { name: 'Connect Salesforce · Production' }).click();
  await page.waitForURL(/\/connectors(\?|$)/, { timeout: 30_000 });
  await expect(production.getByText('Connected', { exact: true })).toBeVisible();

  const tag = randomUUID().slice(0, 6);
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await createChat(page.request, { llmModelId: modelId, title: `One org ${tag}` });
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    await openToolsDialog(page, () =>
      page.getByRole('button', { name: 'Tools', exact: true }).click()
    );
    const dialog = page.getByRole('dialog', { name: 'Tools' });
    const saved = () =>
      page.waitForResponse(
        (response) =>
          response.request().method() === 'PATCH' &&
          new URL(response.url()).pathname === `/api/chat/chats/${chatId}`
      );
    let stored = saved();
    await dialog
      .getByRole('checkbox', { name: /^Salesforce\b/ })
      .first()
      .check();
    await stored;

    const uatBox = dialog.getByRole('checkbox', { name: /UAT/ });
    await expect(uatBox).toBeChecked();
    stored = saved();
    await uatBox.uncheck();
    await stored;
    await shot(page, testInfo, 'salesforce-03b-chat-one-org');
    const chat: { chat: { toolConfig: { connectors: string[] } | null } } = await (
      await page.request.get(`/api/chat/chats/${chatId}`)
    ).json();
    expect(chat.chat.toolConfig?.connectors).toContain('salesforce');
    expect(chat.chat.toolConfig?.connectors).toContain('salesforce:production');
    expect(chat.chat.toolConfig?.connectors).not.toContain('salesforce:uat');

    const agentId = await createAgent(page.request, {
      name: `One org bot ${tag}`,
      instructions: '## Goal\n\nLook up the record named in the request.',
      tools: ['salesforce_get_record'],
      enabled: false,
    });
    await page.goto(`/agents/${agentId}?tab=may`);
    await hydrated(page);
    const servers = page.getByRole('region', { name: 'Servers, orgs and accounts' });
    await expect(servers.getByRole('checkbox', { name: /Production/ })).toBeChecked();

    const kept = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/agents/${agentId}`) && response.request().method() === 'PUT'
    );
    await servers.getByRole('checkbox', { name: /UAT/ }).uncheck();
    expect((await kept).ok()).toBe(true);
    await expect(servers.getByRole('checkbox', { name: /UAT/ })).not.toBeChecked();
    await shot(page, testInfo, 'salesforce-03c-agent-one-org');
    const agent: { agent: { connectorInstances: string[] } } = await (
      await page.request.get(`/api/agents/${agentId}`)
    ).json();
    expect(agent.agent.connectorInstances).toEqual(['salesforce:production']);

    // why: another admin signs the organization's account in. This one is
    // already connected to UAT as themself, and a person's own account is
    // refused as the organization's.
    const colleague = await createPerson(request);
    const admin = await createPerson(request, { roles: ['renkei-user', 'renkei-operator'] });
    const adminContext = await browser.newContext({ reducedMotion: 'reduce' });
    const theirContext = await browser.newContext({ reducedMotion: 'reduce' });
    let accountId: unknown = null;
    try {
      await signIn(adminContext, admin);
      const adminPage = await adminContext.newPage();
      const created = await adminPage.request.post('/api/admin/organization-accounts', {
        data: {
          product: 'salesforce',
          connectorKey: 'uat',
          name: `UAT robot ${tag}`,
          ceiling: 'read',
          subjects: [colleague.subject],
          groups: [],
        },
      });
      expect(created.ok(), await created.text()).toBe(true);
      accountId = (await created.json()).account?.id;
      await adminPage.goto(`/api/admin/organization-accounts/${accountId}/authorize`);
      await adminPage.waitForURL(/\/admin\/organization-accounts$/, { timeout: 60_000 });
      await expect(
        adminPage
          .getByRole('main')
          .getByRole('listitem')
          .filter({ hasText: `UAT robot ${tag}` })
      ).toContainText('Signed in as');

      await signIn(theirContext, colleague);
      const theirs = await theirContext.newPage();
      const theirChat = await createChat(theirs.request, {
        llmModelId: modelId,
        toolConfig: { connectors: ['salesforce'] },
      });
      const view = await send(
        theirs.request,
        theirChat,
        scripted('Which Salesforce orgs do I have?', [
          { text: 'Looking.', tools: [{ name: 'salesforce_list_orgs', input: {} }] },
          { text: 'Those are your orgs.' },
        ]),
        modelId,
        { allow: true, timeout: 120_000 }
      );
      const answer = JSON.stringify(view.messages);
      expect(answer).toMatch(/UAT \(org: \\+"uat\\+"\)[^\n]*connected as[^\n]*may sf-records-read/);
      expect(answer).not.toContain('sf-records-write');
    } finally {
      if (typeof accountId === 'string') {
        await adminContext.request.delete(`/api/admin/organization-accounts/${accountId}`);
      }
      await adminContext.close();
      await theirContext.close();
    }
  } finally {
    await removeModel(page.request, modelId);
  }

  await page.goto('/connectors');
  await withDetails(page, uat);
  await uat.getByRole('button', { name: 'Disconnect Salesforce · UAT' }).click();
  await expect(uat.getByText(/Your other Salesforce connections are not affected/)).toBeVisible();
  await uat.getByRole('button', { name: 'Yes, disconnect' }).click();
  await expect(uat.getByText('Not connected')).toBeVisible({ timeout: 30_000 });
  await page.reload();
  await expect(uat.getByText('Not connected')).toBeVisible();

  await page.setViewportSize(MOBILE_VIEWPORT);
  await expect(uat.getByRole('heading', { name: /Salesforce · UAT/ })).toBeVisible();
  await expect(uat.getByRole('link', { name: 'Connect Salesforce · UAT' })).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, testInfo, 'salesforce-04-mobile');

  await page.goto('/admin/connectors/salesforce');
  await expect(form.getByRole('heading', { name: 'Salesforce · UAT' })).toBeVisible();
  const overflowAdmin = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflowAdmin).toBeLessThanOrEqual(0);
  await shot(page, testInfo, 'salesforce-05-admin-mobile');
});
