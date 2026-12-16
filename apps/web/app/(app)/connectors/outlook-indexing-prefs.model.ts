import { isRecord } from '@renkei/guards';

export const CATEGORIES = [
  {
    key: 'mail' as const,
    label: 'Mail',
    hint:
      'New mail can wake your bots through the "An email arrives" trigger. Messages are read ' +
      'live as you and are never indexed.',
  },
];

export type Prefs = { mail: boolean };
export type PrefKey = keyof Prefs;

export interface OutlookPrefsState {
  /** invariant: null until the saved choice is read; the toggle is off and disabled until then. */
  prefs: Prefs | null;
  busy: boolean;
  notice: string | null;
}

export type OutlookPrefsAction =
  | { type: 'loaded'; prefs: Prefs }
  | { type: 'toggled'; key: PrefKey; on: boolean }
  | { type: 'saved'; on: boolean }
  | { type: 'failed'; previous: Prefs; notice: string };

export const initialOutlookPrefs: OutlookPrefsState = { prefs: null, busy: false, notice: null };

export function noticeFor(on: boolean): string {
  return on
    ? 'New mail will start waking bots that watch “An email arrives” within a few minutes. ' +
        'Nothing is indexed.'
    : 'New mail no longer wakes your bots.';
}

export function prefsOf(body: unknown): Prefs | null {
  if (!isRecord(body) || !isRecord(body.indexing)) return null;
  return { mail: body.indexing.mail === true };
}

export function toggleRequest(prefs: Prefs, key: PrefKey, on: boolean): Prefs {
  return { ...prefs, [key]: on };
}

export function outlookPrefsReducer(
  state: OutlookPrefsState,
  action: OutlookPrefsAction
): OutlookPrefsState {
  switch (action.type) {
    case 'loaded':
      return { ...state, prefs: action.prefs };
    case 'toggled':
      if (!state.prefs) return state;
      return {
        prefs: toggleRequest(state.prefs, action.key, action.on),
        busy: true,
        notice: null,
      };
    case 'saved':
      return { ...state, busy: false, notice: noticeFor(action.on) };
    case 'failed':
      return { prefs: action.previous, busy: false, notice: action.notice };
  }
}

export function toggleEnabled(state: OutlookPrefsState): boolean {
  return state.prefs !== null && !state.busy;
}

export function isChecked(state: OutlookPrefsState, key: PrefKey): boolean {
  return state.prefs?.[key] ?? false;
}

export function refusalNotice(body: unknown): string {
  return isRecord(body) && typeof body.error === 'string' ? body.error : 'Could not save.';
}
