export type SvgSaveFormat = 'png' | 'svg';

export const SVG_SAVE_FORMATS: readonly SvgSaveFormat[] = ['png', 'svg'];

export const SAVED_SHOWN_MS = 2000;

export type SvgSaveStatus =
  { kind: 'idle' } | { kind: 'saved'; format: SvgSaveFormat } | { kind: 'error'; message: string };

export interface SvgSaveState {
  status: SvgSaveStatus;
  busy: boolean;
}

export const initSvgSave = (): SvgSaveState => ({ status: { kind: 'idle' }, busy: false });

export type SvgSaveAction =
  | { type: 'started' }
  | { type: 'saved'; format: SvgSaveFormat }
  /** invariant: `message` is null when the failure said nothing fit to show. */
  | { type: 'failed'; message: string | null }
  | { type: 'saved-shown' };

export function svgSaveReducer(state: SvgSaveState, action: SvgSaveAction): SvgSaveState {
  switch (action.type) {
    case 'started':
      return { ...state, busy: true };
    case 'saved':
      return { busy: false, status: { kind: 'saved', format: action.format } };
    case 'failed':
      return {
        busy: false,
        status: { kind: 'error', message: action.message || 'The image could not be saved.' },
      };
    case 'saved-shown':
      return state.status.kind === 'saved' ? { ...state, status: { kind: 'idle' } } : state;
  }
}

export function canStart(state: SvgSaveState): boolean {
  return !state.busy;
}

export function buttonFor(state: SvgSaveState, format: SvgSaveFormat) {
  const saved = state.status.kind === 'saved' && state.status.format === format;
  const name = format.toUpperCase();
  return {
    label: `Save as ${name}`,
    text: saved ? 'Saved' : name,
    icon: saved ? ('check' as const) : ('download' as const),
    disabled: state.busy,
  };
}

export function announcement(state: SvgSaveState): string {
  return state.status.kind === 'saved' ? `Saved as ${state.status.format.toUpperCase()}` : '';
}

export function errorText(state: SvgSaveState): string | null {
  return state.status.kind === 'error' ? state.status.message : null;
}
