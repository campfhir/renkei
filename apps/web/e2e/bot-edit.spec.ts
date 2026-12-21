/**
 * A bot changed on its own page, end to end in a browser: there is no
 * edit screen, so each part is changed where it is shown.
 *
 *  1. The name, by the pencil beside it: the save goes out and the page
 *     shows the new name.
 *  2. The Watches tab: the clock's card opened, a schedule added and
 *     saved, and the card saying it is watching; at a phone's width the
 *     cards stack and nothing scrolls sideways.
 *  3. "Change what it does", under the bot's summary: the change is
 *     asked in words, the revision is shown before anything is saved, and
 *     Save changes stores it. The revising is the agents worker's draft
 *     sweep, which the suite's server does not run, so the drafting
 *     routes are answered here. Then one part of the instructions is
 *     edited by hand and saved as typed.
 *  4. The Usage tab: a task started by hand shows under "Who used it" as
 *     the person's own.
 *
 * And at a phone's width the tabs that do not fit wait under More, and one
 * opened from there joins the row.
 *
 * The rules are the models': what a switch on a watch does and when Save
 * is on (watches.model.test.ts), what a change sends, which parts a
 * revision lists and what a failed draft leaves (change.model.test.ts),
 * a part edited by hand (instructions.model.test.ts), what is left to
 * set up (setup.model.test.ts), whose asks a viewer sees
 * (bot-usage.model.test.ts), the name (bot-name.model.test.ts).
 */

import { randomUUID } from 'node:crypto';
import type { TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { createAgent, runAgent } from './support/agents';
import { reviewShot } from './support/screens';
import { hydrated } from './support/settle';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

const tagOf = (testInfo: TestInfo) => `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;

test('a bot is renamed, given a schedule and changed in words on its own page', async ({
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

  // 3. Change what it does: asked in words, reviewed, then saved.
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
          result: { instructions: '## Goal\n\nSort the mail, then answer customers.', tools: [] },
        },
      },
    })
  );
  await page.route(`**/api/agents/draft/${draftId}/consume`, (route) =>
    route.fulfill({ json: { consumed: true } })
  );
  let saves = 0;
  page.on('request', (request) => {
    if (request.url().endsWith(`/api/agents/${agentId}`) && request.method() === 'PUT') saves += 1;
  });

  // The summary sits under the bot's name, whichever tab is in front, and is only read.
  const about = main.getByRole('region', { name: 'What it does' });
  await expect(about.getByRole('textbox')).toHaveCount(0);
  await about.getByRole('button', { name: 'Change what it does' }).click();
  await about
    .getByRole('textbox', { name: 'What should change?' })
    .fill('Answer customers once their mail is sorted.');
  await about.getByRole('button', { name: 'Update' }).click();

  // The revision is shown with what was put in, and nothing is saved yet.
  const revision = about.getByRole('region', { name: 'What would change' });
  await expect(revision.getByRole('heading', { name: 'Goal' })).toBeVisible();
  await expect(revision.getByRole('insertion')).toContainText('then answer customers');
  await expect(revision).toContainText('1 of 1 part changes.');
  await reviewShot(page, { path: `test-results/bot-change-review-${testInfo.project.name}.png` });
  expect(saves).toBe(0);
  expect(drafted).toMatchObject({
    current: { instructions: '## Goal\n\nSort the mail.' },
    agentId,
  });
  expect(JSON.stringify(drafted)).toContain('Answer customers once their mail is sorted.');

  const revised = savedBot();
  await revision.getByRole('button', { name: 'Save changes' }).click();
  const body = (await revised).postDataJSON();
  expect(body.instructions).toBe('## Goal\n\nSort the mail, then answer customers.');
  // The schedule just saved rides along: the save replaces the whole bot.
  expect(body.triggers).toHaveLength(1);
  await expect(about.getByText('Saved. It works from the new instructions')).toBeVisible();

  // One part edited by hand is saved exactly as typed, with nothing to confirm.
  await main.getByRole('tab', { name: 'What it knows' }).click();
  const instructions = main.getByRole('region', { name: 'Its instructions' });
  await expect(instructions.getByText('Sort the mail, then answer customers.')).toBeVisible();
  await instructions.getByRole('button', { name: 'Edit Goal' }).click();
  await instructions.getByRole('textbox', { name: 'Goal' }).fill('Sort the mail by sender.');
  await reviewShot(page, { path: `test-results/bot-part-edit-${testInfo.project.name}.png` });
  const typed = savedBot();
  await instructions.getByRole('button', { name: 'Save', exact: true }).click();
  expect((await typed).postDataJSON().instructions).toBe('## Goal\n\nSort the mail by sender.');
  await expect(instructions.getByRole('textbox', { name: 'Goal' })).toHaveCount(0);
  await expect(instructions.getByText('Sort the mail by sender.')).toBeVisible();
});

test('a new bot says what is left to set up, until it has worked', async ({
  page,
  person: _person,
}, testInfo) => {
  const agentId = await createAgent(page.request, {
    name: `Unfinished ${tagOf(testInfo)}`,
    instructions: '## Goal\n\nSay hello.',
  });

  await page.goto(`/agents/${agentId}`);
  const main = page.getByRole('main');
  const setup = main.getByRole('region', { name: 'To finish setting up' });
  await expect(setup).toContainText('It can’t reach anything yet');
  await expect(setup.getByRole('link', { name: 'Message' })).toBeVisible();
  await reviewShot(page, { path: `test-results/bot-setup-${testInfo.project.name}.png` });

  // At a phone's width each line's button drops under it and nothing scrolls sideways.
  await page.setViewportSize(MOBILE_VIEWPORT);
  await expect(setup).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  ).toBeLessThanOrEqual(0);
  await page.setViewportSize({ width: 1280, height: 800 });

  // The press goes to where access is given.
  await hydrated(page);
  await setup.getByRole('link').first().click();
  await expect(page).toHaveURL(/tab=may|\/connectors/);

  // Once it has worked it is set up, however its owner chose to.
  await runAgent(page.request, agentId);
  await page.goto(`/agents/${agentId}`);
  await expect(main.getByRole('heading', { level: 1 })).toBeVisible();
  await expect(main.getByRole('region', { name: 'To finish setting up' })).toHaveCount(0);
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
