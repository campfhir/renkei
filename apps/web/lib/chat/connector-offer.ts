/**
 * What a chat is missing, and the card that offers it.
 *
 * A chat lacks a connector's tools for one of two reasons: the person has
 * it connected and this chat has it switched off, or they have not
 * connected it at all (and their organization offers it). The model reads
 * both lists with chat_unavailable_tools and offers what the request needs
 * with chat_offer_connectors, which draws a card in the thread: Turn on
 * for the first kind, Connect for the second (connector-offer-card.tsx).
 * Either way the connector ends up on in this chat and in the person's
 * default for new ones (connector-offer-state.ts).
 *
 * The card is drawn from the call's own input, the keys, and asks the
 * server where each stands now: a card from last week must not offer what
 * has been connected since.
 *
 * Pure: the tools validate with it, the thread draws the card from it.
 */

import { isRecord, isString } from '@renkei/guards';

export const UNAVAILABLE_TOOLS_TOOL = 'chat_unavailable_tools';
export const OFFER_CONNECTORS_TOOL = 'chat_offer_connectors';

/** A card offers a handful: more is a list, and the Connectors page is that. */
export const MAX_OFFERED_CONNECTORS = 4;

// A capability key (connector-catalog.ts), a remote server's `mcp-<slug>` included.
const OFFER_KEY = /^[a-z][a-z0-9_-]{0,63}$/;

export interface OfferRequest {
  /** The connectors offered, by capability key, in the model's order. */
  connectors: string[];
}

export type OfferParse = { ok: true; request: OfferRequest } | { ok: false; message: string };

export function parseOfferRequest(input: unknown): OfferParse {
  const raw = isRecord(input) ? input.connectors : null;
  if (!Array.isArray(raw)) {
    return { ok: false, message: 'Give `connectors`: the keys of the connectors to offer.' };
  }
  const connectors = [...new Set(raw.filter(isString).map((key) => key.trim()))].filter((key) =>
    OFFER_KEY.test(key)
  );
  if (connectors.length === 0) {
    return {
      ok: false,
      message: `No connector key among them. ${UNAVAILABLE_TOOLS_TOOL} lists the keys.`,
    };
  }
  if (connectors.length > MAX_OFFERED_CONNECTORS) {
    return {
      ok: false,
      message: `Offer at most ${MAX_OFFERED_CONNECTORS} at once: only what this request needs.`,
    };
  }
  return { ok: true, request: { connectors } };
}

/**
 * Where a connector stands for one chat: `connect`, offered to the person
 * and not connected; `off`, connected and switched off here; `on`, its
 * tools are the chat's.
 */
export type OfferState = 'connect' | 'off' | 'on';

/** One connector as the card and the tools see it. */
export interface ConnectorOffer {
  key: string;
  /** What the person calls it. */
  label: string;
  /** What they get from it, in a sentence (connector-benefits.ts). */
  benefit: string;
  state: OfferState;
  /**
   * For `connect`: its authorize route, which leads to the vendor's
   * consent, or null when its row on the Connectors page has to be opened
   * instead (a token, a password, a server of its own).
   */
  signIn: string | null;
  /** The row of the Connectors page that holds it (`#connector-<row>`). */
  row: string;
}

const line = (offer: ConnectorOffer) => `- ${offer.key} (${offer.label}): ${offer.benefit}`;

/** What chat_unavailable_tools answers: the two lists, by key. */
export function unavailableText(offers: readonly ConnectorOffer[]): string {
  const off = offers.filter((offer) => offer.state === 'off');
  const connect = offers.filter((offer) => offer.state === 'connect');
  if (off.length === 0 && connect.length === 0) {
    return 'Nothing is unavailable: every connector this person has is on in this chat, and there is nothing more their organization offers them to connect.';
  }
  const parts: string[] = [];
  if (off.length > 0) {
    parts.push(
      'Connected, and switched off in this chat (its tools are one press away):',
      ...off.map(line)
    );
  }
  if (connect.length > 0) {
    parts.push('Not connected (their organization offers it):', ...connect.map(line));
  }
  parts.push(
    `If what they asked needs one of these, call ${OFFER_CONNECTORS_TOOL} with its key: the person gets a card to switch it on or connect it. Offer only what the request needs.`
  );
  return parts.join('\n');
}

/** What chat_offer_connectors answers once the card is drawn. */
export function offeredText(offers: readonly ConnectorOffer[]): string {
  const names = offers.map((offer) => offer.label).join(', ');
  return (
    `Offered in a card in the chat: ${names}. Stop here: say in a sentence what it is for, and ` +
    'do not go on until the person has switched it on or connected it. Their next message says so.'
  );
}

/** What the tool says of keys it could not offer. */
export function refusedText(asked: readonly string[], offers: readonly ConnectorOffer[]): string {
  const known = new Map(offers.map((offer) => [offer.key, offer]));
  const on = asked.filter((key) => known.get(key)?.state === 'on');
  const unknown = asked.filter((key) => !known.has(key));
  const parts: string[] = [];
  if (on.length > 0) {
    parts.push(
      `Already on in this chat: ${on.join(', ')}. Its tools are here; search with find_tools.`
    );
  }
  if (unknown.length > 0) {
    parts.push(
      `Not something this person can connect: ${unknown.join(', ')}. ${UNAVAILABLE_TOOLS_TOOL} lists what is.`
    );
  }
  return parts.join(' ');
}

/** The person's next message once what was offered is on: what the model was told to wait for. */
export function continueText(labels: readonly string[]): string {
  if (labels.length === 0) return 'Please continue.';
  const names =
    labels.length === 1
      ? labels[0]
      : `${labels.slice(0, -1).join(', ')} and ${labels[labels.length - 1]}`;
  return `${names} ${labels.length === 1 ? 'is' : 'are'} on in this chat now. Please continue.`;
}
