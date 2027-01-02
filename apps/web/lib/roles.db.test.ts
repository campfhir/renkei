/**
 * @jest-environment node
 *
 * Roles are the person's: what a session starts with whichever way they
 * signed in, what a first sign-in is given, and what a change to a role,
 * to who holds it or to a person's own permissions does to the sessions
 * already open.
 */

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { setOrgSettings } from '@renkei/settings';
import { isPermission, PERMISSIONS } from './permissions';
import {
  givePersonPermissions,
  givePersonRoles,
  lastAdministrator,
  ORGANIZATION_SIGN_IN,
  PASSWORD_SIGN_IN,
  permissionsAtSignIn,
  removeRole,
  saveRole,
} from './roles';

useTestDataStore();

const NOW = new Date('2030-01-01T00:00:00Z');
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
async function known(subject: string, proven = true) {
  const identities = getDataStore().identities;
  const email = `${subject}@example.test`;
  await identities.upsert({ subject, email, displayName: null, idpGroups: [] });
  if (proven) await identities.setEmailVerified(subject, email, NOW);
}
const administrator = async () => (await getDataStore().roles.administrator())!;

/** Root set the deployment up and is its administrator; Ann and Bob are known, their addresses proven. */
beforeEach(async () => {
  for (const subject of ['root', 'ann', 'bob']) await known(subject);
  await getDataStore().roles.give({
    subject: 'root',
    roleIds: [(await administrator()).id],
    by: null,
    at: NOW,
  });
});

describe('the roles every deployment starts with', () => {
  it('has one that is fixed, Administrator, which holds everything', async () => {
    const roles = await getDataStore().roles.list();
    expect(roles.filter((role) => role.builtin).map((role) => role.name)).toEqual([
      'Administrator',
    ]);
    expect((await administrator()).permissions).toEqual(['*']);
  });
});

describe('the roles a deployment was seeded with before permissions got finer', () => {
  it('hold only permissions there are, and the whole of each part they had', async () => {
    const roles = await getDataStore().roles.list();
    const user = roles.find((role) => role.name === 'User')!;
    const guest = roles.find((role) => role.name === 'Guest')!;
    expect([...user.permissions, ...guest.permissions].filter((one) => !isPermission(one))).toEqual(
      []
    );
    expect([...user.permissions].sort()).toEqual(
      PERMISSIONS.filter(({ group }) => group !== 'Organization')
        .map(({ id }) => id)
        .sort()
    );
    expect(guest.permissions).toEqual(
      expect.arrayContaining(['projects.use', 'projects.start', 'project.read', 'project.people'])
    );
    expect(guest.permissions).not.toContain('chat.use');
  });
});

