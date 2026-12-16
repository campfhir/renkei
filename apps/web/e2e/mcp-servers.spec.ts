/**
 * invariant: nothing between the browser and the stand-in server
 * (mcp-stub.mjs, with its own OAuth) is mocked: the real web app and the
 * delegate the suite's server runs in-process.
 *
 * why: what the servers' routes answer is theirs to test, on Postgres
 * (app/api/admin/mcp-servers/route.test.ts,
 * app/api/mcp-servers/[serverId]/tools/route.test.ts). The SSE transport
 * and its list_changed notice are
 * packages/connector-mcp/src/client.test.ts's. What the Connectors card
 * shows is app/(app)/connectors/mcp-server-card.model.test.ts's; the admin
 * form's rules are app/(app)/admin/mcp/server-manager.model.test.ts's.
 *
 * invariant: `mcp_servers` and the model roster are organization-wide, so
 * the servers carry distinctive `e2e_` prefixes and the model a tag, and
 * both are removed through the console's own DELETE routes afterwards.
 *
 * why: the stub keeps its own state (registrations, tokens, calls) and is
 * reset at the start of each test, so the tests run one at a time, in
 * desktop-light only.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { addStubModel, toolStep, scripted } from './support/stub-model';
import { LLM_STUB_REPLY } from './constants';
import { addConnectors } from './support/connectors';
import { hydrated } from './support/settle';
import { openToolsDialog } from './support/tools-dialog';
import { reviewShot } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const STUB = 'http://127.0.0.1:8093';
/** vendor: `next dev` compiles a route on its first hit. */
const COLD = { timeout: 30_000 };

const SERVER_NAME = 'E2E Acme Docs';
const SLUG = 'e2e_acme_docs';
const KEY = `mcp-${SLUG}`;
const SHARED_NAME = 'E2E Shared Claims';
const SHARED_SLUG = 'e2e_shared_claims';
const CLIENT_NAME = 'E2E Client Claims';
const CLIENT_SLUG = 'e2e_client_claims';
const CONTEXT =
  'Insurance policies and claims for the Acme carrier. Use it to look up a policy or file a claim.';

test.use({ roles: ['renkei-user', 'renkei-operator'] });
test.describe.configure({ mode: 'serial' });

// eslint-disable-next-line no-empty-pattern
test.beforeEach(async ({}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-light', 'The stub is one server: one project.');
  await fetch(`${STUB}/__reset`);
});

test.afterEach(async ({ page, person: _person }, testInfo) => {
  if (testInfo.project.name !== 'desktop-light') return;
  const listed: { servers: { id: string; slug: string }[] } = await (
    await page.request.get('/api/admin/mcp-servers')
  ).json();
  for (const server of listed.servers.filter((row) => row.slug.startsWith('e2e_'))) {
    expect((await page.request.delete(`/api/admin/mcp-servers/${server.id}`)).ok()).toBe(true);
  }
});

async function serverIdOf(page: Page, slug: string): Promise<string> {
  const listed: { servers: { id: string; slug: string }[] } = await (
    await page.request.get('/api/admin/mcp-servers')
  ).json();
  const id = listed.servers.find((row) => row.slug === slug)?.id;
  if (!id) throw new Error(`no server ${slug}`);
  return id;
}

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, `${name}.png`),
    fullPage: true,
  });
}

async function stubState(): Promise<{
  registrations: number;
  tokensIssued: number;
  clientTokens: number;
  calls: { name: string; args: Record<string, unknown>; who: string }[];
}> {
  return (await fetch(`${STUB}/__state`)).json();
}

async function adminAddsTheServer(page: Page, testInfo: TestInfo) {
  await page.goto('/admin/mcp');
  await expect(page.getByRole('heading', { name: 'MCP servers' })).toBeVisible();
  await hydrated(page);
  await page.getByRole('button', { name: '+ Add MCP server' }).click();
  await page.getByLabel('Name', { exact: true }).fill(SERVER_NAME);
  await page.getByLabel('Server URL', { exact: true }).fill(`${STUB}/mcp`);
  await page.getByLabel(/^Context/).fill(CONTEXT);
  await shot(page, testInfo, 'mcp-01-admin-form');
  await page.getByRole('button', { name: 'Add server' }).click();
  const row = page
    .getByTestId('mcp-server-list')
    .getByRole('listitem')
    .filter({ hasText: SERVER_NAME });
  await expect(row).toBeVisible();
  await expect(row.getByText(`${SLUG}__*`)).toBeVisible();
  await expect(row.getByText(CONTEXT)).toBeVisible();
  return row;
}

