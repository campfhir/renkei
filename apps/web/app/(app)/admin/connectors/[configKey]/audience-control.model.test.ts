/**
 * Who a connector is for (audience-control.model.ts), as an operator would
 * describe it. What the audience route stores is its route test
 * (app/api/admin/connector-audience/[capabilityKey]/route.test.ts); the
 * browser spec (connector-audience.spec.ts) drives one save on the real
 * server and at phone width.
 */

import {
  audienceReducer,
  failedSave,
  initialAudience,
  rolesWithAccess,
  saveBody,
  savedNotice,
  savesOnChoose,
  type AudienceAction,
  type AudienceState,
} from './audience-control.model';

const run = (actions: AudienceAction[], from: AudienceState) =>
  actions.reduce(audienceReducer, from);

describe('opening', () => {
  it('opens on Everyone with no rule on file, and on the roles with one', () => {
    expect(initialAudience([]).mode).toBe('everyone');
    expect(initialAudience(['eng']).mode).toBe('roles');
    expect(initialAudience(['eng']).values).toEqual(['eng']);
  });
});

describe('choosing', () => {
  it('choosing Everyone with roles named empties the list and saves it empty', () => {
    const state = initialAudience(['eng', 'ops']);
    expect(savesOnChoose(state, 'everyone')).toEqual([]);
    expect(run([{ type: 'choose', mode: 'everyone' }], state).values).toEqual([]);
  });

  it('choosing Everyone when it already offers everyone saves nothing', () => {
    expect(savesOnChoose(initialAudience([]), 'everyone')).toBeNull();
  });

  it('choosing only some roles saves nothing until a role is added', () => {
    const state = initialAudience([]);
    expect(savesOnChoose(state, 'roles')).toBeNull();
    const chosen = run([{ type: 'choose', mode: 'roles' }], state);
    expect(chosen.mode).toBe('roles');
    expect(chosen.values).toEqual([]);
  });

  it('keeps the roles named when switching to roles', () => {
    const state = { ...initialAudience(['eng']), mode: 'everyone' as const };
    expect(run([{ type: 'choose', mode: 'roles' }], state).values).toEqual(['eng']);
  });
});

describe('the roles with access', () => {
  const roles = [
    { id: 'admin', name: 'Administrator', connectors: true },
    { id: 'user', name: 'User', connectors: true },
    { id: 'guest', name: 'Guest', connectors: false },
  ];
  const names = (values: string[]) => rolesWithAccess(values, roles).map((role) => role.name);

  it('for everyone, is every role that may use connectors at all', () => {
    expect(names([])).toEqual(['Administrator', 'User']);
  });

  it('restricted, is the roles named, still only those that may use connectors', () => {
    expect(names(['user', 'guest'])).toEqual(['User']);
  });
});

describe('saving', () => {
  it('sends the roles named, by id', () => {
    expect(saveBody(['eng', 'ops'])).toEqual({ roleIds: ['eng', 'ops'] });
  });

  it('says how many roles it is limited to, by the connector’s name', () => {
    expect(savedNotice(['eng'], 'Bitbucket')).toBe(
      'Saved. Only people with 1 role are offered Bitbucket.'
    );
    expect(savedNotice(['eng', 'ops'], 'Jira')).toContain(
      'Only people with 2 roles are offered Jira'
    );
  });

  it('says it is offered to everyone again when the list empties', () => {
    expect(savedNotice([], 'Jira')).toBe('Saved. Offered to everyone again.');
  });

  it('a save in flight clears the last message; a refusal shows the route’s words', () => {
    const state = run(
      [
        { type: 'values', values: ['eng'] },
        { type: 'saving' },
        { type: 'saved', notice: 'ok' },
        { type: 'saving' },
      ],
      initialAudience([])
    );
    expect(state.notice).toBeNull();
    expect(state.busy).toBe(true);
    const failed = audienceReducer(state, {
      type: 'save-failed',
      error: failedSave({ error: 'At most 50 roles' }),
    });
    expect(failed.error).toBe('At most 50 roles');
    expect(failed.busy).toBe(false);
    expect(failed.values).toEqual(['eng']);
  });

  it('a refusal with no words says it could not save', () => {
    expect(failedSave(null)).toBe('Could not save');
    expect(failedSave({ message: 'x' })).toBe('Could not save');
  });
});
