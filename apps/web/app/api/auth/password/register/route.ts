/**
 * Choosing a password from an invite: the one place a password login is
 * made. The address is the invite's, never typed.
 *
 *   POST { token, name, password } → { next }
 *
 * It makes the person and starts an attempt; they are signed in, and can
 * take the invite up, once they have set a second step up.
 */

import { NextRequest, NextResponse } from 'next/server';
import { actorAttrs } from '@renkei/db';
import { isString, recordOrNull } from '@renkei/guards';
import { invitePath, inviteTokenOfPath } from '@/lib/invites/invites';
import { logger } from '@/lib/logger';
import { passwordSignInRefusal, refuse, secondStepNext } from '@/lib/sign-in/password/http';
import { makePasswordLogin } from '@/lib/sign-in/password/sign-in';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refusal = await passwordSignInRefusal(request);
  if (refusal) return refusal;
  const body = recordOrNull(await request.json().catch(() => null));
  const token = isString(body?.token) ? inviteTokenOfPath(invitePath(body.token)) : null;
  if (!token || !isString(body?.name) || !isString(body?.password)) {
    return refuse(400, 'A name and a password are required.');
  }

  const made = await makePasswordLogin(
    {
      inviteToken: token,
      name: body.name,
      username: isString(body.username) ? body.username : undefined,
      password: body.password,
      invitePath: invitePath(token),
    },
    new Date()
  );
  if (!made.ok) return refuse(made.status, made.error);
  logger.info('{actor} chose a password from an invite; setting a second step up is next', {
    component: 'auth/password',
    ...(await actorAttrs(made.subject)),
  });
  return secondStepNext(made.token, made.next);
}
