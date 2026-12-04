/**
 * Code themes: what source code is drawn in, everywhere the app draws it
 * — a reply's fenced blocks, the tool-call panes, the code pane's editor
 * on a desktop and on a phone. Pure, like prefs.ts: the browser renders
 * from it, the server checks a save with it, and a test needs no database.
 *
 * A theme is a VS Code colour theme, as VS Code and the editors that read
 * its themes store one: `colors` (the editor's background and foreground),
 * `tokenColors` (TextMate scopes, each with a colour and a font style) and
 * `semanticTokenColors` (the token types a language server reports). The
 * app colours code with TextMate grammars (the web app's
 * lib/code-highlight), so a theme means here what it means there.
 *
 * Nobody edits a theme's colours in the app. A theme is either one of the
 * predefined themes the highlighter ships (`builtin:<id>`; the web app's
 * catalog lists them) or a theme file someone imported: the organization
 * keeps a list its administrators import into (`org:<id>`), a person keeps
 * their own (`own:<id>`). A person picks one theme for light pages and
 * one for dark; what is drawn is the person's pick, else the
 * organization's default, else the app's (`resolveCodeTheme`).
 *
 * A file's extension can ask for a different theme: a rule names some
 * extensions and a theme for each scheme (`CodeThemeRule`). A person keeps
 * rules of their own and the organization keeps defaults; for a file, the
 * person's rule wins, then the organization's, then the usual theme
 * (`resolveCodeThemeFor`). A fenced block has no file, so the page gives
 * it the extensions its language is written in (the web app's
 * lib/chat/code-languages.ts).
 */

export type CodeScheme = 'light' | 'dark';
export const CODE_SCHEMES: readonly CodeScheme[] = ['light', 'dark'];

/** One entry of a VS Code theme's `tokenColors`. */
export interface VsCodeTokenColor {
  /** TextMate scope selectors; an entry with none sets the theme's own foreground and background. */
  scope?: string | string[];
  settings: { foreground?: string; background?: string; fontStyle?: string };
}

/** A semantic token's style: a colour alone, or a colour with a font style. */
export type VsCodeSemanticStyle =
  string | { foreground?: string; fontStyle?: string; bold?: boolean; italic?: boolean };

/**
 * A VS Code colour theme, cut down to what the app draws from: the two
 * editor colours, the token colours and the semantic token colours.
 */
export interface VsCodeTheme {
  type: CodeScheme;
  colors: Record<string, string>;
  tokenColors: VsCodeTokenColor[];
  semanticTokenColors: Record<string, VsCodeSemanticStyle>;
}

/** A theme file someone imported, kept whole in its owner's list. */
export interface ImportedCodeTheme {
  /** Unique within its list (the organization's, or one person's). */
  id: string;
  name: string;
  /** The page it is made for: the theme file's own `type`. */
  scheme: CodeScheme;
  theme: VsCodeTheme;
}

/**
 * A different theme for files of some extensions. A scheme left null is
 * drawn as it would be without the rule.
 */
export interface CodeThemeRule {
  /** Lower case, without the dot: `py`, `sql`; a file with no dot goes by its name (`dockerfile`). */
  extensions: string[];
  /** `builtin:<id>`, `org:<id>` or, in a person's rule, `own:<id>`. */
  light: string | null;
  dark: string | null;
}

/** The organization's imported themes, its default for each scheme and its rules. */
export interface OrgCodeThemes {
  themes: ImportedCodeTheme[];
  /** `builtin:<id>` or `org:<id>`; null draws the app's default theme. */
  light: string | null;
  dark: string | null;
  byExtension: CodeThemeRule[];
}

/** The part of a person's theme preferences a code theme is resolved from. */
export interface PersonCodeThemes {
  codeThemes: ImportedCodeTheme[];
  /** `builtin:<id>`, `org:<id>` or `own:<id>`; null follows the organization's default. */
  lightCodeTheme: string | null;
  darkCodeTheme: string | null;
  codeThemeRules: CodeThemeRule[];
}

export const MAX_CODE_THEMES = 8;
export const MAX_CODE_THEME_NAME = 60;
export const MAX_CODE_THEME_RULES = 20;
export const MAX_RULE_EXTENSIONS = 12;
/** A theme file as it is kept, in characters of JSON: well over any theme VS Code ships. */
export const MAX_CODE_THEME_SIZE = 150_000;
const MAX_TOKEN_COLORS = 2_000;
const MAX_SEMANTIC_COLORS = 500;
const MAX_SCOPE = 200;

