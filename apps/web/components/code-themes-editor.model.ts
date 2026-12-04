/**
 * The code themes screen (code-themes-editor.tsx), as a reducer: one
 * screen for two owners. A person picks the theme code is drawn in on a
 * light page and on a dark one — a predefined theme, one the organization
 * imported, or one they imported themselves — and imports and removes
 * their own (Preferences › Code projects, under Appearance). An
 * administrator does the same with the organization's list, where the
 * pick is the organization's default for each scheme (Settings ›
 * General). Either may also give files of some extensions a theme of
 * their own: rules, each a box of extensions and a theme for each scheme.
 *
 * A theme is a VS Code colour theme and nothing here edits one: a custom
 * theme is a theme file, imported whole. What a theme is, how a file is
 * read and how a pick is resolved is @renkei/user-prefs' code-themes.ts;
 * this file is what the screen may do and what Save sends.
 */

import {
  CODE_SCHEMES,
  DEFAULT_CODE_THEME,
  MAX_CODE_THEMES,
  MAX_CODE_THEME_NAME,
  MAX_CODE_THEME_RULES,
  MAX_RULE_EXTENSIONS,
  codeThemeRef,
  pageCodeThemes,
  readVsCodeThemeFile,
  splitCodeExtensions,
  splitCodeThemeRef,
  type CodeScheme,
  type CodeThemeRule,
  type ImportedCodeTheme,
  type OrgCodeThemes,
  type PageCodeThemes,
  type PersonCodeThemes,
} from '@renkei/user-prefs/prefs';
import { BUILTIN_CODE_THEMES, builtinCodeTheme } from '@/lib/code-highlight/catalog';

export type ThemeOwner = 'person' | 'org';

type Picks = Record<CodeScheme, string | null>;

/** A rule by extension as the screen holds it. */
export interface EditorRule {
  /** The row's own handle; never saved. */
  id: string;
  /** The extensions box as typed: `.sql, .ddl`. */
  text: string;
  /** The theme for each scheme, as a pick; null draws the usual theme. */
  light: string | null;
  dark: string | null;
}

export interface ThemeEditorState {
  owner: ThemeOwner;
  /** The imported themes this screen keeps: the person's own, or the organization's. */
  themes: ImportedCodeTheme[];
  /**
   * The organization's themes and defaults as last read. A person is
   * offered them and falls back to them; for an administrator this is the
   * saved copy of what the screen edits.
   */
  org: OrgCodeThemes;
  /**
   * The theme for each scheme, as a pick (`builtin:<id>`, `org:<id>`,
   * `own:<id>`): a person's, or the organization's default. Null follows
   * the organization's default (a person) or the app's (an administrator).
   */
  picks: Picks;
  /** A different theme for files of some extensions. */
  rules: EditorRule[];
  saved: { themes: ImportedCodeTheme[]; picks: Picks; rules: EditorRule[] };
  /** Why the last file chosen was not imported. */
  importError: string | null;
  status: 'idle' | 'saving' | 'saved' | 'failed';
  error: string | null;
}

export type ThemeEditorAction =
  | { type: 'picked'; scheme: CodeScheme; ref: string | null }
  /** A theme file was chosen: its text, its name, and an id for the theme it becomes. */
  | { type: 'fileChosen'; id: string; fileName: string; text: string }
  | { type: 'fileUnreadable'; fileName: string }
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
      : { light: init.org.light, dark: init.org.dark };
  const stored = init.owner === 'person' ? init.person.codeThemeRules : init.org.byExtension;
  const rules = stored.map((rule, index) => ({
    id: `saved-${index}`,
    text: extensionsText(rule.extensions),
    light: rule.light,
    dark: rule.dark,
  }));
  return {
    owner: init.owner,
    themes,
    org: init.org,
    picks,
    rules,
    saved: { themes, picks, rules },
    importError: null,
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
    light: pickedOption(state, 'light'),
    dark: pickedOption(state, 'dark'),
    byExtension: rulesToSave(state),
  };
}

/** The rules as they are stored: the extensions each box names, and each theme while it is still offered. */
function rulesToSave(state: ThemeEditorState): CodeThemeRule[] {
  return state.rules.map((rule) => ({
    extensions: splitCodeExtensions(rule.text).extensions,
    light: rulePick(state, rule, 'light'),
    dark: rulePick(state, rule, 'dark'),
  }));
}

