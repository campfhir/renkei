import {
  canSave,
  fromRoles,
  holds,
  holdsEverything,
  init,
  reducer,
  requestBody,
  type PersonRoles,
  type PersonRolesAction,
  type RoleChoice,
} from './person-roles.model';

const roles: RoleChoice[] = [
  { id: 'admin', name: 'Administrator', permissions: ['*'] },
  { id: 'user', name: 'User', permissions: ['chat.use', 'projects.use'] },
  { id: 'guest', name: 'Project guest', permissions: ['projects.use', 'project.read'] },
];

const after = (saved: PersonRoles, ...actions: PersonRolesAction[]) =>
  actions.reduce(reducer, init(saved));

const member: PersonRoles = { given: ['user'], permissions: [], external: false };
const invited: PersonRoles = {
  given: ['guest'],
  permissions: ['project.risks'],
  external: true,
};

describe('Access: the roles a person holds', () => {
  it('opens on what the person holds, with nothing to save', () => {
    const state = init(member);
    expect(holds(state, 'user')).toBe(true);
    expect(holds(state, 'admin')).toBe(false);
    expect(canSave(state)).toBe(false);
  });

  it('ticking a role gives it, and Save sends the roles held', () => {
    const state = after(member, { type: 'ticked', roleId: 'guest', on: true });
    expect(holds(state, 'guest')).toBe(true);
    expect(canSave(state)).toBe(true);
    expect(requestBody(state, roles)).toEqual({
      roleIds: ['user', 'guest'],
      permissions: [],
      external: false,
    });
  });

  it('unticking a role takes it away, User like any other', () => {
    const state = after(member, { type: 'ticked', roleId: 'user', on: false });
    expect(requestBody(state, roles).roleIds).toEqual([]);
    expect(canSave(state)).toBe(true);
  });

  it('has nothing to save when a tick is undone, in whatever order', () => {
    const state = after(
      { ...invited, given: ['guest', 'user'] },
      { type: 'ticked', roleId: 'guest', on: false },
      { type: 'ticked', roleId: 'guest', on: true }
    );
    expect(canSave(state)).toBe(false);
  });
});

describe('Access: the permissions given to a person alone', () => {
  it('are added to what their roles give', () => {
    const state = init(invited);
    expect(fromRoles(state, roles).sort()).toEqual(['project.read', 'projects.use']);
    expect(requestBody(state, roles).permissions).toEqual(['project.risks']);
  });

  it('picking one is a change, and Save sends it', () => {
    const state = after(invited, {
      type: 'permissionsPicked',
      permissions: ['project.risks', 'project.files'],
    });
    expect(canSave(state)).toBe(true);
    expect(requestBody(state, roles).permissions).toEqual(['project.risks', 'project.files']);
  });

  it('one a ticked role gives is not also saved as the person’s own', () => {
    const state = after(
      { given: [], permissions: ['chat.use', 'project.risks'], external: false },
      { type: 'ticked', roleId: 'user', on: true }
    );
    expect(fromRoles(state, roles)).toContain('chat.use');
    expect(requestBody(state, roles).permissions).toEqual(['project.risks']);
  });

  it('someone given Administrator holds everything, and keeps none of their own', () => {
    const state = after(invited, { type: 'ticked', roleId: 'admin', on: true });
    expect(holdsEverything(state, roles)).toBe(true);
    expect(requestBody(state, roles).permissions).toEqual([]);
  });
});

describe('Access: saving', () => {
  it('marking someone as external, or not, is a change of its own', () => {
    const state = after(member, { type: 'externalTicked', on: true });
    expect(canSave(state)).toBe(true);
    expect(requestBody(state, roles).external).toBe(true);
    expect(canSave(reducer(state, { type: 'externalTicked', on: false }))).toBe(false);
  });

  it('cannot be done twice at once', () => {
    const sent = after(member, { type: 'ticked', roleId: 'admin', on: true }, { type: 'sent' });
    expect(canSave(sent)).toBe(false);
  });

  it('a refusal keeps the ticks and shows why', () => {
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
