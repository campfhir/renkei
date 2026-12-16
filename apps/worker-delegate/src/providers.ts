/**
 * security: the host list is the whole point of a proxy that injects
 * credentials: a caller names a URL, and the token goes only to the
 * provider it belongs to.
 */

import { e2eDatabaseActive, getDataStore } from '@renkei/db';
import { readConnectorConfigCached, type ConnectorConfig } from '@renkei/connector-config';
import {
  getServer,
  getSealedClientSecret,
  scopeToRequest,
  serverIdOfProvider,
  tokenClientAuth,
  type McpOrgAuthKind,
} from '@renkei/connector-mcp';
import type { Result } from '@campfhir/safe-functions/types';
import { decrypt } from '@renkei/crypto';
import {
  ATLASSIAN,
  ATLASSIAN_ADMIN,
  ATLASSIAN_ADMIN_TOKEN,
  ATLASSIAN_BITBUCKET,
  ATLASSIAN_CONFLUENCE,
  ATLASSIAN_JSM,
  AtlassianAdapter,
  BitbucketAdapter,
  ENTRA_DEVELOPER,
  FABRIC,
  POWERBI,
  GenericOAuthAdapter,
  GITHUB,
  GitHubAdapter,
  MICROSOFT,
  MicrosoftAdapter,
  ONBASE,
  ONBASE_ADMIN,
  OnBaseAdapter,
  OnBaseAdminAdapter,
  SALESFORCE,
  SALESFORCE_ADMIN,
  SalesforceAdapter,
  readSalesforceMetadata,
  salesforceTokenEndpoint,
  WEBEX_USER,
  WebexUserAdapter,
  ZOOM,
  ZoomAdapter,
  type ProviderAdapter,
  type ProviderGrant,
  type RefreshedTokens,
  type RefreshError,
} from '@renkei/provider-grants';
import {
  findOrg,
  orgForInstance,
  orgSecretName,
  orgsFromSettings,
  type SalesforceOrg,
} from '@renkei/connector-salesforce';
import { onbaseWorkerRefresh } from './onbase-worker';

export interface ProviderSpec {
  /** invariant: the connector_configs row the app registration lives in. */
  connector: string;
  /** invariant: null when a worker does the exchange (OnBase), or the endpoint varies (`tokenEndpointFor`). */
  tokenEndpoint: string | null;
  /** security: the hostnames a request may carry this provider's token to. A leading dot allows subdomains. */
  hosts: readonly string[];
  /**
   * invariant: more hosts, for a provider whose API lives on the customer's
   * own host (Salesforce's My Domain, one per org): for a stored grant, the
   * host of the org it was minted in; for a pending exchange, the host the
   * token answer named. Each only when the app registration lists that org.
   *
   * security: exact hosts only, never a suffix (for Salesforce, every org
   * on earth).
   */
  hostsFor?(
    config: ConnectorConfig | null,
    grant: ProviderGrant | null,
    pendingInstanceUrl: string | null
  ): string[];
  /** invariant: set when the token endpoint is the customer's own host too; `org` names which. */
  tokenEndpointFrom?(config: ConnectorConfig | null, org?: string): string | null;
  /** invariant: set when the client credentials an exchange presents vary by org. */
  credentialsFor?(
    config: ConnectorConfig | null,
    org?: string
  ): { clientId: string; clientSecret: string };

  clientAuth: 'body' | 'basic' | 'none';
  /**
   * invariant: exact origins a request may go to, in addition to `hosts`. A
   * dynamic provider (a remote MCP server) knows its one origin from its
   * row, and may be a loopback http origin in development.
   */
  origins?: readonly string[];
  /** invariant: the app registration, when it is not a `connector_configs` row (an MCP server's own). */
  staticConfig?: ConnectorConfig;
  /** invariant: an open server (no authorization): requests go out with no credential at all. */
  anonymous?: boolean;
  /**
   * invariant: a remote MCP server on the organization's credential:
   * requests carry that one credential for whoever asks (mcp-org.ts), never
   * a person's grant.
   */
  shared?: {
    serverId: string;
    serverName: string;
    clientId: string;
    kind: McpOrgAuthKind | null;
    /** invariant: with client credentials, asks for a token for the client itself; null when it cannot. */
    mint: (() => Promise<Result<RefreshedTokens, RefreshError>>) | null;
  };
  /**
   * invariant: a credential the person typed in rather than one an OAuth
   * exchange minted: stored by `grant/store` (never `oauth/exchange` +
   * `grant/commit`), never refreshed, and sent as HTTP Basic with the
   * grant's `metadata.email` as the user name.
   *
   * vendor: Atlassian's Automation API refuses OAuth apps and takes an API
   * token.
   *
   * security: the web app validates it by making a call through the
   * delegate, not by holding it.
   */
  credential?: 'basic';