describe('what a session starts with', () => {
  it('is nothing for someone new while no default is set', async () => {
    expect(await permissionsAtSignIn('ann', NOW, ORGANIZATION_SIGN_IN)).toEqual([]);
  });

  it('is the default roles of the way they first signed in', async () => {
    const staff = await made('Staff', ['chat.use', 'library.use']);
    const visitor = await made('Visitor', ['projects.use']);
    await setOrgSettings({
      signInDefaultRoles: { [ORGANIZATION_SIGN_IN]: [staff], [PASSWORD_SIGN_IN]: [visitor] },
    });
    expect(await permissionsAtSignIn('ann', NOW, ORGANIZATION_SIGN_IN)).toEqual([
      'chat.use',
      'library.use',
    ]);
    expect(await permissionsAtSignIn('bob', NOW, PASSWORD_SIGN_IN)).toEqual(['projects.use']);
  });

  it('is the same when they next sign in another way: the roles are theirs, not the login’s', async () => {
    const staff = await made('Staff', ['chat.use']);
    const visitor = await made('Visitor', ['projects.use']);
    await setOrgSettings({
      signInDefaultRoles: { [ORGANIZATION_SIGN_IN]: [staff], [PASSWORD_SIGN_IN]: [visitor] },
    });
    await permissionsAtSignIn('ann', NOW, ORGANIZATION_SIGN_IN);
    expect(await permissionsAtSignIn('ann', NOW, PASSWORD_SIGN_IN)).toEqual(['chat.use']);
  });

  it('gives the default once: someone whose roles were all taken back stays without', async () => {
    const staff = await made('Staff', ['chat.use']);
    await setOrgSettings({ signInDefaultRoles: { [ORGANIZATION_SIGN_IN]: [staff] } });
    await permissionsAtSignIn('ann', NOW, ORGANIZATION_SIGN_IN);
    await givePersonRoles({ subject: 'ann', roleIds: [], ...by });
    expect(await permissionsAtSignIn('ann', NOW, ORGANIZATION_SIGN_IN)).toEqual([]);
  });

  it('leaves someone who arrives already holding a role with that role alone', async () => {
    const staff = await made('Staff', ['chat.use']);
    const visitor = await made('Visitor', ['projects.use']);
    await setOrgSettings({ signInDefaultRoles: { [PASSWORD_SIGN_IN]: [staff] } });
    await givePersonRoles({ subject: 'bob', roleIds: [visitor], ...by });
    expect(await permissionsAtSignIn('bob', NOW, PASSWORD_SIGN_IN)).toEqual(['projects.use']);
  });

  it('skips a default role that has since been removed', async () => {
    const staff = await made('Staff', ['chat.use']);
    await setOrgSettings({
      signInDefaultRoles: {
        [ORGANIZATION_SIGN_IN]: [staff, '00000000-0000-4000-8000-00000000dead'],
      },
    });
    expect(await permissionsAtSignIn('ann', NOW, ORGANIZATION_SIGN_IN)).toEqual(['chat.use']);
  });

  it('adds a person’s own permissions to what their roles give', async () => {
    const visitor = await made('Visitor', ['projects.use']);
    await givePersonRoles({ subject: 'bob', roleIds: [visitor], ...by });
    await givePersonPermissions({ subject: 'bob', permissions: ['project.risks'], ...by });
    expect(await permissionsAtSignIn('bob', NOW, PASSWORD_SIGN_IN)).toEqual([
      'project.risks',
      'projects.use',
    ]);
  });

  it('is nothing until the person’s email is proven, whatever roles they hold', async () => {
    const visitor = await made('Visitor', ['projects.use']);
    await known('cy', false);
    const open = await session(7, 'cy');
    await givePersonRoles({ subject: 'cy', roleIds: [visitor], ...by });
    expect(await permissionsAtSignIn('cy', NOW, PASSWORD_SIGN_IN)).toEqual([]);
    expect(await open()).toEqual([]);

    await getDataStore().identities.setEmailVerified('cy', 'cy@example.test', NOW);
    expect(await permissionsAtSignIn('cy', NOW, PASSWORD_SIGN_IN)).toEqual(['projects.use']);
  });

  it('a sign-in through the organization’s provider proves the address it gives', async () => {
    const identities = getDataStore().identities;
    await known('dee', false);
    expect(await identities.emailVerifiedAt('dee')).toBeNull();
    await permissionsAtSignIn('dee', NOW, ORGANIZATION_SIGN_IN);
    expect(await identities.emailVerifiedAt('dee')).toEqual(NOW);
  });
});

describe('the first administrator', () => {
  it('is whoever signs in through the organization’s provider while there is none', async () => {
    await givePersonRoles({ subject: 'root', roleIds: [], ...by });
    expect(await permissionsAtSignIn('ann', NOW, ORGANIZATION_SIGN_IN)).toEqual(['*']);
    expect(await permissionsAtSignIn('bob', NOW, ORGANIZATION_SIGN_IN)).toEqual([]);
  });

  it('is never someone who came in another way', async () => {
    await givePersonRoles({ subject: 'root', roleIds: [], ...by });
    expect(await permissionsAtSignIn('bob', NOW, PASSWORD_SIGN_IN)).toEqual([]);
  });
});

