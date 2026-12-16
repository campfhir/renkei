/**
 * security: a person reads their own conversations with the project's
 * assistant. The project manager also reads the kept ones of everyone else,
 * never a quick question.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { readsAsk } from '@/lib/projects/asking';
import { projectRequest } from '@/lib/projects/route-support';

const MOST = 200;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const viewer = { subject: ready.session.subject, role: ready.access.role };
  const chats = await getDataStore().chats.listInProject(projectId, MOST);
  return NextResponse.json({
    chats: chats
      // invariant: a chat nobody wrote in yet is not a conversation.
      .filter((chat) => chat.lastMessageAt !== null && readsAsk(chat, viewer))
      .map((chat) => ({
        id: chat.id,
        title: chat.title,
        ownerSubject: chat.ownerSubject,
        temporary: chat.temporary,
        updatedAt: chat.updatedAt.toISOString(),
      })),
  });
}
