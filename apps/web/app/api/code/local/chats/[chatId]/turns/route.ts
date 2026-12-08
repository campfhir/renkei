/**
 * A prompt from the Renkei CLI in a local code project's chat: stores it
 * and opens the turn the machine then works through
 * (lib/code/local/turn.ts). Answers 201 with the turn's id.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, readJsonBody } from '@/lib/chat/route-support';
import { openLocalTurn } from '@/lib/code/local/turn';
import { localTurnRefusal } from '@/lib/code/local/turn-responses';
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
  const opened = await openLocalTurn({
    session: { subject: session.subject, roles: session.roles },
    chatId,
    text: typeof body.text === 'string' ? body.text : '',
  });
  if (!opened.ok) {
    if (opened.err.type === 'CONTENT_KEY') {
      logger.error(
        '{actor} sent a prompt from their machine, but the content encryption key is not configured; nothing was saved',
        { component: 'api/code/local/turns', ...who(session), chatId }
      );
    }
    return localTurnRefusal(opened.err.type);
  }
  return NextResponse.json(opened.val, { status: 201 });
}
