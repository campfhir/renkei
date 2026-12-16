/**
 * why: React reads the page's code themes from the context the app layout
 * provides (components/code-themes-provider.tsx); the same value is kept here
 * for what is not React: Monaco's setup (lib/monaco/setup.ts) reads it and
 * hears about a change. Kept apart from both the highlighter and Monaco so
 * the layout pulls neither into every page.
 */

import { DEFAULT_CODE_THEME, type PageCodeThemes } from '@renkei/user-prefs/prefs';

/** invariant: what a page with no person behind it draws in. */
export const DEFAULT_PAGE_CODE_THEMES: PageCodeThemes = {
  light: { ref: DEFAULT_CODE_THEME.light, theme: null },
  dark: { ref: DEFAULT_CODE_THEME.dark, theme: null },
  byExtension: [],
};

let current = DEFAULT_PAGE_CODE_THEMES;
const listeners = new Set<() => void>();

export function pageThemes(): PageCodeThemes {
  return current;
}

export function setPageThemes(next: PageCodeThemes): void {
  if (next === current) return;
  current = next;
  for (const listener of listeners) listener();
}

export function onPageThemes(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
