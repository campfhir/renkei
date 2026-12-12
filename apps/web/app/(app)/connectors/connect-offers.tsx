'use client';

/**
 * What a person can still connect, on the Connectors page: the three most
 * people start with as cards, and under them the rest of what the
 * organization offers, searched by name or by what a person would type.
 *
 * Connect puts the product's row on the page and goes to its sign-in,
 * asking for everything the organization allows; a product with no plain
 * sign-in has its row brought into view, open, instead. Which offers there
 * are, what a search lists, what Connect sends and where it leads are
 * connect-offers.model.ts's; this makes the calls and draws.
 */

import { useEffect, useReducer, useRef } from 'react';
import { useRouter } from 'next/navigation';
import ConnectorIcon from '@/components/connector-icon';
import { Icon, ICONS } from '@/components/icons';
import { useCoachAnchor } from '@/components/coach-marks/anchor';
import { reportFetchFailure } from '@/lib/fetch-json';
import { isRecord, isString } from '@renkei/guards';
import { Button, cardClass, fieldClass } from '@renkei/ui';
import {
  addRequestOf,
  afterConnect,
  benefitOfItem,
  emptyNote,
  initOffers,
  listedOffers,
  moreOffers,
  offersReducer,
  starterForRow,
  starterOffers,
  type CatalogItem,
} from './connect-offers.model';

/** The search the address carries, when a top-bar result led here for a connector not on the page. */
function findInAddress(): { find: string; row: string } | null {
  const find = new URLSearchParams(window.location.search).get('find');
  const anchor = window.location.hash.slice(1);
  if (!find || !anchor || document.getElementById(anchor)) return null;
  return { find, row: anchor.replace(/^connector-/, '') };
}

