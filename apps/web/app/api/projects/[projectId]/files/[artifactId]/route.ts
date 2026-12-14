/**
 * One of a project's files: say what it is about (`PATCH { title,
 * description, tags }`, for a file in SharePoint) or take it off the
 * project. Everyone but a stakeholder.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { editFileDetails, removeFile } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; artifactId: string }> }
): Promise<Response> {
  const { projectId, artifactId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await removeFile(actorOf(ready), artifactId));
}

export async function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string; artifactId: string }> }
): Promise<Response> {
  const { projectId, artifactId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await editFileDetails(actorOf(ready), artifactId, await readJsonBody(request)));
}
