/**
 * Copy chat and Download chat end to end, in a chat's Share dialog: on a chat whose
 * reply really called a tool, Copy puts the whole thread on the clipboard
 * as Markdown and Download's chevron saves a file that holds the call. On
 * a phone Download hands the file to the device's share sheet instead.
 * The chat's ⋯ menu has no Export, and a viewer cannot fetch the file.
 *
 * What the Markdown holds is lib/chat/export-markdown.test.ts's; the
 * section's rules are share-chat-copy.model.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { test, expect } from './fixtures';
import { addStubModel, toolStep, removeModel, scripted } from './support/stub-model';
import { createChat, send } from './support/chat';
import { hydrated } from './support/settle';
import { createPerson } from './support/person';
import { APP_BASE_URL } from './constants';
import { reviewShot } from './support/screens';

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('chat export: the owner copies, downloads and shares the chat as Markdown from Share', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const title = `Export check ${tag}`;
  const done = `Renamed it to ${title}.`;
  const shot = (name: string) =>
    path.join(import.meta.dirname, '..', 'test-results', 'screens', testInfo.project.name, name);
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await createChat(page.request, { llmModelId: modelId });
    const steps = [toolStep('chat_rename', { title }), { text: done }];
    await send(page.request, chatId, scripted('Rename this chat, then tell me.', steps), modelId, {
      allow: true,
    });

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    await page.goto(`/chat/${chatId}`);
    const main = page.getByRole('main');
    await expect(main.getByText(done)).toBeVisible();
    await hydrated(page);

    await main.getByRole('button', { name: 'More', exact: true }).click();
    await expect(main.getByRole('menuitem', { name: 'Export' })).toHaveCount(0);
    await main.getByRole('menuitem', { name: 'Share' }).click();
    const dialog = page.getByRole('dialog', { name: /^Share / });

    // Copy, as the dialog opens: the prose, no call.
    await dialog.getByRole('button', { name: 'Copy chat', exact: true }).click();
    await expect(dialog.getByRole('button', { name: 'Copied' })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.startsWith(`# ${title}\n\n## Prompt\n\nRename this chat, then tell me.`)).toBe(
      true
    );
    expect(copied).toContain(`## Reply\n\n${done}`);
    expect(copied).not.toContain('Tool call:');

    // Download's chevron: the file is named for the chat and holds the call.
    await dialog.getByRole('button', { name: 'More options: Download with tool calls' }).click();
    const withTools = dialog.getByRole('menuitem', { name: 'Download with tool calls' });
    await reviewShot(page, { path: shot('chat-share-send-a-copy.png') });
    const [saved] = await Promise.all([page.waitForEvent('download'), withTools.click()]);
    expect(saved.suggestedFilename()).toBe(`${title}.md`);
    const file = await readFile(await saved.path(), 'utf8');
    expect(file).toContain('Tool call: chat_rename');
    expect(file).toContain(`"title": "${title}"`);
    expect(file.trimEnd().endsWith(done)).toBe(true);

    // On a phone Download goes to the share sheet. This Chromium has neither
    // a sheet nor a finger: stand both in, keeping what the sheet is handed.
    await page.addInitScript(() => {
      const shared: { name: string; text: string }[] = [];
      Reflect.set(window, 'sharedFiles', shared);
      Object.assign(navigator, {
        canShare: () => true,
        share: async (data: ShareData) => {
          for (const file of data.files ?? []) {
            shared.push({ name: file.name, text: await file.text() });
          }
        },
      });
      const matchMedia = window.matchMedia.bind(window);
      window.matchMedia = (query) => matchMedia(query === '(pointer: coarse)' ? 'all' : query);
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(main.getByText(done)).toBeVisible();
    await hydrated(page);
    await main.getByRole('button', { name: 'More', exact: true }).click();
    await main.getByRole('menuitem', { name: 'Share' }).click();
    const download = dialog.getByRole('button', { name: 'Download chat', exact: true });
    await download.scrollIntoViewIfNeeded();
    await expect(download).toBeInViewport();
    await expect(download).toBeEnabled();
    await reviewShot(page, { path: shot('chat-share-send-a-copy-phone.png') });
    await download.click();
    const sent = () => page.evaluate(() => Reflect.get(window, 'sharedFiles'));
    await expect.poll(sent).toHaveLength(1);
    await dialog.getByRole('button', { name: 'More options: Download with tool calls' }).click();
    await dialog.getByRole('menuitem', { name: 'Download with tool calls' }).click();
    await expect.poll(sent).toHaveLength(2);
    const [plain, handed] = await sent();
    expect(plain.name).toBe(`${title}.md`);
    expect(plain.text).not.toContain('Tool call:');
    expect(handed.text).toContain('Tool call: chat_rename');

    // A viewer reads the chat, and is refused its file.
    const viewer = await createPerson(request, { displayName: `Export Viewer ${tag}` });
    const granted = await page.request.post(`/api/chat/chats/${chatId}/grants`, {
      data: { granteeSubject: viewer.subject, role: 'viewer', expiresAt: null },
    });
    expect(granted.ok()).toBe(true);
    const asViewer = { headers: viewer.headers };
    expect((await request.get(`${APP_BASE_URL}/api/chat/chats/${chatId}`, asViewer)).status()).toBe(
      200
    );
    expect(
      (await request.get(`${APP_BASE_URL}/api/chat/chats/${chatId}/export`, asViewer)).status()
    ).toBe(404);
  } finally {
    await removeModel(page.request, modelId);
  }
});
