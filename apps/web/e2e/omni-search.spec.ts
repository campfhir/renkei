/**
 * why: what a query finds, in which sections and order, what the arrows
 * pick, what Enter opens and what Escape clears are
 * omni-search.model.test.ts's; what was said in a chat is chat.spec.ts's,
 * end to end.
 */

import path from 'node:path';
import { test, expect } from './fixtures';
import { reviewShot } from './support/screens';

test('top bar search: Ctrl+K focuses it, a setting is found and opened @smoke', async ({
  page,
  person: _person,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-light', 'Keyboard and results are a desktop check.');
  await page.goto(`/agents`);
  const search = page.getByRole('searchbox', { name: 'Search Renkei' });
  const results = page.getByRole('listbox', { name: 'Results' });
  await expect(search).toBeVisible();

  await page.locator('body').click();
  await page.keyboard.press('Control+k');
  await expect(search).toBeFocused();

  await search.fill('prefer');
  await expect(results.getByRole('option', { name: 'Preferences', exact: true })).toBeVisible();
  await results.getByRole('option', { name: 'Preferences', exact: true }).click();
  await expect(page).toHaveURL(/\/preferences$/);
  await expect(results).toBeHidden();
  await expect(search).toHaveValue('');

  await search.fill('connectors');
  await expect(results.getByRole('option', { name: 'Connectors', exact: true })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(search).toHaveValue('');
  await expect(results).toBeHidden();

  await search.fill('zzz no such place');
  await expect(results).toContainText('Nothing matches');
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('ArrowUp');
  await expect(results).toContainText('Nothing matches');

  await reviewShot(page, {
    path: path.join(
      import.meta.dirname,
      '..',
      'test-results',
      'screens',
      testInfo.project.name,
      'omni-search.png'
    ),
  });
});

test('on a phone the top bar folds search into a magnifier that opens a full field', async ({
  page,
  person: _person,
}, testInfo) => {
  test.skip(testInfo.project.name !== 'desktop-light', 'One viewport resize is enough here.');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`/agents`);
  const search = page.getByRole('searchbox', { name: 'Search Renkei' });
  const results = page.getByRole('listbox', { name: 'Results' });

  const home = page.getByRole('banner').getByRole('link', { name: 'Renkei' });
  await expect(home).toBeVisible();
  await expect(home.getByText('Renkei')).toBeHidden();
  await expect(search).toBeHidden();
  await page.getByRole('button', { name: 'Search', exact: true }).click();
  await expect(search).toBeFocused();

  // why: 140 is room for a few words between the field's icon and its close
  // button.
  const box = await search.boundingBox();
  expect(box?.width ?? 0, `field width ${box?.width}`).toBeGreaterThan(140);
  const fits = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth + 1
  );
  expect(fits).toBe(true);
  // vendor: a phone's browser zooms the page when a field with a font under
  // 16px takes the focus.
  const fontSize = await search.evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
  expect(fontSize).toBeGreaterThanOrEqual(16);

  await search.fill('prefer');
  await results.getByRole('option', { name: 'Preferences', exact: true }).click();
  await expect(page).toHaveURL(/\/preferences$/);

  await expect(search).toBeHidden();
});
