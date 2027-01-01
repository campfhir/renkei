import {
  canSave,
  holds,
  init,
  locked,
  reducer,
  requestBody,
  type PersonRoles,
  type PersonRolesAction,
} from './person-roles.model';

const after = (saved: PersonRoles, ...actions: PersonRolesAction[]) =>
  actions.reduce(reducer, init(saved));

const member: PersonRoles = { given: [], fromIdp: ['user'], external: false };
const invited: PersonRoles = { given: ['guest'], fromIdp: [], external: true };

describe('Access: the roles an administrator gives a person', () => {
  it('opens on what the person holds, with nothing to save', () => {
    const state = init(member);
    expect(holds(state, 'user')).toBe(true);
    expect(holds(state, 'admin')).toBe(false);
    expect(canSave(state)).toBe(false);
  });

  it('ticking a role gives it, and Save sends only the roles given here', () => {
    const state = after(member, { type: 'ticked', roleId: 'admin', on: true });
    expect(holds(state, 'admin')).toBe(true);
    expect(canSave(state)).toBe(true);
    expect(requestBody(state)).toEqual({ roleIds: ['admin'], external: false });
  });

  it('a role the identity provider gives stays ticked', () => {
    const state = after(member, { type: 'ticked', roleId: 'user', on: false });
    expect(locked(state, 'user')).toBe(true);
    expect(holds(state, 'user')).toBe(true);
    expect(canSave(state)).toBe(false);
  });

  it('unticking a role given here takes it away', () => {
    const state = after(invited, { type: 'ticked', roleId: 'guest', on: false });
    expect(locked(state, 'guest')).toBe(false);
    expect(requestBody(state).roleIds).toEqual([]);
    expect(canSave(state)).toBe(true);
  });

  it('has nothing to save when a tick is undone, in whatever order', () => {
    const state = after(
      { ...invited, given: ['guest', 'reader'] },
      { type: 'ticked', roleId: 'guest', on: false },
      { type: 'ticked', roleId: 'guest', on: true }
    );
    expect(canSave(state)).toBe(false);
  });

  it('marking someone as external, or not, is a change of its own', () => {
    const state = after(member, { type: 'externalTicked', on: true });
    expect(canSave(state)).toBe(true);
    expect(requestBody(state)).toEqual({ roleIds: [], external: true });
    expect(canSave(reducer(state, { type: 'externalTicked', on: false }))).toBe(false);
  });

  it('cannot be saved twice at once', () => {
    const sent = after(member, { type: 'ticked', roleId: 'admin', on: true }, { type: 'sent' });
    expect(canSave(sent)).toBe(false);
  });

  it('a refused save keeps the ticks and shows why', () => {
    const state = after(
      member,
      { type: 'ticked', roleId: 'admin', on: true },
      { type: 'sent' },
      { type: 'failed', error: 'Needs a recent sign-in' }
    );
    expect(state.error).toBe('Needs a recent sign-in');
    expect(holds(state, 'admin')).toBe(true);
    expect(canSave(state)).toBe(true);
  });
});
