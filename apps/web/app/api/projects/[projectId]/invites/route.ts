/**
 * A project's open invites, for its project manager: the people from
 * outside the organization who have been asked onto it and have not yet
 * come (lib/invites/invites.ts).
 *
 *   GET  → { invites: [{ id, email, role, expiresAt, expired }] }
 *   POST { email, role } → { invite, link, delivered }
 *
 * The link is in the answer to the call that makes it and nowhere else.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { createInvite, inviteView } from '@/lib/invites/invites';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { canManagePeople, ROLE_LABEL } from '@/lib/projects/roles';
import { actorOf, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canManagePeople(ready.access.role)) {
    return jsonError(403, 'refused', 'Only the project manager sees who is invited.');
  }
  const now = new Date();
  const invites = await getDataStore().projectInvites.listOpenForProject(projectId);
  return NextResponse.json({ invites: invites.map((invite) => inviteView(invite, now)) });
}

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const origin = await getOrigin(request);
  if (!origin.ok) return jsonError(500, 'config', 'The app’s address could not be worked out.');

  const made = await createInvite(
    actorOf(ready),
    await readJsonBody(request),
    origin.val,
    new Date()
  );
  if (!made.ok) return jsonError(made.status, 'refused', made.error);
  const { name } = ready.access.project;
  recordAuditEvent({
    actorSubject: ready.session.subject,
    action: 'invite.created',
    targetKind: 'project',
    targetLabel: name,
    details: { projectId, email: made.invite.email, role: made.invite.role },
  });
  logger.info('{actor} invited {email} to the project "{project}" as {role}', {
    component: 'api/projects',
    ...who(ready.session),
    email: made.invite.email,
    project: name,
    projectId,
    role: ROLE_LABEL[made.invite.role],
    inviteId: made.invite.id,
    delivered: made.delivered,
  });
  return NextResponse.json(
    { invite: made.invite, link: made.link, delivered: made.delivered },
    { status: 201 }
  );
}
