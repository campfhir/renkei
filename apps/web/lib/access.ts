import { getSessionFromCookies, type Session } from '@/lib/session';
import { has, hasAll, ORGANIZATION, type Asked } from '@/lib/permissions';

/**
 * The one place the app asks whether someone may do a thing.
 *
 * A person holds roles, a role holds permissions (lib/permissions.ts), and
 * a session carries what those add up to, whichever way the person signed
 * in. `requirePermissions` is the question to ask: the signed-in person,
 * and the permissions the thing needs, all of them. A new rule is a new
 * permission in the catalogue and a call here, nothing more.
 *
 * `checkAccess` is the older form, by the two role names there were
 * before roles were data: under Organization an operator is whoever holds
 * any Organization permission (`organization.manage` asks exactly that,
 * and the address says which part: lib/permissions.ts); a user is whoever
 * holds any permission (`legacyRoles`). Outside Organization, ask for the
 * permission itself. Routes that ask by name keep working, and move to
 * `requirePermissions` as each needs a finer answer.
 *
 * checkAccess is async on purpose, beyond the cookie read: it is the seam
 * where "trust the roles recorded at sign-in" could later become "ask the
 * IdP for current roles" without touching a single call site — callers pass
 * the roles they require and never look inside the token. Gates name their
 * requirement as an array so new roles slot in by editing one list.
 */

export const ROLE_OPERATOR = 'renkei-operator';
export const ROLE_USER = 'renkei-user';

/**
 * The caller's session when it carries at least one of the allowed roles,
 * null otherwise — callers fail closed on null (401 for routes, redirect for
 * pages).
 */
export async function checkAccess(allowedRoles: readonly string[]): Promise<Session | null> {
  const session = await getSessionFromCookies();
  if (!session) return null;
  if (allowedRoles.some((role) => session.roles.includes(role))) return session;
  // Under Organization the address has already asked for that part's own
  // permission (lib/session.ts), so an operator there is whoever runs any part.
  return allowedRoles.includes(ROLE_OPERATOR) && has(session.permissions, ORGANIZATION)
    ? session
    : null;
}

/** Whether a session's person holds every permission asked for. */
export function can(session: Session | null, ...required: Asked[]): boolean {
  return session !== null && hasAll(session.permissions, required);
}

/**
 * The caller's session when its person holds every one of these
 * permissions, null otherwise: callers fail closed on null (401 for
 * routes, redirect for pages).
 */
export async function requirePermissions(required: readonly Asked[]): Promise<Session | null> {
  const session = await getSessionFromCookies();
  return session && hasAll(session.permissions, required) ? session : null;
}

/** How recent a sign-in must be to change who may do what. */
const RECENT_SIGN_IN_MS = 15 * 60 * 1000;

/** Whether the session began recently enough for a change to roles or sign-in: a cookie left lying around is not enough. */
export function signedInRecently(session: Session, now: number = Date.now()): boolean {
  return session.createdAt !== undefined && now - session.createdAt.getTime() <= RECENT_SIGN_IN_MS;
}
