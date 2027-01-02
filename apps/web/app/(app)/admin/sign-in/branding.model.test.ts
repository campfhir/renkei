import {
  canRemoveLogo,
  canSave,
  init,
  pickProblem,
  preview,
  problem,
  reducer,
  saveBody,
  type Action,
  type State,
} from './branding.model';

const NONE = { buttonText: '', logos: { light: null, dark: null } };
const run = (state: State, ...actions: Action[]) => actions.reduce(reducer, state);

describe('the sign-in page card', () => {
  it('Save is off until the words differ from what is saved', () => {
    const state = init(NONE);
    expect(canSave(state)).toBe(false);
    expect(canSave(run(state, { type: 'typed', text: '  ' }))).toBe(false);
    const typed = run(state, { type: 'typed', text: ' Sign in with SSO ' });
    expect(canSave(typed)).toBe(true);
    expect(saveBody(typed)).toEqual({ buttonText: 'Sign in with SSO' });
  });

  it('words longer than the button holds are refused before they are sent', () => {
    const typed = run(init(NONE), { type: 'typed', text: 'x'.repeat(61) });
    expect(problem(typed)).toBe('That is too long.');
    expect(canSave(typed)).toBe(false);
  });

  it('the preview says what is typed, before it is saved', () => {
    const typed = run(init(NONE), { type: 'typed', text: 'Log in with Acme' });
    expect(preview(typed).buttonText).toBe('Log in with Acme');
  });

  it('a logo kept while words are being typed leaves the typing alone', () => {
    const logos = { light: '/logo/light?v=1', dark: null };
    const state = run(
      init(NONE),
      { type: 'typed', text: 'Log in with Acme' },
      { type: 'sent', what: 'light' },
      { type: 'saved', what: 'light', branding: { buttonText: '', logos } }
    );
    expect(state.text).toBe('Log in with Acme');
    expect(preview(state).logos).toEqual(logos);
    expect(canSave(state)).toBe(true);
  });

  it('saved words become what is typed, and Save goes off', () => {
    const state = run(
      init(NONE),
      { type: 'typed', text: ' SSO ' },
      { type: 'sent', what: 'text' },
      { type: 'saved', what: 'text', branding: { ...NONE, buttonText: 'SSO' } }
    );
    expect(state.text).toBe('SSO');
    expect(canSave(state)).toBe(false);
  });

  it('a refusal says why and keeps what was typed', () => {
    const state = run(
      init(NONE),
      { type: 'typed', text: 'SSO' },
      { type: 'sent', what: 'text' },
      { type: 'refused', error: 'Could not save' }
    );
    expect(state).toMatchObject({ text: 'SSO', busy: null, error: 'Could not save' });
  });

  it('a file that is no picture, is empty or is too big is not sent', () => {
    expect(pickProblem({ type: 'image/svg+xml', size: 900 })).toBeNull();
    expect(pickProblem({ type: 'image/png', size: 200 * 1024 })).toBeNull();
    expect(pickProblem({ type: 'image/gif', size: 900 })).toBe('Use an SVG, PNG, JPEG or WebP.');
    expect(pickProblem({ type: 'image/png', size: 0 })).toBe('That file is empty.');
    expect(pickProblem({ type: 'image/png', size: 200 * 1024 + 1 })).toBe(
      'Use a file under 200 KB.'
    );
  });

  it('only a theme with a logo of its own has one to remove', () => {
    const state = init({ buttonText: '', logos: { light: '/logo/light?v=1', dark: null } });
    expect(canRemoveLogo(state, 'light')).toBe(true);
    expect(canRemoveLogo(state, 'dark')).toBe(false);
    expect(canRemoveLogo(run(state, { type: 'sent', what: 'dark' }), 'light')).toBe(false);
  });
});
