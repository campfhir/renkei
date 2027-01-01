/**
 * Choose a new password with a reset link (lib/sign-in/password/reset.ts).
 *
 *   POST { token, password } → { next }
 *
 * The link is the credential, and is used up. Nobody is signed in by it:
 * `next` is the sign-in page, where the new password and the person's
 * second step are asked for.
 */

import { NextRequest, NextResponse } from 'next/server';
import { actorAttrs } from '@renkei/db';
import { isString, recordOrNull } from '@renkei/guards';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { passwordSignInRefusal, refuse } from '@/lib/sign-in/password/http';
import { resetPassword } from '@/lib/sign-in/password/reset';
import { signInPageUrl } from '@/lib/sign-in-url';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const refusal = await passwordSignInRefusal(request);
  if (refusal) return refusal;
  const body = recordOrNull(await request.json().catch(() => null));
  if (!isString(body?.token) || !isString(body?.password)) {
    return refuse(400, 'A password is required.');
  }
  const reset = await resetPassword(body.token, body.password, new Date());
  if (!reset.ok) return refuse(reset.status, reset.error);
  recordAuditEvent({
    actorSubject: reset.subject,
    action: 'password.changed',
    details: { by: 'a reset link' },
  });
  logger.info('{actor} chose a new password with a reset link and was signed out everywhere', {
    component: 'auth/password',
    ...(await actorAttrs(reset.subject)),
  });
  return NextResponse.json({ next: signInPageUrl() });
}
