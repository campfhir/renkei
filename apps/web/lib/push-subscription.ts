/**
 * why: granting `Notification.permission` says a browser will show a
 * notification if asked, but asking needs `PushManager.subscribe()` and
 * telling the server the result. That step was missing before.
 *
 * why: apart from desktop-notifications-storage.ts, which is one synchronous,
 * dependency-free flag this browser remembers about itself. This file talks
 * to the network and the service worker, and the checkbox in Preferences and
 * the corner nudge both need the exact same sequence.
 */

import { reportFetchFailure } from '@/lib/fetch-json';
import { clientLogger } from '@/lib/client-logger';

export type EnableOutcome = 'granted' | 'denied' | 'unsupported' | 'subscribe-failed';

function supportsPush(): boolean {
  return (
    typeof window !== 'undefined' &&
    'Notification' in window &&
    'serviceWorker' in navigator &&
    'PushManager' in window
  );
}

/** vendor: VAPID keys travel base64url; `applicationServerKey` wants raw bytes. */
function urlBase64ToUint8Array(base64url: string): Uint8Array<ArrayBuffer> {
  const padding = '='.repeat((4 - (base64url.length % 4)) % 4);
  const base64 = (base64url + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = window.atob(base64);
  // vendor: applicationServerKey's ArrayBufferView<ArrayBuffer> refuses the
  // wider Uint8Array<ArrayBufferLike> the plain constructor call would
  // infer (it excludes SharedArrayBuffer, which ArrayBufferLike allows).
  const bytes = new Uint8Array<ArrayBuffer>(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
  return bytes;
}

/**
 * why: safe to call opportunistically. `subscribe()` on an
 * already-subscribed device returns the existing subscription rather than
 * minting a new one, and the server upserts by endpoint either way.
 */
export async function ensurePushSubscription(): Promise<boolean> {
  if (!supportsPush() || Notification.permission !== 'granted') return false;

  try {
    const registration = await navigator.serviceWorker.ready;
    let subscription = await registration.pushManager.getSubscription();
    if (!subscription) {
      const keyResponse = await fetch(`/api/push/public-key`);
      if (!keyResponse.ok) {
        reportFetchFailure(
          'GET',
          '/api/push/public-key',
          keyResponse.status,
          `Request failed (${keyResponse.status})`
        );
        return false;
      }
      const body: unknown = await keyResponse.json();
      const publicKey =
        typeof body === 'object' && body !== null && 'publicKey' in body
          ? body.publicKey
          : undefined;
      if (typeof publicKey !== 'string') {
        clientLogger.warn('push', 'the server sent no push public key');
        return false;
      }

      subscription = await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: urlBase64ToUint8Array(publicKey),
      });
    }

    const json = subscription.toJSON();
    if (typeof json.endpoint !== 'string' || !json.keys) {
      clientLogger.warn('push', 'the browser returned a subscription without an endpoint or keys');
      return false;
    }

    const saveResponse = await fetch(`/api/push/subscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint: json.endpoint, keys: json.keys }),
    });
    if (!saveResponse.ok) {
      reportFetchFailure(
        'POST',
        '/api/push/subscribe',
        saveResponse.status,
        `Request failed (${saveResponse.status})`
      );
    }
    return saveResponse.ok;
  } catch (error) {
    clientLogger.error('push', 'could not subscribe this browser to push', error);
    return false;
  }
}

/**
 * vendor: browsers allow a permission request only from a user gesture, so
 * callers must invoke this only from a click.
 */
export async function enableDesktopNotifications(): Promise<EnableOutcome> {
  if (!supportsPush()) return 'unsupported';

  let permission = Notification.permission;
  if (permission === 'default') {
    try {
      permission = await Notification.requestPermission();
    } catch (error) {
      clientLogger.warn('push', 'notification permission request failed', error);
      permission = 'denied';
    }
  }
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'unsupported';

  const subscribed = await ensurePushSubscription();
  return subscribed ? 'granted' : 'subscribe-failed';
}

/**
 * why: best-effort, each half tried even if the other fails. A stale row
 * gets pruned on its next 404.
 */
export async function disableDesktopNotifications(): Promise<void> {
  if (!supportsPush()) return;
  try {
    const registration = await navigator.serviceWorker.getRegistration();
    const subscription = await registration?.pushManager.getSubscription();
    if (!subscription) return;

    const endpoint = subscription.endpoint;
    await subscription.unsubscribe().catch(() => undefined);
    await fetch(`/api/push/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ endpoint }),
    }).catch(() => undefined);
  } catch {
    // why: nothing left to try. The localStorage flag going off is what
    // stops this browser from acting on arrivals either way.
  }
}
