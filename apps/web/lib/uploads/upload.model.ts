/**
 * invariant: the sender (send-upload.ts) makes the requests and dispatches
 * what it sent and what the server answered; which part goes next, when the
 * upload may complete, how many bytes count as sent and when a failure ends
 * it are decided here.
 */

import { missingParts, partLength, type PartPlan } from './plan';

export const PART_ATTEMPTS = 4;

/** invariant: how many parts are on their way at once. */
export const PART_LANES = 3;

export interface UploadState {
  /**
   * invariant: `sending` while parts go up, `completing` once the last is in
   * and the server is asked to put the file together, then `done` or
   * `failed`.
   */
  phase: 'sending' | 'completing' | 'done' | 'failed';
  plan: PartPlan;
  /** invariant: the parts the server holds, in the order they were confirmed. */
  stored: readonly number[];
  /** invariant: the parts on their way, each with how many of its bytes have left. */
  sending: Readonly<Record<number, number>>;
  /** invariant: how many times each part has failed so far. */
  failures: Readonly<Record<number, number>>;
  /** invariant: why it failed, in words for the person; null otherwise. */
  error: string | null;
}

export type UploadAction =
  /** invariant: a part's request left. */
  | { type: 'partSent'; index: number }
  /** invariant: `loaded` of the part's bytes have left the browser. */
  | { type: 'partProgress'; index: number; loaded: number }
  | { type: 'partStored'; index: number }
  /**
   * invariant: `retryable` is whether sending the part again can help (the
   * connection dropped, the server stumbled) or cannot (the upload is gone,
   * the key is not there).
   */
  | { type: 'partFailed'; index: number; error: string; retryable: boolean }
  | { type: 'completeSent' }
  | { type: 'completed' }
  /** invariant: completing was refused, or the person cancelled. */
  | { type: 'failed'; error: string };

/** invariant: `stored` is given when an upload is resumed with parts already in. */
export function init(start: { plan: PartPlan; stored?: readonly number[] }): UploadState {
  return {
    phase: 'sending',
    plan: start.plan,
    stored: start.stored ?? [],
    sending: {},
    failures: {},
    error: null,
  };
}

function without(record: Readonly<Record<number, number>>, index: number): Record<number, number> {
  const rest: Record<number, number> = {};
  for (const [key, value] of Object.entries(record)) {
    if (Number(key) !== index) rest[Number(key)] = value;
  }
  return rest;
}

export function reducer(state: UploadState, action: UploadAction): UploadState {
  switch (action.type) {
    case 'partSent':
      if (state.phase !== 'sending' || state.stored.includes(action.index)) return state;
      return { ...state, sending: { ...state.sending, [action.index]: 0 } };
    case 'partProgress': {
      if (!(action.index in state.sending)) return state;
      const length = partLength(state.plan, action.index) ?? 0;
      // invariant: progress only moves forward, and never past the part's own
      // length.
      //
      // vendor: the browser counts the request's framing too.
      const loaded = Math.max(state.sending[action.index], Math.min(action.loaded, length));
      return { ...state, sending: { ...state.sending, [action.index]: loaded } };
    }
    case 'partStored':
      return {
        ...state,
        sending: without(state.sending, action.index),
        stored: state.stored.includes(action.index)
          ? state.stored
          : [...state.stored, action.index],
      };
    case 'partFailed': {
      const failures = {
        ...state.failures,
        [action.index]: (state.failures[action.index] ?? 0) + 1,
      };
      const sending = without(state.sending, action.index);
      // invariant: one failure that cannot be retried, or a part out of
      // attempts, ends the upload; the first reason given is the one shown.
      const over = !action.retryable || failures[action.index] >= PART_ATTEMPTS;
      if (!over || state.phase === 'failed') return { ...state, sending, failures };
      return { ...state, phase: 'failed', sending, failures, error: action.error };
    }
    case 'completeSent':
      return readyToComplete(state) ? { ...state, phase: 'completing' } : state;
    case 'completed':
      return state.phase === 'completing' ? { ...state, phase: 'done' } : state;
    case 'failed':
      if (state.phase === 'done' || state.phase === 'failed') return state;
      return { ...state, phase: 'failed', sending: {}, error: action.error };
  }
}

/**
 * invariant: lowest first, as many as there are free lanes; none once the
 * upload has failed.
 */
export function partsToSend(state: UploadState, lanes: number = PART_LANES): number[] {
  if (state.phase !== 'sending') return [];
  const free = lanes - Object.keys(state.sending).length;
  if (free <= 0) return [];
  return missingParts(state.plan, state.stored)
    .filter((index) => !(index in state.sending))
    .slice(0, free);
}

export function readyToComplete(state: UploadState): boolean {
  return (
    state.phase === 'sending' &&
    Object.keys(state.sending).length === 0 &&
    missingParts(state.plan, state.stored).length === 0
  );
}

export function retryDelayMs(state: UploadState, index: number): number {
  return Math.min(8000, 500 * 2 ** Math.max(0, (state.failures[index] ?? 1) - 1));
}

/**
 * invariant: the bytes that count as sent are the parts that are in, and what
 * has left of those on their way.
 */
export function bytesSent(state: UploadState): number {
  if (state.phase === 'done') return state.plan.sizeBytes;
  let sent = 0;
  for (const index of state.stored) sent += partLength(state.plan, index) ?? 0;
  for (const loaded of Object.values(state.sending)) sent += loaded;
  return Math.min(sent, state.plan.sizeBytes);
}
