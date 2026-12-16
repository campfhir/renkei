/**
 * why: only ever a push, and one switch (`chatReplyDesktop`), not the
 * three channels the run and share events have. The pop-up pile and the
 * in-app feed already cover a tab in front, and email or WebEx make no
 * sense for a single chat reply. The feed row is gated on the switch too,
 * so off, the default, means nothing happens here.
 *
 * why: `quiet` only answers "is the chat page open at the moment the push
 * is delivered" (the service worker's check, public/sw.js). It says nothing
 * of someone who watched the whole reply stream in and navigated away
 * before this ran, for whom the notification is noise.
 * `wasRecentlyWatchingChat` (@renkei/notifications' presence.ts) answers
 * that from the turn stream route's heartbeat, which holds across
 * replicas, and when it says yes there is no feed row and no push.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { getNotificationPrefs } from '@renkei/user-prefs';
import { getOrgSettings } from '@renkei/settings';
import { loadKeyring } from '@renkei/crypto';
import { sendPush, wasRecentlyWatchingChat } from '@renkei/notifications';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

export function notifyChatReplyDesktop(input: {
  /** invariant: the chat's owner is the only one who can send it a message. */
  ownerSubject: string;
  chatId: string;
  chatTitle: string | null;
}): void {
  const about = async () => ({
    component: 'chat/reply-notification',
    ...(await whoIs(input.ownerSubject)),
    chatId: input.chatId,
    chat: input.chatTitle || 'New chat',
  });
  void (async () => {
    // why: fresh, because a person who just turned this on (or off) expects
    // the very next reply to reflect it, not whatever the last minute cached.
    const prefs = await getNotificationPrefs(input.ownerSubject, { fresh: true });
    if (!prefs.chatReplyDesktop) return;

    const settingsResult = await getOrgSettings();
    const presenceWindowSeconds = settingsResult.ok
      ? settingsResult.val.chatReplyPresenceWindowSeconds
      : 0;
    if (presenceWindowSeconds > 0) {
      const watchedLive = await wasRecentlyWatchingChat(
        input.ownerSubject,
        input.chatId,
        presenceWindowSeconds
      );
      if (watchedLive) return;
    }

    const title = input.chatTitle || 'New chat';
    const headline = `“${title}” has a new reply`;
    const refUrl = `/chat/${input.chatId}`;
    const id = randomUUID();
    await getDataStore().notifications.insert({
      id,
      subject: input.ownerSubject,
      kind: 'chat_reply',
      category: null,
      connector: null,
      tool: null,
      entity: null,
      headline,
      refUrl,
      agentId: null,
      agentName: null,
      runId: null,
      meta: null,
    });

    // why: fire-and-forget, because a push service's own latency must
    // never add to the turn it describes.
    const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
    if (keyResult.ok) {
      const fields = await about();
      void sendPush(
        input.ownerSubject,
        keyResult.val,
        {
          title: headline,
          body: 'Renkei',
          tag: `chat-reply:${input.chatId}`,
          refUrl,
          notificationId: id,
          // why: the reply is read in the chat and nowhere else, so the
          // banner opens the chat, not the notifications page.
          appPath: refUrl,
          // why: the banner is skipped only when that exact chat is the page
          // on screen. A Renkei tab in front on some other page still gets
          // it, since it is not already showing the reply.
          quiet: true,
        },
        { log: (message, meta) => logger.warn(message, { ...fields, ...meta }) }
      );
    }
  })().catch(async (error: unknown) => {
    logger.warn(
      '{actor}\'s chat "{chat}" got a reply, but the desktop notification about it was not recorded; they were not told: {error}',
      {
        ...(await about()),
        error: error instanceof Error ? error.message : String(error),
      }
    );
  });
}
