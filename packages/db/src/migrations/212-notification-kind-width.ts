import { Kysely, sql } from 'kysely';

/**
 * A notification's kind is no longer cut off at sixteen characters.
 *
 * `agent_notifications.kind` was varchar(16), sized for the first kinds
 * ('run_finished', 'act'). Kinds written since are longer —
 * 'deployment_failed', 'deployment_succeeded', 'artifact_transferred',
 * 'fabric_definition_ready' — and Postgres refused each of those rows
 * ("value too long for type character varying(16)"), so the person was
 * never told. The column takes 64 now, like `connector` and `entity`
 * beside it. Widening a varchar rewrites nothing.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('agent_notifications')
    .alterColumn('kind', (col) => col.setDataType('varchar(64)'))
    .execute();
}

/** Rows with a longer kind could not have been written before, so they go. */
export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM agent_notifications WHERE char_length(kind) > 16`.execute(db);
  await db.schema
    .alterTable('agent_notifications')
    .alterColumn('kind', (col) => col.setDataType('varchar(16)'))
    .execute();
}
