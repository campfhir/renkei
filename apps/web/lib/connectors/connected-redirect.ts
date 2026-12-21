/**
 * The end of a connect, for every connector: back to where the person
 * started (connect-return.ts), saying what was connected, with a briefing
 * on its way when what they connected is something a briefing reads.
 */

import { NextRequest, NextResponse } from 'next/server';
import { CONNECTOR_SUMMARIES } from '@renkei/briefing';
import { briefingAfterConnect } from '@/lib/briefing/read';
import { CONNECT_RETURN_COOKIE, connectedPath } from './connect-return';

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
  const back = request.cookies.get(CONNECT_RETURN_COOKIE)?.value;
  const response = NextResponse.redirect(new URL(connectedPath(back, connected), origin));
  if (back !== undefined) response.cookies.delete(CONNECT_RETURN_COOKIE);
  return response;
}
