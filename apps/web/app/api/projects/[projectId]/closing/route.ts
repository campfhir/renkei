/**
 * How a project ends, for its project manager: `{ close: 'completed' |
 * 'cancelled', note? }` ends it (a cancelled one says why), `{ reopen:
 * true }` opens it again, `{ archive: true | false }` puts a closed one
 * away or brings it back. The one project route that answers a change
 * while the project is closed.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { closeProject } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string }> };

export async function PATCH(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId, { whileClosed: true });
  if (!ready.ok) return ready.response;
  return answer(await closeProject(actorOf(ready), await readJsonBody(request)));
}
