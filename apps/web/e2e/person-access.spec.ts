/**
 * What a person may do is theirs, in a browser: an administrator keeps
 * someone to Projects on Organization › Access, and that person's menu,
 * pages and requests are then Projects and their own account; and whoever
 * holds the deployment's super admin secret gets into Access with it.
 *
 * Where the rules went:
 *   - the dialog (what its switches do, when Save may be pressed, what it
 *     sends) is app/(app)/admin/access/person-access.model.test.ts;
 *   - which address is part of which area, and where someone turned away
 *     is sent, is lib/areas.test.ts; that every page and route is placed
 *     is lib/route-auth-coverage.test.ts;
 *   - that a session is refused outside its areas is
 *     lib/session-areas.db.test.ts, and the menu is nav.model.test.ts;
 *   - what the server accepts and stores is
 *     app/api/admin/access/[subject]/route.db.test.ts and
 *     lib/person-access.db.test.ts; the super admin's secret is
 *     app/api/auth/super-admin/route.db.test.ts.
 */

import { test, expect } from './fixtures';
import { E2E_SUPER_ADMIN_SECRET } from './constants';
import { createPerson, signIn } from './support/person';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('an administrator keeps a person to Projects, and the app is then Projects for them', async ({
  page,
  browser,
  baseURL,
  request,
  person: _person,
}, testInfo) => {
  const name = `Guest ${testInfo.project.name}-${Date.now().toString(36)}`;
  const guest = await createPerson(request, { displayName: name });

  // ── The administrator gives them Projects and nothing else ──
  await page.goto('/admin/access');
  await hydrated(page);
  await page.getByTestId(`person-access-${guest.subject}`).click();
  const dialog = page.getByRole('dialog', { name: 'Roles' });
  await expect(dialog.getByText(name)).toBeVisible();
  const save = dialog.getByRole('button', { name: 'Save' });
  await expect(save).toBeDisabled();
  await dialog.getByRole('switch', { name: 'Everything' }).click();
  await dialog.getByRole('switch', { name: 'Projects' }).click();
  const saved = page.waitForResponse(
    (response) =>
      response.url().includes('/api/admin/access/') && response.request().method() === 'PUT'
  );
  await save.click();
  const answer = await saved;
  expect(answer.status()).toBe(200);
  expect(answer.request().postDataJSON()).toEqual({ roles: [], areas: ['projects'] });
  await expect(dialog).toBeHidden();
  const row = page.getByRole('row').filter({ hasText: name });
  await expect(row.getByText('Projects', { exact: true })).toBeVisible();

  // ── The session they already hold is Projects now, at phone width ──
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
});

test('the super admin secret signs in to Access, and nothing else does', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ baseURL, reducedMotion: 'reduce' });
  try {
    const page = await context.newPage();
    await page.goto('/sign-in/super-admin');
    await page.getByLabel('Secret').fill('not-the-secret-not-the-secret-at-all');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('main').getByRole('alert')).toHaveText('That is not the secret.');

    await page.getByLabel('Secret').fill(E2E_SUPER_ADMIN_SECRET);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/admin\/access$/);
    await expect(page.getByRole('heading', { name: 'Access', level: 1 })).toBeVisible();

    // An administrator of the organization, and of nothing else.
    expect((await page.request.get('/api/chat/chats')).status()).toBe(401);
  } finally {
    await context.close();
  }
});
