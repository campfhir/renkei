/**
 * Send. Creates the turn and answers 202 with the ids the page streams
 * from; the model work runs after the response (start-turn.ts).
 * `briefing: true` (Home's chat box) sends the person's briefing with the
 * message, for the model to read (lib/briefing/read.ts), and `projects:
 * true` (the Projects page's) the person's projects. `sendId` is the
 * client's id for the message, the same on every retry of it: a send
 * whose id already opened a turn is answered 202 with that turn, and
 * nothing is posted twice.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { turnZones } from '@/lib/chat/time-zone';
import { getOrigin } from '@/lib/get-origin';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { briefingPromptBlocks } from '@/lib/briefing/read';
import { projectsPromptBlocks } from '@/lib/projects/home-brief';
import { sendIdOf, startChatTurn, USER_MESSAGE_MAX_CHARS } from '@/lib/chat/start-turn';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
): Promise<Response> {
  const { chatId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  // Where the person reached the app, for links a tool hands back (platform-tools/).
  const origin = await getOrigin(request);

  const text = typeof body.text === 'string' ? body.text : '';
  if (text.length > USER_MESSAGE_MAX_CHARS) {
    return jsonError(
      413,
      'too-long',
      `Messages are limited to ${USER_MESSAGE_MAX_CHARS} characters.`
    );
  }
  const attachmentIds = Array.isArray(body.attachmentIds)
    ? body.attachmentIds.filter((id): id is string => typeof id === 'string' && isUuid(id))
    : [];
  const llmModelId =
    typeof body.llmModelId === 'string' && isUuid(body.llmModelId) ? body.llmModelId : null;

  // Sent from Home: the briefing the person was looking at goes with it.
  // Sent from the Projects page: the person's projects go with it instead.
  const extraBlocks =
    body.briefing === true
      ? await briefingPromptBlocks(session.subject)
      : body.projects === true
        ? await projectsPromptBlocks(session.subject)
        : [];

  const started = await startChatTurn({
    session: { subject: session.subject, roles: session.roles },
    chatId,
    text,
    extraBlocks,
    attachmentIds,
    llmModelId,
    voice: body.voice === true,
    ...(await turnZones(session.subject, body.timeZone)),
    origin: origin.ok ? origin.val : null,
    sendId: sendIdOf(body.sendId),
    // Addressed to an agent (the composer's @-mention): start-turn checks
    // the person may ask it before anything is allowed unasked.
    addressedAgentId:
      typeof body.agentId === 'string' && isUuid(body.agentId) ? body.agentId : null,
  });
  if (!started.ok) {
    switch (started.err.type) {
      case 'NOT_FOUND':
        return jsonError(404, 'not-found', 'No such chat');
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
          started.err.message ?? 'Too many replies running.'
        );
      case 'MACHINE_OFFLINE':
        return jsonError(
          409,
          'machine-offline',
          started.err.message ?? 'Your machine is not connected.'
        );
      case 'NO_MODEL':
        return jsonError(
          409,
          'no-model',
          'No model is configured for this organization. An administrator can add one under Bot models.'
        );
      case 'MODEL_ERROR':
        return jsonError(409, 'model-error', started.err.message ?? 'The model is not usable.');
      case 'TOKEN_LIMIT':
        return jsonError(
          429,
          'token-limit',
          started.err.message ?? 'You have reached your token limit.'
        );
      case 'CONTENT_KEY':
        logger.error(
          '{actor} sent a message of {chars} characters{withFiles}, but the content encryption key is not configured; nothing was saved: {error}',
          {
            component: 'api/chat/chats/turns',
            ...who(session),
            chatId,
            chars: text.length,
            withFiles: attachmentIds.length ? ` with ${attachmentIds.length} attachments` : '',
            error: started.err.message ?? started.err.type,
          }
        );
        return jsonError(500, 'content-key', 'The content encryption key is not configured.');
      default:
        logger.error(
          '{actor} sent a message of {chars} characters{withFiles}, but it was not saved and no reply was started: {error}',
          {
            component: 'api/chat/chats/turns',
            ...who(session),
            chatId,
            chars: text.length,
            withFiles: attachmentIds.length ? ` with ${attachmentIds.length} attachments` : '',
            error: started.err.message ?? started.err.type,
          }
        );
        return jsonError(500, 'database', 'The message could not be saved.');
    }
  }
  return NextResponse.json(started.val, { status: 202 });
}
