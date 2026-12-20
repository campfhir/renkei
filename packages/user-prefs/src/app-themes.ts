/**
 * App themes: the look of the whole app as data, in three lists that are
 * picked apart from each other. A colour theme says, for a light page and
 * for a dark one, which greys and which accent the app is drawn in. A
 * font says which families words and code are set in. A spacing says how
 * large things are, how much room is around them and how round their
 * corners are. The organization keeps the three lists, which its administrators
 * edit (the `app_themes` setting, seeded by migration 254), and names a
 * default in each; a person picks one of each in Preferences › Appearance,
 * beside Auto/Light/Dark, which stays its own choice. Pure, like prefs.ts
 * and code-themes.ts: the browser draws a preview from it, the server
 * checks a save with it, and a test needs no database.
 *
 * Nothing in the app names a theme's colours. The app is styled with
 * Tailwind's `gray` and `blue` ramps, `white` and `black`, its spacing
 * unit, its corner sizes and its font variables, and Tailwind compiles
 * every one of those to a CSS variable. A look is drawn by giving those
 * variables other values (`appLookCss`), so a new theme, font or spacing
 * is a new entry in its list and no code changes. Red, amber and green keep their meaning in
 * every theme, as do the chart series colours, which were checked for
 * colour-blind readers as a set: a theme does not carry them.
 *
 * A theme whose text could not be read is refused when it is saved
 * (`appThemeProblems`): the pairs of colours the app sets text in are held to
 * WCAG AA.
 */

export type AppScheme = 'light' | 'dark';
export const APP_SCHEMES: readonly AppScheme[] = ['light', 'dark'];

/** The stops of a ramp, lightest first, as Tailwind numbers them. */
export const RAMP_STOPS = [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950] as const;

/** The colours of one scheme. A colour is `#rrggbb` or `oklch(L% C H)`. */
export interface AppThemeColors {
  /** The greys: surfaces, borders and text. One colour per stop of RAMP_STOPS. */
  neutral: string[];
  /** The accent: buttons, links, focus rings and what is selected. */
  accent: string[];
  /** The lightest the theme goes: a card on a light page, the words on a button. */
  white: string;
  /** The darkest the theme goes: the page behind everything on a dark page. */
  black: string;
  /** The page outside the app's shell (sign-in, setup) and its text. */
  page: string;
  text: string;
}

/** A colour theme: the colours of both schemes, and nothing else. */
export interface AppTheme {
  /** Unique in the organization's list; what a person's pick names. */
  id: string;
  name: string;
  description: string;
  light: AppThemeColors;
  dark: AppThemeColors;
}

/** A font: the families words are set in, and the ones code is. */
export interface AppFont {
  id: string;
  name: string;
  /** Font families in order of preference, as a CSS `font-family` lists them. */
  sans: string[];
  mono: string[];
}

/** A spacing: how large things are, how much room is around them, how round their corners. */
export interface AppDensity {
  id: string;
  name: string;
  /** The size of everything, text included: 1 is the browser's own text size. */
  scale: number;
  /** The room around things, beside the text: 1 is the app's usual spacing. */
  spacing: number;
  /** Corner roundness: 0 is square, 1 the app's usual corners, 2 twice as round. */
  radius: number;
}

/**
 * The organization's three lists and, in each, the one a person who has
 * not picked is shown. A default is an entry's id; null, or an entry that
 * is gone, means the first of its list.
 */
export interface OrgAppThemes {
  themes: AppTheme[];
  default: string | null;
  fonts: AppFont[];
  defaultFont: string | null;
  densities: AppDensity[];
  defaultDensity: string | null;
}

/**
 * What an organization has when the setting cannot be read: empty lists,
 * and the app drawn as its stylesheet draws it.
 */
export const DEFAULT_ORG_APP_THEMES: OrgAppThemes = {
  themes: [],
  default: null,
  fonts: [],
  defaultFont: null,
  densities: [],
  defaultDensity: null,
};

/** What a person picked in each list: an entry's id, or null to follow the organization's default. */
export interface AppLookPicks {
  appTheme: string | null;
  appFont: string | null;
  appDensity: string | null;
}

