/**
 * invariant: three sets, kept apart because they answer different questions.
 *
 * `available` is what this person MAY add: org-enabled, not switched off, and
 * (audience rules) meant for them. The catalog they search.
 *
 * `connected` is what they HAVE linked: a grant, or a share connection.
 *
 * `shown` is what the page renders: added ∪ connected. A connector somebody
 * linked before the catalog existed, or linked without ever pressing "add",
 * keeps its card. Nobody loses a working connection to a layout preference.
 *
 * security: none of this touches tool registration. Whether a tool registers is
 * provisioning plus org policy (the capability projection), and a page
 * preference must never be able to widen or narrow that. "Added" is where a
 * card sits, not what a model may call.
 */

import { getDataStore } from '@renkei/db';
import { getOrgSettings } from '@renkei/settings';
import { getConnectorPrefs } from '@renkei/user-prefs';
import { listSalesforceConnectors } from '@/lib/salesforce-app';
import { listSalesforceConnections } from '@/lib/salesforce-grants';
import { SALESFORCE_ADMIN_KIND, SALESFORCE_CRM_KIND } from '@/lib/salesforce-kinds';
import {
  INSTANCE_PRODUCTS,
  ORG_PRODUCTS,
  instanceKey,
  withProductsAsInstances,
  type InstanceProduct,
} from './instance-keys';
import { listSharesWithConnection } from '@renkei/connector-fileshares';
import { listInstancesWithConnection } from '@renkei/connector-mirth';
import { listInstancesWithConnection as listAdManagerInstancesWithConnection } from '@renkei/connector-admanager';
import {
  connectedServerIds,
  listServers,
  mcpCapabilityKey,
  mcpProvider,
  readyWithoutSignIn,
  type McpServer,
} from '@renkei/connector-mcp';
import {
  CONNECTOR_CATALOG,
  userConnectableConnectors,
  type ConnectorEntry,
} from '@/lib/connector-catalog';

export interface GrantSummary {
  provider: string;
  displayName: string | null;
  requestedScopes: string[] | null;
  grantedScopes: string[] | null;
  metadata: unknown;
}

export interface UserCatalog {
  /** invariant: already-added entries included. */
  available: ConnectorEntry[];
  /** invariant: capability keys with a card on the page. */
  shown: Set<string>;
  /** invariant: capability keys this person has linked. */
  connected: Set<string>;
  /** invariant: as stored. */
  added: string[];
  /** invariant: by provider, for the cards' connection state. */
  grants: Map<string, GrantSummary>;
  /** invariant: only the remote MCP servers among `available`. */
  mcpServers: McpServer[];
}

/**
 * why: the org-side filter is pure so it can be tested.
 *
 * invariant: `enabledConfigKeys` are connector_configs rows with enabled =
 * true. File shares have no such row and count as provisioned when any share
 * exists. `audienceAllows` is the audience gate's answer per capability key
 * (always true until audience rules exist for the connector).
 */
export function availableEntries(input: {
  enabledConfigKeys: ReadonlySet<string>;
  anyShares: boolean;
  disabledConnectors: readonly string[];
  audienceAllows?: (capabilityKey: string) => boolean;
}): ConnectorEntry[] {
  const disabled = new Set(input.disabledConnectors);
  const allows = input.audienceAllows ?? (() => true);
  return userConnectableConnectors().filter((entry) => {
    if (disabled.has(entry.capabilityKey)) return false;
    if (!allows(entry.capabilityKey)) return false;
    if (entry.capabilityKey === 'fileshares') return input.anyShares;
    // invariant: a Mirth or ADManager Plus server is a connector of its own
    // (instanceEntries).
    if (INSTANCE_PRODUCTS.some((product) => product === entry.capabilityKey)) return false;
    return input.enabledConfigKeys.has(entry.configKey);
  });
}

/**
 * invariant: the product's entry under the server's key and name. A server is
 * offered unless its product or the server itself is switched off or outside
 * the person's audience.
 */
export function instanceEntries(input: {
  product: InstanceProduct;
  instances: readonly { id: string; name: string; environment: string }[];
  disabledConnectors: readonly string[];
  audienceAllows?: (capabilityKey: string) => boolean;
}): ConnectorEntry[] {
  const base = CONNECTOR_CATALOG.find((entry) => entry.capabilityKey === input.product);
  if (!base) return [];
  const disabled = new Set(input.disabledConnectors);
  const allows = input.audienceAllows ?? (() => true);
  if (disabled.has(input.product) || !allows(input.product)) return [];
  return input.instances
    .map((instance) => ({ instance, key: instanceKey(input.product, instance.id) }))
    .filter(({ key }) => !disabled.has(key) && allows(key))
    .map(({ instance, key }) => ({
      ...base,
      capabilityKey: key,
      label: `${base.label} · ${instance.name}`,
      keywords: [...base.keywords, instance.name, instance.environment],
    }));
}

