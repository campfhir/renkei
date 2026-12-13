/**
 * Projects: the ones this person is on, and starting one.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { loadProjects, startProject } from '@/lib/projects/projects';
import { readNewProject } from '@/lib/projects/requests';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function GET(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  return NextResponse.json({ projects: await loadProjects(ready.context.session.subject) });
}

export async function POST(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const read = readNewProject(await readJsonBody(request));
  if (!read.ok) return jsonError(400, 'invalid', read.error);
  const started = await startProject(session.subject, read.value);
  if (!started.ok) return jsonError(400, 'invalid', started.error);
  logger.info('{actor} started the project "{project}" with {people} other people on it', {
    component: 'api/projects',
    ...who(session),
    project: read.value.name,
    projectId: started.projectId,
    people: read.value.members.length,
  });
  return NextResponse.json({ projectId: started.projectId }, { status: 201 });
}
