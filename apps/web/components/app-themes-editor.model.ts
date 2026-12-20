/**
 * The organization's app themes editor (app-themes-editor.tsx, on
 * Settings › General): three lists — colour themes, fonts and spacings —
 * with the default of each, the theme being edited, and where a save
 * stands. A theme is edited here, colour by colour; a font and a spacing
 * are a few values each and come as a JSON file, imported whole. What the
 * screen decides — what a copy is called, what deleting a default does,
 * what building a ramp from one colour changes, what a file adds or
 * replaces and which files are refused, which themes cannot be saved and
 * why, when Save is allowed and what it sends — is here, and tested in app-themes-editor.model.test.ts. What a theme,
 * a font and a spacing are, and when a theme is hard to read, is
 * @renkei/user-prefs' app-themes.ts; the server checks a save
 * with the same code (app/api/admin/app-themes).
 */

import { isRecord, recordOrNull } from '@renkei/guards';
import {
  MAX_APP_DENSITIES,
  MAX_APP_FONTS,
  MAX_APP_THEMES,
  MAX_APP_THEME_NAME,
  appThemeProblems,
  buildRamp,
  isThemeColor,
  parseAppDensity,
  parseAppFont,
  type AppDensity,
  type AppFont,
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
  fonts: AppFont[];
  defaultFont: string;
  densities: AppDensity[];
  defaultDensity: string;
  /** As last saved: Save is off while the screen says the same. */
  saved: OrgAppThemes;
  /** The theme being edited, by id; null with the editing panel closed. */
  editing: string | null;
  /** Which of the theme's two sets of colours the panel shows. */
  scheme: AppScheme;
  status: ThemesEditorStatus;
  /** The server's refusal, in its words; cleared by the next change. */
  problem: string | null;
  /** Why the last file chosen was not imported, and for which list. */
  importError: { list: ImportedList; why: string } | null;
}

/** The two lists that are filled from files. */
export type ImportedList = 'fonts' | 'densities';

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
  /** A JSON file of fonts, or of spacings, as read. */
  | { type: 'fileChosen'; list: ImportedList; fileName: string; text: string }
  | { type: 'fileUnreadable'; list: ImportedList; fileName: string }
  | { type: 'fontRemoved'; id: string }
  | { type: 'fontDefaultSet'; id: string }
  | { type: 'densityRemoved'; id: string }
  | { type: 'densityDefaultSet'; id: string }
  | { type: 'sent' }
  | { type: 'stored'; value: OrgAppThemes }
  | { type: 'failed'; problem: string };

interface Listed {
  id: string;
  name: string;
}

/** A list's default: the entry named when it is in the list, else the first. */
const defaultOf = (list: Listed[], named: string | null): string =>
  list.find((entry) => entry.id === named)?.id ?? list[0]?.id ?? '';

