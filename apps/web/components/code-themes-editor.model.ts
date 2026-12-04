/**
 * The code themes editor (code-themes-editor.tsx), as a reducer: one
 * screen for two owners. A person picks the theme code is drawn in on a
 * light page and on a dark one, from the organization's themes and their
 * own, and makes, edits and deletes their own (Preferences › Code projects, under Appearance).
 * An administrator does the same with the organization's list, where the
 * pick is the organization's default for each scheme (Settings ›
 * General). Either may also give files of some extensions a theme of
 * their own: rules, each a box of extensions and a theme for each scheme.
 * What a theme is, and how a pick is resolved, is
 * @renkei/user-prefs' code-themes.ts; this file is what the screen may do
 * and what Save sends.
 */

import {
  BUILT_IN_CODE_THEMES,
  CODE_COLOR_ROLES,
  CODE_SCHEMES,
  MAX_CODE_THEMES,
  MAX_CODE_THEME_NAME,
  MAX_CODE_THEME_RULES,
  MAX_RULE_EXTENSIONS,
  codeThemeRef,
  findCodeTheme,
  isHexColor,
  orgCodeTheme,
  splitCodeExtensions,
  type CodeColorRole,
  type CodeScheme,
  type CodeTheme,
  type CodeThemeRule,
  type OrgCodeThemes,
  type PersonCodeThemes,
} from '@renkei/user-prefs/prefs';

export type ThemeOwner = 'person' | 'org';

type Picks = Record<CodeScheme, string | null>;

/** A rule by extension as the screen holds it. */
export interface EditorRule {
  /** The row's own handle; never saved. */
  id: string;
  /** The extensions box as typed: `.sql, .ddl`. */
  text: string;
  /** The theme for each scheme, as `org:<id>` or `own:<id>`; null draws the usual theme. */
  light: string | null;
  dark: string | null;
}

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
  /** A different theme for files of some extensions. */
  rules: EditorRule[];
  saved: { themes: CodeTheme[]; picks: Picks; rules: EditorRule[] };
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
  | { type: 'ruleAdded'; id: string }
  | { type: 'ruleExtensionsTyped'; id: string; text: string }
  | { type: 'rulePicked'; id: string; scheme: CodeScheme; ref: string | null }
  | { type: 'ruleRemoved'; id: string }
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
  const stored = init.owner === 'person' ? init.person.codeThemeRules : init.org.byExtension;
  const ref = (theme: string | null) =>
    theme === null || init.owner === 'person' ? theme : codeThemeRef('org', theme);
  const rules = stored.map((rule, index) => ({
    id: `saved-${index}`,
    text: extensionsText(rule.extensions),
    light: ref(rule.light),
    dark: ref(rule.dark),
  }));
  return {
    owner: init.owner,
    themes,
    org: init.org,
    picks,
    rules,
    saved: { themes, picks, rules },
    editing: null,
    status: 'idle',
    error: null,
  };
}

/** Extensions as the box shows them: `.sql, .ddl`. */
function extensionsText(extensions: readonly string[]): string {
  return extensions.map((extension) => `.${extension}`).join(', ');
}

/** How this screen's own themes are named in a pick. */
function ownSource(owner: ThemeOwner): 'org' | 'own' {
  return owner === 'org' ? 'org' : 'own';
}

/** The organization's side as the screen has it now: an administrator's edits count at once. */
function orgNow(state: ThemeEditorState): OrgCodeThemes {
  if (state.owner === 'person') return state.org;
  return {
    themes: state.themes,
    light: themeId(state.picks.light),
    dark: themeId(state.picks.dark),
    byExtension: rulesToSave(state),
  };
}

/** A pick's theme id: `org:dusk` is `dusk`. */
function themeId(ref: string | null): string | null {
  return ref === null ? null : ref.slice(ref.indexOf(':') + 1);
}

/**
 * The rules as they are stored: the extensions each box names, and each
 * theme while it is still offered — as a pick for a person, by id for the
 * organization.
 */