  revocationEndpoint?: string;
  adapter(config: ConnectorConfig | null, grant: ProviderGrant | null): ProviderAdapter | null;
}

function secretOf(config: ConnectorConfig | null): string {
  return typeof config?.secrets.clientSecret === 'string' ? config.secrets.clientSecret : '';
}

function settingOf(config: ConnectorConfig | null, key: string): string {
  const value = config?.settings[key];
  return typeof value === 'string' ? value : '';
}

const ATLASSIAN_HOSTS = ['api.atlassian.com', 'auth.atlassian.com'];

function atlassian(provider: string): ProviderSpec {
  return {
    connector: provider,
    tokenEndpoint: 'https://auth.atlassian.com/oauth/token',
    hosts: ATLASSIAN_HOSTS,
    clientAuth: 'body',
    adapter: (config) =>
      secretOf(config) ? new AtlassianAdapter(secretOf(config), provider) : null,
  };
}

/**
 * vendor: every Entra app registration refreshes at the directory's own
 * token endpoint, but the resource API differs: Graph for Microsoft 365 and
 * Entra Developer, Fabric's own API for Fabric and Power BI's for Power BI.
 * Entra mints one token per resource, so a Fabric token is never sent to
 * Graph, nor a Graph one to Fabric.
 */
function microsoft(provider: string, apiHosts: string[] = ['graph.microsoft.com']): ProviderSpec {
  return {
    connector: provider,
    tokenEndpoint: null, // why: per directory tenant; resolved by `tokenEndpointFor`
    hosts: [...apiHosts, 'login.microsoftonline.com'],
    clientAuth: 'body',
    adapter: (config, grant) => {
      const tid =
        typeof grant?.metadata.tid === 'string' && grant.metadata.tid
          ? grant.metadata.tid
          : settingOf(config, 'directoryTenantId');
      return secretOf(config) && tid ? new MicrosoftAdapter(secretOf(config), tid, provider) : null;
    },
  };
}

export function salesforceOrgs(config: ConnectorConfig | null): SalesforceOrg[] {
  return orgsFromSettings(config?.settings);
}

export function salesforceOrgOfGrant(
  config: ConnectorConfig | null,
  grant: ProviderGrant | null
): SalesforceOrg | null {
  if (!grant) return null;
  return orgForInstance(salesforceOrgs(config), readSalesforceMetadata(grant.metadata).instanceUrl);
}

/** vendor: each Salesforce org is its own External Client App, with its own consumer key and secret. */
function salesforceCredentials(
  config: ConnectorConfig | null,
  org: SalesforceOrg | null
): { clientId: string; clientSecret: string } {
  if (!org) return { clientId: '', clientSecret: '' };
  return { clientId: org.clientId, clientSecret: config?.secrets[orgSecretName(org.key)] ?? '' };
}

function enabledOrg(config: ConnectorConfig | null, key: string | undefined): SalesforceOrg | null {
  const org = key ? findOrg(salesforceOrgs(config), key) : null;
  return org?.enabled ? org : null;
}

function salesforce(provider: string): ProviderSpec {
  return {
    connector: provider,
    tokenEndpoint: null, // why: the org's own; resolved by `tokenEndpointFor`
    hosts: [],
    hostsFor: (config, grant, pendingInstanceUrl) => {
      const orgs = salesforceOrgs(config);
      const org = grant
        ? orgForInstance(orgs, readSalesforceMetadata(grant.metadata).instanceUrl)
        : pendingInstanceUrl
          ? orgForInstance(orgs, pendingInstanceUrl)
          : null;
      // invariant: a connector switched off carries nothing, even for an existing grant.
      return org?.enabled ? [org.host] : [];
    },
    tokenEndpointFrom: (config, key) => {
      const org = enabledOrg(config, key);
      return org ? salesforceTokenEndpoint(org.myDomain) : null;
    },
    credentialsFor: (config, key) => salesforceCredentials(config, enabledOrg(config, key)),
    clientAuth: 'body',
    adapter: (config, grant) => {
      const org = salesforceOrgOfGrant(config, grant);
      if (!org?.enabled) return null;
      const { clientSecret } = salesforceCredentials(config, org);
      return clientSecret
        ? new SalesforceAdapter(clientSecret, salesforceTokenEndpoint(org.myDomain), provider)
        : null;
    },
  };
}

