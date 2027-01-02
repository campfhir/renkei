/**
 * Roles and who holds them: read where a session is made, written where
 * an administrator changes them.
 *
 * Signing in says who someone is; this says what they may do, and it is
 * the person's whichever login they used. A person's permissions are
 * what their roles add up to. Whenever that sum could have changed (a
 * role given or taken, a role's permissions edited, a role removed), the
 * sessions the people concerned already hold are brought up to date, so
 * a permission taken away is gone at the next request and nobody is
 * signed out for being given one.
 *
 * The organization's identity provider still gives the two built-in
 * roles by its claim, at each sign-in through it: the old mapping, kept
 * beside the roles given here until it is retired.
 */

import { randomUUID } from 'node:crypto';
import { getDataStore, type RoleRecord } from '@renkei/db';
import { getOrgSettings } from '@renkei/settings';
import { EVERYTHING, isPermission, legacyRoles, type Permission } from '@/lib/permissions';

/** The `builtin` name of the role each of the identity provider's two role names gives. */
const BUILTIN_OF_IDP_ROLE: Record<string, string> = {
  'renkei-operator': 'administrator',
  'renkei-user': 'user',
};

/** The role that holds everything and is never edited. */
export const ADMINISTRATOR = 'administrator';

/**
 * The permissions a session for this person starts with. `idpRoles` is
 * what the organization's identity provider said just now, given only by
 * a sign-in through it, and recorded first; such a sign-in also proves
 * the person's address. Someone with no role may do nothing, and neither
 * may someone whose address is not proven.
 */
export async function permissionsAtSignIn(
  subject: string,
  now: Date,
  idpRoles?: readonly string[]
): Promise<string[]> {
  const store = getDataStore().roles;
  if (idpRoles) {
    const given = await Promise.all(
      idpRoles.flatMap((name) =>
        Object.hasOwn(BUILTIN_OF_IDP_ROLE, name) ? [store.builtin(BUILTIN_OF_IDP_ROLE[name]!)] : []
      )
    );
    await store.setFromIdp(
      subject,
      given.flatMap((role) => (role ? [role.id] : [])),
      now
    );
    // The organization's own directory vouches for the address it gives.
    const identities = getDataStore().identities;
    const identity = await identities.get(subject);
    if (identity && !(await identities.emailVerifiedAt(subject))) {
      await identities.setEmailVerified(subject, identity.email, now);
    }
  }
  // They are here: seen, and any webhooks stopped for their absence may start again.
  await getDataStore().identities.markSeen(subject, now);
  return permissionsNow(subject);
}

/**
 * What a person may do right now: what their roles add up to, once they
 * have proven their email is theirs (lib/email-verification.ts). Until
 * then they hold nothing, and so reach only what asks for nothing:
 * their own preferences, where the address is proven. Someone
 * deactivated holds nothing at all (lib/people/deactivation.ts).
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

/** An administrator gives a person these roles, in place of the ones given before. */
export async function givePersonRoles(given: {
  subject: string;
  roleIds: string[];
  by: string;
  at: Date;
}): Promise<void> {
  await getDataStore().roles.give(given);
  await refreshSessions([given.subject]);
}

/**
 * An administrator gives a person one role, or takes back one they gave,
 * leaving the person's other roles as they are. A role the identity
 * provider gives is not an administrator's to take.
 */
export async function setPersonRole(change: {
  subject: string;
  roleId: string;
  held: boolean;
  by: string;
  at: Date;
}): Promise<void> {
  const current = await getDataStore().roles.ofPerson(change.subject);
  const others = current
    .filter((row) => !row.fromIdp && row.roleId !== change.roleId)
    .map((row) => row.roleId);
  await givePersonRoles({
    subject: change.subject,
    roleIds: change.held ? [...others, change.roleId] : others,
    by: change.by,
    at: change.at,
  });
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
 * Remove a role, taking it from everyone who held it and from the bots
 * opened to it. The built-in roles stay, and so does a role a connector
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
  await refreshSessions(holders);
  return role;
}

/** Whether a role holds everything: shown as such, never as a list. */
export function holdsEverything(role: Pick<RoleRecord, 'permissions'>): boolean {
  return role.permissions.includes(EVERYTHING);
}
