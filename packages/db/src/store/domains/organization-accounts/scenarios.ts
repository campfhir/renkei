import type { Scenario } from '../../domain';
import type { DataStore } from '../../types';

const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';
const C = '33333333-3333-4333-8333-333333333333';
const AT = new Date(Date.UTC(2026, 0, 1));

const fixture = {
  organization_accounts: [
    {
      id: A,
      product: 'jira',
      name: 'service desk',
      ceiling: 'write',
      subjects: ['grace', 'ada'],
      idp_groups: ['Support'],
      provider: 'atlassian',
      provider_account_id: 'svc-1',
      created_by: 'ada',
      created_at: AT,
      updated_at: AT,
    },
    {
      id: B,
      product: 'jira',
      name: 'Reporting',
      created_by: 'ada',
      created_at: AT,
      updated_at: AT,
    },
    {
      id: C,
      product: 'confluence',
      name: 'Wiki reader',
      idp_groups: ['Everyone'],
      created_by: 'ada',
      created_at: AT,
      updated_at: AT,
    },
  ],
};

/** A row without what the database stamps, so the answer is the same every run. */
function plain<T extends { updatedAt: Date; createdAt: Date; id: string }>(row: T | null) {
  if (!row) return null;
  const { updatedAt: _updatedAt, createdAt: _createdAt, id: _id, ...rest } = row;
  return rest;
}

export const organizationAccountScenarios: Scenario<DataStore>[] = [
  {
    method: 'organizationAccounts.list',
    name: 'by product, then name with case ignored',
    fixture,
    run: async (store) => store.organizationAccounts.list(),
  },
  {
    method: 'organizationAccounts.listForProduct',
    name: 'one product’s, by name; none for a product without any',
    fixture,
    run: async (store) => ({
      jira: (await store.organizationAccounts.listForProduct('jira')).map((row) => row.name),
      salesforce: await store.organizationAccounts.listForProduct('salesforce'),
    }),
  },
  {
    method: 'organizationAccounts.get',
    name: 'one by id, or null',
    fixture,
    run: async (store) => [
      await store.organizationAccounts.get(A),
      await store.organizationAccounts.get('99999999-9999-4999-8999-999999999999'),
    ],
  },
  {
    method: 'organizationAccounts.create',
    name: 'starts signed out; lists are stored sorted and without repeats; a taken name is refused',
    fixture,
    run: async (store) => {
      const id = await store.organizationAccounts.create({
        product: 'salesforce',
        connectorKey: 'production',
        name: 'Sales robot',
        ceiling: 'read',
        subjects: ['linus', 'ada', 'linus'],
        groups: ['Sales'],
        createdBy: 'ada',
      });
      const taken = await store.organizationAccounts
        .create({
          product: 'jira',
          connectorKey: null,
          name: 'SERVICE DESK',
          ceiling: 'read',
          subjects: [],
          groups: [],
          createdBy: 'ada',
        })
        .then(
          () => 'created',
          (error: unknown) =>
            typeof error === 'object' && error !== null && 'code' in error ? error.code : 'error'
        );
      return { created: plain(await store.organizationAccounts.get(id)), taken };
    },
  },
  {
    method: 'organizationAccounts.create',
    name: 'a SharePoint account, which names no org',
    fixture,
    run: async (store) => {
      const id = await store.organizationAccounts.create({
        product: 'sharepoint',
        connectorKey: null,
        name: 'Intranet uploader',
        ceiling: 'write',
        subjects: [],
        groups: ['Communications'],
        createdBy: 'ada',
      });
      return {
        created: plain(await store.organizationAccounts.get(id)),
        listed: (await store.organizationAccounts.listForProduct('sharepoint')).map(
          (row) => row.name
        ),
      };
    },
  },
  {
    method: 'organizationAccounts.update',
    name: 'changes what the patch names and nothing else; false for an unknown id',
    fixture,
    run: async (store) => {
      const changed = await store.organizationAccounts.update(A, {
        ceiling: 'read',
        subjects: ['linus'],
      });
      const unknown = await store.organizationAccounts.update(
        '99999999-9999-4999-8999-999999999999',
        { name: 'x' }
      );
      const after = await store.organizationAccounts.get(A);
      return { changed, unknown, after: plain(after), touched: after && after.updatedAt > AT };
    },
  },
  {
    method: 'organizationAccounts.setGrant',
    name: 'records the sign-in, and the sign-out',
    fixture,
    run: async (store) => {
      const signedIn = await store.organizationAccounts.setGrant(B, 'atlassian', 'svc-2');
      const afterIn = plain(await store.organizationAccounts.get(B));
      const signedOut = await store.organizationAccounts.setGrant(B, null, null);
      const afterOut = plain(await store.organizationAccounts.get(B));
      return { signedIn, afterIn, signedOut, afterOut };
    },
  },
  {
    method: 'organizationAccounts.delete',
    name: 'removes one and leaves the rest',
    fixture,
    run: async (store) => ({
      deleted: await store.organizationAccounts.delete(A),
      again: await store.organizationAccounts.delete(A),
      left: (await store.organizationAccounts.list()).map((row) => row.name),
    }),
  },
];
