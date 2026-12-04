import {
  DEFAULT_ORG_CODE_THEMES,
  MAX_CODE_THEMES,
  MAX_CODE_THEME_RULES,
  type ImportedCodeTheme,
  type OrgCodeThemes,
  type PersonCodeThemes,
} from '@renkei/user-prefs/prefs';
import {
  canAddRule,
  canImportTheme,
  canSaveThemes,
  initThemeEditor,
  orgRuleLines,
  pickedOption,
  previewThemes,
  ruleOptions,
  rulePick,
  themeEditorReducer,
  themeOptions,
  themeUse,
  themesDirty,
  themesProblem,
  themesRequest,
  type ThemeEditorAction,
  type ThemeEditorState,
} from './code-themes-editor.model';

/** A theme file as VS Code keeps one. */
const themeFile = (name: string, type: 'light' | 'dark') =>
  JSON.stringify({
    name,
    type,
    colors: { 'editor.background': type === 'light' ? '#fdf6e3' : '#1e1e2e' },
    tokenColors: [{ scope: 'comment', settings: { foreground: '#888888' } }],
  });

const imported = (id: string, name: string, scheme: 'light' | 'dark'): ImportedCodeTheme => ({
  id,
  name,
  scheme,
  theme: {
    type: scheme,
    colors: { 'editor.background': scheme === 'light' ? '#ffffff' : '#101010' },
    tokenColors: [{ scope: 'comment', settings: { foreground: '#888888' } }],
    semanticTokenColors: {},
  },
});

const ORG: OrgCodeThemes = {
  themes: [imported('house', 'House Dark', 'dark')],
  light: 'builtin:github-light',
  dark: 'org:house',
  byExtension: [{ extensions: ['sql'], light: null, dark: 'builtin:nord' }],
};

const NOBODY: PersonCodeThemes = {
  codeThemes: [],
  lightCodeTheme: null,
  darkCodeTheme: null,
  codeThemeRules: [],
};

const person = (prefs: Partial<PersonCodeThemes> = {}, org = ORG) =>
  initThemeEditor({ owner: 'person', person: { ...NOBODY, ...prefs }, org });
const admin = (org = ORG) => initThemeEditor({ owner: 'org', org });

const after = (state: ThemeEditorState, ...actions: ThemeEditorAction[]) =>
  actions.reduce(themeEditorReducer, state);

const labels = (state: ThemeEditorState, scheme: 'light' | 'dark') =>
  themeOptions(state, scheme).map((group) => [
    group.label,
    group.options.map((option) => option.label),
  ]);

describe('what a person is offered', () => {
  it('starts with the organization’s default, by its theme’s name', () => {
    const state = person();
    expect(themeOptions(state, 'dark')[0]).toEqual({
      label: null,
      options: [{ ref: null, label: 'Organization default (House Dark)' }],
    });
    expect(themeOptions(state, 'light')[0].options[0].label).toBe(
      'Organization default (GitHub Light)'
    );
  });

  it('names the app’s default when the organization names none', () => {
    const state = person({}, DEFAULT_ORG_CODE_THEMES);
    expect(themeOptions(state, 'light')[0].options[0].label).toBe(
      'Organization default (Light Plus)'
    );
  });

  it('then their imported themes, the organization’s, and the predefined ones, for that scheme only', () => {
    const state = person({ codeThemes: [imported('ink', 'Ink', 'dark')] });
    const dark = labels(state, 'dark');
    expect(dark.map(([label]) => label)).toEqual([
      null,
      'Imported by you',
      'From your organization',
      'Predefined',
    ]);
    expect(dark[1][1]).toEqual(['Ink']);
    expect(dark[2][1]).toEqual(['House Dark']);
    expect(dark[3][1]).toContain('Dracula Theme');
    expect(dark[3][1]).not.toContain('GitHub Light');
    // Nothing imported for light pages: no empty headings.
    expect(labels(state, 'light').map(([label]) => label)).toEqual([null, 'Predefined']);
  });

  it('a pick whose theme is gone shows as the default', () => {
    const state = person({ darkCodeTheme: 'own:gone', lightCodeTheme: 'builtin:github-light' });
    expect(pickedOption(state, 'dark')).toBeNull();
    expect(pickedOption(state, 'light')).toBe('builtin:github-light');
  });
});

