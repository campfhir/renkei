/**
 * Indexing lives in the Library, not on Connectors: someone who has
 * connected Jira finds its projects to index in the Sources sheet, a
 * press from the search, and the Jira card on Connectors says nothing of
 * indexing. The sheet is one list of what the person keeps indexed, under
 * four figures, with a press on a row reaching the route it names. The
 * old Sources address opens it.
 *
 * What a row says of a source (its status, how much is searchable, when
 * it was checked), the figures, the filter and what each change answers
 * and when the list is read again are
 * app/(app)/library/sources.model.test.ts.
 *
 * The list arrives with the page: a project added through the picker is
 * on the page after a reload with no read of the list route. Figures only
 * a background sweep writes are the list route answered at the browser
 * edge, read when the person comes back to the page.
 */
import { expect, test } from './fixtures';
import { connectJira, showDetails } from './support/connectors';
import { hydrated } from './support/settle';
import { reviewShot } from './support/screens';

// Registering the organization's Jira app is an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

const WATCHES = [
  {
    provider: 'jira',
    scopeKey: 'ENG',
    scopeLabel: 'Engineering',
    enabled: true,
    lastSyncedAt: minutesAgo(4),
    indexedObjects: 1342,
    queuedObjects: 0,
    syncStatus: 'idle',
    lastError: null,
  },
  {
    provider: 'jira',
    scopeKey: 'OPS',
    scopeLabel: 'Operations',
    enabled: true,
    lastSyncedAt: minutesAgo(0),
    indexedObjects: 310,
    queuedObjects: 5490,
    syncStatus: 'idle',
    lastError: null,
  },
  {
    provider: 'confluence',
    scopeKey: '98311',
    scopeLabel: 'Engineering Handbook',
    enabled: true,
    lastSyncedAt: minutesAgo(12),
    indexedObjects: 412,
    queuedObjects: 0,
    syncStatus: 'idle',
    lastError: null,
  },
];

