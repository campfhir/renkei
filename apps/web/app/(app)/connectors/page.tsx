import React from 'react';
import { redirect } from 'next/navigation';
import { getDataStore } from '@renkei/db';
import { wrapAsync } from '@campfhir/safe-functions/helpers';
import {
  countAwaitingReview as countJiraAwaitingReview,
  countPendingChangeRequests,
} from '@/lib/jira-admin/change-requests';
import { getSessionFromCookies } from '@/lib/session';
import { signInUrl } from '@/lib/sign-in-url';
import JiraConnector, { JiraNotEnabled } from './jira-connector';
import JsmConnector from './jsm-connector';
import JiraAdminConnector from './jira-admin-connector';
import ConfluenceConnector from './confluence-connector';
import BitbucketConnector from './bitbucket-connector';
import { ConnectorRow } from './connector-shell';
import {
  parseInstanceKey,
  productOfKey,
  type InstanceProduct,
} from '@/lib/connectors/instance-keys';
import WebexUserConnector from './webex-user-connector';
import MicrosoftConnector from './microsoft-connector';
import EntraDeveloperConnector from './entra-developer-connector';
import FabricConnector from './fabric-connector';
import PowerBiConnector from './powerbi-connector';
import ZoomConnector from './zoom-connector';
import GitHubConnector from './github-connector';
import SalesforceConnector, { SalesforceOrphanedConnections } from './salesforce-connector';
import OnBaseConnector from './onbase-connector';
import OnBaseAdminConnector from './onbase-admin-connector';
import McpEndpoint from './mcp-endpoint';
import CliCard from './cli-card';
import FilesharesConnector from './fileshares-connector';
import McpServerCard from './mcp-server-card';
import MirthConnector from './mirth-connector';
import AdManagerConnector from './admanager-connector';
import SandboxSecrets from './sandbox-secrets';
import { AddConnectorButton, RemovableProducts } from './catalog-controls';
import type { CatalogItem } from './add-connector-modal';
import { listSharesWithConnection } from '@renkei/connector-fileshares';
import { listInstancesWithConnection } from '@renkei/connector-mirth';
import { getToolLists, mcpCapabilityKey } from '@renkei/connector-mcp';
import { iconSources } from '@/lib/mcp-servers/parse';
import { listInstancesWithConnection as listAdManagerInstancesWithConnection } from '@renkei/connector-admanager';
import { sandboxBrowserEnabled, sbSecretsList } from '@/lib/sandbox/service-client';
import {
  WEBEX_USER,
  ATLASSIAN,
  ATLASSIAN_JSM,
  ATLASSIAN_CONFLUENCE,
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
} from '@renkei/provider-grants';
import { WEBEX_USER_CONNECTOR } from '@/lib/webex-app';
import { MICROSOFT_CONNECTOR } from '@/lib/microsoft-app';
import { ENTRA_DEVELOPER_CONNECTOR } from '@/lib/entra-developer-app';
import { FABRIC_CONNECTOR } from '@/lib/fabric-app';
import { POWERBI_CONNECTOR } from '@/lib/powerbi-app';
import { ZOOM_CONNECTOR } from '@/lib/zoom-app';
import { GITHUB_CONNECTOR } from '@/lib/github-app';
import { listSalesforceConnectors } from '@/lib/salesforce-app';
import { listSalesforceConnections } from '@/lib/salesforce-grants';
import { SALESFORCE_ADMIN_KIND, SALESFORCE_CRM_KIND } from '@/lib/salesforce-kinds';
import { takesChanges } from '@renkei/connector-salesforce';
import {
  countAwaitingReview as countSalesforceAwaitingReview,
  countPendingChangeRequests as countSalesforceAdminChanges,
} from '@/lib/salesforce-admin/change-requests';
import { ROLE_OPERATOR } from '@/lib/access';
import { DEFAULT_WEBEX_USER_SCOPES } from '@/lib/webex-scopes';
import { DEFAULT_MICROSOFT_SCOPES } from '@/lib/microsoft-scopes';
import { DEFAULT_ENTRA_DEVELOPER_SCOPES } from '@/lib/entra-developer-scopes';
import { DEFAULT_FABRIC_SCOPES } from '@/lib/fabric-scopes';
import { DEFAULT_POWERBI_SCOPES } from '@/lib/powerbi-scopes';
import { DEFAULT_ZOOM_SCOPES } from '@/lib/zoom-scopes';
import { DEFAULT_GITHUB_SCOPES } from '@/lib/github-scopes';
import {
  usableAtlassianCeiling,
  usableAtlassianJsmCeiling,
  usableAtlassianConfluenceCeiling,
  usableAtlassianBitbucketCeiling,
  usableAtlassianAdminCeiling,
} from '@/lib/atlassian-scopes';
import { resolveUserCatalog } from '@/lib/connectors/user-catalog';
import { resolveAudienceAllows } from '@/lib/connectors/audience';
import { connectorEntryFor } from '@/lib/connector-catalog';
import { availableCliDownloads } from '@/lib/cli/downloads';
import {
  anyConnectorCard,
  atlassianProducts,
  catalogItems as catalogItemsOf,
  ceilingFrom,
  connectorCards,
  microsoftShownKeys,
  pageSections,
  suiteOf,
  removableProducts,
  storedScopes,
  webexAllSpaces,
  type ConnectorCard,
} from './connectors-page.model';

