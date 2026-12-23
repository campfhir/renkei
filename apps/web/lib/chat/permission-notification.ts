/**
 * The "a chat is waiting for your permission" ping. Not optional, and not
 * gated on a preference: like an agent's approval card, the turn is
 * physically parked behind the answer, so the row always lands and the
 * push always goes out. `quiet: true` has the service worker skip the OS
 * banner specifically when this chat is the page on screen, where the
 * pop-up pile and the chat itself already show the ask — a Renkei tab in
 * front on some other page still gets the banner. A click on the banner
 * opens the chat, not the notifications page — the ask is answered there
 * and nowhere else.
 *
 * The row is keyed by the tool call (`ref_id` = the tool_use id) so the
 * decision route can mark it read the moment the person answers, from
 * whichever surface they answered on.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore } from '@renkei/db';
import { loadKeyring } from '@renkei/crypto';
import { chatNoticeMeta, pushIcon, sendPush } from '@renkei/notifications';
import { friendlyToolName } from '@renkei/agents';
import { logger } from '@/lib/logger';
import { whoIs } from '@/lib/log-actor';

export const CHAT_PERMISSION_NOTIFICATION_KIND = 'chat_permission';

export function notifyChatToolPermission(input: {
  /** The chat's owner — the only one who can answer. */
  ownerSubject: string;
  chatId: string;
  chatTitle: string | null;
  toolUseId: string;
  toolName: string;
}): void {
  const about = async () => ({
    component: 'chat/permission-notification',
    ...(await whoIs(input.ownerSubject)),
    chatId: input.chatId,
    chat: input.chatTitle || 'New chat',
    tool: input.toolName,
  });
  void (async () => {
    const title = input.chatTitle || 'New chat';
    const headline = `“${title}” is waiting for your permission to ${friendlyToolName(
      input.toolName,
      null
    ).toLowerCase()}`;
    const refUrl = `/chat/${input.chatId}`;
    const id = randomUUID();
    const meta = await chatNoticeMeta(input.chatId);
    await getDataStore().notifications.insert({
      id,
      subject: input.ownerSubject,
      kind: CHAT_PERMISSION_NOTIFICATION_KIND,
      category: null,
      connector: null,
      tool: input.toolName,
      entity: null,
      headline,
      refUrl,
      refId: input.toolUseId,
      agentId: null,
      agentName: null,
      runId: null,
      meta,
    });

    // Fire-and-forget: a push service's latency never adds to the wait.
    const keyResult = loadKeyring('TOKEN_ENCRYPTION_KEY');
    if (keyResult.ok) {
      const fields = await about();
      void sendPush(
        input.ownerSubject,
        keyResult.val,
        {
          title: headline,
          body: 'Allow or deny it in the chat',
          tag: `chat-permission:${input.chatId}`,
          refUrl,
          notificationId: id,
          icon: pushIcon(CHAT_PERMISSION_NOTIFICATION_KIND, meta),
          appPath: refUrl,
          // Already visible in the chat itself — skip the banner only when
          // that exact chat is the page on screen.
          quiet: true,
        },
        { log: (message, meta) => logger.warn(message, { ...fields, ...meta }) }
      );
    }
  })().catch(async (error: unknown) => {
    logger.warn(
      '{actor}\'s chat "{chat}" is waiting for permission to run {tool}, but the notification was not recorded; the ask still shows in the chat: {error}',
      {
        ...(await about()),
        error: error instanceof Error ? error.message : String(error),
      }
    );
  });
}

/**
 * The ask was answered: its row is read, wherever the answer came from.
 * Best-effort, like every notification write — a row left unread costs a
 * badge count, never the decision.
 */
export async function markChatToolPermissionRead(
  subject: string,
  toolUseId: string
): Promise<void> {
  try {
    await getDataStore().notifications.markReadByRef(
      subject,
      CHAT_PERMISSION_NOTIFICATION_KIND,
      toolUseId
    );
  } catch (error) {
    logger.warn(
      '{actor} answered a permission ask, but its notification was not marked read; it stays in their badge count: {error}',
      {
        component: 'chat/permission-notification',
        ...(await whoIs(subject)),
        toolUseId,
        error: error instanceof Error ? error.message : String(error),
      }
    );
  }
}
