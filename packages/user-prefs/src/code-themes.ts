/**
 * Code themes: the colours source code is drawn in, everywhere the app
 * draws it — a reply's fenced blocks, the tool-call panes, the code pane's
 * editor. Pure, like prefs.ts: the browser renders from it, the server
 * checks a save with it, and a test needs no database.
 *
 * A theme is a name and one colour for each role below, made for one
 * scheme: a light theme is offered where the page is light, a dark theme
 * where it is dark, and a person picks one of each. Themes are data, not
 * code. The organization keeps a list its administrators edit, with a
 * default for each scheme (the `code_themes` setting, seeded by migration
 * 209 with the two themes the app always had); a person keeps themes of
 * their own beside it (`ThemePrefs.codeThemes`) and may pick from either.
 * What is drawn is the person's pick, else the organization's default,
 * else the built-in theme — the last only when nothing is set or the
 * database cannot be read (`resolveCodeTheme`).
 */

/**
 * What a theme colours, named for what a person sees in the code. Each
 * role is one CSS variable the highlighter's classes read (globals.css)
 * and one colour in the editor's theme (lib/monaco/setup.ts).
 */
export const CODE_COLOR_ROLES = [
  { id: 'comments', label: 'Comments', example: '// a note', cssVar: '--hl-comment' },
  { id: 'keywords', label: 'Keywords', example: 'if, return, import', cssVar: '--hl-keyword' },
  { id: 'types', label: 'Types and classes', example: 'string, Invoice', cssVar: '--hl-type' },
  { id: 'functions', label: 'Functions and tags', example: 'retry(), <div>', cssVar: '--hl-title' },
  { id: 'strings', label: 'Strings', example: '"hello"', cssVar: '--hl-string' },
  { id: 'numbers', label: 'Numbers', example: '42, 3.14', cssVar: '--hl-number' },
  {
    id: 'booleans',
    label: 'Booleans and constants',
    example: 'true, null',
    cssVar: '--hl-boolean',
  },
  { id: 'properties', label: 'Properties and keys', example: '"name": …', cssVar: '--hl-key' },
  {
    id: 'identifiers',
    label: 'Identifiers',
    example: '$total, a parameter',
    cssVar: '--hl-variable',
  },
  {
    id: 'punctuation',
    label: 'Operators and punctuation',
    example: '=> { } ;',
    cssVar: '--hl-punctuation',
  },
  { id: 'additions', label: 'Added lines', example: '+ in a diff', cssVar: '--hl-addition' },
  { id: 'deletions', label: 'Removed lines', example: '- in a diff', cssVar: '--hl-deletion' },
] as const;

export type CodeColorRole = (typeof CODE_COLOR_ROLES)[number]['id'];

/** One colour per role, each `#rrggbb` in lower case. */
export type CodeColors = Record<CodeColorRole, string>;

export type CodeScheme = 'light' | 'dark';
export const CODE_SCHEMES: readonly CodeScheme[] = ['light', 'dark'];

export interface CodeTheme {
  /** Unique within its list (the organization's, or one person's). */
  id: string;
  name: string;
  /** The page it is made for. */
  scheme: CodeScheme;
  colors: CodeColors;
}

/** The organization's themes, and which of them is the default for each scheme. */
export interface OrgCodeThemes {
  themes: CodeTheme[];
  /** A theme's id in `themes`; null draws the built-in theme. */
  light: string | null;
  dark: string | null;
}

/** The part of a person's theme preferences a code theme is resolved from. */
export interface PersonCodeThemes {
  codeThemes: CodeTheme[];
  /** `org:<id>` or `own:<id>`; null follows the organization's default. */
  lightCodeTheme: string | null;
  darkCodeTheme: string | null;
}

export const MAX_CODE_THEMES = 20;
export const MAX_CODE_THEME_NAME = 40;

/**
 * The two themes the app drew before themes were data, and what it draws
 * when nothing else can be read. Migration 209 seeds the organization's
 * list with these, under these ids.
 */
export const BUILT_IN_CODE_THEMES: Record<CodeScheme, CodeTheme> = {
  light: {
    id: 'renkei-light',
    name: 'Renkei Light',
    scheme: 'light',
    colors: {
      comments: '#6b7280',
      keywords: '#7e22ce',
      types: '#0f766e',
      functions: '#1d4ed8',
      strings: '#047857',
      numbers: '#b45309',
      booleans: '#b45309',
      properties: '#0369a1',
      identifiers: '#be123c',
      punctuation: '#6b7280',
      additions: '#047857',
      deletions: '#b91c1c',
    },
  },
  dark: {
    id: 'renkei-dark',
    name: 'Renkei Dark',
    scheme: 'dark',
    colors: {
      comments: '#9ca3af',
      keywords: '#d8b4fe',
      types: '#5eead4',
      functions: '#93c5fd',
      strings: '#6ee7b7',
      numbers: '#fcd34d',
      booleans: '#fcd34d',
      properties: '#7dd3fc',
      identifiers: '#fda4af',
      punctuation: '#9ca3af',
      additions: '#6ee7b7',
      deletions: '#fca5a5',
    },
  },
};

