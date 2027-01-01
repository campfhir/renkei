/**
 * @jest-environment node
 *
 * Roles are the person's: what a session starts with whichever way they
 * signed in, and what a change to a role or to who holds it does to the
 * sessions already open.
 */

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { PERMISSIONS } from './permissions';
import { givePersonRoles, permissionsAtSignIn, removeRole, saveRole } from './roles';

useTestDataStore();

const NOW = new Date('2030-01-01T00:00:00Z');
const USE = PERMISSIONS.filter(({ group }) => group === 'Use').map(({ id }) => id);
const by = { by: 'root', at: NOW };

async function made(name: string, permissions: string[]): Promise<string> {
  const saved = await saveRole({ name, permissions, ...by });
  if (!saved.ok) throw new Error(saved.problem);
  return saved.role.id;
}
async function session(id: number, subject: string) {
  const sid = `00000000-0000-4000-8000-00000000000${id}`;
  await getDataStore().sessions.create({
    id: sid,
    subject,
    roles: [],
    expiresAt: new Date(Date.now() + 3_600_000),
  });
  return async () => (await getDataStore().sessions.find(sid))?.permissions;
}

/** Ann and Bob are known here. Bob's address is proven; Ann's is until a test says otherwise. */
beforeEach(async () => {
  const identities = getDataStore().identities;
  for (const subject of ['ann', 'bob']) {
    await identities.upsert({
      subject,
      email: `${subject}@example.test`,
      displayName: null,
      idpGroups: [],
    });
    await identities.setEmailVerified(subject, `${subject}@example.test`, NOW);
  }
});

describe('the roles every deployment starts with', () => {
  it('give a user every part of the app, and an administrator everything', async () => {
    const roles = getDataStore().roles;
    expect((await roles.builtin('user'))?.permissions.sort()).toEqual([...USE].sort());
    expect((await roles.builtin('administrator'))?.permissions).toEqual(['*']);
  });
});

describe('what a session starts with', () => {
  it('is the User role for someone the identity provider calls a user', async () => {
    expect((await permissionsAtSignIn('ann', NOW, ['renkei-user'])).sort()).toEqual(
      [...USE].sort()
    );
  });

  it('is everything for someone the identity provider calls an operator', async () => {
    expect(await permissionsAtSignIn('ann', NOW, ['renkei-operator', 'renkei-user'])).toContain(
      '*'
    );
  });

  it('is the same when they next sign in another way: the roles are theirs, not the login’s', async () => {
    await permissionsAtSignIn('ann', NOW, ['renkei-operator']);
    expect(await permissionsAtSignIn('ann', NOW)).toEqual(['*']);
  });

  it('follows the identity provider when it takes a role back', async () => {
    await permissionsAtSignIn('ann', NOW, ['renkei-operator', 'renkei-user']);
    expect(await permissionsAtSignIn('ann', NOW, ['renkei-user'])).not.toContain('*');
  });

  it('keeps a role given in Renkei, which no sign-in takes away', async () => {
    const guest = await made('Visitor', ['projects.use']);
    await givePersonRoles({ subject: 'bob', roleIds: [guest], ...by });
    expect(await permissionsAtSignIn('bob', NOW)).toEqual(['projects.use']);
    expect(await permissionsAtSignIn('bob', NOW, [])).toEqual(['projects.use']);
  });

  it('is nothing until the person’s email is proven, whatever roles they hold', async () => {
    const identities = getDataStore().identities;
    const guest = await made('Visitor', ['projects.use']);
    await identities.upsert({
      subject: 'cy',
      email: 'cy@example.test',
      displayName: null,
      idpGroups: [],
    });
    const open = await session(7, 'cy');
    await givePersonRoles({ subject: 'cy', roleIds: [guest], ...by });
    expect(await permissionsAtSignIn('cy', NOW)).toEqual([]);
    expect(await open()).toEqual([]);

    await identities.setEmailVerified('cy', 'cy@example.test', NOW);
    expect(await permissionsAtSignIn('cy', NOW)).toEqual(['projects.use']);
  });

  it('a sign-in through the organization’s provider proves the address it gives', async () => {
    const identities = getDataStore().identities;
    await identities.upsert({
      subject: 'dee',
      email: 'dee@example.test',
      displayName: null,
      idpGroups: [],
    });
    expect(await identities.emailVerifiedAt('dee')).toBeNull();
    expect(await permissionsAtSignIn('dee', NOW, ['renkei-user'])).not.toEqual([]);
    expect(await identities.emailVerifiedAt('dee')).toEqual(NOW);
  });

  it('is nothing for someone with no role', async () => {
    expect(await permissionsAtSignIn('stranger', NOW)).toEqual([]);
  });
});

