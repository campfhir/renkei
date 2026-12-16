/**
 * why: an artifact is found through the library's real search. Its file is
 * written by a chat turn whose stand-in model hands it over with a summary
 * and keywords (chat_write_file), as a chat's own model does.
 *
 * why: which result a query finds and where it points is
 * omni-search.model.test.ts's, matched there by lib/app-index.ts's own
 * matchPlaces.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { addStubModel, toolStep, removeModel, scripted } from './support/stub-model';
import { askAndWait, createChat } from './support/code-host';

// why: the stub model is staged by an operator.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

async function search(page: import('@playwright/test').Page, text: string) {
  const box = page.getByRole('searchbox', { name: 'Search Renkei' });
  await box.fill(text);
  return page.getByRole('listbox', { name: 'Results' });
}

test('dark mode lands on the appearance section, scrolled into view', async ({
  page,
  person: _person,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-light', 'A desktop check.');
  await page.goto('/agents');
  const results = await search(page, 'dark mode');
  await results.getByRole('option', { name: /Dark mode and appearance/ }).click();
  await expect(page).toHaveURL(/\/preferences\/appearance$/);
  await expect(page.locator('#appearance-heading')).toBeInViewport();
});

test('a connector is found by a product inside it and opens its card or the catalog', async ({
  page,
  person: _person,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-light', 'A desktop check.');
  await page.goto('/agents');
  const results = await search(page, 'sharepoint');
  const option = results.getByRole('option', { name: /Microsoft 365/ });
  await expect(option).toContainText('Connectors');
  await option.click();
  await expect(page).toHaveURL(/\/connectors\?find=sharepoint#connector-microsoft$/);
  // why: any of four pages is right. A connector already on the page is
  // scrolled to. One that is not is offered, by the card that connects it or
  // by the list searched for it. Where the organization offers this person
  // nothing, the page says so.
  const main = page.getByRole('main');
  const card = page.locator('#connector-microsoft');
  const offer = main.getByRole('button', { name: 'Connect Outlook' });
  const searchBox = main.getByRole('textbox', { name: 'Search connectors' });
  const nothing = main.getByText('Nothing is available to connect yet.');
  await expect(card.or(offer).or(searchBox).or(nothing).first()).toBeVisible();
  if (await card.count()) {
    await expect(card).toBeInViewport();
  } else if (await offer.count()) {
    await expect(offer).toBeInViewport();
  } else if (await searchBox.count()) {
    await expect(searchBox).toHaveValue('sharepoint');
  }
});

test('an artifact is found by a keyword in its summary, and the row shows the summary', async ({
  page,
  person: _person,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-light', 'A desktop check.');
  const tag = randomUUID().slice(0, 6);
  const summary =
    'Month-end ledger reconciliation: matches bank statements to posted journal entries.';
  const modelId = await addStubModel(page.request, `deep-search-${tag}`);
  try {
    // why: the keyword is only in the digest, not in the file name, so the
    // result can only come from the digest.
    const write = {
      filename: `deep-search-close-workbook-${tag}.csv`,
      content: 'account,amount\n4000,120.50\n',
      summary,
      keywords: ['reconciliation', 'general ledger'],
    };
    const chatId = await createChat(page.request, { llmModelId: modelId });
    await askAndWait(page.request, chatId, {
      text: scripted('Write up the close workbook.', [toolStep('chat_write_file', write)]),
      llmModelId: modelId,
    });
    await page.goto('/agents');
    const results = await search(page, 'reconciliation');
    const option = results.getByRole('option', { name: /deep-search-close-workbook/ });
    await expect(option).toBeVisible();
    await expect(option).toContainText('Month-end ledger reconciliation');
  } finally {
    await removeModel(page.request, modelId);
  }
});
