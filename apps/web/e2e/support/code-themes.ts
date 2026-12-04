/**
 * VS Code colour themes for specs: a theme file as an editor writes one
 * (what "Import a theme file" is given), and the same theme as the app
 * keeps an imported one (what a spec stages through the preferences
 * route).
 */

type Scheme = 'light' | 'dark';

/** A small VS Code theme: a background, and a colour for keywords and for strings. */
export function vsCodeTheme(
  name: string,
  type: Scheme,
  colors: { background: string; keywords: string; strings: string }
) {
  return {
    name,
    type,
    colors: {
      'editor.background': colors.background,
      'editor.foreground': type === 'light' ? '#222222' : '#dddddd',
    },
    tokenColors: [
      {
        scope: ['keyword', 'storage.type', 'storage.modifier'],
        settings: { foreground: colors.keywords },
      },
      { scope: 'string', settings: { foreground: colors.strings } },
      { scope: 'comment', settings: { foreground: '#888888', fontStyle: 'italic' } },
    ],
  };
}

/** The theme file a person would choose: JSON with a comment, as VS Code writes them. */
export function themeFile(theme: ReturnType<typeof vsCodeTheme>) {
  return {
    name: `${theme.name.toLowerCase().replace(/\s+/g, '-')}-color-theme.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(`// ${theme.name}\n${JSON.stringify(theme, null, 2)}\n`),
  };
}

/** A theme as one of a person's imported themes, for `PATCH /api/preferences`. */
export function importedTheme(id: string, theme: ReturnType<typeof vsCodeTheme>) {
  return { id, name: theme.name, scheme: theme.type, theme: { ...theme, semanticTokenColors: {} } };
}