describe('a change reaches the sessions already open', () => {
  it('when a person is given a role, and nobody else’s', async () => {
    const bob = await session(1, 'bob');
    const cy = await session(2, 'cy');
    const guest = await made('Visitor', ['projects.use']);
    await givePersonRoles({ subject: 'bob', roleIds: [guest], ...by });
    expect(await bob()).toEqual(['projects.use']);
    expect(await cy()).toEqual([]);
  });

  it('when a role’s permissions are changed, for everyone who holds it', async () => {
    const bob = await session(1, 'bob');
    const guest = await made('Visitor', ['projects.use']);
    await givePersonRoles({ subject: 'bob', roleIds: [guest], ...by });
    await saveRole({
      id: guest,
      name: 'Visitor',
      permissions: ['projects.use', 'library.use'],
      ...by,
    });
    expect(await bob()).toEqual(['library.use', 'projects.use']);
  });

  it('when a role is removed', async () => {
    const bob = await session(1, 'bob');
    const guest = await made('Visitor', ['projects.use']);
    await givePersonRoles({ subject: 'bob', roleIds: [guest], ...by });
    expect(await removeRole(guest)).toMatchObject({ name: 'Visitor' });
    expect(await bob()).toEqual([]);
  });
});

describe('what a role may be', () => {
  it('needs a name, and only permissions there are', async () => {
    expect(await saveRole({ name: '  ', permissions: [], ...by })).toEqual({
      ok: false,
      problem: 'name',
    });
    expect(await saveRole({ name: 'x'.repeat(61), permissions: [], ...by })).toMatchObject({
      problem: 'name',
    });
    expect(await saveRole({ name: 'Odd', permissions: ['projects.delete'], ...by })).toMatchObject({
      problem: 'permissions',
    });
  });

  it('cannot hold everything: only Administrator does', async () => {
    expect(await saveRole({ name: 'Almost', permissions: ['*'], ...by })).toMatchObject({
      problem: 'permissions',
    });
  });

  it('cannot take a name another role has', async () => {
    expect(await saveRole({ name: 'User', permissions: [], ...by })).toMatchObject({
      problem: 'taken',
    });
  });

  it('leaves Administrator as it is, and keeps both built-in roles', async () => {
    const roles = getDataStore().roles;
    const admin = (await roles.builtin('administrator'))!;
    const user = (await roles.builtin('user'))!;
    expect(await saveRole({ id: admin.id, name: 'Administrator', permissions: [], ...by })).toEqual(
      { ok: false, problem: 'fixed' }
    );
    expect(await removeRole(admin.id)).toBe('fixed');
    expect(await removeRole(user.id)).toBe('fixed');
    expect((await roles.builtin('administrator'))?.permissions).toEqual(['*']);
  });

  it('lets User be changed', async () => {
    const user = (await getDataStore().roles.builtin('user'))!;
    const saved = await saveRole({ id: user.id, name: 'User', permissions: ['chat.use'], ...by });
    expect(saved).toMatchObject({ ok: true, role: { permissions: ['chat.use'] } });
  });
});
