/**
 * An ordinary chat's sub-agent, run for real — the assistant hands a
 * reading errand to `chat_delegate` (lib/chat/chat-delegate.ts) on another
 * model of the org's, each on a scripted stand-in model
 * (e2e/support/stub-model.ts) — and drawn on the real server: its card
 * unfolds to the report, and its transcript opens from the card with the
 * run as the server kept it. Also a viewport pass at phone width. And one
 * working in the background, followed step by step from its open card.
 *
 * What the card says — read-only for a chat sub-agent, "on <model>",
 * "Sub-agent reported", the report's first line, the transcript button's
 * words — is message-list.model.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { addStubModel, releaseStub, removeModel, scripted, toolStep } from './support/stub-model';
import { createChat, send } from './support/chat';
import { hydrated } from './support/settle';
import { reviewShot, SCREENS } from './support/screens';

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const QUESTION = 'Which issues slipped out of the last OPS sprint?';
const TASK =
  'Read every OPS issue that was in the last closed sprint and is not Done; report each key, its status and its assignee.';
const REPORT =
  'Two issues: OPS-41 (In Progress, Priya) — rotating the Zoom webhook secret; OPS-44 (To Do, Marcus) — backfilling the file share index.';

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('ordinary chat helper bot', () => {
  test('a plain chat’s helper bot card unfolds to its report and opens its transcript', async ({
    page,
    person: _person,
  }, testInfo) => {
    const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
    const fastModelLabel = `Reading model ${tag}`;
    // The sub-agent's model: its task scripts one search, then the report.
    const fastModel = await addStubModel(page.request, `${tag}-fast`, { label: fastModelLabel });
    const task = scripted(TASK, [
      toolStep(
        'jira_search_issues',
        { jql: 'project = OPS AND sprint in closedSprints() AND status != Done' },
        'Searching the closed sprint.'
      ),
      { text: REPORT },
    ]);
    // The chat's own model: it delegates, then answers from the report.
    const mainModel = await addStubModel(page.request, `${tag}-main`);
    const question = scripted(QUESTION, [
      toolStep(
        'chat_delegate',
        { task, model: fastModelLabel },
        'Let me have the sprint looked through.'
      ),
      {
        text: 'Two issues slipped: OPS-41 with Priya and OPS-44 with Marcus. Both are still open.',
      },
    ]);
    try {
      const chatId = await createChat(page.request, {
        llmModelId: mainModel,
        title: `What slipped out of the OPS sprint? ${tag}`,
      });
      await send(page.request, chatId, question, mainModel);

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
      await expect(main.getByText(QUESTION)).toBeVisible();

      // ── Details opens the report ──
      const subagent = main.locator('[data-subagent]');
      await expect(subagent).toContainText('Helper bot reported');
      await subagent.locator('[data-subagent-details]').click();
      const details = page.locator('[data-subagent-dialog]');
      await expect(details.getByText('Two issues: OPS-41', { exact: false })).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await shot('chat-subagent-card.png');

      // ── Its transcript opens from here, without a code space ──
      await details.getByRole('button', { name: 'View transcript' }).click();
      const dialog = page.getByRole('dialog', { name: 'Helper bot' });
      // (The run is read on open: a cold route can take a moment.)
      await expect(dialog.getByText(/2 of \d+ model calls/)).toBeVisible({ timeout: 15_000 });
      await expect(dialog.locator('[data-subagent-model]')).toHaveText(`on ${fastModelLabel}`);
      await expect(dialog.getByText('Searching the closed sprint.')).toBeVisible();
      await expect(dialog.getByText(TASK)).toBeVisible();
      await shot('chat-subagent-transcript.png');
      await dialog.getByRole('button', { name: 'Close' }).click();
      await expect(dialog).toHaveCount(0);

      // ── Phone width ──
      await page.setViewportSize({ width: 390, height: 844 });
      await page.reload();
      await expect(main.getByText(QUESTION)).toBeVisible();
      await expect(main.locator('[data-subagent]')).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await shot('chat-subagent-mobile.png');
    } finally {
      await removeModel(page.request, mainModel);
      await removeModel(page.request, fastModel);
    }
  });

  test('a helper bot in the background is followed from its card after the reply that sent it is over', async ({
    page,
    request,
    person: _person,
  }, testInfo) => {
    const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
    const hold = `follow-${tag}`;
    const model = await addStubModel(page.request, `${tag}-main`);
    const search = { name: 'jira_search_issues', input: { jql: 'project = OPS' } };
    // It takes one step, waits on the test, takes eight more, and reports.
    const task = scripted(TASK, [
      { text: 'Searching the closed sprint.', tools: [search] },
      { text: 'Looking at the next one.', tools: [search], until: hold },
      ...['OPS-41', 'OPS-42', 'OPS-43', 'OPS-44', 'OPS-45', 'OPS-46', 'OPS-47'].map((key) => ({
        text: `Reading ${key}.`,
        tools: [{ name: 'jira_search_issues', input: { jql: `key = ${key}` } }],
      })),
      { text: REPORT },
    ]);
    const question = scripted(QUESTION, [
      toolStep('chat_task_create', { title: 'Read the sprint' }),
      toolStep('chat_delegate', { task, task_id: 1, background: true }),
      { text: 'A helper bot is on it.' },
    ]);
    try {
      const chatId = await createChat(page.request, {
        llmModelId: model,
        title: `Followed in the background ${tag}`,
      });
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
      // The reply is over before the page opens: no stream tells of the run.
      await send(page.request, chatId, question, model);
      await page.goto(`/chat/${chatId}`);
      await hydrated(page);
      const card = page.getByRole('main').locator('[data-subagent]');
      await expect(card).toContainText('Helper bot working in the background');
      await expect(card.locator('[data-subagent-line]')).toContainText('step 1 of');

      // ── Open, it lists the step taken so far, with its call ──
      await card.locator('[data-subagent-details]').click();
      const details = page.locator('[data-subagent-dialog]');
      const calls = details.locator('[data-subagent-calls] details');
      await expect(calls).toHaveCount(1);
      await expect(calls.first()).toContainText('project = OPS');
      await expectNoHorizontalOverflow(page);
      await shot('chat-subagent-following.png');

      // ── The next calls arrive in the open details, and then its report ──
      await releaseStub(request, hold);
      await expect(details.getByText('Two issues: OPS-41', { exact: false })).toBeVisible();
      await expect(card).toContainText('Background helper bot finished');

      // ── The latest on top, as many as fit; Older turns the page ──
      const range = details.getByRole('navigation', { name: 'Tool calls' });
      await expect(range).toContainText('Tool calls 9–4 of 9');
      await expect(calls).toHaveCount(6);
      await expect(calls.first()).toContainText('OPS-47');
      if (SCREENS) await range.evaluate((nav) => nav.scrollIntoView({ block: 'center' }));
      await shot('chat-subagent-calls.png');
      await range.getByRole('button', { name: 'Older' }).click();
      await expect(range).toContainText('Tool calls 3–1 of 9');
      await expect(calls.first()).toContainText('OPS-41');
      await shot('chat-subagent-calls-older.png');
      await range.getByRole('button', { name: 'Newer' }).click();
      await expect(calls.first()).toContainText('OPS-47');

      // ── The modal reads as a chat: the task first, the reply at the foot ──
      await details.getByRole('button', { name: 'View transcript' }).click();
      const dialog = page.getByRole('dialog', { name: 'Helper bot' });
      const said = dialog.locator('[data-subagent-turn]');
      await expect(said).toHaveCount(10);
      await expect(said.first()).toContainText('Searching the closed sprint.');
      await expect(said.last()).toContainText('Two issues: OPS-41');
      await expect(said.last()).toBeInViewport();
      await expect(said.first()).not.toBeInViewport();
      await shot('chat-subagent-modal-chat.png');

      // ── Scrolled up, it offers the way back ──
      await dialog.locator('[data-subagent-chat]').evaluate((chat) => (chat.scrollTop = 0));
      await expect(dialog.getByText(TASK)).toBeInViewport();
      await dialog.getByRole('button', { name: 'Jump to latest' }).click();
      await expect(said.last()).toBeInViewport();
    } finally {
      await releaseStub(request, hold);
      await removeModel(page.request, model);
    }
  });
});
