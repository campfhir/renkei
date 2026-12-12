import { Kysely, sql } from 'kysely';

/**
 * A key that is the organization's, not one person's.
 *
 * Every key so far opens for a person: a chat's, a project's, a library's
 * and an artifact's are each wrapped for the people who hold them (133,
 * 138, 163). A service account an admin connects for everybody, and a bot
 * the organization owns, are nobody's in particular, so their secrets go
 * under one more key in the same store: `resource_kind = 'organization'`,
 * a single row, wrapped once for each admin under that admin's automation
 * key. Whichever admin's key the delegate holds at the moment opens it
 * (@renkei/user-keys, organization-key.ts).
 *
 * Only the constraint changes. The row's `resource_id` is a fixed id the
 * code names; there is no table behind it, and the orphan prune leaves
 * the kind alone.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE resource_keys DROP CONSTRAINT resource_keys_kind`.execute(db);
  await sql`
    ALTER TABLE resource_keys
      ADD CONSTRAINT resource_keys_kind
        CHECK (resource_kind IN ('chat', 'chat_project', 'prompt_library', 'artifact', 'organization'))
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DELETE FROM resource_keys WHERE resource_kind = 'organization'`.execute(db);
  await sql`ALTER TABLE resource_keys DROP CONSTRAINT resource_keys_kind`.execute(db);
  await sql`
    ALTER TABLE resource_keys
      ADD CONSTRAINT resource_keys_kind
        CHECK (resource_kind IN ('chat', 'chat_project', 'prompt_library', 'artifact'))
  `.execute(db);
}
