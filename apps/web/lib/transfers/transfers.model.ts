/**
 * why: one place says what a press does to a transfer in a given state: the
 * routes ask it and the list draws from the same answers
 * (docs/streaming-uploads-design.md, "Transfers").
 */

export type TransferStatus = 'queued' | 'running' | 'paused' | 'done' | 'failed' | 'cancelled';

export type TransferAction = 'pause' | 'resume' | 'cancel';

export interface TransferView {
  id: string;
  filename: string;
  sizeBytes: number;
  /** invariant: as of the worker's last report, not live. */
  offsetBytes: number;
  status: TransferStatus;
  /** invariant: why it paused or failed, in words for the person. */
  reason: string | null;
  /** example: "data/scan.tiff in Billing API". */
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

/** invariant: a stored status that is none of the six reads as failed. */
export function transferStatus(stored: string): TransferStatus {
  return STATUSES.find((status) => status === stored) ?? 'failed';
}

export function isTransferAction(value: unknown): value is TransferAction {
  return value === 'pause' || value === 'resume' || value === 'cancel';
}

export interface TransferMove {
  from: readonly TransferStatus[];
  to: TransferStatus;
  /**
   * invariant: true when the worker has to be told: to pick it up again, or
   * to clear away what a cancelled one left.
   */
  requeue: boolean;
}

const MOVES: Record<TransferAction, TransferMove> = {
  pause: { from: ['queued', 'running'], to: 'paused', requeue: false },
  // why: a failed one may be tried again: the workspace keeps what arrived.
  resume: { from: ['paused', 'failed'], to: 'queued', requeue: true },
  cancel: { from: ['queued', 'running', 'paused'], to: 'cancelled', requeue: true },
};

export function moveFor(action: TransferAction): TransferMove {
  return MOVES[action];
}

/** invariant: in the order they are drawn. */
export function actionsFor(status: TransferStatus): TransferAction[] {
  const order: TransferAction[] = ['pause', 'resume', 'cancel'];
  return order.filter((action) => MOVES[action].from.includes(status));
}

export function refusalFor(action: TransferAction, status: TransferStatus): string {
  if (status === 'done') return 'It has already finished.';
  if (status === 'cancelled') return 'It was cancelled.';
  if (action === 'pause') return 'It is not running.';
  if (action === 'resume') return 'It is already on its way.';
  return 'It has already ended.';
}

/** invariant: 0 to 1; an empty file is whole once done. */
export function fractionMoved(view: Pick<TransferView, 'sizeBytes' | 'offsetBytes' | 'status'>) {
  if (view.status === 'done') return 1;
  if (view.sizeBytes <= 0) return 0;
  return Math.min(1, Math.max(0, view.offsetBytes / view.sizeBytes));
}

/** why: the list keeps asking while any row is still moving or waiting to. */
export function inFlight(status: TransferStatus): boolean {
  return status === 'queued' || status === 'running';
}
