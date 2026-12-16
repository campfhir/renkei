/**
 * invariant: a chosen file is cropped and shrunk in the browser before
 * anything is sent; until Save nothing has changed. Remove takes away the
 * photo there is and is not offered while a new one is waiting to be saved:
 * Cancel drops that.
 */

export interface PhotoDialogState {
  current: string | null;
  /**
   * invariant: the chosen picture, shrunk, as the dialog previews it; null
   * until one is chosen.
   */
  chosen: string | null;
  phase: 'idle' | 'reading' | 'saving' | 'removing';
  error: string | null;
}

export type PhotoDialogAction =
  | { type: 'fileChosen' }
  | { type: 'pictureReady'; preview: string }
  | { type: 'pictureFailed' }
  | { type: 'saveStarted' }
  | { type: 'removeStarted' }
  /** invariant: the server refused, or could not be reached. */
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
      // invariant: the picture chosen before, if any, is still the one
      // waiting.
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

export function shownPhoto(state: PhotoDialogState): string | null {
  return state.chosen ?? state.current;
}

export function canSave(state: PhotoDialogState): boolean {
  return state.chosen !== null && state.phase === 'idle';
}

export function canRemove(state: PhotoDialogState): boolean {
  return state.current !== null && state.chosen === null && state.phase === 'idle';
}

export function canChoose(state: PhotoDialogState): boolean {
  return state.phase === 'idle';
}

export function chooseLabel(state: PhotoDialogState): string {
  if (state.phase === 'reading') return 'Reading…';
  return shownPhoto(state) ? 'Choose another' : 'Choose a photo';
}
