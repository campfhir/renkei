/**
 * What a person may do, read where a session is made and written where an
 * administrator gives it.
 *
 * Signing in says who someone is; this says what they may do, and it is
 * the person's whichever login they used. Their roles are the ones an
 * administrator gave them in Renkei, with the ones the organization's
 * identity provider gave them at their last sign-in through it: the old
 * mapping, kept while roles move here, and the only part a sign-in writes.
 */

import { getDataStore } from '@renkei/db';
import { ROLE_OPERATOR } from '@/lib/access';
import { sessionAreas } from '@/lib/areas';

export interface SessionAccess {
  roles: string[];
  /** Null is every area. */
  areas: string[] | null;
}

function accessOf(row: { roles: string[]; idpRoles: string[]; areas: string[] | null }) {
  const roles = [...new Set([...row.roles, ...row.idpRoles])];
  return { roles, areas: sessionAreas(row.areas, roles.includes(ROLE_OPERATOR)) };
}

/**
 * The roles and areas a session for this person starts with. `idpRoles`
 * is what the organization's identity provider said just now, given only
 * by a sign-in through it, and recorded first. Someone nobody has
 * recorded anything for, arriving another way, may do nothing.
 */
export async function accessAtSignIn(
  subject: string,
  now: Date,
  idpRoles?: readonly string[]
): Promise<SessionAccess> {
  const store = getDataStore().personAccess;
  if (idpRoles) await store.recordIdpRoles(subject, [...idpRoles], now);
  const row = await store.get(subject);
  return row ? accessOf(row) : { roles: [], areas: [] };
}

/**
 * An administrator gives a person roles and areas. Sessions the person
 * already holds change with it, so a role taken away is gone at their
 * next request and nobody is signed out for being given one.
 */
export async function givePersonAccess(given: {
  subject: string;
  roles: string[];
  areas: string[] | null;
  by: string;
  at: Date;
}): Promise<SessionAccess> {
  const store = getDataStore();
  await store.personAccess.give(given);
  const row = await store.personAccess.get(given.subject);
  const access = accessOf(row ?? { roles: given.roles, idpRoles: [], areas: given.areas });
  await store.sessions.setAccess(given.subject, access.roles, access.areas);
  return access;
}
