/**
 * why: notifications would otherwise fire whether or not the reply that
 * prompted them was already watched live
 * (apps/web/lib/chat/reply-notification.ts). Migration 117 has the table and
 * the reasoning behind its shape.
 *
 * why: written by the turn stream route itself, on connection open, on its
 * keep-alive heartbeat and the instant it sends `turn_end`, never by a generic
 * client-side ping. That connection exists only while a browser is watching
 * this exact chat's turn, a more precise signal than a page-location poll, and
 * it needs no client code.
 */

import { getDataStore } from '@renkei/db';

/**
 * invariant: idempotent and cheap to call often. A repeat heartbeat from the
 * same connection moves `updated_at` forward and never piles up rows.
 */
export async function pingChatPresence(subject: string, chatId: string): Promise<void> {
  await getDataStore().notifications.pingChatPresence(subject, chatId, new Date());
}

/**
 * invariant: `windowSeconds <= 0` answers false without a query. That is the
 * org setting's "0 = off" convention (@renkei/settings'
 * `chatReplyPresenceWindowSeconds`), and no real heartbeat can satisfy a window
 * of zero.
 */
export async function wasRecentlyWatchingChat(
  subject: string,
  chatId: string,
  windowSeconds: number
): Promise<boolean> {
  if (windowSeconds <= 0) return false;
  const cutoff = new Date(Date.now() - windowSeconds * 1000);
  return getDataStore().notifications.wasWatchingChat(subject, chatId, cutoff);
}

/**
 * why: hygiene, not policy. Nothing reads a row once it is too stale to satisfy
 * any org's `chatReplyPresenceWindowSeconds`, so this is a fixed maintenance
 * cutoff rather than a per-tenant setting
 * (apps/worker-agents/src/maintenance.ts's `createChatPresenceSweep`).
 */
export async function deleteStaleChatPresence(olderThanMs: number): Promise<number> {
  return getDataStore().notifications.deleteChatPresenceBefore(new Date(Date.now() - olderThanMs));
}