const SUMMARY_CHARS = 160;

function summaryOf(server: Pick<McpServer, 'context' | 'url'>): string {
  const line =
    server.context
      .split('\n')
      .find((text) => text.trim())
      ?.trim() ?? '';
  if (!line) return `Tools from ${new URL(server.url).host}.`;
  return line.length > SUMMARY_CHARS ? `${line.slice(0, SUMMARY_CHARS - 1)}…` : line;
}

/**
 * why: each remote MCP server is a catalog entry of its own under the name its
 * admin gave it, "Keeper Docs", not "MCP". MCP is how the server is reached;
 * what a person looks for is the server.
 *
 * invariant: offered is every server the org enabled, did not switch off under
 * its capability key (`mcp-<slug>`), and meant for this person, that somebody
 * could actually use. One on the organization's credential is held back until
 * that credential is stored, since adding it would add nothing. A person
 * searching finds a server by its name, by what its admin wrote about it, and
 * by its host.
 */
export function mcpServerEntries(input: {
  servers: readonly McpServer[];
  disabledConnectors: readonly string[];
  audienceAllows?: (capabilityKey: string) => boolean;
}): ConnectorEntry[] {
  const disabled = new Set(input.disabledConnectors);
  const allows = input.audienceAllows ?? (() => true);
  return input.servers
    .filter((server) => server.enabled)
    .filter((server) => server.authMode === 'oauth' || readyWithoutSignIn(server))
    .map((server) => ({ server, key: mcpCapabilityKey(server.slug) }))
    .filter(({ key }) => !disabled.has(key) && allows(key))
    .map(({ server, key }) => ({
      capabilityKey: key,
      configKey: 'mcp',
      label: server.name,
      summary: summaryOf(server),
      toolPrefix: `${server.slug}__*`,
      category: 'organization' as const,
      keywords: [new URL(server.url).host, server.context, 'mcp'],
      grantProviders: server.authMode === 'oauth' ? [mcpProvider(server.id)] : [],
      userConnectable: true,
      togglable: true,
    }));
}

export function connectedKeys(
  grantProviders: ReadonlySet<string>,
  anyShareConnected: boolean,
  /** invariant: instance keys, as instanceKey builds them. */
  connectedInstances: readonly string[] = []
): Set<string> {
  const keys = new Set<string>();
  for (const entry of CONNECTOR_CATALOG) {
    if (entry.grantProviders.some((provider) => grantProviders.has(provider))) {
      keys.add(entry.capabilityKey);
    }
  }
  if (anyShareConnected) keys.add('fileshares');
  for (const key of connectedInstances) keys.add(key);
  return keys;
}

/**
 * invariant: what was added, plus what is connected, but never a connector the
 * org no longer offers this person. A restricted or switched off connector's
 * grant stays (the tools are already unregistered by the projection). Its card
 * is not on the page until the rule changes.
 */
export function shownKeys(
  added: readonly string[],
  connected: ReadonlySet<string>,
  available: readonly ConnectorEntry[]
): Set<string> {
  const offered = new Set(available.map((entry) => entry.capabilityKey));
  const shown = new Set<string>();
  for (const key of [...added, ...connected]) {
    if (offered.has(key)) shown.add(key);
  }
  return shown;
}

export async function grantsFor(subject: string): Promise<Map<string, GrantSummary>> {
  const rows = await getDataStore().providerGrants.listForSubject(subject);
  const grants = new Map<string, GrantSummary>();
  for (const row of rows) {
    grants.set(row.provider, {
      provider: row.provider,
      displayName: row.displayName,
      requestedScopes: row.requestedScopes,
      grantedScopes: row.grantedScopes,
      metadata: row.metadata,
    });
  }
  return grants;
}

