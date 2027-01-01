/**
 * A chat's Export end to end: the ⋯ menu opens the dialog on a chat whose
 * reply really called a tool, Copy puts the whole thread on the clipboard
 * as Markdown, and with tool calls switched on Download saves a file that
 * holds the call. At phone width the dialog still fits. The Share dialog
 * hands the same file to the device's share sheet.
 *
 * What the Markdown holds is lib/chat/export-markdown.test.ts's; the
 * dialog's rules are export-chat-dialog.model.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures';
import { addStubModel, toolStep, removeModel, scripted } from './support/stub-model';
import { createChat, send } from './support/chat';
import { hydrated } from './support/settle';

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('chat export: the chat is copied and downloaded as Markdown, with its tool calls on request', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const title = `Export check ${tag}`;
  const done = `Renamed it to ${title}.`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await createChat(page.request, { llmModelId: modelId });
    const steps = [toolStep('chat_rename', { title }), { text: done }];
    await send(page.request, chatId, scripted('Rename this chat, then tell me.', steps), modelId, {
      allow: true,
    });

    await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
    // This Chromium has no share sheet: stand one in that keeps what it is handed.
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
    });
    await page.goto(`/chat/${chatId}`);
    const main = page.getByRole('main');
    await expect(main.getByText(done)).toBeVisible();
    await hydrated(page);

    await main.getByRole('button', { name: 'More', exact: true }).click();
    await main.getByRole('menuitem', { name: 'Export' }).click();
    const dialog = page.getByRole('dialog', { name: 'Export chat' });

    // Copy, as the dialog opens: the prose, no call.
    await dialog.getByRole('button', { name: 'Copy' }).click();
    await expect(dialog.getByRole('button', { name: 'Copied' })).toBeVisible();
    const copied = await page.evaluate(() => navigator.clipboard.readText());
    expect(copied.startsWith(`# ${title}\n\n## Prompt\n\nRename this chat, then tell me.`)).toBe(
      true
    );
    expect(copied).toContain(`## Reply\n\n${done}`);
    expect(copied).not.toContain('Tool call:');

    // Download with tool calls: the file is named for the chat and holds the call.
    await dialog.getByRole('switch', { name: 'Include tool calls' }).click();
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      dialog.getByRole('link', { name: 'Download' }).click(),
    ]);
    expect(download.suggestedFilename()).toBe(`${title}.md`);
    const file = await readFile(await download.path(), 'utf8');
    expect(file).toContain('Tool call: chat_rename');
    expect(file).toContain(`"title": "${title}"`);
    expect(file.trimEnd().endsWith(done)).toBe(true);

    // Phone width: the dialog's buttons are still on screen.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(dialog.getByRole('button', { name: 'Copy' })).toBeInViewport();
    await expect(dialog.getByRole('link', { name: 'Download' })).toBeInViewport();

    // Share's own copy: the file goes to the device's share sheet.
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.keyboard.press('Escape');
    await main.getByRole('button', { name: 'More', exact: true }).click();
    await main.getByRole('menuitem', { name: 'Share' }).click();
    const share = page.getByRole('dialog', { name: /^Share / });
    await share.getByRole('switch', { name: 'Include tool calls' }).click();
    await share.getByRole('button', { name: 'Share as Markdown' }).click();
    const sent = () => page.evaluate(() => Reflect.get(window, 'sharedFiles'));
    await expect.poll(sent).toHaveLength(1);
    const [handed] = await sent();
    expect(handed.name).toBe(`${title}.md`);
    expect(handed.text).toContain('Tool call: chat_rename');
  } finally {
    await removeModel(page.request, modelId);
  }
});
