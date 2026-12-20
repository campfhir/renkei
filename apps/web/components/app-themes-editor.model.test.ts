import {
  contrast,
  type AppTheme,
  type AppThemeColors,
  type OrgAppThemes,
} from '@renkei/user-prefs/prefs';
import {
  canCopy,
  canRemove,
  canSave,
  editedTheme,
  densityNumbers,
  firstProblem,
  fontWords,
  initThemesEditor,
  isChanged,
  refusalWords,
  saveLabel,
  themeProblems,
  themesEditorReducer,
  themesRequest,
  type ThemesEditorAction,
  type ThemesEditorState,
} from './app-themes-editor.model';

const GREYS = [
  '#f9fafb',
  '#f3f4f6',
  '#e5e7eb',
  '#d1d5db',
  '#9ca3af',
  '#6b7280',
  '#4b5563',
  '#374151',
  '#1f2937',
  '#111827',
  '#030712',
];
const BLUES = [
  '#eff6ff',
  '#dbeafe',
  '#bfdbfe',
  '#93c5fd',
  '#60a5fa',
  '#3b82f6',
  '#2563eb',
  '#1d4ed8',
  '#1e40af',
  '#1e3a8a',
  '#172554',
];
const colors = (page: string, text: string): AppThemeColors => ({
  neutral: GREYS,
  accent: BLUES,
  white: '#ffffff',
  black: '#000000',
  page,
  text,
});
const theme = (id: string, name: string): AppTheme => ({
  id,
  name,
  description: '',
  light: colors('#ffffff', '#171717'),
  dark: colors('#0a0a0a', '#ededed'),
});

const ORG: OrgAppThemes = {
  themes: [theme('renkei', 'Renkei'), theme('slate', 'Slate')],
  default: 'renkei',
  fonts: [
    { id: 'standard', name: 'Standard', sans: ['Arial', 'sans-serif'], mono: ['monospace'] },
    { id: 'geist', name: 'Geist', sans: ['Geist', 'sans-serif'], mono: ['Geist Mono'] },
  ],
  defaultFont: 'standard',
  densities: [
    { id: 'compact', name: 'Compact', scale: 0.9375, spacing: 0.9, radius: 0.75 },
    { id: 'comfortable', name: 'Comfortable', scale: 1, spacing: 1, radius: 1 },
  ],
  defaultDensity: 'comfortable',
};

function run(...actions: ThemesEditorAction[]): ThemesEditorState {
  return actions.reduce(themesEditorReducer, initThemesEditor(ORG));
}

const names = (state: ThemesEditorState) => state.themes.map((entry) => entry.name);

