/**
 * The answer to an ask for more access for someone inside a project or a
 * space (lib/access-requests.ts):
 *
 *   POST { how: 'permissions' }            the permissions asked for, as the person's own
 *   POST { how: 'role', roleId }           a role that holds them
 *   POST { how: 'declined' }
 *   → { success: true }
 *
 * For whoever looks after people and roles, on a recent sign-in, and
 * never past what they hold themselves.
 */

import { NextRequest, NextResponse } from 'next/server';
import { isRecord, isString } from '@renkei/guards';
import { administratorChanging, refuse } from '@/lib/admin-roles-route';
import { answerAccessRequest, type Answer } from '@/lib/access-requests';
import { recordAuditEvent } from '@/lib/audit-events';
import { who, whoIs } from '@/lib/log-actor';
import { logger } from '@/lib/logger';
import { isUuid } from '@/lib/uuid';

function readAnswer(body: unknown): Answer | null {
  if (!isRecord(body)) return null;
  if (body.how === 'permissions' || body.how === 'declined') return { how: body.how };
  if (body.how === 'role' && isString(body.roleId) && isUuid(body.roleId)) {
    return { how: 'role', roleId: body.roleId };
  }
  return null;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ requestId: string }> }
): Promise<NextResponse> {
  const { requestId } = await params;
  const session = await administratorChanging('what a person may do');
  if (session instanceof NextResponse) return session;
  const answer = readAnswer(await request.json().catch(() => null));
  if (!answer) return refuse(400, 'Say how the request is answered.');
  if (!isUuid(requestId)) return refuse(404, 'That request is no longer open.');

  const answered = await answerAccessRequest(
    requestId,
    answer,
    { subject: session.subject, held: session.permissions },
    new Date()
  );
  if (!answered.ok) return refuse(answered.status, answered.error);
  const asked = answered.request;
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'access.changed',
    targetKind: 'person',
    targetLabel: asked.subject,
    details: {
      subject: asked.subject,
      request: requestId,
      for: `${asked.kind} "${asked.resourceName}"`,
      permissions: asked.permissions,
      answer: answer.how,
      role: answered.role,
    },
  });
  const owner = await whoIs(asked.subject);
  logger.info(
    answered.granted
      ? '{actor} allowed {owner} more in the {kind} "{resource}"'
      : '{actor} declined more access for {owner} in the {kind} "{resource}"',
    {
      component: 'admin/requests',
      ...who(session),
      ownerSubject: owner.subject,
      ownerName: owner.user,
      ownerEmail: owner.email,
      owner: owner.actor,
      kind: asked.kind,
      resource: asked.resourceName,
      permissions: asked.permissions,
      answer: answer.how,
      requestId,
    }
  );
  return NextResponse.json({ success: true });
}
