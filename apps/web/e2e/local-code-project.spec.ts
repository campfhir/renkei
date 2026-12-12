/**
 * A local code project in a browser: a project whose files are on the
 * person's own machine. The test is the Renkei CLI (e2e/support/machine.ts):
 * it makes the project, connects a machine, is handed the model's file
 * call when the person sends a message from the page, and answers it. The
 * page says whether a machine is connected and gives each chat its resume
 * code, and the reply drawn in the
 * thread is the one built on what the machine answered. What a call does
 * when the machine is slow, stopped or gone is lib/code/local/machine.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { test, expect } from './fixtures';
import { createChat } from './support/chat';
import { connectMachine } from './support/machine';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, scripted, toolStep } from './support/stub-model';
import { reviewShot } from './support/screens';

const SHOTS = path.join(import.meta.dirname, '..', 'test-results', 'screens', 'local-code-project');

test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('a chat in a local code project works in the files of the connected machine', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const name = `Local ${tag}`;
  const modelId = await addStubModel(page.request, tag);
  const made = await page.request.post('/api/code/local/projects', { data: { name } });
  expect(made.status(), await made.text()).toBe(201);
  const { projectId } = await made.json();
  const chatId = await createChat(page.request, { llmModelId: modelId, projectId });
  const main = page.getByRole('main');

  try {
    await page.goto('/code');
    await expect(main.getByRole('row').filter({ hasText: name })).toContainText('On your machine');

    // Nobody on the line yet: the page says so.
    await page.goto(`/code/${projectId}`);
    await expect(main.getByTestId('code-local-machine')).toContainText('No machine connected');
    await expect(main.getByRole('button', { name: 'New chat' })).toBeVisible();

    const machine = await connectMachine(page, projectId, {
      label: `laptop-${tag}`,
      root: '/home/ada/site',
    });
    await page.reload();
    await expect(main.getByTestId('code-local-machine')).toContainText(`Connected: laptop-${tag}`);
    await expect(main.getByTestId('code-local-machine')).toContainText('/home/ada/site');
    // The chat's row carries its resume code, and the code names the chat to the CLI.
    const code = await main.getByTestId('chat-resume-code').first().innerText();
    expect(chatId.startsWith(code)).toBe(true);
    const resumed = await page.request.get(`/api/code/local/projects/${projectId}/chats/${code}`);
    expect(await resumed.json()).toMatchObject({ chatId, code });
    const unknown = await page.request.get(`/api/code/local/projects/${projectId}/chats/00000000`);
    expect(unknown.status()).toBe(404);
    await reviewShot(page, { path: `${SHOTS}/1-project.png`, caret: 'initial' });
    await hydrated(page);
    await main.getByTestId('project-code-chats').getByRole('link').first().click();
    await expect(page).toHaveURL(new RegExp(`/chat/${chatId}`));

    // The person asks from the page; the model's file call goes to the machine.
    const answer = `The readme greets ${tag}.`;
    await hydrated(page);
    await page
      .getByLabel('Message')
      .filter({ visible: true })
      .fill(
        scripted('What does the readme say?', [
          toolStep('code_read_file', { path: 'README.md' }),
          { text: answer },
        ])
      );
    await page.getByRole('button', { name: 'Send', exact: true }).click();

    const call = await machine.nextCall();
    expect(call).toMatchObject({ chatId, tool: 'code_read_file', input: { path: 'README.md' } });
    expect(await machine.answer(call, `README.md — lines 1-1 of 1\n1\thello ${tag}`)).toBe(204);
    // An answer is taken once.
    expect(await machine.answer(call, 'again')).toBe(404);

    await expect(main.getByText(answer)).toBeVisible({ timeout: 60_000 });
    // In the menu, the chat is marked as one on the person's machine.
    await expect(
      page
        .locator(`a[href="/chat/${chatId}"]`)
        .filter({ visible: true })
        .locator('[data-kind="local"]')
    ).toHaveCount(1);
    await reviewShot(page, { path: `${SHOTS}/2-chat.png`, caret: 'initial' });

    // A phone shows the same thread, and a message box to carry on from.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(main.getByText(answer)).toBeVisible();
    await expect(page.getByLabel('Message').filter({ visible: true })).toBeVisible();

    // The CLI exits: the project page, still open, says the machine is
    // gone, and still says which folder on which machine the files are in.
    await page.goto(`/code/${projectId}`);
    await expect(main.getByTestId('code-local-machine')).toContainText('Connected:');
    machine.disconnect();
    await expect(main.getByTestId('code-local-machine')).toContainText('Not connected:');
    await expect(main.getByTestId('code-local-root')).toHaveText('/home/ada/site');
  } finally {
    await removeModel(page.request, modelId);
  }
});
