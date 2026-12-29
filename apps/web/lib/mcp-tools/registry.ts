/**
 * What this caller has, and what gets registered because of it.
 *
 * Both halves used to live inline in the MCP route, which was fine while the
 * route was the only thing that needed them. The tools page needs the same two
 * answers — which connectors is this person provisioned for, and which tools
 * does that actually produce — and a second copy would drift the first time a
 * connector was added, showing people a tool list their client does not have.
 * So the route and the page call this, and there is one answer.
 *
 * Registration performs no I/O: every tool's network and database work happens
 * inside its handler, never at registration time. That is what lets the page
 * enumerate the real tool set by registering into a collector rather than
 * guessing from a static catalog — and `tool-catalog.ts` depends on it, so if
 * a future tool starts doing work at registration, that is the thing to fix
 * rather than working around here.
 */

import { getDataStore } from '@renkei/db';
import { grantRow } from './grant-row';
import { organizationSalesforceFor } from '@/lib/organization-accounts/salesforce';
import { SALESFORCE_CRM_KIND } from '@/lib/salesforce-kinds';
import { orgsOpenTo } from '@/lib/mcp-tools/salesforce/open-orgs';
import {
  connectionFor,
  organizationConnectionFor,
  readsOnly,
  type ProductConnection,
  type WorkFor,
} from '@/lib/organization-accounts/connection';
import { grantsSharePoint } from '@/lib/organization-accounts/rules';
import type { McpServer } from '@modelcontextprotocol/server';
import type { CapabilityProjection } from '@renkei/capability-registry';
import {
  WEBEX_USER,
  ATLASSIAN,
  ATLASSIAN_JSM,
  ATLASSIAN_BITBUCKET,
  ATLASSIAN_ADMIN,
  ATLASSIAN_ADMIN_TOKEN,
  MICROSOFT,
  ENTRA_DEVELOPER,
  FABRIC,
  POWERBI,
  ZOOM,
  ONBASE,
  ONBASE_ADMIN,
  GITHUB,
  SALESFORCE,
  SALESFORCE_ADMIN,
} from '@renkei/provider-grants';
import { resolveEmbeddingProvider } from '@renkei/knowledge';
import { registerAllTools } from '@/lib/mcp-tools';
import { withCapabilityGate, JIRA_CONNECTOR, JSM_CONNECTOR } from '@/lib/mcp-tools/capability-gate';
import { withKindStamp } from '@/lib/mcp-tools/kind-stamp';
import { withActPreviews } from '@/lib/mcp-tools/act-preview';
import { registerKnowledgeTools, KNOWLEDGE_CONNECTOR } from '@/lib/mcp-tools/knowledge';
import { registerCardTools, CARDS_CONNECTOR } from '@/lib/mcp-tools/cards';
import { registerProjectTools, PROJECTS_CONNECTOR } from '@/lib/mcp-tools/projects';
import { registerAgentTools, AGENTS_CONNECTOR } from '@/lib/mcp-tools/agents';
import { registerLogTools, LOGS_CONNECTOR } from '@/lib/mcp-tools/logs';
import { registerReportTools } from '@/lib/mcp-tools/logs/reports';
import { registerUserMemoryTools, USER_MEMORY_CONNECTOR } from '@/lib/mcp-tools/user-memory';
import { registerDeploymentsTools, DEPLOYMENTS_CONNECTOR } from '@/lib/mcp-tools/deployments';
import { registerPipelineSecretsTools } from '@/lib/mcp-tools/pipeline-secrets';
import { registerUploadStatusTool } from '@/lib/mcp-tools/upload-slots';
import { registerResolveDateTool } from '@/lib/mcp-tools/resolve-date';
import { registerWebexUserTools, WEBEX_USER_MCP_CONNECTOR } from '@/lib/mcp-tools/webex';
import { oauthWebexAuth } from '@/lib/mcp-tools/webex/webex-auth';
import { registerOutlookTools, OUTLOOK_MCP_CONNECTOR } from '@/lib/mcp-tools/outlook';
import { registerSharePointTools, SHAREPOINT_MCP_CONNECTOR } from '@/lib/mcp-tools/sharepoint';
import { registerOneDriveTools, ONEDRIVE_MCP_CONNECTOR } from '@/lib/mcp-tools/onedrive';
import { registerTeamsTools, TEAMS_MCP_CONNECTOR } from '@/lib/mcp-tools/teams';
import { grantsTeams } from '@/lib/mcp-tools/teams/scopes';
import { registerOneNoteTools, ONENOTE_MCP_CONNECTOR } from '@/lib/mcp-tools/onenote';
import { oauthGraphAuth, organizationGraphAuth } from '@/lib/mcp-tools/graph/graph-auth';
import { registerZoomTools, ZOOM_MCP_CONNECTOR } from '@/lib/mcp-tools/zoom';
import { oauthZoomAuth } from '@/lib/mcp-tools/zoom/zoom-auth';
import { registerConfluenceTools, CONFLUENCE_MCP_CONNECTOR } from '@/lib/mcp-tools/confluence';
import { oauthConfluenceAuth } from '@/lib/mcp-tools/confluence/confluence-auth';
import { registerJiraAdminTools, JIRA_ADMIN_MCP_CONNECTOR } from '@/lib/mcp-tools/jira-admin';
import { oauthJiraAdminAuth } from '@/lib/mcp-tools/jira-admin/jira-admin-auth';
import {
  registerEntraDeveloperTools,
  ENTRA_DEVELOPER_MCP_CONNECTOR,
} from '@/lib/mcp-tools/entra-developer';
import { oauthEntraAuth } from '@/lib/mcp-tools/entra-developer/entra-auth';
import { registerFabricTools, FABRIC_MCP_CONNECTOR } from '@/lib/mcp-tools/fabric';
import { oauthFabricAuth } from '@/lib/mcp-tools/fabric/fabric-auth';
import { shortFabricScope } from '@/lib/fabric-scopes';
import { registerPowerBiTools, POWERBI_MCP_CONNECTOR } from '@/lib/mcp-tools/powerbi';
import { oauthPowerBiAuth } from '@/lib/mcp-tools/powerbi/powerbi-auth';
import { shortPowerBiScope } from '@/lib/powerbi-scopes';
import { registerBitbucketTools, BITBUCKET_MCP_CONNECTOR } from '@/lib/mcp-tools/bitbucket';
import { oauthBitbucketAuth } from '@/lib/mcp-tools/bitbucket/bitbucket-auth';
import { registerGitHubTools, GITHUB_MCP_CONNECTOR } from '@/lib/mcp-tools/github';
import { oauthGitHubAuth } from '@/lib/mcp-tools/github/github-auth';
import { registerSalesforceTools, SALESFORCE_MCP_CONNECTOR } from '@/lib/mcp-tools/salesforce';
import {
  registerSalesforceAdminTools,
  SALESFORCE_ADMIN_MCP_CONNECTOR,
} from '@/lib/mcp-tools/salesforce-admin';
import { oauthSalesforceAdminAuth } from '@/lib/mcp-tools/salesforce-admin/auth';
import { oauthSalesforceAuth } from '@/lib/mcp-tools/salesforce/salesforce-auth';
import { resolveToolExposure } from '@renkei/connector-fileshares';
import {
  connectedServerIds,
  getToolLists,
  listServers,
  mcpCapabilityKey,
  takenUp,
} from '@renkei/connector-mcp';
import { getConnectorPrefs } from '@renkei/user-prefs';
import { isStale, refreshInBackground } from '@/lib/mcp-servers/remote';
import { ensureWatching } from '@/lib/mcp-servers/watch';
import { registerMcpServerTools, type McpServerRegistration } from '@/lib/mcp-tools/mcp-servers';
import { registerFileshareTools, FILESHARES_MCP_CONNECTOR } from '@/lib/mcp-tools/fileshares';
import { userFileshareAuth } from '@/lib/mcp-tools/fileshares/fileshare-auth';
import { listConnectedInstances as listConnectedMirth } from '@renkei/connector-mirth';
import { normalizePermissions as normalizeMirthPermissions } from '@renkei/connector-mirth/pure';
import { registerMirthTools, MIRTH_MCP_CONNECTOR } from '@/lib/mcp-tools/mirth';
import {
  onAllowedInstances as onAllowedMirth,
  userMirthAuth,
} from '@/lib/mcp-tools/mirth/mirth-auth';
import { listConnectedInstances as listConnectedAdManager } from '@renkei/connector-admanager';
import { normalizePermissions as normalizeAdManagerPermissions } from '@renkei/connector-admanager/pure';
import { instanceKey, type ServerProduct } from '@/lib/connectors/instance-keys';
import { registerAdManagerTools, ADMANAGER_MCP_CONNECTOR } from '@/lib/mcp-tools/admanager';
import {
  onAllowedInstances as onAllowedAdManager,
  userAdManagerAuth,
} from '@/lib/mcp-tools/admanager/admanager-auth';
import { registerOnbaseTools, ONBASE_MCP_CONNECTOR } from '@/lib/mcp-tools/onbase';
import {
  registerOnbaseAdminTools,
  ONBASE_ADMIN_MCP_CONNECTOR,
} from '@/lib/mcp-tools/onbase/admin-tools';
import { oauthOnbaseAuth, oauthOnbaseAdminAuth } from '@/lib/mcp-tools/onbase/onbase-auth';
import {
  registerSandboxTools,
  SANDBOX_MCP_CONNECTOR,
  sandboxWorkerConfigured,
} from '@/lib/mcp-tools/sandbox';
import { registerBatchJobTools, BATCH_JOBS_MCP_CONNECTOR } from '@/lib/mcp-tools/batch-jobs';
import {
  registerWebSearchTools,
  webSearchConfigured,
  WEB_SEARCH_CONNECTOR,
} from '@/lib/mcp-tools/web-search';
import { registerSummaryTools, type SummaryProvider } from '@/lib/mcp-tools/summary';
import { collectCalendar, collectUnreadMail } from '@/lib/mcp-tools/summary/collect-outlook';
import { collectSprint, collectWorkItems } from '@/lib/mcp-tools/summary/collect-jira';
import { collectZoom } from '@/lib/mcp-tools/summary/collect-zoom';
import { collectWebex } from '@/lib/mcp-tools/summary/collect-webex';
import {
  collectSharePointChanges,
  collectConfluenceChanges,
} from '@/lib/mcp-tools/summary/collect-docs';
import type { MCPToolContext } from '@/lib/mcp-tools/common';
import { narrowedScopes } from '@/lib/mcp-tools/narrowed-scopes';
import { withSchemaGuard } from '@/lib/mcp-tools/schema-guard';

