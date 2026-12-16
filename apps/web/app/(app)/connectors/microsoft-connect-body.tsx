'use client';

/**
 * why: split out of microsoft-connector.tsx so that file can be a server
 * component for its header and description, which depend only on
 * server-known `connected`/`displayName` and on nothing a click changes.
 */

import { useReducer, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { recordOrNull } from '@renkei/guards';
import { groupsOfProduct, optionsOfProduct } from '@/lib/microsoft-products';
import OutlookIndexingPrefs from './outlook-indexing-prefs';
import MicrosoftProductCard from './microsoft-product-card';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { reportFetchFailure } from '@/lib/fetch-json';
import {
  authorizeUrl,
  disconnectRefusal,
  initMicrosoftCard,
  microsoftCardReducer,
  reauthorize,
  selectionSummary,
  shownProducts,
} from './microsoft-connect-body.model';
import { buttonClass } from '@renkei/ui';

export default function MicrosoftConnectBody({
  connected,
  ceiling,
  priorScopes,
  shownKeys,
}: {
  connected: boolean;
  /** invariant: the org's allowed scopes, the most a person can grant. */
  ceiling: string[];
  priorScopes: string[] | null;
  /**
   * invariant: capability keys of the products this person added or connected.
   * The consent is still one consent: a hidden panel's scopes are not offered,
   * the same as unticking them.
   */
  shownKeys: string[];
}) {
  const products = shownProducts(shownKeys);
  const router = useRouter();
  const context = { connected, ceiling, priorScopes };
  const [state, dispatch] = useReducer(microsoftCardReducer, context, initMicrosoftCard);
  const href = authorizeUrl(state);
  const control = reauthorize(state, context);

  function toggleOption(optionId: string, on: boolean) {
    dispatch({ type: 'toggled', optionId, on });
  }

  async function disconnect() {
    dispatch({ type: 'disconnectSent' });
    try {
      const response = await fetch(`/api/microsoft/grant`, { method: 'DELETE' });
      const data: unknown = await response.json().catch(() => ({}));
      if (!response.ok) {
        const notice = disconnectRefusal(recordOrNull(data)?.error);
        reportFetchFailure('DELETE', '/api/microsoft/grant', response.status, notice);
        dispatch({ type: 'disconnectFailed', notice });
        return;
      }
      dispatch({ type: 'disconnected' });
      router.refresh();
    } catch (error) {
      reportFetchFailure('DELETE', '/api/microsoft/grant', 0, 'Could not reach the server', error);
      dispatch({ type: 'disconnectFailed', notice: 'Could not reach the server' });
    }
  }

  const extras: Record<string, ReactNode> = {
    // why: nothing in Outlook is indexed (mail, calendar and To Do are personal),
    // so there is no progress to show and nothing to re-index: the one
    // control is the trigger-feed opt-in.
    outlook: connected ? <OutlookIndexingPrefs /> : null,

    teams: connected ? (
      <p className="mt-3 border-t border-gray-100 pt-3 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-500">
        Chats and channels are read live as you, on request. Messages are only ever sent from a
        preview card you approve.
      </p>
    ) : null,
    onenote: connected ? (
      <p className="mt-3 border-t border-gray-100 pt-3 text-xs text-gray-500 dark:border-gray-800 dark:text-gray-500">
        Pages are read live as you, on request, and written only from a preview card you approve.
      </p>
    ) : null,
  };

  const productsAnchor = useCoachAnchor('microsoft-products');
  const connectAnchor = useCoachAnchor('microsoft-connect');

  return (
    <>
      <div {...productsAnchor} className="mt-3 space-y-3">
        {products.map((product) => (
          <MicrosoftProductCard
            key={product.id}
            capabilityKey={product.capabilityKey}
            logo={product.logo}
            title={product.title}
            summary={product.summary}
            groups={groupsOfProduct(product)}
            options={optionsOfProduct(product)}
            ceiling={ceiling}
            connected={connected}
            authorized={priorScopes}
            checked={state.selected}
            onToggle={toggleOption}
          >
            {extras[product.id]}
          </MicrosoftProductCard>
        ))}
      </div>

      {/*
        why: one consent, so one set of controls. The divider makes them read as
        belonging to the card, not to the last product panel above them.
      */}
      <div className="mt-4 border-t border-gray-200 pt-3 dark:border-gray-800">
        {state.notice && (
          <p className="mb-3 rounded-md bg-gray-100 p-2 text-sm dark:bg-gray-900">{state.notice}</p>
        )}

        {!connected && (
          <>
            <a
              {...connectAnchor}
              href={href}
              className={`${buttonClass('primary', 'lg')} inline-block`}
            >
              Connect Microsoft 365
            </a>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">
              {selectionSummary(state, context)}
            </p>
          </>
        )}

        {connected && state.confirming && (
          <div className="rounded-lg border border-red-300 p-3 dark:border-red-800">
            <p className="mb-3 text-sm">
              Disconnect your Microsoft 365 account? Every product above stops working — Outlook,
              OneDrive, SharePoint and directory lookups alike — until you reconnect.
            </p>
            <div className="flex gap-3">
              <button
                onClick={() => void disconnect()}
                disabled={state.busy}
                className={`${buttonClass('dangerSolid', 'lg')} flex-1`}
              >
                {state.busy ? 'Disconnecting…' : 'Yes, disconnect'}
              </button>
              <button
                onClick={() => dispatch({ type: 'disconnectKept' })}
                disabled={state.busy}
                className="flex-1 rounded-lg border border-gray-300 px-4 py-2 text-sm dark:border-gray-700"
              >
                Keep it
              </button>
            </div>
          </div>
        )}

        {connected && !state.confirming && (
          <>
            <div className="flex flex-wrap items-center gap-3">
              <a
                {...connectAnchor}
                href={href}
                className={`inline-block rounded-lg px-4 py-2 text-sm font-medium ${
                  control.emphasized
                    ? 'bg-blue-600 text-white hover:bg-blue-700'
                    : 'border border-gray-300 hover:bg-gray-50 dark:border-gray-700 dark:hover:bg-gray-900'
                }`}
              >
                {control.label}
              </a>
              <button
                onClick={() => dispatch({ type: 'disconnectAsked' })}
                className={buttonClass('danger', 'lg')}
              >
                Disconnect
              </button>
            </div>
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{control.hint}</p>
          </>
        )}
      </div>
    </>
  );
}
