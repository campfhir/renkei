/**
 * The connector card's rules (connector-offer-card.tsx): what each row
 * offers from where its connector stands, where Connect goes and how it
 * comes back, what Turn on sends, and when the card offers to carry on.
 * Where a connector stands is the server's to say
 * (lib/chat/connector-offer-state.ts); the card asks as it is drawn.
 * Tested in connector-offer-card.model.test.ts.
 */

import { isRecord, isString } from '@renkei/guards';
import {
  continueText,
  type ConnectorOffer,
  type OfferRequest,
  type OfferState,
} from '@/lib/chat/connector-offer';
import { chatReturn, withBack } from '@/lib/connectors/connect-return';

export interface OfferCardState {
  /** Where each offered connector stands; null until the server has said. */
  offers: ConnectorOffer[] | null;
  /** The connector whose button was pressed and has not been answered. */
  busy: string | null;
  error: string | null;
}

export const initOfferCard = (): OfferCardState => ({ offers: null, busy: null, error: null });

export type OfferCardAction =
  | { type: 'loaded'; offers: ConnectorOffer[] }
  | { type: 'loadFailed' }
  | { type: 'pressed'; key: string }
  /** The server switched it on and says where it stands now; the others stand as they did. */
  | { type: 'switchedOn'; offers: ConnectorOffer[] }
  | { type: 'refused'; message: string };

export function offerCardReducer(state: OfferCardState, action: OfferCardAction): OfferCardState {
  switch (action.type) {
    case 'loaded':
      return { ...state, offers: action.offers };
    case 'loadFailed':
      return { ...state, offers: [], error: 'These could not be loaded. Reload to try again.' };
    case 'pressed':
      return state.busy !== null ? state : { ...state, busy: action.key, error: null };
    case 'switchedOn':
      return {
        offers: (state.offers ?? []).map(
          (offer) => action.offers.find((each) => each.key === offer.key) ?? offer
        ),
        busy: null,
        error: null,
      };
    case 'refused':
      // What it offered stays as it was: the press can be made again.
      return { ...state, busy: null, error: action.message };
  }
}

/** The offers out of a route's answer; anything else is none. */
export function offersOf(body: unknown): ConnectorOffer[] | null {
  if (!isRecord(body) || !Array.isArray(body.offers)) return null;
  const states: readonly string[] = ['connect', 'off', 'on'] satisfies OfferState[];
  return body.offers.flatMap((raw): ConnectorOffer[] => {
    if (!isRecord(raw) || !isString(raw.key) || !isString(raw.label)) return [];
    if (!isString(raw.state) || !states.includes(raw.state)) return [];
    return [
      {
        key: raw.key,
        label: raw.label,
        benefit: isString(raw.benefit) ? raw.benefit : '',
        state: raw.state === 'connect' ? 'connect' : raw.state === 'off' ? 'off' : 'on',
        signIn: isString(raw.signIn) ? raw.signIn : null,
        row: isString(raw.row) ? raw.row : raw.key,
      },
    ];
  });
}

export interface OfferRow {
  key: string;
  label: string;
  benefit: string;
  /** The button it carries, or null: it is on, or this person cannot press. */
  action: 'connect' | 'turnOn' | null;
  on: boolean;
}

/**
 * The card's rows, in the order the model offered them. One the server
 * no longer names (the organization stopped offering it) is left out.
 */
export function offerRows(
  state: OfferCardState,
  request: OfferRequest,
  canAct: boolean
): OfferRow[] {
  const byKey = new Map((state.offers ?? []).map((offer) => [offer.key, offer]));
  return request.connectors.flatMap((key): OfferRow[] => {
    const offer = byKey.get(key);
    if (!offer) return [];
    const action = offer.state === 'connect' ? 'connect' : offer.state === 'off' ? 'turnOn' : null;
    return [
      {
        key,
        label: offer.label,
        benefit: offer.benefit,
        action: canAct ? action : null,
        on: offer.state === 'on',
      },
    ];
  });
}

/**
 * Whether there is a card to draw. None once the server has answered and
 * named nothing the card offered: the model offered it to whoever sent
 * the message, and what the person looking is offered is their own. A
 * connector they are not offered is never shown to them.
 */
export function showsCard(state: OfferCardState, request: OfferRequest): boolean {
  if (state.offers === null || state.error !== null) return true;
  return offerRows(state, request, true).length > 0;
}

/** What a row's button is called. */
export function actionLabel(action: 'connect' | 'turnOn'): string {
  return action === 'connect' ? 'Connect' : 'Turn on';
}

/**
 * The card offers to carry on once everything it offered is on, while the
 * model is still waiting: nothing has been said since.
 */
export function showsContinue(
  state: OfferCardState,
  request: OfferRequest,
  input: { canAct: boolean; waiting: boolean }
): boolean {
  if (!input.canAct || !input.waiting) return false;
  const rows = offerRows(state, request, true);
  return rows.length > 0 && rows.every((row) => row.on);
}

/** The message Continue sends: what the model was told to wait for. */
export function continueMessage(state: OfferCardState, request: OfferRequest): string {
  return continueText(offerRows(state, request, true).map((row) => row.label));
}

/** The request that asks where the offered connectors stand. */
export function loadRequestOf(chatId: string, request: OfferRequest): { url: string } {
  return {
    url: `/api/chat/chats/${chatId}/connector-offers?keys=${encodeURIComponent(request.connectors.join(','))}`,
  };
}

/** The request Turn on sends. */
export function turnOnRequestOf(
  chatId: string,
  key: string
): { method: 'POST'; url: string; body: { connectors: string[] } } {
  return {
    method: 'POST',
    url: `/api/chat/chats/${chatId}/connector-offers`,
    body: { connectors: [key] },
  };
}

/** Where Connect leads. */
export type ConnectStep =
  /**
   * The vendor's consent, by the connector's authorize route: `back` is
   * kept in the return cookie first, so the connect ends in this chat.
   */
  | { kind: 'signIn'; address: string; back: string }
  /** Its row on the Connectors page, which comes back here the same way. */
  | { kind: 'row'; address: string };

/**
 * Where Connect goes for a connector, and where it comes back to: this
 * chat, naming everything the card offered, so whatever is connected by
 * then is switched on in it (lib/connectors/connected-redirect.ts).
 */
export function connectStep(
  offer: Pick<ConnectorOffer, 'key' | 'signIn' | 'row'>,
  chatId: string,
  request: OfferRequest
): ConnectStep {
  const back = chatReturn(chatId, request.connectors);
  if (offer.signIn !== null) return { kind: 'signIn', address: offer.signIn, back };
  return {
    kind: 'row',
    address: withBack(
      `/preferences/connectors?find=${encodeURIComponent(offer.key)}#connector-${offer.row}`,
      back
    ),
  };
}
