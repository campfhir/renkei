/**
 * Server-side browser sessions.
 *
 * The cookie carries only an opaque random id; subject and roles live in the
 * database. This is deliberate: the previous scheme put roles in an unsigned,
 * non-httpOnly cookie, so a client could self-grant renkei-operator by editing
 * document.cookie. Nothing derived from a session may be read from the cookie.
 */

import { randomUUID } from 'crypto';
import { cache } from 'react';
import type { NextRequest } from 'next/server';
import { cookies, headers } from 'next/headers';
import { getDataStore, describeActor, actorFields, type Actor } from '@renkei/db';
import { DEFAULT_ORG_SETTINGS, getOrgSettings } from '@renkei/settings';
import { ok, err, wrapAsync } from '@campfhir/safe-functions/helpers';
import type { Result } from '@campfhir/safe-functions/types';
import { logger } from '@/lib/logger';
import { mayUse, type Area } from '@/lib/areas';
import { PATHNAME_HEADER } from '@/lib/return-path';

const COOKIE_NAME = 'renkei_session';

/**
 * How long a signed-in browser stays signed in. Deliberately independent of
 * the IdP's access-token `expires_in` (often as little as an hour): the
 * session cookie names an opaque row in our own `sessions` table, not the
 * IdP token itself, and nothing here ever uses the access token again after
 * sign-in. Tying the two together meant every session — this app installed
 * as a standalone PWA most of all, since it is opened intermittently rather
 * than kept alive in a tab — silently expired within the hour and looked
 * like the app "forgot" the sign-in.
 */
export const SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days

/**
 * The org's idle timeout, in milliseconds: how long a session may go
 * without a request before it is ended, well inside the absolute lifetime
 * above. From org settings (`sessionIdleTimeoutMinutes`, default 12 hours),
 * cached there; falls back to the default when the settings read fails so
 * a settings outage never lengthens anyone's session.
 */
async function idleTimeoutMs(): Promise<number> {
  const settings = await getOrgSettings();
  const minutes = settings.ok
    ? settings.val.sessionIdleTimeoutMinutes
    : DEFAULT_ORG_SETTINGS.sessionIdleTimeoutMinutes;
  return minutes * 60 * 1000;
}

/** The one session cookie this deployment sets. */
export function sessionCookieName(): string {
  return COOKIE_NAME;
}

export interface Session {
  id: string;
  subject: string;
  roles: string[];
  /**
   * The parts of the app the person may use (lib/areas.ts); null is all of
   * them. The two ways to a session below already hold an address to it.
   */
  areas: string[] | null;
  expiresAt: Date;
  /**
   * Who the subject is, for log lines and audit rows: the recorded display
   * name and email beside the id (`who(session)` in lib/log-actor.ts turns
   * it into log attributes). Resolved once per request from the identity
   * cache, never from the cookie.
   */
  actor: Actor;
  /** When this browser session began, i.e. the sign-in it came from; absent only on a hand-built one. */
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
  ttlSeconds: number,
  areas: string[] | null = null
): Promise<Result<Session, 'SESSION_ERROR'>> {
  const id = randomUUID();
  const createdAt = new Date();
  const expiresAt = new Date(createdAt.getTime() + ttlSeconds * 1000);

  const actor = await describeActor(subject);
  try {
    await getDataStore().sessions.create({ id, subject, roles, areas, expiresAt });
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
  return ok({ id, subject, roles, areas, expiresAt, actor, createdAt });
}

/**
 * Resolve a session id to its owner. Returns null when the session is unknown,
 * expired, idle past the org's timeout, or belongs to a different tenant —
 * callers must fail closed on null. An expired or idle row is deleted rather
 * than left to accumulate.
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

  // Idle timeout: `last_used_at` moves on every resolution (below), so a
  // session this far behind has had no request at all for that long. Ended
  // the same way as an expired one — the row goes, the next request has no
  // session, and sign-in is the only way back.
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
    areas: row.areas,
    expiresAt: row.expiresAt,
    actor: await describeActor(row.subject),
    createdAt: row.createdAt,
  };
}

/**
 * A session where its person may be: null for an address outside the
 * areas they were given, as for no session at all, so every guard fails
 * closed the way it already does. Someone with every area is never asked.
 */
async function where(session: Session | null, pathname: string | null): Promise<Session | null> {
  if (!session || mayUse(session.areas, pathname)) return session;
  logger.debug('{actor} asked for {pathname}, outside the areas they were given; refused', {
    component: 'auth/session',
    ...actorFields(session.actor),
    pathname: pathname ?? '(no address)',
    areas: session.areas,
  });
  return null;
}

/** For route handlers, which receive the request directly. */
export async function getSessionFromRequest(request: NextRequest): Promise<Session | null> {
  const sessionId = request.cookies.get(sessionCookieName())?.value;
  if (!sessionId) return null;
  return where(await getSessionById(sessionId), request.nextUrl.pathname);
}

/**
 * The browser's session whatever address it is on. Only for deciding
 * where to send someone a page turned away (the app layout), and for a
 * guard that names its own area (`getSessionForArea`): nothing is shown
 * on the strength of it.
 */
export const getSessionAnywhere = cache(async (): Promise<Session | null> => {
  const cookieStore = await cookies();
  const sessionId = cookieStore.get(sessionCookieName())?.value;
  if (!sessionId) return null;
  return getSessionById(sessionId);
});

/**
 * For a server action, which is posted to whatever page the browser is on
 * and so cannot be placed by its address: the action names the area it
 * belongs to.
 */
export async function getSessionForArea(area: Area): Promise<Session | null> {
  const session = await getSessionAnywhere();
  if (!session) return null;
  return session.areas === null || session.areas.includes(area) ? session : null;
}

/**
 * For server components, which read cookies from the async store. One
 * lookup per request: the app layout, a section's layout and the page
 * each check the session (lib/route-auth-coverage.test.ts holds every
 * page to it), and each check used to be its own SELECT and UPDATE of
 * the row. React's cache() shares the first answer with the rest of the
 * same render; outside a render (tests) it simply calls through.
 */
export const getSessionFromCookies = cache(async (): Promise<Session | null> => {
  const session = await getSessionAnywhere();
  // The address is only read for someone whose areas are listed: it is the
  // proxy's header (proxy.ts), which a client cannot set.
  if (!session || session.areas === null) return session;
  const requested = (await headers()).get(PATHNAME_HEADER);
  return where(session, requested);
});

export async function destroySession(sessionId: string): Promise<void> {
  await getDataStore().sessions.delete(sessionId);
}

export function hasRole(session: Session | null, role: string): boolean {
  return session?.roles.includes(role) ?? false;
}