describe('what an administrator is offered', () => {
  it('starts with the app’s default and lists the organization’s imports as its own', () => {
    const state = admin();
    expect(labels(state, 'dark').slice(0, 2)).toEqual([
      [null, ['App default (Dark Plus)']],
      ['Imported', ['House Dark']],
    ]);
    expect(pickedOption(state, 'dark')).toBe('org:house');
  });
});

describe('picking a theme', () => {
  it('a predefined theme is a change to save, sent as its pick', () => {
    const state = after(person(), { type: 'picked', scheme: 'dark', ref: 'builtin:dracula' });
    expect(themesDirty(state)).toBe(true);
    expect(canSaveThemes(state)).toBe(true);
    expect(themesRequest(state)).toEqual({
      url: '/api/preferences',
      method: 'PATCH',
      body: {
        theme: {
          codeThemes: [],
          lightCodeTheme: null,
          darkCodeTheme: 'builtin:dracula',
          codeThemeRules: [],
        },
      },
    });
  });

  it('the samples are drawn in the picks on screen before they are saved', () => {
    const state = after(person(), { type: 'picked', scheme: 'dark', ref: 'builtin:dracula' });
    const preview = previewThemes(state);
    expect(preview.dark.ref).toBe('builtin:dracula');
    // The scheme left alone is the organization's default.
    expect(preview.light.ref).toBe('builtin:github-light');
  });

  it('picking the saved theme again leaves nothing to save', () => {
    const state = after(
      person(),
      { type: 'picked', scheme: 'dark', ref: 'builtin:dracula' },
      { type: 'picked', scheme: 'dark', ref: null }
    );
    expect(canSaveThemes(state)).toBe(false);
  });
});

describe('importing a theme file', () => {
  const chosen = (id: string, name: string, type: 'light' | 'dark'): ThemeEditorAction => ({
    type: 'fileChosen',
    id,
    fileName: `${name.toLowerCase()}-color-theme.json`,
    text: themeFile(name, type),
  });

  it('adds the theme under the file’s own name, for the scheme the file says', () => {
    const state = after(person(), chosen('a1', 'Mocha', 'dark'));
    expect(state.themes).toMatchObject([{ id: 'a1', name: 'Mocha', scheme: 'dark' }]);
    expect(state.themes[0].theme.colors['editor.background']).toBe('#1e1e2e');
    expect(state.importError).toBeNull();
  });

  it('a person who imports a theme is drawn in it at once; the other scheme is left alone', () => {
    const state = after(person(), chosen('a1', 'Mocha', 'dark'));
    expect(pickedOption(state, 'dark')).toBe('own:a1');
    expect(pickedOption(state, 'light')).toBeNull();
    expect(previewThemes(state).dark).toEqual({ ref: 'own:a1', theme: state.themes[0].theme });
  });

  it('an administrator’s import joins the list without changing everyone’s default', () => {
    const state = after(admin(), chosen('a1', 'Mocha', 'dark'));
    expect(pickedOption(state, 'dark')).toBe('org:house');
    expect(labels(state, 'dark')[1]).toEqual(['Imported', ['House Dark', 'Mocha']]);
  });

  it('a second theme of the same name is numbered', () => {
    const state = after(person(), chosen('a1', 'Mocha', 'dark'), chosen('a2', 'Mocha', 'dark'));
    expect(state.themes.map((theme) => theme.name)).toEqual(['Mocha', 'Mocha 2']);
  });

  it('a theme with no name of its own is named after its file', () => {
    const text = JSON.stringify({
      type: 'light',
      tokenColors: [{ scope: 'comment', settings: { foreground: '#888888' } }],
    });
    const state = after(person(), {
      type: 'fileChosen',
      id: 'a1',
      fileName: 'solar-flare.json',
      text,
    });
    expect(state.themes[0].name).toBe('solar-flare');
  });

  it('a file that is not a theme is refused, says why, and changes nothing', () => {
    const state = after(person(), {
      type: 'fileChosen',
      id: 'a1',
      fileName: 'settings.json',
      text: '{"editor.fontSize": 14}',
    });
    expect(state.themes).toEqual([]);
    expect(state.importError).toMatch(/no token colours/);
    expect(canSaveThemes(state)).toBe(false);
    // The next good file clears it.
    expect(after(state, chosen('a2', 'Mocha', 'dark')).importError).toBeNull();
  });

  it('a file that could not be read says so', () => {
    const state = after(person(), { type: 'fileUnreadable', fileName: 'mocha.json' });
    expect(state.importError).toBe('mocha.json could not be read.');
  });

  it('holds at most the allowed number, and says so past it', () => {
    let state = person();
    for (let index = 0; index < MAX_CODE_THEMES; index++) {
      state = after(state, chosen(`t${index}`, `Theme ${index}`, 'dark'));
    }
    expect(canImportTheme(state)).toBe(false);
    const more = after(state, chosen('more', 'More', 'dark'));
    expect(more.themes).toHaveLength(MAX_CODE_THEMES);
    expect(more.importError).toMatch(/At most/);
  });

  it('is sent whole when saved', () => {
    const state = after(person(), chosen('a1', 'Mocha', 'dark'));
    const body = themesRequest(state).body as { theme: PersonCodeThemes };
    expect(body.theme.codeThemes).toEqual(state.themes);
    expect(body.theme.darkCodeTheme).toBe('own:a1');
  });
});

