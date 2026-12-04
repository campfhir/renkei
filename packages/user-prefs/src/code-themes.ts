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
 *
 * A file's extension can ask for a different theme: a rule names some
 * extensions and a theme for each scheme (`CodeThemeRule`). A person keeps
 * rules of their own and the organization keeps defaults; for a file, the
 * person's rule wins, then the organization's, then the usual theme
 * (`resolveCodeThemeFor`). A fenced block has no file, so the page gives
 * it the extensions its language is written in (the web app's
 * lib/chat/code-languages.ts).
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

/**
 * A different theme for files of some extensions. A scheme left null is
 * drawn as it would be without the rule.
 */
export interface CodeThemeRule {
  /** Lower case, without the dot: `py`, `sql`; a file with no dot goes by its name (`dockerfile`). */
  extensions: string[];
  /** The organization's rules name a theme's id; a person's, `org:<id>` or `own:<id>`. */
  light: string | null;
  dark: string | null;
}

/** The organization's themes, and which of them is the default for each scheme. */
export interface OrgCodeThemes {
  themes: CodeTheme[];
  /** A theme's id in `themes`; null draws the built-in theme. */
  light: string | null;
  dark: string | null;
  /** The organization's rules by extension; each names themes by id. */
  byExtension: CodeThemeRule[];
}

/** The part of a person's theme preferences a code theme is resolved from. */
export interface PersonCodeThemes {
  codeThemes: CodeTheme[];
  /** `org:<id>` or `own:<id>`; null follows the organization's default. */
  lightCodeTheme: string | null;
  darkCodeTheme: string | null;
  /** The person's rules by extension; each names themes as a pick does. */
  codeThemeRules: CodeThemeRule[];
}

export const MAX_CODE_THEMES = 20;
export const MAX_CODE_THEME_NAME = 40;
export const MAX_CODE_THEME_RULES = 20;
export const MAX_RULE_EXTENSIONS = 12;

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
  byExtension: [],
};

const HEX = /^#[0-9a-f]{6}$/i;
const THEME_ID = /^[a-z0-9][a-z0-9-]{0,39}$/i;
const THEME_REF = /^(org|own):([a-z0-9][a-z0-9-]{0,39})$/i;
const EXTENSION = /^[a-z0-9][a-z0-9_+-]{0,15}$/;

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

/** An extension as a rule holds it: `.PY` and `py` are `py`; null for what is not one. */
export function parseCodeExtension(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const extension = raw
    .trim()
    .toLowerCase()
    .replace(/^\*?\./, '');
  return EXTENSION.test(extension) ? extension : null;
}

/**
 * What a person typed into a rule's extensions box (`.sql, .ddl`), as the
 * extensions it names and the words that are not extensions.
 */
export function splitCodeExtensions(text: string): { extensions: string[]; refused: string[] } {
  const extensions: string[] = [];
  const refused: string[] = [];
  for (const word of text.split(/[\s,;]+/).filter((part) => part !== '')) {
    const extension = parseCodeExtension(word);
    if (extension === null) refused.push(word);
    else if (!extensions.includes(extension)) extensions.push(extension);
  }
  return { extensions, refused };
}

/**
 * The extension a file's rules go by: what follows its name's last dot,
 * or the whole name when it has none (`Dockerfile`, `.env`). Null for a
 * name no rule could hold.
 */
export function codeExtensionOf(path: string): string | null {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return parseCodeExtension(dot > 0 ? name.slice(dot + 1) : name);
}

/**
 * Stored rules, read leniently: what parses, an extension only in the
 * first rule that names it, a rule with no extension left dropped, at
 * most MAX_CODE_THEME_RULES. `theme` reads one scheme's stored theme.
 */
