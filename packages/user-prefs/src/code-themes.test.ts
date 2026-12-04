import {
  DEFAULT_CODE_THEME,
  DEFAULT_ORG_CODE_THEMES,
  MAX_CODE_THEMES,
  MAX_CODE_THEME_RULES,
  checkOrgCodeThemes,
  codeExtensionOf,
  codeThemesFor,
  findCodeTheme,
  isHexColor,
  pageCodeThemes,
  parseCodeExtension,
  parseCodeThemeList,
  parseCodeThemeRef,
  parseCodeThemeRules,
  parseImportedCodeTheme,
  parseOrgCodeThemes,
  readVsCodeThemeFile,
  resolveCodeTheme,
  resolveCodeThemeFor,
  sanitizeVsCodeTheme,
  splitCodeExtensions,
  splitCodeThemeRef,
  type ImportedCodeTheme,
  type OrgCodeThemes,
  type PersonCodeThemes,
  type VsCodeTheme,
} from './code-themes';

/** A VS Code theme file, as an editor writes one. */
const DUSK_FILE = {
  name: 'Dusk',
  type: 'dark',
  colors: { 'editor.background': '#1E1E2E', 'editor.foreground': '#cdd6f4', 'tab.border': '#000' },
  tokenColors: [
    { scope: 'comment', settings: { foreground: '#6c7086', fontStyle: 'italic' } },
    { scope: ['keyword', 'storage.type'], settings: { foreground: '#cba6f7' } },
    { scope: 'string', settings: { foreground: '#a6e3a1' } },
  ],
  semanticTokenColors: { function: '#89b4fa', 'variable.readonly': { foreground: '#fab387' } },
};

const theme = (type: 'light' | 'dark', background: string): VsCodeTheme => ({
  type,
  colors: { 'editor.background': background, 'editor.foreground': '#333333' },
  tokenColors: [{ scope: 'comment', settings: { foreground: '#888888' } }],
  semanticTokenColors: {},
});

const imported = (id: string, scheme: 'light' | 'dark'): ImportedCodeTheme => ({
  id,
  name: id,
  scheme,
  theme: theme(scheme, scheme === 'light' ? '#ffffff' : '#101010'),
});

const builtin = (id: string) => id !== 'gone';
const NOBODY: PersonCodeThemes = {
  codeThemes: [],
  lightCodeTheme: null,
  darkCodeTheme: null,
  codeThemeRules: [],
};

describe('a VS Code theme as the app keeps it', () => {
  it('keeps the editor’s two colours, the token colours and the semantic colours', () => {
    expect(sanitizeVsCodeTheme(DUSK_FILE)).toEqual({
      type: 'dark',
      colors: { 'editor.background': '#1E1E2E', 'editor.foreground': '#cdd6f4' },
      tokenColors: DUSK_FILE.tokenColors,
      semanticTokenColors: DUSK_FILE.semanticTokenColors,
    });
  });

  it('never lets anything but a hex colour or a known font style through', () => {
    const kept = sanitizeVsCodeTheme({
      type: 'light',
      colors: { 'editor.background': 'url(x)', 'editor.foreground': 'red' },
      tokenColors: [
        { scope: 'comment', settings: { foreground: 'red; background: url(x)' } },
        { scope: 'string', settings: { foreground: '#0a0', fontStyle: 'italic; color: red' } },
        { scope: 'keyword', settings: { fontStyle: 'bold underline' } },
        { scope: 7, settings: { foreground: '#000000' } },
      ],
      semanticTokenColors: { function: 'javascript:alert(1)', class: { foreground: '#123456' } },
    });
    expect(kept).toEqual({
      type: 'light',
      colors: {},
      tokenColors: [
        { scope: 'string', settings: { foreground: '#0a0' } },
        { scope: 'keyword', settings: { fontStyle: 'bold underline' } },
      ],
      semanticTokenColors: { class: { foreground: '#123456' } },
    });
    expect(isHexColor('#12345')).toBe(false);
    expect(isHexColor('#1234')).toBe(true);
  });

  it('takes a theme that does not say light or dark by its background', () => {
    const tokenColors = [{ scope: 'comment', settings: { foreground: '#888888' } }];
    const of = (background: string) =>
      sanitizeVsCodeTheme({ colors: { 'editor.background': background }, tokenColors })?.type;
    expect(of('#fafafa')).toBe('light');
    expect(of('#1e1e1e')).toBe('dark');
    expect(sanitizeVsCodeTheme({ type: 'hcLight', tokenColors })?.type).toBe('light');
  });

  it('reads an older theme’s background from its token colour with no scope', () => {
    const kept = sanitizeVsCodeTheme({
      tokenColors: [
        { settings: { background: '#fdf6e3', foreground: '#657b83' } },
        { scope: 'comment', settings: { foreground: '#93a1a1' } },
      ],
    });
    expect(kept?.colors).toEqual({
      'editor.background': '#fdf6e3',
      'editor.foreground': '#657b83',
    });
    expect(kept?.type).toBe('light');
  });

  it('is not a theme without token colours', () => {
    expect(sanitizeVsCodeTheme({ colors: { 'editor.background': '#000000' } })).toBeNull();
    expect(sanitizeVsCodeTheme({ tokenColors: [] })).toBeNull();
    expect(sanitizeVsCodeTheme('dusk')).toBeNull();
  });
});

