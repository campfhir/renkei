/**
 * why: everything that draws code goes through this one highlighter (a
 * reply's fenced blocks, the tool-call panes, the phone editor, the compare
 * view and notebooks in components/code-tokens.tsx, and Monaco, whose
 * tokenizers are these grammars too: lib/monaco/textmate.ts), so a file reads
 * the same wherever it is shown, in the theme the person picked.
 *
 * invariant: nothing is loaded until it is asked for, each grammar and theme
 * its own chunk. Loading is asynchronous and drawing is not, so a caller
 * draws plain text while a grammar or theme is not ready and listens
 * (`onHighlighter`) to draw again when it is.
 *
 * invariant: an imported theme never changes under its id (editing one is
 * importing another), so a pick loaded once stays good.
 */

import { createHighlighterCore, type HighlighterCore, type ThemeRegistration } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import type { CSSProperties } from 'react';
import { bundledLanguages, type BundledLanguage } from 'shiki/langs';
import { bundledThemes, type BundledTheme } from 'shiki/themes';
import {
  DEFAULT_CODE_THEME,
  sanitizeVsCodeTheme,
  splitCodeThemeRef,
  type CodeScheme,
  type CodeThemePair,
  type ResolvedCodeTheme,
  type VsCodeTheme,
} from '@renkei/user-prefs/prefs';
import { grammarWord, HIGHLIGHT_LIMIT } from '@/lib/chat/code-languages';

/** why: `CSSProperties` alone has no keys for CSS variables. */
export type CssVars = CSSProperties & Record<`--${string}`, string>;

const isCssVar = (name: string): name is `--${string}` => name.startsWith('--');
const isGrammar = (id: string): id is BundledLanguage => id in bundledLanguages;
const isPredefined = (id: string): id is BundledTheme => id in bundledThemes;

let highlighter: HighlighterCore | null = null;
let starting: Promise<HighlighterCore> | null = null;
const loading = new Map<string, Promise<void>>();
const readyGrammars = new Set<string>();
const readyThemes = new Set<string>();
/** invariant: picks whose theme would not load (a predefined id this build no longer has). */
const lostThemes = new Set<string>();

let version = 0;
const listeners = new Set<() => void>();

function changed(): void {
  version++;
  for (const listener of listeners) listener();
}

