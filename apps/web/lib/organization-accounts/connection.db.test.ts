/**
 * Which connection a person's work goes through, on a real database: their
 * own first, the organization's account only as the fallback, and only for
 * the people the admin named — the bot's owner and, when a colleague asked
 * a shared bot, that colleague too.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { ATLASSIAN } from '@renkei/provider-grants';
import {
  accountChoicesFor,
  connectionFor,
  organizationConnectionFor,
  readsOnly,
} from './connection';
import { ORGANIZATION_GRANT_SUBJECT, accountKey } from './rules';

describe('the connection a person’s work goes through', () => {
  useTestDataStore();

  const grant = (accountId: string, subject: string) =>
    getDataStore().providerGrants.upsertSealed(ATLASSIAN, {
      accountId,
      clientId: 'client',
      displayName: accountId,
      subject,
      encryptedAccessToken: 'sealed',
      encryptedRefreshToken: 'sealed',
      keepStoredRefreshToken: false,
      expiresAt: new Date(Date.now() + 3600_000),
      requestedScopes: ['read:jira-work', 'write:jira-work'],
      grantedScopes: null,
      metadata: {},
    });

  const person = (subject: string, idpGroups: string[] = []) =>
    getDataStore().identities.upsert({
      subject,
      email: `${subject}@example.com`,
      displayName: subject,
      idpGroups,
    });

  /** An organization account of Jira, signed in as the service account `robot`. */
  const account = async (
    name: string,
    open: { subjects?: string[]; roleIds?: string[] },
    ceiling: 'read' | 'write' = 'read',
    serviceAccount = 'robot'
  ) => {
    const store = getDataStore();
    const id = await store.organizationAccounts.create({
      product: 'jira',
      connectorKey: null,
      name,
      ceiling,
      subjects: open.subjects ?? [],
      roleIds: open.roleIds ?? [],
      createdBy: 'admin',
    });
    await grant(serviceAccount, ORGANIZATION_GRANT_SUBJECT);
    await store.organizationAccounts.setGrant(id, ATLASSIAN, serviceAccount);
    return id;
  };

  it('a person’s own connection comes first, whatever the organization holds', async () => {
    await person('ada');
    await grant('ada-jira', 'ada');
    await account('Robot', { subjects: ['ada'] });

    const connection = await connectionFor('jira', { subject: 'ada' });
    expect(connection?.row.provider_account_id).toBe('ada-jira');
    expect(connection?.organization).toBeNull();
    expect(readsOnly(connection)).toBe(false);
  });

  it('a person with none of their own goes through the account opened to them', async () => {
    await person('ada');
    const id = await account('Robot', { subjects: ['ada'] });

    const connection = await connectionFor('jira', { subject: 'ada' });
    expect(connection?.row.provider_account_id).toBe('robot');
    expect(connection?.organization).toEqual({ id, name: 'Robot', ceiling: 'read' });
    expect(readsOnly(connection)).toBe(true);
  });

  it('a role the admin named opens it to whoever holds it', async () => {
    await person('ada');
    await person('bo');
    const store = getDataStore().roles;
    const at = new Date();
    const desk = randomUUID();
    const finance = randomUUID();
    await store.create({ id: desk, name: `Desk ${desk}`, permissions: [], by: 'admin', at });
    await store.create({
      id: finance,
      name: `Finance ${finance}`,
      permissions: [],
      by: 'admin',
      at,
    });
    await store.give({ subject: 'ada', roleIds: [desk], by: 'admin', at });
    await store.give({ subject: 'bo', roleIds: [finance], by: 'admin', at });
    await account('Robot', { roleIds: [desk] }, 'write');

    const ada = await connectionFor('jira', { subject: 'ada' });
    expect(ada?.organization?.name).toBe('Robot');
    expect(readsOnly(ada)).toBe(false);
    expect(await connectionFor('jira', { subject: 'bo' })).toBeUndefined();
  });

  it('nobody named is nobody, and an account not signed in yet is no connection', async () => {
    await person('ada');
    await account('Robot', {});
    await getDataStore().organizationAccounts.create({
      product: 'jira',
      connectorKey: null,
      name: 'Not signed in',
      ceiling: 'write',
      subjects: ['ada'],
      roleIds: [],
      createdBy: 'admin',
    });

    expect(await connectionFor('jira', { subject: 'ada' })).toBeUndefined();
  });

  it('a shared bot uses an account only when whoever asked may use it too', async () => {
    await person('ada');
    await person('bo');
    await person('cy');
    await account('Robot', { subjects: ['ada', 'cy'] });

    const forOwner = await organizationConnectionFor('jira', { subject: 'ada' });
    const forCy = await organizationConnectionFor('jira', { subject: 'ada', askedBy: 'cy' });
    const forBo = await organizationConnectionFor('jira', { subject: 'ada', askedBy: 'bo' });
    expect(forOwner?.organization?.name).toBe('Robot');
    expect(forCy?.organization?.name).toBe('Robot');
    expect(forBo).toBeUndefined();
  });

  it('the organization’s bot works for whoever asked it, and for the organization when nobody did', async () => {
    await person('ada');
    await person('bo');
    await account('Robot', { subjects: ['ada'] });

    const onASchedule = await organizationConnectionFor('jira', { subject: 'org:bots' });
    const forAda = await organizationConnectionFor('jira', { subject: 'org:bots', askedBy: 'ada' });
    const forBo = await organizationConnectionFor('jira', { subject: 'org:bots', askedBy: 'bo' });
    expect(onASchedule?.organization?.name).toBe('Robot');
    expect(forAda?.organization?.name).toBe('Robot');
    expect(forBo).toBeUndefined();
  });

  it('with several open, it is one open to both that can do the most', async () => {
    await person('ada');
    await person('cy');
    await account('A reader', { subjects: ['ada'] }, 'read', 'reader');
    await account('B writer', { subjects: ['ada', 'cy'] }, 'write', 'writer');

    const own = await organizationConnectionFor('jira', { subject: 'ada' });
    const asked = await organizationConnectionFor('jira', { subject: 'ada', askedBy: 'cy' });
    expect(own?.organization?.name).toBe('B writer');
    expect(asked?.organization?.name).toBe('B writer');
  });

  it('a bot kept to one account goes through that one, and the builder is offered both', async () => {
    await person('ada');
    const reader = await account('A reader', { subjects: ['ada'] }, 'read', 'reader');
    await account('B writer', { subjects: ['ada'] }, 'write', 'writer');

    const kept = await organizationConnectionFor('jira', {
      subject: 'ada',
      only: [accountKey('jira', reader)],
    });
    expect(kept?.organization?.name).toBe('A reader');
    expect(readsOnly(kept)).toBe(true);
    expect((await accountChoicesFor('ada')).jira.map((choice) => choice.label)).toEqual([
      'A reader (organization account, read only)',
      'B writer (organization account, may make changes)',
    ]);

    // Once they connect Jira themselves there is nothing to choose: their own is used.
    await grant('ada-jira', 'ada');
    expect(await accountChoicesFor('ada')).toEqual({});
  });
});
