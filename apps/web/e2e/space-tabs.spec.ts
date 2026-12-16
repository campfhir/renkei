/**
 * why: which tabs a space has, what the address says and where a key goes
 * are space-page.model.test.ts's; what each Save sends is
 * space-about.model.test.ts's. This spec drives only what a browser shows.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { hydrated } from './support/settle';
import { reviewShot } from './support/screens';

const PHONE = { width: 390, height: 844 };

async function fitsSideways(page: Page): Promise<void> {
  const spill = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(spill).toBeLessThanOrEqual(0);
}

async function shot(page: Page, testInfo: TestInfo, name: string): Promise<void> {
  await reviewShot(page, {
    path: path.join(
      import.meta.dirname,
      '..',
      'test-results',
      'screens',
      testInfo.project.name,
      name
    ),
    fullPage: true,
  });
}

test('a space’s tabs: the address follows, Back returns, Settings saves', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const created = await page.request.post('/api/spaces', {
    data: { name: `Tabs ${tag}`, instructions: 'be brief' },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { spaceId } = await created.json();
  const home = `/spaces/${spaceId}`;
  const main = page.getByRole('main');
  const tab = (name: string) => main.getByRole('tab', { name });

  await page.goto(home);
  await hydrated(page);
  await expect(tab('Chats')).toHaveAttribute('aria-selected', 'true');
  await expect(main.getByRole('heading', { name: 'Chats in this space' })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Memory' })).toHaveCount(0);
  await shot(page, testInfo, 'space-chats-tab.png');

  await tab('Knowledge').click();
  await expect(page).toHaveURL(/\?tab=knowledge$/);
  await expect(tab('Knowledge')).toHaveAttribute('aria-selected', 'true');
  await expect(main.getByLabel(/^Instructions/)).toHaveValue('be brief');
  await expect(main.getByRole('heading', { name: 'Memory' })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Chats in this space' })).toHaveCount(0);
  await shot(page, testInfo, 'space-knowledge-tab.png');

  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/\?tab=settings$/);
  await expect(tab('Settings')).toBeFocused();
  await expect(main.getByRole('heading', { name: 'Danger zone' })).toBeVisible();

  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/spaces/${spaceId}`) && response.request().method() === 'PATCH'
    ),
    (async () => {
      await main.getByLabel('Description').fill(`For ${tag}`);
      await main.getByRole('button', { name: 'Save', exact: true }).click();
    })(),
  ]);
  expect(saved.ok()).toBe(true);
  expect(saved.request().postDataJSON()).toEqual({ description: `For ${tag}` });
  await page.reload();
  await expect(tab('Settings')).toHaveAttribute('aria-selected', 'true');
  await expect(main.getByLabel('Description')).toHaveValue(`For ${tag}`);
  await expect(main.getByRole('button', { name: 'Add a bot' })).toBeVisible();
  await shot(page, testInfo, 'space-settings-tab.png');

  await hydrated(page);
  await tab('Chats').click();
  await expect(page).toHaveURL(new RegExp(`${home}$`));
  await page.goBack();
  await expect(tab('Settings')).toHaveAttribute('aria-selected', 'true');

  await page.goto(`${home}?tab=repository`);
  await expect(tab('Chats')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('Repository')).toHaveCount(0);

  await page.setViewportSize(PHONE);
  await hydrated(page);
  for (const name of ['Chats', 'Knowledge', 'Settings']) {
    await tab(name).click();
    await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
    await fitsSideways(page);
    await shot(page, testInfo, `space-${name.toLowerCase()}-tab-phone.png`);
  }
});
