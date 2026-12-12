/**
 * The organization's key against a real database (skipped without
 * DATABASE_URL): the first admin's sign-in makes it, the next admin gets
 * it through the first with nobody handing it over, it opens while any
 * one admin's key is held and for nobody when none is, and an admin who
 * leaves stops being a way in.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { revokeAutomation, shredUserKey } from './enrollment';
import {
  joinOrganizationKey,
  leaveOrganizationKey,
  openForOrganization,
  openOrganizationKey,
  organizationKeyStatus,
  sealForOrganization,
} from './organization-key';
import { openForSubject, sealForSubject } from './user-sealed';
import { withKeyRequestScope } from './request-scope';
import { setKeyVault } from './vault';
import {
  delegateTestSession,
  enrollTestPerson,
  registerTestInstance,
  type BrowserKeys,
  type TestInstance,
} from './test-support/enroll';

describe('the organization key', () => {
  useTestDataStore();

  let instance: TestInstance;
  const targets = () => [{ id: instance.id, publicKey: instance.pair.publicKey }];

  async function admin(
    name: string
  ): Promise<{ subject: string; keys: BrowserKeys; sessionId: string }> {
    const subject = `${name}-${randomUUID().slice(0, 8)}`;
    const enrolled = await enrollTestPerson({ subject, instances: targets() });
    return { subject, ...enrolled };
  }

  /** The person is gone from the app: no session, and their background window is over. */
  async function away(person: { subject: string; sessionId: string }): Promise<void> {
    await getDataStore().sessions.delete(person.sessionId);
    await revokeAutomation(person.subject);
  }

  beforeEach(async () => {
    instance = await registerTestInstance();
  });

  afterEach(() => {
    setKeyVault(null);
  });

  it('does not exist until an admin signs in, and the first admin makes it', async () => {
    expect(await openOrganizationKey()).toMatchObject({ ok: false, err: { type: 'NO_KEY' } });
    expect(await organizationKeyStatus()).toEqual({ exists: false, holders: [], available: [] });
    const ada = await admin('ada');
    expect(await joinOrganizationKey(ada.subject)).toMatchObject({ ok: true, val: 'created' });
    const opened = await openOrganizationKey();
    expect(opened.ok && opened.val.openedBy).toBe(ada.subject);
    expect(await joinOrganizationKey(ada.subject)).toMatchObject({ ok: true, val: 'held' });
  });

  it('a second admin gets the same key through the first, with the first not there', async () => {
    const ada = await admin('ada');
    await joinOrganizationKey(ada.subject);
    const first = await openOrganizationKey();
    // Ada closes her browser; her background window is what the delegate still holds.
    await getDataStore().sessions.delete(ada.sessionId);
    const grace = await admin('grace');
    expect(await joinOrganizationKey(grace.subject)).toMatchObject({ ok: true, val: 'joined' });
    await away(ada);
    const second = await openOrganizationKey();
    expect(second.ok && second.val.openedBy).toBe(grace.subject);
    expect(first.ok && second.ok && second.val.key.equals(first.val.key)).toBe(true);
    expect(await organizationKeyStatus()).toEqual({
      exists: true,
      holders: [ada.subject, grace.subject].sort(),
      available: [grace.subject],
    });
  });

  it('opens for nobody when no admin has been in the app within their window', async () => {
    const ada = await admin('ada');
    await joinOrganizationKey(ada.subject);
    const sealed = await sealForOrganization('service-account-token');
    if (!sealed.ok) throw new Error('did not seal');
    expect(sealed.val.startsWith('oenc1:')).toBe(true);
    expect(await openForOrganization(sealed.val)).toMatchObject({
      ok: true,
      val: 'service-account-token',
    });
    await away(ada);
    expect(await openOrganizationKey()).toMatchObject({ ok: false, err: { type: 'NEEDS_ADMIN' } });
    expect(await openForOrganization(sealed.val)).toMatchObject({
      ok: false,
      err: { type: 'NEEDS_ADMIN' },
    });
    // Her next sign-in is all it takes.
    await delegateTestSession({ subject: ada.subject, keys: ada.keys, instances: targets() });
    expect(await openForOrganization(sealed.val)).toMatchObject({
      ok: true,
      val: 'service-account-token',
    });
  });

  it("what an organization's bot writes goes under the organization's key, and waits for an admin without one", async () => {
    const ada = await admin('ada');
    await joinOrganizationKey(ada.subject);
    const sealed = await sealForSubject('org:bots', 'what the bot remembered');
    if (!sealed.ok) throw new Error('did not seal');
    expect(sealed.val.startsWith('oenc1:')).toBe(true);
    expect(await openForSubject('org:bots', sealed.val)).toMatchObject({
      ok: true,
      val: 'what the bot remembered',
    });
    // Nothing of the organization's is a person's own: there is no session scope.
    expect(await sealForSubject('org:bots', 'x', 'session')).toMatchObject({
      ok: false,
      err: { type: 'NEEDS_SESSION' },
    });
    // A person's value is not the organization's, whoever asks for it by that name.
    const hers = await sealForSubject(ada.subject, 'hers');
    if (!hers.ok) throw new Error('did not seal');
    expect(await openForSubject('org:bots', hers.val)).toMatchObject({
      ok: false,
      err: { type: 'DECRYPTION_ERROR' },
    });
    await away(ada);
    expect(await sealForSubject('org:bots', 'later')).toMatchObject({
      ok: false,
      err: { type: 'NEEDS_DELEGATION' },
    });
    expect(await openForSubject('org:bots', sealed.val)).toMatchObject({
      ok: false,
      err: { type: 'NEEDS_DELEGATION' },
    });
  });

  it('a new admin waits when nobody who holds the key is delegated, and joins at a later sign-in', async () => {
    const ada = await admin('ada');
    await joinOrganizationKey(ada.subject);
    await away(ada);
    const grace = await admin('grace');
    expect(await joinOrganizationKey(grace.subject)).toMatchObject({ ok: true, val: 'waiting' });
    expect(await openOrganizationKey()).toMatchObject({ ok: false, err: { type: 'NEEDS_ADMIN' } });
    await delegateTestSession({ subject: ada.subject, keys: ada.keys, instances: targets() });
    expect(await joinOrganizationKey(grace.subject)).toMatchObject({ ok: true, val: 'joined' });
  });

  it('an admin who leaves is no longer a way in, and a removed person is none either', async () => {
    const ada = await admin('ada');
    const grace = await admin('grace');
    const linus = await admin('linus');
    await joinOrganizationKey(ada.subject);
    await joinOrganizationKey(grace.subject);
    await joinOrganizationKey(linus.subject);
    expect(await leaveOrganizationKey(grace.subject)).toBe(true);
    expect(await leaveOrganizationKey(grace.subject)).toBe(false);
    await shredUserKey(linus.subject);
    expect((await organizationKeyStatus()).holders).toEqual([ada.subject]);
    await away(ada);
    expect(await openOrganizationKey()).toMatchObject({ ok: false, err: { type: 'NEEDS_ADMIN' } });
  });

  it('a key nobody holds any more is replaced, and what the old one sealed does not open', async () => {
    const ada = await admin('ada');
    await joinOrganizationKey(ada.subject);
    const sealed = await sealForOrganization('old');
    if (!sealed.ok) throw new Error('did not seal');
    await leaveOrganizationKey(ada.subject);
    const grace = await admin('grace');
    expect(await joinOrganizationKey(grace.subject)).toMatchObject({ ok: true, val: 'created' });
    expect(await openForOrganization(sealed.val)).toMatchObject({
      ok: false,
      err: { type: 'DECRYPTION_ERROR' },
    });
  });

  it('opens for a worker, which holds no session, through an admin’s background window', async () => {
    const ada = await admin('ada');
    await joinOrganizationKey(ada.subject);
    const opened = await withKeyRequestScope(
      { caller: 'agents', allowSession: false, sessionId: null },
      () => openOrganizationKey()
    );
    expect(opened.ok && opened.val.openedBy).toBe(ada.subject);
  });

  it('refuses a person with no key of their own, and a value that is not the organization’s', async () => {
    expect(await joinOrganizationKey(`nobody-${randomUUID()}`)).toMatchObject({
      ok: false,
      err: { type: 'NOT_ENROLLED' },
    });
    expect(await openForOrganization('uenc1:abc')).toMatchObject({
      ok: false,
      err: { type: 'DECRYPTION_ERROR' },
    });
  });
});
