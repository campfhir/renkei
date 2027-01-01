import {
  canSave,
  hasRole,
  init,
  reducer,
  requestBody,
  roleLocked,
  type AccessAction,
  type GivenAccess,
} from './person-access.model';

const after = (saved: GivenAccess, ...actions: AccessAction[]) =>
  actions.reduce(reducer, init(saved));

const member: GivenAccess = { roles: [], idpRoles: ['renkei-user'], areas: null };
const invited: GivenAccess = { roles: ['renkei-user'], idpRoles: [], areas: ['projects'] };

describe('Access: the roles and areas an administrator gives a person', () => {
  it('opens on what the person has, with nothing to save', () => {
    const state = init(member);
    expect(hasRole(state, 'renkei-user')).toBe(true);
    expect(hasRole(state, 'renkei-operator')).toBe(false);
    expect(state.everywhere).toBe(true);
    expect(canSave(state)).toBe(false);
  });

  it('gives the administrator role whatever the person signs in with, and sends only what was given here', () => {
    const state = after(member, { type: 'roleSwitched', role: 'renkei-operator', on: true });
    expect(hasRole(state, 'renkei-operator')).toBe(true);
    expect(canSave(state)).toBe(true);
    expect(requestBody(state)).toEqual({ roles: ['renkei-operator'], areas: null });
  });

  it('leaves a role the identity provider gives switched on', () => {
    const state = after(member, { type: 'roleSwitched', role: 'renkei-user', on: false });
    expect(roleLocked(state, 'renkei-user')).toBe(true);
    expect(hasRole(state, 'renkei-user')).toBe(true);
    expect(canSave(state)).toBe(false);
  });

  it('takes away a role that was given here', () => {
    const state = after(invited, { type: 'roleSwitched', role: 'renkei-user', on: false });
    expect(roleLocked(state, 'renkei-user')).toBe(false);
    expect(requestBody(state).roles).toEqual([]);
  });

  it('narrows someone with the whole app to the areas chosen', () => {
    const state = after(
      member,
      { type: 'everywhereSwitched', on: false },
      { type: 'areaSwitched', area: 'projects', on: true },
      { type: 'areaSwitched', area: 'chat', on: true },
      { type: 'areaSwitched', area: 'chat', on: false }
    );
    expect(requestBody(state)).toEqual({ roles: [], areas: ['projects'] });
    expect(canSave(state)).toBe(true);
  });

  it('makes an invited person a full user, and remembers their areas if that is undone', () => {
    const full = after(invited, { type: 'everywhereSwitched', on: true });
    expect(requestBody(full).areas).toBeNull();
    expect(canSave(full)).toBe(true);
    const undone = reducer(full, { type: 'everywhereSwitched', on: false });
    expect(requestBody(undone).areas).toEqual(['projects']);
    expect(canSave(undone)).toBe(false);
  });

  it('has nothing to save when the same areas are chosen in another order', () => {
    const state = after(
      { ...invited, areas: ['projects', 'chat'] },
      { type: 'areaSwitched', area: 'projects', on: false },
      { type: 'areaSwitched', area: 'projects', on: true }
    );
    expect(canSave(state)).toBe(false);
  });

  it('cannot be saved twice at once, and is at rest once saved', () => {
    const sent = after(
      member,
      { type: 'roleSwitched', role: 'renkei-operator', on: true },
      { type: 'sent' }
    );
    expect(canSave(sent)).toBe(false);
    const saved = reducer(sent, { type: 'saved' });
    expect(saved.busy).toBe(false);
    expect(canSave(saved)).toBe(false);
    expect(saved.saved.roles).toEqual(['renkei-operator']);
  });

  it('a refused save keeps the choice and shows why', () => {
    const state = after(
      member,
      { type: 'roleSwitched', role: 'renkei-operator', on: true },
      { type: 'sent' },
      { type: 'failed', error: 'Needs a recent sign-in' }
    );
    expect(state.error).toBe('Needs a recent sign-in');
    expect(hasRole(state, 'renkei-operator')).toBe(true);
    expect(canSave(state)).toBe(true);
  });
});
