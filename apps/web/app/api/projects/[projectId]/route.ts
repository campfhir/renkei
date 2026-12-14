/**
 * One project: read (anyone on it), its name, goal and date (whoever
 * changes the plan), its sponsors, how many of them a charter needs, and
 * its deletion (the project manager). A sponsor is someone on the
 * project; a deleted project's key goes with it.
 */

import type { NextRequest } from 'next/server';
import { NextResponse, after } from 'next/server';
import { getDataStore } from '@renkei/db';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { canKeepFiles } from '@/lib/projects/asking';
import { deferDescribe } from '@/lib/projects/describe-file';
import { deleteProjectKey } from '@/lib/projects/project-keys';
import { loadProject } from '@/lib/projects/projects';
import { readProjectChange } from '@/lib/projects/requests';
import { canChangePlan, canManagePeople } from '@/lib/projects/roles';
import { noSuchProject, projectRequest } from '@/lib/projects/route-support';
import { settleCharter } from '@/lib/projects/settle-charter';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

type Params = { params: Promise<{ projectId: string }> };

export async function GET(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const view = await loadProject(ready.session.subject, projectId);
  // Files in SharePoint still waiting to be described are, as someone who keeps them looks.
  if (view?.folder && canKeepFiles(ready.access.role))
    deferDescribe(ready.session.subject, projectId, after);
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
  const { sponsors, ...change } = read.value;
  const store = getDataStore();
  if (sponsors !== undefined || change.charterApproval !== undefined) {
    if (!canManagePeople(ready.access.role))
      return jsonError(
        403,
        'read-only',
        'Only the project manager names the sponsors and how they approve.'
      );
  }
  if (sponsors !== undefined) {
    const members = await store.projects.listMembers([projectId]);
    if (sponsors.some((subject) => !members.some((member) => member.subject === subject)))
      return jsonError(400, 'invalid', 'A sponsor is someone on the project. Add them first.');
  }
  if (Object.keys(change).length > 0 && !(await store.projects.update(projectId, change)))
    return noSuchProject();
  if (sponsors !== undefined) await store.projects.setSponsors(projectId, sponsors);
  if (sponsors !== undefined || change.charterApproval !== undefined) {
    // Fewer sponsors, or an easier rule, can be enough for a charter that was waiting.
    const project = await loadProject(ready.session.subject, projectId);
    if (project) await settleCharter(project);
  }
  return NextResponse.json({ ok: true });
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
