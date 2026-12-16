/**
 * invariant: a bot in a chat is one the chat may hand work to without asking
 * again (lib/chat/agent-asks.ts).
 *
 * security: anyone who may read the chat reads the list. Only the chat's
 * owner, the one who writes in it, adds a bot, and only one they may ask
 * themselves: their own, or one shared with them.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { resolveChatAccess } from '@/lib/chat/access';
import { addChatMember, listChatMembers } from '@/lib/chat/agent-asks';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
): Promise<Response> {
  const { chatId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveChatAccess(session.subject, chatId);
  if (!access) return jsonError(404, 'not-found', 'No such chat');
  return NextResponse.json({ members: await listChatMembers(session.subject, chatId) });
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
): Promise<Response> {
  const { chatId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveChatAccess(session.subject, chatId);
  if (!access) return jsonError(404, 'not-found', 'No such chat');
  if (access.role !== 'owner') {
    return jsonError(403, 'read-only', 'Only the chat’s owner can change who is in it.');
  }
  const body = await readJsonBody(request);
  const agentId = typeof body.agentId === 'string' ? body.agentId : '';
  const added = await addChatMember(
    session.subject,
    { id: chatId, title: access.chat.title },
    agentId
  );
  if (!added.ok) {
    return jsonError(added.status, added.status === 409 ? 'already' : 'not-found', added.message);
  }
  return NextResponse.json(
    { members: await listChatMembers(session.subject, chatId) },
    { status: 201 }
  );
}
