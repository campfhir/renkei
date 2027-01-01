import { Kysely, sql } from 'kysely';

/**
 * The organization's own identity provider becomes one of its sign-in
 * providers: `oidc_config`'s one row moves into `sign_in_providers` as
 * the provider `organization`, and the table goes.
 *
 * What only that provider has comes with it as columns the others leave
 * empty: the issuer it is reached at (Microsoft, Google and GitHub are
 * where they are), and the claims that give its people roles and groups.
 * Its client secret moves as it is sealed; it opens as it did before
 * (packages/user-keys/src/rewrap.ts names how each row's is bound).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('sign_in_providers')
    .addColumn('issuer', 'text')
    .addColumn('role_claim', 'text')
    .addColumn('operator_idp_value', 'text')
    .addColumn('user_idp_value', 'text')
    .addColumn('groups_claim', 'text')
    .execute();

  await sql`
    INSERT INTO sign_in_providers
      (provider, client_id, client_secret, enabled, issuer, role_claim,
       operator_idp_value, user_idp_value, groups_claim, created_at, updated_at)
    SELECT 'organization', client_id, client_secret, true, issuer, role_claim,
           operator_idp_value, user_idp_value, groups_claim, created_at, created_at
    FROM oidc_config
  `.execute(db);

  // The organization's provider is the one with an address of its own.
  await sql`
    ALTER TABLE sign_in_providers
    ADD CONSTRAINT sign_in_providers_organization_issuer
    CHECK ((provider = 'organization') = (issuer IS NOT NULL))
  `.execute(db);

  await db.schema.dropTable('oidc_config').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('oidc_config')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('issuer', 'varchar(255)', (col) => col.notNull())
    .addColumn('client_id', 'varchar(255)', (col) => col.notNull())
    .addColumn('client_secret', 'text', (col) => col.notNull())
    .addColumn('role_claim', 'varchar(255)')
    .addColumn('operator_idp_value', 'varchar(255)')
    .addColumn('user_idp_value', 'varchar(255)')
    .addColumn('groups_claim', 'varchar(255)')
    .addColumn('created_at', 'timestamp', (col) => col.notNull().defaultTo(sql`NOW()`))
    .execute();
  await sql`CREATE UNIQUE INDEX oidc_config_single ON oidc_config ((true))`.execute(db);
  await sql`
    INSERT INTO oidc_config
      (id, issuer, client_id, client_secret, role_claim, operator_idp_value,
       user_idp_value, groups_claim, created_at)
    SELECT gen_random_uuid(), issuer, client_id, client_secret, role_claim,
           operator_idp_value, user_idp_value, groups_claim, created_at
    FROM sign_in_providers WHERE provider = 'organization'
  `.execute(db);

  await sql`DELETE FROM sign_in_providers WHERE provider = 'organization'`.execute(db);
  await sql`
    ALTER TABLE sign_in_providers DROP CONSTRAINT sign_in_providers_organization_issuer
  `.execute(db);
  await db.schema
    .alterTable('sign_in_providers')
    .dropColumn('issuer')
    .dropColumn('role_claim')
    .dropColumn('operator_idp_value')
    .dropColumn('user_idp_value')
    .dropColumn('groups_claim')
    .execute();
}
