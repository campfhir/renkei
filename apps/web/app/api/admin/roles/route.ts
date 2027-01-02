/**
 * The organization's roles: a name and the permissions it holds
 * (lib/roles.ts, lib/permissions.ts).
 *
 *   GET  → { roles: [{ id, name, permissions, builtin, holders }] }
 *   POST { name, permissions } → { role }
 *
 * For whoever may manage the organization; making one needs a recent sign-in.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isString, recordOrNull } from '@renkei/guards';
import { requirePermissions } from '@/lib/access';
import { administratorChanging, beyondOwn, refuse, ROLE_PROBLEMS } from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { saveRole } from '@/lib/roles';

export async function GET(): Promise<NextResponse> {
  const session = await requirePermissions(['organization.people']);
  if (!session) return refuse(401, 'Unauthorized');
  const store = getDataStore().roles;
  const [roles, people] = await Promise.all([store.list(), store.listPeople()]);
  return NextResponse.json({
    roles: roles.map(({ id, name, permissions, builtin }) => ({
      id,
      name,
      permissions,
      builtin,
      holders: new Set(people.filter((row) => row.roleId === id).map((row) => row.subject)).size,
    })),
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await administratorChanging('a role');
  if (session instanceof NextResponse) return session;
  const body = recordOrNull(await request.json().catch(() => null));
  if (!body || !isString(body.name) || !Array.isArray(body.permissions)) {
    return refuse(400, 'name and permissions are required.');
  }
  const beyond = beyondOwn(session, body.permissions.filter(isString));
  if (beyond) return beyond;
  const saved = await saveRole({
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
    details: { role: id, permissions, created: true },
  });
  logger.info('{actor} made the role "{role}" with the permissions {permissions}', {
    component: 'admin/roles',
    ...who(session),
    role: name,
    roleId: id,
    permissions,
  });
  return NextResponse.json({ role: { id, name, permissions, builtin, holders: 0 } });
}