/** What an organization has before anyone changes it: the built-in pair, each its scheme's default. */
export const DEFAULT_ORG_CODE_THEMES: OrgCodeThemes = {
  themes: [BUILT_IN_CODE_THEMES.light, BUILT_IN_CODE_THEMES.dark],
  light: BUILT_IN_CODE_THEMES.light.id,
  dark: BUILT_IN_CODE_THEMES.dark.id,
};

const HEX = /^#[0-9a-f]{6}$/i;
const THEME_ID = /^[a-z0-9][a-z0-9-]{0,39}$/i;
const THEME_REF = /^(org|own):([a-z0-9][a-z0-9-]{0,39})$/i;

/** `#rrggbb`, the one spelling a theme holds: it is written into a stylesheet as it is. */
export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * A stored or sent theme, or null when it is not one. A role with no
 * usable colour takes the built-in theme's for the same scheme, so a
 * theme saved before a role existed still draws whole.
 */
export function parseCodeTheme(raw: unknown): CodeTheme | null {
  if (!isObject(raw)) return null;
  const { id, name, scheme, colors } = raw;
  if (typeof id !== 'string' || !THEME_ID.test(id)) return null;
  if (typeof name !== 'string') return null;
  const trimmed = name.trim().slice(0, MAX_CODE_THEME_NAME);
  if (!trimmed) return null;
  if (scheme !== 'light' && scheme !== 'dark') return null;
  const given = isObject(colors) ? colors : {};
  const fallback = BUILT_IN_CODE_THEMES[scheme].colors;
  const parsed = { ...fallback };
  for (const role of CODE_COLOR_ROLES) {
    const value = given[role.id];
    if (isHexColor(value)) parsed[role.id] = value.toLowerCase();
  }
  return { id, name: trimmed, scheme, colors: parsed };
}

/** A list of themes: what parses, the first of any repeated id, at most MAX_CODE_THEMES. */
export function parseCodeThemeList(raw: unknown): CodeTheme[] {
  if (!Array.isArray(raw)) return [];
  const themes: CodeTheme[] = [];
  for (const entry of raw) {
    const theme = parseCodeTheme(entry);
    if (!theme || themes.some((kept) => kept.id === theme.id)) continue;
    themes.push(theme);
    if (themes.length === MAX_CODE_THEMES) break;
  }
  return themes;
}

/**
 * The organization's `code_themes` setting. Never set reads as the
 * built-in pair, which is what the migration seeds; a default naming a
 * theme that is gone, or one made for the other scheme, reads as none.
 */
export function parseOrgCodeThemes(stored: unknown): OrgCodeThemes {
  if (!isObject(stored)) return DEFAULT_ORG_CODE_THEMES;
  const themes = parseCodeThemeList(stored.themes);
  const defaultFor = (scheme: CodeScheme): string | null => {
    const id = stored[scheme];
    return typeof id === 'string' &&
      themes.some((theme) => theme.id === id && theme.scheme === scheme)
      ? id
      : null;
  };
  return { themes, light: defaultFor('light'), dark: defaultFor('dark') };
}

export type CheckedOrgCodeThemes =
  { ok: true; value: OrgCodeThemes } | { ok: false; error: string };

/**
 * The organization's setting as an administrator's save sent it, or why it
 * is refused. Stricter than reading what is stored: every entry must be a
 * theme as sent (an id, a name, a scheme, a hex colour for every role),
 * ids and names unique, and each default one of the list's themes for its
 * scheme. Nothing is filled in or dropped on the way to being saved.
 */
