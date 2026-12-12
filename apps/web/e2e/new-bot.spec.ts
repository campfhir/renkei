/**
 * "New bot", the short form at /agents/new, end to end in a browser — what
 * only a browser shows: the page renders on the real server, one press
 * goes all the way through (the draft job, then the save, then the new
 * bot's own page), and the form fits a phone.
 *
 *  1. Name a bot, say what its job is, pick a bot it works with, press
 *     "Add to my team": the save reaches POST /api/agents and the bot's
 *     page opens under the name given. What was stored is read back
 *     through the route the app reads it with.
 *  2. The form at phone width: nothing scrolls sideways, and the way to
 *     the full settings is there.
 *
 * The press drafts first (POST /api/agents/draft, carried out by the
 * agents worker the memory server runs in-process). This spec puts no
 * model on the roster, so whether that draft comes back usable depends on
 * what the organization's default model is at that moment — none, or a
 * stand-in another spec made the default, which answers a fixed sentence
 * no draft can be read from. Either way the form saves the bot, with the
 * drafted instructions or with the job as written, so the spec asserts
 * only on what both ways store: the name, on, asking before every change,
 * its teammate.
 *
 * Where the rules are (not pressed through here): when the button is on,
 * what the draft and the save are sent, the fallback when no draft comes,
 * what a refused save leaves on screen, which watches are offered to whom
 * — app/(app)/agents/new/new-bot-form.model.test.ts. Nobody in this suite
 * holds a Microsoft, Zoom or Webex grant, so the form offers no watch
 * chips here and says where to connect them instead.
 */

import { randomUUID } from 'node:crypto';
import type { TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { createAgent } from './support/agents';
import { hydrated } from './support/settle';

const MOBILE_VIEWPORT = { width: 390, height: 844 };
const JOB = 'Read new mail from customers, and draft a reply for me to check.';

const tagOf = (testInfo: TestInfo) => `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;

test('new bot: name it, say its job, add it to the team', async ({
  page,
  person: _person,
}, testInfo) => {
  // The draft is a background job the form polls; with no usable answer it
  // is given up on after a minute and a half and the bot saved all the same.
  test.setTimeout(180_000);
  const tag = tagOf(testInfo);
  const name = `Customer mail ${tag}`;
  const teammate = `Board watcher ${tag}`;
  const teammateId = await createAgent(page.request, {
    name: teammate,
    instructions: 'Say which work items have not moved.',
  });

  await page.goto('/agents/new');
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'New bot', exact: true })).toBeVisible();
  await hydrated(page);

  const add = main.getByRole('button', { name: 'Add to my team' });
  await expect(add).toBeDisabled();
  await main.getByLabel('What should we call it?').fill(name);
  await main.getByLabel('What is its job?').fill(JOB);
  const chip = main
    .getByRole('group', { name: 'Who does it work with?' })
    .getByRole('button', { name: teammate });
  await chip.click();
  await expect(chip).toHaveAttribute('aria-pressed', 'true');
  await expect(add).toBeEnabled();

  // The one press through: the draft job, then POST /api/agents, then the bot's page.
  const saved = page.waitForResponse(
    (response) =>
      response.request().method() === 'POST' && new URL(response.url()).pathname === '/api/agents',
    { timeout: 150_000 }
  );
  await add.click();
  expect((await saved).status()).toBe(201);
  await page.waitForURL(/\/agents\/[0-9a-f-]{36}$/);
  const agentId = page.url().split('/').pop() ?? '';
  await expect(page.getByRole('main').getByRole('heading', { name })).toBeVisible();

  // What was stored, as the app reads it back.
  const read = await page.request.get(`/api/agents/${agentId}`);
  expect(read.status(), await read.text()).toBe(200);
  const { agent } = await read.json();
  expect(agent).toMatchObject({
    name,
    enabled: true,
    canAskQuestions: true,
    teammates: [teammateId],
    triggers: [],
  });
  // It asks before every change of its author's choosing; the only actions
  // it runs unasked are the ones every bot is given, which include its cards.
  const unasked: unknown = agent.allowedActions;
  expect(unasked).toContain('card_create');
  expect(
    Array.isArray(unasked) ? unasked.filter((tool) => !/^(card|sandbox)_/.test(String(tool))) : null
  ).toEqual([]);
  expect(String(agent.instructions).trim()).not.toBe('');
});

test('new bot: the form fits a phone', async ({ page, person: _person }) => {
  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.goto('/agents/new');
  const main = page.getByRole('main');
  await expect(main.getByRole('button', { name: 'Add to my team' })).toBeVisible();
  await hydrated(page);

  await main.getByLabel('What should we call it?').fill('Customer mail');
  await main.getByLabel('What is its job?').fill(JOB);
  await expect(main.getByRole('button', { name: 'Add to my team' })).toBeEnabled();
  // Nobody here is connected to anything a bot can watch: the form says where to connect.
  await expect(
    main.getByText('Leave this empty and it works only when you message it.')
  ).toBeVisible();
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(overflow).toBeLessThanOrEqual(1);

  // The way to the builder with every setting.
  await main.getByRole('link', { name: 'Set up everything myself' }).click();
  await page.waitForURL(/\/agents\/new\/full$/);
  await expect(
    page.getByRole('main').getByRole('heading', { name: 'New bot — all the settings' })
  ).toBeVisible();
});
