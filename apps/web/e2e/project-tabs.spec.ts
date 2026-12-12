/**
 * A project's page, one tab at a time, on the real server — what only a
 * browser shows: the page opens on its chats, a pressed tab is named in
 * the address and shows its own screen, Back returns to the tab before,
 * a link that names a tab opens on it, the arrow keys move between tabs
 * and the focus follows, the description saved on Settings is still
 * there after a reload, and at phone width the tabs and each screen fit
 * without spilling sideways. Each tab is photographed, in the light and
 * the dark project, for looking over in a review run (`E2E_SCREENS`).
 *
 * Which tabs a project has, what the address says and where a key goes
 * are project-page.model.test.ts's; what each Save sends is
 * project-about.model.test.ts's. The project is the person's own.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { hydrated } from './support/settle';
import { reviewShot } from './support/screens';

const PHONE = { width: 390, height: 844 };

/** Nothing on the page is wider than the window. */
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

test('a project’s tabs: the address follows, Back returns, Settings saves', async ({
  page,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const created = await page.request.post('/api/chat/projects', {
    data: { name: `Tabs ${tag}`, instructions: 'be brief' },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { projectId } = await created.json();
  const home = `/chat/projects/${projectId}`;
  const main = page.getByRole('main');
  const tab = (name: string) => main.getByRole('tab', { name });

  // It opens on its chats; what the other tabs hold is not on the page.
  await page.goto(home);
  await hydrated(page);
  await expect(tab('Chats')).toHaveAttribute('aria-selected', 'true');
  await expect(main.getByRole('heading', { name: 'Chats in this project' })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Memory' })).toHaveCount(0);
  await shot(page, testInfo, 'project-chats-tab.png');

  // Knowledge: instructions, files, memory; the address names the tab.
  await tab('Knowledge').click();
  await expect(page).toHaveURL(/\?tab=knowledge$/);
  await expect(tab('Knowledge')).toHaveAttribute('aria-selected', 'true');
  await expect(main.getByLabel(/^Instructions/)).toHaveValue('be brief');
  await expect(main.getByRole('heading', { name: 'Memory' })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Chats in this project' })).toHaveCount(0);
  await shot(page, testInfo, 'project-knowledge-tab.png');

  // The arrow keys move along the tabs, and the focus goes with them.
  await page.keyboard.press('ArrowRight');
  await expect(page).toHaveURL(/\?tab=settings$/);
  await expect(tab('Settings')).toBeFocused();
  await expect(main.getByRole('heading', { name: 'Danger zone' })).toBeVisible();

  // The description has a Save of its own, and it is kept.
  const [saved] = await Promise.all([
    page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/chat/projects/${projectId}`) &&
        response.request().method() === 'PATCH'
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
  await expect(main.getByRole('button', { name: 'Add an agent' })).toBeVisible();
  await shot(page, testInfo, 'project-settings-tab.png');

  // Back goes to the tab before; Chats is the address with no tab in it.
  await hydrated(page);
  await tab('Chats').click();
  await expect(page).toHaveURL(new RegExp(`${home}$`));
  await page.goBack();
  await expect(tab('Settings')).toHaveAttribute('aria-selected', 'true');

  // A tab the project does not have opens on its chats.
  await page.goto(`${home}?tab=repository`);
  await expect(tab('Chats')).toHaveAttribute('aria-selected', 'true');
  await expect(tab('Repository')).toHaveCount(0);

  // Phone width: the tabs and each screen fit.
  await page.setViewportSize(PHONE);
  await hydrated(page);
  for (const name of ['Chats', 'Knowledge', 'Settings']) {
    await tab(name).click();
    await expect(tab(name)).toHaveAttribute('aria-selected', 'true');
    await fitsSideways(page);
    await shot(page, testInfo, `project-${name.toLowerCase()}-tab-phone.png`);
  }
});
