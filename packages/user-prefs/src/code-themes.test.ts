import {
  BUILT_IN_CODE_THEMES,
  CODE_COLOR_ROLES,
  DEFAULT_ORG_CODE_THEMES,
  MAX_CODE_THEMES,
  MAX_CODE_THEME_RULES,
  codeColorsByExtension,
  codeExtensionOf,
  codeThemeCss,
  codeThemeVars,
  checkOrgCodeThemes,
  parseCodeTheme,
  parseCodeThemeList,
  parseCodeExtension,
  parseCodeThemeRef,
  parseCodeThemeRules,
  parseOrgCodeThemes,
  resolveCodeTheme,
  resolveCodeThemeFor,
  splitCodeExtensions,
  type CodeTheme,
  type OrgCodeThemes,
  type PersonCodeThemes,
} from './code-themes';

const light = BUILT_IN_CODE_THEMES.light;
const dark = BUILT_IN_CODE_THEMES.dark;

function theme(id: string, scheme: 'light' | 'dark', strings: string): CodeTheme {
  return {
    id,
    name: `Theme ${id}`,
    scheme,
    colors: { ...BUILT_IN_CODE_THEMES[scheme].colors, strings },
  };
}

const NOBODY: PersonCodeThemes = {
  codeThemes: [],
  lightCodeTheme: null,
  darkCodeTheme: null,
  codeThemeRules: [],
};

