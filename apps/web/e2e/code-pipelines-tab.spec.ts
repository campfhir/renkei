/**
 * A GitHub code space's Actions tab, in a browser: the tab between Chats
 * and Repository, named as GitHub names its runs; pressed, the address
 * names it and the repository's newest runs on every branch arrive from
 * the server, each with its state, title, workflow, branch and who
 * started it, linking to the run on GitHub; a branch picked narrows the
 * list and Clear widens it again; the link to Environments, where a
 * pipeline is set up; and at phone width the tab fits without spilling
 * sideways. Photographed for a review run (`E2E_SCREENS`).
 *
 * What the filters leave, the empty states and how a run's time reads
 * are pipeline-runs.model.test.ts's; which tabs a space has and what the
 * tab is called on each host, space-page.model.test.ts's; what each
 * host's answer becomes, lib/code/repo-host.test.ts's. GitHub is the stub
 * in sandbox-stub.mjs (`acme/actions-demo-*`: three runs on develop,
 * feature/retry-invoices and main); the space is the person's own, on a
 * repository of its own, connected through the real flow.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import type { Page, TestInfo } from '@playwright/test';
import { test, expect } from './fixtures';
import { connectCodeHost, createCodeSpace, prepareCodeHost } from './support/code-host';
import { reviewShot } from './support/screens';
import { moreTabs, openSpaceTab } from './support/space-tabs';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

const PHONE = { width: 390, height: 844 };
/** The widest phones, where the header's buttons fit beside its words. */
const LARGE_PHONE_WIDTH = 440;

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

test('a GitHub code space’s Actions tab lists the repository’s runs and narrows them by branch', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  // A dev server compiles each route the first time it is asked for one.
  test.setTimeout(120_000);
  await prepareCodeHost(request);
  await connectCodeHost(page, 'github');
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const repo = `acme/actions-demo-runs-${tag}`;
  const spaceId = await createCodeSpace(page.request, {
    provider: 'github',
    name: `Runs ${tag}`,
    repository: repo,
    branch: 'main',
  });
  const main = page.getByRole('main');
  const tab = (name: string) => main.getByRole('tab', { name, exact: true });

  // The tab sits between Chats and Environments, called what GitHub calls it.
  await page.goto(`/code/${spaceId}`);
  await hydrated(page);
  await expect(main.getByRole('tab')).toHaveText([
    /^Chats/,
    'Actions',
    'Environments',
    'Repository',
    'Knowledge',
    'Settings',
  ]);
  await tab('Actions').click();
  await expect(page).toHaveURL(/\?tab=pipelines$/);
  await expect(tab('Actions')).toHaveAttribute('aria-selected', 'true');

  // Every branch's runs, newest first, each linking to its run on GitHub.
  const section = main.getByRole('region', { name: 'Recent runs' });
  const runs = section.getByRole('list', { name: 'Runs' }).getByRole('listitem');
  await expect(runs).toHaveCount(3, { timeout: 30_000 });
  await expect(runs.nth(0)).toContainText('Split the invoice exporter');
  await expect(runs.nth(0)).toContainText('Running');
  await expect(runs.nth(1)).toContainText('Retry failed invoices');
  await expect(runs.nth(1)).toContainText('Failure');
  await expect(runs.nth(1)).toContainText('feature/retry-invoices');
  await expect(runs.nth(1)).toContainText('by ada');
  await expect(runs.nth(1)).toContainText('2m 12s');
  await expect(runs.nth(2).getByRole('link', { name: 'Release 2.0' })).toHaveAttribute(
    'href',
    `https://github.com/${repo}/actions/runs/9001`
  );
  await expect(section.getByRole('link', { name: 'Set up in Environments' })).toHaveAttribute(
    'href',
    `/code/${spaceId}?tab=environments`
  );
  await expect(section.getByText('3 runs', { exact: true })).toBeVisible();
  await shot(page, testInfo, 'code-space-actions-tab.png');

  // A branch picked narrows the list; Clear brings every run back.
  await section.getByRole('combobox', { name: 'Branch' }).selectOption('main');
  await expect(runs).toHaveCount(1);
  await expect(runs.nth(0)).toContainText('Release 2.0');
  await expect(section.getByText('1 of 3 runs', { exact: true })).toBeVisible();
  await section.getByRole('button', { name: 'Clear' }).click();
  await expect(runs).toHaveCount(3);

  // A reload lands back on the tab, its runs read on the server again.
  await page.reload();
  await expect(tab('Actions')).toHaveAttribute('aria-selected', 'true');
  await expect(runs).toHaveCount(3, { timeout: 30_000 });

  // Phone width: the tabs and the runs fit.
  await page.setViewportSize(PHONE);
  await expect(runs.nth(1)).toBeVisible();
  const spill = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth
  );
  expect(spill).toBeLessThanOrEqual(0);
  // On any phone, the heading and its line read across the card, with the
  // buttons under them rather than beside them squeezing the words into a
  // column (a wide phone, or a narrower font, has room for the buttons).
  for (const width of [PHONE.width, LARGE_PHONE_WIDTH]) {
    await page.setViewportSize({ ...PHONE, width });
    const heading = await section.getByRole('heading', { name: 'Recent runs' }).boundingBox();
    const setUp = await section.getByRole('link', { name: 'Set up in Environments' }).boundingBox();
    expect(heading && setUp && setUp.y >= heading.y + heading.height).toBe(true);
    expect(heading && heading.width > width / 2).toBe(true);
  }
  await page.setViewportSize(PHONE);
  await shot(page, testInfo, 'code-space-actions-tab-phone.png');

  // The tabs that do not fit the row are under More rather than scrolled
  // to; one picked there opens and takes its place in the row.
  const row = main.getByRole('tablist', { name: 'Space sections' });
  // The row sorts its tabs again after the widths above; look until it has.
  await expect
    .poll(() => row.evaluate((element) => element.scrollWidth - element.clientWidth))
    .toBe(0);
  await moreTabs(main).click();
  const menu = main.getByRole('menu', { name: 'More about the space' });
  await expect(menu.getByRole('menuitem', { name: 'Settings' })).toBeVisible();
  await shot(page, testInfo, 'code-space-tabs-more-phone.png');
  await menu.getByRole('menuitem', { name: 'Settings' }).click();
  await expect(page).toHaveURL(/\?tab=settings$/);
  await expect(row.getByRole('tab', { name: 'Settings' })).toHaveAttribute('aria-selected', 'true');
  await openSpaceTab(main, 'Environments');
  await expect(page).toHaveURL(/[?&]tab=environments/);
  await expect(main.getByRole('navigation', { name: 'Environments' })).toBeVisible({
    timeout: 30_000,
  });
  await shot(page, testInfo, 'code-space-environments-phone.png');
});
