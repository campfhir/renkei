/**
 * Teams of people end to end: someone forms a team, asks a colleague in
 * and writes the team's context; the colleague, asked by another team,
 * accepts on Teams, reads that team's context and leaves. At a phone's
 * width the team's page fits.
 *
 * What each screen decides is teams-screen.model.test.ts's and
 * team-screen.model.test.ts's; who may do what, and what a member's chats
 * carry of a team, is lib/teams/service.db.test.ts's.
 */

import { randomUUID } from 'node:crypto';
import { recordOrNull } from '@renkei/guards';
import { test, expect } from './fixtures';
import { APP_BASE_URL } from './constants';
import { createAgent } from './support/agents';
import { upload } from './support/digests';
import { createPerson } from './support/person';
import { choosePerson } from './support/people';
import { reviewShot } from './support/screens';
import { hydrated } from './support/settle';

test('teams: form one, ask someone in, write its context', async ({ page, person, request }) => {
  const tag = `${test.info().project.name}-${randomUUID().slice(0, 6)}`;
  const colleague = await createPerson(request, { displayName: `Cora Colleague ${tag}` });
  const teamName = `Finance ${tag}`;

  await page.goto('/preferences/teams');
  await hydrated(page);
  const main = page.getByRole('main');
  await main.getByRole('link', { name: 'New team' }).click();
  await page.waitForURL(/\/preferences\/teams\/new$/);
  await hydrated(page);
  await main.getByRole('textbox', { name: 'Team name' }).fill(teamName);
  await main.getByRole('button', { name: 'Create' }).click();

  await page.waitForURL(/\/preferences\/teams\/[0-9a-f-]{36}$/);
  await hydrated(page);
  await expect(main.getByRole('heading', { name: teamName })).toBeVisible();
  const people = main.getByRole('region', { name: 'People' });
  const mine = people.getByRole('listitem').filter({ hasText: person.displayName });
  await expect(mine.getByText('Leader')).toBeVisible();

  // Ask the colleague in: they are listed as invited until they answer.
  await choosePerson(people.getByRole('combobox', { name: 'Someone to ask' }), colleague.subject);
  const asked = page.waitForRequest(
    (sent) => sent.method() === 'POST' && /\/api\/teams\/[0-9a-f-]+\/members$/.test(sent.url())
  );
  await people.getByRole('button', { name: 'Invite' }).click();
  expect((await asked).postDataJSON()).toEqual({ subject: colleague.subject, role: 'member' });
  const theirs = people.getByRole('listitem').filter({ hasText: colleague.displayName });
  await expect(theirs.getByText('Invited')).toBeVisible();

  // The team's context, as markdown, saved and found again.
  const markdown = '# What we do\nWe close the books.';
  await main.getByRole('button', { name: 'Edit' }).click();
  const context = page.getByRole('dialog', { name: 'Team context' });
  await context.getByRole('textbox', { name: 'Team context' }).fill(markdown);
  const saved = page.waitForResponse(
    (response) => response.url().endsWith('/context') && response.request().method() === 'PUT'
  );
  await context.getByRole('button', { name: 'Save' }).click();
  expect((await saved).status()).toBe(200);
  await expect(context).toBeHidden();

  await page.reload();
  await hydrated(page);
  await main.getByRole('button', { name: 'Edit' }).click();
  await expect(context.getByRole('textbox', { name: 'Team context' })).toHaveValue(markdown);
  await page.keyboard.press('Escape');

  // At a phone's width the page does not scroll sideways.
  await page.setViewportSize({ width: 390, height: 844 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  ).toBeLessThanOrEqual(0);
});

test('teams: an invitation is accepted on Teams; a member reads the context and leaves', async ({
  page,
  person,
  request,
}) => {
  const tag = `${test.info().project.name}-${randomUUID().slice(0, 6)}`;
  const leader = await createPerson(request, { displayName: `Lena Leader ${tag}` });
  const teamName = `Design ${tag}`;
  const as = { headers: leader.headers };
  const made = await request.post(`${APP_BASE_URL}/api/teams`, { ...as, data: { name: teamName } });
  expect(made.ok()).toBe(true);
  const body: unknown = await made.json();
  const id = recordOrNull(body)?.id;
  if (typeof id !== 'string') throw new Error('POST /api/teams answered no id');
  const markdown = '# How we work\nSketch first.';
  for (const staged of [
    await request.put(`${APP_BASE_URL}/api/teams/${id}/context`, { ...as, data: { markdown } }),
    await request.post(`${APP_BASE_URL}/api/teams/${id}/members`, {
      ...as,
      data: { subject: person.subject },
    }),
  ]) {
    expect(staged.ok()).toBe(true);
  }

  await page.goto('/preferences/teams');
  await hydrated(page);
  const main = page.getByRole('main');
  const invitations = main.getByRole('region', { name: 'Invitations' });
  await expect(invitations.getByText(teamName)).toBeVisible();
  await expect(invitations.getByText(`${leader.displayName} asked you to join`)).toBeVisible();
  const answered = page.waitForRequest(
    (sent) => sent.method() === 'POST' && sent.url().endsWith(`/api/teams/${id}/invitation`)
  );
  await invitations.getByRole('button', { name: 'Accept' }).click();
  expect((await answered).postDataJSON()).toEqual({ accept: true });

  const yours = main.getByRole('region', { name: 'Your teams' });
  await yours.getByRole('link', { name: new RegExp(teamName) }).click();
  await page.waitForURL(`**/preferences/teams/${id}`);
  await hydrated(page);

  // A member reads the context; nothing on the page lets them change the team.
  await expect(main.getByRole('button', { name: 'Invite' })).toHaveCount(0);
  await main.getByRole('button', { name: 'View' }).click();
  const context = page.getByRole('dialog', { name: 'Team context' });
  await expect(context.getByRole('textbox', { name: 'Team context' })).toHaveValue(markdown);
  await expect(context.getByRole('button', { name: 'Save' })).toHaveCount(0);
  await page.keyboard.press('Escape');

  await main.getByRole('button', { name: 'Leave' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Leave' }).click();
  await page.waitForURL(/\/preferences\/teams$/);
  await expect(page.getByRole('main').getByText(teamName)).toHaveCount(0);
});

test('teams: a bot shared with a team is shared with each of its people', async ({
  page,
  person: _person,
  request,
}) => {
  const tag = `${test.info().project.name}-${randomUUID().slice(0, 6)}`;
  const colleague = await createPerson(request, { displayName: `Mia Member ${tag}` });
  const teamName = `Ops ${tag}`;
  const made = await page.request.post('/api/teams', { data: { name: teamName } });
  const teamId = recordOrNull(await made.json())?.id;
  if (typeof teamId !== 'string') throw new Error('POST /api/teams answered no id');
  expect(
    (
      await page.request.post(`/api/teams/${teamId}/members`, {
        data: { subject: colleague.subject },
      })
    ).ok()
  ).toBe(true);
  expect(
    (
      await request.post(`${APP_BASE_URL}/api/teams/${teamId}/invitation`, {
        headers: colleague.headers,
        data: { accept: true },
      })
    ).ok()
  ).toBe(true);
  const agentId = await createAgent(page.request, {
    name: `Team bot ${tag}`,
    instructions: '## Goal\n\nHelp the team.',
  });

  try {
    await page.goto(`/agents/${agentId}?tab=team`);
    await hydrated(page);
    const tab = page.getByRole('main').getByRole('region', { name: 'Shared with' });
    const teams = tab.getByRole('region', { name: 'Teams' });
    await teams
      .getByRole('combobox', { name: 'Share with a team' })
      .selectOption({ label: teamName });
    const shared = page.waitForRequest(
      (sent) => sent.method() === 'POST' && sent.url().endsWith(`/api/teams/${teamId}/shares`)
    );
    await teams.getByRole('button', { name: 'Share with team' }).click();
    expect((await shared).postDataJSON()).toEqual({ kind: 'agent', resourceId: agentId });

    // The team is listed, and its member has a share of their own.
    await expect(teams.getByRole('listitem').filter({ hasText: teamName })).toBeVisible();
    await expect(tab.getByText(colleague.displayName)).toBeVisible();

    // Stopping takes it back from them.
    await teams.getByRole('button', { name: `Stop sharing with ${teamName}` }).click();
    await expect(tab.getByText(colleague.displayName)).toHaveCount(0);
  } finally {
    await page.request.delete(`/api/agents/${agentId}`);
  }
});

test('teams: a file is shared with a team from its Share dialog', async ({
  page,
  person: _person,
  request,
}) => {
  const tag = `${test.info().project.name}-${randomUUID().slice(0, 6)}`;
  const colleague = await createPerson(request, { displayName: `Fay Filer ${tag}` });
  const teamName = `Records ${tag}`;
  const made = await page.request.post('/api/teams', { data: { name: teamName } });
  const teamId = recordOrNull(await made.json())?.id;
  if (typeof teamId !== 'string') throw new Error('POST /api/teams answered no id');
  await page.request.post(`/api/teams/${teamId}/members`, { data: { subject: colleague.subject } });
  await request.post(`${APP_BASE_URL}/api/teams/${teamId}/invitation`, {
    headers: colleague.headers,
    data: { accept: true },
  });
  const filename = `handover-${tag}.md`;
  const fileId = await upload(page.request, {
    name: filename,
    type: 'text/markdown',
    body: '# Handover\nWho does what.',
  });

  await page.goto('/chat/artifacts');
  await hydrated(page);
  await page
    .getByRole('region', { name: 'Artifacts' })
    .getByRole('button', { name: filename })
    .click();
  await page
    .getByRole('complementary', { name: 'Selected artifact' })
    .getByRole('button', { name: 'Share…' })
    .click();
  const dialog = page.getByRole('dialog');
  const teams = dialog.getByRole('region', { name: 'Teams' });
  await teams
    .getByRole('combobox', { name: 'Share with a team' })
    .selectOption({ label: teamName });
  const shared = page.waitForRequest(
    (sent) => sent.method() === 'POST' && sent.url().endsWith(`/api/teams/${teamId}/shares`)
  );
  await teams.getByRole('button', { name: 'Share with team' }).click();
  expect((await shared).postDataJSON()).toEqual({
    kind: 'artifact',
    resourceId: fileId,
    access: 'viewer',
  });
  // The team is listed, and its member under who has access.
  await expect(teams.getByRole('listitem').filter({ hasText: teamName })).toBeVisible();
  await expect(dialog.getByText(colleague.displayName)).toBeVisible();

  // The member reaches it as if it had been shared with them by name.
  const theirs = await request.get(`${APP_BASE_URL}/api/chat/artifacts/${fileId}`, {
    headers: colleague.headers,
  });
  expect(theirs.status()).toBe(200);
});

test('teams: Profile shows what chats know of your teams, with notes of your own', async ({
  page,
  person: _person,
}) => {
  const tag = `${test.info().project.name}-${randomUUID().slice(0, 6)}`;
  const made = await page.request.post('/api/teams', { data: { name: `Ledger ${tag}` } });
  const teamId = recordOrNull(await made.json())?.id;
  if (typeof teamId !== 'string') throw new Error('POST /api/teams answered no id');
  await page.request.put(`/api/teams/${teamId}/context`, {
    data: { markdown: '# What we do\nWe close the books.' },
  });

  await page.goto('/preferences/profile');
  await hydrated(page);
  const card = page.getByRole('main').getByRole('region', { name: 'Your teams' });
  // What the chats carry, to read and not to edit.
  const carried = card.getByLabel('What chats know of your teams');
  await expect(carried).toContainText(`Team “Ledger ${tag}”`);
  await expect(carried).toContainText('We close the books.');
  // To read: the one box on the card is the notes.
  await expect(card.getByRole('textbox')).toHaveCount(1);

  const save = card.getByRole('button', { name: 'Save notes' });
  await expect(save).toBeDisabled();
  await card.getByRole('textbox', { name: 'Your notes' }).fill('I only cover payroll.');
  const saved = page.waitForRequest(
    (sent) => sent.method() === 'PUT' && sent.url().endsWith('/api/preferences/team-notes')
  );
  await save.click();
  expect((await saved).postDataJSON()).toEqual({ markdown: 'I only cover payroll.' });
  await expect(card.getByText('Saved.')).toBeVisible();

  await page.reload();
  await hydrated(page);
  await expect(card.getByRole('textbox', { name: 'Your notes' })).toHaveValue(
    'I only cover payroll.'
  );
  await reviewShot(page, { path: 'test-results/profile-your-teams.png', fullPage: true });
});

test('teams: a new team is named on its own page, and renamed in the same box', async ({
  page,
  person: _person,
}) => {
  const tag = `${test.info().project.name}-${randomUUID().slice(0, 6)}`;
  await page.goto('/preferences/teams');
  await hydrated(page);
  const main = page.getByRole('main');
  await main.getByRole('link', { name: 'New team' }).click();
  await expect(page).toHaveURL(/\/preferences\/teams\/new$/);
  await hydrated(page);
  // No dialog: the page's own header holds the name.
  await expect(page.getByRole('dialog')).toHaveCount(0);
  const name = main.getByRole('textbox', { name: 'Team name' });
  await expect(name).toBeFocused();
  await expect(main.getByRole('button', { name: 'Create' })).toBeDisabled();
  // The team's own page, with nothing to press until it has a name.
  await expect(main.getByRole('button', { name: 'Invite' })).toBeDisabled();
  await expect(main.getByRole('button', { name: 'Edit' })).toBeDisabled();
  await reviewShot(page, { path: 'test-results/team-new.png' });

  await name.fill(`Night shift ${tag}`);
  const made = page.waitForResponse(
    (answer) => answer.request().method() === 'POST' && answer.url().endsWith('/api/teams')
  );
  await name.press('Enter');
  expect((await made).request().postDataJSON()).toEqual({ name: `Night shift ${tag}` });
  // Kept: its own page, with people to ask in.
  await expect(page).toHaveURL(/\/preferences\/teams\/(?!new)[^/]+$/);
  await expect(main.getByRole('heading', { name: `Night shift ${tag}` })).toBeVisible();
  await expect(main.getByRole('heading', { name: 'People' })).toBeVisible();

  await hydrated(page);
  await main.getByRole('button', { name: 'Rename' }).click();
  await expect(name).toHaveValue(`Night shift ${tag}`);
  await reviewShot(page, { path: 'test-results/team-rename.png' });
  await name.fill(`Late shift ${tag}`);
  const renamed = page.waitForResponse(
    (answer) => answer.request().method() === 'PATCH' && /\/api\/teams\/[^/]+$/.test(answer.url())
  );
  await main.getByRole('button', { name: 'Save' }).click();
  expect((await renamed).ok()).toBe(true);
  await expect(main.getByRole('heading', { name: `Late shift ${tag}` })).toBeVisible();
  await page.reload();
  await expect(main.getByRole('heading', { name: `Late shift ${tag}` })).toBeVisible();
});
