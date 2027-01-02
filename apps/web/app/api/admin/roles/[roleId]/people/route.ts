/**
 * One person given a role, or one an administrator gave taken back, from
 * the role's page. The person's other roles stay as they are
 * (lib/roles.ts); their whole list is set on their own page
 * (app/api/admin/access/[subject]).
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isString, recordOrNull } from '@renkei/guards';
import { administratorChanging, refuse } from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { who, whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { setPersonRole } from '@/lib/roles';
import { isUuid } from '@/lib/uuid';

type Params = { params: Promise<{ roleId: string }> };

export async function PUT(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { roleId } = await params;
  const session = await administratorChanging('who holds a role');
  if (session instanceof NextResponse) return session;
  const body = recordOrNull(await request.json().catch(() => null));
  if (!body || !isString(body.subject) || typeof body.held !== 'boolean') {
    return refuse(400, 'subject and held are required.');
  }
  const { subject, held } = body;
  if (session.subject === subject) {
    return refuse(400, 'Your own roles are given by another administrator.');
  }
  const store = getDataStore();
  const role = isUuid(roleId) ? await store.roles.get(roleId) : null;
  if (!role) return refuse(404, 'There is no such role.');
  if (!(await store.identities.get(subject))) return refuse(404, 'There is no such person.');

  await setPersonRole({ subject, roleId, held, by: session.subject, at: new Date() });
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'access.changed',
    targetKind: 'person',
    targetLabel: subject,
    details: { subject, role: role.name, roleId, held },
  });
  const owner = await whoIs(subject);
  logger.info(
    held ? '{actor} gave {owner} the role "{role}"' : '{actor} took the role "{role}" from {owner}',
    {
      component: 'admin/roles',
      ...who(session),
      ownerSubject: owner.subject,
      ownerName: owner.user,
      ownerEmail: owner.email,
      owner: owner.actor,
      role: role.name,
      roleId,
    }
  );
  return NextResponse.json({ success: true });
}
