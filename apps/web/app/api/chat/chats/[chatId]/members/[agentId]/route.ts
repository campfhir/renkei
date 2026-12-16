/**
 * security: the chat's owner takes a bot out, whoever's bot it is.
 *
 * invariant: what the bot already answered stays in the thread; the chat only
 * stops handing it work.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { resolveChatAccess } from '@/lib/chat/access';
import { listChatMembers, removeChatMember } from '@/lib/chat/agent-asks';

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string; agentId: string }> }
): Promise<Response> {
  const { chatId, agentId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveChatAccess(session.subject, chatId);
  if (!access) return jsonError(404, 'not-found', 'No such chat');
  if (access.role !== 'owner') {
    return jsonError(403, 'read-only', 'Only the chat’s owner can change who is in it.');
  }
  const removed = await removeChatMember(
    session.subject,
    { id: chatId, title: access.chat.title },
    agentId
  );
  if (!removed.ok) return jsonError(removed.status, 'not-found', removed.message);
  return NextResponse.json({ members: await listChatMembers(session.subject, chatId) });
}