/** Which connectors this caller has connected, and on what scopes. */
export interface ConnectorAvailability {
  knowledgeAvailable: boolean;
  webexAvailable: boolean;
  webexScopes: string[];
  microsoftAvailable: boolean;
  graphScopes: string[];
  sharepointAvailable: boolean;
  /**
   * The scopes SharePoint's tools are gated on: the caller's own Microsoft
   * grant's, or the organization account's that stands in for it.
   */
  sharepointScopes: string[];
  onedriveAvailable: boolean;
  teamsAvailable: boolean;
  onenoteAvailable: boolean;
  /** A SEPARATE connector/grant from microsoftAvailable — the second Entra app registration. */
  entraDeveloperAvailable: boolean;
  entraDeveloperScopes: string[];
  /** A SEPARATE connector/grant again — the third Entra app registration, Fabric's API alone. */
  fabricAvailable: boolean;
  fabricScopes: string[];
  /** And again — the fourth Entra app registration, Power BI's API alone. */
  powerbiAvailable: boolean;
  powerbiScopes: string[];
  zoomAvailable: boolean;
  zoomScopes: string[];
  confluenceAvailable: boolean;
  confluenceScopes: string[];
  /** A SEPARATE connector/grant from Jira — the fifth Atlassian app, classic scopes. */
  jiraAdminAvailable: boolean;
  jiraAdminScopes: string[];
  /** The person's own Atlassian API token, beside the admin grant — the Automation API's only key. */
  jiraAdminTokenAvailable: boolean;
  bitbucketAvailable: boolean;
  bitbucketScopes: string[];
  githubAvailable: boolean;
  githubScopes: string[];
  salesforceAvailable: boolean;
  /** Renkei's own capabilities on the Salesforce grant (lib/salesforce-scopes.ts). */
  salesforceScopes: string[];
  /** Any connection to a Salesforce admin connector (org). */
  salesforceAdminAvailable: boolean;
  /** The union of those connections' capabilities (lib/salesforce-admin-scopes.ts). */
  salesforceAdminScopes: string[];
  filesharesAvailable: boolean;
  /** Whether any connected share exposes write tools / delete to the LLM. */
  fileshareWrite: boolean;
  fileshareDelete: boolean;
  /** Same shape as file shares: the caller's own Mirth instance connections. */
  mirthAvailable: boolean;
  /** The union of the permissions granted on the caller's connected instances. */
  mirthPermissions: string[];
  /** The Mirth servers the caller connected: each a connector of its own. */
  mirthInstanceIds: string[];
  /** Same shape as Mirth: the caller's own ADManager Plus instance connections. */
  admanagerAvailable: boolean;
  /** The union of the permissions granted on the caller's connected instances. */
  admanagerPermissions: string[];
  /** The ADManager Plus servers the caller connected: each a connector of its own. */
  admanagerInstanceIds: string[];
  onbaseAvailable: boolean;
  /** A SEPARATE connector/grant from onbaseAvailable — see registerRenkeiTools. */
  onbaseAdminAvailable: boolean;
  sandboxAvailable: boolean;
  /** Org-wide, like knowledge: provisioned when an admin configured the web-search connector. */
  webSearchAvailable: boolean;
  /**
   * The remote MCP servers this caller can use, each with the tool list
   * cached for them. One capability key per server (`mcp-<slug>`): a server
   * is provisioned when the org enabled it and the caller either connected
   * it or it needs no sign-in. Their tools were listed over the network
   * earlier (mcp-servers/remote.ts); nothing here dials a server.
   */
  mcpServers: McpServerRegistration[];
  /**
   * The Atlassian products this caller reaches through one of the
   * organization's accounts, having connected none of their own
   * (lib/organization-accounts/connection.ts). Absent = every connection
   * is the caller's own.
   */
  organization?: {
    jira?: ProductConnection;
    jsm?: ProductConnection;
    confluence?: ProductConnection;
    sharepoint?: ProductConnection;
  };
  /**
   * Connectors whose account allows reading only (an organization account
   * with a read-only ceiling): nothing that changes something registers
   * for them, whatever else the caller is allowed.
   */
  readOnlyConnectors?: string[];
}

