import { type Kysely, sql } from 'kysely';

/**
 * Asking about a project, its requests and its files.
 *
 * `chats.project_id` makes a chat one about a project: the assistant in
 * it answers from the plan. Who may read it is the application's rule.
 *
 * `project_requests` is something a person on the project asked for,
 * for whoever runs the plan to answer: taken on as a deliverable,
 * answered with a note, or declined. `body` and `note` are sealed under
 * the project's key by the application.
 *
 * `project_files` are the files a project holds: artifacts, each with
 * its key wrapped under the project's so everyone on it opens them.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('chats')
    .addColumn('project_id', 'uuid', (col) => col.references('projects.id').onDelete('set null'))
    .execute();
  await db.schema
    .createIndex('chats_project_idx')
    .on('chats')
    .columns(['project_id', 'updated_at'])
    .where(sql.ref('project_id'), 'is not', null)
    .execute();

  await db.schema
    .createTable('project_requests')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('asked_by', 'text', (col) => col.notNull())
    .addColumn('body', 'text', (col) => col.notNull())
    .addColumn('status', 'text', (col) =>
      col
        .notNull()
        .defaultTo('open')
        .check(sql`status IN ('open', 'accepted', 'answered', 'declined')`)
    )
    .addColumn('answered_by', 'text')
    .addColumn('answered_at', 'timestamptz')
    .addColumn('note', 'text')
    .addColumn('deliverable_id', 'uuid', (col) =>
      col.references('project_deliverables.id').onDelete('set null')
    )
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .execute();
  await db.schema
    .createIndex('project_requests_project_idx')
    .on('project_requests')
    .columns(['project_id', 'created_at'])
    .execute();

  await db.schema
    .createTable('project_files')
    .addColumn('project_id', 'uuid', (col) =>
      col.notNull().references('projects.id').onDelete('cascade')
    )
    .addColumn('artifact_id', 'uuid', (col) =>
      col.notNull().references('artifacts.id').onDelete('cascade')
    )
    .addColumn('added_by', 'text', (col) => col.notNull())
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('project_files_pkey', ['project_id', 'artifact_id'])
    .execute();
  await db.schema
    .createIndex('project_files_artifact_idx')
    .on('project_files')
    .column('artifact_id')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('project_files').execute();
  await db.schema.dropTable('project_requests').execute();
  await db.schema.dropIndex('chats_project_idx').execute();
  await db.schema.alterTable('chats').dropColumn('project_id').execute();
}
