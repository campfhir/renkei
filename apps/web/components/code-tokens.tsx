'use client';

/**
 * why: a surface is drawn in the pair of themes for its file's extension,
 * light and dark at once. Every token carries both colours as CSS
 * variables and the page's scheme picks one (globals.css, `.code-themed`),
 * so switching scheme redraws nothing. The surface takes the theme's own
 * background and foreground the same way: spread `surface` onto the
 * element that holds the code.
 *
 * invariant: until the themes have loaded the text is drawn plain, on the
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

export const PageCodeThemesContext = createContext<PageCodeThemes>(DEFAULT_PAGE_CODE_THEMES);

export interface CodeSurface {
  className?: string;
  style?: CSSProperties;
  'data-code-theme'?: string;
}

export interface DrawnCode {
  /** invariant: null while the themes load. */
  lines: CodeToken[][] | null;
  surface: CodeSurface;
}

const NO_EXTENSIONS: readonly string[] = [];

/**
 * invariant: `language` is a fence's word or a Monaco language id, and
 * nothing for plain text. `extensions` are lib/chat/code-languages.ts's
 * `codeExtensions`.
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
    // why: `loaded` counts what the highlighter has ready: a grammar or
    // theme arriving draws this again.
  }, [text, grammar, pair, loaded]);
}

export function tokenSpans(line: readonly CodeToken[]): ReactNode[] {
  return line.map((token, index) => (
    <span key={index} className="tk" style={token.style}>
      {token.text}
    </span>
  ));
}

export function codeText(drawn: DrawnCode, text: string): ReactNode {
  if (!drawn.lines) return text;
  return drawn.lines.map((line, index) => (
    <span key={index}>
      {index > 0 ? '\n' : null}
      {tokenSpans(line)}
    </span>
  ));
}
