/**
 * A signed-in person takes up an invite: the form on the invite's page
 * (app/invite/[token]/page.tsx) posts its token here, and the browser is
 * sent on to the project, or back to the page, which then says the link
 * is no longer good. Whoever holds the link may use it, once.
 */

import { NextRequest, NextResponse } from 'next/server';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { invitePath, inviteTokenOfPath, joinThroughInvite } from '@/lib/invites/invites';
import { who } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { getSessionFromRequest } from '@/lib/session';
import { signInPageUrl } from '@/lib/sign-in-url';

export async function POST(request: NextRequest): Promise<NextResponse> {
  const origin = await getOrigin(request);
  if (!origin.ok) return NextResponse.json({ error: 'Config error' }, { status: 500 });
  const to = (path: string) => NextResponse.redirect(new URL(path, origin.val), 303);

  const form = await request.formData().catch(() => null);
  const given = form?.get('token');
  const token = inviteTokenOfPath(typeof given === 'string' ? invitePath(given) : undefined);
  if (!token) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const session = await getSessionFromRequest(request);
  if (!session) return to(signInPageUrl(invitePath(token)));

  const joined = await joinThroughInvite(token, session.subject, new Date());
  if (!joined.ok) return to(invitePath(token));
  if (!joined.already) {
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'invite.accepted',
      targetKind: 'project',
      targetLabel: joined.projectName,
      details: { projectId: joined.projectId, role: joined.role },
    });
    logger.info('{actor} took up an invite to the project "{project}" as {role}', {
      component: 'api/invites',
      ...who(session),
      project: joined.projectName,
      projectId: joined.projectId,
      role: joined.role,
    });
  }
  return to(`/projects/${joined.projectId}`);
}
