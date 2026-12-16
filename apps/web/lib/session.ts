/**
 * security: the cookie carries only an opaque random id; subject and roles
 * live in the database. The previous scheme put roles in an unsigned,
 * non-httpOnly cookie, so a client could self-grant renkei-operator by
 * editing document.cookie. Nothing derived from a session may be read from
 * the cookie.
 */

import { randomUUID } from 'crypto';
import { cache } from 'react';
import type { NextRequest } from 'next/server';
import { cookies } from 'next/headers';
import { getDataStore, describeActor, actorFields, type Actor } from '@renkei/db';
import { DEFAULT_ORG_SETTINGS, getOrgSettings } from '@renkei/settings';
import { ok, err, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { logger } from '@/lib/logger';

const COOKIE_NAME = 'renkei_session';

/**
 * why: deliberately independent of the IdP's access-token `expires_in` (often
 * as little as an hour). The session cookie names an opaque row in our own
 * `sessions` table, not the IdP token itself, and nothing here ever uses the
 * access token again after sign-in. Tying the two together meant every
 * session silently expired within the hour and looked like the app "forgot"
 * the sign-in, most of all when installed as a standalone PWA, which is
 * opened intermittently rather than kept alive in a tab.
 */
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60;

/**
 * invariant: in milliseconds: how long a session may go without a request
 * before it is ended, well inside the absolute lifetime above.
 *
 * why: falls back to the default when the settings read fails, so a settings
 * outage never lengthens anyone's session.
 */
async function idleTimeoutMs(): Promise<number> {
  const settings = await getOrgSettings();
  const minutes = settings.ok
    ? settings.val.sessionIdleTimeoutMinutes
    : DEFAULT_ORG_SETTINGS.sessionIdleTimeoutMinutes;
  return minutes * 60 * 1000;
}

export function sessionCookieName(): string {
  return COOKIE_NAME;
}

export interface Session {
  id: string;
  subject: string;
  roles: string[];
  expiresAt: Date;
  /**
   * invariant: the recorded display name and email beside the id, for log
   * lines and audit rows (`who(session)` in lib/log-actor.ts turns it into
   * log attributes).
   *
   * security: resolved once per request from the identity cache, never from
   * the cookie.
   */
  actor: Actor;
  /**
   * invariant: the sign-in this browser session came from; absent only on a
   * hand-built one.
   */
  createdAt?: Date;
}

export function sessionCookieOptions(maxAgeSeconds: number) {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: maxAgeSeconds,
  };
}

export async function createSession(
  subject: string,
  roles: string[],
  ttlSeconds: number
): Promise<Result<Session, 'SESSION_ERROR'>> {
  const id = randomUUID();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + ttlSeconds * 1000);

  const actor = await describeActor(subject);
  try {
    await getDataStore().sessions.create({ id, subject, roles, expiresAt });
  } catch (error) {
    logger.error('{actor} could not be signed in: the session row was not written: {error}', {
      component: 'auth/session',
      ...actorFields(actor),
      roles,
      error: error instanceof Error ? error.message : String(error),
    });
    return err('SESSION_ERROR' as const);
  }

  logger.info('{actor} signed in with roles {roles}; the session lasts until {expiresAt}', {
    component: 'auth/session',
    ...actorFields(actor),
    roles,
    expiresAt: expiresAt.toISOString(),
  });
  return ok({ id, subject, roles, expiresAt, actor, createdAt });
}

/**
 * security: null when the session is unknown, expired or idle past the org's
 * timeout. Callers must fail closed on null.
 *
 * why: an expired or idle row is deleted rather than left to accumulate.
 */
export async function getSessionById(sessionId: string): Promise<Session | null> {
  const sessions = getDataStore().sessions;
  const found = await wrapAsync(() => sessions.find(sessionId), 'DB_ERROR' as const);
  if (!found.ok || !found.val) return null;
  const row = found.val;

  const now = new Date();
  if (row.expiresAt < now) {
    await sessions.delete(sessionId);
    logger.debug('{actor} arrived with a session past its {expiresAt} lifetime; signed out', {
      component: 'auth/session',
      ...actorFields(await describeActor(row.subject)),
      sessionId,
      expiresAt: row.expiresAt.toISOString(),
    });
    return null;
  }

  // invariant: `last_used_at` moves on every resolution (below), so a session
  // this far behind has had no request at all for that long. It ends the same
  // way as an expired one: the row goes, the next request has no session, and
  // sign-in is the only way back.
  const idleFor = now.getTime() - row.lastUsedAt.getTime();
  if (idleFor > (await idleTimeoutMs())) {
    await sessions.delete(sessionId);
    logger.info('{actor} was idle for {idleMinutes} minutes, past the org timeout; signed out', {
      component: 'auth/session',
      ...actorFields(await describeActor(row.subject)),
      sessionId,
      idleMinutes: Math.round(idleFor / 60_000),
    });
    return null;
  }

  await sessions.touch(sessionId, now);

  return {
    id: row.id,
    subject: row.subject,
    roles: row.roles,
    expiresAt: row.expiresAt,
    actor: await describeActor(row.subject),
    createdAt: row.createdAt,
  };
}

/** why: for route handlers, which receive the request directly. */
export async function getSessionFromRequest(request: NextRequest): Promise<Session | null> {
  const sessionId = request.cookies.get(sessionCookieName())?.value;
  if (!sessionId) return null;
  return getSessionById(sessionId);
}

/**
 * why: one lookup per request. The app layout, a section's layout and the
 * page each check the session (lib/route-auth-coverage.test.ts holds every
 * page to it), and each check used to be its own SELECT and UPDATE of the
 * row.
 *
 * vendor: React's cache() shares the first answer with the rest of the same
 * render; outside a render (tests) it simply calls through. Server components
 * read cookies from the async store.
 */
export const getSessionFromCookies = cache(async (): Promise<Session | null> => {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(sessionCookieName())?.value;
  if (!sessionId) return null;
  return getSessionById(sessionId);
});

export async function destroySession(sessionId: string): Promise<void> {
  await getDataStore().sessions.delete(sessionId);
}

export function hasRole(session: Session | null, role: string): boolean {
  return session?.roles.includes(role) ?? false;
}
