import {
  DEFAULT_THEME_PREFS,
  type AppDensity,
  type AppFont,
  type AppTheme,
  type OrgAppThemes,
  type ThemePrefs,
} from '@renkei/user-prefs/prefs';
import {
  canSave,
  defaultLook,
  densityWords,
  initThemeForm,
  lookToPreview,
  saveLabel,
  shownLook,
  themeFormReducer,
  themeRequest,
  type ThemeFormAction,
  type ThemeFormState,
} from './theme-form.model';

const RAMP = Array.from({ length: 11 }, () => '#808080');
const SCHEME = {
  neutral: RAMP,
  accent: RAMP,
  white: '#ffffff',
  black: '#000000',
  page: '#ffffff',
  text: '#000000',
};
const theme = (id: string, name: string): AppTheme => ({
  id,
  name,
  description: '',
  light: SCHEME,
  dark: SCHEME,
  radius: 1,
});
const font = (id: string, name: string): AppFont => ({
  id,
  name,
  sans: [name, 'sans-serif'],
  mono: ['monospace'],
});
const density = (id: string, name: string, scale = 1, spacing = 1): AppDensity => ({
  id,
  name,
  scale,
  spacing,
});

const ORG: OrgAppThemes = {
  themes: [theme('renkei', 'Renkei'), theme('slate', 'Slate'), theme('sand', 'Sand')],
  default: 'slate',
  fonts: [font('standard', 'Arial'), font('geist', 'Geist')],
  defaultFont: 'standard',
  densities: [density('compact', 'Compact', 0.9375, 0.9), density('comfortable', 'Comfortable')],
  defaultDensity: 'comfortable',
};

function run(prefs: Partial<ThemePrefs>, ...actions: ThemeFormAction[]): ThemeFormState {
  return actions.reduce(
    themeFormReducer,
    initThemeForm({ prefs: { ...DEFAULT_THEME_PREFS, ...prefs }, org: ORG })
  );
}

const pick = (id: string | null): ThemeFormAction => ({ type: 'themePicked', id });

describe('Appearance', () => {
  it('someone who never picked follows the organization’s default, with nothing to save', () => {
    const state = run({});
    expect(state.prefs.appTheme).toBeNull();
    expect(shownLook(state).theme?.name).toBe('Slate');
    expect(defaultLook(state).theme?.name).toBe('Slate');
    expect(lookToPreview(state)).toBeNull();
    expect(canSave(state)).toBe(false);
  });

  it('opens on the theme a person picked', () => {
    expect(shownLook(run({ appTheme: 'sand' })).theme?.name).toBe('Sand');
  });

  it('a pick is drawn at once, before it is saved, and turns Save on', () => {
    const state = run({}, pick('sand'));
    expect(lookToPreview(state)?.theme?.name).toBe('Sand');
    expect(canSave(state)).toBe(true);
    expect(themeRequest(state)).toEqual({ theme: { appTheme: 'sand' } });
  });

  it('picking the saved theme again leaves nothing to preview or save', () => {
    const state = run({ appTheme: 'sand' }, pick('renkei'), pick('sand'));
    expect(lookToPreview(state)).toBeNull();
    expect(canSave(state)).toBe(false);
  });

  it('picking the default’s own theme by name looks the same but is a pick, and is saved', () => {
    // Following the default and naming Slate draw alike today; only the
    // first follows the organization when its default changes.
    const state = run({}, pick('slate'));
    expect(lookToPreview(state)).toBeNull();
    expect(themeRequest(state)).toEqual({ theme: { appTheme: 'slate' } });
  });

  it('going back to the organization’s default sends null', () => {
    const state = run({ appTheme: 'sand' }, pick(null));
    expect(shownLook(state).theme?.name).toBe('Slate');
    expect(themeRequest(state)).toEqual({ theme: { appTheme: null } });
  });

  it('a pick of a theme that is not in the list changes nothing', () => {
    expect(run({}, pick('gone'))).toEqual(run({}));
  });

  it('a saved pick whose theme was deleted reads as following the default', () => {
    const state = run({ appTheme: 'retired' });
    expect(state.prefs.appTheme).toBeNull();
    expect(shownLook(state).theme?.name).toBe('Slate');
    expect(canSave(state)).toBe(false);
  });

  it('Save sends only what changed: the mode alone, or line numbers alone', () => {
    expect(themeRequest(run({}, { type: 'modePicked', mode: 'dark' }))).toEqual({
      theme: { mode: 'dark' },
    });
    expect(themeRequest(run({}, { type: 'lineNumbersSet', on: true }))).toEqual({
      theme: { codeLineNumbers: true },
    });
  });

  it('while saving, Save is off and says so; once stored there is nothing left to save', () => {
    const saving = run({}, pick('sand'), { type: 'sent' });
    expect(canSave(saving)).toBe(false);
    expect(saveLabel(saving)).toBe('Saving…');
    const stored = themeFormReducer(saving, { type: 'stored' });
    expect(stored.status).toBe('saved');
    expect(canSave(stored)).toBe(false);
  });

  it('a saved pick stays drawn over the page until the server has drawn the page in it', () => {
    const stored = run({}, pick('sand'), { type: 'sent' }, { type: 'stored' });
    expect(lookToPreview(stored)?.theme?.name).toBe('Sand');
    const drawn = themeFormReducer(stored, {
      type: 'drawn',
      picks: { appTheme: 'sand', appFont: null, appDensity: null },
    });
    expect(lookToPreview(drawn)).toBeNull();
  });

  it('a failed save keeps the pick on screen and can be tried again', () => {
    const state = run({}, pick('sand'), { type: 'sent' }, { type: 'failed' });
    expect(state.status).toBe('failed');
    expect(shownLook(state).theme?.name).toBe('Sand');
    expect(canSave(state)).toBe(true);
  });

  it('a change after a save clears "Saved."', () => {
    const state = run({}, pick('sand'), { type: 'sent' }, { type: 'stored' }, pick('renkei'));
    expect(state.status).toBe('idle');
  });

  it('a font is picked apart from the theme: it is drawn at once and no colour moves', () => {
    const state = run({ appTheme: 'sand' }, { type: 'fontPicked', id: 'geist' });
    expect(lookToPreview(state)?.font?.name).toBe('Geist');
    expect(lookToPreview(state)?.theme?.name).toBe('Sand');
    expect(themeRequest(state)).toEqual({ theme: { appFont: 'geist' } });
  });

  it('a spacing is picked apart from both, and Save sends it alone', () => {
    const state = run({ appFont: 'geist' }, { type: 'densityPicked', id: 'compact' });
    expect(shownLook(state).density?.name).toBe('Compact');
    expect(shownLook(state).font?.name).toBe('Geist');
    expect(themeRequest(state)).toEqual({ theme: { appDensity: 'compact' } });
  });

  it('a font or a spacing that is not in its list changes nothing', () => {
    expect(run({}, { type: 'fontPicked', id: 'sand' })).toEqual(run({}));
    expect(run({}, { type: 'densityPicked', id: 'geist' })).toEqual(run({}));
  });

  it('someone who never picked a font or a spacing follows the organization’s', () => {
    const state = run({});
    expect(defaultLook(state).font?.name).toBe('Arial');
    expect(shownLook(state).density?.name).toBe('Comfortable');
  });

  it('a spacing says its text and its room under its name', () => {
    expect(densityWords(density('a', 'A'))).toBe('Regular text, regular room');
    expect(densityWords(density('b', 'B', 0.9375, 0.9))).toBe('Smaller text, less room');
    expect(densityWords(density('c', 'C', 1.125, 1.1))).toBe('Larger text, more room');
  });
});
