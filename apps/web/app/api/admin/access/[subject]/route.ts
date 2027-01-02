/**
 * One person's roles, the permissions given to them alone, and whether
 * they are from outside the organization.
 *
 *   PUT { roleIds: string[], permissions?: string[], external: boolean } → { success: true }
 *
 * `roleIds` are the roles they hold, in place of the ones before, and
 * `permissions` the ones that are theirs alone (left as they are when
 * absent); what they may do is the two added together. The sessions the
 * person holds change with it. For whoever looks after people and roles,
 * on a recent sign-in, never on oneself, and never past what the giver
 * holds: a role is given by someone else who has it to give.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isString, recordOrNull } from '@renkei/guards';
import {
  administratorChanging,
  beyondOwn,
  LAST_ADMINISTRATOR,
  refuse,
} from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { who, whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { isPermission } from '@/lib/permissions';
import { givePersonPermissions, givePersonRoles, lastAdministrator } from '@/lib/roles';

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ subject: string }> }
): Promise<NextResponse> {
  const subject = decodeURIComponent((await params).subject);
  const session = await administratorChanging('a person’s roles');
  if (session instanceof NextResponse) return session;
  if (session.subject === subject) {
    return refuse(400, 'Your own roles are given by another administrator.');
  }

  const body = recordOrNull(await request.json().catch(() => null));
  const roleIds = Array.isArray(body?.roleIds) ? body.roleIds : null;
  if (!body || !roleIds || !roleIds.every(isString) || typeof body.external !== 'boolean') {
    return refuse(400, 'roleIds and external are required.');
  }
  const own = body.permissions === undefined ? null : body.permissions;
  if (own !== null && !(Array.isArray(own) && own.every(isPermission))) {
    return refuse(400, 'permissions must be a list of the permissions there are.');
  }
  const store = getDataStore();
  const roles = new Map((await store.roles.list()).map((role) => [role.id, role]));
  if (!roleIds.every((id) => roles.has(id))) return refuse(400, 'There is no such role.');

  // What changes hands: each role given or taken, each permission given or taken.
  const heldRoles = (await store.roles.ofPerson(subject)).map((row) => row.roleId);
  const heldOwn = await store.roles.personPermissions(subject);
  const changed = <T>(before: readonly T[], after: readonly T[]) => [
    ...before.filter((one) => !after.includes(one)),
    ...after.filter((one) => !before.includes(one)),
  ];
  const beyond = beyondOwn(session, [
    ...changed(heldRoles, roleIds).flatMap((id) => roles.get(id)?.permissions ?? []),
    ...(own ? changed(heldOwn, own) : []),
  ]);
  if (beyond) return beyond;
  if (await lastAdministrator(subject, roleIds)) return refuse(409, LAST_ADMINISTRATOR);

  const at = new Date();
  await givePersonRoles({ subject, roleIds, by: session.subject, at });
  if (own) await givePersonPermissions({ subject, permissions: own, by: session.subject, at });
  // Someone with no identity row yet has nothing to mark: they get one at their first sign-in.
  await store.identities.setExternal(subject, body.external);

  const names = roleIds.map((id) => roles.get(id)?.name ?? id);
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'access.changed',
    targetKind: 'person',
    targetLabel: subject,
    details: { subject, roles: names, permissions: own ?? heldOwn, external: body.external },
  });
  const owner = await whoIs(subject);
  logger.info('{actor} gave {owner} the roles {roles} and the permissions {permissions}', {
    component: 'admin/access',
    ...who(session),
    ownerSubject: owner.subject,
    ownerName: owner.user,
    ownerEmail: owner.email,
    owner: owner.actor,
    roles: names,
    permissions: own ?? heldOwn,
    external: body.external,
  });
  return NextResponse.json({ success: true });
}
