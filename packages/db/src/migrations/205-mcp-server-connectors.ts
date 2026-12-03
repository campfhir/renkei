import { Kysely, sql } from 'kysely';

/**
 * A remote MCP server as a connector of its own: a picture, and a
 * credential the organization holds.
 *
 * Until now every server sat in one "MCP servers" card and wore one glyph,
 * and a server either signed each person in (`oauth`) or was open (`none`).
 * A server is now added, shown and switched on in a chat by its own name,
 * so it needs what the built-in connectors have:
 *
 *   - `icon_url` is a picture somewhere else (https), shown where it loads.
 *     `icon_type` is the media type of a picture an admin uploaded, kept in
 *     `mcp_server_icons` (base64, so both stores hold it the same way) and
 *     shown where there is no reference or it does not load. The bytes are
 *     a table of their own because the server list is read on every tools
 *     request and must not carry them.
 *   - `auth_mode = 'org'`: one credential for everybody. `org_auth_kind`
 *     says which: a `bearer` token, an API key in the header
 *     `org_auth_header` (`header`), or tokens from an OAuth sign-in an
 *     admin completed (`oauth`). `encrypted_org_credential` is that
 *     credential sealed with the deployment key, the key that seals every
 *     secret that is the organization's and nobody's in particular, so any
 *     admin can replace or remove it and no admin's own key is involved.
 *     Only the delegate opens it.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE mcp_servers
      ADD COLUMN icon_url varchar(1024),
      ADD COLUMN icon_type varchar(32),
      ADD COLUMN org_auth_kind varchar(10),
      ADD COLUMN org_auth_header varchar(128),
      ADD COLUMN encrypted_org_credential text
  `.execute(db);
  await db.schema
    .createTable('mcp_server_icons')
    .addColumn('server_id', 'uuid', (col) =>
      col.primaryKey().references('mcp_servers.id').onDelete('cascade')
    )
    .addColumn('content_type', 'varchar(32)', (col) => col.notNull())
    .addColumn('data', 'text', (col) => col.notNull())
    .addColumn('updated_at', 'timestamptz', (col) => col.notNull().defaultTo(sql`NOW()`))
    .execute();
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('mcp_server_icons').execute();
  // A server on the organization's credential has no meaning before this
  // migration; it reads as one each person signs in to, with nobody signed in.
  await sql`UPDATE mcp_servers SET auth_mode = 'oauth' WHERE auth_mode = 'org'`.execute(db);
  await sql`
    ALTER TABLE mcp_servers
      DROP COLUMN IF EXISTS encrypted_org_credential,
      DROP COLUMN IF EXISTS org_auth_header,
      DROP COLUMN IF EXISTS org_auth_kind,
      DROP COLUMN IF EXISTS icon_type,
      DROP COLUMN IF EXISTS icon_url
  `.execute(db);
}
