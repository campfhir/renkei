type Scheme = 'light' | 'dark';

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

/** vendor: VS Code writes its theme files as JSON with comments, so this one carries one. */
export function themeFile(theme: ReturnType<typeof vsCodeTheme>) {
  return {
    name: `${theme.name.toLowerCase().replace(/\s+/g, '-')}-color-theme.json`,
    mimeType: 'application/json',
    buffer: Buffer.from(`// ${theme.name}\n${JSON.stringify(theme, null, 2)}\n`),
  };
}

export function importedTheme(id: string, theme: ReturnType<typeof vsCodeTheme>) {
  return { id, name: theme.name, scheme: theme.type, theme: { ...theme, semanticTokenColors: {} } };
}
