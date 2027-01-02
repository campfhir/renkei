/**
 * Roles and who holds them: read where a session is made, written where
 * an administrator changes them.
 *
 * Signing in says who someone is; this says what they may do, and it is
 * the person's whichever login they used. A person's permissions are
 * what their roles add up to, and any given to them alone. Whenever that
 * sum could have changed (a role given or taken, a role's permissions
 * edited, a role removed, a permission given to the person), the
 * sessions the people concerned already hold are brought up to date, so
 * a permission taken away is gone at the next request and nobody is
 * signed out for being given one.
 *
 * Nothing is read from the identity provider. The first time someone
 * signs in they are given the roles the organization set as the default
 * for the way they came in (Organization › Sign-in), which may be none.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, type RoleRecord } from '@renkei/db';
import { getOrgSettings, setOrgSettings } from '@renkei/settings';
import { EVERYTHING, isPermission, legacyRoles, type Permission } from '@/lib/permissions';

/** The `builtin` name of the role that holds everything and is never edited. */
export const ADMINISTRATOR = 'administrator';

/** The organization's own provider, among the ways of signing in a default is set for. */
export const ORGANIZATION_SIGN_IN = 'organization';
/** An address and a password kept here. */
export const PASSWORD_SIGN_IN = 'password';

/**
 * The permissions a session for this person starts with. `way` is how
 * they signed in: the organization's own provider, another provider's
 * name, or a password. The first time they are ever seen they are given
 * that way's default roles, unless they already hold some (an invite's).
 * A sign-in through the organization's own provider also proves the
 * person's address, and, while nobody at all is an administrator, makes
 * them one: the person who has just set the deployment up. Someone with
 * no role may do nothing, and neither may someone whose address is not
 * proven.
 */
export async function permissionsAtSignIn(
  subject: string,
  now: Date,
  way: string
): Promise<string[]> {
  const store = getDataStore();
  if (way === ORGANIZATION_SIGN_IN) {
    // The organization's own directory vouches for the address it gives.
    const identity = await store.identities.get(subject);
    if (identity && !(await store.identities.emailVerifiedAt(subject))) {
      await store.identities.setEmailVerified(subject, identity.email, now);
    }
    const administrator = await store.roles.administrator();
    if (administrator && (await store.roles.holders(administrator.id)).length === 0) {
      await store.roles.add({ subject, roleIds: [administrator.id], by: null, at: now });
    }
  }
  // They are here: seen, and any webhooks stopped for their absence may start again.
  const first = await store.identities.markSeen(subject, now);
  if (first && (await store.roles.ofPerson(subject)).length === 0) {
    const roleIds = await defaultRolesFor(way);
    if (roleIds.length > 0) await store.roles.add({ subject, roleIds, by: null, at: now });
  }
  return permissionsNow(subject);
}

/** The roles a first sign-in this way is given: the ones set that still exist. */
export async function defaultRolesFor(way: string): Promise<string[]> {
  const settings = await getOrgSettings();
  if (!settings.ok) return [];
  const set = settings.val.signInDefaultRoles[way] ?? [];
  if (set.length === 0) return [];
  const known = new Set((await getDataStore().roles.list()).map((role) => role.id));
  return set.filter((id) => known.has(id));
}

/**
 * What a person may do right now: what their roles and their own
 * permissions add up to, once they have proven their email is theirs
 * (lib/email-verification.ts). Until then they hold nothing, and so
 * reach only what asks for nothing: their own preferences, where the
 * address is proven. Someone deactivated holds nothing at all
 * (lib/people/deactivation.ts).
 */
export async function permissionsNow(subject: string): Promise<string[]> {
  const store = getDataStore();
  if (await store.identities.deactivatedAt(subject)) return [];
  if (!(await store.identities.emailVerifiedAt(subject))) return [];
  return store.roles.permissionsOf(subject);
}

/** Bring the sessions these people hold up to what they may now do. */
export async function refreshSessions(subjects: readonly string[]): Promise<void> {
  const store = getDataStore();
  for (const subject of subjects) {
    const permissions = await permissionsNow(subject);
    await store.sessions.setAccess(subject, legacyRoles(permissions), permissions);
  }
}

/**
 * The Administrator role may not be taken from the last person who can
 * use it: someone would have to reach into the database to get it back.
 */
export async function lastAdministrator(
  subject: string,
  roleIds: readonly string[]
): Promise<boolean> {
  const store = getDataStore();
  const administrator = await store.roles.administrator();
  if (!administrator || roleIds.includes(administrator.id)) return false;
  const holders = await store.roles.holders(administrator.id);
  if (!holders.includes(subject)) return false;
  const gone = new Set(await store.identities.deactivatedSubjects());
  return !holders.some((holder) => holder !== subject && !gone.has(holder));
}

