/**
 * The second step of a password sign-in, and the end of it.
 *
 *   POST { totp } | { recovery } | { passkey } → { next }
 *
 * A right answer signs the person in. A wrong one counts against the
 * login as a wrong password does, and the fifth ends the attempt.
 */

import { NextRequest, NextResponse } from 'next/server';
import { actorAttrs, getDataStore } from '@renkei/db';
import { isString, recordOrNull } from '@renkei/guards';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import {
  attemptFrom,
  attemptOver,
  passwordSignInRefusal,
  refuse,
  signedIn,
  siteFrom,
  TOO_MANY,
} from '@/lib/sign-in/password/http';
import { checkPasskey, checkRecoveryCode, checkTotp } from '@/lib/sign-in/password/second-step';
import { finishSignIn, secondStepFailed } from '@/lib/sign-in/password/sign-in';

const component = 'auth/password';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refusal = await passwordSignInRefusal(request);
  if (refusal) return refusal;
  const now = new Date();
  const attempt = await attemptFrom(request, now);
  if (!attempt || attempt.stage !== 'second-step') return attemptOver();
  const body = recordOrNull(await request.json().catch(() => null));
  const { subject } = attempt;

  let by: 'an authenticator app' | 'a recovery code' | 'a passkey';
  let right: boolean;
  if (isString(body?.totp)) {
    by = 'an authenticator app';
    right = await checkTotp(subject, body.totp, now);
  } else if (isString(body?.recovery)) {
    by = 'a recovery code';
    right = await checkRecoveryCode(subject, body.recovery, now);
  } else if (body?.passkey !== undefined) {
    by = 'a passkey';
    const site = await siteFrom(request);
    right = Boolean(
      site &&
      attempt.challenge &&
      (await checkPasskey(subject, body.passkey, attempt.challenge, site, now))
    );
    // A challenge is answered once, right or wrong.
    await getDataStore().passwordLogins.setAttemptChallenge(attempt.id, null);
  } else {
    return refuse(400, 'A code or a passkey is required.');
  }
  const actor = await actorAttrs(subject);

  if (!right) {
    const over = await secondStepFailed(attempt, now);
    logger.warn('{actor} gave a wrong second step ({by}); nobody was signed in', {
      component,
      ...actor,
      by,
    });
    if (over) return attemptOver(429, TOO_MANY);
    return refuse(
      401,
      by === 'a passkey' ? 'That passkey did not work.' : 'That code is not right.'
    );
  }

  const done = await finishSignIn(attempt, now);
  if (!done.ok && done.reason === 'deactivated') {
    return refuse(403, 'This account is deactivated. Ask an administrator.');
  }
  if (!done.ok) {
    logger.error(
      '{actor} passed their second step, but no session could be made; nobody was signed in',
      { component, ...actor }
    );
    return refuse(500, 'Could not sign in');
  }
  recordAuditEvent({
    actorSubject: subject,
    action: 'user.signed_in',
    details: { provider: 'password', secondStep: by },
  });
  logger.info('{actor} finished signing in with a password and {by}; sent to {redirect}', {
    component,
    ...actor,
    by,
    redirect: done.landing,
  });
  return signedIn(done.sessionId, done.landing);
}