export const PROVIDERS: Readonly<Record<string, ProviderSpec>> = {
  [ATLASSIAN]: atlassian(ATLASSIAN),
  [ATLASSIAN_JSM]: atlassian(ATLASSIAN_JSM),
  [ATLASSIAN_CONFLUENCE]: atlassian(ATLASSIAN_CONFLUENCE),
  [ATLASSIAN_ADMIN]: atlassian(ATLASSIAN_ADMIN),
  // invariant: the person's own Atlassian API token sits beside their Jira
  // Administration grant and is switched off with it (the same connector row).
  //
  // vendor: the Automation API refuses OAuth apps, so it takes Basic auth to
  // api.atlassian.com.
  [ATLASSIAN_ADMIN_TOKEN]: {
    connector: ATLASSIAN_ADMIN,
    tokenEndpoint: null,
    hosts: ['api.atlassian.com'],
    clientAuth: 'none',
    credential: 'basic',
    adapter: () => null,
  },
  [ATLASSIAN_BITBUCKET]: {
    connector: ATLASSIAN_BITBUCKET,
    tokenEndpoint: 'https://bitbucket.org/site/oauth2/access_token',
    hosts: ['api.bitbucket.org', 'bitbucket.org'],
    clientAuth: 'basic',
    adapter: (config) => (secretOf(config) ? new BitbucketAdapter(secretOf(config)) : null),
  },
  [GITHUB]: {
    connector: GITHUB,
    tokenEndpoint: 'https://github.com/login/oauth/access_token',
    hosts: ['api.github.com', 'github.com', '.githubusercontent.com'],
    clientAuth: 'body',
    adapter: (config) => (secretOf(config) ? new GitHubAdapter(secretOf(config)) : null),
  },
  [MICROSOFT]: microsoft(MICROSOFT),
  [ENTRA_DEVELOPER]: microsoft(ENTRA_DEVELOPER),
  [FABRIC]: microsoft(FABRIC, ['api.fabric.microsoft.com']),
  [POWERBI]: microsoft(POWERBI, ['api.powerbi.com']),
  [WEBEX_USER]: {
    connector: 'webex-user',
    tokenEndpoint: 'https://webexapis.com/v1/access_token',
    hosts: ['webexapis.com'],
    clientAuth: 'body',
    adapter: (config) => (secretOf(config) ? new WebexUserAdapter(secretOf(config)) : null),
  },
  [ZOOM]: {
    connector: ZOOM,
    tokenEndpoint: 'https://zoom.us/oauth/token',
    hosts: ['api.zoom.us', 'zoom.us', '.zoom.us'],
    clientAuth: 'basic',
    adapter: (config) => (secretOf(config) ? new ZoomAdapter(secretOf(config)) : null),
  },
  [SALESFORCE]: salesforce(SALESFORCE),
  // invariant: the admin connector has its own config row and External Client Apps, and the same host rules.
  [SALESFORCE_ADMIN]: salesforce(SALESFORCE_ADMIN),
  [ONBASE]: {
    connector: ONBASE,
    tokenEndpoint: null,
    hosts: [],
    clientAuth: 'body',
    adapter: () => new OnBaseAdapter(onbaseWorkerRefresh(ONBASE)),
  },
  [ONBASE_ADMIN]: {
    connector: ONBASE_ADMIN,
    tokenEndpoint: null,
    hosts: [],
    clientAuth: 'body',
    adapter: () => new OnBaseAdminAdapter(onbaseWorkerRefresh(ONBASE_ADMIN)),
  },
};

/**
 * security: a dynamic provider, `mcp:<server id>`, is built from that
 * server's row: its origin is the only host its token may reach, and the
 * token endpoint and client came out of its own authorization discovery
 * (docs/mcp-connector-design.md). A disabled or unknown server has no spec,
 * so nothing of it is dialed.
 */
