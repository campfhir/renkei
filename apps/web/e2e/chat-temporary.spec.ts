/**
 * why: only the path in a browser is here. The routes' rules (the switch
 * refused once the chat has a message, and a temporary chat never started in,
 * moved into or switched on in a space) are
 * app/api/chat/chats/[chatId]/route.test.ts's. The tools a temporary chat is
 * offered are lib/chat/temporary.test.ts's. The deletion after a quiet day is
 * the worker's retention sweep (apps/worker-agents/src/chat-sweep.ts,
 * unit-tested there); the suite runs no sweeps.
 *
 * why: the stub model is organization-wide, so it is tagged per test and
 * removed after.
 */

import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Page, TestInfo } from '@playwright/test';
import { createChat, readChat } from './support/chat';
import { addStubModel, removeModel, scripted, toolStep } from './support/stub-model';
import { test, expect } from './fixtures';
import { reviewShot } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const MOBILE_VIEWPORT = { width: 390, height: 844 };
const NOTICE =
  'Temporary chat: it doesn’t read or save memories, and it is deleted 24 hours after its last activity.';

// why: adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, `${name}.png`),
    fullPage: true,
  });
}

test('a temporary chat keeps no memory and says so', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await createChat(page.request, { llmModelId: modelId });
    await page.goto(`/chat/${chatId}`);
    const main = page.getByRole('main');

    const off = main.getByRole('button', { name: 'Temporary chat off' });
    await expect(off).toBeVisible();
    await expect(page.getByTestId('temporary-chat-mark')).toHaveCount(0);
    const saved = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/chat/chats/${chatId}`) &&
        response.request().method() === 'PATCH'
    );
    await off.click();
    expect((await saved).ok()).toBe(true);

    await expect(main.getByRole('button', { name: 'Temporary chat on' })).toHaveAttribute(
      'aria-pressed',
      'true'
    );
    await expect(main.getByText('Temporary chat', { exact: true })).toBeVisible();
    const ghost = main.getByTestId('temporary-chat-mark');
    await expect(ghost).toHaveAttribute('title', NOTICE);
    await page.reload();
    await expect(main.getByRole('button', { name: 'Temporary chat on' })).toBeVisible();
    await shot(page, testInfo, 'chat-temporary-01-empty');

    // why: the stub model calls chat_memory_remember, which a temporary chat is
    // not offered, so the tool is not there to call.
    const box = main.getByRole('textbox', { name: 'Message' });
    await box.fill(
      scripted('Remember that my badge number is 4471.', [
        toolStep('chat_memory_remember', { note: 'Badge number 4471.' }, 'Making a note.'),
        { text: 'I can’t keep notes in a temporary chat.' },
      ])
    );
    await box.press('Enter');
    await expect(
      main.getByText('I can’t keep notes in a temporary chat.').filter({ visible: true })
    ).toBeVisible({ timeout: 30_000 });
    // why: refused without asking, because there was never a tool to allow.
    await expect(main.getByRole('group', { name: 'Permission needed' })).toHaveCount(0);
    const memory = await page.request.get('/api/chat/memory');
    expect(memory.ok()).toBe(true);
    const body: { entries: { content: string }[] } = await memory.json();
    expect(body.entries).toEqual([]);

    await expect(main.getByRole('button', { name: /Temporary chat (on|off)/ })).toHaveCount(0);
    await expect(ghost).toBeVisible();
    const row = page.locator(`a[href="/chat/${chatId}"]`).filter({ visible: true });
    await expect(row.locator('[data-kind="temporary"]')).toHaveAttribute('title', NOTICE);

    // why: the chat goes a day after its last activity as it stands when the
    // dialog opens. The automatic title can still move it on a moment after the
    // reply, so it is bracketed.
    const DAY_MS = 24 * 60 * 60 * 1000;
    const before = new Date((await readChat(page.request, chatId)).chat.updatedAt).getTime();
    await ghost.click();
    const dialog = page.getByRole('dialog', { name: 'Temporary chat' });
    const deletes = dialog.getByTestId('temporary-chat-deletes-at');
    await expect(deletes).toContainText('It will be deleted on');
    await expect(deletes).toContainText('in about 24 hours');
    const at = new Date((await deletes.locator('time').getAttribute('datetime')) ?? '').getTime();
    const after = new Date((await readChat(page.request, chatId)).chat.updatedAt).getTime();
    expect(at).toBeGreaterThanOrEqual(before + DAY_MS);
    expect(at).toBeLessThanOrEqual(after + DAY_MS);
    await shot(page, testInfo, 'chat-temporary-03-dialog');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toHaveCount(0);
    await shot(page, testInfo, 'chat-temporary-02-replied');

    await main.getByRole('button', { name: 'More', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New temporary chat' }).click();
    await expect(page).not.toHaveURL(new RegExp(`/chat/${chatId}$`));
    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
    await expect(main.getByRole('button', { name: 'Temporary chat on' })).toBeVisible();

    await page.setViewportSize(MOBILE_VIEWPORT);
    await expect(main.getByTestId('temporary-chat-mark')).toBeVisible();
    const fits = await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth
    );
    expect(fits).toBe(true);
    await shot(page, testInfo, 'chat-temporary-04-mobile');
  } finally {
    await removeModel(page.request, modelId);
  }
});
