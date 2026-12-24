/**
 * Follow a public project. The one project route a person who is not on
 * the project may call: it is how they come onto it, as a follower. A
 * project that is not public answers as one that does not exist.
 * Leaving again is taking yourself off its people (DELETE …/members).
 */

import type { NextRequest } from 'next/server';
import { chatRequestContext } from '@/lib/chat/route-support';
import { followProject } from '@/lib/projects/acting';
import { answer } from '@/lib/projects/route-support';

type Params = { params: Promise<{ projectId: string }> };

export async function POST(request: NextRequest, { params }: Params): Promise<Response> {
  const { projectId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  return answer(await followProject(ready.context.session.subject, projectId));
}