test('an admin lists a server, a person connects it through the server’s own sign-in, and chat finds and calls its tools @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(240_000);
  const modelId = await addStubModel(page.request, `mcp-${randomUUID().slice(0, 6)}`);
  try {
    const row = await adminAddsTheServer(page, testInfo);
    // why: the save is followed by a check; nobody has to press it.
    await expect(row.getByText(/Reachable — signs in at http:\/\/127\.0\.0\.1:8093/)).toBeVisible(
      COLD
    );

    await expect(row.getByText(/Renkei has a client registered there/)).toBeVisible();
    // why: once per deployment. The registration outlives the server row, so a
    // run after an earlier one on the same server finds it made already.
    const registered = (await stubState()).registrations;
    expect(registered).toBeLessThanOrEqual(1);
    await shot(page, testInfo, 'mcp-02-admin-checked');

    await page.goto('/connectors');
    await hydrated(page);
    await expect(page.getByRole('main').getByTestId(`mcp-server-${SLUG}`)).toHaveCount(0);
    const offers = page.getByRole('main').getByRole('region', { name: /you can connect$/ });
    await offers.getByRole('textbox', { name: 'Search connectors' }).fill('acme docs');
    const offered = offers.getByRole('listitem').filter({ hasText: SERVER_NAME });
    await expect(offered).toHaveCount(1);
    await expect(offered.getByText(CONTEXT)).toBeVisible();
    await shot(page, testInfo, 'mcp-03a-add-connector');
    await offered.getByRole('button', { name: `Connect ${SERVER_NAME}` }).click();

    const card = page.getByRole('main').getByTestId(`mcp-server-${SLUG}`);
    await expect(card.getByRole('heading', { name: SERVER_NAME })).toBeVisible();
    await expect(card.getByText(CONTEXT)).toBeVisible();
    await expect(card.getByText('connected')).toHaveCount(0);
    await shot(page, testInfo, 'mcp-03-connect');
    await card.getByRole('link', { name: 'Connect' }).click();
    // why: the wait spans the whole round trip: authorize → delegate prepare
    // (registers Renkei) → stub /authorize → /api/oauth/callback → delegate
    // exchange + commit → tool list → back.
    await page.waitForURL('**/connectors', COLD);
    const connected = page.getByRole('main').getByTestId(`mcp-server-${SLUG}`);
    await expect(connected.getByText('connected')).toBeVisible();
    await expect(connected.getByRole('button', { name: 'Tools (2)' })).toBeVisible();
    const afterConnect = await stubState();
    // invariant: the registration from the admin's check is reused, not repeated.
    expect(afterConnect.registrations).toBe(registered);
    expect(afterConnect.tokensIssued).toBe(1);

    await connected.getByRole('button', { name: 'Tools (2)' }).click();
    await expect(connected.getByText(`${SLUG}__lookup_policy`)).toBeVisible();
    await expect(connected.getByText(`${SLUG}__file_claim`)).toBeVisible();
    await expect(connected.getByText('Look up an insurance policy by number.')).toBeVisible();
    await shot(page, testInfo, 'mcp-04-connected-tools');

    // why: the watch opened when the person connected, so when the server
    // announces a change the cached list follows with nobody pressing Refresh.
    const serverId = await serverIdOf(page, SLUG);
    await fetch(`${STUB}/__tools`, { method: 'POST' });
    await expect
      .poll(
        async () => {
          const answer = await page.request.get(`/api/mcp-servers/${serverId}/tools`);
          return (await answer.json()).tools.length;
        },
        { timeout: 30_000 }
      )
      .toBe(3);
    await page.reload();
    await expect(
      page
        .getByRole('main')
        .getByTestId(`mcp-server-${SLUG}`)
        .getByRole('button', { name: 'Tools (3)' })
    ).toBeVisible();
    await shot(page, testInfo, 'mcp-04b-list-changed');
    await fetch(`${STUB}/__reset`);

    await page.goto('/agents/new/full');
    const picker = page.getByRole('region', { name: 'Tools' });
    await picker.getByRole('textbox', { name: 'Search tools' }).fill('lookup');
    await expect(picker.getByText(`${SLUG} (MCP server)`)).toBeVisible();
    const lookup = picker.getByRole('checkbox', { name: 'lookup_policy' });
    await expect(lookup).toBeVisible();
    await expect(picker.getByRole('checkbox', { name: 'file_claim' })).toHaveCount(0);
    await lookup.check();
    await expect(picker.getByTestId('tool-count')).toContainText('1 of at most');
    await shot(page, testInfo, 'mcp-04c-agent-builder');

    const created = await page.request.post('/api/chat/chats', { data: { llmModelId: modelId } });
    expect(created.status(), await created.text()).toBe(201);
    const { chatId } = await created.json();
    const renamed = await page.request.patch(`/api/chat/chats/${chatId}`, {
      data: { title: 'Look up a policy' },
    });
    expect(renamed.ok()).toBe(true);
    await page.goto(`/chat/${chatId}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Look up a policy' })).toBeVisible(
      COLD
    );

    await openToolsDialog(page, () =>
      page.getByRole('button', { name: 'Tools', exact: true }).click()
    );
    const tools = page.getByRole('dialog', { name: 'Tools' });
    const pick = tools.getByRole('checkbox', { name: new RegExp(SERVER_NAME) });
    await expect(pick).not.toBeChecked();
    const pinned = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/chat/chats/${chatId}`) &&
        response.request().method() === 'PATCH'
    );
    await pick.check();
    expect((await pinned).ok()).toBe(true);
    await shot(page, testInfo, 'mcp-04d-chat-tools');
    await tools.getByRole('button', { name: 'Close' }).click();

    const box = page.getByRole('textbox', { name: 'Message' });
    await box.fill(
      scripted('Which tools handle claims?', [
        toolStep('find_tools', { query: 'insurance claims' }),
      ])
    );
    await box.press('Enter');
    await expect(page.getByText(LLM_STUB_REPLY).first()).toBeVisible();
    // why: the tool result is folded in the thread; it is in the page all the same.
    const found = page.locator('pre.chat-pre').filter({ hasText: `About ${SERVER_NAME}` });
    await expect(found.first()).toBeAttached();
    await expect(found.first()).toContainText(CONTEXT);
    await expect(found.first()).toContainText(`${SLUG}__lookup_policy`);
    await expect(found.first()).toContainText(`${SLUG}__file_claim`);
    await shot(page, testInfo, 'mcp-05-chat-found');

    await box.fill(
      scripted('Look up P-1001.', [toolStep(`${SLUG}__lookup_policy`, { policyNumber: 'P-1001' })])
    );
    await box.press('Enter');
    await expect.poll(async () => (await stubState()).calls.length, { timeout: 30_000 }).toBe(1);
    const made = (await stubState()).calls[0];
    expect(made).toMatchObject({ name: 'lookup_policy', args: { policyNumber: 'P-1001' } });
    expect(made.who).toMatch(/^stub-client-/);

    await box.fill(
      scripted('File a hail claim.', [
        toolStep(`${SLUG}__file_claim`, { policyNumber: 'P-1001', summary: 'Hail' }),
      ])
    );
    await box.press('Enter');
    const ask = page.getByRole('group', { name: 'Permission needed' });
    await expect(ask).toBeVisible();
    expect((await stubState()).calls.length).toBe(1);
    await ask.getByRole('button', { name: 'Allow once' }).click();
    await expect.poll(async () => (await stubState()).calls.length, { timeout: 30_000 }).toBe(2);
    expect((await stubState()).calls[1].name).toBe('file_claim');
    await shot(page, testInfo, 'mcp-06-chat-act');

    await page.goto('/connectors');
    const again = page.getByRole('main').getByTestId(`mcp-server-${SLUG}`);
    await again.getByRole('button', { name: 'Refresh tools' }).click();
    // why: the server is back to two tools, and the list is refreshed from it.
    await expect(again.getByRole('listitem')).toHaveCount(2);
    await again.getByRole('button', { name: 'Disconnect' }).click();
    await expect(again.getByRole('link', { name: 'Connect' })).toBeVisible();
    await expect(again.getByText('connected')).toHaveCount(0);
    await shot(page, testInfo, 'mcp-07-disconnected');
  } finally {
    expect((await page.request.delete(`/api/admin/llm-models/${modelId}`)).ok()).toBe(true);
  }
});

