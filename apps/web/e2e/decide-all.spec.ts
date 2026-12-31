/**
 * Several preview cards of one reply, decided on one press: the bar under
 * the last card (decide-all.model.ts, whose test holds the rules — when it
 * is offered, the order, a press that does not go through).
 *
 * What only a browser shows, once: three real cards in their frames each
 * say they are waiting, "Approve all 3" has every one run its own confirm
 * (the twin's call is answered at the browser edge, as in
 * act-preview.spec.ts), each draws its receipt, the model answers once
 * with all three decisions in hand, and the decided cards leave no empty
 * room behind them in the thread.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { LLM_STUB_REPLY } from './constants';
import { addStubModel, removeModel } from './support/stub-model';
import { previewChat } from './support/preview-cards';
import { connectJira } from './support/connectors';
import { readChat } from './support/chat';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

const ISSUES = ['PROJ-1', 'PROJ-2', 'PROJ-3'];

test('Approve all confirms every waiting card, and the model answers once', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(150_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  let modelId: string | null = null;
  try {
    const confirmed: unknown[] = [];
    await page.route('**/chat/chats/*/widget/tool-call', async (route) => {
      const call = route.request().postDataJSON();
      confirmed.push(call.arguments.issueKey);
      await route.fulfill({
        json: {
          result: {
            content: [{ type: 'text', text: `Commented on ${call.arguments.issueKey}.` }],
            isError: false,
            meta: {},
          },
        },
      });
    });

    await connectJira(page);
    modelId = await addStubModel(page.request, tag);
    const { chatId } = await previewChat(page, {
      modelId,
      title: `Decide all (${tag})`,
      prompt: 'Tell all three they look good.',
      steps: [
        {
          text: 'Here are previews — nothing changes until you confirm.',
          tools: ISSUES.map((issueKey) => ({
            name: 'jira_add_comment_preview',
            input: { issueKey, comment: 'Looks good.' },
          })),
        },
        { text: 'Waiting on your decisions.' },
      ],
    });
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);

    const main = page.getByRole('main');
    const bar = main.locator('[data-decide-all]');
    await expect(bar).toContainText('3 waiting');
    await bar.getByRole('button', { name: 'Approve all 3' }).click();

    for (const [index, issueKey] of ISSUES.entries()) {
      const frame = main.frameLocator('iframe[title="Preview card"]').nth(index);
      await expect(frame.locator('.done-headline')).toHaveText(`Commented on ${issueKey}.`);
    }
    // Each card ran its own confirm, top to bottom, and the bar has no more to offer.
    expect(confirmed).toEqual(ISSUES);
    await expect(bar).toHaveCount(0);

    // One reply, with every decision on the record before it.
    await expect(page.getByText(LLM_STUB_REPLY).first()).toBeVisible();
    await expect
      .poll(async () => {
        const view = await readChat(page.request, chatId);
        return view.messages.filter((message) => message.kind === 'decision').length;
      })
      .toBe(3);
    await expect(page.getByText(LLM_STUB_REPLY)).toHaveCount(1);

    // The decisions that opened no turn take no room: the reply to the
    // last one sits one gap under the reply before it, not three.
    const before = await main.getByRole('button', { name: 'Copy' }).first().boundingBox();
    const reply = await page.getByText(LLM_STUB_REPLY).first().boundingBox();
    expect((reply?.y ?? 0) - ((before?.y ?? 0) + (before?.height ?? 0))).toBeLessThan(40);
  } finally {
    if (modelId) await removeModel(page.request, modelId);
  }
});
