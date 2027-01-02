import {
  canRemove,
  canSave,
  holdsEverything,
  init,
  reducer,
  requestBody,
  type ListedRole,
  type RolesAction,
} from './roles.model';

const ADMIN: ListedRole = {
  id: 'a',
  name: 'Administrator',
  permissions: ['*'],
  builtin: 'administrator',
  holders: 2,
};
const USER: ListedRole = {
  id: 'u',
  name: 'User',
  permissions: ['chat.use', 'projects.use'],
  builtin: null,
  holders: 40,
};
const GUEST: ListedRole = {
  id: 'g',
  name: 'Project guest',
  permissions: ['projects.use'],
  builtin: null,
  holders: 3,
};
const after = (...actions: RolesAction[]) => actions.reduce(reducer, init([ADMIN, USER, GUEST]));

describe('Organization › Roles', () => {
  it('a new role starts empty and cannot be saved until it has a name', () => {
    const opened = after({ type: 'newOpened' });
    expect(opened.draft).toMatchObject({ id: null, name: '', permissions: [] });
    expect(canSave(opened)).toBe(false);
    expect(canSave(reducer(opened, { type: 'nameChanged', name: '   ' }))).toBe(false);
    expect(canSave(reducer(opened, { type: 'nameChanged', name: 'Reader' }))).toBe(true);
  });

  it('Save sends the name, trimmed, and the permissions picked', () => {
    const state = after(
      { type: 'newOpened' },
      { type: 'nameChanged', name: ' Reader ' },
      { type: 'permissionsPicked', permissions: ['library.use', 'chat.use'] },
      { type: 'permissionsPicked', permissions: ['library.use'] }
    );
    expect(requestBody(state.draft!)).toEqual({ name: 'Reader', permissions: ['library.use'] });
  });

  it('a role opens on what it holds, with nothing to save until something differs', () => {
    const opened = after({ type: 'opened', id: 'g' });
    expect(opened.draft).toMatchObject({ id: 'g', name: 'Project guest' });
    expect(canSave(opened)).toBe(false);
    const picked = reducer(opened, {
      type: 'permissionsPicked',
      permissions: ['projects.use', 'library.use'],
    });
    expect(canSave(picked)).toBe(true);
    expect(
      canSave(reducer(picked, { type: 'permissionsPicked', permissions: ['projects.use'] }))
    ).toBe(false);
  });

  it('Administrator holds everything and does not open', () => {
    expect(holdsEverything(ADMIN)).toBe(true);
    expect(after({ type: 'opened', id: 'a' }).draft).toBeNull();
  });

  it('any role but Administrator can be removed, User and Project guest among them', () => {
    expect(canRemove(after({ type: 'opened', id: 'u' }))).toBe(true);
    expect(canRemove(after({ type: 'opened', id: 'g' }))).toBe(true);
    expect(canRemove(after({ type: 'newOpened' }))).toBe(false);
  });

  it('a saved change closes the dialog and shows in the list, its holders as before', () => {
    const state = after(
      { type: 'opened', id: 'g' },
      { type: 'sent' },
      {
        type: 'saved',
        role: {
          id: 'g',
          name: 'Guest',
          permissions: ['projects.use', 'library.use'],
          builtin: null,
        },
      }
    );
    expect(state.draft).toBeNull();
    expect(state.roles.find((role) => role.id === 'g')).toMatchObject({
      name: 'Guest',
      holders: 3,
    });
  });

  it('a new role joins the list by name, after Administrator, held by nobody', () => {
    const state = after(
      { type: 'newOpened' },
      { type: 'saved', role: { id: 'n', name: 'Auditor', permissions: [], builtin: null } }
    );
    expect(state.roles.map((role) => role.name)).toEqual([
      'Administrator',
      'Auditor',
      'Project guest',
      'User',
    ]);
    expect(state.roles.find((role) => role.id === 'n')?.holders).toBe(0);
  });

  it('a refused save keeps the dialog as it was and shows why', () => {
    const state = after(
      { type: 'opened', id: 'g' },
      { type: 'nameChanged', name: 'User' },
      { type: 'sent' },
      { type: 'failed', error: 'Another role has that name.' }
    );
    expect(state.draft).toMatchObject({ name: 'User', busy: false });
    expect(state.draft?.error).toBe('Another role has that name.');
    expect(canSave(state)).toBe(true);
  });

  it('nothing can be saved or removed twice at once', () => {
    const sent = after(
      { type: 'opened', id: 'g' },
      { type: 'nameChanged', name: 'Guest' },
      { type: 'sent' }
    );
    expect(canSave(sent)).toBe(false);
    expect(canRemove(sent)).toBe(false);
  });

  it('a removed role leaves the list', () => {
    const state = after({ type: 'opened', id: 'g' }, { type: 'removed', id: 'g' });
    expect(state.roles.map((role) => role.id)).toEqual(['a', 'u']);
    expect(state.draft).toBeNull();
  });
});
