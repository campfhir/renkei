/**
 * The pages that moved, on the real server. Connectors, Prompt libraries
 * and Memory are sections of Preferences, each drawn in its frame with
 * the sidebar beside it, and their old addresses lead there with the
 * query kept. Code spaces is a section only for someone with Bitbucket or
 * GitHub connected: without one the sidebar and the phone's list leave it
 * out, and its address leads to the section list. My usage and the
 * activity log are the two tabs of Activity, Usage first.
 *
 * Which sections there are and who is offered Code spaces is
 * preferences/preferences-nav.model.test.ts's; the tabs are
 * activity/activity.model.test.ts's; the list of old addresses is
 * lib/moved-addresses.test.ts's.
 */

import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { connectBitbucket, prepareCodeHost } from './support/code-host';
import { reviewShot } from './support/screens';
import { hydrated } from './support/settle';

const MOBILE_VIEWPORT = { width: 390, height: 844 };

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

/** Whether the page scrolls sideways: something is wider than the screen. */
async function overflows(page: Page): Promise<boolean> {
  return page.evaluate(
    () => document.documentElement.scrollWidth > document.documentElement.clientWidth
  );
}

test('Connectors, Prompt libraries and Memory are sections of Preferences', async ({
  page,
  person: _person,
}, testInfo) => {
  const main = page.getByRole('main');
  const sections = main.getByRole('navigation', { name: 'Preferences sections' });

  // The old address leads to the section, with what it was asked for.
  await page.goto('/connectors?find=jira');
  await expect(page).toHaveURL(/\/preferences\/connectors\?find=jira$/);
  await expect(main.getByRole('heading', { name: 'Preferences', level: 1 })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'Connectors', exact: true })).toBeVisible();
  await expect(sections.getByRole('link', { name: 'Connectors' })).toHaveAttribute(
    'aria-current',
    'page'
  );
  await shot(page, testInfo, 'preferences-connectors.png');

  await page.goto('/chat/prompts');
  await expect(page).toHaveURL(/\/preferences\/prompts$/);
  await expect(main.getByRole('heading', { name: 'Prompt libraries' })).toBeVisible();
  await expect(sections.getByRole('link', { name: 'Prompt libraries' })).toHaveAttribute(
    'aria-current',
    'page'
  );
  await shot(page, testInfo, 'preferences-prompts.png');

  await page.goto('/chat/memory');
  await expect(page).toHaveURL(/\/preferences\/memory$/);
  await expect(main.getByRole('heading', { name: 'Memory' })).toBeVisible();
  await expect(sections.getByRole('link', { name: 'Memory' })).toHaveAttribute(
    'aria-current',
    'page'
  );
  await shot(page, testInfo, 'preferences-memory.png');

  // The sidebar leads from one to the next.
  await hydrated(page);
  await sections.getByRole('link', { name: 'Connectors' }).click();
  await expect(page).toHaveURL(/\/preferences\/connectors$/);
  await expect(main.getByRole('heading', { name: 'Connectors', exact: true })).toBeVisible();
});

test('Code spaces is a section only with a code host connected', async ({
  page,
  person: _person,
}, testInfo) => {
  const main = page.getByRole('main');
  const sections = main.getByRole('navigation', { name: 'Preferences sections' });

  await page.goto('/preferences');
  await expect(sections.getByRole('link', { name: 'Tool permissions' })).toBeVisible();
  await expect(sections.getByRole('link', { name: 'Code spaces' })).toHaveCount(0);
  await shot(page, testInfo, 'preferences-no-code-host.png');
  // Its address leads to the section list, which does not offer it either.
  await page.goto('/preferences/code');
  await expect(page).toHaveURL(/\/preferences$/);

  // On a phone the list is the page: the three sections, and no Code spaces.
  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.goto('/preferences');
  const list = main.getByRole('link').filter({ visible: true });
  for (const name of ['Connectors', 'Prompt libraries', 'Memory']) {
    await expect(list.filter({ hasText: name })).toHaveCount(1);
  }
  await expect(list.filter({ hasText: 'Code spaces' })).toHaveCount(0);
  expect(await overflows(page)).toBe(false);
  await shot(page, testInfo, 'preferences-phone-no-code-host.png');
  await hydrated(page);
  await list.filter({ hasText: 'Connectors' }).click();
  await expect(page).toHaveURL(/\/preferences\/connectors$/);
  await expect(main.getByRole('heading', { name: 'Connectors', exact: true })).toBeVisible();
  expect(await overflows(page)).toBe(false);
  await shot(page, testInfo, 'preferences-phone-connectors.png');

  // With Bitbucket connected the section is offered, and opens.
  await page.setViewportSize({ width: 1280, height: 720 });
  await prepareCodeHost(page.request);
  await connectBitbucket(page);
  await page.goto('/preferences');
  await expect(sections.getByRole('link', { name: 'Code spaces' })).toBeVisible();
  await shot(page, testInfo, 'preferences-code-host.png');
  await hydrated(page);
  await sections.getByRole('link', { name: 'Code spaces' }).click();
  await expect(page).toHaveURL(/\/preferences\/code$/);
  await expect(main.getByRole('heading', { name: 'Code spaces', level: 2 })).toBeVisible();
});

test('Activity opens on Usage, with the log as its second tab', async ({
  page,
  person: _person,
}, testInfo) => {
  const main = page.getByRole('main');
  const tabs = main.getByRole('navigation', { name: 'Activity' });

  // My usage's old address is the Usage tab.
  await page.goto('/utilization');
  await expect(page).toHaveURL(/\/activity$/);
  await expect(main.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
  await expect(tabs.getByRole('link')).toHaveText(['Usage', 'Log']);
  await expect(tabs.getByRole('link', { name: 'Usage' })).toHaveAttribute('aria-current', 'page');
  await expect(main.getByText('Active days')).toBeVisible();
  await shot(page, testInfo, 'activity-usage.png');

  await hydrated(page);
  await tabs.getByRole('link', { name: 'Log' }).click();
  await expect(page).toHaveURL(/\/activity\/log$/);
  await expect(tabs.getByRole('link', { name: 'Log' })).toHaveAttribute('aria-current', 'page');
  await expect(main.getByText(/\d+ records?/)).toBeVisible();
  await shot(page, testInfo, 'activity-log.png');

  // The log's old address is the Log tab, on a phone as well.
  await page.setViewportSize(MOBILE_VIEWPORT);
  await page.goto('/logs');
  await expect(page).toHaveURL(/\/activity\/log$/);
  await expect(tabs.getByRole('link', { name: 'Log' })).toHaveAttribute('aria-current', 'page');
  expect(await overflows(page)).toBe(false);
  await shot(page, testInfo, 'activity-log-phone.png');
  await hydrated(page);
  await tabs.getByRole('link', { name: 'Usage' }).click();
  await expect(page).toHaveURL(/\/activity$/);
  await expect(main.getByText('Active days')).toBeVisible();
  expect(await overflows(page)).toBe(false);
  await shot(page, testInfo, 'activity-usage-phone.png');
});
