/**
 * A project's files: put one of the person's library files on it
 * (everyone but a stakeholder). The upload itself is the library's
 * (`PUT /api/chat/attachments`).
 */

import type { NextRequest } from 'next/server';
import { readJsonBody } from '@/lib/chat/route-support';
import { addFile } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  return answer(await addFile(actorOf(ready), await readJsonBody(request)), undefined, 201);
}
