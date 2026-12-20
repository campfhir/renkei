import { DEFAULT_THEME_PREFS, type AppTheme, type ThemePrefs } from '@renkei/user-prefs/prefs';
import {
  canSave,
  defaultTheme,
  initThemeForm,
  saveLabel,
  shownTheme,
  themeFormReducer,
  themeRequest,
  themeToPreview,
  themeTraits,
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
  fonts: { sans: ['Arial'], mono: ['monospace'] },
  density: { scale: 1, spacing: 1 },
  radius: 1,
});

const ORG = {
  themes: [theme('renkei', 'Renkei'), theme('slate', 'Slate'), theme('stone', 'Stone')],
  default: 'slate',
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
    expect(shownTheme(state)?.name).toBe('Slate');
    expect(defaultTheme(state)?.name).toBe('Slate');
    expect(themeToPreview(state)).toBeNull();
    expect(canSave(state)).toBe(false);
  });

  it('opens on the theme a person picked', () => {
    expect(shownTheme(run({ appTheme: 'stone' }))?.name).toBe('Stone');
  });

  it('a pick is drawn at once, before it is saved, and turns Save on', () => {
    const state = run({}, pick('stone'));
    expect(themeToPreview(state)?.name).toBe('Stone');
    expect(canSave(state)).toBe(true);
    expect(themeRequest(state)).toEqual({ theme: { appTheme: 'stone' } });
  });

  it('picking the saved theme again leaves nothing to preview or save', () => {
    const state = run({ appTheme: 'stone' }, pick('renkei'), pick('stone'));
    expect(themeToPreview(state)).toBeNull();
    expect(canSave(state)).toBe(false);
  });

  it('picking the default’s own theme by name looks the same but is a pick, and is saved', () => {
    // Following the default and naming Slate draw alike today; only the
    // first follows the organization when its default changes.
    const state = run({}, pick('slate'));
    expect(themeToPreview(state)).toBeNull();
    expect(themeRequest(state)).toEqual({ theme: { appTheme: 'slate' } });
  });

  it('going back to the organization’s default sends null', () => {
    const state = run({ appTheme: 'stone' }, pick(null));
    expect(shownTheme(state)?.name).toBe('Slate');
    expect(themeRequest(state)).toEqual({ theme: { appTheme: null } });
  });

  it('a pick of a theme that is not in the list changes nothing', () => {
    expect(run({}, pick('gone'))).toEqual(run({}));
  });

  it('a saved pick whose theme was deleted reads as following the default', () => {
    const state = run({ appTheme: 'retired' });
    expect(state.prefs.appTheme).toBeNull();
    expect(shownTheme(state)?.name).toBe('Slate');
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
    const saving = run({}, pick('stone'), { type: 'sent' });
    expect(canSave(saving)).toBe(false);
    expect(saveLabel(saving)).toBe('Saving…');
    const stored = themeFormReducer(saving, { type: 'stored' });
    expect(stored.status).toBe('saved');
    expect(canSave(stored)).toBe(false);
  });

  it('a saved pick stays drawn over the page until the server has drawn the page in it', () => {
    const stored = run({}, pick('stone'), { type: 'sent' }, { type: 'stored' });
    expect(themeToPreview(stored)?.name).toBe('Stone');
    const drawn = themeFormReducer(stored, { type: 'drawn', pick: 'stone' });
    expect(themeToPreview(drawn)).toBeNull();
  });

  it('a failed save keeps the pick on screen and can be tried again', () => {
    const state = run({}, pick('stone'), { type: 'sent' }, { type: 'failed' });
    expect(state.status).toBe('failed');
    expect(shownTheme(state)?.name).toBe('Stone');
    expect(canSave(state)).toBe(true);
  });

  it('a change after a save clears "Saved."', () => {
    const state = run({}, pick('stone'), { type: 'sent' }, { type: 'stored' }, pick('renkei'));
    expect(state.status).toBe('idle');
  });

  it('a theme says its font and how roomy it is under its name', () => {
    expect(themeTraits(theme('a', 'A'))).toBe('Arial · Regular');
    expect(
      themeTraits({
        ...theme('b', 'B'),
        fonts: { sans: ['system-ui', 'Arial'], mono: ['monospace'] },
        density: { scale: 0.9375, spacing: 0.9 },
      })
    ).toBe('System font · Compact');
    expect(themeTraits({ ...theme('c', 'C'), density: { scale: 1.0625, spacing: 1.1 } })).toBe(
      'Arial · Roomy'
    );
  });
});
