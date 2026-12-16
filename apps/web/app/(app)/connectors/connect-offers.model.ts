/**
 * invariant: an offer is something the person has neither added nor
 * connected.
 *
 * why: where the product signs in with one consent screen, Connect goes
 * straight there asking for everything the organization allows: most people
 * want all of it, and the row is where they come back to narrow it. A product
 * that signs in another way (an API token, a share's password) or is for
 * admins has its row opened instead.
 *
 * security: the list arrives from the server already narrowed to what the
 * organization offers this person; nothing here decides availability.
 */

import type { ConnectorEntry } from '@/lib/connector-catalog';
import { benefitOf } from '@/lib/connector-benefits';
import { searchConnectors } from '@/lib/connector-search';

export interface CatalogItem {
  entry: ConnectorEntry;
  added: boolean;
  connected: boolean;
  /** invariant: the key of the page's row that holds it (`#connector-<row>`). */
  row: string;
  /**
   * invariant: the sign-in asks for everything the organization allows; null
   * when its row has to be opened instead (connectors-page.model.ts).
   */
  signIn: string | null;
}

/** why: the three most people start with, as the page's owner chose them. */
interface Starter {
  id: string;
  title: string;

  benefit: string;
  /** invariant: the first entry gives the card its icon. */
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

export interface StarterOffer {
  id: string;
  title: string;
  benefit: string;

  icon: ConnectorEntry;
  /** invariant: only its entries the person has not added or connected. */
  add: string[];
  /** invariant: where Connect leads when there is no sign-in to go to. */
  row: string;
  /** invariant: the first missing entry's sign-in. */
  signIn: string | null;
}

function isOffer(item: CatalogItem): boolean {
  return !item.added && !item.connected;
}

/**
 * invariant: a starter is offered while the organization offers its entries
 * to this person and at least one of them is not yet on their page. Jira
 * without Jira Service Management, or the other way round, is still offered,
 * for the half that is missing.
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

/**
 * invariant: the first starter whose Connect would put the row on the page.
 * Null when no starter does, and the list below is searched instead.
 */
export function starterForRow(starters: readonly StarterOffer[], row: string): StarterOffer | null {
  return starters.find((starter) => starter.row === row) ?? null;
}

/** invariant: in the catalog's order. */
export function moreOffers(items: readonly CatalogItem[]): CatalogItem[] {
  const starters = new Set(starterOffers(items).flatMap((offer) => offer.add));
  return items.filter((item) => isOffer(item) && !starters.has(item.entry.capabilityKey));
}

export interface OffersState {
  query: string;
  /**
   * invariant: the offer whose Connect is in flight: a starter's id or an
   * entry's key.
   */
  busy: string | null;

  error: string | null;
}

export type OffersAction =
  | { type: 'queryTyped'; query: string }
  | { type: 'connectPressed'; offer: string }
  /** invariant: the server would not add it, or could not be reached. */
  | { type: 'connectRefused'; message: string }
  | { type: 'connectDone' };

/** invariant: `find` is a search the address carried (`?find=`). */
export function initOffers(find: string | null): OffersState {
  return { query: find ?? '', busy: null, error: null };
}

export function offersReducer(state: OffersState, action: OffersAction): OffersState {
  switch (action.type) {
    case 'queryTyped':
      return { ...state, query: action.query };
    case 'connectPressed':
      // why: one at a time: a second press while the first is in flight is
      // not taken.
      if (state.busy !== null) return state;
      return { ...state, busy: action.offer, error: null };
    case 'connectRefused':
      return { ...state, busy: null, error: action.message };
    case 'connectDone':
      return { ...state, busy: null };
  }
}

/** invariant: best match first. */
export function listedOffers(state: OffersState, more: readonly CatalogItem[]): CatalogItem[] {
  const byKey = new Map(more.map((item) => [item.entry.capabilityKey, item]));
  return searchConnectors(
    more.map((item) => item.entry),
    state.query
  ).flatMap((entry) => byKey.get(entry.capabilityKey) ?? []);
}

/** invariant: null while there are rows. */
export function emptyNote(state: OffersState, more: readonly CatalogItem[]): string | null {
  if (more.length === 0) return 'You have everything your organization offers on this page.';
  if (listedOffers(state, more).length === 0) return `Nothing matches “${state.query.trim()}”.`;
  return null;
}

/** invariant: Connect sends one request per entry it adds. */
export function addRequestOf(capabilityKey: string): {
  method: 'PUT';
  url: '/api/connector-selections';
  body: { connector: string };
} {
  return { method: 'PUT', url: '/api/connector-selections', body: { connector: capabilityKey } };
}

export function benefitOfItem(item: CatalogItem): string {
  return benefitOf(item.entry);
}

export type AfterConnect =
  /**
   * invariant: the vendor's consent screen, by way of the product's authorize
   * route.
   */
  { kind: 'signIn'; address: string } | { kind: 'row'; row: string };

/**
 * invariant: a starter of two products signs in to the first; the other waits
 * under "Needs setup" for when the person is back.
 */
export function afterConnect(offer: { row: string; signIn: string | null }): AfterConnect {
  return offer.signIn === null
    ? { kind: 'row', row: offer.row }
    : { kind: 'signIn', address: offer.signIn };
}
