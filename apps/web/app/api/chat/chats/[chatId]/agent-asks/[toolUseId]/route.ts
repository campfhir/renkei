/**
 * security: anyone who may read the chat may read this. The agent's reply is
 * part of the chat.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { resolveChatAccess } from '@/lib/chat/access';
import { readAskByCall } from '@/lib/chat/agent-asks';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string; toolUseId: string }> }
): Promise<Response> {
  const { chatId, toolUseId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveChatAccess(session.subject, chatId);
  if (!access) return jsonError(404, 'not-found', 'No such chat');
  const ask = await readAskByCall(chatId, toolUseId, session.subject);
  if (!ask) return jsonError(404, 'not-found', 'No bot was asked by that call');
  return NextResponse.json({ ask });
}
