import { readFileSync } from 'fs';
import { DEFAULT_CODE_THEME, splitCodeThemeRef } from '@renkei/user-prefs/prefs';
import { BUILTIN_CODE_THEMES, builtinCodeTheme, isBuiltinCodeTheme } from './catalog';

/**
 * why: the highlighter's own list of themes is read from its package as text:
 * the module is ESM, loaded in the browser, and this suite only needs each
 * theme's id and whether it is light or dark.
 */
function shippedThemes(): { id: string; scheme: string }[] {
  const source = readFileSync(require.resolve('shiki/dist/themes.mjs'), 'utf8');
  const entries = [
    ...source.matchAll(/"id": "([^"]+)",\s*"displayName": "[^"]+",\s*"type": "(light|dark)"/g),
  ];
  return entries.map((entry) => ({ id: entry[1], scheme: entry[2] }));
}

describe('the predefined code themes', () => {
  it('are the themes the highlighter ships, each for the scheme it is made for', () => {
    const shipped = shippedThemes();
    expect(shipped.length).toBeGreaterThan(40);
    expect(BUILTIN_CODE_THEMES.map(({ id, scheme }) => ({ id, scheme }))).toEqual(shipped);
  });

  it('include the app’s default for each scheme', () => {
    for (const scheme of ['light', 'dark'] as const) {
      const id = splitCodeThemeRef(DEFAULT_CODE_THEME[scheme])?.id ?? '';
      expect(isBuiltinCodeTheme(id, scheme)).toBe(true);
    }
  });

  it('tell a theme’s scheme, and know no theme they do not list', () => {
    expect(builtinCodeTheme('dracula')).toEqual({
      id: 'dracula',
      name: 'Dracula Theme',
      scheme: 'dark',
    });
    expect(isBuiltinCodeTheme('dracula', 'light')).toBe(false);
    expect(isBuiltinCodeTheme('no-such-theme', 'dark')).toBe(false);
  });
});
