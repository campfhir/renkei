/**
 * why: the rules are elsewhere. Which tools a grant's scopes register and
 * what each tells the model is lib/mcp-tools/powerbi/tools.test.ts's;
 * reading a report's file and a DAX answer is packages/connector-powerbi's
 * tests; the scope catalog is lib/powerbi-scopes.test.ts's; the save route
 * is app/api/admin/connectors/powerbi/route.test.ts's.
 *
 * why: Power BI is the sandbox stub's stand-in (e2e/sandbox-stub.mjs,
 * handlePowerBi, reached through POWERBI_API_BASE_URL): one workspace, the
 * same for everyone. The connect flow is the suite's fake OAuth.
 *
 * invariant: the Power BI registration is organization-wide and only this
 * spec writes it; it is switched on and left on, as every registration is.
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Page, TestInfo } from '@playwright/test';
import {
  addConnectors,
  connectThrough,
  fakeConsentRequest,
  registerConnector,
  showDetails,
} from './support/connectors';
import { createChat, readChat } from './support/chat';
import { addStubModel, removeModel, scripted, toolStep } from './support/stub-model';
import { hydrated, pointerReaches } from './support/settle';
import { test, expect } from './fixtures';
import { reviewShot } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const DIRECTORY_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
const ANSWER = 'Revenue is filtered to the North region: 1,250,000.';

const RESOURCE = 'https://analysis.windows.net/powerbi/api/';
/**
 * invariant: the ceiling this spec registers is everything, a model's data
 * included.
 */
const SCOPES = [
  ...[
    'Workspace.Read.All',
    'Report.Read.All',
    'Report.ReadWrite.All',
    'Dashboard.Read.All',
    'App.Read.All',
    'Dataset.Read.All',
  ].map((name) => `${RESOURCE}${name}`),
  'openid',
  'profile',
  'email',
  'offline_access',
].join(' ');

test.use({ roles: ['renkei-user', 'renkei-operator'] });

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, `${name}.png`),
    fullPage: true,
  });
}

