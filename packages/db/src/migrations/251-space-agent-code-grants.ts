import { type Kysely } from 'kysely';

/**
 * What a bot on a code space's team may do there.
 *
 * A bot asked in a code space always reads its files. `may_write` lets
 * it change them and run commands; `may_use_git` gives it git and the
 * repository host's tools (commits, pushes, pull requests). Both are the
 * space's say, set per bot in its settings, and both start off.
 */

export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('space_agents')
    .addColumn('may_write', 'boolean', (col) => col.notNull().defaultTo(false))
    .addColumn('may_use_git', 'boolean', (col) => col.notNull().defaultTo(false))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('space_agents')
    .dropColumn('may_use_git')
    .dropColumn('may_write')
    .execute();
}
