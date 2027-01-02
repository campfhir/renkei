/**
 * One of the organization's roles.
 *
 *   PUT    { name, permissions } → { role }; everyone who holds it may do
 *          what it now says from their next request
 *   DELETE → takes it from everyone who held it
 *
 * Administrator is changed by neither, and User is not removed. For
 * whoever may manage the organization, on a recent sign-in.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isString, recordOrNull } from '@renkei/guards';
import { getDataStore } from '@renkei/db';
import { administratorChanging, beyondOwn, refuse, ROLE_PROBLEMS } from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { removeRole, saveRole } from '@/lib/roles';
import { isUuid } from '@/lib/uuid';

type Params = { params: Promise<{ roleId: string }> };

export async function PUT(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { roleId } = await params;
  const session = await administratorChanging('a role');
  if (session instanceof NextResponse) return session;
  const body = recordOrNull(await request.json().catch(() => null));
  if (!body || !isString(body.name) || !Array.isArray(body.permissions)) {
    return refuse(400, 'name and permissions are required.');
  }
  // What the role holds now is being changed too, as much as what it will hold.
  const before = isUuid(roleId) ? await getDataStore().roles.get(roleId) : null;
  const beyond = beyondOwn(session, [
    ...(before?.permissions ?? []),
    ...body.permissions.filter(isString),
  ]);
  if (beyond) return beyond;
  const saved = await saveRole({
    id: roleId,
    name: body.name,
    permissions: body.permissions,
    by: session.subject,
    at: new Date(),
  });
  if (!saved.ok) return refuse(...ROLE_PROBLEMS[saved.problem]);
  const { id, name, permissions, builtin } = saved.role;
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'role.saved',
    targetKind: 'role',
    targetLabel: name,
    details: { role: id, permissions, created: false },
  });
  logger.info('{actor} changed the role "{role}": it now holds {permissions}', {
    component: 'admin/roles',
    ...who(session),
    role: name,
    roleId: id,
    permissions,
  });
  return NextResponse.json({ role: { id, name, permissions, builtin } });
}

export async function DELETE(_request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { roleId } = await params;
  const session = await administratorChanging('a role');
  if (session instanceof NextResponse) return session;
  const doomed = isUuid(roleId) ? await getDataStore().roles.get(roleId) : null;
  const beyond = beyondOwn(session, doomed?.permissions ?? []);
  if (beyond) return beyond;
  const removed = await removeRole(roleId);
  if (typeof removed === 'string') return refuse(...ROLE_PROBLEMS[removed]);
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'role.removed',
    targetKind: 'role',
    targetLabel: removed.name,
    details: { role: removed.id, permissions: removed.permissions },
  });
  logger.info('{actor} removed the role "{role}"; whoever held it no longer does', {
    component: 'admin/roles',
    ...who(session),
    role: removed.name,
    roleId: removed.id,
  });
  return NextResponse.json({ success: true });
}
