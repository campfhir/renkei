/**
 * An administrator deactivates a person.
 *
 *   POST → { success: true, ended: { sessions, accessTokens, refreshTokens, webhooks } }
 *
 * They are signed out everywhere, hold no permissions, cannot sign in,
 * are offered to nobody, and nothing runs for them; nothing of theirs is
 * removed (lib/people/deactivation.ts). Nobody deactivates themselves.
 */

import { NextRequest, NextResponse } from 'next/server';
import { requirePermissions } from '@/lib/access';
import { refuse } from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { who, whoIs } from '@/lib/log-actor';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';
import { deactivatePerson, type DeactivationProblem } from '@/lib/people/deactivation';

const PROBLEMS: Record<DeactivationProblem, [number, string]> = {
  self: [400, 'You cannot deactivate yourself.'],
  missing: [404, 'There is no such person.'],
  already: [409, 'This person is already deactivated.'],
};

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subject: string }> }
): Promise<NextResponse> {
  const subject = decodeURIComponent((await params).subject);
  const session = await requirePermissions(['organization.people']);
  if (!session) return refuse(401, 'Unauthorized');
  // Named before the change, while the log can still look them up as they were.
  const owner = await whoIs(subject);
  const origin = await getOrigin(request);
  const done = await deactivatePerson({
    subject,
    by: session.subject,
    at: new Date(),
    origin: origin.ok ? origin.val : undefined,
  });
  if (!done.ok) return refuse(...PROBLEMS[done.problem]);

  const { webhooks, ...signIns } = done.ended;
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'user.deactivated',
    targetKind: 'person',
    targetLabel: subject,
    details: { subject, ...signIns, subscriptions: webhooks.subscriptions },
  });
  logger.info(
    '{actor} deactivated {owner}: {sessions} browser sessions and {tokens} tokens ended, {subscriptions} Microsoft 365 subscriptions stopped; {ownerName} cannot sign in until an administrator reactivates them',
    {
      component: 'admin/access',
      ...who(session),
      ownerSubject: owner.subject,
      ownerName: owner.user,
      ownerEmail: owner.email,
      owner: owner.actor,
      sessions: signIns.sessions,
      tokens: signIns.accessTokens + signIns.refreshTokens,
      subscriptions: webhooks.subscriptions,
    }
  );
  return NextResponse.json({ success: true, ended: done.ended });
}