/** The label the catalog gives a capability key, for the remove links. */
function catalogLabelOf(capabilityKey: string): string {
  return connectorEntryFor(capabilityKey)?.label ?? capabilityKey;
}

/**
 * The user's own connections: the connectors they added or connected, the
 * catalog of what else the org offers them, and the MCP endpoint URL to
 * paste into an LLM app.
 *
 * What is on the page is added ∪ connected (lib/connectors/user-catalog.ts),
 * so a connection made before the catalog existed keeps its card. What is
 * offered is what the org enabled, did not switch off, and — where an admin
 * scoped a connector to an audience — meant for this person. What exists in
 * the code but is not provisioned here is not this user's business.
 *
 * Which cards, in what order, which need setup, and what each hosts are
 * connectors-page.model.ts's; this reads the store and draws.
 */
export default async function ConnectorsPage(): Promise<React.ReactNode> {
  const session = await getSessionFromCookies();
  if (!session) {
    redirect(signInUrl(`/connectors`));
  }

  // Fresh, because this page is where selections are saved from: a route
  // handler wrote the row, and this server component holds its own cache.
  // Non-secret settings carry the org's scope ceiling, which the connect
  // cards let the user narrow; their secrets are never read here.
  const loaded = await wrapAsync(async () => {
    const audienceAllows = await resolveAudienceAllows(session.subject);
    const userCatalog = await resolveUserCatalog(session.subject, {
      audienceAllows,
      fresh: true,
    });
    const enabledConfigs = await getDataStore().connectorConfigs.list({ enabledOnly: true });
    return { catalog: userCatalog, configs: enabledConfigs };
  }, 'DB_ERROR' as const);
  if (!loaded.ok) {
    return (
      <div className="mx-auto max-w-4xl">
        <h1 className="mb-1 text-xl font-bold">Connectors</h1>
        <p className="text-sm text-red-700 dark:text-red-400">The database is unavailable.</p>
      </div>
    );
  }
  const { catalog, configs } = loaded.val;
  const { shown, grants } = catalog;

  const settingsOf = (connector: string) =>
    configs.find((c) => c.connector === connector)?.settings;

  // File shares have no connector_configs row: an admin registers each
  // share's connection details, and this person connects it with their own
  // credentials right on the card. Every enabled share is offered.
  const fileshareRows = shown.has('fileshares')
    ? await listSharesWithConnection(session.subject)
    : null;
  const connectableShares =
    fileshareRows && fileshareRows.ok
      ? fileshareRows.val.map((entry) => ({
          id: entry.share.id,
          name: entry.share.name,
          protocol: entry.share.protocol,
          host: entry.share.host,
          shareName: entry.share.shareName,
          connection: entry.connection
            ? {
                username: entry.connection.username,
                toolAccess: entry.connection.toolAccess,
                allowDelete: entry.connection.allowDelete,
              }
            : null,
        }))
      : [];

  // Mirth instances follow the same arrangement as file shares: an admin
  // registers each server, and this person connects it with their own
  // Mirth account right on the card. Every enabled instance is offered.
  const shownServers = (product: InstanceProduct) =>
    [...shown].some((key) => parseInstanceKey(key)?.product === product);
  const mirthRows = shownServers('mirth')
    ? await listInstancesWithConnection(session.subject)
    : null;
  const connectableMirthInstances =
    mirthRows && mirthRows.ok
      ? mirthRows.val.map((entry) => ({
          id: entry.instance.id,
          name: entry.instance.name,
          environment: entry.instance.environment,
          baseUrl: entry.instance.baseUrl,
          connection: entry.connection
            ? {
                username: entry.connection.username,
                permissions: entry.connection.permissions,
              }
            : null,
        }))
      : [];

  // ADManager Plus instances follow the same arrangement as Mirth: an
  // admin registers each server, and this person connects it with their
  // own authtoken right on the card. Every enabled instance is offered.
  const admanagerRows = shownServers('admanager')
    ? await listAdManagerInstancesWithConnection(session.subject)
    : null;
  const connectableAdManagerInstances =
    admanagerRows && admanagerRows.ok
      ? admanagerRows.val.map((entry) => ({
          id: entry.instance.id,
          name: entry.instance.name,
          environment: entry.instance.environment,
          baseUrl: entry.instance.baseUrl,
          connection: entry.connection
            ? {
                technicianName: entry.connection.technicianName,
                permissions: entry.connection.permissions,
              }
            : null,
        }))
      : [];

  // Browser secrets live on the sandbox worker, never in this app's tables:
  // the card exists only where the deployment runs the sandbox browser, and
  // the listing is names, fields and hosts — no values.
  const browserSecrets = (await sandboxBrowserEnabled())
    ? await sbSecretsList({ subject: session.subject })
    : null;

  // Filtered to catalog-known scopes: a ceiling saved before the granular
  // migration is all classic and degrades to the defaults until re-saved.
  const atlassianCeiling = usableAtlassianCeiling(storedScopes(settingsOf('atlassian')));
  const jsmCeiling = usableAtlassianJsmCeiling(storedScopes(settingsOf('atlassian-jsm')));
  const confluenceCeiling = usableAtlassianConfluenceCeiling(
    storedScopes(settingsOf('atlassian-confluence'))
  );
  const bitbucketCeiling = usableAtlassianBitbucketCeiling(
    storedScopes(settingsOf('atlassian-bitbucket'))
  );
  const jiraAdminCeiling = usableAtlassianAdminCeiling(storedScopes(settingsOf('atlassian-admin')));
  const webexCeiling = ceilingFrom(settingsOf(WEBEX_USER_CONNECTOR), DEFAULT_WEBEX_USER_SCOPES);
  const microsoftCeiling = ceilingFrom(settingsOf(MICROSOFT_CONNECTOR), DEFAULT_MICROSOFT_SCOPES);
  const entraDeveloperCeiling = ceilingFrom(
    settingsOf(ENTRA_DEVELOPER_CONNECTOR),
    DEFAULT_ENTRA_DEVELOPER_SCOPES
  );
  const fabricCeiling = ceilingFrom(settingsOf(FABRIC_CONNECTOR), DEFAULT_FABRIC_SCOPES);
  const powerbiCeiling = ceilingFrom(settingsOf(POWERBI_CONNECTOR), DEFAULT_POWERBI_SCOPES);
  const zoomCeiling = ceilingFrom(settingsOf(ZOOM_CONNECTOR), DEFAULT_ZOOM_SCOPES);
  const githubCeiling = ceilingFrom(settingsOf(GITHUB_CONNECTOR), DEFAULT_GITHUB_SCOPES);
  // One card per Salesforce connector (org) the admin switched on, each
  // connected separately; plus any connection to an org since removed —
  // for the CRM and the admin connector alike, each on its own grants.
  const salesforceKinds = await Promise.all(
    [SALESFORCE_CRM_KIND, SALESFORCE_ADMIN_KIND].map(async (kind) => {
      const all = await listSalesforceConnectors(kind);
      return {
        kind,
        connectors: all.filter((org) => org.enabled),
        connections: await listSalesforceConnections(session.subject, all, kind.provider),
      };
    })
  );
  const salesforceAdminShown = [...shown].some(
    (key) => productOfKey(key) === SALESFORCE_ADMIN_KIND.key
  );
  // An operator is the one who approves, so the card counts everything
  // waiting; anyone else's count is their own requests still undecided.
  const salesforcePending = salesforceAdminShown
    ? session.roles.includes(ROLE_OPERATOR)
      ? await countSalesforceAwaitingReview()
      : await countSalesforceAdminChanges(session.subject)
    : new Map<string, number>();

  // The caller's own grants, one query, mapped by provider — connection
  // state, and the scopes they previously authorized (seeding the picker on
  // reconnect).
  const atlassianGrant = grants.get(ATLASSIAN);
  const jsmGrant = grants.get(ATLASSIAN_JSM);
  const confluenceGrant = grants.get(ATLASSIAN_CONFLUENCE);
  const bitbucketGrant = grants.get(ATLASSIAN_BITBUCKET);
  const jiraAdminGrant = grants.get(ATLASSIAN_ADMIN);
  // The API token beside it: its display name is the email it belongs to.
  const jiraAdminToken = grants.get(ATLASSIAN_ADMIN_TOKEN);
  // Proposals wait for their owner on the review page; the card says how
  // many, so an agent's proposal is not only a notification away.
  const pendingJiraAdminChanges = jiraAdminGrant
    ? session.roles.includes(ROLE_OPERATOR)
      ? await countJiraAwaitingReview()
      : await countPendingChangeRequests(session.subject)
    : 0;
  const microsoftGrant = grants.get(MICROSOFT);
  const entraDeveloperGrant = grants.get(ENTRA_DEVELOPER);
  const fabricGrant = grants.get(FABRIC);
  const powerbiGrant = grants.get(POWERBI);
  const zoomGrant = grants.get(ZOOM);
  const githubGrant = grants.get(GITHUB);
  const onbaseGrant = grants.get(ONBASE);
  const onbaseAdminGrant = grants.get(ONBASE_ADMIN);
  const webexGrant = grants.get(WEBEX_USER);

  const enabledConfig = new Set(configs.map((c) => c.connector));
  const products = atlassianProducts(shown, enabledConfig);
  const catalogItems: CatalogItem[] = catalogItemsOf(catalog);

  // Remote MCP servers: each one this person added (or signed in to) is a
  // card of its own, under its own name. The server owns sign-in, so
  // "connected" is simply whether this person holds a grant on it.
  const shownMcpServers = catalog.mcpServers.filter((server) =>
    shown.has(mcpCapabilityKey(server.slug))
  );
  const mcpToolLists = shownMcpServers.length > 0 ? await getToolLists(session.subject) : null;
  const mcpServerViews = shownMcpServers.map((server) => ({
    id: server.id,
    slug: server.slug,
    name: server.name,
    host: new URL(server.url).host,
    transport: server.transport,
    authMode: server.authMode,
    iconSources: iconSources(server),
    context: server.context,
    connected: catalog.connected.has(mcpCapabilityKey(server.slug)),
    toolCount: mcpToolLists?.ok ? (mcpToolLists.val.get(server.id)?.tools.length ?? 0) : 0,
  }));
  const mcpLabels = new Map(
    catalog.mcpServers.map((server) => [mcpCapabilityKey(server.slug), server.name])
  );
  // A server's own entry (its product and name) is in the person's catalog.
  const offeredLabels = new Map(
    catalog.available.map((entry) => [entry.capabilityKey, entry.label])
  );
  const labelOf = (capabilityKey: string) =>
    mcpLabels.get(capabilityKey) ??
    offeredLabels.get(capabilityKey) ??
    catalogLabelOf(capabilityKey);
  const removable = (keys: readonly string[]) => removableProducts(catalog, keys, labelOf);

  const microsoftKeys = microsoftShownKeys(shown);
  const anyCard =
    anyConnectorCard(shown, mcpServerViews.length) ||
    // A connection to an org since removed still has a card to clear it from.
    salesforceKinds.some(({ connections }) => connections.some((c) => c.connector === null));

  /**
   * Each card, tagged with whether it has something a person added but
   * never finished connecting (connectors-page.model.ts). Those float to
   * their own section above everything else: a card you already use is a
   * reference, but a card you started and abandoned is the one thing on
   * this page that is actually blocking you.
   */
  const cards = connectorCards({
    shown,
    grants: new Set(grants.keys()),
    enabledConfigs: enabledConfig,
    salesforce: salesforceKinds.map(({ kind, connectors, connections }) => ({
      kindKey: kind.key,
      orgKeys: connectors.map((org) => org.key),
      connectedOrgs: connections.map((c) => c.connector),
    })),
    fileshares: connectableShares.map((share) => ({ connected: share.connection !== null })),
    mirth: connectableMirthInstances.map((instance) => ({
      id: instance.id,
      connected: instance.connection !== null,
    })),
    admanager: connectableAdManagerInstances.map((instance) => ({
      id: instance.id,
      connected: instance.connection !== null,
    })),
    mcpServers: mcpServerViews,
    browserSecrets: browserSecrets !== null,
  });

  function renderCard(card: ConnectorCard): React.ReactNode {
    if (card.kind === 'mcp-server') {
      const server = mcpServerViews.find((candidate) => candidate.slug === card.slug);
      if (!server) return null;
      return (
        <>
          <McpServerCard initial={server} />
          <RemovableProducts products={removable([card.key])} />
        </>
      );
    }
    if (card.kind === 'instance') {
      const remove = <RemovableProducts products={removable([card.key])} />;
      if (card.product === 'mirth') {
        const instance = connectableMirthInstances.find(({ id }) => id === card.instanceId);
        if (!instance) return null;
        return (
          <>
            <MirthConnector instance={instance} first={card.first} />
            {remove}
          </>
        );
      }
      const instance = connectableAdManagerInstances.find(({ id }) => id === card.instanceId);
      if (!instance) return null;
      return (
        <>
          <AdManagerConnector instance={instance} first={card.first} />
          {remove}
        </>
      );
    }
    if (card.kind === 'salesforce') {
      const entry = salesforceKinds.find(({ kind }) => kind.key === card.kindKey);
      const org = entry?.connectors.find((candidate) => candidate.key === card.orgKey);
      if (!entry || !org) return null;
      const { kind } = entry;
      const connection = entry.connections.find((c) => c.connector === org.key);
      return (
        <>
          <SalesforceConnector
            kind={kind}
            connectorKey={org.key}
            name={org.name}
            sandbox={org.sandbox}
            orgHost={org.host}
            connected={connection !== undefined}
            displayName={connection?.displayName ?? null}
            username={connection?.username ?? null}
            ceiling={kind.ceiling(org.scopes.join(' '))}
            priorScopes={connection?.requestedScopes ?? null}
            pendingChanges={salesforcePending.get(org.key) ?? 0}
            takesChanges={takesChanges(org)}
          />
          <RemovableProducts products={removable([card.key])} />
        </>
      );
    }
    if (card.kind === 'salesforce-removed') {
      const entry = salesforceKinds.find(({ kind }) => kind.key === card.kindKey);
      if (!entry) return null;
      return (
        <SalesforceOrphanedConnections
          kind={entry.kind}
          connections={entry.connections.filter((c) => c.connector === null)}
        />
      );
    }
    switch (card.key) {
      case 'jira':
        return (
          <>
            {products.jira ? (
              <JiraConnector
                connected={atlassianGrant !== undefined}
                displayName={atlassianGrant?.displayName ?? null}
                ceiling={atlassianCeiling}
                priorScopes={atlassianGrant?.requestedScopes ?? null}
              />
            ) : (
              <JiraNotEnabled />
            )}
            <RemovableProducts products={removable(['jira'])} />
          </>
        );
      case 'jsm':
        return (
          <>
            <JsmConnector
              connected={jsmGrant !== undefined}
              displayName={jsmGrant?.displayName ?? null}
              ceiling={jsmCeiling}
              priorScopes={jsmGrant?.requestedScopes ?? null}
            />
            <RemovableProducts products={removable(['jsm'])} />
          </>
        );
      case 'jira-admin':
        return (
          <>
            <JiraAdminConnector
              connected={jiraAdminGrant !== undefined}
              displayName={jiraAdminGrant?.displayName ?? null}
              ceiling={jiraAdminCeiling}
              priorScopes={jiraAdminGrant?.requestedScopes ?? null}
              changesHref={`/jira-admin/changes`}
              templatesHref={`/jira-admin/templates`}
              pendingChanges={pendingJiraAdminChanges}
              apiTokenFor={jiraAdminToken?.displayName ?? null}
            />
            <RemovableProducts products={removable(['jira-admin'])} />
          </>
        );
      case 'atlassian-confluence':
        return (
          <>
            <ConfluenceConnector
              connected={confluenceGrant !== undefined}
              displayName={confluenceGrant?.displayName ?? null}
              ceiling={confluenceCeiling}
              priorScopes={confluenceGrant?.requestedScopes ?? null}
            />
            <RemovableProducts products={removable(['atlassian-confluence'])} />
          </>
        );
      case 'atlassian-bitbucket':
        return (
          <>
            <BitbucketConnector
              connected={bitbucketGrant !== undefined}
              displayName={bitbucketGrant?.displayName ?? null}
              ceiling={bitbucketCeiling}
              priorScopes={bitbucketGrant?.requestedScopes ?? null}
            />
            <RemovableProducts products={removable(['atlassian-bitbucket'])} />
          </>
        );
      case 'webex':
        return (
          <>
            <WebexUserConnector
              connected={webexGrant !== undefined}
              displayName={webexGrant?.displayName ?? null}
              allSpaces={webexAllSpaces(webexGrant)}
              ceiling={webexCeiling}
              priorScopes={webexGrant?.requestedScopes ?? null}
            />
            <RemovableProducts products={removable(['webex'])} />
          </>
        );
      case 'microsoft':
        return (
          <>
            <MicrosoftConnector
              connected={microsoftGrant !== undefined}
              displayName={microsoftGrant?.displayName ?? null}
              ceiling={microsoftCeiling}
              priorScopes={microsoftGrant?.requestedScopes ?? null}
              shownKeys={microsoftKeys}
            />
            <RemovableProducts products={removable(microsoftKeys)} />
          </>
        );
      case 'entra-developer':
        // Its own card, not a panel in the Microsoft 365 one: a second Entra
        // app registration and a second consent (entra-developer-connector.tsx).
        return (
          <>
            <EntraDeveloperConnector
              connected={entraDeveloperGrant !== undefined}
              displayName={entraDeveloperGrant?.displayName ?? null}
              ceiling={entraDeveloperCeiling}
              priorScopes={entraDeveloperGrant?.requestedScopes ?? null}
            />
            <RemovableProducts products={removable(['entra-developer'])} />
          </>
        );
      case 'fabric':
        // Its own card: a third Entra app registration whose token is for
        // Fabric's API alone (fabric-connector.tsx).
        return (
          <>
            <FabricConnector
              connected={fabricGrant !== undefined}
              displayName={fabricGrant?.displayName ?? null}
              ceiling={fabricCeiling}
              priorScopes={fabricGrant?.requestedScopes ?? null}
            />
            <RemovableProducts products={removable(['fabric'])} />
          </>
        );
      case 'powerbi':
        // Its own card: a fourth Entra app registration whose token is for
        // Power BI's API alone (powerbi-connector.tsx).
        return (
          <>
            <PowerBiConnector
              connected={powerbiGrant !== undefined}
              displayName={powerbiGrant?.displayName ?? null}
              ceiling={powerbiCeiling}
              priorScopes={powerbiGrant?.requestedScopes ?? null}
            />
            <RemovableProducts products={removable(['powerbi'])} />
          </>
        );
      case 'zoom':
        return (
          <>
            {/* Scope drift the Marketplace app hides: Zoom silently drops any
                requested scope the app doesn't carry, and the only symptom is
                tools quietly not registering. Surface the difference here. */}
            <ZoomConnector
              connected={zoomGrant !== undefined}
              displayName={zoomGrant?.displayName ?? null}
              ceiling={zoomCeiling}
              priorScopes={zoomGrant?.requestedScopes ?? null}
            />
            <RemovableProducts products={removable(['zoom'])} />
          </>
        );
      case 'github':
        return (
          <>
            <GitHubConnector
              connected={githubGrant !== undefined}
              displayName={githubGrant?.displayName ?? null}
              ceiling={githubCeiling}
              priorScopes={githubGrant?.requestedScopes ?? null}
            />
            <RemovableProducts products={removable(['github'])} />
          </>
        );
      case 'onbase':
        return (
          <>
            <OnBaseConnector
              connected={onbaseGrant !== undefined}
              displayName={onbaseGrant?.displayName ?? null}
            />
            <RemovableProducts products={removable(['onbase'])} />
          </>
        );
      case 'onbase-admin':
        return (
          <>
            <OnBaseAdminConnector
              connected={onbaseAdminGrant !== undefined}
              displayName={onbaseAdminGrant?.displayName ?? null}
            />
            <RemovableProducts products={removable(['onbase-admin'])} />
          </>
        );
      case 'fileshares':
        return (
          <>
            <FilesharesConnector shares={connectableShares} />
            <RemovableProducts products={removable(['fileshares'])} />
          </>
        );
      case 'browser-secrets':
        // Not an "add and connect" surface: it never counts as needing setup.
        return <SandboxSecrets secrets={browserSecrets?.ok ? browserSecrets.val : []} />;
    }
  }

  const { needsSetup, settled, settledHeading } = pageSections(cards);
  const cliBuilds = await availableCliDownloads();
  // A link to a product whose servers are rows of their own lands on its first.
  const firstSalesforce = new Map<string, string>();
  for (const card of cards) {
    if (card.kind === 'salesforce' && !firstSalesforce.has(card.kindKey))
      firstSalesforce.set(card.kindKey, card.key);
  }
  // A link to a suite (`#connector-atlassian`) lands on its first row.
  const firstOfSuite = new Map<string, string>();
  for (const card of cards) {
    const suite = card.kind === 'single' ? suiteOf(card.key) : null;
    if (suite && !firstOfSuite.has(suite)) firstOfSuite.set(suite, card.key);
  }
  const rowAlias = (card: ConnectorCard) => {
    if (card.kind === 'single') {
      const suite = suiteOf(card.key);
      return suite && firstOfSuite.get(suite) === card.key ? `connector-${suite}` : undefined;
    }
    if (card.kind === 'instance' && card.first) return `connector-${card.product}`;
    if (card.kind === 'salesforce' && firstSalesforce.get(card.kindKey) === card.key)
      return `connector-${card.kindKey}`;
    return undefined;
  };

  return (
    <div className="mx-auto max-w-4xl">
      <div className="mb-6 flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="mb-1 text-xl font-bold">Connectors</h1>
          <p className="text-sm text-gray-600 dark:text-gray-400">
            Your connected accounts, and the endpoint your LLM app talks to.
          </p>
        </div>
        {anyCard && <AddConnectorButton items={catalogItems} />}
      </div>

      {/*
        Two bands, because the endpoint and the connectors are different
        kinds of thing. The endpoint is one URL you copy once; the connectors
        are a set you scan and pick from. Its own full-width row gives the
        URL room to sit on one line, and stops it competing with the cards
        for a place in the packing order.

        `order-last` keeps the phone ordering the column flow used to carry:
        below `lg` the connect buttons are what you came for, and nobody
        pastes an MCP URL from a phone. From `lg` up it leads, which is where
        a first-time visitor should meet it.
      */}
      <div className="flex flex-col gap-6">
        <div className="order-last lg:order-first">
          <McpEndpoint />
        </div>
        <div className="order-last">
          <CliCard builds={cliBuilds} />
        </div>

        {!anyCard && (
          <div className="rounded-lg border border-dashed border-gray-300 p-8 text-center dark:border-gray-700">
            <p className="mb-3 text-sm text-gray-600 dark:text-gray-400">
              Nothing added yet. Pick the tools you work with; each one connects with your own
              account.
            </p>
            <AddConnectorButton items={catalogItems} emphasis />
          </div>
        )}

        {/*
        Two passes over the same card list rather than one flat pass: a
        connector that is added but not connected is the one thing on this
        page actually blocking someone, so `needsSetup` gets its own heading
        and comes first, its rows open; `settled` follows, unlabeled when
        nothing needed setup (the common case, once someone has finished
        onboarding).

        One list of rows, not columns of cards: a connected connector is a
        line saying so, and its permissions and controls open under it when
        asked for (connector-shell.tsx), so the page is scanned top to
        bottom and nothing working has to be scrolled past.
      */}
        {needsSetup.length > 0 && (
          <div>
            <h2 className="mb-3 text-sm font-semibold text-gray-700 dark:text-gray-300">
              Needs setup
            </h2>
            <div className="space-y-2">
              {needsSetup.map((card) => (
                <ConnectorRow
                  key={card.key}
                  id={`connector-${card.key}`}
                  alias={rowAlias(card)}
                  needsSetup={card.needsAttention}
                >
                  {renderCard(card)}
                </ConnectorRow>
              ))}
            </div>
          </div>
        )}

        {settled.length > 0 && (
          <div>
            {settledHeading && (
              <h2 className="mb-3 text-sm font-semibold text-gray-700 dark:text-gray-300">
                {settledHeading}
              </h2>
            )}
            <div className="space-y-2">
              {settled.map((card) => (
                <ConnectorRow
                  key={card.key}
                  id={`connector-${card.key}`}
                  alias={rowAlias(card)}
                  needsSetup={card.needsAttention}
                >
                  {renderCard(card)}
                </ConnectorRow>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
