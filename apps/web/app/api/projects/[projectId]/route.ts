/**
 * One project: read (anyone on it), its name, goal and date (whoever
 * changes the plan), its sponsor and its deletion (the project manager).
 * A sponsor is someone on the project; a deleted project's key goes
 * with it.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { deleteProjectKey } from '@/lib/projects/project-keys';
import { loadProject } from '@/lib/projects/projects';
import { readProjectChange } from '@/lib/projects/requests';
import { canChangePlan, canManagePeople } from '@/lib/projects/roles';
import { noSuchProject, projectRequest } from '@/lib/projects/route-support';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

type Params = { params: Promise<{ projectId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const view = await loadProject(ready.session.subject, projectId);
  return view ? NextResponse.json(view) : noSuchProject();
}

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canChangePlan(ready.access.role))
    return jsonError(
      403,
      'read-only',
      'Only the project manager and product owner change the project.'
    );
  const read = readProjectChange(await readJsonBody(request));
  if (!read.ok) return jsonError(400, 'invalid', read.error);
  if (read.value.sponsorSubject !== undefined) {
    if (!canManagePeople(ready.access.role))
      return jsonError(403, 'read-only', 'Only the project manager names the sponsor.');
    const sponsor = read.value.sponsorSubject;
    if (sponsor && !(await getDataStore().projects.member(projectId, sponsor)))
      return jsonError(400, 'invalid', 'The sponsor is someone on the project. Add them first.');
  }
  const updated = await getDataStore().projects.update(projectId, read.value);
  return updated ? NextResponse.json({ ok: true }) : noSuchProject();
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  if (!canManagePeople(ready.access.role))
    return jsonError(403, 'read-only', 'Only the project manager deletes the project.');
  const deleted = await getDataStore().projects.delete(projectId);
  if (!deleted) return noSuchProject();
  await deleteProjectKey(projectId);
  logger.info('{actor} deleted the project "{project}", with its plan, charter and people', {
    component: 'api/projects',
    ...who(ready.session),
    project: ready.access.project.name,
    projectId,
  });
  return NextResponse.json({ ok: true });
}
