/**
 * why: preferences can change somewhere other than the form that shows
 * them: the chat's model changing them on the person's word
 * (renkei_set_preferences; the thread hears the turn's
 * `preferences_changed` event and announces it here), or a save in another
 * tab of the same browser. Whatever renders from a preference subscribes
 * and re-reads its own part; what each does with a change is
 * app/(app)/preferences-sync.model.ts's.
 *
 * invariant: module state for this tab (the announcer and the listeners
 * share this one module instance) and one BroadcastChannel for the others,
 * the same split lib/theme.ts makes with the `storage` event.
 */

export interface PreferencesChange {
  /**
   * invariant: the documents that moved, as PATCH /api/preferences names them, plus 'defaultTools'.
   */
  documents: string[];
}

const CHANNEL = 'renkei:preferences';

const listeners = new Set<(change: PreferencesChange) => void>();

/**
 * vendor: a BroadcastChannel hears every other channel object of its name:
 * another tab's, but also a second one in this same page. So the tab posts
 * and listens on a single object, opened when first needed: its own
 * announcement reaches this tab's listeners once, directly, and other
 * tabs' through the channel.
 */
let channel: BroadcastChannel | null | undefined;

function changeOf(data: unknown): PreferencesChange | null {
  if (typeof data !== 'object' || data === null || !('documents' in data)) return null;
  const documents: unknown = data.documents;
  if (!Array.isArray(documents)) return null;
  return { documents: documents.filter((name): name is string => typeof name === 'string') };
}

function tell(change: PreferencesChange): void {
  for (const listener of listeners) listener(change);
}

function tabChannel(): BroadcastChannel | null {
  if (channel !== undefined) return channel;
  try {
    channel = typeof BroadcastChannel === 'undefined' ? null : new BroadcastChannel(CHANNEL);
  } catch {
    channel = null;
  }
  if (channel) {
    channel.onmessage = (event: MessageEvent<unknown>) => {
      const change = changeOf(event.data);
      if (change) tell(change);
    };
  }
  return channel;
}

export function announcePreferencesChanged(change: PreferencesChange): void {
  if (change.documents.length === 0) return;
  tell(change);
  tabChannel()?.postMessage(change);
}

/** invariant: returns the unsubscribe. */
export function subscribePreferencesChanged(
  onChange: (change: PreferencesChange) => void
): () => void {
  listeners.add(onChange);
  // why: opened here, not only on an announcement: a tab that never announces
  // still has to hear the others.
  tabChannel();
  return () => {
    listeners.delete(onChange);
  };
}
