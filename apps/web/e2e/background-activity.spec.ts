/**
 * The background indicator end to end, on a scripted stand-in model
 * (e2e/support/stub-model.ts): the assistant hands two tasks to
 * background sub-agents and goes to sleep for five minutes (chat_sleep,
 * with what it is waiting for). The turn ends with nothing running, and
 * a pill floats just above the message box: two sub-agents, and the
 * sleep counting down. Pressed, it lists each sub-agent by its task and
 * the sleep with its reason; Stop takes one sub-agent off, Wake now ends
 * the sleep and the thread follows the woken turn; when the last
 * sub-agent reports, the pill goes. Light and dark, and at phone width.
 *
 * The rules — what the pill counts, when it is drawn, what a failure
 * does to it, one press at a time — are
 * background-activity.model.test.ts's; the sleep's and the wake's are
 * lib/chat/tasks/tools.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import {
  addStubModel,
  releaseStub,
  removeModel,
  scripted,
  type StubStep,
} from './support/stub-model';
import { createChat, settled, startTurn } from './support/chat';
import { hydrated } from './support/settle';
import { SCREENS, reviewShot } from './support/screens';

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const PROMPT = 'Ship the config-parser refactor to staging and tell me when the checks pass.';
const ASLEEP =
  'Two helper bots are on it in the background, and the staging pipeline has started. I’ll look at it again in five minutes.';
const FINAL = 'Awake again: the staging pipeline is green.';

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

function shooter(page: Page, testInfo: TestInfo) {
  return async (name: string) => {
    // Both themes from the one project: the theme is an attribute on <html>.
    const theme = await page.evaluate(() => document.documentElement.getAttribute('data-theme'));
    for (const scheme of ['light', 'dark'] as const) {
      await page.evaluate(
        (value) => document.documentElement.setAttribute('data-theme', value),
        scheme
      );
      await reviewShot(page, {
        path: path.join(
          import.meta.dirname,
          '..',
          'test-results',
          'screens',
          testInfo.project.name,
          `${name}-${scheme}.png`
        ),
        fullPage: false,
      });
    }
    await page.evaluate(
      (value) => document.documentElement.setAttribute('data-theme', value ?? 'light'),
      theme
    );
  };
}

test.describe('background activity', () => {
  test('a pill above the message box shows helper bots and a sleep, and its details stop one and wake the chat', async ({
    page,
    person: _person,
  }, testInfo) => {
    const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
    const hold = `background-${tag}`;
    const model = await addStubModel(page.request, `${tag}-main`);
    // Each sub-agent's report is held until the test lets it go.
    const subagent = (task: string) => scripted(task, [{ text: 'Done.', until: hold }]);
    // One task a reply: two creates in one reply run side by side and are
    // numbered in the order they reach the database, and the delegations
    // below name the tasks by number.
    const steps: StubStep[] = [
      {
        tools: [{ name: 'chat_task_create', input: { title: 'Find every caller of parseConfig' } }],
      },
      {
        tools: [{ name: 'chat_task_create', input: { title: 'Run the suite and fix what fails' } }],
      },
      {
        tools: [
          {
            name: 'chat_delegate',
            input: { task: subagent('Find the callers.'), task_id: 1, background: true },
          },
          {
            name: 'chat_delegate',
            input: { task: subagent('Run the suite.'), task_id: 2, background: true },
          },
        ],
      },
      {
        text: ASLEEP,
        tools: [{ name: 'chat_sleep', input: { minutes: 5, reason: 'the staging pipeline' } }],
      },
      // ── Woken by the person ──
      { text: FINAL },
    ];
    const shot = shooter(page, testInfo);
    try {
      const chatId = await createChat(page.request, {
        llmModelId: model,
        title: `Staging deploy ${tag}`,
      });
      await startTurn(page.request, chatId, scripted(PROMPT, steps), model);
      // The reply ends on chat_sleep, with the sub-agents still held.
      await settled(page.request, chatId);

      const main = page.getByRole('main');
      await page.goto(`/chat/${chatId}`);
      await hydrated(page);
      await expect(main.getByText(ASLEEP)).toBeVisible();

      // ── The pill: two sub-agents, and the sleep counting down ──
      const pill = main.locator('[data-background-pill]');
      await expect(pill).toBeVisible();
      await expect(pill.locator('[data-background-count]')).toHaveText('2');
      await expect(pill.locator('[data-background-sleep-left]')).toHaveText(/^[34]:\d\d$/);
      await expect(pill).toHaveAttribute('aria-expanded', 'false');
      await shot('background-pill');

      // ── Everything at once, in double digits: does the pill fit, here and on a phone? ──
      if (SCREENS) {
        const many = <T>(count: number, one: (index: number) => T) =>
          Array.from({ length: count }, (_unused, index) => one(index));
        const busy = (index: number, more: Record<string, unknown>) => ({
          toolUseId: `shown-${index}-${JSON.stringify(more).length}`,
          taskId: null,
          taskNumber: index + 1,
          title: 'Find every caller of parseConfig',
          status: 'running',
          readOnly: false,
          script: false,
          scriptLine: null,
          steps: 3,
          maxSteps: 40,
          toolCalls: 12,
          lastTool: null,
          error: null,
          startedAt: new Date().toISOString(),
          finishedAt: null,
          ...more,
        });
        const full = {
          agents: [
            ...many(12, (index) => busy(index, {})),
            ...many(11, (index) =>
              busy(index, { script: true, scriptLine: 'Reading each ticket · 4 of 9 steps done' })
            ),
            ...many(10, (index) =>
              busy(index, { status: 'failed', error: 'It ran out of steps.' })
            ),
          ],
          sleep: {
            deadlineAt: new Date(Date.now() + 83 * 60_000).toISOString(),
            reason: 'the staging pipeline',
          },
          watches: many(14, (index) => ({
            id: `watch-${index}`,
            prNumber: 400 + index,
            repoFullName: 'acme/storefront',
            branch: 'release',
            pipelines: true,
            reviews: true,
            mergeWhenGreen: false,
            mergedInto: null,
            expiresAt: new Date(Date.now() + 86_400_000).toISOString(),
          })),
        };
        const background = `**/chats/${chatId}/background`;
        await page.route(background, (route) => route.fulfill({ json: full }));
        await expect(pill.locator('[data-background-scripts]')).toHaveText('11', {
          timeout: 15_000,
        });
        await expect(pill.locator('[data-background-watches]')).toHaveText('14');
        await shot('background-pill-full');
        // A phone, before the failures are looked at, scrolled up: the pill
        // at its widest, with the way back to the latest message on it.
        for (const width of [390, 320]) {
          await page.setViewportSize({ width, height: 844 });
          await main.getByText(ASLEEP).hover();
          await page.mouse.wheel(0, -4000);
          await expect(main.locator('[data-background-jump]')).toBeVisible();
          await shot(`background-pill-full-phone-${width}`);
          // It fits with room either side.
          const box = await main.locator('[data-background-activity] > div').last().boundingBox();
          expect(box?.width ?? width).toBeLessThan(width - 24);
        }
        await pill.click();
        await shot('background-pill-full-phone-open');
        await page.keyboard.press('Escape');
        await page.setViewportSize({ width: 1440, height: 900 });
        await pill.click();
        await shot('background-pill-full-open');
        await page.keyboard.press('Escape');
        await page.unroute(background);
        await expect(pill.locator('[data-background-count]')).toHaveText('2', { timeout: 15_000 });
      }

      // ── Leave the chat and come back: the pill is there again, from the
      //    page's own data, with the sub-agents still at work ──
      await page.getByRole('navigation').getByRole('link', { name: 'Home', exact: true }).click();
      await expect(page).toHaveURL(/\/home|\/$/);
      await expect(pill).toHaveCount(0);
      await page.goBack();
      await expect(main.getByText(ASLEEP)).toBeVisible();
      await expect(pill).toBeVisible();
      await expect(pill.locator('[data-background-count]')).toHaveText('2');
      await page
        .getByRole('navigation', { name: 'Chats' })
        .getByRole('link', { name: `Staging deploy ${tag}` })
        .click();
      await expect(pill.locator('[data-background-count]')).toHaveText('2');
      await expect(pill.locator('[data-background-sleep-left]')).toHaveText(/^[34]:\d\d$/);

      // ── Its details: one row per sub-agent, by its task, and the sleep ──
      await pill.click();
      const panel = main.locator('[data-background-panel]');
      await expect(panel).toBeVisible();
      const agents = panel.locator('[data-background-agent="running"]');
      await expect(agents).toHaveCount(2);
      // Oldest first by start: the two started together, so either may lead.
      await expect(agents.filter({ hasText: '#1 Find every caller of parseConfig' })).toHaveCount(
        1
      );
      await expect(agents.filter({ hasText: '#2 Run the suite and fix what fails' })).toHaveCount(
        1
      );
      const sleep = panel.locator('[data-background-sleep]');
      await expect(sleep).toContainText('Asleep until');
      await expect(sleep).toContainText('waiting for the staging pipeline');
      await expectNoHorizontalOverflow(page);
      await shot('background-details');

      // Escape shuts them and gives the pill back.
      await page.keyboard.press('Escape');
      await expect(panel).toHaveCount(0);

      // ── The same, at phone width ──
      const desktop = page.viewportSize();
      await page.setViewportSize({ width: 390, height: 844 });
      await expect(pill).toBeVisible();
      await expectNoHorizontalOverflow(page);
      await shot('background-pill-mobile');

      // ── The pill covers nothing: the thread ends with room for it, and on
      //    a short screen the way back to the latest message is its first press ──
      await page.setViewportSize({ width: 390, height: 520 });
      const last = main.getByText(ASLEEP);
      const clearOfPill = async () => {
        const [text, over] = await Promise.all([last.boundingBox(), pill.boundingBox()]);
        return text !== null && over !== null && text.y + text.height <= over.y;
      };
      const jump = main.locator('[data-background-jump]');
      await main.getByText(PROMPT).scrollIntoViewIfNeeded();
      await expect(jump).toBeVisible();
      // One way back, not two: the thread's own button stands down for the pill's.
      await expect(main.getByRole('button', { name: 'Jump to latest' })).toHaveCount(1);
      await shot('background-pill-jump-mobile');
      await jump.click();
      await expect(jump).toHaveCount(0);
      await expect(last).toBeInViewport();
      await expect.poll(clearOfPill).toBe(true);
      await page.setViewportSize({ width: 390, height: 844 });
      await pill.click();
      await expect(panel).toBeVisible();
      await expect(panel.locator('[data-background-agent]')).toHaveCount(2);
      await expectNoHorizontalOverflow(page);
      const box = await panel.boundingBox();
      expect(box && box.x >= 0 && box.x + box.width <= 390).toBe(true);
      await shot('background-details-mobile');
      if (desktop) await page.setViewportSize(desktop);

      // ── Stop one sub-agent: it leaves the list and the count ──
      await expect(panel).toBeVisible();
      const stopped = page.waitForResponse(
        (response) => response.url().includes('/subagents/') && response.url().endsWith('/stop')
      );
      // The two start side by side, so which is listed first is not fixed:
      // the row is found by its task.
      await agents
        .filter({ hasText: '#1 Find every caller of parseConfig' })
        .getByRole('button', { name: /^Stop the helper bot on #1/ })
        .click();
      expect((await stopped).ok()).toBe(true);
      await expect(agents).toHaveCount(1);
      await expect(pill.locator('[data-background-count]')).toHaveText('1');

      // ── Wake now, read from further up: the sleep ends, the woken turn
      //    writes, and the way back becomes the way to that new message ──
      await main.getByText(PROMPT).scrollIntoViewIfNeeded();
      await expect(main.locator('[data-background-jump="latest"]')).toBeVisible();
      await sleep.getByRole('button', { name: 'Wake now' }).click();
      await expect(main.getByText('Sleep ended early', { exact: false })).toBeVisible({
        timeout: 30_000,
      });
      await expect(main.getByText(FINAL)).toBeVisible({ timeout: 30_000 });
      await settled(page.request, chatId);
      const toMessage = main.locator('[data-background-jump="message"]');
      await expect(toMessage).toBeVisible();
      await expect(toMessage).toHaveAccessibleName('Jump to the new message');
      await expect(main.getByText(FINAL)).not.toBeInViewport();
      await shot('background-pill-new-message');
      await toMessage.click();
      await expect(main.getByText(FINAL)).toBeInViewport();
      await expect(toMessage).toHaveCount(0);
      await expect(pill.locator('[data-background-sleep-left]')).toHaveCount(0);
      await expect(pill.locator('[data-background-count]')).toHaveText('1');

      // ── The last sub-agent reports: nothing is left, and the pill goes ──
      await releaseStub(page.request, hold);
      await expect(pill).toHaveCount(0, { timeout: 30_000 });
    } finally {
      await releaseStub(page.request, hold).catch(() => {});
      await removeModel(page.request, model);
    }
  });
});