describe('the organization’s app themes editor', () => {
  it('opens on the saved themes with nothing to save and no theme open', () => {
    const state = run();
    expect(names(state)).toEqual(['Renkei', 'Slate']);
    expect(state.default).toBe('renkei');
    expect(editedTheme(state)).toBeNull();
    expect(canSave(state)).toBe(false);
    expect(saveLabel(state)).toBe('Save themes');
  });

  it('a new theme starts as a copy, named after the original and opened for editing', () => {
    const state = run({ type: 'copied', id: 'slate' });
    expect(names(state)).toEqual(['Renkei', 'Slate', 'Slate copy']);
    expect(editedTheme(state)).toMatchObject({ id: 'slate-copy', name: 'Slate copy' });
    expect(canSave(state)).toBe(true);
  });

  it('a second copy gets a name and an id of its own', () => {
    const state = run({ type: 'copied', id: 'slate' }, { type: 'copied', id: 'slate' });
    expect(state.themes.map((entry) => entry.id)).toEqual([
      'renkei',
      'slate',
      'slate-copy',
      'slate-copy-2',
    ]);
    expect(names(state)[3]).toBe('Slate copy 2');
  });

  it('copies stop at the most an organization keeps', () => {
    let state = run();
    for (let count = 0; count < 40; count += 1) {
      state = themesEditorReducer(state, { type: 'copied', id: 'renkei' });
    }
    expect(state.themes).toHaveLength(24);
    expect(canCopy(state)).toBe(false);
  });

  it('deleting a theme closes it if it was open', () => {
    const state = run({ type: 'opened', id: 'slate' }, { type: 'removed', id: 'slate' });
    expect(names(state)).toEqual(['Renkei']);
    expect(editedTheme(state)).toBeNull();
  });

  it('deleting the default hands the default to the first theme left', () => {
    const state = run({ type: 'removed', id: 'renkei' });
    expect(state.default).toBe('slate');
    expect(themesRequest(state).default).toBe('slate');
  });

  it('the last theme cannot be deleted', () => {
    const state = run({ type: 'removed', id: 'renkei' }, { type: 'removed', id: 'slate' });
    expect(names(state)).toEqual(['Slate']);
    expect(canRemove(state)).toBe(false);
  });

  it('another theme can be made the default, and that alone is something to save', () => {
    const state = run({ type: 'defaultSet', id: 'slate' });
    expect(themesRequest(state).default).toBe('slate');
    expect(canSave(state)).toBe(true);
    expect(run({ type: 'defaultSet', id: 'gone' }).default).toBe('renkei');
  });

  it('a colour is changed in the scheme the panel shows, and the other is left alone', () => {
    const state = run(
      { type: 'schemeShown', scheme: 'dark' },
      { type: 'rampColorSet', id: 'slate', ramp: 'accent', index: 4, color: '#7dd3fc' },
      { type: 'colorSet', id: 'slate', color: 'page', value: '#020617' }
    );
    const slate = state.themes[1];
    expect(slate?.dark.accent[4]).toBe('#7dd3fc');
    expect(slate?.dark.page).toBe('#020617');
    expect(slate?.light).toEqual(ORG.themes[1]?.light);
  });

  it('what is not a colour changes nothing', () => {
    expect(run({ type: 'colorSet', id: 'slate', color: 'page', value: 'white' }).themes).toEqual(
      ORG.themes
    );
  });

  it('a ramp built from one colour replaces all eleven stops, and carries a button’s label', () => {
    const state = run({ type: 'rampBuilt', id: 'slate', ramp: 'accent', from: '#0d9488' });
    const accent = state.themes[1]?.light.accent ?? [];
    expect(accent).toHaveLength(11);
    expect(accent).not.toEqual(BLUES);
    expect(contrast('#ffffff', accent[6] ?? '')).toBeGreaterThanOrEqual(4.5);
    expect(firstProblem(state)).toBeNull();
  });

  it('a theme with no name, or a name another has, cannot be saved, and says why', () => {
    const unnamed = run({ type: 'renamed', id: 'slate', name: ' ' });
    expect(firstProblem(unnamed)?.why).toBe('Give the theme a name.');
    expect(canSave(unnamed)).toBe(false);

    const twin = run({ type: 'renamed', id: 'slate', name: 'renkei' });
    expect(firstProblem(twin)).toMatchObject({ why: 'Another theme is named Renkei.' });
  });

  it('a theme that is hard to read cannot be saved, and says which colours and by how much', () => {
    const state = run({ type: 'colorSet', id: 'slate', color: 'text', value: '#bbbbbb' });
    const slate = state.themes[1];
    expect(slate && themeProblems(state, slate)).toEqual([
      'light: the page’s own text on the page has a contrast of 1.9; it needs 7.',
    ]);
    expect(firstProblem(state)?.name).toBe('Slate');
    expect(canSave(state)).toBe(false);
  });

  const fontFile = (text: string): ThemesEditorAction => ({
    type: 'fileChosen',
    list: 'fonts',
    fileName: 'fonts.json',
    text,
  });
  const spacingFile = (text: string): ThemesEditorAction => ({
    type: 'fileChosen',
    list: 'densities',
    fileName: 'spacing.json',
    text,
  });

  it('a font comes as a JSON file: it joins the list under an id made from its name', () => {
    const state = run(
      fontFile(
        '{ "name": "IBM Plex", "sans": ["IBM Plex Sans", "sans-serif"], "mono": ["monospace"] }'
      )
    );
    expect(state.fonts[2]).toEqual({
      id: 'ibm-plex',
      name: 'IBM Plex',
      sans: ['IBM Plex Sans', 'sans-serif'],
      mono: ['monospace'],
    });
    expect(state.themes).toEqual(ORG.themes);
    expect(state.importError).toBeNull();
    expect(canSave(state)).toBe(true);
  });

  it('a file may hold several, and one named as a font already there takes its place', () => {
    const state = run(
      fontFile(
        JSON.stringify([
          { name: 'geist', sans: ['Geist', 'Arial'], mono: ['Geist Mono'] },
          { name: 'Serif', sans: ['Georgia', 'serif'], mono: ['monospace'] },
        ])
      )
    );
    expect(state.fonts.map((font) => font.id)).toEqual(['standard', 'geist', 'serif']);
    // The id stays, so everyone who picked Geist still has it picked.
    expect(state.fonts[1]).toMatchObject({ id: 'geist', sans: ['Geist', 'Arial'] });
  });

  it('a spacing comes the same way: a size, the room and the corners', () => {
    const state = run(spacingFile('{ "name": "Airy", "scale": 1, "spacing": 1.2, "radius": 2 }'));
    expect(state.densities[2]).toEqual({
      id: 'airy',
      name: 'Airy',
      scale: 1,
      spacing: 1.2,
      radius: 2,
    });
  });

  it('a file that is not JSON, or not a font, is refused whole and says what a font is', () => {
    const broken = run(fontFile('not json'));
    expect(broken.fonts).toEqual(ORG.fonts);
    expect(broken.importError).toMatchObject({
      list: 'fonts',
      why: expect.stringMatching(
        /^fonts\.json: That file is not JSON this list can read: a font is/
      ),
    });

    const half = run(
      fontFile(
        '[{ "name": "Fine", "sans": ["Arial"], "mono": ["monospace"] }, { "name": "Odd", "sans": ["url(x)"], "mono": [] }]'
      )
    );
    expect(half.fonts).toEqual(ORG.fonts);
    expect(half.importError?.why).toMatch(/^fonts\.json: “Odd” could not be read/);
    expect(canSave(half)).toBe(false);
  });

  it('a spacing past what a page survives is refused', () => {
    const state = run(spacingFile('{ "name": "Huge", "scale": 3, "spacing": 1, "radius": 1 }'));
    expect(state.densities).toEqual(ORG.densities);
    expect(state.importError?.list).toBe('densities');
  });

  it('a file that would overfill the list is refused, and the next good file clears the refusal', () => {
    const many = Array.from({ length: 12 }, (_, index) => ({
      name: `Font ${index}`,
      sans: ['Arial'],
      mono: ['monospace'],
    }));
    const full = run(fontFile(JSON.stringify(many)));
    expect(full.fonts).toHaveLength(2);
    expect(full.importError?.why).toBe('fonts.json: At most 12 here. Delete one first.');
    const next = themesEditorReducer(full, fontFile(JSON.stringify(many[0])));
    expect(next.importError).toBeNull();
    expect(next.fonts).toHaveLength(3);
  });

  it('a file that cannot be opened says so', () => {
    const state = run({ type: 'fileUnreadable', list: 'densities', fileName: 'x.json' });
    expect(state.importError).toEqual({ list: 'densities', why: 'x.json could not be read.' });
  });

  it('deleting the default font hands the default on, and the last font stays', () => {
    const one = run({ type: 'fontRemoved', id: 'standard' });
    expect(one.defaultFont).toBe('geist');
    expect(themesEditorReducer(one, { type: 'fontRemoved', id: 'geist' }).fonts).toHaveLength(1);
  });

  it('another font or spacing can be made the default of its list', () => {
    const state = run(
      { type: 'fontDefaultSet', id: 'geist' },
      { type: 'densityDefaultSet', id: 'compact' }
    );
    expect(themesRequest(state)).toMatchObject({ defaultFont: 'geist', defaultDensity: 'compact' });
    expect(run({ type: 'fontDefaultSet', id: 'slate' }).defaultFont).toBe('standard');
  });

  it('a font and a spacing say what they hold in a line', () => {
    expect(ORG.fonts[1] && fontWords(ORG.fonts[1])).toBe('Geist · Geist Mono');
    expect(ORG.densities[0] && densityNumbers(ORG.densities[0])).toBe(
      'Size 94% · Room 90% · Corners 75%'
    );
  });

  it('Save sends the whole setting, names and descriptions trimmed', () => {
    const state = run(
      { type: 'renamed', id: 'slate', name: ' House style ' },
      { type: 'described', id: 'slate', description: ' Ours. ' }
    );
    const sent = themesRequest(state);
    expect(sent.themes.map((entry) => entry.name)).toEqual(['Renkei', 'House style']);
    expect(sent.themes[1]?.description).toBe('Ours.');
    expect(sent.default).toBe('renkei');
    expect(sent.fonts).toEqual(ORG.fonts);
    expect(sent.densities).toEqual(ORG.densities);
  });

  it('while saving, Save is off; what the server kept becomes what is saved', () => {
    const saving = run({ type: 'defaultSet', id: 'slate' }, { type: 'sent' });
    expect(canSave(saving)).toBe(false);
    expect(saveLabel(saving)).toBe('Saving…');
    const stored = themesEditorReducer(saving, { type: 'stored', value: themesRequest(saving) });
    expect(stored.status).toBe('saved');
    expect(isChanged(stored)).toBe(false);
  });

  it('a refused save shows the server’s words and keeps every change; the next change clears them', () => {
    const refused = run(
      { type: 'renamed', id: 'slate', name: 'Dusk' },
      { type: 'sent' },
      { type: 'failed', problem: refusalWords({ error: '“Dusk” is hard to read.' }) }
    );
    expect(refused.problem).toBe('“Dusk” is hard to read.');
    expect(names(refused)).toEqual(['Renkei', 'Dusk']);
    expect(canSave(refused)).toBe(true);
    expect(themesEditorReducer(refused, { type: 'defaultSet', id: 'slate' }).problem).toBeNull();
    expect(refusalWords(null)).toBe('Could not save.');
  });
});
