/**
 * Who is on a project: add a person or change their role (the project
 * manager), take a person off (the project manager, or the person
 * themselves). People come from the organization's directory only. The
 * project's key follows: wrapped for a person put on it, forgotten for
 * one taken off; and when the person who started the project goes, it
 * becomes a remaining manager's.
 */

import type { NextRequest } from 'next/server';
import { isRecord } from '@renkei/guards';
import { readJsonBody } from '@/lib/chat/route-support';
import { putMember, removeMember } from '@/lib/projects/acting';
import { ROLE_LABEL } from '@/lib/projects/roles';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';
import { logger } from '@/lib/logger';
import { who, whoIs } from '@/lib/log-actor';

type Params = { params: Promise<{ projectId: string }> };

export async function PUT(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await putMember(actorOf(ready), await readJsonBody(request));
  if (done.ok) {
    const target = await whoIs(done.subject);
    logger.info('{actor} put {person} on the project "{project}" as {role}', {
      component: 'api/projects',
      ...who(ready.session),
      person: target.actor,
      personSubject: done.subject,
      project: ready.access.project.name,
      projectId,
      role: ROLE_LABEL[done.role],
    });
  }
  return answer(done);
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const body = await readJsonBody(request);
  const subject = isRecord(body) && typeof body.subject === 'string' ? body.subject : '';
  const done = await removeMember(actorOf(ready), subject);
  if (done.ok) {
    const target = await whoIs(subject);
    logger.info('{actor} took {person} off the project "{project}"', {
      component: 'api/projects',
      ...who(ready.session),
      person: target.actor,
      personSubject: subject,
      project: ready.access.project.name,
      projectId,
    });
  }
  return answer(done);
}
