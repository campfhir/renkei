/**
 * A message whose answer is lost on the way back: the server took it and
 * started the reply, but the page heard nothing (a dropped connection).
 * Send pressed again names the same send id (chat_turns.send_id), so the
 * server answers with the reply it already started and the message is
 * in the chat once. The rule is chat-thread.model.test.ts's (`sendIdFor`);
 * this walks it end to end.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { LLM_STUB_REPLY } from './constants';
import { createChat } from './support/chat';
import { hydrated } from './support/settle';
import { addStubModel, removeModel } from './support/stub-model';

// An operator puts the stub model on the roster.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('Send pressed again after a lost answer posts the message once', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await createChat(page.request, { llmModelId: modelId });
    const text = `Did this reach you, ${tag}?`;
    const sendIds: string[] = [];
    let lose = true;
    await page.route(`**/api/chat/chats/${chatId}/turns`, async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const body: unknown = route.request().postDataJSON();
      if (body && typeof body === 'object' && 'sendId' in body && typeof body.sendId === 'string') {
        sendIds.push(body.sendId);
      }
      if (!lose) return route.continue();
      // The request reaches the server; the answer never reaches the page.
      lose = false;
      await route.fetch();
      await route.abort('connectionreset');
    });

    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    const main = page.getByRole('main');
    const box = main.getByRole('textbox', { name: 'Message' }).filter({ visible: true });
    await box.fill(text);
    await box.press('Enter');
    await expect(main.getByText('Could not reach the server')).toBeVisible();

    // The person sends it again, as it was.
    if ((await box.inputValue()) !== text) await box.fill(text);
    await box.press('Enter');
    await expect(main.getByText(LLM_STUB_REPLY).filter({ visible: true })).toBeVisible({
      timeout: 30_000,
    });
    expect(sendIds).toHaveLength(2);
    expect(sendIds[0]).toBe(sendIds[1]);

    // The server has it once, and so does the page drawn from it.
    await page.unroute(`**/api/chat/chats/${chatId}/turns`);
    await page.reload();
    // (The chat's title is the message's words too: its heading is not counted.)
    await expect(main.getByRole('heading', { level: 1, name: text })).toBeVisible();
    await expect(main.getByRole('paragraph').filter({ hasText: text })).toHaveCount(1);
    await expect(main.getByText(LLM_STUB_REPLY).filter({ visible: true })).toHaveCount(1);
  } finally {
    await removeModel(page.request, modelId);
  }
});
