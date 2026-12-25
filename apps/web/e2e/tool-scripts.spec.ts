/**
 * A tool script, run for real: the assistant calls `execute_tools`
 * (lib/chat/execute-tools.ts) with a program that calls two of the chat's
 * own tools inside steps it names, the server makes those calls for it,
 * and the thread draws one row for it whose Details open the steps, the
 * calls and the program. Also a pass at phone width.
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
import { SCREENS, reviewShot } from './support/screens';

// Adding a model to the roster and turning sandbox scripts on are an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const QUESTION = 'Put the release checklist on the task list and tell me how many there are.';
const SUMMARY = 'Adding the checklist to the task list and counting it';
const CODE = `const titles = ['Tag the release', 'Write the notes'];
await run.step('Adding the checklist', async () => {
  for (const title of titles) await tools.chat_task_create({ title });
  return titles.length;
});
const list = await run.step('Counting the list', () => tools.chat_task_list({}));
return { added: titles.length, listed: list.text.includes('Write the notes') };`;

test.describe('tool scripts', () => {
  test('a script’s tool calls are made for it, and its steps are a row with the details a press away', async ({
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
      expect(JSON.stringify(result)).toContain('Steps (2 of 2 finished):');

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

      // One row, in plain words, with what it was for.
      const card = main.locator('[data-tool-script-card]');
      await expect(card).toHaveCount(1);
      await expect(card).toContainText('Worked through several steps');
      await expect(card).toContainText(SUMMARY);
      await shot('tool-script-card.png');

      // Details: the steps the program named as the server kept them, its
      // calls, and the program itself.
      await card.locator('[data-tool-script-details]').click();
      const dialog = page.locator('[data-tool-script-dialog]');
      const steps = dialog.locator('[data-tool-script-steps] > li');
      await expect(steps).toHaveCount(2, { timeout: 15_000 });
      await expect(steps.nth(0)).toContainText('Adding the checklist');
      await expect(steps.nth(0)).toHaveAttribute('data-state', 'done');
      await expect(steps.nth(1)).toContainText('Counting the list');
      await expect(
        dialog.locator('[data-tool-script]').getByText('tools.chat_task_create', { exact: false })
      ).toBeVisible();
      await shot('tool-script-steps.png');
      await page.keyboard.press('Escape');
      await expect(dialog).toHaveCount(0);

      // ── Phone width ──
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      await expect(main.locator('[data-tool-script-card]')).toBeVisible();
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow).toBeLessThanOrEqual(0);
      await shot('tool-script-mobile.png');
    } finally {
      await removeModel(page.request, model);
    }
  });

  test('a long script works a task in the background, and Stop in its details ends it with what it had', async ({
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
await run.step('Finding the tickets', () => tools.chat_task_list({}));
try {
  await run.step('Reading each ticket', async () => {
    for (;;) {
      await tools.chat_task_list({});
      reads += 1;
      await new Promise((done) => setTimeout(done, 100));
    }
  });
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

      // While it works, the row says which step it is on.
      const card = main.locator('[data-tool-script-card]');
      await expect(card).toHaveCount(1);
      await expect(card.locator('[data-tool-script-line]')).toContainText('Reading each ticket', {
        timeout: 15_000,
      });
      // Behind the chat it is counted as a script, not as a helper bot.
      const pill = page.locator('[data-background-pill]');
      await expect(pill.locator('[data-background-scripts]')).toHaveText('1');
      await expect(pill.locator('[data-background-count]')).toHaveCount(0);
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
      await shot('tool-script-working.png');
      if (SCREENS) {
        await pill.click();
        await expect(page.locator('[data-background-panel]')).toBeVisible();
        await expect(page.locator('[data-background-panel]')).toContainText(
          'Reading each ticket · 1 of 2 steps done',
          { timeout: 15_000 }
        );
        await shot('tool-script-background.png');
        await page.keyboard.press('Escape');
      }
      if (SCREENS) {
        await card.locator('[data-tool-script-details]').click();
        await expect(page.locator('[data-tool-script-steps] > li')).toHaveCount(2);
        await shot('tool-script-working-steps.png');
        await page.keyboard.press('Escape');
        await expect(page.locator('[data-tool-script-dialog]')).toHaveCount(0);
      }

      // ── Stop, in its details: the script is told, wraps up, and the row says how far it got ──
      await card.locator('[data-tool-script-details]').click();
      const details = page.locator('[data-tool-script-dialog]');
      const stopped = page.waitForResponse(
        (response) => response.url().endsWith('/stop') && response.request().method() === 'POST'
      );
      await details.locator('[data-run-stop]').click();
      expect((await stopped).ok()).toBe(true);
      await expect(details.locator('[data-run-stop]')).toHaveCount(0, { timeout: 30_000 });
      await page.keyboard.press('Escape');
      await expect(card).toContainText(/Stopped after \d+ tool calls?/, { timeout: 30_000 });
      await shot('tool-script-stopped.png');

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
