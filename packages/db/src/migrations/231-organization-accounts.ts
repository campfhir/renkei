import { Kysely, sql } from 'kysely';

/**
 * A connector account that is the organization's: a service account an
 * admin signs in once, for the people and groups the admin names.
 *
 * Until now every connection to Jira, Confluence or Salesforce was one
 * person's own. An organization account is a row here plus a grant in
 * `provider_grants` held by `org:account:<id>` instead of a person, its
 * tokens sealed under the organization's key (230). A product may have
 * several, so that one can read and another may change things:
 *
 *   - `product`: which connector it is an account of ('jira', 'jsm',
 *     'confluence', 'salesforce'); `connector_key` names the Salesforce
 *     org for that product and is null for the others.
 *   - `ceiling`: the most anything may do through it, whatever the bot
 *     using it is allowed: 'read', or 'write' (may make changes).
 *   - `subjects` and `idp_groups`: who may use it. A person on the list,
 *     or in one of the groups, and nobody else; both empty is nobody.
 *   - `provider` and `provider_account_id`: the grant once the admin has
 *     signed the service account in; null until then.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE organization_accounts (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      product text NOT NULL
        CONSTRAINT organization_accounts_product_check
          CHECK (product IN ('jira', 'jsm', 'confluence', 'salesforce')),
      connector_key text,
      name text NOT NULL,
      ceiling text NOT NULL DEFAULT 'read'
        CONSTRAINT organization_accounts_ceiling_check CHECK (ceiling IN ('read', 'write')),
      subjects text[] NOT NULL DEFAULT '{}',
      idp_groups text[] NOT NULL DEFAULT '{}',
      provider text,
      provider_account_id text,
      created_by text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT NOW(),
      updated_at timestamptz NOT NULL DEFAULT NOW()
    )
  `.execute(db);
  await sql`
    CREATE UNIQUE INDEX organization_accounts_name
      ON organization_accounts (product, lower(name))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM provider_grants WHERE subject LIKE 'org:account:%'`.execute(db);
  await sql`DROP TABLE organization_accounts`.execute(db);
}
