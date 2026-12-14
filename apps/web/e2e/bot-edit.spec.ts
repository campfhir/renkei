/**
 * A bot changed on its own page, end to end in a browser: there is no
 * edit screen, so each part is changed where it is shown.
 *
 *  1. The name, by the pencil beside it: the save goes out and the page
 *     shows the new name.
 *  2. The Watches tab: the clock's card opened, a schedule added and
 *     saved, and the card saying it is watching; at a phone's width the
 *     cards stack and nothing scrolls sideways.
 *  3. The job, under the bot's name: saving a new one has the instructions
 *     written again and saved. The writing is the agents worker's draft
 *     sweep, which the suite's server does not run, so the drafting
 *     routes are answered here.
 *  4. The Usage tab: a task started by hand shows under "Who used it" as
 *     the person's own.
 *
 * And at a phone's width the tabs that do not fit wait under More, and one
 * opened from there joins the row.
 *
 * The rules are the models': what a switch on a watch does and when Save
 * is on (watches.model.test.ts), what a job's save sends and what a failed
 * draft leaves (rewrite.model.test.ts), whose asks a viewer sees
 * (bot-usage.model.test.ts), the name (bot-name.model.test.ts).
 */

import { randomUUID } from 'node:crypto';
import type { TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { createAgent, runAgent } from './support/agents';
import { hydrated } from './support/settle';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

const tagOf = (testInfo: TestInfo) => `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;

test('a bot is renamed, given a schedule and a new job on its own page', async ({
  page,
  person: _person,
}, testInfo) => {
  test.setTimeout(120_000);
  const tag = tagOf(testInfo);
  const agentId = await createAgent(page.request, {
    name: `Mail sorter ${tag}`,
    instructions: '## Goal\n\nSort the mail.',
  });
  const savedBot = () =>
    page.waitForRequest(
      (request) => request.url().endsWith(`/api/agents/${agentId}`) && request.method() === 'PUT'
    );

  await page.goto(`/agents/${agentId}`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: `Mail sorter ${tag}` })).toBeVisible();
  // Nothing on the page leads to an edit screen.
  await expect(main.getByRole('link', { name: 'Edit', exact: true })).toHaveCount(0);
  await hydrated(page);

  // 1. The name.
  await main.getByRole('button', { name: 'Rename' }).click();
  await main.getByRole('textbox', { name: 'Name' }).fill(`Inbox helper ${tag}`);
  const renamed = savedBot();
  await main.getByRole('textbox', { name: 'Name' }).press('Enter');
  expect((await renamed).postDataJSON().name).toBe(`Inbox helper ${tag}`);
  await expect(main.getByRole('heading', { level: 1, name: `Inbox helper ${tag}` })).toBeVisible();

  // 2. Watches: the clock's card, opened, given a schedule and saved.
  await main.getByRole('tab', { name: 'Watches' }).click();
  const cards = main.getByRole('list', { name: 'What it can watch' });
  const clock = cards.getByRole('button', { name: /The clock/ });
  await expect(clock).toContainText('Not watching');
  await clock.click();
  const dialog = page.getByRole('dialog', { name: 'The clock' });
  await expect(dialog.getByRole('button', { name: 'Save' })).toBeDisabled();
  await dialog.getByRole('button', { name: 'Add a schedule' }).click();
  const scheduled = savedBot();
  await dialog.getByRole('button', { name: 'Save' }).click();
  const triggers = (await scheduled).postDataJSON().triggers;
  expect(triggers).toHaveLength(1);
  expect(triggers[0]).toMatchObject({ enabled: true, draft: { kind: 'schedule' } });
  await expect(dialog).toHaveCount(0);
  await expect(clock).toContainText('Watching');

  // At a phone's width the cards stack and nothing scrolls sideways.
  await page.setViewportSize(MOBILE_VIEWPORT);
  await expect(clock).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  ).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 800 });

  // 3. The job: saving it writes the instructions again.
  const draftId = randomUUID();
  let drafted: unknown = null;
  await page.route('**/api/agents/draft', async (route) => {
    drafted = route.request().postDataJSON();
    await route.fulfill({ json: { draftId } });
  });
  await page.route(`**/api/agents/draft/${draftId}`, (route) =>
    route.fulfill({
      json: {
        draft: {
          status: 'succeeded',
          result: { instructions: '## Goal\n\nAnswer customers, then file their mail.', tools: [] },
        },
      },
    })
  );
  await page.route(`**/api/agents/draft/${draftId}/consume`, (route) =>
    route.fulfill({ json: { consumed: true } })
  );

  // The job sits under the bot's name, whichever tab is in front.
  const about = main.getByRole('region', { name: 'Its job' });
  await about.getByRole('button', { name: 'Edit' }).click();
  await about
    .getByRole('textbox', { name: 'Its job' })
    .fill('Answer mail from customers, then file it.');
  const rewritten = savedBot();
  await about.getByRole('button', { name: 'Save' }).click();
  await expect(about.getByText('Writing its instructions again for this job…')).toBeVisible();
  const body = (await rewritten).postDataJSON();
  expect(body.instructions).toBe('## Goal\n\nAnswer customers, then file their mail.');
  // The schedule just saved rides along: the save replaces the whole bot.
  expect(body.triggers).toHaveLength(1);
  expect(drafted).toMatchObject({
    current: { instructions: '## Goal\n\nSort the mail.' },
    agentId,
  });
  await expect(about.getByText('Its instructions were written again for this job.')).toBeVisible();
  await about.getByRole('link', { name: 'Read them' }).click();
  await expect(
    main.getByRole('region', { name: 'Its instructions' }).getByText('Answer customers, then file')
  ).toBeVisible();
});

test('a bot’s usage says who used it', async ({ page, person: _person }, testInfo) => {
  const agentId = await createAgent(page.request, {
    name: `Counted ${tagOf(testInfo)}`,
    instructions: '## Goal\n\nSay hello.',
  });
  await runAgent(page.request, agentId);

  await page.goto(`/agents/${agentId}?tab=usage`);
  const main = page.getByRole('main');
  const usedBy = main.getByRole('region', { name: 'Who used it' });
  const mine = usedBy.getByRole('row', { name: /You/ });
  await expect(mine).toContainText('Asked it');
  await expect(usedBy).toContainText('Nobody else asked it in this period.');

  // Another period is asked for and drawn.
  await hydrated(page);
  await main.getByRole('button', { name: '7 days' }).click();
  await expect(main.getByRole('button', { name: '7 days' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  await expect(mine).toBeVisible();
});

test('a bot is deleted from its own page, after a dialog asks', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = tagOf(testInfo);
  const name = `Short-lived ${tag}`;
  const agentId = await createAgent(page.request, {
    name,
    instructions: '## Goal\n\nNothing for long.',
  });

  await page.goto(`/agents/${agentId}`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name })).toBeVisible();
  await hydrated(page);

  // Delete is the last row of the page's "more" menu, and only asks.
  await main.getByRole('button', { name: `More for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const dialog = page.getByRole('dialog', { name: `Delete “${name}”?` });
  await expect(dialog).toContainText('This cannot be undone.');

  // Backing out deletes nothing.
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect((await page.request.get(`/api/agents/${agentId}`)).status()).toBe(200);

  // Confirming deletes it and leaves the person on their bots.
  await main.getByRole('button', { name: `More for ${name}` }).click();
  await page.getByRole('menuitem', { name: 'Delete' }).click();
  const deleted = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/agents/${agentId}`) && response.request().method() === 'DELETE'
  );
  await dialog.getByRole('button', { name: 'Delete bot' }).click();
  expect((await deleted).status()).toBe(200);
  await expect(page).toHaveURL(/\/agents$/);
  await expect(page.getByRole('main').getByText(name)).toHaveCount(0);
  expect((await page.request.get(`/api/agents/${agentId}`)).status()).toBe(404);
});

test('at a phone’s width the tabs that do not fit are under More', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = tagOf(testInfo);
  const agentId = await createAgent(page.request, {
    name: `Phone bot ${tag}`,
    instructions: '## Goal\n\nSort the mail.',
  });
  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.goto(`/agents/${agentId}`);
  const main = page.getByRole('main');
  const tabs = main.getByRole('tablist', { name: 'Bot sections' });
  await expect(tabs.getByRole('tab', { name: 'Tasks' })).toHaveAttribute('aria-selected', 'true');
  await expect(tabs.getByRole('tab', { name: 'Team' })).toHaveCount(0);
  await hydrated(page);

  // The tour's step on sharing points at More while Team is under it, then at Team.
  const more = main.getByRole('button', { name: 'More', exact: true });
  await expect(more).toHaveAttribute('data-coach', 'agent-share');
  await more.click();
  await main.getByRole('menuitem', { name: 'Team' }).click();
  await expect(page).toHaveURL(/tab=team/);
  const team = tabs.getByRole('tab', { name: 'Team' });
  await expect(team).toHaveAttribute('aria-selected', 'true');
  await expect(team).toBeFocused();
  await expect(team).toHaveAttribute('data-coach', 'agent-share');
  // Nothing runs off the side, and every tab in the row is whole.
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  ).toBeLessThanOrEqual(0);
  const cut = await tabs.evaluate((row) => {
    const end = row.getBoundingClientRect().right;
    return Array.from(row.children).filter((tab) => tab.getBoundingClientRect().right > end + 0.5)
      .length;
  });
  expect(cut).toBe(0);
});
