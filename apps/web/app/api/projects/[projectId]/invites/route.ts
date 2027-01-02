/**
 * A project's open invites, for a project manager who may also invite
 * people (`organization.invite`): the people from outside the
 * organization who have been asked onto it and have not yet come
 * (lib/invites/invites.ts). A project manager who may not invite is
 * told so (`mayInvite: false`) and shown none: they add people who can
 * already sign in.
 *
 *   GET  → { mayInvite, roles: [{ id, name }], invites: [{ id, email, role, roleIds, expiresAt, expired }] }
 *   POST { email, role, roleIds? } → { invite, link, delivered }
 *
 * The link is in the answer to the call that makes it and nowhere else.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { can } from '@/lib/access';
import { givableRoles, mayGiveRoles } from '@/lib/invites/giving';
import { createInvite, inviteRoles, inviteView } from '@/lib/invites/invites';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { canManagePeople, ROLE_LABEL } from '@/lib/projects/roles';
import { projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canManagePeople(ready.access.role)) {
    return jsonError(403, 'refused', 'Only the project manager sees who is invited.');
  }
  if (!can(ready.session, 'organization.invite')) {
    return NextResponse.json({ mayInvite: false, roles: [], invites: [] });
  }
  const now = new Date();
  const invites = await getDataStore().projectInvites.listOpenForProject(projectId);
  return NextResponse.json({
    mayInvite: true,
    roles: await givableRoles(ready.session),
    invites: invites.map((invite) => inviteView(invite, now)),
  });
}

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canManagePeople(ready.access.role) || !can(ready.session, 'organization.invite')) {
    return jsonError(403, 'refused', 'Only an administrator invites people.');
  }
  const origin = await getOrigin(request);
  if (!origin.ok) return jsonError(500, 'config', 'The app’s address could not be worked out.');
  const body = await readJsonBody(request);
  const roleIds = await inviteRoles(body);
  if (roleIds && !(await mayGiveRoles(ready.session, roleIds))) {
    return jsonError(403, 'refused', 'You can only give roles you could give a person yourself.');
  }

  const made = await createInvite(
    { subject: ready.session.subject, project: ready.access.project },
    body,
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
