import {
  BUILT_IN_CODE_THEMES,
  DEFAULT_ORG_CODE_THEMES,
  MAX_CODE_THEMES,
  MAX_CODE_THEME_RULES,
  type CodeTheme,
  type OrgCodeThemes,
  type PersonCodeThemes,
} from '@renkei/user-prefs/prefs';
import {
  canAddRule,
  canAddTheme,
  canSaveThemes,
  contrast,
  faintRoles,
  initThemeEditor,
  orgRuleLines,
  pickedOption,
  ruleOptions,
  rulePick,
  themeEditorReducer,
  themeFor,
  themeOptions,
  themesProblem,
  themesRequest,
  type ThemeEditorAction,
  type ThemeEditorState,
} from './code-themes-editor.model';

const light = BUILT_IN_CODE_THEMES.light;
const dark = BUILT_IN_CODE_THEMES.dark;

function theme(id: string, scheme: 'light' | 'dark', name: string, strings = '#123456'): CodeTheme {
  return { id, name, scheme, colors: { ...BUILT_IN_CODE_THEMES[scheme].colors, strings } };
}

const paper = theme('paper', 'light', 'Paper');
const ORG: OrgCodeThemes = {
  themes: [light, dark, paper],
  light: 'paper',
  dark: 'renkei-dark',
  byExtension: [],
};

const NO_PICKS: PersonCodeThemes = {
  codeThemes: [],
  lightCodeTheme: null,
  darkCodeTheme: null,
  codeThemeRules: [],
};

function person(overrides: { person?: PersonCodeThemes } = {}): ThemeEditorState {
  return initThemeEditor({ owner: 'person', person: overrides.person ?? NO_PICKS, org: ORG });
}

const admin = () => initThemeEditor({ owner: 'org', org: ORG });

function run(state: ThemeEditorState, ...actions: ThemeEditorAction[]): ThemeEditorState {
  return actions.reduce(themeEditorReducer, state);
}

describe('a person picking a code theme', () => {
  it('starts on the organization’s default for each scheme, and has nothing to save', () => {
    const state = person();
    expect(pickedOption(state, 'light')).toBeNull();
    expect(themeFor(state, 'light')).toEqual(paper);
    expect(themeFor(state, 'dark')).toEqual(dark);
    expect(canSaveThemes(state)).toBe(false);
  });

  it('is offered the default, then their own themes, then the organization’s, for that scheme only', () => {
    const state = run(person(), { type: 'added', id: 'mine', scheme: 'light' });
    expect(themeOptions(state, 'light')).toEqual([
      { ref: null, label: 'Organization default (Paper)' },
      { ref: 'own:mine', label: 'Light theme (yours)' },
      { ref: 'org:renkei-light', label: 'Renkei Light' },
      { ref: 'org:paper', label: 'Paper' },
    ]);
    expect(themeOptions(state, 'dark').map((option) => option.ref)).toEqual([
      null,
      'org:renkei-dark',
    ]);
  });

  it('picks a different theme for light and for dark, and Save sends both', () => {
    const state = run(
      person(),
      { type: 'picked', scheme: 'light', ref: 'org:renkei-light' },
      { type: 'added', id: 'dusk', scheme: 'dark' }
    );
    expect(themeFor(state, 'light')).toEqual(light);
    expect(canSaveThemes(state)).toBe(true);
    expect(themesRequest(state)).toEqual({
      url: '/api/preferences',
      method: 'PATCH',
      body: {
        theme: {
          codeThemes: [{ ...dark, id: 'dusk', name: 'Dark theme' }],
          lightCodeTheme: 'org:renkei-light',
          darkCodeTheme: 'own:dusk',
          codeThemeRules: [],
        },
      },
    });
  });

  it('a new theme starts from the colours the scheme is drawn in, opens for editing and is picked', () => {
    const state = run(person(), { type: 'added', id: 'mine', scheme: 'light' });
    expect(state.themes).toEqual([{ ...paper, id: 'mine', name: 'Light theme' }]);
    expect(state.editing).toBe('mine');
    expect(state.picks.light).toBe('own:mine');
  });

  it('a second new theme gets a name of its own', () => {
    const state = run(
      person(),
      { type: 'added', id: 'a', scheme: 'light' },
      { type: 'added', id: 'b', scheme: 'light' }
    );
    expect(state.themes.map((entry) => entry.name)).toEqual(['Light theme', 'Light theme 2']);
  });

  it('a colour changes one role of one theme, and the sample follows', () => {
    const state = run(
      person(),
      { type: 'added', id: 'mine', scheme: 'light' },
      { type: 'recolored', id: 'mine', role: 'booleans', color: '#ABCDEF' }
    );
    expect(themeFor(state, 'light').colors).toEqual({ ...paper.colors, booleans: '#abcdef' });
  });

  it('ignores a colour that is not a hex colour', () => {
    const before = run(person(), { type: 'added', id: 'mine', scheme: 'light' });
    const after = run(before, { type: 'recolored', id: 'mine', role: 'strings', color: 'red' });
    expect(after).toBe(before);
  });

  it('deleting the theme in use puts the scheme back on the organization’s default', () => {
    const state = run(
      person({
        person: {
          codeThemes: [theme('mine', 'dark', 'Dusk')],
          lightCodeTheme: null,
          darkCodeTheme: 'own:mine',
          codeThemeRules: [],
        },
      }),
      { type: 'opened', id: 'mine' },
      { type: 'removed', id: 'mine' }
    );
    expect(state.themes).toEqual([]);
    expect(state.picks.dark).toBeNull();
    expect(state.editing).toBeNull();
    expect(themeFor(state, 'dark')).toEqual(dark);
    expect(canSaveThemes(state)).toBe(true);
  });

  it('a pick whose theme an administrator has since deleted shows as the default and saves as none', () => {
    const state = person({
      person: {
        codeThemes: [],
        lightCodeTheme: 'org:gone',
        darkCodeTheme: null,
        codeThemeRules: [],
      },
    });
    expect(pickedOption(state, 'light')).toBeNull();
    expect(themeFor(state, 'light')).toEqual(paper);
    const next = run(state, { type: 'picked', scheme: 'dark', ref: 'org:renkei-dark' });
    expect(themesRequest(next).body).toMatchObject({ theme: { lightCodeTheme: null } });
  });
});

