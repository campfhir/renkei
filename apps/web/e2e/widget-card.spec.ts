/**
 * why: the reply is a real turn (e2e/support/preview-cards.ts), the widget HTML
 * is the real built bundle served by the real widgets route, and the
 * `ui/update-model-context` a decision sends is a real write that opens a real
 * turn. Only the confirm button's `tools/call` is answered at the browser edge,
 * since for real it would reach Jira.
 *
 * why: what is left here is what only a browser shows: the one press through
 * the real frame to the server and back (the @smoke test), and the card at a
 * phone's width. The rules moved. The host protocol:
 * app/(app)/chat/_components/widget-card.model.test.ts. What the card shows and
 * sends: lib/mcp-widgets/src/issue-preview.model.test.ts. A stale card refusing
 * to re-run its confirm tool: widget/tool-call/route.test.ts. Two cards from
 * one reply opening exactly one turn: widget/model-context/route.test.ts (both
 * on Postgres).
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { connectJira } from './support/connectors';
import { addStubModel, removeModel, type StubStep } from './support/stub-model';
import { ISSUE_INPUT, preview, previewChat, turnsOf } from './support/preview-cards';
import { reviewShot } from './support/screens';

// why: the stand-in model is an operator's to put on the roster.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const MOBILE_VIEWPORT = { width: 390, height: 844 };
/**
 * why: first hits compile routes in `next dev`: the iframe, the model-context
 * route, the stream.
 */
const COLD = { timeout: 30_000 };

const ANSWER = 'Noted — that is settled on the card.';

let modelId = '';
let tag = '';

test.beforeEach(async ({ page, person: _person }, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-light', 'One project is enough for the card.');
  test.slow();
  tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  await connectJira(page);
  modelId = await addStubModel(page.request, tag);
});

test.afterEach(async ({ page }, testInfo) => {
  if (testInfo.project.name !== 'desktop-light') return;
  await removeModel(page.request, modelId);
});

function steps(previews: Record<string, unknown>[], said: string): StubStep[] {
  return [
    { text: said, tools: previews.map(preview) },
    { text: 'Waiting on your decision.' },
    { text: ANSWER },
  ];
}

async function oneCard(page: Page) {
  const title = `Rotate the webhook secret (${tag})`;
  const staged = await previewChat(page, {
    modelId,
    title,
    prompt: 'File a task to rotate the Zoom webhook secret.',
    steps: steps([ISSUE_INPUT], 'Here’s a preview — nothing is created until you confirm.'),
  });
  return { ...staged, title };
}

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(
      import.meta.dirname,
      '..',
      'test-results',
      'screens',
      testInfo.project.name,
      name
    ),
    fullPage: true,
  });
}

/**
 * invariant: the note line the decision became (message-list.tsx's PersonNote)
 * is a small `<p>` carrying the whole text as its title.
 */
function noteLine(page: Page, text: string) {
  return page.locator('p[title]', { hasText: text }).filter({ visible: true });
}

/**
 * why: scoped to the main column, since a streamed render can hold a hidden
 * copy.
 */
function cardFrame(page: Page) {
  return page.getByRole('main').frameLocator('iframe[title="Preview card"]');
}

async function decided(page: Page, chatId: string): Promise<void> {
  await expect
    .poll(async () => {
      const { running, decisions } = await turnsOf(page, chatId);
      return { running, decided: decisions > 0 };
    }, COLD)
    .toEqual({ running: false, decided: true });
}

