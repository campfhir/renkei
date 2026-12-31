import { Kysely, sql } from 'kysely';

/**
 * Sharing with a team of people rather than with each person.
 *
 * `team_shares` says a bot, chat, space, prompt library or file is shared
 * with a team, and on what terms. Access itself stays where it was: a
 * grant per person (`agent_access_grants`, `resource_access_grants`), so
 * everything that reads grants works unchanged. A grant made because of a
 * team carries the team (`team_id`): it is made for each member when the
 * thing is shared, for a person when they join, and taken away when they
 * leave, when the share is removed or when the team is deleted. A grant a
 * person was given by name has no team and is never touched by one.
 *
 * `access` is the role for a chat, space, library or file (`viewer`,
 * `editor`) and what they may do with a bot (`ask`, `manage`); `changes`
 * is a bot's only (what their asking may lead to).
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('team_shares')
    .addColumn('team_id', 'uuid', (col) => col.notNull().references('teams.id').onDelete('cascade'))
    .addColumn('resource_kind', 'text', (col) =>
      col
        .notNull()
        .check(sql`resource_kind IN ('agent', 'chat', 'space', 'prompt_library', 'artifact')`)
    )
    .addColumn('resource_id', 'uuid', (col) => col.notNull())
    .addColumn('owner_subject', 'text', (col) => col.notNull())
    .addColumn('access', 'text', (col) => col.notNull())
    .addColumn('changes', 'text')
    .addColumn('created_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .addPrimaryKeyConstraint('team_shares_pkey', ['team_id', 'resource_kind', 'resource_id'])
    .execute();
  await db.schema
    .createIndex('team_shares_resource_idx')
    .on('team_shares')
    .columns(['resource_kind', 'resource_id'])
    .execute();

  for (const table of ['agent_access_grants', 'resource_access_grants']) {
    await db.schema
      .alterTable(table)
      .addColumn('team_id', 'uuid', (col) => col.references('teams.id').onDelete('cascade'))
      .execute();
    await db.schema.createIndex(`${table}_team_idx`).on(table).column('team_id').execute();
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of ['agent_access_grants', 'resource_access_grants']) {
    await db.schema.alterTable(table).dropColumn('team_id').execute();
  }
  await db.schema.dropTable('team_shares').execute();
}
