/**
 * invariant: what a press may do in a state is
 * lib/transfers/transfers.model.ts's; this is only the list around it
 * (docs/streaming-uploads-design.md, "Transfers").
 */

import {
  actionsFor,
  fractionMoved,
  inFlight,
  type TransferAction,
  type TransferStatus,
  type TransferView,
} from '@/lib/transfers/transfers.model';
import type { BadgeTone } from '@renkei/ui';

export const ENDED_SHOWN_MS = 24 * 60 * 60 * 1000;

export interface TransfersState {
  rows: TransferView[];
  /** invariant: the press each row is waiting on the server for. */
  pending: Record<string, TransferAction>;

  refused: { id: string; message: string } | null;
}

export type TransfersAction =
  | { type: 'loaded'; rows: TransferView[] }
  | { type: 'pressed'; id: string; action: TransferAction }
  | { type: 'answered'; row: TransferView }
  | { type: 'refused'; id: string; message: string }
  | { type: 'refusalDismissed' };

export function init(rows: TransferView[]): TransfersState {
  return { rows, pending: {}, refused: null };
}

const without = (pending: Record<string, TransferAction>, id: string) =>
  Object.fromEntries(Object.entries(pending).filter(([key]) => key !== id));

export function reducer(state: TransfersState, action: TransfersAction): TransfersState {
  switch (action.type) {
    case 'loaded':
      return { ...state, rows: action.rows };
    case 'pressed':
      // invariant: one press at a time per row; a new press clears the last refusal.
      if (state.pending[action.id]) return state;
      return {
        ...state,
        pending: { ...state.pending, [action.id]: action.action },
        refused: null,
      };
    case 'answered':
      return {
        ...state,
        rows: state.rows.map((row) => (row.id === action.row.id ? action.row : row)),
        pending: without(state.pending, action.row.id),
      };
    case 'refused':
      return {
        ...state,
        pending: without(state.pending, action.id),
        refused: { id: action.id, message: action.message },
      };
    case 'refusalDismissed':
      return { ...state, refused: null };
  }
}

/** invariant: the rows keep the server's order. */
export function shownRows(state: TransfersState, now: number): TransferView[] {
  return state.rows.filter((row) => {
    if (row.status !== 'done' && row.status !== 'cancelled') return true;
    const ended = row.finishedAt ? Date.parse(row.finishedAt) : NaN;
    return Number.isFinite(ended) && now - ended < ENDED_SHOWN_MS;
  });
}

export function keepsAsking(state: TransfersState): boolean {
  return state.rows.some((row) => inFlight(row.status)) || Object.keys(state.pending).length > 0;
}

export function rowActions(state: TransfersState, row: TransferView): TransferAction[] {
  return state.pending[row.id] ? [] : actionsFor(row.status);
}

const WORDS: Record<TransferStatus, { label: string; tone: BadgeTone }> = {
  queued: { label: 'Waiting', tone: 'neutral' },
  running: { label: 'Moving', tone: 'blue' },
  paused: { label: 'Paused', tone: 'amber' },
  done: { label: 'Done', tone: 'green' },
  failed: { label: 'Failed', tone: 'red' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

export function statusBadge(status: TransferStatus): { label: string; tone: BadgeTone } {
  return WORDS[status];
}

const BUTTON_WORDS: Record<TransferAction, string> = {
  pause: 'Pause',
  resume: 'Resume',
  cancel: 'Cancel',
};

/** why: a failed transfer's resume reads as trying again. */
export function actionLabel(action: TransferAction, status: TransferStatus): string {
  return action === 'resume' && status === 'failed' ? 'Try again' : BUTTON_WORDS[action];
}

/** invariant: 0 to 100; null for a row that draws none (ended any way but done). */
export function barPercent(row: TransferView): number | null {
  if (row.status === 'failed' || row.status === 'cancelled') return null;
  return Math.round(fractionMoved(row) * 100);
}
