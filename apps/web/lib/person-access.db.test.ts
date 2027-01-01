/**
 * @jest-environment node
 *
 * What a person may do is the person's: the roles a session starts with
 * whichever way they signed in, and what an administrator's change does
 * to the sessions they hold.
 */

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { accessAtSignIn, givePersonAccess } from './person-access';

useTestDataStore();

const NOW = new Date('2030-01-01T00:00:00Z');
const give = (subject: string, roles: string[], areas: string[] | null) =>
  givePersonAccess({ subject, roles, areas, by: 'root', at: NOW });

describe('the access a session starts with', () => {
  it('is what the identity provider says for someone signing in through it, in every area', async () => {
    expect(await accessAtSignIn('ann', NOW, ['renkei-user'])).toEqual({
      roles: ['renkei-user'],
      areas: null,
    });
  });

  it('is the same when they next sign in another way: the roles are theirs, not the login’s', async () => {
    await accessAtSignIn('ann', NOW, ['renkei-user', 'renkei-operator']);
    expect(await accessAtSignIn('ann', NOW)).toEqual({
      roles: ['renkei-user', 'renkei-operator'],
      areas: null,
    });
  });

  it('follows the identity provider when it takes a role back', async () => {
    await accessAtSignIn('ann', NOW, ['renkei-user', 'renkei-operator']);
    expect((await accessAtSignIn('ann', NOW, ['renkei-user'])).roles).toEqual(['renkei-user']);
  });

  it('adds what an administrator gave in Renkei, which no sign-in takes away', async () => {
    await give('ann', ['renkei-operator'], null);
    expect((await accessAtSignIn('ann', NOW, ['renkei-user'])).roles).toEqual([
      'renkei-operator',
      'renkei-user',
    ]);
    expect((await accessAtSignIn('ann', NOW)).roles).toContain('renkei-operator');
  });

  it('is nothing for someone nobody has recorded, arriving without the identity provider', async () => {
    expect(await accessAtSignIn('stranger', NOW)).toEqual({ roles: [], areas: [] });
  });

  it('keeps someone to the areas they were given, with Organization for an administrator', async () => {
    await give('bob', ['renkei-user'], ['projects']);
    expect(await accessAtSignIn('bob', NOW)).toEqual({
      roles: ['renkei-user'],
      areas: ['projects'],
    });
    await give('bob', ['renkei-user', 'renkei-operator'], ['projects']);
    expect((await accessAtSignIn('bob', NOW)).areas).toEqual(['projects', 'admin']);
  });
});

describe('an administrator’s change', () => {
  it('reaches the sessions the person already holds, and nobody else’s', async () => {
    const sessions = getDataStore().sessions;
    const expiresAt = new Date(Date.now() + 3_600_000);
    const BOB = '00000000-0000-4000-8000-000000000001';
    const CY = '00000000-0000-4000-8000-000000000002';
    await sessions.create({ id: BOB, subject: 'bob', roles: ['renkei-user'], expiresAt });
    await sessions.create({ id: CY, subject: 'cy', roles: ['renkei-user'], expiresAt });

    await give('bob', ['renkei-operator'], ['projects']);

    expect(await sessions.find(BOB)).toMatchObject({
      roles: ['renkei-operator'],
      areas: ['projects', 'admin'],
    });
    expect(await sessions.find(CY)).toMatchObject({ roles: ['renkei-user'], areas: null });
  });

  it('leaves what the identity provider said in place', async () => {
    await accessAtSignIn('ann', NOW, ['renkei-user']);
    expect((await give('ann', [], null)).roles).toEqual(['renkei-user']);
  });
});
