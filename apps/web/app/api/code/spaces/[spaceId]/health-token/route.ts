/**
 * security: a new token is in POST's answer and nowhere else: Renkei keeps
 * its hash. A new one takes the place of any the environment had.
 */

import type { NextRequest } from 'next/server';
import { NextResponse } from 'next/server';
import { jsonError, readJsonBody } from '@/lib/chat/route-support';
import { recordAuditEvent } from '@/lib/audit-events';
import { spaceEnvironments } from '@/lib/ci/environments';
import { checkInUrl, issueHealthToken, revokeHealthToken } from '@/lib/ci/health';
import { builderContext } from '@/lib/ci/pipeline-builder-access';

async function environmentNamed(spaceId: string, name: unknown): Promise<string | null> {
  const wanted = typeof name === 'string' ? name.trim().toLowerCase() : '';
  if (!wanted) return null;
  const found = (await spaceEnvironments(spaceId)).find((e) => e.name.toLowerCase() === wanted);
  return found?.name ?? null;
}

export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const found = await builderContext(request, spaceId, { write: true });
  if (!found.ok) return found.response;
  const { space, subject, origin } = found.context;
  const body = await readJsonBody(request);
  const environment = await environmentNamed(spaceId, body.environment);
  if (!environment) {
    return jsonError(400, 'environment', 'The space has no environment of that name.');
  }
  const url = checkInUrl(origin);
  if (!url) {
    return jsonError(
      409,
      'origin',
      'Renkei does not know its own address here, so an application has nowhere to check in; an operator sets the site’s address.'
    );
  }
  const issued = await issueHealthToken(spaceId, environment, subject, new Date());
  recordAuditEvent({
    actorSubject: subject,
    action: 'ci.health_token_issued',
    targetKind: 'code_space',
    targetLabel: space.name,
    // security: the hint tells one token from another; the token itself is never recorded.
    details: { spaceId, environment, tokenHint: issued.hint },
  });
  return NextResponse.json({ token: issued.token, hint: issued.hint, url, environment });
}

export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ spaceId: string }> }
): Promise<Response> {
  const { spaceId } = await params;
  const found = await builderContext(request, spaceId, { write: true });
  if (!found.ok) return found.response;
  const { space, subject } = found.context;
  const body = await readJsonBody(request);
  const environment =
    (await environmentNamed(spaceId, body.environment)) ??
    (typeof body.environment === 'string' ? body.environment.trim() : '');
  if (!environment) return jsonError(400, 'environment', 'Which environment?');
  const revoked = await revokeHealthToken(spaceId, environment);
  if (revoked) {
    recordAuditEvent({
      actorSubject: subject,
      action: 'ci.health_token_revoked',
      targetKind: 'code_space',
      targetLabel: space.name,
      details: { spaceId, environment },
    });
  }
  return NextResponse.json({ revoked });
}
