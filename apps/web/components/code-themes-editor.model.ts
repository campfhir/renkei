/**
 * The code themes editor (code-themes-editor.tsx), as a reducer: one
 * screen for two owners. A person picks the theme code is drawn in on a
 * light page and on a dark one, from the organization's themes and their
 * own, and makes, edits and deletes their own (Preferences › Code projects, under Appearance).
 * An administrator does the same with the organization's list, where the
 * pick is the organization's default for each scheme (Settings ›
 * General). What a theme is, and how a pick is resolved, is
 * @renkei/user-prefs' code-themes.ts; this file is what the screen may do
 * and what Save sends.
 */

import {
  BUILT_IN_CODE_THEMES,
  CODE_COLOR_ROLES,
  MAX_CODE_THEMES,
  MAX_CODE_THEME_NAME,
  codeThemeRef,
  findCodeTheme,
  isHexColor,
  orgCodeTheme,
  type CodeColorRole,
  type CodeScheme,
  type CodeTheme,
  type OrgCodeThemes,
  type PersonCodeThemes,
} from '@renkei/user-prefs/prefs';

export type ThemeOwner = 'person' | 'org';

type Picks = Record<CodeScheme, string | null>;

export interface ThemeEditorState {
  owner: ThemeOwner;
  /** The list this screen edits: the person's own themes, or the organization's. */
  themes: CodeTheme[];
  /**
   * The organization's themes and defaults as last read. A person is
   * offered them and falls back to them; for an administrator this is the
   * saved copy of what `themes` edits.
   */
  org: OrgCodeThemes;
  /**
   * The theme for each scheme, as `org:<id>` or `own:<id>`: a person's
   * pick, or the organization's default. Null follows the organization's
   * default (a person) or the built-in theme (an administrator).
   */
  picks: Picks;
  saved: { themes: CodeTheme[]; picks: Picks };
  /** The theme whose name and colours are open, by id in `themes`. */
  editing: string | null;
  status: 'idle' | 'saving' | 'saved' | 'failed';
  error: string | null;
}

export type ThemeEditorAction =
  | { type: 'picked'; scheme: CodeScheme; ref: string | null }
  /** A new theme for a scheme, starting from the colours that scheme is drawn in now. */
  | { type: 'added'; id: string; scheme: CodeScheme }
  | { type: 'opened'; id: string }
  | { type: 'closed' }
  | { type: 'renamed'; id: string; name: string }
  | { type: 'recolored'; id: string; role: CodeColorRole; color: string }
  | { type: 'removed'; id: string }
  | { type: 'saveStarted' }
  | { type: 'saveSucceeded' }
  | { type: 'saveFailed'; error: string };

export type ThemeEditorInit =
  | { owner: 'person'; person: PersonCodeThemes; org: OrgCodeThemes }
  | { owner: 'org'; org: OrgCodeThemes };

export function initThemeEditor(init: ThemeEditorInit): ThemeEditorState {
  const themes = init.owner === 'person' ? init.person.codeThemes : init.org.themes;
  const picks: Picks =
    init.owner === 'person'
      ? { light: init.person.lightCodeTheme, dark: init.person.darkCodeTheme }
      : {
          light: init.org.light === null ? null : codeThemeRef('org', init.org.light),
          dark: init.org.dark === null ? null : codeThemeRef('org', init.org.dark),
        };
  return {
    owner: init.owner,
    themes,
    org: init.org,
    picks,
    saved: { themes, picks },
    editing: null,
    status: 'idle',
    error: null,
  };
}

/** How this screen's own themes are named in a pick. */
function ownSource(owner: ThemeOwner): 'org' | 'own' {
  return owner === 'org' ? 'org' : 'own';
}

/** The organization's side as the screen has it now: an administrator's edits count at once. */
function orgNow(state: ThemeEditorState): OrgCodeThemes {
  if (state.owner === 'person') return state.org;
  const id = (ref: string | null) => (ref === null ? null : ref.slice(ref.indexOf(':') + 1));
  return { themes: state.themes, light: id(state.picks.light), dark: id(state.picks.dark) };
}

