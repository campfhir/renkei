/**
 * Indexing lives under Knowledge, not on Connectors: someone who has
 * connected Jira finds its projects to index on the Sources tab, reached
 * from the search page, and the Jira card on Connectors says nothing of
 * indexing. The vendor's project list is not what is shown here; the
 * manager and where it sits are.
 */
import { expect, test } from './fixtures';
import { connectJira, showDetails } from './support/connectors';
import { hydrated } from './support/settle';

// Registering the organization's Jira app is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('a connected Jira is indexed from Knowledge’s Sources tab, not its card', async ({
  page,
  person: _person,
}) => {
  await connectJira(page);

  await page.goto('/knowledge');
  await hydrated(page);
  const main = page.getByRole('main');
  await main.getByRole('link', { name: 'Sources' }).click();
  await expect(page).toHaveURL(/\/knowledge\/sources$/);
  await expect(main.getByRole('link', { name: 'Sources' })).toHaveAttribute('aria-current', 'page');
  await expect(main.getByRole('heading', { name: 'Jira' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Add project' })).toBeVisible();
  await expect(main.getByText('Nothing indexed yet.')).toBeVisible();

  await page.goto('/connectors');
  const jira = page.locator('[data-coach="card-jira"]').filter({ visible: true });
  await showDetails(page, main);
  await expect(jira.getByText('Connected', { exact: true })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Add project' })).toHaveCount(0);

  // A phone keeps the tabs and the manager on the page.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/knowledge/sources');
  await expect(main.getByRole('button', { name: 'Add project' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
