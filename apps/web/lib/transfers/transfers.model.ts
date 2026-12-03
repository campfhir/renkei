/**
 * A transfer as a person sees it and what they may do with it: a stored
 * file on its way into a workspace in the background
 * (docs/streaming-uploads-design.md, "Transfers"). The routes ask this
 * what a press does to a transfer in a given state; the list draws from
 * the same answers.
 */

export type TransferStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled';

export type TransferAction = 'pause' | 'resume' | 'cancel';

/** What a list row shows. */
export interface TransferView {
  id: string;
  filename: string;
  sizeBytes: number;
  /** How far it had got when the worker last said. */
  offsetBytes: number;
  status: TransferStatus;
  /** Why it paused or failed, in words for the person. */
  reason: string | null;
  /** Where it is going, in words: "data/scan.tiff in Billing API". */
  destination: string;
  createdAt: string;
  finishedAt: string | null;
}

const STATUSES: readonly TransferStatus[] = [
  'queued',
  'running',
  'paused',
  'done',
  'failed',
  'cancelled',
];

/** A stored status as one of the six; anything else reads as failed. */
export function transferStatus(stored: string): TransferStatus {
  return STATUSES.find((status) => status === stored) ?? 'failed';
}

export function isTransferAction(value: unknown): value is TransferAction {
  return value === 'pause' || value === 'resume' || value === 'cancel';
}

/** What a press makes of a transfer: the states it applies to and the one it leaves. */
export interface TransferMove {
  from: readonly TransferStatus[];
  to: TransferStatus;
  /** The worker has to be told: to pick it up again, or to clear away what a cancelled one left. */
  requeue: boolean;
}

const MOVES: Record<TransferAction, TransferMove> = {
  pause: { from: ['queued', 'running'], to: 'paused', requeue: false },
  // A failed one may be tried again: the workspace keeps what arrived.
  resume: { from: ['paused', 'failed'], to: 'queued', requeue: true },
  cancel: { from: ['queued', 'running', 'paused'], to: 'cancelled', requeue: true },
};

export function moveFor(action: TransferAction): TransferMove {
  return MOVES[action];
}

/** The presses a transfer in this state offers, in the order they are drawn. */
export function actionsFor(status: TransferStatus): TransferAction[] {
  const order: TransferAction[] = ['pause', 'resume', 'cancel'];
  return order.filter((action) => MOVES[action].from.includes(status));
}

/** Why a press did nothing, for a transfer found in a state it does not apply to. */
export function refusalFor(action: TransferAction, status: TransferStatus): string {
  if (status === 'done') return 'It has already finished.';
  if (status === 'cancelled') return 'It was cancelled.';
  if (action === 'pause') return 'It is not running.';
  if (action === 'resume') return 'It is already on its way.';
  return 'It has already ended.';
}

/** How much of it has moved, 0 to 1; an empty file is whole once done. */
export function fractionMoved(view: Pick<TransferView, 'sizeBytes' | 'offsetBytes' | 'status'>) {
  if (view.status === 'done') return 1;
  if (view.sizeBytes <= 0) return 0;
  return Math.min(1, Math.max(0, view.offsetBytes / view.sizeBytes));
}

/** Still moving or waiting to: the list keeps asking while any row is. */
export function inFlight(status: TransferStatus): boolean {
  return status === 'queued' || status === 'running';
}
