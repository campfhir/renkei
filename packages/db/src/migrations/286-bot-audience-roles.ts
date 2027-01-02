import { Kysely, sql } from 'kysely';

/**
 * A bot the organization owns is opened to roles, not to the identity
 * provider's groups.
 *
 * Roles are Renkei's own (278) and a person holds them whichever way
 * they sign in; a group is something only the organization's provider
 * says, so a person who signs in another way was in none. `role_ids`
 * holds the ids of the roles whose holders may ask the bot, beside the
 * people named in `subjects`.
 *
 * `idp_groups` (233) stays where it is and nothing reads it: a group
 * names no role, so an audience given by group is given again by role.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE agents ADD COLUMN role_ids text[] NOT NULL DEFAULT '{}'`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE agents DROP COLUMN role_ids`.execute(db);
}
