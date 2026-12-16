/**
 * why: the panel's wording in every state is queue-panel.model.test.ts's, the
 * queued cancel's rules are run-cancellation.test.ts's, and the operator's
 * queue view's picking and halting rules are org-queue.model.test.ts's.
 *
 * why: the runs wait on the test (a held reply, let go at the end), not on
 * the clock. The suite's server's agents worker is one serial loop every
 * spec shares, so they are let go as soon as the test is done.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { createAgent } from './support/agents';
import { addStubModel, releaseStub, removeModel, stubScript } from './support/stub-model';

// why: adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('runs waiting behind another show in the Queue panel, and a queued run cancels at once', async ({
  page,
  person,
}, testInfo) => {
  test.setTimeout(90_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  const hold = `queue-${tag}`;
  try {
    const agentId = await createAgent(page.request, {
      name: `Queue ${tag}`,
      llmModelId: modelId,
      // why: each run's reply is held until this test lets it go, so the next ones
      // queue for as long as the test looks at them, however long the pages take
      // to load. A reply timed in seconds was a race against them.
      instructions: `## Goal\n\nTake a moment.\n\n${stubScript([
        { text: 'Working', until: hold, delayMs: 120_000 },
      ])}`,
    });
    // why: every spec's agent runs wait behind the held ones (one serial
    // worker). The first sight of a page costs a dev server a compile, so the
    // pages this test opens are seen once before the runs start: the hold is
    // then as short on a dev server as on a production build.
    const noRun = randomUUID();
    for (const path of [
      `/agents/${agentId}/runs/${noRun}`,
      `/agents/${agentId}/runs`,
      '/agents',
      '/admin/agents/queue',
      `/admin/agents/${agentId}/runs/${noRun}`,
    ]) {
      await page.goto(path);
    }

    const runIds: string[] = [];
    for (let n = 0; n < 3; n += 1) {
      const started = await page.request.post(`/api/agents/${agentId}/invoke`, {
        data: { confirm: true },
      });
      expect(started.status(), await started.text()).toBe(202);
      runIds.push((await started.json()).runId);
    }

    await page.goto(`/agents/${agentId}/runs/${runIds[2]}`);
    await expect(
      page.getByRole('main').getByText('Up next', { exact: true }).first()
    ).toBeVisible();
    const answered = page.waitForResponse(
      (response) =>
        response.request().method() === 'POST' &&
        response.url().endsWith(`/runs/${runIds[2]}/cancel`)
    );
    await page.getByRole('button', { name: '✕ Cancel task' }).click();
    // why: it had not started, so it is canceled in the request itself, not at
    // a later checkpoint. The button says so only for the moment before the
    // page redraws without it (cancel-button.model.test.ts), too brief a state
    // to look for; the answer is the fact.
    expect(await (await answered).json()).toMatchObject({ ok: true, canceled: true });
    await page.reload();
    await expect(
      page.getByRole('main').getByText('Canceled', { exact: true }).first()
    ).toBeVisible();

    await page.goto(`/agents/${agentId}/runs`);
    const queue = page.getByRole('main').locator('details').filter({ hasText: 'Queue' });
    await expect(queue).toContainText('waiting behind it');
    await queue.locator('summary').click();
    await expect(queue).toContainText(/being worked on now|is next/);

    await page.goto('/agents');
    await page.getByRole('link', { name: 'Organization queue →' }).click();
    await expect(page).toHaveURL(/\/admin\/agents\/queue$/);
    const ours = page
      .getByRole('main')
      .getByRole('row')
      .filter({ hasText: `Queue ${tag}` });

    await expect(ours).toHaveCount(2);
    const queued = ours.filter({ hasText: 'in queue' }).last();
    await expect(queued).toContainText(person.subject);
    const runId = runIds[1];

    await queued.getByRole('cell').nth(2).click();
    await expect(page).toHaveURL(new RegExp(`/admin/agents/${agentId}/runs/${runId}$`));
    await page.goBack();

    await page.setViewportSize({ width: 390, height: 844 });
    const card = page
      .getByRole('main')
      .getByRole('listitem')
      .filter({ hasText: `Queue ${tag}` })
      .filter({ hasText: 'in queue' })
      .last();
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await card.getByText(`Queue ${tag}`).click();
    await expect(card.getByRole('checkbox')).toBeChecked();
    await expect(page.getByRole('button', { name: 'Halt 1 selected' })).toBeVisible();
    await page.getByRole('button', { name: 'Done' }).click();
    await expect(card.getByRole('checkbox')).toHaveCount(0);
    await page.setViewportSize({ width: 1440, height: 900 });

    await expect(page.getByRole('button', { name: /^Select all/ })).toHaveCount(0);
    await page.getByRole('button', { name: 'Select', exact: true }).click();
    await expect(page.getByRole('button', { name: /^Select all \d/ })).toBeVisible();
    await queued.getByRole('cell').nth(2).click();
    await expect(page).toHaveURL(/\/admin\/agents\/queue$/);
    page.once('dialog', (dialog) => void dialog.accept());
    const halted = page.waitForResponse(
      (response) =>
        response.url().endsWith('/api/admin/agents/runs/halt') &&
        response.request().method() === 'POST'
    );
    await page.getByRole('button', { name: 'Halt 1 selected' }).click();
    const answer = await halted;
    expect(answer.status()).toBe(200);
    expect(answer.request().postDataJSON()).toEqual({ runs: [{ agentId, runId }] });

    await expect(ours).toHaveCount(1);
  } finally {
    // why: the worker is one serial loop every spec shares: let the held runs go.
    await releaseStub(page.request, hold);
    await removeModel(page.request, modelId);
  }
});
