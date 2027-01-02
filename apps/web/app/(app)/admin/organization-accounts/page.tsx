import React from 'react';
import { redirect } from 'next/navigation';
import { getDataStore } from '@renkei/db';
import { checkAccess, ROLE_OPERATOR } from '@/lib/access';
import { listOrganizationAccounts } from '@/lib/organization-accounts/accounts';
import { listSalesforceConnectors } from '@/lib/salesforce-app';
import AccountsClient from './accounts-client';

/**
 * The organization's own connector accounts (lib/organization-accounts):
 * service accounts an admin signs in once, for the people and roles the
 * admin names. A bot whose owner has not connected the product themselves
 * works through one of these, and never does more than its ceiling.
 */
export default async function OrganizationAccountsPage({
  searchParams,
}: {
  searchParams: Promise<{ problem?: string }>;
}): Promise<React.ReactNode> {
  if (!(await checkAccess([ROLE_OPERATOR]))) {
    redirect(`/admin`);
  }
  const { problem } = await searchParams;
  const accounts = await listOrganizationAccounts();
  const identities = await getDataStore().identities.list();
  const roles = await getDataStore().roles.list();
  const orgs = (await listSalesforceConnectors()).filter((org) => org.enabled);

  return (
    <div className="max-w-4xl">
      <h1 className="mb-1 text-xl font-bold">Organization accounts</h1>
      <p className="mb-6 text-sm text-gray-600 dark:text-gray-400">
        Service accounts the organization signs in once, for bots whose owner has not connected the
        product themselves. You choose who can use each one and the most a bot can do through it. A
        person&rsquo;s own account always comes first.
      </p>
      <AccountsClient
        initialAccounts={accounts.map((account) => ({
          id: account.id,
          product: account.product,
          connectorKey: account.connectorKey,
          name: account.name,
          ceiling: account.ceiling,
          subjects: account.subjects,
          roleIds: account.roleIds,
          connectedAs: account.connectedAs,
        }))}
        people={identities.map((identity) => ({
          subject: identity.subject,
          email: identity.email,
          displayName: identity.displayName,
        }))}
        roles={roles.map((role) => ({ id: role.id, name: role.name }))}
        orgs={orgs.map((org) => ({ key: org.key, name: org.name }))}
        problem={problem ?? null}
      />
    </div>
  );
}