describe('the roles a theme colours', () => {
  it('are named for what they colour, each with a variable of its own', () => {
    expect(CODE_COLOR_ROLES.map((role) => role.id)).toEqual([
      'comments',
      'keywords',
      'types',
      'functions',
      'strings',
      'numbers',
      'booleans',
      'properties',
      'identifiers',
      'punctuation',
      'additions',
      'deletions',
    ]);
    const vars = CODE_COLOR_ROLES.map((role) => role.cssVar);
    expect(new Set(vars).size).toBe(vars.length);
  });

  it('all have a colour in both built-in themes', () => {
    for (const built of [light, dark]) {
      for (const role of CODE_COLOR_ROLES) expect(built.colors[role.id]).toMatch(/^#[0-9a-f]{6}$/);
    }
  });
});

describe('parseCodeTheme', () => {
  it('keeps a whole theme, colours in lower case and the name trimmed', () => {
    const parsed = parseCodeTheme({
      id: 'dusk',
      name: '  Dusk  ',
      scheme: 'dark',
      colors: { ...dark.colors, strings: '#AABBCC' },
    });
    expect(parsed).toEqual({
      id: 'dusk',
      name: 'Dusk',
      scheme: 'dark',
      colors: { ...dark.colors, strings: '#aabbcc' },
    });
  });

  it('fills a role with no usable colour from the built-in theme of its scheme', () => {
    const parsed = parseCodeTheme({
      id: 'half',
      name: 'Half',
      scheme: 'light',
      colors: { strings: 'red', keywords: '#12345', numbers: '#010203' },
    });
    expect(parsed?.colors).toEqual({ ...light.colors, numbers: '#010203' });
  });

  it('refuses anything that could not be drawn or named', () => {
    const whole = { id: 'a', name: 'A', scheme: 'light', colors: light.colors };
    expect(parseCodeTheme({ ...whole, id: 'has space' })).toBeNull();
    expect(parseCodeTheme({ ...whole, id: '' })).toBeNull();
    expect(parseCodeTheme({ ...whole, name: '   ' })).toBeNull();
    expect(parseCodeTheme({ ...whole, scheme: 'sepia' })).toBeNull();
    expect(parseCodeTheme('renkei-light')).toBeNull();
    expect(parseCodeTheme(null)).toBeNull();
  });

  it('never lets anything but a hex colour through to the stylesheet', () => {
    const parsed = parseCodeTheme({
      id: 'x',
      name: 'X',
      scheme: 'light',
      colors: { strings: 'red;} body{display:none', comments: 'url(https://example.com)' },
    });
    expect(parsed?.colors).toEqual(light.colors);
  });
});

describe('parseCodeThemeList', () => {
  it('keeps the first of a repeated id, drops what is not a theme, and stops at the limit', () => {
    expect(
      parseCodeThemeList([theme('a', 'light', '#111111'), 'junk', theme('a', 'dark', '#222222')])
    ).toEqual([theme('a', 'light', '#111111')]);
    const many = Array.from({ length: MAX_CODE_THEMES + 5 }, (_, index) =>
      theme(`t${index}`, 'light', '#111111')
    );
    expect(parseCodeThemeList(many)).toHaveLength(MAX_CODE_THEMES);
    expect(parseCodeThemeList({})).toEqual([]);
  });
});

describe('parseOrgCodeThemes', () => {
  it('reads a setting never written as the built-in pair, each its scheme’s default', () => {
    expect(parseOrgCodeThemes(undefined)).toEqual(DEFAULT_ORG_CODE_THEMES);
    expect(parseOrgCodeThemes(null)).toEqual(DEFAULT_ORG_CODE_THEMES);
    expect(DEFAULT_ORG_CODE_THEMES).toEqual({
      themes: [light, dark],
      light: 'renkei-light',
      dark: 'renkei-dark',
      byExtension: [],
    });
  });

  it('keeps a list an administrator emptied as empty', () => {
    expect(parseOrgCodeThemes({ themes: [], light: null, dark: null })).toEqual({
      themes: [],
      light: null,
      dark: null,
      byExtension: [],
    });
  });

  it('drops a default that names no theme, or one made for the other scheme', () => {
    const stored = { themes: [theme('a', 'light', '#111111')], light: 'gone', dark: 'a' };
    expect(parseOrgCodeThemes(stored)).toMatchObject({ light: null, dark: null });
    expect(parseOrgCodeThemes({ ...stored, light: 'a' }).light).toBe('a');
  });
});

describe('parseCodeThemeRef', () => {
  it('is org:<id> or own:<id>, and nothing else', () => {
    expect(parseCodeThemeRef('org:renkei-light')).toBe('org:renkei-light');
    expect(parseCodeThemeRef('own:dusk')).toBe('own:dusk');
    expect(parseCodeThemeRef('renkei-light')).toBeNull();
    expect(parseCodeThemeRef('team:dusk')).toBeNull();
    expect(parseCodeThemeRef(7)).toBeNull();
    expect(parseCodeThemeRef(null)).toBeNull();
  });
});

describe('resolveCodeTheme', () => {
  const org: OrgCodeThemes = {
    themes: [light, dark, theme('paper', 'light', '#111111'), theme('ink', 'dark', '#222222')],
    light: 'paper',
    dark: 'renkei-dark',
    byExtension: [],
  };
  const mine = theme('dusk', 'dark', '#333333');

  it('draws the organization’s default for each scheme when the person picked nothing', () => {
    expect(resolveCodeTheme('light', NOBODY, org).id).toBe('paper');
    expect(resolveCodeTheme('dark', NOBODY, org).id).toBe('renkei-dark');
  });

  it('draws the person’s pick over the organization’s default, one scheme at a time', () => {
    const person = { codeThemes: [mine], lightCodeTheme: null, darkCodeTheme: 'own:dusk' };
    expect(resolveCodeTheme('dark', person, org)).toEqual(mine);
    expect(resolveCodeTheme('light', person, org).id).toBe('paper');
    expect(resolveCodeTheme('dark', { ...person, darkCodeTheme: 'org:ink' }, org).id).toBe('ink');
  });

  it('tells a person’s theme from an organization’s of the same id', () => {
    const clash = theme('ink', 'dark', '#444444');
    const person = { codeThemes: [clash], lightCodeTheme: null, darkCodeTheme: 'own:ink' };
    expect(resolveCodeTheme('dark', person, org).colors.strings).toBe('#444444');
  });

  it('falls back to the organization’s default when the pick was deleted or is for the other scheme', () => {
    const person = { codeThemes: [mine], lightCodeTheme: 'own:dusk', darkCodeTheme: 'org:gone' };
    expect(resolveCodeTheme('light', person, org).id).toBe('paper');
    expect(resolveCodeTheme('dark', person, org).id).toBe('renkei-dark');
  });

  it('draws the built-in theme only when the organization names no default', () => {
    const none: OrgCodeThemes = { themes: [], light: null, dark: null, byExtension: [] };
    expect(resolveCodeTheme('light', NOBODY, none)).toEqual(light);
    expect(resolveCodeTheme('dark', NOBODY, none)).toEqual(dark);
  });
});

describe('codeThemeCss', () => {
  it('adds nothing over the built-in palette when both themes are the built-in ones', () => {
    expect(codeThemeCss(light.colors, dark.colors)).toBe('');
  });

  it('writes a light theme under the palette’s own selectors', () => {
    const css = codeThemeCss({ ...light.colors, strings: '#111111' }, dark.colors);
    expect(css).toMatch(/^\.chat-markdown, \.chat-pre, \.code-tokens\{/);
    expect(css).toContain('--hl-string:#111111');
    expect(css).toContain(`--hl-keyword:${light.colors.keywords}`);
    expect(css).not.toContain('data-theme');
  });

  it('writes a dark theme for the pinned dark page and for a system that is dark', () => {
    const css = codeThemeCss(light.colors, { ...dark.colors, booleans: '#222222' });
    expect(css).toContain("@media (prefers-color-scheme: dark){:root:not([data-theme='light'])");
    expect(css).toContain(":root[data-theme='dark'] :is(");
    expect(css.match(/--hl-boolean:#222222/g)).toHaveLength(2);
  });

  it('writes a built-in colour in place of one that is not a hex colour', () => {
    const vars = codeThemeVars({ ...light.colors, strings: 'red}' });
    expect(vars['--hl-string']).toBe(light.colors.strings);
  });
});

describe('checkOrgCodeThemes', () => {
  const paper = theme('paper', 'light', '#111111');

  it('accepts a whole setting as it was sent', () => {
    expect(
      checkOrgCodeThemes({ themes: [light, dark, paper], light: 'paper', dark: null })
    ).toEqual({
      ok: true,
      value: { themes: [light, dark, paper], light: 'paper', dark: null, byExtension: [] },
    });
    expect(checkOrgCodeThemes({ themes: [] })).toEqual({
      ok: true,
      value: { themes: [], light: null, dark: null, byExtension: [] },
    });
  });

  it('refuses a theme missing a colour rather than filling it in', () => {
    const { strings: _dropped, ...rest } = paper.colors;
    expect(checkOrgCodeThemes({ themes: [{ ...paper, colors: rest }] }).ok).toBe(false);
    expect(
      checkOrgCodeThemes({ themes: [{ ...paper, colors: { ...paper.colors, strings: 'red' } }] }).ok
    ).toBe(false);
  });

  it('refuses two themes with one id or one name', () => {
    expect(checkOrgCodeThemes({ themes: [paper, { ...paper, name: 'Other' }] })).toEqual({
      ok: false,
      error: 'Two themes have the id paper.',
    });
    expect(
      checkOrgCodeThemes({ themes: [paper, { ...paper, id: 'p2', name: 'theme PAPER' }] })
    ).toEqual({
      ok: false,
      error: 'Two themes are named theme PAPER.',
    });
  });

  it('refuses a default that is not one of the list’s themes for that scheme', () => {
    expect(checkOrgCodeThemes({ themes: [paper], light: 'gone' }).ok).toBe(false);
    expect(checkOrgCodeThemes({ themes: [paper], dark: 'paper' })).toEqual({
      ok: false,
      error: 'The dark default is not one of the dark themes.',
    });
  });

  it('refuses a list that is too long, and anything that is not the setting', () => {
    const many = Array.from({ length: MAX_CODE_THEMES + 1 }, (_, index) =>
      theme(`t${index}`, 'light', '#111111')
    );
    expect(checkOrgCodeThemes({ themes: many }).ok).toBe(false);
    expect(checkOrgCodeThemes(null).ok).toBe(false);
    expect(checkOrgCodeThemes({ themes: 'all' }).ok).toBe(false);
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
  const paper = theme('paper', 'light', '#111111');
  const ink = theme('ink', 'dark', '#222222');
  const dusk = theme('dusk', 'dark', '#333333');
  const org: OrgCodeThemes = {
    themes: [light, dark, paper, ink],
    light: 'renkei-light',
    dark: 'renkei-dark',
    byExtension: [{ extensions: ['sql', 'ddl'], light: 'paper', dark: 'ink' }],
  };
  const me: PersonCodeThemes = {
    ...NOBODY,
    codeThemes: [dusk],
    codeThemeRules: [
      { extensions: ['py'], light: null, dark: 'own:dusk' },
      { extensions: ['sql'], light: null, dark: 'own:dusk' },
    ],
  };

  it('a file with no rule is drawn in the usual theme', () => {
    expect(resolveCodeThemeFor('ts', 'dark', me, org)).toBe(dark);
    expect(resolveCodeThemeFor(null, 'dark', me, org)).toBe(dark);
  });

  it('the organization’s rule draws its extensions for a person with none of their own', () => {
    expect(resolveCodeThemeFor('ddl', 'light', NOBODY, org)).toBe(paper);
    expect(resolveCodeThemeFor('ddl', 'dark', NOBODY, org)).toBe(ink);
  });

  it('a person’s rule wins over the organization’s for the same extension', () => {
    expect(resolveCodeThemeFor('sql', 'dark', me, org)).toBe(dusk);
  });

  it('a scheme the person’s rule leaves alone falls to the organization’s rule, then the usual theme', () => {
    expect(resolveCodeThemeFor('sql', 'light', me, org)).toBe(paper);
    expect(resolveCodeThemeFor('py', 'light', me, org)).toBe(light);
  });

  it('a rule whose theme is gone, or made for the other scheme, falls through', () => {
    const stale: PersonCodeThemes = {
      ...NOBODY,
      codeThemes: [dusk],
      codeThemeRules: [{ extensions: ['py'], light: 'own:dusk', dark: 'org:gone' }],
    };
    expect(resolveCodeThemeFor('py', 'light', stale, org)).toBe(light);
    expect(resolveCodeThemeFor('py', 'dark', stale, org)).toBe(dark);
  });

  it('lists each extension drawn differently, in order, with its colours for both schemes', () => {
    expect(codeColorsByExtension(me, org)).toEqual([
      { extension: 'ddl', light: paper.colors, dark: ink.colors },
      { extension: 'py', light: light.colors, dark: dusk.colors },
      { extension: 'sql', light: paper.colors, dark: dusk.colors },
    ]);
  });

  it('leaves out an extension whose rule comes to the usual colours', () => {
    const same: PersonCodeThemes = {
      ...NOBODY,
      codeThemeRules: [{ extensions: ['go'], light: 'org:renkei-light', dark: null }],
    };
    expect(codeColorsByExtension(same, { ...org, byExtension: [] })).toEqual([]);
  });

  it('reads stored rules leniently: an extension once, an empty rule dropped, a bad theme as none', () => {
    expect(
      parseCodeThemeRules([
        { extensions: ['.PY', 'py', 'no good'], light: 'own:dusk', dark: 'dusk' },
        { extensions: ['py'], light: null, dark: null },
        'junk',
        { extensions: ['sql'] },
      ])
    ).toEqual([
      { extensions: ['py'], light: 'own:dusk', dark: null },
      { extensions: ['sql'], light: null, dark: null },
    ]);
    expect(parseCodeThemeRules(undefined)).toEqual([]);
  });

  it('keeps at most the allowed number of stored rules', () => {
    const many = Array.from({ length: MAX_CODE_THEME_RULES + 5 }, (_, index) => ({
      extensions: [`e${index}`],
      light: null,
      dark: null,
    }));
    expect(parseCodeThemeRules(many)).toHaveLength(MAX_CODE_THEME_RULES);
  });

  it('the organization’s stored rules name themes by id; one that is gone reads as none', () => {
    const parsed = parseOrgCodeThemes({
      themes: [paper, ink],
      byExtension: [{ extensions: ['sql'], light: 'paper', dark: 'gone' }],
    });
    expect(parsed.byExtension).toEqual([{ extensions: ['sql'], light: 'paper', dark: null }]);
  });

  it('a save of the organization’s rules is accepted whole', () => {
    expect(
      checkOrgCodeThemes({
        themes: [paper, ink],
        byExtension: [{ extensions: ['sql', 'ddl'], light: 'paper', dark: null }],
      })
    ).toMatchObject({
      ok: true,
      value: { byExtension: [{ extensions: ['sql', 'ddl'], light: 'paper', dark: null }] },
    });
  });

  it('a save is refused for a rule with no extension, a bad one, a repeat, or a theme of the wrong scheme', () => {
    const save = (byExtension: unknown) =>
      checkOrgCodeThemes({ themes: [paper, ink], byExtension });
    expect(save([{ extensions: [], light: null, dark: null }])).toEqual({
      ok: false,
      error: 'Every rule needs at least one file extension.',
    });
    expect(save([{ extensions: ['a b'] }])).toEqual({
      ok: false,
      error: 'a b is not a file extension.',
    });
    expect(save([{ extensions: ['py'] }, { extensions: ['PY'] }])).toEqual({
      ok: false,
      error: '.py is in two rules.',
    });
    expect(save([{ extensions: ['py'], light: 'ink' }])).toEqual({
      ok: false,
      error: 'The light theme for .py is not one of the light themes.',
    });
    expect(save('rules').ok).toBe(false);
  });
});

describe('codeThemeCss for extensions', () => {
  const sql = {
    extension: 'sql',
    light: { ...light.colors, keywords: '#111111' },
    dark: { ...dark.colors, keywords: '#222222' },
  };

  it('writes an extension’s colours on the element that names it, for both schemes', () => {
    const css = codeThemeCss(light.colors, dark.colors, [sql]);
    expect(css).toContain("[data-code-ext~='sql']:not(.chat-markdown-user *){");
    expect(css).toContain(":root[data-theme='dark'] [data-code-ext~='sql']{");
    expect(css).toContain(
      "@media (prefers-color-scheme: dark){:root:not([data-theme='light']) [data-code-ext~='sql']{"
    );
    expect(css.match(/--hl-keyword:#111111/g)).toHaveLength(1);
    expect(css.match(/--hl-keyword:#222222/g)).toHaveLength(2);
  });

  it('writes nothing for a name that is not an extension', () => {
    expect(codeThemeCss(light.colors, dark.colors, [{ ...sql, extension: "x']{}" }])).toBe('');
  });
});
