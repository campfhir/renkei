/**
 * Fresh delegations from an enrolled browser: on sign-in, after a delegate
 * restart, or to renew the automation window. The body carries sealed
 * boxes only; the delegate checks the one sealed to itself opens to the
 * key the person's wrappings are under, and lets the automation rows be
 * replaced only alongside that proof — a session cookie on its own cannot
 * sideline or redirect a person's agents. An empty session list is a
 * refusal unless `revokeSession` says dropping this session's rows is the
 * point.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { delegateClient } from '@renkei/delegate-client';
import { agentJobsQueue } from '@renkei/queue';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { resumeOrganizationRuns, resumeRunsNeedingSignIn } from '@/lib/agents/needs-sign-in';
import { syncOrganizationKey } from '@/lib/keys/organization-key';
import { recordAuditEvent } from '@/lib/audit-events';
import { automationDaysOfBody, sealedDelegationsOf, setAutomationDays } from '@/lib/keys/status';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function POST(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  const sessionDelegations = sealedDelegationsOf(body.session ?? []);
  const automation = sealedDelegationsOf(body.automation ?? []);
  if (!sessionDelegations || !automation)
    return jsonError(400, 'bad_request', 'Malformed delegations.');
  const days = automationDaysOfBody(body.automationDays);
  const delegated = await delegateClient().delegate({
    subject: session.subject,
    sessionId: session.id,
    session: sessionDelegations,
    automation,
    automationUntil: days ? new Date(Date.now() + days * 24 * 60 * 60_000) : null,
    revokeSession: body.revokeSession === true,
  });
  if (!delegated.ok) {
    switch (delegated.err.type) {
      case 'NOT_ENROLLED':
      case 'NO_USER_KEY':
        return jsonError(409, 'not_enrolled', 'Enroll first.');
      case 'BAD_DELEGATION':
        return jsonError(400, 'bad_request', 'The delegation does not open to your key.');
      case 'NEEDS_SESSION':
        return jsonError(
          423,
          'delegation',
          'Renewing your bots needs your key on this device; reload and try again.'
        );
      case 'SESSION_MISMATCH':
        return jsonError(403, 'session', 'This session cannot hold your key.');
      default:
        logger.error(
          '{actor} sent fresh key delegations from their browser ({sessionBoxes} session, {automationBoxes} automation), but the key service could not be reached; nothing was delegated: {error}',
          {
            component: 'api/keys/delegate',
            ...who(session),
            sessionBoxes: sessionDelegations.length,
            automationBoxes: automation.length,
            automationDays: days ?? null,
            error: delegated.err.message ?? delegated.err.type,
          }
        );
        return jsonError(503, 'delegate', 'The key service could not be reached.');
    }
  }
  if (automation.length > 0) {
    recordAuditEvent({
      actorSubject: session.subject,
      action: 'encryption-key.automation-renewed',
      details: { instances: automation.length, days: days ?? null },
    });
  }
  if (days) await setAutomationDays(session.subject, days);
  const organizationKey = await syncOrganizationKey(session);
  await resumeRunsNeedingSignIn(agentJobsQueue().producer, session.subject);
  await resumeOrganizationRuns(agentJobsQueue().producer, organizationKey);
  return NextResponse.json({ ok: true });
}
