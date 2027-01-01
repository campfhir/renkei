/**
 * The two cookies a sign-in leaves in the browser while it is away at a
 * provider, shared by every provider's routes: where to land afterwards,
 * and the state that binds the answer to this browser. A state and code
 * captured elsewhere and replayed into another browser carries no
 * matching cookie and is refused before any session is made.
 */

import type { NextRequest, NextResponse } from 'next/server';
import { sessionCookieName } from '@/lib/session';

const TEN_MINUTES = 10 * 60;
export const ROUND_TRIP_MS = TEN_MINUTES * 1000;

const STATE_COOKIE = 'oidc_state';
const REDIRECT_COOKIE = 'oidc_redirect';

export function leaveForProvider(response: NextResponse, state: string, redirect: string): void {
  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: TEN_MINUTES,
  };
  // A cookie whose session has expired or been revoked is dropped here, so
  // abandoning the sign-in leaves the browser plainly signed out.
  response.cookies.delete(sessionCookieName());
  response.cookies.set(REDIRECT_COOKIE, redirect, options);
  response.cookies.set(STATE_COOKIE, state, options);
}

/**
 * Leave to link another account (lib/sign-in/linking.ts): the same two
 * cookies, and the session stays, since the person comes back as
 * themselves.
 */
export function leaveToLink(response: NextResponse, state: string, redirect: string): void {
  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    maxAge: TEN_MINUTES,
  };
  response.cookies.set(REDIRECT_COOKIE, redirect, options);
  response.cookies.set(STATE_COOKIE, state, options);
}

/** Whether the answer's state is the one this browser left with. */
export function stateIsThisBrowsers(request: NextRequest, state: string): boolean {
  const cookie = request.cookies.get(STATE_COOKIE)?.value;
  return Boolean(cookie) && cookie === state;
}

export function returnPathOf(request: NextRequest): string | undefined {
  return request.cookies.get(REDIRECT_COOKIE)?.value;
}

export function backFromProvider(response: NextResponse): void {
  response.cookies.delete(STATE_COOKIE);
  response.cookies.delete(REDIRECT_COOKIE);
}
