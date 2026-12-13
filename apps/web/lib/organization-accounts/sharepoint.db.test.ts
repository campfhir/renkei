/**
 * SharePoint through the organization's accounts, on a real database. It
 * rides the one Microsoft grant with Outlook, so "connected it
 * themselves" means that grant carries SharePoint's scopes, and the
 * organization's grant is taken to carry SharePoint alone, within the
 * account's ceiling, whatever Microsoft put in the token.
 */

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { MICROSOFT } from '@renkei/provider-grants';
import {
  connectionFor,
  organizationAccountMayChange,
  ownConnection,
  readsOnly,
} from './connection';
import { ORGANIZATION_GRANT_SUBJECT } from './rules';

const maybe = process.env.DATABASE_URL ? describe : describe.skip;

maybe('SharePoint through the organization’s accounts', () => {
  useTestDataStore();

  const grant = (
    accountId: string,
    subject: string,
    requestedScopes: string[],
    grantedScopes: string[] | null = null
  ) =>
    getDataStore().providerGrants.upsertSealed(MICROSOFT, {
      accountId,
      clientId: 'client',
      displayName: accountId,
      subject,
      encryptedAccessToken: 'sealed',
      encryptedRefreshToken: 'sealed',
      keepStoredRefreshToken: false,
      expiresAt: new Date(Date.now() + 3600_000),
      requestedScopes,
      grantedScopes,
      metadata: { upn: `${accountId}@example.com` },
    });

  const person = (subject: string, idpGroups: string[] = []) =>
    getDataStore().identities.upsert({
      subject,
      email: `${subject}@example.com`,
      displayName: subject,
      idpGroups,
    });

  const account = async (
    name: string,
    subjects: string[],
    ceiling: 'read' | 'write',
    scopes: { requested: string[]; granted?: string[] | null },
    serviceAccount = 'intranet-robot'
  ) => {
    const store = getDataStore();
    const id = await store.organizationAccounts.create({
      product: 'sharepoint',
      connectorKey: null,
      name,
      ceiling,
      subjects,
      groups: [],
      createdBy: 'admin',
    });
    await grant(
      serviceAccount,
      ORGANIZATION_GRANT_SUBJECT,
      scopes.requested,
      scopes.granted ?? null
    );
    await store.organizationAccounts.setGrant(id, MICROSOFT, serviceAccount);
    return id;
  };

  const writing = ['openid', 'offline_access', 'Sites.Read.All', 'Sites.ReadWrite.All'];

  it('someone who connected Microsoft for mail alone has no SharePoint of their own, and gets the organization’s', async () => {
    await person('ada');
    await grant('ada-ms', 'ada', ['openid', 'Mail.Read']);
    await account('Intranet', ['ada'], 'write', { requested: writing });

    expect(await ownConnection('sharepoint', 'ada')).toBeUndefined();
    const connection = await connectionFor('sharepoint', { subject: 'ada' });
    expect(connection?.organization?.name).toBe('Intranet');
    expect(connection?.row.provider_account_id).toBe('intranet-robot');
  });

  it('someone whose own Microsoft connection carries SharePoint keeps their own', async () => {
    await person('grace');
    await grant('grace-ms', 'grace', ['openid', 'Mail.Read', 'Sites.Read.All']);
    await account('Intranet', ['grace'], 'write', { requested: writing });

    const connection = await connectionFor('sharepoint', { subject: 'grace' });
    expect(connection?.organization).toBeNull();
    expect(connection?.row.provider_account_id).toBe('grace-ms');
  });

  it('takes the organization’s grant to carry SharePoint alone, within its ceiling, whatever the token says', async () => {
    await person('linus');
    await account('Reader', ['linus'], 'read', {
      requested: ['openid', 'Sites.Read.All'],
      granted: [
        'openid',
        'Mail.Read',
        'Files.ReadWrite.All',
        'Sites.Read.All',
        'Sites.ReadWrite.All',
      ],
    });

    const connection = await connectionFor('sharepoint', { subject: 'linus' });
    expect(connection?.row.granted_scopes).toEqual(['Sites.Read.All']);
    expect(readsOnly(connection)).toBe(true);
  });

  it('lets a later upload through only while the account still may make changes for everyone it is for', async () => {
    await person('ada');
    await person('grace');
    const id = await account('Intranet', ['ada'], 'write', { requested: writing });

    expect(
      await organizationAccountMayChange('sharepoint', 'intranet-robot', { subject: 'ada' })
    ).toBe(true);
    // A colleague off the list asked the bot: not through this account.
    expect(
      await organizationAccountMayChange('sharepoint', 'intranet-robot', {
        subject: 'ada',
        askedBy: 'grace',
      })
    ).toBe(false);

    await getDataStore().organizationAccounts.update(id, { ceiling: 'read' });
    expect(
      await organizationAccountMayChange('sharepoint', 'intranet-robot', { subject: 'ada' })
    ).toBe(false);
  });
});
