import { Kysely, sql } from 'kysely';

/**
 * Which build made a sandbox.
 *
 * A sandbox takes its image and its environment once, when it is made,
 * and keeps both through every suspend and resume. After an upgrade the
 * ones made before it still run the old release with the old settings
 * (a log shipping key that has since changed, for one) until they have
 * been idle for a day. `build` is the orchestrator's commit at the time
 * it made the sandbox, so the orchestrator can tell those apart and
 * evict them: archived, removed, and made again from its own release on
 * the scope's next call. Null for a sandbox made before this column, and
 * for one made by an orchestrator that does not know its commit.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sandboxes ADD COLUMN build TEXT`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE sandboxes DROP COLUMN IF EXISTS build`.execute(db);
}
