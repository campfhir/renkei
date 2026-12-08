/**
 * A local code project in a browser: a project whose files are on the
 * person's own machine, made and driven through the routes the Renkei CLI
 * calls. The Code page lists it, its page says where the files are and
 * offers no New chat, and its chat shows the prompt sent from the machine
 * with a notice where the message box would be. What a local turn may and
 * may not do is lib/code/local/turn.test.ts's; who may continue a chat
 * from the page is chat-thread.model.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { hydrated } from './support/settle';

const SHOTS = process.env.E2E_SHOTS;

test('a local code project is listed, opened and read, and takes no message from the page', async ({
  page,
  person: _person,
}, testInfo) => {
  const name = `Local ${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const made = await page.request.post('/api/code/local/projects', { data: { name } });
  expect(made.status(), await made.text()).toBe(201);
  const { projectId } = await made.json();
  const chat = await page.request.post('/api/chat/chats', { data: { projectId } });
  expect(chat.status(), await chat.text()).toBe(201);
  const { chatId } = await chat.json();

  // The prompt arrives from the machine, and opens a turn the machine works on.
  const prompt = `Rename the helper ${randomUUID().slice(0, 6)}`;
  const opened = await page.request.post(`/api/code/local/chats/${chatId}/turns`, {
    data: { text: prompt },
  });
  expect(opened.status(), await opened.text()).toBe(201);
  const { turnId } = await opened.json();
  const beat = await page.request.post(
    `/api/code/local/chats/${chatId}/turns/${turnId}/heartbeat`,
    { data: { stage: 'model' } }
  );
  expect(await beat.json()).toEqual({ cancelRequested: false });

  // The page's own Send has nothing here to run a reply with.
  const sent = await page.request.post(`/api/chat/chats/${chatId}/turns`, {
    data: { text: 'hello from the browser' },
  });
  expect(sent.status()).toBe(409);
  expect((await sent.json()).code).toBe('local');

  const main = page.getByRole('main');
  await page.goto('/code');
  const row = main.getByRole('row').filter({ hasText: name });
  await expect(row).toContainText('On your machine');

  await page.goto(`/code/${projectId}`);
  await expect(main.getByTestId('code-local-strip')).toContainText('On your machine');
  await expect(main.getByRole('heading', { name: 'Chats in this project' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'New chat' })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/1-project.png`, caret: 'initial' });
  await hydrated(page);
  await main.getByTestId('project-code-chats').getByRole('link').first().click();

  await expect(page).toHaveURL(new RegExp(`/chat/${chatId}`));
  await expect(main.getByRole('paragraph').filter({ hasText: prompt })).toBeVisible();
  await expect(main.getByTestId('local-chat-notice')).toContainText('runs on your machine');
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/2-chat.png`, caret: 'initial' });

  // The machine ends the turn; the chat then takes its next prompt.
  const done = await page.request.post(`/api/code/local/chats/${chatId}/turns/${turnId}/finish`, {
    data: { outcome: 'completed' },
  });
  expect(await done.json()).toEqual({ status: 'completed' });
  const again = await page.request.post(`/api/code/local/chats/${chatId}/turns/${turnId}/finish`, {
    data: { outcome: 'completed' },
  });
  expect(again.status()).toBe(409);

  // A phone shows the same thread and notice, and still no message box.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.reload();
  await expect(main.getByRole('paragraph').filter({ hasText: prompt })).toBeVisible();
  await expect(main.getByTestId('local-chat-notice')).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Message' })).toHaveCount(0);
});
