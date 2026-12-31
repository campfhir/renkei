import {
  initSuggestionsForm,
  requestBody,
  suggestionsFormReducer,
  type SuggestionsFormAction,
} from './suggestions-form.model';

const run = (actions: SuggestionsFormAction[], enabled = true) =>
  actions.reduce(suggestionsFormReducer, initSuggestionsForm(enabled));

describe('the Suggestions switch', () => {
  it('a press saves at once: off sends off', () => {
    const pressed = run([{ type: 'switched', on: false }]);
    expect(pressed).toMatchObject({ enabled: false, saving: true });
    expect(requestBody(false)).toEqual({ suggestions: { enabled: false } });
  });

  it('a save that took keeps the switch where it was put', () => {
    const stored = run([{ type: 'switched', on: false }, { type: 'stored' }]);
    expect(stored).toMatchObject({ enabled: false, saved: false, saving: false, failed: false });
  });

  it('a save that failed puts the switch back and says so', () => {
    const failed = run([{ type: 'switched', on: false }, { type: 'failed' }]);
    expect(failed).toMatchObject({ enabled: true, saving: false, failed: true });
  });

  it('a press while a save is on its way is not taken', () => {
    const twice = run([
      { type: 'switched', on: false },
      { type: 'switched', on: true },
    ]);
    expect(twice).toMatchObject({ enabled: false, saving: true });
  });

  it('the next press clears the last failure', () => {
    const again = run([
      { type: 'switched', on: false },
      { type: 'failed' },
      { type: 'switched', on: false },
    ]);
    expect(again.failed).toBe(false);
  });
});
