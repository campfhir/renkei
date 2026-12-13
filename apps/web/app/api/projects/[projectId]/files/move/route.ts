/**
 * Move the files a project still keeps in Renkei into its SharePoint
 * folder, in the background. Choosing the folder does this by itself;
 * this is the project manager asking again for the ones that paused or
 * did not move.
 */

import type { NextRequest } from 'next/server';
import { moveFiles } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await moveFiles(actorOf(ready)), (done) => ({ ok: true, started: done.started }));
}
