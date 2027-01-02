/**
 * A project manager asks an administrator to allow someone a role on the
 * project that their permissions do not reach (lib/access-requests.ts).
 * The ask names what is missing; nothing on the project changes until
 * the manager gives the role, once it is allowed.
 *
 *   POST { subject, role, note? } → { ok: true }
 */

import { NextRequest, NextResponse } from 'next/server';
import { isRecord, isString } from '@renkei/guards';
import { askForAccess } from '@/lib/access-requests';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { heldBy } from '@/lib/held';
import { who, whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { missingFor } from '@/lib/projects/ceiling';
import { canManagePeople, isProjectRole, ROLE_LABEL } from '@/lib/projects/roles';
import { projectRequest } from '@/lib/projects/route-support';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canManagePeople(ready.access.role)) {
    return jsonError(403, 'refused', 'Only the project manager asks for a person.');
  }
  const body = await readJsonBody(request);
  if (!isRecord(body) || !isString(body.subject) || !isProjectRole(body.role)) {
    return jsonError(400, 'invalid', 'Say who, and the role you want to give them.');
  }
  const { project } = ready.access;
  const note = isString(body.note) && body.note.trim() ? body.note.trim().slice(0, 300) : null;
  const asked = await askForAccess({
    by: ready.session.subject,
    kind: 'project',
    resource: { id: project.id, name: project.name },
    subject: body.subject,
    permissions: missingFor(body.role, await heldBy(body.subject)),
    note: note ?? `To be ${ROLE_LABEL[body.role].toLowerCase()}`,
    at: new Date(),
  });
  if (!asked.ok) return jsonError(asked.status, 'refused', asked.error);
  const owner = await whoIs(body.subject);
  logger.info(
    '{actor} asked an administrator to allow {owner} to be {role} on the project "{project}"',
    {
      component: 'api/projects',
      ...who(ready.session),
      ownerSubject: owner.subject,
      ownerName: owner.user,
      ownerEmail: owner.email,
      owner: owner.actor,
      role: ROLE_LABEL[body.role],
      project: project.name,
      projectId,
      permissions: asked.request.permissions,
      requestId: asked.request.id,
    }
  );
  return NextResponse.json({ ok: true }, { status: 201 });
}
