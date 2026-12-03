'use client';

/**
 * The transfers list on the Artifacts page: the person's stored files on
 * their way into a workspace in the background, with how far each has
 * got and pause, resume and cancel. What it shows and what a press does
 * is transfers-panel.model.ts; this holds the reducer, asks the server
 * again while anything is moving, and draws. It draws nothing when the
 * person has no transfer to show.
 */

import { useEffect, useReducer, useState } from 'react';
import { Badge, Button, Notice } from '@renkei/ui';
import { getJson, sendJsonFull } from '@/lib/fetch-json';
import { readableByteSize } from '@/lib/byte-size';
import type { TransferAction, TransferView } from '@/lib/transfers/transfers.model';
import {
  actionLabel,
  barPercent,
  init,
  keepsAsking,
  reducer,
  rowActions,
  shownRows,
  statusBadge,
} from './transfers-panel.model';

/** How often the list is read again while something is moving. */
const POLL_MS = 3_000;

export default function TransfersPanel({
  transfers,
  now,
}: {
  transfers: TransferView[];
  /** The server's clock when the page was made: what "the last day" is counted from at first. */
  now: number;
}) {
  const [state, dispatch] = useReducer(reducer, transfers, init);
  const [clock, setClock] = useState(now);
  const asking = keepsAsking(state);

  useEffect(() => {
    if (!asking) return;
    let live = true;
    const timer = setInterval(async () => {
      const answer = await getJson<{ transfers: TransferView[] }>('/api/transfers');
      if (!live || !answer.data) return;
      setClock(Date.now());
      dispatch({ type: 'loaded', rows: answer.data.transfers });
    }, POLL_MS);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [asking]);

  const press = async (id: string, action: TransferAction) => {
    dispatch({ type: 'pressed', id, action });
    const answer = await sendJsonFull<{ transfer: TransferView }>(`/api/transfers/${id}`, 'POST', {
      action,
    });
    if (answer.error || !answer.data) {
      dispatch({ type: 'refused', id, message: answer.error ?? 'The server did not answer.' });
      return;
    }
    dispatch({ type: 'answered', row: answer.data.transfer });
  };

  const rows = shownRows(state, clock);
  if (rows.length === 0) return null;

  return (
    <section aria-label="Transfers" className="flex shrink-0 flex-col gap-2">
      <h2 className="text-xs font-medium tracking-wide text-gray-500 uppercase">Transfers</h2>
      <ul className="flex flex-col gap-2">
        {rows.map((row) => {
          const badge = statusBadge(row.status);
          const percent = barPercent(row);
          const actions = rowActions(state, row);
          return (
            <li
              key={row.id}
              className="rounded-lg border border-gray-200 px-3 py-2 text-sm dark:border-gray-800"
            >
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="min-w-0 truncate font-medium">{row.filename}</span>
                <Badge tone={badge.tone}>{badge.label}</Badge>
                <span className="min-w-0 truncate text-xs text-gray-500">to {row.destination}</span>
                <span className="ml-auto flex shrink-0 items-center gap-2">
                  <span className="text-xs text-gray-500">
                    {row.status === 'done'
                      ? readableByteSize(row.sizeBytes)
                      : `${readableByteSize(row.offsetBytes)} of ${readableByteSize(row.sizeBytes)}`}
                  </span>
                  {actions.map((action) => (
                    <Button
                      key={action}
                      size="sm"
                      variant={action === 'cancel' ? 'quiet' : 'secondary'}
                      aria-label={`${actionLabel(action, row.status)} the transfer of ${row.filename}`}
                      onClick={() => void press(row.id, action)}
                    >
                      {actionLabel(action, row.status)}
                    </Button>
                  ))}
                </span>
              </div>
              {percent !== null ? (
                <div
                  role="progressbar"
                  aria-label={`${row.filename}, ${badge.label.toLowerCase()}`}
                  aria-valuemin={0}
                  aria-valuemax={100}
                  aria-valuenow={percent}
                  className="mt-1.5 h-1 overflow-hidden rounded-full bg-gray-100 dark:bg-gray-800"
                >
                  <div
                    className={`h-full ${row.status === 'paused' ? 'bg-amber-500' : 'bg-blue-600'}`}
                    style={{ width: `${percent}%` }}
                  />
                </div>
              ) : null}
              {row.reason ? (
                <p className="mt-1 text-xs text-gray-600 dark:text-gray-400">{row.reason}</p>
              ) : null}
              {state.refused?.id === row.id ? (
                <Notice tone="error" className="mt-1.5">
                  <span className="flex items-center gap-2">
                    <span>{state.refused.message}</span>
                    <button
                      type="button"
                      className="ml-auto text-xs hover:underline"
                      onClick={() => dispatch({ type: 'refusalDismissed' })}
                    >
                      Dismiss
                    </button>
                  </span>
                </Notice>
              ) : null}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
