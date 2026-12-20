import { contrast, type AppTheme, type AppThemeColors } from '@renkei/user-prefs/prefs';
import {
  canCopy,
  canRemove,
  canSave,
  editedTheme,
  familiesTyped,
  firstProblem,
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
  fonts: { sans: ['Arial', 'sans-serif'], mono: ['monospace'] },
  density: { scale: 1, spacing: 1 },
  radius: 1,
});

const ORG = { themes: [theme('renkei', 'Renkei'), theme('slate', 'Slate')], default: 'renkei' };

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

  it('fonts are a list as typed: commas between, quotes and empty entries dropped', () => {
    expect(familiesTyped(' "Segoe UI", Inter,, sans-serif ')).toEqual([
      'Segoe UI',
      'Inter',
      'sans-serif',
    ]);
    const state = run({ type: 'fontsTyped', id: 'slate', font: 'sans', text: 'Inter, Arial' });
    expect(state.themes[1]?.fonts).toEqual({ sans: ['Inter', 'Arial'], mono: ['monospace'] });
  });

  it('size, spacing and corners stay within what a page survives', () => {
    const state = run(
      { type: 'scaleSet', id: 'slate', scale: 3 },
      { type: 'spacingSet', id: 'slate', spacing: 0.1 },
      { type: 'radiusSet', id: 'slate', radius: -1 }
    );
    expect(state.themes[1]?.density).toEqual({ scale: 1.25, spacing: 0.8 });
    expect(state.themes[1]?.radius).toBe(0);
  });

  it('a theme with no name, a name another has, or no font cannot be saved, and says why', () => {
    const unnamed = run({ type: 'renamed', id: 'slate', name: ' ' });
    expect(firstProblem(unnamed)?.why).toBe('Give the theme a name.');
    expect(canSave(unnamed)).toBe(false);

    const twin = run({ type: 'renamed', id: 'slate', name: 'renkei' });
    expect(firstProblem(twin)).toMatchObject({ why: 'Another theme is named Renkei.' });

    const fontless = run({ type: 'fontsTyped', id: 'slate', font: 'sans', text: ' , ' });
    expect(firstProblem(fontless)?.why).toBe('Name at least one font for text and one for code.');

    const odd = run({ type: 'fontsTyped', id: 'slate', font: 'mono', text: 'url(x)' });
    expect(firstProblem(odd)?.why).toMatch(/^A font name may use letters/);
  });

  it('a theme that is hard to read cannot be saved, and says which colours and by how much', () => {
    const state = run({ type: 'colorSet', id: 'slate', color: 'text', value: '#bbbbbb' });
    const slate = state.themes[1];
    expect(slate && themeProblems(state, slate)).toEqual([
      'light: the page’s own text on the page has a contrast of 1.9; it needs 7.',
    ]);
    expect(firstProblem(state)?.theme.name).toBe('Slate');
    expect(canSave(state)).toBe(false);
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
