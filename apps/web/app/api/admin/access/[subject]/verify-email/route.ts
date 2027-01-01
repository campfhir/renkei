/**
 * An administrator says a person's email is theirs.
 *
 *   POST → { success: true }
 *
 * The person then holds what their roles give, in the sessions they
 * have. It is the way while no code can be mailed, and for someone who
 * cannot get the mail. For whoever may manage the organization, on a
 * recent sign-in.
 */

import { NextRequest, NextResponse } from 'next/server';
import { administratorChanging, refuse } from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { vouchForEmail } from '@/lib/email-verification';
import { who, whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ subject: string }> }
): Promise<NextResponse> {
  const subject = decodeURIComponent((await params).subject);
  const session = await administratorChanging('whether a person’s email is verified');
  if (session instanceof NextResponse) return session;
  const vouched = await vouchForEmail(subject, new Date());
  if (vouched === 'missing') return refuse(404, 'This person has no email address.');
  if (vouched === 'taken') return refuse(409, 'Someone else has verified that address.');
  if (vouched === 'verified') {
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'email.verified',
      targetKind: 'person',
      targetLabel: subject,
      details: { subject, by: 'an administrator' },
    });
    const owner = await whoIs(subject);
    logger.info('{actor} marked the email of {owner} as verified', {
      component: 'admin/access',
      ...who(session),
      ownerSubject: owner.subject,
      ownerName: owner.user,
      ownerEmail: owner.email,
      owner: owner.actor,
    });
  }
  return NextResponse.json({ success: true });
}
