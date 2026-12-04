/**
 * The code theme this page draws in, light and dark, for what cannot read
 * a stylesheet: Monaco takes literal colours (lib/monaco/setup.ts). The
 * app layout puts the resolved themes here (components/code-theme-style.tsx)
 * and Monaco, if it is ever loaded, reads them and hears about a change.
 * Kept apart from Monaco's setup so the layout does not pull the editor
 * into every page.
 */

import {
  BUILT_IN_CODE_THEMES,
  sameCodeColors,
  type CodeColors,
  type ExtensionCodeColors,
} from '@renkei/user-prefs/prefs';

export interface CodeThemeColors {
  light: CodeColors;
  dark: CodeColors;
  /** The extensions drawn in colours of their own (codeColorsByExtension). */
  byExtension: readonly ExtensionCodeColors[];
}

let current: CodeThemeColors = {
  light: BUILT_IN_CODE_THEMES.light.colors,
  dark: BUILT_IN_CODE_THEMES.dark.colors,
  byExtension: [],
};
const listeners = new Set<() => void>();

function same(a: CodeThemeColors, b: CodeThemeColors): boolean {
  return (
    sameCodeColors(a.light, b.light) &&
    sameCodeColors(a.dark, b.dark) &&
    a.byExtension.length === b.byExtension.length &&
    a.byExtension.every((entry, index) => {
      const other = b.byExtension[index];
      return (
        entry.extension === other.extension &&
        sameCodeColors(entry.light, other.light) &&
        sameCodeColors(entry.dark, other.dark)
      );
    })
  );
}

export function codeThemeColors(): CodeThemeColors {
  return current;
}

export function setCodeThemeColors(next: CodeThemeColors): void {
  if (same(current, next)) return;
  current = next;
  for (const listener of listeners) listener();
}

/** Hear about a change of theme; the answer stops listening. */
export function onCodeThemeColors(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
