/**
 * why: every reply and every summary comes from the stand-in model
 * (e2e/support/stub-model.ts), so the real turn engine runs. The queue's rules
 * are model tests: composer.model.test.ts ("the send slot", "the queue row")
 * and chat-thread.model.test.ts.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { APIRequestContext, Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import {
  addStubModel,
  toolStep,
  releaseStub,
  removeModel,
  scripted,
  type StubStep,
} from './support/stub-model';
import { createChat, readChat, send, settled, startTurn } from './support/chat';
import { reviewShot } from './support/screens';

// why: adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

/**
 * invariant: components/icons.tsx's `package` entry, asserted literally and not
 * imported.
 */
const PACKAGE_ICON_D = 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5L12 12l8-4.5M12 12v9M8 5.25l8 4.5';
const NOTHING = 'Nothing to compact — the conversation is already tight.';

function tagOf(testInfo: TestInfo): string {
  return `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
}

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(
      import.meta.dirname,
      '..',
      'test-results',
      'screens',
      testInfo.project.name,
      `${name}.png`
    ),
  });
}

/**
 * why: enough history that a pass has something to fold (compaction.ts keeps
 * 20, folds at least 6).
 *
 * invariant: `summary` scripts the one-shot call that folds the first message,
 * which is the pass's summary.
 */
async function longHistory(
  request: APIRequestContext,
  chatId: string,
  modelId: string,
  summary?: StubStep
) {
  for (let index = 1; index <= 13; index += 1) {
    const text = `Earlier question ${index}.`;
    // why: the summary's script rides the second prompt. The first is titled by
    // a one-shot call of its own, which the script's one-shot step would answer
    // (and hold) too.
    await send(request, chatId, index === 2 && summary ? scripted(text, [summary]) : text, modelId);
  }
}

test.describe('chat compaction', () => {
  // why: a long history is a dozen real turns, and the last test waits out a
  // slow reply.
  test.slow();
  test('a chat_compact tool call renders with the package icon', async ({
    page,
    person: _person,
  }, testInfo) => {
    const tag = tagOf(testInfo);
    const title = `Compaction icon check ${tag}`;
    const prompt = 'This is getting long — trim the older part.';
    const modelId = await addStubModel(page.request, tag);
    try {
      const chatId = await createChat(page.request, { llmModelId: modelId, title });
      await longHistory(page.request, chatId, modelId);
      // why: compacting acts on the chat, so the turn asks first.
      const steps = [
        toolStep('chat_compact', {}, "I'll compact the earlier part of this conversation."),
        { text: 'Done — the earlier back-and-forth is now a summary.' },
      ];
      await send(page.request, chatId, scripted(prompt, steps), modelId, { allow: true });

      await page.goto(`/chat/${chatId}`);
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      const work = page.locator('details.chat-fold', { hasText: '1 tool call' }).last();
      await expect(work).toBeVisible();
      await work.locator('> summary').click();
      const call = work.locator('details.chat-fold', { hasText: 'Compact' });
      await expect(call).toBeVisible();

      await expect(call.locator('> summary')).toContainText('Compact');
      await expect(call.locator('> summary svg path').first()).toHaveAttribute('d', PACKAGE_ICON_D);
      await call.locator('> summary').click();
      await expect(call.getByText(/Folded \d+ earlier message/)).toBeVisible();
      await expect(
        page.getByText('Done — the earlier back-and-forth is now a summary.')
      ).toBeVisible();
    } finally {
      await removeModel(page.request, modelId);
    }
  });

  test('a compaction turn already running shows live progress and settles', async ({
    page,
    person: _person,
  }, testInfo) => {
    const tag = tagOf(testInfo);
    const title = `Compaction snapshot check ${tag}`;
    const modelId = await addStubModel(page.request, tag);
    try {
      const chatId = await createChat(page.request, { llmModelId: modelId, title });
      // why: the pass's summary is held until the running card has been seen.
      await longHistory(page.request, chatId, modelId, {
        oneShot: true,
        until: tag,
        delayMs: 30_000,
        text: 'A summary of the start.',
      });
      // why: the pass starts before the page is open, so it reaches the browser
      // on load.
      const started = await page.request.post(`/api/chat/chats/${chatId}/compact`);
      expect(started.status(), await started.text()).toBe(202);

      await page.goto(`/chat/${chatId}`);
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      await expect(page.getByText(/Compacting the conversation…/)).toBeVisible({ timeout: 15_000 });
      await shot(page, testInfo, 'chat-compaction-running');

      await releaseStub(page.request, tag);
      await expect(page.getByText(/Compacted \d+ earlier messages? into a summary\./)).toBeVisible({
        timeout: 20_000,
      });
    } finally {
      await removeModel(page.request, modelId);
    }
  });

  test('/compact runs a real compaction pass', async ({ page, person: _person }, testInfo) => {
    const tag = tagOf(testInfo);
    const title = `Compaction live check ${tag}`;
    const modelId = await addStubModel(page.request, tag);
    try {
      const chatId = await createChat(page.request, { llmModelId: modelId, title });
      // why: well under what a pass folds, so compactChat returns before
      // reaching the model.
      await send(page.request, chatId, 'Just saying hello.', modelId);

      await page.goto(`/chat/${chatId}`);
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();

      const box = page.getByRole('textbox', { name: 'Message' });
      const passes: number[] = [];
      page.on('response', (response) => {
        if (response.url().endsWith(`/api/chat/chats/${chatId}/compact`)) {
          passes.push(response.status());
        }
      });
      await box.fill('/compact');
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      await expect(box).toHaveValue('');
      await expect(page.getByText(NOTHING)).toBeVisible({ timeout: 10_000 });

      await settled(page.request, chatId);
      expect(passes).toEqual([202]);
    } finally {
      await removeModel(page.request, modelId);
    }
  });

  test('typing over a running reply puts Queue in the send slot with Stop beside it; a queued pass survives a reload and drains on its own', async ({
    page,
    person: _person,
  }, testInfo) => {
    const tag = tagOf(testInfo);
    const title = `Compaction queue check ${tag}`;
    const busy = 'Take your time over this one.';
    const modelId = await addStubModel(page.request, tag);
    try {
      const chatId = await createChat(page.request, { llmModelId: modelId, title });
      // why: the reply must be in flight from the first paint, so the model
      // holds it until the queue has been looked at (released below), or 45s at
      // most.
      await startTurn(
        page.request,
        chatId,
        scripted(busy, [{ until: tag, delayMs: 45_000, text: 'Finally done.' }]),
        modelId
      );

      await page.goto(`/chat/${chatId}`);
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Queue this message' })).toBeHidden();
      await shot(page, testInfo, 'chat-queue-empty-shows-stop');

      const box = page.getByRole('textbox', { name: 'Message' });
      // why: the one place a thumb goes to send must never stop the reply
      // instead, so typing takes Stop out of the send slot. Typed again until
      // it takes, because text filled before the page hydrates is lost.
      const queueButton = page.getByRole('button', { name: 'Queue this message' });
      await expect(async () => {
        await box.fill('');
        await box.fill('Left this for when it is free.');
        await expect(queueButton).toBeVisible({ timeout: 1_000 });
      }).toPass({ timeout: 15_000 });
      const stop = page.getByRole('button', { name: 'Stop' });
      const leftOfQueue = async () =>
        ((await stop.boundingBox())?.x ?? Infinity) < ((await queueButton.boundingBox())?.x ?? 0);
      await expect(stop).toBeVisible();
      expect(await leftOfQueue()).toBe(true);
      await expect(queueButton).toHaveClass(/bg-blue-600/);
      await shot(page, testInfo, 'chat-queue-draft-swaps-stop');

      // why: phone width is where the mis-tap actually happened.
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(queueButton).toBeVisible();
      await expect(stop).toBeVisible();
      expect(await leftOfQueue()).toBe(true);
      expect(
        await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth
        )
      ).toBe(0);
      await shot(page, testInfo, 'chat-queue-draft-swaps-stop-mobile');
      await page.setViewportSize({ width: 1440, height: 900 });

      await box.fill('');
      await expect(page.getByRole('button', { name: 'Stop' })).toBeVisible();
      await box.press('/');
      await page.getByRole('button', { name: /Compact this conversation/ }).click();
      await expect(
        page.getByText('Compact this conversation').filter({ visible: true })
      ).toBeVisible();

      // why: a reload used to drop the queue. The server holds it now.
      await expect
        .poll(async () => (await readChat(page.request, chatId)).chat.queue.map((q) => q.kind))
        .toEqual(['compact']);
      await page.reload();
      await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
      await expect(
        page.getByText('Compact this conversation').filter({ visible: true })
      ).toBeVisible();
      await expect(
        page.getByText('queued', { exact: true }).filter({ visible: true })
      ).toBeVisible();

      await releaseStub(page.request, tag);
      await expect(page.getByText('Finally done.')).toBeVisible({ timeout: 60_000 });
      await expect(page.getByText(/queued/)).toBeHidden({ timeout: 10_000 });
      await expect(page.getByText(NOTHING)).toBeVisible({ timeout: 10_000 });
      await settled(page.request, chatId);
      expect((await readChat(page.request, chatId)).chat.queue).toEqual([]);
    } finally {
      await removeModel(page.request, modelId);
    }
  });
});
