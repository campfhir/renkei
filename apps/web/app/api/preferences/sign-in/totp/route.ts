/**
 * Your own authenticator app.
 *
 *   POST { start: true } → { secret, uri }               a secret for the app to take
 *   POST { totp }        → { methods, recoveryCodes? }   the app's first code proves it has it
 *   DELETE               → { methods }                   not the last second step beside a password
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isString, recordOrNull } from '@renkei/guards';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { removeTotp } from '@/lib/sign-in/methods';
import { answered, personChangingSignIn, refuse } from '@/lib/sign-in/methods-route';
import { beginTotp, confirmTotp, issueRecoveryCodes } from '@/lib/sign-in/password/second-step';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await personChangingSignIn('their authenticator app');
  if (session instanceof NextResponse) return session;
  const body = recordOrNull(await request.json().catch(() => null));
  const { subject } = session;

  if (body?.start === true) {
    const begun = await beginTotp(subject, session.actor.email ?? subject);
    return begun
      ? NextResponse.json(begun)
      : refuse(409, 'You already have an authenticator app. Remove it first.');
  }
  if (!isString(body?.totp) || !(await confirmTotp(subject, body.totp, new Date()))) {
    return refuse(400, 'That code is not right.');
  }
  const recoveryCodes =
    (await getDataStore().passwordLogins.recoveryCodesLeft(subject)) === 0
      ? await issueRecoveryCodes(subject)
      : undefined;
  recordAuditEvent({
    actorSubject: subject,
    action: 'user.second_step_added',
    details: { kind: 'an authenticator app' },
  });
  logger.info('{actor} set an authenticator app up for their sign-in', {
    component: 'preferences/sign-in',
    ...who(session),
  });
  return answered(subject, { ok: true }, recoveryCodes ? { recoveryCodes } : {});
}

export async function DELETE(): Promise<NextResponse> {
  const session = await personChangingSignIn('their authenticator app');
  if (session instanceof NextResponse) return session;
  const changed = await removeTotp(session.subject);
  if (changed.ok) {
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'second_step.removed',
      details: { kind: 'their authenticator app' },
    });
    logger.info('{actor} removed their authenticator app from their sign-in', {
      component: 'preferences/sign-in',
      ...who(session),
    });
  }
  return answered(session.subject, changed);
}
