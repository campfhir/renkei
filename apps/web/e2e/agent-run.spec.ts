/**
 * An agent run, end to end on the suite's app: the agent created through
 * the agent builder's own route (POST /api/agents), "Check for work now" pressed
 * in its page's menu, and the run carried out by the agents worker the
 * suite's server runs in-process (lib/embedded-workers.ts) — claimed the moment the
 * button enqueued it, its one model call answered by the stand-in model
 * (e2e/llm-stub.mjs) — until its page shows it finished, with the
 * summary the model gave.
 *
 * The second test opens a finished task's "How it did it": the bot's
 * words, a tool's line and what came back as a bubble under it, with no
 * `<untrusted>` fence on the page, at desktop and phone width.
 *
 * The model is staged through the admin roster's route, tagged, never the
 * default, named on the agent, and removed again afterwards: the roster
 * is everybody's.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { test, expect } from './fixtures';
import { hydrated } from './support/settle';
import { LLM_STUB_REPLY } from './constants';
import { addStubModel, removeModel, stubScript, toolStep } from './support/stub-model';
import { createAgent, runAgent } from './support/agents';
import { reviewShot } from './support/screens';

const RESULTS = path.join(import.meta.dirname, '..', 'test-results');

// Adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('Check for work now runs the bot to the end, and its page shows the finished task @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const created = await page.request.post('/api/agents', {
      data: {
        name: `Stub runner ${tag}`,
        instructions: 'Say that the work is finished, then finish the run.',
        tools: [],
        // An agent is switched on only with a trigger; an API one needs nothing else.
        triggers: [{ draft: { kind: 'api', inputs: [] }, enabled: true }],
        enabled: true,
        llmModelId: modelId,
      },
    });
    expect(created.status(), await created.text()).toBe(201);
    const { agentId } = await created.json();

    await page.goto(`/agents/${agentId}`);
    await expect(page.getByRole('heading', { name: `Stub runner ${tag}` })).toBeVisible();
    await hydrated(page);
    await page.getByRole('button', { name: /^More for / }).click();
    await page.getByRole('menuitem', { name: 'Check for work now' }).click();
    // What the press led to sits under the buttons: on a phone it does not
    // push the menu's button away from Message.
    const started = page.getByRole('link', { name: 'Task started — open it' });
    await expect(started).toBeVisible();
    await page.setViewportSize({ width: 390, height: 844 });
    const messageBox = await page
      .getByRole('main')
      .getByRole('link', { name: 'Message' })
      .boundingBox();
    const moreBox = await page.getByRole('button', { name: /^More for / }).boundingBox();
    const startedBox = await started.boundingBox();
    if (!messageBox || !moreBox || !startedBox)
      throw new Error('the header’s buttons are not drawn');
    expect(moreBox.x - (messageBox.x + messageBox.width)).toBeLessThan(16);
    expect(startedBox.y).toBeGreaterThanOrEqual(moreBox.y + moreBox.height);
    await reviewShot(page, {
      path: path.join(
        'test-results',
        'screens',
        testInfo.project.name,
        'agent-run-00-started-phone.png'
      ),
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await started.click();
    await expect(page).toHaveURL(new RegExp(`/agents/${agentId}/runs/[0-9a-f-]+$`));

    // The run page follows the run live; reload until it is no longer in flight.
    await expect(async () => {
      await page.reload();
      await expect(page.getByText(LLM_STUB_REPLY).first()).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 30_000 });
    await expect(page.getByText('Done', { exact: true }).first()).toBeVisible();
    await reviewShot(page, {
      path: path.join(RESULTS, 'screens', testInfo.project.name, 'agent-run-01-finished.png'),
      fullPage: true,
    });
  } finally {
    await removeModel(page.request, modelId);
  }
});

test('a task’s How it did it reads like the chat: its words, a tool’s line, what came back', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(120_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const notesName = `Transcript notes ${tag}`;
    const notesId = await createAgent(page.request, {
      name: notesName,
      instructions: '## Goal\n\nOPS-7 VPN outage, no reply yet.',
      enabled: false,
    });
    const agentId = await createAgent(page.request, {
      name: `Transcript reader ${tag}`,
      llmModelId: modelId,
      tools: ['agent_get'],
      instructions: [
        '## Goal',
        '',
        'Read the notes bot, then finish.',
        '',
        stubScript([
          toolStep('agent_get', { agentId: notesId }, 'Let me read the notes bot first.'),
        ]),
      ].join('\n'),
    });
    const runId = await runAgent(page.request, agentId);

    await page.goto(`/agents/${agentId}/runs/${runId}`);
    const main = page.getByRole('main');
    // The page follows the task live; reload until it has finished.
    await expect(async () => {
      await page.reload();
      await expect(main.getByText('Done', { exact: true }).first()).toBeVisible({
        timeout: 2_000,
      });
    }).toPass({ timeout: 60_000 });

    // Open as it stands, drawn from what the server sent: no press opens it.
    await expect(main.getByRole('heading', { name: /^How it did it.*1 step$/ })).toBeVisible();
    const transcript = main.getByRole('list', { name: 'What it did, in order' });
    await expect(transcript.getByText('Let me read the notes bot first.')).toBeVisible();
    const call = transcript.locator('[data-transcript="call"]').filter({
      has: page.locator('[title="agent_get"]'),
    });
    await expect(call).toBeVisible();
    const bubble = call.locator('[data-result-bubble="done"]');
    await expect(bubble).toContainText(notesName);
    // The fence the model reads its results in never reaches the page.
    await expect(main).not.toContainText('<untrusted');
    await expect(main).not.toContainText('&lt;untrusted');

    // A long result opens past its clamp, and closes again.
    await hydrated(page);
    await bubble.getByRole('button', { name: /^Show all/ }).click();
    await expect(bubble.getByRole('button', { name: 'Show less' })).toBeVisible();
    await reviewShot(page, {
      path: path.join(RESULTS, 'screens', testInfo.project.name, 'agent-run-02-transcript.png'),
      fullPage: true,
    });

    // At phone width the bubble fits: nothing scrolls sideways.
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(bubble).toBeVisible();
    expect(
      await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      )
    ).toBeLessThanOrEqual(0);
    await reviewShot(page, {
      path: path.join(
        RESULTS,
        'screens',
        testInfo.project.name,
        'agent-run-03-transcript-phone.png'
      ),
      fullPage: true,
    });
  } finally {
    await removeModel(page.request, modelId);
  }
});
