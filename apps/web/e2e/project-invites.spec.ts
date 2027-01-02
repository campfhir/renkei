/**
 * Inviting someone from outside onto a project, in a browser: a project
 * manager who may invite makes an invite on People, with the role the
 * newcomer gets in the organization, and gets its link; whoever opens the
 * link sees what they are asked onto, joins with one press as the person
 * they are signed in as, and is on the project; an administrator ends an
 * open invite on Organization › Invites, and its link then says only that
 * it is no longer good.
 *
 * Where the rules went:
 *   - the Invited card (when Invite may be pressed, what it sends, what a
 *     made, renewed, ended or refused invite leaves on screen) is
 *     app/(app)/projects/_components/invites-panel.model.test.ts;
 *   - who may invite and whom, what a link does once, its seven days, a
 *     new link, who may end one, what delivers it, and who an account
 *     arriving through one becomes is lib/invites/invites.db.test.ts;
 *   - a sign-in through Microsoft, Google or GitHub taking an invite up
 *     (an account nobody has becoming a person) is
 *     app/api/auth/sign-in/[provider]/callback/route.db.test.ts: only a
 *     provider's own server answers that round trip.
 *
 * The guest is someone with no role at all, as an account new to Renkei
 * is: what they may do afterwards is what the invite's role gave them.
 * That role is the organization's, so the test makes one under a name
 * of its own and removes it afterwards.
 */

import { randomUUID } from 'node:crypto';
import { test, expect } from './fixtures';
import { mailThroughStub } from './support/mail';
import { createPerson, signIn } from './support/person';
import { hydrated } from './support/settle';

test.use({ roles: ['renkei-user', 'renkei-operator'] });

