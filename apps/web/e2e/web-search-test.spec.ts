/**
 * The web-search connector's "Test search", end to end: the configuration
 * saved through the admin form's own route, pointed at the sandbox stub's
 * stand-in Responses API (e2e/sandbox-stub.mjs), then a query typed on the
 * connector page, the search run on the real server, and its answer drawn
 * — and a refused key drawn as a failure with the endpoint it went to.
 *
 * The panel's rules (when it runs, the summary line, the warnings, a hint
 * per failure) are web-search-test.model.test.ts's; the route's are its
 * route.test.ts. The connector is org-wide: it is saved switched off, so
 * `web_search` registers for no other spec's chat, and one test writes it
 * in both states in turn so no two tests race over the row.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { SANDBOX_STUB_URL } from './constants';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

const URL = '/api/admin/connectors/web-search';

test('an operator runs a test search from the connector page and sees the answer, then a refused key', async ({
  page,
  person: _person,
}, testInfo) => {
  const save = async (apiKey: string) => {
    const saved = await page.request.put(URL, {
      data: {
        baseUrl: `${SANDBOX_STUB_URL}/openai/v1`,
        model: 'e2e-web-search',
        apiKey,
        enabled: false,
      },
    });
    expect(saved.ok(), await saved.text()).toBe(true);
  };
  const query = `${testInfo.project.name}-${randomUUID().slice(0, 6)} latest news`;

  await save('e2e-web-search-key');
  await page.goto(`/admin/connectors/web-search`);
  const panel = page.getByRole('region', { name: 'Test search' });
  await expect(panel.getByLabel('Test search')).toBeEnabled();
  await hydrated(page);

  await panel.getByLabel('Test search').fill(query);
  const answered = page.waitForResponse(`**${URL}/test`);
  await panel.getByRole('button', { name: 'Run test search' }).click();
  expect((await answered).status()).toBe(200);

  const result = panel.getByRole('region', { name: 'Test search result' });
  await expect(result.getByText(/^Searched the web · 1 citation · 1 query · /)).toBeVisible();
  await expect(result.getByText(`Stub search result for: ${query}`)).toBeVisible();
  await expect(result.getByRole('link', { name: 'Stub source' })).toHaveAttribute(
    'href',
    'https://example.org/stub-source'
  );
  await expect(result.getByText(/switched off/)).toBeVisible();

  await save('bad-key');
  const refused = page.waitForResponse(`**${URL}/test`);
  await panel.getByRole('button', { name: 'Run test search' }).click();
  expect((await refused).status()).toBe(502);
  const failure = panel.getByRole('alert');
  await expect(
    failure.getByText('Web-search endpoint 401: Access denied due to invalid subscription key.')
  ).toBeVisible();
  await expect(failure.getByText(/re-enter the API key/)).toBeVisible();
  await expect(failure.getByText(`${SANDBOX_STUB_URL}/openai/v1/responses`)).toBeVisible();
  await expect(result).toBeHidden();
});
