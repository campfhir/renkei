/**
 * Change your own password, knowing the current one.
 *
 *   POST { current, next } → { methods }
 */

import { NextRequest, NextResponse } from 'next/server';
import { isString, recordOrNull } from '@renkei/guards';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { changePassword } from '@/lib/sign-in/methods';
import { answered, personChangingSignIn, refuse } from '@/lib/sign-in/methods-route';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await personChangingSignIn('their password');
  if (session instanceof NextResponse) return session;
  const body = recordOrNull(await request.json().catch(() => null));
  if (!isString(body?.current) || !isString(body?.next)) {
    return refuse(400, 'The current password and a new one are required.');
  }
  const changed = await changePassword(session.subject, body.current, body.next, new Date());
  if (changed.ok) {
    recordAuditEvent({ actorSubject: session.subject, action: 'password.changed' });
    logger.info('{actor} changed their password', {
      component: 'preferences/sign-in',
      ...who(session),
    });
  } else if (changed.status === 403) {
    logger.warn('{actor} gave a wrong current password; their password was not changed', {
      component: 'preferences/sign-in',
      ...who(session),
    });
  }
  return answered(session.subject, changed);
}
