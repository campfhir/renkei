/**
 * Picking a chat up again by its resume code (lib/code/local/resume-code.ts):
 * the Renkei CLI, started in a local code space's folder with a code,
 * asks which chat that is. Only the person's own chats in the space
 * answer — a chat is continued by its owner — and a code that two of
 * them share is 409, for a longer one.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { resolveSpaceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { listSpaceChats } from '@/lib/chat/store';
import { matchResumeCode, parseResumeCode, resumeCodeOf } from '@/lib/code/local/resume-code';
import { isUuid } from '@/lib/uuid';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string; code: string }> }
): Promise<Response> {
  const { spaceId, code: typed } = await params;
  const notFound = () => NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!isUuid(spaceId)) return notFound();
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveSpaceAccess(session.subject, spaceId);
  const space = access ? await getSpaceRow(spaceId) : null;
  if (!space?.local) return notFound();
  const code = parseResumeCode(typed);
  if (!code) return jsonError(400, 'code', 'That is not a resume code.');

  const own = (await listSpaceChats([spaceId], null)).filter(
    (chat) => chat.ownerSubject === session.subject
  );
  const match = matchResumeCode(own, code);
  if (match.found === 'none') return notFound();
  if (match.found === 'several') {
    return jsonError(
      409,
      'ambiguous',
      `${match.count} chats start with that code. Give more of it.`
    );
  }
  return NextResponse.json({
    chatId: match.chat.id,
    code: resumeCodeOf(match.chat.id),
    title: match.chat.title,
    archived: match.chat.archivedAt !== null,
  });
}
