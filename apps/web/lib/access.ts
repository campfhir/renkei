import { getSessionFromCookies, type Session } from '@/lib/session';

/**
 * invariant: roles are minted exactly once, by the OIDC callback, from the
 * IdP's role claim per the org's mapping; a user can hold several. There is no
 * second credential, so what the IdP asserted is the whole story.
 *
 * why: checkAccess is async on purpose, beyond the cookie read. It is the seam
 * where "trust the roles recorded at sign-in" could later become "ask the IdP
 * for current roles" without touching a call site. Gates name their requirement
 * as an array so new roles slot in by editing one list.
 */

export const ROLE_OPERATOR = 'renkei-operator';
export const ROLE_USER = 'renkei-user';

/**
 * security: null means none of the allowed roles; callers fail closed on it
 * (401 for routes, redirect for pages).
 */
export async function checkAccess(allowedRoles: readonly string[]): Promise<Session | null> {
  const session = await getSessionFromCookies();
  if (!session) return null;
  return allowedRoles.some((role) => session.roles.includes(role)) ? session : null;
}
