/**
 * A widget card's confirm button, run for real: the host component
 * (widget-card.tsx) proxies the card's `tools/call` postMessage here.
 * Owner only, like every other action a card's card could take on the
 * chat's behalf — a shared chat's viewer watches, the owner acts
 * (chat-thread.tsx's banner says as much already).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { getChatForOwner } from '@/lib/chat/store';
import { chatConnectorInstances } from '@/lib/chat/chat-instances';
import { sandboxScopeOf } from '@/lib/chat/sandbox-scope';
import { getSpaceRow } from '@/lib/chat/spaces';
import { confirmWidgetTool } from '@/lib/chat/widget-tools';

const MAX_ARGS_CHARS = 20_000;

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
  const name = typeof body.name === 'string' ? body.name : '';
  const stateKey = typeof body.stateKey === 'string' ? body.stateKey : undefined;
  const args: Record<string, unknown> = {};
  if (
    typeof body.arguments === 'object' &&
    body.arguments !== null &&
    !Array.isArray(body.arguments)
  ) {
    for (const [key, value] of Object.entries(body.arguments)) args[key] = value;
  }
  if (!name || JSON.stringify(args).length > MAX_ARGS_CHARS) {
    return jsonError(400, 'invalid', 'A tool name and arguments are required.');
  }

  // The card's tool reads files the chat's own tools staged, so it runs in
  // the same scratch space (sandbox-scope.ts).
  const space = chat.spaceId ? await getSpaceRow(chat.spaceId) : null;
  const outcome = await confirmWidgetTool({
    subject: session.subject,
    roles: session.roles,
    name,
    arguments: args,
    sandboxScope: sandboxScopeOf(chat, space),
    connectorInstances: await chatConnectorInstances(session.subject, chat),
    ...(stateKey ? { stateKey } : {}),
  });
  if (!outcome.ok) {
    switch (outcome.reason) {
      case 'not-a-card-tool':
        return jsonError(403, 'not-a-card-tool', 'That tool is not a card action.');
      case 'already-decided':
        return jsonError(
          409,
          'already-decided',
          'This was already decided on another device — reload to see it.'
        );
      default:
        return jsonError(502, 'call-failed', 'The tool could not be reached.');
    }
  }
  return NextResponse.json({ result: outcome.result });
}
