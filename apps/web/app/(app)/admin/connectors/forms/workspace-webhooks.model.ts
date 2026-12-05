/**
 * The Bitbucket connector page's workspace webhooks section, with no
 * network or React: the administrator's workspaces as the server listed
 * them, how each one's webhook reads, which can be registered, and what
 * a press leaves on screen — a registered workspace says so, a refusal
 * stays beside the workspace it was for. Tested in
 * workspace-webhooks.model.test.ts.
 */

import type { WorkspaceHook, WorkspaceHookStatus } from '@/lib/code/bitbucket-workspace-hooks';

export type { WorkspaceHook };

export interface WorkspaceWebhooksState {
  loading: boolean;
  /** Why the list could not be read (most often: Bitbucket is not connected). */
  loadError: string | null;
  workspaces: WorkspaceHook[];
  /** The workspace a registration is in flight for. */
  registering: string | null;
  /** The last refusal, and the workspace it was for. */
  refused: { slug: string; error: string } | null;
}

export type WorkspaceWebhooksAction =
  | { type: 'loaded'; workspaces: WorkspaceHook[] }
  | { type: 'load-failed'; error: string }
  | { type: 'registering'; slug: string }
  | { type: 'registered'; slug: string }
  | { type: 'register-failed'; slug: string; error: string };

export const initialWorkspaceWebhooks: WorkspaceWebhooksState = {
  loading: true,
  loadError: null,
  workspaces: [],
  registering: null,
  refused: null,
};

export function workspaceWebhooksReducer(
  state: WorkspaceWebhooksState,
  action: WorkspaceWebhooksAction
): WorkspaceWebhooksState {
  switch (action.type) {
    case 'loaded':
      return { ...state, loading: false, loadError: null, workspaces: action.workspaces };
    case 'load-failed':
      return { ...state, loading: false, loadError: action.error, workspaces: [] };
    case 'registering':
      return { ...state, registering: action.slug, refused: null };
    case 'registered':
      return {
        ...state,
        registering: null,
        workspaces: state.workspaces.map((workspace) =>
          workspace.slug === action.slug
            ? { slug: workspace.slug, name: workspace.name, status: 'registered' }
            : workspace
        ),
      };
    case 'register-failed':
      return {
        ...state,
        registering: null,
        refused: { slug: action.slug, error: action.error },
      };
  }
}

type Tone = 'neutral' | 'green' | 'amber';

const BADGES: Record<WorkspaceHookStatus, { label: string; tone: Tone }> = {
  registered: { label: 'Registered', tone: 'green' },
  outdated: { label: 'Needs updating', tone: 'amber' },
  missing: { label: 'Not registered', tone: 'neutral' },
  'not-admin': { label: 'Not an administrator', tone: 'neutral' },
  unreadable: { label: 'Could not check', tone: 'amber' },
};

/** How a workspace's webhook reads. */
export function statusBadge(status: WorkspaceHookStatus): { label: string; tone: Tone } {
  return BADGES[status];
}

/**
 * The press a workspace offers, or null for none: nothing to do once it
 * is registered, and nothing an administrator of another workspace can do.
 * A workspace that could not be checked can still be tried — Bitbucket's
 * answer to the attempt says more than the failed read did.
 */
export function registerLabel(workspace: WorkspaceHook): string | null {
  switch (workspace.status) {
    case 'missing':
    case 'unreadable':
      return 'Register';
    case 'outdated':
      return 'Update';
    default:
      return null;
  }
}

/** One registration at a time. */
export function canRegister(state: WorkspaceWebhooksState): boolean {
  return state.registering === null;
}

/** The line under a workspace: the refusal it got, or why it could not be checked. */
export function workspaceNote(
  state: WorkspaceWebhooksState,
  workspace: WorkspaceHook
): string | null {
  if (state.refused?.slug === workspace.slug) return state.refused.error;
  return workspace.status === 'unreadable' ? (workspace.reason ?? null) : null;
}