export function initThemesEditor(org: OrgAppThemes): ThemesEditorState {
  const saved: OrgAppThemes = {
    themes: org.themes,
    default: defaultOf(org.themes, org.default),
    fonts: org.fonts,
    defaultFont: defaultOf(org.fonts, org.defaultFont),
    densities: org.densities,
    defaultDensity: defaultOf(org.densities, org.defaultDensity),
  };
  return {
    themes: saved.themes,
    default: saved.default ?? '',
    fonts: saved.fonts,
    defaultFont: saved.defaultFont ?? '',
    densities: saved.densities,
    defaultDensity: saved.defaultDensity ?? '',
    saved,
    editing: null,
    scheme: 'light',
    status: 'idle',
    problem: null,
    importError: null,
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

/** A copy to start a new entry from: named after the original, with an id of its own. */
function copyOf<T extends Listed>(original: T, list: T[]): T {
  const name = unused(
    `${original.name} copy`.slice(0, MAX_APP_THEME_NAME),
    list.map((entry) => entry.name),
    ' '
  );
  const id = unused(
    slug(name),
    list.map((entry) => entry.id),
    '-'
  );
  return { ...original, id, name };
}

/**
 * The list without one entry, and its default after: deleting the default
 * hands it to the first entry left. Null when the entry is not there or is
 * the last, which stays: an organization always has one to draw.
 */
function without<T extends Listed>(
  list: T[],
  named: string,
  id: string
): { list: T[]; default: string } | null {
  const left = list.filter((entry) => entry.id !== id);
  if (list.length <= 1 || left.length === list.length) return null;
  return { list: left, default: named === id ? (left[0]?.id ?? '') : named };
}

/** What a file of each list holds, said when one is refused. */
const FILE_HOLDS: Record<ImportedList, string> = {
  fonts:
    'a font is { "name": "Inter", "sans": ["Inter", "sans-serif"], "mono": ["Geist Mono", "monospace"] }',
  densities: 'a spacing is { "name": "Compact", "scale": 0.94, "spacing": 0.9, "radius": 0.75 }',
};

/** The entries a file holds: one object, or a list of them. Null for anything else. */
function fileEntries(text: string): unknown[] | null {
  try {
    const read: unknown = JSON.parse(text);
    if (Array.isArray(read)) return read.length > 0 ? read : null;
    return isRecord(read) ? [read] : null;
  } catch {
    return null;
  }
}

/**
 * A list with a file's entries in it. An entry named as one already there
 * takes its place and keeps its id, so a pick of it stays a pick: that is
 * how a font or a spacing is changed. Any other is added at the end, under
 * an id made from its name. A sentence instead, when the file is not what
 * the list holds or would overfill it; then nothing of it is taken.
 */
function withFile<T extends Listed>(
  list: T[],
  text: string,
  parse: (value: unknown) => T | null,
  most: number,
  holds: string
): T[] | string {
  const entries = fileEntries(text);
  if (!entries) return `That file is not JSON this list can read: ${holds}.`;
  let next = list;
  for (const entry of entries) {
    const name = isRecord(entry) && typeof entry.name === 'string' ? entry.name.trim() : '';
    const twin = next.find((kept) => kept.name.toLowerCase() === name.toLowerCase());
    const id =
      twin?.id ??
      unused(
        slug(name),
        next.map((kept) => kept.id),
        '-'
      );
    const parsed = isRecord(entry) ? parse({ ...entry, id }) : null;
    if (!parsed) {
      return `${name ? `“${name}”` : 'An entry of that file'} could not be read: ${holds}.`;
    }
    next = twin ? next.map((kept) => (kept.id === twin.id ? parsed : kept)) : [...next, parsed];
  }
  if (next.length > most) return `At most ${most} here. Delete one first.`;
  return next;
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
      const left = without(state.themes, state.default, action.id);
      if (!left) return state;
      return {
        ...state,
        themes: left.list,
        default: left.default,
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
    case 'fileChosen': {
      const { list } = action;
      const read =
        list === 'fonts'
          ? withFile(state.fonts, action.text, parseAppFont, MAX_APP_FONTS, FILE_HOLDS.fonts)
          : withFile(
              state.densities,
              action.text,
              parseAppDensity,
              MAX_APP_DENSITIES,
              FILE_HOLDS.densities
            );
      if (typeof read === 'string') {
        return { ...state, importError: { list, why: `${action.fileName}: ${read}` } };
      }
      return { ...state, [list]: read, importError: null, status: 'idle', problem: null };
    }
    case 'fileUnreadable':
      return {
        ...state,
        importError: { list: action.list, why: `${action.fileName} could not be read.` },
      };
    case 'fontRemoved': {
      const left = without(state.fonts, state.defaultFont, action.id);
      if (!left) return state;
      return {
        ...state,
        fonts: left.list,
        defaultFont: left.default,
        status: 'idle',
        problem: null,
      };
    }
    case 'fontDefaultSet':
      if (!state.fonts.some((font) => font.id === action.id)) return state;
      return { ...state, defaultFont: action.id, status: 'idle', problem: null };
    case 'densityRemoved': {
      const left = without(state.densities, state.defaultDensity, action.id);
      if (!left) return state;
      return {
        ...state,
        densities: left.list,
        defaultDensity: left.default,
        status: 'idle',
        problem: null,
      };
    }
    case 'densityDefaultSet':
      if (!state.densities.some((density) => density.id === action.id)) return state;
      return { ...state, defaultDensity: action.id, status: 'idle', problem: null };
    case 'sent':
      return { ...state, status: 'saving', problem: null };
    case 'stored':
      return {
        ...state,
        themes: action.value.themes,
        default: action.value.default ?? state.default,
        fonts: action.value.fonts,
        defaultFont: action.value.defaultFont ?? state.defaultFont,
        densities: action.value.densities,
        defaultDensity: action.value.defaultDensity ?? state.defaultDensity,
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

/** What is wrong with an entry's name: it has none, or another of its list has it. */
function nameProblems(entry: Listed, list: Listed[], one: string): string[] {
  const name = entry.name.trim();
  if (!name) return [`Give the ${one} a name.`];
  const twin = list.some(
    (other) => other.id !== entry.id && other.name.trim().toLowerCase() === name.toLowerCase()
  );
  return twin ? [`Another ${one} is named ${name}.`] : [];
}

/**
 * What stops a theme being saved, in words: a name it lacks, another
 * theme with its name, then the colours that are hard to read. Empty for
 * a theme that can be saved.
 */
export function themeProblems(state: ThemesEditorState, theme: AppTheme): string[] {
  return [...nameProblems(theme, state.themes, 'theme'), ...appThemeProblems(theme)];
}

/**
 * The first theme that cannot be saved, and why; null when every one can.
 * A font or a spacing was checked whole when its file was read.
 */
export function firstProblem(state: ThemesEditorState): { name: string; why: string } | null {
  for (const theme of state.themes) {
    const [why] = themeProblems(state, theme);
    if (why) return { name: theme.name.trim(), why };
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
    fonts: state.fonts,
    defaultFont: state.defaultFont,
    densities: state.densities,
    defaultDensity: state.defaultDensity,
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

/** A font in a few words: the first of its families for words, and for code. */
export function fontWords(font: AppFont): string {
  return `${font.sans[0] ?? ''} · ${font.mono[0] ?? ''}`;
}

/** A spacing in a few words: its three numbers as percentages of the usual. */
export function densityNumbers(density: AppDensity): string {
  const percent = (value: number): string => `${Math.round(value * 100)}%`;
  return `Size ${percent(density.scale)} · Room ${percent(density.spacing)} · Corners ${percent(density.radius)}`;
}

/** The server's refusal words, or a plain "Could not save." */
export function refusalWords(body: unknown): string {
  const message = recordOrNull(body)?.error;
  return typeof message === 'string' ? message : 'Could not save.';
}
