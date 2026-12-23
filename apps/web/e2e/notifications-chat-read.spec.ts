/**
 * A code chat's notifications, end to end: two replies waiting in the
 * feed, each with the code icon, and opening the chat by its own address
 * — not from either of them — reads both.
 *
 * What opening a chat marks and which toasts it takes away are
 * components/notification-center.model.test.ts's; which icon a row wears
 * is lib/notifications/glyph.test.ts's and packages/notifications'.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { test, expect } from './fixtures';
import { createChat, send } from './support/chat';
import { connectBitbucket, createCodeSpace, prepareCodeHost } from './support/code-host';
import { reviewShot } from './support/screens';
import { addStubModel, removeModel } from './support/stub-model';

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('a code chat’s notifications wear the code icon, and opening the chat reads them all', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const title = `Rounding fix ${tag}`;
  await prepareCodeHost(page.request);
  await connectBitbucket(page);
  // Being told of a reply is off until a person asks for it.
  const asked = await page.request.patch('/api/preferences', {
    data: { notifications: { chatReplyDesktop: true } },
  });
  expect(asked.ok(), await asked.text()).toBe(true);
  const spaceId = await createCodeSpace(page.request, {
    name: `Read on open (${tag})`,
    repository: `acme/read-on-open-${tag}`,
    branch: 'main',
  });
  const modelId = await addStubModel(page.request, tag);
  try {
    const chatId = await createChat(page.request, { llmModelId: modelId, title, spaceId });
    /** Whether each of the chat's notifications is unread. */
    const unread = async () => {
      const body: { notifications: { refUrl: string | null; readAt: string | null }[] } = await (
        await page.request.get('/api/notifications')
      ).json();
      return body.notifications
        .filter((item) => item.refUrl === `/chat/${chatId}`)
        .map((item) => item.readAt === null);
    };
    await send(page.request, chatId, 'Where is the rounding done?', modelId);
    await send(page.request, chatId, 'And who calls it?', modelId);
    await expect.poll(unread).toEqual([true, true]);

    await page.goto('/notifications');
    const icons = page
      .getByRole('main')
      .locator('li', { hasText: title })
      .locator('[data-notification-icon="code"]');
    await expect(icons).toHaveCount(2);
    await reviewShot(page, {
      path: path.join(
        import.meta.dirname,
        '..',
        'test-results',
        'screens',
        testInfo.project.name,
        'notifications-code-chat.png'
      ),
    });
    // The system notification's own picture of it is an image it can show.
    const picture = await page.request.get('/notification-icons/code');
    expect(picture.headers()['content-type']).toBe('image/png');

    await page.goto(`/chat/${chatId}`);
    await expect.poll(unread).toEqual([false, false]);
  } finally {
    await removeModel(page.request, modelId);
  }
});
