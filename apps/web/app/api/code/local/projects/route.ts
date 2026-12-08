/**
 * Local code projects (lib/code/local/create-project.ts): the Renkei CLI
 * makes one for the folder it is started in. They are listed with the
 * person's other code projects (`GET /api/code/projects`).
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { createLocalCodeProject } from '@/lib/code/local/create-project';
import { who } from '@/lib/log-actor';

export async function POST(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const created = await createLocalCodeProject(
    session.subject,
    who(session),
    await readJsonBody(request)
  );
  if (!created.ok) return jsonError(created.status, created.code, created.message);
  return NextResponse.json({ projectId: created.projectId, name: created.name }, { status: 201 });
}