describe('saving', () => {
  it('is off while a theme has no name or two share one, and says why', () => {
    const named = run(person(), { type: 'added', id: 'a', scheme: 'light' });
    const blank = run(named, { type: 'renamed', id: 'a', name: '   ' });
    expect(themesProblem(blank)).toBe('Every theme needs a name.');
    expect(canSaveThemes(blank)).toBe(false);

    const twins = run(
      named,
      { type: 'added', id: 'b', scheme: 'dark' },
      { type: 'renamed', id: 'b', name: ' light THEME ' }
    );
    expect(themesProblem(twins)).toBe('Two themes have the same name.');
    expect(canSaveThemes(twins)).toBe(false);
  });

  it('sends names trimmed and keeps them so once saved, with nothing left to save', () => {
    const edited = run(
      person(),
      { type: 'added', id: 'a', scheme: 'light' },
      { type: 'renamed', id: 'a', name: '  Sand  ' }
    );
    expect(themesRequest(edited).body).toMatchObject({
      theme: { codeThemes: [{ id: 'a', name: 'Sand' }] },
    });
    const saved = run(edited, { type: 'saveStarted' }, { type: 'saveSucceeded' });
    expect(saved.themes[0].name).toBe('Sand');
    expect(saved.status).toBe('saved');
    expect(canSaveThemes(saved)).toBe(false);
  });

  it('a refused save keeps every edit and shows why', () => {
    const edited = run(person(), { type: 'added', id: 'a', scheme: 'light' });
    const failed = run(
      edited,
      { type: 'saveStarted' },
      { type: 'saveFailed', error: 'Could not save.' }
    );
    expect(failed.themes).toEqual(edited.themes);
    expect(failed.error).toBe('Could not save.');
    expect(canSaveThemes(failed)).toBe(true);
  });

  it('cannot be started twice at once', () => {
    const saving = run(
      person(),
      { type: 'added', id: 'a', scheme: 'light' },
      { type: 'saveStarted' }
    );
    expect(canSaveThemes(saving)).toBe(false);
  });

  it('a name stops at the longest a theme may have', () => {
    const state = run(
      person(),
      { type: 'added', id: 'a', scheme: 'light' },
      { type: 'renamed', id: 'a', name: 'x'.repeat(200) }
    );
    expect(state.themes[0].name).toHaveLength(40);
  });

  it('no more themes can be added once the list is full', () => {
    let state = person();
    for (let index = 0; index < MAX_CODE_THEMES; index++) {
      state = run(state, { type: 'added', id: `t${index}`, scheme: 'light' });
    }
    expect(canAddTheme(state)).toBe(false);
    expect(run(state, { type: 'added', id: 'extra', scheme: 'light' })).toBe(state);
  });
});

