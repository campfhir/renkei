/**
 * The lines every project route starts with: the session, and the
 * project with the caller's role on it. A project the caller is not on
 * answers as one that does not exist.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { sealText, type ContentCipher } from '@/lib/chat/content-crypto';
import type { Session } from '@/lib/session';
import { closedRefusal, isClosedAs } from './closing';
import { lockedReason, projectCipher } from './project-keys';
import type { Done, ProjectActor } from './acting';
import { projectAccess, type ProjectAccess } from './projects';

export type ProjectRequest =
  { ok: true; session: Session; access: ProjectAccess } | { ok: false; response: NextResponse };

export const noSuchProject = (): NextResponse => jsonError(404, 'not-found', 'No such project');

/**
 * A project that ended is read and not changed: any request but a read
 * is refused, unless the route is the one that opens it again
 * (`whileClosed`).
 */
export async function projectRequest(
  request: NextRequest,
  projectId: string,
  { whileClosed = false }: { whileClosed?: boolean } = {}
): Promise<ProjectRequest> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready;
  const { session } = ready.context;
  const access = await projectAccess(session.subject, projectId);
  if (!access) return { ok: false, response: noSuchProject() };
  const { closedAs } = access.project;
  if (!whileClosed && isClosedAs(closedAs) && request.method !== 'GET')
    return { ok: false, response: jsonError(409, 'closed', closedRefusal(closedAs)) };
  return { ok: true, session, access };
}

export type ProjectSeal =
  { ok: true; seal: (text: string) => string } | { ok: false; response: NextResponse };

const locked = (cipher: ContentCipher): NextResponse =>
  jsonError(
    409,
    'locked',
    lockedReason(cipher) ?? 'This could not be sealed under the project’s key; nothing was saved.'
  );

/**
 * What a route seals a project's text with, as the caller: the charter,
 * a note, what done looks like. When the project's key does not open
 * for them the answer is the response to send, and nothing is written.
 */
export async function projectSeal(ready: {
  session: Session;
  access: ProjectAccess;
}): Promise<ProjectSeal> {
  const cipher = await projectCipher(ready.access.project, ready.session.subject);
  if (cipher.unavailable) return { ok: false, response: locked(cipher) };
  return {
    ok: true,
    seal: (text) => {
      const sealed = sealText(text, cipher);
      if (!sealed.ok) throw new Error('the project key stopped sealing mid-request');
      return sealed.val;
    },
  };
}

/** The person behind a request, as the one acting on the project. */
export const actorOf = (ready: { session: Session; access: ProjectAccess }): ProjectActor => ({
  subject: ready.session.subject,
  role: ready.access.role,
  project: ready.access.project,
  bot: null,
});

/** What a route sends for a step that was taken or refused (lib/projects/acting.ts). */
export function answer<T>(
  done: Done<T>,
  body: (done: { ok: true } & T) => Record<string, unknown> = () => ({ ok: true }),
  status = 200
): NextResponse {
  if (!done.ok) return jsonError(done.status, done.code, done.error);
  return NextResponse.json(body(done), { status });
}
