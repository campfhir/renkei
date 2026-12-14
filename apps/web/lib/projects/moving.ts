/**
 * A project's files on their way to SharePoint. When a project manager
 * chooses a SharePoint folder, the files the project already kept in
 * Renkei are copied there in the background, one transfer each
 * (lib/transfers), and each file's place on the project is then taken
 * by a pointer to it in SharePoint (the worker's
 * handlers/project-file-arrived.ts). This says what a file still in
 * Renkei shows meanwhile, and which files a start picks up
 * (file-moves.ts starts them).
 */

import type { ProjectRole } from './roles';
import { canSetFolder } from './sharepoint';

export type MoveState = 'waiting' | 'moving' | 'paused' | 'failed';

/** How a file still in Renkei stands, on a project that keeps its files in SharePoint. */
export interface FileMove {
  state: MoveState;
  /** Why it paused or did not move, in words for the person; null otherwise. */
  reason: string | null;
  /** How much of it SharePoint has, 0 to 100. */
  percent: number;
}

/** The transfer carrying a file, as much of it as a move reads. */
export interface MoveTransfer {
  status: string;
  reason: string | null;
  offsetBytes: number;
  sizeBytes: number;
}

const WAITING: FileMove = { state: 'waiting', reason: null, percent: 0 };

/** A file's move, from the transfer carrying it; null when none has been started. */
export function moveOf(transfer: MoveTransfer | null): FileMove {
  if (!transfer) return WAITING;
  const percent =
    transfer.sizeBytes > 0
      ? Math.min(100, Math.floor((transfer.offsetBytes / transfer.sizeBytes) * 100))
      : 0;
  switch (transfer.status) {
    case 'queued':
    case 'running':
      return { state: 'moving', reason: null, percent };
    case 'paused':
      return { state: 'paused', reason: transfer.reason, percent };
    case 'done':
      // A file whose copy arrived is no longer on the project as a
      // library file; one that still is was not whole in SharePoint.
      return { state: 'failed', reason: 'SharePoint did not keep the whole file.', percent: 0 };
    case 'cancelled':
      return { state: 'failed', reason: 'The move was cancelled.', percent: 0 };
    default:
      return { state: 'failed', reason: transfer.reason, percent: 0 };
  }
}

/** The project manager, who chose the folder, moves the files into it. */
export const canMoveFiles = (role: ProjectRole): boolean => canSetFolder(role);

/** A move nothing is carrying: one never started, or one that ended without arriving. */
export const startsAgain = (move: FileMove): boolean =>
  move.state === 'waiting' || move.state === 'failed';

/** What "Move them now" would pick up: every file not on its way. */
export const toStart = (moves: readonly (FileMove | null)[]): number =>
  moves.filter((move) => move !== null && move.state !== 'moving').length;

/** The words beside a file still in Renkei. */
export function moveLabel(move: FileMove): string {
  switch (move.state) {
    case 'waiting':
      return 'Waiting to move to SharePoint';
    case 'moving':
      return `Moving to SharePoint · ${move.percent}%`;
    case 'paused':
      return `Move paused${move.reason ? `: ${move.reason}` : ''}`;
    case 'failed':
      return `Not moved${move.reason ? `: ${move.reason}` : ''}`;
  }
}