/**
 * The caller's remote MCP servers with their cached tools.
 *
 * A server is the caller's to use when the org enabled it and they took it
 * up: by signing in, where the server signs each person in; by adding it on
 * their Connectors page, where it needs no sign-in of theirs (an open
 * server, or one on a credential the organization holds). Adding is the
 * whole of taking up such a server, so here, and only for these, a
 * person's catalog selection decides whether tools register. A server on
 * the organization's credential that has none stored yet is nobody's.
 *
 * A server whose list is missing or stale is refreshed in the background —
 * never awaited, since this runs on every tools request.
 */
async function resolveMcpServers(subject: string): Promise<McpServerRegistration[]> {
  const servers = await listServers();
  if (!servers.ok) return [];
  const enabled = servers.val.filter((server) => server.enabled);
  if (enabled.length === 0) return [];
  const [connected, lists, prefs] = await Promise.all([
    connectedServerIds(subject),
    getToolLists(subject),
    // Fresh: the selection is saved by a route in another module graph, and
    // an added server must be usable on the very next request.
    getConnectorPrefs(subject, { fresh: true }),
  ]);
  if (!connected.ok || !lists.ok) return [];
  const taken = enabled.filter((server) =>
    takenUp(server, new Set(connected.val), new Set(prefs.added))
  );
  const entries: McpServerRegistration[] = [];
  for (const server of taken) {
    const cached = lists.val.get(server.id);
    if (!cached || isStale(cached.fetchedAt)) refreshInBackground(server, subject);
    // Where the server announces tool changes, hear them (watch.ts); where
    // it does not, the stale check above is the whole mechanism.
    ensureWatching(server, subject);
    if (!cached) continue;
    entries.push({
      id: server.id,
      slug: server.slug,
      name: server.name,
      url: server.url,
      transport: server.transport,
      authMode: server.authMode,
      tools: cached.tools,
    });
  }
  return entries;
}

// The "requested ∩ granted, or requested alone when granted is unrecognized"
// rule for Zoom and Bitbucket lives in narrowed-scopes.ts so that the
// code-space access check can share it without importing every tool;
// re-exported here for the callers that reach it through the registry.
export { narrowedScopes };

