/**
 * Linking another account to the person who is signed in: they pick a
 * provider in Preferences, sign in there, and that account becomes one
 * more of their logins. The link is made by the person holding both —
 * a session here and a sign-in there — and by nothing else: no address
 * is compared.
 *
 * It starts with a form post, which another site cannot make with this
 * person's session, and the round trip it starts is filed under the
 * person who started it: an answer is only ever linked to them.
 */

import type { NextRequest, NextResponse } from 'next/server';
import { randomUUID } from 'crypto';
import { getDataStore, type LoginAccount } from '@renkei/db';
import type { ExternalProvider } from './providers';

/** What a linking round trip is filed under, so a sign-in's state never links and a link's never signs in. */
export const linkProviderFor = (provider: ExternalProvider): string => `sign-in-link:${provider}`;

const INTENT_COOKIE = 'renkei_link';
const ONE_MINUTE = 60;

/** Where a link ends, whatever came of it. */
export const LINK_RETURN_PATH = '/preferences/security';
export const linkedUrl = (result: string): string => `${LINK_RETURN_PATH}?link=${result}`;

/** Mark the browser as about to start linking `provider`: the start route reads it once. */
export function setLinkIntent(response: NextResponse, provider: ExternalProvider): void {
  response.cookies.set(INTENT_COOKIE, provider, {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax',
    maxAge: ONE_MINUTE,
  });
}

export const hasLinkIntent = (request: NextRequest, provider: ExternalProvider): boolean =>
  request.cookies.get(INTENT_COOKIE)?.value === provider;

export function clearLinkIntent(response: NextResponse): void {
  response.cookies.delete(INTENT_COOKIE);
}

/** `linked`: it is theirs now; `already`: it was; `taken`: it is someone else's, and stays so. */
export type LinkResult = 'linked' | 'already' | 'taken';

export async function linkLogin(
  subject: string,
  account: LoginAccount,
  email: string | null,
  now: Date
): Promise<LinkResult> {
  const logins = getDataStore().logins;
  const existing = await logins.find(account);
  if (existing) return existing.subject === subject ? 'already' : 'taken';
  const login = await logins.createIfAbsent({ id: randomUUID(), subject, ...account, email });
  // Somebody else's sign-in made it theirs in the meantime.
  if (login.subject !== subject) return 'taken';
  await logins.touch(login.id, now, email);
  return 'linked';
}
