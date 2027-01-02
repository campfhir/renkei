/**
 * Access › a person's Deactivate / Reactivate and Stop webhooks presses
 * (standing-buttons.tsx): one press each, asked to be sure of first,
 * and what it leaves on the page. The page is read again after a press
 * that worked, so the person's new standing is the server's to show.
 * Tested in standing-buttons.model.test.ts.
 */

export interface PressState {
  busy: boolean;
  /** What the last press did, said beside the button. */
  done: string | null;
  error: string | null;
}

export type PressAction =
  { type: 'sent' } | { type: 'done'; text: string } | { type: 'refused'; error: string };

export const init = (): PressState => ({ busy: false, done: null, error: null });

export function reducer(state: PressState, action: PressAction): PressState {
  switch (action.type) {
    case 'sent':
      return { busy: true, done: null, error: null };
    case 'done':
      return { busy: false, done: action.text, error: null };
    case 'refused':
      return { busy: false, done: state.done, error: action.error };
  }
}

const base = (subject: string) => `/api/admin/access/${encodeURIComponent(subject)}`;

/** Where the press goes: deactivating someone active, reactivating someone deactivated. */
export const standingUrl = (subject: string, deactivated: boolean): string =>
  `${base(subject)}/${deactivated ? 'reactivate' : 'deactivate'}`;

export const stopWebhooksUrl = (subject: string): string => `${base(subject)}/stop-webhooks`;

export const standingLabel = (deactivated: boolean, busy: boolean): string =>
  deactivated ? (busy ? 'Reactivating…' : 'Reactivate') : busy ? 'Deactivating…' : 'Deactivate';

/** What the person is asked before they are deactivated; reactivating asks nothing. */
export const deactivateQuestion = (name: string): string =>
  `Deactivate ${name}? They are signed out everywhere, cannot sign in, and their bots and webhooks stop. Nothing of theirs is removed, and you can reactivate them.`;

export const stopWebhooksQuestion = (name: string): string =>
  `Stop ${name}'s webhooks? Their connectors stay connected. The webhooks start again the next time they sign in.`;

/** Nobody deactivates themselves. */
export const standingOffered = (subject: string, own: string): boolean => subject !== own;

/** Stopping is for someone who can still sign in and whose webhooks are still kept. */
export const stopWebhooksOffered = (person: {
  deactivated: boolean;
  webhooksStopped: boolean;
}): boolean => !person.deactivated && !person.webhooksStopped;

/** What a stop says it did. */
export function stoppedText(
  stopped: { subscriptions?: number; webex?: number; leftAtWebex?: boolean } | undefined
): string {
  const count = stopped?.subscriptions ?? 0;
  const did = [
    ...(count > 0 ? [`${count} subscription${count === 1 ? '' : 's'} dropped`] : []),
    ...((stopped?.webex ?? 0) > 0 ? ['WebEx webhook deleted'] : []),
    // Not deleted there, yet stopped all the same: what it sends is turned away.
    ...(stopped?.leftAtWebex ? ['WebEx deliveries refused'] : []),
  ];
  return did.length === 0 ? 'Webhooks stopped' : `Webhooks stopped: ${did.join(', ')}`;
}
