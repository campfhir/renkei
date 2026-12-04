/**
 * The Pull requests section of Preferences › Code projects
 * (code-watch-form.model.ts), as a person using it would describe it.
 */

import {
  canFix,
  canSave,
  codeWatchFormReducer,
  initCodeWatchForm,
  requestBody,
  saveLabel,
  type CodeWatchFormAction,
} from './code-watch-form.model';

const open = (watchPipelines = true, fixFailures = false) =>
  initCodeWatchForm({ watchPipelines, fixFailures });

const after = (state: ReturnType<typeof open>, ...actions: CodeWatchFormAction[]) =>
  actions.reduce(codeWatchFormReducer, state);

describe('the two boxes', () => {
  it('open on what is saved, with nothing to save', () => {
    const state = open();
    expect(state).toMatchObject({ watchPipelines: true, fixFailures: false });
    expect(canSave(state)).toBe(false);
  });

  it('a change turns Save on, and changing it back turns Save off', () => {
    const changed = after(open(), { type: 'fixSet', on: true });
    expect(canSave(changed)).toBe(true);
    expect(canSave(after(changed, { type: 'fixSet', on: false }))).toBe(false);
  });

  it('fixing cannot be changed while watching is off, and keeps what it was', () => {
    const off = after(open(true, true), { type: 'watchSet', on: false });
    expect(canFix(off)).toBe(false);
    expect(after(off, { type: 'fixSet', on: false }).fixFailures).toBe(true);
    const back = after(off, { type: 'watchSet', on: true });
    expect(canFix(back)).toBe(true);
    expect(back.fixFailures).toBe(true);
  });
});

describe('saving', () => {
  it('sends both choices', () => {
    expect(requestBody(after(open(), { type: 'fixSet', on: true }))).toEqual({
      codeWatch: { watchPipelines: true, fixFailures: true },
    });
  });

  it('is off while a save is on its way', () => {
    const saving = after(open(), { type: 'watchSet', on: false }, { type: 'saving' });
    expect(canSave(saving)).toBe(false);
    expect(saveLabel(saving)).toBe('Saving…');
  });

  it('a save leaves the boxes as saved and nothing more to save', () => {
    const saved = after(
      open(),
      { type: 'watchSet', on: false },
      { type: 'saving' },
      { type: 'saved', prefs: { watchPipelines: false, fixFailures: false } }
    );
    expect(saved.status).toBe('saved');
    expect(canSave(saved)).toBe(false);
  });

  it('a failed save keeps the choice and lets the person try again', () => {
    const failed = after(
      open(),
      { type: 'watchSet', on: false },
      { type: 'saving' },
      { type: 'save-failed' }
    );
    expect(failed).toMatchObject({ watchPipelines: false, status: 'failed' });
    expect(canSave(failed)).toBe(true);
  });

  it('the next change clears the last save’s word', () => {
    const state = after(
      open(),
      { type: 'saved', prefs: { watchPipelines: true, fixFailures: false } },
      { type: 'fixSet', on: true }
    );
    expect(state.status).toBe('idle');
  });
});