describe('removing an imported theme', () => {
  const mine = [imported('ink', 'Ink', 'dark'), imported('paper', 'Paper', 'light')];

  it('says where a theme is in use', () => {
    const state = person({
      codeThemes: mine,
      darkCodeTheme: 'own:ink',
      codeThemeRules: [{ extensions: ['md'], light: 'own:paper', dark: null }],
    });
    expect(themeUse(state, mine[0])).toBe('In use');
    expect(themeUse(state, mine[1])).toBe('In a rule');
    expect(themeUse(admin(), ORG.themes[0])).toBe('The default');
    expect(themeUse(person({ codeThemes: mine }), mine[0])).toBeNull();
  });

  it('a scheme drawn in it goes back to its default, and a rule naming it to the usual theme', () => {
    const state = after(
      person({
        codeThemes: mine,
        darkCodeTheme: 'own:ink',
        codeThemeRules: [{ extensions: ['md'], light: 'own:paper', dark: 'own:ink' }],
      }),
      { type: 'removed', id: 'ink' }
    );
    expect(state.themes.map((theme) => theme.id)).toEqual(['paper']);
    expect(pickedOption(state, 'dark')).toBeNull();
    expect(state.rules[0]).toMatchObject({ light: 'own:paper', dark: null });
    expect(canSaveThemes(state)).toBe(true);
  });
});