test('a preview tool renders its card, and confirming it runs the real tool call and the model replies @smoke', async ({
  page,
  browser,
}, testInfo) => {
  const { chatId, title } = await oneCard(page);

  const confirmCall: { value: { name: unknown; arguments: unknown } | null } = { value: null };
  await page.route('**/chat/chats/*/widget/tool-call', async (route) => {
    confirmCall.value = route.request().postDataJSON();
    await route.fulfill({
      json: {
        result: {
          content: [
            {
              type: 'text',
              // why: a blank line before the link, matching the real confirm
              // tools' shape (jira/write.ts).
              text: 'Created issue OPS-99.\n\n[Open in Jira](https://example.atlassian.net/browse/OPS-99)',
            },
          ],
          isError: false,
          meta: {},
        },
      },
    });
  });

  await page.goto(`/chat/${chatId}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();

  const frame = cardFrame(page);
  await expect(frame.locator('.card-title')).toHaveText('Create Jira issue');
  await expect(frame.locator('.card-subtitle').first()).toHaveText('OPS · Task');
  await expect(frame.getByText('Priority')).toBeVisible();
  await expect(frame.locator('.field-value', { hasText: 'High' })).toBeVisible();
  const confirmButton = frame.getByRole('button', { name: 'Create' });
  await expect(confirmButton).toBeVisible();
  await shot(page, testInfo, 'widget-card-preview.png');

  await confirmButton.click();
  await expect(frame.locator('.done-headline')).toHaveText('Created issue OPS-99.');
  const link = frame.getByRole('link', { name: 'Open in Jira' });
  await expect(link).toHaveAttribute('href', 'https://example.atlassian.net/browse/OPS-99');
  await shot(page, testInfo, 'widget-card-done.png');

  expect(confirmCall.value?.name).toBe('jira_create_issue_confirm');
  expect(confirmCall.value?.arguments).toMatchObject({
    projectKey: 'OPS',
    summary: 'Rotate the Zoom webhook secret',
  });

  // why: ui/update-model-context is not mocked. It writes a real decision row
  // that is also the user row of a new turn, so the model answers the decision
  // at once. The row itself draws no line: the card's receipt above already
  // shows what was done.
  await expect(page.getByText(ANSWER).filter({ visible: true })).toBeVisible();
  await expect(
    noteLine(page, 'The user confirmed "Create Jira issue" on the preview card')
  ).toHaveCount(0);
  await shot(page, testInfo, 'widget-card-replied.png');
  await decided(page, chatId);
  await expect(page.getByRole('button', { name: 'Send', exact: true })).toBeVisible();

  // invariant: the decision is durable (/widget/decision, a real write): a
  // reload shows the receipt instead of live buttons.
  await page.reload();
  await expect(frame.locator('.done-headline')).toHaveText('Created issue OPS-99.');
  await expect(frame.getByRole('link', { name: 'Open in Jira' })).toHaveAttribute(
    'href',
    'https://example.atlassian.net/browse/OPS-99'
  );
  await expect(frame.getByRole('button', { name: 'Create' })).toHaveCount(0);
  await expect(frame.locator('.card-title')).toHaveCount(0);
  await expect(page.getByText(ANSWER).filter({ visible: true })).toBeVisible();
  await expect(
    noteLine(page, 'The user confirmed "Create Jira issue" on the preview card')
  ).toHaveCount(0);

  // invariant: a second device, with no localStorage and no tools/call answer
  // wired up, resolves from the same durable decision.
  const cookies = await page.context().cookies();
  const fresh = await browser.newContext({ reducedMotion: 'reduce' });
  try {
    await fresh.addCookies(cookies);
    const freshPage = await fresh.newPage();
    await freshPage.goto(`/chat/${chatId}`);
    await expect(freshPage.getByRole('heading', { level: 1, name: title })).toBeVisible();
    const freshFrame = cardFrame(freshPage);
    await expect(freshFrame.locator('.done-headline')).toHaveText('Created issue OPS-99.');
    await expect(freshFrame.getByRole('button', { name: 'Create' })).toHaveCount(0);
  } finally {
    await fresh.close();
  }
});

test('the card still renders at phone width', async ({ page }, testInfo) => {
  const { chatId, title } = await oneCard(page);
  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.goto(`/chat/${chatId}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(cardFrame(page).locator('.card-title')).toHaveText('Create Jira issue');
  const bodyWidth = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(bodyWidth).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);
  await shot(page, testInfo, 'widget-card-mobile.png');
});

test('ui/open-link opens https, mailto and webexteams links and nothing else', async ({ page }) => {
  const { chatId, title } = await oneCard(page);
  await page.goto(`/chat/${chatId}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await expect(cardFrame(page).locator('.card-title')).toHaveText('Create Jira issue');

  await page.evaluate(() => {
    const calls: string[] = [];
    // eslint-disable-next-line @typescript-eslint/consistent-type-assertions
    (window as unknown as { __opened: string[] }).__opened = calls;
    window.open = (url) => {
      calls.push(String(url));
      return null;
    };
  });

  const frame = page
    .getByRole('main')
    .locator('iframe[title="Preview card"]')
    .filter({ visible: true })
    .first()
    .contentFrame();
  const urls = [
    'javascript:alert(1)',
    'webex-unknown://x',
    'file:///etc/passwd',
    'http://example.com/',
    'https://example.atlassian.net/browse/OPS-1',
    'mailto:ann@example.com',
    'webexteams://im?email=ann@example.com',
  ];
  for (const [index, url] of urls.entries()) {
    await frame
      .locator('body')
      .evaluate((_body, message) => window.parent.postMessage(message, '*'), {
        jsonrpc: '2.0',
        id: 1000 + index,
        method: 'ui/open-link',
        params: { url },
      });
  }
  await expect
    .poll(() => page.evaluate(() => Reflect.get(window, '__opened')))
    .toEqual([
      'https://example.atlassian.net/browse/OPS-1',
      'mailto:ann@example.com',
      'webexteams://im?email=ann@example.com',
    ]);
});
