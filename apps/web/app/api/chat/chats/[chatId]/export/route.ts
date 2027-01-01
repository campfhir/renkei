/**
 * A chat as a Markdown file, for its owner only: what "Send a copy" in
 * the chat's Share dialog copies, downloads and shares. `?tools=1` puts each
 * reply's tool calls between its prose (lib/chat/export-markdown.ts).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { resolveChatAccess } from '@/lib/chat/access';
import { loadChatView } from '@/lib/chat/chat-view';
import { chatMarkdown, exportFilename } from '@/lib/chat/export-markdown';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
): Promise<Response> {
  const { chatId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveChatAccess(session.subject, chatId);
  if (!access || access.role !== 'owner') return jsonError(404, 'not-found', 'No such chat');
  const { chat, messages } = await loadChatView(access, session.subject);
  const markdown = chatMarkdown(chat.title, messages, {
    toolCalls: request.nextUrl.searchParams.get('tools') === '1',
  });
  const encodedName = encodeURIComponent(exportFilename(chat.title)).replace(/'/g, '%27');
  return new NextResponse(markdown, {
    headers: {
      'Content-Type': 'text/markdown; charset=utf-8',
      'Content-Disposition': `attachment; filename*=UTF-8''${encodedName}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    },
  });
}
