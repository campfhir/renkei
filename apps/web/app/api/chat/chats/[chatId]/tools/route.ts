/**
 * One chat's toolset, connector by connector (lib/chat/chat-toolset.ts):
 * GET lists what the person can offer the chat and what is on for its
 * next turn; PUT switches one (`{ connector, on }`) and answers the list
 * again. The CLI's `/tools`; the page's Tools dialog sets the whole list
 * on the chat itself. Anyone who reads the chat reads the list; its
 * owner switches.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { resolveChatAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import { updateChat, type ChatRow } from '@/lib/chat/store';
import { effectiveToolConfig, type ChatToolConfig } from '@/lib/chat/tool-config';
import { getDefaultChatTools } from '@/lib/chat/tool-prefs';
import { listChatConnectors, type ConnectorOption } from '@/lib/chat/tool-surface';
import { switched, toolsetRows } from '@/lib/chat/chat-toolset';

async function read(
  subject: string,
  chat: ChatRow
): Promise<{
  options: ConnectorOption[];
  effective: ChatToolConfig;
  kind: 'chat' | 'code' | null;
}> {
  const space = chat.spaceId ? await getSpaceRow(chat.spaceId) : null;
  const kind = space?.kind === 'code' ? 'code' : 'chat';
  const [options, userDefault] = await Promise.all([
    listChatConnectors(subject),
    chat.toolConfig || space?.toolConfig
      ? null
      : getDefaultChatTools(subject, { fresh: true, kind }),
  ]);
  const effective = effectiveToolConfig(
    chat.toolConfig,
    space?.toolConfig ?? null,
    userDefault,
    kind
  );
  return { options, effective, kind: space?.kind ?? null };
}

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
  const { options, effective, kind } = await read(session.subject, access.chat);
  return NextResponse.json({ connectors: toolsetRows(options, effective, kind) });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ chatId: string }> }
): Promise<Response> {
  const { chatId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveChatAccess(session.subject, chatId);
  if (!access) return jsonError(404, 'not-found', 'No such chat');
  if (access.role !== 'owner') {
    return jsonError(403, 'read-only', 'Only the chat’s owner can change its tools.');
  }
  const body = await readJsonBody(request);
  if (typeof body.connector !== 'string' || typeof body.on !== 'boolean') {
    return jsonError(400, 'invalid', 'Say which connector, and whether it is on.');
  }
  const { options, effective, kind } = await read(session.subject, access.chat);
  const next = switched(toolsetRows(options, effective, kind), effective, body.connector, body.on);
  if (!next.ok) {
    return next.reason === 'locked'
      ? jsonError(409, 'locked', 'This space keeps that connector on.')
      : jsonError(404, 'no-connector', 'You have no connector by that name.');
  }
  if (!(await updateChat(session.subject, chatId, { toolConfig: next.config }))) {
    return jsonError(404, 'not-found', 'No such chat');
  }
  return NextResponse.json({ connectors: toolsetRows(options, next.config, kind) });
}