/** What a person is shown. A part is null only when its list is empty. */
export interface AppLook {
  theme: AppTheme | null;
  font: AppFont | null;
  density: AppDensity | null;
}

export const MAX_APP_THEMES = 24;
export const MAX_APP_FONTS = 12;
export const MAX_APP_DENSITIES = 8;
export const MAX_APP_THEME_NAME = 40;
export const MAX_APP_THEME_DESCRIPTION = 160;
export const MAX_FONT_FAMILIES = 8;
export const DENSITY_SCALE = { min: 0.85, max: 1.25 } as const;
export const DENSITY_SPACING = { min: 0.8, max: 1.25 } as const;
export const RADIUS = { min: 0, max: 2 } as const;

const THEME_ID = /^[a-z0-9][a-z0-9-]{0,39}$/;
const HEX = /^#[0-9a-f]{6}$/i;
const OKLCH = /^oklch\(\s*([0-9.]+)%\s+([0-9.]+)\s+([0-9.]+)\s*\)$/i;
const FONT_FAMILY = /^[A-Za-z0-9][A-Za-z0-9 _-]{0,39}$/;

/** Families CSS knows by keyword: written without quotes. */
const GENERIC_FAMILIES = new Set([
  'serif',
  'sans-serif',
  'monospace',
  'system-ui',
  'ui-serif',
  'ui-sans-serif',
  'ui-monospace',
  'ui-rounded',
]);

/**
 * The fonts the app ships, by the name a font list calls them and the CSS
 * variable the root layout loads each under (app/layout.tsx). Every other
 * family is the reader's own machine's, which is why a list ends in
 * fallbacks.
 */
export const BUNDLED_FONTS: Record<string, string> = {
  geist: 'var(--font-geist-sans)',
  'geist mono': 'var(--font-geist-mono)',
  inter: 'var(--font-inter)',
  'atkinson hyperlegible': 'var(--font-atkinson)',
  'source serif 4': 'var(--font-source-serif)',
};

/** Tailwind's corner sizes in rem, which a spacing's `radius` multiplies. */
const RADIUS_REM: readonly (readonly [string, number])[] = [
  ['xs', 0.125],
  ['sm', 0.25],
  ['md', 0.375],
  ['lg', 0.5],
  ['xl', 0.75],
  ['2xl', 1],
  ['3xl', 1.5],
  ['4xl', 2],
];

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

// ---------------------------------------------------------------------------
// Colours
// ---------------------------------------------------------------------------

/** Red, green and blue as light, each 0 to 1 (linear sRGB). */
type Linear = readonly [number, number, number];

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

