/**
 * why: the rules (what matches, how pages clamp) are
 * code-index.model.test.ts's; the summary's are
 * lib/code/readme-summary.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import path from 'node:path';
import { test, expect } from './fixtures';
import { createPerson, signIn } from './support/person';
import { pointerReaches, settled } from './support/settle';
import { connectBitbucket, createCodeSpace, prepareCodeHost } from './support/code-host';
import { reviewShot } from './support/screens';

const SHOTS = path.join(import.meta.dirname, '..', 'test-results', 'screens', 'code-spaces-list');

test('the Code page searches, pages, and describes spaces from their README', async ({
  page,
  browser,
  request,
}, testInfo) => {
  await prepareCodeHost(page.request);
  await connectBitbucket(page);
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const names: string[] = [];
  let firstId = '';
  for (let i = 1; i <= 13; i += 1) {
    const name = `Space ${String(i).padStart(2, '0')} ${tag}`;
    names.push(name);
    const id = await createCodeSpace(page.request, {
      name,
      repository: `acme/billing-${tag}-${i}`,
      branch: 'main',
      ...(i === 1 ? { description: 'Typed by hand: the invoicing front end.' } : {}),
    });
    if (i === 1) firstId = id;
  }
  const main = page.getByRole('main');

  // why: the first visit starts the fill after the response, so only the next
  // shows it.
  await page.goto('/code');
  await expect(main.getByRole('searchbox', { name: 'Search code spaces' })).toBeVisible();
  await expect
    .poll(async () => {
      await page.reload();
      return main.getByText('Invoices, dunning and the nightly jobs.').count();
    })
    .toBeGreaterThan(0);
  await reviewShot(page, { path: `${SHOTS}/1-list.png`, caret: 'initial' });

  const frame = main.getByRole('group', { name: 'Code spaces', exact: true });
  const rows = frame.locator('tbody tr:not([aria-hidden])');
  await expect(rows).toHaveCount(10);
  await expect(frame.getByText('Spaces 1–10 of 13')).toBeVisible();
  const body = frame.locator('[data-table-body]');
  const sizes = await body.evaluate((element) => ({
    visible: element.clientHeight,
    content: element.scrollHeight,
    row: element.querySelector('tbody tr')!.getBoundingClientRect().height,
    head: element.querySelector('thead')!.getBoundingClientRect().height,
  }));
  expect(sizes.content).toBeGreaterThan(sizes.visible);
  expect(sizes.visible).toBeCloseTo(sizes.head + 5 * sizes.row, -1);
  await body.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  await expect(rows.last()).toBeInViewport();
  await body.evaluate((element) => element.scrollTo(0, 0));
  await reviewShot(page, { path: `${SHOTS}/1b-pager.png`, caret: 'initial' });
  // vendor: Chrome sends a press by what it last drew, so wait until the link
  // hears the pointer.
  const next = frame.getByRole('link', { name: 'Next →' });
  await settled(page);
  await pointerReaches(page, next);
  await next.click();
  await expect(page).toHaveURL(/\/code\?page=2$/);
  await expect(rows).toHaveCount(3);
  await expect(frame.getByText('Spaces 11–13 of 13')).toBeVisible();
  await reviewShot(page, { path: `${SHOTS}/2-page-two.png`, caret: 'initial' });

  const fullHeight = (await frame.boundingBox())!.height;

  const search = main.getByRole('searchbox', { name: 'Search code spaces' });
  await search.fill('invoicing');
  await expect(page).toHaveURL(/\/code\?q=invoicing$/);
  await expect(rows).toHaveCount(1);
  await expect(rows.getByText(names[0]!)).toBeVisible();

  expect((await frame.boundingBox())!.height).toBeCloseTo(fullHeight, 0);
  await reviewShot(page, { path: `${SHOTS}/3-search.png`, caret: 'initial' });

  await search.fill('zzzz-nothing');
  await expect(frame.getByText('No spaces match your search.')).toBeVisible();

  await search.fill('');
  await expect(rows).toHaveCount(10);
  await page.setViewportSize({ width: 390, height: 1400 });
  const cards = frame
    .getByRole('list', { name: 'Code spaces', exact: true })
    .locator('li:not([aria-hidden])');
  await expect(cards).toHaveCount(10);
  await expect(frame.locator('table')).toBeHidden();
  await expect(frame.getByRole('navigation', { name: 'Code spaces pages' })).toBeInViewport();
  await reviewShot(page, { path: `${SHOTS}/4-phone.png`, caret: 'initial' });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(
    true
  );

  const viewer = await createPerson(request, { displayName: 'Shared Viewer' });
  const granted = await page.request.post(`/api/spaces/${firstId}/grants`, {
    data: { granteeSubject: viewer.subject, role: 'viewer' },
  });
  expect(granted.ok(), await granted.text()).toBe(true);
  const context = await browser.newContext({ reducedMotion: 'reduce' });
  await signIn(context, viewer);
  const viewerPage = await context.newPage();
  try {
    await viewerPage.goto('/code');
    const sharedFrame = viewerPage
      .getByRole('main')
      .getByRole('group', { name: 'Shared code spaces', exact: true });
    const sharedRows = sharedFrame.locator('tbody tr:not([aria-hidden])');
    await expect(sharedRows).toHaveCount(1);
    await expect(sharedRows.getByText(names[0]!)).toBeVisible();
    // why: the owner's own name, not a stand-in.
    await expect(sharedRows.locator('td').nth(2)).not.toHaveText(/^(Someone|)$/);
    await expect(sharedFrame.getByRole('columnheader', { name: 'Owner' })).toBeVisible();
    const ownFrame = viewerPage
      .getByRole('main')
      .getByRole('group', { name: 'Code spaces', exact: true });
    await expect(ownFrame.getByText('You have no code spaces yet.')).toBeVisible();
    // why: a short window, so the frame runs past its bottom. The pager must
    // still sit under the table's last slot, not over its padding.
    await viewerPage.setViewportSize({ width: 1280, height: 560 });
    const tableBox = (await sharedFrame.locator('table').boundingBox())!;
    const pagerBox = (await sharedFrame
      .getByRole('navigation', { name: 'Shared code spaces pages' })
      .boundingBox())!;
    expect(pagerBox.y).toBeGreaterThanOrEqual(tableBox.y + tableBox.height - 1);
    await viewerPage.setViewportSize({ width: 1280, height: 1100 });
    await reviewShot(viewerPage, { path: `${SHOTS}/5-shared.png`, caret: 'initial' });
  } finally {
    await context.close();
  }
});