/**
 * The themes code would be drawn in with what is on screen now, saved or
 * not: what the samples show.
 */
export function previewThemes(state: ThemeEditorState): PageCodeThemes {
  const person: PersonCodeThemes =
    state.owner === 'person'
      ? {
          codeThemes: state.themes,
          lightCodeTheme: pickedOption(state, 'light'),
          darkCodeTheme: pickedOption(state, 'dark'),
          codeThemeRules: rulesToSave(state),
        }
      : { codeThemes: [], lightCodeTheme: null, darkCodeTheme: null, codeThemeRules: [] };
  return pageCodeThemes(person, orgNow(state));
}

/** What a pick is called: the theme's name, wherever it is kept. */
function themeName(state: ThemeEditorState, ref: string): string {
  const parts = splitCodeThemeRef(ref);
  if (parts?.source === 'builtin') return builtinCodeTheme(parts.id)?.name ?? parts.id;
  const list =
    parts?.source === 'org' ? orgNow(state).themes : state.owner === 'person' ? state.themes : [];
  return list.find((theme) => theme.id === parts?.id)?.name ?? 'a theme that is gone';
}

/** A name no theme of the list has yet: "Dracula", "Dracula 2", … */
function freshName(themes: ImportedCodeTheme[], name: string): string {
  const taken = new Set(themes.map((theme) => theme.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let number = 2; ; number++) {
    const numbered = `${name.slice(0, MAX_CODE_THEME_NAME - 4)} ${number}`;
    if (!taken.has(numbered.toLowerCase())) return numbered;
  }
}

/** A file's name without its extensions: `dracula-color-theme.json` is `dracula-color-theme`. */
function baseName(fileName: string): string {
  return fileName.replace(/(\.jsonc?|\.json5|\.tmTheme)+$/i, '').trim();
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
    case 'fileChosen': {
      if (state.themes.some((theme) => theme.id === action.id)) return state;
      if (!canImportTheme(state)) {
        return {
          ...state,
          importError: `At most ${MAX_CODE_THEMES} imported themes. Remove one first.`,
        };
      }
      const read = readVsCodeThemeFile(action.text, baseName(action.fileName));
      if (!read.ok) return { ...state, importError: read.error };
      const theme: ImportedCodeTheme = {
        id: action.id,
        name: freshName(state.themes, read.name),
        scheme: read.scheme,
        theme: read.theme,
      };
      return {
        ...state,
        themes: [...state.themes, theme],
        // A person who imports a theme means to use it; an administrator
        // adds to the list without changing everyone's default.
        picks:
          state.owner === 'person'
            ? { ...state.picks, [theme.scheme]: codeThemeRef('own', theme.id) }
            : state.picks,
        importError: null,
        status: 'idle',
        error: null,
      };
    }
    case 'fileUnreadable':
      return { ...state, importError: `${action.fileName} could not be read.` };
    case 'removed': {
      if (!state.themes.some((theme) => theme.id === action.id)) return state;
      const ref = codeThemeRef(ownSource(state.owner), action.id);
      // A scheme that was drawn in the removed theme goes back to its default.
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
        rules,
        saved: { themes: state.themes, picks: state.picks, rules },
        org: orgNow(state),
        status: 'saved',
        error: null,
      };
    }
    case 'saveFailed':
      return { ...state, status: 'failed', error: action.error };
  }
}

export function canImportTheme(state: ThemeEditorState): boolean {
  return state.themes.length < MAX_CODE_THEMES;
}

export function canAddRule(state: ThemeEditorState): boolean {
  return state.rules.length < MAX_CODE_THEME_RULES;
}

