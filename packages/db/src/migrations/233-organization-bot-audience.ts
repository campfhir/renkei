import { Kysely, sql } from 'kysely';

/**
 * Who a bot the organization owns is open to.
 *
 * A person's bot is theirs, and they share it person by person
 * (`agent_access_grants`). A bot the organization owns has no person
 * behind it: its `owner_subject` is `org:bots`, any admin may change it,
 * and the admin says who may ask it, by name or by a group the identity
 * provider puts people in, the way an organization's connector account
 * is opened (231):
 *
 *   - `subjects`: the people who may ask it.
 *   - `idp_groups`: the groups whose members may.
 *
 * Both empty is nobody but the admins. A person's own bot leaves both
 * empty and nothing reads them.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE agents
      ADD COLUMN subjects text[] NOT NULL DEFAULT '{}',
      ADD COLUMN idp_groups text[] NOT NULL DEFAULT '{}'
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE agents DROP COLUMN subjects, DROP COLUMN idp_groups`.execute(db);
}
