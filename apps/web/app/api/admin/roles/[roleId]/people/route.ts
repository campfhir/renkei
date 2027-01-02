/**
 * People given a role, several at once, or one an administrator gave
 * taken back, from the role's page. The person's other roles stay as they are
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

/** The most people one press adds. */
const MAX_AT_ONCE = 100;

type Params = { params: Promise<{ roleId: string }> };

export async function PUT(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { roleId } = await params;
  const session = await administratorChanging('who holds a role');
  if (session instanceof NextResponse) return session;
  const body = recordOrNull(await request.json().catch(() => null));
  const subjects =
    Array.isArray(body?.subjects) && body.subjects.every(isString)
      ? [...new Set<string>(body.subjects)]
      : null;
  if (!body || !subjects || subjects.length === 0 || typeof body.held !== 'boolean') {
    return refuse(400, 'subjects and held are required.');
  }
  if (subjects.length > MAX_AT_ONCE) {
    return refuse(400, `Add up to ${MAX_AT_ONCE} people at a time.`);
  }
  const { held } = body;
  if (subjects.includes(session.subject)) {
    return refuse(400, 'Your own roles are given by another administrator.');
  }
  const store = getDataStore();
  const role = isUuid(roleId) ? await store.roles.get(roleId) : null;
  if (!role) return refuse(404, 'There is no such role.');
  // Everyone is checked before anyone is changed: a list with a stranger in it changes nobody.
  for (const subject of subjects) {
    if (!(await store.identities.get(subject))) return refuse(404, 'There is no such person.');
  }

  const at = new Date();
  for (const subject of subjects) {
    await setPersonRole({ subject, roleId, held, by: session.subject, at });
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'access.changed',
      targetKind: 'person',
      targetLabel: subject,
      details: { subject, role: role.name, roleId, held },
    });
    const owner = await whoIs(subject);
    logger.info(
      held
        ? '{actor} gave {owner} the role "{role}"'
        : '{actor} took the role "{role}" from {owner}',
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
  }
  return NextResponse.json({ success: true });
}
