/**
 * A tool script, run for real: the assistant calls `execute_tools`
 * (lib/chat/execute-tools.ts) with a program that calls two of the chat's
 * own tools, the server makes those calls for it, and the thread draws
 * one card that unfolds to the steps and, a fold further, the program.
 * Also a pass at phone width.
 *
 * What a script may call, what the model reads back and what the card
 * says are execute-tools.model.test.ts's and message-list.model.test.ts's;
 * the sandbox's side is apps/worker-sandbox's own tests'. Here the sandbox
 * is the stub, which runs the program in its own process over the same wire.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { test, expect } from './fixtures';
import { addStubModel, removeModel, scripted, toolStep } from './support/stub-model';
import { createChat, send } from './support/chat';
import { hydrated } from './support/settle';
import { reviewShot } from './support/screens';

// Adding a model to the roster and turning sandbox scripts on are an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const QUESTION = 'Put the release checklist on the task list and tell me how many there are.';
const SUMMARY = 'Adding the checklist to the task list and counting it';
const CODE = `const titles = ['Tag the release', 'Write the notes'];
for (const title of titles) await tools.chat_task_create({ title });
const list = await tools.chat_task_list({});
return { added: titles.length, listed: list.text.includes('Write the notes') };`;

test.describe('tool scripts', () => {
  test('a script’s tool calls are made for it and shown as steps under one card', async ({
    page,
    person: _person,
  }, testInfo) => {
    const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
    // Switched on and left on, written the same by every run.
    const enabled = await page.request.put('/api/admin/org-settings', {
      data: { sandboxScriptsEnabled: true },
    });
    expect(enabled.ok(), await enabled.text()).toBe(true);
    const model = await addStubModel(page.request, tag);
    const question = scripted(QUESTION, [
      toolStep('execute_tools', { summary: SUMMARY, code: CODE }, 'Adding them now.'),
      { text: 'Both are on the list: two tasks.' },
    ]);
    try {
      const chatId = await createChat(page.request, {
        llmModelId: model,
        title: `Release checklist ${tag}`,
      });
      const view = await send(page.request, chatId, question, model);

      // The model read the report, not the tools' own answers: what the
      // script returned, and which tools it called.
      const result = view.messages
        .flatMap((message) => message.blocks)
        .map((block) => (typeof block === 'object' && block !== null ? { ...block } : {}))
        .find((block: { type?: unknown }) => block.type === 'tool_result');
      expect(JSON.stringify(result)).toContain('chat_task_create ×2, chat_task_list');
      expect(JSON.stringify(result)).toContain('\\"added\\": 2');
      expect(JSON.stringify(result)).toContain('\\"listed\\": true');

      const shot = (name: string) =>
        reviewShot(page, {
          path: path.join(
            import.meta.dirname,
            '..',
            'test-results',
            'screens',
            testInfo.project.name,
            name
          ),
          fullPage: false,
        });
      const main = page.getByRole('main');
      await page.goto(`/chat/${chatId}`);
      await expect(main.getByText('Both are on the list: two tasks.')).toBeVisible();
      await hydrated(page);

      // One card, in plain words, with what it was for.
      const card = main.locator('details[data-subagent]');
      await expect(card).toHaveCount(1);
      await expect(card).toContainText('Worked through');
      await expect(card).toContainText(SUMMARY);
      await shot('tool-script-card.png');

      // Unfolded: the steps as the server kept them, and the program a fold further.
      await card.locator('> summary').click();
      await expect(card.getByText('Steps, latest first')).toBeVisible({ timeout: 15_000 });
      const script = card.locator('details[data-tool-script]');
      await expect(script.getByText('tools.chat_task_create')).toBeHidden();
      await script.locator('> summary').click();
      await expect(script.getByText('tools.chat_task_create', { exact: false })).toBeVisible();
      await shot('tool-script-steps.png');

      // ── Phone width ──
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      await expect(main.locator('details[data-subagent]')).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(0);
      await shot('tool-script-mobile.png');
    } finally {
      await removeModel(page.request, model);
    }
  });

  test('a long script works a task in the background, and Stop on its card ends it with what it had', async ({
    page,
    person: _person,
  }, testInfo) => {
    const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
    const enabled = await page.request.put('/api/admin/org-settings', {
      data: { sandboxScriptsEnabled: true },
    });
    expect(enabled.ok(), await enabled.text()).toBe(true);
    const model = await addStubModel(page.request, tag);
    // It reads until it is told to stop, then returns how far it got. Its
    // own time limit ends it if nobody does.
    const code = `let reads = 0;
try {
  for (;;) {
    await tools.chat_task_list({});
    reads += 1;
    await new Promise((done) => setTimeout(done, 100));
  }
} catch (error) {
  if (!run.stopped) throw error;
}
return { reads, stopped: run.stopped };`;
    const question = scripted('Sweep every ticket of the year.', [
      toolStep('chat_task_create', { title: 'Sweep the year’s tickets' }),
      toolStep('execute_tools', {
        summary: 'Reading every ticket of the year',
        code,
        timeoutSeconds: 90,
        task_id: 1,
        background: true,
      }),
      { text: 'It is working in the background.' },
    ]);
    try {
      const chatId = await createChat(page.request, {
        llmModelId: model,
        title: `Year sweep ${tag}`,
      });
      // The reply does not wait for the script: the turn ends with it still going.
      await send(page.request, chatId, question, model);

      const main = page.getByRole('main');
      await page.goto(`/chat/${chatId}`);
      await expect(main.getByText('It is working in the background.')).toBeVisible();
      await hydrated(page);

      const card = main.locator('details[data-subagent]');
      await expect(card).toHaveCount(1);
      await card.locator('> summary').click();
      await expect(card).toContainText('Working through several steps in the background', {
        timeout: 15_000,
      });

      // ── Stop: the script is told, wraps up, and the card says how far it got ──
      const stopped = page.waitForResponse(
        (response) => response.url().endsWith('/stop') && response.request().method() === 'POST'
      );
      await card.locator('[data-tool-script-stop]').click();
      expect((await stopped).ok()).toBe(true);
      await expect(card).toContainText(/Stopped after \d+ steps?/, { timeout: 30_000 });
      await expect(card.locator('[data-tool-script-stop]')).toHaveCount(0);

      // Its task ended with what the script handed back, for the model to read.
      await expect
        .poll(
          async () => {
            const tasks = await page.request.get(`/api/chat/chats/${chatId}/tasks`);
            return JSON.stringify(await tasks.json());
          },
          { timeout: 30_000 }
        )
        .toContain('The script was stopped before it finished.');
    } finally {
      await removeModel(page.request, model);
    }
  });
});
