/**
 * The Library in a browser: the newest items are there on arrival, a
 * search lists documents with the words found marked, a press on one
 * opens the whole document in a dialog, and a kind chip narrows the list
 * and gives it back. With Jira connected, what Jira itself finds for the
 * words is listed under the index's results, each a link to it there.
 * Knowledge's old address leads here.
 *
 * What a row says of a document, the counts on each chip, the empty
 * states, what is sent and what a slow or broken tool leaves on the page
 * are app/(app)/library/search.model.test.ts.
 * The one searchable item is a note of the person's own, written the way a
 * note is written (the model calls knowledge_create_note in a chat) and
 * embedded by the organization's embedding provider: the stand-in model's
 * /embeddings (e2e/llm-stub.mjs), configured through the admin route and
 * left on.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { LLM_STUB_BASE_URL } from './constants';
import { createChat, send } from './support/chat';
import { connectJira } from './support/connectors';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted, toolStep } from './support/stub-model';
import { reviewShot } from './support/screens';

// Configuring the embedding provider and the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('a search lists documents, opens one in a dialog, and narrows by kind', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const title = `Laptop fix ${tag}`;
  const embeddings = await page.request.put('/api/admin/connectors/embeddings', {
    data: { baseUrl: LLM_STUB_BASE_URL, model: 'stub-embedding', apiKey: 'stub-key' },
  });
  expect(embeddings.ok(), await embeddings.text()).toBe(true);
  const modelId = await addStubModel(page.request, tag);

  try {
    const chatId = await createChat(page.request, { llmModelId: modelId, title: 'Keep a note' });
    // Writing a note acts, so the call asks first: allowed once, as the card would.
    await send(
      page.request,
      chatId,
      scripted('Note this down for me.', [
        toolStep('knowledge_create_note', {
          title,
          content: 'Re-enrolled the device and the VPN tunnel came back straight away.',
        }),
        { text: 'Noted.' },
      ]),
      modelId,
      { allow: true, timeout: 120_000 }
    );

    // The old address leads to the Library.
    await page.goto('/knowledge');
    await expect(page).toHaveURL(/\/library$/);
    await hydrated(page);
    const main = page.getByRole('main');
    const results = main.getByTestId('search-result');

    // On arrival: the newest items, with nothing searched for.
    await expect(results).toHaveCount(1);
    await expect(main.getByText('The 1 most recent item, newest first')).toBeVisible();
    await expect(results.first()).toContainText(title);
    await expect(results.first()).toContainText('My notes');

    // A search marks the words it found.
    await main.getByRole('textbox', { name: 'Search your library' }).fill('VPN tunnel');
    await main.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(main.getByText('1 result, best match first')).toBeVisible();
    await expect(results.first().locator('mark')).toHaveText(['VPN', 'tunnel']);
    await reviewShot(page, {
      path: `test-results/screens/${testInfo.project.name}/library-search-01-list.png`,
      fullPage: true,
    });

    // A press opens the whole document over the list; Escape gives the list back.
    await results.first().click();
    const dialog = page.getByRole('dialog', { name: title });
    await expect(dialog.getByText('Your own note.')).toBeVisible();
    await expect(dialog.getByText('came back straight away')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Ask about this' })).toBeVisible();
    await reviewShot(page, {
      path: `test-results/screens/${testInfo.project.name}/library-search-02-document.png`,
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // The Tickets tab narrows to Jira, which has nothing of this person's; All gives the note back.
    const tickets = main.getByRole('button', { name: /^Tickets/ });
    await tickets.click();
    await expect(tickets).toHaveAttribute('aria-pressed', 'true');
    await expect(main.getByText('No accessible results for those filters.')).toBeVisible();
    await main.getByRole('button', { name: 'All', exact: true }).click();
    await expect(results).toHaveCount(1);

    // A phone keeps the box, the filters and the row on the page.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(results.first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390
    );
    await reviewShot(page, {
      path: `test-results/screens/${testInfo.project.name}/library-search-03-phone.png`,
      fullPage: true,
    });
    // The longest kind's name on More, beside the date range, still fits the one line.
    await main.getByRole('button', { name: 'More' }).click();
    await main.getByRole('menuitem', { name: /^Messages/ }).click();
    await expect(main.getByRole('button', { name: 'Messages' })).toBeVisible();
    await expect(main.getByRole('combobox', { name: 'Date' })).toBeInViewport({ ratio: 1 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390
    );
    await reviewShot(page, {
      path: `test-results/screens/${testInfo.project.name}/library-search-04-phone-more.png`,
      fullPage: true,
    });
  } finally {
    await removeModel(page.request, modelId);
  }
});

test('what a connected Jira finds for the words is listed live, under the index’s results', async ({
  page,
  person: _person,
}) => {
  const embeddings = await page.request.put('/api/admin/connectors/embeddings', {
    data: { baseUrl: LLM_STUB_BASE_URL, model: 'stub-embedding', apiKey: 'stub-key' },
  });
  expect(embeddings.ok(), await embeddings.text()).toBe(true);
  await connectJira(page);

  await page.goto('/library');
  await hydrated(page);
  const main = page.getByRole('main');
  // Browsing the newest asks no tool.
  await expect(main.getByRole('region', { name: 'Live results' })).toHaveCount(0);

  const asked = page.waitForResponse(
    (response) => new URL(response.url()).pathname === '/api/library/live'
  );
  await main.getByRole('textbox', { name: 'Search your library' }).fill('printer queue');
  await main.getByRole('button', { name: 'Search', exact: true }).click();
  expect(new URL((await asked).url()).searchParams.get('q')).toBe('printer queue');

  const live = main.getByRole('region', { name: 'Live results' }).getByTestId('live-result');
  await expect(live).toHaveCount(1);
  await expect(live).toContainText('OPS-7 Runbook for printer queue');
  await expect(live).toContainText('Operations');
  await expect(live.getByRole('link')).toHaveAttribute('href', /\/browse\/OPS-7$/);

  // Narrowed to a kind no tool is asked for, the live results go.
  await main.getByRole('button', { name: 'More' }).click();
  await main.getByRole('menuitem', { name: /^Notes/ }).click();
  // More now says what narrows the list.
  await expect(main.getByRole('button', { name: 'Notes' })).toHaveAttribute(
    'aria-expanded',
    'false'
  );
  await expect(main.getByText('No accessible results for those filters.')).toBeVisible();
  await expect(main.getByRole('region', { name: 'Live results' })).toHaveCount(0);
});
