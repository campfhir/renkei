/**
 * The lines every project route starts with: the session, and the
 * project with the caller's role on it. A project the caller is not on
 * answers as one that does not exist.
 */

import type { NextRequest } from 'next/server';
import type { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import type { Session } from '@/lib/session';
import { projectAccess, type ProjectAccess } from './projects';

export type ProjectRequest =
  { ok: true; session: Session; access: ProjectAccess } | { ok: false; response: NextResponse };

export const noSuchProject = (): NextResponse => jsonError(404, 'not-found', 'No such project');

export async function projectRequest(
  request: NextRequest,
  projectId: string
): Promise<ProjectRequest> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready;
  const { session } = ready.context;
  const access = await projectAccess(session.subject, projectId);
  if (!access) return { ok: false, response: noSuchProject() };
  return { ok: true, session, access };
}
