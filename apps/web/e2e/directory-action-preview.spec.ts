/**
 * why: ADManager's preview tool needs an ADManager connection the suite's
 * server cannot make. What it would have answered the model with is handed to
 * the page as the turn's rows at the stream's browser edge
 * (e2e/support/tool-cards.ts), and the confirm button's `tools/call` is
 * answered there too. The turn, the note and the model's reply after it are
 * real.
 *
 * why: the card's rules (what a preview shows, which receipt it opens on, what
 * Confirm sends, what confirming or cancelling leaves) are
 * lib/mcp-widgets/src/directory-action-preview.model.test.ts. Left here is what
 * only a browser shows: a group list of dozens or hundreds stays inside a
 * bounded, scrollable region in the real iframe, the frame shrinks back once
 * decided, it fits a phone, and one Confirm press goes end to end.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { LLM_STUB_REPLY } from './constants';
import { addStubModel, removeModel } from './support/stub-model';
import { createChat, sendForCards, widgetUri, type ToolCard } from './support/tool-cards';
import { reviewShot } from './support/screens';

const MOBILE_VIEWPORT = { width: 390, height: 844 };
const COLD = { timeout: 30_000 };
const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const PROMPT = 'Give Jane Doe the same groups as Sam Source.';

const DIRECTORY_ACTION_PREVIEW_URI = widgetUri(
  'directory-action-preview.ts',
  'directory-action-preview'
);

// why: staging the stand-in model on the roster takes an operator.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

/**
 * why: 120 is plenty to show the pill list scrolls instead of dropping entries
 * or stretching the card unusably tall.
 */
const MANY_GROUPS = Array.from({ length: 120 }, (_, i) => `Dept-${String(i + 1).padStart(3, '0')}`);

const COPY_GROUPS_INPUT = {
  instanceId: 'i1',
  domainName: 'corp.example.com',
  samAccountName: 'jdoe',
  groupNames: MANY_GROUPS,
};

function structuredContent(previewId: string) {
  return {
    kind: 'directory_action',
    previewId,
    action: 'Copy group membership',
    tone: 'neutral',
    title: 'Copy groups from Sam Source to Jane Doe',
    subtitle: 'ADManager Plus prod · corp.example.com',
    person: { name: 'Jane Doe', detail: 'jdoe · corp.example.com' },
    secondaryPerson: { label: 'Copying groups from', name: 'Sam Source', detail: 'ssource' },
    groupLists: [{ label: 'Groups to add', groups: MANY_GROUPS, tone: 'add' }],
    confirmTool: 'admanager_add_user_to_groups_confirm',
    confirmLabel: 'Copy groups',
    confirmArgs: COPY_GROUPS_INPUT,
  };
}

function previewCard(previewId: string): ToolCard {
  return {
    toolUseId: `toolu_dirpreview_${previewId.slice(0, 8)}`,
    tool: 'admanager_copy_group_membership_preview',
    input: {
      instanceId: 'i1',
      domainName: 'corp.example.com',
      targetSam: 'jdoe',
      sourceSam: 'ssource',
    },
    content:
      'The group copy is awaiting the user’s decision on the preview card. ' +
      'Do not write it another way and do not repeat its contents in your reply.',
    uiResourceUri: DIRECTORY_ACTION_PREVIEW_URI,
    structuredContent: structuredContent(previewId),
  };
}