/** Why the screen cannot be saved as it stands, in its own words; null when it can. */
export function themesProblem(state: ThemeEditorState): string | null {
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

/** An imported theme never changes under its id, so two lists are the same when their ids are. */
function sameThemes(a: ImportedCodeTheme[], b: ImportedCodeTheme[]): boolean {
  return a.length === b.length && a.every((theme, index) => theme.id === b[index].id);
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

/** Options under one heading of a select. */
export interface ThemeOptionGroup {
  /** Null for the fallback, which stands alone above the groups. */
  label: string | null;
  options: ThemeOption[];
}

/**
 * What a scheme's select offers, in order: the fallback, the themes this
 * screen imported for the scheme, the organization's (for a person), then
 * the predefined themes for the scheme.
 */
export function themeOptions(state: ThemeEditorState, scheme: CodeScheme): ThemeOptionGroup[] {
  const imported = state.themes
    .filter((theme) => theme.scheme === scheme)
    .map((theme) => ({ ref: codeThemeRef(ownSource(state.owner), theme.id), label: theme.name }));
  const shared =
    state.owner === 'person'
      ? state.org.themes
          .filter((theme) => theme.scheme === scheme)
          .map((theme) => ({ ref: codeThemeRef('org', theme.id), label: theme.name }))
      : [];
  const fallback =
    state.owner === 'person'
      ? `Organization default (${themeName(state, state.org[scheme] ?? DEFAULT_CODE_THEME[scheme])})`
      : `App default (${themeName(state, DEFAULT_CODE_THEME[scheme])})`;
  return [
    { label: null, options: [{ ref: null, label: fallback }] },
    { label: state.owner === 'person' ? 'Imported by you' : 'Imported', options: imported },
    { label: 'From your organization', options: shared },
    {
      label: 'Predefined',
      options: BUILTIN_CODE_THEMES.filter((theme) => theme.scheme === scheme).map((theme) => ({
        ref: codeThemeRef('builtin', theme.id),
        label: theme.name,
      })),
    },
  ].filter((group) => group.options.length > 0);
}

function offered(groups: ThemeOptionGroup[], ref: string | null): boolean {
  return groups.some((group) => group.options.some((option) => option.ref === ref));
}

/** The pick a scheme's select shows: the stored one while its theme is still offered. */
export function pickedOption(state: ThemeEditorState, scheme: CodeScheme): string | null {
  const pick = state.picks[scheme];
  return offered(themeOptions(state, scheme), pick) ? pick : null;
}

/**
 * What a rule's select offers for a scheme: the usual theme first, then
 * the themes a pick is offered.
 */
export function ruleOptions(state: ThemeEditorState, scheme: CodeScheme): ThemeOptionGroup[] {
  return [
    { label: null, options: [{ ref: null, label: 'The usual theme' }] },
    ...themeOptions(state, scheme).slice(1),
  ];
}

/** The theme a rule's select shows: the stored one while it is still offered. */
export function rulePick(
  state: ThemeEditorState,
  rule: EditorRule,
  scheme: CodeScheme
): string | null {
  return offered(ruleOptions(state, scheme), rule[scheme]) ? rule[scheme] : null;
}

/** Where an imported theme is in use, said in a few words; null when it is not. */
export function themeUse(state: ThemeEditorState, theme: ImportedCodeTheme): string | null {
  const ref = codeThemeRef(ownSource(state.owner), theme.id);
  const usual = state.picks[theme.scheme] === ref;
  const rules = state.rules.filter((rule) => rule[theme.scheme] === ref).length;
  if (usual) return state.owner === 'org' ? 'The default' : 'In use';
  if (rules > 0) return rules === 1 ? 'In a rule' : `In ${rules} rules`;
  return null;
}

/**
 * The organization's rules, said to a person in a line each: they apply
 * to every extension the person's own rules do not name.
 */
export function orgRuleLines(state: ThemeEditorState): string[] {
  if (state.owner !== 'person') return [];
  return state.org.byExtension.flatMap((rule) => {
    const parts = CODE_SCHEMES.flatMap((scheme) => {
      const ref = rule[scheme];
      return ref === null ? [] : [`${themeName(state, ref)} on ${scheme} pages`];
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
  if (state.owner === 'person') {
    return {
      url: '/api/preferences',
      method: 'PATCH',
      body: {
        theme: {
          codeThemes: state.themes,
          lightCodeTheme: pickedOption(state, 'light'),
          darkCodeTheme: pickedOption(state, 'dark'),
          codeThemeRules: rulesToSave(state),
        },
      },
    };
  }
  return { url: '/api/admin/code-themes', method: 'PUT', body: orgNow(state) };
}
