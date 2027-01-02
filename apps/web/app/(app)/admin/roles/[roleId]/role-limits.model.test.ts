import { canSave, init, problem, reducer, saveRequest, type Action } from './role-limits.model';

const start = (weekly: number | null = null, monthly: number | null = null) =>
  init({ roleId: 'r1', limits: { weekly, monthly } });
const after = (state: ReturnType<typeof init>, ...actions: Action[]) =>
  actions.reduce(reducer, state);

describe('a role’s token limits', () => {
  it('start as stored, empty where the role sets none, with nothing to save', () => {
    const state = start(2_000_000, null);
    expect(state.weekly).toBe('2M');
    expect(state.monthly).toBe('');
    expect(canSave(state)).toBe(false);
  });

  it('Save sends what is typed, an empty field as no limit', () => {
    const state = after(
      start(2_000_000, null),
      { type: 'weeklyTyped', text: '' },
      {
        type: 'monthlyTyped',
        text: '10M',
      }
    );
    expect(saveRequest(state)).toEqual({
      url: '/api/admin/roles/r1/token-limits',
      body: { weekly: null, monthly: 10_000_000 },
    });
  });

  it('Save is off for an amount that does not read', () => {
    const state = after(start(), { type: 'weeklyTyped', text: 'lots' });
    expect(canSave(state)).toBe(false);
    expect(saveRequest(state)).toBeNull();
  });

  it('a monthly limit below the weekly one is said, and not saved', () => {
    const state = after(
      start(),
      { type: 'weeklyTyped', text: '5M' },
      {
        type: 'monthlyTyped',
        text: '1M',
      }
    );
    expect(problem(state)).toBe('The monthly limit must be at least the weekly limit.');
    expect(canSave(state)).toBe(false);
  });

  it('a save that lands is what is stored; one that is refused keeps what was typed', () => {
    const typed = after(start(), { type: 'weeklyTyped', text: '5M' }, { type: 'sent' });
    const saved = after(typed, { type: 'saved', limits: { weekly: 5_000_000, monthly: null } });
    expect(saved.saved.weekly).toBe(5_000_000);
    expect(canSave(saved)).toBe(false);
    const refused = after(typed, { type: 'failed', error: 'Could not save' });
    expect(refused.weekly).toBe('5M');
    expect(refused.error).toBe('Could not save');
    expect(canSave(refused)).toBe(true);
  });
});
