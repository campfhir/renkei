import { Kysely, sql } from 'kysely';

/**
 * Teams of people: a named group anyone may form, with leaders who invite
 * the others. A team is there so a thing can be shared with it rather than
 * with each person, and so its members' chats and bots know what the team
 * is about.
 *
 * `team_members` holds everyone ever asked: `invited` until they answer,
 * then `active` or `declined`; `left` once they leave or are taken off. A
 * person who declined or left can be invited again, on the same row.
 *
 * `context` is the team's own account of itself, markdown its leaders
 * write, sealed under the organization's content key and bound to the
 * team. `condensed` is the shorter version the organization's model writes
 * from it for the members' prompts; it stands for the `context_version` it
 * was written from (`condensed_version`), and a context changed since is
 * read as written until its condensed version catches up.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('teams')
    .addColumn('id', 'uuid', (col) => col.primaryKey())
    .addColumn('name', 'text', (col) => col.notNull())
    .addColumn('created_by', 'text', (col) => col.notNull())
    .addColumn('context', 'text')
    .addColumn('context_version', 'integer', (col) => col.notNull().defaultTo(0))
    .addColumn('context_updated_by', 'text')
    .addColumn('condensed', 'text')
    .addColumn('condensed_version', 'integer')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .execute();
  // One team of a name, however it is capitalized.
  await sql`CREATE UNIQUE INDEX teams_name_key ON teams (LOWER(name))`.execute(db);

  await db.schema
    .createTable('team_members')
    .addColumn('team_id', 'uuid', (col) => col.notNull().references('teams.id').onDelete('cascade'))
    .addColumn('subject', 'text', (col) => col.notNull())
    .addColumn('role', 'text', (col) =>
      col
        .notNull()
        .defaultTo('member')
        .check(sql`role IN ('leader', 'member')`)
    )
    .addColumn('status', 'text', (col) =>
      col.notNull().check(sql`status IN ('invited', 'active', 'declined', 'left')`)
    )
    .addColumn('invited_by', 'text', (col) => col.notNull())
    .addColumn('invited_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addColumn('responded_at', 'timestamptz')
    .addPrimaryKeyConstraint('team_members_pkey', ['team_id', 'subject'])
    .execute();
  await db.schema
    .createIndex('team_members_subject_idx')
    .on('team_members')
    .columns(['subject', 'status'])
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('team_members').execute();
  await db.schema.dropTable('teams').execute();
}
