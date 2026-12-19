/**
 * Renaming a chat from a local code space's Chats tab: the chats a
 * folder's Renkei CLI started all read "New chat" until they are named,
 * so the person names one from its row, and the new name is the one the
 * row, the CLI's list (`GET /api/code/local/spaces/:id/chats`) and the
 * chat itself carry. And a chat archived there is listed under the tab's
 * Archived filter, not with the open ones. What the dialog opens on,
 * sends and keeps on a refusal, and what the filter lists and totals, is
 * space-chats.model.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { test, expect } from './fixtures';
import { readChat } from './support/chat';
import { hydrated } from './support/settle';
import { reviewShot } from './support/screens';

const SHOTS = path.join(import.meta.dirname, '..', 'test-results', 'screens', 'space-chat-rename');

test('a chat is renamed from the code space’s Chats tab', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const made = await page.request.post('/api/code/local/spaces', {
    data: { name: `Local ${tag}` },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { spaceId } = await made.json();
  // As the CLI starts one: in the space, with no name yet.
  const started = await page.request.post('/api/chat/chats', { data: { spaceId } });
  expect(started.status(), await started.text()).toBe(201);
  const { chatId } = await started.json();
  const main = page.getByRole('main');

  await page.goto(`/code/${spaceId}`);
  const row = main.getByTestId('space-code-chats').getByRole('listitem');
  await expect(row.getByTestId('space-chat-title')).toHaveText('New chat');
  await hydrated(page);
  await row.getByRole('button', { name: 'Rename chat' }).click();

  const dialog = page.getByRole('dialog', { name: 'Rename chat' });
  const name = dialog.getByRole('textbox', { name: 'Chat name' });
  await expect(name).toHaveValue('');
  await name.fill(`Fix the login page ${tag}`);
  await reviewShot(page, { path: `${SHOTS}/1-dialog.png` });
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/chat/chats/${chatId}`) &&
      response.request().method() === 'PATCH'
  );
  await dialog.getByRole('button', { name: 'Rename' }).click();
  expect((await saved).ok()).toBe(true);

  await expect(dialog).toBeHidden();
  await expect(row.getByTestId('space-chat-title')).toHaveText(`Fix the login page ${tag}`);
  await reviewShot(page, { path: `${SHOTS}/2-renamed.png` });
  // The name the CLI lists, and the chat's own.
  const listed = await page.request.get(`/api/code/local/spaces/${spaceId}/chats`);
  expect(await listed.json()).toMatchObject({
    chats: [{ chatId, title: `Fix the login page ${tag}` }],
  });
  expect((await readChat(page.request, chatId)).chat.title).toBe(`Fix the login page ${tag}`);
  // It stays named after the page is read again.
  await page.reload();
  await expect(row.getByTestId('space-chat-title')).toHaveText(`Fix the login page ${tag}`);
});

test('an archived chat is under the Chats tab’s Archived filter', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const made = await page.request.post('/api/code/local/spaces', {
    data: { name: `Archive ${tag}` },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { spaceId } = await made.json();
  const chatIn = async (title: string) => {
    const started = await page.request.post('/api/chat/chats', { data: { spaceId } });
    expect(started.status(), await started.text()).toBe(201);
    const { chatId }: { chatId: string } = await started.json();
    const named = await page.request.patch(`/api/chat/chats/${chatId}`, { data: { title } });
    expect(named.ok(), await named.text()).toBe(true);
    return chatId;
  };
  await chatIn(`Still going ${tag}`);
  const old = await chatIn(`Done with ${tag}`);
  const archived = await page.request.patch(`/api/chat/chats/${old}`, {
    data: { archived: true },
  });
  expect(archived.ok(), await archived.text()).toBe(true);
  const main = page.getByRole('main');
  const titles = main.getByTestId('space-code-chats').getByTestId('space-chat-title');

  await page.goto(`/code/${spaceId}`);
  await expect(titles).toHaveText([`Still going ${tag}`]);
  await hydrated(page);
  await main.getByRole('combobox', { name: 'Show chats' }).selectOption('archived');
  await expect(titles).toHaveText([`Done with ${tag}`]);
  await reviewShot(page, { path: `${SHOTS}/3-archived.png` });
});
