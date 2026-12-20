/**
 * The organization's app themes editor (app-themes-editor.tsx, on
 * Settings › General): the list of themes, which is the default, the one
 * being edited, and where a save stands. What the screen decides — what a
 * copy of a theme is called, what deleting the default does, what building
 * a ramp from one colour changes, which themes cannot be saved and why,
 * when Save is allowed and what it sends — is here, and tested in
 * app-themes-editor.model.test.ts. What a theme is, and when one is hard
 * to read, is @renkei/user-prefs' app-themes.ts; the server checks a save
 * with the same code (app/api/admin/app-themes).
 */

import { recordOrNull } from '@renkei/guards';
import {
  DENSITY_SCALE,
  DENSITY_SPACING,
  MAX_APP_THEMES,
  MAX_APP_THEME_NAME,
  RADIUS,
  appThemeProblems,
  buildRamp,
  isThemeColor,
  parseAppTheme,
  type AppScheme,
  type AppTheme,
  type OrgAppThemes,
} from '@renkei/user-prefs/prefs';

export type ThemesEditorStatus = 'idle' | 'saving' | 'saved' | 'failed';

/** A ramp of a scheme, or one of its four single colours. */
export type RampName = 'neutral' | 'accent';
export type SingleColor = 'white' | 'black' | 'page' | 'text';

export interface ThemesEditorState {
  themes: AppTheme[];
  /** The default theme's id: always one of `themes`. */
  default: string;
  /** As last saved: Save is off while the screen says the same. */
  saved: OrgAppThemes;
  /** The theme being edited, by id; null with the editing panel closed. */
  editing: string | null;
  /** Which of the theme's two sets of colours the panel shows. */
  scheme: AppScheme;
  status: ThemesEditorStatus;
  /** The server's refusal, in its words; cleared by the next change. */
  problem: string | null;
}

export type ThemesEditorAction =
  | { type: 'opened'; id: string | null }
  | { type: 'schemeShown'; scheme: AppScheme }
  | { type: 'copied'; id: string }
  | { type: 'removed'; id: string }
  | { type: 'defaultSet'; id: string }
  | { type: 'renamed'; id: string; name: string }
  | { type: 'described'; id: string; description: string }
  | { type: 'rampColorSet'; id: string; ramp: RampName; index: number; color: string }
  /** A whole ramp from one colour (`buildRamp`). */
  | { type: 'rampBuilt'; id: string; ramp: RampName; from: string }
  | { type: 'colorSet'; id: string; color: SingleColor; value: string }
  /** Font families as typed: a list with commas between. */
  | { type: 'fontsTyped'; id: string; font: 'sans' | 'mono'; text: string }
  | { type: 'scaleSet'; id: string; scale: number }
  | { type: 'spacingSet'; id: string; spacing: number }
  | { type: 'radiusSet'; id: string; radius: number }
  | { type: 'sent' }
  | { type: 'stored'; value: OrgAppThemes }
  | { type: 'failed'; problem: string };

export function initThemesEditor(org: OrgAppThemes): ThemesEditorState {
  const fallback = org.themes[0]?.id ?? '';
  const named = org.themes.some((theme) => theme.id === org.default) ? org.default : null;
  return {
    themes: org.themes,
    default: named ?? fallback,
    saved: { themes: org.themes, default: named ?? fallback },
    editing: null,
    scheme: 'light',
    status: 'idle',
    problem: null,
  };
}

/** A name as an id: lower case, hyphens for what is not a letter or a digit. */
function slug(name: string): string {
  const made = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 32);
  return made || 'theme';
}

/** `wanted`, or `wanted 2`, `wanted 3`… : the first nothing in `taken` has. */
function unused(wanted: string, taken: string[], join: string): string {
  const lower = taken.map((entry) => entry.toLowerCase());
  if (!lower.includes(wanted.toLowerCase())) return wanted;
  for (let count = 2; ; count += 1) {
    const candidate = `${wanted}${join}${count}`;
    if (!lower.includes(candidate.toLowerCase())) return candidate;
  }
}

