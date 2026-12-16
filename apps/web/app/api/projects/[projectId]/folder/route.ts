/**
 * invariant: in `PUT { driveId, folderId }` a null folder is the library's top.
 * `DELETE` goes back to keeping new files in Renkei.
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { clearFolder, setFolder } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string }> };

export async function PUT(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await setFolder(actorOf(ready), await readJsonBody(request)), (done) => ({
    ok: true,
    folder: done.folder,
  }));
}

export async function DELETE(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await clearFolder(actorOf(ready)));
}
