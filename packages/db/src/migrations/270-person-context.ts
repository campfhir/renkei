import { Kysely, sql } from 'kysely';

/**
 * What a person has told Renkei about themselves: one markdown document
 * each, read into every chat and bot run of theirs (never a temporary
 * chat). It is not memory: memory is notes the model keeps as it goes,
 * this is the person's own account of who they are and how they work,
 * which they read and edit as written.
 *
 * `content` is the document, sealed under the person's key. `condensed` is
 * a shorter version written from it by the organization's model, sealed
 * the same way, for the prompt; it stands for the `version` it was written
 * from (`condensed_version`), so a document changed since is read as
 * written until its condensed version catches up.
 *
 * The same row counts the prompts a person has sent until they are asked,
 * once, to say something about themselves (`survey_state`: pending,
 * offered, answered).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('person_contexts')
    .addColumn('subject', 'text', (col) => col.primaryKey())
    .addColumn('content', 'text')
    .addColumn('version', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('condensed', 'text')
    .addColumn('condensed_version', 'integer')
    .addColumn('prompts_seen', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('survey_state', 'text', (col) => col.notNull().defaultTo('pending'))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('person_contexts').execute();
}
