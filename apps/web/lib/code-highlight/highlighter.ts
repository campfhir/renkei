/**
 * The one highlighter: TextMate grammars and VS Code themes, as VS Code
 * itself colours code, run in the browser by Shiki. Everything that draws
 * code goes through it — a reply's fenced blocks, the tool-call panes,
 * the phone editor, the compare view and notebooks
 * (components/code-tokens.tsx), and Monaco, whose tokenizers are these
 * grammars too (lib/monaco/textmate.ts) — so a file reads the same
 * wherever it is shown, in the theme the person picked.
 *
 * Nothing is loaded until it is asked for: a grammar the first time a
 * language is drawn, a theme the first time it is drawn in, each its own
 * chunk. Loading is asynchronous and drawing is not, so a caller asks
 * whether a grammar or theme is ready, draws plain text while it is not,
 * and listens (`onHighlighter`) to draw again when it is.
 *
 * A theme goes by its pick (`builtin:<id>`, `org:<id>`, `own:<id>`): a
 * predefined theme is loaded by id from the highlighter's own, an
 * imported one is handed over as it is kept. An imported theme never
 * changes under its id — editing one is importing another — so a pick
 * loaded once stays good.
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

/** A style that sets CSS variables, which `CSSProperties` alone has no keys for. */
export type CssVars = CSSProperties & Record<`--${string}`, string>;

const isCssVar = (name: string): name is `--${string}` => name.startsWith('--');
const isGrammar = (id: string): id is BundledLanguage => id in bundledLanguages;
const isPredefined = (id: string): id is BundledTheme => id in bundledThemes;

let highlighter: HighlighterCore | null = null;
let starting: Promise<HighlighterCore> | null = null;
const loading = new Map<string, Promise<void>>();
const readyGrammars = new Set<string>();
const readyThemes = new Set<string>();
/** Picks whose theme would not load (a predefined id this build no longer has). */
const lostThemes = new Set<string>();

let version = 0;
const listeners = new Set<() => void>();

function changed(): void {
  version++;
  for (const listener of listeners) listener();
}

/** Hear when a grammar or a theme has loaded; the answer stops listening. */
export function onHighlighter(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Counts what has loaded, for `useSyncExternalStore`. */
export function highlighterVersion(): number {
  return version;
}

function start(): Promise<HighlighterCore> {
  starting ??= createHighlighterCore({
    themes: [],
    langs: [],
    // The browser's own regular expressions: no WebAssembly to fetch. A
    // pattern it cannot run is skipped rather than failing the grammar.
    engine: createJavaScriptRegexEngine({ forgiving: true }),
  }).then((made) => {
    highlighter = made;
    return made;
  });
  return starting;
}

/** The highlighter once it has started, for Monaco's tokenizers. */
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
 * The grammar that colours a language word — a fence's (`ts`, `postgres`),
 * or one of Monaco's language ids — or nothing when no grammar knows it
 * and the code is drawn plain.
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

/** Each ready theme as a VS Code theme, for what reads its rules itself (Monaco's semantic tokens). */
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
 * The name the highlighter knows a theme by, once it is ready: its pick,
 * or the app's default for the scheme when the pick's theme would not load.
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

/** A ready theme as the highlighter holds it: its name there, background and foreground. */
export function loadedTheme(resolved: ResolvedCodeTheme, scheme: CodeScheme) {
  if (!highlighter || !themeReady(resolved, scheme)) return null;
  return highlighter.getTheme(nameOf(resolved, scheme));
}

/** A ready theme as the VS Code theme it was loaded from. */
export function themeSource(name: string): VsCodeTheme | undefined {
  return sources.get(name);
}

/** The grammars that have loaded. */
export function readyGrammarList(): string[] {
  return [...readyGrammars];
}

/** One run of text in one style. */
export interface CodeToken {
  text: string;
  /** `--code-light`, `--code-dark` and the font-style variables beside them (globals.css). */
  style: CssVars;
}

export interface CodeTokens {
  /** One list per line of the text. */
  lines: CodeToken[][];
  /** The two themes' background and foreground, as the surface's CSS variables. */
  surface: CssVars;
}

/**
 * `text` as tokens coloured for both schemes at once, or null while
 * either theme is still loading. A language with no grammar, one whose
 * grammar is not ready yet, and text past HIGHLIGHT_LIMIT come back as
 * plain lines in the themes' foreground: colouring a 200 KB file costs
 * more than it shows.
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
