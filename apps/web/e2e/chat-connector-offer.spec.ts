/**
 * A chat that needs a connector the person has not connected offers it in
 * a card: Connect goes to the vendor's consent and comes back to the chat
 * with the connector on, there and in the person's default for new chats,
 * and Continue tells the model. The card's rules are
 * connector-offer-card.model.test.ts's; this is the one path end to end.
 */

import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { isRecord } from '@renkei/guards';
import { test, expect } from './fixtures';
import { LLM_STUB_REPLY } from './constants';
import { createChat } from './support/chat';
import { registerMicrosoft } from './support/connectors';
import { reviewShot } from './support/screens';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted, toolStep } from './support/stub-model';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

const composer = (page: Page) => page.getByLabel('Message').filter({ visible: true });

let modelId = '';
let chatId = '';

test.beforeEach(async ({ page, person: _person }, testInfo) => {
  await registerMicrosoft(page.request);
  modelId = await addStubModel(
    page.request,
    `${testInfo.project.name}-${randomUUID().slice(0, 6)}`
  );
  chatId = await createChat(page.request, { llmModelId: modelId });
});

test.afterEach(async ({ page }) => {
  await removeModel(page.request, modelId);
});

test('a chat offers a connector, and connecting it comes back with it on', async ({
  page,
}, testInfo) => {
  await page.goto(`/chat/${chatId}`);
  await hydrated(page);
  await expect(composer(page)).toBeVisible();
  await composer(page).fill(
    scripted('What is on my calendar today?', [
      toolStep('chat_offer_connectors', { connectors: ['microsoft'] }),
    ])
  );
  await page.getByRole('button', { name: 'Send' }).filter({ visible: true }).click();

  // The card is drawn in the thread, and the turn is over.
  const card = page.getByRole('region', { name: 'Connect to continue' });
  const connect = card.getByRole('button', { name: 'Connect' });
  await expect(connect).toBeVisible({ timeout: 60_000 });
  await expect(card.getByRole('button', { name: 'Continue' })).toHaveCount(0);
  await reviewShot(page, { path: `test-results/chat-connect-offer-${testInfo.project.name}.png` });

  // It fits a phone.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(connect).toBeInViewport();
  const box = await card.boundingBox();
  expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
  await page.setViewportSize({ width: 1440, height: 900 });

  // The fake consent answers at once; the callback comes back to this chat.
  await connect.click();
  await page.waitForURL((url) => url.pathname === `/chat/${chatId}` && !url.search, {
    timeout: 30_000,
  });
  await expect(page.getByText('Microsoft 365 is connected.')).toBeVisible();

  // It is on in this chat and in the person's default for new ones.
  const tools: unknown = await (await page.request.get(`/api/chat/chats/${chatId}/tools`)).json();
  const rows = isRecord(tools) && Array.isArray(tools.connectors) ? tools.connectors : [];
  expect(rows.find((row) => isRecord(row) && row.key === 'microsoft')).toMatchObject({ on: true });
  const defaults: unknown = await (await page.request.get('/api/chat/tools')).json();
  expect(defaults).toMatchObject({
    userDefault: { connectors: expect.arrayContaining(['microsoft']) },
  });

  // The card says so, and Continue tells the model, which was waiting.
  await hydrated(page);
  await expect(card.getByText('On', { exact: true })).toBeVisible();
  await expect(card.getByRole('button', { name: 'Connect' })).toHaveCount(0);
  await reviewShot(page, { path: `test-results/chat-connect-on-${testInfo.project.name}.png` });
  await card.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByText(LLM_STUB_REPLY).first()).toBeVisible({ timeout: 60_000 });
  await expect(card.getByRole('button', { name: 'Continue' })).toHaveCount(0);
});