describe('importing a theme file', () => {
  it('reads a theme’s name, its scheme and its colours', () => {
    const read = readVsCodeThemeFile(JSON.stringify(DUSK_FILE), 'dusk-color-theme');
    expect(read).toMatchObject({ ok: true, name: 'Dusk', scheme: 'dark' });
    expect(read.ok && read.theme.colors['editor.background']).toBe('#1E1E2E');
  });

  it('reads VS Code’s JSON with comments and trailing commas, leaving strings alone', () => {
    const text = `{
      // A theme
      "name": "Slash // not a comment", /* block */
      "type": "light",
      "tokenColors": [
        { "scope": "comment", "settings": { "foreground": "#888888", }, },
      ],
    }`;
    expect(readVsCodeThemeFile(text, 'x')).toMatchObject({
      ok: true,
      name: 'Slash // not a comment',
      scheme: 'light',
    });
  });

  it('names a theme with no name after its file', () => {
    const { name: _name, ...unnamed } = DUSK_FILE;
    expect(readVsCodeThemeFile(JSON.stringify(unnamed), 'dusk-color-theme')).toMatchObject({
      name: 'dusk-color-theme',
    });
  });

  it('says why a file is not imported', () => {
    expect(readVsCodeThemeFile('not json', 'x')).toEqual({
      ok: false,
      error: 'This file is not JSON, so it is not a VS Code theme.',
    });
    expect(readVsCodeThemeFile('{"name":"Settings"}', 'x')).toMatchObject({
      ok: false,
      error: expect.stringContaining('no token colours'),
    });
    expect(readVsCodeThemeFile('{"include":"./base.json","tokenColors":[]}', 'x')).toMatchObject({
      ok: false,
      error: expect.stringContaining('builds on another file'),
    });
    const huge = {
      type: 'dark',
      tokenColors: Array.from({ length: 2000 }, (_, index) => ({
        scope: `scope.${'x'.repeat(150)}.${index}`,
        settings: { foreground: '#ffffff' },
      })),
    };
    expect(readVsCodeThemeFile(JSON.stringify(huge), 'x')).toEqual({
      ok: false,
      error: 'This theme is too large to keep.',
    });
  });
});

describe('stored imported themes', () => {
  it('keeps a whole theme, its scheme the theme’s own', () => {
    expect(
      parseImportedCodeTheme({ id: 'dusk', name: '  Dusk ', scheme: 'light', theme: DUSK_FILE })
    ).toMatchObject({ id: 'dusk', name: 'Dusk', scheme: 'dark' });
  });

  it('drops what is not a theme: a theme from before VS Code themes, a bad id, no name', () => {
    const old = { id: 'dusk', name: 'Dusk', scheme: 'dark', colors: { comments: '#888888' } };
    expect(parseImportedCodeTheme(old)).toBeNull();
    expect(parseImportedCodeTheme({ id: 'a b', name: 'x', theme: DUSK_FILE })).toBeNull();
    expect(parseImportedCodeTheme({ id: 'a', name: ' ', theme: DUSK_FILE })).toBeNull();
  });

  it('a list keeps the first of a repeated id and stops at the limit', () => {
    const many = Array.from({ length: MAX_CODE_THEMES + 3 }, (_, index) =>
      imported(`t${index}`, 'dark')
    );
    expect(parseCodeThemeList([many[0], many[0], 'junk', ...many.slice(1)])).toHaveLength(
      MAX_CODE_THEMES
    );
    expect(parseCodeThemeList('themes')).toEqual([]);
  });
});

