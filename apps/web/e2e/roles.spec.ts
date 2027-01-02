/**
 * Roles and permissions, in a browser: an administrator makes a role on
 * Organization › Roles by ticking what it may do, gives it to a person on
 * Access in place of the one they had, and the app is then that role's
 * for them.
 *
 * Where the rules went:
 *   - the two dialogs (what a tick does, when Save may be pressed, what
 *     it sends) are app/(app)/admin/roles/roles.model.test.ts and
 *     app/(app)/admin/access/person-roles.model.test.ts;
 *   - which permission an address asks for, and where someone turned
 *     away is sent, is lib/permissions.test.ts; that every page and route
 *     asks for one is lib/route-auth-coverage.test.ts;
 *   - that a session is refused without the permission is
 *     lib/session-permissions.db.test.ts, and the menu is
 *     nav.model.test.ts;
 *   - what a role may be, what the server accepts, and what a change does
 *     to open sessions is lib/roles.db.test.ts and
 *     app/api/admin/roles/route.db.test.ts.
 *
 * Roles are organization-wide: the test makes one under a name of its
 * own and removes it through the page's own button. Its person is one
 * who holds no role, so what they may do is what Access gives them.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { createPerson, signIn } from './support/person';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('an administrator makes a role, gives it to a person, and the app is then that role’s for them', async ({
  page,
  browser,
  baseURL,
  request,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const roleName = `Project guest ${tag}`;
  // Someone who holds no role: what they may do is what Access gives.
  const guest = await createPerson(request, { displayName: `Guest ${tag}`, roles: [] });

  // A built app can hold a hidden copy of a page's pieces: look at the one shown.
  const main = page.getByRole('main');

  // ── The role: its name, and a tick for what it may do ──
  await page.goto('/admin/roles');
  await hydrated(page);
  await expect(main.getByTestId('role-Administrator').getByText('Everything')).toBeVisible();
  await main.getByRole('button', { name: 'New role' }).click();
  const editor = page.getByRole('dialog', { name: 'New role' });
  const saveRole = editor.getByRole('button', { name: 'Save' });
  await expect(saveRole).toBeDisabled();
  await editor.getByLabel('Name').fill(roleName);
  // One tick for the whole group.
  await editor.getByRole('checkbox', { name: 'All of Projects' }).check();
  await expect(editor.getByRole('checkbox', { name: 'Start projects' })).toBeChecked();
  const made = page.waitForResponse(
    (response) =>
      response.url().endsWith('/api/admin/roles') && response.request().method() === 'POST'
  );
  await saveRole.click();
  const answer = await made;
  expect(answer.request().postDataJSON()).toEqual({
    name: roleName,
    permissions: ['projects.use', 'projects.start', 'projects.public'],
  });
  const roleId: string = (await answer.json()).role.id;
  // A new role opens on its own page, at its id.
  await expect(page).toHaveURL(new RegExp(`/admin/roles/${roleId}$`));
  await expect(main.getByRole('heading', { name: roleName })).toBeVisible();
  await expect(main.getByRole('region', { name: 'Permissions' })).toContainText('Start projects');

  try {
    // ── The person: the role ticked on Access, and marked external ──
    // Access lists them with no role; their name opens their own page.
    await page.goto('/admin/access');
    await hydrated(page);
    await main.getByRole('searchbox', { name: 'Search people' }).fill(`Guest ${tag}`);
    const listed = main
      .getByRole('row')
      .filter({ has: page.getByRole('link', { name: `Guest ${tag}`, exact: true }) });
    await expect(listed).toContainText('None');
    await listed.getByRole('link', { name: `Guest ${tag}`, exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/admin/access/${encodeURIComponent(guest.subject)}$`));
    await hydrated(page);
    // Their page says what they have used against their limits.
    await expect(main.getByRole('region', { name: 'Token limits' })).toContainText('This week');
    await main.getByTestId(`person-roles-${guest.subject}`).click();
    const dialog = page.getByRole('dialog', { name: 'Access' });
    await dialog.getByRole('checkbox', { name: roleName }).check();
    // What the role gives is ticked and held; one more is theirs alone.
    await expect(dialog.getByRole('checkbox', { name: 'Start projects' })).toBeDisabled();
    await dialog.getByRole('checkbox', { name: 'Make teams' }).check();
    await dialog.getByRole('checkbox', { name: 'External' }).check();
    const given = page.waitForResponse(
      (response) =>
        response.url().includes('/api/admin/access/') && response.request().method() === 'PUT'
    );
    await dialog.getByRole('button', { name: 'Save' }).click();
    const gave = await given;
    expect(gave.status()).toBe(200);
    expect(gave.request().postDataJSON()).toEqual({
      roleIds: [roleId],
      permissions: ['directory.teams'],
      external: true,
    });
    await expect(dialog).toBeHidden();
    const theirRoles = main.getByRole('region', { name: 'Roles' });
    await expect(theirRoles.getByText(roleName)).toBeVisible();
    await expect(theirRoles.getByText('External', { exact: true })).toBeVisible();
    // And Access now shows the role beside them, and the filter by that role keeps them.
    await page.goto('/admin/access');
    await hydrated(page);
    await main.getByRole('combobox', { name: 'Roles' }).fill(roleName);
    await main.getByRole('checkbox', { name: roleName }).click();
    await main.getByRole('combobox', { name: 'Roles' }).press('Escape');
    await expect(main.getByRole('row').filter({ hasText: `Guest ${tag}` })).toContainText(roleName);

    // ── The session they already hold is the role's now, at phone width ──
    const theirs = await browser.newContext({
      baseURL,
      reducedMotion: 'reduce',
      viewport: { width: 390, height: 844 },
    });
    try {
      await signIn(theirs, guest);
      const guestPage = await theirs.newPage();
      await guestPage.goto('/');
      await expect(guestPage).toHaveURL(/\/projects$/);
      await guestPage.goto('/library');
      await expect(guestPage).toHaveURL(/\/projects$/);
      await guestPage.goto('/preferences');
      await expect(guestPage).toHaveURL(/\/preferences/);
      expect((await guestPage.request.get('/api/chat/chats')).status()).toBe(401);
      expect((await guestPage.request.get('/api/projects')).status()).toBe(200);
    } finally {
      await theirs.close();
    }
  } finally {
    // ── The role goes, through its own page's button ──
    await page.goto(`/admin/roles/${roleId}`);
    await hydrated(page);
    await main.getByRole('button', { name: 'Edit' }).click();
    await page
      .getByRole('dialog', { name: 'Edit role' })
      .getByRole('button', { name: 'Remove' })
      .click();
    await expect(page).toHaveURL(/\/admin\/roles$/);
    await expect(main.getByTestId(`role-${roleName}`)).toHaveCount(0);
  }
});
