/**
 * The Renkei CLI saying a local turn is still being worked on, and at
 * what (`stage`); the answer says whether Stop was pressed meanwhile
 * (lib/code/local/turn.ts). A turn nobody has touched for a quarter of an
 * hour is ended as interrupted.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, optionalString, readJsonBody } from '@/lib/chat/route-support';
import { heartbeatLocalTurn } from '@/lib/code/local/turn';
import { localTurnRefusal } from '@/lib/code/local/turn-responses';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string; turnId: string }> }
): Promise<Response> {
  const { chatId, turnId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  const beat = await heartbeatLocalTurn({
    subject: session.subject,
    chatId,
    turnId,
    stage: optionalString(body.stage, 200) || null,
  });
  if (!beat.ok) return localTurnRefusal(beat.err.type);
  return NextResponse.json(beat.val);
}