test('the admin list and the connect card at phone width', async ({
  page,
  person: _person,
}, testInfo) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  await adminAddsTheServer(page, testInfo);
  await shot(page, testInfo, 'mcp-08-admin-mobile');

  await addConnectors(page.request, [KEY]);
  await page.goto('/connectors');
  const card = page.getByRole('main').getByTestId(`mcp-server-${SLUG}`);
  await expect(card.getByRole('link', { name: 'Connect' })).toBeVisible();

  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
  await shot(page, testInfo, 'mcp-09-connect-mobile');
});

test('a server on the organization’s API key: nobody signs in, and whoever adds it has its tools', async ({
  page,
  person: _person,
}, testInfo) => {
  await page.goto('/admin/mcp');
  await hydrated(page);
  await page.getByRole('button', { name: '+ Add MCP server' }).click();
  await page.getByLabel('Name', { exact: true }).fill(SHARED_NAME);
  await page.getByLabel('Server URL', { exact: true }).fill(`${STUB}/key/mcp`);
  await page.getByLabel(/^Sign-in/).selectOption('org');
  await page.getByLabel(/^Credential/).selectOption('header');
  await page.getByLabel('Header name', { exact: true }).fill('X-API-Key');

  await page.getByLabel('API key', { exact: true }).fill('not-the-key');
  await page.getByRole('button', { name: 'Add server' }).click();
  const row = page
    .getByTestId('mcp-server-list')
    .getByRole('listitem')
    .filter({ hasText: SHARED_NAME });
  await expect(row.getByText('organization account')).toBeVisible();
  await expect(
    row.getByText(/Its tools could not be listed: The server refused the organization’s credential/)
  ).toBeVisible(COLD);

  await row.getByRole('button', { name: 'Edit' }).click();
  await page.getByLabel(/^API key/).fill('e2e-organization-key');
  await shot(page, testInfo, 'mcp-10-admin-org-key');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(row.getByText(/It lists 2 tools: lookup_policy, file_claim\./)).toBeVisible(COLD);

  const serverId = await serverIdOf(page, SHARED_SLUG);
  await page.goto('/connectors');
  await expect(page.getByRole('main').getByTestId(`mcp-server-${SHARED_SLUG}`)).toHaveCount(0);
  await addConnectors(page.request, [`mcp-${SHARED_SLUG}`]);
  await page.reload();

  const card = page.getByRole('main').getByTestId(`mcp-server-${SHARED_SLUG}`);
  await expect(card.getByText('organization account')).toBeVisible();
  await expect(card.getByRole('link', { name: 'Connect' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Disconnect' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Tools (2)' })).toBeVisible(COLD);
  const listed = await page.request.get(`/api/mcp-servers/${serverId}/tools`);
  expect((await listed.json()).tools).toHaveLength(2);

  expect((await stubState()).tokensIssued).toBe(0);
  await shot(page, testInfo, 'mcp-11-org-key-card');
});

