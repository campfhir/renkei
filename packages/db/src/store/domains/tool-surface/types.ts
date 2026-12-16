/**
 * invariant: the one scalar that moves whenever a person's MCP tool surface
 * could have (apps/web/lib/mcp-tools/surface-version.ts says why it is derived
 * rather than fingerprinted).
 */
export interface ToolSurfaceStore {
  /**
   * invariant: the newest change among the rows that shape a subject's tool
   * surface: their `provider_grants`, `file_share_connections`, `identities`
   * row, `mcp_user_tool_lists` (by `fetched_at`) and the connectors they added
   * (`user_preferences` under `connectors`), and every `settings`,
   * `connector_configs`, `file_shares`, `mcp_servers` and
   * `organization_accounts` row with the organization's own grants. Formatted
   * `YYYYMMDDHH24MISS.US`, then `+` and how many organization accounts there
   * are; null when none of them has a timestamp.
   *
   * why: adding a remote MCP server that needs no sign-in of theirs is what
   * registers its tools, so the connectors they added count. Removing an
   * organization account moves no timestamp, so the count is appended.
   *
   * vendor: Postgres formats in the session's time zone.
   */
  version(subject: string): Promise<string | null>;
}
