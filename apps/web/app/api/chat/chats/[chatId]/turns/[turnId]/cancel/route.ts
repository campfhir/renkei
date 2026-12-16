/**
 * why: the turn is marked because any replica's runner honors the mark on its
 * next heartbeat. When the turn runs here, the in-flight request is aborted
 * at once as well.
 *
 * security: owner only.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { getChatForOwner } from '@/lib/chat/store';
import { requestTurnCancel } from '@/lib/chat/turns';
import { getTurnChannel } from '@/lib/chat/turn-events';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string; turnId: string }> }
): Promise<Response> {
  const { chatId, turnId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const chat = await getChatForOwner(session.subject, chatId);
  if (!chat) return jsonError(404, 'not-found', 'No such chat');
  const requested = await requestTurnCancel(chat.id, turnId);
  getTurnChannel(turnId)?.requestCancel();
  return NextResponse.json({ ok: true, running: requested });
}