describe('an administrator editing the organization’s themes', () => {
  it('starts with the organization’s list and its default for each scheme', () => {
    const state = admin();
    expect(state.themes).toEqual(ORG.themes);
    expect(pickedOption(state, 'light')).toBe('org:paper');
    expect(themeOptions(state, 'light')).toEqual([
      { ref: null, label: 'Built-in (Renkei Light)' },
      { ref: 'org:renkei-light', label: 'Renkei Light' },
      { ref: 'org:paper', label: 'Paper' },
    ]);
  });

  it('a new theme joins the list without becoming everyone’s default', () => {
    const state = run(admin(), { type: 'added', id: 'slate', scheme: 'dark' });
    expect(state.picks.dark).toBe('org:renkei-dark');
    expect(state.editing).toBe('slate');
  });

  it('Save sends the whole setting: the list and the default ids', () => {
    const state = run(
      admin(),
      { type: 'added', id: 'slate', scheme: 'dark' },
      { type: 'picked', scheme: 'dark', ref: 'org:slate' }
    );
    expect(themesRequest(state)).toEqual({
      url: '/api/admin/code-themes',
      method: 'PUT',
      body: {
        themes: [...ORG.themes, { ...dark, id: 'slate', name: 'Dark theme' }],
        light: 'paper',
        dark: 'slate',
        byExtension: [],
      },
    });
  });

  it('deleting the default theme leaves the scheme on the built-in one', () => {
    const state = run(admin(), { type: 'removed', id: 'paper' });
    expect(themeFor(state, 'light')).toEqual(light);
    expect(themesRequest(state).body).toMatchObject({ light: null, dark: 'renkei-dark' });
  });

  it('the seeded themes can be edited like any other', () => {
    const state = run(initThemeEditor({ owner: 'org', org: DEFAULT_ORG_CODE_THEMES }), {
      type: 'recolored',
      id: 'renkei-light',
      role: 'keywords',
      color: '#000000',
    });
    expect(themeFor(state, 'light').colors.keywords).toBe('#000000');
    expect(canSaveThemes(state)).toBe(true);
  });
});