function parseRules(raw: unknown, theme: (value: unknown) => string | null): CodeThemeRule[] {
  if (!Array.isArray(raw)) return [];
  const rules: CodeThemeRule[] = [];
  const taken = new Set<string>();
  for (const entry of raw) {
    if (!isObject(entry) || !Array.isArray(entry.extensions)) continue;
    const extensions: string[] = [];
    for (const value of entry.extensions) {
      const extension = parseCodeExtension(value);
      if (extension === null || taken.has(extension)) continue;
      taken.add(extension);
      extensions.push(extension);
      if (extensions.length === MAX_RULE_EXTENSIONS) break;
    }
    if (extensions.length === 0) continue;
    rules.push({ extensions, light: theme(entry.light), dark: theme(entry.dark) });
    if (rules.length === MAX_CODE_THEME_RULES) break;
  }
  return rules;
}

/** A person's stored rules; a theme that is not a pick reads as none. */
export function parseCodeThemeRules(raw: unknown): CodeThemeRule[] {
  return parseRules(raw, parseCodeThemeRef);
}

/**
 * Rules as a save sent them, or why they are refused: every rule names at
 * least one extension, no extension is in two rules, and each theme
 * passes `theme` for its scheme (which answers the stored spelling, null
 * for none, or undefined to refuse).
 */
export function checkCodeThemeRules(
  raw: unknown,
  theme: (value: unknown, scheme: CodeScheme) => string | null | undefined
): { ok: true; value: CodeThemeRule[] } | { ok: false; error: string } {
  if (raw === undefined || raw === null) return { ok: true, value: [] };
  if (!Array.isArray(raw)) return { ok: false, error: 'The rules by extension must be a list.' };
  if (raw.length > MAX_CODE_THEME_RULES) {
    return { ok: false, error: `At most ${MAX_CODE_THEME_RULES} rules by extension.` };
  }
  const rules: CodeThemeRule[] = [];
  const taken = new Set<string>();
  for (const entry of raw) {
    if (!isObject(entry) || !Array.isArray(entry.extensions) || entry.extensions.length === 0) {
      return { ok: false, error: 'Every rule needs at least one file extension.' };
    }
    if (entry.extensions.length > MAX_RULE_EXTENSIONS) {
      return { ok: false, error: `At most ${MAX_RULE_EXTENSIONS} extensions in a rule.` };
    }
    const extensions: string[] = [];
    for (const value of entry.extensions) {
      const extension = parseCodeExtension(value);
      if (extension === null) {
        return { ok: false, error: `${String(value)} is not a file extension.` };
      }
      if (taken.has(extension)) {
        return { ok: false, error: `.${extension} is in two rules.` };
      }
      taken.add(extension);
      extensions.push(extension);
    }
    const themes: Record<CodeScheme, string | null> = { light: null, dark: null };
    for (const scheme of CODE_SCHEMES) {
      const checked = theme(entry[scheme], scheme);
      if (checked === undefined) {
        return {
          ok: false,
          error: `The ${scheme} theme for .${extensions[0]} is not one of the ${scheme} themes.`,
        };
      }
      themes[scheme] = checked;
    }
    rules.push({ extensions, ...themes });
  }
  return { ok: true, value: rules };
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
  const themeId = (value: unknown) =>
    typeof value === 'string' && themes.some((theme) => theme.id === value) ? value : null;
  return {
    themes,
    light: defaultFor('light'),
    dark: defaultFor('dark'),
    byExtension: parseRules(stored.byExtension, themeId),
  };
}

export type CheckedOrgCodeThemes =
  { ok: true; value: OrgCodeThemes } | { ok: false; error: string };

/**
 * The organization's setting as an administrator's save sent it, or why it
 * is refused. Stricter than reading what is stored: every entry must be a
 * theme as sent (an id, a name, a scheme, a hex colour for every role),
 * ids and names unique, each default one of the list's themes for its
 * scheme, and each rule by extension whole (`checkCodeThemeRules`).
 * Nothing is filled in or dropped on the way to being saved.
 */
