/**
 * Salesforce through the organization's accounts, on a real database: an
 * account stands in for the org a person has not connected, with the
 * capabilities its ceiling leaves, and never beside their own connection.
 */

import { getDataStore } from '@renkei/db';
import { useTestDataStore } from '@renkei/db/testing';
import { EMPTY_POLICY, type SalesforceOrg } from '@renkei/connector-salesforce';
import { SALESFORCE } from '@renkei/provider-grants';
import { listSalesforceConnections } from '@/lib/salesforce-grants';
import { ORGANIZATION_GRANT_SUBJECT } from './rules';
import { isOrganizationConnection, withOrganizationConnections } from './salesforce';

const maybe = process.env.DATABASE_URL ? describe : describe.skip;

maybe('Salesforce through the organization’s accounts', () => {
  useTestDataStore();

  const org = (key: string): SalesforceOrg => ({
    key,
    name: key.toUpperCase(),
    host: `${key}.my.salesforce.com`,
    myDomain: `https://${key}.my.salesforce.com`,
    sandbox: key !== 'production',
    enabled: true,
    clientId: 'client',
    scopes: ['sf-records-read', 'sf-records-write', 'sf-reports'],
    policy: EMPTY_POLICY,
    productionChanges: false,
    disabledTools: [],
  });
  const orgs = [org('production'), org('uat')];

  const grant = (accountId: string, subject: string, connector: string) =>
    getDataStore().providerGrants.upsertSealed(SALESFORCE, {
      accountId,
      clientId: 'client',
      displayName: accountId,
      subject,
      encryptedAccessToken: 'sealed',
      encryptedRefreshToken: 'sealed',
      keepStoredRefreshToken: false,
      expiresAt: new Date(Date.now() + 3600_000),
      requestedScopes: ['sf-records-read', 'sf-records-write', 'sf-reports'],
      grantedScopes: null,
      metadata: {
        orgId: 'o',
        userId: 'u',
        username: `${accountId}@example.com`,
        instanceUrl: `https://${connector}.my.salesforce.com`,
        connector,
      },
    });

  const account = async (
    name: string,
    connectorKey: string,
    subjects: string[],
    ceiling: 'read' | 'write'
  ) => {
    const store = getDataStore();
    const id = await store.organizationAccounts.create({
      product: 'salesforce',
      connectorKey,
      name,
      ceiling,
      subjects,
      groups: [],
      createdBy: 'admin',
    });
    await grant(`robot-${connectorKey}`, ORGANIZATION_GRANT_SUBJECT, connectorKey);
    await store.organizationAccounts.setGrant(id, SALESFORCE, `robot-${connectorKey}`);
  };

  const connectionsFor = async (subject: string, askedBy?: string) =>
    withOrganizationConnections(
      { subject, askedBy },
      orgs,
      await listSalesforceConnections(subject, orgs)
    );

  it('stands in for the org a person has not connected, and only that one', async () => {
    await grant('ada-production', 'ada', 'production');
    await account('Production robot', 'production', ['ada'], 'write');
    await account('UAT robot', 'uat', ['ada'], 'write');

    const connections = await connectionsFor('ada');
    expect(connections.map((one) => [one.connector, one.accountId])).toEqual([
      ['production', 'ada-production'],
      ['uat', 'robot-uat'],
    ]);
    expect(
      connections.filter(isOrganizationConnection).map((one) => one.organization.name)
    ).toEqual(['UAT robot']);
  });

  it('a read-only account’s connection carries the reading capabilities alone', async () => {
    await account('UAT reader', 'uat', ['ada'], 'read');

    const [connection] = await connectionsFor('ada');
    expect(connection.requestedScopes).toEqual(['sf-records-read', 'sf-reports']);
  });

  it('is nobody’s who is not on the list, the asker of a shared bot included', async () => {
    await account('UAT robot', 'uat', ['ada', 'cy'], 'write');

    expect(await connectionsFor('bo')).toEqual([]);
    expect(await connectionsFor('ada', 'bo')).toEqual([]);
    expect((await connectionsFor('ada', 'cy')).map((one) => one.accountId)).toEqual(['robot-uat']);
  });
});
