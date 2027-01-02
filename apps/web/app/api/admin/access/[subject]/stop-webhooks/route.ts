/**
 * An administrator stops a person's webhooks now, without waiting for
 * the thirty days the worker gives someone who has stopped coming.
 *
 *   POST → { success: true, stopped: { subscriptions, leftAtMicrosoft, webex, leftAtWebex } }
 *
 * Their connectors stay connected; the webhooks are set up again the
 * next time the person signs in (lib/people/webhook-stops.ts).
 */

import { NextRequest, NextResponse } from 'next/server';
import { getDataStore } from '@renkei/db';
import { requirePermissions } from '@/lib/access';
import { refuse } from '@/lib/admin-roles-route';
import { recordAuditEvent } from '@/lib/audit-events';
import { who, whoIs } from '@/lib/log-actor';
import { getOrigin } from '@/lib/get-origin';
import { logger } from '@/lib/logger';
import { stopPersonWebhooks } from '@/lib/people/webhook-stops';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ subject: string }> }
): Promise<NextResponse> {
  const subject = decodeURIComponent((await params).subject);
  const session = await requirePermissions(['organization.people']);
  if (!session) return refuse(401, 'Unauthorized');
  if (!(await getDataStore().identities.get(subject)))
    return refuse(404, 'There is no such person.');

  const origin = await getOrigin(request);
  const stopped = await stopPersonWebhooks(subject, new Date(), {
    record: true,
    origin: origin.ok ? origin.val : undefined,
  });
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'user.webhooks_stopped',
    targetKind: 'person',
    targetLabel: subject,
    details: { subject, ...stopped },
  });
  const owner = await whoIs(subject);
  logger.info(
    "{actor} stopped {owner}'s webhooks: {subscriptions} Microsoft 365 subscriptions were dropped, {leftAtMicrosoft} of them left to lapse at Microsoft, and {webex} WebEx webhooks were deleted ({webexLeft}); they start again when {ownerName} next signs in",
    {
      component: 'admin/access',
      ...who(session),
      ownerSubject: owner.subject,
      ownerName: owner.user,
      ownerEmail: owner.email,
      owner: owner.actor,
      ...stopped,
      webexLeft: stopped.leftAtWebex
        ? 'WebEx could not be reached for theirs, so its deliveries are refused'
        : 'none left there',
    }
  );
  return NextResponse.json({ success: true, stopped });
}