export function checkOrgCodeThemes(body: unknown): CheckedOrgCodeThemes {
  if (!isObject(body) || !Array.isArray(body.themes)) {
    return { ok: false, error: 'Expected { themes, light, dark, byExtension }.' };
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
  const rules = checkCodeThemeRules(body.byExtension, (value, scheme) => {
    if (value === null || value === undefined) return null;
    return themes.some((theme) => theme.id === value && theme.scheme === scheme)
      ? String(value)
      : undefined;
  });
  if (!rules.ok) return rules;
  return { ok: true, value: { themes, ...defaults, byExtension: rules.value } };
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
  person: Pick<PersonCodeThemes, 'codeThemes' | 'lightCodeTheme' | 'darkCodeTheme'>,
  org: OrgCodeThemes
): CodeTheme {
  const pick = scheme === 'light' ? person.lightCodeTheme : person.darkCodeTheme;
  return findCodeTheme(pick, scheme, person, org) ?? orgCodeTheme(scheme, org);
}

/**
 * The theme a file of one extension is drawn in for one scheme: the
 * person's rule for the extension, else the organization's, else the
 * usual theme. A rule that names no theme for the scheme, or one that is
 * gone, falls through like a deleted pick.
 */
export function resolveCodeThemeFor(
  extension: string | null,
  scheme: CodeScheme,
  person: PersonCodeThemes,
  org: OrgCodeThemes
): CodeTheme {
  if (extension !== null) {
    const own = person.codeThemeRules.find((rule) => rule.extensions.includes(extension));
    const mine = own ? findCodeTheme(own[scheme], scheme, person, org) : null;
    if (mine) return mine;
    const shared = org.byExtension.find((rule) => rule.extensions.includes(extension));
    const theirs = shared
      ? org.themes.find((theme) => theme.id === shared[scheme] && theme.scheme === scheme)
      : undefined;
    if (theirs) return theirs;
  }
  return resolveCodeTheme(scheme, person, org);
}

/** The colours one extension's files are drawn in, on a light page and on a dark one. */
export interface ExtensionCodeColors {
  extension: string;
  light: CodeColors;
  dark: CodeColors;
}

/**
 * Every extension that is drawn differently from the usual themes, with
 * its colours, in the extensions' order. An extension whose rules come to
 * the usual colours on both schemes is left out.
 */
export function codeColorsByExtension(
  person: PersonCodeThemes,
  org: OrgCodeThemes
): ExtensionCodeColors[] {
  const usual = {
    light: resolveCodeTheme('light', person, org).colors,
    dark: resolveCodeTheme('dark', person, org).colors,
  };
  const extensions = new Set(
    [...person.codeThemeRules, ...org.byExtension].flatMap((rule) => rule.extensions)
  );
  return [...extensions]
    .sort()
    .map((extension) => ({
      extension,
      light: resolveCodeThemeFor(extension, 'light', person, org).colors,
      dark: resolveCodeThemeFor(extension, 'dark', person, org).colors,
    }))
    .filter(
      (entry) =>
        !sameCodeColors(entry.light, usual.light) || !sameCodeColors(entry.dark, usual.dark)
    );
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

/** The attribute a code surface names its file's extensions in, space-separated. */
export const CODE_EXTENSION_ATTRIBUTE = 'data-code-ext';

/**
 * The stylesheet that puts a light and a dark theme over the built-in
 * palette in globals.css, under the same selectors, so it follows the
 * page's theme the way that palette does. A scheme whose colours are the
 * built-in ones adds nothing; with both built in there is no stylesheet.
 *
 * An extension's colours go on the element that names it
 * (`data-code-ext`), which sits on or inside a surface, so they are
 * written for both schemes whichever differs: set on the element itself,
 * they would otherwise hide the surface's colours for the other scheme.
 * The person's own prompt bubble keeps its palette on a light page.
 */
export function codeThemeCss(
  light: CodeColors,
  dark: CodeColors,
  byExtension: readonly ExtensionCodeColors[] = []
): string {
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
  for (const entry of byExtension) {
    // Checked again here: this text goes into a stylesheet.
    if (!EXTENSION.test(entry.extension)) continue;
    const named = `[${CODE_EXTENSION_ATTRIBUTE}~='${entry.extension}']`;
    const body = declarations(entry.dark);
    rules.push(
      `${named}:not(.chat-markdown-user *){${declarations(entry.light)}}`,
      `@media (prefers-color-scheme: dark){:root:not([data-theme='light']) ${named}{${body}}}`,
      `:root[data-theme='dark'] ${named}{${body}}`
    );
  }
  return rules.join('\n');
}