describe('a pick', () => {
  it('is builtin:<id>, org:<id> or own:<id>, and nothing else', () => {
    expect(parseCodeThemeRef('builtin:dark-plus')).toBe('builtin:dark-plus');
    expect(parseCodeThemeRef('org:dusk')).toBe('org:dusk');
    expect(parseCodeThemeRef('own:dusk')).toBe('own:dusk');
    expect(parseCodeThemeRef('dusk')).toBeNull();
    expect(parseCodeThemeRef('theirs:dusk')).toBeNull();
    expect(parseCodeThemeRef(3)).toBeNull();
    expect(splitCodeThemeRef('builtin:dark-plus')).toEqual({ source: 'builtin', id: 'dark-plus' });
  });
});

describe('the organization’s setting', () => {
  it('never written, or written before themes were VS Code themes, reads as the app’s defaults', () => {
    expect(parseOrgCodeThemes(undefined)).toEqual(DEFAULT_ORG_CODE_THEMES);
    const old = {
      themes: [{ id: 'renkei-light', name: 'Renkei Light', scheme: 'light', colors: {} }],
      light: 'renkei-light',
      dark: null,
    };
    expect(parseOrgCodeThemes(old)).toEqual(DEFAULT_ORG_CODE_THEMES);
  });

  it('keeps a predefined default, and one of its own themes made for the scheme', () => {
    const stored = {
      themes: [imported('paper', 'light'), imported('dusk', 'dark')],
      light: 'builtin:github-light',
      dark: 'org:dusk',
    };
    expect(parseOrgCodeThemes(stored)).toMatchObject({
      light: 'builtin:github-light',
      dark: 'org:dusk',
    });
  });

  it('drops a default whose theme is gone, is for the other scheme, or is a person’s', () => {
    const themes = [imported('paper', 'light')];
    expect(parseOrgCodeThemes({ themes, light: 'org:gone', dark: 'org:paper' })).toMatchObject({
      light: null,
      dark: null,
    });
    expect(parseOrgCodeThemes({ themes, light: 'own:paper', dark: null }).light).toBeNull();
  });

  it('a save is accepted whole', () => {
    const body = {
      themes: [imported('paper', 'light'), imported('dusk', 'dark')],
      light: 'org:paper',
      dark: 'builtin:dracula',
      byExtension: [{ extensions: ['sql'], light: 'builtin:github-light', dark: 'org:dusk' }],
    };
    expect(checkOrgCodeThemes(body, builtin)).toEqual({ ok: true, value: body });
  });

  it('a save is refused for what is not a theme, a repeated id or name, or too many', () => {
    const refused = (body: unknown) => {
      const checked = checkOrgCodeThemes(body, builtin);
      return checked.ok ? null : checked.error;
    };
    expect(refused({ themes: [{ id: 'x', name: 'X', theme: {} }] })).toMatch(/VS Code theme/);
    expect(refused({ themes: [imported('a', 'dark'), imported('a', 'dark')] })).toMatch(/id a/);
    expect(
      refused({ themes: [imported('a', 'dark'), { ...imported('b', 'dark'), name: 'A' }] })
    ).toMatch(/named A/);
    expect(
      refused({
        themes: Array.from({ length: MAX_CODE_THEMES + 1 }, (_, index) =>
          imported(`t${index}`, 'dark')
        ),
      })
    ).toMatch(/At most/);
    expect(refused(null)).toMatch(/Expected/);
  });

  it('a save is refused for a default that is not a theme for that scheme', () => {
    const themes = [imported('dusk', 'dark')];
    const refused = (body: object) => !checkOrgCodeThemes({ themes, ...body }, builtin).ok;
    expect(refused({ light: 'org:dusk' })).toBe(true);
    expect(refused({ dark: 'org:gone' })).toBe(true);
    expect(refused({ dark: 'own:dusk' })).toBe(true);
    expect(refused({ dark: 'builtin:gone' })).toBe(true);
    expect(refused({ dark: 'org:dusk', light: null })).toBe(false);
  });
});

