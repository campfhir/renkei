import { type Kysely, sql } from 'kysely';

/**
 * A project's charter and the sign-off of its work.
 *
 * A project gets a key of its own (`resource_keys`, kind `project`),
 * wrapped for each person on it, as a space's is for the people it is
 * shared with. What people write about a project at length is sealed
 * under it: the charter, the note a charter or a deliverable is sent
 * back with, and what done looks like for a deliverable.
 *
 * `projects.sponsor_subject` is the person on the project who says yes
 * to its charter.
 *
 * `project_charters` holds the charter's versions. A version is a
 * `draft` while it is being written, `waiting` once it is sent to the
 * sponsor, and `approved` when they say yes; the charter in force is the
 * highest approved version. A project has at most one version that is
 * not approved: the application keeps that. A version sent back is a
 * draft again, with the sponsor's `note`. `summary` says in a line what
 * the version changes.
 *
 * `project_deliverables` gains what sign-off needs: `done_when` (the
 * list a reviewer holds the work to), when it was handed in, who looked
 * at it last and when, and the note it was sent back with.
 */

const KEY_KINDS = ['chat', 'space', 'prompt_library', 'artifact', 'organization'];

async function keyKinds(db: Kysely<unknown>, kinds: readonly string[]): Promise<void> {
  await sql`ALTER TABLE resource_keys DROP CONSTRAINT resource_keys_kind`.execute(db);
  await sql`
    ALTER TABLE resource_keys ADD CONSTRAINT resource_keys_kind
      CHECK (resource_kind IN (${sql.join(kinds.map((kind) => sql.lit(kind)))}))
  `.execute(db);
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await keyKinds(db, [...KEY_KINDS, 'project']);

  await db.schema.alterTable('projects').addColumn('sponsor_subject', 'text').execute();

  await db.schema
    .createTable('project_charters')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('version', 'integer', (col) => col.notNull())
    .addColumn('status', 'text', (col) =>
      col
        .notNull()
        .defaultTo('draft')
        .check(sql`status IN ('draft', 'waiting', 'approved')`)
    )
    .addColumn('body', 'text', (col) => col.notNull())
    .addColumn('summary', 'text')
    .addColumn('author_subject', 'text', (col) => col.notNull())
    .addColumn('sent_at', 'timestamptz')
    .addColumn('decided_by', 'text')
    .addColumn('decided_at', 'timestamptz')
    .addColumn('note', 'text')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('project_charters_version_key', ['project_id', 'version'])
    .execute();

  await db.schema
    .alterTable('project_deliverables')
    .addColumn('done_when', 'text')
    .addColumn('handed_in_at', 'timestamptz')
    .addColumn('reviewed_by', 'text')
    .addColumn('reviewed_at', 'timestamptz')
    .addColumn('review_note', 'text')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('project_deliverables')
    .dropColumn('done_when')
    .dropColumn('handed_in_at')
    .dropColumn('reviewed_by')
    .dropColumn('reviewed_at')
    .dropColumn('review_note')
    .execute();
  await db.schema.dropTable('project_charters').execute();
  await db.schema.alterTable('projects').dropColumn('sponsor_subject').execute();
  await sql`
    DELETE FROM resource_key_grants
     WHERE resource_key_id IN (SELECT id FROM resource_keys WHERE resource_kind = 'project')
  `.execute(db);
  await sql`DELETE FROM resource_keys WHERE resource_kind = 'project'`.execute(db);
  await keyKinds(db, KEY_KINDS);
}
