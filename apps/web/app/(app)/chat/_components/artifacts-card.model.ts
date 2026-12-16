export const ARTIFACTS_PAGE_SIZE = 10;

export interface CardFile {
  id: string;
  mode: 'always' | 'on_demand';
}

export interface CardState {
  /** invariant: files taken off the list before the server has said so. */
  removing: readonly string[];
  /** invariant: 1-based; held inside the list as it shrinks (a detach on the last page). */
  pageAsked: number;
  /** invariant: uploads not yet answered. */
  uploading: number;

  busyId: string | null;
  error: string | null;

  picking: boolean;

  dragging: boolean;
}

export type CardAction =
  /** invariant: the page's data came again: anything taken off is now the server's word. */
  | { type: 'serverAnswered' }
  | { type: 'pageTurned'; page: number }
  | { type: 'uploadStarted'; count: number }
  | { type: 'fileUploaded'; name: string; error: string | null }
  | { type: 'modeSent'; id: string }
  | { type: 'modeAnswered'; error: string | null }
  | { type: 'detachSent'; id: string }
  | { type: 'detachAnswered'; id: string; error: string | null }
  | { type: 'pickerOpened' }
  | { type: 'pickerClosed' }
  | { type: 'dragOver'; canEdit: boolean }
  | { type: 'dragLeft' };

export const initialCard: CardState = {
  removing: [],
  pageAsked: 1,
  uploading: 0,
  busyId: null,
  error: null,
  picking: false,
  dragging: false,
};

export function cardReducer(state: CardState, action: CardAction): CardState {
  switch (action.type) {
    case 'serverAnswered':
      return state.removing.length === 0 ? state : { ...state, removing: [] };
    case 'pageTurned':
      return { ...state, pageAsked: Math.max(1, action.page) };
    case 'uploadStarted':
      return { ...state, error: null, uploading: action.count };
    case 'fileUploaded':
      return {
        ...state,
        uploading: Math.max(0, state.uploading - 1),
        error: action.error ? `${action.name}: ${action.error}` : state.error,
      };
    case 'modeSent':
      return { ...state, busyId: action.id, error: null };
    case 'modeAnswered':
      return { ...state, busyId: null, error: action.error ?? state.error };
    case 'detachSent':
      if (state.removing.includes(action.id)) return state;
      return { ...state, removing: [...state.removing, action.id], error: null };
    case 'detachAnswered':
      if (!action.error) return state;
      // invariant: a refused detach brings the row back, with why.
      return {
        ...state,
        error: action.error,
        removing: state.removing.filter((id) => id !== action.id),
      };
    case 'pickerOpened':
      return { ...state, picking: true };
    case 'pickerClosed':
      return { ...state, picking: false };
    case 'dragOver':
      return action.canEdit && !state.dragging ? { ...state, dragging: true } : state;
    case 'dragLeft':
      return state.dragging ? { ...state, dragging: false } : state;
  }
}

/** invariant: a remove press sends nothing for a row already on its way off. */
export function detachSends(state: CardState, id: string): boolean {
  return !state.removing.includes(id);
}

export function listedFiles<F extends CardFile>(state: CardState, serverFiles: readonly F[]): F[] {
  return serverFiles.filter((file) => !state.removing.includes(file.id));
}

export interface CardPage<F> {
  /** invariant: the page asked for, held inside the list as it shrinks. */
  page: number;
  pageCount: number;
  shown: F[];
  /** example: "11–12 of 12"; null when everything fits on one page and the pager goes. */
  range: string | null;
  previousDisabled: boolean;
  nextDisabled: boolean;
}

export function cardPage<F>(files: readonly F[], pageAsked: number): CardPage<F> {
  const pageCount = Math.max(1, Math.ceil(files.length / ARTIFACTS_PAGE_SIZE));
  const page = Math.min(Math.max(1, pageAsked), pageCount);
  const firstIndex = (page - 1) * ARTIFACTS_PAGE_SIZE;
  const shown = files.slice(firstIndex, firstIndex + ARTIFACTS_PAGE_SIZE);
  return {
    page,
    pageCount,
    shown,
    range:
      pageCount > 1 ? `${firstIndex + 1}–${firstIndex + shown.length} of ${files.length}` : null,
    previousDisabled: page <= 1,
    nextDisabled: page >= pageCount,
  };
}

/** example: "none attached" or "3 attached". */
export function attachedLabel(count: number): string {
  return count === 0 ? 'none attached' : `${count} attached`;
}

export function uploadLabel(state: CardState): string {
  return state.uploading > 0 ? `Uploading ${state.uploading}…` : 'Upload';
}

export interface BudgetLine {
  alwaysCount: number;
  /** example: "1 file" / "2 files". */
  alwaysFiles: string;
  onDemandCount: number;
  /** invariant: 0–100. */
  percent: number;

  nearlyFull: boolean;
}

export function budgetLine(
  files: readonly CardFile[],
  tokens: { used: number; budget: number }
): BudgetLine {
  const onDemandCount = files.filter((file) => file.mode === 'on_demand').length;
  const alwaysCount = files.length - onDemandCount;
  const percent = Math.min(100, Math.round((tokens.used / Math.max(1, tokens.budget)) * 100));
  return {
    alwaysCount,
    alwaysFiles: `${alwaysCount} file${alwaysCount === 1 ? '' : 's'}`,
    onDemandCount,
    percent,
    nearlyFull: percent >= 90,
  };
}