export async function resolveConnectorAvailability(
  subject: string,
  /** Who a shared bot's task is for, when not `subject` (a run token's `askedBy`). */
  askedBy: string | null = null,
  /** The servers, orgs and accounts the caller's token is kept to; absent = every one. */
  only?: readonly string[]
): Promise<ConnectorAvailability> {
  const work = { subject, askedBy, only };
  // The knowledge connector is provisioned org-wide when an embedding
  // provider is configured — its capabilities register only then.
  const knowledgeAvailable = (await resolveEmbeddingProvider()) !== null;

  // The WebEx user tools register only when this caller has connected
  // their own WebEx account (the grant is per-user, unlike the org bot).
  // Its scopes gate which of those tools register.
  const webexGrantRow = await grantRow(WEBEX_USER, subject);
  const webexAvailable = webexGrantRow !== undefined;
  // Gate on what the token actually carries when that is known; the
  // request is only the fallback for opaque tokens.
  const webexScopes = webexGrantRow
    ? (webexGrantRow.granted_scopes ?? webexGrantRow.requested_scopes)
    : [];

  // The Outlook tools register only when this caller has connected their
  // own Microsoft account. Same granted-over-requested rule as WebEx.
  const microsoftGrantRow = await grantRow(MICROSOFT, subject);
  const microsoftAvailable = microsoftGrantRow !== undefined;
  const graphScopes = microsoftGrantRow
    ? (microsoftGrantRow.granted_scopes ?? microsoftGrantRow.requested_scopes)
    : [];
  // One Microsoft grant backs three namespaces, so which of them a caller
  // has is a question about the SCOPES on that grant, not about a separate
  // connection: someone who connected for mail alone has no SharePoint.
  //
  // Where the caller has no SharePoint of their own, an organization
  // account of SharePoint may stand in (lib/organization-accounts): its own
  // Microsoft sign-in, carrying SharePoint's scopes alone. Outlook,
  // OneDrive, Teams and OneNote stay the caller's own, always.
  const ownSharepoint = microsoftAvailable && grantsSharePoint(graphScopes);
  const sharepointConnection = ownSharepoint
    ? undefined
    : await organizationConnectionFor('sharepoint', work);
  const sharepointAvailable = ownSharepoint || sharepointConnection !== undefined;
  const sharepointScopes = ownSharepoint
    ? graphScopes
    : (sharepointConnection?.row.granted_scopes ?? []);
  const onedriveAvailable =
    microsoftAvailable && graphScopes.some((scope) => scope.startsWith('Files.'));
  // Teams and OneNote are the fourth and fifth namespaces on that grant,
  // separated the same way: by the scope families that back them.
  const teamsAvailable = microsoftAvailable && grantsTeams(graphScopes);
  const onenoteAvailable =
    microsoftAvailable && graphScopes.some((scope) => scope.startsWith('Notes.'));

  // Entra Developer: the second Entra app registration, its own grant —
  // connecting Microsoft 365 does not connect it, and it does not need
  // Microsoft 365 connected. Same granted-over-requested rule (Graph tokens
  // carry scp); its tools resolve their access fresh per call too.
  const entraDeveloperGrantRow = await grantRow(ENTRA_DEVELOPER, subject);
  const entraDeveloperAvailable = entraDeveloperGrantRow !== undefined;
  const entraDeveloperScopes = entraDeveloperGrantRow
    ? (entraDeveloperGrantRow.granted_scopes ?? entraDeveloperGrantRow.requested_scopes)
    : [];

  // Microsoft Fabric: the third Entra app registration, its own grant, and
  // a token for Fabric's API alone. Granted over requested like the other
  // two; the token names its scopes short (no resource prefix), so the
  // requested ones are shortened to match when they answer instead.
  const fabricGrantRow = await grantRow(FABRIC, subject);
  const fabricAvailable = fabricGrantRow !== undefined;
  const fabricScopes = fabricGrantRow
    ? (fabricGrantRow.granted_scopes ?? fabricGrantRow.requested_scopes).map(shortFabricScope)
    : [];

  // Power BI: the fourth Entra app registration, on Fabric's rule exactly —
  // its own grant, a token for Power BI's API alone, scopes named short.
  const powerbiGrantRow = await grantRow(POWERBI, subject);
  const powerbiAvailable = powerbiGrantRow !== undefined;
  const powerbiScopes = powerbiGrantRow
    ? (powerbiGrantRow.granted_scopes ?? powerbiGrantRow.requested_scopes).map(shortPowerBiScope)
    : [];

  // Zoom inverts the rule: the token ALWAYS carries the Marketplace app's
  // full scope set (Zoom cannot narrow at consent), so bare granted would
  // erase the user's narrowing. Requested ∩ granted when both are known;
  // requested alone otherwise.
  const zoomGrantRow = await grantRow(ZOOM, subject);
  const zoomAvailable = zoomGrantRow !== undefined;
  const zoomScopes = zoomGrantRow
    ? narrowedScopes(zoomGrantRow.requested_scopes, zoomGrantRow.granted_scopes)
    : [];

  // The Confluence tools register only when this caller has connected the
  // third Atlassian app ("Renkei Confluence"). Same granted-over-requested
  // rule as WebEx/Microsoft — Confluence resolves its own access token
  // fresh per call (see confluence/client.ts), so only availability and
  // scopes are needed here.
  // The grant is the caller's own, or the organization's account for
  // Confluence where they have none and an admin opened one to them.
  const confluenceConnection = await connectionFor('confluence', work);
  const confluenceGrantRow = confluenceConnection?.row;
  const confluenceAvailable = confluenceGrantRow !== undefined;
  const confluenceScopes = confluenceGrantRow
    ? (confluenceGrantRow.granted_scopes ?? confluenceGrantRow.requested_scopes)
    : [];

  // Jira Administration: the fifth Atlassian app, its own grant — connecting
  // Jira does not connect it, and it does not need Jira connected. Same
  // granted-over-requested rule as Confluence (a 3LO consent narrows the
  // token itself); its tools resolve their access fresh per call too.
  const jiraAdminGrantRow = await grantRow(ATLASSIAN_ADMIN, subject);
  const jiraAdminAvailable = jiraAdminGrantRow !== undefined;
  const jiraAdminScopes = jiraAdminGrantRow
    ? (jiraAdminGrantRow.granted_scopes ?? jiraAdminGrantRow.requested_scopes)
    : [];
  // The API token rides the admin connector: no grant without it means no
  // automation tools, however the token row stands.
  const jiraAdminTokenAvailable =
    jiraAdminAvailable && (await grantRow(ATLASSIAN_ADMIN_TOKEN, subject)) !== undefined;

  // Bitbucket inverts the Atlassian rule the same way Zoom does: the token
  // ALWAYS carries the OAuth consumer's full scope set (Bitbucket cannot
  // narrow at consent), so bare granted would erase the user's narrowing —
  // see narrowedScopes for the shared rule, including why an unrecognized
  // granted format (observed for Bitbucket) falls back to requested alone
  // instead of intersecting to nothing.
  const bitbucketGrantRow = await grantRow(ATLASSIAN_BITBUCKET, subject);
  const bitbucketAvailable = bitbucketGrantRow !== undefined;
  const bitbucketScopes = bitbucketGrantRow
    ? narrowedScopes(bitbucketGrantRow.requested_scopes, bitbucketGrantRow.granted_scopes)
    : [];

  // GitHub follows the same inverted rule as Zoom/Bitbucket: a GitHub
  // App's real permissions are fixed on the App's own registration, not
  // requested at authorize time, so the token always carries whatever
  // the App was configured with and bare granted would erase the user's
  // narrowing.
  const githubGrantRow = await grantRow(GITHUB, subject);
  const githubAvailable = githubGrantRow !== undefined;
  const githubScopes = githubGrantRow
    ? narrowedScopes(githubGrantRow.requested_scopes, githubGrantRow.granted_scopes)
    : [];

  // Salesforce: the token always carries `api` — the whole REST surface —
  // so, as for GitHub, what the person asked for in Renkei's own picker is
  // the narrowing. The token is opaque, so granted is null and requested
  // is the answer.
  //
  // A person can hold one connection per Salesforce connector (production,
  // each sandbox), so registration takes the union of their connections'
  // capabilities; each call is then checked against the one connection it
  // runs on (salesforce/org-choice.ts).
  const salesforceGrantRows = (
    await getDataStore().providerGrants.listForSubject(subject, { provider: SALESFORCE })
  ).map((grant) => ({
    requested_scopes: grant.requestedScopes,
    granted_scopes: grant.grantedScopes,
  }));
  // Where the person has not connected an org themselves, the
  // organization's account for it stands in, with the capabilities its
  // ceiling leaves (lib/organization-accounts/salesforce.ts).
  const organizationSalesforce = await organizationSalesforceFor(work, () =>
    orgsOpenTo({ subject, connectorInstances: only }, SALESFORCE_CRM_KIND)
  );
  const salesforceAvailable = salesforceGrantRows.length > 0 || organizationSalesforce.length > 0;
  const salesforceScopes = [
    ...new Set([
      ...salesforceGrantRows.flatMap((row) =>
        narrowedScopes(row.requested_scopes, row.granted_scopes)
      ),
      ...organizationSalesforce.flatMap((connection) => connection.requestedScopes),
    ]),
  ];

  // The Salesforce admin connector: the same shape, on its own grants.
  const salesforceAdminGrantRows = (
    await getDataStore().providerGrants.listForSubject(subject, { provider: SALESFORCE_ADMIN })
  ).map((grant) => ({
    requested_scopes: grant.requestedScopes,
    granted_scopes: grant.grantedScopes,
  }));
  const salesforceAdminAvailable = salesforceAdminGrantRows.length > 0;
  const salesforceAdminScopes = [
    ...new Set(
      salesforceAdminGrantRows.flatMap((row) =>
        narrowedScopes(row.requested_scopes, row.granted_scopes)
      )
    ),
  ];

  // File shares are the one connector with no provider_grants row: the
  // caller's own stored connections stand in for the OAuth grant, and the
  // exposure they chose per share decides which tool FAMILIES register —
  // any connection mounts the read tools; write and delete each need an
  // explicit opt-in somewhere. Any error reads as "not provisioned" — the
  // fail-closed direction.
  const fileshareExposure = await resolveToolExposure(subject);
  const filesharesAvailable = fileshareExposure.ok && fileshareExposure.val.read;
  const fileshareWrite = fileshareExposure.ok && fileshareExposure.val.write;
  const fileshareDelete = fileshareExposure.ok && fileshareExposure.val.del;

  // Mirth Connect follows the file-share shape exactly: no provider_grants
  // row, the caller's own per-instance connections stand in for the grant,
  // and the exposure they chose per instance decides which families
  // register (act and destructive only on opt-in). Errors read as "not
  // provisioned".
  const mirthConnected = await listConnectedMirth(subject);
  const mirthServers = mirthConnected.ok ? mirthConnected.val : [];
  const mirthAvailable = mirthServers.length > 0;
  const mirthPermissions = normalizeMirthPermissions(
    mirthServers.flatMap((entry) => entry.connection.permissions)
  );
  const mirthInstanceIds = mirthServers.map((entry) => entry.instance.id);

  // ADManager Plus follows the same shape as Mirth: no provider_grants
  // row, the caller's own per-instance connections stand in for the
  // grant, and the exposure they chose per instance decides which
  // families register. Errors read as "not provisioned".
  const admanagerConnected = await listConnectedAdManager(subject);
  const admanagerServers = admanagerConnected.ok ? admanagerConnected.val : [];
  const admanagerAvailable = admanagerServers.length > 0;
  const admanagerPermissions = normalizeAdManagerPermissions(
    admanagerServers.flatMap((entry) => entry.connection.permissions)
  );
  const admanagerInstanceIds = admanagerServers.map((entry) => entry.instance.id);

  // OnBase carries one opaque IdP scope, so availability is simply "this
  // caller connected their OnBase account"; the API server enforces the
  // rest per request under their token.
  const onbaseGrantRow = await grantRow(ONBASE, subject);
  const onbaseAvailable = onbaseGrantRow !== undefined;

  // onbase-admin is a separate Hyland OAuth client with its own grant —
  // connecting one does not connect the other.
  const onbaseAdminGrantRow = await grantRow(ONBASE_ADMIN, subject);
  const onbaseAdminAvailable = onbaseAdminGrantRow !== undefined;

  // The sandbox has no external account to grant — it's Renkei's own
  // scratch space — so "available" just means this deployment runs the
  // worker at all (a deployment-level env check, not a per-caller lookup).
  const sandboxAvailable = sandboxWorkerConfigured();

  // Web search is provisioned org-wide, the embeddings/knowledge shape: an
  // admin configures one Azure OpenAI deployment and key, and the tool
  // registers for everyone — there is no per-user account to grant.
  const webSearchAvailable = await webSearchConfigured();

  const mcpServers = await resolveMcpServers(subject);

  return {
    knowledgeAvailable,
    webexAvailable,
    webexScopes,
    microsoftAvailable,
    graphScopes,
    sharepointAvailable,
    sharepointScopes,
    onedriveAvailable,
    teamsAvailable,
    onenoteAvailable,
    entraDeveloperAvailable,
    entraDeveloperScopes,
    fabricAvailable,
    fabricScopes,
    powerbiAvailable,
    powerbiScopes,
    zoomAvailable,
    zoomScopes,
    confluenceAvailable,
    confluenceScopes,
    jiraAdminAvailable,
    jiraAdminScopes,
    jiraAdminTokenAvailable,
    bitbucketAvailable,
    bitbucketScopes,
    githubAvailable,
    githubScopes,
    salesforceAvailable,
    salesforceScopes,
    salesforceAdminAvailable,
    salesforceAdminScopes,
    filesharesAvailable,
    fileshareWrite,
    fileshareDelete,
    mirthAvailable,
    mirthPermissions,
    mirthInstanceIds,
    admanagerAvailable,
    admanagerPermissions,
    admanagerInstanceIds,
    onbaseAvailable,
    onbaseAdminAvailable,
    sandboxAvailable,
    webSearchAvailable,
    mcpServers,
    ...(await organizationStandIns(work, confluenceConnection, sharepointConnection)),
  };
}

