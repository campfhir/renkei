'use client';

import { useEffect } from 'react';
import { getDesktopNotificationsEnabled } from '@/lib/desktop-notifications-storage';
import { ensurePushSubscription } from '@/lib/push-subscription';
import { clientLogger } from '@/lib/client-logger';

/**
 * why: this used to poll the arrivals the toast pile does and construct a
 * `Notification` locally while a tab sat open but backgrounded. That could
 * only run while a tab's JavaScript was alive, which iOS in particular
 * stops within seconds of backgrounding a PWA: granted permission, a
 * registered worker, and still nothing arrived. Showing the banner is now
 * the service worker's job, woken by a real push the server sends
 * (`@renkei/notifications`' `sendPush` and `public/sw.js`'s `push`
 * handler, which also owns the "don't duplicate the in-page toast" check,
 * since a push can arrive with no page open to ask).
 *
 * why: what is left here is registration and subscription upkeep.
 * `/sw.js` has to be registered before a push can ever be shown, and a
 * subscription can quietly go stale (a browser can drop it, storage can
 * get cleared) without `Notification.permission` or the opt-in flag
 * knowing, so it is re-confirmed on every mount.
 */
export default function DesktopNotifications() {
  useEffect(() => {
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;
    // why: not gated on the preference. The browser no-ops a repeat
    // register() of the same URL/scope, so it costs nothing for someone who
    // never opts in, and the path is already warm for someone who opts in
    // later.
    navigator.serviceWorker.register('/sw.js').catch((error: unknown) => {
      clientLogger.warn('push', 'service worker registration failed', error);
      // why: nothing to recover. Without a worker, push simply cannot show
      // anything in this browser.
    });
  }, []);

  useEffect(() => {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    if (!getDesktopNotificationsEnabled()) return;
    if (Notification.permission !== 'granted') return;
    // invariant: silent. This never prompts (permission is already granted,
    // so requestPermission() would only ever no-op) and never touches the
    // opt-in flag either way; it only re-subscribes if the browser needs it.
    void ensurePushSubscription();
  }, []);

  return null;
}