async function openCardChat(page: Page, modelId: string, tag: string) {
  const title = `AD directory action (${tag})`;
  const chatId = await createChat(page.request, { modelId, title });
  await page.goto(`/chat/${chatId}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  await sendForCards(page, {
    chatId,
    modelId,
    prompt: PROMPT,
    assistantText: 'Here’s a preview — nothing changes until you confirm.',
    cards: [previewCard(randomUUID())],
  });
  return chatId;
}

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(RESULTS, 'screens', testInfo.project.name, name),
    fullPage: true,
  });
}

function noteLine(page: Page, text: string) {
  return page.locator('p[title]', { hasText: text });
}

/**
 * why: the host iframe (widget-card.tsx) sizes itself from `size-changed`
 * messages the card posts after it renders, with its own 120ms CSS transition
 * on top. A check inside the iframe's document (anything through
 * `frameLocator`) can hold well before the outer element has caught up, which
 * let a full-page screenshot clip a still-growing card. So poll the host
 * element itself.
 */
function cardHeight(page: Page): Promise<number> {
  return page
    .locator('iframe[title="Preview card"]')
    .boundingBox()
    .then((box) => box?.height ?? 0);
}
async function waitForCardHeightAtLeast(page: Page, minHeight: number): Promise<void> {
  await expect.poll(() => cardHeight(page), COLD).toBeGreaterThanOrEqual(minHeight);
}
async function waitForCardHeightBelow(page: Page, maxHeight: number): Promise<void> {
  await expect.poll(() => cardHeight(page), COLD).toBeLessThan(maxHeight);
}

test('a long group list stays inside a bounded, scrollable pane, with every group still confirmed', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(150_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const confirmCall: { value: { name: unknown; arguments: unknown } | null } = { value: null };
    await page.route('**/chat/chats/*/widget/tool-call', async (route) => {
      confirmCall.value = route.request().postDataJSON();
      await route.fulfill({
        json: {
          result: {
            content: [{ type: 'text', text: 'Added Jane Doe to 120 groups.' }],
            isError: false,
            meta: {},
          },
        },
      });
    });

    await openCardChat(page, modelId, tag);

    const frame = page.frameLocator('iframe[title="Preview card"]');
    await expect(frame.locator('.card-title')).toHaveText(
      'Copy groups from Sam Source to Jane Doe'
    );

    await expect(frame.locator('.group-count')).toHaveText('(120)');
    await expect(frame.locator('.chip-row .chip')).toHaveCount(120);

    // why: 150 is well short of what 120 wrapped pills would take unclipped, so
    // the list is bounded and cannot grow the card past a reviewable height.
    const listBox = await frame.locator('.chip-row').boundingBox();
    expect(listBox).not.toBeNull();
    expect(listBox?.height ?? Infinity).toBeLessThan(150);

    const confirmButton = frame.getByRole('button', { name: 'Copy groups' });
    await expect(confirmButton).toBeVisible();
    await waitForCardHeightAtLeast(page, 400);
    await shot(page, testInfo, 'directory-action-preview-groups.png');

    await confirmButton.click();
    await expect(frame.locator('.done-headline')).toHaveText('Added Jane Doe to 120 groups.');
    // why: a decided card must collapse, not leave a tall iframe with a
    // two-line receipt over blank space. bridge.ts's watchSize measures
    // document.body's own rendered height, which shrinks with its content, for
    // this reason.
    await waitForCardHeightBelow(page, 150);
    await shot(page, testInfo, 'directory-action-preview-done.png');

    expect(confirmCall.value).toMatchObject({
      name: 'admanager_add_user_to_groups_confirm',
      arguments: { groupNames: MANY_GROUPS },
    });

    await expect(page.getByText(LLM_STUB_REPLY).first()).toBeVisible();

    await expect(
      noteLine(
        page,
        'The user confirmed "Copy groups from Sam Source to Jane Doe" on the preview card'
      )
    ).toHaveCount(0);
  } finally {
    await removeModel(page.request, modelId);
  }
});

test('the card still renders at phone width with a long group list', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(150_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    await page.setViewportSize(MOBILE_VIEWPORT);
    await openCardChat(page, modelId, tag);

    const frame = page.frameLocator('iframe[title="Preview card"]');
    await expect(frame.locator('.card-title')).toHaveText(
      'Copy groups from Sam Source to Jane Doe'
    );
    await expect(frame.locator('.chip-row .chip')).toHaveCount(120);
    await expect(frame.getByRole('button', { name: 'Copy groups' })).toBeVisible();
    await waitForCardHeightAtLeast(page, 400);
    const bodyWidth = await page.evaluate(() => document.documentElement.scrollWidth);
    expect(bodyWidth).toBeLessThanOrEqual(MOBILE_VIEWPORT.width);
    await shot(page, testInfo, 'directory-action-preview-mobile.png');
  } finally {
    await removeModel(page.request, modelId);
  }
});
