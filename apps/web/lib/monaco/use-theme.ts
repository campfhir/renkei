'use client';

/**
 * The Monaco theme an editor showing `path` is drawn in right now: light
 * or dark as the page is (use-dark-theme.ts), and the extension's own
 * theme when the person's or the organization's rules give it one
 * (setup.ts's `monacoThemeFor`). Re-read when the themes change, so a
 * rule saved while a file is open reaches it.
 */

import { useEffect, useSyncExternalStore } from 'react';
import { codeThemeColors, onCodeThemeColors } from '@/lib/code-theme-colors';
import { monacoThemeFor, noteMonacoTheme } from './setup';
import { useMonacoDark } from './use-dark-theme';

export function useMonacoTheme(path: string): string {
  const dark = useMonacoDark();
  // The snapshot is the store's object: it is replaced only when a colour changes.
  useSyncExternalStore(onCodeThemeColors, codeThemeColors, codeThemeColors);
  const theme = monacoThemeFor(dark, path);
  useEffect(() => {
    noteMonacoTheme(theme);
  }, [theme]);
  return theme;
}