/**
 * Where the organization's accounts stand in for this caller: Jira and
 * Service Management when the caller has connected neither themselves,
 * and Confluence and SharePoint as resolved above. Service Management's tools run on the
 * Jira connection where there is no connection of their own, so they
 * read only when that one does.
 */
async function organizationStandIns(
  work: WorkFor,
  confluence: ProductConnection | undefined,
  sharepoint: ProductConnection | undefined
): Promise<Pick<ConnectorAvailability, 'organization' | 'readOnlyConnectors'>> {
  const [ownJira, ownJsm] = await Promise.all([
    grantRow(ATLASSIAN, work.subject),
    grantRow(ATLASSIAN_JSM, work.subject),
  ]);
  const jira = ownJira ? undefined : await organizationConnectionFor('jira', work);
  const jsm = ownJsm ? undefined : await organizationConnectionFor('jsm', work);
  const organization = {
    ...(jira ? { jira } : {}),
    ...(jsm ? { jsm } : {}),
    ...(confluence?.organization ? { confluence } : {}),
    ...(sharepoint?.organization ? { sharepoint } : {}),
  };
  if (Object.keys(organization).length === 0) return {};
  const jsmReadsOnly = jsm ? readsOnly(jsm) : !ownJsm && readsOnly(jira);
  return {
    organization,
    readOnlyConnectors: [
      ...(readsOnly(jira) ? [JIRA_CONNECTOR] : []),
      ...(jsmReadsOnly ? [JSM_CONNECTOR] : []),
      ...(readsOnly(confluence) ? [CONFLUENCE_MCP_CONNECTOR] : []),
      ...(readsOnly(sharepoint) ? [SHAREPOINT_MCP_CONNECTOR] : []),
    ],
  };
}

/**
 * The connectors a caller is provisioned for.
 *
 * Jira is unconditional: reaching either caller path at all requires their own
 * Jira grant.
 */
export function provisionedConnectorsFor(availability: ConnectorAvailability): string[] {
  return [
    JIRA_CONNECTOR,
    // Service Management's tools run on its own grant where the caller has
    // one and on the Jira grant where not, so it is provisioned as Jira is.
    JSM_CONNECTOR,
    // Cards live entirely in Renkei's own store — no external grant or
    // config to wait for, so every caller is provisioned for them.
    CARDS_CONNECTOR,
    // Same for projects: plain Renkei rows, scoped by who is on each.
    PROJECTS_CONNECTOR,
    // Same for agents: the definitions ARE Renkei rows.
    AGENTS_CONNECTOR,
    // Same for batch jobs: batch_jobs is a plain Renkei table, no external
    // grant or worker probe to wait for either.
    BATCH_JOBS_MCP_CONNECTOR,
    // Same for logs: it reads Renkei's own log store, self-scoped from the
    // caller's subject/accountId — no external grant to wait for either.
    LOGS_CONNECTOR,
    // Same for user memory: chat_user_memories is a plain Renkei table,
    // self-scoped from the caller's subject — no external grant either.
    USER_MEMORY_CONNECTOR,
    // Deployments read Renkei's own rows, but are part of working on a
    // repository: for someone with a Bitbucket or GitHub connection only.
    ...(availability.bitbucketAvailable || availability.githubAvailable
      ? [DEPLOYMENTS_CONNECTOR]
      : []),
    ...(availability.knowledgeAvailable ? [KNOWLEDGE_CONNECTOR] : []),
    ...(availability.webexAvailable ? [WEBEX_USER_MCP_CONNECTOR] : []),
    ...(availability.microsoftAvailable ? [OUTLOOK_MCP_CONNECTOR] : []),
    ...(availability.sharepointAvailable ? [SHAREPOINT_MCP_CONNECTOR] : []),
    ...(availability.onedriveAvailable ? [ONEDRIVE_MCP_CONNECTOR] : []),
    ...(availability.teamsAvailable ? [TEAMS_MCP_CONNECTOR] : []),
    ...(availability.onenoteAvailable ? [ONENOTE_MCP_CONNECTOR] : []),
    ...(availability.zoomAvailable ? [ZOOM_MCP_CONNECTOR] : []),
    ...(availability.confluenceAvailable ? [CONFLUENCE_MCP_CONNECTOR] : []),
    ...(availability.jiraAdminAvailable ? [JIRA_ADMIN_MCP_CONNECTOR] : []),
    ...(availability.entraDeveloperAvailable ? [ENTRA_DEVELOPER_MCP_CONNECTOR] : []),
    ...(availability.fabricAvailable ? [FABRIC_MCP_CONNECTOR] : []),
    ...(availability.powerbiAvailable ? [POWERBI_MCP_CONNECTOR] : []),
    ...(availability.bitbucketAvailable ? [BITBUCKET_MCP_CONNECTOR] : []),
    ...(availability.githubAvailable ? [GITHUB_MCP_CONNECTOR] : []),
    ...(availability.salesforceAvailable ? [SALESFORCE_MCP_CONNECTOR] : []),
    ...(availability.salesforceAdminAvailable ? [SALESFORCE_ADMIN_MCP_CONNECTOR] : []),
    ...(availability.filesharesAvailable ? [FILESHARES_MCP_CONNECTOR] : []),
    ...(availability.mirthAvailable ? [MIRTH_MCP_CONNECTOR] : []),
    ...(availability.admanagerAvailable ? [ADMANAGER_MCP_CONNECTOR] : []),
    ...(availability.onbaseAvailable ? [ONBASE_MCP_CONNECTOR] : []),
    ...(availability.onbaseAdminAvailable ? [ONBASE_ADMIN_MCP_CONNECTOR] : []),
    ...(availability.sandboxAvailable ? [SANDBOX_MCP_CONNECTOR] : []),
    ...(availability.webSearchAvailable ? [WEB_SEARCH_CONNECTOR] : []),
    // One key per connected Mirth or ADManager Plus server, beside the
    // product's: the product's key carries its tools, the server's says
    // whether a call may reach that server (instanceAllowed).
    ...availability.mirthInstanceIds.map((id) => instanceKey('mirth', id)),
    ...availability.admanagerInstanceIds.map((id) => instanceKey('admanager', id)),
    // One key per remote server — dynamic, so it is not in
    // REGISTERED_CONNECTOR_KEYS (which lists the fixed ones).
    ...availability.mcpServers.map((entry) => mcpCapabilityKey(entry.slug)),
  ];
}

