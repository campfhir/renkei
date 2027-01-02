/**
 * One open invite onto a project, for its project manager.
 *
 *   POST   → { invite, link, delivered }: a new link, good for another
 *            seven days; the old one stops working
 *   DELETE → ends it
 */

import { NextRequest, NextResponse } from 'next/server';
import { jsonError } from '@/lib/chat/route-support';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { renewInvite, revokeInvite } from '@/lib/invites/invites';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { canManagePeople } from '@/lib/projects/roles';
import { can } from '@/lib/access';
import { projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string; inviteId: string }> };

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, inviteId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canManagePeople(ready.access.role) || !can(ready.session, 'organization.invite')) {
    return jsonError(403, 'refused', 'Only an administrator invites people.');
  }
  const origin = await getOrigin(request);
  if (!origin.ok) return jsonError(500, 'config', 'The app’s address could not be worked out.');

  const made = await renewInvite(
    { subject: ready.session.subject, project: ready.access.project },
    inviteId,
    origin.val,
    new Date()
  );
  if (!made.ok) return jsonError(made.status, 'refused', made.error);
  logger.info(
    '{actor} made a new link for the invite of {email} to the project "{project}"; the old link no longer works',
    {
      component: 'api/projects',
      ...who(ready.session),
      email: made.invite.email,
      project: ready.access.project.name,
      projectId,
      inviteId,
    }
  );
  return NextResponse.json({ invite: made.invite, link: made.link, delivered: made.delivered });
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId, inviteId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canManagePeople(ready.access.role)) {
    return jsonError(403, 'refused', 'Only the project manager ends an invite.');
  }
  const ended = await revokeInvite(inviteId, projectId, ready.session.subject, new Date());
  if (!ended) return jsonError(404, 'not-found', 'That invite is no longer open.');
  const { name } = ready.access.project;
  recordAuditEvent({
    actorSubject: ready.session.subject,
    action: 'invite.revoked',
    targetKind: 'project',
    targetLabel: name,
    details: { projectId, email: ended.email, role: ended.role },
  });
  logger.info('{actor} ended the invite of {email} to the project "{project}"', {
    component: 'api/projects',
    ...who(ready.session),
    email: ended.email,
    project: name,
    projectId,
    inviteId,
  });
  return NextResponse.json({ ok: true });
}
