/**
 * A chat's suggested prompts end to end: after a reply the page asks the
 * server, the stand-in model (e2e/support/stub-model.ts) suggests two
 * prompts, they show over the message box, and a press puts one in the box
 * without sending it. On a phone they wait until the person is in the box.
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

    const box = page.getByRole('textbox', { name: 'Message' });
    // The row floats over the foot of the thread: it ends where the box's band begins.
    const [rowBox, boxBox] = [await row.boundingBox(), await box.boundingBox()];
    if (!rowBox || !boxBox) throw new Error('the row or the box is not drawn');
    expect(rowBox.y + rowBox.height).toBeLessThanOrEqual(boxBox.y);
    expect(await row.evaluate((el) => getComputedStyle(el).position)).toBe('absolute');
    await reviewShot(page, { path: 'test-results/chat-suggestions.png' });
    await row.getByRole('button', { name: prompts[1] }).click();
    await expect(box).toHaveValue(prompts[1]);
    await expect(box).toBeFocused();
    // In the box, not sent: the row has gone and the thread has no such prompt.
    await expect(row).toHaveCount(0);
    await expect(page.getByRole('main').getByText(prompts[1])).toHaveCount(1);

    // On a phone the row waits until the person is in the box.
    await box.fill('');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(row).toBeVisible();
    await page.getByRole('heading', { level: 1 }).first().click();
    await expect(row).toBeHidden();
    await box.focus();
    await expect(row).toBeVisible();
  } finally {
    await removeModel(page.request, modelId);
  }
});
