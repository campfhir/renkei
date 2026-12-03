import {
  BUILT_IN_CODE_THEMES,
  CODE_COLOR_ROLES,
  DEFAULT_ORG_CODE_THEMES,
  MAX_CODE_THEMES,
  codeThemeCss,
  codeThemeVars,
  checkOrgCodeThemes,
  parseCodeTheme,
  parseCodeThemeList,
  parseCodeThemeRef,
  parseOrgCodeThemes,
  resolveCodeTheme,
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

const NOBODY: PersonCodeThemes = { codeThemes: [], lightCodeTheme: null, darkCodeTheme: null };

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
    });
  });

  it('keeps a list an administrator emptied as empty', () => {
    expect(parseOrgCodeThemes({ themes: [], light: null, dark: null })).toEqual({
      themes: [],
      light: null,
      dark: null,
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
    const none: OrgCodeThemes = { themes: [], light: null, dark: null };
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
      value: { themes: [light, dark, paper], light: 'paper', dark: null },
    });
    expect(checkOrgCodeThemes({ themes: [] })).toEqual({
      ok: true,
      value: { themes: [], light: null, dark: null },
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
