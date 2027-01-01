/**
 * Your own password.
 *
 *   POST { current, next } → { methods }   change it, knowing the current one
 *   PUT  { email, password } → { methods } a first one, for someone who signs in another way
 *
 * A first password is typed with an address the person chooses, matched
 * whatever its case, and is given only to someone who already has a
 * second step.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isString, recordOrNull } from '@renkei/guards';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { addPassword, changePassword } from '@/lib/sign-in/methods';
import { answered, personChangingSignIn, refuse } from '@/lib/sign-in/methods-route';
import { passwordSignInOffered } from '@/lib/sign-in/registrations';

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

export async function PUT(request: NextRequest): Promise<NextResponse> {
  const session = await personChangingSignIn('their password');
  if (session instanceof NextResponse) return session;
  if (!(await passwordSignInOffered())) return refuse(404, 'Not found');
  const body = recordOrNull(await request.json().catch(() => null));
  if (!isString(body?.email) || !isString(body?.password)) {
    return refuse(400, 'An email address and a password are required.');
  }
  const changed = await addPassword(session.subject, body.email, body.password);
  if (changed.ok) {
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'login.linked',
      details: { provider: 'password' },
    });
    logger.info('{actor} added a password to their sign-in', {
      component: 'preferences/sign-in',
      ...who(session),
    });
  }
  return answered(session.subject, changed);
}
