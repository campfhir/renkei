/**
 * One open invite of any project, for whoever may invite people:
 *
 *   POST   → { invite, link, delivered }   a new link; the old one stops working
 *   DELETE → { ok: true }                  the invite is ended
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { requirePermissions } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { renewInvite, revokeInvite } from '@/lib/invites/invites';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { isUuid } from '@/lib/uuid';

type Params = { params: Promise<{ inviteId: string }> };

const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });
const GONE = 'That invite is no longer open.';

export async function POST(request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { inviteId } = await params;
  const session = await requirePermissions(['organization.invite']);
  if (!session) return refuse(401, 'Unauthorized');
  const origin = await getOrigin(request);
  if (!origin.ok) return refuse(500, 'The app’s address could not be worked out.');
  const store = getDataStore();
  const invite = isUuid(inviteId) ? await store.projectInvites.get(inviteId) : null;
  const project = invite ? await store.projects.get(invite.projectId) : null;
  if (!invite || !project) return refuse(404, GONE);

  const made = await renewInvite(
    { subject: session.subject, project: { id: project.id, name: project.name } },
    inviteId,
    origin.val,
    new Date()
  );
  if (!made.ok) return refuse(made.status, made.error);
  logger.info(
    '{actor} made a new link for the invite of {email} to the project "{project}"; the old link no longer works',
    {
      component: 'admin/invites',
      ...who(session),
      email: made.invite.email,
      project: project.name,
      projectId: project.id,
      inviteId,
    }
  );
  return NextResponse.json({
    invite: { ...made.invite, projectName: project.name },
    link: made.link,
    delivered: made.delivered,
  });
}

export async function DELETE(_request: NextRequest, { params }: Params): Promise<NextResponse> {
  const { inviteId } = await params;
  const session = await requirePermissions(['organization.invite']);
  if (!session) return refuse(401, 'Unauthorized');
  const ended = isUuid(inviteId)
    ? await revokeInvite(inviteId, null, session.subject, new Date())
    : null;
  if (!ended) return refuse(404, GONE);
  const project = await getDataStore().projects.get(ended.projectId);
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'invite.revoked',
    targetKind: 'project',
    targetLabel: project?.name ?? ended.projectId,
    details: { projectId: ended.projectId, email: ended.email, role: ended.role },
  });
  logger.info('{actor} ended the invite of {email} to the project "{project}"', {
    component: 'admin/invites',
    ...who(session),
    email: ended.email,
    project: project?.name ?? ended.projectId,
    projectId: ended.projectId,
    inviteId,
  });
  return NextResponse.json({ ok: true });
}
