/**
 * The Renkei CLI ending a local turn: `outcome` is `completed`,
 * `canceled` or `failed` (with `error`, which the thread shows)
 * (lib/code/local/turn.ts).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import {
  chatRequestContext,
  jsonError,
  optionalString,
  readJsonBody,
} from '@/lib/chat/route-support';
import { finishLocalTurn, isLocalTurnOutcome } from '@/lib/code/local/turn';
import { localTurnRefusal } from '@/lib/code/local/turn-responses';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string; turnId: string }> }
): Promise<Response> {
  const { chatId, turnId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  if (!isLocalTurnOutcome(body.outcome)) {
    return jsonError(400, 'invalid', 'outcome must be completed, canceled or failed.');
  }
  const error = optionalString(body.error, 2_000) || null;
  const finished = await finishLocalTurn({
    subject: session.subject,
    chatId,
    turnId,
    outcome: body.outcome,
    error,
  });
  if (!finished.ok) return localTurnRefusal(finished.err.type);
  if (body.outcome === 'failed') {
    logger.warn(
      '{actor} ran a turn on their machine and it failed there; the chat shows the turn as failed: {error}',
      {
        component: 'api/code/local/turns/finish',
        ...who(session),
        chatId,
        turnId,
        error: error ?? 'no reason given',
      }
    );
  }
  return NextResponse.json(finished.val);
}
