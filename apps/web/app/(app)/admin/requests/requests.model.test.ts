import {
  canAnswer,
  canGiveRole,
  init,
  reducer,
  roleBody,
  rolesFor,
  type Request,
  type RequestsAction,
} from './requests.model';

const ask = (id: string, permissions: string[]): Request => ({
  id,
  name: 'Priya Shah',
  requestedByName: 'Dana Whitfield',
  kind: 'project',
  resourceName: 'Website relaunch',
  permissions,
  asks: permissions.join(', '),
  note: null,
});
const ROLES = [
  { id: 'r-admin', name: 'Administrator', permissions: ['*'] },
  { id: 'r-partner', name: 'Partner', permissions: ['project.plan', 'project.updates'] },
  { id: 'r-reader', name: 'Reader', permissions: ['library.use'] },
];
const start = () =>
  init({ requests: [ask('1', ['project.plan']), ask('2', ['space.files'])], roles: ROLES });
const after = (...actions: RequestsAction[]) => actions.reduce(reducer, start());

describe('asks for more access', () => {
  it('offers only the roles that hold everything an ask wants', () => {
    expect(rolesFor(start(), '1').map((role) => role.name)).toEqual(['Administrator', 'Partner']);
    expect(rolesFor(start(), '2').map((role) => role.name)).toEqual(['Administrator']);
    expect(rolesFor(start(), 'gone')).toEqual([]);
  });

  it('choosing a role opens on the first that would do, and Give role sends the one chosen', () => {
    const opened = after({ type: 'roleOpened', id: '1' });
    expect(opened.choosing).toEqual({ id: '1', roleId: 'r-admin' });
    const chosen = reducer(opened, { type: 'roleChosen', roleId: 'r-partner' });
    expect(canGiveRole(chosen)).toBe(true);
    expect(roleBody(chosen)).toEqual({ how: 'role', roleId: 'r-partner' });
  });

  it('Give role waits where no role would do', () => {
    const none = reducer(init({ requests: [ask('1', ['project.plan'])], roles: [ROLES[2]!] }), {
      type: 'roleOpened',
      id: '1',
    });
    expect(canGiveRole(none)).toBe(false);
    expect(roleBody(none)).toBeNull();
  });

  it('an answered ask leaves the list and closes the dialog', () => {
    const state = after(
      { type: 'roleOpened', id: '1' },
      { type: 'sent', id: '1' },
      { type: 'answered', id: '1' }
    );
    expect(state.requests.map((request) => request.id)).toEqual(['2']);
    expect(state.choosing).toBeNull();
    expect(canAnswer(state)).toBe(true);
  });

  it('one answer at a time; a refused one keeps the ask and says why', () => {
    const sending = after({ type: 'sent', id: '1' });
    expect(canAnswer(sending)).toBe(false);
    const refused = reducer(sending, {
      type: 'failed',
      error: 'You can only give what you hold yourself.',
    });
    expect(refused.requests).toHaveLength(2);
    expect(refused.error).toBe('You can only give what you hold yourself.');
    expect(canAnswer(refused)).toBe(true);
  });
});
