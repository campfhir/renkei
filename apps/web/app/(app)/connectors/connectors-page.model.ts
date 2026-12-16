/**
 * invariant: a card "needs setup" when something on it was added but never
 * connected; it then floats into its own section above the rest.
 */

import { isRecord } from '@renkei/guards';
import { ATLASSIAN_CONSENT_BUDGET, consentAddressFits } from '@/lib/atlassian-scopes';
import {
  ATLASSIAN,
  ATLASSIAN_ADMIN,
  ATLASSIAN_BITBUCKET,
  ATLASSIAN_CONFLUENCE,
  ATLASSIAN_JSM,
  ENTRA_DEVELOPER,
  FABRIC,
  GITHUB,
  MICROSOFT,
  ONBASE,
  ONBASE_ADMIN,
  POWERBI,
  WEBEX_USER,
  ZOOM,
} from '@renkei/provider-grants';
import {
  SERVER_PRODUCTS,
  instanceKey,
  type OrgProduct,
  type ServerProduct,
} from '@/lib/connectors/instance-keys';

/** invariant: read from the connector's non-secret settings. */
export function storedScopes(settings: unknown): string | null {
  if (!isRecord(settings)) return null;
  const scopes = settings.scopes;
  return typeof scopes === 'string' && scopes ? scopes : null;
}

/** invariant: `fallback` is the catalog's defaults. */
export function ceilingFrom(settings: unknown, fallback: string): string[] {
  return (storedScopes(settings) ?? fallback).split(/\s+/);
}

export interface PageCatalog<Entry extends { capabilityKey: string }> {
  available: readonly Entry[];
  shown: ReadonlySet<string>;
  connected: ReadonlySet<string>;
  added: readonly string[];
}

/**
 * invariant: every entry the organization offers this person;
 * connect-offers.model.ts keeps the ones neither added nor connected.
 */
export function catalogItems<Entry extends { capabilityKey: string }>(
  catalog: PageCatalog<Entry>,
  consent: ConsentInput
): { entry: Entry; added: boolean; connected: boolean; row: string; signIn: string | null }[] {
  return catalog.available.map((entry) => ({
    entry,
    added: catalog.added.includes(entry.capabilityKey),
    connected: catalog.connected.has(entry.capabilityKey),
    row: rowOf(entry.capabilityKey),
    signIn: signInOf(entry.capabilityKey, consent),
  }));
}

export interface ConsentInput {
  /** invariant: whether the organization has registered its Atlassian app. */
  jiraEnabled: boolean;
  /** invariant: everything the organization lets a person grant Jira. */
  jiraCeiling: readonly string[];
}

/**
 * invariant: the products whose sign-in is one consent screen at the vendor.
 * Asked with no `scopes`, a route asks for everything the organization
 * allows.
 */
const CONSENT_ROUTES: Readonly<Record<string, string>> = {
  jira: '/api/mcp/authorize',
  jsm: '/api/atlassian-jsm/authorize',
  'atlassian-confluence': '/api/atlassian-confluence/authorize',
  'atlassian-bitbucket': '/api/atlassian-bitbucket/authorize',
  webex: '/api/webex/authorize',
  microsoft: '/api/microsoft/authorize',
  fabric: '/api/fabric/authorize',
  powerbi: '/api/powerbi/authorize',
  zoom: '/api/zoom/authorize',
  github: '/api/github/authorize',
  onbase: '/api/onbase/authorize',
};

/**
 * why: Connect goes straight to the vendor's consent asking for everything
 * the organization allows, since most people want all of it and the row lets
 * them narrow it afterwards.
 *
 * invariant: null is a product whose row has to be opened instead: one that
 * signs in with a token, a password or a server of its own, one for admins
 * and developers, whose permissions are worth reading first, and Jira when
 * its app is not registered or everything at once is more than Atlassian's
 * consent address can carry.
 */
export function signInOf(capabilityKey: string, consent: ConsentInput): string | null {
  const route = CONSENT_ROUTES[rowOf(capabilityKey)];
  if (route === undefined) return null;
  if (capabilityKey === 'jira') {
    if (!consent.jiraEnabled) return null;
    if (!consentAddressFits(ATLASSIAN_CONSENT_BUDGET, consent.jiraCeiling.join(' '))) return null;
  }
  return route;
}

/**
 * invariant: the Microsoft 365 products share one consent and one row
 * (`#connector-<row>`); every other product, org and server is a row under
 * its own key.
 */
export function rowOf(capabilityKey: string): string {
  return MICROSOFT_KEYS.some((key) => key === capabilityKey) ? 'microsoft' : capabilityKey;
}

/**
 * security: connected products are not listed: they have Disconnect, and
 * hiding a live connection is not on offer.
 */
