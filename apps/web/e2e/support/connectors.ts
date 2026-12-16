/**
 * invariant: PUT /api/connector-selections only takes a connector the org
 * offers the person, so an OAuth connector needs its admin config saved
 * before `addConnectors`.
 *
 * why: the admin connector routes have no DELETE, so a config a test made
 * is disabled again, the nearest the console comes to removing it.
 */

import { expect, type APIRequestContext, type Locator, type Page } from '@playwright/test';
import { hydrated } from './settle';
import { DEFAULT_ATLASSIAN_JSM_SCOPES, DEFAULT_ATLASSIAN_SCOPES } from '../../lib/atlassian-scopes';

/**
 * why: the Jira Service Management app's admin Save stores the defaults
 * alone when a save names no scopes, so every spec's save writes the
 * defaults.
 */
export const E2E_JSM_SCOPES = DEFAULT_ATLASSIAN_JSM_SCOPES;

/** invariant: every registration of a connector writes these, whoever saves it. */
const SHARED_SETTINGS: Record<string, Record<string, unknown>> = {
  'atlassian-jsm': { scopes: E2E_JSM_SCOPES },
};

export async function addConnectors(
  request: APIRequestContext,
  connectors: readonly string[]
): Promise<void> {
  for (const connector of connectors) {
    const response = await request.put('/api/connector-selections', { data: { connector } });
    expect(response.ok(), `add ${connector}: ${await response.text()}`).toBe(true);
  }
}

/** invariant: the admin page reads presence, never secrets. */
export async function connectorConfig(
  request: APIRequestContext,
  connector: string
): Promise<Record<string, unknown>> {
  const response = await request.get(`/api/admin/connectors/${connector}`);
  expect(response.ok(), `GET ${connector} config: ${await response.text()}`).toBe(true);
  const body: unknown = await response.json();
  return typeof body === 'object' && body !== null ? { ...body } : {};
}

export async function saveConnectorConfig(
  request: APIRequestContext,
  connector: string,
  data: Record<string, unknown>
): Promise<void> {
  const response = await request.put(`/api/admin/connectors/${connector}`, { data });
  expect(response.ok(), `PUT ${connector} config: ${await response.text()}`).toBe(true);
}

/**
 * why: the suite's app consents at once (fake OAuth,
 * packages/provider-grants/src/fake-oauth.ts): an authorize route's
 * redirect goes straight back to /api/oauth/callback with a fake code.
 * The code carries the authorization request the vendor would have been
 * sent, so a spec can still check what the app asked the vendor for
 * (client id, redirect URI, scopes, its consent page).
 */
export function fakeConsentRequest(location: string): URL {
  const callback = new URL(location);
  expect(callback.pathname, `not the app's own callback: ${location}`).toBe('/api/oauth/callback');
  const code = callback.searchParams.get('code') ?? '';
  const body = code.split('.')[1] ?? '';
  const consent: unknown = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
  const request =
    typeof consent === 'object' && consent !== null ? Reflect.get(consent, 'request') : null;
  expect(typeof request, `no request in the fake code of ${location}`).toBe('string');
  return new URL(String(request));
}

/**
 * invariant: ends on /connectors, with the grant stored as production
 * stores it.
 */
export async function connectThrough(page: Page, authorize: string): Promise<void> {
  await page.goto(authorize);
  await page.waitForURL(/\/connectors(\?|$)/, { timeout: 30_000 });
}

/**
 * invariant: an earlier registration's client id and the settings named in
 * `keep` are kept.
 *
 * why: connector configs are organization-wide and specs run side by
 * side, so a registration is switched on and left on, never off (as the
 * code hosts are, e2e/support/code-host.ts): another spec may be
 * connecting through it right now.
 */
export async function registerConnector(
  request: APIRequestContext,
  connector: string,
  data: Record<string, unknown>,
  keep: readonly string[] = []
): Promise<void> {
  const before = await connectorConfig(request, connector);
  const kept = Object.fromEntries(
    ['clientId', ...keep]
      .filter(
        (key) =>
          before.configured === true &&
          before[key] !== undefined &&
          before[key] !== null &&
          before[key] !== ''
      )
      .map((key) => [key, before[key]])
  );
  await saveConnectorConfig(request, connector, {
    ...data,
    ...SHARED_SETTINGS[connector],
    ...kept,
    enabled: true,
  });
}

/**
 * invariant: every spec writes this registration the same. A person
 * connects through it, and an organization account of Jira signs its
 * service account in through it.
 */
export async function registerJira(request: APIRequestContext): Promise<void> {
  await registerConnector(request, 'atlassian', {
    clientId: 'e2e-jira-client',
    clientSecret: 'e2e-jira-secret',
    scopes: `${DEFAULT_ATLASSIAN_SCOPES} write:board-scope:jira-software write:sprint:jira-software`,
  });
}

/**
 * invariant: registered on its default scopes. A person connects Outlook
 * and the rest through it, and an organization account of SharePoint signs
 * its service account in through it.
 */
export async function registerMicrosoft(request: APIRequestContext): Promise<void> {
  await registerConnector(
    request,
    'microsoft',
    {
      clientId: 'e2e-microsoft-client',
      clientSecret: 'e2e-microsoft-secret',
      directoryTenantId: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    },
    ['directoryTenantId']
  );
}

/**
 * why: every spec registers it with the same scopes (the defaults and the
 * board writes a sprint card acts with), since the registration is
 * organization-wide and left on.
 */
export async function connectJira(page: Page): Promise<void> {
  await registerJira(page.request);
  await addConnectors(page.request, ['jira']);
  await connectThrough(page, '/api/mcp/authorize');
}

export async function showDetails(page: Page, card: Locator): Promise<void> {
  await hydrated(page);
  await card.getByRole('button', { name: 'Show details' }).click();
  await expect(card.getByRole('button', { name: 'Hide details' })).toBeVisible();
}

/**
 * why: a row that needs setup starts open, so the details are opened only
 * when they are not already.
 */
export async function withDetails(page: Page, card: Locator): Promise<void> {
  await hydrated(page);
  await expect(card.getByRole('button', { name: /^(Show|Hide) details$/ })).toBeVisible();
  if (await card.getByRole('button', { name: 'Show details' }).isVisible()) {
    await showDetails(page, card);
  }
}
