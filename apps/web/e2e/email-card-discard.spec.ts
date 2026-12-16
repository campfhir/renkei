/**
 * why: the rules are lib/mcp-widgets/src/email-compose.model.test.ts: each
 * draft's decision kept under its own key, which fields each kind of card makes
 * editable, what Discard and an edited reply send, what a refusal leaves. The
 * one press left here is a Discard, end to end.
 *
 * why: Outlook's draft tools need a Microsoft grant, which only an OAuth
 * sign-in makes. What they would have answered the model with is handed to the
 * page as each turn's rows at the stream's browser edge
 * (e2e/support/tool-cards.ts), and the card's `tools/call`, which for real
 * would reach Microsoft Graph, is answered there too.
 *
 * why: the discarded card's receipt after a reload is not reached. A reload
 * renders the chat from the server's own rows, which hold no card, so the
 * discard test checks the receipt and the other card on the live page.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { LLM_STUB_REPLY } from './constants';
import { pointerReaches } from './support/settle';
import { addStubModel, removeModel } from './support/stub-model';
import { createChat, sendForCards, widgetUri, type ToolCard } from './support/tool-cards';
import { reviewShot } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');
const EMAIL_COMPOSE_URI = widgetUri('email-compose.ts', 'email-compose');

// why: staging the stand-in model on the roster takes an operator.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

interface Draft {
  toolUseId: string;
  draftId: string;
  subject: string;
  body: string;
  /** invariant: set on a reply card: the message it answers. */
  replyTo?: string;
}

function emailCard(draft: Draft): ToolCard {
  return {
    toolUseId: draft.toolUseId,
    tool: draft.replyTo ? 'outlook_reply_preview' : 'outlook_send_mail_preview',
    input: { to: ['vendor@example.com'], subject: draft.subject, body: draft.body },
    content: 'The email is drafted and awaiting the user’s decision on the preview card.',
    uiResourceUri: EMAIL_COMPOSE_URI,
    structuredContent: {
      kind: draft.replyTo ? 'reply' : 'compose',
      draftId: draft.draftId,
      ...(draft.replyTo ? { messageId: draft.replyTo } : {}),
      to: ['vendor@example.com'],
      cc: [],
      bcc: [],
      subject: draft.subject,
      body: draft.body,
      bodyHtml: `<p>${draft.body}</p>`,
    },
  };
}

function draftFor(which: 'a' | 'b'): Draft {
  return {
    toolUseId: `toolu_email_${which}_${randomUUID().slice(0, 8)}`,
    draftId: `AAMkAD-${randomUUID()}`,
    subject: which === 'a' ? 'Invoice question' : 'Invoice question, take two',
    body: which === 'a' ? 'Hi — about invoice 1042.' : 'Hello again — invoice 1042.',
  };
}

async function openChat(page: Page, testInfo: TestInfo) {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  const title = `Email the vendor (${tag})`;
  const chatId = await createChat(page.request, { modelId, title });
  await page.goto(`/chat/${chatId}`);
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
  return { modelId, chatId };
}

async function mockGraph(page: Page): Promise<unknown[]> {
  const calls: unknown[] = [];
  await page.route('**/chat/chats/*/widget/tool-call', async (route) => {
    const body: unknown = route.request().postDataJSON();
    calls.push(body);
    await route.fulfill({ json: { result: { content: [{ type: 'text', text: 'Discarded.' }] } } });
  });
  return calls;
}

async function expectEditable(page: Page, card: number, text: string): Promise<void> {
  const frame = page.frameLocator('iframe[title="Preview card"]').nth(card);
  const body = frame.locator('textarea');
  await expect(body).toBeVisible();
  await expect(body).toBeEditable();
  await body.fill(text);
  await expect(body).toHaveValue(text);
  const subject = frame.locator('input').nth(1);
  await subject.fill('Edited subject');
  await expect(subject).toHaveValue('Edited subject');
}

test('a card already on the page stays editable after another card is discarded', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(150_000);
  let modelId: string | null = null;
  try {
    const chat = await openChat(page, testInfo);
    modelId = chat.modelId;
    const calls = await mockGraph(page);
    const discarded = draftFor('a');

    await sendForCards(page, {
      ...chat,
      prompt: 'Email the vendor, and draft one more.',
      assistantText: 'Here are the drafts — nothing is sent until you confirm.',
      cards: [emailCard(discarded), emailCard(draftFor('b'))],
    });

    await expect(page.locator('iframe[title="Preview card"]')).toHaveCount(2);
    const first = page.frameLocator('iframe[title="Preview card"]').first();
    const discard = first.getByRole('button', { name: 'Discard' });
    await expect(discard).toBeEnabled();
    // why: the card has just opened and sized itself to its form. Until Chrome
    // routes the pointer to the button as drawn now, a press can land on what
    // was there before and the card never hears it (AGENTS.md, "Pitfalls").
    await pointerReaches(page, discard);
    await discard.click();
    await expect(first.locator('.done-headline')).toHaveText('Discarded');
    expect(calls).toEqual([
      expect.objectContaining({
        name: 'outlook_discard_draft_confirm',
        arguments: { draftId: discarded.draftId },
      }),
    ]);
    await expect(page.getByText(LLM_STUB_REPLY).first()).toBeVisible();

    await expectEditable(page, 1, 'Typed after the other card was discarded.');
  } finally {
    if (modelId) await removeModel(page.request, modelId);
  }
});

test('a reply card is a live form in the browser — recipients, subject and text — at a phone’s width too', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(150_000);
  const reply = { ...draftFor('a'), subject: 'RE: Invoice 1042', replyTo: 'AAMkAD-msg-1042' };
  let modelId: string | null = null;
  try {
    const chat = await openChat(page, testInfo);
    modelId = chat.modelId;
    await sendForCards(page, {
      ...chat,
      prompt: 'Reply to the vendor.',
      assistantText: 'Here’s the draft — nothing is sent until you confirm.',
      cards: [emailCard(reply)],
    });

    const frame = page.frameLocator('iframe[title="Preview card"]').first();
    await expect(
      frame.getByText('The quoted thread below your text is included on send.')
    ).toBeVisible();
    await frame.locator('input').first().fill('vendor@example.com, ap@example.com');
    await frame.locator('input').nth(1).fill('RE: Invoice 1042 — paid');
    const body = frame.locator('textarea');
    await expect(body).toHaveValue(reply.body);
    await body.fill('Thanks — paid today.');
    await expect(body).toHaveValue('Thanks — paid today.');
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(body).toBeVisible();
    await expect(frame.getByRole('button', { name: 'Send' })).toBeVisible();
    await reviewShot(page, {
      path: path.join(RESULTS, 'screens', testInfo.project.name, 'email-reply-editable.png'),
      fullPage: true,
    });
  } finally {
    if (modelId) await removeModel(page.request, modelId);
  }
});
