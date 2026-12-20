/**
 * Preferences › Appearance (theme-form.tsx): Auto/Light/Dark, the colour
 * theme, the font, the spacing, and line numbers in code blocks, as picked
 * and as last saved. Theme, font and spacing are three picks from three
 * lists of the organization's, none of which moves another. What the form
 * decides — that someone who has not picked sees the organization's
 * default ticked, what a pick
 * shows before it is saved, when Save is allowed, what it sends, and what
 * a failed save leaves on screen — is here, and tested in
 * theme-form.model.test.ts. What a theme, a font and a spacing are, and
 * which a person is shown, is @renkei/user-prefs' app-themes.ts.
 */

import {
  resolveAppLook,
  type AppDensity,
  type AppLook,
  type AppLookPicks,
  type OrgAppThemes,
  type ThemeMode,
  type ThemePrefs,
} from '@renkei/user-prefs/prefs';

export type ThemeFormStatus = 'idle' | 'saving' | 'saved' | 'failed';

/** What this form edits of the theme preferences; the code themes have a page of their own. */
export type ThemeFormPrefs = Pick<
  ThemePrefs,
  'mode' | 'appTheme' | 'appFont' | 'appDensity' | 'codeLineNumbers'
>;

export interface ThemeFormState {
  org: OrgAppThemes;
  prefs: ThemeFormPrefs;
  /** As last saved: Save is off while the form says the same. */
  saved: ThemeFormPrefs;
  /**
   * The picks the page under the form was last drawn from by the server.
   * They trail a save by one render of the shell, and until they catch up
   * the saved look is still a preview: taken off sooner, the old look
   * would show for a moment between the save and the page that follows it.
   */
  drawn: AppLookPicks;
  status: ThemeFormStatus;
}

export type ThemeFormAction =
  | { type: 'modePicked'; mode: ThemeMode }
  /** An entry's id, from its own list. */
  | { type: 'themePicked'; id: string }
  | { type: 'fontPicked'; id: string }
  | { type: 'densityPicked'; id: string }
  | { type: 'lineNumbersSet'; on: boolean }
  | { type: 'sent' }
  | { type: 'stored' }
  | { type: 'failed' }
  /** The shell was rendered again, from these saved picks. */
  | { type: 'drawn'; picks: AppLookPicks };

/** A pick, or null when it is null already or names nothing in the list. */
const known = (list: { id: string }[], pick: string | null): string | null =>
  list.some((entry) => entry.id === pick) ? pick : null;

const picksOf = (prefs: AppLookPicks): AppLookPicks => ({
  appTheme: prefs.appTheme,
  appFont: prefs.appFont,
  appDensity: prefs.appDensity,
});

export function initThemeForm(init: { prefs: ThemePrefs; org: OrgAppThemes }): ThemeFormState {
  // A pick whose entry has since been deleted reads as no pick: the form
  // ticks what is drawn, and saving anything else drops the dead id.
  const prefs: ThemeFormPrefs = {
    mode: init.prefs.mode,
    appTheme: known(init.org.themes, init.prefs.appTheme),
    appFont: known(init.org.fonts, init.prefs.appFont),
    appDensity: known(init.org.densities, init.prefs.appDensity),
    codeLineNumbers: init.prefs.codeLineNumbers,
  };
  return { org: init.org, prefs, saved: prefs, drawn: picksOf(prefs), status: 'idle' };
}

/** The form with one field picked; a pick of what is not in its list changes nothing. */
function picked(
  state: ThemeFormState,
  field: keyof AppLookPicks,
  list: { id: string }[],
  id: string
): ThemeFormState {
  if (known(list, id) === null) return state;
  return { ...state, prefs: { ...state.prefs, [field]: id }, status: 'idle' };
}

export function themeFormReducer(state: ThemeFormState, action: ThemeFormAction): ThemeFormState {
  switch (action.type) {
    case 'modePicked':
      return { ...state, prefs: { ...state.prefs, mode: action.mode }, status: 'idle' };
    case 'themePicked':
      return picked(state, 'appTheme', state.org.themes, action.id);
    case 'fontPicked':
      return picked(state, 'appFont', state.org.fonts, action.id);
    case 'densityPicked':
      return picked(state, 'appDensity', state.org.densities, action.id);
    case 'lineNumbersSet':
      return { ...state, prefs: { ...state.prefs, codeLineNumbers: action.on }, status: 'idle' };
    case 'sent':
      return { ...state, status: 'saving' };
    case 'stored':
      return { ...state, saved: state.prefs, status: 'saved' };
    case 'failed':
      return { ...state, status: 'failed' };
    case 'drawn':
      return { ...state, drawn: picksOf(action.picks) };
  }
}

/**
 * What the page is drawn in right now, and so what is ticked in each
 * list: the pick, else the organization's default. Someone who never
 * picked follows the default until they do, and it is not offered as a
 * choice of its own.
 */
export function shownLook(state: ThemeFormState): AppLook {
  return resolveAppLook(state.org, state.prefs);
}

/**
 * The look to draw over the page's own: what is picked, while any of the
 * three differs from what the server drew the page in. Null once they
 * agree.
 */
export function lookToPreview(state: ThemeFormState): AppLook | null {
  const shown = shownLook(state);
  const drawn = resolveAppLook(state.org, state.drawn);
  const same =
    shown.theme?.id === drawn.theme?.id &&
    shown.font?.id === drawn.font?.id &&
    shown.density?.id === drawn.density?.id;
  return same ? null : shown;
}

/** The fields that differ from what is saved: what Save sends, and nothing else. */
export function themeChanges(state: ThemeFormState): Partial<ThemeFormPrefs> {
  const { prefs, saved } = state;
  const changes: Partial<ThemeFormPrefs> = {};
  if (prefs.mode !== saved.mode) changes.mode = prefs.mode;
  if (prefs.appTheme !== saved.appTheme) changes.appTheme = prefs.appTheme;
  if (prefs.appFont !== saved.appFont) changes.appFont = prefs.appFont;
  if (prefs.appDensity !== saved.appDensity) changes.appDensity = prefs.appDensity;
  if (prefs.codeLineNumbers !== saved.codeLineNumbers) {
    changes.codeLineNumbers = prefs.codeLineNumbers;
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

/** A spacing in a few words under its name: its text, its room and its corners against the usual. */
export function densityWords(density: AppDensity): string {
  const text =
    density.scale < 0.98 ? 'Smaller text' : density.scale > 1.02 ? 'Larger text' : 'Regular text';
  const room =
    density.spacing < 0.98 ? 'less room' : density.spacing > 1.02 ? 'more room' : 'regular room';
  const corners =
    density.radius < 0.9 ? 'squarer corners' : density.radius > 1.1 ? 'rounder corners' : null;
  return [text, room, corners].filter((part) => part !== null).join(', ');
}
