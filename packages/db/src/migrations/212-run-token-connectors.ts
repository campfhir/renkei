import { Kysely, sql } from 'kysely';

/**
 * A run token names the servers and orgs it may reach.
 *
 * A Mirth or ADManager Plus server and a Salesforce org are each a
 * connector of their own (`mirth:<id>`, `salesforce:<org>`), while their
 * tools stay one set per product that takes the server or org as an
 * argument. `tool_names` (migration 096) says which tools a token may
 * call; `connector_instances` says which of those connectors a call may
 * name, so an agent or a chat can be given the test server and not
 * production. The MCP gateway checks it on every call.
 *
 * The list is read product by product: a product with a server named is
 * kept to those named, a product with none named is left whole. NULL
 * means every one the person can reach: MCP-client tokens, and every run
 * whose agent or chat does not choose among them.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE oauth_access_tokens ADD COLUMN connector_instances text[]`.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE oauth_access_tokens DROP COLUMN connector_instances`.execute(db);
}
