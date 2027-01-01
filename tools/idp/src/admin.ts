/**
 * `idp admin <person>`: make someone an administrator straight in the
 * database, for when nobody who is one can sign in to do it in the app
 * (the last administrator left; the identity provider's claim stopped
 * giving the role). Roles are the person's in Renkei, so this is all it
 * takes: the Administrator role, given as an administrator would give it
 * on Organization › Access. Holding the database is the authority, as
 * for the rest of this tool.
 */

import type { DataStore } from '@renkei/db';

/** Who gave the role, on the row: no person did. */
export const GIVEN_BY_CLI = 'idp-cli';

export type AdminResult =
  | { ok: true; subject: string; name: string; already: boolean; sessions: number }
  | { ok: false; reason: 'nobody' | 'no-role' };

/**
 * Give the Administrator role to the person with this subject or, failing
 * that, this sign-in email (exactly, and only when one person has it).
 * They must have signed in once: there is nobody to give a role to
 * before. Their email is taken as proven, since an administrator with an
 * unproven one could do nothing. The sessions they hold are administrators' from their next
 * request.
 */
export async function makeAdministrator(
  store: DataStore,
  person: string,
  now: Date
): Promise<AdminResult> {
  const identity =
    (await store.identities.get(person)) ?? (await store.identities.findByEmail(person));
  if (!identity) return { ok: false, reason: 'nobody' };
  const role = await store.roles.builtin('administrator');
  if (!role) return { ok: false, reason: 'no-role' };

  const { subject } = identity;
  const given = (await store.roles.ofPerson(subject))
    .filter((held) => !held.fromIdp)
    .map((held) => held.roleId);
  const already = given.includes(role.id);
  if (!already) {
    await store.roles.give({ subject, roleIds: [...given, role.id], by: GIVEN_BY_CLI, at: now });
  }
  // An administrator whose address is not proven would hold nothing: the tool vouches for it.
  if (!(await store.identities.emailVerifiedAt(subject))) {
    await store.identities.setEmailVerified(subject, identity.email, now);
  }
  // The two names older checks in the app ask by (lib/permissions.ts `legacyRoles`).
  const sessions = await store.sessions.setAccess(
    subject,
    ['renkei-operator', 'renkei-user'],
    await store.roles.permissionsOf(subject)
  );
  return { ok: true, subject, name: identity.displayName ?? identity.email, already, sessions };
}
