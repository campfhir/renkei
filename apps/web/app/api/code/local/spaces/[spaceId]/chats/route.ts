/**
 * The person's own chats in a local code space, for the Renkei CLI to
 * offer before it starts a new one: plain `renkei` in a folder that
 * already has chats lists them, newest first, with their resume codes
 * (lib/code/local/resume-code.ts). Archived chats are left out, as are
 * other people's — a chat is continued by its owner, as `…/chats/[code]`
 * says.
 *
 * `?limit=` caps the list (default 10, at most 50).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { resolveSpaceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import { chatRequestContext } from '@/lib/chat/route-support';
import { resumeCodeOf } from '@/lib/code/local/resume-code';
import { isUuid } from '@/lib/uuid';

const LISTED = 10;
const LISTED_MAX = 50;

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!isUuid(spaceId)) return notFound();
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveSpaceAccess(session.subject, spaceId);
  const space = access ? await getSpaceRow(spaceId) : null;
  if (!space?.local) return notFound();

  const asked = Number(request.nextUrl.searchParams.get('limit'));
  const limit = Number.isInteger(asked) && asked > 0 ? Math.min(asked, LISTED_MAX) : LISTED;
  const chats = await getDataStore().chats.listOwnedInSpace(session.subject, spaceId, limit);
  return NextResponse.json({
    chats: chats.map((chat) => ({
      chatId: chat.id,
      code: resumeCodeOf(chat.id),
      title: chat.title,
      updatedAt: chat.updatedAt.toISOString(),
    })),
  });
}
