/**
 * A code chat asks for a pipeline secret, and the person enters it on the
 * card, end to end in a browser on a Bitbucket repository: the stand-in
 * model calls code_pipeline_request_secrets; the card draws in its iframe
 * naming DEPLOY_TOKEN; the value typed and saved reaches the real
 * confirm route and the stand-in host as a secured variable; the chat is
 * told the name, and the value is nowhere in its transcript.
 *
 * Where the rules went: what the card asks for, what Save sends and what
 * each answer leaves — lib/mcp-widgets/src/secrets-request.model.test.ts;
 * the request tool — lib/code/pipeline-tools.test.ts; who may save and
 * what is recorded — lib/code/pipeline-secrets.test.ts.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { removeModel, scripted, toolStep } from './support/stub-model';
import { setUpCode, stageCodeProject } from './support/code-host';
import { readChat } from './support/chat';
import { pointerReaches } from './support/settle';

// The stand-in model is staged by an operator.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const COLD = { timeout: 30_000 };
const SECRET_VALUE = `s3cret-${randomUUID().slice(0, 8)}`;

test('a code chat’s secrets card takes a value to the host, not to the chat @smoke', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  // A dev server compiles each route the first time it is asked for one.
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await setUpCode(page, request, tag);
  try {
    const { projectId, chatIds } = await stageCodeProject(page.request, {
      name: `Secrets card (${tag})`,
      repository: `acme/secrets-card-${tag}`,
      branch: 'main',
      chats: [`Deploy setup (${tag})`],
      clone: true,
      llmModelId: modelId,
    });
    const chatId = chatIds[0]!;

    const asked = await page.request.post(`/api/chat/chats/${chatId}/turns`, {
      data: {
        text: scripted('The deploy needs its token.', [
          toolStep('code_pipeline_request_secrets', {
            secrets: [{ name: 'DEPLOY_TOKEN', why: 'The deploy step logs in with it.' }],
          }),
          { text: 'Enter the token on the card; I will not see it.' },
        ]),
        llmModelId: modelId,
      },
    });
    expect(asked.status(), await asked.text()).toBe(202);

    await page.goto(`/chat/${chatId}`);
    const card = page.frameLocator('iframe[title="Preview card"]').first();
    await expect(card.getByText('DEPLOY_TOKEN', { exact: true })).toBeVisible(COLD);
    await expect(card.getByText('The deploy step logs in with it.')).toBeVisible();
    const value = card.locator('input[type="password"]');
    await value.fill(SECRET_VALUE);

    const save = card.getByRole('button', { name: 'Save secrets' });
    // The card has just opened and sized itself: wait until Chrome routes
    // the pointer to the button as drawn now (AGENTS.md, "Pitfalls").
    await pointerReaches(page, save);
    const confirmed = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/chat/chats/${chatId}/widget/tool-call`) &&
        response.request().method() === 'POST'
    );
    await save.click();
    expect((await confirmed).ok()).toBe(true);
    await expect(card.locator('.done-headline')).toHaveText('Saved 1 secret to Bitbucket', COLD);

    // On the host as a secret, by name only.
    const variables = await page.request.get(`/api/code/projects/${projectId}/variables`);
    expect(variables.ok(), await variables.text()).toBe(true);
    const page_: {
      repository: { variables: { key: string; value: string | null; secured: boolean }[] };
    } = await variables.json();
    expect(page_.repository.variables).toContainEqual({
      key: 'DEPLOY_TOKEN',
      value: null,
      secured: true,
    });

    // The chat is told the name and answers; the value is in none of its rows.
    await expect
      .poll(async () => {
        const chat = await readChat(page.request, chatId);
        return chat.messages.some((message) => message.kind === 'decision');
      }, COLD)
      .toBe(true);
    const transcript = JSON.stringify((await readChat(page.request, chatId)).messages);
    expect(transcript).toContain('DEPLOY_TOKEN');
    expect(transcript).not.toContain(SECRET_VALUE);
  } finally {
    await removeModel(page.request, modelId);
  }
});
