/**
 * The connector card's data and its one press (connector-offer-card.tsx):
 * GET says where the named connectors stand for this chat now
 * (`?keys=jira,microsoft`); POST switches ones the person has connected
 * on, in this chat and in their default for new chats
 * (`{ connectors }`, lib/chat/connector-offer-state.ts). Connecting is
 * not done here: the card goes to the connector's own sign-in.
 *
 * Only the chat's owner is answered: where a person's connectors stand is
 * theirs to see, and the toolset theirs to change.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { resolveChatAccess } from '@/lib/chat/access';
import { parseOfferRequest } from '@/lib/chat/connector-offer';
import { connectorOffers, switchOnFromChat } from '@/lib/chat/connector-offer-state';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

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
  if (access.role !== 'owner') {
    return jsonError(403, 'read-only', 'Only the chat’s owner sees its connectors.');
  }
  const keys = (new URL(request.url).searchParams.get('keys') ?? '').split(',');
  const parsed = parseOfferRequest({ connectors: keys });
  if (!parsed.ok) return jsonError(400, 'invalid', parsed.message);
  const offers = await connectorOffers(session.subject, access.chat);
  return NextResponse.json({
    offers: offers.filter((offer) => parsed.request.connectors.includes(offer.key)),
  });
}

export async function POST(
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
  const parsed = parseOfferRequest(await readJsonBody(request));
  if (!parsed.ok) return jsonError(400, 'invalid', parsed.message);
  const keys = parsed.request.connectors;
  const done = await switchOnFromChat(session.subject, access.chat, keys);
  if (!done.ok) {
    if (done.reason === 'unknown') {
      return jsonError(404, 'no-connector', 'You have no connector by that name.');
    }
    if (done.reason === 'not-connected') {
      return jsonError(409, 'not-connected', 'Connect it first.');
    }
    logger.error(
      '{actor} switched {connectors} on from a chat, but it was not stored; the chat’s tools are as they were',
      {
        component: 'api/chat/connector-offers',
        ...who(session),
        chatId,
        connectors: keys.join(', '),
      }
    );
    return jsonError(500, 'save-failed', 'Could not save');
  }
  logger.info('{actor} switched {connectors} on from a chat, for it and for new chats', {
    component: 'api/chat/connector-offers',
    ...who(session),
    chatId,
    connectors: keys.join(', '),
  });
  const offers = await connectorOffers(session.subject, {
    ...access.chat,
    ...(done.connectors ? { toolConfig: { connectors: done.connectors } } : {}),
  });
  return NextResponse.json({
    offers: offers.filter((offer) => keys.includes(offer.key)),
    // The chat's own toolset now, or null while it follows the person's default.
    connectors: done.connectors,
  });
}
