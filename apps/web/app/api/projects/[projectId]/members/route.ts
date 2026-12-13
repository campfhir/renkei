/**
 * Who is on a project: add a person or change their role (the project
 * manager), take a person off (the project manager, or the person
 * themselves). People come from the organization's directory only. The
 * project's key follows: wrapped for a person put on it, forgotten for
 * one taken off; and when the person who started the project goes, it
 * becomes a remaining manager's.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { isRecord } from '@renkei/guards';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { revokeProjectKey, shareProjectKey } from '@/lib/projects/project-keys';
import { readMember } from '@/lib/projects/requests';
import { isProjectRole, memberChangeRefusal, ROLE_LABEL } from '@/lib/projects/roles';
import { projectRequest } from '@/lib/projects/route-support';
import { logger } from '@/lib/logger';
import { who, whoIs } from '@/lib/log-actor';

type Params = { params: Promise<{ projectId: string }> };

async function membersOf(projectId: string) {
  const members = await getDataStore().projects.listMembers([projectId]);
  return members.flatMap((member) =>
    isProjectRole(member.role) ? [{ subject: member.subject, role: member.role }] : []
  );
}

export async function PUT(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const read = readMember(await readJsonBody(request));
  if (!read.ok) return jsonError(400, 'invalid', read.error);
  const member = read.value;
  const refusal = memberChangeRefusal(
    await membersOf(projectId),
    ready.session.subject,
    member.subject,
    member.role
  );
  if (refusal) return jsonError(403, 'refused', refusal);
  const store = getDataStore();
  if (!(await store.identities.get(member.subject)))
    return jsonError(400, 'invalid', 'That person is not in your organization.');
  await store.projects.putMember(projectId, { ...member, addedBy: ready.session.subject });
  await shareProjectKey(ready.access.project, ready.session.subject, member.subject);
  const target = await whoIs(member.subject);
  logger.info('{actor} put {person} on the project "{project}" as {role}', {
    component: 'api/projects',
    ...who(ready.session),
    person: target.actor,
    personSubject: member.subject,
    project: ready.access.project.name,
    projectId,
    role: ROLE_LABEL[member.role],
  });
  return NextResponse.json({ ok: true });
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const body = await readJsonBody(request);
  const subject = isRecord(body) && typeof body.subject === 'string' ? body.subject : '';
  if (!subject) return jsonError(400, 'invalid', 'Say who to take off the project.');
  const refusal = memberChangeRefusal(
    await membersOf(projectId),
    ready.session.subject,
    subject,
    null
  );
  if (refusal) return jsonError(403, 'refused', refusal);
  const store = getDataStore();
  await store.projects.removeMember(projectId, subject);
  if (subject === ready.access.project.ownerSubject) {
    const heir = (await membersOf(projectId)).find((member) => member.role === 'manager');
    if (heir) await store.projects.update(projectId, { ownerSubject: heir.subject });
  }
  await revokeProjectKey(projectId, subject);
  const target = await whoIs(subject);
  logger.info('{actor} took {person} off the project "{project}"', {
    component: 'api/projects',
    ...who(ready.session),
    person: target.actor,
    personSubject: subject,
    project: ready.access.project.name,
    projectId,
  });
  return NextResponse.json({ ok: true });
}
