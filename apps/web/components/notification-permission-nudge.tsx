'use client';

import { useEffect, useState } from 'react';
import { Icon, ICONS } from '@/components/icons';
import { getDesktopNotificationsEnabled } from '@/lib/desktop-notifications-storage';
import { ensurePushSubscription } from '@/lib/push-subscription';
import { clientLogger } from '@/lib/client-logger';
import { buttonClass, iconButtonClass } from '@renkei/ui';

/**
 * why: the opt-in (kept in this browser's localStorage, see
 * desktop-notifications-storage.ts) and `Notification.permission` (the
 * browser's own, per-origin answer) can drift apart after the checkbox in
 * Preferences last brought them in sync. When that happens the switch in
 * Preferences still reads on, but nothing will ever fire. This is the nudge
 * to notice and fix it from wherever that becomes relevant, not only on the
 * Preferences page.
 *
 * why: it sits under the arrival toasts in `NotificationCorner`, closest to
 * the screen edge: a standing action item, not something competing with the
 * more urgent, more recent things in the pile.
 *
 * vendor: permission can be reset to "ask" or revoked to "denied" from the
 * browser's own site settings at any time. `requestPermission()` only
 * honours a user gesture, so the one thing this can do unprompted is offer
 * the button; it can never raise the browser's own prompt on mount.
 *
 * invariant: granting permission is only half of it. `enable()` also has to
 * subscribe this device and tell the server, or the switch would read
 * "fixed" while nothing can reach it.
 */
function dismissKey(): string {
  return `renkei:notification-nudge-dismissed`;
}

export default function NotificationPermissionNudge() {
  // why: server-rendered first, where `Notification` does not exist. Null
  // until the effect below reads the real answer, same reasoning as the
  // switch in preferences-form.tsx.
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported' | null>(null);
  const [enabled, setEnabled] = useState(false);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    setEnabled(getDesktopNotificationsEnabled());
    if (!('Notification' in window)) {
      setPermission('unsupported');
      return;
    }
    setPermission(Notification.permission);
    try {
      setDismissed(window.localStorage.getItem(dismissKey()) === '1');
    } catch {
      // why: no storage, no memory of a prior dismissal. It shows again,
      // which is the safe direction to fail in.
    }
  }, []);

  function dismiss() {
    setDismissed(true);
    try {
      window.localStorage.setItem(dismissKey(), '1');
    } catch {
      // why: nothing to persist; it will just show again on the next page.
    }
  }

  async function enable() {
    let current: NotificationPermission = Notification.permission;
    if (current === 'default') {
      try {
        current = await Notification.requestPermission();
      } catch (error) {
        clientLogger.warn('push', 'notification permission request failed', error);
        current = 'denied';
      }
    }
    setPermission(current);
    if (current !== 'granted') return;
    // why: permission alone is not the finish line. A subscription is what
    // lets the server reach this device (see push-subscription.ts).
    if (await ensurePushSubscription()) dismiss();
  }

  if (
    !enabled ||
    dismissed ||
    permission === null ||
    permission === 'unsupported' ||
    permission === 'granted'
  ) {
    return null;
  }

  return (
    <article className="pointer-events-auto w-full rounded-lg border border-gray-200 bg-white p-3 shadow-lg dark:border-gray-700 dark:bg-gray-950">
      <div className="flex items-start gap-2">
        <span className="mt-0.5 shrink-0 text-gray-400">
          <Icon path={ICONS.bell} className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium">
            {permission === 'denied'
              ? 'Browser notifications are blocked'
              : 'Finish turning on browser notifications'}
          </p>
          <p className="mt-0.5 text-xs text-gray-500 dark:text-gray-400">
            {permission === 'denied'
              ? "You turned this on in Preferences, but this browser has it blocked for Renkei. Allow it in your browser's site settings, then reload."
              : 'You turned this on in Preferences, but your browser still hasn’t asked. Allow it to get the system banner while a tab is in the background.'}
          </p>
          {permission === 'default' ? (
            <button
              type="button"
              onClick={() => void enable()}
              className={`${buttonClass('primary', 'sm')} mt-2`}
            >
              Allow notifications
            </button>
          ) : null}
        </div>
        <button
          type="button"
          aria-label="Dismiss"
          onClick={dismiss}
          className={`${iconButtonClass('sm')} relative shrink-0`}
        >
          <Icon path={ICONS.close} className="h-3.5 w-3.5" />
        </button>
      </div>
    </article>
  );
}
