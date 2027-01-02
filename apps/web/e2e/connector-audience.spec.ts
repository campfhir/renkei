/**
 * Who a connector is for, by role, in a browser: an administrator names a
 * role on the connector's page (admin → Connectors → <connector>, "Who …
 * is for"), and on the role's own page (Organization › Roles › the role)
 * ticks a connector, gives the role to a person, and finds them with the
 * search, on a wide screen and a phone.
 *
 * Which connectors a person is offered is organization-wide and every
 * other spec reads it, so the two saves are answered at the browser's
 * edge: what they send is asserted, and nothing is stored. The role is
 * the test's own, made and removed through the routes the pages call.
 *
 * Where the rules went: what each choice saves and says is
 * app/(app)/admin/connectors/[configKey]/audience-control.model.test.ts;
 * what a tick on a role's page does is
 * app/(app)/admin/roles/[roleId]/role-connectors.model.test.ts; what the
 * search keeps and how the list pages is
 * lib/record-list.model.test.ts; what the routes store and refuse
 * is app/api/admin/connector-audience/[capabilityKey]/route.test.ts and
 * app/api/admin/roles/route.db.test.ts; who is then offered the
 * connector is lib/connectors/audience.test.ts.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { createPerson } from './support/person';
import { reviewShot } from './support/screens';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('an administrator restricts a connector to a role, from the connector and from the role', async ({
  page,
  request,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const roleName = `Code readers ${tag}`;
  const made = await page.request.post('/api/admin/roles', {
    data: { name: roleName, permissions: ['connectors.use'] },
  });
  expect(made.status(), await made.text()).toBe(200);
  const roleId: string = (await made.json()).role.id;
  const holder = await createPerson(request, { displayName: `Holder ${tag}`, roles: [] });
  // Someone for the picker to offer in the skipped step.
  await createPerson(request, { displayName: `Late ${tag}`, roles: [] });
  const main = page.getByRole('main');

  try {
    // ── The connector's page: only this role ──
    let sent: unknown = null;
    await page.route('**/api/admin/connector-audience/atlassian-bitbucket', async (route) => {
      if (route.request().method() !== 'PUT') return route.fallback();
      sent = route.request().postDataJSON();
      await route.fulfill({ json: sent });
    });
    await page.goto('/admin/connectors/atlassian-bitbucket');
    await hydrated(page);
    const control = main.getByRole('region', { name: /^Who .* is for$/ }).first();
    await expect(control.getByRole('radio', { name: 'Everyone' })).toBeChecked();
    // Open to everyone, the roles with access are all that may use connectors: this one too.
    const withAccess = control.getByRole('list', { name: /^Roles with access/ });
    await expect(withAccess.getByRole('link', { name: roleName })).toBeVisible();
    await expect(withAccess.getByRole('link', { name: 'Administrator' })).toBeVisible();
    await control.getByRole('radio', { name: 'Only these roles' }).check();
    await control.getByRole('combobox', { name: 'Roles' }).fill(roleName);
    // A press, not check(): the tick is drawn once the page has taken the choice.
    await control.getByRole('checkbox', { name: roleName }).click();
    await expect(control).toContainText('Only people with 1 role are offered');
    expect(sent).toEqual({ roleIds: [roleId] });
    // Restricted, it is the roles named and no other.
    await expect(withAccess.getByRole('link')).toHaveText([roleName]);

    // ── The role's page: its connectors, and who holds it ──
    let ticked: unknown = null;
    await page.route(`**/api/admin/roles/${roleId}/connectors`, async (route) => {
      ticked = route.request().postDataJSON();
      await route.fulfill({ json: { capabilityKey: 'atlassian-bitbucket', roleIds: [roleId] } });
    });
    await page.goto('/admin/roles');
    await hydrated(page);
    await main.getByTestId(`role-${roleName}`).getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`/admin/roles/${roleId}$`));
    await expect(main.getByRole('heading', { name: roleName })).toBeVisible();
    await hydrated(page);
    const connectors = main.getByRole('region', { name: 'Connectors' });
    const bitbucket = connectors.getByRole('listitem').filter({ hasText: 'Bitbucket' }).first();
    await expect(bitbucket).toContainText('Everyone');
    // The box is ticked when the save answers, so press and then look.
    await bitbucket.getByRole('checkbox').click();
    await expect(bitbucket).toContainText('Only this role');
    await expect(bitbucket.getByRole('checkbox')).toBeChecked();
    expect(ticked).toEqual({ capabilityKey: 'atlassian-bitbucket', offered: true });

    // ── Nobody holds it yet: a person is added from the role's own page ──
    const people = main.getByRole('region', { name: 'People' });
    await expect(people).toContainText('Nobody holds this role.');
    const added = page.waitForResponse(
      (response) =>
        response.url().endsWith(`/api/admin/roles/${roleId}/people`) &&
        response.request().method() === 'PUT'
    );
    await people.getByRole('button', { name: 'Add people' }).click();
    const adding = page.getByRole('dialog', { name: 'Add people' });
    await adding.getByRole('combobox', { name: 'People' }).fill(`Holder ${tag}`);
    await adding.getByRole('option', { name: new RegExp(`Holder ${tag}`) }).click();
    await adding.getByRole('button', { name: 'Add 1 person' }).click();
    const add = await added;
    expect(add.request().postDataJSON()).toEqual({ subjects: [holder.subject], held: true });
    expect(add.status()).toBe(200);
    const listed = people.getByText(`Holder ${tag}`).filter({ visible: true });
    await expect(listed).toBeVisible();
    await people.getByRole('searchbox', { name: 'Search people' }).fill('nobody of that name');
    await expect(people).toContainText('Nothing matches.');
    await people.getByRole('searchbox', { name: 'Search people' }).fill(`holder ${tag}`);
    await expect(listed).toBeVisible();
    await expect(people).toContainText('1–1 of 1');

    // ── Someone gone since the page was drawn is skipped, and a notification says so ──
    // Nobody can be removed from here, so the request is sent on naming a stranger.
    await page.route(`**/api/admin/roles/${roleId}/people`, (route) =>
      route.continue({ postData: JSON.stringify({ subjects: [`gone-${tag}`], held: true }) })
    );
    await people.getByRole('button', { name: 'Add people' }).click();
    await adding.getByRole('combobox', { name: 'People' }).fill(`Late ${tag}`);
    await adding.getByRole('option', { name: new RegExp(`Late ${tag}`) }).click();
    await adding.getByRole('button', { name: 'Add 1 person' }).click();
    await expect(
      page.getByText(`1 person is no longer here and was not given the role "${roleName}"`)
    ).toBeVisible();
    await reviewShot(page, { path: testInfo.outputPath('skipped-toast.png') });
    await page.unroute(`**/api/admin/roles/${roleId}/people`);

    await reviewShot(page, { path: testInfo.outputPath('role-page.png'), fullPage: true });

    // ── The role's own token limit, saved from its page ──
    const limits = main.getByRole('region', { name: 'Token limits' });
    await limits.getByLabel('Weekly').fill('2M');
    const limited = page.waitForResponse((response) =>
      response.url().endsWith(`/api/admin/roles/${roleId}/token-limits`)
    );
    await limits.getByRole('button', { name: 'Save' }).click();
    const limit = await limited;
    expect(limit.request().postDataJSON()).toEqual({ weekly: 2_000_000, monthly: null });
    expect(limit.status()).toBe(200);
    await expect(limits.getByRole('button', { name: 'Save' })).toBeDisabled();

    // ── A phone: the people are cards, and nothing runs off the side ──
    await page.setViewportSize({ width: 390, height: 844 });
    await expect(people.getByRole('table')).toBeHidden();
    await expect(people.getByRole('listitem').filter({ hasText: `Holder ${tag}` })).toBeVisible();
    await reviewShot(page, { path: testInfo.outputPath('role-page-phone.png'), fullPage: true });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  } finally {
    await page.request.delete(`/api/admin/roles/${roleId}`);
  }
});
