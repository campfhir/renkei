/**
 * Take one of your own logins away: never your only one.
 *
 *   DELETE → { methods }
 */

import { NextRequest, NextResponse } from 'next/server';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { removeLogin, signInMethods } from '@/lib/sign-in/methods';
import { answered, personChangingSignIn } from '@/lib/sign-in/methods-route';

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ loginId: string }> }
): Promise<NextResponse> {
  const session = await personChangingSignIn('their logins');
  if (session instanceof NextResponse) return session;
  const { loginId } = await params;
  const before = await signInMethods(session.subject);
  const provider = before.logins.find((login) => login.id === loginId)?.provider;
  const changed = await removeLogin(session.subject, loginId);
  if (changed.ok) {
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'login.removed',
      details: { provider },
    });
    logger.info('{actor} removed their {provider} login', {
      component: 'preferences/sign-in',
      ...who(session),
      provider: provider ?? 'unknown',
    });
  }
  return answered(session.subject, changed);
}
