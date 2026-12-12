import {
  NOT_A_PICTURE,
  canChoose,
  canRemove,
  canSave,
  chooseLabel,
  initPhotoDialog,
  photoDialogReducer,
  shownPhoto,
  type PhotoDialogAction,
  type PhotoDialogState,
} from './photo-dialog.model';

function fold(actions: PhotoDialogAction[], from: PhotoDialogState): PhotoDialogState {
  return actions.reduce(photoDialogReducer, from);
}

const none = initPhotoDialog(null);
const has = initPhotoDialog('/api/agents/a1/photo?v=1');

describe('the dialog as it opens', () => {
  it('with no photo: nothing shown, nothing to save or remove', () => {
    expect(shownPhoto(none)).toBeNull();
    expect(canSave(none)).toBe(false);
    expect(canRemove(none)).toBe(false);
    expect(chooseLabel(none)).toBe('Choose a photo');
  });

  it('with a photo: it is shown and can be removed; Save waits for a new one', () => {
    expect(shownPhoto(has)).toBe('/api/agents/a1/photo?v=1');
    expect(canRemove(has)).toBe(true);
    expect(canSave(has)).toBe(false);
    expect(chooseLabel(has)).toBe('Choose another');
  });
});

describe('choosing a picture', () => {
  it('shows it in place of the one there was, and Save comes on', () => {
    const state = fold(
      [{ type: 'fileChosen' }, { type: 'pictureReady', preview: 'blob:new' }],
      has
    );
    expect(shownPhoto(state)).toBe('blob:new');
    expect(canSave(state)).toBe(true);
  });

  it('nothing else can be pressed while the file is read', () => {
    const state = fold([{ type: 'fileChosen' }], has);
    expect(canChoose(state)).toBe(false);
    expect(canSave(state)).toBe(false);
    expect(canRemove(state)).toBe(false);
    expect(chooseLabel(state)).toBe('Reading…');
  });

  it('Remove is not offered while a new picture waits to be saved', () => {
    const state = fold(
      [{ type: 'fileChosen' }, { type: 'pictureReady', preview: 'blob:new' }],
      has
    );
    expect(canRemove(state)).toBe(false);
  });

  it('a file that is no picture says so and keeps what was shown', () => {
    const state = fold([{ type: 'fileChosen' }, { type: 'pictureFailed' }], has);
    expect(state.error).toBe(NOT_A_PICTURE);
    expect(shownPhoto(state)).toBe('/api/agents/a1/photo?v=1');
    expect(canSave(state)).toBe(false);
  });

  it('a file that is no picture keeps the picture chosen before it', () => {
    const state = fold(
      [
        { type: 'fileChosen' },
        { type: 'pictureReady', preview: 'blob:first' },
        { type: 'fileChosen' },
        { type: 'pictureFailed' },
      ],
      none
    );
    expect(shownPhoto(state)).toBe('blob:first');
    expect(canSave(state)).toBe(true);
  });

  it('choosing again clears the last complaint', () => {
    const state = fold(
      [{ type: 'fileChosen' }, { type: 'pictureFailed' }, { type: 'fileChosen' }],
      none
    );
    expect(state.error).toBeNull();
  });
});

describe('saving and removing', () => {
  const chosen = fold(
    [{ type: 'fileChosen' }, { type: 'pictureReady', preview: 'blob:new' }],
    none
  );

  it('Save takes one press at a time', () => {
    const saving = fold([{ type: 'saveStarted' }], chosen);
    expect(saving.phase).toBe('saving');
    expect(canSave(saving)).toBe(false);
    expect(canChoose(saving)).toBe(false);
  });

  it('Save does nothing with no picture chosen', () => {
    expect(fold([{ type: 'saveStarted' }], has)).toEqual(has);
  });

  it('a refused save says why and keeps the picture, to try again', () => {
    const state = fold(
      [{ type: 'saveStarted' }, { type: 'failed', message: 'The photo is too large.' }],
      chosen
    );
    expect(state.error).toBe('The photo is too large.');
    expect(shownPhoto(state)).toBe('blob:new');
    expect(canSave(state)).toBe(true);
  });

  it('a refused remove says why and keeps the photo', () => {
    const state = fold(
      [{ type: 'removeStarted' }, { type: 'failed', message: 'Could not reach the server.' }],
      has
    );
    expect(state.error).toBe('Could not reach the server.');
    expect(canRemove(state)).toBe(true);
  });

  it('Remove does nothing when there is no photo', () => {
    expect(fold([{ type: 'removeStarted' }], none)).toEqual(none);
  });
});
