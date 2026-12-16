/**
 * invariant: this returns the catalog capability key
 * (`connector-catalog.ts`), not the tool's name prefix.
 *
 * why: the two differ often enough to matter. `outlook_*` tools belong to
 * the `microsoft` connector and `confluence_*` to `atlassian-confluence`.
 * Splitting a name at its first underscore would produce `outlook` and
 * `confluence`, keys no logo, catalog entry or admin toggle recognises, so
 * a usage page built on them would show unlabelled rows and blank icons.
 *
 * invariant: for the summary tools this is a display grouping, not the
 * gate's. `outlook_calendar_summary` registers behind the Jira capability
 * gate (it is part of the summary orchestrator) but reads as an Outlook
 * tool to a person looking at a list, and that is how it is grouped here.
 * Nothing about access depends on this function.
 */

const EXACT: Record<string, string> = {
  whoami: 'jira',
  jira_connect: 'jira',
  analyze_transcript: 'jira',
  search_knowledge: 'knowledge',
  // why: no underscore-prefixed family of its own; listed exactly so it does
  // not read as an unknown namespace.
  web_search: 'web-search',
  // why: cross-connector upload-slot status; grouped with Jira like whoami.
  check_file_upload: 'jira',
  // why: pure date arithmetic, no connector of its own; grouped with Jira too.
  resolve_date: 'jira',
  // why: the orchestrator and the two Jira periods it loops over.
  daily_summary: 'jira',
  sprint_summary: 'jira',
  work_item_summary: 'jira',
};

/**
 * invariant: where two prefixes overlap, the longer comes first, so its
 * tools never fall through to the shorter match.
 */
const PREFIXES: [string, string][] = [
  // why: before `jira_`: the admin tools are a separate connector and grant.
  ['jira_admin_', 'jira-admin'],
  ['jira_', 'jira'],
  // why: Jira Service Management: its own connector, apart from Jira.
  ['jsm_', 'jsm'],
  ['confluence_', 'atlassian-confluence'],
  ['bitbucket_', 'atlassian-bitbucket'],
  ['github_', 'github'],
  // why: before `salesforce_`: the admin tools are a separate connector and grant.
  ['salesforce_admin_', 'salesforce-admin'],
  ['salesforce_', 'salesforce'],
  ['outlook_', 'microsoft'],
  ['sharepoint_', 'sharepoint'],
  ['onedrive_', 'onedrive'],
  ['teams_', 'teams'],
  ['onenote_', 'onenote'],
  // why: Entra application provisioning: its own connector and grant, not Outlook's.
  ['entra_', 'entra-developer'],
  ['fabric_', 'fabric'],
  ['powerbi_', 'powerbi'],
  ['webex_', 'webex'],
  ['zoom_', 'zoom'],
  // why: before `onbase_`: the admin tools are a separate connector and grant.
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
 * invariant: null when the name matches nothing known: a new namespace
 * added without updating this map, which the UI shows ungrouped rather
 * than silently dropping.
 */
export function connectorKeyForTool(tool: string): string | null {
  const exact = EXACT[tool];
  if (exact) return exact;
  // invariant: a remote MCP server's tool: `<slug>__<tool>` (connector-mcp's
  // namespacedToolName). Its capability key is `mcp-<slug>`. No built-in
  // tool name carries a double underscore, so this cannot shadow one.
  const mcp = /^([a-z][a-z0-9_]{0,31}?)__./.exec(tool);
  if (mcp) return `mcp-${mcp[1]}`;
  for (const [prefix, key] of PREFIXES) {
    if (tool.startsWith(prefix)) return key;
  }
  return null;
}