describe('the theme code is drawn in', () => {
  const org: OrgCodeThemes = {
    themes: [imported('paper', 'light'), imported('dusk', 'dark')],
    light: 'org:paper',
    dark: 'builtin:dracula',
    byExtension: [],
  };
  const mine = imported('dusk', 'dark');
  const person = { ...NOBODY, codeThemes: [mine] };

  it('is the app’s default when nobody names one: VS Code’s own pair', () => {
    expect(resolveCodeTheme('light', NOBODY, DEFAULT_ORG_CODE_THEMES)).toEqual({
      ref: DEFAULT_CODE_THEME.light,
      theme: null,
    });
    expect(DEFAULT_CODE_THEME).toEqual({ light: 'builtin:light-plus', dark: 'builtin:dark-plus' });
  });

  it('is the organization’s default when the person picked nothing', () => {
    expect(resolveCodeTheme('light', NOBODY, org)).toEqual({
      ref: 'org:paper',
      theme: org.themes[0].theme,
    });
    expect(resolveCodeTheme('dark', NOBODY, org)).toEqual({ ref: 'builtin:dracula', theme: null });
  });

  it('is the person’s pick over the organization’s default, one scheme at a time', () => {
    const picked = { ...person, darkCodeTheme: 'own:dusk' };
    expect(resolveCodeTheme('dark', picked, org)).toEqual({ ref: 'own:dusk', theme: mine.theme });
    expect(resolveCodeTheme('light', picked, org).ref).toBe('org:paper');
  });

  it('carries an imported theme’s colours and none for a predefined one', () => {
    expect(findCodeTheme('builtin:nord', 'dark', person, org)).toEqual({
      ref: 'builtin:nord',
      theme: null,
    });
    expect(findCodeTheme('org:dusk', 'dark', person, org)?.theme).toBe(org.themes[1].theme);
  });

  it('falls back when the pick’s theme was removed or is for the other scheme', () => {
    expect(resolveCodeTheme('dark', { ...person, darkCodeTheme: 'own:gone' }, org).ref).toBe(
      'builtin:dracula'
    );
    expect(resolveCodeTheme('light', { ...person, lightCodeTheme: 'own:dusk' }, org).ref).toBe(
      'org:paper'
    );
  });
});

describe('a file’s extension', () => {
  it('is what follows the last dot of its name, in lower case', () => {
    expect(codeExtensionOf('src/auth/Login.TS')).toBe('ts');
    expect(codeExtensionOf('a.b/archive.tar.gz')).toBe('gz');
  });

  it('is the whole name for a file with no dot, or only a leading one', () => {
    expect(codeExtensionOf('docker/Dockerfile')).toBe('dockerfile');
    expect(codeExtensionOf('.env')).toBe('env');
  });

  it('is nothing for a name no rule could hold', () => {
    expect(codeExtensionOf('notes.')).toBeNull();
    expect(codeExtensionOf('a file with spaces')).toBeNull();
  });

  it('is read from what a person types with or without the dot', () => {
    expect(parseCodeExtension('.PY')).toBe('py');
    expect(parseCodeExtension('*.sql')).toBe('sql');
    expect(parseCodeExtension('c++')).toBe('c++');
    expect(parseCodeExtension("py']{}")).toBeNull();
    expect(parseCodeExtension('')).toBeNull();
    expect(parseCodeExtension(3)).toBeNull();
  });

  it('a box of extensions splits on commas and spaces, once each, and names what is not one', () => {
    expect(splitCodeExtensions('.sql, .ddl  SQL;a/b')).toEqual({
      extensions: ['sql', 'ddl'],
      refused: ['a/b'],
    });
  });
});

