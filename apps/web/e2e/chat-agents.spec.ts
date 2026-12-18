/**
 * Agents in chat, end to end on the suite's app: the person picks one
 * of their agents with `@` in a chat's composer, the message goes out
 * addressed to it (the turn request names the agent), the chat hands it
 * the task (`chat_ask_agent`, scripted on the stand-in model) without a
 * permission card — the person addressed it — and the agent's run, carried
 * out by the in-process agents worker on the stand-in model, comes back
 * as its own message in the thread; the bot is in the chat from then on,
 * and the chat — opened to it — keeps addressing it. Also: the chat
 * offers a bot that is not in it, the person says yes, and it joins; a
 * bot hands part of its task to another bot in the chat, for the person
 * or for itself (then it waits for the answer); the header's
 * "In this chat" dialog adds and removes a bot; a space's Team panel
 * adds and removes one; a bot that needs a go-ahead asks for it on a card
 * in the thread, and Approve there lets it finish; and a phone-width pass
 * over the message. Opened again, a chat brings its bots' answers with
 * the page: the task reads as a message to the bot and its reply as the
 * bot's own, with nothing fetched for a bot that has answered.
 *
 * What the picker offers and in what order, what the chip and card say in
 * each state, who counts as in the chat, and the team's rules are the
 * model tests' (agent-mention.model.test.ts, agent-ask-card.model.test.ts,
 * chat-members.model.test.ts, space-team.model.test.ts); who a bot may
 * hand work to is worker-agents' teammates.test.ts.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { test, expect } from './fixtures';
import { LLM_STUB_REPLY } from './constants';
import { addStubModel, removeModel, scripted, stubScript, toolStep } from './support/stub-model';
import { hydrated } from './support/settle';
import { createAgent } from './support/agents';
import { createChat } from './support/chat';
import { reviewShot } from './support/screens';

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const shot = (spaceName: string, name: string) =>
  path.join(import.meta.dirname, '..', 'test-results', 'screens', spaceName, name);

test('@-mentioning a bot hands it the task, and its reply lands on the card @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const agentName = `Triage ${tag}`;
  const modelId = await addStubModel(page.request, tag);
  // Unscripted, the agent's run finishes at once with the stub's summary.
  const agentId = await createAgent(page.request, {
    name: agentName,
    instructions: 'Look into what you are asked and reply with what you found.',
    llmModelId: modelId,
  });
  const task = 'Find who owns INC-42 and whether it is still open.';
  try {
    const chatId = await createChat(page.request, {
      llmModelId: modelId,
      title: `Who owns INC-42? ${tag}`,
    });
    await page.goto(`/chat/${chatId}`);
    const main = page.getByRole('main');

    // The empty chat names the agent; the composer's @ offers it.
    await expect(main.getByRole('button', { name: `Ask ${agentName}` })).toBeVisible();
    const box = main.getByRole('textbox', { name: 'Message' });
    await box.fill('@Tri');
    const list = page.getByRole('listbox', { name: 'Bots you can ask' });
    await list.getByRole('option', { name: new RegExp(agentName) }).click();
    await expect(
      main.locator('[data-agent-addressee]', { hasText: `To ${agentName}` })
    ).toBeVisible();

    // The chat's model hands the task over, then says so.
    await box.fill(
      scripted(task, [
        toolStep('chat_ask_agent', { agent_id: agentId, task }, 'Handing this to the bot.'),
        { text: 'The bot is on it; its reply will show here.' },
      ])
    );
    const turn = page.waitForRequest(
      (request) =>
        request.method() === 'POST' && /\/api\/chat\/chats\/[^/]+\/turns$/.test(request.url())
    );
    await box.press('Enter');
    const body: unknown = (await turn).postDataJSON();
    expect(body).toMatchObject({
      agentId,
      text: expect.stringMatching(new RegExp(`^@${agentName} `)),
    });

    // No permission card: the person addressed the agent themselves.
    const card = main.locator('[data-agent-ask]');
    // It appears once the chat's model has called chat_ask_agent.
    await expect(card).toBeVisible({ timeout: 30_000 });
    await expect(card.getByText(agentName, { exact: true })).toBeVisible();
    await expect(card.locator('[data-agent-ask-reply]')).toContainText(LLM_STUB_REPLY, {
      timeout: 30_000,
    });
    await expect(card.locator('[data-agent-ask-status]')).toHaveText(`${agentName} replied`);
    await expect(card.getByRole('link', { name: 'View task' })).toHaveAttribute(
      'href',
      new RegExp(`/agents/${agentId}/runs/[0-9a-f-]+$`)
    );
    await reviewShot(page, { path: shot(testInfo.project.name, 'chat-agents-01-replied.png') });

    // Opened again, the page brings the answer with it: the task reads as
    // a message to the bot, its reply sits under it as the bot's own, and
    // there is no fold to open — nor anything asked of the server for a
    // bot that has answered.
    const html = await (await page.request.get(`/chat/${chatId}`)).text();
    expect(html).toContain('data-agent-ask-reply');
    const asked: string[] = [];
    page.on('request', (request) => {
      if (request.url().includes('/agent-asks/')) asked.push(request.url());
    });
    await page.reload();
    await hydrated(page);
    const sent = card.locator('[data-agent-ask-task]');
    await expect(sent).toContainText(`To ${agentName}`);
    await expect(sent).toContainText(task);
    await expect(card.locator('[data-agent-ask-reply]')).toContainText(LLM_STUB_REPLY);
    await expect(card.locator('[data-agent-ask-status]')).toHaveText(`${agentName} replied`);
    await expect(card.getByRole('button', { name: `Reply to ${agentName}` })).toBeVisible();
    await expect(card.locator('details')).toHaveCount(0);
    await expect(card.getByText('The task it was given')).toHaveCount(0);
    await reviewShot(page, {
      path: shot(testInfo.project.name, 'chat-agents-01-conversation.png'),
    });
    expect(asked).toEqual([]);

    // It is in the chat now: its face is in the header. And this chat was
    // opened to it, so the next message is for it again without asking.
    await expect(
      main.getByRole('button', { name: `In this chat: ${agentName}. Add or remove bots` })
    ).toBeVisible();
    await expect(
      main.locator('[data-agent-addressee]', { hasText: `To ${agentName}` })
    ).toBeVisible();

    // A phone: the card and the chip fit the width.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(card).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    await page.request.delete(`/api/agents/${agentId}`);
    await removeModel(page.request, modelId);
  }
});

test('the chat offers a bot that is not in it; a yes adds it, and it hands part of the task to a teammate', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  const schedulerName = `Scheduler ${tag}`;
  const schedulerId = await createAgent(page.request, {
    name: schedulerName,
    instructions: 'Find a time that suits everyone and say which.',
    llmModelId: modelId,
  });
  const triageName = `Triage ${tag}`;
  const handed = 'Find a slot on Thursday for the INC-42 review.';
  // Its run hands part of the task to the other bot in the chat, then finishes.
  const triageId = await createAgent(page.request, {
    name: triageName,
    instructions: `Look into incidents. ${stubScript([
      toolStep('hand_to_teammate', { teammate: schedulerId, task: handed }, 'Over to scheduling.'),
    ])}`,
    llmModelId: modelId,
  });
  const task = 'Look into INC-42 and get a review on the calendar.';
  try {
    const chatId = await createChat(page.request, {
      llmModelId: modelId,
      title: `INC-42 review ${tag}`,
    });
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    const main = page.getByRole('main');

    // The person adds one bot themselves, from the header.
    await main.getByRole('button', { name: 'Add a bot to this chat' }).click();
    const dialog = page.getByRole('dialog', { name: 'In this chat' });
    await dialog.getByRole('searchbox', { name: 'Find a bot to add' }).fill(schedulerName);
    const added = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().endsWith(`/api/chat/chats/${chatId}/members`)
    );
    await dialog.getByRole('button', { name: `Add ${schedulerName} to this chat` }).click();
    expect((await added).status()).toBe(201);
    await expect(
      dialog.getByRole('list', { name: 'Bots in this chat' }).getByText(schedulerName)
    ).toBeVisible();
    await page.keyboard.press('Escape');

    // Nobody is named: the chat looks through the bots and offers the one that fits.
    const box = main.getByRole('textbox', { name: 'Message' });
    await box.fill(
      scripted(task, [
        toolStep('chat_list_bots', { query: 'Triage' }, 'Let me see who could help.'),
        toolStep(
          'chat_add_bot',
          { agent_id: triageId, task },
          'Triage knows incidents. Shall I bring it in?'
        ),
        { text: 'Triage is on it.' },
      ])
    );
    await box.press('Enter');

    // Bringing a bot in asks first, and names it.
    const ask = page.getByRole('group', { name: 'Permission needed' });
    await expect(ask).toBeVisible({ timeout: 30_000 });
    const card = main.locator('[data-agent-ask]').first();
    await expect(card.getByText(triageName, { exact: true })).toBeVisible();
    await expect(card.locator('[data-agent-ask-status]')).toContainText('Not in this chat yet');
    await ask.getByRole('button', { name: 'Allow once' }).click();

    // It joins, answers under its own name, and what it handed on shows beneath it.
    await expect(card.locator('[data-agent-joined]')).toHaveText(`${triageName} joined the chat`, {
      timeout: 30_000,
    });
    await expect(card.locator('[data-agent-ask-reply]').first()).toContainText(LLM_STUB_REPLY, {
      timeout: 30_000,
    });
    const handoff = card.locator('[data-agent-handoff]');
    await expect(handoff.getByText(schedulerName, { exact: true })).toBeVisible({
      timeout: 30_000,
    });
    await expect(handoff).toContainText(`${schedulerName} replied`, { timeout: 30_000 });
    await page.screenshot({ path: shot(testInfo.project.name, 'chat-agents-02-handoff.png') });

    // Both are in the chat now; the person takes one out again.
    await main.getByRole('button', { name: /^In this chat: / }).click();
    const members = dialog.getByRole('list', { name: 'Bots in this chat' });
    await expect(members.getByRole('listitem')).toHaveCount(2);
    await dialog.getByRole('button', { name: `Remove ${triageName} from this chat` }).click();
    await expect(members.getByRole('listitem')).toHaveCount(1);
    await expect(members.getByText(schedulerName)).toBeVisible();

    // A phone: the dialog fits the width.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(dialog).toBeVisible();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    await page.request.delete(`/api/agents/${triageId}`);
    await page.request.delete(`/api/agents/${schedulerId}`);
    await removeModel(page.request, modelId);
  }
});

test('a bot that asks a teammate for an answer waits for it, then replies with it', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  const schedulerName = `Scheduler ${tag}`;
  const schedulerId = await createAgent(page.request, {
    name: schedulerName,
    instructions: 'Find a time that suits everyone and say which.',
    llmModelId: modelId,
  });
  const triageName = `Triage ${tag}`;
  // It needs the answer itself: the hand-off says so, and its run waits.
  const triageId = await createAgent(page.request, {
    name: triageName,
    instructions: `Look into incidents. ${stubScript([
      toolStep(
        'hand_to_teammate',
        { teammate: schedulerId, task: 'Which slots are free on Thursday?', reply_to: 'me' },
        'I need the free slots first.'
      ),
    ])}`,
    llmModelId: modelId,
  });
  try {
    const chatId = await createChat(page.request, {
      llmModelId: modelId,
      title: `Review slot ${tag}`,
    });
    for (const agentId of [triageId, schedulerId]) {
      const added = await page.request.post(`/api/chat/chats/${chatId}/members`, {
        data: { agentId },
      });
      expect(added.status()).toBe(201);
    }
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    const main = page.getByRole('main');
    const box = main.getByRole('textbox', { name: 'Message' });
    await box.fill(
      scripted('Book the INC-42 review.', [
        toolStep('chat_ask_agent', { agent_id: triageId, task: 'Book the INC-42 review.' }),
        { text: 'Triage has it.' },
      ])
    );
    await box.press('Enter');

    // The teammate answers the bot, the bot wakes with that answer and replies itself.
    const card = main.locator('[data-agent-ask]').first();
    const handoff = card.locator('[data-agent-handoff]');
    await expect(handoff).toContainText(`${schedulerName} answered ${triageName}`, {
      timeout: 60_000,
    });
    await expect(card.locator('[data-agent-ask-status]').first()).toContainText(
      `${triageName} replied`,
      { timeout: 60_000 }
    );
    await expect(card.locator('[data-agent-ask-reply]').first()).toContainText(LLM_STUB_REPLY);
  } finally {
    await page.request.delete(`/api/agents/${triageId}`);
    await page.request.delete(`/api/agents/${schedulerId}`);
    await removeModel(page.request, modelId);
  }
});

test('a space’s Team panel adds one of your bots and takes it off again', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const agentName = `Billing ${tag}`;
  const agentId = await createAgent(page.request, {
    name: agentName,
    instructions: 'Answer billing questions.',
  });
  try {
    const space = await page.request.post('/api/spaces', {
      data: { name: `Billing cleanup ${tag}` },
    });
    expect(space.status(), await space.text()).toBe(201);
    const { spaceId } = await space.json();
    await page.goto(`/spaces/${spaceId}?tab=settings`);

    const team = page.getByRole('main').locator('[data-space-team]');
    await expect(team.getByText('Add the bots that work on this space')).toBeVisible();
    await team.getByRole('button', { name: 'Add a bot' }).click();
    const added = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().endsWith(`/api/spaces/${spaceId}/agents`)
    );
    await team.getByRole('button', { name: `Add ${agentName} to the team` }).click();
    expect((await added).status()).toBe(201);
    const members = team.getByRole('list', { name: 'Bots on this space' });
    await expect(members.getByText(agentName)).toBeVisible();
    await expect(members.getByText('Your bot', { exact: true })).toBeVisible();

    // It survives a reload: the team is the space's.
    await page.reload();
    await expect(members.getByText(agentName)).toBeVisible();

    await team.getByRole('button', { name: `Take ${agentName} off the team` }).click();
    await expect(members).toHaveCount(0);
    await expect(team.getByText('Add the bots that work on this space')).toBeVisible();
  } finally {
    await page.request.delete(`/api/agents/${agentId}`);
  }
});

test('a bot that needs a go-ahead asks in the thread, and Approve there lets it finish', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(150_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const agentName = `Greeter ${tag}`;
  const modelId = await addStubModel(page.request, tag);
  // Its run prepares one change and stops for a person; approved, it finishes.
  const agentId = await createAgent(page.request, {
    name: agentName,
    llmModelId: modelId,
    tools: ['card_create'],
    instructions: [
      'Reply on new OPS tickets.',
      '',
      stubScript([
        toolStep(
          'stage_actions',
          {
            summary: 'Reply on the VPN ticket.',
            actions: [
              {
                tool: 'card_create',
                args: { title: `OPS-7 ${tag}`, summary: 'Picked up, looking now.' },
                reason: 'OPS-7 has no reply yet.',
              },
            ],
          },
          'One ticket needs a reply.'
        ),
      ]),
    ].join('\n'),
  });
  const task = 'Reply on the VPN ticket.';
  try {
    const chatId = await createChat(page.request, {
      llmModelId: modelId,
      title: `VPN ticket ${tag}`,
    });
    await page.goto(`/chat/${chatId}`);
    await hydrated(page);
    const main = page.getByRole('main');
    const box = main.getByRole('textbox', { name: 'Message' });
    await box.fill('@Gre');
    await page
      .getByRole('listbox', { name: 'Bots you can ask' })
      .getByRole('option', { name: new RegExp(agentName) })
      .click();
    await box.fill(
      scripted(task, [
        toolStep('chat_ask_agent', { agent_id: agentId, task }, 'Handing this to the bot.'),
        { text: 'The bot is on it.' },
      ])
    );
    await box.press('Enter');

    // The ask arrives where the person is: the bot's own headline, a line
    // for the change, and the buttons. Nobody is sent to the task's page.
    const card = main.locator('[data-agent-ask]');
    const ask = card.getByRole('region', { name: 'Needs your OK' });
    await expect(ask).toBeVisible({ timeout: 60_000 });
    await expect(ask).toContainText('Reply on the VPN ticket.');
    await expect(ask.getByRole('list', { name: 'What it will do' })).toContainText(
      'OPS-7 has no reply yet.'
    );
    // What it will call, with the arguments it gave, is one press away.
    await ask.getByRole('button', { name: 'Details' }).click();
    const details = page.getByRole('dialog', { name: 'Details' });
    await expect(details).toContainText(`OPS-7 ${tag}`);
    await reviewShot(page, { path: shot(testInfo.project.name, 'chat-agents-05-approval.png') });
    await page.keyboard.press('Escape');
    await expect(details).toHaveCount(0);

    const decided = page.waitForRequest(
      (request) =>
        request.method() === 'POST' &&
        /\/api\/actionable-items\/[^/]+\/approval$/.test(request.url())
    );
    await ask.getByRole('button', { name: 'Approve' }).click();
    expect((await decided).postDataJSON()).toMatchObject({ decision: 'approve' });

    // Approved, the bot carries on and answers in the same thread.
    await expect(card.locator('[data-agent-ask-status]')).toHaveText(`${agentName} replied`, {
      timeout: 60_000,
    });
    await expect(card.locator('[data-pending-ask]')).toHaveCount(0);

    // A phone: the thread still fits the width.
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    await page.request.delete(`/api/agents/${agentId}`);
    await removeModel(page.request, modelId);
  }
});