test('a connected Jira is indexed from the Library’s Sources sheet, not its card', async ({
  page,
  person: _person,
}) => {
  await connectJira(page);

  await page.goto('/library');
  await hydrated(page);
  await page.getByRole('main').getByRole('button', { name: 'Sources', exact: true }).click();
  const main = page.getByRole('dialog', { name: 'Sources' });
  await expect(main.getByText('Sources kept up to date')).toBeVisible();
  await expect(main.getByText('Nothing indexed yet.')).toBeVisible();

  // The picker opens for the connection the person holds, and Cancel closes it.
  await hydrated(page);
  await main.getByRole('button', { name: 'Jira project' }).click();
  await expect(main.getByText('Index a Jira project')).toBeVisible();
  await main.getByRole('button', { name: 'Cancel' }).click();

  // A project chosen in it is indexed from now on.
  await main.getByRole('button', { name: 'Jira project' }).click();
  await main.getByRole('combobox', { name: 'Jira project' }).selectOption('OPS');
  await main.getByRole('button', { name: 'Start indexing' }).click();
  await expect(main.getByText(/Indexing started/)).toBeVisible();
  const rows = main.getByTestId('source-row');
  await expect(rows).toHaveCount(1);

  // It arrives with the page from then on: there before the list route is asked.
  let reads = 0;
  page.on('request', (request) => {
    if (request.method() === 'GET' && new URL(request.url()).pathname === '/api/watches') {
      reads += 1;
    }
  });
  await page.goto('/knowledge/sources');
  await expect(page).toHaveURL(/\/library\?sources=open$/);
  await expect(rows).toHaveCount(1);
  await expect(rows).toContainText('Operations');
  await expect(rows).toContainText('Jira project OPS');
  await expect(rows).toContainText('Indexing');
  await expect(main.getByText('Nothing indexed yet.')).toHaveCount(0);
  expect(reads).toBe(0);

  await page.goto('/preferences/connectors');
  const jira = page.locator('[data-coach="card-jira"]').filter({ visible: true });
  await showDetails(page, jira);
  await expect(jira.getByText('Connected', { exact: true })).toBeVisible();
  await expect(
    page.getByRole('main').getByRole('button', { name: /Jira project|Add project/ })
  ).toHaveCount(0);

  // A phone keeps the sheet, the figures and the picker's button on the page.
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/library?sources=open');
  await expect(main.getByRole('button', { name: 'Jira project' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('the sources are one list under their figures, and a press reaches its route', async ({
  page,
  person: _person,
}, testInfo) => {
  let stopped: string | null = null;
  let removed: string | null = null;
  await page.route('**/api/watches**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.pathname !== '/api/watches') return route.fallback();
    if (request.method() === 'DELETE') {
      if (url.searchParams.has('remove')) removed = url.search;
      else stopped = url.search;
      return route.fulfill({ json: { found: true } });
    }
    return request.method() === 'GET'
      ? route.fulfill({
          json: {
            watches: WATCHES.filter((watch) => !(removed && watch.scopeKey === 'OPS')).map(
              (watch) =>
                stopped && watch.scopeKey === 'ENG' ? { ...watch, enabled: false } : watch
            ),
          },
        })
      : route.fallback();
  });

  await page.goto('/library?sources=open');
  await hydrated(page);
  const main = page.getByRole('dialog', { name: 'Sources' });
  const rows = main.getByTestId('source-row');
  // This person has no sources on the server; the list is read again when
  // they come back to the page.
  await expect(main.getByText('Nothing indexed yet.')).toBeVisible();
  await page.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await expect(rows).toHaveCount(3);
  await expect(rows.nth(0)).toContainText('Engineering');
  await expect(rows.nth(0)).toContainText('Jira project ENG');
  await expect(rows.nth(0)).toContainText('Up to date');
  await expect(rows.nth(0)).toContainText('1,342 issues');
  await expect(rows.nth(1)).toContainText('310 of 5,800 issues');
  await expect(rows.nth(2)).toContainText('Confluence space');
  await reviewShot(page, {
    path: `test-results/screens/${testInfo.project.name}/library-sources-01-list.png`,
    fullPage: true,
  });

  // The filter narrows the list to a kind.
  await main.getByRole('button', { name: /^Confluence/ }).click();
  await expect(rows).toHaveCount(1);
  await main.getByRole('button', { name: /^Confluence/ }).click();
  await expect(rows).toHaveCount(3);

  // The one press through: Stop updates names the source to the route, and the row says so.
  await main.getByRole('button', { name: 'Stop updates of Engineering', exact: true }).click();
  await expect(main.getByText(/What was already indexed stays searchable/)).toBeVisible();
  expect(stopped).toBe('?provider=jira&scopeKey=ENG');
  await expect(rows.nth(0)).toContainText('Stopped');
  await expect(
    main.getByRole('button', { name: 'Resume updates of Engineering', exact: true })
  ).toBeVisible();

  // Remove asks first, saying what goes and what does not, then names the source to the route.
  await main.getByRole('button', { name: 'Remove Operations', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Remove Operations from Knowledge?' });
  await expect(dialog.getByText('Nothing in Jira changes.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toHaveCount(0);
  expect(removed).toBeNull();
  await main.getByRole('button', { name: 'Remove Operations', exact: true }).click();
  await reviewShot(page, {
    path: `test-results/screens/${testInfo.project.name}/library-sources-03-remove.png`,
  });
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(
    main.getByText('Removed from your knowledge. Nothing changed in Jira.')
  ).toBeVisible();
  expect(removed).toBe('?provider=jira&scopeKey=OPS&remove=1');
  await expect(rows).toHaveCount(2);

  // A phone stacks each row; nothing scrolls sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(rows.nth(0)).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
  await reviewShot(page, {
    path: `test-results/screens/${testInfo.project.name}/library-sources-02-phone.png`,
    fullPage: true,
  });
});
