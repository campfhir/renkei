/**
 * What the Connectors page offers a person to connect (connect-offers.tsx):
 * the three most people start with, each a card saying what it is for, and
 * under them everything else the organization offers, searched by name or
 * by what a person would type ("email", "tickets").
 *
 * An offer is something the person has neither added nor connected. Connect
 * puts its row on the page and, where the product signs in with one
 * consent screen, goes straight there asking for everything the
 * organization allows: most people want all of it, and the row is where
 * they come back to narrow it. A product that signs in another way (an API
 * token, a share's password) or is for admins has its row opened instead.
 * Each offer says in a sentence what the person gets (connector-benefits.ts).
 *
 * The list arrives from the server already narrowed to what the
 * organization offers this person; nothing here decides availability.
 * Pure; tested in connect-offers.model.test.ts.
 */

import type { ConnectorEntry } from '@/lib/connector-catalog';
import { benefitOf } from '@/lib/connector-benefits';
import { searchConnectors } from '@/lib/connector-search';

/** A catalog entry, where this person stands with it, and where its row is. */
export interface CatalogItem {
  entry: ConnectorEntry;
  added: boolean;
  connected: boolean;
  /** The key of the page's row that holds it (`#connector-<row>`). */
  row: string;
  /**
   * Where its sign-in is, asking for everything the organization allows;
   * null when its row has to be opened instead (connectors-page.model.ts).
   */
  signIn: string | null;
}

/** One of the three most people start with, as the page's owner chose them. */
interface Starter {
  id: string;
  title: string;
  /** What a person gets from connecting it, in a sentence. */
  benefit: string;
  /** The catalog entries it stands for; the first gives the card its icon. */
  keys: readonly string[];
}

export const STARTERS: readonly Starter[] = [
  {
    id: 'outlook',
    title: 'Outlook',
    benefit:
      'Your briefing can include your mail and meetings, and a chat can draft replies and find a time.',
    keys: ['microsoft'],
  },
  {
    id: 'jira',
    title: 'Jira and Jira Service Management',
    benefit:
      'Ask what is assigned to you, what is stuck and which requests are waiting, and have them updated for you.',
    keys: ['jira', 'jsm'],
  },
  {
    id: 'sharepoint',
    title: 'SharePoint',
    benefit:
      'Find a document or a page by what it says, and have a chat read it, summarise it or draft from it.',
    keys: ['sharepoint'],
  },
];

/** A starter as the page draws it. */
export interface StarterOffer {
  id: string;
  title: string;
  benefit: string;
  /** The entry whose icon the card carries. */
  icon: ConnectorEntry;
  /** What Connect adds: its entries the person has not added or connected. */
  add: string[];
  /** The row Connect leads to when there is no sign-in to go to. */
  row: string;
  /** The sign-in Connect goes to: the first missing entry's. */
  signIn: string | null;
}

function isOffer(item: CatalogItem): boolean {
  return !item.added && !item.connected;
}

/**
 * The starters still worth offering: one whose entries the organization
 * offers this person, with at least one of them not yet on their page.
 * Jira without Jira Service Management, or the other way round, is still
 * offered, for the half that is missing.
 */
export function starterOffers(items: readonly CatalogItem[]): StarterOffer[] {
  const byKey = new Map(items.map((item) => [item.entry.capabilityKey, item]));
  const offers: StarterOffer[] = [];
  for (const starter of STARTERS) {
    const offered = starter.keys.flatMap((key) => byKey.get(key) ?? []);
    const missing = offered.filter(isOffer);
    if (missing.length === 0) continue;
    offers.push({
      id: starter.id,
      title: starter.title,
      benefit: starter.benefit,
      icon: offered[0].entry,
      add: missing.map((item) => item.entry.capabilityKey),
      row: missing[0].row,
      signIn: missing[0].signIn,
    });
  }
  return offers;
}

/** A link to a connector that is not on the page: the words it carried, and the row it named. */
export interface SoughtConnector {
  /** What the person typed or asked for (`?find=`). */
  find: string;
  /** The row or suite the link named (`#connector-<row>`): "microsoft", "atlassian", "zoom". */
  row: string;
}

/** Where such a link leads: a starter's card, or the list searched for it. */
export type FoundOffer = { kind: 'starter'; id: string } | { kind: 'list'; query: string };

