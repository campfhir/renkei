import type { WorkspaceWebhook, WorkspaceWebhookStatus } from '@/lib/ci/workspace-webhook';

export type { WorkspaceWebhook };

export interface WorkspaceWebhookState {
  loading: boolean;
  /** invariant: the registration's dialog is showing. */
  open: boolean;
  /** invariant: null until read, and when the read itself failed. */
  webhook: WorkspaceWebhook | null;
  /** invariant: what is in flight: a registration, or a second look. */
  busy: 'register' | 'check' | null;
  /** invariant: why the last read or registration did not go through. */
  error: string | null;
}

export type WorkspaceWebhookAction =
  | { type: 'loaded'; webhook: WorkspaceWebhook | null }
  | { type: 'load-failed'; error: string }
  | { type: 'opened' }
  | { type: 'closed' }
  | { type: 'checking' }
  | { type: 'registering' }
  | { type: 'registered'; webhook: WorkspaceWebhook }
  | { type: 'register-failed'; error: string };

export const initialWorkspaceWebhook: WorkspaceWebhookState = {
  loading: true,
  open: false,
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
      return { ...state, loading: false, webhook: action.webhook, busy: null, error: null };
    case 'load-failed':
      return { ...state, loading: false, webhook: null, busy: null, error: action.error };
    case 'opened':
      return { ...state, open: true };
    case 'closed':
      return { ...state, open: false };
    case 'checking':
      return { ...state, busy: 'check', error: null };
    case 'registering':
      return { ...state, busy: 'register', error: null };
    case 'registered':
      return { ...state, loading: false, webhook: action.webhook, busy: null, error: null };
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

export function statusBadge(state: WorkspaceWebhookState): { label: string; tone: Tone } | null {
  return state.webhook ? BADGES[state.webhook.status] : null;
}

/**
 * why: where the webhook could not be checked the press only looks again,
 * because the account's permissions are put right on Bitbucket, not here.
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

export function busyLabel(state: WorkspaceWebhookState): string | null {
  return state.busy === 'register' ? 'Registering…' : state.busy === 'check' ? 'Checking…' : null;
}

export function problem(state: WorkspaceWebhookState): string | null {
  if (state.error) return state.error;
  return state.webhook?.status === 'unreadable' ? (state.webhook.reason ?? null) : null;
}

export function onBitbucket(webhook: WorkspaceWebhook): string {
  if (webhook.status === 'unreadable') return 'Could not be read';
  if (!webhook.hook) return 'No webhook to this address';
  return webhook.hook.active ? 'Switched on' : 'Switched off';
}

export interface EventRow {
  key: string;
  description: string;
  /** invariant: what Renkei does with a delivery of it. */
  use: 'Acted on' | 'Received only';
  /** invariant: null when there is no webhook to read it from. */
  sent: boolean | null;
}

export function eventRows(webhook: WorkspaceWebhook): EventRow[] {
  const sending = webhook.hook ? new Set(webhook.hook.events) : null;
  return webhook.events.map((event) => ({
    key: event.key,
    description: event.description,
    use: event.acted ? 'Acted on' : 'Received only',
    sent: sending ? sending.has(event.key) : null,
  }));
}

/** invariant: null with no webhook. */
export function sentCount(webhook: WorkspaceWebhook): string | null {
  const rows = eventRows(webhook);
  if (rows.every((row) => row.sent === null)) return null;
  return `${rows.filter((row) => row.sent).length} of ${rows.length} sent`;
}
