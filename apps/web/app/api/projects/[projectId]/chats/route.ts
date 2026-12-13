/**
 * The conversations had with a project's assistant, as the person
 * looking may read them: their own, and for the project manager the
 * kept ones of everyone else (never a quick question). Newest first.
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
      // A chat nobody wrote in yet is not a conversation.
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