/**
 * Where a link to a connector that is not on the page leads. The row says
 * which card was meant and the words which product on it: "sharepoint" on
 * the Microsoft 365 card is SharePoint's starter, not Outlook's, and
 * "teams" is searched for in the list. Words that name nothing on that
 * card lead to its first offer; a row that holds no offer leaves the words
 * to pick from everything. A product that is one of the three is shown as
 * its starter, since the list under them leaves the starters out.
 */
export function offerFound(items: readonly CatalogItem[], sought: SoughtConnector): FoundOffer {
  const offers = items.filter(isOffer);
  const onCard = offers.filter(
    (item) => item.row === sought.row || item.entry.suite === sought.row
  );
  const pool = onCard.length > 0 ? onCard : offers;
  const [named] = searchConnectors(
    pool.map((item) => item.entry),
    sought.find
  );
  const entry = named ?? onCard[0]?.entry;
  if (!entry) return { kind: 'list', query: sought.find };
  const starter = starterOffers(items).find((offer) => offer.add.includes(entry.capabilityKey));
  if (starter) return { kind: 'starter', id: starter.id };
  return { kind: 'list', query: named ? sought.find : entry.label };
}

/** Everything else on offer, in the catalog's order: not a starter's, not on the page. */
export function moreOffers(items: readonly CatalogItem[]): CatalogItem[] {
  const starters = new Set(starterOffers(items).flatMap((offer) => offer.add));
  return items.filter((item) => isOffer(item) && !starters.has(item.entry.capabilityKey));
}

// ---------------------------------------------------------------------------
// The section on screen

export interface OffersState {
  /** What is typed in the search box. */
  query: string;
  /** The offer whose Connect is in flight: a starter's id or an entry's key. */
  busy: string | null;
  /** Why the last Connect did not go through. */
  error: string | null;
}

export type OffersAction =
  | { type: 'queryTyped'; query: string }
  | { type: 'connectPressed'; offer: string }
  /** The server would not add it, or could not be reached. */
  | { type: 'connectRefused'; message: string }
  /** It is on the page: the page redraws around its row. */
  | { type: 'connectDone' };

/** The section as it opens; `find` is a search the address carried (`?find=`). */
export function initOffers(find: string | null): OffersState {
  return { query: find ?? '', busy: null, error: null };
}

export function offersReducer(state: OffersState, action: OffersAction): OffersState {
  switch (action.type) {
    case 'queryTyped':
      return { ...state, query: action.query };
    case 'connectPressed':
      // One at a time: a second press while the first is in flight is not taken.
      if (state.busy !== null) return state;
      return { ...state, busy: action.offer, error: null };
    case 'connectRefused':
      return { ...state, busy: null, error: action.message };
    case 'connectDone':
      return { ...state, busy: null };
  }
}

/** The rows of "More you can connect" under the search, best match first. */
export function listedOffers(state: OffersState, more: readonly CatalogItem[]): CatalogItem[] {
  const byKey = new Map(more.map((item) => [item.entry.capabilityKey, item]));
  return searchConnectors(
    more.map((item) => item.entry),
    state.query
  ).flatMap((entry) => byKey.get(entry.capabilityKey) ?? []);
}

/**
 * What the list says in place of rows: that the search found nothing, or
 * that there is nothing more to connect. Null while there are rows.
 */
export function emptyNote(state: OffersState, more: readonly CatalogItem[]): string | null {
  if (more.length === 0) return 'You have everything your organization offers on this page.';
  if (listedOffers(state, more).length === 0) return `Nothing matches “${state.query.trim()}”.`;
  return null;
}

/** The request Connect sends, one per entry it adds. */
export function addRequestOf(capabilityKey: string): {
  method: 'PUT';
  url: '/api/connector-selections';
  body: { connector: string };
} {
  return { method: 'PUT', url: '/api/connector-selections', body: { connector: capabilityKey } };
}

/** What a row of the list says under the product's name. */
export function benefitOfItem(item: CatalogItem): string {
  return benefitOf(item.entry);
}

/** Where the page goes once an offer is on it. */
export type AfterConnect =
  /** The vendor's consent screen, by way of the product's authorize route. */
  | { kind: 'signIn'; address: string }
  /** The product's row, which opens to be set up. */
  | { kind: 'row'; row: string };

/**
 * Where Connect leads once the offer is added: its sign-in where it has
 * one, else its row. A starter of two products signs in to the first; the
 * other waits under "Needs setup" for when the person is back.
 */
export function afterConnect(offer: { row: string; signIn: string | null }): AfterConnect {
  return offer.signIn === null
    ? { kind: 'row', row: offer.row }
    : { kind: 'signIn', address: offer.signIn };
}
