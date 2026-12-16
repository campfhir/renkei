import { NextRequest, NextResponse } from 'next/server';
import { destroySession, getSessionFromRequest, sessionCookieName } from '@/lib/session';
import { recordAuditEvent } from '@/lib/audit-events';

/**
 * security: the session id comes from the cookie, never the body, so a
 * caller can only sign out the browser making the request.
 */
export async function POST(request: NextRequest): Promise<NextResponse> {
  const response = NextResponse.json({ success: true });
  const cookieName = sessionCookieName();
  const sessionId = request.cookies.get(cookieName)?.value;
  if (sessionId) {
    // why: resolved before the session dies. Afterwards the id resolves to
    // nobody and the sign-out would be unattributable.
    const session = await getSessionFromRequest(request);
    await destroySession(sessionId);
    if (session) {
      recordAuditEvent({ actorSubject: session.subject, action: 'user.signed_out' });
    }
  }
  response.cookies.delete(cookieName);
  return response;
}
