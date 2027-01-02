/**
 * The grants routes for spaces and libraries share one body: list for
 * the owner, add a person with a role and an optional expiry, revoke.
 * Chats have their own copy because their role is fixed to viewer.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import {
  grantResourceAccess,
  isGrantRole,
  listResourceGrants,
  revokeResourceGrant,
} from './access';
import { parseExpiry } from './grant-input';
import { chatRequestContext, jsonError, readJsonBody } from './route-support';
import { revokeKey, shareKey } from './chat-keys';

export async function listGrantsRoute(
  request: NextRequest,
  kind: 'space' | 'prompt_library',
  resourceId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  return NextResponse.json({
    grants: await listResourceGrants(session.subject, kind, resourceId),
  });
}

export async function addGrantRoute(
  request: NextRequest,
  kind: 'space' | 'prompt_library',
  resourceId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const body = await readJsonBody(request);
  const granteeSubject = typeof body.granteeSubject === 'string' ? body.granteeSubject.trim() : '';
  if (!granteeSubject) return jsonError(400, 'invalid', 'Choose a person');
  const role = isGrantRole(body.role) ? body.role : 'viewer';
  const expiresAt = parseExpiry(body.expiresAt);
  if (expiresAt === undefined) return jsonError(400, 'invalid', 'Invalid expiry');
  const outcome = await grantResourceAccess(session.subject, kind, resourceId, {
    granteeSubject,
    role,
    expiresAt,
  });
  if (outcome === 'NOT_FOUND') return jsonError(404, 'not-found', 'Not found');
  if (outcome === 'SELF') return jsonError(400, 'self', 'That is you');
  if (outcome === 'INVALID_ROLE') return jsonError(400, 'invalid', 'Invalid role');
  if (outcome === 'NOT_ALLOWED') {
    return jsonError(403, 'refused', 'Your roles do not allow sharing a space.');
  }
  if (outcome === 'CEILING') {
    return jsonError(
      403,
      'ceiling',
      'Their roles do not allow editing a space. Share it to read, or ask an administrator.'
    );
  }
  // A space's content is under the space's key: the share rewraps it
  // for the grantee (chat-keys.ts). Libraries hold no sealed content.
  if (kind === 'space') {
    await shareKey('space', { id: resourceId, ownerSubject: session.subject }, granteeSubject);
  }
  return NextResponse.json({ ok: true });
}

export async function revokeGrantRoute(
  request: NextRequest,
  kind: 'space' | 'prompt_library',
  resourceId: string,
  grantId: string
): Promise<Response> {
  const ready = await chatRequestContext(request);
  if (!ready.ok) return ready.response;
  const { session } = ready.context;
  const revoked = await revokeResourceGrant(session.subject, kind, resourceId, grantId);
  if (!revoked) return jsonError(404, 'not-found', 'No such share');
  if (kind === 'space') await revokeKey('space', resourceId, revoked);
  return NextResponse.json({ ok: true });
}
