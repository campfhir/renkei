import {
  canSave,
  changed,
  init,
  reducer,
  rolesOf,
  saveBody,
  type NewPeopleAction,
} from './new-people.model';

const WAYS = [
  { id: 'organization', label: 'Acme sign-in' },
  { id: 'google', label: 'Google' },
  { id: 'password', label: 'Password' },
];
const ROLES = [
  { id: 'r-guest', name: 'Guest' },
  { id: 'r-staff', name: 'Staff' },
];
const start = (defaults: Record<string, string[]> = { organization: ['r-staff'] }) =>
  init({ ways: WAYS, roles: ROLES, defaults });
const after = (...actions: NewPeopleAction[]) => actions.reduce(reducer, start());

describe('the roles a first sign-in is given', () => {
  it('opens on what is stored, a way nothing is set for giving nothing', () => {
    const state = start();
    expect(rolesOf(state, 'organization')).toEqual(['r-staff']);
    expect(rolesOf(state, 'google')).toEqual([]);
    expect(canSave(state)).toBe(false);
  });

  it('leaves out a role that has since been removed, and a way no longer offered', () => {
    const state = start({ organization: ['gone', 'r-staff'], github: ['r-guest'] });
    expect(rolesOf(state, 'organization')).toEqual(['r-staff']);
    expect(saveBody(state).defaults).toEqual({
      organization: ['r-staff'],
      google: [],
      password: [],
    });
    expect(changed(state)).toBe(false);
  });

  it('Save is on once a way’s roles differ, and off again when they are put back', () => {
    const picked = after({ type: 'rolesChosen', way: 'google', roleIds: ['r-guest'] });
    expect(canSave(picked)).toBe(true);
    expect(canSave(reducer(picked, { type: 'rolesChosen', way: 'google', roleIds: [] }))).toBe(
      false
    );
  });

  it('Save sends every way, in the roles’ own order whatever order they were picked in', () => {
    const state = after(
      { type: 'rolesChosen', way: 'organization', roleIds: ['r-staff', 'r-guest'] },
      { type: 'rolesChosen', way: 'password', roleIds: ['r-guest'] }
    );
    expect(saveBody(state)).toEqual({
      defaults: { organization: ['r-guest', 'r-staff'], google: [], password: ['r-guest'] },
    });
  });

  it('a save that went through is what is stored; nothing more to save', () => {
    const state = after(
      { type: 'rolesChosen', way: 'password', roleIds: ['r-guest'] },
      { type: 'sent' },
      { type: 'saved' }
    );
    expect(state.saved.password).toEqual(['r-guest']);
    expect(canSave(state)).toBe(false);
  });

  it('a refused save keeps what was picked and says why; Save waits while one is on its way', () => {
    const sending = after(
      { type: 'rolesChosen', way: 'password', roleIds: ['r-guest'] },
      { type: 'sent' }
    );
    expect(canSave(sending)).toBe(false);
    const refused = reducer(sending, { type: 'failed', error: 'No.' });
    expect(refused.error).toBe('No.');
    expect(rolesOf(refused, 'password')).toEqual(['r-guest']);
    expect(canSave(refused)).toBe(true);
  });
});
