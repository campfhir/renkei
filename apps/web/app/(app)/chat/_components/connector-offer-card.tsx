'use client';

/**
 * Connectors the model offered in the thread (chat_offer_connectors): a
 * row each, with Connect for one the person has not connected and Turn on
 * for one this chat has switched off. Connect leaves for the vendor's
 * sign-in and comes back to this chat with it on; once everything offered
 * is on, Continue tells the model, which is waiting. Where each stands is
 * asked as the card is drawn, so an old card never offers what is on.
 * What it shows and sends is connector-offer-card.model.ts.
 */

import { useEffect, useReducer } from 'react';
import { isRecord, isString } from '@renkei/guards';
import { Badge, Button, cardClass } from '@renkei/ui';
import ConnectorIcon from '@/components/connector-icon';
import type { OfferRequest } from '@/lib/chat/connector-offer';
import { returnCookie } from '@/lib/connectors/connect-return';
import { addRequestOf } from '../../preferences/connectors/connect-offers.model';
import {
  actionLabel,
  connectStep,
  continueMessage,
  initOfferCard,
  loadRequestOf,
  offerCardReducer,
  offerRows,
  offersOf,
  showsCard,
  showsContinue,
  turnOnRequestOf,
} from './connector-offer-card.model';

async function refusal(response: Response, fallback: string): Promise<string> {
  const body: unknown = await response.json().catch(() => null);
  return isRecord(body) && isString(body.error) ? body.error : fallback;
}

export default function ConnectorOfferCard({
  chatId,
  request,
  waiting,
  onContinue,
  onSwitched,
}: {
  chatId: string;
  request: OfferRequest;
  /** Nothing has been said since the card: the model is waiting on it. */
  waiting: boolean;
  /** Send the next message; null when this person cannot act on the chat. */
  onContinue: ((text: string) => Promise<boolean>) | null;
  /** The chat's own toolset after a press, for the Tools button beside the box. */
  onSwitched?: (connectors: string[]) => void;
}) {
  const [state, dispatch] = useReducer(offerCardReducer, undefined, initOfferCard);
  const canAct = onContinue !== null;
  // The request is the call's stored input, a new object each draw: its keys say when it changed.
  const keys = request.connectors.join(',');

  useEffect(() => {
    // Someone reading another person's chat is not told where that person's connectors stand.
    if (!canAct) return;
    let stale = false;
    void (async () => {
      const response = await fetch(
        loadRequestOf(chatId, { connectors: keys.split(',') }).url
      ).catch(() => null);
      const offers = response?.ok ? offersOf(await response.json().catch(() => null)) : null;
      if (stale) return;
      dispatch(offers ? { type: 'loaded', offers } : { type: 'loadFailed' });
    })();
    return () => {
      stale = true;
    };
  }, [chatId, keys, canAct]);

  if (!canAct || !showsCard(state, request)) return null;
  const rows = offerRows(state, request, canAct);

  const turnOn = async (key: string) => {
    dispatch({ type: 'pressed', key });
    const sent = turnOnRequestOf(chatId, key);
    const response = await fetch(sent.url, {
      method: sent.method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(sent.body),
    }).catch(() => null);
    if (!response?.ok) {
      dispatch({
        type: 'refused',
        message: response
          ? await refusal(response, 'It could not be turned on.')
          : 'Could not reach the server.',
      });
      return;
    }
    const body: unknown = await response.json().catch(() => null);
    dispatch({ type: 'switchedOn', offers: offersOf(body) ?? [] });
    if (isRecord(body) && Array.isArray(body.connectors)) {
      onSwitched?.(body.connectors.filter(isString));
    }
  };

  const connect = async (key: string) => {
    const offer = state.offers?.find((each) => each.key === key);
    if (!offer) return;
    dispatch({ type: 'pressed', key });
    const added = addRequestOf(key);
    const response = await fetch(added.url, {
      method: added.method,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(added.body),
    }).catch(() => null);
    if (!response?.ok) {
      dispatch({
        type: 'refused',
        message: response
          ? await refusal(response, 'It could not be added.')
          : 'Could not reach the server.',
      });
      return;
    }
    const step = connectStep(offer, chatId, request);
    if (step.kind === 'signIn') document.cookie = returnCookie(step.back);
    // The button stays busy until the next page takes over.
    window.location.assign(step.address);
  };

  return (
    <section aria-label="Connect to continue" className={`${cardClass('none')} my-3 max-w-md p-3`}>
      <ul className="space-y-3">
        {rows.map((row) => (
          <li key={row.key} className="flex items-center gap-3">
            <ConnectorIcon capabilityKey={row.key} label={row.label} size={28} />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{row.label}</p>
              {row.benefit ? (
                <p className="text-xs text-gray-600 dark:text-gray-400">{row.benefit}</p>
              ) : null}
            </div>
            {row.on ? <Badge tone="green">On</Badge> : null}
            {row.action ? (
              <Button
                size="sm"
                disabled={state.busy !== null}
                onClick={() => void (row.action === 'connect' ? connect(row.key) : turnOn(row.key))}
              >
                {actionLabel(row.action)}
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {showsContinue(state, request, { canAct, waiting }) ? (
        <Button className="mt-3" onClick={() => void onContinue(continueMessage(state, request))}>
          Continue
        </Button>
      ) : null}
      {state.error ? (
        <p role="alert" className="mt-2 text-sm text-red-700 dark:text-red-300">
          {state.error}
        </p>
      ) : null}
    </section>
  );
}