export async function resolveUserCatalog(
  subject: string,
  options: {
    /** invariant: absent means everyone. */
    audienceAllows?: (capabilityKey: string) => boolean;
    /**
     * invariant: reads the person's selections fresh. Pass it from any surface
     * they can save from.
     */
    fresh?: boolean;
  } = {}
): Promise<UserCatalog> {
  const [
    configs,
    settings,
    shares,
    mirthInstances,
    admanagerInstances,
    grants,
    prefs,
    servers,
    mcpConnected,
  ] = await Promise.all([
    getDataStore().connectorConfigs.list({ enabledOnly: true }),
    getOrgSettings(),
    listSharesWithConnection(subject),
    listInstancesWithConnection(subject),
    listAdManagerInstancesWithConnection(subject),
    grantsFor(subject),
    getConnectorPrefs(subject, { fresh: options.fresh }),
    listServers(),
    connectedServerIds(subject),
  ]);

  const salesforce = await Promise.all(
    ([SALESFORCE_CRM_KIND, SALESFORCE_ADMIN_KIND] as const).map(async (kind, index) => {
      const orgs = await listSalesforceConnectors(kind);
      return {
        product: ORG_PRODUCTS[index],
        orgs,
        connections: await listSalesforceConnections(subject, orgs, kind.provider),
      };
    })
  );
  const shareRows = shares.ok ? shares.val : [];
  const mirthRows = mirthInstances.ok ? mirthInstances.val : [];
  const admanagerRows = admanagerInstances.ok ? admanagerInstances.val : [];
  const disabledConnectors = settings.ok ? settings.val.disabledConnectors : [];
  // why: an unreadable server list offers none, since the page has nothing to
  // draw for one.
  const mcpEntries = mcpServerEntries({
    servers: servers.ok ? servers.val : [],
    disabledConnectors,
    audienceAllows: options.audienceAllows,
  });
  const offeredKeys = new Set(mcpEntries.map((entry) => entry.capabilityKey));
  const mcpServers = (servers.ok ? servers.val : []).filter((server) =>
    offeredKeys.has(mcpCapabilityKey(server.slug))
  );
  const builtIn = availableEntries({
    enabledConfigKeys: new Set(configs.map((row) => row.connector)),
    anyShares: shareRows.length > 0,
    // why: unreadable settings read as nothing disabled. The projection, which
    // gates the tools, makes its own read and fails its own way.
    disabledConnectors,
    audienceAllows: options.audienceAllows,
  });
  // invariant: a Salesforce org's connector key is its id, as the catalog names
  // a server.
  const orgsOf = (kind: (typeof salesforce)[number]) =>
    kind.orgs
      .filter((org) => org.enabled)
      .map((org) => ({
        id: org.key,
        name: org.name,
        environment: org.sandbox ? 'sandbox' : 'production',
      }));
  const instances = {
    mirth: mirthRows.map((row) => row.instance),
    admanager: admanagerRows.map((row) => row.instance),
    salesforce: orgsOf(salesforce[0]),
    'salesforce-admin': orgsOf(salesforce[1]),
  };
  const serverEntries = INSTANCE_PRODUCTS.flatMap((product) =>
    instanceEntries({
      product,
      instances: instances[product],
      disabledConnectors,
      audienceAllows: options.audienceAllows,
    })
  );
  const available = [...builtIn, ...serverEntries, ...mcpEntries];
  const connected = connectedKeys(
    new Set(grants.keys()),
    shareRows.some((row) => row.connection !== null),
    [
      ...mirthRows
        .filter((row) => row.connection !== null)
        .map((row) => instanceKey('mirth', row.instance.id)),
      ...admanagerRows
        .filter((row) => row.connection !== null)
        .map((row) => instanceKey('admanager', row.instance.id)),
      ...salesforce.flatMap((kind) =>
        kind.connections.flatMap((connection) =>
          // why: a connection to an org since removed has no connector to be
          // connected to.
          connection.connector ? [instanceKey(kind.product, connection.connector)] : []
        )
      ),
    ]
  );
  const added = withProductsAsInstances(prefs.added, {
    mirth: instances.mirth.map((instance) => instance.id),
    admanager: instances.admanager.map((instance) => instance.id),
    salesforce: instances.salesforce.map((org) => org.id),
    'salesforce-admin': instances['salesforce-admin'].map((org) => org.id),
  });
  // invariant: a server that signs each person in is connected once they hold
  // its grant.
  const signedIn = new Set(mcpConnected.ok ? mcpConnected.val : []);
  for (const server of mcpServers) {
    if (server.authMode === 'oauth' && signedIn.has(server.id)) {
      connected.add(mcpCapabilityKey(server.slug));
    }
  }

  return {
    available,
    shown: shownKeys(added, connected, available),
    connected,
    added,
    grants,
    mcpServers,
  };
}
