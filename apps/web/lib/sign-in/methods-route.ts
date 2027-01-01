/**
 * What the routes under /api/preferences/sign-in share: who is changing
 * their own sign-in, on how fresh a sign-in, and how each answers.
 */

import { NextResponse } from 'next/server';
import { signedInRecently } from '@/lib/access';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { getSessionFromCookies, type Session } from '@/lib/session';
import { signInMethods, type Changed } from './methods';

export const refuse = (status: number, error: string, code?: string) =>
  NextResponse.json(code ? { error, code } : { error }, { status });

export const STALE_SIGN_IN =
  'Changing how you sign in needs a recent sign-in. Sign out, sign in again and retry.';

/** The person changing their own sign-in, or the refusal to send instead. */
export async function personChangingSignIn(what: string): Promise<Session | NextResponse> {
  const session = await getSessionFromCookies();
  if (!session) return refuse(401, 'Unauthorized');
  if (signedInRecently(session)) return session;
  logger.warn(
    '{actor} tried to change {what} on a sign-in older than 15 minutes; refused, nothing was changed',
    { component: 'preferences/sign-in', ...who(session), what }
  );
  return refuse(403, STALE_SIGN_IN, 'reauthentication_required');
}

/** A change's answer: the person's methods as they now stand, or why not. */
export async function answered(
  subject: string,
  changed: Changed,
  extra: Record<string, unknown> = {}
): Promise<NextResponse> {
  if (!changed.ok) return refuse(changed.status, changed.error);
  return NextResponse.json({ methods: await signInMethods(subject), ...extra });
}

/** The cookie a passkey's challenge waits in while the browser makes the passkey. */
export const PASSKEY_CHALLENGE_COOKIE = 'renkei_passkey';
export const passkeyChallengeOptions = (maxAge: number) => ({
  httpOnly: true,
  secure: process.env.NODE_ENV === 'production',
  sameSite: 'strict' as const,
  path: '/api/preferences/sign-in',
  maxAge,
});