test('a manager invites someone by link, they join with one press, and an administrator ends another invite', async ({
  page,
  browser,
  baseURL,
  request,
  person: _person,
}, testInfo) => {
  const tag = `${testInfo.project.name}-${randomUUID().slice(0, 6)}`;
  const projectName = `Relaunch ${tag}`;
  // An invite is mailed, so the dialog says it was sent.
  await mailThroughStub(page.request);
  const guest = await createPerson(request, { displayName: `Priya ${tag}`, roles: [] });
  const created = await page.request.post('/api/projects', {
    data: { name: projectName, members: [], milestones: [] },
  });
  expect(created.status(), await created.text()).toBe(201);
  const { projectId } = await created.json();
  // What a partner may do: take part in projects, as far as a stakeholder goes.
  const roleName = `Partner ${tag}`;
  const role = await page.request.post('/api/admin/roles', {
    data: {
      name: roleName,
      permissions: ['projects.use', 'project.read', 'project.ask', 'project.vote'],
    },
  });
  expect(role.status(), await role.text()).toBe(201);
  const roleId: string = (await role.json()).role.id;
  try {
    await walk();
  } finally {
    await page.request.delete(`/api/admin/roles/${roleId}`);
  }

  async function walk(): Promise<void> {
    // ── The manager makes an invite and gets its link ──
    await page.goto(`/projects/${projectId}?tab=people`);
    await hydrated(page);
    const invited = page.getByRole('main').getByRole('region', { name: 'Invited' });
    await expect(invited.getByText('Nobody is invited.')).toBeVisible();

    /** Invite an address as a role through the dialog; answers the link shown. */
    async function invite(email: string, role: string): Promise<string> {
      await invited.getByRole('button', { name: 'Invite', exact: true }).click();
      const dialog = page.getByRole('dialog', { name: 'Invite', exact: true });
      const send = dialog.getByRole('button', { name: 'Invite', exact: true });
      await expect(send).toBeDisabled();
      await dialog.getByLabel('Email').fill(email);
      await dialog.getByLabel('On the project').selectOption({ label: role });
      await dialog.getByRole('combobox', { name: 'Roles' }).fill(roleName);
      await dialog.getByRole('checkbox', { name: roleName }).click();
      await dialog.getByRole('combobox', { name: 'Roles' }).press('Escape');
      const made = page.waitForResponse(
        (response) =>
          response.url().endsWith(`/api/projects/${projectId}/invites`) &&
          response.request().method() === 'POST'
      );
      await send.click();
      const answer = await made;
      expect(answer.status()).toBe(201);
      expect(answer.request().postDataJSON()).toEqual({
        email,
        role: role.toLowerCase(),
        roleIds: [roleId],
      });
      const shown = page.getByRole('dialog', { name: 'Invite sent' });
      const link = await shown.getByLabel('Invite link').inputValue();
      expect(link).toBe((await answer.json()).link);
      await shown.getByRole('button', { name: 'Done' }).click();
      return new URL(link).pathname;
    }

    const first = await invite(`priya-${tag}@partner.test`, 'Stakeholder');
    await expect(invited.getByText(`priya-${tag}@partner.test`)).toBeVisible();
    const second = await invite(`sam-${tag}@agency.test`, 'Follower');

    // ── Signed out, on a phone: the link says what it is for, and offers a way in ──
    const visitor = await browser.newContext({
      baseURL,
      reducedMotion: 'reduce',
      viewport: { width: 390, height: 844 },
    });
    try {
      const signedOut = await visitor.newPage();
      await signedOut.goto(first);
      await expect(signedOut.getByRole('heading', { name: projectName })).toBeVisible();
      await expect(signedOut.getByText('Stakeholder', { exact: true })).toBeVisible();
      await expect(signedOut.getByRole('link', { name: 'Your organization' })).toHaveAttribute(
        'href',
        new RegExp(`redirect=${encodeURIComponent(first)}`)
      );
      await expect(signedOut.getByRole('button', { name: 'Join' })).toHaveCount(0);

      // ── Signed in: one press, and they are on the project ──
      await signIn(visitor, guest);
      await signedOut.goto(first);
      await expect(signedOut.getByTestId('invite-account')).toContainText(`Priya ${tag}`);
      await signedOut.getByRole('button', { name: 'Join' }).click();
      await expect(signedOut).toHaveURL(new RegExp(`/projects/${projectId}$`));
      await expect(signedOut.getByRole('heading', { name: projectName }).first()).toBeVisible();
      // What the invite's role gave: Projects, and nothing else.
      expect((await signedOut.request.get('/api/chat/chats')).status()).toBe(401);
      // So nothing of chat, bots or connectors is offered to them: no Chat tab
      // on the project, no such section in Preferences, no such tutorial.
      const theirs = signedOut.getByRole('main');
      await expect(theirs.getByRole('link', { name: 'Plan', exact: true }).first()).toBeVisible();
      await expect(theirs.getByRole('link', { name: 'Chat', exact: true })).toHaveCount(0);
      await signedOut.goto('/preferences');
      await expect(theirs.getByRole('link', { name: /Security/ }).first()).toBeVisible();
      await expect(theirs.getByRole('link', { name: /Connectors/ })).toHaveCount(0);
      await expect(theirs.getByRole('link', { name: /Bots/ })).toHaveCount(0);
      await signedOut.goto('/preferences/connectors');
      await expect(signedOut).toHaveURL(/\/projects$/);
      await signedOut.goto('/tutorials');
      await expect(theirs.getByRole('list', { name: 'Workspace tours' })).toBeVisible();
      await expect(theirs.getByRole('list', { name: 'Connectors tours' })).toHaveCount(0);
      await expect(theirs.getByRole('list', { name: 'Chat tours' })).toHaveCount(0);
      await expect(theirs.getByRole('list', { name: 'Organization tours' })).toHaveCount(0);

      // The link worked once.
      await signedOut.goto(first);
      await expect(signedOut.getByText('This invite is no longer valid')).toBeVisible();
    } finally {
      await visitor.close();
    }

    // ── The manager sees them on the project, and the invite gone ──
    await page.reload();
    await hydrated(page);
    await expect(invited.getByText(`priya-${tag}@partner.test`)).toHaveCount(0);
    // The list is drawn twice, as cards for a phone and as a table: look at the one shown.
    await expect(
      page
        .getByRole('main')
        .getByRole('region', { name: 'People' })
        .getByText(`Priya ${tag}`)
        .filter({ visible: true })
    ).toBeVisible();

    // ── An administrator ends the other one, and its link is dead ──
    await page.goto('/admin/invites');
    await hydrated(page);
    const row = page
      .getByRole('main')
      .getByRole('listitem')
      .filter({ hasText: `sam-${tag}@agency.test` });
    await expect(row.getByText(projectName)).toBeVisible();
    await expect(row.getByText(roleName)).toBeVisible();
    await row.getByRole('button', { name: `Revoke the invite of sam-${tag}@agency.test` }).click();
    await expect(row).toHaveCount(0);
    await page.goto(second);
    await expect(page.getByText('This invite is no longer valid')).toBeVisible();
  }
});
