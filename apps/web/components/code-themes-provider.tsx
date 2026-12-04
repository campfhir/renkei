'use client';

/**
 * The code themes this person sees, given to everything under the app
 * layout that draws code. The layout resolves them — the person's pick,
 * else the organization's default, else the app's, and the extensions
 * drawn in a theme of their own (@renkei/user-prefs' `pageCodeThemes`) —
 * and renders this once; a saved change re-renders the layout
 * (preferences-sync.tsx) and with it this. React reads the context
 * (components/code-tokens.tsx); Monaco, which is not React, reads the
 * same value from lib/code-highlight/page-themes.ts.
 */

import { useEffect, useMemo, type ReactNode } from 'react';
import type { PageCodeThemes } from '@renkei/user-prefs/prefs';
import { PageCodeThemesContext } from '@/components/code-tokens';
import { setPageThemes } from '@/lib/code-highlight/page-themes';

export default function CodeThemesProvider({
  themes,
  children,
}: {
  themes: PageCodeThemes;
  children: ReactNode;
}) {
  // The layout hands over a new object on every render; what it says
  // changes only when a pick, a rule or a theme does.
  const said = JSON.stringify(themes);
  const value = useMemo(() => themes, [said]);
  useEffect(() => {
    setPageThemes(value);
  }, [value]);
  return <PageCodeThemesContext.Provider value={value}>{children}</PageCodeThemesContext.Provider>;
}
