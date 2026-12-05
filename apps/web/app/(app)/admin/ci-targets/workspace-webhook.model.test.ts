/**
 * The Targets page's pull request webhook line, as an operator uses it:
 * what it says for each standing, the one press it offers, and what
 * registering — or being refused — leaves on screen.
 */

import {
  busyLabel,
  initialWorkspaceWebhook,
  pressOffered,
  problem,
  statusBadge,
  workspaceWebhookReducer,
  type WorkspaceWebhook,
  type WorkspaceWebhookAction,
} from './workspace-webhook.model';

const MISSING: WorkspaceWebhook = { workspace: 'acme', status: 'missing' };
const REGISTERED: WorkspaceWebhook = { workspace: 'acme', status: 'registered' };

function after(...actions: WorkspaceWebhookAction[]) {
  return actions.reduce(workspaceWebhookReducer, initialWorkspaceWebhook);
}

describe('what it says and offers', () => {
  it('says and offers nothing while it is being read', () => {
    expect(statusBadge(initialWorkspaceWebhook)).toBeNull();
    expect(pressOffered(initialWorkspaceWebhook)).toBeNull();
  });

  it('offers to register where there is no webhook', () => {
    const state = after({ type: 'loaded', webhook: MISSING });
    expect(statusBadge(state)).toEqual({ label: 'Not registered', tone: 'neutral' });
    expect(pressOffered(state)).toEqual({ action: 'register', label: 'Register webhook' });
  });

  it('offers to update a stale one', () => {
    const state = after({ type: 'loaded', webhook: { ...MISSING, status: 'outdated' } });
    expect(statusBadge(state)?.label).toBe('Needs updating');
    expect(pressOffered(state)).toEqual({ action: 'register', label: 'Update webhook' });
  });

  it('offers nothing once registered', () => {
    const state = after({ type: 'loaded', webhook: REGISTERED });
    expect(statusBadge(state)).toEqual({ label: 'Registered', tone: 'green' });
    expect(pressOffered(state)).toBeNull();
  });

  it('a workspace that could not be checked says why and offers a second look, not a registration', () => {
    const state = after({
      type: 'loaded',
      webhook: { ...MISSING, status: 'unreadable', reason: 'It needs the Webhooks permission.' },
    });
    expect(statusBadge(state)?.label).toBe('Could not check');
    expect(problem(state)).toBe('It needs the Webhooks permission.');
    expect(pressOffered(state)).toEqual({ action: 'check', label: 'Check again' });
  });

  it('a read that failed says why and can be tried again', () => {
    const state = after({ type: 'load-failed', error: 'Could not reach the server' });
    expect(statusBadge(state)).toBeNull();
    expect(problem(state)).toBe('Could not reach the server');
    expect(pressOffered(state)?.action).toBe('check');
  });
});

describe('registering', () => {
  it('says so while it is in flight', () => {
    const state = after({ type: 'loaded', webhook: MISSING }, { type: 'registering' });
    expect(state.busy).toBe('register');
    expect(busyLabel(state)).toBe('Registering…');
  });

  it('a registered workspace says so and offers nothing more', () => {
    const state = after(
      { type: 'loaded', webhook: MISSING },
      { type: 'registering' },
      { type: 'registered', webhook: REGISTERED }
    );
    expect(statusBadge(state)?.label).toBe('Registered');
    expect(pressOffered(state)).toBeNull();
    expect(busyLabel(state)).toBeNull();
  });

  it('a refusal says why, leaves the standing as it was, and can be tried again', () => {
    const state = after(
      { type: 'loaded', webhook: MISSING },
      { type: 'registering' },
      { type: 'register-failed', error: 'Only a workspace owner can add a webhook.' }
    );
    expect(problem(state)).toBe('Only a workspace owner can add a webhook.');
    expect(statusBadge(state)?.label).toBe('Not registered');
    expect(pressOffered(state)?.action).toBe('register');
  });

  it('trying again clears the last refusal', () => {
    const state = after(
      { type: 'loaded', webhook: MISSING },
      { type: 'register-failed', error: 'Refused' },
      { type: 'registering' }
    );
    expect(problem(state)).toBeNull();
  });
});