describe('a theme for files of some extensions', () => {
  const ink = theme('ink', 'dark', 'Ink');
  const WITH_INK: OrgCodeThemes = { ...ORG, themes: [...ORG.themes, ink] };
  const start = () => initThemeEditor({ owner: 'person', person: NO_PICKS, org: WITH_INK });
  const rule = (state: ThemeEditorState) => state.rules[0];

  it('a new rule is empty, and cannot be saved until it names an extension', () => {
    const state = run(start(), { type: 'ruleAdded', id: 'r1' });
    expect(rule(state)).toEqual({ id: 'r1', text: '', light: null, dark: null });
    expect(themesProblem(state)).toBe('Every rule needs at least one file extension.');
    expect(canSaveThemes(state)).toBe(false);
  });

  it('offers the usual theme first, then the themes a pick is offered for that scheme', () => {
    const state = run(start(), { type: 'added', id: 'mine', scheme: 'dark' });
    expect(ruleOptions(state, 'dark')).toEqual([
      { ref: null, label: 'The usual theme' },
      { ref: 'own:mine', label: 'Dark theme (yours)' },
      { ref: 'org:renkei-dark', label: 'Renkei Dark' },
      { ref: 'org:ink', label: 'Ink' },
    ]);
  });

  it('Save sends the extensions without their dots, in lower case, with each scheme’s theme', () => {
    const state = run(
      start(),
      { type: 'ruleAdded', id: 'r1' },
      { type: 'ruleExtensionsTyped', id: 'r1', text: '.SQL, ddl  *.psql' },
      { type: 'rulePicked', id: 'r1', scheme: 'dark', ref: 'org:ink' }
    );
    expect(themesProblem(state)).toBeNull();
    expect(canSaveThemes(state)).toBe(true);
    expect(themesRequest(state).body).toEqual({
      theme: {
        codeThemes: [],
        lightCodeTheme: null,
        darkCodeTheme: null,
        codeThemeRules: [{ extensions: ['sql', 'ddl', 'psql'], light: null, dark: 'org:ink' }],
      },
    });
  });

  it('after a save the box shows the extensions as they were kept', () => {
    const state = run(
      start(),
      { type: 'ruleAdded', id: 'r1' },
      { type: 'ruleExtensionsTyped', id: 'r1', text: 'SQL ddl' },
      { type: 'saveStarted' },
      { type: 'saveSucceeded' }
    );
    expect(rule(state).text).toBe('.sql, .ddl');
    expect(canSaveThemes(state)).toBe(false);
  });

  it('typing the same extensions another way is not a change', () => {
    const saved = initThemeEditor({
      owner: 'person',
      person: {
        ...NO_PICKS,
        codeThemeRules: [{ extensions: ['py'], light: null, dark: 'org:ink' }],
      },
      org: WITH_INK,
    });
    expect(rule(saved).text).toBe('.py');
    const state = run(saved, { type: 'ruleExtensionsTyped', id: rule(saved).id, text: 'PY' });
    expect(canSaveThemes(state)).toBe(false);
  });

  it('refuses a word that is not an extension, and says which', () => {
    const state = run(
      start(),
      { type: 'ruleAdded', id: 'r1' },
      { type: 'ruleExtensionsTyped', id: 'r1', text: '.py, src/app' }
    );
    expect(themesProblem(state)).toBe('“src/app” is not a file extension.');
  });

  it('refuses an extension in two rules', () => {
    const state = run(
      start(),
      { type: 'ruleAdded', id: 'r1' },
      { type: 'ruleExtensionsTyped', id: 'r1', text: '.py' },
      { type: 'ruleAdded', id: 'r2' },
      { type: 'ruleExtensionsTyped', id: 'r2', text: '.sql .py' }
    );
    expect(themesProblem(state)).toBe('.py is in two rules.');
  });

  it('removing a rule takes it out of what Save sends', () => {
    const state = run(
      start(),
      { type: 'ruleAdded', id: 'r1' },
      { type: 'ruleExtensionsTyped', id: 'r1', text: '.py' },
      { type: 'ruleRemoved', id: 'r1' }
    );
    expect(state.rules).toEqual([]);
    expect(canSaveThemes(state)).toBe(false);
  });

  it('deleting a theme a rule named leaves that scheme on the usual theme', () => {
    const state = run(
      start(),
      { type: 'added', id: 'mine', scheme: 'dark' },
      { type: 'ruleAdded', id: 'r1' },
      { type: 'ruleExtensionsTyped', id: 'r1', text: '.py' },
      { type: 'rulePicked', id: 'r1', scheme: 'dark', ref: 'own:mine' },
      { type: 'removed', id: 'mine' }
    );
    expect(rule(state).dark).toBeNull();
  });

  it('a rule whose theme the organization has since deleted shows and saves the usual theme', () => {
    const state = initThemeEditor({
      owner: 'person',
      person: {
        ...NO_PICKS,
        codeThemeRules: [{ extensions: ['py'], light: null, dark: 'org:gone' }],
      },
      org: WITH_INK,
    });
    expect(rulePick(state, rule(state), 'dark')).toBeNull();
  });

  it('no more rules can be added once the list is full', () => {
    let state = start();
    for (let index = 0; index < MAX_CODE_THEME_RULES; index++) {
      state = run(state, { type: 'ruleAdded', id: `r${index}` });
    }
    expect(canAddRule(state)).toBe(false);
    expect(run(state, { type: 'ruleAdded', id: 'extra' }).rules).toHaveLength(MAX_CODE_THEME_RULES);
  });

  it('a person is told the organization’s rules, a line each', () => {
    const org: OrgCodeThemes = {
      ...WITH_INK,
      byExtension: [
        { extensions: ['sql', 'ddl'], light: 'paper', dark: 'ink' },
        { extensions: ['md'], light: null, dark: 'ink' },
      ],
    };
    const state = initThemeEditor({ owner: 'person', person: NO_PICKS, org });
    expect(orgRuleLines(state)).toEqual([
      '.sql, .ddl: Paper on light pages, Ink on dark pages',
      '.md: Ink on dark pages',
    ]);
    expect(orgRuleLines(initThemeEditor({ owner: 'org', org }))).toEqual([]);
  });

  it('an administrator’s rules are sent with the setting, naming themes by id', () => {
    const state = run(
      initThemeEditor({ owner: 'org', org: WITH_INK }),
      { type: 'ruleAdded', id: 'r1' },
      { type: 'ruleExtensionsTyped', id: 'r1', text: '.sql' },
      { type: 'rulePicked', id: 'r1', scheme: 'light', ref: 'org:paper' },
      { type: 'rulePicked', id: 'r1', scheme: 'dark', ref: 'org:ink' }
    );
    expect(themesRequest(state).body).toMatchObject({
      byExtension: [{ extensions: ['sql'], light: 'paper', dark: 'ink' }],
    });
  });

  it('an administrator opens the organization’s saved rules with their themes picked', () => {
    const state = initThemeEditor({
      owner: 'org',
      org: { ...WITH_INK, byExtension: [{ extensions: ['sql'], light: 'paper', dark: null }] },
    });
    expect(rule(state)).toMatchObject({ text: '.sql', light: 'org:paper', dark: null });
    expect(canSaveThemes(state)).toBe(false);
  });
});

describe('a colour too faint to read', () => {
  it('is measured against the page its scheme’s code sits on', () => {
    expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 0);
    expect(contrast('#777777', '#777777')).toBe(1);
  });

  it('is named, role by role; the built-in themes have none', () => {
    expect(faintRoles(light)).toEqual([]);
    expect(faintRoles(dark)).toEqual([]);
    expect(faintRoles({ ...light, colors: { ...light.colors, comments: '#eeeeee' } })).toEqual([
      'comments',
    ]);
  });
});
