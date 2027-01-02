/**
 * @jest-environment node
 *
 * Asking for more access for someone inside a project or a space, and
 * the answers, on a database of the test's own.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { answerAccessRequest, askForAccess, openAccessRequests, type Ask } from './access-requests';
import { heldBy } from './held';

useTestDataStore();

const NOW = new Date('2030-01-01T00:00:00Z');
const PROJECT = { id: '00000000-0000-4000-8000-0000000000f1', name: 'Website relaunch' };
const admin = { subject: 'root', held: ['*'] };

const ask = (more: Partial<Ask> = {}): Ask => ({
  by: 'dana',
  kind: 'project',
  resource: PROJECT,
  subject: 'priya',
  permissions: ['project.plan', 'project.updates'],
  note: 'To be product owner',
  at: NOW,
  ...more,
});
async function asked(more: Partial<Ask> = {}): Promise<string> {
  const made = await askForAccess(ask(more));
  if (!made.ok) throw new Error(made.error);
  return made.request.id;
}
async function role(name: string, permissions: string[]): Promise<string> {
  const id = randomUUID();
  await getDataStore().roles.create({ id, name, permissions, by: 'root', at: NOW });
  return id;
}

beforeEach(async () => {
  const identities = getDataStore().identities;
  for (const [subject, displayName] of [
    ['dana', 'Dana Whitfield'],
    ['priya', 'Priya Shah'],
  ] as const) {
    const email = `${subject}@example.test`;
    await identities.upsert({ subject, email, displayName, idpGroups: [] });
    await identities.setEmailVerified(subject, email, NOW);
  }
});

describe('asking', () => {
  it('waits for an answer, named as a person reads it', async () => {
    const id = await asked();
    expect(await openAccessRequests()).toEqual([
      {
        id,
        subject: 'priya',
        name: 'Priya Shah',
        requestedBy: 'dana',
        requestedByName: 'Dana Whitfield',
        kind: 'project',
        resourceName: 'Website relaunch',
        permissions: ['project.plan', 'project.updates'],
        asks: 'Change the plan, Post updates',
        note: 'To be product owner',
        createdAt: NOW.toISOString(),
      },
    ]);
  });

  it('is refused when nothing is missing, for nobody, and for someone deactivated', async () => {
    expect(await askForAccess(ask({ permissions: [] }))).toMatchObject({ status: 400 });
    expect(await askForAccess(ask({ subject: 'nobody' }))).toMatchObject({ status: 404 });
    await getDataStore().identities.deactivate('priya', 'root', NOW);
    expect(await askForAccess(ask())).toMatchObject({ status: 404 });
    expect(await openAccessRequests()).toEqual([]);
  });

  it('is asked once per person and place while it is open', async () => {
    await asked();
    expect(await askForAccess(ask())).toMatchObject({ status: 409 });
    expect(await askForAccess(ask({ resource: { ...PROJECT, id: randomUUID() } }))).toMatchObject({
      ok: true,
    });
  });
});

describe('answering', () => {
  it('Allow gives the person what was asked as their own, beside what they had, and tells the asker', async () => {
    const roles = getDataStore().roles;
    await roles.setPersonPermissions({
      subject: 'priya',
      permissions: ['chat.use'],
      by: 'root',
      at: NOW,
    });
    const id = await asked();
    expect(await answerAccessRequest(id, { how: 'permissions' }, admin, NOW)).toMatchObject({
      ok: true,
      granted: true,
    });
    expect(await heldBy('priya')).toEqual(['chat.use', 'project.plan', 'project.updates']);
    expect(await openAccessRequests()).toEqual([]);
    const told = await getDataStore().notifications.list('dana', { limit: 5 });
    expect(told.map((row) => row.headline)).toEqual([
      'Priya Shah can now be given more in Website relaunch',
    ]);
  });

  it('a role is given beside their others, when it holds what was asked', async () => {
    const partner = await role('Partner', ['project.plan', 'project.updates', 'project.decide']);
    const reader = await role('Reader', ['library.use']);
    const id = await asked();
    expect(
      await answerAccessRequest(id, { how: 'role', roleId: reader }, admin, NOW)
    ).toMatchObject({ status: 400 });
    expect(
      await answerAccessRequest(id, { how: 'role', roleId: partner }, admin, NOW)
    ).toMatchObject({ ok: true, role: 'Partner' });
    expect(await heldBy('priya')).toEqual(['project.decide', 'project.plan', 'project.updates']);
  });

  it('declining gives nothing, and says so to the asker', async () => {
    const id = await asked();
    expect(await answerAccessRequest(id, { how: 'declined' }, admin, NOW)).toMatchObject({
      ok: true,
      granted: false,
    });
    expect(await heldBy('priya')).toEqual([]);
    const told = await getDataStore().notifications.list('dana', { limit: 5 });
    expect(told.map((row) => row.headline)).toEqual([
      'More access for Priya Shah in Website relaunch was declined',
    ]);
  });

  it('is once: an answered ask is no longer open', async () => {
    const id = await asked();
    await answerAccessRequest(id, { how: 'declined' }, admin, NOW);
    expect(await answerAccessRequest(id, { how: 'permissions' }, admin, NOW)).toMatchObject({
      status: 404,
    });
    expect(await heldBy('priya')).toEqual([]);
  });

  it('nobody gives what they do not hold themselves', async () => {
    const keeper = { subject: 'kim', held: ['organization.people', 'project.plan'] };
    const partner = await role('Partner', ['project.plan', 'project.updates']);
    const id = await asked();
    expect(await answerAccessRequest(id, { how: 'permissions' }, keeper, NOW)).toMatchObject({
      status: 403,
    });
    expect(
      await answerAccessRequest(id, { how: 'role', roleId: partner }, keeper, NOW)
    ).toMatchObject({ status: 403 });
    expect(await heldBy('priya')).toEqual([]);
    expect(await openAccessRequests()).toHaveLength(1);
  });
});
