/**
 * "What it may do", a bot's tab of connectors, end to end in a browser —
 * what only a browser shows: the tab renders on the real server, one path
 * goes all the way through (add a connector, save, and it is still the
 * bot's after a reload; press its card and its dialog opens; remove it,
 * save, and it is gone), and the tab and its dialogs fit a phone.
 *
 * Then "Can also · Browse the web", the one capability with a switch:
 * on, saved, and still on after a reload, with none of what every bot is
 * given showing up as a connector or as something lost.
 *
 * A new bot has no connectors, so the tab starts empty and says so. Which
 * connectors "Add a connector" offers depends on what this server has
 * connected; the spec takes the first one offered, whichever it is.
 *
 * Where the rules are (not pressed through here): which connectors a bot
 * has and which are offered, in what order, what adding one turns on,
 * what Discard brings back, the count of changes and the request —
 * app/(app)/agents/[agentId]/permissions.model.test.ts.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { createAgent } from './support/agents';
import { hydrated } from './support/settle';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

test('a bot’s connectors: add one, save, remove it again', async ({
  page,
  person: _person,
}, testInfo) => {
  const name = `Permissions ${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const agentId = await createAgent(page.request, {
    name,
    instructions: 'Answer what you are asked.',
  });

  await page.goto(`/agents/${agentId}?tab=may`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: 'Has access to' })).toBeVisible();
  await expect(
    main.getByText('This bot has access to nothing yet.', { exact: false })
  ).toBeVisible();
  await hydrated(page);

  // Add the first connector on offer; it leaves the dialog's list.
  await main.getByRole('button', { name: 'Add a connector' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add a connector' });
  const first = dialog.getByRole('listitem').first();
  const add = first.getByRole('button', { name: /^Add / });
  const label = ((await add.getAttribute('aria-label')) ?? '').replace(/^Add (.*): [^:]*$/, '$1');
  expect(label).not.toBe('');
  await add.click();
  await expect(
    dialog.getByRole('button', { name: new RegExp(`^Add ${escape(label)}:`) })
  ).toHaveCount(0);
  await dialog.getByRole('button', { name: 'Done' }).click();

  const card = main.getByRole('region', { name: label, exact: true });
  await expect(card).toBeVisible();

  const bar = main.getByRole('region', { name: 'Changes waiting to be saved' });
  const saved = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/agents/${agentId}`) && response.request().method() === 'PUT'
  );
  await bar.getByRole('button', { name: 'Save' }).click();
  expect((await saved).status()).toBe(200);
  await expect(bar).toBeHidden();

  // It is the bot's own now: there after a reload, at a phone's width too.
  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.reload();
  await expect(card).toBeVisible();
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  ).toBeLessThanOrEqual(0);
  await hydrated(page);
  await main.getByRole('button', { name: 'Add a connector' }).click();
  await expect(dialog).toBeVisible();
  expect(
    await dialog.evaluate((element) => element.scrollWidth - element.clientWidth)
  ).toBeLessThanOrEqual(0);
  await dialog.getByRole('button', { name: 'Done' }).click();

  // Renkei's own tools are not connectors. Every bot has cards, its
  // owner's memory and its files without their being drawn; the browser
  // is the one switch, and it holds through a save.
  const browser = main.getByRole('switch', { name: 'Browse the web' });
  await expect(browser).toHaveAttribute('aria-checked', 'false');
  await browser.click();
  const switched = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/agents/${agentId}`) && response.request().method() === 'PUT'
  );
  await bar.getByRole('button', { name: 'Save' }).click();
  expect((await switched).status()).toBe(200);
  await page.reload();
  await expect(browser).toHaveAttribute('aria-checked', 'true');
  await expect(main.getByText('No longer available')).toHaveCount(0);
  await hydrated(page);

  // The card is the way in to the connector's own permissions.
  await card.getByRole('button', { name: `${label}: change what it may do` }).click();
  const exact = page.getByRole('dialog', { name: label, exact: true });
  await expect(exact.getByRole('group', { name: `What it may do with ${label}` })).toBeVisible();
  expect(
    await exact.evaluate((element) => element.scrollWidth - element.clientWidth)
  ).toBeLessThanOrEqual(0);

  // Remove is in there: the dialog shuts, and it is off the list at once,
  // for good once saved.
  await exact.getByRole('button', { name: `Remove ${label}` }).click();
  await expect(exact).toBeHidden();
  await expect(card).toHaveCount(0);
  const removed = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/agents/${agentId}`) && response.request().method() === 'PUT'
  );
  await bar.getByRole('button', { name: 'Save' }).click();
  expect((await removed).status()).toBe(200);
  await page.reload();
  await expect(
    main.getByText('This bot has access to nothing yet.', { exact: false })
  ).toBeVisible();
});

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}
