/**
 * A reset link for someone who forgot their password.
 *
 *   POST → { link, expiresAt }
 *
 * The administrator hands the link over; it is shown once, since only a
 * hash of its token is kept, and a new one ends the one before. It
 * changes the password only: the person's second step is still asked
 * for. For whoever may manage the organization, on a recent sign-in.
 */

import { NextRequest, NextResponse } from 'next/server';
import { administratorChanging, refuse } from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { getOrigin } from '@/lib/get-origin';
import { who, whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { createPasswordReset } from '@/lib/sign-in/password/reset';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subject: string }> }
): Promise<NextResponse> {
  const subject = decodeURIComponent((await params).subject);
  const session = await administratorChanging('a person’s password');
  if (session instanceof NextResponse) return session;
  if (session.subject === subject) {
    return refuse(400, 'Change your own password in Preferences.');
  }
  const origin = await getOrigin(request);
  if (!origin.ok) return refuse(500, 'Config error');
  const made = await createPasswordReset(subject, session.subject, origin.val, new Date());
  if (!made) return refuse(404, 'This person has no password.');

  recordAuditEvent({
    actorSubject: session.subject,
    action: 'password.reset_link',
    targetKind: 'person',
    targetLabel: subject,
    details: { subject },
  });
  const owner = await whoIs(subject);
  logger.info('{actor} made a password reset link for {owner}, good until {expiresAt}', {
    component: 'admin/access',
    ...who(session),
    ownerSubject: owner.subject,
    ownerName: owner.user,
    ownerEmail: owner.email,
    owner: owner.actor,
    expiresAt: made.expiresAt.toISOString(),
  });
  return NextResponse.json({ link: made.link, expiresAt: made.expiresAt.toISOString() });
}
