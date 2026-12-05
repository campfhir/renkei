/**
 * The Targets page's pull request webhook line, under the Bitbucket
 * service account, with no network or React: where the workspace's
 * webhook stands as the server read it, the one press it offers, and what
 * a press leaves on screen — registered says so, a refusal stays until
 * the next try. Tested in workspace-webhook.model.test.ts.
 */

import type { WorkspaceWebhook, WorkspaceWebhookStatus } from '@/lib/ci/workspace-webhook';

export type { WorkspaceWebhook };

export interface WorkspaceWebhookState {
  loading: boolean;
  /** Null until read, and when the read itself failed. */
  webhook: WorkspaceWebhook | null;
  /** What is in flight: a registration, or a second look. */
  busy: 'register' | 'check' | null;
  /** Why the last read or registration did not go through. */
  error: string | null;
}

export type WorkspaceWebhookAction =
  | { type: 'loaded'; webhook: WorkspaceWebhook | null }
  | { type: 'load-failed'; error: string }
  | { type: 'checking' }
  | { type: 'registering' }
  | { type: 'registered'; webhook: WorkspaceWebhook }
  | { type: 'register-failed'; error: string };

export const initialWorkspaceWebhook: WorkspaceWebhookState = {
  loading: true,
  webhook: null,
  busy: null,
  error: null,
};

export function workspaceWebhookReducer(
  state: WorkspaceWebhookState,
  action: WorkspaceWebhookAction
): WorkspaceWebhookState {
  switch (action.type) {
    case 'loaded':
      return { loading: false, webhook: action.webhook, busy: null, error: null };
    case 'load-failed':
      return { loading: false, webhook: null, busy: null, error: action.error };
    case 'checking':
      return { ...state, busy: 'check', error: null };
    case 'registering':
      return { ...state, busy: 'register', error: null };
    case 'registered':
      return { loading: false, webhook: action.webhook, busy: null, error: null };
    case 'register-failed':
      return { ...state, busy: null, error: action.error };
  }
}

type Tone = 'neutral' | 'green' | 'amber';

const BADGES: Record<WorkspaceWebhookStatus, { label: string; tone: Tone }> = {
  registered: { label: 'Registered', tone: 'green' },
  outdated: { label: 'Needs updating', tone: 'amber' },
  missing: { label: 'Not registered', tone: 'neutral' },
  unreadable: { label: 'Could not check', tone: 'amber' },
};

/** How the workspace's webhook reads; nothing while it is unknown. */
export function statusBadge(state: WorkspaceWebhookState): { label: string; tone: Tone } | null {
  return state.webhook ? BADGES[state.webhook.status] : null;
}

/**
 * The one press on offer: register where there is none, update a stale
 * one, look again where it could not be checked (the account's
 * permissions are put right on Bitbucket, not here). Nothing once it is
 * registered.
 */
export function pressOffered(
  state: WorkspaceWebhookState
): { action: 'register' | 'check'; label: string } | null {
  if (state.loading) return null;
  if (!state.webhook) return { action: 'check', label: 'Check again' };
  switch (state.webhook.status) {
    case 'missing':
      return { action: 'register', label: 'Register webhook' };
    case 'outdated':
      return { action: 'register', label: 'Update webhook' };
    case 'unreadable':
      return { action: 'check', label: 'Check again' };
    case 'registered':
      return null;
  }
}

/** The label while a press is in flight. */
export function busyLabel(state: WorkspaceWebhookState): string | null {
  return state.busy === 'register' ? 'Registering…' : state.busy === 'check' ? 'Checking…' : null;
}

/** The line in red: the last refusal, or why the workspace could not be checked. */
export function problem(state: WorkspaceWebhookState): string | null {
  if (state.error) return state.error;
  return state.webhook?.status === 'unreadable' ? (state.webhook.reason ?? null) : null;
}