export default function ConnectOffers({ items }: { items: CatalogItem[] }) {
  const router = useRouter();
  const [state, dispatch] = useReducer(offersReducer, null, initOffers);
  /** The row an offer just added, until the redrawn page has it to show. */
  const added = useRef<string | null>(null);
  /** Whether the address has been read for a search: once, as the page arrives. */
  const sought = useRef(false);
  const offersAnchor = useCoachAnchor('connectors-add');
  const searchAnchor = useCoachAnchor('connectors-search');

  // A top-bar result for a connector that is not on the page: its row is
  // not there to scroll to. A starter that would connect it is shown;
  // failing one, the list is searched for it and shown.
  useEffect(() => {
    if (sought.current) return;
    sought.current = true;
    const found = findInAddress();
    if (!found) return;
    const starter = starterForRow(starterOffers(items), found.row);
    if (starter) {
      document.getElementById(`starter-${starter.id}`)?.scrollIntoView({ block: 'center' });
      return;
    }
    dispatch({ type: 'queryTyped', query: found.find });
    document.getElementById('connect-more')?.scrollIntoView({ block: 'start' });
  }, [items]);

  // The page redrew with the new row: name it in the address, which
  // brings it into view and opens it (connector-shell.tsx).
  useEffect(() => {
    const row = added.current;
    if (!row || !document.getElementById(`connector-${row}`)) return;
    added.current = null;
    window.location.hash = `connector-${row}`;
  }, [items]);

  const starters = starterOffers(items);
  const more = moreOffers(items);
  const listed = listedOffers(state, more);
  const note = emptyNote(state, more);

  async function connect(
    offer: string,
    keys: readonly string[],
    target: { row: string; signIn: string | null }
  ) {
    if (state.busy !== null) return;
    dispatch({ type: 'connectPressed', offer });
    for (const key of keys) {
      const request = addRequestOf(key);
      try {
        const response = await fetch(request.url, {
          method: request.method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(request.body),
        });
        if (!response.ok) {
          const body: unknown = await response.json().catch(() => null);
          const message =
            isRecord(body) && isString(body.error) ? body.error : 'It could not be added.';
          reportFetchFailure(request.method, request.url, response.status, message);
          dispatch({ type: 'connectRefused', message });
          return;
        }
      } catch (error) {
        reportFetchFailure(request.method, request.url, 0, 'Could not reach the server', error);
        dispatch({ type: 'connectRefused', message: 'Could not reach the server.' });
        return;
      }
    }
    const next = afterConnect(target);
    if (next.kind === 'signIn') {
      // The button stays busy until the vendor's page takes over.
      window.location.assign(next.address);
      return;
    }
    added.current = next.row;
    dispatch({ type: 'connectDone' });
    // The row's props (ceilings, grant state) are the server's to derive.
    router.refresh();
  }

  if (items.length === 0) {
    // The page's tour starts here whatever is on offer, even nothing.
    return (
      <p
        {...offersAnchor}
        className="rounded-lg border border-dashed border-gray-300 p-8 text-center text-sm text-gray-600 dark:border-gray-700 dark:text-gray-400"
      >
        Nothing is available to connect yet. Your organization has not set anything up for you.
      </p>
    );
  }

  return (
    <>
      {starters.length > 0 && (
        <section {...offersAnchor} aria-labelledby="connect-starters">
          <h2 id="connect-starters" className="mb-3 text-base font-semibold">
            Most people here start with these
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {starters.map((starter) => (
              <li
                key={starter.id}
                id={`starter-${starter.id}`}
                className={`${cardClass('lg')} flex flex-col gap-3`}
              >
                <div className="flex items-center gap-3">
                  <ConnectorIcon
                    capabilityKey={starter.icon.capabilityKey}
                    label={starter.icon.label}
                    size={28}
                    maxWidth={40}
                  />
                  <h3 className="font-semibold">{starter.title}</h3>
                </div>
                <p className="flex-1 text-sm text-gray-700 dark:text-gray-300">{starter.benefit}</p>
                <Button
                  variant="primary"
                  size="lg"
                  disabled={state.busy !== null}
                  onClick={() => void connect(starter.id, starter.add, starter)}
                  aria-label={`Connect ${starter.title}`}
                >
                  {state.busy === starter.id ? 'Adding…' : 'Connect'}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section
        {...(starters.length === 0 ? offersAnchor : {})}
        aria-labelledby="connect-more"
        className={cardClass('lg')}
      >
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3">
          <h2 id="connect-more" className="text-base font-semibold">
            {starters.length > 0 ? 'More you can connect' : 'What you can connect'}
          </h2>
          {more.length > 0 && (
            <label className="relative block">
              <span className="pointer-events-none absolute top-1/2 left-2 -translate-y-1/2 text-gray-400">
                <Icon path={ICONS.search} />
              </span>
              <input
                {...searchAnchor}
                value={state.query}
                onChange={(event) => dispatch({ type: 'queryTyped', query: event.target.value })}
                placeholder="Search: try “email” or “tickets”"
                aria-label="Search connectors"
                className={`${fieldClass('md', true)} w-64 max-w-full pl-8`}
              />
            </label>
          )}
        </div>
        {state.error && (
          <p role="alert" className="pb-2 text-sm text-red-700 dark:text-red-400">
            {state.error} Nothing was added.
          </p>
        )}
        {note ? (
          <p className="border-t border-gray-200 pt-3 text-sm text-gray-500 dark:border-gray-800 dark:text-gray-400">
            {note}
          </p>
        ) : (
          <ul className="divide-y divide-gray-200 border-t border-gray-200 dark:divide-gray-800 dark:border-gray-800">
            {listed.map((item) => {
              const { entry } = item;
              return (
                <li
                  key={`${entry.configKey}:${entry.capabilityKey}`}
                  className="flex items-center gap-3 py-3"
                >
                  <span className="flex w-12 shrink-0 items-center justify-center">
                    <ConnectorIcon
                      capabilityKey={entry.capabilityKey}
                      label={entry.label}
                      size={24}
                      maxWidth={44}
                    />
                  </span>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold">{entry.label}</p>
                    <p className="text-sm text-gray-600 dark:text-gray-400">
                      {benefitOfItem(item)}
                    </p>
                  </div>
                  <Button
                    variant="secondary"
                    disabled={state.busy !== null}
                    onClick={() => void connect(entry.capabilityKey, [entry.capabilityKey], item)}
                    aria-label={`Connect ${entry.label}`}
                    className="shrink-0"
                  >
                    {state.busy === entry.capabilityKey ? 'Adding…' : 'Connect'}
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
