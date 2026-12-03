import { Kysely, sql } from 'kysely';

/**
 * The Salesforce starter blocks of migration 200 install the Salesforce
 * CLI at a pinned version; this publishes them again as v2 with the pin
 * moved from 2.159.7 to 2.161.15, the release the sandbox image carries
 * (docker/Dockerfile): the first to bundle patched copies of minimatch,
 * ws, websocket-driver and cross-spawn.
 *
 * Nothing else in a block changes: v2 is v1's stored definition with the
 * one `npm install` line's version replaced. Only a block that is still
 * as migration 200 left it is published over — created and published by
 * "renkei", at v1, with no draft being edited. An organization that has
 * edited, republished or deleted its copy keeps what it has. A pipeline
 * built from v1 keeps v1 until someone updates it, as with any block.
 */

export const SALESFORCE_CLI_PIN = { from: '2.159.7', to: '2.161.15' } as const;

const INSTALL = '@salesforce/cli@';

/** What `up` makes of a block's v1 definition, for the seed test. */
export function withSalesforceCliPin(definition: Record<string, unknown>): Record<string, unknown> {
  const commands = String(definition.commands ?? '');
  return {
    ...definition,
    commands: commands.replaceAll(
      `${INSTALL}${SALESFORCE_CLI_PIN.from}`,
      `${INSTALL}${SALESFORCE_CLI_PIN.to}`
    ),
  };
}

export async function up(db: Kysely<unknown>): Promise<void> {
  const from = `${INSTALL}${SALESFORCE_CLI_PIN.from}`;
  const to = `${INSTALL}${SALESFORCE_CLI_PIN.to}`;
  await sql`
    WITH untouched AS (
      SELECT b.id, v.definition
      FROM ci_blocks b
      JOIN ci_block_versions v ON v.block_id = b.id AND v.version = 1
      WHERE b.key IN ('salesforce-validate', 'salesforce-deploy')
        AND b.created_by = 'renkei'
        AND b.latest_version = 1
        AND b.draft IS NULL
        AND v.published_by = 'renkei'
        AND position(${from} in v.definition->>'commands') > 0
    ),
    published AS (
      INSERT INTO ci_block_versions (block_id, version, definition, published_by)
      SELECT
        id,
        2,
        jsonb_set(
          definition,
          '{commands}',
          to_jsonb(replace(definition->>'commands', ${from}, ${to}))
        ),
        'renkei'
      FROM untouched
      RETURNING block_id
    )
    UPDATE ci_blocks
    SET latest_version = 2, updated_at = NOW()
    WHERE id IN (SELECT block_id FROM published)
  `.execute(db);
}

export async function down(db: Kysely<unknown>): Promise<void> {
  const to = `${INSTALL}${SALESFORCE_CLI_PIN.to}`;
  // Only the v2 this migration published, and only while it is still the newest.
  await sql`
    WITH removed AS (
      DELETE FROM ci_block_versions v
      USING ci_blocks b
      WHERE v.block_id = b.id
        AND v.version = 2
        AND v.published_by = 'renkei'
        AND b.key IN ('salesforce-validate', 'salesforce-deploy')
        AND b.created_by = 'renkei'
        AND b.latest_version = 2
        AND position(${to} in v.definition->>'commands') > 0
      RETURNING v.block_id
    )
    UPDATE ci_blocks
    SET latest_version = 1, updated_at = NOW()
    WHERE id IN (SELECT block_id FROM removed)
  `.execute(db);
}