export function onHighlighter(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** why: a count of what has loaded, for `useSyncExternalStore`. */
export function highlighterVersion(): number {
  return version;
}

function start(): Promise<HighlighterCore> {
  starting ??= createHighlighterCore({
    themes: [],
    langs: [],
    // vendor: the browser's own regular expressions, so there is no
    // WebAssembly to fetch. A pattern it cannot run is skipped rather than
    // failing the grammar.
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  }).then((made) => {
    highlighter = made;
    return made;
  });
  return starting;
}

/** why: exported for Monaco's tokenizers. */
export function startedHighlighter(): Promise<HighlighterCore> {
  return start();
}

function once(key: string, load: () => Promise<void>): Promise<void> {
  let pending = loading.get(key);
  if (!pending) {
    pending = load().then(changed, changed);
    loading.set(key, pending);
  }
  return pending;
}

/**
 * invariant: `word` is a fence's language (`ts`, `postgres`) or one of
 * Monaco's language ids. Nothing back means no grammar knows it and the code
 * is drawn plain.
 */
export function codeGrammar(word: string | null | undefined): string | undefined {
  if (!word) return undefined;
  const id = grammarWord(word);
  return isGrammar(id) ? id : undefined;
}

export function grammarReady(grammar: string): boolean {
  return readyGrammars.has(grammar);
}

export function loadGrammar(grammar: string): Promise<void> {
  return once(`grammar ${grammar}`, async () => {
    if (!isGrammar(grammar)) return;
    const made = await start();
    await made.loadLanguage(bundledLanguages[grammar]);
    readyGrammars.add(grammar);
  });
}

/** why: kept as VS Code themes for what reads a theme's rules itself (Monaco's semantic tokens). */
const sources = new Map<string, VsCodeTheme>();

async function registration(resolved: ResolvedCodeTheme): Promise<ThemeRegistration> {
  if (resolved.theme) {
    sources.set(resolved.ref, resolved.theme);
    const { type, colors, tokenColors } = resolved.theme;
    return { name: resolved.ref, type, colors, tokenColors };
  }
  const id = splitCodeThemeRef(resolved.ref)?.id ?? '';
  if (!isPredefined(id)) throw new Error(`no predefined theme ${id}`);
  const loaded = await bundledThemes[id]();
  const source = sanitizeVsCodeTheme(loaded.default);
  if (source) sources.set(resolved.ref, source);
  return { ...loaded.default, name: resolved.ref };
}

/**
 * invariant: a ready theme's name in the highlighter is its pick, or the
 * app's default for the scheme when the pick's theme would not load.
 */
function nameOf(resolved: ResolvedCodeTheme, scheme: CodeScheme): string {
  return lostThemes.has(resolved.ref) ? DEFAULT_CODE_THEME[scheme] : resolved.ref;
}

export function themeReady(resolved: ResolvedCodeTheme, scheme: CodeScheme): boolean {
  return readyThemes.has(nameOf(resolved, scheme));
}

export function loadTheme(resolved: ResolvedCodeTheme, scheme: CodeScheme): Promise<void> {
  return once(`theme ${resolved.ref}`, async () => {
    const made = await start();
    try {
      await made.loadTheme(await registration(resolved));
      readyThemes.add(resolved.ref);
    } catch {
      lostThemes.add(resolved.ref);
      await loadTheme({ ref: DEFAULT_CODE_THEME[scheme], theme: null }, scheme);
    }
  });
}

export function loadedTheme(resolved: ResolvedCodeTheme, scheme: CodeScheme) {
  if (!highlighter || !themeReady(resolved, scheme)) return null;
  return highlighter.getTheme(nameOf(resolved, scheme));
}

export function themeSource(name: string): VsCodeTheme | undefined {
  return sources.get(name);
}

export function readyGrammarList(): string[] {
  return [...readyGrammars];
}

export interface CodeToken {
  text: string;
  /**
   * invariant: `--code-light`, `--code-dark` and the font-style variables
   * beside them (globals.css).
   */
  style: CssVars;
}

export interface CodeTokens {
  /** invariant: one list per line of the text. */
  lines: CodeToken[][];
  /** invariant: the two themes' background and foreground, as the surface's CSS variables. */
  surface: CssVars;
}

/**
 * invariant: null while either theme is still loading.
 *
 * why: text past HIGHLIGHT_LIMIT comes back as plain lines in the themes'
 * foreground, as a language with no ready grammar does: colouring a 200 KB
 * file costs more than it shows.
 */
export function codeTokens(
  text: string,
  grammar: string | undefined,
  pair: CodeThemePair
): CodeTokens | null {
  const light = loadedTheme(pair.light, 'light');
  const dark = loadedTheme(pair.dark, 'dark');
  if (!highlighter || !light || !dark) return null;
  const coloured = grammar && grammarReady(grammar) && text.length <= HIGHLIGHT_LIMIT;
  const { tokens } = highlighter.codeToTokens(text, {
    lang: coloured ? grammar : 'text',
    themes: { light: light.name, dark: dark.name },
    defaultColor: false,
    cssVariablePrefix: '--code-',
  });
  return {
    lines: tokens.map((line) =>
      line.map((token) => {
        const style: CssVars = {};
        for (const [name, value] of Object.entries(token.htmlStyle ?? {})) {
          if (isCssVar(name)) style[name] = value;
        }
        return { text: token.content, style };
      })
    ),
    surface: {
      '--code-light-bg': light.bg,
      '--code-light-fg': light.fg,
      '--code-dark-bg': dark.bg,
      '--code-dark-fg': dark.fg,
    },
  };
}
