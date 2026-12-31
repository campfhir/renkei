import { Kysely, sql } from 'kysely';

/**
 * What a person's chats carry of their teams: one summary per person,
 * written from the contexts of all the teams they are on, in place of a
 * shorter version per team (someone on a dozen teams would carry a dozen).
 *
 * A change that touches a person's teams (a context edited, a team joined
 * or left, renamed or deleted) only marks their row (`stale_since`); a
 * sweep on the hour writes the summaries of the people marked before it,
 * so several changes in an hour cost each person one rewrite. Until then
 * their chats carry the summary they had.
 *
 * `summary` is sealed under the organization's content key, bound to the
 * person. Null with `built_at` set: none of their teams has a context.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('person_team_summaries')
    .addColumn('subject', 'text', (col) => col.primaryKey())
    .addColumn('summary', 'text')
    .addColumn('built_at', 'timestamptz')
    .addColumn('stale_since', 'timestamptz')
    .execute();
  await sql`
    CREATE INDEX person_team_summaries_stale_idx
      ON person_team_summaries (stale_since)
      WHERE stale_since IS NOT NULL
  `.execute(db);
  // Everyone on a team that has a context gets a summary on the next hour.
  await sql`
    INSERT INTO person_team_summaries (subject, stale_since)
    SELECT DISTINCT team_members.subject, NOW()
      FROM team_members
      JOIN teams ON teams.id = team_members.team_id
     WHERE team_members.status = 'active' AND teams.context IS NOT NULL
  `.execute(db);
  await db.schema
    .alterTable('teams')
    .dropColumn('condensed')
    .dropColumn('condensed_version')
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('teams')
    .addColumn('condensed', 'text')
    .addColumn('condensed_version', 'integer')
    .execute();
  await db.schema.dropTable('person_team_summaries').execute();
}
