/**
 * invariant: best effort, as `agent_notifications` writes are: the run already
 * happened, so a failed push costs reach, never correctness. Nothing in this
 * module throws past its own boundary: one try/catch is around the whole send
 * and one around each device.
 */

import webpush from 'web-push';
import type { Agent } from 'node:https';
import { getPublicBaseUrl } from '@renkei/settings';
import { getNotificationPrefs } from '@renkei/user-prefs';
import { getVapidKeys } from './vapid';
import { listSubscriptions, deleteSubscriptionByEndpoint } from './subscriptions';
import { isExternalNotificationUrl } from './targets';

export interface PushPayload {
  title: string;
  body: string;
  /**
   * invariant: coalesces the way the toast pile and the OS banner do
   * (desktop-notifications.tsx and public/sw.js).
   */
  tag: string;
  /**
   * invariant: the connector's own link (a Jira issue, a WebEx space). A click
   * opens it when the person has "open in the source application" on (their
   * default) and the link really is outside Renkei; see `pushClickTarget`.
   */
  refUrl: string | null;
  icon?: string;
  /**
   * invariant: the `agent_notifications` row this push announces. With it, a
   * click goes through the row's open route, which marks it read and then sends
   * the browser on. Without it a click still lands, but nothing is marked read.
   */
  notificationId?: string;
  /**
   * invariant: a same-origin path where a click lands instead of the
   * notifications page (a chat, say: its reply or its permission ask is
   * answered there and nowhere else). Ignored for an external target.
   */
  appPath?: string;
  /**
   * invariant: true when the push repeats something already shown inline on
   * `appPath`, a question or permission ask, say. The service worker then skips
   * the OS banner when that exact page is the one on screen, rather than
   * whenever any Renkei tab is. Every other push (a ticket filed, a run
   * finishing) is news whatever is on screen, so the default is false.
   */
  quiet?: boolean;
}

/**
 * vendor: VAPID requires a contact identifying the sender, and a URL is as
 * valid a claim as a mailto: address.
 *
 * why: `.invalid` is the reserved placeholder TLD (RFC 2606) for when no URL is
 * configured, never a real domain that may be someone else's.
 */
function vapidSubject(): string {
  return getPublicBaseUrl() ?? 'mailto:push@renkei.invalid';
}

export type PushLogger = (message: string, meta: Record<string, unknown>) => void;

export interface SendPushOptions {
  log?: PushLogger;
  /**
   * why: for tests standing in a push service on a self-signed cert. Never set
   * by a real caller.
   */
  agent?: Agent;
}

/**
 * invariant: `openUrl` is the one URL the service worker (public/sw.js)
 * navigates to when the banner is clicked. `external` says whether that lands
 * outside Renkei (open a new window, leave the person's Renkei tab where it is)
 * or inside it (bring the existing tab forward and take it there).
 *
 * why: `appUrl` and `refUrl` are kept for a worker built against the older
 * shape, which reads only `appUrl`.
 */
export interface PushWirePayload {
  title: string;
  body: string;
  tag: string;
  icon: string;
  refUrl: string | null;
  appUrl: string;
  openUrl: string;
  external: boolean;
  quiet: boolean;
}

/**
 * invariant: three cases. A row with an id goes to its open route, which marks
 * it read and redirects to whichever of the next two applies at click time. The
 * provider's link goes to the provider when the person wants the provider.
 * Otherwise Renkei: the chat or page the push names, else the notifications
 * list.
 *
 * why: the route decides the final target again on the click, since the
 * preference may have changed meanwhile. `external` here is only the worker's
 * hint for how to open it.
 */
export function pushClickTarget(input: {
  refUrl: string | null;
  notificationId?: string;
  appPath?: string;
  openInSourceApp: boolean;
}): Pick<PushWirePayload, 'appUrl' | 'openUrl' | 'external'> {
  const appUrl =
    input.appPath && input.appPath.startsWith('/') && !input.appPath.startsWith('//')
      ? input.appPath
      : '/notifications';
  const external = input.openInSourceApp && isExternalNotificationUrl(input.refUrl);
  const openUrl = input.notificationId
    ? `/api/notifications/${input.notificationId}/open`
    : external && input.refUrl
      ? input.refUrl
      : appUrl;
  return { appUrl, openUrl, external };
}

export async function sendPush(
  subject: string,
  encryptionKey: Buffer,
  payload: PushPayload,
  options: SendPushOptions = {}
): Promise<void> {
  const { log, agent } = options;
  try {
    const subscriptions = await listSubscriptions(subject);
    if (subscriptions.length === 0) return;

    const [{ publicKey, privateKey }, prefs] = await Promise.all([
      getVapidKeys(encryptionKey),
      getNotificationPrefs(subject),
    ]);
    const target = pushClickTarget({
      refUrl: payload.refUrl,
      ...(payload.notificationId ? { notificationId: payload.notificationId } : {}),
      ...(payload.appPath ? { appPath: payload.appPath } : {}),
      openInSourceApp: prefs.openInSourceApp,
    });
    const wire: PushWirePayload = {
      title: payload.title,
      body: payload.body,
      tag: payload.tag,
      icon: payload.icon ?? '/icon.svg',
      refUrl: payload.refUrl,
      quiet: payload.quiet === true,
      ...target,
    };
    const body = JSON.stringify(wire);
    const vapidDetails = { subject: vapidSubject(), publicKey, privateKey };

    await Promise.all(
      subscriptions.map(async (subscription) => {
        try {
          await webpush.sendNotification(subscription, body, { vapidDetails, agent });
        } catch (error) {
          const statusCode = webPushStatusCode(error);
          // vendor: the browser itself revoked this subscription. No retry will
          // ever land, so it is dead weight from here on.
          if (statusCode === 404 || statusCode === 410) {
            await deleteSubscriptionByEndpoint(subscription.endpoint);
            return;
          }
          log?.('push send failed', {
            component: '@renkei/notifications',
            statusCode,
            error: error instanceof Error ? error.message : String(error),
            // vendor: WebPushError carries the push service's own reason (an
            // expired VAPID JWT, a payload too large) on `body`.
            ...(webPushBody(error) ? { body: webPushBody(error) } : {}),
          });
        }
      })
    );
  } catch (error) {
    log?.('push send skipped', {
      component: '@renkei/notifications',
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

function webPushStatusCode(error: unknown): number | null {
  if (typeof error !== 'object' || error === null || !('statusCode' in error)) return null;
  return typeof error.statusCode === 'number' ? error.statusCode : null;
}

function webPushBody(error: unknown): string {
  if (typeof error !== 'object' || error === null || !('body' in error)) return '';
  return typeof error.body === 'string' ? error.body.trim().slice(0, 300) : '';
}
