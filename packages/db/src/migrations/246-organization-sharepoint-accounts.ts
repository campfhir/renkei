import { type Kysely, sql } from 'kysely';

/**
 * SharePoint joins the products an organization account can be an account
 * of (231). Its service account signs in to Microsoft for SharePoint
 * alone, held by `org:accounts` like the others.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE organization_accounts
      DROP CONSTRAINT organization_accounts_product_check,
      ADD CONSTRAINT organization_accounts_product_check
        CHECK (product IN ('jira', 'jsm', 'confluence', 'salesforce', 'sharepoint'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM provider_grants WHERE subject = 'org:accounts' AND provider = 'microsoft'`.execute(
    db
  );
  await sql`DELETE FROM organization_accounts WHERE product = 'sharepoint'`.execute(db);
  await sql`
    ALTER TABLE organization_accounts
      DROP CONSTRAINT organization_accounts_product_check,
      ADD CONSTRAINT organization_accounts_product_check
        CHECK (product IN ('jira', 'jsm', 'confluence', 'salesforce'))
  `.execute(db);
}
