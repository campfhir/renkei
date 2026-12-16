/**
 * why: a new bot has no connectors, so the tab starts empty. Which
 * connectors "Add a connector" offers depends on what this server has
 * connected; the spec takes the first one offered, whichever it is.
 *
 * why: the rules (which connectors a bot has and which are offered, in what
 * order, what adding one turns on, what Discard brings back, the count of
 * changes and the request) are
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

  // invariant: Renkei's own tools are not connectors. Every bot has cards,
  // its owner's memory and its files without their being drawn; the browser
  // is the one switch.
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

  await card.getByRole('button', { name: `${label}: change what it may do` }).click();
  const exact = page.getByRole('dialog', { name: label, exact: true });
  await expect(exact.getByRole('group', { name: `What it may do with ${label}` })).toBeVisible();
  expect(
    await exact.evaluate((element) => element.scrollWidth - element.clientWidth)
  ).toBeLessThanOrEqual(0);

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
