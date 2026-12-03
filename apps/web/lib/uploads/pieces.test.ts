/** A file sent at offsets: what goes next, where to carry on, and when to give up. */

import {
  afterPiece,
  nextPiece,
  PIECE_ATTEMPTS,
  PIECE_BYTES,
  pieceRetryDelayMs,
  startPieces,
  type PieceAnswer,
  type PieceState,
} from './pieces';

const size = 2 * PIECE_BYTES + 100;
const after = (answers: PieceAnswer[], from: PieceState = startPieces(size)): PieceState =>
  answers.reduce(afterPiece, from);
const failed: PieceAnswer = {
  type: 'failed',
  error: 'Could not reach the server.',
  retryable: true,
};

it('sends the file a piece at a time from the start, the last piece what is left', () => {
  let state = startPieces(size);
  expect(nextPiece(state)).toEqual({ start: 0, end: PIECE_BYTES });
  state = afterPiece(state, { type: 'stored', offset: PIECE_BYTES, done: false });
  expect(nextPiece(state)).toEqual({ start: PIECE_BYTES, end: 2 * PIECE_BYTES });
  state = afterPiece(state, { type: 'stored', offset: 2 * PIECE_BYTES, done: false });
  expect(nextPiece(state)).toEqual({ start: 2 * PIECE_BYTES, end: size });
  state = afterPiece(state, { type: 'stored', offset: size, done: true });
  expect(state.done).toBe(true);
  expect(nextPiece(state)).toBeNull();
});

it('carries on from where the destination says it is, forwards or back', () => {
  const ahead = after([{ type: 'moved', offset: PIECE_BYTES + 5 }]);
  expect(nextPiece(ahead)).toEqual({ start: PIECE_BYTES + 5, end: 2 * PIECE_BYTES + 5 });
  const back = after([
    { type: 'stored', offset: PIECE_BYTES, done: false },
    { type: 'moved', offset: 0 },
  ]);
  expect(nextPiece(back)).toEqual({ start: 0, end: PIECE_BYTES });
});

it('sends a piece that failed again, waiting longer each time', () => {
  const once = after([failed]);
  expect(nextPiece(once)).toEqual({ start: 0, end: PIECE_BYTES });
  expect(pieceRetryDelayMs(once)).toBe(500);
  expect(pieceRetryDelayMs(after([failed], once))).toBe(1000);
  expect(pieceRetryDelayMs(startPieces(size))).toBe(0);
});

it(`gives up after ${PIECE_ATTEMPTS} failures in a row, and a piece that lands clears the count`, () => {
  const almost = after(Array.from({ length: PIECE_ATTEMPTS - 1 }, () => failed));
  expect(almost.error).toBeNull();
  const landed = afterPiece(almost, { type: 'stored', offset: PIECE_BYTES, done: false });
  expect(landed.failures).toBe(0);
  const over = afterPiece(almost, failed);
  expect(over.error).toBe('Could not reach the server.');
  expect(nextPiece(over)).toBeNull();
});

it('gives up at once on a failure sending again cannot help, and when it keeps losing its place', () => {
  const refused = after([{ type: 'failed', error: 'The workspace is full.', retryable: false }]);
  expect(refused.error).toBe('The workspace is full.');
  const lost = after(
    Array.from({ length: PIECE_ATTEMPTS }, (): PieceAnswer => ({ type: 'moved', offset: 3 }))
  );
  expect(lost.error).toMatch(/lost its place/);
});
