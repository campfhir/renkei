import { type Kysely, sql } from 'kysely';

/**
 * A deliverable can be blocked: a status of its own, with what is in the
 * way (`blocked_reason`, sealed by the application under the project's
 * key like its other notes). And a posted update can be corrected:
 * `edited_at` says when it last was.
 */

const STATUSES = sql`('not_started', 'in_progress', 'blocked', 'in_review', 'done')`;
const STATUSES_BEFORE = sql`('not_started', 'in_progress', 'in_review', 'done')`;

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE project_deliverables
      DROP CONSTRAINT project_deliverables_status_check,
      ADD CONSTRAINT project_deliverables_status_check CHECK (status IN ${STATUSES}),
      ADD COLUMN blocked_reason text
  `.execute(db);
  await db.schema.alterTable('project_updates').addColumn('edited_at', 'timestamptz').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('project_updates').dropColumn('edited_at').execute();
  await sql`UPDATE project_deliverables SET status = 'in_progress' WHERE status = 'blocked'`.execute(
    db
  );
  await sql`
    ALTER TABLE project_deliverables
      DROP CONSTRAINT project_deliverables_status_check,
      ADD CONSTRAINT project_deliverables_status_check CHECK (status IN ${STATUSES_BEFORE}),
      DROP COLUMN blocked_reason
  `.execute(db);
}
