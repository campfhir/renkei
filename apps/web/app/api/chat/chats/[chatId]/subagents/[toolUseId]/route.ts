/**
 * invariant: a sub-agent's transcript is the conversation the chat itself
 * never carried (lib/chat/subagent-runs.ts).
 *
 * security: anyone who may read the chat may read it.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { resolveChatAccess } from '@/lib/chat/access';
import { getSubagentRunByCall } from '@/lib/chat/subagent-runs';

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
  const run = await getSubagentRunByCall(chatId, toolUseId, access.cipher);
  if (!run) return jsonError(404, 'not-found', 'No such helper bot run');
  return NextResponse.json({ run });
}
