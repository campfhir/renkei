/**
 * Resend a prompt, as it was or edited, removing every reply after it.
 * Answers 202 with the new turn's ids plus what was removed, so the page
 * can drop those rows without a reload.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { turnTimeZone } from '@/lib/chat/time-zone';
import { getOrigin } from '@/lib/get-origin';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { sendIdOf, USER_MESSAGE_MAX_CHARS } from '@/lib/chat/start-turn';
import { resendFromMessage } from '@/lib/chat/resend';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string; messageId: string }> }
): Promise<Response> {
  const { chatId, messageId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  // Where the person reached the app, for links a tool hands back (platform-tools/).
  const origin = await getOrigin(request);

  const text = typeof body.text === 'string' ? body.text : null;
  if (text !== null && text.length > USER_MESSAGE_MAX_CHARS) {
    return jsonError(
      413,
      'too-long',
      `Messages are limited to ${USER_MESSAGE_MAX_CHARS} characters.`
    );
  }
  const extraAttachmentIds = Array.isArray(body.attachmentIds)
    ? body.attachmentIds.filter((id): id is string => typeof id === 'string' && isUuid(id))
    : [];
  const llmModelId =
    typeof body.llmModelId === 'string' && isUuid(body.llmModelId) ? body.llmModelId : null;

  const resent = await resendFromMessage({
    session: { subject: session.subject, roles: session.roles },
    chatId,
    messageId,
    text,
    extraAttachmentIds,
    llmModelId,
    voice: body.voice === true,
    timeZone: await turnTimeZone(session.subject, body.timeZone),
    origin: origin.ok ? origin.val : null,
    sendId: sendIdOf(body.sendId),
  });
  if (!resent.ok) {
    switch (resent.err.type) {
      case 'NOT_FOUND':
        return jsonError(404, 'not-found', 'No such message');
      case 'NOT_PROMPT':
        return jsonError(400, 'not-a-prompt', 'Only your own messages can be resent.');
      case 'FORBIDDEN':
        return jsonError(403, 'read-only', 'Only the owner can continue this chat.');
      case 'EMPTY':
        return jsonError(400, 'empty', 'Write something first.');
      case 'TOO_LONG':
        return jsonError(413, 'too-long', 'The message is too long.');
      case 'ALREADY_RUNNING':
        return jsonError(409, 'turn-running', 'A reply is already in progress.');
      case 'TOO_MANY_RUNNING':
        return jsonError(
          429,
          'too-many-running',
          resent.err.message ?? 'Too many replies running.'
        );
      case 'MACHINE_OFFLINE':
        return jsonError(
          409,
          'machine-offline',
          resent.err.message ?? 'Your machine is not connected.'
        );
      case 'NO_MODEL':
        return jsonError(
          409,
          'no-model',
          'No model is configured for this organization. An administrator can add one under Models.'
        );
      case 'MODEL_ERROR':
        return jsonError(409, 'model-error', resent.err.message ?? 'The model is not usable.');
      case 'TOKEN_LIMIT':
        return jsonError(
          429,
          'token-limit',
          resent.err.message ?? 'You have reached your token limit.'
        );
      case 'CONTENT_KEY':
        logger.error(
          '{actor} resent a message{edited}, but the content encryption key is not configured; nothing was sent: {error}',
          {
            component: 'api/chat/chats/messages/resend',
            ...who(session),
            chatId,
            messageId,
            edited: text !== null ? ' with edits' : ' as it was',
            error: resent.err.message ?? resent.err.type,
          }
        );
        return jsonError(500, 'content-key', 'The content encryption key is not configured.');
      default:
        logger.error(
          '{actor} resent a message{edited}, but no new turn was started and nothing was removed: {error}',
          {
            component: 'api/chat/chats/messages/resend',
            ...who(session),
            chatId,
            messageId,
            edited: text !== null ? ' with edits' : ' as it was',
            error: resent.err.message ?? resent.err.type,
          }
        );
        return jsonError(500, 'database', 'The message could not be resent.');
    }
  }
  return NextResponse.json(resent.val, { status: 202 });
}