/** The theme a scheme is drawn in, with what is on screen now: what the sample shows. */
export function themeFor(state: ThemeEditorState, scheme: CodeScheme): CodeTheme {
  const org = orgNow(state);
  if (state.owner === 'org') return orgCodeTheme(scheme, org);
  return (
    findCodeTheme(state.picks[scheme], scheme, { codeThemes: state.themes }, org) ??
    orgCodeTheme(scheme, org)
  );
}

/** A name no theme of the list has yet: "Light theme", "Light theme 2", … */
function freshName(themes: CodeTheme[], scheme: CodeScheme): string {
  const base = scheme === 'light' ? 'Light theme' : 'Dark theme';
  const taken = new Set(themes.map((theme) => theme.name.trim().toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  for (let number = 2; ; number++) {
    const name = `${base} ${number}`;
    if (!taken.has(name.toLowerCase())) return name;
  }
}

function changeTheme(
  state: ThemeEditorState,
  id: string,
  change: (theme: CodeTheme) => CodeTheme
): ThemeEditorState {
  if (!state.themes.some((theme) => theme.id === id)) return state;
  return {
    ...state,
    themes: state.themes.map((theme) => (theme.id === id ? change(theme) : theme)),
    status: 'idle',
    error: null,
  };
}

export function themeEditorReducer(
  state: ThemeEditorState,
  action: ThemeEditorAction
): ThemeEditorState {
  switch (action.type) {
    case 'picked':
      return {
        ...state,
        picks: { ...state.picks, [action.scheme]: action.ref },
        status: 'idle',
        error: null,
      };
    case 'added': {
      if (!canAddTheme(state) || state.themes.some((theme) => theme.id === action.id)) return state;
      const theme: CodeTheme = {
        id: action.id,
        name: freshName(state.themes, action.scheme),
        scheme: action.scheme,
        colors: { ...themeFor(state, action.scheme).colors },
      };
      return {
        ...state,
        themes: [...state.themes, theme],
        // A person who makes a theme means to use it; an administrator
        // adds to the list without changing everyone's default.
        picks:
          state.owner === 'person'
            ? { ...state.picks, [action.scheme]: codeThemeRef('own', action.id) }
            : state.picks,
        editing: action.id,
        status: 'idle',
        error: null,
      };
    }
    case 'opened':
      return state.themes.some((theme) => theme.id === action.id)
        ? { ...state, editing: action.id }
        : state;
    case 'closed':
      return { ...state, editing: null };
    case 'renamed':
      return changeTheme(state, action.id, (theme) => ({
        ...theme,
        name: action.name.slice(0, MAX_CODE_THEME_NAME),
      }));
    case 'recolored':
      if (!isHexColor(action.color)) return state;
      return changeTheme(state, action.id, (theme) => ({
        ...theme,
        colors: { ...theme.colors, [action.role]: action.color.toLowerCase() },
      }));
    case 'removed': {
      if (!state.themes.some((theme) => theme.id === action.id)) return state;
      const ref = codeThemeRef(ownSource(state.owner), action.id);
      // A scheme that was drawn in the deleted theme goes back to its default.
      const unpick = (pick: string | null) => (pick === ref ? null : pick);
      return {
        ...state,
        themes: state.themes.filter((theme) => theme.id !== action.id),
        picks: { light: unpick(state.picks.light), dark: unpick(state.picks.dark) },
        editing: state.editing === action.id ? null : state.editing,
        status: 'idle',
        error: null,
      };
    }
    case 'saveStarted':
      return canSaveThemes(state) ? { ...state, status: 'saving', error: null } : state;
    case 'saveSucceeded':
      return {
        ...state,
        // The names go to the server trimmed; the screen shows what was kept.
        themes: trimmed(state.themes),
        saved: { themes: trimmed(state.themes), picks: state.picks },
        org:
          state.owner === 'org' ? orgNow({ ...state, themes: trimmed(state.themes) }) : state.org,
        status: 'saved',
        error: null,
      };
    case 'saveFailed':
      return { ...state, status: 'failed', error: action.error };
  }
}

function trimmed(themes: CodeTheme[]): CodeTheme[] {
  return themes.map((theme) => ({ ...theme, name: theme.name.trim() }));
}

export function canAddTheme(state: ThemeEditorState): boolean {
  return state.themes.length < MAX_CODE_THEMES;
}

/** Why the list cannot be saved as it stands, in the screen's words; null when it can. */
export function themesProblem(state: ThemeEditorState): string | null {
  const names = state.themes.map((theme) => theme.name.trim().toLowerCase());
  if (names.some((name) => name === '')) return 'Every theme needs a name.';
  if (new Set(names).size !== names.length) return 'Two themes have the same name.';
  return null;
}

function sameThemes(a: CodeTheme[], b: CodeTheme[]): boolean {
  return (
    a.length === b.length &&
    a.every((theme, index) => {
      const other = b[index];
      return (
        theme.id === other.id &&
        theme.name.trim() === other.name.trim() &&
        theme.scheme === other.scheme &&
        CODE_COLOR_ROLES.every((role) => theme.colors[role.id] === other.colors[role.id])
      );
    })
  );
}

export function themesDirty(state: ThemeEditorState): boolean {
  return (
    state.picks.light !== state.saved.picks.light ||
    state.picks.dark !== state.saved.picks.dark ||
    !sameThemes(state.themes, state.saved.themes)
  );
}

export function canSaveThemes(state: ThemeEditorState): boolean {
  return state.status !== 'saving' && themesDirty(state) && themesProblem(state) === null;
}

export interface ThemeOption {
  /** What picking it stores; null is the fallback. */
  ref: string | null;
  label: string;
}

/**
 * What a scheme's select offers, in order: the fallback, then this
 * screen's own themes for the scheme, then (for a person) the
 * organization's.
 */
export function themeOptions(state: ThemeEditorState, scheme: CodeScheme): ThemeOption[] {
  const own = state.themes
    .filter((theme) => theme.scheme === scheme)
    .map((theme) => ({
      ref: codeThemeRef(ownSource(state.owner), theme.id),
      label: theme.name.trim() || 'Untitled',
    }));
  if (state.owner === 'org') {
    return [{ ref: null, label: `Built-in (${BUILT_IN_CODE_THEMES[scheme].name})` }, ...own];
  }
  const fallback = orgCodeTheme(scheme, state.org);
  return [
    { ref: null, label: `Organization default (${fallback.name})` },
    ...own.map((option) => ({ ...option, label: `${option.label} (yours)` })),
    ...state.org.themes
      .filter((theme) => theme.scheme === scheme)
      .map((theme) => ({ ref: codeThemeRef('org', theme.id), label: theme.name })),
  ];
}

/** The pick a scheme's select shows: the stored one while its theme is still offered. */
export function pickedOption(state: ThemeEditorState, scheme: CodeScheme): string | null {
  const pick = state.picks[scheme];
  return themeOptions(state, scheme).some((option) => option.ref === pick) ? pick : null;
}

/** What Save sends: a preferences patch for a person, the whole setting for the organization. */
export function themesRequest(state: ThemeEditorState): {
  url: string;
  method: 'PATCH' | 'PUT';
  body: unknown;
} {
  const themes = trimmed(state.themes);
  if (state.owner === 'person') {
    return {
      url: '/api/preferences',
      method: 'PATCH',
      body: {
        theme: {
          codeThemes: themes,
          lightCodeTheme: pickedOption(state, 'light'),
          darkCodeTheme: pickedOption(state, 'dark'),
        },
      },
    };
  }
  const org = orgNow({ ...state, themes });
  return {
    url: '/api/admin/code-themes',
    method: 'PUT',
    body: {
      themes,
      light: pickedOption(state, 'light') === null ? null : org.light,
      dark: pickedOption(state, 'dark') === null ? null : org.dark,
    },
  };
}

/** The page a scheme's code sits on: what a colour has to be read against. */
export const CODE_BACKGROUND: Record<CodeScheme, string> = { light: '#f3f4f6', dark: '#1f2937' };

function luminance(hex: string): number {
  const channel = (at: number) => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

/** WCAG contrast of two `#rrggbb` colours, 1 to 21. */
export function contrast(a: string, b: string): number {
  const [light, dark] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (light + 0.05) / (dark + 0.05);
}

/** Under this, text is hard to make out against its page (WCAG's floor for large text). */
const READABLE = 3;

/** The roles of a theme too faint to read on its scheme's page: a warning, never a refusal. */
export function faintRoles(theme: CodeTheme): CodeColorRole[] {
  return CODE_COLOR_ROLES.filter(
    (role) => contrast(theme.colors[role.id], CODE_BACKGROUND[theme.scheme]) < READABLE
  ).map((role) => role.id);
}
