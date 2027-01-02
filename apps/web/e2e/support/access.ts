import type { Page } from '@playwright/test';
import { expect } from '@playwright/test';
import { hydrated } from './settle';

/**
 * An administrator opens a person's own page the way they would: Access,
 * the search, then the person's name. For a person whose subject the
 * test does not hold (one who signed up through an invite).
 */
export async function openPerson(page: Page, name: string): Promise<void> {
  await page.goto('/admin/access');
  await hydrated(page);
  const main = page.getByRole('main');
  await main.getByRole('searchbox', { name: 'Search people' }).fill(name);
  // Someone with two roles is listed under both, and each list is drawn
  // as a table and as cards: the first one shown.
  await main.getByRole('link', { name, exact: true }).filter({ visible: true }).first().click();
  await expect(main.getByRole('heading', { name, level: 1 })).toBeVisible();
  await hydrated(page);
}
