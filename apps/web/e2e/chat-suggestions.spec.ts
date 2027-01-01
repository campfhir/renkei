/**
 * A chat's suggested prompts end to end: after a reply the page asks the
 * server, the stand-in model (e2e/support/stub-model.ts) suggests two
 * prompts, they end the thread on the person's side, and a press puts one
 * in the box without sending it. Opened again, the chat has them from its
 * page and asks for nothing. Emptying the box brings them back, on a
 * phone too.
 *
 * When the row shows and what a press does are composer.model.test.ts's;
 * when a set is written, kept and written anew is
 * lib/chat/suggested-prompts.db.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { addStubModel, removeModel, scripted } from './support/stub-model';
import { createChat, send } from './support/chat';
import { hydrated } from './support/settle';
import { reviewShot } from './support/screens';

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('chat suggestions: a press puts the suggested prompt in the box, unsent', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const prompts = [`Why did travel go up ${tag}?`, `Draft a note to finance ${tag}`];
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await createChat(page.request, { llmModelId: modelId });
    // A one-shot step: it answers the call that asks for suggestions, not the turn.
    const steps = [{ oneShot: true, tools: [{ name: 'suggest_prompts', input: { prompts } }] }];
    await send(page.request, chatId, scripted('What changed in the budget?', steps), modelId);

    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    const row = page.getByLabel('Suggestions');
    await expect(row.getByRole('button')).toHaveText(prompts);

    // Opened again with nothing new said: they come with the page, unasked.
    const asked: string[] = [];
    page.on('request', (request) => {
      if (request.url().endsWith(`/chats/${chatId}/suggestions`)) asked.push(request.url());
    });
    await page.reload();
    await hydrated(page);
    await expect(row.getByRole('button')).toHaveText(prompts);
    expect(asked).toEqual([]);

    const box = page.getByRole('textbox', { name: 'Message' });
    // They are in the thread, above the box, and on the right as the person's messages are.
    await expect(page.locator('[data-chat-scroll]').getByLabel('Suggestions')).toHaveCount(1);
    const chip = row.getByRole('button').first();
    const [rowBox, chipBox, boxBox] = [
      await row.boundingBox(),
      await chip.boundingBox(),
      await box.boundingBox(),
    ];
    if (!rowBox || !chipBox || !boxBox) throw new Error('the suggestions or the box are not drawn');
    expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(boxBox.y);
    expect(chipBox.x + chipBox.width).toBeCloseTo(rowBox.x + rowBox.width, 0);
    expect(chipBox.x).toBeGreaterThan(rowBox.x);
    await reviewShot(page, { path: 'test-results/chat-suggestions.png' });
    await row.getByRole('button', { name: prompts[1] }).click();
    await expect(box).toHaveValue(prompts[1]);
    await expect(box).toBeFocused();
    // In the box, not sent: the row has gone and the thread has no such prompt.
    await expect(row).toHaveCount(0);
    await expect(page.getByRole('main').getByText(prompts[1])).toHaveCount(1);

    await reviewShot(page, { path: 'test-results/chat-suggestions-picked.png' });

    // On a phone too they stay away while the box holds something, and are
    // back once it is emptied, without waiting for the person to be in the box.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(row).toHaveCount(0);
    await reviewShot(page, { path: 'test-results/chat-suggestions-picked-phone.png' });
    await box.fill('');
    await page.getByRole('heading', { level: 1 }).first().click();
    await expect(row.getByRole('button')).toHaveText(prompts);
    await reviewShot(page, { path: 'test-results/chat-suggestions-phone.png' });
  } finally {
    await removeModel(page.request, modelId);
  }
});
