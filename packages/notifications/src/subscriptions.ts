/**
 * why: migration 067 says why this exists alongside `agent_notifications`
 * rather than replacing it.
 */

import { getDataStore } from '@renkei/db';

export interface PushSubscriptionInput {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

export interface StoredPushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

/**
 * vendor: `PushManager.subscribe()` on an already-subscribed browser returns
 * the same endpoint, so a repeat call upserts the row in place rather than
 * piling up duplicates that would each get their own push.
 */
export async function saveSubscription(
  subject: string,
  subscription: PushSubscriptionInput
): Promise<void> {
  await getDataStore().notifications.savePushSubscription(subject, {
    endpoint: subscription.endpoint,
    p256dh: subscription.keys.p256dh,
    auth: subscription.keys.auth,
  });
}

/**
 * security: scoped by subject too, so a borrowed endpoint deletes nothing that
 * belongs to somebody else.
 */
export async function deleteSubscription(subject: string, endpoint: string): Promise<void> {
  await getDataStore().notifications.deletePushSubscription(subject, endpoint);
}

export async function listSubscriptions(subject: string): Promise<StoredPushSubscription[]> {
  const rows = await getDataStore().notifications.listPushSubscriptions(subject);
  return rows.map((row) => ({
    endpoint: row.endpoint,
    keys: { p256dh: row.p256dh, auth: row.auth },
  }));
}

/**
 * vendor: a 404 or 410 from the push service means the browser revoked the
 * subscription, and no retry will ever land.
 */
export async function deleteSubscriptionByEndpoint(endpoint: string): Promise<void> {
  await getDataStore().notifications.deletePushSubscriptionByEndpoint(endpoint);
}
