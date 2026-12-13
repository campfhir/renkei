/** One of a project's files: take it off the project (everyone but a stakeholder). */

import type { NextRequest } from 'next/server';
import { removeFile } from '@/lib/projects/acting';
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