export async function resolveProviderSpec(
  encryptionKey: Buffer,
  provider: string
): Promise<ProviderSpec | null> {
  const fixed = providerSpec(provider);
  if (fixed) return fixed;
  const serverId = serverIdOfProvider(provider);
  if (!serverId) return null;
  const read = await getServer(serverId);
  if (!read.ok || !read.val || !read.val.enabled) return null;
  const server = read.val;
  let secret = '';
  const sealed = await getSealedClientSecret(serverId);
  if (sealed.ok && sealed.val) {
    const opened = decrypt(sealed.val, encryptionKey);
    // why: a stored secret no key of the ring opens is a key dropped too early
    // (DEPLOYMENT.md, "Rotating TOKEN_ENCRYPTION_KEY"). Refuse the server
    // rather than carry on as a public client with an empty secret, which
    // would fail at the vendor with a misleading error.
    if (!opened.ok) return null;
    secret = opened.val;
  }
  const oauth = server.oauth;
  const clientAuth = tokenClientAuth(oauth?.tokenAuthMethods ?? [], secret !== '');
  const origin = new URL(server.url).origin;
  const clientId = server.clientId ?? '';
  const adapter = oauth
    ? new GenericOAuthAdapter(provider, oauth.tokenEndpoint, secret, clientAuth)
    : null;
  // invariant: client credentials need all three: the client, its secret, and where to ask.
  const mint =
    server.orgAuthKind === 'client' && adapter && oauth && clientId && secret
      ? () =>
          adapter.clientCredentials(clientId, {
            scope: scopeToRequest(server.scopes, oauth),
            resource: server.url,
          })
      : null;
  return {
    connector: provider,
    tokenEndpoint: oauth?.tokenEndpoint ?? null,
    hosts: [],
    origins: [origin],
    anonymous: server.authMode === 'none',
    shared:
      server.authMode === 'org'
        ? {
            serverId: server.id,
            serverName: server.name,
            clientId,
            kind: server.orgAuthKind,
            mint,
          }
        : undefined,
    clientAuth,
    revocationEndpoint: oauth?.revocationEndpoint ?? undefined,
    staticConfig: {
      connector: provider,
      enabled: true,
      settings: { clientId },
      secrets: secret ? { clientSecret: secret } : {},
    },
    adapter: () => adapter,
  };
}

export function providerSpec(provider: string): ProviderSpec | null {
  return Object.prototype.hasOwnProperty.call(PROVIDERS, provider) ? PROVIDERS[provider] : null;
}

/**
 * why: the e2e and dev environments point the web app's clients at a local
 * stub with these variables. The delegate honors the same ones, so a
 * request to that origin may carry the provider's token too.
 *
 * security: unset in production, where only the provider's own hosts are
 * allowed.
 */
export const STAND_IN_ENV: Readonly<Record<string, readonly string[]>> = {
  [GITHUB]: ['GITHUB_API_BASE_URL'],
  [ATLASSIAN_BITBUCKET]: ['BITBUCKET_API_BASE_URL'],
  // why: every Atlassian cloud app's calls go through the one gateway
  // (@renkei/connector-atlassian's ATLASSIAN_API_BASE_URL).
  [ATLASSIAN]: ['ATLASSIAN_API_BASE_URL'],
  [ATLASSIAN_CONFLUENCE]: ['ATLASSIAN_API_BASE_URL'],
  [ATLASSIAN_ADMIN]: ['ATLASSIAN_API_BASE_URL', 'JIRA_ADMIN_API_BASE_URL'],
  [ATLASSIAN_JSM]: ['ATLASSIAN_API_BASE_URL'],
  // why: the Automation API's stand-in (apps/web/lib/mcp-tools/jira-admin/automation-client.ts).
  [ATLASSIAN_ADMIN_TOKEN]: ['ATLASSIAN_API_BASE_URL', 'JIRA_AUTOMATION_API_BASE_URL'],
  // why: Graph (@renkei/connector-microsoft's GRAPH_BASE_URL), which Entra
  // Developer reads too unless it has a stand-in of its own.
  [MICROSOFT]: ['MICROSOFT_GRAPH_BASE_URL'],
  [ENTRA_DEVELOPER]: ['MICROSOFT_GRAPH_BASE_URL', 'ENTRA_DEVELOPER_API_BASE_URL'],
  [FABRIC]: ['FABRIC_API_BASE_URL'],
  [POWERBI]: ['POWERBI_API_BASE_URL'],
};

