/**
 * A code chat's sub-agent and the model it ran on: the orchestrator sent
 * it on a cheaper model of the org's (`code_delegate`'s `model`,
 * lib/code/delegate.ts), and the run's transcript
 * (lib/chat/subagent-runs.ts, migration 118) names the model that
 * actually answered, by the config's label, with where its time went.
 *
 * All of it runs for real on the suite's app: the space and chat are
 * the test's own person's (e2e/support/code-host.ts), the org's two models
 * are the stand-in (e2e/llm-stub.mjs) under two labels, and the stand-in
 * calls the tools the prompt scripts — the orchestrator `code_delegate`
 * on the "fast" model, the sub-agent `code_grep` in the checkout — before
 * each answers with its fixed reply. Also a viewport pass at phone width.
 * And Stop on one sub-agent that is still working, from its modal: the
 * press reaches the server, the run ends stopped, the reply carries on.
 *
 * What the card says — "on <model>" from the delegation's input,
 * read-only when the task says so, "Sub-agent reported" — is
 * message-list.model.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page } from '@playwright/test';
import { test, expect } from './fixtures';
import { LLM_STUB_REPLY } from './constants';
import { addStubModel, toolStep, releaseStub, removeModel, scripted } from './support/stub-model';
import { settled, startTurn } from './support/chat';
import { askAndWait, setUpCode, stageCodeSpace } from './support/code-host';
import { reviewShot } from './support/screens';

// The stand-in models are staged by an operator.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const TASK = 'Find every place the invoice job’s retry count is read or written.';
const PROMPT = 'Why does the invoice job retry forever?';

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  // The page, and the thread's own scrolling pane: the frame clips the
  // page, so a card wider than the thread shows as a scrollbar in the pane.
  const overflow = await page.evaluate(() => {
    const pane = document.querySelector('[data-chat-scroll]');
    return Math.max(
      document.documentElement.scrollWidth - document.documentElement.clientWidth,
      pane ? pane.scrollWidth - pane.clientWidth : 0
    );
  });
  expect(overflow).toBeLessThanOrEqual(0);
}

test('a code chat’s helper bot transcript names the model that answered', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const shot = (name: string) =>
    reviewShot(page, {
      path: path.join(
        import.meta.dirname,
        '..',
        'test-results',
        'screens',
        testInfo.project.name,
        name
      ),
      fullPage: false,
    });
  const modelId = await setUpCode(page, request, tag);
  // The org's cheaper model, the one the orchestrator sends the sub-agent on.
  const fastModelId = await addStubModel(page.request, `fast-${tag}`);
  const fastModelLabel = `Stub model fast-${tag}`;
  try {
    const { chatIds } = await stageCodeSpace(page.request, {
      name: `Billing service (helper bot ${tag})`,
      description: 'Invoices and the nightly jobs.',
      repository: 'acme/billing-service',
      branch: 'main',
      chats: [`Why does the invoice job retry? (helper bot ${tag})`],
      llmModelId: modelId,
    });
    const chatId = chatIds[0];
    // The sub-agent's task scripts its own one grep; the orchestrator's
    // prompt scripts the delegation.
    const delegate = {
      task: scripted(TASK, [toolStep('code_grep', { pattern: 'retryCount' })]),
      readOnly: true,
      model: fastModelLabel,
    };
    await askAndWait(
      page.request,
      chatId,
      { text: scripted(PROMPT, [toolStep('code_delegate', delegate)]), llmModelId: modelId },
      120_000
    );

    const main = page.getByRole('main');
    await page.goto(`/chat/${chatId}`);
    await expect(main.getByText(PROMPT)).toBeVisible();

    // ── The sub-agent's card unfolds to its report ──
    const subagent = main.locator('[data-subagent]');
    await expect(subagent).toContainText('Helper bot reported');
    await subagent.locator('[data-subagent-details]').click();
    const details = page.locator('[data-subagent-dialog]');
    await expect(details.getByText(LLM_STUB_REPLY, { exact: false })).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot('code-chat-subagent-card.png');

    // ── Its transcript: the model that actually answered, by the config's
    //    label with the provider and model name behind it, the counts, and
    //    the sub-agent's own steps ──
    await details.getByRole('button', { name: 'View transcript' }).click();
    const dialog = page.getByRole('dialog', { name: 'Helper bot' });
    // Two model calls: the grep, then the report.
    await expect(dialog).toContainText(/2 of \d+ model calls · 1 tool call/);
    // How long it ran: its start to its finish, the run being over.
    await expect(dialog.locator('[data-subagent-elapsed]')).toHaveText(/^ran for \d/);
    const model = dialog.locator('[data-subagent-model]');
    await expect(model).toHaveText(`on ${fastModelLabel}`);
    await expect(model).toHaveAttribute('title', 'openai stub-model');
    await expect(dialog.getByText(TASK, { exact: false })).toBeVisible();
    // The grep is the sub-agent's own step (the stub worker answers no grep,
    // so the step reads failed — which step it was is what is shown here).
    await expect(dialog.getByText(/Search code/).first()).toBeVisible();
    // Where its time went: each model call's own duration beside it,
    // and the tool call's on its line.
    await expect(dialog.locator('[data-model-call-duration]').first()).toHaveText(/s$/);
    await expect(dialog.locator('[data-call-duration]')).toHaveText(/s$/);
    await shot('code-chat-subagent-transcript.png');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toHaveCount(0);

    // ── Phone width: the same card, nothing overflowing ──
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expect(main.getByText(PROMPT)).toBeVisible();
    await expect(main.locator('[data-subagent]')).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot('code-chat-subagent-mobile.png');
  } finally {
    await removeModel(page.request, fastModelId);
    await removeModel(page.request, modelId);
  }
});

test('a helper bot still working is stopped from its modal, and the reply carries on', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  test.setTimeout(180_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const hold = `subagent-stop-${tag}`;
  const shot = (name: string) =>
    reviewShot(page, {
      path: path.join(
        import.meta.dirname,
        '..',
        'test-results',
        'screens',
        testInfo.project.name,
        name
      ),
      fullPage: false,
    });
  const modelId = await setUpCode(page, request, tag);
  try {
    const { chatIds } = await stageCodeSpace(page.request, {
      name: `Billing service (stop ${tag})`,
      description: 'Invoices and the nightly jobs.',
      repository: 'acme/billing-service',
      branch: 'main',
      chats: [`Audit the retry paths (stop ${tag})`],
      llmModelId: modelId,
    });
    const chatId = chatIds[0];
    // The sub-agent's first reply is held: it is working for as long as the test looks.
    const delegate = {
      task: scripted(TASK, [{ text: 'Never said.', until: hold }]),
      readOnly: true,
    };
    await startTurn(
      page.request,
      chatId,
      scripted(PROMPT, [toolStep('code_delegate', delegate)]),
      modelId
    );
    const main = page.getByRole('main');
    await page.goto(`/chat/${chatId}`);
    const subagent = main.locator('[data-subagent]');
    await subagent.locator('[data-subagent-details]').click();
    // Stop is in the details, and in the transcript opened from them.
    const details = page.locator('[data-subagent-dialog]');
    await expect(details.locator('[data-run-stop]')).toBeVisible({ timeout: 15_000 });
    await details.getByRole('button', { name: 'Follow the helper bot' }).click();
    const dialog = page.getByRole('dialog', { name: 'Helper bot' });
    await expect(dialog).toContainText('working');
    const stop = dialog.getByRole('button', { name: 'Stop helper bot' });
    await expect(stop).toBeVisible();
    await shot('code-chat-subagent-stop.png');
    // Phone width: the button is still on the page, nothing overflowing.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(stop).toBeVisible();
    await expectNoHorizontalOverflow(page);
    await shot('code-chat-subagent-stop-mobile.png');

    const stopped = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' && /\/subagents\/[^/]+\/stop$/.test(response.url())
    );
    await stop.click();
    expect(await (await stopped).json()).toEqual({ ok: true, running: true });

    // The run ends stopped, by whom, and there is nothing left to stop.
    await expect(dialog).toContainText('stopped by');
    await expect(dialog.getByRole('button', { name: /Stop/ })).toHaveCount(0);
    await shot('code-chat-subagent-stopped-mobile.png');
    await page.setViewportSize({ width: 1440, height: 900 });
    await shot('code-chat-subagent-stopped.png');
    // The orchestrator was told, and finished its reply.
    const view = await settled(page.request, chatId, { timeout: 60_000 });
    expect(JSON.stringify(view.messages)).toContain('The helper bot was stopped');
  } finally {
    await releaseStub(request, hold);
    await removeModel(page.request, modelId);
  }
});
