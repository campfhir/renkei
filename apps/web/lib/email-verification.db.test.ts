/**
 * @jest-environment node
 *
 * Proving an email is yours, on a database of the test's own: a code
 * mailed and typed back, an administrator's word, and what is refused.
 */

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import {
  CODE_TRIES,
  confirmEmailCode,
  emailStatus,
  sendEmailCode,
  useEmailCodeDelivery,
  vouchForEmail,
  type EmailCodeToDeliver,
} from './email-verification';
import { givePersonRoles, saveRole } from './roles';
import { usernameTaken } from './sign-in/password/usernames';

useTestDataStore();

const NOW = new Date('2030-01-01T00:00:00Z');
const minutes = (n: number) => new Date(NOW.getTime() + n * 60_000);
const mailed: EmailCodeToDeliver[] = [];

const person = (subject: string, email: string) =>
  getDataStore().identities.upsert({ subject, email, displayName: 'Ann Lee', idpGroups: [] });

beforeEach(async () => {
  mailed.length = 0;
  useEmailCodeDelivery({
    name: 'test',
    deliver: async (code) => {
      mailed.push(code);
      return true;
    },
  });
  await person('ann', 'ann@gmail.test');
});
afterAll(() => useEmailCodeDelivery(undefined));

describe('a code mailed to an address', () => {
  it('typed back, proves the address and gives the person what their roles hold', async () => {
    const store = getDataStore();
    const saved = await saveRole({
      name: 'Visitor',
      permissions: ['projects.use'],
      by: 'root',
      at: NOW,
    });
    if (!saved.ok) throw new Error(saved.problem);
    await givePersonRoles({ subject: 'ann', roleIds: [saved.role.id], by: 'root', at: NOW });
    const sid = '00000000-0000-4000-8000-000000000001';
    await store.sessions.create({ id: sid, subject: 'ann', roles: [], expiresAt: minutes(600) });
    expect(await emailStatus('ann')).toEqual({
      email: 'ann@gmail.test',
      verified: false,
      canSend: true,
    });
    expect((await store.sessions.find(sid))?.permissions).toEqual([]);

    expect(await sendEmailCode('ann', ' ann@gmail.test ', NOW)).toBe('sent');
    expect(mailed).toMatchObject([
      { email: 'ann@gmail.test', name: 'Ann Lee', expiresAt: minutes(15) },
    ]);
    expect(mailed[0].code).toMatch(/^\d{6}$/);
    // Only a hash of the code is kept.
    expect((await store.passwordLogins.emailCheck('ann'))?.codeHash).not.toContain(mailed[0].code);

    expect(await confirmEmailCode('ann', mailed[0].code, minutes(1))).toBe('verified');
    expect(await emailStatus('ann')).toMatchObject({ verified: true });
    expect((await store.sessions.find(sid))?.permissions).toEqual(['projects.use']);
    // Used once.
    expect(await confirmEmailCode('ann', mailed[0].code, minutes(1))).toBe('over');
  });

  it('proves another address than the account came with, which becomes the person’s', async () => {
    await sendEmailCode('ann', 'Ann@Work.test', NOW);
    expect(await confirmEmailCode('ann', mailed[0].code, NOW)).toBe('verified');
    expect(await emailStatus('ann')).toMatchObject({ email: 'Ann@Work.test', verified: true });
  });

  it('is good for fifteen minutes, and five wrong tries end it', async () => {
    await sendEmailCode('ann', 'ann@gmail.test', NOW);
    expect(await confirmEmailCode('ann', mailed[0].code, minutes(15))).toBe('over');

    await sendEmailCode('ann', 'ann@gmail.test', minutes(20));
    const wrong = mailed[1].code === '000000' ? '111111' : '000000';
    for (let tries = 1; tries < CODE_TRIES; tries++) {
      expect(await confirmEmailCode('ann', wrong, minutes(21))).toBe('wrong');
    }
    expect(await confirmEmailCode('ann', wrong, minutes(21))).toBe('over');
    expect(await confirmEmailCode('ann', mailed[1].code, minutes(21))).toBe('over');
    expect(await emailStatus('ann')).toMatchObject({ verified: false });
  });

  it('is not mailed twice within a minute, to something that is no address, or with nothing to mail it', async () => {
    expect(await sendEmailCode('ann', 'not an address', NOW)).toBe('invalid');
    expect(await sendEmailCode('ann', 'ann@gmail.test', NOW)).toBe('sent');
    expect(await sendEmailCode('ann', 'ann@gmail.test', minutes(0.5))).toBe('wait');
    expect(await sendEmailCode('ann', 'ann@gmail.test', minutes(1))).toBe('sent');

    useEmailCodeDelivery(null);
    expect(await sendEmailCode('ann', 'ann@gmail.test', minutes(5))).toBe('unavailable');
    expect(await emailStatus('ann')).toMatchObject({ canSend: false });
    useEmailCodeDelivery({ name: 'down', deliver: async () => false });
    expect(await sendEmailCode('ann', 'ann@gmail.test', minutes(5))).toBe('unavailable');
    expect(await getDataStore().passwordLogins.emailCheck('ann')).toBeNull();
  });

  it('a code for one person proves nothing for another', async () => {
    await person('bob', 'bob@gmail.test');
    await sendEmailCode('ann', 'ann@gmail.test', NOW);
    await sendEmailCode('bob', 'bob@gmail.test', NOW);
    expect(await confirmEmailCode('bob', mailed[0].code, NOW)).toBe('wrong');
  });
});

describe('an address somebody has proven', () => {
  beforeEach(async () => {
    await person('bob', 'bob@gmail.test');
    await getDataStore().identities.setEmailVerified('bob', 'Shared@Work.test', NOW);
  });

  it('is nobody else’s to prove, whatever its case', async () => {
    expect(await sendEmailCode('ann', 'shared@work.TEST', NOW)).toBe('taken');
    expect(mailed).toEqual([]);
    await person('ann', 'shared@work.test');
    expect(await vouchForEmail('ann', NOW)).toBe('taken');
    expect(await emailStatus('ann')).toMatchObject({ verified: false });
  });

  it('is taken as a username for everyone but its owner', async () => {
    expect(await usernameTaken('SHARED@work.test', 'ann')).toBe(true);
    expect(await usernameTaken('shared@work.test', null)).toBe(true);
    expect(await usernameTaken('shared@work.test', 'bob')).toBe(false);
    // An address merely recorded, proven by nobody, is free.
    expect(await usernameTaken('ann@gmail.test', 'bob')).toBe(false);
  });
});

describe('an administrator’s word', () => {
  it('proves the address the person has, once', async () => {
    expect(await vouchForEmail('ann', NOW)).toBe('verified');
    expect(await vouchForEmail('ann', NOW)).toBe('already');
    expect(await vouchForEmail('nobody', NOW)).toBe('missing');
  });

  it('is undone when the person’s address changes at a later sign-in', async () => {
    await vouchForEmail('ann', NOW);
    await person('ann', 'ANN@gmail.test');
    expect(await emailStatus('ann')).toMatchObject({ verified: true });
    await person('ann', 'ann@elsewhere.test');
    expect(await emailStatus('ann')).toMatchObject({ verified: false });
  });
});
