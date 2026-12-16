/**
 * Bots in a code space, end to end: a bot is put on the space's team
 * from its settings and let change files there; a message addressed to
 * it with `@` in one of the space's chats is handed over, the bot's own
 * file call reaches the person's machine, and its reply is drawn in the
 * thread under its name. What a bot may call with which grant, and who
 * may be asked, is lib/code/bot-ask.test.ts's; the card's switches are
 * space-team.model.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { createAgent } from './support/agents';
import { createChat } from './support/chat';
import { connectMachine } from './support/machine';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted, stubScript, toolStep } from './support/stub-model';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('a bot on a code space’s team is let change files, asked with @, and works on the machine', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(150_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const botName = `Reviewer ${tag}`;
  const reply = `Wrote the notes for ${tag}.`;
  const modelId = await addStubModel(page.request, tag);
  // The bot's own turn: one file written, then its reply.
  const agentId = await createAgent(page.request, {
    name: botName,
    instructions: `Keep the notes tidy. ${stubScript([
      toolStep('code_write_file', { path: 'NOTES.md', content: `notes ${tag}` }),
      { text: reply },
    ])}`,
  });
  const made = await page.request.post('/api/code/local/spaces', {
    data: { name: `Bots ${tag}` },
  });
  expect(made.status(), await made.text()).toBe(201);
  const { spaceId } = await made.json();
  const chatId = await createChat(page.request, { llmModelId: modelId, spaceId });
  const main = page.getByRole('main');

  try {
    // ── The space's Team: the bot is added, reads, and is let change files ──
    await page.goto(`/code/${spaceId}?tab=settings`);
    await hydrated(page);
    const team = main.locator('[data-space-team]');
    await expect(team.getByText('A bot always reads the files')).toBeVisible();
    await team.getByRole('button', { name: 'Add a bot' }).click();
    await team.getByRole('button', { name: `Add ${botName} to the team` }).click();
    const may = team.getByRole('list', { name: `What ${botName} may do here` });
    await expect(may.getByText('Reads the files')).toBeVisible();
    const write = may.getByRole('switch', {
      name: `${botName} may change files and run commands`,
    });
    const git = may.getByRole('switch', {
      name: `${botName} may use git and the repository’s host`,
    });
    await expect(write).toHaveAttribute('aria-checked', 'false');
    const granted = page.waitForResponse(
      (response) =>
        response.request().method() === 'PATCH' &&
        response.url().endsWith(`/api/spaces/${spaceId}/agents/${agentId}`)
    );
    await write.click();
    expect((await granted).request().postDataJSON()).toEqual({ mayWrite: true, mayUseGit: false });
    await expect(write).toHaveAttribute('aria-checked', 'true');
    await expect(git).toHaveAttribute('aria-checked', 'false');
    // The grant is the space's: it is there after a reload.
    await page.reload();
    await expect(write).toHaveAttribute('aria-checked', 'true');

    // ── A chat of the space: `@` is a bot here too ──
    const machine = await connectMachine(page, spaceId, {
      label: `laptop-${tag}`,
      root: '/home/ada/site',
    });
    try {
      await page.goto(`/chat/${chatId}`);
      await hydrated(page);
      const box = main.getByRole('textbox', { name: 'Message' });
      await box.fill('@Rev');
      await page
        .getByRole('listbox', { name: 'Bots you can ask' })
        .getByRole('option', { name: new RegExp(botName) })
        .click();
      await expect(
        main.locator('[data-agent-addressee]', { hasText: `To ${botName}` })
      ).toBeVisible();
      const task = 'Write down what this folder is for.';
      await box.fill(
        scripted(task, [
          toolStep('code_ask_bot', { agent_id: agentId, name: botName, task }),
          { text: `${botName} has written the notes.` },
        ])
      );
      const turn = page.waitForRequest(
        (request) => request.method() === 'POST' && request.url().endsWith(`/${chatId}/turns`)
      );
      await page.getByRole('button', { name: 'Send', exact: true }).click();
      expect((await turn).postDataJSON()).toMatchObject({ agentId });

      // The bot's own call, on the asking person's machine (past the code
      // pane's reads of the folder as the chat opened).
      const call = await machine.nextTurnCall();
      expect(call).toMatchObject({
        chatId,
        tool: 'code_write_file',
        input: { path: 'NOTES.md', content: `notes ${tag}` },
      });
      expect(await machine.answer(call, 'Wrote NOTES.md (1 line).')).toBe(204);

      // Its reply, under its name, then the chat's own sentence.
      await expect(main.getByText(`${botName} replied`)).toBeVisible({ timeout: 60_000 });
      await expect(main.getByText(reply).filter({ visible: true }).first()).toBeVisible();
      await expect(main.getByText(`${botName} has written the notes.`)).toBeVisible({
        timeout: 60_000,
      });
    } finally {
      machine.disconnect();
    }
  } finally {
    await page.request.delete(`/api/agents/${agentId}`);
    await removeModel(page.request, modelId);
  }
});
