/**
 * Ask for a larger checkout for this code space than the org's limit
 * allows (any member of the space). An admin approves or denies from
 * Admin → Settings; an approval raises this space's limit only.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { chatRequestContext, jsonError, readJsonBody } from '@/lib/chat/route-support';
import { resolveResourceAccess } from '@/lib/chat/access';
import { getSpaceRow } from '@/lib/chat/spaces';
import { getOrgSettings } from '@renkei/settings';
import { recordAuditEvent } from '@/lib/audit-events';
import { createSizeRequest, validReason, validRequestedBytes } from '@/lib/code/size-requests';
import { logger } from '@/lib/logger';
import { who } from '@/lib/log-actor';

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const access = await resolveResourceAccess(session.subject, 'space', spaceId);
  const space = access ? await getSpaceRow(spaceId) : null;
  if (!space || space.kind !== 'code' || space.local) {
    return jsonError(404, 'not-found', 'No such space');
  }

  const body = await readJsonBody(request);
  const settings = await getOrgSettings();
  if (!settings.ok) {
    logger.error(
      '{actor} asked for a larger checkout for the space "{space}", but the org settings could not be read; no request was filed: {error}',
      {
        component: 'api/code/spaces/size-request',
        ...who(session),
        spaceId,
        space: space.name,
        error: settings.err.message ?? settings.err.type,
      }
    );
    return jsonError(500, 'settings', 'Could not read org settings');
  }
  const bytes = validRequestedBytes(body.requestedBytes, settings.val.sandboxWorkspaceMaxBytes);
  if (typeof bytes === 'string') return jsonError(400, 'bad-request', bytes);
  const reason = validReason(body.reason);
  if (!reason)
    return jsonError(400, 'bad-request', 'Say why you need more space (up to 1000 characters)');

  const created = await createSizeRequest({
    spaceId,
    spaceName: space.name,
    requestedBy: session.subject,
    requestedBytes: bytes,
    reason,
  });
  if (!created) {
    return jsonError(409, 'already-pending', 'A request for this space is already waiting');
  }
  recordAuditEvent({
    actorSubject: session.subject,
    action: 'code.size_requested',
    targetKind: 'code_project',
    targetLabel: space.name,
    details: { spaceId, requestedBytes: bytes },
  });
  return NextResponse.json({ request: created }, { status: 201 });
}