export function checkOrgCodeThemes(body: unknown): CheckedOrgCodeThemes {
  if (!isObject(body) || !Array.isArray(body.themes)) {
    return { ok: false, error: 'Expected { themes, light, dark }.' };
  }
  if (body.themes.length > MAX_CODE_THEMES) {
    return { ok: false, error: `At most ${MAX_CODE_THEMES} themes.` };
  }
  const themes: CodeTheme[] = [];
  for (const entry of body.themes) {
    const theme = parseCodeTheme(entry);
    const colors = isObject(entry) && isObject(entry.colors) ? entry.colors : {};
    if (!theme || !CODE_COLOR_ROLES.every((role) => isHexColor(colors[role.id]))) {
      return {
        ok: false,
        error: 'Every theme needs an id, a name, a scheme and a #rrggbb colour for every role.',
      };
    }
    if (themes.some((kept) => kept.id === theme.id)) {
      return { ok: false, error: `Two themes have the id ${theme.id}.` };
    }
    if (themes.some((kept) => kept.name.toLowerCase() === theme.name.toLowerCase())) {
      return { ok: false, error: `Two themes are named ${theme.name}.` };
    }
    themes.push(theme);
  }
  const defaults: Record<CodeScheme, string | null> = { light: null, dark: null };
  for (const scheme of ['light', 'dark'] as const) {
    const id = body[scheme];
    if (id === null || id === undefined) continue;
    if (!themes.some((theme) => theme.id === id && theme.scheme === scheme)) {
      return { ok: false, error: `The ${scheme} default is not one of the ${scheme} themes.` };
    }
    defaults[scheme] = String(id);
  }
  return { ok: true, value: { themes, ...defaults } };
}

/** A person's pick as stored: `org:<id>` or `own:<id>`, or null for anything else. */
export function parseCodeThemeRef(raw: unknown): string | null {
  return typeof raw === 'string' && THEME_REF.test(raw) ? raw : null;
}

export function codeThemeRef(source: 'org' | 'own', id: string): string {
  return `${source}:${id}`;
}

/** The theme a pick names, when it is still there and made for this scheme. */
export function findCodeTheme(
  ref: string | null,
  scheme: CodeScheme,
  person: Pick<PersonCodeThemes, 'codeThemes'>,
  org: OrgCodeThemes
): CodeTheme | null {
  const match = ref ? THEME_REF.exec(ref) : null;
  if (!match) return null;
  const list = match[1] === 'org' ? org.themes : person.codeThemes;
  return list.find((theme) => theme.id === match[2] && theme.scheme === scheme) ?? null;
}

/** The organization's default for a scheme, or the built-in theme when it names none. */
export function orgCodeTheme(scheme: CodeScheme, org: OrgCodeThemes): CodeTheme {
  const id = org[scheme];
  return (
    org.themes.find((theme) => theme.id === id && theme.scheme === scheme) ??
    BUILT_IN_CODE_THEMES[scheme]
  );
}

/**
 * The theme code is drawn in for one scheme: the person's pick, else the
 * organization's default, else the built-in. A pick whose theme was
 * deleted since, by the person or an administrator, falls through.
 */
export function resolveCodeTheme(
  scheme: CodeScheme,
  person: PersonCodeThemes,
  org: OrgCodeThemes
): CodeTheme {
  const pick = scheme === 'light' ? person.lightCodeTheme : person.darkCodeTheme;
  return findCodeTheme(pick, scheme, person, org) ?? orgCodeTheme(scheme, org);
}

export function sameCodeColors(a: CodeColors, b: CodeColors): boolean {
  return CODE_COLOR_ROLES.every((role) => a[role.id] === b[role.id]);
}

/** A theme's colours as the CSS variables the highlighter's classes read. */
export function codeThemeVars(colors: CodeColors): Record<string, string> {
  const vars: Record<string, string> = {};
  for (const role of CODE_COLOR_ROLES) {
    // Checked again here: this text goes into a stylesheet.
    vars[role.cssVar] = isHexColor(colors[role.id])
      ? colors[role.id]
      : BUILT_IN_CODE_THEMES.light.colors[role.id];
  }
  return vars;
}

const SURFACES = '.chat-markdown, .chat-pre, .code-tokens';

function declarations(colors: CodeColors): string {
  return Object.entries(codeThemeVars(colors))
    .map(([name, value]) => `${name}:${value}`)
    .join(';');
}

/**
 * The stylesheet that puts a light and a dark theme over the built-in
 * palette in globals.css, under the same selectors, so it follows the
 * page's theme the way that palette does. A scheme whose colours are the
 * built-in ones adds nothing; with both built in there is no stylesheet.
 */
export function codeThemeCss(light: CodeColors, dark: CodeColors): string {
  const rules: string[] = [];
  if (!sameCodeColors(light, BUILT_IN_CODE_THEMES.light.colors)) {
    rules.push(`${SURFACES}{${declarations(light)}}`);
  }
  if (!sameCodeColors(dark, BUILT_IN_CODE_THEMES.dark.colors)) {
    const body = declarations(dark);
    rules.push(
      `@media (prefers-color-scheme: dark){:root:not([data-theme='light']) :is(${SURFACES}){${body}}}`,
      `:root[data-theme='dark'] :is(${SURFACES}){${body}}`
    );
  }
  return rules.join('\n');
}
