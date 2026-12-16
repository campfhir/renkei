/**
 * why: captured on a regular page so the frame is judged without the
 * chat's own chrome in the way.
 */

import path from 'node:path';
import { test, expect } from './fixtures';
import { reviewShot } from './support/screens';

// why: the account menu's Organization door, and the Organization page, are
// an operator's.
test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('app menu column: open by default, toggles and is remembered', async ({
  page,
  person: _person,
}, testInfo) => {
  await page.goto(`/agents`);
  const column = page.getByRole('navigation', { name: 'Application' });
  const mobile = testInfo.project.name === 'mobile';
  const shot = (name: string) =>
    reviewShot(page, {
      path: path.join(
        import.meta.dirname,
        '..',
        'test-results',
        'screens',
        testInfo.project.name,
        name
      ),
      fullPage: false,
    });

  if (mobile) {
    // why: the drawer is parked off-screen by a transform, so it is "visible"
    // in the DOM sense; where it sits is the test.
    const library = column.getByRole('link', { name: 'Library', exact: true });
    await expect(library).not.toBeInViewport();
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(library).toBeInViewport();
    // why: the slide-in has to finish before the picture.
    await expect.poll(async () => (await column.boundingBox())?.x).toBe(0);
    await shot('nav-drawer.png');
    return;
  }

  await expect(column).toBeVisible();
  await expect(column.getByRole('link', { name: 'Spaces' })).toBeVisible();
  // why: which doors, and which one a page lights, is nav.model.test.ts's;
  // only the glyphs are looked at here.
  for (const name of ['Home', 'New chat', 'Bots', 'Library', 'Spaces']) {
    await expect(column.getByRole('link', { name, exact: true }).locator('svg')).toHaveCount(1);
  }
  // why: Code waits on a code host, and this person has neither Bitbucket nor
  // GitHub connected (cli.spec.ts connects one and sees it come).
  await expect(column.getByRole('link', { name: 'Code', exact: true })).toHaveCount(0);

  const library = column.getByRole('link', { name: 'Library', exact: true });
  await library.click();
  await expect(page).toHaveURL(/\/knowledge$/);
  await expect(library).toHaveAttribute('aria-current', 'page');
  const strip = page.getByRole('main').getByRole('navigation', { name: 'Library' });
  await strip.getByRole('link', { name: 'Files' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Files' })).toBeVisible();
  await expect(library).toHaveAttribute('aria-current', 'page');
  await strip.getByRole('link', { name: 'Artifacts' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Artifacts' })).toBeVisible();
  await expect(library).toHaveAttribute('aria-current', 'page');

  await expect(page.getByRole('searchbox', { name: 'Search Renkei' })).toBeVisible();
  await expect(column.getByRole('link', { name: 'Connectors' })).toHaveCount(0);
  await expect(column.getByRole('link', { name: 'New chat' })).toBeVisible();
  await shot('nav-column.png');

  await page.getByRole('button', { name: 'Account menu' }).click();
  const menu = page.getByRole('menu');
  await expect(menu.getByRole('menuitem', { name: 'Connectors' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'My usage' })).toBeVisible();

  await expect(menu.getByRole('menuitem', { name: 'Prompt libraries' })).toBeVisible();
  await expect(menu.getByRole('menuitem', { name: 'Memory' })).toBeVisible();

  for (const name of ['Notifications', 'Preferences', 'Connectors', 'Organization', 'Sign out']) {
    await expect(menu.getByRole('menuitem', { name }).locator('svg')).toHaveCount(1);
  }
  await shot('account-menu.png');
  await menu.getByRole('menuitem', { name: 'Organization' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Organization' })).toBeVisible();

  const areas = page.getByRole('navigation', { name: 'Organization areas' });
  await expect(areas.getByRole('link', { name: 'Bot oversight' })).toBeVisible();
  await shot('organization.png');

  await areas.getByRole('link', { name: 'Storage' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Storage' })).toBeVisible();
  await page.getByLabel('Storage account').fill('devstoreaccount1');
  await page.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByText('Enter the account key to test.')).toBeVisible();
  await shot('storage.png');

  await page.getByRole('button', { name: 'Hide menu' }).click();
  await expect(column).toBeHidden();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Open menu' })).toBeVisible();
  await expect(column).toBeHidden();
  await shot('nav-hidden.png');

  await page.getByRole('button', { name: 'Open menu' }).click();
  await expect(column).toBeVisible();
});
