/**
 * The first step of a password sign-in: a username and a password.
 *
 *   POST { username, password, redirect? } → { next }
 *
 * Right, the browser holds an attempt and goes on to its second step
 * (`next`); nobody is signed in yet. Wrong says only that, whether the
 * username is somebody's or not, and the fifth wrong try in a row is
 * told to wait, for a username nobody has as for one somebody does.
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
import { normalUsername, PASSWORD_MAX, USERNAME_MAX } from '@/lib/sign-in/password/rules';
import { checkPassword, LOCK_AFTER, LOCK_MINUTES } from '@/lib/sign-in/password/sign-in';

const component = 'auth/password';
const WRONG_PAIR = 'Wrong username or password.';

/** Wrong tries at one username, known or not: one fewer than locks a login, so both wait alike. */
const WRONG = {
  perClient: { limit: LOCK_AFTER - 1, windowMs: LOCK_MINUTES * 60_000 },
  global: { limit: 100_000, windowMs: 60_000 },
};

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refusal = await passwordSignInRefusal(request);
  if (refusal) return refusal;
  const body = recordOrNull(await request.json().catch(() => null));
  const username = isString(body?.username) ? normalUsername(body.username) : '';
  const password = isString(body?.password) ? body.password : '';
  if (!username || !password || username.length > USERNAME_MAX || password.length > PASSWORD_MAX) {
    return refuse(401, WRONG_PAIR);
  }
  const redirect = isString(body?.redirect) ? safeReturnPath(body.redirect) : null;

  const checked = await checkPassword({ username, password, returnPath: redirect }, new Date());
  if (checked.ok) {
    logger.info('{actor} typed their password; their second step is next', {
      component,
      ...(await actorAttrs(checked.subject)),
    });
    return secondStepNext(checked.token, checked.next);
  }
  const waits =
    checked.reason === 'locked' ||
    !checkInboundLimit('auth/password/wrong', username, WRONG).allowed;
  logger.warn('a password sign-in as {username} was refused ({reason}); nobody was signed in', {
    component,
    username,
    reason: waits ? 'too many wrong tries' : 'wrong username or password',
  });
  return waits ? refuse(429, TOO_MANY) : refuse(401, WRONG_PAIR);
}
