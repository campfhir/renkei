/**
 * The end of a connect, for every connector: back to where the person
 * started (connect-return.ts), saying what was connected, with a briefing
 * on its way when what they connected is something a briefing reads. A
 * connect that a chat's card started ends with what the card offered
 * switched on in that chat (lib/chat/connector-offer-state.ts).
 */

import { NextRequest, NextResponse } from 'next/server';
import { CONNECTOR_SUMMARIES } from '@renkei/briefing';
import { briefingAfterConnect } from '@/lib/briefing/read';
import { switchOnAfterConnect } from '@/lib/chat/connector-offer-state';
import { CONNECT_RETURN_COOKIE, connectedPath, offeredReturn } from './connect-return';

/**
 * Send the person back, once their connection is stored. `connected` is
 * the connector's capability key, which the page they land on names it by.
 */
export async function connectedRedirect(
  request: NextRequest,
  origin: string,
  subject: string,
  connected: string
): Promise<NextResponse> {
  if (connected in CONNECTOR_SUMMARIES) {
    // The briefing they have could not have read this: a new one, now.
    await briefingAfterConnect(subject).catch(() => undefined);
  }
  const cookie = request.cookies.get(CONNECT_RETURN_COOKIE)?.value;
  const { back, chatId, offered } = offeredReturn(cookie);
  // A failure here leaves the card offering Turn on, which does the same.
  if (chatId !== null) await switchOnAfterConnect(subject, chatId, offered).catch(() => undefined);
  const response = NextResponse.redirect(new URL(connectedPath(back, connected), origin));
  if (cookie !== undefined) response.cookies.delete(CONNECT_RETURN_COOKIE);
  return response;
}
