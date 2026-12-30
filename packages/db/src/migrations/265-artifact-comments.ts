import { type Kysely, sql } from 'kysely';

/**
 * `artifact_comments` — what people say about a file, pinned to a part
 * of it: a slide, a paragraph, a sheet. `part_id` is the part's id in
 * the file's outline (packages/document-edit) and follows the part when
 * an edit renames it; null is a comment on the file as a whole, which is
 * also where a comment goes when its part is removed. `anchor` is what
 * the part was called when the comment was made ("Slide 3"), kept so a
 * comment whose part is gone still says what it was about.
 *
 * `body` is sealed under the artifact's own key, like the file. Anyone
 * who can open the file can comment on it; a comment is settled
 * (`resolved_at`) rather than deleted when it has been dealt with.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('artifact_comments')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('artifact_id', 'uuid', (col) =>
      col.notNull().references('artifacts.id').onDelete('cascade')
    )
    .addColumn('part_id', 'text')
    .addColumn('anchor', 'text', (col) => col.notNull())
    .addColumn('author_subject', 'text', (col) => col.notNull())
    .addColumn('body', 'text', (col) => col.notNull())
    .addColumn('resolved_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .execute();
  await db.schema
    .createIndex('artifact_comments_by_artifact')
    .on('artifact_comments')
    .columns(['artifact_id', 'created_at'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('artifact_comments').execute();
}
