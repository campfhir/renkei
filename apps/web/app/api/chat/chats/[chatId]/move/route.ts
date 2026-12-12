/**
 * Move a chat into a space, or back out (`spaceId: null`). Owner
 * only; the target space must be one the owner can open; not while a
 * reply is in progress, since the running turn already built its context.
 * Never into or out of a code space: its chats belong to its checkout,
 * and which of them may continue is the space's own affair
 * (lib/code/active-chat.ts) — the menu offers no move for them either.
 * Nor a temporary chat into any space: a space would give it the
 * space's memory (lib/chat/temporary.ts).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { isUuid } from '@/lib/uuid';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { resolveResourceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import { getChatForOwner, moveChatToSpace } from '@/lib/chat/store';
import { getActiveTurn } from '@/lib/chat/turns';
import { TEMPORARY_OUTSIDE_SPACES } from '@/lib/chat/temporary';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
): Promise<Response> {
  const { chatId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const chat = await getChatForOwner(session.subject, chatId);
  if (!chat) return jsonError(404, 'not-found', 'No such chat');

  const body = await readJsonBody(request);
  let spaceId: string | null = null;
  if (body.spaceId !== null && body.spaceId !== undefined) {
    if (typeof body.spaceId !== 'string' || !isUuid(body.spaceId)) {
      return jsonError(404, 'not-found', 'No such space');
    }
    const access = await resolveResourceAccess(session.subject, 'space', body.spaceId);
    if (!access) return jsonError(404, 'not-found', 'No such space');
    spaceId = body.spaceId;
  }
  if (chat.temporary && spaceId) {
    return jsonError(400, 'temporary-space', TEMPORARY_OUTSIDE_SPACES);
  }
  const codeSpace = async (id: string | null) =>
    id ? (await getSpaceRow(id))?.kind === 'code' : false;
  if ((await codeSpace(chat.spaceId)) || (await codeSpace(spaceId))) {
    return jsonError(400, 'code-space', 'A code space’s chats stay with its repository.');
  }
  if (await getActiveTurn(chat.id)) {
    return jsonError(409, 'turn-running', 'Wait for the current reply to finish first.');
  }
  await moveChatToSpace(session.subject, chat.id, spaceId);
  return NextResponse.json({ ok: true, spaceId });
}