function hexToLinear(hex: string): Linear {
  const channel = (at: number): number => {
    const value = parseInt(hex.slice(at, at + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return [channel(1), channel(3), channel(5)];
}

/** Björn Ottosson's OKLab, from lightness (0 to 1), chroma and hue in degrees. */
function oklchToLinear(lightness: number, chroma: number, hue: number): Linear {
  const a = chroma * Math.cos((hue * Math.PI) / 180);
  const b = chroma * Math.sin((hue * Math.PI) / 180);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    clamp(4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s, 0, 1),
    clamp(-1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s, 0, 1),
    clamp(-0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s, 0, 1),
  ];
}

function linearToOklch([r, g, b]: Linear): { lightness: number; chroma: number; hue: number } {
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  const hue = (Math.atan2(bb, a) * 180) / Math.PI;
  return { lightness, chroma: Math.hypot(a, bb), hue: hue < 0 ? hue + 360 : hue };
}

function toLinear(color: string): Linear | null {
  if (HEX.test(color)) return hexToLinear(color);
  const match = OKLCH.exec(color);
  if (!match) return null;
  const [lightness, chroma, hue] = [Number(match[1]), Number(match[2]), Number(match[3])];
  if (!(lightness <= 100) || !(chroma <= 0.5) || !(hue <= 360)) return null;
  return oklchToLinear(lightness / 100, chroma, hue);
}

/** A colour a theme may hold: `#rrggbb`, or `oklch(L% C H)` as Tailwind writes its palette. */
export function isThemeColor(value: unknown): value is string {
  return typeof value === 'string' && toLinear(value.trim()) !== null;
}

/** The colour as `#rrggbb`, which is what a colour field edits; null for what is not a colour. */
export function themeColorHex(color: string): string | null {
  const linear = toLinear(color.trim());
  if (!linear) return null;
  const channel = (value: number): string => {
    const srgb = value <= 0.0031308 ? value * 12.92 : 1.055 * value ** (1 / 2.4) - 0.055;
    return Math.round(clamp(srgb, 0, 1) * 255)
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(linear[0])}${channel(linear[1])}${channel(linear[2])}`;
}

/** WCAG relative luminance, 0 (black) to 1 (white); null for what is not a colour. */
export function luminance(color: string): number | null {
  const linear = toLinear(color.trim());
  return linear ? 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2] : null;
}

/** WCAG contrast between two colours, 1 to 21; 1 when either is not a colour. */
export function contrast(one: string, other: string): number {
  const [a, b] = [luminance(one), luminance(other)];
  if (a === null || b === null) return 1;
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** How light each stop of a built ramp is, and how much of the colour's strength it keeps. */
const BUILT_RAMP: readonly (readonly [number, number])[] = [
  [0.975, 0.12],
  [0.945, 0.22],
  [0.89, 0.42],
  [0.82, 0.68],
  [0.72, 0.9],
  [0.63, 1],
  [0.535, 1],
  [0.46, 0.9],
  [0.39, 0.76],
  [0.33, 0.62],
  [0.24, 0.46],
];

/**
 * A whole ramp from one colour: its hue at every stop, from nearly white
 * to nearly black, so an administrator picks an accent and not eleven
 * colours. The 600 stop, which buttons are filled with, is dark enough for
 * white words whatever the hue. Null for what is not a colour.
 */
export function buildRamp(color: string): string[] | null {
  const linear = toLinear(color.trim());
  if (!linear) return null;
  const { chroma, hue } = linearToOklch(linear);
  return BUILT_RAMP.map(([lightness, strength]) => {
    const hex = themeColorHex(
      `oklch(${(lightness * 100).toFixed(2)}% ${(chroma * strength).toFixed(4)} ${hue.toFixed(2)})`
    );
    return hex ?? '#000000';
  });
}

// ---------------------------------------------------------------------------
// Reading and checking a theme
// ---------------------------------------------------------------------------

function parseRamp(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length !== RAMP_STOPS.length) return null;
  const ramp: string[] = [];
  for (const entry of value) {
    if (!isThemeColor(entry)) return null;
    ramp.push(entry.trim());
  }
  return ramp;
}

function parseColors(value: unknown): AppThemeColors | null {
  if (!isObject(value)) return null;
  const [neutral, accent] = [parseRamp(value.neutral), parseRamp(value.accent)];
  const { white, black, page, text } = value;
  if (!neutral || !accent) return null;
  if (!isThemeColor(white) || !isThemeColor(black)) return null;
  if (!isThemeColor(page) || !isThemeColor(text)) return null;
  return {
    neutral,
    accent,
    white: white.trim(),
    black: black.trim(),
    page: page.trim(),
    text: text.trim(),
  };
}

function parseFamilies(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > MAX_FONT_FAMILIES) return null;
  const families: string[] = [];
  for (const entry of value) {
    if (typeof entry !== 'string') return null;
    const family = entry.trim().replace(/\s+/g, ' ');
    if (!FONT_FAMILY.test(family)) return null;
    families.push(family);
  }
  return families;
}

function numberWithin(value: unknown, range: { min: number; max: number }): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value >= range.min && value <= range.max ? value : null;
}

/** The id and name every entry of the three lists has, or null. */
function parseIdAndName(value: Record<string, unknown>): { id: string; name: string } | null {
  const { id, name } = value;
  if (typeof id !== 'string' || !THEME_ID.test(id)) return null;
  if (typeof name !== 'string' || !name.trim() || name.trim().length > MAX_APP_THEME_NAME) {
    return null;
  }
  return { id, name: name.trim() };
}

/**
 * A colour theme as stored, or null for anything that is not one. Shape
 * only: whether its text can be read is `appThemeProblems`' question,
 * asked when a theme is saved.
 */
export function parseAppTheme(value: unknown): AppTheme | null {
  if (!isObject(value)) return null;
  const named = parseIdAndName(value);
  const [light, dark] = [parseColors(value.light), parseColors(value.dark)];
  if (!named || !light || !dark) return null;
  const { description } = value;
  return {
    ...named,
    description:
      typeof description === 'string' ? description.trim().slice(0, MAX_APP_THEME_DESCRIPTION) : '',
    light,
    dark,
  };
}

/** A font as stored, or null for anything that is not one. */
export function parseAppFont(value: unknown): AppFont | null {
  if (!isObject(value)) return null;
  const named = parseIdAndName(value);
  const [sans, mono] = [parseFamilies(value.sans), parseFamilies(value.mono)];
  return named && sans && mono ? { ...named, sans, mono } : null;
}

/** A spacing as stored, or null for anything that is not one. */
export function parseAppDensity(value: unknown): AppDensity | null {
  if (!isObject(value)) return null;
  const named = parseIdAndName(value);
  const scale = numberWithin(value.scale, DENSITY_SCALE);
  const spacing = numberWithin(value.spacing, DENSITY_SPACING);
  const radius = numberWithin(value.radius, RADIUS);
  if (!named || scale === null || spacing === null || radius === null) return null;
  return { ...named, scale, spacing, radius };
}

/** The pairs of colours the app sets text in, and the contrast each is held to. */
interface ContrastRule {
  what: string;
  ink: (colors: AppThemeColors) => string;
  on: (colors: AppThemeColors) => string;
  atLeast: number;
}

const stop = (ramp: string[], number: (typeof RAMP_STOPS)[number]): string =>
  ramp[RAMP_STOPS.indexOf(number)] ?? '';

const CONTRAST_RULES: Record<AppScheme, readonly ContrastRule[]> = {
  light: [
    {
      what: 'text (grey 900) on a card',
      ink: (c) => stop(c.neutral, 900),
      on: (c) => c.white,
      atLeast: 7,
    },
    {
      what: 'quiet text (grey 600) on a card',
      ink: (c) => stop(c.neutral, 600),
      on: (c) => c.white,
      atLeast: 4.5,
    },
    {
      what: 'quiet text (grey 600) on the page (grey 50)',
      ink: (c) => stop(c.neutral, 600),
      on: (c) => stop(c.neutral, 50),
      atLeast: 4.5,
    },
    {
      what: 'a link (accent 600) on a card',
      ink: (c) => stop(c.accent, 600),
      on: (c) => c.white,
      atLeast: 4.5,
    },
    {
      what: 'the page’s own text on the page',
      ink: (c) => c.text,
      on: (c) => c.page,
      atLeast: 7,
    },
  ],
  dark: [
    {
      what: 'text (grey 100) on a card (grey 900)',
      ink: (c) => stop(c.neutral, 100),
      on: (c) => stop(c.neutral, 900),
      atLeast: 7,
    },
    {
      what: 'quiet text (grey 400) on a card (grey 900)',
      ink: (c) => stop(c.neutral, 400),
      on: (c) => stop(c.neutral, 900),
      atLeast: 4.5,
    },
    {
      what: 'quiet text (grey 400) on a raised card (grey 800)',
      ink: (c) => stop(c.neutral, 400),
      on: (c) => stop(c.neutral, 800),
      atLeast: 4.5,
    },
    {
      what: 'a link (accent 400) on a card (grey 900)',
      ink: (c) => stop(c.accent, 400),
      on: (c) => stop(c.neutral, 900),
      atLeast: 4.5,
    },
    {
      what: 'a button’s label (white on accent 600)',
      ink: (c) => c.white,
      on: (c) => stop(c.accent, 600),
      atLeast: 4.5,
    },
    {
      what: 'the page’s own text on the page',
      ink: (c) => c.text,
      on: (c) => c.page,
      atLeast: 7,
    },
  ],
};

/** A ramp runs from light to dark: every stop is darker than the one before it. */
function runsLightToDark(ramp: string[]): boolean {
  return ramp.every((color, index) => {
    if (index === 0) return true;
    return (luminance(color) ?? 0) < (luminance(ramp[index - 1] ?? '') ?? 0);
  });
}

/**
 * What is wrong with a theme's colours, in words an administrator can act
 * on; empty for a theme that can be read. The pairs are the ones the app
 * really sets text in, so a theme that passes is legible on every page.
 */
export function appThemeProblems(theme: AppTheme): string[] {
  const problems: string[] = [];
  for (const scheme of APP_SCHEMES) {
    const colors = theme[scheme];
    for (const [name, ramp] of [
      ['greys', colors.neutral],
      ['accent', colors.accent],
    ] as const) {
      if (!runsLightToDark(ramp)) {
        problems.push(`${scheme}: the ${name} must run from light (50) to dark (950).`);
      }
    }
    if ((luminance(colors.white) ?? 0) < 0.8) {
      problems.push(`${scheme}: white is too dark to be the lightest colour.`);
    }
    if ((luminance(colors.black) ?? 1) > 0.03) {
      problems.push(`${scheme}: black is too light to be the darkest colour.`);
    }
    for (const rule of CONTRAST_RULES[scheme]) {
      const ratio = contrast(rule.ink(colors), rule.on(colors));
      if (ratio < rule.atLeast) {
        problems.push(
          `${scheme}: ${rule.what} has a contrast of ${ratio.toFixed(1)}; it needs ${rule.atLeast}.`
        );
      }
    }
  }
  return problems;
}

interface Listed {
  id: string;
  name: string;
}

/** A stored list: what is not an entry is dropped, and so is a second with an id. */
function parseList<T extends Listed>(
  stored: unknown,
  parse: (value: unknown) => T | null,
  most: number
): T[] {
  const kept: T[] = [];
  if (!Array.isArray(stored)) return kept;
  for (const value of stored.slice(0, most)) {
    const entry = parse(value);
    if (entry && !kept.some((other) => other.id === entry.id)) kept.push(entry);
  }
  return kept;
}

/** A stored default: the id it names when that entry is in the list, else null. */
function parseDefault(stored: unknown, list: Listed[]): string | null {
  return typeof stored === 'string' && list.some((entry) => entry.id === stored) ? stored : null;
}

/** The organization's three lists as stored. */
export function parseOrgAppThemes(stored: unknown): OrgAppThemes {
  if (!isObject(stored)) return DEFAULT_ORG_APP_THEMES;
  const themes = parseList(stored.themes, parseAppTheme, MAX_APP_THEMES);
  const fonts = parseList(stored.fonts, parseAppFont, MAX_APP_FONTS);
  const densities = parseList(stored.densities, parseAppDensity, MAX_APP_DENSITIES);
  return {
    themes,
    default: parseDefault(stored.default, themes),
    fonts,
    defaultFont: parseDefault(stored.defaultFont, fonts),
    densities,
    defaultDensity: parseDefault(stored.defaultDensity, densities),
  };
}

export type CheckedOrgAppThemes = { ok: true; value: OrgAppThemes } | { ok: false; error: string };

/** The words a refusal uses for each list. */
interface ListWords {
  one: string;
  many: string;
  needs: string;
}

const THEME_WORDS: ListWords = {
  one: 'theme',
  many: 'themes',
  needs: 'an id, a name, and light and dark colours',
};
const FONT_WORDS: ListWords = {
  one: 'font',
  many: 'fonts',
  needs: 'an id, a name, and font families for words and for code',
};
const DENSITY_WORDS: ListWords = {
  one: 'spacing',
  many: 'spacings',
  needs: `an id, a name, a scale from ${DENSITY_SCALE.min} to ${DENSITY_SCALE.max}, a spacing from ${DENSITY_SPACING.min} to ${DENSITY_SPACING.max} and a radius from ${RADIUS.min} to ${RADIUS.max}`,
};

/**
 * One list of a save: every entry well formed, no two alike in id or
 * name, at least one entry, and the default one of them. The error is a
 * sentence for the administrator.
 */
function checkList<T extends Listed>(
  entries: unknown,
  named: unknown,
  parse: (value: unknown) => T | null,
  most: number,
  words: ListWords
): { list: T[]; default: string } | string {
  if (!Array.isArray(entries) || entries.length === 0) return `Keep at least one ${words.one}.`;
  if (entries.length > most) return `At most ${most} ${words.many}.`;
  const list: T[] = [];
  for (const value of entries) {
    const entry = parse(value);
    if (!entry) {
      const name = isObject(value) && typeof value.name === 'string' ? value.name.trim() : '';
      return `${name ? `“${name}”` : `A ${words.one}`} is not a whole ${words.one}: it needs ${words.needs}.`;
    }
    if (list.some((kept) => kept.id === entry.id)) {
      return `Two ${words.many} have the id ${entry.id}.`;
    }
    if (list.some((kept) => kept.name.toLowerCase() === entry.name.toLowerCase())) {
      return `Two ${words.many} are named ${entry.name}.`;
    }
    list.push(entry);
  }
  if (typeof named !== 'string' || !list.some((entry) => entry.id === named)) {
    return `The default ${words.one} must be one of the ${words.many}.`;
  }
  return { list, default: named };
}

/**
 * An administrator's save, checked whole before anything is written: each
 * of the three lists by `checkList`, and every colour theme legible.
 */
export function checkOrgAppThemes(body: unknown): CheckedOrgAppThemes {
  if (!isObject(body)) {
    return { ok: false, error: 'Expected { themes, fonts, densities } and a default for each.' };
  }
  const themes = checkList(body.themes, body.default, parseAppTheme, MAX_APP_THEMES, THEME_WORDS);
  if (typeof themes === 'string') return { ok: false, error: themes };
  for (const theme of themes.list) {
    const [problem] = appThemeProblems(theme);
    if (problem) return { ok: false, error: `“${theme.name}” is hard to read. ${problem}` };
  }
  const fonts = checkList(body.fonts, body.defaultFont, parseAppFont, MAX_APP_FONTS, FONT_WORDS);
  if (typeof fonts === 'string') return { ok: false, error: fonts };
  const densities = checkList(
    body.densities,
    body.defaultDensity,
    parseAppDensity,
    MAX_APP_DENSITIES,
    DENSITY_WORDS
  );
  if (typeof densities === 'string') return { ok: false, error: densities };
  return {
    ok: true,
    value: {
      themes: themes.list,
      default: themes.default,
      fonts: fonts.list,
      defaultFont: fonts.default,
      densities: densities.list,
      defaultDensity: densities.default,
    },
  };
}

/** A person's pick as stored: an entry's id, or null to follow the organization's default. */
export function parseAppThemePick(value: unknown): string | null {
  return typeof value === 'string' && THEME_ID.test(value) ? value : null;
}

/** The entry a pick names, else the list's default, else its first; null for an empty list. */
function resolve<T extends Listed>(list: T[], pick: string | null, named: string | null): T | null {
  const byId = (id: string | null): T | undefined =>
    id === null ? undefined : list.find((entry) => entry.id === id);
  return byId(pick) ?? byId(named) ?? list[0] ?? null;
}

/**
 * The colour theme a person is shown: their pick, else the organization's
 * default, else the first of the list. A pick whose theme has since been
 * deleted follows the default. Null only when there are no themes at all,
 * and the app is drawn as its stylesheet draws it.
 */
export function resolveAppTheme(org: OrgAppThemes, pick: string | null): AppTheme | null {
  return resolve(org.themes, pick, org.default);
}

/** The font a person is shown, found as `resolveAppTheme` finds a theme. */
export function resolveAppFont(org: OrgAppThemes, pick: string | null): AppFont | null {
  return resolve(org.fonts, pick, org.defaultFont);
}

/** The spacing a person is shown, found as `resolveAppTheme` finds a theme. */
export function resolveAppDensity(org: OrgAppThemes, pick: string | null): AppDensity | null {
  return resolve(org.densities, pick, org.defaultDensity);
}

/** All three for a person's picks; `null` picks draw the organization's defaults. */
export function resolveAppLook(org: OrgAppThemes, picks: AppLookPicks | null): AppLook {
  return {
    theme: resolveAppTheme(org, picks?.appTheme ?? null),
    font: resolveAppFont(org, picks?.appFont ?? null),
    density: resolveAppDensity(org, picks?.appDensity ?? null),
  };
}

// ---------------------------------------------------------------------------
// Drawing a theme
// ---------------------------------------------------------------------------

/** A font list as CSS writes one: bundled fonts by their variable, names with spaces quoted. */
export function fontFamilyCss(families: string[]): string {
  return families
    .map((family) => {
      const lower = family.toLowerCase();
      if (GENERIC_FAMILIES.has(lower)) return lower;
      return BUNDLED_FONTS[lower] ?? (family.includes(' ') ? `"${family}"` : family);
    })
    .join(', ');
}

/**
 * One scheme's colours as the variables the app is styled with: Tailwind's
 * `gray` and `blue` ramps, `white` and `black`, and the few of the app's
 * own that globals.css declares.
 */
export function schemeVariables(colors: AppThemeColors, scheme: AppScheme): [string, string][] {
  const neutral = (number: (typeof RAMP_STOPS)[number]): string => stop(colors.neutral, number);
  const variables: [string, string][] = [];
  RAMP_STOPS.forEach((number, index) => {
    variables.push([`--color-gray-${number}`, colors.neutral[index] ?? '']);
  });
  RAMP_STOPS.forEach((number, index) => {
    variables.push([`--color-blue-${number}`, colors.accent[index] ?? '']);
  });
  variables.push(
    ['--color-white', colors.white],
    ['--color-black', colors.black],
    ['--background', colors.page],
    ['--foreground', colors.text],
    ['--border', scheme === 'light' ? neutral(200) : neutral(800)],
    ['--muted', scheme === 'light' ? neutral(500) : neutral(400)]
  );
  return variables;
}

const round = (value: number): string => String(Number(value.toFixed(4)));

/** A font as variables: the app's own, and Tailwind's `font-sans` and `font-mono`. */
export function fontVariables(font: AppFont): [string, string][] {
  return [
    ['--app-font', fontFamilyCss(font.sans)],
    ['--font-sans', fontFamilyCss(font.sans)],
    ['--font-mono', fontFamilyCss(font.mono)],
  ];
}

/** A spacing as variables: the size of the root's text, Tailwind's spacing unit and its corner sizes. */
export function densityVariables(density: AppDensity): [string, string][] {
  return [
    ['--app-scale', round(density.scale)],
    ['--spacing', `${round(0.25 * density.spacing)}rem`],
    ...RADIUS_REM.map(([name, rem]): [string, string] => [
      `--radius-${name}`,
      `${round(rem * density.radius)}rem`,
    ]),
  ];
}

const block = (selector: string, variables: [string, string][]): string =>
  `${selector}{${variables.map(([name, value]) => `${name}:${value}`).join(';')}}`;

/**
 * The stylesheet that draws a look: the font and the spacing whatever the
 * scheme; the theme's light colours on a light page
 * and its dark on a dark one, chosen exactly as globals.css chooses its own
 * (`data-theme` on <html>, and the system's scheme where nothing has set
 * it). A part that is null sets nothing, and that part is drawn as the
 * app's stylesheet draws it. Every value was checked as a colour, a font
 * name or a number when it was read, so nothing here can close the rule it
 * is written in.
 */
export function appLookCss(look: AppLook): string {
  const { theme, font, density } = look;
  const always: [string, string][] = [
    ...(font ? fontVariables(font) : []),
    ...(density ? densityVariables(density) : []),
  ];
  const rules: string[] = [];
  if (always.length > 0 || theme) {
    rules.push(
      block(':root', [...always, ...(theme ? schemeVariables(theme.light, 'light') : [])])
    );
  }
  if (theme) {
    const dark = schemeVariables(theme.dark, 'dark');
    rules.push(
      `@media (prefers-color-scheme: dark){${block(":root:not([data-theme='light'])", dark)}}`,
      block(":root[data-theme='dark']", dark)
    );
  }
  return rules.join('\n');
}
