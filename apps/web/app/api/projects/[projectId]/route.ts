/**
 * One project: read (anyone on it), its name, goal and date (whoever
 * changes the plan), its sponsors, how many of them a charter needs, and
 * its deletion (the project manager). A sponsor is someone on the
 * project; a deleted project's key goes with it.
 */

import type { NextRequest } from 'next/server';
import { NextResponse, after } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { canKeepFiles } from '@/lib/projects/asking';
import { deferDescribe } from '@/lib/projects/describe-file';
import { loadProject } from '@/lib/projects/projects';
import { changeProject, deleteProject } from '@/lib/projects/acting';
import { actorOf, answer, noSuchProject, projectRequest } from '@/lib/projects/route-support';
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
  return answer(await changeProject(actorOf(ready), await readJsonBody(request)));
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const done = await deleteProject(actorOf(ready));
  if (done.ok)
    logger.info('{actor} deleted the project "{project}", with its plan, charter and people', {
      component: 'api/projects',
      ...who(ready.session),
      project: ready.access.project.name,
      projectId,
    });
  return answer(done);
}
