/**
 * Every project's open invites, for whoever may invite people
 * (`organization.invite`), whether or not they are on the project: a
 * project manager asks, and the invite is made here with the roles its
 * person will hold (lib/invites/invites.ts).
 *
 *   GET  → { mayInvite: true, roles, projects: [{ id, name }], invites: [{ …, projectName }] }
 *   POST { projectId, email, role, roleIds? } → { invite, link, delivered }
 *
 * The link is in the answer to the call that makes it and nowhere else.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isRecord, isString } from '@renkei/guards';
import { requirePermissions } from '@/lib/access';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { givableRoles, mayGiveRoles } from '@/lib/invites/giving';
import { createInvite, inviteRoles, inviteView } from '@/lib/invites/invites';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { ROLE_LABEL } from '@/lib/projects/roles';
import { isUuid } from '@/lib/uuid';

const refuse = (status: number, error: string) => NextResponse.json({ error }, { status });

export async function GET(): Promise<NextResponse> {
  const session = await requirePermissions(['organization.invite']);
  if (!session) return refuse(401, 'Unauthorized');
  const store = getDataStore();
  const now = new Date();
  const [open, projects, roles] = await Promise.all([
    store.projectInvites.listOpen(),
    store.projects.listRunningNames(),
    givableRoles(session),
  ]);
  return NextResponse.json({
    mayInvite: true,
    roles,
    projects,
    invites: open.map((invite) => ({
      ...inviteView(invite, now),
      projectName: invite.projectName,
    })),
  });
}

export async function POST(request: NextRequest): Promise<NextResponse> {
  const session = await requirePermissions(['organization.invite']);
  if (!session) return refuse(401, 'Unauthorized');
  const origin = await getOrigin(request);
  if (!origin.ok) return refuse(500, 'The app’s address could not be worked out.');
  const body: unknown = await request.json().catch(() => null);
  const projectId = isRecord(body) && isString(body.projectId) ? body.projectId : '';
  const project = isUuid(projectId) ? await getDataStore().projects.get(projectId) : null;
  if (!project || project.closedAs) return refuse(400, 'Choose a project.');
  const roleIds = await inviteRoles(body);
  if (roleIds && !(await mayGiveRoles(session, roleIds))) {
    return refuse(403, 'You can only give roles you could give a person yourself.');
  }

  const made = await createInvite(
    { subject: session.subject, project: { id: project.id, name: project.name } },
    body,
    origin.val,
    new Date()
  );
  if (!made.ok) return refuse(made.status, made.error);
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'invite.created',
    targetKind: 'project',
    targetLabel: project.name,
    details: {
      projectId,
      email: made.invite.email,
      role: made.invite.role,
      roleIds: made.invite.roleIds,
    },
  });
  logger.info('{actor} invited {email} to the project "{project}" as {role}', {
    component: 'admin/invites',
    ...who(session),
    email: made.invite.email,
    project: project.name,
    projectId,
    role: ROLE_LABEL[made.invite.role],
    roleIds: made.invite.roleIds,
    inviteId: made.invite.id,
    delivered: made.delivered,
  });
  return NextResponse.json(
    {
      invite: { ...made.invite, projectName: project.name },
      link: made.link,
      delivered: made.delivered,
    },
    { status: 201 }
  );
}
