/**
 * why: what each line says is agents-overview.model.test.ts's and
 * agents-list.model.test.ts's; paging is agents-page.model.test.ts's and
 * runs-page.model.test.ts's. This walks the one path a model cannot: real
 * tasks counted by the store, drawn by the server, opened by a click.
 *
 * invariant: bots are the fresh person's own, so the page holds only this
 * spec's bots; their names carry the tag because names are unique org-wide.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { createAgent, runAgent } from './support/agents';
import { hydrated } from './support/settle';
import { addStubModel, removeModel, stubScript, toolStep } from './support/stub-model';

// why: adding a model to the roster is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('the bots page shows who is waiting for you and who is working, and opens the tasks behind it', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(120_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const modelId = await addStubModel(page.request, tag);
  try {
    const asking = `Asks first ${tag}`;
    const idle = `Never run ${tag}`;
    const askingId = await createAgent(page.request, {
      name: asking,
      llmModelId: modelId,
      canAskQuestions: true,
      instructions: `## Goal\n\nCheck with the owner first.\n\n${stubScript([
        toolStep('ask_person', {
          questions: [
            {
              question: 'Go ahead with the sweep?',
              answer: { type: 'choice', options: ['Yes', 'No'] },
            },
          ],
        }),
      ])}`,
    });
    await createAgent(page.request, { name: idle, llmModelId: modelId, instructions: 'Idle.' });
    const runId = await runAgent(page.request, askingId);

    const waiting = page.getByRole('region', { name: 'Waiting for you' });
    const working = page.getByRole('region', { name: 'Working now' });
    const workingRow = working.getByRole('listitem').filter({ hasText: asking });
    // why: the task reaches its question in the worker, not in this request:
    // reload until the page counts it.
    await expect(async () => {
      await page.goto('/agents');
      await expect(workingRow).toContainText('1 waiting for you', { timeout: 2_000 });
    }).toPass({ timeout: 45_000 });
    await expect(workingRow).toContainText('Waiting for you');
    await expect(working).toContainText('1 task under way — 1 waiting for you.');

    await expect(working.getByRole('listitem')).toHaveCount(1);
    await expect(working).not.toContainText(idle);
    await expect(waiting).toContainText(`${asking} needs your go-ahead on 1 task`);

    const cards = page.locator('#agents-list').getByRole('listitem');
    const askingCard = cards.filter({ hasText: asking });
    const idleCard = cards.filter({ hasText: idle });
    await expect(askingCard).toContainText('Waiting for you');
    await expect(idleCard).toContainText('Free');
    await expect(idleCard).toContainText('Only works when asked');
    await expect(idleCard.getByRole('link', { name: 'Message' })).toHaveAttribute(
      'href',
      /\/chat\/new\?agent=/
    );

    const top = async (box: Promise<{ y: number } | null>) => (await box)?.y ?? Number.NaN;
    const waitingTop = await top(waiting.boundingBox());
    const workingTop = await top(working.boundingBox());
    const cardTop = await top(idleCard.boundingBox());
    expect(waitingTop < workingTop && workingTop < cardTop).toBe(true);

    await hydrated(page);
    await idleCard.getByRole('button', { name: `More for ${idle}` }).click();
    const menu = idleCard.getByRole('menu');
    await expect(menu.getByRole('menuitem', { name: 'Check for work now' })).toBeVisible();
    const saved = page.waitForResponse(
      (response) =>
        response.request().method() === 'PUT' &&
        /\/api\/agents\/[^/]+$/.test(new URL(response.url()).pathname)
    );
    await menu.getByRole('menuitem', { name: 'Turn off' }).click();
    expect((await saved).ok()).toBe(true);
    await expect(idleCard).toContainText('Off');
    await expect(idleCard.getByRole('link', { name: 'Message' })).toHaveAttribute(
      'aria-disabled',
      'true'
    );

    await waiting.getByRole('link', { name: `Look at what ${asking} is waiting on` }).click();
    await expect(page).toHaveURL(new RegExp(`/agents/${askingId}/runs\\?status=waiting$`));
    const table = page.getByRole('main').getByRole('table');
    await expect(table.getByRole('columnheader', { name: 'Status' })).toBeVisible();
    const runRow = table.getByRole('row').nth(1);
    await expect(runRow).toContainText('Waiting');

    const runsPages = page.getByRole('navigation', { name: 'History pages' });
    await expect(runsPages).toContainText('1–1');
    await expect(runsPages.getByRole('link')).toHaveCount(0);
    await runRow.getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`/agents/${askingId}/runs/${runId}$`));

    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto('/agents');
    await expect(workingRow).toContainText('1 waiting for you');
    await expect(workingRow.getByRole('link')).toHaveAttribute(
      'href',
      `/agents/${askingId}/runs?status=waiting`
    );
    const askingBox = await askingCard.boundingBox();
    const idleBox = await idleCard.boundingBox();
    expect(askingBox && idleBox && askingBox.x === idleBox.x).toBe(true);
    // why: the card may sit under the fold on a phone.
    const message = askingCard.getByRole('link', { name: 'Message' });
    await message.scrollIntoViewIfNeeded();
    await expect(message).toBeInViewport();
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    ).toBe(true);
  } finally {
    await removeModel(page.request, modelId);
  }
});

test('the bot cards page ten at a time, and an idle team gets one quiet line', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(120_000);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  // why: eleven, because the cards page ten at a time: the eleventh starts a
  // second page.
  for (let n = 1; n <= 11; n += 1) {
    await createAgent(page.request, {
      name: `Paged ${String(n).padStart(2, '0')} ${tag}`,
      instructions: 'Idle.',
    });
  }

  await page.goto('/agents');
  const working = page.getByRole('region', { name: 'Working now' });
  const cardList = page.locator('#agents-list');
  const cardPages = page.getByRole('navigation', { name: 'Bot pages' });

  await expect(working).toContainText('Nobody is working on anything right now.');
  await expect(working.getByRole('listitem')).toHaveCount(0);
  await expect(page.getByRole('region', { name: 'Waiting for you' })).toHaveCount(0);

  await expect(cardList.getByRole('listitem')).toHaveCount(10);
  await expect(cardPages).toContainText('Bots 1–10 of 11');

  await cardPages.getByRole('link', { name: 'Next →' }).click();
  await expect(page).toHaveURL(/\/agents\?page=2#agents-list$/);
  await expect(cardList.getByRole('listitem')).toHaveCount(1);
  // why: the cards keep their own order, newest first: the oldest is the one left over.
  await expect(cardList).toContainText(`Paged 01 ${tag}`);

  await cardPages.getByRole('link', { name: '← Previous' }).click();
  await expect(page).toHaveURL(/\/agents#agents-list$/);
  await expect(cardList.getByRole('listitem')).toHaveCount(10);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/agents');
  await expect(cardList.getByRole('listitem')).toHaveCount(10);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );
});
