import type { NextRequest } from 'next/server';
import { folderChoices } from '@/lib/projects/acting';
import { actorOf, answer, projectRequest } from '@/lib/projects/route-support';
import { readFolderQuestion } from '@/lib/projects/sharepoint';

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ projectId: string }> }
): Promise<Response> {
  const { projectId } = await params;
  const ready = await projectRequest(request, projectId);
  if (!ready.ok) return ready.response;
  const question = readFolderQuestion(new URL(request.url).searchParams);
  return answer(await folderChoices(actorOf(ready), question), (done) => ({
    options: done.options,
  }));
}
