/**
 * @jest-environment node
 *
 * `idp admin`, on a database of the test's own: who it makes an
 * administrator, and whom it refuses.
 */

import { randomUUID } from 'node:crypto';
import { useTestDataStore } from '@renkei/db/testing';
import { GIVEN_BY_CLI, makeAdministrator } from './admin';
import { parseArgs, UsageError } from './idp';

const db = useTestDataStore();
const NOW = new Date('2030-01-01T00:00:00Z');

const person = (subject: string, email: string) =>
  db.store.identities.upsert({ subject, email, displayName: null, idpGroups: [] });

describe('the command line', () => {
  it('takes the person to make an administrator', () => {
    expect(parseArgs(['admin', ' ada@example.test '])).toEqual({
      kind: 'admin',
      person: 'ada@example.test',
    });
  });

  it('needs exactly one', () => {
    expect(() => parseArgs(['admin'])).toThrow(UsageError);
    expect(() => parseArgs(['admin', 'a', 'b'])).toThrow(UsageError);
  });
});

describe('making someone an administrator', () => {
  it('gives the Administrator role by sign-in email, beside the roles they had', async () => {
    await person('sub-ada', 'ada@example.test');
    const role = randomUUID();
    await db.store.roles.create({ id: role, name: 'Reader', permissions: [], by: 'x', at: NOW });
    await db.store.roles.give({ subject: 'sub-ada', roleIds: [role], by: 'x', at: NOW });

    const result = await makeAdministrator(db.store, 'ada@example.test', NOW);

    expect(result).toMatchObject({ ok: true, subject: 'sub-ada', already: false });
    expect(await db.store.roles.permissionsOf('sub-ada')).toContain('*');
    expect(await db.store.roles.ofPerson('sub-ada')).toHaveLength(2);
    // An administrator with an unproven address could do nothing.
    expect(await db.store.identities.emailVerifiedAt('sub-ada')).toEqual(NOW);
  });

  it('finds a person by subject too, and says when they already were one', async () => {
    await person('sub-bo', 'bo@example.test');
    await makeAdministrator(db.store, 'sub-bo', NOW);
    expect(await makeAdministrator(db.store, 'sub-bo', NOW)).toMatchObject({
      ok: true,
      already: true,
    });
    expect(await db.store.roles.ofPerson('sub-bo')).toHaveLength(1);
    expect(GIVEN_BY_CLI).toBe('idp-cli');
  });

  it('makes the sessions they hold an administrator’s at once', async () => {
    await person('sub-cy', 'cy@example.test');
    const id = '00000000-0000-4000-8000-000000000001';
    await db.store.sessions.create({
      id,
      subject: 'sub-cy',
      roles: ['renkei-user'],
      permissions: ['chat.use'],
      expiresAt: new Date(NOW.getTime() + 3_600_000),
    });

    expect(await makeAdministrator(db.store, 'cy@example.test', NOW)).toMatchObject({
      sessions: 1,
    });
    expect(await db.store.sessions.find(id)).toMatchObject({
      roles: ['renkei-operator', 'renkei-user'],
      permissions: ['*'],
    });
  });

  it('refuses someone who has never signed in, and an email two people share', async () => {
    expect(await makeAdministrator(db.store, 'nobody@example.test', NOW)).toEqual({
      ok: false,
      reason: 'nobody',
    });
    await person('sub-d1', 'shared@example.test');
    await person('sub-d2', 'shared@example.test');
    expect(await makeAdministrator(db.store, 'shared@example.test', NOW)).toEqual({
      ok: false,
      reason: 'nobody',
    });
  });
});