/** An administrator gives a person these roles, in place of the ones they held. */
export async function givePersonRoles(given: {
  subject: string;
  roleIds: string[];
  by: string;
  at: Date;
}): Promise<void> {
  await getDataStore().roles.give(given);
  await refreshSessions([given.subject]);
}

/** An administrator gives a person one role, or takes one back, leaving their others. */
export async function setPersonRole(change: {
  subject: string;
  roleId: string;
  held: boolean;
  by: string;
  at: Date;
}): Promise<void> {
  const current = await getDataStore().roles.ofPerson(change.subject);
  const others = current.map((row) => row.roleId).filter((id) => id !== change.roleId);
  await givePersonRoles({
    subject: change.subject,
    roleIds: change.held ? [...others, change.roleId] : others,
    by: change.by,
    at: change.at,
  });
}

/**
 * An administrator gives a person these permissions of their own, in
 * place of the ones given before; their roles are untouched. Null when
 * one is not in the catalogue, and nothing is changed.
 */
export async function givePersonPermissions(given: {
  subject: string;
  permissions: readonly unknown[];
  by: string;
  at: Date;
}): Promise<Permission[] | null> {
  const permissions = catalogued(given.permissions);
  if (!permissions) return null;
  await getDataStore().roles.setPersonPermissions({ ...given, permissions });
  await refreshSessions([given.subject]);
  return permissions;
}

/** What the administrator is told when people named for a role were no longer here. */
export function skippedHeadline(count: number, role: string): string {
  return count === 1
    ? `1 person is no longer here and was not given the role "${role}"`
    : `${count} people are no longer here and were not given the role "${role}"`;
}

export type RoleProblem = 'name' | 'permissions' | 'taken' | 'fixed' | 'missing' | 'used';

const MAX_NAME = 60;

/** The catalogue's permissions among these, each once, or null when one is not in it. */
function catalogued(permissions: readonly unknown[]): Permission[] | null {
  if (!permissions.every(isPermission)) return null;
  return [...new Set(permissions)];
}

/**
 * Make a role, or change one: its name and the permissions it holds.
 * Administrator is not changed: it holds everything, always, so that
 * being an administrator means one thing.
 */
export async function saveRole(role: {
  id?: string;
  name: string;
  permissions: readonly unknown[];
  by: string;
  at: Date;
}): Promise<{ ok: true; role: RoleRecord } | { ok: false; problem: RoleProblem }> {
  const store = getDataStore().roles;
  const name = role.name.trim();
  if (name.length === 0 || name.length > MAX_NAME) return { ok: false, problem: 'name' };
  const permissions = catalogued(role.permissions);
  if (!permissions) return { ok: false, problem: 'permissions' };

  const id = role.id ?? randomUUID();
  if (role.id) {
    const existing = await store.get(role.id);
    if (!existing) return { ok: false, problem: 'missing' };
    if (existing.builtin === ADMINISTRATOR) return { ok: false, problem: 'fixed' };
    const changed = await store.update({ id, name, permissions, by: role.by, at: role.at });
    if (!changed) return { ok: false, problem: 'taken' };
    await refreshSessions(await store.holders(id));
  } else if (!(await store.create({ id, name, permissions, by: role.by, at: role.at }))) {
    return { ok: false, problem: 'taken' };
  }
  const saved = await store.get(id);
  return saved ? { ok: true, role: saved } : { ok: false, problem: 'missing' };
}

/**
 * Remove a role, taking it from everyone who held it, from the bots
 * opened to it and from the defaults a first sign-in is given.
 * Administrator stays, and so does a role a connector
 * is restricted to: a connector whose last role went would be open to
 * everyone, which nobody asked for.
 */
export async function removeRole(id: string): Promise<RoleRecord | RoleProblem> {
  const store = getDataStore().roles;
  const role = await store.get(id);
  if (!role) return 'missing';
  if (role.builtin) return 'fixed';
  const settings = await getOrgSettings();
  if (!settings.ok) return 'missing';
  const audiences = Object.values(settings.val.connectorAudiences);
  if (audiences.some((roleIds) => roleIds.includes(id))) return 'used';
  const holders = await store.holders(id);
  if (!(await store.remove(id))) return 'missing';
  const defaults = Object.entries(settings.val.signInDefaultRoles);
  if (defaults.some(([, roleIds]) => roleIds.includes(id))) {
    await setOrgSettings({
      signInDefaultRoles: Object.fromEntries(
        defaults.map(([way, roleIds]) => [way, roleIds.filter((one) => one !== id)])
      ),
    });
  }
  await refreshSessions(holders);
  return role;
}

/** Whether a role holds everything: shown as such, never as a list. */
export function holdsEverything(role: Pick<RoleRecord, 'permissions'>): boolean {
  return role.permissions.includes(EVERYTHING);
}
