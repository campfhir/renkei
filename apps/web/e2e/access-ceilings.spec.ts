/**
 * The organization's ceiling inside a project, in a browser: a project
 * manager adding someone whose permissions stop short of the role sees
 * the role marked and asks an administrator instead; the administrator
 * allows it on Organization › Requests; the role can then be given; and
 * the person, once deactivated on Access, stays on the project marked
 * inactive.
 *
 * Where the rules went:
 *   - which roles are locked, when Save asks instead, and what it sends
 *     is app/(app)/projects/_components/project-screen.model.test.ts;
 *   - what each project role needs is lib/projects/ceiling.test.ts, and
 *     what the server refuses and clamps is lib/ceilings.db.test.ts;
 *   - asking and the three answers are lib/access-requests.db.test.ts
 *     and app/(app)/admin/requests/requests.model.test.ts;
 *   - deactivating (who may, what it takes away, sign-in refused) is
 *     lib/roles.db.test.ts and the identities store's scenarios.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { choosePerson } from './support/people';
import { createPerson } from './support/person';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('a role beyond someone’s permissions is asked for, allowed, given, and survives their deactivation as inactive', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const name = `Priya ${tag}`;
  const projectName = `Ceiling ${tag}`;
  // Someone who may take part in projects, and inside one only read and ask.
  const partner = await createPerson(request, { displayName: name, roles: [] });
  const narrowed = await page.request.put(
    `/api/admin/access/${encodeURIComponent(partner.subject)}`,
    {
      data: {
        roleIds: [],
        permissions: ['projects.use', 'project.read', 'project.ask'],
        external: false,
      },
    }
  );
  expect(narrowed.status(), await narrowed.text()).toBe(200);
  const created = await page.request.post('/api/projects', {
    data: { name: projectName, members: [], milestones: [] },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { projectId } = await created.json();
  const main = page.getByRole('main');

  /** Open Add a person on the People tab with the partner chosen. */
  async function addingThem() {
    await page.goto(`/projects/${projectId}?tab=people`);
    await hydrated(page);
    await main.getByRole('button', { name: 'Add a person' }).click();
    const dialog = page.getByRole('dialog', { name: 'Add a person' });
    await choosePerson(dialog.getByRole('combobox', { name: 'Who' }), name);
    return dialog;
  }

  // ── The manager sees the limit, and asks ──
  const asking = await addingThem();
  const role = asking.getByLabel('Role');
  await expect(role.getByRole('option', { name: 'Contributor (not allowed)' })).toBeAttached();
  await expect(role.getByRole('option', { name: 'Follower', exact: true })).toBeAttached();
  await role.selectOption({ label: 'Contributor (not allowed)' });
  const asked = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/projects/${projectId}/access-requests`) &&
      response.request().method() === 'POST'
  );
  await asking.getByRole('button', { name: 'Ask an admin' }).click();
  const ask = await asked;
  expect(ask.status()).toBe(201);
  expect(ask.request().postDataJSON()).toEqual({ subject: partner.subject, role: 'contributor' });
  await expect(asking).toBeHidden();
  await expect(main.getByText('An administrator has been asked.')).toBeVisible();

  // ── The administrator allows it ──
  await page.goto('/admin/requests');
  await hydrated(page);
  const row = main.getByTestId(`access-request-${name}`);
  await expect(row).toContainText(projectName);
  const answered = page.waitForResponse(
    (response) =>
      response.url().includes('/api/admin/requests/') && response.request().method() === 'POST'
  );
  await row.getByRole('button', { name: `Allow for ${name}` }).click();
  const answer = await answered;
  expect(answer.status(), await answer.text()).toBe(200);
  expect(answer.request().postDataJSON()).toEqual({ how: 'permissions' });
  await expect(row).toHaveCount(0);

  // ── The role is theirs to be given now ──
  const giving = await addingThem();
  await expect(
    giving.getByLabel('Role').getByRole('option', { name: 'Contributor', exact: true })
  ).toBeAttached();
  await giving.getByLabel('Role').selectOption({ label: 'Contributor' });
  const given = page.waitForResponse(
    (response) =>
      response.url().endsWith(`/api/projects/${projectId}/members`) &&
      response.request().method() === 'PUT'
  );
  await giving.getByRole('button', { name: 'Add to project' }).click();
  expect((await given).status()).toBe(200);
  // The list is drawn twice, as cards for a phone and as a table: the one shown.
  const people = main.getByRole('region', { name: 'People' });
  await expect(people.getByText(name).filter({ visible: true })).toBeVisible();

  // ── Deactivated on Access, they stay on the project, marked ──
  await page.goto(`/admin/access/${encodeURIComponent(partner.subject)}`);
  await hydrated(page);
  page.once('dialog', (dialog) => void dialog.accept());
  const stood = page.waitForResponse(
    (response) => response.url().includes('/deactivate') && response.request().method() === 'POST'
  );
  await main.getByTestId(`standing-${partner.subject}`).click();
  expect((await stood).status()).toBe(200);
  await expect(main.getByText('Deactivated', { exact: true }).first()).toBeVisible();
  expect((await request.get('/api/projects', { headers: partner.headers })).status()).toBe(401);

  await page.goto(`/projects/${projectId}?tab=people`);
  await expect(people.getByText('Inactive').filter({ visible: true }).first()).toBeVisible();
});
