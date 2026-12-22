/**
 * The Code pane section of Preferences › Code spaces
 * (code-editor-form.model.ts), as a person using it would describe it.
 */

import {
  canSave,
  codeEditorFormReducer,
  initCodeEditorForm,
  requestBody,
  saveLabel,
  type CodeEditorFormAction,
} from './code-editor-form.model';

const after = (...actions: CodeEditorFormAction[]) =>
  actions.reduce(codeEditorFormReducer, initCodeEditorForm({ flashChanges: true }));

it('opens on what is saved, with nothing to save', () => {
  expect(after().flashChanges).toBe(true);
  expect(canSave(after())).toBe(false);
});

it('turning flashing off turns Save on, and sends it; turning it back turns Save off', () => {
  const off = after({ type: 'flashSet', on: false });
  expect(canSave(off)).toBe(true);
  expect(requestBody(off)).toEqual({ codeEditor: { flashChanges: false } });
  expect(canSave(codeEditorFormReducer(off, { type: 'flashSet', on: true }))).toBe(false);
});

it('Save is off while a save is on its way, and once it has landed', () => {
  const saving = after({ type: 'flashSet', on: false }, { type: 'saving' });
  expect(canSave(saving)).toBe(false);
  expect(saveLabel(saving)).toBe('Saving…');
  const saved = codeEditorFormReducer(saving, { type: 'saved', prefs: { flashChanges: false } });
  expect(saved.status).toBe('saved');
  expect(canSave(saved)).toBe(false);
});

it('a failed save keeps the choice and lets the person try again', () => {
  const failed = after(
    { type: 'flashSet', on: false },
    { type: 'saving' },
    { type: 'save-failed' }
  );
  expect(failed).toMatchObject({ flashChanges: false, status: 'failed' });
  expect(canSave(failed)).toBe(true);
});
