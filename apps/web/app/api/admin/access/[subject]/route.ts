/**
 * One person's roles, and whether they are from outside the organization.
 *
 *   PUT { roleIds: string[], external: boolean } → { success: true }
 *
 * `roleIds` are the roles an administrator gives them, in place of the
 * ones given before; a role the identity provider gives is not touched.
 * The sessions the person holds change with it. For whoever may manage
 * the organization, on a recent sign-in, and never on oneself: a role is
 * given by someone else.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isString, recordOrNull } from '@renkei/guards';
import { administratorChanging, refuse } from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { who, whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { givePersonRoles } from '@/lib/roles';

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
  const store = getDataStore();
  const known = new Map((await store.roles.list()).map((role) => [role.id, role.name]));
  if (!roleIds.every((id) => known.has(id))) return refuse(400, 'There is no such role.');

  await givePersonRoles({ subject, roleIds, by: session.subject, at: new Date() });
  // Someone with no identity row yet has nothing to mark: they get one at their first sign-in.
  await store.identities.setExternal(subject, body.external);

  const names = roleIds.map((id) => known.get(id) ?? id);
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'access.changed',
    targetKind: 'person',
    targetLabel: subject,
    details: { subject, roles: names, external: body.external },
  });
  const owner = await whoIs(subject);
  logger.info('{actor} gave {owner} the roles {roles}', {
    component: 'admin/access',
    ...who(session),
    ownerSubject: owner.subject,
    ownerName: owner.user,
    ownerEmail: owner.email,
    owner: owner.actor,
    roles: names,
    external: body.external,
  });
  return NextResponse.json({ success: true });
}
