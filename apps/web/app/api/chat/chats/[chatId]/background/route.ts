/**
 * What a chat has going on in the background (lib/chat/background.ts):
 * its background sub-agents and its sleep, for the indicator above the
 * message box, which asks every few seconds while there is something to
 * show. Anyone who may read the chat may read it.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { resolveChatAccess } from '@/lib/chat/access';
import { chatBackground } from '@/lib/chat/background';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
): Promise<Response> {
  const { chatId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const access = await resolveChatAccess(ready.context.session.subject, chatId);
  if (!access) return jsonError(404, 'not-found', 'No such chat');
  return NextResponse.json(await chatBackground(chatId, access.cipher), {
    headers: { 'cache-control': 'no-store' },
  });
}