export function removableProducts(
  catalog: Pick<PageCatalog<{ capabilityKey: string }>, 'shown' | 'connected'>,
  keys: readonly string[],
  labelOf: (capabilityKey: string) => string
): { capabilityKey: string; label: string }[] {
  return keys
    .filter((key) => catalog.shown.has(key) && !catalog.connected.has(key))
    .map((key) => ({ capabilityKey: key, label: labelOf(key) }));
}

/** invariant: in the card's order. */
export const MICROSOFT_KEYS = ['microsoft', 'sharepoint', 'onedrive', 'teams', 'onenote'] as const;

export function microsoftShownKeys(shown: ReadonlySet<string>): string[] {
  return MICROSOFT_KEYS.filter((key) => shown.has(key));
}

/** invariant: Jira is hosted only where the org registered its app. */
export function atlassianProducts(
  shown: ReadonlySet<string>,
  enabledConfigs: ReadonlySet<string>
): { jira: boolean; jsm: boolean; jiraAdmin: boolean; confluence: boolean; bitbucket: boolean } {
  return {
    jira: shown.has('jira') && enabledConfigs.has('atlassian'),
    jsm: shown.has('jsm'),
    jiraAdmin: shown.has('jira-admin'),
    confluence: shown.has('atlassian-confluence'),
    bitbucket: shown.has('atlassian-bitbucket'),
  };
}

/**
 * invariant: true when the grant reads every space, not only the ones the
 * person picks.
 */
export function webexAllSpaces(grant: { metadata: unknown } | undefined): boolean {
  return isRecord(grant?.metadata) && grant.metadata.allSpaces === true;
}

export interface CardsInput {
  /** invariant: capability keys with a card on the page (added ∪ connected). */
  shown: ReadonlySet<string>;
  /** invariant: providers the person holds a grant on. */
  grants: ReadonlySet<string>;
  /** invariant: connector configs the org switched on. */
  enabledConfigs: ReadonlySet<string>;
  /**
   * invariant: per Salesforce kind, its enabled orgs and the person's
   * connections (a null org is one since removed). Only orgs with a card
   * (`shown`) get a row.
   */
  salesforce: readonly {
    kindKey: OrgProduct;
    orgKeys: readonly string[];
    connectedOrgs: readonly (string | null)[];
  }[];
  /** invariant: one per registered share. */
  fileshares: readonly { connected: boolean }[];
  /**
   * invariant: per registered server, in the page's order. Only those with a
   * card (`shown`) get a row.
   */
  mirth: readonly { id: string; connected: boolean }[];
  admanager: readonly { id: string; connected: boolean }[];
  /**
   * invariant: only the remote MCP servers with a card on the page, in the
   * page's order.
   */
  mcpServers: readonly { slug: string; authMode: string; connected: boolean }[];
  /**
   * invariant: whether the deployment runs the sandbox browser (its secrets
   * card).
   */
  browserSecrets: boolean;
}

export type SingleCardKey =
  | 'jira'
  | 'jsm'
  | 'jira-admin'
  | 'atlassian-confluence'
  | 'atlassian-bitbucket'
  | 'webex'
  | 'microsoft'
  | 'entra-developer'
  | 'fabric'
  | 'powerbi'
  | 'zoom'
  | 'github'
  | 'onbase'
  | 'onbase-admin'
  | 'fileshares'
  | 'browser-secrets';

export type ConnectorCard =
  | { kind: 'single'; key: SingleCardKey; needsAttention: boolean }
  | {
      kind: 'salesforce';
      key: string;
      kindKey: OrgProduct;
      orgKey: string;
      needsAttention: boolean;
    }
  | { kind: 'salesforce-removed'; key: string; kindKey: string; needsAttention: true }
  /**
   * invariant: one Mirth or ADManager Plus server, a connector of its own;
   * `key` is its capability key.
   */
  | {
      kind: 'instance';
      key: string;
      product: ServerProduct;
      instanceId: string;
      /**
       * invariant: the first of its product on the page, which the product's
       * tour points at.
       */
      first: boolean;
      needsAttention: boolean;
    }
  /** invariant: `key` is its capability key, `mcp-<slug>`. */
  | { kind: 'mcp-server'; key: string; slug: string; needsAttention: boolean };

/**
 * invariant: a link that names the suite (`#connector-atlassian`) lands on
 * the suite's first row.
 */
export function suiteOf(key: SingleCardKey): 'atlassian' | 'hyland' | null {
  switch (key) {
    case 'jira':
    case 'jsm':
    case 'jira-admin':
    case 'atlassian-confluence':
    case 'atlassian-bitbucket':
      return 'atlassian';
    case 'onbase':
    case 'onbase-admin':
      return 'hyland';
    default:
      return null;
  }
}

/**
 * invariant: a card needs setup when it has something a person added but
 * never finished connecting. A single-grant card needs setup until it is
 * connected. Microsoft is one consent for every panel, so it too is simply
 * "not connected". Each Atlassian and Hyland product is a row of its own, on
 * its own grant; file shares need setup while any registered one is
 * unconnected. A remote MCP server needs setup only where it signs each
 * person in and this one has not (an open server, or one on the
 * organization's credential, has nothing to finish). A connection to a
 * Salesforce org since removed always does. The browser secrets card never
 * does: nothing is added there.
 */
