import { Kysely, sql } from 'kysely';

/**
 * `agents.connector_instances`: the servers and orgs an agent is kept to,
 * by connector key (`mirth:<id>`, `salesforce:<org>`). Its tools stay one
 * set per product; a run's token carries this list (migration 212) and the
 * MCP gateway refuses a call that names another. Read product by product:
 * a product with none named is left whole, so the empty default is every
 * server and org its owner is connected to, as before.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('agents')
    .addColumn('connector_instances', 'jsonb', (col) => col.notNull().defaultTo(sql`'[]'::jsonb`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE agents DROP COLUMN connector_instances`.execute(db);
}
