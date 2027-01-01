/**
 * The first step of a password sign-in: an address and a password.
 *
 *   POST { email, password, redirect? } → { next }
 *
 * Right, the browser holds an attempt and goes on to its second step
 * (`next`); nobody is signed in yet. Wrong says only that, whether the
 * address has a password or not, and the fifth wrong try in a row is
 * told to wait, for an address nobody has as for one somebody does.
 */

import { NextRequest, NextResponse } from 'next/server';
import { actorAttrs } from '@renkei/db';
import { isString, recordOrNull } from '@renkei/guards';
import { checkInboundLimit } from '@/lib/inbound-rate-limit';
import { logger } from '@/lib/logger';
import { safeReturnPath } from '@/lib/return-path';
import {
  passwordSignInRefusal,
  refuse,
  secondStepNext,
  TOO_MANY,
} from '@/lib/sign-in/password/http';
import { PASSWORD_MAX } from '@/lib/sign-in/password/rules';
import {
  checkPassword,
  LOCK_AFTER,
  LOCK_MINUTES,
  normalEmail,
} from '@/lib/sign-in/password/sign-in';

const component = 'auth/password';

/** Wrong tries at one address, known or not: one fewer than locks a login, so both wait alike. */
const WRONG = {
  perClient: { limit: LOCK_AFTER - 1, windowMs: LOCK_MINUTES * 60_000 },
  global: { limit: 100_000, windowMs: 60_000 },
};

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refusal = await passwordSignInRefusal(request);
  if (refusal) return refusal;
  const body = recordOrNull(await request.json().catch(() => null));
  const email = isString(body?.email) ? normalEmail(body.email) : '';
  const password = isString(body?.password) ? body.password : '';
  if (!email || !password || email.length > 320 || password.length > PASSWORD_MAX) {
    return refuse(401, 'Wrong email or password.');
  }
  const redirect = isString(body?.redirect) ? safeReturnPath(body.redirect) : null;

  const checked = await checkPassword({ email, password, returnPath: redirect }, new Date());
  if (checked.ok) {
    logger.info('{actor} typed their password; their second step is next', {
      component,
      ...(await actorAttrs(checked.subject)),
    });
    return secondStepNext(checked.token, checked.next);
  }
  const waits =
    checked.reason === 'locked' || !checkInboundLimit('auth/password/wrong', email, WRONG).allowed;
  logger.warn('a password sign-in as {email} was refused ({reason}); nobody was signed in', {
    component,
    email,
    reason: waits ? 'too many wrong tries' : 'wrong email or password',
  });
  return waits ? refuse(429, TOO_MANY) : refuse(401, 'Wrong email or password.');
}
