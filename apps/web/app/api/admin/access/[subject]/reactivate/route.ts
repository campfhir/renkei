/**
 * An administrator puts a deactivated person back.
 *
 *   POST → { success: true }
 *
 * They hold their roles again and may sign in; what stopped for them
 * starts when they do.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requirePermissions } from '@/lib/access';
import { refuse } from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { who, whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { reactivatePerson } from '@/lib/people/deactivation';

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ subject: string }> }
): Promise<NextResponse> {
  const subject = decodeURIComponent((await params).subject);
  const session = await requirePermissions(['organization.manage']);
  if (!session) return refuse(401, 'Unauthorized');
  if (!(await reactivatePerson(subject))) return refuse(409, 'This person is not deactivated.');

  recordAuditEvent({
    actorSubject: session.subject,
    action: 'user.reactivated',
    targetKind: 'person',
    targetLabel: subject,
    details: { subject },
  });
  const owner = await whoIs(subject);
  logger.info('{actor} reactivated {owner}; they may sign in again with the roles they had', {
    component: 'admin/access',
    ...who(session),
    ownerSubject: owner.subject,
    ownerName: owner.user,
    ownerEmail: owner.email,
    owner: owner.actor,
  });
  return NextResponse.json({ success: true });
}
