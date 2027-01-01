/**
 * An administrator's way out for someone who lost their second step and
 * their recovery codes.
 *
 *   POST → { success: true }
 *
 * Their authenticator app, passkeys and recovery codes go, any lock on
 * their password ends, and every session they hold ends with them. Their
 * password stays: the next sign-in with it sets a second step up again.
 * For whoever may manage the organization, on a recent sign-in, and never
 * on oneself.
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { administratorChanging, refuse } from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { who, whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { resetSecondStep } from '@/lib/sign-in/methods';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ subject: string }> }
): Promise<NextResponse> {
  const subject = decodeURIComponent((await params).subject);
  const session = await administratorChanging('a person’s second step');
  if (session instanceof NextResponse) return session;
  if (session.subject === subject) {
    return refuse(400, 'Change your own second step in Preferences.');
  }
  if (!(await resetSecondStep(subject))) return refuse(404, 'This person has no password.');
  await getDataStore().sessions.revokeAll(subject);

  recordAuditEvent({
    actorSubject: session.subject,
    action: 'second_step.reset',
    targetKind: 'person',
    targetLabel: subject,
    details: { subject },
  });
  const owner = await whoIs(subject);
  logger.info(
    '{actor} reset the second step of {owner}: their app, passkeys and recovery codes are gone and they were signed out',
    {
      component: 'admin/access',
      ...who(session),
      ownerSubject: owner.subject,
      ownerName: owner.user,
      ownerEmail: owner.email,
      owner: owner.actor,
    }
  );
  return NextResponse.json({ success: true });
}