export function connectorCards(input: CardsInput): ConnectorCard[] {
  const { shown, grants } = input;
  const missing = (provider: string) => !grants.has(provider);
  const cards: ConnectorCard[] = [];
  const single = (key: SingleCardKey, needsAttention: boolean) =>
    cards.push({ kind: 'single', key, needsAttention });

  // why: the Atlassian products are five separate apps and grants, so a row
  // each. A Jira the org has not set up keeps its row, to say so and to be
  // removed from.
  const atlassian = atlassianProducts(shown, input.enabledConfigs);
  if (shown.has('jira')) single('jira', atlassian.jira && missing(ATLASSIAN));
  if (atlassian.jsm) single('jsm', missing(ATLASSIAN_JSM));
  if (atlassian.jiraAdmin) single('jira-admin', missing(ATLASSIAN_ADMIN));
  if (atlassian.confluence) single('atlassian-confluence', missing(ATLASSIAN_CONFLUENCE));
  if (atlassian.bitbucket) single('atlassian-bitbucket', missing(ATLASSIAN_BITBUCKET));
  if (shown.has('webex')) single('webex', missing(WEBEX_USER));
  if (microsoftShownKeys(shown).length > 0) single('microsoft', missing(MICROSOFT));
  if (shown.has('entra-developer')) single('entra-developer', missing(ENTRA_DEVELOPER));
  if (shown.has('fabric')) single('fabric', missing(FABRIC));
  if (shown.has('powerbi')) single('powerbi', missing(POWERBI));
  if (shown.has('zoom')) single('zoom', missing(ZOOM));
  if (shown.has('github')) single('github', missing(GITHUB));

  for (const { kindKey, orgKeys, connectedOrgs } of input.salesforce) {
    // invariant: each org is a connector of its own, added and removed alone.
    for (const orgKey of orgKeys) {
      const key = instanceKey(kindKey, orgKey);
      if (!shown.has(key)) continue;
      cards.push({
        kind: 'salesforce',
        key,
        kindKey,
        orgKey,
        needsAttention: !connectedOrgs.includes(orgKey),
      });
    }
    if (connectedOrgs.includes(null)) {
      cards.push({
        kind: 'salesforce-removed',
        key: `${kindKey}:removed`,
        kindKey,
        needsAttention: true,
      });
    }
  }

  if (shown.has('onbase')) single('onbase', missing(ONBASE));
  if (shown.has('onbase-admin')) single('onbase-admin', missing(ONBASE_ADMIN));
  const anyUnconnected = (rows: readonly { connected: boolean }[]) =>
    rows.some((row) => !row.connected);
  if (shown.has('fileshares')) single('fileshares', anyUnconnected(input.fileshares));
  // why: each server is a connector of its own: one may be connected while
  // another still needs setting up, and each is added and removed alone.
  for (const product of SERVER_PRODUCTS) {
    const servers = input[product].filter((server) => shown.has(instanceKey(product, server.id)));
    servers.forEach((server, index) =>
      cards.push({
        kind: 'instance',
        key: instanceKey(product, server.id),
        product,
        instanceId: server.id,
        first: index === 0,
        needsAttention: !server.connected,
      })
    );
  }
  for (const server of input.mcpServers) {
    cards.push({
      kind: 'mcp-server',
      key: `mcp-${server.slug}`,
      slug: server.slug,
      needsAttention: server.authMode === 'oauth' && !server.connected,
    });
  }
  if (input.browserSecrets) single('browser-secrets', false);
  return cards;
}

/**
 * why: browser secrets are no connection, so their card sits with the
 * endpoint and the command-line tool at the foot of the page.
 */
export function splitDeveloperCards(cards: readonly ConnectorCard[]): {
  connections: ConnectorCard[];
  developer: ConnectorCard[];
} {
  const isDeveloper = (card: ConnectorCard) =>
    card.kind === 'single' && card.key === 'browser-secrets';
  return {
    connections: cards.filter((card) => !isDeveloper(card)),
    developer: cards.filter(isDeveloper),
  };
}

/**
 * invariant: "Needs setup" comes first, and each section keeps the cards'
 * order.
 *
 * why: the rest is headed "Connected" because the page goes on to what else
 * can be connected, so what already is says so.
 */
export function pageSections<Card extends { needsAttention: boolean }>(
  cards: readonly Card[]
): { needsSetup: Card[]; settled: Card[]; settledHeading: 'Connected' | null } {
  const needsSetup = cards.filter((card) => card.needsAttention);
  const settled = cards.filter((card) => !card.needsAttention);
  return {
    needsSetup,
    settled,
    settledHeading: settled.length > 0 ? 'Connected' : null,
  };
}
