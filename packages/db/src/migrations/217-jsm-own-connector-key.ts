import { Kysely, sql } from 'kysely';

/**
 * Jira Service Management gets a connector key of its own, `jsm`. It rode
 * on Jira's (`jira`), so whatever a person or the organization had said of
 * Jira they had said of both. This says it of `jsm` too, wherever it is
 * stored, so nobody loses Service Management by the split and nobody the
 * organization kept from it gains it:
 *
 *  - a person's Connectors page (`connectors.added`), their default chat
 *    tools, and their notification choices by connector;
 *  - a chat's and a project's tools;
 *  - the organization's switched-off connectors and each connector's audience.
 *
 * A row that already names `jsm` is left as it is.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    UPDATE user_preferences
       SET value = jsonb_set(value, '{added}', (value -> 'added') || '["jsm"]'::jsonb)
     WHERE key = 'connectors'
       AND jsonb_typeof(value -> 'added') = 'array'
       AND value -> 'added' ? 'jira'
       AND NOT value -> 'added' ? 'jsm'
  `.execute(db);
  await sql`
    UPDATE user_preferences
       SET value = jsonb_set(value, '{connectors}', (value -> 'connectors') || '["jsm"]'::jsonb)
     WHERE key IN ('chatTools', 'codeProjectTools')
       AND jsonb_typeof(value -> 'connectors') = 'array'
       AND value -> 'connectors' ? 'jira'
       AND NOT value -> 'connectors' ? 'jsm'
  `.execute(db);
  await sql`
    UPDATE user_preferences
       SET value = jsonb_set(value, '{acts,jsm}', value -> 'acts' -> 'jira')
     WHERE key = 'notifications'
       AND jsonb_typeof(value -> 'acts' -> 'jira') = 'object'
       AND NOT value -> 'acts' ? 'jsm'
  `.execute(db);
  for (const table of ['chats', 'chat_projects']) {
    await sql`
      UPDATE ${sql.table(table)}
         SET tool_config =
             jsonb_set(tool_config, '{connectors}', (tool_config -> 'connectors') || '["jsm"]'::jsonb)
       WHERE jsonb_typeof(tool_config -> 'connectors') = 'array'
         AND tool_config -> 'connectors' ? 'jira'
         AND NOT tool_config -> 'connectors' ? 'jsm'
    `.execute(db);
  }
  await sql`
    UPDATE settings
       SET value = value || '["jsm"]'::jsonb
     WHERE key = 'disabled_connectors'
       AND jsonb_typeof(value) = 'array'
       AND value ? 'jira'
       AND NOT value ? 'jsm'
  `.execute(db);
  await sql`
    UPDATE settings
       SET value = jsonb_set(value, '{jsm}', value -> 'jira')
     WHERE key = 'connector_audiences'
       AND jsonb_typeof(value) = 'object'
       AND value ? 'jira'
       AND NOT value ? 'jsm'
  `.execute(db);
}

/**
 * Nothing to take back: with the key no longer read, a `jsm` beside a
 * `jira` says nothing more than the `jira` does.
 */
export async function down(): Promise<void> {}