describe('the last administrator', () => {
  it('cannot lose the role', async () => {
    expect(await lastAdministrator('root', [])).toBe(true);
  });

  it('can once another holds it, but a deactivated one does not count', async () => {
    const admin = (await administrator()).id;
    await givePersonRoles({ subject: 'ann', roleIds: [admin], ...by });
    expect(await lastAdministrator('root', [])).toBe(false);
    await getDataStore().identities.deactivate('ann', 'root', NOW);
    expect(await lastAdministrator('root', [])).toBe(true);
  });

  it('is nobody’s concern when the role stays, or was never held', async () => {
    const admin = (await administrator()).id;
    expect(await lastAdministrator('root', [admin])).toBe(false);
    expect(await lastAdministrator('ann', [])).toBe(false);
  });
});

describe('a change reaches the sessions already open', () => {
  it('when a person is given a role, and nobody else’s', async () => {
    const bob = await session(1, 'bob');
    const cy = await session(2, 'cy');
    const visitor = await made('Visitor', ['projects.use']);
    await givePersonRoles({ subject: 'bob', roleIds: [visitor], ...by });
    expect(await bob()).toEqual(['projects.use']);
    expect(await cy()).toEqual([]);
  });

  it('when a person is given a permission of their own, or it is taken back', async () => {
    const bob = await session(1, 'bob');
    expect(
      await givePersonPermissions({ subject: 'bob', permissions: ['chat.use'], ...by })
    ).toEqual(['chat.use']);
    expect(await bob()).toEqual(['chat.use']);
    await givePersonPermissions({ subject: 'bob', permissions: [], ...by });
    expect(await bob()).toEqual([]);
  });

  it('not when a permission named is not one there is: nothing is changed', async () => {
    const bob = await session(1, 'bob');
    await givePersonPermissions({ subject: 'bob', permissions: ['chat.use'], ...by });
    expect(
      await givePersonPermissions({ subject: 'bob', permissions: ['projects.delete'], ...by })
    ).toBeNull();
    expect(await givePersonPermissions({ subject: 'bob', permissions: ['*'], ...by })).toBeNull();
    expect(await bob()).toEqual(['chat.use']);
  });

  it('when a role’s permissions are changed, for everyone who holds it', async () => {
    const bob = await session(1, 'bob');
    const visitor = await made('Visitor', ['projects.use']);
    await givePersonRoles({ subject: 'bob', roleIds: [visitor], ...by });
    await saveRole({
      id: visitor,
      name: 'Visitor',
      permissions: ['projects.use', 'library.use'],
      ...by,
    });
    expect(await bob()).toEqual(['library.use', 'projects.use']);
  });

  it('when a role is removed, which also takes it off the sign-in defaults', async () => {
    const bob = await session(1, 'bob');
    const visitor = await made('Visitor', ['projects.use']);
    await setOrgSettings({ signInDefaultRoles: { [PASSWORD_SIGN_IN]: [visitor] } });
    await givePersonRoles({ subject: 'bob', roleIds: [visitor], ...by });
    expect(await removeRole(visitor)).toMatchObject({ name: 'Visitor' });
    expect(await bob()).toEqual([]);
    await known('eve');
    expect(await permissionsAtSignIn('eve', NOW, PASSWORD_SIGN_IN)).toEqual([]);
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
    expect(await saveRole({ name: 'Administrator', permissions: [], ...by })).toMatchObject({
      problem: 'taken',
    });
  });

  it('leaves Administrator as it is', async () => {
    const admin = await administrator();
    expect(await saveRole({ id: admin.id, name: 'Administrator', permissions: [], ...by })).toEqual(
      { ok: false, problem: 'fixed' }
    );
    expect(await removeRole(admin.id)).toBe('fixed');
    expect((await administrator()).permissions).toEqual(['*']);
  });

  it('lets the roles a deployment was seeded with be changed and removed', async () => {
    const user = (await getDataStore().roles.list()).find((role) => role.name === 'User')!;
    expect(user.builtin).toBeNull();
    const saved = await saveRole({ id: user.id, name: 'Staff', permissions: ['chat.use'], ...by });
    expect(saved).toMatchObject({ ok: true, role: { name: 'Staff', permissions: ['chat.use'] } });
    expect(await removeRole(user.id)).toMatchObject({ name: 'Staff' });
  });
});
