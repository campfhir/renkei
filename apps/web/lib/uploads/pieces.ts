/**
 * A file sent to a destination that takes it at offsets (a checkout, via
 * the sandbox worker's partial file): one piece after another, each
 * naming where it starts. The destination's own count of what has
 * arrived is the truth; when a piece is answered with a different
 * offset, the sender carries on from there. Pure, tested in
 * pieces.test.ts; the requests are the caller's.
 */

/** A piece is this many bytes: small enough for any reverse proxy, and to send again cheaply. */
export const PIECE_BYTES = 8 * 1_048_576;

/** A piece is tried this many times in a row before the send is given up. */
export const PIECE_ATTEMPTS = 4;

export interface PieceState {
  sizeBytes: number;
  /** Where the next piece starts: what the destination has. */
  offset: number;
  /** Failures in a row; any piece that lands clears it. */
  failures: number;
  done: boolean;
  error: string | null;
}

export type PieceAnswer =
  /** The piece landed; the destination now has `offset` bytes, or the whole file. */
  | { type: 'stored'; offset: number; done: boolean }
  /** The piece did not start where the destination is; it is at `offset`. */
  | { type: 'moved'; offset: number }
  /** The piece did not arrive. `retryable` is whether sending it again can help. */
  | { type: 'failed'; error: string; retryable: boolean };

export function startPieces(sizeBytes: number): PieceState {
  return { sizeBytes, offset: 0, failures: 0, done: false, error: null };
}

/** The bytes the next piece carries, or null when there is nothing left to send. */
export function nextPiece(state: PieceState): { start: number; end: number } | null {
  if (state.done || state.error !== null || state.offset >= state.sizeBytes) return null;
  return { start: state.offset, end: Math.min(state.sizeBytes, state.offset + PIECE_BYTES) };
}

export function afterPiece(state: PieceState, answer: PieceAnswer): PieceState {
  switch (answer.type) {
    case 'stored':
      return { ...state, offset: answer.offset, failures: 0, done: answer.done };
    case 'moved': {
      // Told where it is, twice over without getting anywhere: not a
      // place to carry on from but a destination that will not take it.
      const failures = state.failures + 1;
      return failures >= PIECE_ATTEMPTS
        ? { ...state, failures, error: 'The upload lost its place and could not find it again.' }
        : { ...state, offset: Math.min(Math.max(0, answer.offset), state.sizeBytes), failures };
    }
    case 'failed': {
      const failures = state.failures + 1;
      return !answer.retryable || failures >= PIECE_ATTEMPTS
        ? { ...state, failures, error: answer.error }
        : { ...state, failures };
    }
  }
}

/** How long to wait before the next try after a failure: longer each time. */
export function pieceRetryDelayMs(state: PieceState): number {
  return state.failures === 0 ? 0 : Math.min(8000, 500 * 2 ** (state.failures - 1));
}
