'use client';

/**
 * Source text as coloured tokens, for everything that is not Monaco: a
 * reply's fenced blocks, the chat's tool-call panes, the touch-screen
 * editor's backdrop, the compare view, a notebook's cells. The colouring
 * is the highlighter's (lib/code-highlight/highlighter.ts: TextMate
 * grammars, VS Code themes); this is the React side of it — which themes
 * this page draws in, asking for what is not loaded yet, and the spans.
 *
 * A surface is drawn in the pair of themes for its file's extension
 * (`codeThemesFor`: a rule's pair, else the usual one), light and dark at
 * once: every token carries both colours as CSS variables and the page's
 * scheme picks one (globals.css, `.code-themed`), so switching scheme
 * redraws nothing. The surface takes the theme's own background and
 * foreground the same way — spread `surface` onto the element that holds
 * the code. Until the themes have loaded the text is drawn plain on the
 * page's own colours.
 */

import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { codeThemesFor, type PageCodeThemes } from '@renkei/user-prefs/prefs';
import {
  codeGrammar,
  codeTokens,
  grammarReady,
  highlighterVersion,
  loadGrammar,
  loadTheme,
  onHighlighter,
  themeReady,
  type CodeToken,
} from '@/lib/code-highlight/highlighter';
import { DEFAULT_PAGE_CODE_THEMES } from '@/lib/code-highlight/page-themes';

/** The themes this page draws code in; the app layout provides them. */
export const PageCodeThemesContext = createContext<PageCodeThemes>(DEFAULT_PAGE_CODE_THEMES);

/** What the element holding the code is given: the themes' surface, once they are loaded. */
export interface CodeSurface {
  className?: string;
  style?: CSSProperties;
  /** The light and the dark theme drawn in, by their picks. */
  'data-code-theme'?: string;
}

export interface DrawnCode {
  /** One list of tokens per line, or null while the themes load. */
  lines: CodeToken[][] | null;
  surface: CodeSurface;
}

const NO_EXTENSIONS: readonly string[] = [];

/**
 * `text` coloured as `language` — a fence's word or a Monaco language id;
 * nothing for plain text — in the themes for `extensions`
 * (lib/chat/code-languages.ts's `codeExtensions`).
 */
export function useCodeTokens(
  text: string,
  language: string | null | undefined,
  extensions: readonly string[] = NO_EXTENSIONS
): DrawnCode {
  const page = useContext(PageCodeThemesContext);
  const pair = useMemo(() => codeThemesFor(page, extensions), [page, extensions]);
  const grammar = codeGrammar(language);
  const loaded = useSyncExternalStore(onHighlighter, highlighterVersion, () => 0);

  useEffect(() => {
    if (!themeReady(pair.light, 'light')) void loadTheme(pair.light, 'light');
    if (!themeReady(pair.dark, 'dark')) void loadTheme(pair.dark, 'dark');
    if (grammar && !grammarReady(grammar)) void loadGrammar(grammar);
  }, [pair, grammar, loaded]);

  return useMemo(() => {
    const drawn = codeTokens(text, grammar, pair);
    if (!drawn) return { lines: null, surface: {} };
    return {
      lines: drawn.lines,
      surface: {
        className: 'code-themed',
        style: drawn.surface,
        'data-code-theme': `${pair.light.ref} ${pair.dark.ref}`,
      },
    };
    // `loaded` counts what the highlighter has ready: a grammar or theme
    // arriving draws this again.
  }, [text, grammar, pair, loaded]);
}

/** One line's tokens as spans. */
export function tokenSpans(line: readonly CodeToken[]): ReactNode[] {
  return line.map((token, index) => (
    <span key={index} className="tk" style={token.style}>
      {token.text}
    </span>
  ));
}

/** Drawn code as it sits in a `<pre>`: the lines' tokens, or the text itself while themes load. */
export function codeText(drawn: DrawnCode, text: string): ReactNode {
  if (!drawn.lines) return text;
  return drawn.lines.map((line, index) => (
    <span key={index}>
      {index > 0 ? '\n' : null}
      {tokenSpans(line)}
    </span>
  ));
}
