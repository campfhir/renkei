import { type Kysely } from 'kysely';

/**
 * Bots doing the work on a project.
 *
 * `project_members.bots_lead` is a person's own rule for a project: a
 * deliverable that lands with them goes straight to one of their bots.
 * `project_bots.focus` says, in the person's words, what a bot is on
 * the project for, so work is given to the bot it suits and a bot knows
 * what is not its to take.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('project_members')
    .addColumn('bots_lead', 'boolean', (col) => col.notNull().defaultTo(false))
    .execute();
  await db.schema.alterTable('project_bots').addColumn('focus', 'text').execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('project_bots').dropColumn('focus').execute();
  await db.schema.alterTable('project_members').dropColumn('bots_lead').execute();
}
