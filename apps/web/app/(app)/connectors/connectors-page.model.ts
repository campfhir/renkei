/**
 * What the person's Connectors page (page.tsx, server-rendered) decides
 * before it draws: which cards are on the page and in what order, which of
 * them "needs setup" (something added but never connected) and so floats
 * into its own section above the rest, which Atlassian and Hyland products
 * a card hosts, the org's scope ceiling each connect card narrows within,
 * the products a person may take back off, what the page offers to
 * connect, and Zoom's scope drift. Pure; tested in
 * connectors-page.model.test.ts. The page reads the store, calls these, and
 * renders a card per entry.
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

// ---------------------------------------------------------------------------
// Scope ceilings

/** The org's stored scopes string for a connector, from its non-secret settings. */
export function storedScopes(settings: unknown): string | null {
  if (!isRecord(settings)) return null;
  const scopes = settings.scopes;
  return typeof scopes === 'string' && scopes ? scopes : null;
}

/** The org's scope ceiling for a connector: its stored scopes, or the catalog's defaults. */
export function ceilingFrom(settings: unknown, fallback: string): string[] {
  return (storedScopes(settings) ?? fallback).split(/\s+/);
}

// ---------------------------------------------------------------------------
// The catalog

/** What the page knows about the person's catalog (lib/connectors/user-catalog.ts). */
export interface PageCatalog<Entry extends { capabilityKey: string }> {
  available: readonly Entry[];
  shown: ReadonlySet<string>;
  connected: ReadonlySet<string>;
  added: readonly string[];
}

/**
 * What the page offers to connect: every entry the organization offers
 * this person, marked added and connected, with the row that holds it and
 * where its Connect button goes (connect-offers.model.ts keeps the ones on
 * neither list).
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

/** What decides whether Jira's sign-in can be gone to directly, as the page read it. */
export interface ConsentInput {
  /** Whether the organization has registered its Atlassian app. */
  jiraEnabled: boolean;
  /** Everything the organization lets a person grant Jira. */
  jiraCeiling: readonly string[];
}

/**
 * The products whose sign-in is one consent screen at the vendor, and the
 * route that sends a person there. Asked with no `scopes`, a route asks
 * for everything the organization allows.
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
 * Where Connect sends a person for a product: straight to the vendor's
 * consent, asking for everything the organization allows, since most
 * people want all of it and the row lets them narrow it afterwards. Null
 * is a product whose row has to be opened instead: one that signs in with
 * a token, a password or a server of its own, one for admins and
 * developers, whose permissions are worth reading first, and Jira when its
 * app is not registered or everything at once is more than Atlassian's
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
 * The row a product is on (`#connector-<row>`). The Microsoft 365 products
 * share one consent and one row; every other product, org and server is a
 * row under its own key.
 */
export function rowOf(capabilityKey: string): string {
  return MICROSOFT_KEYS.some((key) => key === capabilityKey) ? 'microsoft' : capabilityKey;
}

/**
 * Under a card, the products on the page with nothing connected — the ones
 * a person may take back off. Connected products are not listed: they have
 * Disconnect, and hiding a live connection is not on offer.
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

// ---------------------------------------------------------------------------
// What each card hosts

/** The Microsoft 365 card's panels on the page, in the card's order. */
export const MICROSOFT_KEYS = ['microsoft', 'sharepoint', 'onedrive', 'teams', 'onenote'] as const;

export function microsoftShownKeys(shown: ReadonlySet<string>): string[] {
  return MICROSOFT_KEYS.filter((key) => shown.has(key));
}

/**
 * The Atlassian products on the page. Jira is hosted only where the org
 * registered its app.
 */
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

/** Whether a WebEx grant reads every space, not only the ones the person picks. */
export function webexAllSpaces(grant: { metadata: unknown } | undefined): boolean {
  return isRecord(grant?.metadata) && grant.metadata.allSpaces === true;
}

// ---------------------------------------------------------------------------
// The cards, their order, and "Needs setup"

/** Everything the card list turns on, as the page read it. */
export interface CardsInput {
  /** Capability keys with a card on the page (added ∪ connected). */
  shown: ReadonlySet<string>;
  /** Providers the person holds a grant on. */
  grants: ReadonlySet<string>;
  /** Connector configs the org switched on. */
  enabledConfigs: ReadonlySet<string>;
  /** Per Salesforce kind: its enabled orgs, and the person's connections (a null org is one since removed). Only orgs with a card (`shown`) get a row. */
  salesforce: readonly {
    kindKey: OrgProduct;
    orgKeys: readonly string[];
    connectedOrgs: readonly (string | null)[];
  }[];
  /** Per registered share: whether the person connected it. */
  fileshares: readonly { connected: boolean }[];
  /** Per registered server, in the page's order: whether the person connected it. Only those with a card (`shown`) get a row. */
  mirth: readonly { id: string; connected: boolean }[];
  admanager: readonly { id: string; connected: boolean }[];
  /** The remote MCP servers with a card on the page, in the page's order. */
  mcpServers: readonly { slug: string; authMode: string; connected: boolean }[];
  /** Whether the deployment runs the sandbox browser (its secrets card). */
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
  /** One Mirth or ADManager Plus server, a connector of its own; `key` is its capability key. */
  | {
      kind: 'instance';
      key: string;
      product: ServerProduct;
      instanceId: string;
      /** The first of its product on the page, which the product's tour points at. */
      first: boolean;
      needsAttention: boolean;
    }
  /** One remote MCP server; `key` is its capability key, `mcp-<slug>`. */
  | { kind: 'mcp-server'; key: string; slug: string; needsAttention: boolean };

/**
 * The suite a card belongs to, for a link that names the suite
 * (`#connector-atlassian`): it lands on the suite's first row.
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
 * The page's cards in their fixed order, each tagged with whether it has
 * something a person added but never finished connecting.
 *
 * A single-grant card needs setup until it is connected. Microsoft is one
 * consent for every panel, so it too is simply "not connected". Each
 * Atlassian and Hyland product is a row of its own, on its own grant; file
 * shares need setup while any registered one is unconnected. A remote MCP
 * server is a card of its own, and needs setup only where it signs each
 * person in and this one has not (an open server, or one on the
 * organization's credential, has nothing to finish). A connection to a Salesforce org since removed always does.
 * The browser secrets card never does: nothing is added there.
 */
export function connectorCards(input: CardsInput): ConnectorCard[] {
  const { shown, grants } = input;
  const missing = (provider: string) => !grants.has(provider);
  const cards: ConnectorCard[] = [];
  const single = (key: SingleCardKey, needsAttention: boolean) =>
    cards.push({ kind: 'single', key, needsAttention });

  // The Atlassian products are five separate apps and grants: a row each.
  // A Jira the org has not set up keeps its row, to say so and to be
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
    // An org each, a connector of its own, added and removed alone.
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
  // A server each, a connector of its own: one may be connected while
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
 * The cards a person connects, apart from the one a developer keeps:
 * browser secrets are no connection, and sit with the endpoint and the
 * command-line tool at the foot of the page.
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
 * The page's two sections, each keeping the cards' order: "Needs setup"
 * first, then the rest, headed "Connected": the page goes on to what else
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
