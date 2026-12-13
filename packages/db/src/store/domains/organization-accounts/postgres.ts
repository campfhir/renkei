import { sql, type Kysely, type Selectable } from 'kysely';
import type { DB, OrganizationAccounts } from '../../../db.types';
import type {
  OrganizationAccountCeiling,
  OrganizationAccountProduct,
  OrganizationAccountRecord,
  OrganizationAccountStore,
} from './types';

function productOf(value: string): OrganizationAccountProduct {
  return value === 'jsm' ||
    value === 'confluence' ||
    value === 'salesforce' ||
    value === 'sharepoint'
    ? value
    : 'jira';
}

function ceilingOf(value: string): OrganizationAccountCeiling {
  return value === 'write' ? 'write' : 'read';
}

function sorted(values: readonly string[]): string[] {
  return [...new Set(values)].sort();
}

function fromRow(row: Selectable<OrganizationAccounts>): OrganizationAccountRecord {
  return {
    id: row.id,
    product: productOf(row.product),
    connectorKey: row.connector_key,
    name: row.name,
    ceiling: ceilingOf(row.ceiling),
    subjects: sorted(row.subjects),
    groups: sorted(row.idp_groups),
    provider: row.provider,
    providerAccountId: row.provider_account_id,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function postgresOrganizationAccounts(db: () => Kysely<DB>): OrganizationAccountStore {
  return {
    async list() {
      const rows = await db()
        .selectFrom('organization_accounts')
        .selectAll()
        .orderBy('product')
        .orderBy(sql`lower(name)`)
        .orderBy('id')
        .execute();
      return rows.map(fromRow);
    },
    async listForProduct(product) {
      const rows = await db()
        .selectFrom('organization_accounts')
        .selectAll()
        .where('product', '=', product)
        .orderBy(sql`lower(name)`)
        .orderBy('id')
        .execute();
      return rows.map(fromRow);
    },
    async get(id) {
      const row = await db()
        .selectFrom('organization_accounts')
        .selectAll()
        .where('id', '=', id)
        .executeTakeFirst();
      return row ? fromRow(row) : null;
    },
    async create(account) {
      const row = await db()
        .insertInto('organization_accounts')
        .values({
          product: account.product,
          connector_key: account.connectorKey,
          name: account.name,
          ceiling: account.ceiling,
          subjects: sorted(account.subjects),
          idp_groups: sorted(account.groups),
          created_by: account.createdBy,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    },
    async update(id, patch) {
      const result = await db()
        .updateTable('organization_accounts')
        .set({
          ...(patch.name === undefined ? {} : { name: patch.name }),
          ...(patch.ceiling === undefined ? {} : { ceiling: patch.ceiling }),
          ...(patch.subjects === undefined ? {} : { subjects: sorted(patch.subjects) }),
          ...(patch.groups === undefined ? {} : { idp_groups: sorted(patch.groups) }),
          updated_at: sql`NOW()`,
        })
        .where('id', '=', id)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async setGrant(id, provider, providerAccountId) {
      const result = await db()
        .updateTable('organization_accounts')
        .set({ provider, provider_account_id: providerAccountId, updated_at: sql`NOW()` })
        .where('id', '=', id)
        .executeTakeFirst();
      return Number(result.numUpdatedRows) > 0;
    },
    async delete(id) {
      const result = await db()
        .deleteFrom('organization_accounts')
        .where('id', '=', id)
        .executeTakeFirst();
      return Number(result.numDeletedRows);
    },
  };
}
