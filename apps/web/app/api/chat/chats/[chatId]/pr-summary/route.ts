/**
 * why: a chat can touch several PRs over its life; this is deliberately just
 * the newest create/merge event in its transcript, not a full history.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { resolveChatAccess } from '@/lib/chat/access';
import { listMessages, toMessageView } from '@/lib/chat/messages';
import { latestPrInTranscript } from '@/lib/code/chat-commits';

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
  const rows = await listMessages(chatId, access.cipher);
  const pullRequest = latestPrInTranscript(rows.map(toMessageView));
  return NextResponse.json({ pullRequest });
}
