/**
 * The Bitbucket connector page's workspace webhooks section, as an
 * administrator uses it: what each workspace says, which offer a press,
 * and what registering one — or being refused — leaves on screen.
 */

import {
  canRegister,
  initialWorkspaceWebhooks,
  registerLabel,
  statusBadge,
  workspaceNote,
  workspaceWebhooksReducer,
  type WorkspaceHook,
  type WorkspaceWebhooksAction,
} from './workspace-webhooks.model';

const ACME: WorkspaceHook = { slug: 'acme', name: 'Acme', status: 'missing' };
const LABS: WorkspaceHook = { slug: 'labs', name: 'Labs', status: 'registered' };
const GUEST: WorkspaceHook = { slug: 'guest', name: 'Guest', status: 'not-admin' };

function after(...actions: WorkspaceWebhooksAction[]) {
  return actions.reduce(workspaceWebhooksReducer, initialWorkspaceWebhooks);
}

describe('the list', () => {
  it('starts loading, then shows the workspaces the server listed', () => {
    expect(initialWorkspaceWebhooks.loading).toBe(true);
    const state = after({ type: 'loaded', workspaces: [ACME, LABS] });
    expect(state.loading).toBe(false);
    expect(state.workspaces).toEqual([ACME, LABS]);
  });

  it('a list that could not be read says why and shows no workspaces', () => {
    const state = after({ type: 'load-failed', error: 'Bitbucket is not connected.' });
    expect(state.loading).toBe(false);
    expect(state.loadError).toBe('Bitbucket is not connected.');
    expect(state.workspaces).toEqual([]);
  });
});

describe('what a workspace says and offers', () => {
  it('names each standing', () => {
    expect(statusBadge('registered')).toEqual({ label: 'Registered', tone: 'green' });
    expect(statusBadge('outdated')).toEqual({ label: 'Needs updating', tone: 'amber' });
    expect(statusBadge('missing').label).toBe('Not registered');
    expect(statusBadge('not-admin').label).toBe('Not an administrator');
    expect(statusBadge('unreadable').label).toBe('Could not check');
  });

  it('offers Register where there is no webhook, Update where it is stale', () => {
    expect(registerLabel(ACME)).toBe('Register');
    expect(registerLabel({ ...ACME, status: 'outdated' })).toBe('Update');
  });

  it('offers nothing once registered, or to someone who does not administer it', () => {
    expect(registerLabel(LABS)).toBeNull();
    expect(registerLabel(GUEST)).toBeNull();
  });

  it('a workspace that could not be checked can still be tried, and says why it could not', () => {
    const unreadable: WorkspaceHook = { ...ACME, status: 'unreadable', reason: 'Forbidden' };
    expect(registerLabel(unreadable)).toBe('Register');
    expect(workspaceNote(after({ type: 'loaded', workspaces: [unreadable] }), unreadable)).toBe(
      'Forbidden'
    );
  });
});

describe('registering', () => {
  it('one at a time: nothing else can be pressed while one is in flight', () => {
    const state = after(
      { type: 'loaded', workspaces: [ACME, LABS] },
      { type: 'registering', slug: 'acme' }
    );
    expect(state.registering).toBe('acme');
    expect(canRegister(state)).toBe(false);
  });

  it('a registered workspace says so and offers nothing more; the others are untouched', () => {
    const state = after(
      { type: 'loaded', workspaces: [ACME, GUEST] },
      { type: 'registering', slug: 'acme' },
      { type: 'registered', slug: 'acme' }
    );
    expect(state.workspaces[0].status).toBe('registered');
    expect(registerLabel(state.workspaces[0])).toBeNull();
    expect(state.workspaces[1]).toEqual(GUEST);
    expect(canRegister(state)).toBe(true);
  });

  it('a refusal stays beside its workspace, which can be tried again', () => {
    const state = after(
      { type: 'loaded', workspaces: [ACME, LABS] },
      { type: 'registering', slug: 'acme' },
      { type: 'register-failed', slug: 'acme', error: 'Save a webhook secret first.' }
    );
    expect(state.workspaces[0].status).toBe('missing');
    expect(workspaceNote(state, state.workspaces[0])).toBe('Save a webhook secret first.');
    expect(workspaceNote(state, state.workspaces[1])).toBeNull();
    expect(canRegister(state)).toBe(true);
  });

  it('trying again clears the last refusal', () => {
    const state = after(
      { type: 'loaded', workspaces: [ACME] },
      { type: 'register-failed', slug: 'acme', error: 'Forbidden' },
      { type: 'registering', slug: 'acme' }
    );
    expect(workspaceNote(state, state.workspaces[0])).toBeNull();
  });
});
