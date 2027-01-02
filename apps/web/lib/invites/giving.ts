/**
 * Which of the organization's roles someone making an invite may put on
 * it: the ones they could give a person directly, which is the ones
 * that hold nothing they do not hold themselves (lib/admin-roles-route.ts).
 */

import { getDataStore } from '@renkei/db';
import { EVERYTHING } from '@/lib/permissions';
import type { Session } from '@/lib/session';

export interface GivableRole {
  id: string;
  name: string;
}

const within = (held: readonly string[], permissions: readonly string[]): boolean =>
  held.includes(EVERYTHING) || permissions.every((one) => held.includes(one));

/** The roles this person may give, in the order Organization › Roles lists them. */
export async function givableRoles(session: Session): Promise<GivableRole[]> {
  const roles = await getDataStore().roles.list();
  return roles
    .filter((role) => within(session.permissions, role.permissions))
    .map(({ id, name }) => ({ id, name }));
}

/** Whether every role named is one this person may give. */
export async function mayGiveRoles(session: Session, roleIds: readonly string[]): Promise<boolean> {
  if (roleIds.length === 0) return true;
  const givable = new Set((await givableRoles(session)).map((role) => role.id));
  return roleIds.every((id) => givable.has(id));
}
