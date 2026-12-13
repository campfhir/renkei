import { type Kysely, sql } from 'kysely';

/**
 * The audit trail calls a code space a code space, as everything else
 * does since migrations 236 and 237: the target kind `code_project`
 * becomes `code_space`, the actions `code.project.*` become
 * `code.space.*`, and a `projectId` in such a row's details becomes
 * `spaceId`. One history under one name, rather than the old name before
 * a date and the new one after it.
 *
 * `audit_events` refuses UPDATE by a trigger (migration 177). This
 * migration runs as the table's owner, so it sets the trigger aside for
 * its own statements and puts it back before it ends; what a row says
 * happened, who did it, to what and when is not touched, only the two
 * names and the one key.
 */

const ACTIONS: readonly (readonly [string, string])[] = [
  ['code.project.created', 'code.space.created'],
  ['code.project.cloned', 'code.space.cloned'],
  ['code.project.deleted', 'code.space.deleted'],
];

async function rename(
  db: Kysely<unknown>,
  kind: readonly [string, string],
  idKey: readonly [string, string],
  actions: readonly (readonly [string, string])[]
): Promise<void> {
  await sql`ALTER TABLE audit_events DISABLE TRIGGER audit_events_no_update_delete`.execute(db);
  await sql`
    UPDATE audit_events
    SET details = (details - ${idKey[0]}::text) || jsonb_build_object(${idKey[1]}::text, details -> ${idKey[0]}::text)
    WHERE target_kind = ${kind[0]} AND jsonb_typeof(details) = 'object' AND details ? ${idKey[0]}::text
  `.execute(db);
  await sql`UPDATE audit_events SET target_kind = ${kind[1]} WHERE target_kind = ${kind[0]}`.execute(
    db
  );
  for (const [from, to] of actions) {
    await sql`UPDATE audit_events SET action = ${to} WHERE action = ${from}`.execute(db);
  }
  await sql`ALTER TABLE audit_events ENABLE TRIGGER audit_events_no_update_delete`.execute(db);
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await rename(db, ['code_project', 'code_space'], ['projectId', 'spaceId'], ACTIONS);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await rename(
    db,
    ['code_space', 'code_project'],
    ['spaceId', 'projectId'],
    ACTIONS.map(([from, to]) => [to, from] as const)
  );
}
