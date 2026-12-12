/**
 * The agents this person may ask from a chat (lib/chat/agent-asks.ts) —
 * the composer's @-mention list. `?projectId=` puts that project's team
 * first, and `?chatId=` marks the bots already in that chat and puts them
 * before everyone; a project or chat the person cannot see is ignored.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { chatRequestContext } from '@/lib/chat/route-support';
import { resolveChatAccess, resolveResourceAccess } from '@/lib/chat/access';
import { listAskableAgents } from '@/lib/chat/agent-asks';

export async function GET(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const requested = request.nextUrl.searchParams.get('projectId');
  const projectId =
    requested &&
    isUuid(requested) &&
    (await resolveResourceAccess(session.subject, 'chat_project', requested))
      ? requested
      : null;
  // The chat whose own bots come first and are marked as in it.
  const chat = request.nextUrl.searchParams.get('chatId');
  const chatId =
    chat && isUuid(chat) && (await resolveChatAccess(session.subject, chat)) ? chat : null;
  return NextResponse.json({
    agents: await listAskableAgents(session.subject, projectId, chatId),
  });
}
