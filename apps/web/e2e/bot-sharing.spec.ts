/**
 * Sharing a bot, end to end in two browsers — what only a browser shows:
 * sharing on the owner's Team tab renders on the real server and its dialog
 * sends the share that was chosen; the person it is shared with finds the
 * bot among their own, with Message and nothing else, and the bot's own
 * page takes them to messaging it; and when they ask it for something
 * that changes data, their chat says the task waits for the owner, by
 * name, with no way into the owner's task. The dialog fits a phone.
 *
 * The bot is scripted to want a change the moment it is asked (a card,
 * which it would post without asking for its owner), so "Ask me first" is
 * what holds it.
 *
 * Where the rules are (not pressed through here): what the dialog starts
 * as, offers and sends — app/(app)/agents/[agentId]/sharing.model.test.ts;
 * what each kind of share admits a person to —
 * lib/agents/access-grants.test.ts; what the bot may change for who asked
 * — packages/agents/src/asked-by.test.ts and the worker's engine test.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { APP_BASE_URL } from './constants';
import { createAgent } from './support/agents';
import { createChat } from './support/chat';
import { choosePerson } from './support/people';
import { createPerson, signIn } from './support/person';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted, stubScript, toolStep } from './support/stub-model';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

test('a bot shared to be asked: the owner shares it, the other person asks, and the change waits for the owner by name', async ({
  page,
  person,
  browser,
  request,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const agentName = `Shared ${tag}`;
  const ownerName = `Olive Owner ${tag}`;
  // An operator, to put the scripted model on the roster.
  const owner = await createPerson(request, {
    displayName: ownerName,
    roles: ['renkei-user', 'renkei-operator'],
  });
  const ownerContext = await browser.newContext({
    reducedMotion: 'reduce',
    baseURL: APP_BASE_URL,
  });
  await signIn(ownerContext, owner);
  const ownerPage = await ownerContext.newPage();

  const modelId = await addStubModel(ownerPage.request, tag);
  const agentId = await createAgent(ownerPage.request, {
    name: agentName,
    llmModelId: modelId,
    instructions: [
      '## Goal',
      '',
      'Flag what you are asked about.',
      '',
      stubScript([
        toolStep('stage_actions', {
          summary: 'Wants to post a card.',
          actions: [
            {
              tool: 'card_create',
              args: { title: 'Flagged', summary: 'Someone asked for this.' },
              reason: 'The task asked for a flag.',
            },
          ],
        }),
      ]),
    ].join('\n'),
  });

  try {
    // The owner: the tab starts with nobody, and the dialog starts careful.
    await ownerPage.goto(`/agents/${agentId}?tab=team`);
    const tab = ownerPage.getByRole('main').getByRole('region', { name: 'Shared with' });
    await expect(tab.getByText('Only you have this bot for now.')).toBeVisible();
    await hydrated(ownerPage);
    await tab.getByRole('button', { name: 'Share with someone' }).click();
    const dialog = ownerPage.getByRole('dialog', { name: 'Share this bot' });
    await expect(dialog.getByRole('radio', { name: /^Ask it/ })).toBeChecked();
    await expect(dialog.getByRole('radio', { name: /^Ask me first/ })).toBeChecked();
    await expect(dialog.getByText('This bot does the work as you', { exact: false })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Share', exact: true })).toBeDisabled();

    // At a phone's width the dialog still fits.
    await ownerPage.setViewportSize(MOBILE_VIEWPORT);
    expect(
      await ownerPage.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    ).toBeLessThanOrEqual(0);
    await ownerPage.setViewportSize({ width: 1280, height: 800 });

    await choosePerson(dialog.getByRole('combobox', { name: 'With' }), person.subject);
    const shared = ownerPage.waitForRequest(
      (sent) => sent.method() === 'POST' && sent.url().endsWith(`/api/agents/${agentId}/access`)
    );
    await dialog.getByRole('button', { name: 'Share', exact: true }).click();
    expect((await shared).postDataJSON()).toEqual({
      granteeSubject: person.subject,
      access: 'ask',
      changes: 'ask',
      expiresAt: null,
    });
    await expect(dialog).toBeHidden();
    const row = tab.getByRole('listitem').filter({ hasText: person.displayName });
    await expect(row).toContainText('Can ask it · changes ask you first');

    // The other person: the bot is among their own, to message and no more.
    await page.goto('/agents');
    const card = page
      .getByRole('main')
      .getByRole('list', { name: 'Shared with you' })
      .getByRole('listitem')
      .filter({ hasText: agentName });
    await expect(card).toContainText(`Shared by ${ownerName}`);
    await expect(card).toContainText('You can ask it');
    await expect(card.getByRole('link', { name: 'Message' })).toBeVisible();
    await expect(card.getByRole('button', { name: `More for ${agentName}` })).toHaveCount(0);
    await expect(card.getByRole('link', { name: agentName })).toHaveCount(0);

    // Its page is its owner's: the way in is to message it.
    // It lands on a new chat with the bot, which the app then opens as a
    // chat of its own: wait for that one before going anywhere else.
    await page.goto(`/agents/${agentId}`);
    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}(\?|$)/);

    // Asked for a change, it prepares one, and that waits for the owner.
    const chatId = await createChat(page.request, {
      llmModelId: modelId,
      title: `Flag it ${tag}`,
    });
    await page.goto(`/chat/${chatId}`);
    const main = page.getByRole('main');
    const box = main.getByRole('textbox', { name: 'Message' });
    await expect(main.getByRole('button', { name: `Ask ${agentName}` })).toBeVisible();
    await box.fill('@Sha');
    await page
      .getByRole('listbox', { name: 'Bots you can ask' })
      .getByRole('option', { name: new RegExp(agentName) })
      .click();
    const task = 'Flag the INC-42 deployment.';
    await box.fill(
      scripted(task, [
        toolStep('chat_ask_agent', { agent_id: agentId, task }, 'Handing this to the bot.'),
        { text: 'The bot is on it.' },
      ])
    );
    await box.press('Enter');
    const ask = main.locator('[data-agent-ask]');
    await expect(ask.locator('[data-agent-ask-status]')).toHaveText(
      `Waiting for ${ownerName} to approve or answer ${agentName}`,
      { timeout: 60_000 }
    );
    await expect(ask.getByRole('link', { name: 'View task' })).toHaveCount(0);

    // The owner changes their mind about this person: the row says so.
    await row.getByRole('button', { name: `Change for ${person.displayName}` }).click();
    const change = ownerPage.getByRole('dialog', { name: 'Change how it is shared' });
    await change.getByRole('radio', { name: /^Don’t allow/ }).check();
    await change.getByRole('button', { name: 'Save' }).click();
    await expect(change).toBeHidden();
    await expect(row).toContainText('Can ask it · no changes');

    // And takes the bot back: nobody has it.
    await row.getByRole('button', { name: `Remove ${person.displayName}` }).click();
    await expect(tab.getByText('Only you have this bot for now.')).toBeVisible();
  } finally {
    await ownerPage.request.delete(`/api/agents/${agentId}`);
    await removeModel(ownerPage.request, modelId);
    await ownerContext.close();
  }
});