/**
 * security: a stand-in lets a provider's token travel to an arbitrary
 * origin over plain HTTP, which is a development convenience and a
 * production hole: the delegate refuses to boot with any of them set under
 * NODE_ENV=production (index.ts).
 */
export function standInViolations(env: NodeJS.ProcessEnv = process.env): string[] {
  if (env.NODE_ENV !== 'production') return [];
  return [...new Set(Object.values(STAND_IN_ENV).flat())].filter((name) =>
    Boolean(env[name]?.trim())
  );
}

/**
 * security: stand-ins are honoured outside production, and on the browser
 * suite's own database (@renkei/db's e2eDatabaseActive), which is never a
 * deployment's.
 *
 * why: the suite runs a production build in CI, its delegate in the web
 * app's own process (apps/web/lib/embedded-delegate.ts).
 */
function standInOrigins(provider: string): string[] {
  if (process.env.NODE_ENV === 'production' && !e2eDatabaseActive()) return [];
  const names = Object.prototype.hasOwnProperty.call(STAND_IN_ENV, provider)
    ? STAND_IN_ENV[provider]
    : [];
  return names.flatMap((name) => {
    const value = process.env[name]?.trim();
    if (!value) return [];
    try {
      return [new URL(value).origin];
    } catch {
      return [];
    }
  });
}

/**
 * security: `url` may carry this provider's token only to an exact host, or
 * a subdomain of a dotted entry. `extraHosts` are the spec's `hostsFor` for
 * this grant or pending exchange, and match exactly only.
 */
export function hostAllowed(
  spec: ProviderSpec,
  url: URL,
  provider?: string,
  extraHosts: readonly string[] = []
): boolean {
  if (provider && standInOrigins(provider).includes(url.origin)) return true;
  if (spec.origins?.includes(url.origin)) return true;
  if (url.protocol !== 'https:') return false;
  const host = url.hostname.toLowerCase();
  if (url.port === '' && extraHosts.some((allowed) => host === allowed.toLowerCase())) return true;
  return spec.hosts.some((allowed) =>
    allowed.startsWith('.') ? host.endsWith(allowed) || host === allowed.slice(1) : host === allowed
  );
}

/** invariant: null when no app registration is saved for the provider. */
export async function providerConfig(
  spec: ProviderSpec,
  encryptionKey: Buffer
): Promise<ConnectorConfig | null> {
  if (spec.staticConfig) return spec.staticConfig;
  const result = await readConnectorConfigCached(spec.connector, encryptionKey);
  return result.ok ? result.val : null;
}

/**
 * vendor: Microsoft's token endpoint is per directory, Salesforce's per
 * org; everyone else's is fixed.
 *
 * invariant: `which` is the directory tenant id, or the Salesforce org's key.
 */
export function tokenEndpointFor(
  spec: ProviderSpec,
  config: ConnectorConfig | null,
  which?: string
): string | null {
  if (spec.tokenEndpoint) return spec.tokenEndpoint;
  if (spec.tokenEndpointFrom) return spec.tokenEndpointFrom(config, which);
  const directoryTenantId = which;
  if (spec.hosts.some((host) => host === 'login.microsoftonline.com')) {
    const tid = directoryTenantId || settingOf(config, 'directoryTenantId');
    return tid
      ? `https://login.microsoftonline.com/${encodeURIComponent(tid)}/oauth2/v2.0/token`
      : null;
  }
  return null;
}

export function clientIdOf(config: ConnectorConfig | null): string {
  return settingOf(config, 'clientId');
}

export function clientSecretOf(config: ConnectorConfig | null): string {
  return secretOf(config);
}

export async function grantRow(
  provider: string,
  by: { subject?: string; accountId?: string }
): Promise<{ accountId: string; subject: string | null } | null> {
  const grants = getDataStore().providerGrants;
  let row: { accountId: string; subject: string | null } | null | undefined;
  if (by.accountId) row = await grants.find(provider, by.accountId);
  // why: a person has one grant per provider in practice; with several, the
  // first by account id answers, so the choice is stable.
  else if (by.subject) row = (await grants.listForSubject(by.subject, { provider }))[0];
  else return null;
  return row ? { accountId: row.accountId, subject: row.subject } : null;
}
