import { type Kysely, sql } from 'kysely';

/**
 * `reports` — what people tell the organization's administrators about
 * Renkei: a problem they reported (`kind = 'issue'`), or a thumbs up or
 * down on a chat reply (`kind = 'rating'`, one per person per reply:
 * rating it again changes the row). Not a ticketing system: a row is
 * context an administrator reads, moves to wherever such things are
 * tracked, and removes.
 *
 * Everything here is in the clear, because the person chose to send it
 * and an administrator has to read it: the comment, the page they were
 * on, and in `details` what they agreed to attach (their recent activity
 * lines, their browser, the reply and their question). A chat is named by
 * id only, with no foreign key: the report outlives the chat.
 *
 * `announced_at` is when a rating was counted into the hourly digest
 * administrators can ask to be told of; an issue is told of at once and
 * never carries it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('reports')
    .addColumn('id', 'uuid', (col) => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('kind', 'text', (col) => col.notNull().check(sql`kind IN ('issue', 'rating')`))
    .addColumn('rating', 'text', (col) => col.check(sql`rating IN ('up', 'down')`))
    .addColumn('comment', 'text')
    .addColumn('page', 'text')
    .addColumn('chat_id', 'uuid')
    .addColumn('turn_key', 'text')
    .addColumn('model', 'text')
    .addColumn('details', 'jsonb', (col) => col.notNull().defaultTo(sql`'{}'::jsonb`))
    .addColumn('announced_at', 'timestamptz')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addCheckConstraint(
      'reports_rating_shape',
      sql`(kind = 'rating') = (rating IS NOT NULL AND chat_id IS NOT NULL AND turn_key IS NOT NULL)`
    )
    .execute();
  await sql`
    CREATE UNIQUE INDEX reports_one_rating_per_reply
      ON reports (subject, chat_id, turn_key) WHERE kind = 'rating'
  `.execute(db);
  await sql`CREATE INDEX reports_newest ON reports (created_at DESC, id)`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('reports').execute();
}
