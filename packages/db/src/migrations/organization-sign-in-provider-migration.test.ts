/**
 * Migration 277 on a deployment from before it: the organization's
 * identity provider, the row nobody can sign in without, arrives among
 * the sign-in providers as it was, and goes back as it was. Only the
 * database can show this, so it runs here on the package's own
 * connection: a test database taken back to before the migration,
 * filled, and migrated again.
 */

import { Kysely, PostgresDialect, sql } from 'kysely';
import { Pool } from 'pg';
import { createTestDatabase, type TestDatabase } from '../testing/database';
import { databaseUrl } from '../testing/template';
import { down, up } from './277-organization-sign-in-provider';
import { down as beforeRolesWereGivenHere } from './289-roles-are-given-in-renkei';

describe("migration 277: the organization's provider becomes a sign-in provider", () => {
  let database: TestDatabase;
  let pool: Pool;
  let db: Kysely<unknown>;

  const providers = async () =>
    (
      await sql<Record<string, unknown>>`
        SELECT provider, client_id, client_secret, enabled, issuer, role_claim,
               operator_idp_value, user_idp_value, groups_claim
        FROM sign_in_providers ORDER BY provider
      `.execute(db)
    ).rows;

  beforeAll(async () => {
    database = await createTestDatabase({ register: false });
    pool = new Pool({ connectionString: databaseUrl(database.name), max: 2 });
    db = new Kysely<unknown>({ dialect: new PostgresDialect({ pool }) });
    // The role claim the provider carried then went in migration 289.
    await beforeRolesWereGivenHere(db);
    await down(db);

    await sql`
      INSERT INTO oidc_config
        (id, issuer, client_id, client_secret, role_claim, operator_idp_value,
         user_idp_value, groups_claim)
      VALUES
        ('00000000-0000-4000-8000-000000000001', 'https://idp.example.test/v2.0', 'renkei',
         'sealed-org-secret', 'roles', 'ops', NULL, 'groups')
    `.execute(db);
    await sql`
      INSERT INTO sign_in_providers (provider, client_id, client_secret, enabled)
      VALUES ('google', 'g-client', 'sealed-google-secret', false)
    `.execute(db);
    await up(db);
  });

  afterAll(async () => {
    await db.destroy();
    await database.dispose();
  });

  it('carries the provider across with its secret as sealed and its claims, switched on', async () => {
    expect(await providers()).toEqual([
      {
        provider: 'google',
        client_id: 'g-client',
        client_secret: 'sealed-google-secret',
        enabled: false,
        issuer: null,
        role_claim: null,
        operator_idp_value: null,
        user_idp_value: null,
        groups_claim: null,
      },
      {
        provider: 'organization',
        client_id: 'renkei',
        client_secret: 'sealed-org-secret',
        enabled: true,
        issuer: 'https://idp.example.test/v2.0',
        role_claim: 'roles',
        operator_idp_value: 'ops',
        user_idp_value: null,
        groups_claim: 'groups',
      },
    ]);
  });

  it('leaves no second place to read the provider from', async () => {
    const table = await sql<{ name: string | null }>`
      SELECT to_regclass('oidc_config')::text AS name
    `.execute(db);
    expect(table.rows[0].name).toBeNull();
  });

  it('holds that only the organization has an address of its own', async () => {
    await expect(
      sql`UPDATE sign_in_providers SET issuer = 'https://x.test' WHERE provider = 'google'`.execute(
        db
      )
    ).rejects.toThrow(/sign_in_providers_organization_issuer/);
    await expect(
      sql`UPDATE sign_in_providers SET issuer = NULL WHERE provider = 'organization'`.execute(db)
    ).rejects.toThrow(/sign_in_providers_organization_issuer/);
  });

  it('goes back as it was', async () => {
    await down(db);
    const back = await sql<Record<string, unknown>>`
      SELECT issuer, client_id, client_secret, role_claim, operator_idp_value,
             user_idp_value, groups_claim FROM oidc_config
    `.execute(db);
    expect(back.rows).toEqual([
      {
        issuer: 'https://idp.example.test/v2.0',
        client_id: 'renkei',
        client_secret: 'sealed-org-secret',
        role_claim: 'roles',
        operator_idp_value: 'ops',
        user_idp_value: null,
        groups_claim: 'groups',
      },
    ]);
    const left = await sql<{ provider: string }>`SELECT provider FROM sign_in_providers`.execute(
      db
    );
    expect(left.rows).toEqual([{ provider: 'google' }]);
    await up(db);
    expect((await providers()).map((row) => row.provider)).toEqual(['google', 'organization']);
  });
});