function rulesToSave(state: ThemeEditorState): CodeThemeRule[] {
  return state.rules.map((rule) => {
    const theme = (scheme: CodeScheme) => {
      const ref = rulePick(state, rule, scheme);
      return state.owner === 'org' ? themeId(ref) : ref;
    };
    return {
      extensions: splitCodeExtensions(rule.text).extensions,
      light: theme('light'),
      dark: theme('dark'),
    };
  });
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

function changeRule(
  state: ThemeEditorState,
  id: string,
  change: (rule: EditorRule) => EditorRule
): ThemeEditorState {
  if (!state.rules.some((rule) => rule.id === id)) return state;
  return {
    ...state,
    rules: state.rules.map((rule) => (rule.id === id ? change(rule) : rule)),
    status: 'idle',
    error: null,
  };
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
        // And a rule that named it draws that scheme in the usual theme.
        rules: state.rules.map((rule) => ({
          ...rule,
          light: unpick(rule.light),
          dark: unpick(rule.dark),
        })),
        editing: state.editing === action.id ? null : state.editing,
        status: 'idle',
        error: null,
      };
    }
    case 'ruleAdded':
      if (!canAddRule(state) || state.rules.some((rule) => rule.id === action.id)) return state;
      return {
        ...state,
        rules: [...state.rules, { id: action.id, text: '', light: null, dark: null }],
        status: 'idle',
        error: null,
      };
    case 'ruleExtensionsTyped':
      return changeRule(state, action.id, (rule) => ({ ...rule, text: action.text }));
    case 'rulePicked':
      return changeRule(state, action.id, (rule) => ({ ...rule, [action.scheme]: action.ref }));
    case 'ruleRemoved':
      return {
        ...state,
        rules: state.rules.filter((rule) => rule.id !== action.id),
        status: 'idle',
        error: null,
      };
    case 'saveStarted':
      return canSaveThemes(state) ? { ...state, status: 'saving', error: null } : state;
    case 'saveSucceeded': {
      // The boxes show the extensions as they were kept: `SQL .ddl` is `.sql, .ddl`.
      const rules = state.rules.map((rule) => ({
        ...rule,
        text: extensionsText(splitCodeExtensions(rule.text).extensions),
      }));
      return {
        ...state,
        // The names go to the server trimmed; the screen shows what was kept.
        themes: trimmed(state.themes),
        rules,
        saved: { themes: trimmed(state.themes), picks: state.picks, rules },
        org:
          state.owner === 'org' ? orgNow({ ...state, themes: trimmed(state.themes) }) : state.org,
        status: 'saved',
        error: null,
      };
    }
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
  return rulesProblem(state);
}

export function canAddRule(state: ThemeEditorState): boolean {
  return state.rules.length < MAX_CODE_THEME_RULES;
}

/** Why the rules by extension cannot be saved as they stand; null when they can. */
function rulesProblem(state: ThemeEditorState): string | null {
  const taken = new Set<string>();
  for (const rule of state.rules) {
    const { extensions, refused } = splitCodeExtensions(rule.text);
    if (refused.length > 0) return `“${refused[0]}” is not a file extension.`;
    if (extensions.length === 0) return 'Every rule needs at least one file extension.';
    if (extensions.length > MAX_RULE_EXTENSIONS) {
      return `A rule holds at most ${MAX_RULE_EXTENSIONS} extensions.`;
    }
    for (const extension of extensions) {
      if (taken.has(extension)) return `.${extension} is in two rules.`;
      taken.add(extension);
    }
  }
  return null;
}

function sameRules(a: CodeThemeRule[], b: CodeThemeRule[]): boolean {
  return (
    a.length === b.length &&
    a.every((rule, index) => {
      const other = b[index];
      return (
        rule.light === other.light &&
        rule.dark === other.dark &&
        rule.extensions.join(' ') === other.extensions.join(' ')
      );
    })
  );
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
    !sameThemes(state.themes, state.saved.themes) ||
    !sameRules(rulesToSave(state), rulesToSave({ ...state, rules: state.saved.rules }))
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

/**
 * What a rule's select offers for a scheme: the usual theme first, then
 * the themes a pick is offered.
 */
export function ruleOptions(state: ThemeEditorState, scheme: CodeScheme): ThemeOption[] {
  return [{ ref: null, label: 'The usual theme' }, ...themeOptions(state, scheme).slice(1)];
}

/** The theme a rule's select shows: the stored one while it is still offered. */
export function rulePick(
  state: ThemeEditorState,
  rule: EditorRule,
  scheme: CodeScheme
): string | null {
  return ruleOptions(state, scheme).some((option) => option.ref === rule[scheme])
    ? rule[scheme]
    : null;
}

/**
 * The organization's rules, said to a person in a line each: they apply
 * to every extension the person's own rules do not name.
 */
export function orgRuleLines(state: ThemeEditorState): string[] {
  if (state.owner !== 'person') return [];
  const name = (id: string | null, scheme: CodeScheme) =>
    state.org.themes.find((theme) => theme.id === id && theme.scheme === scheme)?.name ?? null;
  return state.org.byExtension.flatMap((rule) => {
    const parts = CODE_SCHEMES.flatMap((scheme) => {
      const theme = name(rule[scheme], scheme);
      return theme === null ? [] : [`${theme} on ${scheme} pages`];
    });
    return parts.length === 0 ? [] : [`${extensionsText(rule.extensions)}: ${parts.join(', ')}`];
  });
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
          codeThemeRules: rulesToSave({ ...state, themes }),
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
      byExtension: org.byExtension,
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