describe('rules by extension', () => {
  const withRule = (state: ThemeEditorState, text: string) =>
    after(state, { type: 'ruleAdded', id: 'r1' }, { type: 'ruleExtensionsTyped', id: 'r1', text });

  it('a rule offers the usual theme first, then every theme a pick is offered', () => {
    const state = person();
    const groups = ruleOptions(state, 'dark');
    expect(groups[0]).toEqual({ label: null, options: [{ ref: null, label: 'The usual theme' }] });
    expect(groups.slice(1)).toEqual(themeOptions(state, 'dark').slice(1));
  });

  it('a new rule cannot be saved until it names an extension', () => {
    const state = after(person(), { type: 'ruleAdded', id: 'r1' });
    expect(themesProblem(state)).toBe('Every rule needs at least one file extension.');
    expect(canSaveThemes(state)).toBe(false);
  });

  it('what is typed is kept as extensions, and sent with the themes picked', () => {
    const state = after(withRule(person(), 'SQL, .ddl'), {
      type: 'rulePicked',
      id: 'r1',
      scheme: 'dark',
      ref: 'builtin:dracula',
    });
    expect(themesProblem(state)).toBeNull();
    const body = themesRequest(state).body as { theme: PersonCodeThemes };
    expect(body.theme.codeThemeRules).toEqual([
      { extensions: ['sql', 'ddl'], light: null, dark: 'builtin:dracula' },
    ]);
  });

  it('the preview draws the rule’s extensions in its theme', () => {
    const state = after(withRule(person(), '.py'), {
      type: 'rulePicked',
      id: 'r1',
      scheme: 'dark',
      ref: 'builtin:dracula',
    });
    expect(previewThemes(state).byExtension).toContainEqual(
      expect.objectContaining({ extension: 'py', dark: { ref: 'builtin:dracula', theme: null } })
    );
  });

  it('names what is not an extension, and an extension in two rules', () => {
    expect(themesProblem(withRule(person(), '.sql, c#'))).toBe('“c#” is not a file extension.');
    const twice = after(
      withRule(person(), '.sql'),
      { type: 'ruleAdded', id: 'r2' },
      { type: 'ruleExtensionsTyped', id: 'r2', text: 'sql' }
    );
    expect(themesProblem(twice)).toBe('.sql is in two rules.');
  });

  it('a rule whose theme is gone shows the usual theme', () => {
    const state = person({
      codeThemeRules: [{ extensions: ['sql'], light: null, dark: 'own:gone' }],
    });
    expect(rulePick(state, state.rules[0], 'dark')).toBeNull();
  });

  it('holds at most the allowed number of rules', () => {
    let state = person();
    for (let index = 0; index < MAX_CODE_THEME_RULES; index++) {
      state = after(state, { type: 'ruleAdded', id: `r${index}` });
    }
    expect(canAddRule(state)).toBe(false);
    expect(after(state, { type: 'ruleAdded', id: 'more' }).rules).toHaveLength(
      MAX_CODE_THEME_RULES
    );
  });

  it('removing a rule is a change to save', () => {
    const state = after(
      person({ codeThemeRules: [{ extensions: ['sql'], light: null, dark: 'builtin:nord' }] }),
      { type: 'ruleRemoved', id: 'saved-0' }
    );
    expect(state.rules).toEqual([]);
    expect(canSaveThemes(state)).toBe(true);
  });

  it('a person is told the organization’s rules, by their themes’ names', () => {
    expect(orgRuleLines(person())).toEqual(['.sql: Nord on dark pages']);
    expect(orgRuleLines(admin())).toEqual([]);
  });
});

describe('saving', () => {
  it('an administrator’s save sends the whole setting', () => {
    const state = after(
      admin(),
      { type: 'picked', scheme: 'light', ref: 'builtin:solarized-light' },
      { type: 'picked', scheme: 'dark', ref: null }
    );
    expect(themesRequest(state)).toEqual({
      url: '/api/admin/code-themes',
      method: 'PUT',
      body: {
        themes: ORG.themes,
        light: 'builtin:solarized-light',
        dark: null,
        byExtension: ORG.byExtension,
      },
    });
  });

  it('a save that succeeds leaves nothing to save and shows extensions as they were kept', () => {
    const state = after(
      person(),
      { type: 'ruleAdded', id: 'r1' },
      { type: 'ruleExtensionsTyped', id: 'r1', text: 'SQL  .ddl' },
      { type: 'saveStarted' },
      { type: 'saveSucceeded' }
    );
    expect(state.status).toBe('saved');
    expect(state.rules[0].text).toBe('.sql, .ddl');
    expect(themesDirty(state)).toBe(false);
  });

  it('a save that fails keeps what was on screen and says why', () => {
    const state = after(
      person(),
      { type: 'picked', scheme: 'dark', ref: 'builtin:dracula' },
      { type: 'saveStarted' },
      { type: 'saveFailed', error: 'Could not save' }
    );
    expect(state.status).toBe('failed');
    expect(state.error).toBe('Could not save');
    expect(pickedOption(state, 'dark')).toBe('builtin:dracula');
    expect(canSaveThemes(state)).toBe(true);
  });

  it('nothing is sent twice: Save is off while a save is under way', () => {
    const state = after(
      person(),
      { type: 'picked', scheme: 'dark', ref: 'builtin:dracula' },
      { type: 'saveStarted' }
    );
    expect(canSaveThemes(state)).toBe(false);
  });

  it('after an administrator saves, the saved setting is what the screen falls back to', () => {
    const state = after(
      admin(),
      { type: 'picked', scheme: 'dark', ref: 'builtin:dracula' },
      { type: 'saveStarted' },
      { type: 'saveSucceeded' }
    );
    expect(state.org.dark).toBe('builtin:dracula');
  });
});
