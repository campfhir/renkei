/**
 * Which connector a tool belongs to, for display and for telemetry.
 *
 * This returns the CATALOG capability key (`connector-catalog.ts`), not the
 * tool's name prefix. The two differ often enough to matter: `outlook_*` tools
 * belong to the `microsoft` connector and `confluence_*` to
 * `atlassian-confluence`. Splitting a name at its first underscore would
 * produce `outlook` and `confluence` — keys no logo, catalog entry or admin
 * toggle recognises, so a usage page built on them would show unlabelled rows and
 * blank icons.
 *
 * One caveat worth stating: for the summary tools this is a DISPLAY grouping,
 * not the gate's. `outlook_calendar_summary` registers behind the Jira
 * capability gate (it is part of the summary orchestrator) but reads as an
 * Outlook tool to a person looking at a list, and that is how it is grouped
 * here. Nothing about access depends on this function.
 */

/** Exact names that carry no connector prefix at all. */
const EXACT: Record<string, string> = {
  whoami: 'jira',
  jira_connect: 'jira',
  analyze_transcript: 'jira',
  search_knowledge: 'knowledge',
  // No underscore-prefixed family of its own; listed exactly so it can never
  // fall through to the `webex_` prefix or read as an unknown namespace.
  web_search: 'web-search',
  // Cross-connector upload-slot status; grouped with Jira like whoami.
  check_file_upload: 'jira',
  // Pure date arithmetic, no connector of its own; grouped with Jira too.
  resolve_date: 'jira',
  // The orchestrator and the two Jira periods it loops over.
  daily_summary: 'jira',
  sprint_summary: 'jira',
  work_item_summary: 'jira',
  // What people reported to the administrators: read beside the log.
  report_list: 'logs',
  report_get: 'logs',
};

/** Longest prefix first, so `jsm_ops_` never falls through to a shorter match. */
const PREFIXES: [string, string][] = [
  // Before `jira_`: the admin tools are a separate connector and grant.
  ['jira_admin_', 'jira-admin'],
  ['jira_', 'jira'],
  // Jira Service Management: its own connector, apart from Jira.
  ['jsm_', 'jsm'],
  ['confluence_', 'atlassian-confluence'],
  ['bitbucket_', 'atlassian-bitbucket'],
  ['github_', 'github'],
  // Before `salesforce_`: the admin tools are a separate connector and grant.
  ['salesforce_admin_', 'salesforce-admin'],
  ['salesforce_', 'salesforce'],
  ['outlook_', 'microsoft'],
  ['sharepoint_', 'sharepoint'],
  ['onedrive_', 'onedrive'],
  ['teams_', 'teams'],
  ['onenote_', 'onenote'],
  // Entra application provisioning: its own connector and grant, not Outlook's.
  ['entra_', 'entra-developer'],
  ['fabric_', 'fabric'],
  ['powerbi_', 'powerbi'],
  ['webex_', 'webex'],
  ['zoom_', 'zoom'],
  // Before `onbase_`: the admin tools are a separate connector and grant.
  ['onbase_admin_', 'onbase-admin'],
  ['onbase_', 'onbase'],
  ['knowledge_', 'knowledge'],
  ['fileshare_', 'fileshares'],
  ['mirth_', 'mirth'],
  ['admanager_', 'admanager'],
  ['card_', 'cards'],
  ['project_', 'projects'],
  ['agent_', 'agents'],
  ['log_', 'logs'],
  ['user_memory_', 'user-memory'],
  ['deployments_', 'deployments'],
  ['sandbox_', 'sandbox'],
  ['batch_', 'batch-jobs'],
];

/**
 * The catalog capability key for a tool, or null when the name matches nothing
 * known — a new namespace added without updating this map, which the UI shows
 * ungrouped rather than silently dropping.
 */
export function connectorKeyForTool(tool: string): string | null {
  const exact = EXACT[tool];
  if (exact) return exact;
  // A remote MCP server's tool: `<slug>__<tool>` (connector-mcp's
  // namespacedToolName). Its capability key is `mcp-<slug>`. No built-in
  // tool name carries a double underscore, so this cannot shadow one.
  const mcp = /^([a-z][a-z0-9_]{0,31}?)__./.exec(tool);
  if (mcp) return `mcp-${mcp[1]}`;
  for (const [prefix, key] of PREFIXES) {
    if (tool.startsWith(prefix)) return key;
  }
  return null;
}
