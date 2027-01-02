/**
 * @jest-environment node
 *
 * Deactivating a person: what ends for them, what stays, and what
 * reactivating gives back.
 */

jest.mock('@renkei/delegate-client', () => ({
  grantFetch: () => async () => new Response(null, { status: 503 }),
}));

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { listIdentities } from '@/lib/identity';
import { givePersonRoles, permissionsNow, saveRole } from '@/lib/roles';
import { createSession } from '@/lib/session';
import { deactivatedAmong, deactivatePerson, reactivatePerson } from './deactivation';

useTestDataStore();

const NOW = new Date('2030-01-01T00:00:00Z');

beforeEach(async () => {
  const store = getDataStore();
  for (const subject of ['ada', 'bo']) {
    await store.identities.upsert({
      subject,
      email: `${subject}@example.test`,
      displayName: subject,
      idpGroups: [],
    });
    await store.identities.setEmailVerified(subject, `${subject}@example.test`, NOW);
  }
  const role = await saveRole({ name: 'Chatter', permissions: ['chat.use'], by: 'ada', at: NOW });
  if (!role.ok) throw new Error(role.problem);
  await givePersonRoles({ subject: 'bo', roleIds: [role.role.id], by: 'ada', at: NOW });
});

describe('a deactivated person', () => {
  it('is signed out, holds nothing and cannot sign in', async () => {
    const before = await createSession('bo', await permissionsNow('bo'), 3600);
    expect(before.ok).toBe(true);

    const done = await deactivatePerson({ subject: 'bo', by: 'ada', at: NOW });
    expect(done).toMatchObject({ ok: true, ended: { sessions: 1 } });
    expect(await permissionsNow('bo')).toEqual([]);
    const again = await createSession('bo', [], 3600);
    expect(again.ok ? null : again.err.type).toBe('DEACTIVATED');
  });

  it('is offered in no list of people, and named as one nothing is shared with', async () => {
    await deactivatePerson({ subject: 'bo', by: 'ada', at: NOW });
    expect((await listIdentities()).map((person) => person.subject)).toEqual(['ada']);
    expect(await deactivatedAmong(['ada', 'bo'])).toEqual(['bo']);
  });

  it('keeps their roles, and holds them again once reactivated', async () => {
    await deactivatePerson({ subject: 'bo', by: 'ada', at: NOW });
    expect(await reactivatePerson('bo')).toBe(true);
    expect(await permissionsNow('bo')).toEqual(['chat.use']);
    expect(await reactivatePerson('bo')).toBe(false);
  });
});

describe('who can be deactivated', () => {
  it('is never oneself, so the administrator doing it is always left', async () => {
    expect(await deactivatePerson({ subject: 'ada', by: 'ada', at: NOW })).toEqual({
      ok: false,
      problem: 'self',
    });
  });

  it('is someone known, once', async () => {
    expect(await deactivatePerson({ subject: 'nobody', by: 'ada', at: NOW })).toEqual({
      ok: false,
      problem: 'missing',
    });
    await deactivatePerson({ subject: 'bo', by: 'ada', at: NOW });
    expect(await deactivatePerson({ subject: 'bo', by: 'ada', at: NOW })).toEqual({
      ok: false,
      problem: 'already',
    });
  });
});
