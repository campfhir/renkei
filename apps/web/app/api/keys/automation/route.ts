/**
 * invariant: DELETE revokes the automation delegation everywhere, so the
 * person's agents pause until their next sign-in. Renewing it is a delegate
 * call with a window, from a browser holding the key.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { delegateClient } from '@renkei/delegate-client';
import { chatRequestContext, jsonError } from '@/lib/chat/route-support';
import { recordAuditEvent } from '@/lib/audit-events';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function DELETE(request: NextRequest): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const revoked = await delegateClient().revokeAutomation(session.subject);
  if (!revoked.ok) {
    logger.error(
      '{actor} asked to revoke their automation delegation, but the key service could not be reached; their agents keep running on the old delegation: {error}',
      {
        component: 'api/keys/automation',
        ...who(session),
        error: revoked.err.message ?? revoked.err.type,
      }
    );
    return jsonError(503, 'delegate', 'The key service could not be reached.');
  }
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'encryption-key.automation-revoked',
  });
  return NextResponse.json({ revoked: revoked.val });
}
