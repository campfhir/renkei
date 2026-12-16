/**
 * why: which key does what is packages/ui/src/menu.model.test.ts's. This is
 * what only a browser shows: that the focus really moves, and really comes
 * back. The account menu stands for every menu on `useMenu`
 * (packages/ui/src/use-menu.ts).
 */

import { test, expect } from './fixtures';
import { hydrated } from './support/settle';

test('the account menu is walked with the arrows, and Escape hands the focus back', async ({
  page,
  person: _person,
}) => {
  await page.goto('/home');
  await hydrated(page);
  const button = page.getByRole('button', { name: 'Account menu' });
  const menu = page.getByRole('menu');
  const items = menu.getByRole('menuitem');

  await button.click();
  await expect(menu).toBeVisible();
  const count = await items.count();
  expect(count).toBeGreaterThan(2);

  await page.keyboard.press('ArrowDown');
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowDown');
  await expect(items.nth(1)).toBeFocused();

  await page.keyboard.press('Home');
  await expect(items.nth(0)).toBeFocused();
  await page.keyboard.press('ArrowUp');
  await expect(items.nth(count - 1)).toBeFocused();

  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(button).toBeFocused();

  await button.click();
  await expect(menu).toBeVisible();
  await page.getByRole('main').click({ position: { x: 5, y: 5 } });
  await expect(menu).toHaveCount(0);
});