/**
 * Every capability key registerRenkeiTools can mount a namespace under — the
 * set the connector catalog must cover. A key here with no catalog entry is
 * one an admin cannot switch off, scope to an audience, or even see named;
 * `connector-catalog.test.ts` reads this so forgetting the catalog fails
 * the suite instead of shipping an unlabelled, ungovernable connector.
 */
export const REGISTERED_CONNECTOR_KEYS: readonly string[] = [
  JIRA_CONNECTOR,
  JSM_CONNECTOR,
  CARDS_CONNECTOR,
  PROJECTS_CONNECTOR,
  AGENTS_CONNECTOR,
  BATCH_JOBS_MCP_CONNECTOR,
  LOGS_CONNECTOR,
  USER_MEMORY_CONNECTOR,
  DEPLOYMENTS_CONNECTOR,
  KNOWLEDGE_CONNECTOR,
  WEBEX_USER_MCP_CONNECTOR,
  OUTLOOK_MCP_CONNECTOR,
  SHAREPOINT_MCP_CONNECTOR,
  ONEDRIVE_MCP_CONNECTOR,
  TEAMS_MCP_CONNECTOR,
  ONENOTE_MCP_CONNECTOR,
  ZOOM_MCP_CONNECTOR,
  CONFLUENCE_MCP_CONNECTOR,
  JIRA_ADMIN_MCP_CONNECTOR,
  ENTRA_DEVELOPER_MCP_CONNECTOR,
  FABRIC_MCP_CONNECTOR,
  POWERBI_MCP_CONNECTOR,
  BITBUCKET_MCP_CONNECTOR,
  GITHUB_MCP_CONNECTOR,
  SALESFORCE_MCP_CONNECTOR,
  SALESFORCE_ADMIN_MCP_CONNECTOR,
  FILESHARES_MCP_CONNECTOR,
  MIRTH_MCP_CONNECTOR,
  ADMANAGER_MCP_CONNECTOR,
  ONBASE_MCP_CONNECTOR,
  ONBASE_ADMIN_MCP_CONNECTOR,
  SANDBOX_MCP_CONNECTOR,
  WEB_SEARCH_CONNECTOR,
];

/**
 * Register every tool this caller should have, each namespace behind its own
 * capability gate.
 *
 * The caller supplies the server, so the MCP route can hand in one wrapped in
 * usage tracking and the tools page can hand in one that only collects names.
 */
/**
 * Whether a call may reach one server of a product whose servers are
 * connectors of their own: the caller connected it, and the organization
 * has neither switched that server off nor kept it to an audience the
 * caller is outside. Asked on every call, of the server the call names.
 * It is a question about reaching the server, so an organization that is
 * read-only still passes; what a tool may do there is the tool's own gate.
 */
export function instanceAllowed(
  projection: CapabilityProjection,
  product: ServerProduct
): (instanceId: string) => boolean {
  return (instanceId) => {
    const connector = instanceKey(product, instanceId);
    return projection.allows({ id: connector, connector, kind: 'read' });
  };
}

