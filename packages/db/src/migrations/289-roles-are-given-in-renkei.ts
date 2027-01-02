import { Kysely, sql } from 'kysely';

/**
 * Roles are given in Renkei and nowhere else.
 *
 * The organization's identity provider gave the two built-in roles by a
 * claim at each sign-in (`person_roles.from_idp`, and the claim and its
 * two values on the organization's sign-in provider). Every role is now
 * given by an administrator, or by the default the organization sets for
 * each way of signing in, so the mapping goes: a role the provider gave
 * becomes one the person simply holds, and the claim, its values and the
 * older `oidc_role_mappings` table are dropped. The groups claim stays;
 * connectors are opened by it.
 *
 * Administrator is the one role the app knows by name: it holds
 * everything and cannot be changed or removed. User and Project guest
 * become ordinary roles (`builtin` null), edited and removed like any.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    INSERT INTO person_roles (subject, role_id, from_idp, given_by, given_at)
    SELECT subject, role_id, false, NULL, given_at FROM person_roles WHERE from_idp
    ON CONFLICT DO NOTHING
  `.execute(db);
  await sql`DELETE FROM person_roles WHERE from_idp`.execute(db);
  await sql`
    ALTER TABLE person_roles
      DROP CONSTRAINT person_roles_pkey,
      DROP COLUMN from_idp,
      ADD CONSTRAINT person_roles_pkey PRIMARY KEY (subject, role_id)
  `.execute(db);

  await sql`UPDATE roles SET builtin = NULL WHERE builtin <> 'administrator'`.execute(db);

  await sql`
    ALTER TABLE sign_in_providers
      DROP COLUMN role_claim,
      DROP COLUMN operator_idp_value,
      DROP COLUMN user_idp_value
  `.execute(db);
  await sql`DROP TABLE IF EXISTS oidc_role_mappings`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`
    CREATE TABLE IF NOT EXISTS oidc_role_mappings (
      id uuid PRIMARY KEY,
      idp_role text NOT NULL UNIQUE,
      renkei_role text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT NOW()
    )
  `.execute(db);
  await sql`
    ALTER TABLE sign_in_providers
      ADD COLUMN role_claim text,
      ADD COLUMN operator_idp_value text,
      ADD COLUMN user_idp_value text
  `.execute(db);
  await sql`
    UPDATE roles SET builtin = 'user' WHERE id = '00000000-0000-4000-8000-0000000000a2'
  `.execute(db);
  await sql`
    ALTER TABLE person_roles
      DROP CONSTRAINT person_roles_pkey,
      ADD COLUMN from_idp boolean NOT NULL DEFAULT false,
      ADD CONSTRAINT person_roles_pkey PRIMARY KEY (subject, role_id, from_idp)
  `.execute(db);
}
