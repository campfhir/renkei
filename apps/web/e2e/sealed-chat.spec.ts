/**
 * why: the chat is written the way the app writes one, through the chat's
 * own routes, so the reply is really sealed under the chat's key by the turn
 * engine and really opened through the in-process delegate.
 *
 * why: the roster is everybody's, so the model is tagged, named on the chat
 * and removed again afterwards.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { LLM_STUB_REPLY } from './constants';
import { addStubModel, removeModel } from './support/stub-model';

const QUESTION = 'What slipped out of the OPS sprint?';

// why: adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('a sealed chat opens for its enrolled owner @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const title = `Sprint retro prep ${tag}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const created = await page.request.post('/api/chat/chats', {
      data: { llmModelId: modelId },
    });
    expect(created.status(), await created.text()).toBe(201);
    const { chatId } = await created.json();
    const renamed = await page.request.patch(`/api/chat/chats/${chatId}`, { data: { title } });
    expect(renamed.ok(), await renamed.text()).toBe(true);
    const asked = await page.request.post(`/api/chat/chats/${chatId}/turns`, {
      data: { text: QUESTION, llmModelId: modelId },
    });
    expect(asked.status(), await asked.text()).toBe(202);

    // why: a built app can hold a second, hidden copy of the thread's pieces
    // from its streamed render, so this takes the visible one.
    const shown = (text: string) => page.getByText(text).filter({ visible: true }).first();
    await expect(async () => {
      await page.goto(`/chat/${chatId}`);
      await expect(shown(LLM_STUB_REPLY)).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(shown(QUESTION)).toBeVisible();
    await expect(page.getByText(title).filter({ visible: true }).first()).toBeVisible();

    await expect(page.getByTestId('chat-key-unavailable-notice')).toHaveCount(0);
  } finally {
    await removeModel(page.request, modelId);
  }
});