export async function registerRenkeiTools(
  rawServer: McpServer,
  context: MCPToolContext,
  availability: ConnectorAvailability,
  projection: CapabilityProjection
): Promise<void> {
  /*
    Every tool registered below stamps its own results with read-or-act,
    derived from the same `readOnlyHint` rule the capability gate reads.
    Applied once, innermost — the capability gate wraps THIS, so a tool the
    projection refuses is never registered and never stamped.

    Registration is the only place that knows: `run-actions.ts` explains
    why nothing downstream can work it out, and asks for exactly this.
  */
  /*
    Every act tool that has no preview card of its own gets a generated
    one (generic-preview.ts), so chat can offer previews alone and an act
    never reaches a person's systems without a card. Registered once
    every module has run — see the flush at the end.
  */
  const { server, flush: flushGenericPreviews } = withActPreviews(
    withKindStamp(withSchemaGuard(rawServer)),
    context
  );

  const {
    webexAvailable,
    microsoftAvailable,
    sharepointAvailable,
    onedriveAvailable,
    teamsAvailable,
    onenoteAvailable,
    zoomAvailable,
    confluenceAvailable,
    jiraAdminAvailable,
    entraDeveloperAvailable,
    fabricAvailable,
    powerbiAvailable,
    bitbucketAvailable,
    githubAvailable,
    salesforceAvailable,
    salesforceAdminAvailable,
    filesharesAvailable,
    mirthAvailable,
    admanagerAvailable,
    onbaseAvailable,
    onbaseAdminAvailable,
    sandboxAvailable,
    webSearchAvailable,
  } = availability;

  await registerAllTools(
    withCapabilityGate(server, projection),
    withCapabilityGate(server, projection, JSM_CONNECTOR),
    context
  );
  await registerKnowledgeTools(
    withCapabilityGate(server, projection, KNOWLEDGE_CONNECTOR),
    context
  );
  registerCardTools(withCapabilityGate(server, projection, CARDS_CONNECTOR), context);
  // Projects are Renkei's own too: what a caller may do on one is its
  // roles' to say (lib/projects), for a person and for their bot.
  registerProjectTools(withCapabilityGate(server, projection, PROJECTS_CONNECTOR), context);
  registerAgentTools(withCapabilityGate(server, projection, AGENTS_CONNECTOR), context);
  // No worker-availability probe, unlike sandboxAvailable: batch_jobs is a
  // plain DB table, always there once migrated, and per-batch failures
  // (an unconfigured Mistral connector, an unreachable share) surface as a
  // failed batch, not a missing tool.
  registerBatchJobTools(withCapabilityGate(server, projection, BATCH_JOBS_MCP_CONNECTOR), context);
  // log_search reads Renkei's own log store. It registers the same for
  // every caller — the operator/tenant-wide branch is a runtime check
  // inside the tool itself (context.roles, migration 091), not a
  // registration-time gate: the tool exists for everyone, but what it
  // returns depends on the caller's role, matching the web Logs page.
  registerLogTools(withCapabilityGate(server, projection, LOGS_CONNECTOR), context);
  // report_list and report_get read what people reported to the
  // administrators: registered for an administrator only (the tool checks
  // the role again), beside the log they would read next.
  registerReportTools(withCapabilityGate(server, projection, LOGS_CONNECTOR), context);
  // user_memory_list reads (never writes) the same chat_user_memories a
  // chat's own chat_memory_* local tools read and write (apps/web/lib/
  // chat/user-memory-tools.ts) — owner-scoped from the caller's subject
  // exactly like cards. An agent run may see this memory, never add to
  // or remove from it; only the person's own chats or Memory page do that.
  registerUserMemoryTools(withCapabilityGate(server, projection, USER_MEMORY_CONNECTOR), context);
  // check_file_upload is cross-connector — any *_request_*_upload tool can
  // mint the slot it reads — so it registers on the raw server, ungated,
  // the way whoami does.
  registerUploadStatusTool(server, context);
  // resolve_date is a pure computation with no connector of its own — it
  // registers ungated too, and CHAT_ALWAYS_TOOLS (tool-config.ts) keeps it
  // offered on every chat turn whatever toolset is chosen, so a date is
  // never something the model has to work out or hallucinate.
  registerResolveDateTool(server, context);
  if (webexAvailable) {
    // Production's one path: the caller's own WebEx grant. Anything else (a
    // future sandbox credential) is injected by whoever calls
    // registerWebexUserTools directly — see webex.no-sandbox.test.ts.
    await registerWebexUserTools(
      withCapabilityGate(server, projection, WEBEX_USER_MCP_CONNECTOR),
      context,
      oauthWebexAuth(context)
    );
  }
  // Production's one path for all three Microsoft Graph connectors: the
  // caller's own grant, one instance shared since Outlook/SharePoint/
  // OneDrive all close over the same context. Same reasoning as WebEx/Zoom
  // above — see graph/graph-auth.ts.
  const graphAuth = oauthGraphAuth(context);
  if (microsoftAvailable) {
    await registerOutlookTools(
      withCapabilityGate(server, projection, OUTLOOK_MCP_CONNECTOR),
      context,
      graphAuth
    );
  }

  // Composed from the SAME availability the tool registration uses,
  // so the summary can never reach a source whose tools this caller
  // does not have. Order is the order it reads in.
  const declaredProviders: SummaryProvider[] = [
    ...(microsoftAvailable
      ? [
          {
            connector: OUTLOOK_MCP_CONNECTOR,
            label: 'Calendar',
            toolName: 'outlook_calendar_summary',
            collect: collectCalendar,
          },
          {
            connector: OUTLOOK_MCP_CONNECTOR,
            label: 'Unread mail',
            toolName: 'outlook_mail_summary',
            collect: collectUnreadMail,
          },
        ]
      : []),
    // Two Jira providers: a sprint is a STATE with its own dates,
    // work items are a WINDOW. Splitting them is what lets "what
    // moved yesterday" be asked without dragging the whole sprint in.
    {
      connector: JIRA_CONNECTOR,
      label: 'Sprint',
      toolName: 'sprint_summary',
      collect: collectSprint,
    },
    {
      connector: JIRA_CONNECTOR,
      label: 'Work items',
      toolName: 'work_item_summary',
      collect: collectWorkItems,
    },
    // "What changed for me" is a person's own question: never asked of
    // the organization's account.
    ...(sharepointAvailable && !context.sharepointOrganizationAccountId
      ? [
          {
            connector: SHAREPOINT_MCP_CONNECTOR,
            label: 'SharePoint documents',
            toolName: 'sharepoint_summary',
            collect: collectSharePointChanges,
          },
        ]
      : []),
    ...(confluenceAvailable
      ? [
          {
            connector: CONFLUENCE_MCP_CONNECTOR,
            label: 'Confluence pages',
            toolName: 'confluence_summary',
            collect: collectConfluenceChanges,
          },
        ]
      : []),
    ...(zoomAvailable
      ? [
          {
            connector: ZOOM_MCP_CONNECTOR,
            label: 'Zoom meetings',
            toolName: 'zoom_summary',
            collect: collectZoom,
          },
        ]
      : []),
    ...(webexAvailable
      ? [
          {
            connector: WEBEX_USER_MCP_CONNECTOR,
            label: 'WebEx unread',
            toolName: 'webex_summary',
            collect: collectWebex,
          },
        ]
      : []),
  ];

  // Each provider is checked against its OWN connector before it is offered.
  // Availability above only asks whether the caller connected the account;
  // this asks whether the org still permits that connector at all. Without it
  // an admin who switched Microsoft off would keep `outlook_mail_summary` —
  // registered behind the Jira gate, since the summary tools share one
  // registration — and it would go on calling Graph. Filtering here covers
  // both the standalone tool and what `daily_summary` reaches, because the
  // orchestrator loops over exactly this list.
  const summaryProviders = declaredProviders.filter((provider) =>
    projection.allows({ id: provider.toolName, connector: provider.connector, kind: 'read' })
  );
  registerSummaryTools(
    withCapabilityGate(server, projection, JIRA_CONNECTOR),
    context,
    summaryProviders
  );

  // graphAuth (declared above, shared with Outlook) covers SharePoint,
  // OneDrive, Teams and OneNote too — all five close over the same context.
  // SharePoint alone may go out on the organization's account instead,
  // where the caller has none of their own (resolveConnectorAvailability).
  if (sharepointAvailable) {
    await registerSharePointTools(
      withCapabilityGate(server, projection, SHAREPOINT_MCP_CONNECTOR),
      context,
      context.sharepointOrganizationAccountId
        ? organizationGraphAuth(context, context.sharepointOrganizationAccountId)
        : graphAuth
    );
  }
  if (onedriveAvailable) {
    await registerOneDriveTools(
      withCapabilityGate(server, projection, ONEDRIVE_MCP_CONNECTOR),
      context,
      graphAuth
    );
  }
  if (teamsAvailable) {
    await registerTeamsTools(
      withCapabilityGate(server, projection, TEAMS_MCP_CONNECTOR),
      context,
      graphAuth
    );
  }
  if (onenoteAvailable) {
    await registerOneNoteTools(
      withCapabilityGate(server, projection, ONENOTE_MCP_CONNECTOR),
      context,
      graphAuth
    );
  }
  if (zoomAvailable) {
    // Production's one path: the caller's own Zoom grant. See webex's
    // identical comment above — the same reasoning applies here.
    await registerZoomTools(
      withCapabilityGate(server, projection, ZOOM_MCP_CONNECTOR),
      context,
      oauthZoomAuth(context)
    );
  }
  if (confluenceAvailable) {
    await registerConfluenceTools(
      withCapabilityGate(server, projection, CONFLUENCE_MCP_CONNECTOR),
      context,
      oauthConfluenceAuth(context)
    );
  }
  if (jiraAdminAvailable) {
    // A SEPARATE connector from Jira — its own Atlassian app (classic
    // scopes), grant and capability gate, the onbase-admin arrangement — so
    // it can be switched off or audience-limited on its own. Its scope gate
    // sits inside registerJiraAdminTools, like Confluence's.
    await registerJiraAdminTools(
      withCapabilityGate(server, projection, JIRA_ADMIN_MCP_CONNECTOR),
      context,
      oauthJiraAdminAuth(context)
    );
  }
  if (entraDeveloperAvailable) {
    // A SEPARATE connector from Microsoft 365 — the second Entra app
    // registration, its own grant and capability gate, the jira-admin
    // arrangement — so it can be switched off or audience-limited on its
    // own. Its scope gate sits inside registerEntraDeveloperTools.
    await registerEntraDeveloperTools(
      withCapabilityGate(server, projection, ENTRA_DEVELOPER_MCP_CONNECTOR),
      context,
      oauthEntraAuth(context)
    );
  }
  if (fabricAvailable) {
    // A SEPARATE connector again — the third Entra app registration, whose
    // token is for Fabric's API alone. Its scope gate sits inside
    // registerFabricTools.
    await registerFabricTools(
      withCapabilityGate(server, projection, FABRIC_MCP_CONNECTOR),
      context,
      oauthFabricAuth(context)
    );
  }
  if (powerbiAvailable) {
    // The fourth Entra app registration, whose token is for Power BI's API
    // alone. Its scope gate sits inside registerPowerBiTools.
    await registerPowerBiTools(
      withCapabilityGate(server, projection, POWERBI_MCP_CONNECTOR),
      context,
      oauthPowerBiAuth(context)
    );
  }
  if (bitbucketAvailable || githubAvailable) {
    // How the caller's code spaces stand — deployments reported, health
    // check-ins — from Renkei's own rows, for someone with a code host.
    registerDeploymentsTools(
      withCapabilityGate(server, projection, DEPLOYMENTS_CONNECTOR),
      context
    );
    // The pipeline-secrets card's Save (app-only): a value the person types
    // there goes to the host from here, never through a model.
    registerPipelineSecretsTools(
      withCapabilityGate(server, projection, DEPLOYMENTS_CONNECTOR),
      context
    );
  }
  if (bitbucketAvailable) {
    // Production's one path: the caller's own Bitbucket grant. Same
    // reasoning as WebEx/Zoom/Confluence above.
    await registerBitbucketTools(
      withCapabilityGate(server, projection, BITBUCKET_MCP_CONNECTOR),
      context,
      oauthBitbucketAuth(context)
    );
  }
  if (githubAvailable) {
    // Production's one path: the caller's own grant on Renkei's GitHub
    // App. Same reasoning as WebEx/Zoom/Confluence/Bitbucket above.
    await registerGitHubTools(
      withCapabilityGate(server, projection, GITHUB_MCP_CONNECTOR),
      context,
      oauthGitHubAuth(context)
    );
  }
  if (salesforceAvailable) {
    // Production's one path: the caller's own grant on the organization's
    // Salesforce app. Its capability gate sits inside registerSalesforceTools
    // and fails closed on a missing capability list.
    registerSalesforceTools(
      withCapabilityGate(server, projection, SALESFORCE_MCP_CONNECTOR),
      context,
      oauthSalesforceAuth(context)
    );
  }
  if (salesforceAdminAvailable) {
    // The caller's own grants on the organization's admin connectors: reads only.
    registerSalesforceAdminTools(
      withCapabilityGate(server, projection, SALESFORCE_ADMIN_MCP_CONNECTOR),
      context,
      oauthSalesforceAdminAuth(context)
    );
  }
  if (filesharesAvailable) {
    // No scope gate: fileshares has no OAuth scopes. The caller's per-share
    // exposure choice shapes which families register (write/delete only on
    // opt-in), and every act handler re-checks the choice fresh per call;
    // authorization itself is the file server judging the caller's own
    // account.
    registerFileshareTools(
      withCapabilityGate(server, projection, FILESHARES_MCP_CONNECTOR),
      context,
      userFileshareAuth(context),
      { write: availability.fileshareWrite, del: availability.fileshareDelete }
    );
  }
  if (mirthAvailable) {
    // The file-share arrangement again: no OAuth scopes, the caller's
    // per-instance permissions decide which tools register (a tool mounts
    // when some connected instance grants its permission), every handler
    // re-checks the permission on the instance named fresh per call, and
    // authorization itself is the Mirth server judging the caller's own
    // account.
    registerMirthTools(
      withCapabilityGate(server, projection, MIRTH_MCP_CONNECTOR),
      context,
      onAllowedMirth(userMirthAuth(context), instanceAllowed(projection, 'mirth')),
      { permissions: availability.mirthPermissions }
    );
  }
  if (admanagerAvailable) {
    // The file-share/Mirth arrangement again: no OAuth scopes, the
    // caller's per-instance permissions decide which tools register,
    // every handler re-checks the permission on the instance named fresh
    // per call, and authorization itself is ADManager Plus judging the
    // caller's own authtoken (its scope and the technician's rights).
    registerAdManagerTools(
      withCapabilityGate(server, projection, ADMANAGER_MCP_CONNECTOR),
      context,
      onAllowedAdManager(userAdManagerAuth(context), instanceAllowed(projection, 'admanager')),
      { permissions: availability.admanagerPermissions }
    );
  }
  if (onbaseAvailable) {
    // No scope gate: the Hyland IdP mints one opaque Document Management
    // scope, so there is nothing finer to gate on — document-level
    // authorization is OnBase's own, per request under the user's token.
    registerOnbaseTools(
      withCapabilityGate(server, projection, ONBASE_MCP_CONNECTOR),
      context,
      oauthOnbaseAuth(context)
    );
  }
  if (onbaseAdminAvailable) {
    // A SEPARATE connector from onbaseAvailable above — its own Hyland
    // OAuth client, its own grant, its own capability gate — exactly as
    // Jira/JSM/Confluence/Bitbucket are four separate Atlassian connectors
    // rather than one. A caller may have either without the other.
    registerOnbaseAdminTools(
      withCapabilityGate(server, projection, ONBASE_ADMIN_MCP_CONNECTOR),
      context,
      oauthOnbaseAdminAuth(context)
    );
  }
  if (sandboxAvailable) {
    // No scope gate and no per-caller grant to check: every signed-in
    // caller on a deployment that runs worker-sandbox gets the same
    // scratch space, scoped to their own (tenantId, subject).
    await registerSandboxTools(
      withCapabilityGate(server, projection, SANDBOX_MCP_CONNECTOR),
      context
    );
  }
  if (webSearchAvailable) {
    // No scope gate and no per-caller grant: one org-wide deployment and
    // key serve every caller, and the tool re-resolves that config per call
    // so an admin's rotation or disable bites within the config cache TTL.
    registerWebSearchTools(withCapabilityGate(server, projection, WEB_SEARCH_CONNECTOR), context);
  }
  // Remote MCP servers: each its own capability key, so the org can switch
  // one off, scope it to an audience, or the person hide a tool, per server.
  for (const entry of availability.mcpServers) {
    registerMcpServerTools(
      withCapabilityGate(server, projection, mcpCapabilityKey(entry.slug)),
      context,
      entry
    );
  }
  flushGenericPreviews();
}