/** What is drawn when neither the person nor the organization names a theme: VS Code's own pair. */
export const DEFAULT_CODE_THEME: Record<CodeScheme, string> = {
  light: 'builtin:light-plus',
  dark: 'builtin:dark-plus',
};

/** What an organization has before anyone changes it: no themes of its own, the app's defaults. */
export const DEFAULT_ORG_CODE_THEMES: OrgCodeThemes = {
  themes: [],
  light: null,
  dark: null,
  byExtension: [],
};

const HEX = /^#(?:[0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;
const THEME_ID = /^[a-z0-9][a-z0-9-]{0,39}$/i;
const THEME_REF = /^(builtin|org|own):([a-z0-9][a-z0-9-]{0,39})$/i;
const EXTENSION = /^[a-z0-9][a-z0-9_+-]{0,15}$/;
const FONT_STYLE = /^(?:(?:italic|bold|underline|strikethrough)(?: +|$))*$/;

/** A colour as a theme file spells one: `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa`. */
export function isHexColor(value: unknown): value is string {
  return typeof value === 'string' && HEX.test(value);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The editor colours a theme is drawn with; everything else in `colors` is the editor's chrome. */
const KEPT_COLORS = ['editor.background', 'editor.foreground'] as const;

function fontStyle(value: unknown): string | undefined {
  return typeof value === 'string' && FONT_STYLE.test(value.trim()) ? value.trim() : undefined;
}

function tokenColor(raw: unknown): VsCodeTokenColor | null {
  if (!isObject(raw) || !isObject(raw.settings)) return null;
  const settings: VsCodeTokenColor['settings'] = {};
  if (isHexColor(raw.settings.foreground)) settings.foreground = raw.settings.foreground;
  if (isHexColor(raw.settings.background)) settings.background = raw.settings.background;
  const style = fontStyle(raw.settings.fontStyle);
  if (style !== undefined) settings.fontStyle = style;
  if (Object.keys(settings).length === 0) return null;
  const isScope = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0 && value.length <= MAX_SCOPE;
  if (raw.scope === undefined) return { settings };
  if (isScope(raw.scope)) return { scope: raw.scope, settings };
  if (Array.isArray(raw.scope)) {
    const scope = raw.scope.filter(isScope);
    return scope.length > 0 ? { scope, settings } : null;
  }
  return null;
}

function semanticStyle(raw: unknown): VsCodeSemanticStyle | null {
  if (isHexColor(raw)) return raw;
  if (!isObject(raw)) return null;
  const style: Exclude<VsCodeSemanticStyle, string> = {};
  if (isHexColor(raw.foreground)) style.foreground = raw.foreground;
  const font = fontStyle(raw.fontStyle);
  if (font !== undefined) style.fontStyle = font;
  if (typeof raw.bold === 'boolean') style.bold = raw.bold;
  if (typeof raw.italic === 'boolean') style.italic = raw.italic;
  return Object.keys(style).length > 0 ? style : null;
}

/** Relative luminance of a hex colour, 0 (black) to 1 (white). */
function luminance(hex: string): number {
  const digits = hex.slice(1);
  const wide = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits;
  const channel = (at: number) => {
    const value = parseInt(wide.slice(at, at + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

/**
 * A VS Code theme as the app keeps one, from a theme file's parsed JSON
 * or a stored copy; null when it is not a theme. Only what the app draws
 * from is kept, and every colour is checked to be a hex colour: a theme's
 * colours are written into styles and handed to the editor as they are.
 * A theme that does not say whether it is light or dark is taken by its
 * background.
 */
export function sanitizeVsCodeTheme(raw: unknown): VsCodeTheme | null {
  if (!isObject(raw)) return null;
  const colors: Record<string, string> = {};
  const given = isObject(raw.colors) ? raw.colors : {};
  for (const key of KEPT_COLORS) {
    const value = given[key];
    if (isHexColor(value)) colors[key] = value;
  }
  const tokenColors = (Array.isArray(raw.tokenColors) ? raw.tokenColors : [])
    .slice(0, MAX_TOKEN_COLORS)
    .map(tokenColor)
    .filter((entry) => entry !== null);
  const semanticTokenColors: Record<string, VsCodeSemanticStyle> = {};
  const semantic = isObject(raw.semanticTokenColors) ? raw.semanticTokenColors : {};
  for (const [selector, value] of Object.entries(semantic).slice(0, MAX_SEMANTIC_COLORS)) {
    const style = semanticStyle(value);
    if (style !== null && selector.length <= MAX_SCOPE) semanticTokenColors[selector] = style;
  }
  if (tokenColors.length === 0) return null;
  // An older theme says its background in a token colour with no scope.
  const own = tokenColors.find((entry) => entry.scope === undefined)?.settings;
  if (!colors['editor.background'] && own?.background) {
    colors['editor.background'] = own.background;
  }
  if (!colors['editor.foreground'] && own?.foreground) {
    colors['editor.foreground'] = own.foreground;
  }
  const background = colors['editor.background'];
  const type =
    raw.type === 'light' || raw.type === 'hcLight'
      ? 'light'
      : raw.type === 'dark' || raw.type === 'hc' || raw.type === 'hcDark'
        ? 'dark'
        : background && luminance(background) > 0.5
          ? 'light'
          : 'dark';
  return { type, colors, tokenColors, semanticTokenColors };
}

/**
 * A theme file's text as JSON text: VS Code's theme files are JSON with
 * comments and trailing commas, which are taken out here, strings left as
 * they are.
 */
function stripJsonComments(text: string): string {
  let out = '';
  let index = 0;
  while (index < text.length) {
    const char = text[index];
    const next = text[index + 1];
    if (char === '"') {
      const start = index++;
      while (index < text.length && text[index] !== '"') index += text[index] === '\\' ? 2 : 1;
      out += text.slice(start, ++index);
    } else if (char === '/' && next === '/') {
      while (index < text.length && text[index] !== '\n') index++;
    } else if (char === '/' && next === '*') {
      const end = text.indexOf('*/', index + 2);
      index = end === -1 ? text.length : end + 2;
    } else if (char === ',' && /^\s*[}\]]/.test(stripLeadingComments(text.slice(index + 1)))) {
      index++;
    } else {
      out += char;
      index++;
    }
  }
  return out;
}

/** What follows a comma, past any comments: to tell a trailing comma from one between entries. */
function stripLeadingComments(rest: string): string {
  let text = rest;
  for (;;) {
    const trimmed = text.trimStart();
    if (trimmed.startsWith('//')) {
      const end = trimmed.indexOf('\n');
      text = end === -1 ? '' : trimmed.slice(end + 1);
    } else if (trimmed.startsWith('/*')) {
      const end = trimmed.indexOf('*/');
      text = end === -1 ? '' : trimmed.slice(end + 2);
    } else {
      return trimmed;
    }
  }
}

export type ReadCodeTheme =
  { ok: true; name: string; scheme: CodeScheme; theme: VsCodeTheme } | { ok: false; error: string };

/**
 * A theme file someone chose, read: its name (the file's own `name`, else
 * `fallbackName`, usually the file's name), the scheme it is made for and
 * the theme as the app keeps it; or why it cannot be imported, in the
 * screen's words.
 */
export function readVsCodeThemeFile(text: string, fallbackName: string): ReadCodeTheme {
  let raw: unknown;
  try {
    raw = JSON.parse(stripJsonComments(text));
  } catch {
    return { ok: false, error: 'This file is not JSON, so it is not a VS Code theme.' };
  }
  if (isObject(raw) && typeof raw.include === 'string') {
    return {
      ok: false,
      error: `This theme builds on another file (${raw.include.slice(0, 80)}), which is not here. In VS Code, run “Developer: Generate Color Theme From Current Settings” and import the file it makes.`,
    };
  }
  const theme = sanitizeVsCodeTheme(raw);
  if (!theme) {
    return {
      ok: false,
      error: 'This file has no token colours (tokenColors), so it is not a VS Code colour theme.',
    };
  }
  if (JSON.stringify(theme).length > MAX_CODE_THEME_SIZE) {
    return { ok: false, error: 'This theme is too large to keep.' };
  }
  const named = isObject(raw) && typeof raw.name === 'string' ? raw.name.trim() : '';
  const name = (named || fallbackName.trim() || 'Imported theme').slice(0, MAX_CODE_THEME_NAME);
  return { ok: true, name, scheme: theme.type, theme };
}

/** A stored or sent imported theme, or null when it is not one. */
export function parseImportedCodeTheme(raw: unknown): ImportedCodeTheme | null {
  if (!isObject(raw)) return null;
  const { id, name } = raw;
  if (typeof id !== 'string' || !THEME_ID.test(id)) return null;
  if (typeof name !== 'string') return null;
  const trimmed = name.trim().slice(0, MAX_CODE_THEME_NAME);
  if (!trimmed) return null;
  const theme = sanitizeVsCodeTheme(raw.theme);
  if (!theme || JSON.stringify(theme).length > MAX_CODE_THEME_SIZE) return null;
  return { id, name: trimmed, scheme: theme.type, theme };
}

/** A list of imported themes: what parses, the first of any repeated id, at most MAX_CODE_THEMES. */
export function parseCodeThemeList(raw: unknown): ImportedCodeTheme[] {
  if (!Array.isArray(raw)) return [];
  const themes: ImportedCodeTheme[] = [];
  for (const entry of raw) {
    const theme = parseImportedCodeTheme(entry);
    if (!theme || themes.some((kept) => kept.id === theme.id)) continue;
    themes.push(theme);
    if (themes.length === MAX_CODE_THEMES) break;
  }
  return themes;
}

/** A pick as stored: `builtin:<id>`, `org:<id>` or `own:<id>`, or null for anything else. */
export function parseCodeThemeRef(raw: unknown): string | null {
  return typeof raw === 'string' && THEME_REF.test(raw) ? raw : null;
}

export function codeThemeRef(source: 'builtin' | 'org' | 'own', id: string): string {
  return `${source}:${id}`;
}

/** A pick taken apart: where the theme is kept and its id there. */
export function splitCodeThemeRef(
  ref: string
): { source: 'builtin' | 'org' | 'own'; id: string } | null {
  const match = THEME_REF.exec(ref);
  if (!match) return null;
  const source = match[1].toLowerCase();
  if (source !== 'builtin' && source !== 'org' && source !== 'own') return null;
  return { source, id: match[2] };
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

/** Stored rules by extension; a theme that is not a pick reads as none. */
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
 * The organization's `code_themes` setting. Never set, or set in a shape
 * from before themes were VS Code themes, reads as none of its own and
 * the app's defaults. A default or a rule naming one of the
 * organization's themes that is gone reads as none; a person's own
 * themes (`own:`) are never the organization's to name.
 */
export function parseOrgCodeThemes(stored: unknown): OrgCodeThemes {
  if (!isObject(stored)) return DEFAULT_ORG_CODE_THEMES;
  const themes = parseCodeThemeList(stored.themes);
  const pick = (value: unknown, scheme?: CodeScheme): string | null => {
    const ref = parseCodeThemeRef(value);
    const parts = ref === null ? null : splitCodeThemeRef(ref);
    if (ref === null || parts === null || parts.source === 'own') return null;
    if (parts.source === 'builtin') return ref;
    return themes.some(
      (theme) => theme.id === parts.id && (scheme === undefined || theme.scheme === scheme)
    )
      ? ref
      : null;
  };
  return {
    themes,
    light: pick(stored.light, 'light'),
    dark: pick(stored.dark, 'dark'),
    byExtension: parseRules(stored.byExtension, (value) => pick(value)),
  };
}

export type CheckedOrgCodeThemes =
  { ok: true; value: OrgCodeThemes } | { ok: false; error: string };

/**
 * The organization's setting as an administrator's save sent it, or why it
 * is refused. Stricter than reading what is stored: every entry must be a
 * whole imported theme, ids and names unique, and each default and each
 * rule's theme either a predefined theme for its scheme (`isBuiltin`, the
 * catalog's word) or one of the list's themes for that scheme. Nothing is
 * filled in or dropped on the way to being saved.
 */
export function checkOrgCodeThemes(
  body: unknown,
  isBuiltin: (id: string, scheme: CodeScheme) => boolean
): CheckedOrgCodeThemes {
  if (!isObject(body) || !Array.isArray(body.themes)) {
    return { ok: false, error: 'Expected { themes, light, dark, byExtension }.' };
  }
  if (body.themes.length > MAX_CODE_THEMES) {
    return { ok: false, error: `At most ${MAX_CODE_THEMES} imported themes.` };
  }
  const themes: ImportedCodeTheme[] = [];
  for (const entry of body.themes) {
    const theme = parseImportedCodeTheme(entry);
    if (!theme) {
      return {
        ok: false,
        error: 'Every theme needs an id, a name and a VS Code theme with token colours.',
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
  /** The pick as stored, null for none, undefined to refuse. */
  const pick = (value: unknown, scheme: CodeScheme): string | null | undefined => {
    if (value === null || value === undefined) return null;
    const ref = parseCodeThemeRef(value);
    const parts = ref === null ? null : splitCodeThemeRef(ref);
    if (ref === null || parts === null) return undefined;
    if (parts.source === 'builtin') return isBuiltin(parts.id, scheme) ? ref : undefined;
    if (parts.source === 'own') return undefined;
    return themes.some((theme) => theme.id === parts.id && theme.scheme === scheme)
      ? ref
      : undefined;
  };
  const defaults: Record<CodeScheme, string | null> = { light: null, dark: null };
  for (const scheme of CODE_SCHEMES) {
    const checked = pick(body[scheme], scheme);
    if (checked === undefined) {
      return { ok: false, error: `The ${scheme} default is not one of the ${scheme} themes.` };
    }
    defaults[scheme] = checked;
  }
  const rules = checkCodeThemeRules(body.byExtension, pick);
  if (!rules.ok) return rules;
  return { ok: true, value: { themes, ...defaults, byExtension: rules.value } };
}

/**
 * A theme to draw in: the pick that names it and, for an imported theme,
 * the theme itself. A predefined theme is loaded by its id where it is
 * drawn, so it carries none.
 */
export interface ResolvedCodeTheme {
  /** `builtin:<id>`, `org:<id>` or `own:<id>`: also the theme's name to the highlighter. */
  ref: string;
  theme: VsCodeTheme | null;
}

/**
 * The theme a pick names, when it is still there and made for this
 * scheme. A predefined theme is taken at its word: which ones exist is
 * the catalog's to say where a pick is offered and where a save is checked.
 */
export function findCodeTheme(
  ref: string | null,
  scheme: CodeScheme,
  person: Pick<PersonCodeThemes, 'codeThemes'>,
  org: Pick<OrgCodeThemes, 'themes'>
): ResolvedCodeTheme | null {
  const parts = ref === null ? null : splitCodeThemeRef(ref);
  if (ref === null || parts === null) return null;
  if (parts.source === 'builtin') return { ref, theme: null };
  const list = parts.source === 'org' ? org.themes : person.codeThemes;
  const found = list.find((theme) => theme.id === parts.id && theme.scheme === scheme);
  return found ? { ref, theme: found.theme } : null;
}

/** The organization's default for a scheme, or the app's when it names none. */
export function orgCodeTheme(scheme: CodeScheme, org: OrgCodeThemes): ResolvedCodeTheme {
  return (
    findCodeTheme(org[scheme], scheme, { codeThemes: [] }, org) ?? {
      ref: DEFAULT_CODE_THEME[scheme],
      theme: null,
    }
  );
}

/**
 * The theme code is drawn in for one scheme: the person's pick, else the
 * organization's default, else the app's. A pick whose theme was deleted
 * since, by the person or an administrator, falls through.
 */
export function resolveCodeTheme(
  scheme: CodeScheme,
  person: Pick<PersonCodeThemes, 'codeThemes' | 'lightCodeTheme' | 'darkCodeTheme'>,
  org: OrgCodeThemes
): ResolvedCodeTheme {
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
): ResolvedCodeTheme {
  if (extension !== null) {
    const own = person.codeThemeRules.find((rule) => rule.extensions.includes(extension));
    const mine = own ? findCodeTheme(own[scheme], scheme, person, org) : null;
    if (mine) return mine;
    const shared = org.byExtension.find((rule) => rule.extensions.includes(extension));
    const theirs = shared ? findCodeTheme(shared[scheme], scheme, { codeThemes: [] }, org) : null;
    if (theirs) return theirs;
  }
  return resolveCodeTheme(scheme, person, org);
}

/** The pair of themes code is drawn in: one for a light page, one for a dark. */
export interface CodeThemePair {
  light: ResolvedCodeTheme;
  dark: ResolvedCodeTheme;
}

/** The themes one extension's files are drawn in. */
export interface ExtensionCodeThemes extends CodeThemePair {
  extension: string;
}

/** Everything a page draws code from: the usual pair, and the extensions drawn in another. */
export interface PageCodeThemes extends CodeThemePair {
  byExtension: ExtensionCodeThemes[];
}

/**
 * The themes this person's pages draw code in. An extension whose rules
 * come to the usual themes on both schemes is left out.
 */
export function pageCodeThemes(person: PersonCodeThemes, org: OrgCodeThemes): PageCodeThemes {
  const light = resolveCodeTheme('light', person, org);
  const dark = resolveCodeTheme('dark', person, org);
  const extensions = new Set(
    [...person.codeThemeRules, ...org.byExtension].flatMap((rule) => rule.extensions)
  );
  const byExtension = [...extensions]
    .sort()
    .map((extension) => ({
      extension,
      light: resolveCodeThemeFor(extension, 'light', person, org),
      dark: resolveCodeThemeFor(extension, 'dark', person, org),
    }))
    .filter((entry) => entry.light.ref !== light.ref || entry.dark.ref !== dark.ref);
  return { light, dark, byExtension };
}

/** The pair a file of one extension is drawn in, on a page with these themes. */
export function codeThemesFor(page: PageCodeThemes, extensions: readonly string[]): CodeThemePair {
  return page.byExtension.find((entry) => extensions.includes(entry.extension)) ?? page;
}
