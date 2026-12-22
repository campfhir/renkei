/**
 * The code pane following its checkout (checkout-watch.model.ts), as
 * someone watching the tree while a chat works would describe it.
 */

import {
  FLASH_MS,
  OWN_SAVE_MS,
  REST_MS,
  checkoutEvent,
  flashReducer,
  flashesOf,
  foldersToRead,
  isOwnSave,
  nextTick,
  noFlashes,
  openFilesToRead,
  type CheckoutChanges,
  type FlashAction,
} from './checkout-watch.model';

const T0 = 1_000_000;

const changes = (some: Partial<CheckoutChanges>): CheckoutChanges => ({
  added: [],
  changed: [],
  deleted: [],
  folders: [],
  head: false,
  more: false,
  ...some,
});

const heard = (some: Partial<CheckoutChanges>, at = T0): FlashAction => ({
  type: 'changed',
  changes: changes(some),
  at,
});

const after = (...actions: FlashAction[]) => actions.reduce(flashReducer, noFlashes);
const shown = (...actions: FlashAction[]) => Object.fromEntries(flashesOf(after(...actions)));

describe('what a file flashes for', () => {
  it('added, changed and deleted each have their own', () => {
    expect(shown(heard({ added: ['a'], changed: ['b'], deleted: ['c'] }))).toEqual({
      a: 'added',
      b: 'changed',
      c: 'deleted',
    });
  });

  it('a folder flashes for what is in it, and as changed when that is a mixture', () => {
    expect(shown(heard({ added: ['src/new/x', 'src/new/y'], deleted: ['src/old'] }))).toEqual({
      'src/new/x': 'added',
      'src/new/y': 'added',
      'src/new': 'added',
      'src/old': 'deleted',
      src: 'changed',
    });
  });

  it('a new file written to again is still a new file; one then deleted is deleted', () => {
    const added = heard({ added: ['a'] });
    expect(shown(added, heard({ changed: ['a'] }, T0 + 500))).toEqual({ a: 'added' });
    expect(shown(added, heard({ deleted: ['a'] }, T0 + 500))).toEqual({ a: 'deleted' });
  });

  it('a file deleted and put back has changed', () => {
    expect(shown(heard({ deleted: ['a'] }), heard({ added: ['a'] }, T0 + 500))).toEqual({
      a: 'changed',
    });
  });
});

describe('how long it flashes', () => {
  it('ends after its time, however often the file changes meanwhile', () => {
    const state = after(heard({ changed: ['a'] }), heard({ changed: ['a'] }, T0 + 2_000));
    expect(nextTick(state)).toBe(T0 + FLASH_MS);
    const ended = flashReducer(state, { type: 'ticked', at: T0 + FLASH_MS });
    expect(flashesOf(ended).size).toBe(0);
  });

  it('a file that goes on changing rests before it flashes again', () => {
    const ended: FlashAction = { type: 'ticked', at: T0 + FLASH_MS };
    const soon = heard({ changed: ['a'] }, T0 + FLASH_MS + 100);
    const later = heard({ changed: ['a'] }, T0 + FLASH_MS + REST_MS);
    expect(shown(heard({ changed: ['a'] }), ended, soon)).toEqual({});
    expect(shown(heard({ changed: ['a'] }), ended, soon, later)).toEqual({ a: 'changed' });
  });

  it('a new file edited once its flash is over flashes as changed, without a rest', () => {
    const ended: FlashAction = { type: 'ticked', at: T0 + FLASH_MS };
    expect(
      shown(heard({ added: ['a'] }), ended, heard({ changed: ['a'] }, T0 + FLASH_MS + 100))
    ).toEqual({ a: 'changed' });
  });

  it('a delete does not wait for the rest', () => {
    const ended: FlashAction = { type: 'ticked', at: T0 + FLASH_MS };
    expect(
      shown(heard({ added: ['a'] }), ended, heard({ deleted: ['a'] }, T0 + FLASH_MS + 100))
    ).toEqual({ a: 'deleted' });
  });

  it('once all have rested there is no clock left to watch', () => {
    const state = after(
      heard({ changed: ['a'] }),
      { type: 'ticked', at: T0 + FLASH_MS },
      { type: 'ticked', at: T0 + FLASH_MS + REST_MS }
    );
    expect(state.files).toEqual({});
    expect(nextTick(state)).toBeNull();
  });

  it('turning flashing off stops what is flashing', () => {
    expect(shown(heard({ added: ['a'] }), { type: 'cleared' })).toEqual({});
  });
});

describe('a save made in the pane', () => {
  const sent: FlashAction = { type: 'saveSent', path: 'a' };
  const landed: FlashAction = { type: 'saveEnded', path: 'a', ok: true, at: T0 };

  it('does not flash, whether the watch says so before or after it has landed', () => {
    expect(shown(sent, heard({ changed: ['a', 'b'] }))).toEqual({ b: 'changed' });
    expect(shown(sent, landed, heard({ changed: ['a'] }, T0 + 1_000))).toEqual({});
  });

  it('someone else’s change a while later does', () => {
    const at = T0 + OWN_SAVE_MS;
    expect(shown(sent, landed, heard({ changed: ['a'] }, at))).toEqual({ a: 'changed' });
  });

  it('a save that failed claims nothing', () => {
    const failed = after(sent, { type: 'saveEnded', path: 'a', ok: false, at: T0 });
    expect(isOwnSave(failed, 'a', T0)).toBe(false);
  });
});

describe('what is read again', () => {
  it('an open file is read when it is named, and not when it is another', () => {
    expect(openFilesToRead(['a', 'b'], changes({ changed: ['a', 'c'] }))).toEqual(['a']);
  });

  it('a branch switch reads every open file', () => {
    const open = ['a', 'b'];
    expect(openFilesToRead(open, changes({ head: true }))).toEqual(open);
  });

  it('a changed file’s own folder is listed again, if it was', () => {
    expect(foldersToRead(['', 'src'], changes({ changed: ['src/a'] }))).toEqual(['src']);
    expect(foldersToRead([''], changes({ changed: ['src/a'] }))).toEqual([]);
  });

  it('a file in a new folder is found from the folders above it', () => {
    expect(foldersToRead(['', 'docs'], changes({ added: ['src/new/a'] }))).toEqual(['']);
  });

  it('a folder deleted with everything in it leaves the one above', () => {
    expect(foldersToRead(['', 'src', 'src/x'], changes({ deleted: ['src/x/a'] }))).toEqual([
      '',
      'src',
      'src/x',
    ]);
  });

  it('a folder where something untracked came is listed again', () => {
    expect(foldersToRead(['', 'src'], changes({ folders: [''] }))).toEqual(['']);
  });
});

describe('what the watch sends', () => {
  it('reads the events it knows and drops the rest', () => {
    expect(checkoutEvent('{"type":"ready"}')).toEqual({ type: 'ready' });
    expect(checkoutEvent('{"type":"unwatched","reason":"too-large"}')).toEqual({
      type: 'unwatched',
    });
    expect(checkoutEvent('{"type":"changed","added":["a",3],"head":true}')).toEqual({
      type: 'changed',
      changes: changes({ added: ['a'], head: true }),
    });
    expect(checkoutEvent('{"type":"else"}')).toBeNull();
    expect(checkoutEvent('not json')).toBeNull();
    expect(checkoutEvent(undefined)).toBeNull();
  });
});
