'use client';

/**
 * The Monaco theme an editor is drawn in right now: the person's code
 * theme for the page's scheme (use-dark-theme.ts) or, for an editor
 * showing `path`, the theme their rules or the organization's give its
 * extension. The theme is one of the highlighter's (textmate.ts); until
 * it has loaded the editor is drawn in Monaco's plain `vs` or `vs-dark`.
 * Re-read when the themes change, so a pick saved while a file is open
 * reaches it.
 */

import { useContext, useEffect, useMemo, useSyncExternalStore } from 'react';
import * as monacoEditor from 'monaco-editor';
import { codeExtensionOf, codeThemesFor } from '@renkei/user-prefs/prefs';
import { PageCodeThemesContext } from '@/components/code-tokens';
import {
  highlighterVersion,
  loadTheme,
  onHighlighter,
  themeReady,
} from '@/lib/code-highlight/highlighter';
import { applyTextmateTheme, defineTextmateTheme } from './textmate';
import { useMonacoDark } from './use-dark-theme';

export function useMonacoTheme(path?: string): string {
  const dark = useMonacoDark();
  const scheme = dark ? 'dark' : 'light';
  const page = useContext(PageCodeThemesContext);
  const resolved = useMemo(() => {
    const extension = path === undefined ? null : codeExtensionOf(path);
    return codeThemesFor(page, extension === null ? [] : [extension])[scheme];
  }, [page, path, scheme]);
  const loaded = useSyncExternalStore(onHighlighter, highlighterVersion, () => 0);
  const ready = loaded >= 0 && themeReady(resolved, scheme);
  const name = ready ? defineTextmateTheme(monacoEditor, resolved, scheme) : null;

  useEffect(() => {
    if (!ready) void loadTheme(resolved, scheme);
    else void applyTextmateTheme(monacoEditor, resolved, scheme);
  }, [ready, resolved, scheme]);

  return name ?? (dark ? 'vs-dark' : 'vs');
}
