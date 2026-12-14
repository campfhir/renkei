/**
 * A card in the thread that failed (lib/chat/card-errors.ts): a mockup or
 * chart whose code threw (mockup-card.tsx), or a preview card whose
 * confirm tool answered with an error (widget-card.tsx). Recorded as a
 * note the model reads and, at most once per thing the person did, the
 * user row of a turn the model answers at once (widget-tools.ts's
 * `recordCardError`), so it can say what went wrong and show the card
 * again, corrected. The answer is the model-context route's: the note
 * and the turn to stream, `turn: null` when only the note was written,
 * and `message: null` when the same error was already noted.
 *
 * Owner only, like a card's other callbacks: a shared chat's viewer
 * watches, the owner acts.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { getChatForOwner } from '@/lib/chat/store';
import { cardErrorAction, cardErrorText } from '@/lib/chat/card-errors';
import { recordCardError } from '@/lib/chat/widget-tools';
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
  const chat = await getChatForOwner(session.subject, chatId);
  if (!chat) return jsonError(404, 'not-found', 'No such chat');

  const body = await readJsonBody(request);
  const toolUseId = typeof body.toolUseId === 'string' ? body.toolUseId.slice(0, 200) : '';
  const error = cardErrorText(body.error);
  if (!toolUseId || !error) return jsonError(400, 'invalid', 'toolUseId and error are required.');

  const recorded = await recordCardError({
    session: { subject: session.subject, roles: session.roles },
    chatId: chat.id,
    toolUseId,
    error,
    action: cardErrorAction(body.action),
  });
  if (!recorded.ok) {
    switch (recorded.reason) {
      case 'no-such-card':
        return jsonError(404, 'not-found', 'No such card in this chat.');
      case 'turn-running':
        return jsonError(409, 'turn-running', 'Wait for the current reply to finish first.');
      default:
        logger.error(
          '{actor} saw a card fail in the chat "{chatTitle}", but the failure was not recorded; the model will not see it',
          {
            component: 'api/chat/chats/card-error',
            ...who(session),
            chatId,
            chatTitle: chat.title ?? '(untitled)',
            toolUseId,
          }
        );
        return jsonError(500, 'failed', 'The note could not be written.');
    }
  }
  if (recorded.message) {
    logger.info('{actor} saw a card fail in the chat "{chatTitle}"; the model was told', {
      component: 'api/chat/chats/card-error',
      ...who(session),
      chatId,
      chatTitle: chat.title ?? '(untitled)',
      toolUseId,
      turnStarted: recorded.turn !== null,
    });
  }
  return NextResponse.json(
    { message: recorded.message, turn: recorded.turn },
    { status: recorded.turn ? 202 : 200 }
  );
}
