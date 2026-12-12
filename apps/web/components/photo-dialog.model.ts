/**
 * Choosing a photo for a bot or for oneself (photo-dialog.tsx): the
 * picture the dialog shows, when Save and Remove can be pressed, and what
 * a file that is no picture, or a save the server refuses, leaves on
 * screen.
 *
 * The dialog opens on the photo there is, if any. A chosen file is
 * cropped and shrunk in the browser before anything is sent; until Save
 * nothing has changed. Remove takes away the photo there is and is not
 * offered while a new one is waiting to be saved: Cancel drops that.
 * Tested in photo-dialog.model.test.ts.
 */

export interface PhotoDialogState {
  /** The address of the photo they have now, or null. */
  current: string | null;
  /** The chosen picture, shrunk, as the dialog previews it; null until one is chosen. */
  chosen: string | null;
  phase: 'idle' | 'reading' | 'saving' | 'removing';
  error: string | null;
}

export type PhotoDialogAction =
  /** A file was picked and is being read and shrunk. */
  | { type: 'fileChosen' }
  /** The file was a picture: here is its preview. */
  | { type: 'pictureReady'; preview: string }
  /** The file could not be read as a picture. */
  | { type: 'pictureFailed' }
  | { type: 'saveStarted' }
  | { type: 'removeStarted' }
  /** The server refused, or could not be reached. */
  | { type: 'failed'; message: string };

export function initPhotoDialog(current: string | null): PhotoDialogState {
  return { current, chosen: null, phase: 'idle', error: null };
}

export const NOT_A_PICTURE = 'That file could not be read as a picture. Choose a PNG or a JPEG.';

export function photoDialogReducer(
  state: PhotoDialogState,
  action: PhotoDialogAction
): PhotoDialogState {
  switch (action.type) {
    case 'fileChosen':
      return state.phase === 'idle' ? { ...state, phase: 'reading', error: null } : state;
    case 'pictureReady':
      return state.phase === 'reading'
        ? { ...state, phase: 'idle', chosen: action.preview }
        : state;
    case 'pictureFailed':
      // The picture chosen before, if any, is still the one waiting.
      return state.phase === 'reading' ? { ...state, phase: 'idle', error: NOT_A_PICTURE } : state;
    case 'saveStarted':
      return canSave(state) ? { ...state, phase: 'saving', error: null } : state;
    case 'removeStarted':
      return canRemove(state) ? { ...state, phase: 'removing', error: null } : state;
    case 'failed':
      return state.phase === 'saving' || state.phase === 'removing'
        ? { ...state, phase: 'idle', error: action.message }
        : state;
  }
}

/** The picture the dialog shows: the one chosen, else the one they have, else none. */
export function shownPhoto(state: PhotoDialogState): string | null {
  return state.chosen ?? state.current;
}

/** Save is on once a picture has been chosen and nothing is in flight. */
export function canSave(state: PhotoDialogState): boolean {
  return state.chosen !== null && state.phase === 'idle';
}

/** Remove is for the photo they have, while no new one is waiting. */
export function canRemove(state: PhotoDialogState): boolean {
  return state.current !== null && state.chosen === null && state.phase === 'idle';
}

/** A file can be picked while nothing is in flight. */
export function canChoose(state: PhotoDialogState): boolean {
  return state.phase === 'idle';
}

/** What the button that picks a file says. */
export function chooseLabel(state: PhotoDialogState): string {
  if (state.phase === 'reading') return 'Reading…';
  return shownPhoto(state) ? 'Choose another' : 'Choose a photo';
}