/** A copy to start a new theme from: named after the original, with an id of its own. */
function copyOf(theme: AppTheme, themes: AppTheme[]): AppTheme {
  const name = unused(
    `${theme.name} copy`.slice(0, MAX_APP_THEME_NAME),
    themes.map((entry) => entry.name),
    ' '
  );
  const id = unused(
    slug(name),
    themes.map((entry) => entry.id),
    '-'
  );
  return { ...theme, id, name };
}

const within = (value: number, range: { min: number; max: number }): number =>
  Math.min(range.max, Math.max(range.min, value));

/** Font families from what was typed: split at commas, quotes and empty entries dropped. */
export function familiesTyped(text: string): string[] {
  return text
    .split(',')
    .map((family) => family.replace(/["']/g, '').trim().replace(/\s+/g, ' '))
    .filter((family) => family !== '');
}

function changeTheme(
  state: ThemesEditorState,
  id: string,
  change: (theme: AppTheme) => AppTheme
): ThemesEditorState {
  if (!state.themes.some((theme) => theme.id === id)) return state;
  return {
    ...state,
    themes: state.themes.map((theme) => (theme.id === id ? change(theme) : theme)),
    status: 'idle',
    problem: null,
  };
}

export function themesEditorReducer(
  state: ThemesEditorState,
  action: ThemesEditorAction
): ThemesEditorState {
  const { scheme } = state;
  switch (action.type) {
    case 'opened': {
      const known = state.themes.some((theme) => theme.id === action.id);
      return { ...state, editing: known ? action.id : null };
    }
    case 'schemeShown':
      return { ...state, scheme: action.scheme };
    case 'copied': {
      const original = state.themes.find((theme) => theme.id === action.id);
      if (!original || state.themes.length >= MAX_APP_THEMES) return state;
      const copy = copyOf(original, state.themes);
      // The copy opens for editing: it is what the person meant to change.
      return {
        ...state,
        themes: [...state.themes, copy],
        editing: copy.id,
        status: 'idle',
        problem: null,
      };
    }
    case 'removed': {
      // The last theme stays: an organization always has one to draw.
      if (state.themes.length <= 1) return state;
      const themes = state.themes.filter((theme) => theme.id !== action.id);
      if (themes.length === state.themes.length) return state;
      return {
        ...state,
        themes,
        // Deleting the default hands it to the first theme left.
        default: state.default === action.id ? (themes[0]?.id ?? '') : state.default,
        editing: state.editing === action.id ? null : state.editing,
        status: 'idle',
        problem: null,
      };
    }
    case 'defaultSet':
      if (!state.themes.some((theme) => theme.id === action.id)) return state;
      return { ...state, default: action.id, status: 'idle', problem: null };
    case 'renamed':
      return changeTheme(state, action.id, (theme) => ({
        ...theme,
        name: action.name.slice(0, MAX_APP_THEME_NAME),
      }));
    case 'described':
      return changeTheme(state, action.id, (theme) => ({
        ...theme,
        description: action.description,
      }));
    case 'rampColorSet':
      if (!isThemeColor(action.color)) return state;
      return changeTheme(state, action.id, (theme) => ({
        ...theme,
        [scheme]: {
          ...theme[scheme],
          [action.ramp]: theme[scheme][action.ramp].map((color, index) =>
            index === action.index ? action.color : color
          ),
        },
      }));
    case 'rampBuilt': {
      const ramp = buildRamp(action.from);
      if (!ramp) return state;
      return changeTheme(state, action.id, (theme) => ({
        ...theme,
        [scheme]: { ...theme[scheme], [action.ramp]: ramp },
      }));
    }
    case 'colorSet':
      if (!isThemeColor(action.value)) return state;
      return changeTheme(state, action.id, (theme) => ({
        ...theme,
        [scheme]: { ...theme[scheme], [action.color]: action.value },
      }));
    case 'fontsTyped':
      return changeTheme(state, action.id, (theme) => ({
        ...theme,
        fonts: { ...theme.fonts, [action.font]: familiesTyped(action.text) },
      }));
    case 'scaleSet':
      return changeTheme(state, action.id, (theme) => ({
        ...theme,
        density: { ...theme.density, scale: within(action.scale, DENSITY_SCALE) },
      }));
    case 'spacingSet':
      return changeTheme(state, action.id, (theme) => ({
        ...theme,
        density: { ...theme.density, spacing: within(action.spacing, DENSITY_SPACING) },
      }));
    case 'radiusSet':
      return changeTheme(state, action.id, (theme) => ({
        ...theme,
        radius: within(action.radius, RADIUS),
      }));
    case 'sent':
      return { ...state, status: 'saving', problem: null };
    case 'stored':
      return {
        ...state,
        themes: action.value.themes,
        default: action.value.default ?? state.default,
        saved: action.value,
        status: 'saved',
        problem: null,
      };
    case 'failed':
      return { ...state, status: 'failed', problem: action.problem };
  }
}

/** The theme in the editing panel, or null with the panel closed. */
export function editedTheme(state: ThemesEditorState): AppTheme | null {
  return state.themes.find((theme) => theme.id === state.editing) ?? null;
}

/**
 * What stops a theme being saved, in words: a name or a font it lacks,
 * another theme with its name, then the colours that are hard to read.
 * Empty for a theme that can be saved.
 */
export function themeProblems(state: ThemesEditorState, theme: AppTheme): string[] {
  const problems: string[] = [];
  if (!theme.name.trim()) problems.push('Give the theme a name.');
  const twin = state.themes.some(
    (other) =>
      other.id !== theme.id && other.name.trim().toLowerCase() === theme.name.trim().toLowerCase()
  );
  if (twin) problems.push(`Another theme is named ${theme.name.trim()}.`);
  if (theme.fonts.sans.length === 0 || theme.fonts.mono.length === 0) {
    problems.push('Name at least one font for text and one for code.');
  } else if (theme.name.trim() && !parseAppTheme(theme)) {
    problems.push(
      'A font name may use letters, digits, spaces and hyphens, and a list has at most eight.'
    );
  }
  return [...problems, ...appThemeProblems(theme)];
}

/** The first theme that cannot be saved, and why; null when every theme can. */
export function firstProblem(state: ThemesEditorState): { theme: AppTheme; why: string } | null {
  for (const theme of state.themes) {
    const [why] = themeProblems(state, theme);
    if (why) return { theme, why };
  }
  return null;
}

/** What Save sends to PUT /api/admin/app-themes: the whole setting. */
export function themesRequest(state: ThemesEditorState): OrgAppThemes {
  return {
    themes: state.themes.map((theme) => ({
      ...theme,
      name: theme.name.trim(),
      description: theme.description.trim(),
    })),
    default: state.default,
  };
}

export function isChanged(state: ThemesEditorState): boolean {
  return JSON.stringify(themesRequest(state)) !== JSON.stringify(state.saved);
}

export function canSave(state: ThemesEditorState): boolean {
  return state.status !== 'saving' && isChanged(state) && firstProblem(state) === null;
}

export function saveLabel(state: ThemesEditorState): string {
  return state.status === 'saving' ? 'Saving…' : 'Save themes';
}

export function canCopy(state: ThemesEditorState): boolean {
  return state.themes.length < MAX_APP_THEMES;
}

export function canRemove(state: ThemesEditorState): boolean {
  return state.themes.length > 1;
}

/** The server's refusal words, or a plain "Could not save." */
export function refusalWords(body: unknown): string {
  const message = recordOrNull(body)?.error;
  return typeof message === 'string' ? message : 'Could not save.';
}