test('power bi: connect, then a chat reads a report’s filters and queries its model', async ({
  page,
  person: _person,
}, testInfo) => {
  await page.goto('/admin/connectors/powerbi');
  await expect(page.getByRole('heading', { name: 'Power BI', level: 1 })).toBeVisible();
  await hydrated(page);
  const form = page.locator('[data-coach="admin-connector-form"]');
  // invariant: everything on, a model's data included. The registration is
  // the organization's, and every run of this spec leaves it the same.
  for (const group of ['Reports', 'Dashboards', 'Apps', 'Semantic models']) {
    await form.getByRole('checkbox', { name: group, exact: true }).check();
  }
  const needed = form.getByTestId('scopes-needed');
  await expect(needed).toContainText('Dataset.Read.All');
  await expect(needed).toContainText('Renkei only reads with it.');

  const layout = form.getByRole('checkbox', { name: 'powerbi_get_report_layout' });
  await layout.uncheck();
  await expect(needed).not.toContainText('Report.ReadWrite.All');
  await form.getByRole('button', { name: 'powerbi_get_report_layout' }).click();
  const dialog = page.getByRole('dialog', { name: 'powerbi_get_report_layout' });
  await expect(dialog).toContainText('Report.ReadWrite.All');
  await expect(dialog).toContainText('only this tool needs it');
  await dialog.getByRole('button', { name: 'Turn this tool on' }).click();
  await dialog.getByRole('button', { name: 'Close', exact: true }).last().click();
  await expect(layout).toBeChecked();
  await expect(needed).toContainText('Report.ReadWrite.All');
  await shot(page, testInfo, 'powerbi-01-admin');

  await form.getByLabel('Client ID').fill('e2e-powerbi-client');
  await form.getByLabel('Directory (tenant) ID').fill(DIRECTORY_ID);
  const secret = form.getByLabel('Client secret');
  if ((await secret.getAttribute('required')) !== null) await secret.fill('e2e-powerbi-secret');
  const put = (path: string) =>
    page.waitForResponse(
      (response) => response.url().endsWith(path) && response.request().method() === 'PUT'
    );
  const [save, tools] = await Promise.all([
    put('/api/admin/connectors/powerbi'),
    put('/api/admin/connector-tools/powerbi'),
    form.getByRole('button', { name: 'Save', exact: true }).click(),
  ]);
  expect(save.status()).toBe(200);
  expect(save.request().postDataJSON().scopes.split(' ')).toContain(`${RESOURCE}Dataset.Read.All`);
  expect(tools.status()).toBe(200);
  expect(tools.request().postDataJSON()).toEqual({ disabledTools: [] });
  await expect(form.getByText('Saved', { exact: true })).toBeVisible();

  await registerConnector(
    page.request,
    'powerbi',
    {
      clientId: 'e2e-powerbi-client',
      clientSecret: 'e2e-powerbi-secret',
      directoryTenantId: DIRECTORY_ID,
      scopes: SCOPES,
    },
    ['directoryTenantId']
  );

  await addConnectors(page.request, ['powerbi']);
  const authorize = await page.request.get('/api/powerbi/authorize', { maxRedirects: 0 });
  expect([302, 307]).toContain(authorize.status());
  const consent = fakeConsentRequest(authorize.headers()['location'] ?? '');
  expect(consent.origin + consent.pathname).toBe(
    `https://login.microsoftonline.com/${DIRECTORY_ID}/oauth2/v2.0/authorize`
  );
  const scopes = consent.searchParams.get('scope')?.split(' ') ?? [];
  expect(scopes).toContain(`${RESOURCE}Report.Read.All`);
  expect(scopes).not.toContain('User.Read');

  await connectThrough(page, '/api/powerbi/authorize');
  const card = page.locator('[data-coach="card-powerbi"]').filter({ visible: true });
  await showDetails(page, card);
  await expect(card.getByText('Connected as')).toBeVisible();
  await expect(card.getByRole('button', { name: 'Disconnect Power BI' })).toBeVisible();
  await shot(page, testInfo, 'powerbi-02-connected');

  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await createChat(page.request, {
      llmModelId: modelId,
      title: `Revenue filters ${tag}`,
      toolConfig: { connectors: ['powerbi'] },
    });
    await page.goto(`/chat/${chatId}`);
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.fill(
      scripted('What filters are on the Revenue report, and what does it show?', [
        toolStep('powerbi_get_report_layout', { workspace: 'Finance', report: 'Revenue' }),
        toolStep('powerbi_query_semantic_model', {
          workspace: 'Finance',
          model: 'Sales model',
          query: 'EVALUATE SUMMARIZECOLUMNS(\'Sales\'[Region], "Total Revenue", [Total Revenue])',
        }),
        toolStep('powerbi_show_visual', {
          workspace: 'Finance',
          model: 'Sales model',
          query: 'EVALUATE SUMMARIZECOLUMNS(\'Sales\'[Region], "Total Revenue", [Total Revenue])',
          kind: 'bar',
          title: 'Revenue by region',
        }),
        { text: ANSWER },
      ])
    );
    await box.press('Enter');
    await expect(page.getByText(ANSWER).filter({ visible: true })).toBeVisible();
    await shot(page, testInfo, 'powerbi-03-chat');

    const { messages } = await readChat(page.request, chatId);
    const thread = JSON.stringify(messages);
    expect(thread).toContain('Sales[Region] — Sales[Region] is \\"North\\" [Categorical]');
    expect(thread).toContain('Values: Sales[Total Revenue]');
    expect(thread).toContain('| North | 1250000 |');

    const visual = page.frameLocator('figure iframe[title="Revenue by region"]:visible');
    const north = visual.getByRole('button', { name: 'Total Revenue, North: 1,250,000' });
    await expect(north).toBeVisible();
    await expect(visual.getByText(/^Power BI · Sales model in Finance · read /)).toBeVisible();
    await shot(page, testInfo, 'powerbi-05-visual');

    await pointerReaches(page, north);
    await north.click();
    // why: the button has just appeared inside the frame and made the card
    // taller, so it may be below the fold of a thread that is not following. It
    // is brought into view, then waited on until a press reaches it.
    const ask = visual.getByRole('button', { name: 'Ask about this' });
    await ask.scrollIntoViewIfNeeded();
    await pointerReaches(page, ask);
    await ask.click();
    await expect(box).toHaveValue('In “Revenue by region”, tell me more about North.');
  } finally {
    await removeModel(page.request, modelId);
  }

  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.goto('/connectors');
  await showDetails(page, card);
  await expect(card.getByText('Connected as')).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, testInfo, 'powerbi-04-mobile');
});
