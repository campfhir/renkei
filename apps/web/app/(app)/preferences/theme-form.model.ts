/**
 * Preferences › Appearance (theme-form.tsx): Auto/Light/Dark, the app
 * theme, and line numbers in code blocks, as picked and as last saved.
 * What the form decides — which theme is ticked when a person has not
 * picked one, what a pick shows before it is saved, when Save is allowed,
 * what it sends, and what a failed save leaves on screen — is here, and
 * tested in theme-form.model.test.ts. What a theme is, and whose theme a
 * person is shown, is @renkei/user-prefs' app-themes.ts.
 */

import {
  resolveAppTheme,
  type AppTheme,
  type OrgAppThemes,
  type ThemeMode,
  type ThemePrefs,
} from '@renkei/user-prefs/prefs';

export type ThemeFormStatus = 'idle' | 'saving' | 'saved' | 'failed';

/** What this form edits of the theme preferences; the code themes have a page of their own. */
export type ThemeFormPrefs = Pick<ThemePrefs, 'mode' | 'appTheme' | 'codeLineNumbers'>;

export interface ThemeFormState {
  org: OrgAppThemes;
  prefs: ThemeFormPrefs;
  /** As last saved: Save is off while the form says the same. */
  saved: ThemeFormPrefs;
  /**
   * The pick the page under the form was last drawn from by the server. It
   * trails a save by one render of the shell, and until it catches up the
   * saved theme is still a preview: taken off sooner, the old theme would
   * show for a moment between the save and the page that follows it.
   */
  drawn: string | null;
  status: ThemeFormStatus;
}

export type ThemeFormAction =
  | { type: 'modePicked'; mode: ThemeMode }
  /** A theme's id, or null to follow the organization's default. */
  | { type: 'themePicked'; id: string | null }
  | { type: 'lineNumbersSet'; on: boolean }
  | { type: 'sent' }
  | { type: 'stored' }
  | { type: 'failed' }
  /** The shell was rendered again, from this saved pick. */
  | { type: 'drawn'; pick: string | null };

const edited = (prefs: ThemePrefs): ThemeFormPrefs => ({
  mode: prefs.mode,
  appTheme: prefs.appTheme,
  codeLineNumbers: prefs.codeLineNumbers,
});

export function initThemeForm(init: { prefs: ThemePrefs; org: OrgAppThemes }): ThemeFormState {
  // A pick whose theme has since been deleted reads as no pick: the form
  // ticks what is drawn, and saving anything else drops the dead id.
  const known = init.org.themes.some((theme) => theme.id === init.prefs.appTheme);
  const prefs = { ...edited(init.prefs), appTheme: known ? init.prefs.appTheme : null };
  return { org: init.org, prefs, saved: prefs, drawn: prefs.appTheme, status: 'idle' };
}

export function themeFormReducer(state: ThemeFormState, action: ThemeFormAction): ThemeFormState {
  switch (action.type) {
    case 'modePicked':
      return { ...state, prefs: { ...state.prefs, mode: action.mode }, status: 'idle' };
    case 'themePicked': {
      const known = state.org.themes.some((theme) => theme.id === action.id);
      if (action.id !== null && !known) return state;
      return { ...state, prefs: { ...state.prefs, appTheme: action.id }, status: 'idle' };
    }
    case 'lineNumbersSet':
      return { ...state, prefs: { ...state.prefs, codeLineNumbers: action.on }, status: 'idle' };
    case 'sent':
      return { ...state, status: 'saving' };
    case 'stored':
      return { ...state, saved: state.prefs, status: 'saved' };
    case 'failed':
      return { ...state, status: 'failed' };
    case 'drawn':
      return state.drawn === action.pick ? state : { ...state, drawn: action.pick };
  }
}

/** The theme the page is drawn in right now: the pick, else the organization's default. */
export function shownTheme(state: ThemeFormState): AppTheme | null {
  return resolveAppTheme(state.org, state.prefs.appTheme);
}

/**
 * The theme to draw over the page's own: the pick, while it differs from
 * what the server drew the page in. Null once the two agree.
 */
export function themeToPreview(state: ThemeFormState): AppTheme | null {
  const shown = shownTheme(state);
  const drawn = resolveAppTheme(state.org, state.drawn);
  return shown && shown.id !== drawn?.id ? shown : null;
}

/** The organization's default theme, which "Organization default" follows. */
export function defaultTheme(state: ThemeFormState): AppTheme | null {
  return resolveAppTheme(state.org, null);
}

/** The fields that differ from what is saved: what Save sends, and nothing else. */
export function themeChanges(state: ThemeFormState): Partial<ThemeFormPrefs> {
  const changes: Partial<ThemeFormPrefs> = {};
  if (state.prefs.mode !== state.saved.mode) changes.mode = state.prefs.mode;
  if (state.prefs.appTheme !== state.saved.appTheme) changes.appTheme = state.prefs.appTheme;
  if (state.prefs.codeLineNumbers !== state.saved.codeLineNumbers) {
    changes.codeLineNumbers = state.prefs.codeLineNumbers;
  }
  return changes;
}

export function canSave(state: ThemeFormState): boolean {
  return state.status !== 'saving' && Object.keys(themeChanges(state)).length > 0;
}

export function saveLabel(state: ThemeFormState): string {
  return state.status === 'saving' ? 'Saving…' : 'Save';
}

/** What Save sends to PATCH /api/preferences. */
export function themeRequest(state: ThemeFormState): { theme: Partial<ThemeFormPrefs> } {
  return { theme: themeChanges(state) };
}

/**
 * A theme in a few words under its name: its first font and how roomy it
 * is. Colour is what its picture shows; these are what a picture that
 * small cannot.
 */
export function themeTraits(theme: AppTheme): string {
  const size = theme.density.scale * theme.density.spacing;
  const density = size < 0.95 ? 'Compact' : size > 1.05 ? 'Roomy' : 'Regular';
  const font = theme.fonts.sans[0] === 'system-ui' ? 'System font' : theme.fonts.sans[0];
  return `${font} · ${density}`;
}
