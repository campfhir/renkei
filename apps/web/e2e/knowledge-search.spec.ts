/**
 * why: what a row says of a document, the counts beside each source, the
 * empty states and what is sent are
 * app/(app)/knowledge/search.model.test.ts's.
 *
 * invariant: the one searchable item is a note of the person's own, written
 * the way a note is written (the model calls knowledge_create_note in a
 * chat) and embedded by the organization's embedding provider: the stand-in
 * model's /embeddings (e2e/llm-stub.mjs), configured through the admin
 * route and left on.
 */
import { randomUUID } from 'node:crypto';
import { expect, test } from './fixtures';
import { LLM_STUB_BASE_URL } from './constants';
import { createChat, send } from './support/chat';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted, toolStep } from './support/stub-model';
import { reviewShot } from './support/screens';

// why: configuring the embedding provider and the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('a search lists documents, opens one in a dialog, and narrows by source', async ({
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
    // why: writing a note acts, so the call asks first: allowed once, as the card would.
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

    await page.goto('/knowledge');
    await hydrated(page);
    const main = page.getByRole('main');
    const results = main.getByTestId('search-result');

    await expect(results).toHaveCount(1);
    await expect(main.getByText('The 1 most recent item, newest first')).toBeVisible();
    await expect(results.first()).toContainText(title);
    await expect(results.first()).toContainText('My notes');

    await main.getByRole('textbox', { name: 'Search knowledge' }).fill('VPN tunnel');
    await main.getByRole('button', { name: 'Search', exact: true }).click();
    await expect(main.getByText('1 result, best match first')).toBeVisible();
    await expect(results.first().locator('mark')).toHaveText(['VPN', 'tunnel']);
    await reviewShot(page, {
      path: `test-results/screens/${testInfo.project.name}/knowledge-search-01-list.png`,
      fullPage: true,
    });

    await results.first().click();
    const dialog = page.getByRole('dialog', { name: title });
    await expect(dialog.getByText('Your own note.')).toBeVisible();
    await expect(dialog.getByText('came back straight away')).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Ask about this' })).toBeVisible();
    await reviewShot(page, {
      path: `test-results/screens/${testInfo.project.name}/knowledge-search-02-document.png`,
    });
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    // why: Jira is the source to narrow to because it has nothing of this person's.
    const box = main.getByRole('combobox', { name: 'Sources' });
    await box.click();
    await main.getByRole('checkbox', { name: /^Jira/ }).check();
    await expect(main.getByText('No accessible results for those filters.')).toBeVisible();
    await page.keyboard.press('Escape');
    await main.getByRole('button', { name: 'Remove Jira' }).click();
    await expect(results).toHaveCount(1);

    await page.setViewportSize({ width: 390, height: 844 });
    await expect(results.first()).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      390
    );
    await reviewShot(page, {
      path: `test-results/screens/${testInfo.project.name}/knowledge-search-03-phone.png`,
      fullPage: true,
    });
  } finally {
    await removeModel(page.request, modelId);
  }
});
