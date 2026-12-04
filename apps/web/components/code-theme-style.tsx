'use client';

/**
 * The code theme this person sees, put over the built-in palette: a
 * stylesheet for everything drawn with the highlighter's classes
 * (globals.css's `--hl-*` variables), and the same colours handed to
 * Monaco's side (lib/code-theme-colors.ts). The app layout resolves the
 * two themes — the person's pick, else the organization's default, else
 * the built-in — and the extensions drawn in a theme of their own, and
 * renders this once; a saved change re-renders the layout
 * (preferences-sync.tsx) and with it this.
 *
 * The stylesheet's text is built from colours checked to be `#rrggbb`
 * (codeThemeCss), which is why it can be set as it is.
 */

import { useEffect } from 'react';
import { codeThemeCss, type CodeColors, type ExtensionCodeColors } from '@renkei/user-prefs/prefs';
import { setCodeThemeColors } from '@/lib/code-theme-colors';

export default function CodeThemeStyle({
  light,
  dark,
  byExtension,
}: {
  light: CodeColors;
  dark: CodeColors;
  byExtension: ExtensionCodeColors[];
}) {
  useEffect(() => {
    setCodeThemeColors({ light, dark, byExtension });
  }, [light, dark, byExtension]);
  const css = codeThemeCss(light, dark, byExtension);
  if (!css) return null;
  return <style data-code-theme dangerouslySetInnerHTML={{ __html: css }} />;
}
