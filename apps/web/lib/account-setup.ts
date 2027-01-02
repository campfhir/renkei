'use client';

/**
 * Whether the person is still being set up in this browser: until the
 * key guard (components/key-guard.tsx) has looked once, and while it is
 * showing them a key to write down or asking for an old passphrase.
 * The key guard says; the tutorials ask, and start nothing meanwhile.
 * One value for the page, outside React, because the two are siblings.
 */

import { useSyncExternalStore } from 'react';

let settingUp = true;
const listeners = new Set<() => void>();

export function setAccountSetup(value: boolean): void {
  if (value === settingUp) return;
  settingUp = value;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** True until the key guard has looked, and while it has a step the person must finish. */
export function useAccountSetup(): boolean {
  return useSyncExternalStore(
    subscribe,
    () => settingUp,
    () => true
  );
}
