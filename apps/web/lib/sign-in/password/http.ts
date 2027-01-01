/**
 * What the password sign-in's routes share: the attempt the browser's
 * cookie names, the site a passkey answers to, and the answers they give.
 */

import { NextRequest, NextResponse } from 'next/server';
import type { SignInAttemptRecord } from '@renkei/db';
import { getOrigin } from '@/lib/get-origin';
import { checkInboundLimit } from '@/lib/inbound-rate-limit';
import { sessionCookieName, sessionCookieOptions, SESSION_TTL_SECONDS } from '@/lib/session';
import { passwordSignInOffered } from '../registrations';
import { siteOf, type Site } from './second-step';
import {
  ATTEMPT_COOKIE,
  ATTEMPT_SECONDS,
  attemptCookieOptions,
  attemptOf,
  LOCK_MINUTES,
} from './sign-in';

export const refuse = (status: number, error: string, code?: string): NextResponse =>
  NextResponse.json(code ? { error, code } : { error }, { status });

export const TOO_MANY = `Too many tries. Try again in ${LOCK_MINUTES} minutes.`;

const LIMITS = {
  perClient: { limit: 30, windowMs: 5 * 60_000 },
  global: { limit: 600, windowMs: 60_000 },
};

/**
 * Whether a request to the password sign-in goes on: null when it does,
 * else the refusal. Every one of its routes asks this first.
 */
export async function passwordSignInRefusal(request: NextRequest): Promise<NextResponse | null> {
  if (!(await passwordSignInOffered())) return refuse(404, 'Not found');
  const verdict = checkInboundLimit('auth/password', request, LIMITS);
  if (verdict.allowed) return null;
  const response = refuse(429, 'Too many sign-in attempts. Try again shortly.');
  response.headers.set('Retry-After', String(verdict.retryAfterSeconds));
  return response;
}

export const attemptFrom = (request: NextRequest, now: Date): Promise<SignInAttemptRecord | null> =>
  attemptOf(request.cookies.get(ATTEMPT_COOKIE)?.value, now);

/**
 * The attempt ran out, was used up, or never was: the password is asked
 * for again, and the browser forgets the token.
 */
export function attemptOver(status = 401, error = 'Sign in again.'): NextResponse {
  const response = refuse(status, error, 'attempt_over');
  response.cookies.set(ATTEMPT_COOKIE, '', attemptCookieOptions(0));
  return response;
}

export async function siteFrom(request: NextRequest): Promise<Site | null> {
  const origin = await getOrigin(request);
  return origin.ok ? siteOf(origin.val) : null;
}

/** A right password: the browser keeps the attempt's token and goes on to `next`. */
export function secondStepNext(token: string, next: string): NextResponse {
  const response = NextResponse.json({ next });
  response.cookies.set(ATTEMPT_COOKIE, token, attemptCookieOptions(ATTEMPT_SECONDS));
  return response;
}

/** Signed in: the session's cookie in place of the attempt's. */
export function signedIn(sessionId: string, landing: string): NextResponse {
  const response = NextResponse.json({ next: landing });
  response.cookies.set(sessionCookieName(), sessionId, sessionCookieOptions(SESSION_TTL_SECONDS));
  response.cookies.set(ATTEMPT_COOKIE, '', attemptCookieOptions(0));
  return response;
}