test('a server on OAuth client credentials: Renkei gets its own token, and the check lists the tools', async ({
  page,
  person: _person,
}, testInfo) => {
  await page.goto('/admin/mcp');
  await hydrated(page);
  await page.getByRole('button', { name: '+ Add MCP server' }).click();
  await page.getByLabel('Name', { exact: true }).fill(CLIENT_NAME);
  await page.getByLabel('Server URL', { exact: true }).fill(`${STUB}/mcp`);
  await page.getByLabel(/^Sign-in/).selectOption('org');
  await page.getByLabel(/^Credential/).selectOption('client');
  // why: the client ID and secret are the credential, so Save waits for both.
  await expect(page.getByRole('button', { name: 'Add server' })).toBeDisabled();
  await page.getByLabel('Client ID', { exact: true }).fill('e2e-organization-client');
  await page.getByLabel(/^Client secret/).fill('e2e-organization-secret');
  await shot(page, testInfo, 'mcp-12-admin-client-credentials');
  await page.getByRole('button', { name: 'Add server' }).click();

  const row = page
    .getByTestId('mcp-server-list')
    .getByRole('listitem')
    .filter({ hasText: CLIENT_NAME });
  await expect(
    row.getByText(/Renkei gets its own token at http:\/\/127\.0\.0\.1:8093/)
  ).toBeVisible(COLD);
  await expect(row.getByText(/It lists 2 tools: lookup_policy, file_claim\./)).toBeVisible();
  await expect(row.getByText('organization account')).toBeVisible();
  expect((await stubState()).clientTokens).toBe(1);

  await addConnectors(page.request, [`mcp-${CLIENT_SLUG}`]);
  await page.goto('/connectors');
  const card = page.getByRole('main').getByTestId(`mcp-server-${CLIENT_SLUG}`);
  await expect(card.getByText('organization account')).toBeVisible();
  await expect(card.getByRole('link', { name: 'Connect' })).toHaveCount(0);
  await expect(card.getByRole('button', { name: 'Tools (2)' })).toBeVisible(COLD);
  // invariant: the token from the check is kept and used again, not asked for per person.
  expect((await stubState()).clientTokens).toBe(1);
  await shot(page, testInfo, 'mcp-13-client-credentials-card');
});
