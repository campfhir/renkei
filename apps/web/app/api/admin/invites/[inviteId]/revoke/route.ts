/**
 * An administrator ends any project's open invite, whether or not they
 * are on the project: the form on Organization › Invites posts here and
 * the browser goes back to it.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { requirePermissions } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { revokeInvite } from '@/lib/invites/invites';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ inviteId: string }> }
): Promise<NextResponse> {
  const { inviteId } = await params;
  const session = await requirePermissions(['organization.manage']);
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const origin = await getOrigin(request);
  if (!origin.ok) return NextResponse.json({ error: 'Config error' }, { status: 500 });

  const ended = await revokeInvite(inviteId, null, session.subject, new Date());
  if (ended) {
    const project = await getDataStore().projects.get(ended.projectId);
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'invite.revoked',
      targetKind: 'project',
      targetLabel: project?.name ?? ended.projectId,
      details: { projectId: ended.projectId, email: ended.email, role: ended.role },
    });
    logger.info(
      '{actor}, an administrator, ended the invite of {email} to the project "{project}"',
      {
        component: 'admin/invites',
        ...who(session),
        email: ended.email,
        project: project?.name ?? ended.projectId,
        projectId: ended.projectId,
        inviteId,
      }
    );
  }
  // One already ended reads the same as one ended now: it is off the list.
  return NextResponse.redirect(new URL('/admin/invites', origin.val), 303);
}