describe('rules by extension', () => {
  const org: OrgCodeThemes = {
    themes: [imported('dusk', 'dark')],
    light: null,
    dark: null,
    byExtension: [
      { extensions: ['sql', 'ddl'], light: 'builtin:github-light', dark: 'org:dusk' },
      { extensions: ['py'], light: null, dark: 'builtin:nord' },
    ],
  };
  const person: PersonCodeThemes = {
    codeThemes: [imported('ink', 'dark')],
    lightCodeTheme: null,
    darkCodeTheme: null,
    codeThemeRules: [{ extensions: ['py'], light: 'builtin:solarized-light', dark: null }],
  };

  it('a file with no rule is drawn in the usual theme', () => {
    expect(resolveCodeThemeFor('ts', 'dark', person, org).ref).toBe(DEFAULT_CODE_THEME.dark);
    expect(resolveCodeThemeFor(null, 'dark', person, org).ref).toBe(DEFAULT_CODE_THEME.dark);
  });

  it('the organization’s rule draws its extensions for a person with none of their own', () => {
    expect(resolveCodeThemeFor('sql', 'light', person, org).ref).toBe('builtin:github-light');
    expect(resolveCodeThemeFor('ddl', 'dark', person, org).ref).toBe('org:dusk');
  });

  it('a person’s rule wins over the organization’s for the same extension', () => {
    expect(resolveCodeThemeFor('py', 'light', person, org).ref).toBe('builtin:solarized-light');
  });

  it('a scheme the person’s rule leaves alone falls to the organization’s rule', () => {
    expect(resolveCodeThemeFor('py', 'dark', person, org).ref).toBe('builtin:nord');
  });

  it('a rule whose theme is gone falls through', () => {
    const lost = {
      ...person,
      codeThemeRules: [{ extensions: ['ts'], light: null, dark: 'own:gone' }],
    };
    expect(resolveCodeThemeFor('ts', 'dark', lost, org).ref).toBe(DEFAULT_CODE_THEME.dark);
  });

  it('a page is given the usual pair and each extension drawn differently, in order', () => {
    const page = pageCodeThemes(person, org);
    expect(page.light.ref).toBe(DEFAULT_CODE_THEME.light);
    expect(
      page.byExtension.map((entry) => [entry.extension, entry.light.ref, entry.dark.ref])
    ).toEqual([
      ['ddl', 'builtin:github-light', 'org:dusk'],
      ['py', 'builtin:solarized-light', 'builtin:nord'],
      ['sql', 'builtin:github-light', 'org:dusk'],
    ]);
    expect(codeThemesFor(page, ['py', 'pyi']).dark.ref).toBe('builtin:nord');
    expect(codeThemesFor(page, ['ts'])).toBe(page);
    expect(codeThemesFor(page, [])).toBe(page);
  });

  it('a page leaves out an extension whose rule comes to the usual themes', () => {
    const same = {
      ...NOBODY,
      codeThemeRules: [
        { extensions: ['ts'], light: DEFAULT_CODE_THEME.light, dark: DEFAULT_CODE_THEME.dark },
      ],
    };
    expect(pageCodeThemes(same, DEFAULT_ORG_CODE_THEMES).byExtension).toEqual([]);
  });

  it('reads stored rules leniently: an extension once, an empty rule dropped, a bad theme as none', () => {
    expect(
      parseCodeThemeRules([
        { extensions: ['.SQL', 'sql', 'no good'], light: 'builtin:nord', dark: 'nord' },
        { extensions: ['sql'], light: 'own:a', dark: null },
        'junk',
      ])
    ).toEqual([{ extensions: ['sql'], light: 'builtin:nord', dark: null }]);
  });

  it('keeps at most the allowed number of stored rules', () => {
    const many = Array.from({ length: MAX_CODE_THEME_RULES + 5 }, (_, index) => ({
      extensions: [`e${index}`],
      light: null,
      dark: null,
    }));
    expect(parseCodeThemeRules(many)).toHaveLength(MAX_CODE_THEME_RULES);
  });

  it('the organization’s stored rule naming a theme that is gone reads as none', () => {
    const stored = {
      themes: [imported('dusk', 'dark')],
      byExtension: [{ extensions: ['sql'], light: 'org:gone', dark: 'org:dusk' }],
    };
    expect(parseOrgCodeThemes(stored).byExtension).toEqual([
      { extensions: ['sql'], light: null, dark: 'org:dusk' },
    ]);
  });

  it('a save is refused for a rule with no extension, a bad one, a repeat, or a theme of the wrong scheme', () => {
    const themes = [imported('dusk', 'dark')];
    const refused = (byExtension: unknown) =>
      !checkOrgCodeThemes({ themes, byExtension }, builtin).ok;
    expect(refused([{ extensions: [], light: null, dark: null }])).toBe(true);
    expect(refused([{ extensions: ['no good'], light: null, dark: null }])).toBe(true);
    expect(
      refused([
        { extensions: ['sql'], light: null, dark: null },
        { extensions: ['sql'], light: null, dark: null },
      ])
    ).toBe(true);
    expect(refused([{ extensions: ['sql'], light: 'org:dusk', dark: null }])).toBe(true);
    expect(refused([{ extensions: ['sql'], light: null, dark: 'org:dusk' }])).toBe(false);
  });
});
