/** One file going up in parts: what goes next, what counts as sent, and how it ends. */

import {
  bytesSent,
  init,
  PART_ATTEMPTS,
  partsToSend,
  readyToComplete,
  reducer,
  retryDelayMs,
  type UploadAction,
  type UploadState,
} from './upload.model';

const MIB = 1_048_576;
/** Five parts: four of a mebibyte and a last one of 100 bytes. */
const plan = { sizeBytes: 4 * MIB + 100, partBytes: MIB, partCount: 5 };

const after = (actions: UploadAction[], from: UploadState = init({ plan })): UploadState =>
  actions.reduce(reducer, from);

const stored = (...indexes: number[]): UploadAction[] =>
  indexes.flatMap((index): UploadAction[] => [
    { type: 'partSent', index },
    { type: 'partStored', index },
  ]);

describe('which parts go next', () => {
  it('starts with the first three, lowest first', () => {
    expect(partsToSend(init({ plan }))).toEqual([0, 1, 2]);
  });

  it('gives a free lane the next part that is neither in nor on its way', () => {
    const state = after([
      { type: 'partSent', index: 0 },
      { type: 'partSent', index: 1 },
      { type: 'partSent', index: 2 },
    ]);
    expect(partsToSend(state)).toEqual([]);
    expect(partsToSend(reducer(state, { type: 'partStored', index: 1 }))).toEqual([3]);
  });

  it('skips the parts a resumed upload already has', () => {
    expect(partsToSend(init({ plan, stored: [0, 2, 3] }))).toEqual([1, 4]);
  });

  it('offers a part that failed again, and waits longer each time before it goes', () => {
    const once = after([
      { type: 'partSent', index: 0 },
      { type: 'partFailed', index: 0, error: 'The part was cut short.', retryable: true },
    ]);
    expect(once.phase).toBe('sending');
    expect(partsToSend(once)).toEqual([0, 1, 2]);
    expect(retryDelayMs(once, 0)).toBe(500);
    const twice = after(
      [
        { type: 'partSent', index: 0 },
        { type: 'partFailed', index: 0, error: 'The part was cut short.', retryable: true },
      ],
      once
    );
    expect(retryDelayMs(twice, 0)).toBe(1000);
  });
});

describe('what counts as sent', () => {
  it('is the parts that are in plus what has left of those on their way', () => {
    const state = after([
      ...stored(0, 4),
      { type: 'partSent', index: 1 },
      { type: 'partProgress', index: 1, loaded: 4000 },
    ]);
    expect(bytesSent(state)).toBe(MIB + 100 + 4000);
  });

  it('never runs backwards or past a part’s own length', () => {
    const state = after([
      { type: 'partSent', index: 4 },
      { type: 'partProgress', index: 4, loaded: 90 },
      { type: 'partProgress', index: 4, loaded: 40 },
    ]);
    expect(bytesSent(state)).toBe(90);
    expect(bytesSent(reducer(state, { type: 'partProgress', index: 4, loaded: 5000 }))).toBe(100);
  });

  it('gives back what a failed part had sent, and is the whole file once done', () => {
    const failed = after([
      { type: 'partSent', index: 0 },
      { type: 'partProgress', index: 0, loaded: 9000 },
      { type: 'partFailed', index: 0, error: 'network', retryable: true },
    ]);
    expect(bytesSent(failed)).toBe(0);
    const done = after([...stored(0, 1, 2, 3, 4), { type: 'completeSent' }, { type: 'completed' }]);
    expect(done.phase).toBe('done');
    expect(bytesSent(done)).toBe(plan.sizeBytes);
  });

  it('ignores progress for a part that is not on its way', () => {
    const state = after([...stored(0), { type: 'partProgress', index: 0, loaded: 5 }]);
    expect(bytesSent(state)).toBe(MIB);
  });
});

describe('completing', () => {
  it('waits until every part is in and none is on its way', () => {
    const four = after(stored(0, 1, 2, 3));
    expect(readyToComplete(four)).toBe(false);
    expect(reducer(four, { type: 'completeSent' }).phase).toBe('sending');
    const sendingLast = reducer(four, { type: 'partSent', index: 4 });
    expect(readyToComplete(sendingLast)).toBe(false);
    const all = reducer(sendingLast, { type: 'partStored', index: 4 });
    expect(readyToComplete(all)).toBe(true);
    expect(reducer(all, { type: 'completeSent' }).phase).toBe('completing');
  });

  it('counts a part confirmed twice once', () => {
    const state = after([...stored(0), ...stored(0)]);
    expect(state.stored).toEqual([0]);
  });

  it('that is refused fails the upload with the server’s reason', () => {
    const state = after([
      ...stored(0, 1, 2, 3, 4),
      { type: 'completeSent' },
      { type: 'failed', error: 'The file could not be saved.' },
    ]);
    expect(state).toMatchObject({ phase: 'failed', error: 'The file could not be saved.' });
  });
});

describe('a failure', () => {
  const failing: UploadAction[] = [
    { type: 'partSent', index: 2 },
    { type: 'partFailed', index: 2, error: 'Could not reach the server', retryable: true },
  ];

  it(`ends the upload when one part has failed ${PART_ATTEMPTS} times, saying why`, () => {
    let state = init({ plan });
    for (let attempt = 1; attempt < PART_ATTEMPTS; attempt += 1) {
      state = after(failing, state);
      expect(state.phase).toBe('sending');
    }
    state = after(failing, state);
    expect(state).toMatchObject({ phase: 'failed', error: 'Could not reach the server' });
    expect(partsToSend(state)).toEqual([]);
  });

  it('that sending again cannot help ends the upload at once', () => {
    const state = after([
      { type: 'partSent', index: 0 },
      { type: 'partSent', index: 1 },
      { type: 'partFailed', index: 0, error: 'This upload was given up.', retryable: false },
    ]);
    expect(state).toMatchObject({ phase: 'failed', error: 'This upload was given up.' });
    // The part still on its way lands or fails without changing the reason shown.
    const later = reducer(state, {
      type: 'partFailed',
      index: 1,
      error: 'Could not reach the server',
      retryable: false,
    });
    expect(later.error).toBe('This upload was given up.');
    expect(later.sending).toEqual({});
  });

  it('does not start a part once the upload has failed, or undo an upload that is done', () => {
    const failed = after([{ type: 'failed', error: 'Cancelled.' }]);
    expect(reducer(failed, { type: 'partSent', index: 0 }).sending).toEqual({});
    const done = after([...stored(0, 1, 2, 3, 4), { type: 'completeSent' }, { type: 'completed' }]);
    expect(reducer(done, { type: 'failed', error: 'late' }).phase).toBe('done');
  });
});
