/**
 * invariant: one screen for two owners. A person's pick is their own; an
 * administrator's pick is the organization's default for each scheme.
 *
 * invariant: a theme is a VS Code colour theme and nothing here edits one.
 * A custom theme is a theme file, imported whole.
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

export interface EditorRule {
  /** invariant: the row's own handle; never saved. */
  id: string;
  /** example: `.sql, .ddl`, as typed. */
  text: string;
  /** invariant: a pick for each scheme; null draws the usual theme. */
  light: string | null;
  dark: string | null;
}

export interface ThemeEditorState {
  owner: ThemeOwner;
  /** invariant: the person's own, or the organization's. */
  themes: ImportedCodeTheme[];
  /**
   * invariant: as last read. A person is offered them and falls back to
   * them; for an administrator this is the saved copy of what the screen
   * edits.
   */
  org: OrgCodeThemes;
  /**
   * invariant: a pick is `builtin:<id>`, `org:<id>` or `own:<id>`. Null
   * follows the organization's default (a person) or the app's (an
   * administrator).
   */
  picks: Picks;
  rules: EditorRule[];
  saved: { themes: ImportedCodeTheme[]; picks: Picks; rules: EditorRule[] };
  importError: string | null;
  status: 'idle' | 'saving' | 'saved' | 'failed';
  error: string | null;
}

export type ThemeEditorAction =
  | { type: 'picked'; scheme: CodeScheme; ref: string | null }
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

/** example: `.sql, .ddl`. */
function extensionsText(extensions: readonly string[]): string {
  return extensions.map((extension) => `.${extension}`).join(', ');
}

function ownSource(owner: ThemeOwner): 'org' | 'own' {
  return owner === 'org' ? 'org' : 'own';
}

/** why: an administrator's edits count at once, before they are saved. */
function orgNow(state: ThemeEditorState): OrgCodeThemes {
  if (state.owner === 'person') return state.org;
  return {
    themes: state.themes,
    light: pickedOption(state, 'light'),
    dark: pickedOption(state, 'dark'),
    byExtension: rulesToSave(state),
  };
}

/** invariant: a rule is stored with a theme only while that theme is still offered. */
function rulesToSave(state: ThemeEditorState): CodeThemeRule[] {
  return state.rules.map((rule) => ({
    extensions: splitCodeExtensions(rule.text).extensions,
    light: rulePick(state, rule, 'light'),
    dark: rulePick(state, rule, 'dark'),
  }));
}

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

function themeName(state: ThemeEditorState, ref: string): string {
  const parts = splitCodeThemeRef(ref);
  if (parts?.source === 'builtin') return builtinCodeTheme(parts.id)?.name ?? parts.id;
  const list =
    parts?.source === 'org' ? orgNow(state).themes : state.owner === 'person' ? state.themes : [];
  return list.find((theme) => theme.id === parts?.id)?.name ?? 'a theme that is gone';
}

/** example: "Dracula", then "Dracula 2". */
function freshName(themes: ImportedCodeTheme[], name: string): string {
  const taken = new Set(themes.map((theme) => theme.name.toLowerCase()));
  if (!taken.has(name.toLowerCase())) return name;
  for (let number = 2; ; number++) {
    const numbered = `${name.slice(0, MAX_CODE_THEME_NAME - 4)} ${number}`;
    if (!taken.has(numbered.toLowerCase())) return numbered;
  }
}

/** example: `dracula-color-theme.json` is `dracula-color-theme`. */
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
        // why: a person who imports a theme means to use it; an administrator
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
      // invariant: a scheme that was drawn in the removed theme goes back to its default.
      const unpick = (pick: string | null) => (pick === ref ? null : pick);
      return {
        ...state,
        themes: state.themes.filter((theme) => theme.id !== action.id),
        picks: { light: unpick(state.picks.light), dark: unpick(state.picks.dark) },
        // invariant: a rule that named the removed theme draws that scheme in the usual theme.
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
      // why: the boxes show the extensions as they were kept: `SQL .ddl` is `.sql, .ddl`.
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

/** why: an imported theme never changes under its id, so two lists are the same when their ids are. */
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
  /** invariant: what picking it stores; null is the fallback. */
  ref: string | null;
  label: string;
}

export interface ThemeOptionGroup {
  /** invariant: null for the fallback, which stands alone above the groups. */
  label: string | null;
  options: ThemeOption[];
}

/**
 * invariant: the order is the fallback, the themes this screen imported
 * for the scheme, the organization's (for a person), then the predefined
 * themes for the scheme.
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

/** invariant: the stored pick shows only while its theme is still offered. */
export function pickedOption(state: ThemeEditorState, scheme: CodeScheme): string | null {
  const pick = state.picks[scheme];
  return offered(themeOptions(state, scheme), pick) ? pick : null;
}

export function ruleOptions(state: ThemeEditorState, scheme: CodeScheme): ThemeOptionGroup[] {
  return [
    { label: null, options: [{ ref: null, label: 'The usual theme' }] },
    ...themeOptions(state, scheme).slice(1),
  ];
}

/** invariant: the stored theme shows only while it is still offered. */
export function rulePick(
  state: ThemeEditorState,
  rule: EditorRule,
  scheme: CodeScheme
): string | null {
  return offered(ruleOptions(state, scheme), rule[scheme]) ? rule[scheme] : null;
}

export function themeUse(state: ThemeEditorState, theme: ImportedCodeTheme): string | null {
  const ref = codeThemeRef(ownSource(state.owner), theme.id);
  const usual = state.picks[theme.scheme] === ref;
  const rules = state.rules.filter((rule) => rule[theme.scheme] === ref).length;
  if (usual) return state.owner === 'org' ? 'The default' : 'In use';
  if (rules > 0) return rules === 1 ? 'In a rule' : `In ${rules} rules`;
  return null;
}

/**
 * invariant: the organization's rules apply to every extension the
 * person's own rules do not name.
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

/** invariant: a preferences patch for a person, the whole setting for the organization. */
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
