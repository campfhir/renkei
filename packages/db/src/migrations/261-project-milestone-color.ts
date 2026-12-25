import { type Kysely, sql } from 'kysely';

/**
 * A milestone can be given a colour, for the timeline. `color` is which
 * of the twenty phase colours it takes, counted from 0; null while nobody
 * has picked one, and the timeline then gives it one by its place in the
 * plan.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE project_milestones
      ADD COLUMN color smallint CHECK (color BETWEEN 0 AND 19)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE project_milestones DROP COLUMN color`.execute(db);
}
