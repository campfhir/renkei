/**
 * The questions about you, end to end in a browser: after a person's third
 * prompt a bar above the message box offers them; the chat going on does
 * not take the offer away (it is not in the thread); Answer opens a
 * conversation of its own in a dialog, where the model asks with a form,
 * the answers go back, and it saves what it learned without asking; the
 * dialog closed, the chat says "Saved to About you" and its own thread
 * holds nothing of it. Preferences › Profile then shows the document.
 * "Not now" takes the bar away; when it comes back (their 30th, 90th and
 * 240th prompt) is lib/context/person.db.test.ts's.
 *
 * When the bar shows and what a round of the conversation is are
 * about-interview.model.test.ts's; what the conversation's turn is given
 * and how it is billed are lib/chat/execute-turn.test.ts's.
 *
 * The conversation runs on the organization's default model: the stand-in,
 * written the same by every spec and left on (digestsReady). It is
 * scripted by what the person types in the dialog. The chat's own model
 * is tagged per test and removed after.
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Page } from '@playwright/test';
import { LLM_STUB_REPLY } from './constants';
import { createChat, readChat, send } from './support/chat';
import { digestsReady } from './support/digests';
import { reviewShot } from './support/screens';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted, toolStep } from './support/stub-model';
import { test, expect } from './fixtures';

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const SCREENS = path.join(import.meta.dirname, '..', 'test-results', 'screens');
const DOCUMENT = '# Role\n\nRuns finance operations; wants the numbers first.';

/** A chat the person has prompted three times: the questions are now offered. */
async function chatWithOffer(page: Page, modelId: string): Promise<string> {
  const chatId = await createChat(page.request, { llmModelId: modelId });
  for (const prompt of ['One.', 'Two.', 'Three.']) {
    await send(page.request, chatId, prompt, modelId);
  }
  return chatId;
}

test('the questions about you are answered beside a chat that has moved on @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  test.slow();
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  await digestsReady(page.request);
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await chatWithOffer(page, modelId);
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    const main = page.getByRole('main');
    const bar = main.getByRole('region', { name: 'Questions about you' });
    await expect(bar).toBeVisible();

    // The chat goes on: the offer is still there to take up.
    await main.getByRole('textbox', { name: 'Message' }).fill('Four.');
    await main.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(main.getByText('Four.', { exact: true })).toBeVisible();
    await expect(main.getByText(LLM_STUB_REPLY)).toHaveCount(4, { timeout: 60_000 });
    await expect(bar).toBeVisible();
    await reviewShot(page, { path: path.join(SCREENS, testInfo.project.name, 'about-offer.png') });

    await bar.getByRole('button', { name: 'Answer' }).click();
    const sheet = page.getByRole('dialog', { name: 'About you' });
    await expect(sheet.getByText(LLM_STUB_REPLY)).toBeVisible({ timeout: 60_000 });

    // In their own words, and the model asks with a form.
    await sheet.getByRole('textbox', { name: 'Message' }).fill(
      scripted('I work in finance.', [
        toolStep('chat_ask_form', {
          intro: 'A little more.',
          questions: [{ question: 'What do you do there?', required: true }],
        }),
        toolStep('renkei_set_my_context', { markdown: DOCUMENT }),
        { text: 'Saved what you told me.' },
      ])
    );
    await sheet.getByRole('button', { name: 'Send', exact: true }).click();
    const form = sheet.getByRole('region', { name: 'Questions for you' });
    await expect(form.getByText('A little more.')).toBeVisible({ timeout: 60_000 });
    await form.getByLabel('What do you do there?').fill('I run operations.');
    await reviewShot(page, { path: path.join(SCREENS, testInfo.project.name, 'about-sheet.png') });
    await form.getByRole('button', { name: 'Send answers' }).click();

    // Saved without a permission ask.
    await expect(sheet.getByText('Saved what you told me.')).toBeVisible({ timeout: 60_000 });
    await sheet.getByRole('button', { name: 'Close' }).click();
    await expect(sheet).toBeHidden();
    await expect(bar).toBeHidden();
    await expect(main.getByText('Saved to About you')).toBeVisible();
    await reviewShot(page, { path: path.join(SCREENS, testInfo.project.name, 'about-saved.png') });

    // Nothing of it is in the chat, and it is not among their chats.
    const thread = await readChat(page.request, chatId);
    expect(JSON.stringify(thread.messages)).not.toContain('What do you do there?');
    const listed = await page.request.get('/api/chat/chats');
    expect(await listed.text()).not.toContain('About you');

    await main.getByRole('link', { name: 'Edit' }).click();
    await page.waitForURL(/\/preferences\/profile$/);
    await expect(page.getByRole('main').getByRole('textbox', { name: 'About you' })).toHaveValue(
      DOCUMENT
    );
  } finally {
    await removeModel(page.request, modelId);
  }
});

test('"Not now" takes the offer away, on a phone too', async ({
  page,
  person: _person,
}, testInfo) => {
  test.slow();
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await chatWithOffer(page, modelId);
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    const bar = page.getByRole('main').getByRole('region', { name: 'Questions about you' });
    await expect(bar).toBeVisible();
    const bounds = await bar.boundingBox();
    expect(bounds && bounds.x >= 0 && bounds.x + bounds.width <= 390).toBe(true);

    const dismissed = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/preferences/context/survey') &&
        response.request().method() === 'DELETE'
    );
    await bar.getByRole('button', { name: 'Not now' }).click();
    expect((await dismissed).status()).toBe(200);
    await expect(bar).toBeHidden();

    await page.reload();
    await hydrated(page);
    await expect(page.getByRole('main').getByRole('textbox', { name: 'Message' })).toBeVisible();
    const offer = await page.request.get('/api/preferences/context/survey');
    expect(await offer.json()).toEqual({ offered: false });
    await expect(bar).toBeHidden();
  } finally {
    await removeModel(page.request, modelId);
  }
});
