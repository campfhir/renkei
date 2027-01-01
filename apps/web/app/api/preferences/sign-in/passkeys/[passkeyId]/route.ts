/**
 * Remove one of your own passkeys: not the last second step beside a password.
 *
 *   DELETE → { methods }
 */

import { NextRequest, NextResponse } from 'next/server';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { removePasskey } from '@/lib/sign-in/methods';
import { answered, personChangingSignIn } from '@/lib/sign-in/methods-route';

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ passkeyId: string }> }
): Promise<NextResponse> {
  const session = await personChangingSignIn('their passkeys');
  if (session instanceof NextResponse) return session;
  const changed = await removePasskey(session.subject, (await params).passkeyId);
  if (changed.ok) {
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'second_step.removed',
      details: { kind: 'a passkey' },
    });
    logger.info('{actor} removed a passkey from their sign-in', {
      component: 'preferences/sign-in',
      ...who(session),
    });
  }
  return answered(session.subject, changed);
}
